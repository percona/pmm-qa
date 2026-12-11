import BasePage from '@pages/base.page';
import { tableDataRows } from '@helpers/tableLocators';

export default class OperationsFleetPage extends BasePage {
  readonly url = 'pmm-ui/operations';
  readonly clusterTypeLabels = { replicaset: 'Replica set', sharded: 'Sharded', standalone: 'Standalone' };
  readonly processLabels = { arbiter: 'Arbiter', mongod: 'mongod' };
  builders = {
    clusterCell: (clusterName: string, type: string, text: string) =>
      this.page
        .getByRole('row')
        .filter({ has: this.page.getByRole('cell', { exact: true, name: `${clusterName} ${type}` }) })
        .getByRole('cell', { exact: true, name: text }),
    memberCell: (serviceName: string, text: string) =>
      this.builders.memberRow(serviceName).getByRole('cell', { exact: true, name: text }),
    memberRow: (serviceName: string) =>
      this.page.getByRole('row').filter({
        has: this.page.getByRole('cell', { exact: true, name: serviceName }),
        hasNot: this.page.getByRole('table'),
      }),
    memberText: (serviceName: string, text: string) =>
      this.builders.memberRow(serviceName).getByText(text, { exact: true }),
    serviceDetail: (serviceName: string, label: string) =>
      this.builders
        .serviceDetails(serviceName)
        .locator('div', { has: this.page.locator(':scope > p', { hasText: new RegExp(`^${label}$`) }) })
        .locator(':scope > div'),
    serviceDetails: (serviceName: string) =>
      this.page.getByRole('dialog', { exact: true, name: serviceName }),
  };
  buttons = {
    closeServiceDetails: this.page.getByRole('button', { exact: true, name: 'Close service details' }),
    expandAll: this.page.getByRole('button', { exact: true, name: 'Expand all' }),
    refresh: this.page.getByRole('button', { exact: true, name: 'Refresh' }),
    servicesTab: this.page.getByRole('tab', { exact: true, name: 'Services' }),
  };
  elements = {
    clusterRows: this.page.locator(tableDataRows),
    developerPreview: this.page.getByTestId('om-developer-preview'),
    navItem: this.page.getByTestId('navitem-om'),
    switchedOff: this.page.getByTestId('om-switched-off'),
    title: this.page.getByRole('heading', { exact: true, level: 1, name: 'Fleet' }),
  };
  inputs = {};
  messages = {
    fleetUpdated: this.page.getByText('Fleet updated', { exact: true }),
  };
}
