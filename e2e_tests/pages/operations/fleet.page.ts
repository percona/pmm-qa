import BasePage from '@pages/base.page';
import { tableDataRows } from '@helpers/tableLocators';

export default class OperationsFleetPage extends BasePage {
  readonly url = 'pmm-ui/operations';
  readonly processLabels = { arbiter: 'Arbiter', mongod: 'mongod' };
  builders = {
    memberCell: (serviceName: string, text: string) =>
      this.builders.memberRow(serviceName).getByRole('cell', { exact: true, name: text }),
    memberRow: (serviceName: string) =>
      this.page.getByRole('row').filter({
        has: this.page.getByRole('cell', { exact: true, name: serviceName }),
        hasNot: this.page.getByRole('table'),
      }),
  };
  buttons = {
    expandAll: this.page.getByRole('button', { exact: true, name: 'Expand all' }),
  };
  elements = {
    clusterRows: this.page.locator(tableDataRows),
    title: this.page.getByRole('heading', { exact: true, level: 1, name: 'Fleet' }),
  };
  inputs = {};
  messages = {};
}
