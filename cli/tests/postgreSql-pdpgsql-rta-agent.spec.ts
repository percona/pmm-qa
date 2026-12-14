import { expect, requirePmmClient, test } from '@helpers/test';
import * as cli from '@helpers/cli-helper';
import * as pmmAdmin from '@helpers/pmm-admin';
import * as pmmApi from '@helpers/pmm-api-helper';
import * as pmmCli from '@helpers/pmm-cli-helper';
import * as pg from '@helpers/postgresql';

let containerName: string;

// pmm-admin has no add or change agent command for the RTA PostgreSQL agent: PMM Server creates it when the service's RTA
// session starts, and pmm-admin update postgresql is what changes its credentials and log level.
test.describe('PD PostgreSQL RTA PostgreSQL agent in pmm-admin', { tag: '@pdpgsql-rta-agent' }, () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ pmmClientContainer: async ({}, use) => use(containerName) });

  const serviceName = 'pdpgsql_rta_agent_service';
  const newUsername = 'new_rta_pg_username';
  const newPassword = 'new_rta_pg_user_password';

  let setupStarted = false;
  let serviceId: string;
  let exporterId: string;
  let rtaAgentId: string;

  const rtaAgent = () => pmmApi.getServerAgent(rtaAgentId);
  const rtaAgentsOfService = async () => (await pmmAdmin.listAgents(containerName))
    .filter((agent) => agent.service_id === serviceId && agent.agent_type === 'AGENT_TYPE_RTA_POSTGRESQL_AGENT')
    .map((agent) => agent.agent_id);

  test.beforeAll(async ({}) => {
    const result = await cli.exec('docker ps --format \'{{.Names}}\' | grep \'^pdpgsql_pmm_\' | head -1');
    await result.outContains('pdpgsql_pmm', 'PDPGSQL docker container should exist. please run pmm-framework with --database pdpgsql');
    containerName = result.stdout.trim();
    await requirePmmClient(containerName, '3.12.0');

    setupStarted = true;
    await (await cli.exec(`docker exec ${containerName} pmm-admin remove postgresql ${serviceName} || true`)).assertSuccess();
    const output = await cli.exec(`docker exec ${containerName} pmm-admin add postgresql --query-source=none --username=pmm --password=pmm ${serviceName} 127.0.0.1:5432`);
    await output.assertSuccess();
    serviceId = output.stdout.match(/Service ID\s*:\s*(\S+)/)?.[1] ?? '';
    expect(serviceId, `Service ID not found in: ${output.stdout}`).toBeTruthy();
    exporterId = (await pmmAdmin.pgAgentIds(containerName, serviceId)).exporterId;
    expect(exporterId, `postgres_exporter of ${serviceName} not found`).toBeTruthy();

    await (await pg.psql(
      containerName,
      `DROP ROLE IF EXISTS ${newUsername}`,
      `CREATE ROLE ${newUsername} WITH LOGIN PASSWORD '${newPassword}' IN ROLE pg_monitor`,
    )).assertSuccess();
  });

  // The other pdpgsql specs run on this container next.
  test.afterAll(async ({}) => {
    if (!setupStarted) return;

    await pmmCli.runEach([
      async () => {
        if (serviceId) await pmmApi.stopRtaSession(serviceId);
      },
      async () => {
        if ((await pmmAdmin.listServices(containerName)).some((service) => service.service_name === serviceName)) {
          await pmmAdmin.removePGService(containerName, serviceName);
        }
      },
      async () => (await pg.psql(containerName, `DROP ROLE IF EXISTS ${newUsername}`)).assertSuccess(),
    ]);
  });

  test('PMM-T0101 - Verify an RTA session creates a running RTA PostgreSQL agent that pmm-admin lists', async ({}) => {
    expect(await rtaAgentsOfService(), `${serviceName} has an RTA agent before its first session`).toEqual([]);

    const session = await pmmApi.startRtaSession(serviceId);
    expect(session.service_type).toEqual('SERVICE_TYPE_POSTGRESQL_SERVICE');

    await expect(async () => {
      [rtaAgentId] = await rtaAgentsOfService();
      expect(rtaAgentId, `pmm-admin list shows no rta_postgresql_agent for ${serviceName}`).toBeTruthy();
    }).toPass({ intervals: [2_000], timeout: 30_000 });
    await pmmAdmin.expectAgentsRunning(containerName, [rtaAgentId], true);

    const output = await cli.exec(`docker exec ${containerName} pmm-admin inventory list agents --agent-type=rta-postgresql-agent`);
    await output.assertSuccess();
    expect(output.getStdOutLines().find((line) => line.includes(rtaAgentId)), 'Agent type filter does not list the agent').toMatch(/^rta_postgresql_agent\s+Running\b/);

    // PMM Server takes the credentials and TLS settings of the service's postgres_exporter.
    const exporter = await pmmApi.getServerAgent(exporterId);
    const agent = await rtaAgent();
    expect(agent.username).toEqual(exporter.username);
    expect(agent.tls).toEqual(exporter.tls);
    expect(agent.tls_skip_verify).toEqual(exporter.tls_skip_verify);
    expect((agent.rta_options as { collect_interval?: string }).collect_interval).toEqual(session.collect_interval);
  });

  test('PMM-T0102 - Verify stopping and starting the RTA session disables and enables the same RTA PostgreSQL agent', async ({}) => {
    await pmmApi.stopRtaSession(serviceId);
    await pmmAdmin.expectAgentsRunning(containerName, [rtaAgentId], false);
    expect((await rtaAgent()).disabled, 'Stopping the session did not disable the rta_postgresql_agent').toBe(true);
    expect((await pmmApi.listRtaSessions()).map((session) => session.service_id), 'A stopped session is still listed').not.toContain(serviceId);

    await pmmApi.startRtaSession(serviceId);
    await pmmAdmin.expectAgentsRunning(containerName, [rtaAgentId], true);
    expect(await rtaAgentsOfService(), 'Starting the session again created another RTA agent').toEqual([rtaAgentId]);
  });

  test('PMM-T0103 - Verify pmm-admin update postgresql changes the credentials and log level of the RTA PostgreSQL agent', async ({}) => {
    test.setTimeout(5 * 60_000);
    await pmmAdmin.updateServiceUntilPersisted(
      containerName,
      'postgresql',
      `--service-id=${serviceId} --username=${newUsername} --password=${newPassword} --log-level=debug`,
      async () => {
        const agent = await rtaAgent();
        expect(agent.username, 'Username did not reach the rta_postgresql_agent').toEqual(newUsername);
        expect(agent.log_level, 'Log level did not reach the rta_postgresql_agent').toEqual('LOG_LEVEL_DEBUG');
      },
    );

    await pmmAdmin.expectAgentsRunningResyncingStatus(containerName, [rtaAgentId]);
    expect((await pmmApi.listRtaSessions()).find((session) => session.service_id === serviceId)?.status).toEqual('SESSION_STATUS_RUNNING');
  });

  test('PMM-T0104 - Verify pmm-admin inventory change agent refuses an RTA PostgreSQL agent ID for other agent types', async ({}) => {
    await cli.expectFailure(
      await cli.exec(pmmAdmin.inventoryChangeAgent(containerName, pmmAdmin.ChangeAgentType.RtaMysqlAgent, rtaAgentId, '--log-level=info')),
      `Agent with ID ${rtaAgentId} has type rta-postgresql-agent, expected rta-mysql-agent.`,
    );
    await cli.expectFailure(
      await cli.exec(pmmAdmin.inventoryChangeAgent(containerName, pmmAdmin.ChangeAgentType.PostgresExporter, rtaAgentId, '--log-level=info')),
      `Agent with ID ${rtaAgentId} has type rta-postgresql-agent, expected postgres_exporter.`,
    );
    expect((await rtaAgent()).log_level, 'A rejected change replaced the log level').toEqual('LOG_LEVEL_DEBUG');
  });

  test('PMM-T0105 - Verify pmm-admin inventory remove agent removes the RTA PostgreSQL agent and the next session creates a new one', async ({}) => {
    const output = await cli.exec(`docker exec ${containerName} pmm-admin inventory remove agent ${rtaAgentId}`);
    await output.assertSuccess();
    await output.outContains('Agent removed.');

    expect(await rtaAgentsOfService(), 'The removed agent is still listed').toEqual([]);
    expect((await pmmApi.listRtaSessions()).map((session) => session.service_id), 'The session of the removed agent is still listed').not.toContain(serviceId);

    const removedAgentId = rtaAgentId;
    await pmmApi.startRtaSession(serviceId);
    await expect(async () => {
      [rtaAgentId] = await rtaAgentsOfService();
      expect(rtaAgentId, 'The new session created no rta_postgresql_agent').toBeTruthy();
    }).toPass({ intervals: [2_000], timeout: 30_000 });
    expect(rtaAgentId, 'The new session brought back the removed agent').not.toEqual(removedAgentId);
    await pmmAdmin.expectAgentsRunning(containerName, [rtaAgentId], true);
    expect((await rtaAgent()).username, 'The new agent did not take the updated credentials').toEqual(newUsername);
  });
});
