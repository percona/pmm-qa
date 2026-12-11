import CliHelper from '@helpers/cli.helper';

// The same as the product's install rollback, plus the log directory; a no-op on a node without the install's marker.
const removeInstallScript = [
  '[ -f /etc/mongod.om-bootstrap ] || exit 0',
  'systemctl disable --now mongod || true',
  'rm -f /etc/mongod.conf /etc/mongod.key',
  'if command -v apt-get >/dev/null; then DEBIAN_FRONTEND=noninteractive apt-get purge -y percona-server-mongodb percona-server-mongodb-server percona-server-mongodb-mongos percona-server-mongodb-tools percona-mongodb-mongosh || true; else dnf remove -y --setopt=clean_requirements_on_remove=True percona-server-mongodb || true; fi',
  'rm -rf /var/lib/mongo /var/log/mongodb /etc/mongod.om-bootstrap',
  '! command -v mongod',
].join('; ');

export default class OperationsHelper {
  constructor(private readonly cliHelper: CliHelper) {}

  removeInstall = (container: string) =>
    this.cliHelper.execSilent(`docker exec ${container} sh -c '${removeInstallScript}'`).assertSuccess();
}
