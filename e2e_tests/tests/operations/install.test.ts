import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';
import { Timeouts } from '@helpers/timeouts';
import { expectedFault, operationsInstallFaults } from '@testdata/operationsFaults';

const replicaSetPrefix = `e2e-install-${Date.now()}`;

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorizeSession();
});

pmmTest.afterEach(async ({ operationsApi }) => {
  await operationsApi.abortInstalls(replicaSetPrefix);
});

for (const [fault, expected] of Object.entries(operationsInstallFaults)) {
  pmmTest(
    `PMM-TXXXX - Verify an install on a fault node stops at the step the fault breaks and rolls back @operations | ${fault}`,
    async ({
      operationsAutomationsPage,
      operationsFaultNodes,
      operationsInstallPage,
      operationsNodesPage,
      page,
    }) => {
      const replicaSetName = `${replicaSetPrefix}-${fault}`;
      const node = operationsFaultNodes.find((faultNode) => faultNode.fault === fault);
      const nodeName = node?.node_name ?? '';

      expect(node?.pmm_node_id ?? '', `the ${fault} fault node runs, registered in PMM`).not.toBe('');

      await operationsInstallPage.open(node?.pmm_node_id ?? '');
      await expect(operationsInstallPage.inputs.replicaSetName).toBeVisible();
      await expect(operationsInstallPage.elements.diskSpaceWarning).toHaveCount(expected.diskWarnings);
      await operationsInstallPage.install(replicaSetName);

      await pmmTest.step('Verify the install fails at its step and rolls back', async () => {
        await expect(
          operationsAutomationsPage.builders.installStatus(replicaSetName, 'Rolled back'),
        ).toBeVisible({
          timeout: Timeouts.FIVE_MINUTES,
        });
        await expect(
          operationsAutomationsPage.builders.failedStep(replicaSetName, expected.failsAt, expected.error),
        ).toBeVisible();
      });

      await pmmTest.step('Verify the node is free to install on again', async () => {
        await page.goto(operationsNodesPage.url);
        await expect(operationsNodesPage.builders.nodeText(nodeName, 'No database')).toBeVisible();
        await expect(
          operationsNodesPage.builders.nodeText(nodeName, expectedFault(fault).automation),
        ).toBeVisible();
        await expect(operationsNodesPage.builders.installButton(nodeName)).toBeEnabled();
      });
    },
  );
}

pmmTest(
  'PMM-TXXXX - Verify aborting an install rolls back what it installed and frees the node @operations',
  async ({ operationsAutomationsPage, operationsEnv, operationsInstallPage, operationsNodesPage, page }) => {
    const replicaSetName = `${replicaSetPrefix}-abort`;
    const target = operationsEnv.install_targets.find((installTarget) => installTarget.empty);
    const nodeName = target?.node_name ?? '';

    expect(operationsEnv.capabilities.abort_install, 'the stack can abort an install').toBe(true);
    expect(target?.pmm_node_id ?? '', 'the stack has an empty install target registered in PMM').not.toBe('');

    await operationsInstallPage.open(target?.pmm_node_id ?? '');
    await operationsInstallPage.install(replicaSetName);

    await pmmTest.step('Abort the install while it installs packages', async () => {
      await expect(
        operationsAutomationsPage.builders.installProgress(replicaSetName, 'Installing packages'),
      ).toBeVisible({ timeout: Timeouts.TWO_MINUTES });
      await operationsAutomationsPage.builders.abortButton(replicaSetName).click();
      await operationsAutomationsPage.buttons.confirmAbort.click();
    });

    await pmmTest.step('Verify the install rolls back what it installed', async () => {
      await expect(
        operationsAutomationsPage.builders.installStatus(replicaSetName, 'Rolled back'),
      ).toBeVisible({
        timeout: Timeouts.FIVE_MINUTES,
      });
      await expect(
        operationsAutomationsPage.builders.installStep(replicaSetName, 'Removing packages', 'Succeeded'),
      ).toBeVisible();
    });

    await pmmTest.step('Verify the node is free to install on again', async () => {
      await page.goto(operationsNodesPage.url);
      await expect(operationsNodesPage.builders.nodeText(nodeName, 'No database')).toBeVisible();
      await expect(operationsNodesPage.builders.installButton(nodeName)).toBeEnabled();
    });
  },
);
