// The stack description ./om e2e env writes, schema_version 1 of pom-workspace's harness/e2e-env.schema.json.
export type OperationsMemberRole =
  | 'primary'
  | 'secondary'
  | 'arbiter'
  | 'configsvr'
  | 'shardsvr'
  | 'mongos'
  | 'standalone'
  | 'startup'
  | 'startup2'
  | 'recovering'
  | 'rollback'
  | 'down'
  | 'unknown';

export interface OperationsMember {
  service: string;
  node_name: string;
  pmm_node_id: string | null;
  pmm_service_id?: string | null;
  pmm_service_name: string | null;
  role: OperationsMemberRole;
  replica_set?: string | null;
  host: string;
  port: number;
}

export interface OperationsCluster {
  name: string;
  kind: 'standalone' | 'replicaset' | 'sharded';
  compose_profile: string | null;
  mongodb_version: string | null;
  members: OperationsMember[];
}

export interface OperationsNode {
  service: string;
  node_name: string;
  pmm_node_id: string | null;
}

export interface OperationsInstallTarget extends OperationsNode {
  os: string | null;
  os_version: string | null;
  empty?: boolean;
}

export interface OperationsFaultNode extends OperationsNode {
  fault: string;
}

export interface OperationsFaultExpectation {
  automation: 'Needs attention' | 'Not a target' | 'Ready';
  scanError?: string;
  scanFails?: 'node' | 'service';
  serviceStatus?: 'Down' | 'Up';
}

export interface OperationsInstallFaultExpectation {
  diskWarnings: number;
  error: string;
  failsAt: string;
}

export interface OperationsInstallNode {
  container: string;
  nodeId: string;
  nodeName: string;
}

export interface OperationsInstallFormRefusal {
  error: string;
  input: 'adminPassword' | 'adminPasswordConfirmation' | 'adminUsername' | 'replicaSetName';
  value: string;
}

export interface OperationsInstallShape {
  members: number;
  os?: string;
  port: number;
}

export interface OperationsEnv {
  schema_version: 1;
  generated_at: string;
  build: {
    workspace: { sha: string | null; pin: string | null };
    pmm: { sha: string | null; server_version: string | null };
    sep: { sha: string | null };
  };
  pmm: { url: string };
  capabilities: Record<string, boolean | null> & {
    abort_install: boolean | null;
    automations: boolean | null;
    operations_enabled: boolean | null;
    uninstall: boolean | null;
  };
  clusters: OperationsCluster[];
  install_targets: OperationsInstallTarget[];
  fault_nodes: OperationsFaultNode[];
}
