import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorizeSession();
});

pmmTest(
  'PMM-TXXXX - Verify Settings shows every scan setting on its tab with nothing to save @operations',
  async ({ operationsEnv, operationsSettingsPage, page }) => {
    expect(operationsEnv.capabilities.operations_enabled, 'Operations is on in PMM').toBe(true);

    await page.goto(operationsSettingsPage.url);
    await expect(operationsSettingsPage.elements.title).toBeVisible();

    for (const [tab, fields] of Object.entries(operationsSettingsPage.fieldsByTab)) {
      await pmmTest.step(`Verify the ${tab} tab`, async () => {
        await operationsSettingsPage.builders.tab(tab).click();

        for (const field of fields) {
          await expect(operationsSettingsPage.builders.field(field)).toBeVisible();
        }

        await expect(operationsSettingsPage.buttons.save).toBeDisabled();
      });
    }
  },
);
