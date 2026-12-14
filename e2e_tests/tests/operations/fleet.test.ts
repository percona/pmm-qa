import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';
import { Timeouts } from '@helpers/timeouts';
import { replicaSetMembers } from '@helpers/operationsEnv';
import { expectedFault } from '@testdata/operationsFaults';

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorizeSession();
});

pmmTest(
  'PMM-TXXXX - Verify Fleet refreshes on demand and shows every cluster healthy and every replica set member in its member state and MongoDB version @operations',
  async ({ operationsEnv, operationsFleetPage, page }) => {
    const members = replicaSetMembers(operationsEnv);

    expect(members, 'the stack has replica set members').not.toHaveLength(0);
    expect(
      members.map((member) => member.pmm_service_name),
      'every replica set member is a PMM service',
    ).not.toContain(null);
    expect(
      operationsEnv.clusters.map((cluster) => cluster.mongodb_version),
      'every cluster runs a known MongoDB version',
    ).not.toContain(null);

    await pmmTest.step('Refresh Fleet and wait until it says it is updated', async () => {
      await page.goto(operationsFleetPage.url);
      await operationsFleetPage.buttons.refresh.click();
      await expect(operationsFleetPage.messages.fleetUpdated).toBeVisible({ timeout: Timeouts.TWO_MINUTES });
    });

    await pmmTest.step('Unfold every cluster', async () => {
      await expect(operationsFleetPage.elements.clusterRows).not.toHaveCount(0);
      await operationsFleetPage.buttons.expandAll.click();
    });

    for (const cluster of operationsEnv.clusters) {
      const type = operationsFleetPage.clusterTypeLabels[cluster.kind];
      const up = `${cluster.members.length}/${cluster.members.length}`;

      await pmmTest.step(`Verify ${cluster.name}`, async () => {
        await expect(operationsFleetPage.builders.clusterCell(cluster.name, type, 'Healthy')).toBeVisible();
        await expect(operationsFleetPage.builders.clusterCell(cluster.name, type, up)).toBeVisible();
      });
    }

    for (const cluster of operationsEnv.clusters.filter(({ kind }) => kind === 'replicaset')) {
      for (const member of cluster.members) {
        const serviceName = String(member.pmm_service_name);
        const process =
          member.role === 'arbiter'
            ? operationsFleetPage.processLabels.arbiter
            : operationsFleetPage.processLabels.mongod;

        await pmmTest.step(`Verify ${serviceName}`, async () => {
          for (const text of [member.role.toUpperCase(), process, String(cluster.mongodb_version)]) {
            await expect(operationsFleetPage.builders.memberCell(serviceName, text)).toBeVisible();
          }
        });
      }
    }
  },
);

pmmTest(
  'PMM-TXXXX - Verify Fleet Services lists every replica set member up with its member state @operations',
  async ({ operationsEnv, operationsFleetPage, page }) => {
    const members = replicaSetMembers(operationsEnv);

    expect(members, 'the stack has replica set members').not.toHaveLength(0);
    expect(
      members.map((member) => member.pmm_service_name),
      'every replica set member is a PMM service',
    ).not.toContain(null);

    await page.goto(operationsFleetPage.url);
    await operationsFleetPage.buttons.servicesTab.click();

    for (const member of members) {
      const serviceName = String(member.pmm_service_name);

      await pmmTest.step(`Verify ${serviceName}`, async () => {
        await expect(operationsFleetPage.builders.memberCell(serviceName, 'Up')).toBeVisible();
        await expect(
          operationsFleetPage.builders.memberCell(serviceName, member.role.toUpperCase()),
        ).toBeVisible();
      });
    }
  },
);

pmmTest(
  "PMM-TXXXX - Verify a replica set member's details on Fleet Services say where it runs and what it is @operations",
  async ({ operationsEnv, operationsFleetPage, page }) => {
    const replicaSets = operationsEnv.clusters.filter((cluster) => cluster.kind === 'replicaset');

    expect(replicaSets, 'the stack has replica sets').not.toHaveLength(0);

    await page.goto(operationsFleetPage.url);
    await operationsFleetPage.buttons.servicesTab.click();

    for (const cluster of replicaSets) {
      for (const member of cluster.members) {
        const serviceName = String(member.pmm_service_name);
        const memberState = member.role.toUpperCase();

        await pmmTest.step(`Verify ${serviceName}`, async () => {
          await operationsFleetPage.builders.memberCell(serviceName, memberState).click();

          for (const [label, value] of Object.entries({
            Cluster: cluster.name,
            Endpoint: `${member.host}:${member.port}`,
            'Member state': memberState,
            Node: member.node_name,
            'Replication set': String(member.replica_set),
            Version: String(cluster.mongodb_version),
          })) {
            await expect(operationsFleetPage.builders.serviceDetail(serviceName, label)).toHaveText(value);
          }

          await operationsFleetPage.buttons.closeServiceDetails.click();
          await expect(operationsFleetPage.builders.serviceDetails(serviceName)).toBeHidden();
        });
      }
    }
  },
);

pmmTest(
  'PMM-TXXXX - Verify Fleet Services shows each fault database as PMM and the scan sees it, and keeps only those failing a scan on demand, each saying why @operations',
  async ({ operationsAutomationsPage, operationsFaultNodes, operationsFleetPage, page }) => {
    const databases = operationsFaultNodes.filter((node) => expectedFault(node.fault).serviceStatus);
    const failing = databases.filter((node) => expectedFault(node.fault).scanFails === 'service');
    const answering = databases.filter((node) => !expectedFault(node.fault).scanFails);

    expect(databases, 'a fault database node runs beside the other fault nodes').not.toHaveLength(0);
    expect(failing, 'a fault database fails its scan').not.toHaveLength(0);
    expect(answering, 'a fault database answers its scan').not.toHaveLength(0);

    await page.goto(operationsFleetPage.url);
    await operationsFleetPage.buttons.servicesTab.click();

    for (const node of databases) {
      const { scanError, serviceStatus } = expectedFault(node.fault);
      const texts = [serviceStatus, scanError].filter((text) => text !== undefined);

      await pmmTest.step(`Verify ${node.node_name}`, async () => {
        for (const text of texts) {
          await expect(operationsFleetPage.builders.memberText(node.node_name, text)).toBeVisible();
        }
      });
    }

    await pmmTest.step('Keep only the services failing a scan', async () => {
      await operationsFleetPage.buttons.failingFilter.click();

      for (const node of failing) {
        await expect(operationsFleetPage.builders.memberRow(node.node_name)).toBeVisible();
      }

      for (const node of answering) {
        await expect(operationsFleetPage.builders.memberRow(node.node_name)).toHaveCount(0);
      }
    });

    await pmmTest.step(
      'Open a failing database, whose details say why and link to the scan that failed',
      async () => {
        const [{ fault, node_name: serviceName }] = failing;
        const scanError = String(expectedFault(fault).scanError);

        await operationsFleetPage.builders.memberText(serviceName, scanError).click();
        await expect(
          operationsFleetPage.builders.serviceScanFailure(serviceName, `Scans failing: ${scanError}`),
        ).toBeVisible();
        await operationsFleetPage.builders.serviceOpenFailedScan(serviceName).click();
        await expect(operationsAutomationsPage.elements.expandedScan).toBeVisible();
      },
    );
  },
);
