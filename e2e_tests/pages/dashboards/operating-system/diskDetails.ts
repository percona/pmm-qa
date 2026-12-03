import DashboardInterface from '@interfaces/dashboard';
import { GrafanaPanel } from '@interfaces/grafanaPanel';

export default class DiskDetailsDashboard implements DashboardInterface {
  url = 'graph/d/node-disk/disk-details';
  acceptableNoDataCount = 3;
  metrics: GrafanaPanel[] = [
    { name: 'Mountpoint Usage', type: 'unknown' },
    { name: 'Disk Latency', type: 'unknown' },
    { name: 'Disk Operations', type: 'unknown' },
    { name: 'Disk Bandwidth', type: 'unknown' },
    { name: 'Disk Load', type: 'unknown' },
    { name: 'Disk IO Utilization', type: 'unknown' },
    { name: 'Avg Disks Operations Merge Ratio', type: 'unknown' },
    { name: 'Disk IO Size', type: 'unknown' },
  ];
  multiDisk = {
    ioSize: { name: 'Disk IO Size', read: 'Read size', write: 'Write size' },
    latency: { name: 'Disk Latency', read: 'Read', write: 'Write' },
    mergeRatio: { name: 'Avg Disks Operations Merge Ratio', read: 'Read Ratio', write: 'Write Ratio' },
    operations: { name: 'Disk Operations', read: 'Read', write: 'Write' },
    queueDepth: (device: string) => ({
      name: `${device} - Average Queue Depth`,
      series: `Operations: ${device}`,
    }),
    queueDepthValue: /^\d+(\.\d+)?$/,
    utilization: { name: 'Disk IO Utilization', series: 'Util' },
  };
  name = 'Disk Details';
  noDataMetrics: string[] = [];

  // Different read and write load on each disk, as PMM-T2944 and PMM-T2945 give it.
  twoDiskLoad = (fileA: string, fileB: string) => ({
    jobs: {
      a: `--filename=${fileA} --size=2G --direct=1 --rw=randrw --bs=4k --iodepth=4 --rate_iops=300`,
      b: `--filename=${fileB} --size=2G --direct=1 --rw=rw --bs=128k --iodepth=16`,
    },
    prepare: [fileA, fileB].map(
      (file, i) =>
        `fio --name=pmm-io-prepare-${i} --filename=${file} --size=2G --rw=write --bs=1M --direct=1 >/dev/null`,
    ),
  });
}
