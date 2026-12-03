import pmmTest from '@fixtures/pmmTest';
import { expect } from '@playwright/test';
import { Timeouts } from '@helpers/timeouts';
import { combinePhysicalDisks, DiskLoadWindow } from '@helpers/diskLoad.helper';
import { getServerVersion, serverVersionBelow } from '@helpers/version.helper';
import { minPmmVersion } from '@helpers/versionGates';

pmmTest.beforeEach(async ({ grafanaHelper }) => {
  await grafanaHelper.authorize();
});

pmmTest(
  'PMM-T2039 - Open the Node Summary Dashboard and verify Metrics are present and graphs are displayed @nightly  @dashboards @gssapi-nightly',
  async ({ api, dashboard, page, urlHelper }) => {
    await page.goto(
      urlHelper.buildUrlWithParameters(dashboard.os.nodeSummary.url, {
        from: 'now-1h',
        nodeName: await api.haApi.getPmmServerNodeName(),
        to: 'now',
      }),
    );
    await dashboard.verifyMetricsPresent(dashboard.os.nodeSummary.metrics);
    await dashboard.verifyAllPanelsHaveData(dashboard.os.nodeSummary.noDataMetrics);
  },
);

pmmTest(
  'PMM-T2299 - Open the Nodes Compare Dashboard and verify Metrics are present and graphs are displayed @nightly  @dashboards @gssapi-nightly',
  async ({ dashboard, page, urlHelper }) => {
    await page.goto(
      urlHelper.buildUrlWithParameters(dashboard.os.nodesCompare.url, {
        from: 'now-1h',
        refresh: '1m',
        to: 'now',
      }),
    );
    await dashboard.verifyMetricsPresent(dashboard.os.nodesCompare.metrics, undefined, true);
    await dashboard.verifyAllPanelsHaveData(dashboard.os.nodesCompare.noDataMetrics);
  },
);

pmmTest(
  'PMM-T418 + PMM-T419 - Verify the pt-summary on Node Summary dashboard @nightly  @dashboards @gssapi-nightly',
  async ({ api, dashboard, page }) => {
    // eslint-disable-next-line playwright/no-skipped-test -- System Summary asks for the dashboard's default node_id, pmm-server, which HA does not have (PMM-9884); followers' agents can't run it either (PMM-15684).
    pmmTest.skip(
      await api.haApi.isEnabled(),
      'System Summary requests node pmm-server, see PMM-9884 and PMM-15684',
    );

    await page.goto(dashboard.os.nodeSummary.url);
    await dashboard.loadAllPanels();
    await expect(dashboard.elements.summaryPanelText).toBeVisible({ timeout: Timeouts.ONE_MINUTE });
  },
);

pmmTest(
  'PMM-T1695 - Verify that user is able to filter OS / Node Compare dashboard by Node Name @nightly  @dashboards @gssapi-nightly',
  async ({ api, dashboard, page, urlHelper }) => {
    const mergedNodes = (await api.inventoryApi.getAllNodes()).filter(
      (node) => node.node_type === 'generic' || node.node_type === 'container',
    );
    const node1 = mergedNodes[0].node_name;
    const node2 = mergedNodes[1].node_name;

    await page.goto(
      urlHelper.buildUrlWithParameters(dashboard.os.nodesCompare.url, {
        from: 'now-5m',
        nodeName: node1,
        to: 'now',
      }),
    );
    await dashboard.waitForDashboardToLoad();
    await expect(dashboard.elements.panelHeaders).not.toHaveCount(0, { timeout: Timeouts.ONE_MINUTE });
    await expect(dashboard.elements.loadingBar).toHaveCount(0, { timeout: Timeouts.ONE_MINUTE });

    const initialNumOfPanels = await dashboard.elements.panelHeaders.filter({ visible: true }).count();

    await pmmTest.step(`Verify only ${node1} is compared`, async () => {
      await dashboard.elements.panelHeaders.first().click();
      await expect(dashboard.builders.panelByExactName(`${node2} - System Uptime`)).toBeHidden();
      await expect(dashboard.builders.panelByExactName(`${node1} - System Uptime`)).toBeVisible();
    });

    await dashboard.selectVariableValue('Node Name', node2);

    await expect
      .poll(() => dashboard.elements.panelHeaders.filter({ visible: true }).count(), {
        message: 'Number of panels should increase after adding another node for comparison',
        timeout: Timeouts.THIRTY_SECONDS,
      })
      .toBeGreaterThan(initialNumOfPanels);
    await expect(dashboard.builders.panelByExactName(`${node1} - System Uptime`)).toBeVisible();
    await expect(dashboard.builders.panelByExactName(`${node2} - System Uptime`)).toBeVisible();
  },
);

