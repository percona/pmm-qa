import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';
import { Timeouts } from '@helpers/timeouts';
import { defaultReplicas } from '@helpers/haCluster.helper';
import { nodeKeyPath } from '@helpers/haEncryption.helper';
import { AgentStatus } from '@interfaces/inventory';
import type Api from '@api/api';

let originalKey = '';
let rotatedKey = '';
let serviceId = '';

const verifyMysqlConnected = async (api: Api, serviceName: string, since: number): Promise<void> => {
  await expect(async () => {
    const { agents } = await api.inventoryApi.getServiceById(serviceId);

    expect(
      agents.find(({ agent_type }) => agent_type === 'mysqld_exporter')?.status,
      'The MySQL exporter must be Running',
    ).toEqual(AgentStatus.running);

    // Without nocache, vmselect serves a cached timestamp() that stops moving.
    const [latest] = await api.prometheusApi.instantQuery(
      `max(timestamp(mysql_up{service_name="${serviceName}"}))`,
      { nocache: '1' },
    );
    const values = await api.prometheusApi.instantQuery(`mysql_up{service_name="${serviceName}"}`, {
      nocache: '1',
    });

    expect(Number(latest?.value[1]), 'mysql_up must be scraped again').toBeGreaterThan(since);
    expect(
      values.map((sample) => sample.value[1]),
      'The exporter must log in to MySQL with the stored password',
    ).toEqual(values.map(() => '1'));
  }).toPass({ intervals: [Timeouts.TEN_SECONDS], timeout: Timeouts.FIVE_MINUTES });
};

pmmTest.beforeEach(async ({ api, grafanaHelper, haClusterHelper, haEncryptionHelper }) => {
  pmmTest.setTimeout(Timeouts.SIXTY_MINUTES);
  await grafanaHelper.authorize();
  await haClusterHelper.ensureServing(api.haApi);
  originalKey = haEncryptionHelper.clusterKey();
  rotatedKey = '';
  serviceId = '';
});

pmmTest.afterEach(async ({ api, haClusterHelper, haEncryptionHelper, k8sHelper }) => {
  try {
    // Once a rotation added its key, stored values may already be encrypted with it: the key it left is the only one that reads everything.
    const keyChanged = rotatedKey !== '' && haEncryptionHelper.clusterKey() !== rotatedKey;

    if (keyChanged) haEncryptionHelper.setClusterKey(rotatedKey);

    const clusterKey = haEncryptionHelper.clusterKey();

    for (const podName of haClusterHelper.podNames()) {
      const hasNodeKey = haEncryptionHelper.hasNodeKey(podName);

      if (!hasNodeKey && !keyChanged) continue;

      await expect
        .poll(() => haEncryptionHelper.mountedKey(podName), { timeout: Timeouts.FIVE_MINUTES })
        .toEqual(clusterKey);

      if (hasNodeKey) {
        haEncryptionHelper.dropNodeKey(podName);
      } else {
        k8sHelper.execInPod(podName, 'supervisorctl restart pmm-managed').assertSuccess();
      }
    }

    await haClusterHelper.ensureServing(api.haApi);

    if (serviceId) await api.managementApi.removeService(serviceId);
  } finally {
    haEncryptionHelper.removeMysql().assertSuccess();
  }
});

