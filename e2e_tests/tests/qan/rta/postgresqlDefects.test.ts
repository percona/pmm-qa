import AdmZip from 'adm-zip';
import pmmTest from '@fixtures/pmmTest';
import apiEndpoints from '@helpers/apiEndpoints';
import { CleanupStep, runCleanups } from '@helpers/cleanup.helper';
import GrafanaHelper from '@helpers/grafana.helper';
import { Timeouts } from '@helpers/timeouts';
import { ServiceType } from '@interfaces/inventory';
import { RtaQueriesBody } from '@interfaces/qan';
import { expect } from '@playwright/test';

const pdpgsqlService = '^pdpgsql_pmm_\\d+_1_\\d+$';
const pgsqlService = '^pgsql_pgss_pmm_\\d+_service_';
const rtaAgentType = 'AGENT_TYPE_RTA_POSTGRESQL_AGENT';
const cleanups: CleanupStep[] = [];
const serviceIds: string[] = [];

pmmTest.beforeEach(async ({ api, grafanaHelper }) => {
  await grafanaHelper.authorize();
  await api.realTimeAnalyticsApi.stopAllSessions();
});

pmmTest.afterEach(async ({ api, postgresqlHelper }) => {
  await runCleanups([
    ['stop sessions', () => api.realTimeAnalyticsApi.stopAllSessions()],
    ['close psql sessions', () => postgresqlHelper.closeSessions()],
    ...serviceIds
      .splice(0)
      .map((id): CleanupStep => [`remove service ${id}`, () => api.managementApi.removeService(id)]),
    ...cleanups.splice(0).toReversed(),
  ]);
});

pmmTest(
  'Verify a Real-Time Analytics session that failed to start recovers once PostgreSQL is back @pg-rta-defects',
  async ({ api, page, postgresqlHelper, queryAnalytics }) => {
    const { rta } = queryAnalytics;
    const marker = 'rta_recover_marker';
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);

    await pmmTest.step('Stop PostgreSQL and verify it refuses connections', async () => {
      cleanups.push(['start PostgreSQL', () => postgresqlHelper.serverAction(pdpgsql.node_name, 'start')]);
      postgresqlHelper.serverAction(pdpgsql.node_name, 'stop');

      expect(postgresqlHelper.acceptsConnections(pdpgsql.node_name), 'PostgreSQL accepts connections').toBe(
        false,
      );
    });

    await pmmTest.step('Start a session for the TCP service and verify it cannot connect', async () => {
      await page.goto(queryAnalytics.url);
      await queryAnalytics.switchTab(queryAnalytics.tabNames.realTime);
      await rta.inputs.clusterService.click();
      await queryAnalytics.startSessionFromSelection([pdpgsql.service_id]);

      await expect(queryAnalytics.messages.rtaSessionStarted).toBeVisible();

      await page.goto(queryAnalytics.rtaSessionsUrl);

      await expect(rta.builders.sessionStatus(pdpgsql.service_name)).toHaveText('Error', {
        timeout: Timeouts.THIRTY_SECONDS,
      });

      await rta.builders.sessionStatusMessage(pdpgsql.service_name).hover();

      await expect(rta.elements.sessionStatusMessageTooltip).toHaveText(rta.expectedTexts.cannotConnect);
    });

    const session = await pmmTest.step('Start PostgreSQL and run a long query', async () => {
      postgresqlHelper.serverAction(pdpgsql.node_name, 'start');

      const marked = await postgresqlHelper.openSession(pdpgsql.node_name);

      void marked.run(`SELECT '${marker}', pg_sleep(600);`);

      await expect
        .poll(() => postgresqlHelper.getActivity(pdpgsql.node_name, marker), {
          message: 'one backend runs the long query',
          timeout: Timeouts.TEN_SECONDS,
        })
        .toEqual([expect.objectContaining({ pid: marked.pid })]);

      return marked;
    });

    await pmmTest.step('Verify the session runs again within 30 seconds', async () => {
      await page.mouse.move(0, 0);

      await expect(async () => {
        await page.reload();

        await expect(rta.builders.sessionStatus(pdpgsql.service_name)).toHaveText(
          rta.expectedTexts.runningFor,
          {
            timeout: Timeouts.FIVE_SECONDS,
          },
        );
      }).toPass({ timeout: Timeouts.THIRTY_SECONDS + Timeouts.TEN_SECONDS });
    });

    await pmmTest.step('Open the live table and verify it lists the long query', async () => {
      await rta.builders.sessionLink(pdpgsql.service_name).click();
      await rta.setQueryTextFilter(marker);

      await expect(rta.builders.rowByOperation(session.pid, marker)).toBeVisible({
        timeout: Timeouts.TEN_SECONDS,
      });
    });
  },
);

pmmTest(
  'Verify Real-Time Analytics starts for a PostgreSQL server with 300 ms network latency @pg-rta-defects',
  async ({ api, cliHelper, dockerHelper, page, postgresqlHelper, queryAnalytics }) => {
    const { rta } = queryAnalytics;
    const serviceName = 'rta-latency-pg';
    const marker = 'rta_latency_marker';
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);
    const pgsql = await api.inventoryApi.getServiceDetailsByRegex(pgsqlService);
    const serviceId = postgresqlHelper.addService(
      pgsql.node_name,
      `--username=pmm --password=pmm --query-source=none ${serviceName} ${pdpgsql.node_name}:5432`,
    );

    serviceIds.push(serviceId);

    await pmmTest.step(
      'Add 300 ms latency to the pdpgsql container and verify a round trip takes that long',
      async () => {
        dockerHelper.addNetworkDelay(pdpgsql.node_name, 300);
        cleanups.push(['remove the latency', () => dockerHelper.removeNetworkDelay(pdpgsql.node_name)]);

        expect(
          dockerHelper.pingMs(pgsql.node_name, pdpgsql.node_name),
          'round trip in ms',
        ).toBeGreaterThanOrEqual(300);
      },
    );

    await pmmTest.step('Start a session for the service and verify it runs', async () => {
      await page.goto(queryAnalytics.url);
      await queryAnalytics.switchTab(queryAnalytics.tabNames.realTime);
      await rta.inputs.clusterService.click();
      await queryAnalytics.startSessionFromSelection([serviceId]);

      await expect(queryAnalytics.messages.rtaSessionStarted).toBeVisible();
      await expect
        .poll(() => cliHelper.getPmmAdminAgentStatus(pgsql.node_name, serviceId, rtaAgentType), {
          message: 'the Real-Time Analytics agent runs',
          timeout: Timeouts.THIRTY_SECONDS,
        })
        .toBe('RUNNING');

      await page.goto(queryAnalytics.rtaSessionsUrl);

      await expect(rta.builders.sessionStatus(serviceName)).toHaveText(rta.expectedTexts.runningFor);
    });

    const session = await postgresqlHelper.openSession(pdpgsql.node_name);

    await pmmTest.step('Run a long query and verify the live table lists it within 10 seconds', async () => {
      void session.run(`SELECT '${marker}', pg_sleep(600);`);
      await rta.builders.sessionLink(serviceName).click();
      await rta.setQueryTextFilter(marker);

      await expect(rta.builders.rowByOperation(session.pid, marker)).toBeVisible({
        timeout: Timeouts.TEN_SECONDS,
      });
    });
  },
);

