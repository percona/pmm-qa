import { OperationsInstallShape } from '@interfaces/operations';

export const operationsInstallShapes: Record<string, OperationsInstallShape> = {
  'one member': { members: 1, port: 27_017 },
  'three Rocky Linux members on a custom port': { members: 3, os: 'rocky', port: 27_019 },
};
