import pmmTest from '@fixtures/pmmTest';
import { serviceConnections } from '@helpers/serviceConnection.helper';
import { AddServiceResponse } from '@interfaces/inventory';
import { expect } from '@playwright/test';

const suffix = Date.now();
const remoteOptions: Record<string, { options: object; type: keyof AddServiceResponse }> = {
  pdpgsql: { options: { qan_postgresql_pgstatements_agent: true }, type: 'postgresql' },
  proxysql: { options: {}, type: 'proxysql' },
  ps: { options: { qan_mysql_perfschema: true }, type: 'mysql' },
  psmdb: { options: { qan_mongodb_profiler: true }, type: 'mongodb' },
  valkey: { options: {}, type: 'valkey' },
};
const remoteServices = serviceConnections
  .filter(({ name }) => name in remoteOptions)
  .map((connection) => ({
    ...connection,
    ...remoteOptions[connection.name],
    serviceName: `zz_credentials_in_logs_${connection.name}`,
    user: {
      password: `T2219_${connection.name}_secret_${suffix}`,
      username: `t2219_${connection.name}_${suffix}`,
    },
  }));
const logFiles = ['pmm-agent.log', 'pmm-managed.log'];

pmmTest.afterEach(async ({ api, cliHelper, credentials, dockerHelper }) => {
  await api.inventoryApi.removeNodesByName(remoteServices.map(({ serviceName }) => serviceName));

  for (const { dropUser, serviceRegex, user } of remoteServices) {
    const container = await dockerHelper.getServiceContainer(
      api,
      await api.inventoryApi.getServiceDetailsByRegex(serviceRegex),
    );

    cliHelper.execSilent(dropUser(container, credentials, user)).assertSuccess();
  }
});

pmmTest(
  'PMM-T2219 - Verify that database credentials are not exposed in PMM logs @inventory',
  async ({ api, cliHelper, credentials, dockerHelper }) => {
    const exporterIds = await pmmTest.step(
      'Add every framework database to PMM Server with a user of its own',
      async () => {
        const ids: string[] = [];

        for (const {
          createUser,
          exporterType,
          options,
          serviceName,
          serviceRegex,
          type,
          user,
        } of remoteServices) {
          const framework = await api.inventoryApi.getServiceDetailsByRegex(serviceRegex);
          const address = await api.inventoryApi.getNodeAddress(framework.node_id);

          cliHelper
            .execSilent(createUser(dockerHelper.getContainerByAddress(address), credentials, user))
            .assertSuccess();

          const { service_id } = await api.managementApi.addRemoteDatabase(
            type,
            serviceName,
            framework.port,
            {
              address,
              ...user,
              ...options,
            },
          );

          await api.inventoryApi.waitForExporterRunning(service_id, exporterType);
          ids.push((await api.inventoryApi.getServiceExporter(service_id, exporterType)).agent_id);
        }

        return ids;
      },
    );

    await pmmTest.step('PMM Server logs configure the exporters without their credentials', async () => {
      const logs = await Promise.all(
        logFiles.map(async (file) => {
          const log = await api.serverApi.getLogFile(file);

          return {
            file,
            leaked: remoteServices
              .flatMap(({ user: { password, username } }) => [password, `${username}:`, `${username}@`])
              .filter((value) => log.includes(value)),
            missingExporters: exporterIds.filter((id) => !log.includes(id)),
            redacted: log.includes('***REDACTED***'),
          };
        }),
      );

      expect(logs, 'each log must name every new exporter and redact its password and DSN').toEqual(
        logFiles.map((file) => ({ file, leaked: [], missingExporters: [], redacted: true })),
      );
    });
  },
);
