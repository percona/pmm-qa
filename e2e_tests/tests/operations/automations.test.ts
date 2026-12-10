import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';
import { Timeouts } from '@helpers/timeouts';
import { expectedFault } from '@testdata/operationsFaults';

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorizeSession();
});

pmmTest(
  'PMM-TXXXX - Verify Automations shows the latest scan reaching every node but the failing fault nodes @operations',
  async ({ operationsAutomationsPage, operationsEnv, page }) => {
    pmmTest.setTimeout(Timeouts.THIRTY_MINUTES);

    const failures = operationsEnv.fault_nodes.map((node) => expectedFault(node.fault).scanFails);
    const failingNodes = failures.filter((scanFails) => scanFails === 'node').length;
    const failingServices = failures.filter((scanFails) => scanFails === 'service').length;

    await pmmTest.step('Open the scan history', async () => {
      await page.goto(operationsAutomationsPage.url);
      await expect(operationsAutomationsPage.elements.title).toBeVisible();
      await operationsAutomationsPage.buttons.scansTab.click();
    });

    await pmmTest.step('Verify the latest scan', async () => {
      await expect(
        operationsAutomationsPage.builders.latestScanStatus(
          failingNodes + failingServices > 0 ? 'Partial' : 'Success',
        ),
      ).toBeVisible({ timeout: Timeouts.FIFTEEN_MINUTES });
      await expect
        .poll(() => operationsAutomationsPage.unanswered('nodes'), {
          message: 'nodes the latest scan did not reach',
        })
        .toBe(failingNodes);
      await expect
        .poll(() => operationsAutomationsPage.unanswered('services'), {
          message: 'services the latest scan did not reach',
        })
        .toBe(failingServices);
    });
  },
);
