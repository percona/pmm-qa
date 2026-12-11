import BasePage from '@pages/base.page';

export default class OperationsSettingsPage extends BasePage {
  readonly url = 'pmm-ui/operations/settings';
  readonly fieldsByTab = {
    Advanced: [
      'Scan job timeout (seconds)',
      'Job poll interval (seconds)',
      'Concurrent scans (jobs at once)',
      'Scans kept (rows)',
      'Consider a scan stuck after (seconds)',
    ],
    General: ['Automatic node scans', 'Scan every', 'Connect to MongoDB'],
    Scanning: ['Repository check URL', 'Repository timeout (seconds)', 'MongoDB connect timeout (seconds)'],
  };
  builders = {
    field: (label: string) => this.page.getByLabel(label, { exact: true }),
    tab: (name: string) => this.page.getByRole('tab', { exact: true, name }),
  };
  buttons = {
    save: this.page.getByRole('button', { exact: true, name: 'Save' }),
  };
  elements = {
    readOnlyNotice: this.page.getByTestId('om-config-read-only'),
    title: this.page.getByRole('heading', { exact: true, level: 1, name: 'Settings' }),
  };
  inputs = {};
  messages = {};
}
