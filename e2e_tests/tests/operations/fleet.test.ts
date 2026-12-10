import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';
import { replicaSetMembers } from '@helpers/operationsEnv';
import { expectedFault } from '@testdata/operationsFaults';

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorizeSession();
});

pmmTest(
  'PMM-TXXXX - Verify Fleet shows every cluster healthy and every replica set member in its member state @operations',
  async ({ operationsEnv, operationsFleetPage, page }) => {
    const members = replicaSetMembers(operationsEnv);

    expect(members, 'the stack has replica set members').not.toHaveLength(0);
    expect(
      members.map((member) => member.pmm_service_name),
      'every replica set member is a PMM service',
    ).not.toContain(null);

    await pmmTest.step('Open Fleet and unfold every cluster', async () => {
      await page.goto(operationsFleetPage.url);
      await expect(operationsFleetPage.elements.title).toBeVisible();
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

    for (const member of members) {
      const serviceName = String(member.pmm_service_name);
      const process =
        member.role === 'arbiter'
          ? operationsFleetPage.processLabels.arbiter
          : operationsFleetPage.processLabels.mongod;

      await pmmTest.step(`Verify ${serviceName}`, async () => {
        await expect(
          operationsFleetPage.builders.memberCell(serviceName, member.role.toUpperCase()),
        ).toBeVisible();
        await expect(operationsFleetPage.builders.memberCell(serviceName, process)).toBeVisible();
      });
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
  'PMM-TXXXX - Verify Fleet Services shows each fault database as PMM and the scan see it @operations',
  async ({ operationsFaultNodes, operationsFleetPage, page }) => {
    const databases = operationsFaultNodes.filter((node) => expectedFault(node.fault).serviceStatus);

    expect(databases, 'a fault database node runs beside the other fault nodes').not.toHaveLength(0);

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
  },
);