pmmTest(
  'Verify Real-Time Analytics shows an error when collecting live queries fails during a session @pg-rta-defects',
  async ({ api, page, postgresqlHelper, queryAnalytics }) => {
    const { rta } = queryAnalytics;
    const marker = 'rta_idle_marker';
    const endRtaConnection =
      "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE usename = 'pmm' AND query LIKE 'WITH pmm_agent_rta%';";
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);
    const sessionError = rta.elements.realTimeTableRow.filter({
      hasText: rta.expectedTexts.sessionError(pdpgsql.service_name, ''),
    });

    await pmmTest.step('Open the live table of a session for the TCP service', async () => {
      const response = await api.realTimeAnalyticsApi.startRealTimeAnalytics(pdpgsql.service_id);

      expect(response.status(), await response.text()).toBe(200);

      await page.goto(rta.getUrlWithServices([pdpgsql.service_id]));

      await expect(rta.elements.realTimeTable).toBeVisible();
    });

    await pmmTest.step('Run three long queries and verify the live table lists them', async () => {
      for (let index = 0; index < 3; index++) {
        void (await postgresqlHelper.openSession(pdpgsql.node_name)).run(
          `SELECT '${marker}', pg_sleep(600);`,
        );
      }

      await rta.setQueryTextFilter(marker);

      await expect(rta.builders.rowByQueryText(marker)).toHaveCount(3, { timeout: Timeouts.TEN_SECONDS });
    });

    await pmmTest.step(
      "Change the monitoring user's password, end the agent's connection and verify the error within 40 seconds",
      async () => {
        cleanups.push([
          'restore role pmm',
          () =>
            postgresqlHelper.query(
              pdpgsql.node_name,
              "ALTER ROLE pmm PASSWORD 'pmm'; ALTER ROLE pmm RESET statement_timeout;",
            ),
        ]);

        expect(postgresqlHelper.query(pdpgsql.node_name, "ALTER ROLE pmm PASSWORD 'rta-wrong';")).toBe(
          'ALTER ROLE',
        );
        expect(postgresqlHelper.query(pdpgsql.node_name, endRtaConnection)).toBe('1');

        await expect(sessionError).toContainText(rta.expectedTexts.passwordAuthenticationFailed, {
          timeout: Timeouts.THIRTY_SECONDS + Timeouts.TEN_SECONDS,
        });
      },
    );

    await pmmTest.step('Verify All sessions lists the session with status Error', async () => {
      await rta.buttons.allSessions.click();

      await expect(rta.builders.sessionStatus(pdpgsql.service_name)).toHaveText('Error');
    });

    await pmmTest.step(
      'Restore the password, set a 5 ms statement timeout, end the connection and verify the error within 40 seconds',
      async () => {
        expect(postgresqlHelper.query(pdpgsql.node_name, "ALTER ROLE pmm PASSWORD 'pmm';")).toBe(
          'ALTER ROLE',
        );
        expect(
          postgresqlHelper.query(pdpgsql.node_name, "ALTER ROLE pmm SET statement_timeout = '5ms';"),
        ).toBe('ALTER ROLE');
        expect(
          postgresqlHelper.query(pdpgsql.node_name, endRtaConnection),
          'connections ended: none while the wrong password kept the agent out, or its new one',
        ).toMatch(/^[01]$/);

        await rta.builders.sessionLink(pdpgsql.service_name).click();

        await expect(sessionError).toContainText(rta.expectedTexts.statementTimeout, {
          timeout: Timeouts.THIRTY_SECONDS + Timeouts.TEN_SECONDS,
        });
      },
    );
  },
);

pmmTest(
  "Verify Real-Time Analytics keeps working after the PostgreSQL service's password is changed with pmm-admin @pg-rta-defects",
  async ({ api, cliHelper, page, postgresqlHelper, queryAnalytics }) => {
    const { rta } = queryAnalytics;
    const role = 'rta_pw';
    const serviceName = 'rta-pw-pg';
    const marker = 'rta_pw_marker';
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);

    postgresqlHelper.query(
      pdpgsql.node_name,
      `CREATE ROLE ${role} LOGIN PASSWORD '${role}1' IN ROLE pg_monitor;`,
    );
    cleanups.push([
      `drop role ${role}`,
      () => postgresqlHelper.query(pdpgsql.node_name, `DROP ROLE IF EXISTS ${role};`),
    ]);

    const serviceId = postgresqlHelper.addService(
      pdpgsql.node_name,
      `--username=${role} --password=${role}1 --query-source=none ${serviceName} 127.0.0.1:5432`,
    );

    serviceIds.push(serviceId);

    await pmmTest.step('Start a session for the service and verify it runs', async () => {
      await page.goto(queryAnalytics.url);
      await queryAnalytics.switchTab(queryAnalytics.tabNames.realTime);
      await rta.inputs.clusterService.click();
      await queryAnalytics.startSessionFromSelection([serviceId]);

      await expect(queryAnalytics.messages.rtaSessionStarted).toBeVisible();

      await page.goto(queryAnalytics.rtaSessionsUrl);

      await expect(rta.builders.sessionStatus(serviceName)).toHaveText(rta.expectedTexts.runningFor, {
        timeout: Timeouts.THIRTY_SECONDS,
      });
    });

    await pmmTest.step("Change the role's password and update the service with pmm-admin", async () => {
      expect(postgresqlHelper.query(pdpgsql.node_name, `ALTER ROLE ${role} PASSWORD '${role}2';`)).toBe(
        'ALTER ROLE',
      );
      expect(
        postgresqlHelper.updateService(pdpgsql.node_name, `--password=${role}2 ${serviceName}`),
      ).toContain('Service updated');
    });

    await pmmTest.step('Stop the session, start it again after 35 seconds and verify it runs', async () => {
      await rta.builders.sessionStopButton(serviceName).click();
      await rta.buttons.confirmStopSession.click();

      await expect(page).toHaveURL(queryAnalytics.rtaSelectionUrl);

      // eslint-disable-next-line playwright/no-wait-for-timeout -- PMM-16066: Real-Time Analytics returns a stopped session's queries for 30 s after Stop
      await page.waitForTimeout(Timeouts.THIRTY_SECONDS + Timeouts.FIVE_SECONDS);
      await rta.inputs.clusterService.click();
      await queryAnalytics.startSessionFromSelection([serviceId]);

      await expect(queryAnalytics.messages.rtaSessionStarted).toBeVisible();
      await expect
        .poll(() => cliHelper.getPmmAdminAgentStatus(pdpgsql.node_name, serviceId, rtaAgentType), {
          message: 'the Real-Time Analytics agent runs',
          timeout: Timeouts.THIRTY_SECONDS,
        })
        .toBe('RUNNING');

      await page.goto(queryAnalytics.rtaSessionsUrl);

      await expect(rta.builders.sessionStatus(serviceName)).toHaveText(rta.expectedTexts.runningFor);
    });

    await pmmTest.step('Run a long query and verify the live table lists it', async () => {
      const session = await postgresqlHelper.openSession(pdpgsql.node_name);

      void session.run(`SELECT '${marker}', pg_sleep(600);`);
      await rta.builders.sessionLink(serviceName).click();
      await rta.setQueryTextFilter(marker);

      await expect(rta.builders.rowByOperation(session.pid, marker)).toBeVisible({
        timeout: Timeouts.TEN_SECONDS,
      });
    });
  },
);

