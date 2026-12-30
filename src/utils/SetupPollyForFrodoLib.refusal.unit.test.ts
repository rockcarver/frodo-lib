/**
 * Run tests
 *
 *        npm run test:only -- SetupPollyForFrodoLib.refusal
 *
 * No build of the library contains the record and replay packages: a program that sets
 * FRODO_MOCK installs them (see src/utils/SetupPollyForFrodoLib.ts). These cells make the
 * load of one of the three packages fail, as it does where it is not installed: the setup
 * fails with one message that says so, and no request of the library goes out. The same is
 * checked on the packed package by test/pack-smoke/cjs/p10-mock-refusal.js
 * (npm run test:packed).
 *
 * No recordings and no network: the three packages are fakes, and the transport of the
 * request is a stub adapter.
 */
import { createServer, type AddressInfo } from 'net';
import { jest } from '@jest/globals';
import type { AxiosRequestConfig, AxiosResponse } from 'axios';

const PACKAGES = [
  '@pollyjs/core',
  '@pollyjs/persister-fs',
  '@pollyjs/adapter-node-http',
];
const REFUSAL =
  /^FRODO_MOCK is set, but record and replay is not available: .* No request was sent\./;

/** The package whose load fails. */
let missing = '';

function fakePackage(name: string, exports: () => Record<string, unknown>) {
  jest.unstable_mockModule(name, () => {
    if (missing === name) throw new Error(`Cannot find package '${name}'`);
    return exports();
  });
}

fakePackage('@pollyjs/core', () => ({
  Polly: class {
    static register() {}
  },
}));
fakePackage('@pollyjs/persister-fs', () => ({ default: class {} }));
fakePackage('@pollyjs/adapter-node-http', () => ({ default: class {} }));

const savedMock = process.env.FRODO_MOCK;

describe('without the record and replay packages a process that sets FRODO_MOCK is refused', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  afterEach(() => {
    if (savedMock === undefined) delete process.env.FRODO_MOCK;
    else process.env.FRODO_MOCK = savedMock;
  });

  test.each(PACKAGES)(
    '1: the setup fails when %s cannot load',
    async (name) => {
      missing = name;
      process.env.FRODO_MOCK = '1';
      const { setupPollyForFrodoLib } = await import('./SetupPollyForFrodoLib');
      const { default: StateImpl } = await import('../shared/State');

      const error = await setupPollyForFrodoLib({ state: StateImpl({}) }).then(
        () => undefined,
        (reason) => reason
      );

      expect(error.name).toBe('FrodoError');
      expect(error.message).toMatch(REFUSAL);
      expect(error.originalErrors[0].message).toContain(name);
    }
  );

  test.each(['1', 'record'])(
    '2: with FRODO_MOCK=%s every request is refused and none is sent',
    async (value) => {
      missing = '@pollyjs/core';
      process.env.FRODO_MOCK = value;
      const baseApi = await import('../api/BaseApi');
      const { default: StateImpl } = await import('../shared/State');
      const sent = jest.fn();
      const adapter = async (
        config: AxiosRequestConfig
      ): Promise<AxiosResponse> => {
        sent();
        return {
          data: {},
          status: 200,
          statusText: 'OK',
          headers: {},
          config: config as AxiosResponse['config'],
        };
      };
      const request = () =>
        baseApi
          .generateAmAuthApi({
            resource: {},
            anonymous: true,
            state: StateImpl({}),
            requestOverride: { adapter },
          })
          .get('http://127.0.0.1:1/am/json/serverinfo/version');

      await expect(request()).rejects.toThrow(REFUSAL);
      await expect(request()).rejects.toThrow(REFUSAL);
      expect(sent).not.toHaveBeenCalled();
    }
  );

  test('3: getTlsInfo, which does not use axios, is refused and connects to nothing', async () => {
    missing = '@pollyjs/core';
    process.env.FRODO_MOCK = '1';
    let connections = 0;
    const server = createServer((socket) => {
      connections++;
      socket.destroy();
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve)
    );
    try {
      const { frodo } = await import('../lib/FrodoLib');
      const { port } = server.address() as AddressInfo;

      const error = await frodo
        .createInstance({ host: `https://127.0.0.1:${port}/am` })
        .info.getTlsInfo()
        .then(
          () => undefined,
          (reason) => reason
        );

      expect(error.name).toBe('FrodoError');
      expect(error.originalErrors[0].message).toMatch(REFUSAL);
      expect(connections).toBe(0);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
