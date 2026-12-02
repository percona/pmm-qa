import { expect } from '@playwright/test';
import pmmTest from '@fixtures/pmmTest';
import apiEndpoints from '@helpers/apiEndpoints';
import GrafanaHelper from '@helpers/grafana.helper';
import { Timeouts } from '@helpers/timeouts';

pmmTest.describe.configure({ mode: 'default' });

const suffix = Date.now();
const editor = { password: 'PMM-T2934-editor', username: `pmm-t2934-editor-${suffix}` };
const folders = {
  dst: { title: `pmm-15971-dst-${suffix}`, uid: '' },
  src: { title: `pmm-15971-src-${suffix}`, uid: '' },
};
let editorId = 0;

pmmTest.beforeEach(async ({ api, grafanaHelper, request }) => {
  await grafanaHelper.authorize();
  editorId = await grafanaHelper.createUser(editor.username, editor.password);
  await grafanaHelper.promoteToEditor(editorId);
  folders.src.uid = await api.grafanaApi.createFolder(folders.src.title);
  folders.dst.uid = await api.grafanaApi.createFolder(folders.dst.title);

  // Grafana caches role permissions, so a new folder can stay hidden from a new Editor for about a minute.
  for (const { uid } of Object.values(folders)) {
    await expect
      .poll(
        async () =>
          (
            await request.get(`${apiEndpoints.grafana.folders}/${uid}`, {
              headers: GrafanaHelper.getAuthHeader(editor.username, editor.password),
            })
          ).status(),
        {
          intervals: [Timeouts.FIVE_SECONDS],
          message: `The Editor must see folder ${uid}`,
          timeout: Timeouts.TWO_MINUTES,
        },
      )
      .toEqual(200);
  }
});

pmmTest.afterEach(async ({ api, grafanaHelper }) => {
  // Deleting the destination folder takes the moved source folder with it.
  if ((await api.grafanaApi.getFolders()).some(({ uid }) => uid === folders.src.uid)) {
    await api.grafanaApi.deleteFolder(folders.src.uid);
  }

  await api.grafanaApi.deleteFolder(folders.dst.uid);
  expect((await grafanaHelper.deleteUser(editorId)).status(), `Delete user ${editor.username}`).toEqual(200);
});

pmmTest(
  'PMM-T2934 - Verify an Editor who moves a folder does not become its admin @rbac',
  async ({ grafanaHelper, page, request, searchDashboardsPage }) => {
    const editorHeaders = GrafanaHelper.getAuthHeader(editor.username, editor.password);
    const srcFolderApi = `${apiEndpoints.grafana.folders}/${folders.src.uid}`;

    await grafanaHelper.signInAs(editor.username, editor.password);

    await pmmTest.step('Editor moves the source folder into the destination folder', async () => {
      await page.goto(searchDashboardsPage.folderUrl(folders.src.uid));
      await expect(searchDashboardsPage.elements.folderTitle).toHaveText(folders.src.title, {
        timeout: Timeouts.ONE_MINUTE,
      });
      await searchDashboardsPage.moveOpenFolderTo(folders.dst.title);
      await page.goto(searchDashboardsPage.folderUrl(folders.dst.uid));
      await expect(searchDashboardsPage.builders.folderRow(folders.src.title)).toBeVisible({
        timeout: Timeouts.ONE_MINUTE,
      });
    });

    await pmmTest.step('Folder actions do not offer Manage permissions to the Editor', async () => {
      await page.goto(searchDashboardsPage.folderUrl(folders.src.uid));
      await searchDashboardsPage.buttons.folderActions.click({ timeout: Timeouts.ONE_MINUTE });
      await expect(searchDashboardsPage.builders.folderAction('Move this folder')).toBeVisible();
      await expect(searchDashboardsPage.builders.folderAction('Manage permissions')).toHaveCount(0);
    });

    // Grafana 12.4 has no permissions page for a folder: /dashboards/f/<uid>/permissions shows the folder itself,
    // to Admin too, so the refusal is checked where it is enforced, on the folder permissions API.
    await pmmTest.step('The Editor is refused reading or changing the folder permissions', async () => {
      const read = await request.get(`${srcFolderApi}/permissions`, { headers: editorHeaders });

      expect(read.status(), await read.text()).toEqual(403);

      const grant = await request.post(
        `/graph/api/access-control/folders/${folders.src.uid}/users/${editorId}`,
        { data: { permission: 'Admin' }, headers: editorHeaders },
      );

      expect(grant.status(), await grant.text()).toEqual(403);

      const folder = await request.get(srcFolderApi, {
        headers: editorHeaders,
        params: { accesscontrol: true },
      });

      expect(folder.status(), await folder.text()).toEqual(200);
      expect(((await folder.json()) as { canAdmin: boolean }).canAdmin).toBe(false);
    });

    await pmmTest.step('Admin sees no Admin permission for the Editor on the folder', async () => {
      await grafanaHelper.signInAs('admin', process.env.ADMIN_PASSWORD || 'admin');
      await page.goto(searchDashboardsPage.folderUrl(folders.src.uid));
      await searchDashboardsPage.buttons.folderActions.click({ timeout: Timeouts.ONE_MINUTE });
      await searchDashboardsPage.builders.folderAction('Manage permissions').click();
      await expect(searchDashboardsPage.builders.permissionRow('admin')).toBeVisible({
        timeout: Timeouts.THIRTY_SECONDS,
      });
      await expect(
        searchDashboardsPage.builders.permissionRow(editor.username).filter({ hasText: 'Admin' }),
      ).toHaveCount(0);
    });
  },
);
