import { APIRequestContext, expect } from '@playwright/test';
import apiEndpoints from '@helpers/apiEndpoints';
import { Timeouts } from '@helpers/timeouts';

interface BootstrapRun {
  cancel_requested?: boolean;
  hosts?: { finalize_steps?: { name: string; status: string }[] }[];
  replica_set_name: string;
  run_id: string;
  status: string;
}

interface InventorySetting {
  default_value: unknown;
  has_override: boolean;
  key: string;
}

interface InventoryHost {
  automation_eligible: boolean;
  services?: { service_id: string }[];
  unregistered_mongods?: { port?: number }[];
}

// PMM Extensions refuses Basic auth, so this client rides the page's login session.
export default class OperationsApi {
  constructor(private request: APIRequestContext) {}

  abortInstalls = async (replicaSetPrefix: string) => {
    for (const run of await this.runningInstalls(replicaSetPrefix)) {
      if (!run.cancel_requested) {
        const response = await this.request.post(
          `${apiEndpoints.operations.bootstrapRuns}/${run.run_id}:cancel`,
        );

        expect(response.status(), await response.text()).toEqual(200);
      }
    }

    await expect(async () => {
      expect(
        await this.runningInstalls(replicaSetPrefix),
        `installs of ${replicaSetPrefix}* still running after the abort`,
      ).toHaveLength(0);
    }).toPass({ intervals: [Timeouts.FIVE_SECONDS], timeout: Timeouts.TEN_MINUTES });
  };

  // PMM Extensions keeps a removed service until it next syncs PMM's inventory (every minute on the harness stack).
  // Each call PMM keeps for an admin, sent as the signed-in user against ids nothing has.
  adminOnlyCallStatuses = async () => {
    const { bootstrapRuns, config, hosts, scans, services } = apiEndpoints.operations;
    const calls = {
      'abort an install': () => this.request.post(`${bootstrapRuns}/absent:cancel`),
      'change the settings': () => this.request.put(config, { data: {} }),
      'forget a node': () => this.request.delete(`${hosts}/absent`),
      'forget a service': () => this.request.delete(`${services}/absent`),
      'install MongoDB': () => this.request.post(`${hosts}:bootstrap`, { data: {} }),
      'scan nodes': () => this.request.post(`${scans}:trigger`, { data: { node_ids: [] } }),
    };

    return Object.fromEntries(
      await Promise.all(Object.entries(calls).map(async ([call, send]) => [call, (await send()).status()])),
    ) as Record<keyof typeof calls, number>;
  };

  forgetServices = async (nodeIds: string[]) => {
    let hosts = await Promise.all(nodeIds.map(async (nodeId) => await this.getHost(nodeId)));

    await expect(async () => {
      for (const service of hosts.flatMap((host) => host.services ?? [])) {
        const response = await this.request.delete(
          `${apiEndpoints.operations.services}/${service.service_id}`,
        );

        expect(response.status(), await response.text()).toEqual(200);
      }

      hosts = await this.rescanHosts(nodeIds);
      expect(
        hosts.flatMap((host) => host.services ?? []),
        `services the scan of ${nodeIds.join(', ')} still finds`,
      ).toHaveLength(0);
    }).toPass({ intervals: [Timeouts.THIRTY_SECONDS], timeout: Timeouts.FIVE_MINUTES });

    return hosts;
  };

  getHost = async (nodeId: string) => {
    const response = await this.request.get(`${apiEndpoints.operations.hosts}/${nodeId}`);

    expect(response.status(), await response.text()).toEqual(200);

    return ((await response.json()) as { host: InventoryHost }).host;
  };

  getSetting = async (key: string) => {
    const response = await this.request.get(apiEndpoints.operations.config);

    expect(response.status(), await response.text()).toEqual(200);

    const { settings } = (await response.json()) as { settings: InventorySetting[] };
    const setting = settings.find((candidate) => candidate.key === key);

    expect(setting, `the setting ${key}`).toBeDefined();

    return setting as InventorySetting;
  };

  installs = async (replicaSetPrefix: string) => {
    const response = await this.request.get(apiEndpoints.operations.bootstrapRuns, {
      params: { limit: 100 },
    });

    expect(response.status(), await response.text()).toEqual(200);

    const { runs = [] } = (await response.json()) as { runs?: BootstrapRun[] };

    return runs.filter((run) => run.replica_set_name.startsWith(replicaSetPrefix));
  };

  rescanHosts = async (nodeIds: string[]) => {
    let scanId = '';

    await expect(async () => {
      const response = await this.request.post(`${apiEndpoints.operations.scans}:trigger`, {
        data: { node_ids: nodeIds },
      });

      expect(response.status(), `a scan already holds a node: ${await response.text()}`).toEqual(200);
      scanId = ((await response.json()) as { run_id: string }).run_id;
    }).toPass({ intervals: [Timeouts.FIFTEEN_SECONDS], timeout: Timeouts.TEN_MINUTES });

    await this.waitForScan(scanId);

    return await Promise.all(nodeIds.map(async (nodeId) => await this.getHost(nodeId)));
  };

  resetSetting = async (key: string) => {
    const response = await this.request.delete(`${apiEndpoints.operations.config}/overrides/${key}`);

    expect(response.status(), await response.text()).toEqual(200);

    return await this.getSetting(key);
  };

  // A removed host comes back with the next full scan while PMM still has its node.
  restoreHost = async (nodeId: string) => {
    const response = await this.request.get(`${apiEndpoints.operations.hosts}/${nodeId}`);

    if (response.status() === 404) await this.rescanHosts([]);

    return await this.getHost(nodeId);
  };

  runningInstalls = async (replicaSetPrefix: string) =>
    (await this.installs(replicaSetPrefix)).filter((run) => run.status === 'running');

  unconfirmedInstalls = async (replicaSetPrefix: string) =>
    (await this.installs(replicaSetPrefix)).filter((run) =>
      run.hosts?.some((host) =>
        host.finalize_steps?.some(
          (step) => step.name === 'confirm_monitoring' && ['pending', 'running'].includes(step.status),
        ),
      ),
    );

  waitForScan = async (scanId: string) => {
    await expect(async () => {
      const response = await this.request.get(`${apiEndpoints.operations.scans}/${scanId}`);

      expect(response.status(), await response.text()).toEqual(200);
      expect(
        ((await response.json()) as { run: { status: string } }).run.status,
        `scan ${scanId}`,
      ).not.toEqual('RUN_STATUS_RUNNING');
    }).toPass({ intervals: [Timeouts.FIVE_SECONDS], timeout: Timeouts.FIVE_MINUTES });
  };
}
