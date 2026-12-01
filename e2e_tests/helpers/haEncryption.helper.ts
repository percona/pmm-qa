import CliHelper from '@helpers/cli.helper';
import K8sHelper from '@helpers/k8s.helper';
import { Timeouts } from '@helpers/timeouts';
import ExecReturn from '@interfaces/execReturn';
import { expect } from '@playwright/test';
// Type-only: keeps this helper free of a runtime dependency on the api layer.
import type Api from '@api/api';

const keySecret = 'pg-encryption-key';
const keySecretField = 'key';
const mountedKeyPath = '/etc/secrets/key';
const pmmManagedLog = '/srv/logs/pmm-managed.log';
const supervisordConfig = '/etc/supervisord.d/pmm.ini';
const overrideLine = '^environment = PMM_ENCRYPTION';
const mysqlNamespace = 'pmm-qa-ha-encryption';
const mysqlName = 'mysql';

export const nodeKeyPath = '/srv/pmm-encryption.key';

const inPod = (script: string[]): string => `sh -c ${CliHelper.shellQuote(script.join('; '))}`;

/**
 * The chart mounts one read-only key, from a Secret, on every node. A node gets a key of its own by
 * pointing its pmm-managed at {@link nodeKeyPath}, the per-node key file of HA nodes set up without the chart.
 */
export default class HaEncryptionHelper {
  constructor(private k8sHelper: K8sHelper = new K8sHelper()) {}

  /** The pmm-agent of a `pmm-ha-client` pod: HA refuses to monitor remote services from a PMM Server node. */
  clientAgent = async (api: Api): Promise<{ nodeId: string; pmmAgentId: string }> => {
    const node = (await api.inventoryApi.getAllNodes()).find(({ node_name }) =>
      node_name.includes('ha-client'),
    );
    const agent = node?.agents?.find(({ agent_type }) => agent_type === 'pmm-agent');

    if (!node || !agent) throw new Error('No pmm-ha-client node with a pmm-agent is registered');

    return { nodeId: node.node_id, pmmAgentId: agent.agent_id };
  };

  clusterKey = (): string => this.k8sHelper.getSecretValue(keySecret, keySecretField).trim();

  /** @returns the MySQL address the cluster resolves */
  deployMysql = async (rootPassword: string): Promise<string> => {
    const mysql = new K8sHelper(mysqlNamespace);
    const labels = { app: mysqlName };

    mysql
      .apply({
        apiVersion: 'v1',
        items: [
          { apiVersion: 'v1', kind: 'Namespace', metadata: { name: mysqlNamespace } },
          {
            apiVersion: 'apps/v1',
            kind: 'Deployment',
            metadata: { name: mysqlName, namespace: mysqlNamespace },
            spec: {
              selector: { matchLabels: labels },
              template: {
                metadata: { labels },
                spec: {
                  containers: [
                    {
                      env: [{ name: 'MYSQL_ROOT_PASSWORD', value: rootPassword }],
                      image: 'percona/percona-server:8.4',
                      name: mysqlName,
                      ports: [{ containerPort: 3_306 }],
                      readinessProbe: { periodSeconds: 5, tcpSocket: { port: 3_306 } },
                      volumeMounts: [{ mountPath: '/var/lib/mysql', name: 'data' }],
                    },
                  ],
                  volumes: [{ emptyDir: {}, name: 'data' }],
                },
              },
            },
          },
          {
            apiVersion: 'v1',
            kind: 'Service',
            metadata: { name: mysqlName, namespace: mysqlNamespace },
            spec: { ports: [{ port: 3_306 }], selector: labels },
          },
        ],
        kind: 'List',
      })
      .assertSuccess();

    await expect
      .poll(
        () =>
          mysql
            .execSilent(`get deployment ${mysqlName} --output=jsonpath={.status.readyReplicas}`)
            .stdout.trim(),
        {
          message: `MySQL in namespace "${mysqlNamespace}" must become ready`,
          timeout: Timeouts.FIVE_MINUTES,
        },
      )
      .toEqual('1');

    return `${mysqlName}.${mysqlNamespace}.svc.cluster.local`;
  };

