import pmmTest from '@fixtures/pmmTest';
import {
  addPostgresqlCommand,
  addPostgresqlService,
  exporterCollectors,
  postgresExporter,
  updatePostgresqlCommand,
  updatePostgresqlService,
} from '@helpers/serviceCollectors.helper';
import { Timeouts } from '@helpers/timeouts';
import { AgentStatus, ServiceType } from '@interfaces/inventory';
import { expect } from '@playwright/test';

const offByDefault = '--enable-collectors=long_running_transactions,wal';
let container: string;

pmmTest.beforeEach(async ({ dockerHelper, grafanaHelper }) => {
  container = dockerHelper.getContainerName('^pgsql_pgss_pmm_');
  await grafanaHelper.authorize();
});

pmmTest.afterEach(async ({ api, cliHelper }) => {
  for (const serviceName of ['pg-enabled', 'pg-default', 'pg-refused', 'pg-edge']) {
    cliHelper.removeService(container, ServiceType.postgresql, serviceName);
  }

  await api.inventoryApi.removeNodesByName(['pg-remote-node']);
});

pmmTest(
  'PMM-T2994 - Verify PostgreSQL collectors that are off by default collect metrics when enabled on a new service @pgss-pmm-integration',
  async ({ api, cliHelper, dockerHelper, page, servicesPage }) => {
    const enabled = await addPostgresqlService(api, cliHelper, container, 'pg-enabled', offByDefault);
    const byDefault = await addPostgresqlService(api, cliHelper, container, 'pg-default');

    await pmmTest.step('Both services are Up on the Inventory page', async () => {
      await page.goto(servicesPage.url);
      await expect(servicesPage.builders.statusByServiceName('pg-enabled')).toHaveText('Up', {
        timeout: Timeouts.TWO_MINUTES,
      });
      await expect(servicesPage.builders.statusByServiceName('pg-default')).toHaveText('Up', {
        timeout: Timeouts.TWO_MINUTES,
      });
    });

    await pmmTest.step('Only the service with the collectors enabled has their metrics', async () => {
      await api.grafanaApi.waitForMetric(
        `pg_long_running_transactions{service_name="pg-enabled",service_id="${enabled.service_id}"}`,
        Timeouts.TWO_MINUTES,
      );
      await api.grafanaApi.waitForMetric(
        `pg_wal_segments{service_name="pg-enabled",service_id="${enabled.service_id}"}`,
        Timeouts.TWO_MINUTES,
      );
      await api.grafanaApi.waitForMetric(
        `pg_database_wraparound_age_datfrozenxid_seconds{service_name="pg-default",service_id="${byDefault.service_id}"}`,
        Timeouts.TWO_MINUTES,
      );
      await api.grafanaApi.waitForMetricAbsent(
        `{__name__=~"pg_long_running_transactions|pg_wal_segments",service_name="pg-default",service_id="${byDefault.service_id}"}`,
        'now-5m',
      );
    });

    await expect
      .poll(() => exporterCollectors(api, dockerHelper, container, enabled.service_id), {
        message: 'the exporter of pg-enabled runs with both collectors turned on',
        timeout: Timeouts.ONE_MINUTE,
      })
      .toEqual({
        flags: ['--collector.long_running_transactions', '--collector.wal'],
        status: AgentStatus.running,
      });
    await expect
      .poll(() => exporterCollectors(api, dockerHelper, container, byDefault.service_id), {
        message: 'the exporter of pg-default runs with no collector option',
        timeout: Timeouts.ONE_MINUTE,
      })
      .toEqual({ flags: [], status: AgentStatus.running });
  },
);

