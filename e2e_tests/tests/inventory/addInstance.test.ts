import pmmTest from '@fixtures/pmmTest';
import { Timeouts } from '@helpers/timeouts';
import { expect } from '@playwright/test';

const valkeyServiceName = 'valkey_ui_added';
let azureDiscoverEnabled: boolean;

pmmTest.beforeAll(async ({ api }) => {
  ({ azurediscover_enabled: azureDiscoverEnabled } = (await api.settingsApi.getSettings()).settings);
});

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorize();
});

pmmTest.afterEach(async ({ api }) => {
  await api.inventoryApi.removeNodesByName([valkeyServiceName]);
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

pmmTest(
  'PMM-T3047 - Verify the External service endpoint refuses a URL with a query string or invalid credentials @fb-instances',
  async ({ addInstancePage, api, page }) => {
    const serviceName = 'external_bad_url';

    await page.goto(addInstancePage.url);
    await addInstancePage.builders.instanceType('external').click({ timeout: Timeouts.THIRTY_SECONDS });
    await addInstancePage.inputs.serviceName.fill(serviceName);
    await addInstancePage.buttons.parseFromUrl.check();

    for (const { error, url } of [
      { error: addInstancePage.urlErrors.query, url: 'http://external_pmm:42200/metrics?a=1' },
      { error: addInstancePage.urlErrors.invalid, url: 'http://us%zz@external_pmm:42200/metrics' },
    ]) {
      await pmmTest.step(url, async () => {
        await addInstancePage.inputs.url.fill(url);
        await addInstancePage.buttons.addService.click();
        await expect(addInstancePage.messages.urlError).toHaveText(error, { timeout: Timeouts.TEN_SECONDS });
        await expect(page).toHaveURL(new RegExp(`/${addInstancePage.url}/external$`));
      });
    }

    expect(
      (await api.inventoryApi.getServices()).services.map(({ service_name }) => service_name),
    ).not.toContain(serviceName);
  },
);

pmmTest(
  'PMM-T3050 - Verify the username stays required with TLS on and only a client certificate makes the password optional @fb-instances',
  async ({ addInstancePage, page }) => {
    const host = 'tls-credentials-check';
    const tlsCertificate = 'client-certificate';

    await pmmTest.step('MySQL with TLS on and no client certificate', async () => {
      await page.goto(`${addInstancePage.url}/mysql`);
      await addInstancePage.inputs.host.fill(host, { timeout: Timeouts.THIRTY_SECONDS });
      await addInstancePage.buttons.useTls.check();
      await addInstancePage.buttons.addService.click();
      await expect(addInstancePage.messages.usernameRequired).toBeVisible();
      await expect(addInstancePage.messages.passwordRequired).toBeVisible();
    });

    await pmmTest.step('MySQL with a client certificate', async () => {
      await addInstancePage.inputs.tlsCert.fill(tlsCertificate);
      await addInstancePage.buttons.addService.click();
      await expect(addInstancePage.messages.usernameRequired).toBeVisible();
      await expect(addInstancePage.messages.passwordError).toBeHidden();
    });

    await pmmTest.step('PostgreSQL with a client certificate', async () => {
      await page.goto(`${addInstancePage.url}/postgresql`);
      await addInstancePage.inputs.host.fill(host, { timeout: Timeouts.THIRTY_SECONDS });
      await addInstancePage.buttons.useTls.check();
      await addInstancePage.inputs.tlsCert.fill(tlsCertificate);
      await addInstancePage.buttons.addService.click();
      await expect(addInstancePage.messages.usernameRequired).toBeVisible();
      await expect(addInstancePage.messages.passwordError).toBeHidden();
    });

    await pmmTest.step('ProxySQL with TLS on, which takes no client certificate', async () => {
      await page.goto(`${addInstancePage.url}/proxysql`);
      await addInstancePage.inputs.host.fill(host, { timeout: Timeouts.THIRTY_SECONDS });
      await addInstancePage.buttons.useTls.check();
      await expect(addInstancePage.inputs.tlsCert).toBeHidden();
      await addInstancePage.buttons.addService.click();
      await expect(addInstancePage.messages.usernameRequired).toBeVisible();
      await expect(addInstancePage.messages.passwordRequired).toBeVisible();
    });
  },
);

pmmTest(
  'PMM-T3051 - Verify Valkey can be added from the Add service page @inventory',
  async ({ addInstancePage, api, credentials, page }) => {
    await page.goto(addInstancePage.url);
    await addInstancePage.fillRemoteDatabase('valkey', 'pmm-server', {
      host: 'valkey-primary-1',
      password: credentials.valkey.password,
      serviceName: valkeyServiceName,
      username: credentials.valkey.username,
    });
    await expect(addInstancePage.inputs.port).toHaveValue('6379');
    await expect(addInstancePage.inputs.connectionTimeout).toHaveAttribute('placeholder', '3s');
    expect((await addInstancePage.addService()).status()).toEqual(200);
    await expect
      .poll(() => api.inventoryApi.verifyAgentsAreRunning(valkeyServiceName), {
        message: `One or more agents are not running for ${valkeyServiceName}`,
        timeout: Timeouts.TWO_MINUTES,
      })
      .toBe(true);
    await api.grafanaApi.waitForMetric(
      `redis_uptime_in_seconds{service_name="${valkeyServiceName}"}`,
      Timeouts.TWO_MINUTES,
      'now-5m',
    );
  },
);
