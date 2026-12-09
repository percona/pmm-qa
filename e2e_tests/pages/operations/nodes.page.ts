import BasePage from '@pages/base.page';
import { tableDataRows } from '@helpers/tableLocators';

export default class OperationsNodesPage extends BasePage {
  readonly url = 'pmm-ui/operations/nodes';
  builders = {
    installButton: (nodeName: string) =>
      this.builders.nodeRow(nodeName).getByRole('button', { exact: true, name: 'Install MongoDB' }),
    noDatabase: (nodeName: string) =>
      this.builders.nodeRow(nodeName).getByText('No database', { exact: true }),
    nodeRow: (nodeName: string) =>
      this.page
        .locator(tableDataRows)
        .filter({ has: this.page.getByRole('cell', { exact: true, name: nodeName }) }),
  };
  buttons = {};
  elements = {
    title: this.page.getByRole('heading', { exact: true, level: 1, name: 'Nodes' }),
  };
  inputs = {};
  messages = {};
}
