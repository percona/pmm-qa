import { expect, requirePmmClient, test } from '@helpers/test';
import * as cli from '@helpers/cli-helper';
import * as pmmAdmin from '@helpers/pmm-admin';
import * as pmmApi from '@helpers/pmm-api-helper';
import * as pmmCli from '@helpers/pmm-cli-helper';
import * as pg from '@helpers/postgresql';

const newUsername = 'new_pmmm_username';
const newPassword = 'new_pmm_user_password';
const agentPassword = 'newAgentPassword';
const pmmAgentConfig = '/usr/local/percona/pmm/config/pmm-agent.yaml';
const pmmAgentLog = '/pmm-agent.log';
const qanType = pmmAdmin.ChangeAgentType.QanPostgresqlPgstatementsAgent;
let containerName: string;

test.describe('pmm-admin inventory change agent for postgres_exporter and QAN pg_stat_statements agent', { tag: '@pgsql-pgss-change-agent' }, () => {
  test.use({ pmmClientContainer: async ({}, use) => use(containerName) });

  let serviceName: string;
  let exporterId: string;
  let pgstatementsId: string;

  const change = (flags: string) => pg.changePgAgents(containerName, qanType, exporterId, pgstatementsId, flags);

  test.beforeAll(async ({}) => {
    const result = await cli.exec('docker ps --format \'{{.Names}}\' | grep \'^pgsql_pgss_pmm_\' | head -1');
    await result.outContains('pgsql_pgss_pmm', 'PGSQL docker container should exist. please run pmm-framework with --database pgsql');
    containerName = result.stdout.trim();
    await requirePmmClient(containerName, '3.9.0');

    const service = (await pmmAdmin.listServices(containerName)).find((item) => item.service_name.startsWith(`${containerName}_service_`));
    expect(service, `Service of ${containerName} not found`).toBeTruthy();
    serviceName = service!.service_name;

    ({ exporterId, pgstatementsId } = await pmmAdmin.pgAgentIds(containerName, service!.service_id));
    expect(exporterId, `postgres_exporter of ${serviceName} not found`).toBeTruthy();
    expect(pgstatementsId, `postgresql_pgstatements_agent of ${serviceName} not found`).toBeTruthy();
    await (await pg.psql(
      containerName,
      `DROP ROLE IF EXISTS ${newUsername}`,
      `CREATE ROLE ${newUsername} WITH LOGIN PASSWORD '${newPassword}' IN ROLE pg_monitor`,
    )).assertSuccess();

    // The image trusts every loopback TCP connection, so a wrong password would still connect.
    await pg.setLoopbackAuth(containerName, 'trust', 'md5');
  });

  test.afterAll(async ({}) => {
    if (!exporterId) return;

    // The other pgsql specs run on this container next.
    await pmmCli.runEach([
      () => cli.execUntilPersisted(
        [...change('--username=pmm --password=pmm')],
        [],
        async () => {
          for (const agentId of [exporterId, pgstatementsId]) {
            expect((await pmmApi.getServerAgent(agentId)).username, `Username was not reset on ${agentId}`).toEqual('pmm');
          }
        },
      ),
      async () => (await pg.psql(containerName, `DROP ROLE IF EXISTS ${newUsername}`)).assertSuccess(),
      () => pg.setLoopbackAuth(containerName, 'md5', 'trust'),
    ]);
  });

  test('PMM-T2270 - Verify Change agent username and password for postgres-exporter and qan-postgresql-pgstatements-agent', async ({}) => {
    test.setTimeout(3 * 60_000);
    await (await pg.psql(containerName, `ALTER ROLE ${newUsername} WITH PASSWORD '${newPassword}-wrong'`)).assertSuccess();

    const credentials = `--username=${newUsername} --password=${newPassword}`;
    const commands = change(credentials);

    for (const command of commands) {
      await cli.expectFailure(await cli.exec(command), 'password authentication failed for user');
    }

    await (await pg.psql(containerName, `ALTER ROLE ${newUsername} WITH PASSWORD '${newPassword}'`)).assertSuccess();

    for (const command of commands) {
      await (await cli.exec(command)).assertSuccess();
    }

    await pmmApi.waitForServiceStatus(serviceName, 'STATUS_UP', 120_000);
  });

  // Runs before the custom labels change: the unlabelled pg_up series would keep the service UP for the 5-minute lookback.
  test('PMM-T2273 - Verify Change agent TLS for postgres-exporter and qan-postgresql-pgstatements-agent', async ({}) => {
    test.setTimeout(6 * 60_000);

    try {
      const tls = await pg.enableServerTls(containerName);
      await pmmApi.waitForServiceStatus(serviceName, 'STATUS_DOWN', 60_000);

      // Credentials go with the TLS flags: a change saved while an agent restarts can be reverted (PMM-15835).
      for (const command of change(`--username=${newUsername} --password=${newPassword} --tls --tls-skip-verify --tls-ca-file=${tls.ca} --tls-cert-file=${tls.cert} --tls-key-file=${tls.key}`)) {
        await (await cli.exec(command)).assertSuccess();
      }

      await pmmApi.waitForServiceStatus(serviceName, 'STATUS_UP', 120_000);
    } finally {
      await pg.restoreHba(containerName);
    }
  });

  test('PMM-T2271 - Verify Change agent custom labels for postgres-exporter and qan-postgresql-pgstatements-agent', async ({}) => {
    await cli.execUntilPersisted(
      change('--custom-labels=env=qa_testing_pgsql'),
      ['- updated custom labels'],
      async () => {
        for (const agentId of [exporterId, pgstatementsId]) {
          expect((await pmmApi.getServerAgent(agentId)).custom_labels, `Custom labels were not persisted on ${agentId}`).toMatchObject({ env: 'qa_testing_pgsql' });
        }
      },
    );
  });

  test('PMM-T2272 - Verify Change agent log level, debug, trace and json flags for postgres-exporter and qan-postgresql-pgstatements-agent', async ({}) => {
    await cli.execUntilPersisted(
      change('--log-level=debug'),
      ['- changed log level to debug'],
      async () => {
        for (const agentId of [exporterId, pgstatementsId]) {
          expect((await pmmApi.getServerAgent(agentId)).log_level, `Log level was not persisted on ${agentId}`).toEqual('LOG_LEVEL_DEBUG');
        }
      },
    );

    for (const command of change('--debug --trace --json')) {
      await (await cli.exec(command)).assertSuccess();
    }
  });

  test('PMM-T2274 - Verify Change agent enable and disable for postgres-exporter and qan-postgresql-pgstatements-agent', async ({}) => {
    test.setTimeout(5 * 60_000);
    const enableCases = [
      {
        flag: '--enable=false', response: '- disabled agent', running: false,
      },
      {
        flag: '--enable=true', response: '- enabled agent', running: true,
      },
      {
        flag: '--enable=false', response: '- disabled agent', running: false,
      },
      {
        flag: '--enable', response: '- enabled agent', running: true,
      },
    ];
    const agents = [
      { type: pmmAdmin.ChangeAgentType.PostgresExporter, id: exporterId },
      { type: qanType, id: pgstatementsId },
    ];

    try {
      for (const enableCase of enableCases) {
        await pmmAdmin.setEnabledUntilPersisted(containerName, agents, enableCase.flag, enableCase.response, enableCase.running);
      }
    } finally {
      // The later tests change these agents and expect them running.
      await pmmCli.runEach(agents.map(({ type, id }) => () => pmmAdmin.enableUntilPersisted(containerName, type, id)));
    }
  });

  test('PMM-T2275 - Verify Change agent agent password for postgres-exporter', async ({}) => {
    test.setTimeout(3 * 60_000);

    await cli.execUntilPersisted(
      [pmmAdmin.inventoryChangeAgent(containerName, pmmAdmin.ChangeAgentType.PostgresExporter, exporterId, `--agent-password=${agentPassword}`)],
      [],
      async () => {
        await expect(async () => {
          await (await pmmCli.scrapeExporter(containerName, exporterId, agentPassword)).outContains('pg_up');
        }).toPass({ intervals: [2_000], timeout: 30_000 });
      },
      120_000,
    );
  });

  test('PMM-T2276 - Verify Change agent expose exporter for postgres-exporter', async ({}) => {
    const output = await cli.exec(pmmAdmin.inventoryChangeAgent(containerName, pmmAdmin.ChangeAgentType.PostgresExporter, exporterId, '--expose-exporter'));
    await output.assertSuccess();
    await output.outContains('- enabled expose exporter');

    await expect(async () => {
      const metrics = await pmmCli.scrapeExporterFromPmmServer(containerName, exporterId, agentPassword);
      await metrics.assertSuccess();
      await metrics.outContains('pg_up');
    }).toPass({ intervals: [2_000], timeout: 30_000 });
  });

  test('PMM-T2277 - Verify Change agent push metrics for postgres-exporter', async ({}) => {
    const logStart = await pmmCli.countLogLines(containerName, pmmAgentLog);
    const output = await cli.exec(pmmAdmin.inventoryChangeAgent(containerName, pmmAdmin.ChangeAgentType.PostgresExporter, exporterId, '--push-metrics'));
    await output.assertSuccess();
    await output.outContains('- enabled push metrics');

    await expect(async () => {
      const metrics = await pmmCli.scrapeExporterFromPmmServer(containerName, exporterId, agentPassword);
      await metrics.assertSuccess();
      await metrics.outContains('pg_up');
    }).toPass({ intervals: [2_000], timeout: 30_000 });
    await (await pmmCli.vmAgentErrorsSince(containerName, logStart, pmmAgentLog)).outEquals('');
    await pmmAdmin.expectAgentsRunning(containerName, [exporterId], true);
  });

  test('PMM-T2278 - Verify Change agent disable collectors for postgres-exporter', async ({}) => {
    const collectorsToDisable = ['stat_statements', 'locks'];

    await cli.execUntilPersisted(
      [pmmAdmin.inventoryChangeAgent(containerName, pmmAdmin.ChangeAgentType.PostgresExporter, exporterId, `--disable-collectors=${collectorsToDisable.join(',')}`)],
      [`- updated disabled collectors: [${collectorsToDisable.join(' ')}]`],
      async () => {
        expect((await pmmApi.getServerAgent(exporterId)).disabled_collectors, 'Disabled collectors were not persisted on the postgres_exporter agent')
          .toEqual(collectorsToDisable);
      },
    );
  });

  test('PMM-T2279 - Verify Change agent max exporter connections for postgres-exporter', async ({}) => {
    await cli.execUntilPersisted(
      [pmmAdmin.inventoryChangeAgent(containerName, pmmAdmin.ChangeAgentType.PostgresExporter, exporterId, '--max-exporter-connections=10')],
      ['- changed max exporter connections to 10'],
      async () => {
        expect((await pmmApi.getServerAgent(exporterId)).max_exporter_connections, 'Max exporter connections were not persisted on the postgres_exporter agent').toEqual(10);
      },
    );

    await expect(async () => {
      expect(await pmmCli.getExporterArgs(containerName, exporterId)).toContain('--max-connections=10');
    }).toPass({ intervals: [3_000], timeout: 60_000 });
  });

  test('Verify Change agent auto-discovery limit for postgres-exporter', async ({}) => {
    const autoDiscoveryLimit = 25;

    await cli.execUntilPersisted(
      [pmmAdmin.inventoryChangeAgent(containerName, pmmAdmin.ChangeAgentType.PostgresExporter, exporterId, `--auto-discovery-limit=${autoDiscoveryLimit}`)],
      [`- changed auto-discovery limit to ${autoDiscoveryLimit}`],
      async () => {
        expect((await pmmApi.getServerAgent(exporterId)).auto_discovery_limit, 'Auto-discovery limit was not persisted on the postgres_exporter agent')
          .toEqual(autoDiscoveryLimit);
      },
    );
  });

  test('Verify Change agent comments parsing for qan-postgresql-pgstatements-agent', async ({}) => {
    const commentsParsingCases = [
      {
        disabled: false, response: '- enabled comments parsing', value: 'on',
      },
      {
        disabled: true, response: '- disabled comments parsing', value: 'off',
      },
    ];

    for (const commentsParsingCase of commentsParsingCases) {
      const agentId = pgstatementsId;

      await cli.execUntilPersisted(
        [pmmAdmin.inventoryChangeAgent(containerName, qanType, agentId, `--comments-parsing=${commentsParsingCase.value}`)],
        [commentsParsingCase.response],
        async () => {
          expect(
            (await pmmApi.getServerAgent(agentId)).disable_comments_parsing ?? false,
            `Comments parsing '${commentsParsingCase.value}' was not persisted on the qan_postgresql_pgstatements_agent`,
          ).toEqual(commentsParsingCase.disabled);
        },
      );
    }
  });

  test('Verify Change agent max query length for qan-postgresql-pgstatements-agent', async ({}) => {
    const maxQueryLength = 2_048;

    await cli.execUntilPersisted(
      [pmmAdmin.inventoryChangeAgent(containerName, qanType, pgstatementsId, `--max-query-length=${maxQueryLength}`)],
      [`- changed max query length to ${maxQueryLength}`],
      async () => {
        expect((await pmmApi.getServerAgent(pgstatementsId)).max_query_length, 'Max query length was not persisted on the qan_postgresql_pgstatements_agent')
          .toEqual(maxQueryLength);
      },
    );
  });

  test('Verify Change agent skip connection check for postgres-exporter and qan-postgresql-pgstatements-agent', async ({}) => {
    test.setTimeout(4 * 60_000);

    for (const command of change('--password=invalid_skip_check_password --skip-connection-check')) {
      const output = await cli.exec(command);
      await output.assertSuccess();
      await output.outContains('agent configuration updated.');
    }

    await cli.execUntilPersisted(
      change(`--username=${newUsername} --password=${newPassword}`),
      [],
      () => pmmApi.waitForServiceStatus(serviceName, 'STATUS_UP', 30_000),
      150_000,
    );
  });

  test('PMM-T2280 - Verify Change agent pmm-agent listen port for postgres-exporter and qan-postgresql-pgstatements-agent', async ({}) => {
    test.setTimeout(4 * 60_000);

    try {
      await (await cli.exec(`docker exec ${containerName} sed -i 's/listen-port: 7777/listen-port: 7778/' ${pmmAgentConfig}`)).assertSuccess();
      // pmm-framework runs pmm-agent as a systemd unit in the PGSQL image.
      await (await cli.exec(`docker exec ${containerName} systemctl restart pmm-agent`)).assertSuccess();

      await expect(async () => {
        for (const command of change('--pmm-agent-listen-port=7778')) {
          await (await cli.exec(command)).assertSuccess();
        }
      }).toPass({ intervals: [5_000], timeout: 120_000 });
    } finally {
      await (await cli.exec(`docker exec ${containerName} sed -i 's/listen-port: 7778/listen-port: 7777/' ${pmmAgentConfig}`)).assertSuccess();
      await (await cli.exec(`docker exec ${containerName} systemctl restart pmm-agent`)).assertSuccess();
      await pmmAdmin.expectAgentsRunning(containerName, [exporterId, pgstatementsId], true, 120_000);
    }
  });

  test('Verify Change agent server URL and server insecure TLS for postgres-exporter and qan-postgresql-pgstatements-agent', async ({}) => {
    const adminPassword = process.env.ADMIN_PASSWORD || 'admin';
    const serverUrl = cli.shellQuote(`https://admin:${encodeURIComponent(adminPassword)}@pmm-server:8443/`);

    for (const command of change(`--server-url=${serverUrl}`)) {
      await cli.expectFailure(await cli.exec(command), 'tls: failed to verify certificate:');
    }

    for (const command of change(`--server-url=${serverUrl} --server-insecure-tls`)) {
      const output = await cli.exec(command);
      await output.assertSuccess();
      await output.outContains('agent configuration updated.');
    }
  });
});
