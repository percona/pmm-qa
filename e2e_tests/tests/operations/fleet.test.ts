import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';
import { OperationsEnv } from '@interfaces/operations';

const replicaSetMembers = (env: OperationsEnv) => {
  const members = env.clusters
    .filter((cluster) => cluster.kind === 'replicaset')
    .flatMap((cluster) => cluster.members);

  expect(members).not.toHaveLength(0);
  expect(members.map((member) => member.pmm_service_name)).not.toContain(null);

  return members;
};

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorizeSession();
});

pmmTest(
  'PMM-TXXXX - Verify Fleet shows every replica set member with its member state @operations',
  async ({ operationsEnv, operationsFleetPage, page }) => {
    const members = replicaSetMembers(operationsEnv);

    await pmmTest.step('Open Fleet and unfold every cluster', async () => {
      await page.goto(operationsFleetPage.url);
      await expect(operationsFleetPage.elements.title).toBeVisible();
      await expect(operationsFleetPage.elements.clusterRows).not.toHaveCount(0);
      await operationsFleetPage.buttons.expandAll.click();
    });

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
  'PMM-TXXXX - Verify Fleet shows every cluster healthy with all its members up @operations',
  async ({ operationsEnv, operationsFleetPage, page }) => {
    expect(operationsEnv.clusters).not.toHaveLength(0);

    await page.goto(operationsFleetPage.url);
    await expect(operationsFleetPage.elements.title).toBeVisible();

    for (const cluster of operationsEnv.clusters) {
      const type = operationsFleetPage.clusterTypeLabels[cluster.kind];
      const members = `${cluster.members.length}/${cluster.members.length}`;

      await pmmTest.step(`Verify ${cluster.name}`, async () => {
        await expect(operationsFleetPage.builders.clusterCell(cluster.name, type, 'Healthy')).toBeVisible();
        await expect(operationsFleetPage.builders.clusterCell(cluster.name, type, members)).toBeVisible();
      });
    }
  },
);

pmmTest(
  'PMM-TXXXX - Verify Fleet Services lists every replica set member up with its member state @operations',
  async ({ operationsEnv, operationsFleetPage, page }) => {
    const members = replicaSetMembers(operationsEnv);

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
