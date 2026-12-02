import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';
import { Timeouts } from '@helpers/timeouts';
import { DropdownName } from '@pages/base.page';

// PMM-15965: the PCSM job's setup has two environments, psmdb-dev with rs and pcsm-dev with rs-tgt.
const environment = 'psmdb-dev';
const replicaSet = 'rs';
const otherReplicaSet = 'rs-tgt';
const dashboards: {
  allClusters: string;
  cluster: string;
  filter: DropdownName;
  key: 'collectionsOverview' | 'oplogDetails' | 'unusedIndexes';
  title: string;
}[] = [
  {
    allClusters: '&var-cluster=$__all',
    cluster: '&var-cluster=$__all',
    filter: 'Replication Set',
    key: 'collectionsOverview',
    title: 'MongoDB Collections Overview',
  },
  {
    allClusters: '&var-cluster=$__all',
    cluster: '&var-cluster=$__all',
    filter: 'Replication Set',
    key: 'unusedIndexes',
    title: 'MongoDB Unused Indexes',
  },
  // Cluster on Oplog Details has no All option.
  {
    allClusters: '&var-cluster=replicaset&var-cluster=rs-tgt',
    cluster: '',
    filter: 'Replica Set',
    key: 'oplogDetails',
    title: 'MongoDB Oplog Details',
  },
];

pmmTest.describe('MongoDB replica set filter and Environment', () => {
  pmmTest.beforeEach(async ({ grafanaHelper }) => {
    await grafanaHelper.authorize();
  });

  for (const { allClusters, cluster, filter, key, title } of dashboards) {
    pmmTest(
      `Verify the ${filter} filter on ${title} lists only the selected environment's replica sets, and every one for All @pmm-pcsm-psmdb-integration`,
      async ({ dashboard, page }) => {
        const { url } = dashboard.mongo[key];
        const replicaSets = () => dashboard.getVariableValues(filter);
        const nodes = async () =>
          (await dashboard.getVariableValues('MongoDB Node')).filter((name) => name !== 'All');

        await pmmTest.step(
          `Select Environment ${environment}: ${filter} lists only ${replicaSet}`,
          async () => {
            await page.goto(`${url}?from=now-15m&to=now&var-environment=${environment}${cluster}`);
            await dashboard.waitForDashboardToLoad();
            await expect.poll(replicaSets, { timeout: Timeouts.ONE_MINUTE }).toEqual(['All', replicaSet]);
          },
        );

        await pmmTest.step(`Select ${replicaSet}: MongoDB Node lists only its members`, async () => {
          await dashboard.selectVariableValue(filter, replicaSet);
          await expect
            .poll(nodes, { timeout: Timeouts.ONE_MINUTE })
            .toEqual([
              expect.stringMatching(/^rs101/),
              expect.stringMatching(/^rs102/),
              expect.stringMatching(/^rs103/),
            ]);
        });

        await pmmTest.step(`Select Environment All: ${filter} lists every replica set`, async () => {
          await page.goto(`${url}?from=now-15m&to=now&var-environment=$__all${allClusters}`);
          await dashboard.waitForDashboardToLoad();
          await expect
            .poll(replicaSets, { timeout: Timeouts.ONE_MINUTE })
            .toEqual(expect.arrayContaining(['All', replicaSet, otherReplicaSet]));
        });
      },
    );
  }
});
