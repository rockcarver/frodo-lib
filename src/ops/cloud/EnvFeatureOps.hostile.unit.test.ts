/**
 * Run tests
 *
 *        npm run test:only EnvFeatureOps.hostile
 *
 * What the ops layer does with an answer or an error that is not what the platform sends: a value that cannot be read (a
 * revoked Proxy), a getter that runs code, a list with holes, a member that only a prototype holds. The api layer is
 * replaced by a fake, because JSON cannot carry these. Each is a failure with a message of the library (never a TypeError of
 * the language, never a value taken from a prototype), and nothing from what the hostile value says is run or kept.
 */
import { describe, expect, jest, test } from '@jest/globals';
import { revoked } from '../../test/utils/HostileOptions';

const getEnvFeaturesApi = jest.fn(async (_args?: any): Promise<any> => ({
  result: [],
}));
const installEnvFeatureApi = jest.fn(async (_args?: any): Promise<any> => ({}));
const uninstallEnvFeatureApi = jest.fn(
  async (_args?: any): Promise<any> => ({})
);

jest.unstable_mockModule('../../api/cloud/EnvFeatureApi', () => ({
  getEnvFeatures: getEnvFeaturesApi,
  installEnvFeature: installEnvFeatureApi,
  uninstallEnvFeature: uninstallEnvFeatureApi,
}));

const { readEnvFeatures, installEnvFeature, uninstallEnvFeature } =
  await import('./EnvFeatureOps');
const { FrodoError } = await import('../FrodoError');

const state = {} as any;
const SECRET = 'zz-caller-secret-4711';

beforeEach(() => {
  getEnvFeaturesApi.mockReset();
  installEnvFeatureApi.mockReset();
  uninstallEnvFeatureApi.mockReset();
});

const throwing = (): never => {
  throw new Error(SECRET);
};

const rejected = async (call: () => Promise<unknown>) => {
  try {
    await call();
  } catch (error) {
    return error as Error;
  }
  throw new Error('the call did not throw');
};

describe('an answer of the list that cannot be read', () => {
  test.each([
    ['a revoked Proxy as the answer', () => revoked({ result: [] })],
    ['a revoked Proxy as the result', () => ({ result: revoked([]) })],
    [
      'a revoked Proxy as an entry',
      () => ({ result: [revoked({ _id: 'a' })] }),
    ],
    [
      'a revoked Proxy as the versions',
      () => ({ result: [{ _id: 'a', availableVersions: revoked([]) }] }),
    ],
    [
      'a Proxy whose ownKeys trap throws, as an entry',
      () => ({
        result: [
          new Proxy({ _id: 'a' }, { getOwnPropertyDescriptor: throwing }),
        ],
      }),
    ],
    [
      'a getter for the answer result',
      () =>
        Object.defineProperty({}, 'result', {
          get: throwing,
          enumerable: true,
        }),
    ],
    [
      'a getter for an id',
      () => ({
        result: [
          Object.defineProperty({}, '_id', { get: throwing, enumerable: true }),
        ],
      }),
    ],
    ['a list with a hole', () => ({ result: [{ _id: 'a' }, , { _id: 'b' }] })],
    ['a list that is long and has no entry', () => ({ result: new Array(5) })],
    [
      'an answer that holds itself',
      () => {
        const self: Record<string, unknown> = {};
        self.result = self;
        return self;
      },
    ],
    ['a Map as the answer', () => new Map([['result', []]])],
    ['a function as the answer', () => () => ({ result: [] })],
    ['a number', () => 5],
    ['undefined', () => undefined],
  ])(
    '1: %s is a failure of the read, with a message of the library',
    async (_l, make) => {
      getEnvFeaturesApi.mockResolvedValue(make());
      const error = await rejected(() => readEnvFeatures({ state }));
      expect(error).toBeInstanceOf(FrodoError);
      // a value that cannot even be awaited fails in the first step, the others in the second
      expect(error.message).toMatch(/^Error reading environment features/);
      expect(JSON.stringify(error.message)).not.toContain(SECRET);
    }
  );

  test('2: a getter is not run', async () => {
    let run = 0;
    const entry = Object.defineProperty({ _id: 'a' }, 'status', {
      enumerable: true,
      get() {
        run++;
        return 'installed';
      },
    });
    getEnvFeaturesApi.mockResolvedValue({ result: [entry] });
    const features = await readEnvFeatures({ state });
    expect(features).toEqual([{ _id: 'a', availableVersions: [] }]);
    expect(run).toBe(0);
  });

  test('3: holes and values that are not text in the versions are not versions', async () => {
    // eslint-disable-next-line no-sparse-arrays
    const versions = ['v1', , 5, null, {}, 'v2'];
    getEnvFeaturesApi.mockResolvedValue({
      result: [{ _id: 'a', availableVersions: versions, status: 'installed' }],
    });
    await expect(readEnvFeatures({ state })).resolves.toEqual([
      { _id: 'a', availableVersions: ['v1', 'v2'], status: 'installed' },
    ]);
  });

  test('4: a status that is not text, and an installed version that is not text, are left out', async () => {
    getEnvFeaturesApi.mockResolvedValue({
      result: [
        {
          _id: 'a',
          availableVersions: ['v1'],
          status: 5,
          installedVersion: null,
        },
        {
          _id: 'b',
          availableVersions: ['v1'],
          status: { x: 1 },
          installedVersion: ['v1'],
        },
      ],
    });
    const features = await readEnvFeatures({ state });
    expect(features).toEqual([
      { _id: 'a', availableVersions: ['v1'] },
      { _id: 'b', availableVersions: ['v1'] },
    ]);
    expect(
      features.every((f) => !('status' in f) && !('installedVersion' in f))
    ).toBe(true);
  });

  test('5: members of the answer that only a prototype holds are not read', async () => {
    const polluted = Object.prototype as Record<string, unknown>;
    polluted['result'] = [{ _id: 'from-the-prototype' }];
    try {
      getEnvFeaturesApi.mockResolvedValue({});
      const error = await rejected(() => readEnvFeatures({ state }));
      expect(error.message).toContain('not a list of features');
      polluted['_id'] = 'from-the-prototype';
      polluted['availableVersions'] = ['v9'];
      getEnvFeaturesApi.mockResolvedValue({ result: [{}] });
      const entryError = await rejected(() => readEnvFeatures({ state }));
      expect(entryError.message).toContain('not a list of features');
    } finally {
      delete polluted['result'];
      delete polluted['_id'];
      delete polluted['availableVersions'];
    }
  });
});

