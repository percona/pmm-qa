import { OperationsEnv } from '@interfaces/operations';

export const replicaSetMembers = (env: OperationsEnv) =>
  env.clusters.filter((cluster) => cluster.kind === 'replicaset').flatMap((cluster) => cluster.members);