pmmTest(
  'PMM-T2930 - Verify HA nodes refuse an encryption key that does not match the cluster and rotation needs the other nodes stopped @ha-encryption',
  async ({ api, credentials, haClusterHelper, haEncryptionHelper, k8sHelper, page, servicesPage }) => {
    const { password, username } = credentials.perconaServer.ps_84;
    const serviceName = `ha-encryption-mysql-${Date.now()}`;
    const statefulSet = haClusterHelper.statefulSetName();
    const [rotationPod] = haClusterHelper.podNames();

    await pmmTest.step(`Add MySQL service "${serviceName}" with a password`, async () => {
      const since = await api.prometheusApi.waitForServerTime();
      const address = await haEncryptionHelper.deployMysql(password);
      const { nodeId, pmmAgentId } = await haEncryptionHelper.clientAgent(api);
      const { mysql } = await api.managementApi.addService({
        mysql: {
          address,
          node_id: nodeId,
          password,
          pmm_agent_id: pmmAgentId,
          port: 3_306,
          service_name: serviceName,
          username,
        },
      });

      serviceId = mysql?.service.service_id ?? '';
      await verifyMysqlConnected(api, serviceName, since);
    });

    await pmmTest.step('Verify rotation refuses to run while the other nodes run', async () => {
      const result = haEncryptionHelper.rotation(rotationPod);

      expect(result.code, 'pmm-encryption-rotation must exit 2').toEqual(2);
      expect(`${result.stdout}${result.stderr}`).toContain(
        'in HA mode, stop PMM Server on every other node first',
      );
    });

    await pmmTest.step(`Stop PMM Server on every node but "${rotationPod}"`, async () => {
      await haClusterHelper.ensureLeaderAmong([rotationPod]);
      k8sHelper.scaleStatefulSet(statefulSet, 1).assertSuccess();
      await expect
        .poll(() => haClusterHelper.podNames(), { timeout: Timeouts.FIVE_MINUTES })
        .toEqual([rotationPod]);
      expect(await haClusterHelper.waitForLeaderChange()).toEqual(rotationPod);
    });

    await pmmTest.step(`Rotate the key on "${rotationPod}" with --ha-other-nodes-stopped`, async () => {
      haEncryptionHelper.useMountedKeyAsNodeKey(rotationPod);
      haEncryptionHelper.useNodeKey(rotationPod);
      expect(await haClusterHelper.waitForLeaderChange()).toEqual(rotationPod);

      const result = haEncryptionHelper.rotateNodeKey(rotationPod);
      const nodeKey = haEncryptionHelper.nodeKey(rotationPod);

      if (nodeKey && nodeKey !== originalKey) rotatedKey = nodeKey;

      expect(result.code, `pmm-encryption-rotation must exit 0, said: ${result.stderr}`).toEqual(0);
      expect(`${result.stdout}${result.stderr}`).toMatch(/Added new primary encryption key \d+/);
      expect(rotatedKey, `The rotation must change ${nodeKeyPath}`).not.toEqual('');
    });

    await pmmTest.step('Copy the new key to the other nodes and start them', async () => {
      haEncryptionHelper.setClusterKey(rotatedKey);
      k8sHelper.scaleStatefulSet(statefulSet, defaultReplicas).assertSuccess();
      await haClusterHelper.waitForReadyPods(defaultReplicas, Timeouts.TEN_MINUTES);
      await expect
        .poll(() => haEncryptionHelper.mountedKey(rotationPod), { timeout: Timeouts.FIVE_MINUTES })
        .toEqual(rotatedKey);
      haEncryptionHelper.dropNodeKey(rotationPod);
      await haClusterHelper.waitForApiServing(api.haApi, Timeouts.FIVE_MINUTES);

      const podNames = haClusterHelper.podNames();

      for (const podName of podNames) {
        expect(haEncryptionHelper.mountedKey(podName), `"${podName}" must have the new key`).toEqual(
          rotatedKey,
        );
      }

      await haClusterHelper.verifySingleLeader(api.haApi, podNames);
    });

    await pmmTest.step(
      `Verify "${serviceName}" is Up on the Inventory page and its exporter Running`,
      async () => {
        const since = await api.prometheusApi.waitForServerTime();

        await expect(async () => {
          await page.goto(servicesPage.url);
        }).toPass({ intervals: [Timeouts.FIVE_SECONDS], timeout: Timeouts.TWO_MINUTES });
        await expect(servicesPage.builders.statusByServiceName(serviceName)).toHaveText('Up', {
          timeout: Timeouts.FIVE_MINUTES,
        });
        await verifyMysqlConnected(api, serviceName, since);
      },
    );

    const node =
      haClusterHelper.podNames().find((podName) => podName !== haClusterHelper.leaderFromPods()) ?? '';

    // The liveness probe restarts a container whose pmm-managed stays down for a minute, which resets the
    // node's key, so each refusal is checked within that minute and the node is brought back before the next.
    const verifyRefusesToStart = async (logLines: string[], extraEnv: Record<string, string> = {}) => {
      const fromLine = haEncryptionHelper.logLineCount(node);

      haEncryptionHelper.useNodeKey(node, extraEnv);
      await expect
        .poll(() => logLines.filter((line) => !haEncryptionHelper.logSince(node, fromLine, line)), {
          message: `The pmm-managed log of "${node}" must say why it refuses to start`,
          timeout: Timeouts.THIRTY_SECONDS,
        })
        .toEqual([]);
      await expect
        .poll(() => haEncryptionHelper.pmmManagedStatus(node), { timeout: Timeouts.THIRTY_SECONDS })
        .toContain('BACKOFF');
    };

    const restoreClusterKey = async () => {
      haEncryptionHelper.dropNodeKey(node);
      await expect
        .poll(() => haEncryptionHelper.pmmManagedStatus(node), { timeout: Timeouts.TWO_MINUTES })
        .toContain('RUNNING');
      await haClusterHelper.waitForReadyPods(defaultReplicas);
    };

    await pmmTest.step(`Verify "${node}" refuses to start with a newly generated key`, async () => {
      haEncryptionHelper.generateNodeKey(node);
      await verifyRefusesToStart(['cannot decrypt stored credentials']);
      await restoreClusterKey();
    });

    await pmmTest.step(`Verify "${node}" refuses to start without a key`, async () => {
      haEncryptionHelper.removeNodeKeyFile(node);
      await verifyRefusesToStart([`encryption key not found at ${nodeKeyPath}`]);
      await restoreClusterKey();
    });

    await pmmTest.step(`Verify "${node}" ignores PMM_ENCRYPTION_ACCEPT_KEY_LOSS`, async () => {
      // With no key at all, pmm-managed refuses before it reads the variable.
      haEncryptionHelper.generateNodeKey(node);
      await verifyRefusesToStart(
        ['PMM_ENCRYPTION_ACCEPT_KEY_LOSS is ignored in HA mode', 'cannot decrypt stored credentials'],
        { PMM_ENCRYPTION_ACCEPT_KEY_LOSS: '1' },
      );
    });

    await pmmTest.step(`Give "${node}" the cluster's key back and verify the cluster`, async () => {
      const since = await api.prometheusApi.waitForServerTime();

      await restoreClusterKey();
      await haClusterHelper.waitForApiServing(api.haApi);

      const podNames = haClusterHelper.podNames();

      for (const podName of podNames) {
        expect(haEncryptionHelper.hasNodeKey(podName), `"${podName}" must use the chart's key`).toBe(false);
        expect(haEncryptionHelper.mountedKey(podName), `"${podName}" must have the new key`).toEqual(
          rotatedKey,
        );
      }

      await haClusterHelper.verifySingleLeader(api.haApi, podNames);
      await verifyMysqlConnected(api, serviceName, since);
    });
  },
);
