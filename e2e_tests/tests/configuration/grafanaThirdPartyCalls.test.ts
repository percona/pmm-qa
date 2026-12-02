import pmmTest from '@fixtures/pmmTest';
import GrafanaHelper from '@helpers/grafana.helper';
import { Timeouts } from '@helpers/timeouts';
import { expect } from '@playwright/test';

const grafanaIni = '/etc/grafana/grafana.ini';
const grafanaIniBackup = '/tmp/grafana.ini.pmm-t2900';

pmmTest.beforeEach(async ({ cliHelper, grafanaHelper, page, updatesPage }) => {
  cliHelper.execute(`docker exec pmm-server cp ${grafanaIni} ${grafanaIniBackup}`).assertSuccess();
  await grafanaHelper.authorize();
  await page.addLocatorHandler(updatesPage.buttons.remindMeLater, async () => {
    await updatesPage.buttons.remindMeLater.click();
  });
});

pmmTest.afterEach(async ({ api, cliHelper, dockerHelper, request, serverAdminSettingsPage }) => {
  cliHelper
    .execute(`docker exec pmm-server sh -c 'cp ${grafanaIniBackup} ${grafanaIni} && rm ${grafanaIniBackup}'`)
    .assertSuccess();
  dockerHelper.supervisorctl('restart', 'grafana');
  await api.grafanaApi.waitForHealth();

  const response = await request.get('graph/api/admin/settings', { headers: GrafanaHelper.getAuthHeader() });

  expect(response.status(), await response.text()).toEqual(200);

  const settings = (await response.json()) as Record<string, Record<string, string>>;

  for (const { key, section, value } of serverAdminSettingsPage.grafanaCallsHomeSettings) {
    expect(settings[section][key], `${section}.${key} after restoring ${grafanaIni}`).toEqual(value);
  }
});

pmmTest(
  'PMM-T2900 - Verify Grafana in PMM Server does not report usage, check for plugin updates or use Gravatar avatars by default, still lists plugins and their version history, and turns them back on from its configuration @settings',
  async ({ api, cliHelper, dockerHelper, page, pluginsPage, serverAdminSettingsPage, usersPage }) => {
    await pmmTest.step(
      'Verify usage reporting, update checks, news, reports and Gravatar are off',
      async () => {
        await page.goto(serverAdminSettingsPage.url);
        await expect(serverAdminSettingsPage.elements.settingsTitle).toBeVisible({
          timeout: Timeouts.ONE_MINUTE,
        });

        for (const { key, section, value } of serverAdminSettingsPage.grafanaCallsHomeSettings) {
          await expect(
            serverAdminSettingsPage.builders.settingValue(section, key),
            `${section}.${key}`,
          ).toHaveText(value);
        }
      },
    );

    await pmmTest.step('Verify the admin user shows the default avatar', async () => {
      await page.goto(usersPage.url);
      await expect(usersPage.builders.avatar('admin')).toHaveAttribute('src', usersPage.defaultAvatarSrc, {
        timeout: Timeouts.ONE_MINUTE,
      });
    });

    await pmmTest.step(
      'Verify the plugin update checker and Angular pattern download never start',
      async () => {
        const grafanaLog = dockerHelper.getGrafanaLogSinceStart();

        expect(grafanaLog).toContain('msg=starting module=*');
        expect(grafanaLog).not.toMatch(
          /module=\*(updatemanager\.PluginsService|angulardetectorsprovider\.Dynamic)/,
        );
      },
    );

    await pmmTest.step('Verify ClickHouse is listed among installed plugins', async () => {
      await page.goto(pluginsPage.url);
      await expect(pluginsPage.elements.installedFilter).toBeChecked({ timeout: Timeouts.ONE_MINUTE });
      await expect(pluginsPage.builders.pluginCard(pluginsPage.clickHouse)).toBeVisible();
    });

    await pmmTest.step('Verify ClickHouse version history marks the installed version', async () => {
      await pluginsPage.builders.pluginCard(pluginsPage.clickHouse).click();
      await pluginsPage.buttons.versionHistoryTab.click();
      await expect(pluginsPage.elements.installedVersion).toHaveCount(1, {
        timeout: Timeouts.THIRTY_SECONDS,
      });
      await expect.poll(async () => await pluginsPage.elements.versions.count()).toBeGreaterThan(1);
    });

    await pmmTest.step(
      'Turn usage reporting, plugin update checks and Gravatar on and restart Grafana',
      async () => {
        cliHelper
          .execute(
            `docker exec pmm-server sed -i -e 's/^reporting_enabled = false$/reporting_enabled = true/' -e 's/^check_for_plugin_updates = false$/check_for_plugin_updates = true/' -e 's/^disable_gravatar = true$/disable_gravatar = false/' ${grafanaIni}`,
          )
          .assertSuccess();
        // Grafana downloads Angular patterns at start only when its last download is over a day old.
        cliHelper
          .execute(
            `docker exec pmm-server psql -U postgres -d grafana -c "DELETE FROM kv_store WHERE namespace = 'plugin.angularpatterns' AND key = 'last_updated'"`,
          )
          .assertSuccess();
        dockerHelper.supervisorctl('restart', 'grafana');
        await api.grafanaApi.waitForHealth();
      },
    );

    await pmmTest.step('Verify usage reporting, plugin update checks and Gravatar are on', async () => {
      await page.goto(serverAdminSettingsPage.url);
      await expect(serverAdminSettingsPage.elements.settingsTitle).toBeVisible({
        timeout: Timeouts.ONE_MINUTE,
      });

      for (const { key, section, value } of serverAdminSettingsPage.grafanaCallsHomeEnabledSettings) {
        await expect(
          serverAdminSettingsPage.builders.settingValue(section, key),
          `${section}.${key}`,
        ).toHaveText(value);
      }
    });

    await pmmTest.step('Verify the admin user avatar is loaded through Grafana avatar service', async () => {
      await page.goto(usersPage.url);
      await expect(usersPage.builders.avatar('admin')).toHaveAttribute('src', usersPage.gravatarSrc, {
        timeout: Timeouts.ONE_MINUTE,
      });
    });

    await pmmTest.step(
      'Verify the plugin update check and Angular pattern download reach grafana.com',
      async () => {
        for (const message of [
          /logger=plugins\.update\.checker .*msg="Update check succeeded"/,
          /logger=plugin\.angulardetectorsprovider\.dynamic .*msg="Patterns update finished"/,
        ]) {
          await expect
            .poll(() => message.test(dockerHelper.getGrafanaLogSinceStart()), {
              message: `${message} in the Grafana log`,
              timeout: Timeouts.ONE_MINUTE,
            })
            .toBe(true);
        }

        // Grafana logs the pattern update as finished even when the download failed.
        expect(dockerHelper.getGrafanaLogSinceStart()).not.toContain('Error while updating detectors');
      },
    );
  },
);
