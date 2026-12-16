import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';

const scansKept = { key: 'RUN_RETENTION', label: 'Scans kept', underMinimum: 9, unit: 'rows' };

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorizeSession();
});

pmmTest(
  'PMM-T00020 - Verify Settings shows every scan setting on its tab with its allowed range and nothing to save, and says scans log in to no database @operations',
  async ({ operationsSettingsPage, page }) => {
    await page.goto(operationsSettingsPage.url);
    await expect(operationsSettingsPage.elements.title).toBeVisible();

    for (const [tab, fields] of Object.entries(operationsSettingsPage.fieldsByTab)) {
      await pmmTest.step(`Verify the ${tab} tab`, async () => {
        await operationsSettingsPage.builders.tab(tab).click();

        for (const field of fields) {
          await expect(operationsSettingsPage.builders.field(field)).toBeVisible();
        }

        for (const [field, range] of Object.entries(operationsSettingsPage.rangesByTab[tab])) {
          await expect(operationsSettingsPage.builders.field(field)).toHaveAccessibleDescription(range);
        }

        await expect(operationsSettingsPage.buttons.save).toBeDisabled();
      });
    }

    await pmmTest.step('Verify Connect to MongoDB says scans read MongoDB without credentials', async () => {
      await operationsSettingsPage.builders.tab('General').click();
      await expect(
        operationsSettingsPage.builders.help(operationsSettingsPage.credentialFreeScanHelp),
      ).toBeVisible();
    });
  },
);

pmmTest.describe('Change a setting', () => {
  pmmTest.afterEach(async ({ operationsApi }) => {
    expect(
      (await operationsApi.resetSetting(scansKept.key)).has_override,
      `${scansKept.label} is back to its deployed value`,
    ).toBe(false);
  });

  pmmTest(
    'PMM-T00021 - Verify the form refuses a setting outside its range without saving it, a saved one persists marked overridden with its default, and Reset puts the default back @operations',
    async ({ operationsApi, operationsSettingsPage, page }) => {
      const { default_value: defaultValue, has_override: overridden } = await operationsApi.getSetting(
        scansKept.key,
      );
      const field = operationsSettingsPage.builders.field(`${scansKept.label} (${scansKept.unit})`);
      const changed = String(Number(defaultValue) + 1);

      expect(overridden, `nothing overrides ${scansKept.label} before the test`).toBe(false);
      expect(Number(defaultValue), `the deployed ${scansKept.label}`).toBeGreaterThan(0);

      await pmmTest.step(
        `Verify ${scansKept.label} refuses zero and a value under its minimum before saving`,
        async () => {
          await page.goto(operationsSettingsPage.url);
          await operationsSettingsPage.builders.tab('Advanced').click();

          for (const value of ['0', String(scansKept.underMinimum)]) {
            await field.fill(value);
            await expect(field).toHaveAttribute('aria-invalid', 'true');
            await expect(operationsSettingsPage.buttons.save).toBeDisabled();
          }
        },
      );

      await pmmTest.step(`Change ${scansKept.label} and save it`, async () => {
        await page.goto(operationsSettingsPage.url);
        await operationsSettingsPage.builders.tab('Advanced').click();
        await field.fill(changed);
        await operationsSettingsPage.buttons.save.click();
        await expect(operationsSettingsPage.messages.saved).toBeVisible();
      });

      await pmmTest.step('Verify the saved value persists, marked overridden with its default', async () => {
        await page.reload();
        await operationsSettingsPage.builders.tab('Advanced').click();
        await expect(field).toHaveValue(changed);
        await expect(operationsSettingsPage.elements.overridden).toBeVisible();
        await expect(
          operationsSettingsPage.builders.defaultValue(`${String(defaultValue)} ${scansKept.unit}`),
        ).toBeVisible();
      });

      await pmmTest.step('Verify Reset puts the default back', async () => {
        await operationsSettingsPage.buttons.reset.click();
        await expect(operationsSettingsPage.builders.resetMessage(scansKept.label)).toBeVisible();
        await expect(field).toHaveValue(String(defaultValue));
        await expect(operationsSettingsPage.elements.overridden).toBeHidden();
      });
    },
  );
});
