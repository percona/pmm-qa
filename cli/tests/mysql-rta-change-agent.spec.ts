import { setTimeout as sleep } from 'node:timers/promises';
import { expect, requirePmmClient, test } from '@helpers/test';
import * as cli from '@helpers/cli-helper';
import * as pmmAdmin from '@helpers/pmm-admin';
import * as pmmApi from '@helpers/pmm-api-helper';
import * as pmmCli from '@helpers/pmm-cli-helper';

const mysqlPassword = 'GRgrO9301RuF';
let containerName: string;

test.describe('MySQL pmm-admin inventory change agent for the RTA MySQL agent', { tag: '@mysql-rta-change-agent' }, () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ pmmClientContainer: async ({}, use) => use(containerName) });

  const serviceName = 'mysql_rta_change_agent_service';
  const newUsername = 'new_rta_mysql_username';
  const newPassword = 'new_rta_mysql_user_password';
  const adminPassword = process.env.ADMIN_PASSWORD || 'admin';
  const mysql = (sql: string) => cli.exec(`docker exec ${containerName} mysql -u root -p${mysqlPassword} -e "${sql}"`);

  let setupStarted = false;
  let serviceId: string;
  let exporterId: string;
  let rtaAgentId: string;
  let secureTransportRequired = false;
  let pmmAgentListenPortChanged = false;

  const change = (flags: string) => pmmAdmin.inventoryChangeAgent(containerName, pmmAdmin.ChangeAgentType.RtaMysqlAgent, rtaAgentId, flags);
  const rtaAgent = () => pmmApi.getServerAgent(rtaAgentId);

  test.beforeAll(async ({}) => {
    const result = await cli.exec('docker ps --format \'{{.Names}}\' | grep mysql_pmm_ | head -1');
    await result.outContains('mysql_pmm', 'MySQL docker container should exist. please run pmm-framework with --database mysql');
    containerName = result.stdout.trim();
    await requirePmmClient(containerName, '3.12.0');

    setupStarted = true;
    serviceId = await pmmAdmin.addMySQLService(containerName, serviceName, 'perfschema', () => {});
    exporterId = (await pmmAdmin.mysqlAgentIds(containerName, serviceId)).exporterId;
    expect(exporterId, `mysqld_exporter of ${serviceName} not found`).toBeTruthy();
    const pmmAgentId = (await pmmAdmin.listAgents(containerName)).find((agent) => agent.agent_type === 'AGENT_TYPE_PMM_AGENT')?.agent_id;
    expect(pmmAgentId, `pmm-agent of ${containerName} not found`).toBeTruthy();

    const output = await cli.exec(`docker exec ${containerName} pmm-admin inventory add agent rta-mysql-agent ${pmmAgentId} ${serviceId} root --password=${mysqlPassword}`);
    await output.assertSuccess();
    await output.outContains('Real-Time Analytics MySQL agent added.');
    rtaAgentId = output.stdout.match(/^Agent ID\s*:\s*(\S+)/m)?.[1] ?? '';
    expect(rtaAgentId, `Agent ID not found in: ${output.stdout}`).toBeTruthy();
    await pmmAdmin.expectAgentsRunning(containerName, [rtaAgentId], true);
  });

  // The other @mysql specs run on this container next.
  test.afterAll(async ({}) => {
    if (!setupStarted) return;

    await pmmCli.runEach([
      async () => {
        if (pmmAgentListenPortChanged) await pmmCli.setPmmAgentListenPort(containerName, 7778, 7777);
      },
      async () => {
        if (secureTransportRequired) await (await mysql('SET GLOBAL require_secure_transport=OFF;')).assertSuccess();
      },
      async () => {
        if ((await pmmAdmin.listServices(containerName)).some((service) => service.service_name === serviceName)) {
          await pmmAdmin.removeMySQLService(containerName, serviceName);
        }
      },
      async () => (await mysql(`DROP USER IF EXISTS '${newUsername}'@'%';`)).assertSuccess(),
    ]);
  });

  test('PMM-T0001 - Verify RTA MySQL Change agent username and password', async ({}) => {
    await (await mysql(`DROP USER IF EXISTS '${newUsername}'@'%'; CREATE USER '${newUsername}'@'%' IDENTIFIED BY '${newPassword}-wrong'; GRANT ALL PRIVILEGES ON *.* TO '${newUsername}'@'%';`)).assertSuccess();
    await cli.expectFailure(await cli.exec(change(`--username=${newUsername} --password=${newPassword}`)), `Access denied for user '${newUsername}'`);
    expect((await rtaAgent()).username, 'A rejected change replaced the username').toEqual('root');

    await (await mysql(`ALTER USER '${newUsername}'@'%' IDENTIFIED BY '${newPassword}';`)).assertSuccess();
    await cli.execUntilPersisted(
      [change(`--username=${newUsername} --password=${newPassword}`)],
      ['Real-Time Analytics MySQL agent configuration updated.', `Username : ${newUsername}`, '- updated username', '- updated password'],
      async () => {
        expect((await rtaAgent()).username, 'Username was not persisted on the rta_mysql_agent').toEqual(newUsername);
      },
    );

    await pmmAdmin.expectAgentsRunning(containerName, [rtaAgentId], true);
  });

  test('PMM-T0002 - Verify RTA MySQL Change agent output does not print the password', async ({}) => {
    for (const json of ['', ' --json']) {
      const output = await cli.exec(change(`--password=${newPassword}${json}`));
      await output.assertSuccess();

      expect(`${output.stdout}${output.stderr.text}`, `Output${json} prints the password`).not.toContain(newPassword);
    }
  });

  test('PMM-T0003 - Verify RTA MySQL Change agent custom labels are added, overwritten and removed', async ({}) => {
    await cli.execUntilPersisted(
      [change('--custom-labels=env=qa_testing_rta,team=pmm_qa')],
      ['Custom labels : env=qa_testing_rta, team=pmm_qa', '- updated custom labels'],
      async () => {
        expect((await rtaAgent()).custom_labels, 'Custom labels were not persisted on the rta_mysql_agent').toEqual({ env: 'qa_testing_rta', team: 'pmm_qa' });
      },
    );

    // The new set replaces the old one rather than merging into it.
    await cli.execUntilPersisted(
      [change('--custom-labels=env=qa_overwritten')],
      ['Custom labels : env=qa_overwritten', '- updated custom labels'],
      async () => {
        expect((await rtaAgent()).custom_labels, 'Custom labels were not overwritten on the rta_mysql_agent').toEqual({ env: 'qa_overwritten' });
      },
    );

    await cli.execUntilPersisted(
      [change('--custom-labels=')],
      ['Custom labels : (none)', '- custom labels are removed'],
      async () => {
        expect((await rtaAgent()).custom_labels ?? {}, 'Custom labels were not removed from the rta_mysql_agent').toEqual({});
      },
    );
  });

  test('PMM-T0004 - Verify RTA MySQL Change agent log level', async ({}) => {
    // Unlike mysqld_exporter, the RTA agent also takes the fatal log level.
    for (const level of ['fatal', 'debug']) {
      await cli.execUntilPersisted(
        [change(`--log-level=${level}`)],
        [`Log level : ${level}`, `- changed log level to ${level}`],
        async () => {
          expect((await rtaAgent()).log_level, `Log level ${level} was not persisted on the rta_mysql_agent`).toEqual(`LOG_LEVEL_${level.toUpperCase()}`);
        },
      );
    }

    await pmmAdmin.expectAgentsRunning(containerName, [rtaAgentId], true);
  });

  test('PMM-T0005 - Verify RTA MySQL Change agent debug trace and json', async ({}) => {
    const output = await cli.exec(change('--debug --trace --json'));
    await output.assertSuccess();

    const json = JSON.parse(output.stdout.slice(output.stdout.indexOf('{'))) as { rta_mysql_agent?: { agent_id?: string } };
    expect(json.rta_mysql_agent?.agent_id, `--json output: ${output.stdout}`).toEqual(rtaAgentId);
  });

  test('PMM-T0006 - Verify RTA MySQL Change agent collect interval', async ({}) => {
    const collectInterval = '5s';

    await cli.execUntilPersisted(
      [change(`--collect-interval=${collectInterval}`)],
      [`Collect interval : ${collectInterval}`, `- changed collect interval to ${collectInterval}`],
      async () => {
        const rtaOptions = (await rtaAgent()).rta_options as { collect_interval?: string } | undefined;
        expect(rtaOptions?.collect_interval, 'Collect interval was not persisted on the rta_mysql_agent').toEqual(collectInterval);
      },
    );

    // The agent is the service's RTA session, so the session reports the interval too.
    const session = (await pmmApi.listRtaSessions()).find((item) => item.service_id === serviceId);
    expect(session?.collect_interval, `RTA session of ${serviceName}`).toEqual(collectInterval);

    await cli.expectFailure(await cli.exec(change('--collect-interval=0s')), 'value must be greater than or equal to 1s');
    await cli.expectFailure(await cli.exec(change('--collect-interval=abc')), '--collect-interval: expected duration but got "abc"');
    expect(((await rtaAgent()).rta_options as { collect_interval?: string }).collect_interval, 'A rejected interval replaced the stored one').toEqual(collectInterval);

    await pmmAdmin.expectAgentsRunning(containerName, [rtaAgentId], true);
  });

  test('PMM-T0007 - Verify RTA MySQL Change agent leaves fields that are not passed unchanged', async ({}) => {
    const ignored = ['log_level', 'status'];
    const without = (agent: Record<string, unknown>) => Object.fromEntries(Object.entries(agent).filter(([key]) => !ignored.includes(key)));
    const before = without(await rtaAgent());

    await cli.execUntilPersisted(
      [change('--log-level=error')],
      ['- changed log level to error'],
      async () => {
        expect((await rtaAgent()).log_level).toEqual('LOG_LEVEL_ERROR');
      },
    );

    expect(without(await rtaAgent()), 'rta_mysql_agent fields changed').toEqual(before);
  });

  test('PMM-T0008 - Verify RTA MySQL Change agent rejects an unknown agent ID, the wrong agent type and an invalid log level', async ({}) => {
    const unknownId = '00000000-0000-0000-0000-000000000000';

    await cli.expectFailure(
      await cli.exec(pmmAdmin.inventoryChangeAgent(containerName, pmmAdmin.ChangeAgentType.RtaMysqlAgent, unknownId, '--log-level=info')),
      `Agent with ID ${unknownId} not found.`,
    );
    await cli.expectFailure(
      await cli.exec(pmmAdmin.inventoryChangeAgent(containerName, pmmAdmin.ChangeAgentType.RtaMysqlAgent, exporterId, '--log-level=info')),
      `Agent with ID ${exporterId} has type mysqld_exporter, expected rta-mysql-agent.`,
    );
    await cli.expectFailure(
      await cli.exec(pmmAdmin.inventoryChangeAgent(containerName, pmmAdmin.ChangeAgentType.MysqldExporter, rtaAgentId, '--log-level=info')),
      `Agent with ID ${rtaAgentId} has type rta-mysql-agent, expected mysqld_exporter.`,
    );
    await cli.expectFailure(await cli.exec(change('--log-level=foo')), '--log-level must be one of "debug","info","warn","error","fatal" but got "foo"');
  });

  test('PMM-T0009 - Verify RTA MySQL Change agent enable true false', async ({}) => {
    test.setTimeout(9 * 60_000);
    const agents = [{ type: pmmAdmin.ChangeAgentType.RtaMysqlAgent, id: rtaAgentId }];

    for (const flag of ['--enable=false', '--enable=true', '--enable=false', '--enable']) {
      const running = flag !== '--enable=false';
      await pmmAdmin.setEnabledUntilPersisted(containerName, agents, flag, running ? '- enabled agent' : '- disabled agent', running);
    }
  });

  test('PMM-T0010 - Verify RTA session start and stop reuse the RTA MySQL agent that pmm-admin added and changed', async ({}) => {
    test.setTimeout(5 * 60_000);
    const rtaAgentsOfService = async () => (await pmmAdmin.listAgents(containerName))
      .filter((agent) => agent.service_id === serviceId && agent.agent_type === 'AGENT_TYPE_RTA_MYSQL_AGENT')
      .map((agent) => agent.agent_id);

    await pmmApi.stopRtaSession(serviceId);
    await pmmAdmin.expectAgentsRunning(containerName, [rtaAgentId], false);
    expect((await rtaAgent()).disabled, 'Stopping the session did not disable the rta_mysql_agent').toBe(true);

    const session = await pmmApi.startRtaSession(serviceId);
    expect(session.collect_interval, 'The session lost the collect interval set by change agent').toEqual('5s');
    await pmmAdmin.expectAgentsRunning(containerName, [rtaAgentId], true);
    expect(await rtaAgentsOfService(), 'Starting the session created another RTA agent').toEqual([rtaAgentId]);
    expect((await rtaAgent()).username, 'Starting the session replaced the credentials set by change agent').toEqual(newUsername);
  });

  test('PMM-T0011 - Verify RTA MySQL Change agent skip connection check', async ({}) => {
    test.setTimeout(5 * 60_000);
    const rtaStatus = async () => {
      const line = (await cli.exec(`docker exec ${containerName} pmm-admin status`)).getStdOutLines().find((item) => item.includes(rtaAgentId));
      expect(line, `pmm-agent does not report ${rtaAgentId}`).toBeTruthy();

      return line!;
    };
    const active = /\b(Starting|Running|Stopping)\b/;

    await cli.expectFailure(await cli.exec(change('--password=invalid_skip_check_password')), `Access denied for user '${newUsername}'`);

    await cli.execUntilPersisted(
      [change('--password=invalid_skip_check_password --skip-connection-check')],
      ['agent configuration updated.', '- updated password'],
      async () => {
        await expect(async () => {
          expect(await rtaStatus(), 'The RTA agent still runs with the invalid password').not.toMatch(active);
        }).toPass({ intervals: [2_000], timeout: 30_000 });
        // A restart with a working password only passes through no status on its way to Running.
        await sleep(5_000);
        expect(await rtaStatus(), 'The RTA agent started again, so its password still works').not.toMatch(active);
      },
      90_000,
    );

    await cli.execUntilPersisted(
      [change(`--password=${newPassword}`)],
      ['- updated password'],
      () => pmmAdmin.expectAgentsRunning(containerName, [rtaAgentId], true, 30_000),
      150_000,
    );
  });

  test('PMM-T0012 - Verify RTA MySQL Change agent tls', async ({}) => {
    test.setTimeout(10 * 60_000);
    // mysqld generates its own CA and client certificates in the datadir on first start. Their PEM files
    // carry a NUL byte, which change agent does not strip, so the CA fails to save (22P05).
    await (await cli.exec(`docker exec ${containerName} sh -c "mkdir -p /certs && for f in ca client-cert client-key; do tr -d '\\000' < /var/lib/mysql/\\$f.pem > /certs/\\$f.pem; done"`)).assertSuccess();
    const tlsFlags = '--tls --tls-skip-verify --tls-ca-file=/certs/ca.pem --tls-cert-file=/certs/client-cert.pem --tls-key-file=/certs/client-key.pem';

    secureTransportRequired = true;
    await (await mysql('SET GLOBAL require_secure_transport=ON;')).assertSuccess();

    await cli.execUntilPersisted(
      [change(tlsFlags)],
      ['TLS enabled : true', 'Skip TLS verification : true', '- enabled TLS', '- updated TLS CA certificate', '- updated TLS certificate', '- updated TLS key'],
      async () => {
        const agent = await rtaAgent();
        expect(agent.tls, 'TLS was not persisted on the rta_mysql_agent').toBe(true);
        expect(agent.tls_skip_verify, 'TLS skip verification was not persisted on the rta_mysql_agent').toBe(true);
      },
      120_000,
    );
    await pmmAdmin.expectAgentsRunning(containerName, [rtaAgentId], true, 120_000);

    // The connection check of the change follows the new TLS setting, so mysqld refuses it without TLS.
    await cli.expectFailure(await cli.exec(change('--tls=false')), 'Connections using insecure transport are prohibited');
    expect((await rtaAgent()).tls, 'A rejected change turned TLS off').toBe(true);

    await (await mysql('SET GLOBAL require_secure_transport=OFF;')).assertSuccess();
    secureTransportRequired = false;

    await cli.execUntilPersisted(
      [change('--tls=false --tls-skip-verify=false')],
      ['TLS enabled : false', '- disabled TLS', '- disabled TLS skip verification'],
      async () => {
        const agent = await rtaAgent();
        expect(agent.tls, 'TLS is still on for the rta_mysql_agent').toBe(false);
        expect(agent.tls_skip_verify, 'TLS skip verification is still on for the rta_mysql_agent').toBe(false);
      },
      120_000,
    );
    await pmmAdmin.expectAgentsRunning(containerName, [rtaAgentId], true, 120_000);
  });

  test('PMM-T0013 - Verify RTA MySQL Change agent pmm-agent listen port', async ({}) => {
    pmmAgentListenPortChanged = true;
    await pmmCli.setPmmAgentListenPort(containerName, 7777, 7778);

    await cli.execUntilPersisted(
      [change('--log-level=info --pmm-agent-listen-port=7778')],
      ['- changed log level to info'],
      async () => {
        expect((await rtaAgent()).log_level, 'Log level was not persisted on the rta_mysql_agent').toEqual('LOG_LEVEL_INFO');
      },
    );
  });

  test('PMM-T0014 - Verify RTA MySQL Change agent server URL and server insecure TLS', async ({}) => {
    const serverUrl = cli.shellQuote(`https://admin:${encodeURIComponent(adminPassword)}@pmm-server:8443/`);

    await cli.expectFailure(await cli.exec(change(`--server-url=${serverUrl} --pmm-agent-listen-port=7778`)), 'tls: failed to verify certificate:');

    const output = await cli.exec(change(`--server-url=${serverUrl} --server-insecure-tls --pmm-agent-listen-port=7778`));
    await output.assertSuccess();
    await output.outContains('agent configuration updated.');
  });
});
