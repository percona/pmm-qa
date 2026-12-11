import BasePage from '@pages/base.page';

export default class OperationsAutomationsPage extends BasePage {
  readonly url = 'pmm-ui/operations/automations';
  builders = {
    abortButton: (replicaSetName: string) =>
      this.builders.installPanel(replicaSetName).getByRole('button', { exact: true, name: 'Abort' }),
    failedStep: (replicaSetName: string, step: string, error: string) =>
      this.builders
        .installStep(replicaSetName, step, 'Failed')
        .and(this.builders.stepCell(replicaSetName, error)),
    installedSummary: (replicaSetName: string) =>
      this.builders.installPanel(replicaSetName).getByRole('heading', {
        exact: true,
        level: 3,
        name: `Replica set ${replicaSetName} is installed`,
      }),
    installPanel: (replicaSetName: string) =>
      this.page
        .getByRole('row')
        .filter({ has: this.page.getByRole('heading', { exact: true, level: 3, name: replicaSetName }) }),
    installProgress: (replicaSetName: string, step: string) =>
      this.builders.installPanel(replicaSetName).getByRole('status').filter({ hasText: step }),
    installStatus: (replicaSetName: string, status: 'Failed' | 'Rolled back' | 'Running' | 'Succeeded') =>
      this.page
        .getByRole('row')
        .filter({ has: this.page.getByRole('cell', { exact: true, name: replicaSetName }) })
        .getByRole('cell', { exact: true, name: status }),
    installStep: (
      replicaSetName: string,
      step: string,
      state: 'Failed' | 'Pending' | 'Running' | 'Succeeded',
    ) => this.builders.stepCell(replicaSetName, `${step}: ${state}`),
    latestScanStatus: (status: string) =>
      this.page
        .locator('div')
        .filter({ has: this.page.getByText(/ answered$/), hasNot: this.page.getByRole('table') })
        .getByText(status, { exact: true }),
    stepCell: (replicaSetName: string, text: string) =>
      this.builders.installPanel(replicaSetName).getByRole('table').getByRole('cell', { name: text }),
  };
  buttons = {
    confirmAbort: this.page
      .getByRole('dialog', { name: 'Abort this deployment?' })
      .getByRole('button', { exact: true, name: 'Abort' }),
    installMongoDb: this.page.getByRole('link', { exact: true, name: 'Install MongoDB' }),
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
