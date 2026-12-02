import { expect } from '@playwright/test';
import BasePage from '@pages/base.page';
import { Timeouts } from '@helpers/timeouts';

export default class SearchDashboardsPage extends BasePage {
  url = 'graph/dashboards';
  builders = {
    collapseFolderButton: (folderName: string) =>
      this.grafanaIframe().getByRole('button', { name: `Collapse folder ${folderName}` }),
    dashboardLink: (dashboardName: string) => this.builders.dashboardRow(dashboardName).getByRole('link'),
    // Grafana gives a folder row and a dashboard row the same test id; only a dashboard row carries icon-apps.
    dashboardRow: (dashboardName: string) =>
      this.grafanaIframe()
        .getByTestId(`data-testid browse dashboards row ${dashboardName}`)
        .filter({ has: this.page.getByTestId('icon-apps') }),
    expandFolderButton: (folderName: string) =>
      this.grafanaIframe().getByRole('button', { name: `Expand folder ${folderName}` }),
    folderAction: (actionName: string) =>
      this.grafanaIframe().getByRole('menuitem', { exact: true, name: actionName }),
    folderPickerItem: (folderName: string) =>
      this.elements.moveDialog.getByRole('treeitem').filter({ hasText: folderName }),
    folderRow: (folderName: string) =>
      this.grafanaIframe().getByTestId(`data-testid browse dashboards row ${folderName}`),
    permissionRow: (name: string) =>
      this.elements.permissionsDrawer
        .getByRole('row')
        .filter({ has: this.page.getByText(name, { exact: true }) }),
  };
  buttons = {
    folderActions: this.grafanaIframe().getByRole('button', { exact: true, name: 'Folder actions' }),
    move: this.grafanaIframe().getByRole('dialog').getByRole('button', { exact: true, name: 'Move' }),
    selectFolder: this.grafanaIframe().getByRole('dialog').getByRole('button', { name: 'Select folder' }),
  };
  elements = {
    folderTitle: this.grafanaIframe().getByRole('heading', { level: 1 }),
    moveDialog: this.grafanaIframe().getByRole('dialog'),
    permissionsDrawer: this.grafanaIframe().getByRole('dialog', { name: /Manage permissions/ }),
    rows: this.grafanaIframe().getByTestId(/^data-testid browse dashboards row /),
  };
  inputs = {
    search: this.grafanaIframe().getByRole('textbox', { name: 'Search for dashboards and folders' }),
  };
  messages = {};

  folderUrl = (folderUid: string) => `${this.url}/f/${folderUid}`;

  moveOpenFolderTo = async (targetFolderName: string) => {
    await this.buttons.folderActions.click({ timeout: Timeouts.ONE_MINUTE });
    await this.builders.folderAction('Move this folder').click();
    await this.buttons.selectFolder.click();
    await this.page.keyboard.type(targetFolderName);
    await this.builders.folderPickerItem(targetFolderName).click({ timeout: Timeouts.THIRTY_SECONDS });
    await expect(this.buttons.selectFolder).toContainText(targetFolderName);
    await this.buttons.move.click();
    await expect(this.elements.moveDialog).toBeHidden();
  };
}