pmmTest(
  "Verify a Viewer with access to one PostgreSQL service can't read another service's Real-Time Analytics queries @pg-rta-defects",
  async ({ api, grafanaHelper, page, postgresqlHelper, queryAnalytics, request }) => {
    const { rta } = queryAnalytics;
    const marker = 'rta_lbac_marker';
    const viewer = { password: 'Test1234!rta', username: 'rta-viewer' };
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);
    const pgsql = await api.inventoryApi.getServiceDetailsByRegex(pgsqlService);
    const accessControl = (await api.settingsApi.getSettings()).settings.enable_access_control;

    cleanups.push([
      'restore Access control',
      () => api.settingsApi.updateSettings({ enable_access_control: accessControl }),
    ]);

    for (const service of [pdpgsql, pgsql]) {
      const response = await api.realTimeAnalyticsApi.startRealTimeAnalytics(service.service_id);

      expect(response.status(), await response.text()).toBe(200);
      void (await postgresqlHelper.openSession(service.node_name)).run(`SELECT '${marker}', pg_sleep(600);`);
    }

    const { id: viewerId } = await grafanaHelper.findOrCreateUser(viewer.username, viewer.password);

    cleanups.push([`delete user ${viewer.username}`, () => grafanaHelper.deleteUser(viewerId)]);

    await pmmTest.step('Turn on Access control', async () => {
      await api.settingsApi.enableAccessControl();

      expect((await api.settingsApi.getSettings()).settings.enable_access_control).toBe(true);
    });

    const role = await pmmTest.step(
      'Create an access role that allows only the pdpgsql service',
      async () => {
        const created = await api.accessControlApi.ensureRole({
          filter: `{service_name="${pdpgsql.service_name}"}`,
          title: 'rta-pdpgsql-only',
        });

        cleanups.push([
          `delete role ${created.role_id}`,
          async () =>
            expect(
              (
                await request.delete(`${apiEndpoints.accessControl.roles}/${created.role_id}`, {
                  data: { replacement_role_id: 1, role_id: created.role_id },
                  headers: GrafanaHelper.getAuthHeader(),
                })
              ).status(),
            ).toBe(200),
        ]);

        return created;
      },
    );

    await pmmTest.step('Assign the role to the Viewer and sign in as the Viewer', async () => {
      await api.accessControlApi.assignRole(viewerId, role.role_id);
      await grafanaHelper.signInAs(viewer.username, viewer.password);
    });

    await pmmTest.step('Verify All sessions lists only the pdpgsql session', async () => {
      await page.goto(queryAnalytics.rtaSessionsUrl);

      await expect(rta.builders.sessionRow(pdpgsql.service_name)).toBeVisible();
      await expect(rta.builders.sessionRow(pgsql.service_name)).toHaveCount(0);
    });

    await pmmTest.step(
      'Open the live table by a link that names the pgsql service and verify it shows none of its queries',
      async () => {
        await page.goto(rta.getUrlWithServices([pdpgsql.service_id, pgsql.service_id]));

        await expect(rta.builders.rowByQueryTextAndHost(marker, pdpgsql.service_name)).toBeVisible({
          timeout: Timeouts.TEN_SECONDS,
        });
        await expect(rta.builders.rowByQueryTextAndHost(marker, pgsql.service_name)).toHaveCount(0);
      },
    );

    await pmmTest.step(
      "Verify the API returns none of the pgsql service's queries to the Viewer",
      async () => {
        const response = await api.realTimeAnalyticsApi.searchQueries(
          [pgsql.service_id],
          GrafanaHelper.getAuthHeader(viewer.username, viewer.password),
        );
        const queries = response.ok() ? ((await response.json()) as RtaQueriesBody).queries : [];

        expect([200, 403], await response.text()).toContain(response.status());
        expect(queries.map(({ service_id }) => service_id)).not.toContain(pgsql.service_id);
      },
    );
  },
);

