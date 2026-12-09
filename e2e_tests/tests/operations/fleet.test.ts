import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorizeSession();
});

pmmTest(
  'PMM-TXXXX - Verify Fleet shows every replica set member with its member state @operations',
  async ({ operationsEnv, operationsFleetPage, page }) => {
    const members = operationsEnv.clusters
      .filter((cluster) => cluster.kind === 'replicaset')
      .flatMap((cluster) => cluster.members);

    expect(members).not.toHaveLength(0);
    expect(members.map((member) => member.pmm_service_name)).not.toContain(null);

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
