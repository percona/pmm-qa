import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';
import { Timeouts } from '@helpers/timeouts';

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorizeSession();
});

pmmTest(
  'PMM-TXXXX - Verify Automations shows that the latest scan reached every node @operations',
  async ({ operationsAutomationsPage, operationsEnv, page }) => {
    expect(operationsEnv.fault_nodes, 'a fault node fails its scan on purpose').toHaveLength(0);

    await page.goto(operationsAutomationsPage.url);
    await expect(operationsAutomationsPage.elements.title).toBeVisible();
    await operationsAutomationsPage.buttons.scansTab.click();

    // A scheduled scan may be running: the page polls until it ends.
    await expect(operationsAutomationsPage.builders.latestScanStatus('Success')).toBeVisible({
      timeout: Timeouts.FIVE_MINUTES,
    });
    await expect(operationsAutomationsPage.elements.allNodesAnswered).toBeVisible();
    await expect(operationsAutomationsPage.elements.allServicesAnswered).toBeVisible();
  },
);