describe('a failure of the api layer that cannot be read', () => {
  test('6: a revoked Proxy thrown by the api layer becomes a failure of the library, not a TypeError', async () => {
    installEnvFeatureApi.mockRejectedValue(revoked(new Error('x')));
    const error = await rejected(() =>
      installEnvFeature({ featureId: 'remote-mcp', state })
    );
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe(
      'Error installing environment feature remote-mcp'
    );
  });

  test.each([
    ['a text', 'boom'],
    ['null', null],
    ['undefined', undefined],
    ['a number', 5],
  ])(
    '7: %s thrown by the api layer is a failure of the library',
    async (_l, thrownValue) => {
      uninstallEnvFeatureApi.mockRejectedValue(thrownValue);
      const error = await rejected(() =>
        uninstallEnvFeature({ featureId: 'remote-mcp', state })
      );
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe(
        'Error uninstalling environment feature remote-mcp'
      );
    }
  );

  const conflict = (message: unknown) => ({
    name: 'AxiosError',
    response: { status: 409, data: { code: 409, message } },
  });

  test('8: the shape of a 409 that the request layer throws is read from its own fields', async () => {
    installEnvFeatureApi.mockRejectedValue(
      conflict('feature is already installed')
    );
    await expect(
      installEnvFeature({ featureId: 'remote-mcp', state })
    ).resolves.toMatchObject({ outcome: 'already-installed' });
  });

  test('9: a getter for the response is not read as the response: the error is not taken for a 409', async () => {
    const error = Object.defineProperty({ name: 'AxiosError' }, 'response', {
      enumerable: true,
      get() {
        return conflict('feature is already installed').response;
      },
    });
    installEnvFeatureApi.mockRejectedValue(error);
    const failure = await rejected(() =>
      installEnvFeature({ featureId: 'remote-mcp', state })
    );
    expect(failure).toBeInstanceOf(FrodoError);
    expect(failure.message).toBe(
      'Error installing environment feature remote-mcp'
    );
  });

  test('10: a response whose status or data is a revoked Proxy is not a 409', async () => {
    installEnvFeatureApi.mockRejectedValue({
      name: 'AxiosError',
      response: revoked({ status: 409 }),
    });
    const failure = await rejected(() =>
      installEnvFeature({ featureId: 'remote-mcp', state })
    );
    expect(failure.message).toBe(
      'Error installing environment feature remote-mcp'
    );
  });

  test('11: a message that only a prototype holds is not the message of the answer', async () => {
    const polluted = Object.prototype as Record<string, unknown>;
    polluted['message'] = 'feature is already installed';
    try {
      installEnvFeatureApi.mockRejectedValue({
        name: 'AxiosError',
        response: { status: 409, data: {} },
      });
      const failure = await rejected(() =>
        installEnvFeature({ featureId: 'remote-mcp', state })
      );
      expect(failure).toBeInstanceOf(FrodoError);
    } finally {
      delete polluted['message'];
    }
  });

  test('12: an answer of an install whose success only a prototype holds is accepted: it is not a failure', async () => {
    const polluted = Object.prototype as Record<string, unknown>;
    polluted['success'] = false;
    try {
      installEnvFeatureApi.mockResolvedValue({ message: 'feature installed' });
      await expect(
        installEnvFeature({ featureId: 'remote-mcp', state })
      ).resolves.toMatchObject({
        outcome: 'accepted',
        message: 'feature installed',
      });
    } finally {
      delete polluted['success'];
    }
  });

  test('13: an answer that is not an object is accepted with an empty message', async () => {
    for (const answer of [undefined, null, 'ok', 5, []]) {
      installEnvFeatureApi.mockResolvedValue(answer);
      await expect(
        installEnvFeature({ featureId: 'remote-mcp', state })
      ).resolves.toMatchObject({ outcome: 'accepted', message: '' });
    }
  });
});