pmmTest(
  'Verify the Netstat: TCP panel shows new connections per second that rise during a burst and fall back afterwards, with resets and retransmits staying low @dashboards @os-dashboards',
  async ({ api, cliHelper, dashboard, page, urlHelper }) => {
    const { netstatTcp } = dashboard.os.networkDetails;
    const [activeOpens, passiveOpens] = netstatTcp.connectionOpens;
    const nodeName = await api.haApi.getPmmServerNodeName();

    const readRate = async (seriesName: string, column: 'Max' | 'Min') => {
      const value = dashboard.builders.legendValue(netstatTcp.name, seriesName, column);

      await expect(value, `${seriesName} ${column} is shown in ops/s`).toHaveText(netstatTcp.rateValue);

      return dashboard.getLegendNumber(netstatTcp.name, seriesName, column);
    };

    await pmmTest.step(
      'Open Network Details for the last 30 minutes and verify the Netstat: TCP legend',
      async () => {
        await page.goto(
          urlHelper.buildUrlWithParameters(dashboard.os.networkDetails.url, {
            from: 'now-30m',
            nodeName,
            to: 'now',
          }),
        );
        await dashboard.verifyAllPanelsHaveData(dashboard.os.networkDetails.noDataMetrics);

        for (const series of netstatTcp.series) {
          await expect(dashboard.builders.legendSeries(netstatTcp.name, series)).toBeVisible();
        }
      },
    );

    const burstStart = Date.now();
    const burst = cliHelper.execute(netstatTcp.localBurst.command).assertSuccess();
    const burstEnd = Date.now();
    const burstRate = (netstatTcp.localBurst.connections * 1_000) / (burstEnd - burstStart);

    expect(burst.getStdOutLines().map((line) => line.trim())).toEqual([netstatTcp.localBurst.output]);
    // eslint-disable-next-line playwright/no-wait-for-timeout -- the case waits for the rates to settle; polling the dashboard would open connections of its own
    await page.waitForTimeout(Timeouts.TWO_MINUTES);

    await pmmTest.step(
      'Verify activeOpens and passiveOpens fall back to a few ops/s after the burst',
      async () => {
        await page.goto(
          urlHelper.buildUrlWithParameters(dashboard.os.networkDetails.url, {
            from: String(burstEnd + Timeouts.THIRTY_SECONDS),
            nodeName,
            to: String(burstEnd + Timeouts.ONE_MINUTE + Timeouts.THIRTY_SECONDS),
          }),
        );
        await dashboard.loadAllPanels();

        for (const series of netstatTcp.connectionOpens) {
          expect(await readRate(series, 'Max'), `${series} after the burst`).toBeLessThan(
            netstatTcp.tensOfOpsFrom,
          );
        }
      },
    );

    await pmmTest.step(
      'Verify activeOpens and passiveOpens overlap at the burst rate during the burst',
      async () => {
        await page.goto(
          urlHelper.buildUrlWithParameters(dashboard.os.networkDetails.url, {
            from: String(burstStart),
            nodeName,
            to: String(burstEnd + Timeouts.THIRTY_SECONDS),
          }),
        );
        await dashboard.loadAllPanels();

        const active = await readRate(activeOpens, 'Max');
        const passive = await readRate(passiveOpens, 'Max');

        for (const rate of [active, passive]) {
          expect(rate, `rate during a burst of ${burstRate.toFixed(1)} connections/s`).toBeGreaterThanOrEqual(
            burstRate / 2,
          );
          expect(rate).toBeLessThanOrEqual(burstRate * 2);
        }

        expect(
          Math.abs(active - passive),
          'loopback activeOpens and passiveOpens overlap',
        ).toBeLessThanOrEqual(Math.max(active, passive) / 5);
      },
    );

    await pmmTest.step(
      'Verify the last 30 minutes show per-second rates, not since-boot totals',
      async () => {
        await page.goto(
          urlHelper.buildUrlWithParameters(dashboard.os.networkDetails.url, {
            from: 'now-30m',
            nodeName,
            to: 'now',
          }),
        );
        await dashboard.loadAllPanels();

        expect(await readRate(activeOpens, 'Min')).toBeLessThan(netstatTcp.tensOfOpsFrom);
        expect(await readRate(activeOpens, 'Max')).toBeGreaterThanOrEqual(netstatTcp.tensOfOpsFrom);

        for (const series of netstatTcp.connectionProblems) {
          expect(await readRate(series, 'Max'), `${series} Max`).toBeLessThan(netstatTcp.maxProblemRate);
        }
      },
    );
  },
);