pmmTest(
  'PMM-T2995 - Verify the enabled collectors of a PostgreSQL service can be replaced, kept and cleared @pgss-pmm-integration',
  async ({ api, cliHelper, dockerHelper, editServicePage }) => {
    const { service_id } = await addPostgresqlService(api, cliHelper, container, 'pg-enabled', offByDefault);

    await expect
      .poll(() => exporterCollectors(api, dockerHelper, container, service_id), {
        message: 'the exporter of pg-enabled starts with both collectors turned on',
        timeout: Timeouts.ONE_MINUTE,
      })
      .toEqual({
        flags: ['--collector.long_running_transactions', '--collector.wal'],
        status: AgentStatus.running,
      });

    await pmmTest.step('Replace the enabled collectors with pmm-admin', async () => {
      expect(
        updatePostgresqlService(cliHelper, container, 'pg-enabled --enable-collectors=stat_io,postmaster'),
      ).toContain('--enable-collectors=stat_io,postmaster (was long_running_transactions,wal)');
      await api.grafanaApi.waitForMetric(
        `pg_stat_io_reads_total{service_name="pg-enabled",service_id="${service_id}"}`,
        Timeouts.TWO_MINUTES,
      );
      await expect
        .poll(() => exporterCollectors(api, dockerHelper, container, service_id), {
          message: 'the exporter runs with the new collectors only',
          timeout: Timeouts.ONE_MINUTE,
        })
        .toEqual({ flags: ['--collector.postmaster', '--collector.stat_io'], status: AgentStatus.running });
    });

    await pmmTest.step('Disable a collector on the Edit service page', async () => {
      await editServicePage.openFromServicesList('pg-enabled');
      await expect(editServicePage.inputs.disableCollectors).toHaveValue('');
      await editServicePage.inputs.disableCollectors.fill('locks');
      await editServicePage.verifySaved(await editServicePage.saveChanges(service_id));
      await expect(editServicePage.builders.successMessage('pg-enabled')).toBeVisible();
      await expect
        .poll(() => exporterCollectors(api, dockerHelper, container, service_id), {
          message: 'the exporter keeps the enabled collectors beside the disabled one',
          timeout: Timeouts.ONE_MINUTE,
        })
        .toEqual({
          flags: ['--collector.postmaster', '--collector.stat_io', '--no-collector.locks'],
          status: AgentStatus.running,
        });
      expect(updatePostgresqlService(cliHelper, container, 'pg-enabled')).toEqual(
        expect.arrayContaining(['--disable-collectors=locks', '--enable-collectors=stat_io,postmaster']),
      );
    });

    await pmmTest.step('Clear the enabled collectors with pmm-admin', async () => {
      expect(updatePostgresqlService(cliHelper, container, 'pg-enabled --enable-collectors=')).toContain(
        '--enable-collectors= (was stat_io,postmaster)',
      );
      await expect
        .poll(() => exporterCollectors(api, dockerHelper, container, service_id), {
          message: 'the exporter runs with no collector turned on and locks still off',
          timeout: Timeouts.ONE_MINUTE,
        })
        .toEqual({ flags: ['--no-collector.locks'], status: AgentStatus.running });
    });
  },
);