pmmTest(
  'Verify a password in a running PostgreSQL statement is not written to the PMM Server logs @pg-rta-defects',
  async ({ api, page, postgresqlHelper, queryAnalytics, request }) => {
    const { rta } = queryAnalytics;
    const role = 'rta_secret_role';
    const secret = `S3cretRTA${Date.now()}`;
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);

    postgresqlHelper.query(pdpgsql.node_name, `CREATE ROLE ${role} LOGIN;`);
    cleanups.push([
      `drop role ${role}`,
      () => postgresqlHelper.query(pdpgsql.node_name, `DROP ROLE IF EXISTS ${role};`),
    ]);

    const session = await postgresqlHelper.openSession(pdpgsql.node_name);

    await pmmTest.step('Open the live table of a session for the TCP service', async () => {
      const response = await api.realTimeAnalyticsApi.startRealTimeAnalytics(pdpgsql.service_id);

      expect(response.status(), await response.text()).toBe(200);

      await page.goto(rta.getUrlWithServices([pdpgsql.service_id]));

      await expect(rta.elements.realTimeTable).toBeVisible();
    });

    await pmmTest.step(
      "Change the role's password in an open transaction and verify the live table lists it",
      async () => {
        expect(await session.run('BEGIN;')).toBe('BEGIN');
        expect(await session.run(`ALTER ROLE ${role} PASSWORD '${secret}';`)).toBe('ALTER ROLE');

        await rta.setQueryTextFilter(role);

        await expect(rta.builders.idleInTransactionChip(session.pid, role)).toHaveText(
          'idle in transaction',
          {
            timeout: Timeouts.TEN_SECONDS,
          },
        );
      },
    );

    await pmmTest.step('Verify the statement is still listed after 30 seconds', async () => {
      // eslint-disable-next-line playwright/no-wait-for-timeout -- the case keeps the statement in the live table for 30 s of collection batches
      await page.waitForTimeout(Timeouts.THIRTY_SECONDS);

      await expect(rta.builders.idleInTransactionChip(session.pid, role)).toHaveText('idle in transaction');
    });

    await pmmTest.step('Download the logs archive and verify no file holds the password', async () => {
      const response = await request.get(apiEndpoints.server.logs, {
        headers: GrafanaHelper.getAuthHeader(),
      });

      expect(response.status(), response.statusText()).toBe(200);

      const entries = new AdmZip(await response.body()).getEntries();

      expect(
        entries
          .find(({ entryName }) => entryName === 'pmm-managed.log')
          ?.getData()
          .toString('utf8'),
        'pmm-managed logs at debug level, as PMM_DEBUG=1 sets',
      ).toContain(' level=debug ');
      expect(
        entries
          .filter((entry) => entry.getData().toString('utf8').includes(secret))
          .map(({ entryName }) => entryName),
        'log files holding the password',
      ).toEqual([]);
    });
  },
);

pmmTest(
  'Verify starting Real-Time Analytics twice at the same time creates one session @pg-rta-defects',
  async ({ api, page, postgresqlHelper, queryAnalytics }) => {
    const { rta } = queryAnalytics;
    const countRtaConnections =
      "SELECT count(*) FROM pg_stat_activity WHERE query LIKE 'WITH pmm_agent_rta%' AND usename = 'pmm';";
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);
    const services = ['rta-race-1', 'rta-race-2', 'rta-race-3'].map((name) => ({
      id: postgresqlHelper.addService(
        pdpgsql.node_name,
        `--username=pmm --password=pmm --query-source=none ${name} 127.0.0.1:5432`,
      ),
      name,
    }));

    serviceIds.push(...services.map(({ id }) => id));

    await pmmTest.step('Send two start requests at the same time for each service', async () => {
      for (const { id } of services) {
        const responses = await Promise.all([
          api.realTimeAnalyticsApi.startRealTimeAnalytics(id),
          api.realTimeAnalyticsApi.startRealTimeAnalytics(id),
        ]);

        expect(responses.map((response) => response.status())).toEqual([200, 200]);
      }
    });

    await pmmTest.step('Verify All sessions lists each service once', async () => {
      await page.goto(queryAnalytics.rtaSessionsUrl);

      for (const { name } of services) {
        await expect(rta.builders.sessionRow(name)).toHaveCount(1);
      }
    });

    await pmmTest.step(
      'Verify PostgreSQL counts one Real-Time Analytics connection per service',
      async () => {
        await expect
          .poll(() => postgresqlHelper.query(pdpgsql.node_name, countRtaConnections), {
            message: 'Real-Time Analytics connections',
            timeout: Timeouts.TEN_SECONDS,
          })
          .toBe(String(services.length));
      },
    );

    await pmmTest.step('Stop the rta-race-1 session and verify All sessions no longer lists it', async () => {
      await rta.builders.sessionStopButton(services[0].name).click();
      await rta.buttons.confirmStopSession.click();

      await expect(rta.builders.sessionRow(services[0].name)).toHaveCount(0);
    });

    await pmmTest.step('Verify the connection count drops by one within 10 seconds', async () => {
      await expect
        .poll(() => postgresqlHelper.query(pdpgsql.node_name, countRtaConnections), {
          message: 'Real-Time Analytics connections',
          timeout: Timeouts.TEN_SECONDS,
        })
        .toBe(String(services.length - 1));
    });
  },
);

pmmTest(
  "Verify Real-Time Analytics keeps showing other services' queries and errors when one watched service fails @pg-rta-defects",
  async ({ api, cliHelper, dockerHelper, page, postgresqlHelper, queryAnalytics, servicesPage }) => {
    const { rta } = queryAnalytics;
    const marker = 'rta_multi_marker';
    const removedName = 'rta-remove-pg';
    const failingName = 'rta-badpw-pg';
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);
    const pgsql = await api.inventoryApi.getServiceDetailsByRegex(pgsqlService);
    const removedId = postgresqlHelper.addService(
      pgsql.node_name,
      `--username=pmm --password=pmm --query-source=none ${removedName} 127.0.0.1:5432`,
    );

    cleanups.push([
      `remove ${removedName}`,
      () => cliHelper.removeService(pgsql.node_name, ServiceType.postgresql, removedName),
    ]);

    const failingId = postgresqlHelper.addService(
      pdpgsql.node_name,
      `--username=pmm --password=wrong --skip-connection-check --query-source=none ${failingName} ${dockerHelper.getContainerAddress(pdpgsql.node_name)}:5432`,
    );

    serviceIds.push(failingId);

    const session = await postgresqlHelper.openSession(pdpgsql.node_name);
    const removedSession = await postgresqlHelper.openSession(pgsql.node_name);

    for (const id of [pdpgsql.service_id, removedId]) {
      const response = await api.realTimeAnalyticsApi.startRealTimeAnalytics(id);

      expect(response.status(), await response.text()).toBe(200);
    }

    for (const marked of [session, removedSession]) void marked.run(`SELECT '${marker}', pg_sleep(600);`);

    await pmmTest.step('Open the live table of both services and verify it lists both queries', async () => {
      await page.goto(rta.getUrlWithServices([pdpgsql.service_id, removedId]));
      await rta.setQueryTextFilter(marker);

      for (const host of [pdpgsql.service_name, removedName]) {
        await expect(rta.builders.rowByQueryTextAndHost(marker, host)).toBeVisible({
          timeout: Timeouts.TEN_SECONDS,
        });
      }
    });

    await pmmTest.step(`Delete ${removedName} in Inventory with Force mode`, async () => {
      await page.goto(servicesPage.url);
      await servicesPage.deleteService(removedName, true);

      await expect(servicesPage.builders.serviceRow(removedName)).toHaveCount(0);
    });

    await pmmTest.step(
      'Return to the live table and verify the pdpgsql query is still listed and its elapsed time grows',
      async () => {
        await page.goto(rta.getUrlWithServices([pdpgsql.service_id, removedId]));
        await rta.setQueryTextFilter(marker);

        await expect(rta.builders.rowByQueryTextAndHost(marker, pdpgsql.service_name)).toBeVisible({
          timeout: Timeouts.TEN_SECONDS,
        });

        const elapsed = await rta.getElapsedTimeForOperation(session.pid, marker);

        await expect
          .poll(() => rta.getElapsedTimeForOperation(session.pid, marker), {
            message: "the pdpgsql query's elapsed time keeps growing",
            timeout: Timeouts.TEN_SECONDS,
          })
          .toBeGreaterThan(elapsed);
      },
    );

    await pmmTest.step(
      `Start a session for ${failingName}, select it with the pdpgsql service and verify both the query and the error`,
      async () => {
        const response = await api.realTimeAnalyticsApi.startRealTimeAnalytics(failingId);

        expect(response.status(), await response.text()).toBe(200);

        await page.goto(rta.getUrlWithServices([pdpgsql.service_id, failingId]));
        await rta.setQueryTextFilter(marker);

        await expect(rta.builders.rowByQueryTextAndHost(marker, pdpgsql.service_name)).toBeVisible({
          timeout: Timeouts.TEN_SECONDS,
        });
        await expect(rta.builders.alert(rta.expectedTexts.sessionError(failingName, ''))).toBeVisible({
          timeout: Timeouts.THIRTY_SECONDS,
        });
      },
    );
  },
);