  /** Points the node back at the chart's key and removes its own, restarting pmm-managed only if it had one. */
  dropNodeKey = (podName: string): void => {
    this.k8sHelper
      .execInPod(
        podName,
        inPod([
          `if grep -q '${overrideLine}' ${supervisordConfig}`,
          `then supervisorctl stop pmm-managed`,
          `sed -i '/${overrideLine}/d' ${supervisordConfig} && supervisorctl reread && supervisorctl remove pmm-managed && supervisorctl add pmm-managed || exit 1`,
          'fi',
          `rm -f ${nodeKeyPath}`,
        ]),
        { retryIfKilled: true },
      )
      .assertSuccess();
  };

  generateNodeKey = (podName: string): void => {
    this.k8sHelper
      .execInPod(podName, inPod([`umask 077 && pmm-encryption-rotation --generate-key > ${nodeKeyPath}`]))
      .assertSuccess();
  };

  hasNodeKey = (podName: string): boolean =>
    this.k8sHelper.execInPod(
      podName,
      inPod([`grep -q '${overrideLine}' ${supervisordConfig} || test -e ${nodeKeyPath}`]),
      { silent: true },
    ).code === 0;

  logLineCount = (podName: string): number =>
    Number(
      this.k8sHelper
        .execInPod(podName, inPod([`wc -l < ${pmmManagedLog}`]), { silent: true })
        .assertSuccess()
        .stdout.trim(),
    );

  /** @param fromLine a {@link logLineCount} taken before the restart under test */
  logSince = (podName: string, fromLine: number, text: string): boolean =>
    this.k8sHelper.execInPod(
      podName,
      inPod([`tail -n +${fromLine + 1} ${pmmManagedLog} | grep -a -q -F ${CliHelper.shellQuote(text)}`]),
      { silent: true },
    ).code === 0;

  mountedKey = (podName: string): string => this.readFile(podName, mountedKeyPath);

  nodeKey = (podName: string): string => this.readFile(podName, nodeKeyPath);

  pmmManagedStatus = (podName: string): string =>
    this.k8sHelper.execInPod(podName, 'supervisorctl status pmm-managed', { silent: true }).stdout.trim();

  removeMysql = (): ExecReturn =>
    this.k8sHelper.exec(`delete namespace ${mysqlNamespace} --ignore-not-found --wait=false`);

  removeNodeKeyFile = (podName: string): void => {
    this.k8sHelper.execInPod(podName, `rm -f ${nodeKeyPath}`).assertSuccess();
  };

  /** Rotation on the node's own key, with the database connection the chart gives PMM Server. */
  rotateNodeKey = (podName: string): ExecReturn =>
    this.k8sHelper.execInPod(
      podName,
      inPod([
        `PMM_ENCRYPTION_KEY_PATH=${nodeKeyPath} pmm-encryption-rotation --ha-other-nodes-stopped` +
          ' --postgres-addr="$PMM_POSTGRES_ADDR" --postgres-username="$PMM_POSTGRES_USERNAME"' +
          ' --postgres-password="$PMM_POSTGRES_DBPASSWORD" --postgres-ssl-mode="$PMM_POSTGRES_SSL_MODE"',
      ]),
    );

  rotation = (podName: string): ExecReturn => this.k8sHelper.execInPod(podName, 'pmm-encryption-rotation');

  setClusterKey = (key: string): void => {
    this.k8sHelper.setSecretValue(keySecret, keySecretField, key).assertSuccess();
  };

  useMountedKeyAsNodeKey = (podName: string): void => {
    this.k8sHelper.execInPod(podName, `install -m 600 ${mountedKeyPath} ${nodeKeyPath}`).assertSuccess();
  };

  /** Restarts the node's pmm-managed on {@link nodeKeyPath}, with `extraEnv` on top. */
  useNodeKey = (podName: string, extraEnv: Record<string, string> = {}): void => {
    const environment = Object.entries({ PMM_ENCRYPTION_KEY_PATH: nodeKeyPath, ...extraEnv })
      .map(([name, value]) => `${name}="${value}"`)
      .join(',');

    this.k8sHelper
      .execInPod(
        podName,
        inPod([
          'supervisorctl stop pmm-managed',
          `sed -i '/${overrideLine}/d' ${supervisordConfig}`,
          `sed -i '/^\\[program:pmm-managed\\]/a environment = ${environment}' ${supervisordConfig}`,
          'supervisorctl reread && supervisorctl remove pmm-managed && supervisorctl add pmm-managed',
        ]),
      )
      .assertSuccess();
  };

  private readFile = (podName: string, path: string): string =>
    this.k8sHelper.execInPod(podName, `cat ${path}`, { silent: true }).stdout.trim();
}
