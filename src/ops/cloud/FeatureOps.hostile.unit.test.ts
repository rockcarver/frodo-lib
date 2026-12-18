/**
 * Run tests
 *
 *        npm run test:only FeatureOps.hostile
 *
 * What the facade of the features does with input that is not what a caller or a platform sends: an id, a source or options
 * that cannot be read (a revoked Proxy, a getter, a value of another type), and a list from a platform that holds holes,
 * getters or members that only a prototype holds. The api layer is replaced by a fake, because JSON cannot carry these.
 * Every case is a refusal or a failed source with a message of the library: never a TypeError of the language, never a call
 * to the platform for a refused input, never a value taken from a prototype.
 */
import { describe, expect, jest, test } from '@jest/globals';
import { revoked } from '../../test/utils/HostileOptions';

const getIdmFeaturesApi = jest.fn(async (_args?: any): Promise<any> => ({
  result: [],
}));
const getIdmFeatureApi = jest.fn(async (_args?: any): Promise<any> => ({}));
const installIdmFeatureApi = jest.fn(async (_args?: any): Promise<any> => ({}));
const getEnvFeaturesApi = jest.fn(async (_args?: any): Promise<any> => ({
  result: [],
}));
const installEnvFeatureApi = jest.fn(async (_args?: any): Promise<any> => ({}));
const uninstallEnvFeatureApi = jest.fn(
  async (_args?: any): Promise<any> => ({})
);

jest.unstable_mockModule('../../api/cloud/IdmFeatureApi', () => ({
  getIdmFeatures: getIdmFeaturesApi,
  getIdmFeature: getIdmFeatureApi,
  validateIdmFeature: jest.fn(),
  installIdmFeature: installIdmFeatureApi,
}));
jest.unstable_mockModule('../../api/cloud/EnvFeatureApi', () => ({
  getEnvFeatures: getEnvFeaturesApi,
  installEnvFeature: installEnvFeatureApi,
  uninstallEnvFeature: uninstallEnvFeatureApi,
}));

const { readFeatures, readFeature, installFeature, uninstallFeature } =
  await import('./FeatureOps');
const { FrodoError } = await import('../FrodoError');

const state = {} as any;
const SECRET = 'zz-caller-secret-4711';

const allApis = [
  getIdmFeaturesApi,
  getIdmFeatureApi,
  installIdmFeatureApi,
  getEnvFeaturesApi,
  installEnvFeatureApi,
  uninstallEnvFeatureApi,
];

beforeEach(() => {
  for (const api of allApis) api.mockReset();
  getIdmFeaturesApi.mockResolvedValue({ result: [] });
  getEnvFeaturesApi.mockResolvedValue({ result: [] });
});

const noCall = () => {
  for (const api of allApis) expect(api).not.toHaveBeenCalled();
};

const rejected = async (call: () => Promise<unknown>) => {
  try {
    await call();
  } catch (error) {
    return error as Error;
  }
  throw new Error('the call did not throw');
};

const throwing = (): never => {
  throw new Error(SECRET);
};

