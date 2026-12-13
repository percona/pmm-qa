import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';
import { Timeouts } from '@helpers/timeouts';
import { expectedFault, operationsInstallFaults } from '@testdata/operationsFaults';
import { operationsInstallFormRefusals } from '@testdata/operationsInstalls';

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
  async ({
    operationsAutomationsPage,
    operationsEnv,
    operationsInstallPage,
    operationsInstallTarget,
    operationsNodesPage,
    page,
  }) => {
    const replicaSetName = `${replicaSetPrefix}-abort`;

    expect(operationsEnv.capabilities.abort_install, 'the stack can abort an install').toBe(true);

    await operationsInstallPage.open(operationsInstallTarget.nodeId);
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
      await expect(
        operationsNodesPage.builders.nodeText(operationsInstallTarget.nodeName, 'No database'),
      ).toBeVisible();
      await expect(
        operationsNodesPage.builders.installButton(operationsInstallTarget.nodeName),
      ).toBeEnabled();
    });
  },
);

pmmTest(
  'PMM-TXXXX - Verify an install on nodes of different operating systems is refused before it starts, naming each node @operations',
  async ({ operationsApi, operationsInstallPage, operationsMixedOsTargets }) => {
    const replicaSetName = `${replicaSetPrefix}-mixed-os`;

    await operationsInstallPage.open(...operationsMixedOsTargets.map(({ nodeId }) => nodeId));
    await operationsInstallPage.startInstall(replicaSetName);

    await pmmTest.step('Verify the install is refused, naming each node', async () => {
      await expect(operationsInstallPage.elements.startError).toContainText(
        'the selected nodes do not all run the same operating system',
      );

      for (const { nodeName } of operationsMixedOsTargets) {
        await expect(operationsInstallPage.builders.startErrorNode(nodeName)).toBeVisible();
      }

      expect(await operationsApi.installs(replicaSetName), 'installs the refusal started').toHaveLength(0);
    });
  },
);

pmmTest(
  "PMM-TXXXX - Verify the install form refuses a bad replica set name, PMM's monitoring user and a short or unmatched password, and holds Review until each is fixed @operations",
  async ({ operationsInstallPage, operationsSpareTarget }) => {
    const password = 'e2e-install-form-password';
    const accepted = {
      adminPassword: password,
      adminPasswordConfirmation: password,
      adminUsername: 'om_admin',
      replicaSetName: 'rs0',
    };

    await operationsInstallPage.open(operationsSpareTarget.nodeId);

    await pmmTest.step('Fill the form with values it accepts, entering the password', async () => {
      await operationsInstallPage.inputs.passwordMode.click();
      await operationsInstallPage.buttons.enterPassword.click();

      for (const input of Object.keys(accepted) as (keyof typeof accepted)[]) {
        await operationsInstallPage.inputs[input].fill(accepted[input]);
      }

      await expect(operationsInstallPage.buttons.review).toBeEnabled();
    });

    for (const { error, input, value } of operationsInstallFormRefusals) {
      await pmmTest.step(`Verify the form refuses it: ${error}`, async () => {
        const field = operationsInstallPage.inputs[input];

        await field.fill(value);
        await expect(field).toHaveAccessibleDescription(error);
        await expect(field).toHaveAttribute('aria-invalid', 'true');
        await expect(operationsInstallPage.buttons.review).toBeDisabled();
        await field.fill(accepted[input]);
        await expect(field).toHaveAttribute('aria-invalid', 'false');
        await expect(operationsInstallPage.buttons.review).toBeEnabled();
      });
    }
  },
);
