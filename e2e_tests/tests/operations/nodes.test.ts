import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';
import { expectedFault } from '@testdata/operationsFaults';
import { Timeouts } from '@helpers/timeouts';

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorizeSession();
});

pmmTest(
  'PMM-TXXXX - Verify Nodes offers an install on every node with no database @operations',
  async ({ operationsEnv, operationsNodesPage, page }) => {
    const targets = operationsEnv.install_targets.filter((target) => target.empty);

    expect(targets, 'the stack has empty install targets').not.toHaveLength(0);

    await page.goto(operationsNodesPage.url);
    await expect(operationsNodesPage.elements.title).toBeVisible();

    for (const target of targets) {
      await pmmTest.step(`Verify ${target.node_name}`, async () => {
        await expect(operationsNodesPage.builders.nodeText(target.node_name, 'No database')).toBeVisible();
        await expect(operationsNodesPage.builders.installButton(target.node_name)).toBeEnabled();
      });
    }
  },
);

pmmTest(
  'PMM-TXXXX - Verify Nodes offers an install on a fault node only when its scan passed, and says why not @operations',
  async ({ operationsFaultNodes, operationsNodesPage, page }) => {
    await page.goto(operationsNodesPage.url);
    await expect(operationsNodesPage.elements.title).toBeVisible();

    for (const node of operationsFaultNodes) {
      const expected = expectedFault(node.fault);
      const texts =
        expected.scanFails === 'node'
          ? [expected.automation, `Scans failing: ${expected.scanError}`]
          : [expected.automation];

      await pmmTest.step(`Verify ${node.node_name}`, async () => {
        for (const text of texts) {
          await expect(operationsNodesPage.builders.nodeText(node.node_name, text)).toBeVisible();
        }

        await expect(operationsNodesPage.builders.installButton(node.node_name)).toBeEnabled({
          enabled: expected.automation === 'Ready',
        });
      });
    }
  },
);

pmmTest(
  'PMM-TXXXX - Verify Scan on a node in Nodes scans that node alone, and the scan history shows it answered @operations',
  async ({ operationsApi, operationsAutomationsPage, operationsEnv, operationsNodesPage, page }) => {
    const [member] = operationsEnv.clusters.flatMap((cluster) => cluster.members);
    const [otherNode] = operationsEnv.install_targets;

    expect(member, 'the stack has a replica set member').toBeDefined();
    expect(member.pmm_node_id, 'PMM monitors the member').not.toBeNull();
    expect(otherNode, 'the stack has an install target').toBeDefined();

    const scanId = await pmmTest.step('Scan the node from its row once no other scan runs', async () => {
      await page.goto(operationsNodesPage.url);
      await expect(operationsNodesPage.builders.scanButton(member.node_name)).toBeEnabled({
        timeout: Timeouts.TEN_MINUTES,
      });

      const scan = await operationsNodesPage.scanNode(member.node_name);

      expect(scan.status, 'PMM Extensions starts the scan').toEqual(200);
      expect(scan.scanId, 'the scan has an id').not.toEqual('');

      return scan.scanId;
    });

    await pmmTest.step(
      'Verify the scan history shows a scan of that node alone, which it answered',
      async () => {
        await operationsApi.waitForScan(scanId);
        await page.goto(`${operationsAutomationsPage.url}?tab=scans&expand=${scanId}`);

        for (const cell of ['Success', String(member.pmm_node_id), '1 in scope, 1 reachable, 1 answered']) {
          await expect(operationsAutomationsPage.builders.expandedScanCell(cell)).toBeVisible();
        }

        await expect(
          operationsAutomationsPage.builders.scannedNodeAnswered(member.node_name, 'yes'),
        ).toBeVisible();
        await expect(
          operationsAutomationsPage.builders.scannedNodeService(
            member.node_name,
            String(member.pmm_service_name),
          ),
        ).toBeVisible();
        await expect(operationsAutomationsPage.builders.scannedNode(otherNode.node_name)).toHaveCount(0);
      },
    );
  },
);

pmmTest(
  'PMM-TXXXX - Verify Install MongoDB in Automations opens Nodes on the nodes PMM does not monitor, and each Nodes filter keeps only the nodes it names @operations',
  async ({
    operationsAutomationsPage,
    operationsEnv,
    operationsFaultNodes,
    operationsNodesPage,
    operationsSpareTarget,
    page,
  }) => {
    const [member] = operationsEnv.clusters.flatMap((cluster) => cluster.members);
    const failingNodes = operationsFaultNodes.filter(
      (node) => expectedFault(node.fault).scanFails === 'node',
    );
    const emptyRow = operationsNodesPage.builders.nodeRow(operationsSpareTarget.nodeName);
    const memberRow = operationsNodesPage.builders.nodeRow(member.node_name);

    expect(member, 'the stack has a replica set member').toBeDefined();
    expect(failingNodes, 'the stack has fault nodes whose scan fails').not.toHaveLength(0);

    await pmmTest.step('Open Nodes from Install MongoDB in Automations', async () => {
      await page.goto(operationsAutomationsPage.url);
      await operationsAutomationsPage.buttons.installMongoDb.click();
      await expect(operationsNodesPage.elements.title).toBeVisible();
      await expect(emptyRow).toBeVisible();
      await expect(memberRow).toHaveCount(0);
    });

    await pmmTest.step('Verify Monitored keeps the replica set member and drops the empty node', async () => {
      await operationsNodesPage.builders.filter('Monitored').click();
      await expect(memberRow).toBeVisible();
      await expect(emptyRow).toHaveCount(0);
    });

    await pmmTest.step('Verify the failing count keeps only the nodes whose scans fail', async () => {
      await operationsNodesPage.builders.failingFilter(failingNodes.length).click();
      await expect(memberRow).toHaveCount(0);

      for (const node of failingNodes) {
        await expect(operationsNodesPage.builders.nodeRow(node.node_name)).toBeVisible();
      }

      await expect(operationsNodesPage.elements.rows).toHaveCount(failingNodes.length);
    });

    await pmmTest.step('Verify All shows every node again', async () => {
      await operationsNodesPage.builders.filter('All').click();
      await expect(memberRow).toBeVisible();
      await expect(emptyRow).toBeVisible();
    });
  },
);

pmmTest.describe('Remove a node entry', () => {
  pmmTest.afterEach(async ({ operationsApi, operationsSpareTarget }) => {
    expect(
      (await operationsApi.restoreHost(operationsSpareTarget.nodeId)).automation_eligible,
      'the node is back and can take an install',
    ).toBe(true);
  });

  pmmTest(
    "PMM-TXXXX - Verify removing a node's entry drops it from Nodes until Scan all brings it back @operations",
    async ({ operationsNodesPage, operationsSpareTarget: { nodeName }, page }) => {
      await page.goto(operationsNodesPage.url);
      await operationsNodesPage.removeEntry(nodeName);

      await pmmTest.step('Verify the node leaves the list', async () => {
        await expect(operationsNodesPage.builders.removedMessage(nodeName)).toBeVisible();
        await expect(operationsNodesPage.builders.nodeRow(nodeName)).toHaveCount(0);
      });

      await pmmTest.step('Verify Scan all brings the node back with no database', async () => {
        await expect(async () => {
          await operationsNodesPage.buttons.scanAll.click();
          await expect(operationsNodesPage.builders.nodeText(nodeName, 'No database')).toBeVisible({
            timeout: Timeouts.TWO_MINUTES,
          });
        }).toPass({ intervals: [Timeouts.FIFTEEN_SECONDS], timeout: Timeouts.TEN_MINUTES });
      });
    },
  );
});