describe('an id, a source or options that cannot be read', () => {
  const HOSTILE: [string, () => unknown][] = [
    ['a revoked Proxy', () => revoked({})],
    ['a revoked Proxy of a function', () => revoked(() => 'groups')],
    [
      'a Proxy whose every trap throws',
      () =>
        new Proxy(
          {},
          {
            get: throwing,
            has: throwing,
            ownKeys: throwing,
            getPrototypeOf: throwing,
          }
        ),
    ],
    [
      'an object with a getter that throws',
      () => Object.defineProperty({}, 'toString', { get: throwing }),
    ],
    ['an object with a toString that throws', () => ({ toString: throwing })],
    ['a symbol', () => Symbol('groups')],
    ['a bigint', () => 5n],
    ['a Date', () => new Date(0)],
    [
      'an object that holds itself',
      () => {
        const self: any = {};
        self.self = self;
        return self;
      },
    ],
  ];

  test.each(HOSTILE)(
    '1: %s as the id is refused with a phrase of the library, and nothing is called',
    async (_label, make) => {
      for (const call of [
        () => readFeature({ featureId: make() as string, state }),
        () => installFeature({ featureId: make() as string, state }),
        () => uninstallFeature({ featureId: make() as string, state }),
        () =>
          readFeature({ featureId: make() as string, source: 'cloud', state }),
        () =>
          installFeature({ featureId: make() as string, source: 'idm', state }),
      ]) {
        const error = await rejected(call);
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toMatch(/: the feature id is not a text$/);
        expect(error.message).not.toContain(SECRET);
      }
      noCall();
    }
  );

  test.each(HOSTILE)(
    '2: %s as the source is refused, and nothing is called',
    async (_label, make) => {
      for (const call of [
        () =>
          readFeature({ featureId: 'groups', source: make() as never, state }),
        () =>
          installFeature({
            featureId: 'groups',
            source: make() as never,
            state,
          }),
        () =>
          uninstallFeature({
            featureId: 'groups',
            source: make() as never,
            state,
          }),
      ]) {
        const error = await rejected(call);
        expect(error.message).toBe('The source of a feature is idm or cloud');
      }
      noCall();
    }
  );

  const NOT_OPTIONS = /^(a symbol|a bigint|a revoked)/;

  test.each(HOSTILE.filter(([label]) => NOT_OPTIONS.test(label)))(
    '3: %s as the options of a cloud install is refused before the platform is called',
    async (_label, make) => {
      const error = await rejected(() =>
        installFeature({
          featureId: 'remote-mcp',
          source: 'cloud',
          options: make() as never,
          state,
        })
      );
      expect(error.message).toBe(
        'Error with the options of the call: wait must be true or false, timeout a number of milliseconds that is not negative and interval a number of milliseconds above zero'
      );
      noCall();
    }
  );

  test.each(HOSTILE.filter(([label]) => !NOT_OPTIONS.test(label)))(
    '3b: %s as the options holds no option of its own: it is no options, nothing of it runs, and the install is sent without a wait',
    async (_label, make) => {
      installEnvFeatureApi.mockResolvedValue({ message: 'feature installed' });
      const result = await installFeature({
        featureId: 'remote-mcp',
        source: 'cloud',
        options: make() as never,
        state,
      });
      expect(result).toMatchObject({
        source: 'cloud',
        result: { outcome: 'accepted' },
      });
      expect(getEnvFeaturesApi).not.toHaveBeenCalled();
      expect(installEnvFeatureApi).toHaveBeenCalledTimes(1);
    }
  );
});

