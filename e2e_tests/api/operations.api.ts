import { APIRequestContext, expect } from '@playwright/test';
import apiEndpoints from '@helpers/apiEndpoints';
import { Timeouts } from '@helpers/timeouts';

interface BootstrapRun {
  cancel_requested?: boolean;
  replica_set_name: string;
  run_id: string;
  status: string;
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

  runningInstalls = async (replicaSetPrefix: string) => {
    const response = await this.request.get(apiEndpoints.operations.bootstrapRuns, {
      params: { limit: 100 },
    });

    expect(response.status(), await response.text()).toEqual(200);

    const { runs = [] } = (await response.json()) as { runs?: BootstrapRun[] };

    return runs.filter(
      (run) => run.status === 'running' && run.replica_set_name.startsWith(replicaSetPrefix),
    );
  };
}
