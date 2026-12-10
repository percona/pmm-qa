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
    nodesAnswered: this.page.getByText(/^\d+ of \d+ nodes? answered$/),
    servicesAnswered: this.page.getByText(/^\d+ of \d+ services? answered$/),
    title: this.page.getByRole('heading', { exact: true, level: 1, name: 'Automations' }),
  };
  inputs = {};
  messages = {};

  unanswered = async (counter: 'nodes' | 'services') => {
    const summary = counter === 'nodes' ? this.elements.nodesAnswered : this.elements.servicesAnswered;
    const [answered, total] = ((await summary.textContent()) ?? '').match(/\d+/g)?.map(Number) ?? [];

    return total - answered;
  };
}
