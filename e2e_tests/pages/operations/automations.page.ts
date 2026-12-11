import BasePage from '@pages/base.page';
import { expect } from '@playwright/test';
import { tableDataRows } from '@helpers/tableLocators';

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
    latestFullScanCell: (text: string) =>
      this.elements.latestFullScan.getByRole('cell', { exact: true, name: text }),
    latestScanNode: (nodeName: string) =>
      this.page.getByRole('row').filter({
        has: this.page.getByRole('cell', { exact: true, name: nodeName }),
        hasNot: this.page.getByRole('table'),
      }),
    latestScanNodeAnswered: (nodeName: string, answered: 'no' | 'yes') =>
      this.builders.latestScanNode(nodeName).getByRole('cell', { exact: true, name: answered }),
    latestScanNodeService: (nodeName: string, serviceName: string) =>
      this.builders
        .latestScanNode(nodeName)
        .getByLabel('Answered this scan.', { exact: true })
        .filter({ hasText: serviceName }),
    latestScanNodeUnansweredServices: (nodeName: string) =>
      this.builders.latestScanNode(nodeName).getByText(/ \(no answer\)$/),
    stepCell: (replicaSetName: string, text: string) =>
      this.builders.installPanel(replicaSetName).getByRole('table').getByRole('cell', { name: text }),
  };
  buttons = {
    confirmAbort: this.page
      .getByRole('dialog', { name: 'Abort this deployment?' })
      .getByRole('button', { exact: true, name: 'Abort' }),
    installMongoDb: this.page.getByRole('link', { exact: true, name: 'Install MongoDB' }),
    scanAllNodes: this.page.getByRole('button', { exact: true, name: 'Scan all nodes' }),
    scansTab: this.page.getByRole('tab', { exact: true, name: 'Scans' }),
  };
  elements = {
    // The history lists the newest scan first, and a scheduled scan skipped while another ran is a row of its own.
    latestFullScan: this.page
      .locator(tableDataRows)
      .filter({
        has: this.page.getByRole('cell', { exact: true, name: 'Every node' }),
        hasNot: this.page.getByRole('cell', { exact: true, name: 'Skipped' }),
      })
      .first(),
    latestFullScanEntities: this.page.getByRole('columnheader', { exact: true, name: 'Agent name' }),
    latestFullScanGroup: this.page.getByTestId('om-run-group'),
    scanning: this.page.getByRole('button', { exact: true, name: 'Scanning…' }),
    title: this.page.getByRole('heading', { exact: true, level: 1, name: 'Automations' }),
  };
  inputs = {};
  messages = {};

  // Scans in a row with the same outcome share one history row, which lists them newest first, folded.
  expandLatestFullScan = async () => {
    await this.elements.latestFullScan.getByRole('button', { exact: true, name: 'Expand' }).click();
    await expect(this.elements.latestFullScanGroup.or(this.elements.latestFullScanEntities)).toBeVisible();

    if (await this.elements.latestFullScanGroup.isVisible()) {
      await this.elements.latestFullScanGroup
        .getByRole('button', { name: / answered$/ })
        .first()
        .click();
    }

    await expect(this.elements.latestFullScanEntities).toBeVisible();
  };
}
