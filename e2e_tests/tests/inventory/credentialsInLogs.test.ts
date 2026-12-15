import pmmTest from '@fixtures/pmmTest';
import { serviceConnections } from '@helpers/serviceConnection.helper';
import { AddServiceResponse } from '@interfaces/inventory';
import { expect } from '@playwright/test';

const suffix = Date.now();
const logUser = { password: `T2219_secret_${suffix}`, username: `t2219_user_${suffix}` };
const remoteOptions: Record<string, { options: object; type: keyof AddServiceResponse }> = {
  pdpgsql: { options: { qan_postgresql_pgstatements_agent: true }, type: 'postgresql' },
  proxysql: { options: {}, type: 'proxysql' },
  ps: { options: { qan_mysql_perfschema: true }, type: 'mysql' },
  psmdb: { options: { qan_mongodb_profiler: true }, type: 'mongodb' },
  valkey: { options: {}, type: 'valkey' },
};
const remoteServices = serviceConnections.map((connection) => ({
  ...connection,
  ...remoteOptions[connection.name],
  serviceName: `credentials_in_logs_${connection.name}`,
}));
const logFiles = ['pmm-agent.log', 'pmm-managed.log'];

pmmTest.afterEach(async ({ api, cliHelper, credentials, dockerHelper }) => {
  await api.inventoryApi.removeNodesByName(remoteServices.map(({ serviceName }) => serviceName));

  for (const { dropUser, serviceRegex } of remoteServices) {
    const container = await dockerHelper.getServiceContainer(
      api,
      await api.inventoryApi.getServiceDetailsByRegex(serviceRegex),
    );

    cliHelper.execSilent(dropUser(container, credentials, logUser)).assertSuccess();
  }
});

pmmTest(
  'PMM-T2219 - Verify that database credentials are not exposed in PMM logs @inventory',
  async ({ api, cliHelper, credentials, dockerHelper }) => {
    const exporterIds = await pmmTest.step(
      'Add every framework database to PMM Server with a user of its own',
      async () => {
        const ids: string[] = [];

        for (const { createUser, exporterType, options, serviceName, serviceRegex, type } of remoteServices) {
          const framework = await api.inventoryApi.getServiceDetailsByRegex(serviceRegex);
          const address = await api.inventoryApi.getNodeAddress(framework.node_id);

          cliHelper
            .execSilent(createUser(dockerHelper.getContainerByAddress(address), credentials, logUser))
            .assertSuccess();

          const { service_id } = await api.managementApi.addRemoteDatabase(
            type,
            serviceName,
            framework.port,
            {
              address,
              ...logUser,
              ...options,
            },
          );

          await api.inventoryApi.waitForExporterRunning(service_id, exporterType);
          ids.push((await api.inventoryApi.getServiceExporter(service_id, exporterType)).agent_id);
        }

        return ids;
      },
    );

    for (const file of logFiles) {
      await pmmTest.step(`${file} configures the exporters without their credentials`, async () => {
        const log = await api.serverApi.getLogFile(file);

        expect(
          exporterIds.filter((id) => !log.includes(id)),
          `${file} must log every new exporter`,
        ).toEqual([]);
        expect(
          Object.values(logUser).filter((value) => log.includes(value)),
          `${file} must not contain the database username or password`,
        ).toEqual([]);
        expect(log, `${file} must redact the credentials it logs`).toContain('***REDACTED***');
      });
    }
  },
);