pmmTest(
  'Verify Real-Time Analytics stays current with 30 PostgreSQL sessions running 1 MB queries @pg-rta-defects',
  async ({ api, page, postgresqlHelper, queryAnalytics }) => {
    const { rta } = queryAnalytics;
    const label = 'rta_big_';
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);

    cleanups.push([
      'reset track_activity_query_size',
      () => postgresqlHelper.alterSystem(pdpgsql.node_name, 'RESET track_activity_query_size'),
    ]);
    postgresqlHelper.alterSystem(pdpgsql.node_name, "SET track_activity_query_size = '1MB'");

    expect(postgresqlHelper.getSetting(pdpgsql.node_name, 'track_activity_query_size').setting).toBe(
      '1048576',
    );

    await pmmTest.step('Open the live table of a session for the TCP service', async () => {
      const response = await api.realTimeAnalyticsApi.startRealTimeAnalytics(pdpgsql.service_id);

      expect(response.status(), await response.text()).toBe(200);

      await page.goto(rta.getUrlWithServices([pdpgsql.service_id]));

      await expect(rta.elements.realTimeTable).toBeVisible();
    });

    const sessions = await pmmTest.step('Run 30 long queries padded to about 1 MB each', async () => {
      const opened = [];

      for (let index = 1; index <= 30; index++) {
        const session = await postgresqlHelper.openSession(pdpgsql.node_name);

        void session.run(
          `SELECT format('SELECT %L, pg_sleep(600) /* %s */', '${label}${index}', repeat('x', 1040000)) \\gexec`,
        );
        opened.push(session);
      }

      await expect
        .poll(() => postgresqlHelper.getActivity(pdpgsql.node_name, label).length, {
          message: 'every padded query runs',
          timeout: Timeouts.THIRTY_SECONDS,
        })
        .toBe(30);

      return opened;
    });

    await pmmTest.step('Verify the live table lists all 30 queries within 20 seconds', async () => {
      await rta.inputs.rowsLimit.click();
      await rta.builders.rowsPerPageOption('50').click();
      await rta.setQueryTextFilter(label);

      await expect(rta.elements.realTimeTableRow).toHaveCount(30, { timeout: Timeouts.TWENTY_SECONDS });
    });

    await pmmTest.step(
      'Open the details of one query and verify its data is at most 5 seconds old',
      async () => {
        const openedAt = Math.floor(Date.now() / Timeouts.ONE_SECOND);

        await rta.builders.rowByOperation(sessions[0].pid, `'${label}1'`).click();

        await expect(rta.elements.detailsDataCaptureTime).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

        const capturedAt =
          Date.parse(`${await rta.elements.detailsDataCaptureTime.innerText()}Z`) / Timeouts.ONE_SECOND;

        expect(
          openedAt - capturedAt,
          'age of the data in seconds when the details opened',
        ).toBeLessThanOrEqual(5);
      },
    );

    await pmmTest.step('Cancel one query and verify the live table drops it within 5 seconds', async () => {
      await rta.buttons.closeDetailsPane.click();

      expect(postgresqlHelper.query(pdpgsql.node_name, `SELECT pg_cancel_backend(${sessions[1].pid});`)).toBe(
        't',
      );

      await expect(rta.builders.rowByOperation(sessions[1].pid, `'${label}2'`)).toHaveCount(0, {
        timeout: Timeouts.FIVE_SECONDS,
      });
    });

    await pmmTest.step(
      'Verify the API returns the other 29 queries, each collected within 5 seconds',
      async () => {
        const response = await api.realTimeAnalyticsApi.searchQueries([pdpgsql.service_id]);

        expect(response.status(), await response.text()).toBe(200);

        const answeredAt = Date.now();
        const collectedAt = ((await response.json()) as RtaQueriesBody).queries
          .filter(({ query_text }) => query_text.startsWith(`SELECT '${label}`))
          .map(({ query_collect_time }) => Date.parse(query_collect_time));

        expect(collectedAt, 'collection times of the padded queries').toHaveLength(29);

        for (const time of collectedAt) {
          expect(answeredAt - time, 'age of a padded query in ms').toBeLessThanOrEqual(Timeouts.FIVE_SECONDS);
        }
      },
    );
  },
);