pmmTest.describe('Disk I/O panels on a node with two disks', () => {
  pmmTest.describe.configure({ mode: 'serial', retries: 0, timeout: Timeouts.THIRTY_MINUTES });

  const disks = { a: '', b: '' };
  let load: DiskLoadWindow;
  let nodeName: string;
  let setupStarted = false;

  pmmTest.beforeAll(async ({ api, diskLoadHelper }) => {
    const { twoDisks } = diskLoadHelper.workDirs;
    const minVersion = minPmmVersion['PMM-T2944'];

    pmmTest.setTimeout(Timeouts.THIRTY_MINUTES);
    // eslint-disable-next-line playwright/no-skipped-test -- the versionGate fixture skips only after this hook's 10-minute load.
    pmmTest.skip(
      serverVersionBelow(await getServerVersion(api.serverApi), minVersion),
      `Requires PMM Server ${minVersion}+`,
    );
    nodeName = await api.haApi.getPmmServerNodeName();
    setupStarted = true;
    diskLoadHelper.installTools();
    diskLoadHelper.makeWorkDir(twoDisks);

    const deviceB = diskLoadHelper.attachNbdDisk(twoDisks);
    const { jobs, prepare } = diskLoadHelper.twoDiskLoad(`${twoDisks}/a.dat`, deviceB);

    disks.a = diskLoadHelper.diskOf(twoDisks);
    disks.b = deviceB.replace('/dev/', '');
    diskLoadHelper.startAlignedLoad(twoDisks, jobs, prepare);
    await expect
      .poll(() => diskLoadHelper.loadStatus(twoDisks), {
        intervals: [Timeouts.THIRTY_SECONDS],
        message: 'fio and iostat on both disks end',
        timeout: Timeouts.TWENTY_MINUTES,
      })
      .not.toBe('running');
    expect(diskLoadHelper.loadStatus(twoDisks), 'every fio job on both disks exits 0').toBe('done');
    load = diskLoadHelper.readLoadWindow(twoDisks);

    for (const disk of [disks.a, disks.b]) {
      expect(load.iostat[disk]?.['r/s'], `${disk} reads per second`).toBeGreaterThan(0);
      expect(load.iostat[disk]?.['w/s'], `${disk} writes per second`).toBeGreaterThan(0);
    }
  });

  pmmTest.afterAll(async ({ diskLoadHelper }) => {
    if (!setupStarted) return;

    diskLoadHelper.stopLoad();
    diskLoadHelper.detachNbdDisk(diskLoadHelper.workDirs.twoDisks);
    diskLoadHelper.removeWorkDirs(diskLoadHelper.workDirs.twoDisks);
  });

  pmmTest(
    'PMM-T2944 - Verify Disk Details combines disks correctly on a host with two disks @os-dashboards',
    async ({ dashboard, page, urlHelper }) => {
      const { diskDetails } = dashboard.os;
      const { ioSize, latency, mergeRatio, operations, queueDepth, utilization } = diskDetails.multiDisk;
      const iostat = combinePhysicalDisks(load.iostat);
      const legendMean = (panelName: string, series: string) =>
        dashboard.builders.legendValue(panelName, series, 'Mean');

      await pmmTest.step('Verify iostat shows both disks with different latency and size', async () => {
        for (const column of ['r_await', 'w_await', 'rareq-sz', 'wareq-sz']) {
          expect(load.iostat[disks.b][column], `${column} of ${disks.a} and ${disks.b}`).not.toBe(
            load.iostat[disks.a][column],
          );
        }
      });

      await pmmTest.step('Open Disk Details at the end of the iostat window', async () => {
        await page.goto(
          urlHelper.buildUrlWithParameters(diskDetails.url, {
            from: String(load.end * 1_000),
            interval: '5m',
            nodeName,
            to: String((load.end + 60) * 1_000),
          }),
        );
        await dashboard.loadAllPanels();
      });

      await dashboard.verifyReadingNear(
        legendMean(latency.name, latency.read),
        iostat.readLatency,
        'Read latency',
      );
      await dashboard.verifyReadingNear(
        legendMean(latency.name, latency.write),
        iostat.writeLatency,
        'Write latency',
      );
      await dashboard.verifyReadingNear(legendMean(ioSize.name, ioSize.read), iostat.readSize, 'Read size');
      await dashboard.verifyReadingNear(
        legendMean(ioSize.name, ioSize.write),
        iostat.writeSize,
        'Write size',
      );
      await dashboard.verifyReadingNear(
        legendMean(mergeRatio.name, mergeRatio.read),
        iostat.readMergeRatio,
        'Read merge ratio',
      );
      await dashboard.verifyReadingNear(
        legendMean(mergeRatio.name, mergeRatio.write),
        iostat.writeMergeRatio,
        'Write merge ratio',
      );

      await dashboard.verifyDiskUtilization(
        legendMean(utilization.name, utilization.series),
        iostat.maxUtilPercent,
        'Utilization',
      );
      await dashboard.verifyReadingNear(
        legendMean(operations.name, operations.read),
        iostat.readOps,
        'Read operations',
      );
      await dashboard.verifyReadingNear(
        legendMean(operations.name, operations.write),
        iostat.writeOps,
        'Write operations',
      );
      await expect(
        legendMean(queueDepth(disks.a).name, queueDepth(disks.a).series),
        `${disks.a} queue depth is a plain number, not bytes per second`,
      ).toHaveText(diskDetails.multiDisk.queueDepthValue);
    },
  );

  pmmTest(
    'PMM-T2945 - Verify Nodes Overview disk panels count reads and writes of every disk @os-dashboards',
    async ({ dashboard, page, urlHelper }) => {
      const { diskIo, url } = dashboard.os.nodesOverview;
      const iostat = combinePhysicalDisks(load.iostat);

      await pmmTest.step('Open Nodes Overview at the end of the iostat window', async () => {
        await page.goto(
          urlHelper.buildUrlWithParameters(url, {
            from: String(load.end * 1_000),
            interval: '5m',
            nodeName,
            to: String((load.end + 60) * 1_000),
          }),
        );
        await dashboard.loadAllPanels();
      });

      for (const [panels, expected, description] of [
        [diskIo.bandwidth, iostat.bandwidth, 'read plus write bandwidth of both disks'],
        [diskIo.latency, iostat.latency, 'combined read and write latency'],
      ] as const) {
        await dashboard.verifyReadingNear(
          dashboard.builders.panelContentByExactName(panels.stat),
          expected,
          `${panels.stat}: ${description}`,
        );
        await dashboard.verifyReadingNear(
          dashboard.builders.legendValue(panels.top5, nodeName, 'Mean'),
          expected,
          `${panels.top5}: ${description}`,
        );
        await dashboard.verifyReadingNear(
          dashboard.builders.polystatValue(panels.polystat, nodeName),
          expected,
          `${panels.polystat}: ${description}`,
        );
      }

      await dashboard.verifyReadingNear(
        dashboard.builders.panelContentByExactName(diskIo.operations.stat),
        iostat.readOps + iostat.writeOps,
        `${diskIo.operations.stat}: reads plus writes of both disks`,
      );
    },
  );

  pmmTest(
    'PMM-T2947 - Verify MongoDB and PostgreSQL summary disk panels on a host with two disks @pmm-psmdb-sharding-integration',
    async ({ api, dashboard, page, urlHelper }) => {
      const { replSetSummary, routerSummary } = dashboard.mongo;
      const { diskLatency, url: postgresqlUrl } = dashboard.postgresql.postgresqlInstanceSummary;
      const iostat = combinePhysicalDisks(load.iostat);
      const window = { from: String(load.end * 1_000), interval: '5m', to: String((load.end + 60) * 1_000) };
      const replSetName = 'rs1';
      const memberNodes = (await api.inventoryApi.getAllServiceDetailsByRegex(`^${replSetName}\\d+_`)).map(
        (member) => member.node_name,
      );
      const mongos = await api.inventoryApi.getServiceDetailsByRegex('^mongos_');
      const mongodbSummaries = [
        {
          name: 'MongoDB ReplSet Summary',
          nodeNames: memberNodes,
          summary: replSetSummary,
          url: urlHelper.buildUrlWithParameters(replSetSummary.url, {
            ...window,
            cluster: mongos.cluster,
            replSetName,
          }),
        },
        {
          name: 'MongoDB Router Summary',
          nodeNames: [mongos.node_name, memberNodes[0]],
          summary: routerSummary,
          url: urlHelper.buildUrlWithParameters(routerSummary.url, {
            ...window,
            cluster: mongos.cluster,
            nodeName: [mongos.node_name, memberNodes[0]],
          }),
        },
      ];

      expect(memberNodes, `${replSetName} members`).toHaveLength(3);

      for (const { name, nodeNames, summary, url } of mongodbSummaries) {
        const { iops, read, utilization, write } = summary.diskIo;
        const gauges = dashboard.builders.panelContentByExactName(utilization);

        await pmmTest.step(`Open ${name} at the end of the iostat window`, async () => {
          await page.goto(url);
          await dashboard.loadAllPanels();
        });

        await expect(gauges, `one ${utilization} gauge per node`).toHaveCount(nodeNames.length);

        for (const gauge of await gauges.all()) {
          await dashboard.verifyDiskUtilization(gauge, iostat.maxUtilPercent, `${name} ${utilization}`);
        }

        for (const nodeName of nodeNames) {
          await dashboard.verifyReadingNear(
            dashboard.builders.statValue(iops, read(nodeName)),
            iostat.readOps,
            `${name} ${iops} ${read(nodeName)}`,
          );
          await dashboard.verifyReadingNear(
            dashboard.builders.statValue(iops, write(nodeName)),
            iostat.writeOps,
            `${name} ${iops} ${write(nodeName)}`,
          );
        }
      }

      await pmmTest.step('Open PostgreSQL Instance Summary at the end of the iostat window', async () => {
        await page.goto(
          urlHelper.buildUrlWithParameters(postgresqlUrl, {
            ...window,
            serviceName: 'pmm-server-postgresql',
          }),
        );
        await dashboard.loadAllPanels();
      });

      await dashboard.verifyReadingNear(
        dashboard.builders.legendValue(diskLatency.name, diskLatency.read, 'Max'),
        iostat.readLatency,
        `${diskLatency.name} ${diskLatency.read}`,
      );
      await dashboard.verifyReadingNear(
        dashboard.builders.legendValue(diskLatency.name, diskLatency.write, 'Max'),
        iostat.writeLatency,
        `${diskLatency.name} ${diskLatency.write}`,
      );
    },
  );
});

