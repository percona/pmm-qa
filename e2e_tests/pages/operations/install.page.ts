import BasePage from '@pages/base.page';
import pmmTest from '@fixtures/pmmTest';

export default class OperationsInstallPage extends BasePage {
  readonly url = 'pmm-ui/operations/nodes/install';
  builders = {
    startErrorNode: (nodeName: string) =>
      this.elements.startError.getByRole('link', { exact: true, name: nodeName }),
  };
  buttons = {
    configure: this.page.getByRole('button', { exact: true, name: 'Configure' }),
    enterPassword: this.page.getByRole('option', { exact: true, name: 'Enter one' }),
    install: this.page.getByRole('button', { exact: true, name: 'Install MongoDB' }),
    passwordSaved: this.page.getByRole('button', { exact: true, name: 'I have saved it' }),
    review: this.page.getByRole('button', { exact: true, name: 'Review' }),
  };
  elements = {
    diskSpaceWarning: this.page
      .getByRole('alert')
      .filter({ hasText: /needs at least \d+ GiB free at the data path/ }),
    readOnlyNotice: this.page.getByTestId('read-only-notice'),
    startError: this.page.getByRole('alert').filter({ hasText: 'Could not start the install:' }),
  };
  inputs = {
    adminPassword: this.page.getByLabel(/^Password/),
    adminPasswordConfirmation: this.page.getByLabel(/^Confirm password/),
    adminUsername: this.page.getByRole('textbox', { exact: true, name: 'Administrator username' }),
    generatedPassword: this.page
      .getByRole('dialog', { name: 'Save the administrator password' })
      .getByLabel('Password', { exact: true }),
    generatedUsername: this.page
      .getByRole('dialog', { name: 'Save the administrator password' })
      .getByRole('textbox', { exact: true, name: 'Username' }),
    passwordMode: this.page.getByRole('combobox', { name: /^Administrator password/ }),
    port: this.page.getByRole('spinbutton', { exact: true, name: 'Port' }),
    replicaSetName: this.page.getByRole('textbox', { exact: true, name: 'Replica set name' }),
  };
  messages = {};

  install = async (replicaSetName: string, port?: number) =>
    await pmmTest.step(`Install the replica set ${replicaSetName}`, async () => {
      await this.startInstall(replicaSetName, port);

      const administrator = {
        password: await this.inputs.generatedPassword.inputValue(),
        username: await this.inputs.generatedUsername.inputValue(),
      };

      await this.buttons.passwordSaved.click();

      return administrator;
    });

  open = async (...nodeIds: string[]) =>
    await pmmTest.step('Open the install wizard on its Configure step', async () => {
      await this.page.goto(`${this.url}?nodes=${nodeIds.join(',')}`);
      await this.buttons.configure.click();
    });

  startInstall = async (replicaSetName: string, port?: number) => {
    await this.inputs.replicaSetName.fill(replicaSetName);

    if (port) await this.inputs.port.fill(String(port));

    await this.buttons.review.click();
    await this.buttons.install.click();
  };
}
