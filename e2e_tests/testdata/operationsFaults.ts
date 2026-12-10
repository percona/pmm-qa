import { OperationsFaultExpectation } from '@interfaces/operations';

// What each fault node of the pom-workspace harness shows once a scan has run, keyed by its fault.
export const operationsFaults: Record<string, OperationsFaultExpectation> = {
  crash: { automation: 'Needs attention', scanError: 'Scan crashed', scanFails: 'node' },
  'db-auth': { automation: 'Not a target', serviceStatus: 'Up' },
  'db-down': {
    automation: 'Not a target',
    scanError: 'Database unreachable',
    scanFails: 'service',
    serviceStatus: 'Down',
  },
  hang: { automation: 'Needs attention', scanError: 'Scan timed out', scanFails: 'node' },
  'low-disk': { automation: 'Ready' },
  'mongod-present': { automation: 'Not a target' },
  'no-pypi': { automation: 'Needs attention', scanError: 'Environment setup failed', scanFails: 'node' },
  'no-python': { automation: 'Needs attention', scanError: 'Environment setup failed', scanFails: 'node' },
  'no-repo': { automation: 'Ready' },
  'port-busy': { automation: 'Ready' },
  silent: { automation: 'Needs attention', scanError: 'Scan reported nothing', scanFails: 'node' },
};

export const expectedFault = (fault: string): OperationsFaultExpectation => {
  const expected = operationsFaults[fault];

  if (!expected) throw new Error(`No expectation for the fault node ${fault}: add it to operationsFaults`);

  return expected;
};
