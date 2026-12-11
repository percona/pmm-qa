import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';
import { expectedFault } from '@testdata/operationsFaults';
import { Timeouts } from '@helpers/timeouts';

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorizeSession();
});

pmmTest(
  'PMM-TXXXX - Verify Nodes offers an install on every node with no database @operations',
  async ({ operationsEnv, operationsNodesPage, page }) => {
    const targets = operationsEnv.install_targets.filter((target) => target.empty);

    expect(targets, 'the stack has empty install targets').not.toHaveLength(0);

    await page.goto(operationsNodesPage.url);
    await expect(operationsNodesPage.elements.title).toBeVisible();

    for (const target of targets) {
      await pmmTest.step(`Verify ${target.node_name}`, async () => {
        await expect(operationsNodesPage.builders.nodeText(target.node_name, 'No database')).toBeVisible();
        await expect(operationsNodesPage.builders.installButton(target.node_name)).toBeEnabled();
      });
    }
  },
);

pmmTest(
  'PMM-TXXXX - Verify Nodes offers an install on a fault node only when its scan passed, and says why not @operations',
  async ({ operationsFaultNodes, operationsNodesPage, page }) => {
    await page.goto(operationsNodesPage.url);
    await expect(operationsNodesPage.elements.title).toBeVisible();

    for (const node of operationsFaultNodes) {
      const expected = expectedFault(node.fault);
      const texts =
        expected.scanFails === 'node'
          ? [expected.automation, `Scans failing: ${expected.scanError}`]
          : [expected.automation];

      await pmmTest.step(`Verify ${node.node_name}`, async () => {
        for (const text of texts) {
          await expect(operationsNodesPage.builders.nodeText(node.node_name, text)).toBeVisible();
        }

        await expect(operationsNodesPage.builders.installButton(node.node_name)).toBeEnabled({
          enabled: expected.automation === 'Ready',
        });
      });
    }
  },
);

pmmTest.describe('Remove a node entry', () => {
  pmmTest.afterEach(async ({ operationsApi, operationsSpareTarget }) => {
    expect(
      (await operationsApi.restoreHost(operationsSpareTarget.nodeId)).automation_eligible,
      'the node is back and can take an install',
    ).toBe(true);
  });

  pmmTest(
    "PMM-TXXXX - Verify removing a node's entry drops it from Nodes until Scan all brings it back @operations",
    async ({ operationsNodesPage, operationsSpareTarget: { nodeName }, page }) => {
      await page.goto(operationsNodesPage.url);
      await operationsNodesPage.removeEntry(nodeName);

      await pmmTest.step('Verify the node leaves the list', async () => {
        await expect(operationsNodesPage.builders.removedMessage(nodeName)).toBeVisible();
        await expect(operationsNodesPage.builders.nodeRow(nodeName)).toHaveCount(0);
      });

      await pmmTest.step('Verify Scan all brings the node back with no database', async () => {
        await expect(async () => {
          await operationsNodesPage.buttons.scanAll.click();
          await expect(operationsNodesPage.builders.nodeText(nodeName, 'No database')).toBeVisible({
            timeout: Timeouts.TWO_MINUTES,
          });
        }).toPass({ intervals: [Timeouts.FIFTEEN_SECONDS], timeout: Timeouts.TEN_MINUTES });
      });
    },
  );
});
