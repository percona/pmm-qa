import BasePage from '@pages/base.page';

export default class OperationsAutomationsPage extends BasePage {
  readonly url = 'pmm-ui/operations/automations';
  builders = {
    latestScanStatus: (status: string) =>
      this.page
        .locator('div')
        .filter({ has: this.page.getByText(/ answered$/), hasNot: this.page.getByRole('table') })
        .getByText(status, { exact: true }),
  };
  buttons = {
    scansTab: this.page.getByRole('tab', { exact: true, name: 'Scans' }),
  };
  elements = {
    allNodesAnswered: this.page.getByText(/^([1-9]\d*) of \1 nodes? answered$/),
    allServicesAnswered: this.page.getByText(/^([1-9]\d*) of \1 services? answered$/),
    title: this.page.getByRole('heading', { exact: true, level: 1, name: 'Automations' }),
  };
  inputs = {};
  messages = {};
}
