import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';
import { Timeouts } from '@helpers/timeouts';
import { expectedFault } from '@testdata/operationsFaults';

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorizeSession();
});

pmmTest(
  'PMM-TXXXX - Verify a scan of every node started from Automations reaches every node but the failing fault nodes, node by node @operations',
  async ({ operationsAutomationsPage, operationsEnv, page }) => {
    pmmTest.setTimeout(Timeouts.THIRTY_MINUTES);

    const failures = operationsEnv.fault_nodes.map((node) => expectedFault(node.fault).scanFails);
    const failingNodes = failures.filter((scanFails) => scanFails === 'node').length;
    const failingServices = failures.filter((scanFails) => scanFails === 'service').length;
    const scannedNodes: { nodeName: string; scanFails?: 'node' | 'service'; serviceName?: string | null }[] =
      [
        ...operationsEnv.clusters.flatMap((cluster) =>
          cluster.members.map((member) => ({
            nodeName: member.node_name,
            serviceName: member.pmm_service_name,
          })),
        ),
        ...operationsEnv.install_targets.map((node) => ({ nodeName: node.node_name })),
        ...operationsEnv.fault_nodes.map((node) => ({
          nodeName: node.node_name,
          scanFails: expectedFault(node.fault).scanFails,
        })),
      ];

    await pmmTest.step('Scan every node from the scan history and wait until no scan runs', async () => {
      await page.goto(operationsAutomationsPage.url);
      await operationsAutomationsPage.buttons.scansTab.click();
      await expect(async () => {
        await operationsAutomationsPage.buttons.scanAllNodes.click();
        await expect(operationsAutomationsPage.elements.scanning).toBeVisible();
      }).toPass({ intervals: [Timeouts.FIFTEEN_SECONDS], timeout: Timeouts.FIVE_MINUTES });
      await expect(operationsAutomationsPage.buttons.scanAllNodes).toBeVisible({
        timeout: Timeouts.TEN_MINUTES,
      });
    });

    await pmmTest.step(
      'Verify the scan reaches every node but the failing fault nodes, node by node',
      async () => {
        await expect(
          operationsAutomationsPage.builders.latestFullScanCell(
            failingNodes + failingServices > 0 ? 'Partial' : 'Success',
          ),
        ).toBeVisible();
        await operationsAutomationsPage.expandLatestFullScan();

        for (const { nodeName, scanFails, serviceName } of scannedNodes) {
          await expect(
            operationsAutomationsPage.builders.latestScanNodeAnswered(
              nodeName,
              scanFails === 'node' ? 'no' : 'yes',
            ),
            `${nodeName} answered the scan unless its fault breaks the scan`,
          ).toBeVisible();
          await expect(
            operationsAutomationsPage.builders.latestScanNodeUnansweredServices(nodeName),
            `services on ${nodeName} that did not answer`,
          ).toHaveCount(scanFails === 'service' ? 1 : 0);

          if (serviceName) {
            await expect(
              operationsAutomationsPage.builders.latestScanNodeService(nodeName, serviceName),
            ).toBeVisible();
          }
        }
      },
    );
  },
);