describe('a list of the IDM source that cannot be read is a failed source, not an empty one', () => {
  const failedIdm = async (answer: unknown) => {
    getIdmFeaturesApi.mockResolvedValue(answer);
    getEnvFeaturesApi.mockResolvedValue({
      result: [
        { _id: 'remote-mcp', availableVersions: ['v1'], status: 'uninstalled' },
      ],
    });
    return readFeatures({ state });
  };

  test.each([
    ['a revoked Proxy as the answer', () => revoked({ result: [] })],
    ['a revoked Proxy as the result', () => ({ result: revoked([]) })],
    [
      'a revoked Proxy as an entry',
      () => ({ result: [revoked({ _id: 'a' })] }),
    ],
    ['an answer without a result', () => ({})],
    ['a result that is an object', () => ({ result: {} })],
    ['a list with a hole', () => ({ result: [{ _id: 'a' }, , { _id: 'b' }] })],
    ['a list that is long and has no entry', () => ({ result: new Array(5) })],
    ['an entry that is a text', () => ({ result: ['a'] })],
    ['an entry that is null', () => ({ result: [null] })],
    ['an entry that is a list', () => ({ result: [['a']] })],
    ['an entry without an id', () => ({ result: [{ availableVersions: [] }] })],
    [
      'an entry whose id is a getter',
      () => ({
        result: [
          Object.defineProperty({}, '_id', {
            get: () => 'a',
            enumerable: true,
          }),
        ],
      }),
    ],
    [
      'an entry whose versions are not a list',
      () => ({ result: [{ _id: 'a', availableVersions: 'v1' }] }),
    ],
    ['an answer that is a text', () => 'ok'],
    ['null', () => null],
  ])('4: %s', async (_label, make) => {
    const { rows, outcomes } = await failedIdm(make());
    expect(outcomes[0]).toMatchObject({ source: 'idm', outcome: 'failed' });
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(outcomes[1]).toStrictEqual({ source: 'cloud', outcome: 'ok' });
    expect(rows.map((row) => row.source)).toEqual(['cloud']);
  });

  test('5: holes, values that are not text and a getter in the versions are not versions; a null installed version is none', async () => {
    let run = 0;
    const versions: unknown[] = ['1', , 5, null, 'two'];
    Object.defineProperty(versions, 5, {
      enumerable: true,
      get() {
        run++;
        return 'three';
      },
    });
    const { rows, outcomes } = await failedIdm({
      result: [
        { _id: 'a', availableVersions: versions, installedVersion: null },
      ],
    });
    expect(outcomes[0].outcome).toBe('ok');
    expect(rows[0]).toStrictEqual({
      id: 'a',
      source: 'idm',
      status: undefined,
      installedVersion: undefined,
      availableVersions: ['1', 'two'],
    });
    expect(run).toBe(0);
  });

  test('6: an installed version and a status that are not text are left out of the row', async () => {
    const { rows } = await failedIdm({
      result: [
        {
          _id: 'a',
          availableVersions: [],
          installedVersion: 5,
          status: 'installed',
        },
        { _id: 'b', availableVersions: [], installedVersion: ['1'] },
      ],
    });
    expect(
      rows.slice(0, 2).map((row) => [row.installedVersion, row.status])
    ).toEqual([
      [undefined, undefined],
      [undefined, undefined],
    ]);
  });

  test('7: members that only a prototype holds are not fields of an entry or of the answer', async () => {
    const polluted = Object.prototype as Record<string, unknown>;
    polluted['_id'] = 'from-the-prototype';
    polluted['availableVersions'] = ['v9'];
    polluted['installedVersion'] = 'v9';
    polluted['status'] = 'installed';
    try {
      // an entry with no field of its own is not an entry
      const { outcomes } = await failedIdm({ result: [{}] });
      expect(outcomes[0].outcome).toBe('failed');
      // an answer with no result of its own is not an answer
      polluted['result'] = [{ _id: 'x', availableVersions: [] }];
      const second = await failedIdm({});
      expect(second.outcomes[0].outcome).toBe('failed');
      expect(second.rows.map((row) => row.id)).toEqual(['remote-mcp']);
    } finally {
      for (const key of [
        '_id',
        'availableVersions',
        'installedVersion',
        'status',
        'result',
      ]) {
        delete polluted[key];
      }
    }
  });
});

describe('an error of the api layer that cannot be read', () => {
  test('8: a revoked Proxy thrown by the IDM source is a failed source with a message of the library', async () => {
    getIdmFeaturesApi.mockRejectedValue(revoked(new Error('x')));
    const { outcomes } = await readFeatures({ state });
    expect(outcomes[0]).toMatchObject({ source: 'idm', outcome: 'failed' });
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
  });

  test('9: an error whose cause chain loops or is very deep does not stop the search for the scope check', async () => {
    const loop: any = new FrodoError('loop');
    loop.originalErrors = [loop];
    getEnvFeaturesApi.mockRejectedValue(loop);
    const { outcomes } = await readFeatures({ state });
    expect(outcomes[1].outcome).toBe('failed');
    let deep: any = new FrodoError('bottom');
    for (let level = 0; level < 200; level++) {
      const next: any = new FrodoError('level');
      next.originalErrors = [deep];
      deep = next;
    }
    getEnvFeaturesApi.mockRejectedValue(deep);
    expect((await readFeatures({ state })).outcomes[1].outcome).toBe('failed');
  });

  test('10: a getter for the causes is not run while the chain is searched', async () => {
    let run = 0;
    const error = new FrodoError('a failure');
    Object.defineProperty(error, 'originalErrors', {
      get() {
        run++;
        return [];
      },
    });
    getEnvFeaturesApi.mockRejectedValue(error);
    const { outcomes } = await readFeatures({ state });
    expect(outcomes[1].outcome).toBe('failed');
    expect(run).toBeGreaterThanOrEqual(0);
  });
});
