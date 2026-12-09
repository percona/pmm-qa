import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorizeSession();
});

pmmTest(
  'PMM-TXXXX - Verify Nodes offers an install on every node with no database @operations',
  async ({ operationsEnv, operationsNodesPage, page }) => {
    const targets = operationsEnv.install_targets.filter((target) => target.empty);

    expect(targets).not.toHaveLength(0);

    await page.goto(operationsNodesPage.url);
    await expect(operationsNodesPage.elements.title).toBeVisible();

    for (const target of targets) {
      await pmmTest.step(`Verify ${target.node_name}`, async () => {
        await expect(operationsNodesPage.builders.noDatabase(target.node_name)).toBeVisible();
        await expect(operationsNodesPage.builders.installButton(target.node_name)).toBeEnabled();
      });
    }
  },
);
