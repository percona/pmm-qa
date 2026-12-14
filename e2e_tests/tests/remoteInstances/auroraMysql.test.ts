import pmmTest from '@fixtures/pmmTest';
import { Timeouts } from '@helpers/timeouts';
import { ServiceType } from '@interfaces/inventory';
import { expect } from '@playwright/test';
import { auroraInstanceId, auroraMysql } from '@testdata/remoteInstances';

const auroraServiceName = 'aurora3-mysql-t1295';
const environmentServiceName = 'aurora3-mysql-t3033';

pmmTest.describe.configure({ mode: 'serial' });

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorize();
});

pmmTest.afterAll(async ({ api }) => {
  await api.inventoryApi.removeNodesByName([auroraServiceName, environmentServiceName]);
});

pmmTest(
  `PMM-T1295 - Verify adding Aurora MySQL remote instance @instances | ${auroraServiceName}`,
  async ({ api, page, servicesPage }) => {
    await api.inventoryApi.removeNodesByName([auroraInstanceId, auroraServiceName]);
    await api.remoteInstanceApi.addRemoteInstance({
      rds: {
        ...auroraMysql.rds,
        node_name: auroraServiceName,
        service_name: auroraServiceName,
      },
    });
    await page.goto(servicesPage.url);
    await expect(servicesPage.builders.serviceRow(auroraServiceName)).toBeVisible({
      timeout: Timeouts.THIRTY_SECONDS,
    });
    await api.inventoryApi.getServiceDetailsByRegexAndParameters(`^${auroraServiceName}$`, {
      service_type: ServiceType.mysql,
    });
    await expect
      .poll(() => api.inventoryApi.verifyAgentsAreRunning(auroraServiceName), {
        message: `One or more agents are not running for ${auroraServiceName}`,
        timeout: Timeouts.TWO_MINUTES + Timeouts.ONE_MINUTE,
      })
      .toBe(true);
  },
);

pmmTest(
  `PMM-T1295 - Verify Aurora MySQL instance metrics @instances | ${auroraServiceName}`,
  async ({ api }) => {
    for (const metric of [
      'mysql_global_status_max_used_connections',
      'mysql_global_status_auroradb_commit_latency',
    ]) {
      await api.grafanaApi.waitForMetric(
        `${metric}{service_name="${auroraServiceName}"}`,
        Timeouts.TWO_MINUTES + Timeouts.TEN_SECONDS,
        'now-5m',
      );
    }
  },
);

pmmTest(
  `PMM-T1295 - Verify MySQL Amazon Aurora Details @instances | ${auroraServiceName}`,
  async ({ dashboard, urlHelper }) => {
    await dashboard.verifyNoDataPanelsAtMost(
      urlHelper.buildUrlWithParameters(dashboard.mysql.mysqlAmazonAuroraDetails.url, {
        from: 'now-5m',
        serviceName: auroraServiceName,
        to: 'now',
      }),
      0,
    );
    await dashboard.verifyMetricsPresent(dashboard.mysql.mysqlAmazonAuroraDetails.metrics);
  },
);

pmmTest(
  `PMM-T1295 - Verify dashboard after Aurora MySQL instance is added @instances | ${auroraServiceName}`,
  async ({ dashboard, urlHelper }) => {
    await dashboard.verifyNoDataPanelsAtMost(
      urlHelper.buildUrlWithParameters(dashboard.mysql.mysqlInstanceOverview.url, {
        from: 'now-5m',
        serviceName: auroraServiceName,
        to: 'now',
      }),
      9,
    );
  },
);