pmmTest(
  'PMM-T2996 - Verify an unknown collector and a collector that is also disabled are refused @pgss-pmm-integration',
  async ({ api, cliHelper, dockerHelper, editServicePage, page, servicesPage }) => {
    const unknownCollector =
      "unknown postgres_exporter collector 'no_such_collector'; the collectors are: database, database_wraparound, extensions, locks, long_running_transactions, postmaster, process_idle, replication, replication_slot, stat_activity_autovacuum, stat_bgwriter, stat_database, stat_io, stat_statements, stat_user_tables, stat_wal_receiver, statio_user_indexes, statio_user_tables, wal";
    const { service_id } = await addPostgresqlService(api, cliHelper, container, 'pg-enabled', offByDefault);

    await pmmTest.step('pmm-admin add refuses both and adds no service', async () => {
      cliHelper
        .execute(addPostgresqlCommand(container, 'pg-refused', '--enable-collectors=no_such_collector'))
        .assertFailure(unknownCollector);
      cliHelper
        .execute(
          addPostgresqlCommand(
            container,
            'pg-refused',
            '--enable-collectors=locks --disable-collectors=locks',
          ),
        )
        .assertFailure('collector locks is both enabled and disabled');
      await page.goto(servicesPage.url);
      await expect(servicesPage.builders.serviceRow('pg-enabled')).toBeVisible({
        timeout: Timeouts.THIRTY_SECONDS,
      });
      await expect(servicesPage.builders.serviceRow('pg-refused')).toBeHidden();
    });

    await pmmTest.step('pmm-admin update refuses both', async () => {
      cliHelper
        .execute(updatePostgresqlCommand(container, 'pg-enabled --enable-collectors=no_such_collector'))
        .assertFailure(unknownCollector);
      cliHelper
        .execute(updatePostgresqlCommand(container, 'pg-enabled --disable-collectors=wal'))
        .assertFailure('collector wal is both enabled and disabled');
    });

    await pmmTest.step('The Edit service page refuses to disable an enabled collector', async () => {
      await editServicePage.openFromServicesList('pg-enabled');
      await expect(editServicePage.inputs.disableCollectors).toHaveValue('');
      await editServicePage.inputs.disableCollectors.fill('wal');
      await editServicePage.verifyRefused(
        await editServicePage.saveChanges(service_id),
        service_id,
        'a collector cannot be both enabled and disabled',
      );
      await expect(editServicePage.builders.text('collector wal is both enabled and disabled')).toBeVisible();
      await expect(editServicePage.builders.title('pg-enabled')).toBeVisible();
    });

    expect(updatePostgresqlService(cliHelper, container, 'pg-enabled')).toEqual(
      expect.arrayContaining([
        'No settings changed.',
        '--disable-collectors=',
        '--enable-collectors=long_running_transactions,wal',
      ]),
    );
    await expect
      .poll(() => exporterCollectors(api, dockerHelper, container, service_id), {
        message: 'the exporter of pg-enabled still runs with both collectors turned on',
        timeout: Timeouts.ONE_MINUTE,
      })
      .toEqual({
        flags: ['--collector.long_running_transactions', '--collector.wal'],
        status: AgentStatus.running,
      });
  },
);

pmmTest(
  'PMM-T2998 - Verify a remote PostgreSQL service added through the API collects the enabled collectors @pgss-pmm-integration',
  async ({ api, page, servicesPage }) => {
    const { postgresql } = await api.managementApi.addService({
      postgresql: {
        add_node: { node_name: 'pg-remote-node', node_type: 'NODE_TYPE_REMOTE_NODE' },
        address: container,
        enable_collectors: ['wal', 'stat_io'],
        password: 'pmm',
        pmm_agent_id: 'pmm-server',
        port: 5_432,
        service_name: 'pg-remote',
        username: 'pmm',
      },
    });
    const serviceId = postgresql?.service.service_id ?? '';

    expect(serviceId, 'the reply carries the ID of the new service').not.toEqual('');
    expect(postgresql?.postgres_exporter?.enabled_collectors).toEqual(['wal', 'stat_io']);

    await pmmTest.step('The remote service is Up and has the metrics of both collectors', async () => {
      await page.goto(servicesPage.url);
      await expect(servicesPage.builders.statusByServiceName('pg-remote')).toHaveText('Up', {
        timeout: Timeouts.TWO_MINUTES,
      });
      await expect(servicesPage.builders.nodeNameByServiceName('pg-remote')).toHaveText('pg-remote-node');
      await api.grafanaApi.waitForMetric(
        `pg_wal_segments{service_name="pg-remote",service_id="${serviceId}"}`,
        Timeouts.TWO_MINUTES,
      );
      await api.grafanaApi.waitForMetric(
        `pg_stat_io_reads_total{service_name="pg-remote",service_id="${serviceId}"}`,
        Timeouts.TWO_MINUTES,
      );
    });

    await pmmTest.step('Replace the enabled collectors through the API', async () => {
      const { after } = await api.inventoryApi.updateService(serviceId, ServiceType.postgresql, {
        enable_collectors: { values: ['long_running_transactions'] },
      });

      expect(after.agents.map(({ enabled_collectors }) => enabled_collectors)).toEqual([
        ['long_running_transactions'],
      ]);
      await api.grafanaApi.waitForMetric(
        `pg_long_running_transactions{service_name="pg-remote",service_id="${serviceId}"}`,
        Timeouts.TWO_MINUTES,
      );
      await api.inventoryApi.waitForExporterRunning(serviceId, postgresExporter);
    });

    await pmmTest.step('Clear the enabled collectors through the API', async () => {
      const { after } = await api.inventoryApi.updateService(serviceId, ServiceType.postgresql, {
        enable_collectors: { values: [] },
      });

      expect(after.agents.map(({ enabled_collectors }) => enabled_collectors)).toEqual([[]]);
      await expect
        .poll(
          async () =>
            (await api.inventoryApi.getServiceAgents(serviceId)).map(({ enabled_collectors, status }) => ({
              enabled_collectors,
              status,
            })),
          {
            message: 'the exporter of pg-remote runs with no enabled collector',
            timeout: Timeouts.ONE_MINUTE,
          },
        )
        .toEqual([{ enabled_collectors: [], status: AgentStatus.running }]);
    });
  },
);

