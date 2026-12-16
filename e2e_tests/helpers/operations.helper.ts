import Api from '@api/api';
import OperationsApi from '@api/operations.api';
import CliHelper from '@helpers/cli.helper';
import { OperationsNode } from '@interfaces/operations';

// Undoes an install: its MongoDB packages, configuration, mongod account and default directories.
const removeInstallScript = [
  '[ -f /etc/mongod.om-bootstrap ] || exit 0',
  'systemctl disable --now mongod || true',
  'psmdb="^percona-(server-mongodb|mongodb-mongosh$|telemetry-agent$)"',
  'if command -v apt-get >/dev/null; then added=$(dpkg-query -W -f "\\${binary:Package}\\n" | grep -E "$psmdb"); [ -z "$added" ] || DEBIAN_FRONTEND=noninteractive apt-get purge -y $added || exit 1',
  'else added=$(rpm -qa --qf "%{NAME}\\n" | grep -E "$psmdb"); [ -z "$added" ] || dnf remove -y $added || exit 1; fi',
  'if getent passwd mongod >/dev/null; then userdel mongod; fi',
  'if getent group mongod >/dev/null; then groupdel mongod; fi',
  'rm -rf /etc/mongod.conf /etc/mongod.key /var/lib/mongo /var/log/mongo /var/log/mongodb',
  'rm -rf /var/lib/om-bootstrap /var/cache/om-bootstrap /etc/mongod.om-bootstrap',
  '! command -v mongod',
].join('; ');

export default class OperationsHelper {
  constructor(
    private readonly api: Api,
    private readonly cliHelper: CliHelper,
    private readonly operationsApi: OperationsApi,
  ) {}

  removeInstall = (nodeName: string) =>
    this.cliHelper.execSilent(`docker exec ${nodeName} sh -c '${removeInstallScript}'`).assertSuccess();

  removeReplicaSet = async (replicaSetName: string, targets: OperationsNode[]) => {
    await this.api.inventoryApi.removeServicesOfReplicationSet(replicaSetName);

    for (const { nodeName } of targets) this.removeInstall(nodeName);

    return await this.operationsApi.forgetServices(targets.map(({ nodeId }) => nodeId));
  };
}