pmmTest(
  'Verify Real-Time Analytics names the session that directly blocks a PostgreSQL query in a lock chain @pg-rta-defects',
  async ({ api, page, postgresqlHelper, queryAnalytics }) => {
    const { rta } = queryAnalytics;
    const table = 'rta_chain';
    const label = 'rta-chain';
    const update = (id: number) => `UPDATE ${table} SET v = v + 1 WHERE id = ${id} /* ${label} */;`;
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);

    postgresqlHelper.createTable(pdpgsql.node_name, table);
    cleanups.push([`drop ${table}`, () => postgresqlHelper.dropTable(pdpgsql.node_name, table)]);

    const s1 = await postgresqlHelper.openSession(pdpgsql.node_name);
    const s2 = await postgresqlHelper.openSession(pdpgsql.node_name);
    const s3 = await postgresqlHelper.openSession(pdpgsql.node_name);

    await pmmTest.step('Open the live table of a session for the TCP service', async () => {
      const response = await api.realTimeAnalyticsApi.startRealTimeAnalytics(pdpgsql.service_id);

      expect(response.status(), await response.text()).toBe(200);

      await page.goto(rta.getUrlWithServices([pdpgsql.service_id]));

      await expect(rta.elements.realTimeTable).toBeVisible();
    });

    await pmmTest.step('Update row 1 in an open transaction of S1 and verify S1 is idle in it', async () => {
      expect(await s1.run('BEGIN;')).toBe('BEGIN');
      expect(await s1.run(update(1))).toBe('UPDATE 1');

      await rta.setQueryTextFilter(label);

      await expect(rta.builders.idleInTransactionChip(s1.pid, label)).toHaveText('idle in transaction', {
        timeout: Timeouts.TEN_SECONDS,
      });
    });

    await pmmTest.step('Update row 2, then row 1 in S2 and verify S1 blocks S2', async () => {
      expect(await s2.run('BEGIN;')).toBe('BEGIN');
      expect(await s2.run(update(2))).toBe('UPDATE 1');
      void s2.run(update(1));
      await postgresqlHelper.waitForLock(s2);

      await expect(rta.builders.blockedChipForOperation(s2.pid, label)).toHaveText(
        rta.expectedTexts.blockedBy(s1.pid),
      );
    });

    await pmmTest.step('Update row 2 in S3 and verify S2 blocks S3', async () => {
      void s3.run(update(2));
      await postgresqlHelper.waitForLock(s3);

      await expect(rta.builders.blockedChipForOperation(s3.pid, label)).toHaveText(
        rta.expectedTexts.blockedBy(s2.pid),
      );
    });

    await pmmTest.step("Open S3's details and verify S2 blocks it with S1 ahead", async () => {
      await rta.builders.rowByOperation(s3.pid, label).click();

      await expect(rta.elements.blockedByHeading).toHaveText(rta.expectedTexts.blockedBy(s2.pid));
      await expect(rta.builders.blockedByPanelText(rta.expectedTexts.queuedAhead)).toBeVisible();
      await expect(rta.builders.blockedByPanelText(String(s1.pid))).toBeVisible();
    });

    await pmmTest.step('Pause, export, and verify the CSV names S2 as the blocker of S3', async () => {
      await rta.buttons.closeDetailsPane.click();
      await rta.buttons.pauseRealTimeAnalytics.click();

      const { rows } = await rta.exportQueries();

      expect(rows.find(({ operation_id }) => operation_id === String(s3.pid))).toMatchObject({
        blocking_conn_id: String(s2.pid),
      });
    });

    await pmmTest.step('Resume, commit S1 and verify S2 still blocks S3', async () => {
      await rta.buttons.resumeRealTimeAnalytics.click();

      expect(await s1.run('COMMIT;')).toBe('COMMIT');

      await expect(rta.builders.blockedChipForOperation(s3.pid, label)).toHaveText(
        rta.expectedTexts.blockedBy(s2.pid),
      );
    });
  },
);

pmmTest(
  'Verify multi-line PostgreSQL queries keep spaces between lines in the Real-Time Analytics table @pg-rta-defects',
  async ({ api, page, postgresqlHelper, queryAnalytics }) => {
    const { rta } = queryAnalytics;
    const table = 'rta_ml';
    const multiLineQuery = `SELECT *\nFROM ${table}\nWHERE id = 1 AND pg_sleep(600) IS NOT NULL;`;
    const commentedQuery = "-- rta leading comment\nSELECT 'rta_ml_comment', pg_sleep(600);";
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);

    postgresqlHelper.query(
      pdpgsql.node_name,
      `CREATE TABLE ${table} (id int PRIMARY KEY); INSERT INTO ${table} VALUES (1);`,
    );
    cleanups.push([`drop ${table}`, () => postgresqlHelper.dropTable(pdpgsql.node_name, table)]);

    const multiLine = await postgresqlHelper.openSession(pdpgsql.node_name);
    const commented = await postgresqlHelper.openSession(pdpgsql.node_name);

    await pmmTest.step('Open the live table of a session for the TCP service', async () => {
      const response = await api.realTimeAnalyticsApi.startRealTimeAnalytics(pdpgsql.service_id);

      expect(response.status(), await response.text()).toBe(200);

      await page.goto(rta.getUrlWithServices([pdpgsql.service_id]));

      await expect(rta.elements.realTimeTable).toBeVisible();
    });

    await pmmTest.step('Run a multi-line query and one that starts with a comment line', async () => {
      void multiLine.run(multiLineQuery);
      void commented.run(
        String.raw`SELECT E'-- rta leading comment\nSELECT ''rta_ml_comment'', pg_sleep(600);' \gexec`,
      );

      await expect
        .poll(
          () =>
            postgresqlHelper
              .queryRows<{ query: string }>(
                pdpgsql.node_name,
                `SELECT query FROM pg_stat_activity WHERE pid IN (${multiLine.pid}, ${commented.pid}) AND state = 'active' ORDER BY query`,
              )
              .map(({ query }) => query),
          { message: 'both queries run with their line breaks', timeout: Timeouts.TEN_SECONDS },
        )
        .toEqual([multiLineQuery, commentedQuery].toSorted());
    });

    await pmmTest.step('Verify the multi-line query reads with spaces between its lines', async () => {
      await expect(rta.builders.queryTextForOperation(multiLine.pid)).toHaveText(
        `SELECT * FROM ${table} WHERE id = 1 AND pg_sleep(600) IS NOT NULL;`,
        { timeout: Timeouts.TEN_SECONDS },
      );
    });

    await pmmTest.step('Verify the SELECT after the comment line is highlighted as code', async () => {
      await expect(rta.builders.queryKeywordForOperation(multiLine.pid, 'SELECT')).toBeVisible();
      await expect(rta.builders.queryKeywordForOperation(commented.pid, 'SELECT')).toBeVisible();
    });

    await pmmTest.step(
      'Filter by the text the table shows and verify the multi-line query is listed',
      async () => {
        await rta.setQueryTextFilter(`FROM ${table} WHERE`);

        await expect(rta.builders.queryTextForOperation(multiLine.pid)).toBeVisible();
      },
    );
  },
);

