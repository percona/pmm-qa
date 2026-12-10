import BasePage from '@pages/base.page';
import pmmTest from '@fixtures/pmmTest';

export default class OperationsInstallPage extends BasePage {
  readonly url = 'pmm-ui/operations/nodes/install';
  builders = {};
  buttons = {
    configure: this.page.getByRole('button', { exact: true, name: 'Configure' }),
    install: this.page.getByRole('button', { exact: true, name: 'Install MongoDB' }),
    passwordSaved: this.page.getByRole('button', { exact: true, name: 'I have saved it' }),
    review: this.page.getByRole('button', { exact: true, name: 'Review' }),
  };
  elements = {
    diskSpaceWarning: this.page
      .getByRole('alert')
      .filter({ hasText: /needs at least \d+ GiB free at the data path/ }),
  };
  inputs = {
    replicaSetName: this.page.getByRole('textbox', { exact: true, name: 'Replica set name' }),
  };
  messages = {};

  install = async (replicaSetName: string) =>
    await pmmTest.step(`Install the replica set ${replicaSetName}`, async () => {
      await this.inputs.replicaSetName.fill(replicaSetName);
      await this.buttons.review.click();
      await this.buttons.install.click();
      await this.buttons.passwordSaved.click();
    });

  open = async (nodeId: string) =>
    await pmmTest.step('Open the install wizard on its Configure step', async () => {
      await this.page.goto(`${this.url}?nodes=${nodeId}`);
      await this.buttons.configure.click();
    });
}