pmmTest(
  `PMM-T1295 - Verify QAN after Aurora MySQL instance is added @instances | ${auroraServiceName}`,
  async ({ qanStoredMetrics, urlHelper }) => {
    await expect(async () => {
      await qanStoredMetrics.openFilteredByService(
        urlHelper.buildUrlWithParameters(qanStoredMetrics.url, { from: 'now-5m', to: 'now' }),
        auroraServiceName,
      );
      expect(
        await qanStoredMetrics.getQueryCount(),
        `The queries for service ${auroraServiceName} instance do NOT exist, check QAN Data`,
      ).toBeGreaterThan(0);
    }).toPass({ intervals: [Timeouts.TEN_SECONDS], timeout: Timeouts.TWO_MINUTES });
  },
);

pmmTest(
  `PMM-T3033 - Verify the Environment filter on MySQL Amazon Aurora Details offers the Aurora environment and lists only the Aurora service @instances | ${environmentServiceName}`,
  async ({ api, dashboard, page, urlHelper }) => {
    const auroraEnvironment = 'aurora-dev-t3033';
    const haproxy = await api.inventoryApi.getServiceDetailsByRegex('^haproxy_pmm_service_');
    const localMysql = await api.inventoryApi.getServiceDetailsByRegex('^mysql_ssl_');

    expect(haproxy.environment, 'the HAProxy service has an environment with no Aurora data').not.toBe('');

    await pmmTest.step('Add the Aurora instance in an environment of its own', async () => {
      await api.inventoryApi.removeNodesByName([auroraInstanceId, auroraServiceName, environmentServiceName]);
      await api.remoteInstanceApi.addRemoteInstance({
        rds: {
          ...auroraMysql.rds,
          environment: auroraEnvironment,
          node_name: environmentServiceName,
          service_name: environmentServiceName,
        },
      });
      await expect
        .poll(() => api.inventoryApi.verifyAgentsAreRunning(environmentServiceName), {
          message: `One or more agents are not running for ${environmentServiceName}`,
          timeout: Timeouts.TWO_MINUTES + Timeouts.ONE_MINUTE,
        })
        .toBe(true);
      await api.grafanaApi.waitForMetric(
        // Aurora MySQL 3 removed AuroraDb_thread_deadlocks.
        `mysql_global_status_auroradb_commit_latency{service_name="${environmentServiceName}"}`,
        Timeouts.TWO_MINUTES + Timeouts.TEN_SECONDS,
        'now-5m',
      );
      await api.grafanaApi.waitForMetric(`mysql_up{service_name="${localMysql.service_name}"}`);
    });

    await page.goto(
      urlHelper.buildUrlWithParameters(dashboard.mysql.mysqlAmazonAuroraDetails.url, {
        from: 'now-15m',
        to: 'now',
      }),
    );
    await dashboard.verifyEnvironmentFilterPosition('Service Name');
    await expect
      .poll(() => dashboard.getVariableValues('Environment'), { timeout: Timeouts.ONE_MINUTE })
      .toEqual(expect.arrayContaining(['All', auroraEnvironment]));
    await expect
      .poll(() => dashboard.getVariableValues('Environment'), { timeout: Timeouts.ONE_MINUTE })
      .not.toContain(haproxy.environment);

    await pmmTest.step(
      `Select ${auroraEnvironment}: Service Name lists only the Aurora service`,
      async () => {
        await dashboard.selectVariableValue('Environment', auroraEnvironment);
        await expect
          .poll(() => dashboard.getVariableValues('Service Name'), { timeout: Timeouts.ONE_MINUTE })
          .toEqual([environmentServiceName]);
      },
    );

    await pmmTest.step(
      'Set Environment to All: Service Name lists the Aurora service, not the local MySQL',
      async () => {
        await dashboard.selectVariableValue('Environment', 'All');
        await expect
          .poll(() => dashboard.getVariableValues('Service Name'), { timeout: Timeouts.ONE_MINUTE })
          .toEqual(expect.arrayContaining([environmentServiceName]));
        await expect
          .poll(() => dashboard.getVariableValues('Service Name'), { timeout: Timeouts.ONE_MINUTE })
          .not.toContain(localMysql.service_name);
      },
    );
  },
);
