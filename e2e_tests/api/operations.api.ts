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
  forgetHostServices = async (nodeId: string) => {
    let host = await this.getHost(nodeId);

    await expect(async () => {
      for (const service of host.services ?? []) {
        const response = await this.request.delete(
          `${apiEndpoints.operations.services}/${service.service_id}`,
        );

        expect(response.status(), await response.text()).toEqual(200);
      }

      host = await this.rescanHost(nodeId);
      expect(host.services ?? [], `services the scan of ${nodeId} still finds`).toHaveLength(0);
    }).toPass({ intervals: [Timeouts.THIRTY_SECONDS], timeout: Timeouts.FIVE_MINUTES });

    return host;
  };

  getHost = async (nodeId: string) => {
    const response = await this.request.get(`${apiEndpoints.operations.hosts}/${nodeId}`);

    expect(response.status(), await response.text()).toEqual(200);

    return ((await response.json()) as { host: InventoryHost }).host;
  };

  installs = async (replicaSetPrefix: string) => {
    const response = await this.request.get(apiEndpoints.operations.bootstrapRuns, {
      params: { limit: 100 },
    });

    expect(response.status(), await response.text()).toEqual(200);

    const { runs = [] } = (await response.json()) as { runs?: BootstrapRun[] };

    return runs.filter((run) => run.replica_set_name.startsWith(replicaSetPrefix));
  };

  rescanHost = async (nodeId: string) => {
    let scanId = '';

    await expect(async () => {
      const response = await this.request.post(`${apiEndpoints.operations.scans}:trigger`, {
        data: { node_ids: [nodeId] },
      });

      expect(response.status(), `a scan already holds ${nodeId}: ${await response.text()}`).toEqual(200);
      scanId = ((await response.json()) as { run_id: string }).run_id;
    }).toPass({ intervals: [Timeouts.FIFTEEN_SECONDS], timeout: Timeouts.TEN_MINUTES });

    await expect(async () => {
      const response = await this.request.get(`${apiEndpoints.operations.scans}/${scanId}`);

      expect(response.status(), await response.text()).toEqual(200);
      expect(
        ((await response.json()) as { run: { status: string } }).run.status,
        `scan ${scanId}`,
      ).not.toEqual('RUN_STATUS_RUNNING');
    }).toPass({ intervals: [Timeouts.FIVE_SECONDS], timeout: Timeouts.FIVE_MINUTES });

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
}
