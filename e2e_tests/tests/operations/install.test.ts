import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';
import { Timeouts } from '@helpers/timeouts';
import { expectedFault, operationsInstallFaults } from '@testdata/operationsFaults';
import { operationsInstallFormRefusals, operationsInstallShapes } from '@testdata/operationsInstalls';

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

for (const [shape, installShape] of Object.entries(operationsInstallShapes)) {
  const { members, port } = installShape;

  pmmTest.describe(`Install with ${shape}`, () => {
    const replicaSetName = `${replicaSetPrefix}-${members}-members`;

    pmmTest.use({ operationsInstallShape: installShape });

    pmmTest.afterEach(async ({ api, operationsApi, operationsHelper, operationsInstallTargets }) => {
      await operationsApi.abortInstalls(replicaSetName);
      await api.inventoryApi.removeServicesOfReplicationSet(replicaSetName);

      for (const { container } of operationsInstallTargets) operationsHelper.removeInstall(container);

      const hosts = await operationsApi.forgetServices(operationsInstallTargets.map(({ nodeId }) => nodeId));

      expect(
        hosts.flatMap((host) => host.unregistered_mongods ?? []),
        'no mongod is left running on the install targets',
      ).toHaveLength(0);
      expect(
        hosts.map((host) => host.automation_eligible),
        'every install target can take an install again',
      ).not.toContain(false);
      expect(
        await operationsApi.unconfirmedInstalls(replicaSetName),
        'the finished install still reads as finished once its services are gone',
      ).toHaveLength(0);
    });

    pmmTest(
      `PMM-TXXXX - Verify an install on empty nodes succeeds, PMM monitors every member on its port and Fleet shows each in its member state @operations | ${shape}`,
      async ({
        api,
        mongoDbHelper,
        operationsAutomationsPage,
        operationsFleetPage,
        operationsInstallPage,
        operationsInstallTargets,
        page,
      }) => {
        pmmTest.setTimeout(Timeouts.THIRTY_MINUTES);

        const replicaSetType = operationsFleetPage.clusterTypeLabels.replicaset;
        const memberHosts = operationsInstallTargets.map(({ nodeName }) => `${nodeName}:${port}`);
        let memberStates: Record<string, string> = {};

        await operationsInstallPage.open(...operationsInstallTargets.map(({ nodeId }) => nodeId));

        const administrator = await operationsInstallPage.install(replicaSetName, port);

        expect(administrator.password, 'the generated administrator password').not.toBe('');

        await pmmTest.step('Verify the install succeeds', async () => {
          await expect(
            operationsAutomationsPage.builders.installStatus(replicaSetName, 'Succeeded'),
          ).toBeVisible({
            timeout: Timeouts.TEN_MINUTES,
          });
          await expect(operationsAutomationsPage.builders.installedSummary(replicaSetName)).toBeVisible();
        });

        await pmmTest.step('Verify PMM monitors every member on the install port', async () => {
          await expect
            .poll(
              async () =>
                (await api.inventoryApi.getServices()).services
                  .filter((service) => service.replication_set === replicaSetName)
                  .map((service) => `${service.service_name}:${service.port}`)
                  .sort(),
              { message: `services PMM registered for ${replicaSetName}`, timeout: Timeouts.FIVE_MINUTES },
            )
            .toEqual(operationsInstallTargets.map(({ nodeName }) => `${nodeName}-mongod:${port}`).sort());
        });

        await pmmTest.step(
          'Verify the administrator sees one primary and every other member secondary',
          async () => {
            await expect(async () => {
              memberStates = mongoDbHelper.getMemberStatesFromNode(
                operationsInstallTargets[0].container,
                memberHosts[0],
                administrator.username,
                administrator.password,
              );
              expect(Object.keys(memberStates).sort(), 'members of the replica set').toEqual(
                [...memberHosts].sort(),
              );
              expect(Object.values(memberStates).sort(), 'member states').toEqual([
                'PRIMARY',
                ...Array.from({ length: members - 1 }, () => 'SECONDARY'),
              ]);
            }).toPass({ intervals: [Timeouts.FIVE_SECONDS], timeout: Timeouts.TWO_MINUTES });
          },
        );

        await pmmTest.step(
          'Verify Fleet shows the replica set healthy and each member in its state',
          async () => {
            await page.goto(operationsFleetPage.url);
            await operationsFleetPage.buttons.expandAll.click();
            await expect(
              operationsFleetPage.builders.clusterCell(replicaSetName, replicaSetType, 'Healthy'),
            ).toBeVisible();
            await expect(
              operationsFleetPage.builders.clusterCell(
                replicaSetName,
                replicaSetType,
                `${members}/${members}`,
              ),
            ).toBeVisible();

            for (const { nodeName } of operationsInstallTargets) {
              await expect(
                operationsFleetPage.builders.memberCell(
                  `${nodeName}-mongod`,
                  memberStates[`${nodeName}:${port}`],
                ),
              ).toBeVisible({ timeout: Timeouts.TWO_MINUTES });
            }
          },
        );
      },
    );
  });
}