pmmTest(
  "Verify pressing Esc on the Real-Time Analytics live table doesn't change auto-refresh @pg-rta-defects",
  async ({ api, page, queryAnalytics }) => {
    const { rta } = queryAnalytics;
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);

    await pmmTest.step('Open the live table of a session for the TCP service', async () => {
      const response = await api.realTimeAnalyticsApi.startRealTimeAnalytics(pdpgsql.service_id);

      expect(response.status(), await response.text()).toBe(200);

      await page.goto(rta.getUrlWithServices([pdpgsql.service_id]));

      await expect(rta.buttons.pauseRealTimeAnalytics).toBeVisible();
    });

    await pmmTest.step('Click Pause and verify the view is paused', async () => {
      await rta.buttons.pauseRealTimeAnalytics.click();

      await expect(rta.buttons.resumeRealTimeAnalytics).toBeVisible();
    });

    await pmmTest.step('Click an empty area, press Esc and verify the view stays paused', async () => {
      await rta.elements.qanHeading.click();
      await rta.elements.qanHeading.press('Escape');

      expect(await rta.getApiRequestCount(Timeouts.FIVE_SECONDS), 'live queries requests while paused').toBe(
        0,
      );

      await expect(rta.buttons.resumeRealTimeAnalytics).toBeVisible();
    });

    await pmmTest.step('Click Resume and verify the table refreshes', async () => {
      await rta.buttons.resumeRealTimeAnalytics.click();

      await expect(rta.buttons.pauseRealTimeAnalytics).toBeVisible();
      expect(await rta.getApiRequestCount(Timeouts.FIVE_SECONDS), 'live queries requests').toBeGreaterThan(0);
    });

    await pmmTest.step('Click an empty area, press Esc and verify the view stays live', async () => {
      await rta.elements.qanHeading.click();
      await rta.elements.qanHeading.press('Escape');

      expect(await rta.getApiRequestCount(Timeouts.FIVE_SECONDS), 'live queries requests').toBeGreaterThan(0);

      await expect(rta.buttons.pauseRealTimeAnalytics).toBeVisible();
    });
  },
);

pmmTest(
  "Verify the pg_read_all_stats warning in Real-Time Analytics follows the monitoring user's current role @pg-rta-defects",
  async ({ api, page, postgresqlHelper, queryAnalytics }) => {
    const { rta } = queryAnalytics;
    const role = 'rta_np';
    const serviceName = 'rta-np-pg';
    const marker = 'rta_np_marker';
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);

    postgresqlHelper.query(pdpgsql.node_name, `CREATE ROLE ${role} LOGIN PASSWORD '${role}';`);
    cleanups.push([
      `drop role ${role}`,
      () => postgresqlHelper.query(pdpgsql.node_name, `DROP ROLE IF EXISTS ${role};`),
    ]);

    const serviceId = postgresqlHelper.addService(
      pdpgsql.node_name,
      `--username=${role} --password=${role} --query-source=none ${serviceName} 127.0.0.1:5432`,
    );

    serviceIds.push(serviceId);

    const session = await postgresqlHelper.openSession(pdpgsql.node_name);

    void session.run(`SELECT '${marker}', pg_sleep(600);`);

    await pmmTest.step(
      'Start a session for the service and verify the warning shows and the query is not listed',
      async () => {
        await page.goto(queryAnalytics.url);
        await queryAnalytics.switchTab(queryAnalytics.tabNames.realTime);
        await rta.inputs.clusterService.click();
        await queryAnalytics.startSessionFromSelection([serviceId]);

        await expect(queryAnalytics.messages.rtaSessionStarted).toBeVisible();

        await page.goto(rta.getUrlWithServices([serviceId]));

        await expect(rta.elements.sessionWarnings).toContainText(rta.expectedTexts.readAllStatsMissing, {
          timeout: Timeouts.THIRTY_SECONDS,
        });

        await rta.setQueryTextFilter(marker);

        await expect(rta.elements.noQueriesAvailable).toBeVisible();
      },
    );

    await pmmTest.step(
      'Grant pg_monitor and verify within 10 seconds the query shows and the warning goes',
      async () => {
        expect(postgresqlHelper.query(pdpgsql.node_name, `GRANT pg_monitor TO ${role};`)).toBe('GRANT ROLE');

        await expect(rta.builders.rowByOperation(session.pid, marker)).toBeVisible({
          timeout: Timeouts.TEN_SECONDS,
        });
        await expect(rta.elements.sessionWarnings).toBeHidden({ timeout: Timeouts.TEN_SECONDS });
      },
    );

    await pmmTest.step(
      'Revoke pg_monitor and verify within 10 seconds the query goes and the warning shows again',
      async () => {
        expect(postgresqlHelper.query(pdpgsql.node_name, `REVOKE pg_monitor FROM ${role};`)).toBe(
          'REVOKE ROLE',
        );

        await expect(rta.builders.rowByOperation(session.pid, marker)).toHaveCount(0, {
          timeout: Timeouts.TEN_SECONDS,
        });
        await expect(rta.elements.sessionWarnings).toContainText(rta.expectedTexts.readAllStatsMissing, {
          timeout: Timeouts.TEN_SECONDS,
        });
      },
    );
  },
);

