/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testRunner: 'jest-jasmine2',
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/test/jest-no-ambient-proxy.setup.js'],
  setupFilesAfterEnv: [
    '<rootDir>/test/jest-no-real-home.setup.js',
    '<rootDir>/test/jest-polly-replay-integrity.setup.js',
  ],
  snapshotResolver: '<rootDir>/snapshotResolve.js',
  testMatch: ['**/?(*.)(test).ts'],
  testTimeout: 180000,
  // With `--experimental-vm-modules` the memory of a test file is not released, so the heap of a worker grows with every file it
  // runs and can reach the limit of Node near the end of the suite. A worker that passed this is replaced between two files.
  workerIdleMemoryLimit: '2GB',
  reporters: ['default', ['<rootDir>/jest-exception-reporter.mjs', {}]],
  extensionsToTreatAsEsm: ['.ts'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { useESM: true }],
  },
};
