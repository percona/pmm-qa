import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { expect } from '@playwright/test';
import { ChangeAgentType, inventoryChangeAgent } from '@helpers/pmm-admin';
import ExecReturn from '@support/types/exec-return.class';
import * as cli from './cli-helper';

const hbaBackup = '/tmp/pmm-qa-pg_hba.conf.orig';
const hbaBackupPath = '/tmp/pmm-qa-pg_hba.conf.path';

/**
 * Build the change agent commands applying the same flags to a postgres_exporter and a QAN PostgreSQL agent
 *
 * @param   containerName   docker container running pmm-agent
 * @param   qanAgentType    QAN pg_stat_statements or pg_stat_monitor agent
 * @param   exporterId      postgres_exporter agent ID
 * @param   qanAgentId      QAN agent ID
 * @param   flags           flags to change
 */
export function changePgAgents(containerName: string, qanAgentType: ChangeAgentType, exporterId: string, qanAgentId: string, flags: string): string[] {
  return [
    inventoryChangeAgent(containerName, ChangeAgentType.PostgresExporter, exporterId, flags),
    inventoryChangeAgent(containerName, qanAgentType, qanAgentId, flags),
  ];
}

/**
 * Run SQL statements with psql as the postgres user over the local socket, each in its own transaction
 *
 * @param   containerName   docker container running PostgreSQL
 * @param   statements      SQL statements
 */
export async function psql(containerName: string, ...statements: string[]): Promise<ExecReturn> {
  const commands = statements.map((statement) => `-c ${cli.shellQuote(statement)}`).join(' ');

  return cli.exec(`docker exec --user postgres ${containerName} psql -v ON_ERROR_STOP=1 -qAt ${commands}`);
}

/**
 * Path of the pg_hba.conf the running server reads
 *
 * @param   containerName   docker container running PostgreSQL
 */
async function hbaFile(containerName: string): Promise<string> {
  const output = await psql(containerName, 'SHOW hba_file');
  await output.assertSuccess();

  return output.stdout.trim();
}

/**
 * Restart PostgreSQL through the image's postgresql unit and wait until it accepts connections
 *
 * @param   containerName   docker container running PostgreSQL
 */
export async function restartPostgres(containerName: string) {
  await (await cli.exec(`docker exec ${containerName} systemctl restart postgresql`)).assertSuccess();
  await expect(async () => {
    await (await cli.exec(`docker exec --user postgres ${containerName} pg_isready -q`)).assertSuccess();
  }).toPass({ intervals: [2_000], timeout: 60_000 });
}

/**
 * Set the authentication method of the TCP loopback lines of pg_hba.conf and reload it
 *
 * @param   containerName   docker container running PostgreSQL
 * @param   from            method to replace, e.g. trust
 * @param   to              new method, e.g. md5
 */
export async function setLoopbackAuth(containerName: string, from: string, to: string) {
  const hba = await hbaFile(containerName);

  await (await cli.exec(
    `docker exec --user postgres ${containerName} sed -i -E 's#^(host[[:space:]]+all[[:space:]]+all[[:space:]]+(127\\.0\\.0\\.1/32|::1/128)[[:space:]]+)${from}$#\\1${to}#' ${hba}`,
  )).assertSuccess();
  await (await psql(containerName, 'SELECT pg_reload_conf()')).assertSuccess();
}

/**
 * Turn on SSL with a fresh CA, server and client certificate, and accept TCP connections over SSL only.
 * The local socket is left as it is. {@link restoreHba} accepts plain TCP connections again; SSL stays on.
 *
 * @param   containerName   docker container running PostgreSQL
 * @return  paths of the CA, client certificate and client key for the agents' TLS flags
 */
export async function enableServerTls(containerName: string) {
  const dir = '/tmp/pmm-qa-pg-tls';
  const hba = await hbaFile(containerName);
  const local = mkdtempSync(join(tmpdir(), 'pmm-qa-pg-tls-'));

  // The PostgreSQL images have no openssl command, so the certificates are made on the host.
  try {
    // cli.exec drops newlines, so the steps are chained on one line.
    await (await cli.exec(`sh -ceu '${[
      `cd ${local}`,
      'openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj /CN=pmm-qa-ca -keyout ca.key -out ca.crt',
      'openssl req -nodes -newkey rsa:2048 -subj /CN=localhost -keyout server.key -out server.csr',
      'openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -set_serial 01 -days 1 -out server.crt',
      'openssl req -nodes -newkey rsa:2048 -subj /CN=pmm -keyout client.key -out client.csr',
      'openssl x509 -req -in client.csr -CA ca.crt -CAkey ca.key -set_serial 02 -days 1 -out client.crt',
    ].join(' && ')}' 2>&1`)).assertSuccess();
    await (await cli.exec(`docker exec ${containerName} rm -rf ${dir}`)).assertSuccess();
    await (await cli.exec(`docker cp ${local} ${containerName}:${dir}`)).assertSuccess();
  } finally {
    rmSync(local, { recursive: true, force: true });
  }

  // The server's own pair goes to the data directory, so a later run replacing the /tmp files cannot break a restart.
  const data = posix.dirname(hba);
  await (await cli.exec(`docker exec ${containerName} sh -ceu 'chown -R postgres:postgres ${dir} && chmod 700 ${dir} && chmod 600 ${dir}/*.key'`)).assertSuccess();
  await (await cli.exec(`docker exec --user postgres ${containerName} cp -p ${dir}/server.crt ${dir}/server.key ${data}/`)).assertSuccess();
  await (await psql(
    containerName,
    'ALTER SYSTEM SET ssl = on',
    `ALTER SYSTEM SET ssl_cert_file = '${data}/server.crt'`,
    `ALTER SYSTEM SET ssl_key_file = '${data}/server.key'`,
  )).assertSuccess();
  await (await cli.exec(
    `docker exec --user postgres ${containerName} sh -ceu 'cp -p ${hba} ${hbaBackup} && echo ${hba} > ${hbaBackupPath} && sed -i -E "s/^host([[:space:]])/hostssl\\1/" ${hba}'`,
  )).assertSuccess();
  await restartPostgres(containerName);

  return {
    ca: `${dir}/ca.crt`, cert: `${dir}/client.crt`, key: `${dir}/client.key`,
  };
}

/**
 * Put back the pg_hba.conf {@link enableServerTls} replaced, when there is one, and restart PostgreSQL
 *
 * @param   containerName   docker container running PostgreSQL
 */
export async function restoreHba(containerName: string) {
  // The path is read from the file enableServerTls saved, not from psql: the server may be down.
  await (await cli.exec(`docker exec --user postgres ${containerName} sh -c 'test ! -f ${hbaBackup} || mv ${hbaBackup} "$(cat ${hbaBackupPath})"'`)).assertSuccess();
  await restartPostgres(containerName);
}