pmmTest.describe('Disk I/O panels on a node with LVM and software RAID', () => {
  pmmTest.describe.configure({ mode: 'serial', retries: 0, timeout: Timeouts.THIRTY_MINUTES });

  let disk: string;
  let load: DiskLoadWindow;
  let nodeName: string;
  let stacked: { members: string[]; name: string }[];
  let setupStarted = false;

  pmmTest.beforeAll(async ({ api, diskLoadHelper }) => {
    const { lvmAndRaid } = diskLoadHelper.workDirs;
    const minVersion = minPmmVersion['PMM-T2946'];

    pmmTest.setTimeout(Timeouts.THIRTY_MINUTES);
    // eslint-disable-next-line playwright/no-skipped-test -- the versionGate fixture skips only after this hook's 10-minute load.
    pmmTest.skip(
      serverVersionBelow(await getServerVersion(api.serverApi), minVersion),
      `Requires PMM Server ${minVersion}+`,
    );
    nodeName = await api.haApi.getPmmServerNodeName();
    setupStarted = true;
    diskLoadHelper.installTools();

    const { lv, md } = diskLoadHelper.createLvmAndRaid(lvmAndRaid);

    disk = diskLoadHelper.diskOf(lvmAndRaid);
    stacked = [diskLoadHelper.kernelNames(lv), diskLoadHelper.kernelNames(md)];
    diskLoadHelper.startAlignedLoad(lvmAndRaid, diskLoadHelper.lvmAndRaidLoad(lv, md));
    await expect
      .poll(() => diskLoadHelper.loadStatus(lvmAndRaid), {
        intervals: [Timeouts.THIRTY_SECONDS],
        message: 'fio and iostat on the LVM volume and the RAID array end',
        timeout: Timeouts.TWENTY_MINUTES,
      })
      .not.toBe('running');
    expect(
      diskLoadHelper.loadStatus(lvmAndRaid),
      'every fio job on the LVM volume and the RAID array exits 0',
    ).toBe('done');
    load = diskLoadHelper.readLoadWindow(lvmAndRaid);
  });

  pmmTest.afterAll(async ({ diskLoadHelper }) => {
    if (!setupStarted) return;

    diskLoadHelper.stopLoad();
    diskLoadHelper.removeLvmAndRaid(diskLoadHelper.workDirs.lvmAndRaid);
    diskLoadHelper.removeWorkDirs(diskLoadHelper.workDirs.lvmAndRaid);
  });

  pmmTest(
    "PMM-T2946 - Verify node disk panels don't count LVM and software RAID I/O twice @os-dashboards",
    async ({ dashboard, page, urlHelper }) => {
      const { diskIo: overview } = dashboard.os.nodesOverview;
      const { diskIo: summary } = dashboard.os.nodeSummary;
      const iostat = combinePhysicalDisks(load.iostat);
      const window = { from: String(load.end * 1_000), interval: '5m', to: String((load.end + 60) * 1_000) };
      const bandwidth = (device: string) => load.iostat[device]['rkB/s'] + load.iostat[device]['wkB/s'];

      await pmmTest.step(
        'Verify iostat shows the LVM volume, the RAID array and the disks under them with similar I/O',
        async () => {
          for (const { members, name } of stacked) {
            const memberBandwidth = members.reduce((total, member) => total + bandwidth(member), 0);

            expect(bandwidth(name), `${name} bandwidth`).toBeGreaterThan(0);
            expect(
              Math.abs(memberBandwidth - bandwidth(name)) / bandwidth(name),
              `${name} vs ${members.join(' + ')} bandwidth`,
            ).toBeLessThanOrEqual(0.05);
          }

          expect(iostat.devices, 'physical disks PMM collects').toContain(disk);
        },
      );

      await pmmTest.step('Open Nodes Overview at the end of the iostat window', async () => {
        await page.goto(
          urlHelper.buildUrlWithParameters(dashboard.os.nodesOverview.url, { ...window, nodeName }),
        );
        await dashboard.loadAllPanels();
      });

      await dashboard.verifyReadingNear(
        dashboard.builders.panelContentByExactName(overview.bandwidth.stat),
        iostat.bandwidth,
        `${overview.bandwidth.stat} of the physical disks`,
      );
      await dashboard.verifyReadingNear(
        dashboard.builders.panelContentByExactName(overview.operations.stat),
        iostat.readOps + iostat.writeOps,
        `${overview.operations.stat} of the physical disks`,
      );
      await dashboard.verifyReadingNear(
        dashboard.builders.panelContentByExactName(overview.load.stat),
        iostat.queue,
        `${overview.load.stat} of the physical disks`,
      );
      await dashboard.verifyReadingNear(
        dashboard.builders.polystatValue(overview.load.polystat, nodeName),
        iostat.queue,
        `${overview.load.polystat} of the physical disks`,
      );

      await pmmTest.step('Open Node Summary at the end of the iostat window', async () => {
        await page.goto(
          urlHelper.buildUrlWithParameters(dashboard.os.nodeSummary.url, { ...window, nodeName }),
        );
        await dashboard.loadAllPanels();
      });

      for (const [series, expected] of [
        [summary.load.read, iostat.readLoad],
        [summary.load.write, iostat.writeLoad],
        [summary.load.total, iostat.queue],
      ] as const) {
        await dashboard.verifyReadingNear(
          dashboard.builders.legendValue(summary.load.name, series, 'Mean'),
          expected,
          `${summary.load.name} ${series} of the physical disks`,
        );
      }

      for (const [series, expected] of [
        [summary.latency.read, iostat.readLatency],
        [summary.latency.write, iostat.writeLatency],
      ] as const) {
        await dashboard.verifyReadingNear(
          dashboard.builders.legendValue(summary.latency.name, series, 'Mean'),
          expected,
          `${summary.latency.name} ${series} of the physical disks`,
        );
      }

      await pmmTest.step('Open Home at the end of the iostat window', async () => {
        await page.goto(urlHelper.buildUrlWithParameters(dashboard.home.url, { ...window, nodeName }));
        await dashboard.loadAllPanels();
      });

      for (const panelName of dashboard.home.diskLatency.panels) {
        await expect(dashboard.builders.legendSeries(panelName, `${nodeName} ${disk}`)).toBeVisible();

        for (const series of await dashboard.builders.legendEntries(panelName).allInnerTexts()) {
          expect(
            series.trim(),
            `${panelName} series is labelled with node and device, not dm-* or md*`,
          ).toMatch(dashboard.home.diskLatency.series);
        }
      }
    },
  );
});