pmmTest(
  'PMM-T2999 - Verify enabled collectors are kept after a PMM Client restart and add no option when they already run @pgss-pmm-integration',
  async ({ api, cliHelper, dockerHelper, page, servicesPage }) => {
    const { service_id } = await addPostgresqlService(
      api,
      cliHelper,
      container,
      'pg-edge',
      '--enable-collectors=locks,wal',
    );

    await pmmTest.step('Only the collector that is off by default gets an option', async () => {
      await expect
        .poll(() => exporterCollectors(api, dockerHelper, container, service_id), {
          message: 'the exporter of pg-edge runs with the WAL collector option only',
          timeout: Timeouts.ONE_MINUTE,
        })
        .toEqual({ flags: ['--collector.wal'], status: AgentStatus.running });
      await api.grafanaApi.waitForMetric(
        `pg_locks_count{service_name="pg-edge",service_id="${service_id}"}`,
        Timeouts.TWO_MINUTES,
      );
      await api.grafanaApi.waitForMetric(
        `pg_wal_segments{service_name="pg-edge",service_id="${service_id}"}`,
        Timeouts.TWO_MINUTES,
      );
    });

    await pmmTest.step('The WAL collector stays turned on after a PMM Client restart', async () => {
      cliHelper.execute(`docker exec ${container} systemctl restart pmm-agent`).assertSuccess();
      await expect
        .poll(() => cliHelper.execSilent(`docker exec ${container} pmm-admin status`).stdout, {
          message: 'PMM Client is connected to PMM Server again',
          timeout: Timeouts.ONE_MINUTE,
        })
        .toMatch(/Connected\s*:\s*true/);
      await cliHelper.verifyAgentsHealthy([container], Timeouts.TWO_MINUTES);
      await expect
        .poll(() => exporterCollectors(api, dockerHelper, container, service_id), {
          message: 'the restarted exporter of pg-edge runs with the WAL collector option',
          timeout: Timeouts.ONE_MINUTE,
        })
        .toEqual({ flags: ['--collector.wal'], status: AgentStatus.running });
      await api.prometheusApi.waitForNewSample(`pg_wal_segments{service_id="${service_id}"}`);
    });

    await pmmTest.step('Clear the enabled collectors and disable the WAL collector', async () => {
      expect(
        updatePostgresqlService(
          cliHelper,
          container,
          'pg-edge --enable-collectors= --disable-collectors=wal',
        ),
      ).toEqual(
        expect.arrayContaining([
          '--disable-collectors=wal (was empty)',
          '--enable-collectors= (was locks,wal)',
        ]),
      );
      await expect
        .poll(() => exporterCollectors(api, dockerHelper, container, service_id), {
          message: 'the exporter of pg-edge runs with no option for the WAL collector',
          timeout: Timeouts.ONE_MINUTE,
        })
        .toEqual({ flags: [], status: AgentStatus.running });
      await page.goto(servicesPage.url);
      await expect(servicesPage.builders.statusByServiceName('pg-edge')).toHaveText('Up', {
        timeout: Timeouts.TWO_MINUTES,
      });
    });
  },
);
