import BasePage from '@pages/base.page';
import { tableDataRows } from '@helpers/tableLocators';
import apiEndpoints from '@helpers/apiEndpoints';

export default class OperationsNodesPage extends BasePage {
  readonly url = 'pmm-ui/operations/nodes';
  builders = {
    failingFilter: (count: number) =>
      this.page.getByRole('button', { exact: true, name: `${count} failing` }),
    filter: (name: 'All' | 'Monitored' | 'Not monitored') =>
      this.page.getByRole('button', { exact: true, name }),
    installButton: (nodeName: string) =>
      this.builders.nodeRow(nodeName).getByRole('button', { exact: true, name: 'Install MongoDB' }),
    moreActionsButton: (nodeName: string) =>
      this.builders
        .nodeRow(nodeName)
        .getByRole('button', { exact: true, name: `More actions for ${nodeName}` }),
    nodeRow: (nodeName: string) =>
      this.page
        .locator(tableDataRows)
        .filter({ has: this.page.getByRole('cell', { exact: true, name: nodeName }) }),
    nodeText: (nodeName: string, text: string) =>
      this.builders.nodeRow(nodeName).getByText(text, { exact: true }),
    removedMessage: (nodeName: string) =>
      this.page.getByText(
        `Removed ${nodeName} from Operations. If PMM still monitors it, it comes back on the next scan and is counted again.`,
        { exact: true },
      ),
    scanButton: (nodeName: string) =>
      this.builders.nodeRow(nodeName).getByRole('button', { exact: true, name: 'Scan' }),
  };
  buttons = {
    confirmRemoval: this.page.getByRole('dialog').getByRole('button', { exact: true, name: 'Remove entry' }),
    removeDuplicateEntry: this.page.getByRole('menuitem', { exact: true, name: 'Remove duplicate entry' }),
    scanAll: this.page.getByRole('button', { name: /^(Scan all|Scanning…)$/ }),
  };
  elements = {
    rows: this.page.locator(tableDataRows),
    title: this.page.getByRole('heading', { exact: true, level: 1, name: 'Nodes' }),
  };
  inputs = {};
  messages = {};

  removeEntry = async (nodeName: string) => {
    await this.builders.moreActionsButton(nodeName).click();
    await this.buttons.removeDuplicateEntry.click();
    await this.buttons.confirmRemoval.click();
  };

  scanNode = async (nodeName: string) => {
    const triggered = this.page.waitForResponse((response) =>
      response.url().endsWith(`${apiEndpoints.operations.scans}:trigger`),
    );

    await this.builders.scanButton(nodeName).click();

    const response = await triggered;

    return {
      scanId: ((await response.json()) as { run_id?: string }).run_id ?? '',
      status: response.status(),
    };
  };
}
