import pmmTest from '@fixtures/pmmTest';
import { Timeouts } from '@helpers/timeouts';
import { expect } from '@playwright/test';

let azureDiscoverEnabled: boolean;

pmmTest.beforeAll(async ({ api }) => {
  ({ azurediscover_enabled: azureDiscoverEnabled } = (await api.settingsApi.getSettings()).settings);
});

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorize();
});

pmmTest.afterAll(async ({ api }) => {
  await api.settingsApi.changeSettings({ enable_azurediscover: azureDiscoverEnabled });
});

pmmTest(
  'PMM-T1106 - Verify the name RDS button on Add instance page @fb-instances',
  async ({ addInstancePage, page }) => {
    await page.goto(addInstancePage.url);
    await expect(addInstancePage.buttons.rds).toBeVisible({ timeout: Timeouts.TWO_MINUTES });
    await expect(addInstancePage.elements.rdsHeading).toHaveText('Amazon RDS');
  },
);

pmmTest(
  'PMM-T3039 - Verify old Add service links open the Add service page in PMM UI @fb-instances',
  async ({ addInstancePage, page }) => {
    // The server sends a top-level /graph/ link to the PMM UI, whose router redirects it.
    for (const { link, path, title } of [
      {
        link: 'graph/add-instance?orgId=1',
        path: addInstancePage.url,
        title: addInstancePage.titles.selection,
      },
      {
        link: 'pmm-ui/graph/add-instance',
        path: addInstancePage.url,
        title: addInstancePage.titles.selection,
      },
      {
        link: 'graph/add-instance/mysql',
        path: `${addInstancePage.url}/mysql`,
        title: addInstancePage.titles.mysql,
      },
    ]) {
      await pmmTest.step(link, async () => {
        await page.goto(link);
        await expect(page).toHaveURL(new RegExp(`/${path}$`), { timeout: Timeouts.THIRTY_SECONDS });
        await expect(addInstancePage.builders.title(title)).toBeVisible({ timeout: Timeouts.THIRTY_SECONDS });
      });
    }
  },
);

pmmTest(
  'PMM-T3040 - Verify an unknown or disabled service type opens the service type selection @fb-instances',
  async ({ addInstancePage, api, page }) => {
    await api.settingsApi.changeSettings({ enable_azurediscover: false });

    for (const type of ['foo', 'azure']) {
      await pmmTest.step(type, async () => {
        await page.goto(`${addInstancePage.url}/${type}`);
        await expect(page).toHaveURL(new RegExp(`/${addInstancePage.url}$`), {
          timeout: Timeouts.THIRTY_SECONDS,
        });
        await expect(addInstancePage.builders.title(addInstancePage.titles.selection)).toBeVisible({
          timeout: Timeouts.THIRTY_SECONDS,
        });
        await expect(addInstancePage.buttons.azure).toBeHidden();
      });
    }
  },
);