pmmTest(
  'Verify Real-Time Analytics counts every prepared transaction that blocks a PostgreSQL query @pg-rta-defects',
  async ({ api, page, postgresqlHelper, queryAnalytics }) => {
    const { rta } = queryAnalytics;
    const table = 'rta_pt';
    const label = 'rta-pt';
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);

    cleanups.push([
      'reset max_prepared_transactions',
      () => postgresqlHelper.alterSystem(pdpgsql.node_name, 'RESET max_prepared_transactions'),
    ]);
    postgresqlHelper.alterSystem(pdpgsql.node_name, 'SET max_prepared_transactions = 10');

    expect(postgresqlHelper.getSetting(pdpgsql.node_name, 'max_prepared_transactions').setting).toBe('10');

    postgresqlHelper.query(
      pdpgsql.node_name,
      `CREATE TABLE ${table} (id int); INSERT INTO ${table} VALUES (1);`,
    );
    cleanups.push([`drop ${table}`, () => postgresqlHelper.dropTable(pdpgsql.node_name, table)]);

    const preparer = await postgresqlHelper.openSession(pdpgsql.node_name);
    const b = await postgresqlHelper.openSession(pdpgsql.node_name);
    const c = await postgresqlHelper.openSession(pdpgsql.node_name);
    const truncate = `TRUNCATE ${table} /* ${label} */;`;

    await pmmTest.step('Open the live table of a session for the TCP service', async () => {
      const response = await api.realTimeAnalyticsApi.startRealTimeAnalytics(pdpgsql.service_id);

      expect(response.status(), await response.text()).toBe(200);

      await page.goto(rta.getUrlWithServices([pdpgsql.service_id]));

      await expect(rta.elements.realTimeTable).toBeVisible();
    });

    await pmmTest.step('Prepare two transactions that read the table', async () => {
      for (const gid of ['rta_p1', 'rta_p2']) {
        expect(await preparer.run('BEGIN;')).toBe('BEGIN');
        expect(await preparer.run(`SELECT * FROM ${table};`)).toBe('1');
        expect(await preparer.run(`PREPARE TRANSACTION '${gid}';`)).toBe('PREPARE TRANSACTION');
        cleanups.push([
          `roll back ${gid}`,
          () => postgresqlHelper.query(pdpgsql.node_name, `ROLLBACK PREPARED '${gid}';`),
        ]);
      }
    });

    await pmmTest.step('Read the table in an open transaction of B and verify B is idle in it', async () => {
      expect(await b.run('BEGIN;')).toBe('BEGIN');
      expect(await b.run(`SELECT * FROM ${table} /* ${label} */;`)).toBe('1');

      await rta.setQueryTextFilter(label);

      await expect(rta.builders.idleInTransactionChip(b.pid, label)).toHaveText('idle in transaction', {
        timeout: Timeouts.TEN_SECONDS,
      });
    });

    await pmmTest.step('Truncate the table in C and verify C is blocked by 3 transactions', async () => {
      void c.run(truncate);
      await postgresqlHelper.waitForLock(c);

      await expect(rta.builders.blockedChipForOperation(c.pid, label)).toHaveText(
        rta.expectedTexts.blockedByMany(3),
      );
    });

    await pmmTest.step("Open C's details and verify they list both prepared transactions and B", async () => {
      await rta.builders.rowByOperation(c.pid, label).click();

      await expect(rta.elements.blockedByHeading).toHaveText(rta.expectedTexts.blockedByMany(3));
      await expect(rta.builders.blockedByPanelText(String(b.pid))).toBeVisible();
      await expect(rta.builders.blockedByPanelMatch(rta.expectedTexts.preparedTransactionState)).toHaveCount(
        2,
      );
    });

    await pmmTest.step('Commit B and verify C is blocked by the 2 prepared transactions', async () => {
      await rta.buttons.closeDetailsPane.click();

      expect(await b.run('COMMIT;')).toBe('COMMIT');

      await expect(rta.builders.blockedChipForOperation(c.pid, label)).toHaveText(
        /^Blocked by 2 (prepared )?transactions$/,
      );
    });
  },
);

pmmTest(
  "Verify Real-Time Analytics doesn't list idle connections without activity tracking and shows the age of an aborted transaction @pg-rta-defects",
  async ({ api, page, postgresqlHelper, queryAnalytics }) => {
    const { rta } = queryAnalytics;
    const role = 'rta_app';
    const anchor = 'rta_app_anchor';
    const label = 'rta_aborted';
    const pdpgsql = await api.inventoryApi.getServiceDetailsByRegex(pdpgsqlService);

    postgresqlHelper.query(
      pdpgsql.node_name,
      `CREATE ROLE ${role} LOGIN PASSWORD '${role}'; ALTER ROLE ${role} SET track_activities = off;`,
    );
    cleanups.push([
      `drop role ${role}`,
      () => postgresqlHelper.query(pdpgsql.node_name, `DROP ROLE IF EXISTS ${role};`),
    ]);

    await pmmTest.step('Open the live table of a session for the TCP service', async () => {
      const response = await api.realTimeAnalyticsApi.startRealTimeAnalytics(pdpgsql.service_id);

      expect(response.status(), await response.text()).toBe(200);

      await page.goto(rta.getUrlWithServices([pdpgsql.service_id]));

      await expect(rta.elements.realTimeTable).toBeVisible();
    });

    await pmmTest.step(`Open five idle connections as ${role}`, async () => {
      for (let index = 0; index < 5; index++) {
        await postgresqlHelper.openSession(pdpgsql.node_name, { password: role, user: role });
      }

      expect(
        postgresqlHelper.query(
          pdpgsql.node_name,
          `SELECT count(*) FROM pg_stat_activity WHERE usename = '${role}' AND state = 'disabled';`,
        ),
      ).toBe('5');
    });

    await pmmTest.step(`Verify the live table lists no row of ${role}`, async () => {
      const anchorSession = await postgresqlHelper.openSession(pdpgsql.node_name);

      void anchorSession.run(`SELECT '${anchor}', pg_sleep(600);`);
      await rta.showColumns('User');

      await expect(rta.builders.rowByOperation(anchorSession.pid, anchor)).toBeVisible({
        timeout: Timeouts.TEN_SECONDS,
      });
      await expect(rta.builders.rowsForUser(role)).toHaveCount(0);
    });

    const aborted = await pmmTest.step('Run a failing statement in an open transaction', async () => {
      const session = await postgresqlHelper.openSession(pdpgsql.node_name);

      expect(await session.run('BEGIN;')).toBe('BEGIN');
      expect(await session.run(`SELECT 1/0 /* ${label} */;`)).toContain('division by zero');

      return session;
    });

    await pmmTest.step(
      'Verify after 10 seconds the row shows the aborted transaction and its age',
      async () => {
        await rta.setQueryTextFilter(label);

        await expect(rta.builders.idleInTransactionChip(aborted.pid, label)).toHaveText(
          rta.expectedTexts.idleInTransactionAborted,
          { timeout: Timeouts.TEN_SECONDS },
        );
        await expect
          .poll(() => rta.getElapsedTimeForOperation(aborted.pid, label), {
            message: 'the elapsed time of the aborted transaction',
            timeout: Timeouts.FIFTEEN_SECONDS,
          })
          .toBeGreaterThanOrEqual(10);
        expect(await rta.getElapsedTimeForOperation(aborted.pid, label), 'about 10 seconds').toBeLessThan(20);
      },
    );
  },
);
