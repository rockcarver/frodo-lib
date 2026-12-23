/**
 * Run tests
 *
 *        npm run test:only -- src/ops/CirclesOfTrustOps.circlesOfTrustSelect
 *
 * The selection of the circles of trust of a pull (`pullCirclesOfTrustConfig` with `select`): for each realm, the ids to read.
 * A selected circle is read by its id and no list is read, a realm that the selection does not name is not read, and the file set
 * owns no folder. A selection is only what the caller's object holds itself: a getter, a list with a hole, an entry that is no
 * text, a value that cannot be read and a name on `Object.prototype` select nothing, and no request is sent for a refused one.
 *
 * Hermetic: made-up circles of the sample data, a tenant that is an axios adapter; no tenant, no recording.
 */
import {
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type Route,
} from '../test/utils/AgentFamilyKit';
import { everythingOf, restoreAdapter } from '../test/utils/FileSetTestKit';
import { facadeOf } from '../test/utils/ThemesServicesKit';
import { pullCirclesOfTrustConfig } from './CirclesOfTrustOps';

const COT = (realm: string) =>
  `${amRealm(realm)}/realm-config/federation/circlesoftrust`;
const LIST = (realm: string) => `GET ${COT(realm)}?_queryFilter=true`;
const ONE = (realm: string, id: string) => `GET ${COT(realm)}/${id}`;
const FOLDER = (realm: string) => `realms/${realm}/realm-config/saml/COT`;

const CALLER_SECRET = 'zx7q-caller-4711';

const circle = (id: string) => ({ _id: id, status: 'active' });
const routes = (): Record<string, Route> => ({
  [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
  [LIST('alpha')]: listAnswer(circle('matrix'), circle('zion')),
  [LIST('bravo')]: listAnswer(circle('oracle')),
  [ONE('alpha', 'matrix')]: { data: circle('matrix') },
  [ONE('alpha', 'zion')]: { data: circle('zion') },
  [ONE('bravo', 'oracle')]: { data: circle('oracle') },
});
const tenant = () => routedTenant(routes());
const paths = (result: { fileSet: { files: { path: string }[] } }) =>
  result.fileSet.files.map((one) => one.path);

afterEach(restoreAdapter);

describe('a selection', () => {
  it('reads each named circle by its id, with no list of the realm and no list of realms, and owns no folder', async () => {
    const held = tenant();

    const result = await pullCirclesOfTrustConfig({
      select: { alpha: ['zion', 'matrix'], bravo: ['oracle'] },
      state: held.state,
    });

    expect(held.seen()).toEqual([
      ONE('alpha', 'zion'),
      ONE('alpha', 'matrix'),
      ONE('bravo', 'oracle'),
    ]);
    expect(paths(result)).toEqual([
      `${FOLDER('alpha')}/matrix.json`,
      `${FOLDER('alpha')}/zion.json`,
      `${FOLDER('bravo')}/oracle.json`,
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('gives the files that the pull of every circle gives for the selected ones', async () => {
    const all = await pullCirclesOfTrustConfig({ state: tenant().state });

    const selected = await pullCirclesOfTrustConfig({
      select: { alpha: ['zion'] },
      state: tenant().state,
    });

    expect(selected.fileSet.files).toEqual(
      all.fileSet.files.filter(
        (one) => one.path === `${FOLDER('alpha')}/zion.json`
      )
    );
  });

  it('reads an id once however often it is named, and reads only the realm that was asked for', async () => {
    const held = tenant();

    await pullCirclesOfTrustConfig({
      realm: 'alpha',
      select: { alpha: ['zion', 'zion'], bravo: ['oracle'] },
      state: held.state,
    });

    expect(held.seen()).toEqual([ONE('alpha', 'zion')]);
  });

  it('reads nothing for the realm that was asked for and is not named', async () => {
    const held = tenant();

    const result = await pullCirclesOfTrustConfig({
      realm: 'alpha',
      select: { bravo: ['oracle'] },
      state: held.state,
    });

    expect(held.seen()).toEqual([]);
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
  });

  it.each([
    ['holds no realm', {}],
    ['holds realms with no id', { alpha: [], bravo: undefined }],
  ])('that %s reads no circle', async (_what, select) => {
    const held = tenant();

    const result = await pullCirclesOfTrustConfig({
      select: select as Record<string, string[]>,
      state: held.state,
    });

    expect(held.seen()).toEqual([]);
    expect(result).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [],
    });
  });

  it('that names an id that the realm lacks is an unreadable finding for that id, with the status, and the others are read', async () => {
    const held = routedTenant({
      ...routes(),
      [ONE('alpha', 'gone')]: { status: 404, data: { message: 'Not Found' } },
    });

    const result = await pullCirclesOfTrustConfig({
      select: { alpha: ['gone', 'zion'] },
      state: held.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/gone',
        message: 'it could not be read from the tenant (HTTP 404)',
      },
    ]);
    expect(paths(result)).toEqual([`${FOLDER('alpha')}/zion.json`]);
  });

  it('sends no request for an id that is not one name, and says so for each', async () => {
    const hostile = [
      '',
      '..',
      '.',
      'a/b',
      'a\\b',
      'a?b',
      'a%2fb',
      'a#b',
      ';x',
      '${x}',
      'a\u0007',
      'a\ud800',
    ];
    const held = tenant();

    const result = await pullCirclesOfTrustConfig({
      select: { alpha: [...hostile, 'zion'] },
      state: held.state,
    });

    expect(held.seen()).toEqual([ONE('alpha', 'zion')]);
    expect(result.findings).toHaveLength(hostile.length);
    expect(result.findings.every(({ kind }) => kind === 'refused')).toBe(true);
  });

  it('sends no request for a realm that is not a name, and reads the others', async () => {
    const held = tenant();

    const result = await pullCirclesOfTrustConfig({
      select: {
        '..': ['zion'],
        'a%2fb': ['zion'],
        alpha: ['zion'],
      },
      state: held.state,
    });

    expect(held.seen()).toEqual([ONE('alpha', 'zion')]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', '..'],
      ['refused', 'a%2fb'],
    ]);
  });

  it('leaves out the root realm of a Cloud deployment', async () => {
    const held = tenant();

    const result = await pullCirclesOfTrustConfig({
      select: { '/': ['zion'] },
      state: held.state,
    });

    expect(held.seen()).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('takes a realm named `__proto__` as a realm like any other', async () => {
    const held = tenant();

    const result = await pullCirclesOfTrustConfig({
      select: JSON.parse('{"__proto__": ["zion"]}') as Record<string, string[]>,
      state: held.state,
    });

    // the realm does not exist: the circle cannot be read, and nothing else is read
    expect(held.seen()).toEqual([ONE('__proto__', 'zion')]);
    expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
  });

  it('is copied once: what the caller changes while the tenant is asked changes nothing', async () => {
    const held = tenant();
    const list = ['zion'];
    const select = { alpha: list, bravo: ['oracle'] };
    held.state.setDebugHandler(() => {
      list.push('matrix');
      select.bravo = [];
    });

    await pullCirclesOfTrustConfig({ select, state: held.state });

    expect(held.seen()).toEqual([ONE('alpha', 'zion'), ONE('bravo', 'oracle')]);
  });
});

describe('a selection that is refused', () => {
  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  };
  const withGetter = () =>
    Object.defineProperty({}, 'alpha', {
      enumerable: true,
      get: () => {
        throw new Error(CALLER_SECRET);
      },
    });
  const listWithGetter = () => {
    const list = ['zion'];
    Object.defineProperty(list, 0, {
      enumerable: true,
      get: () => CALLER_SECRET,
    });
    return { alpha: list };
  };

  it.each<[string, () => unknown]>([
    ['is null', () => null],
    ['is a text', () => CALLER_SECRET],
    ['is a number', () => 7],
    ['is a list', () => ['zion']],
    ['holds a list that is a text', () => ({ alpha: 'zion' })],
    ['holds a list that is an object', () => ({ alpha: { 0: 'zion' } })],
    // eslint-disable-next-line no-sparse-arrays
    ['holds a list with a hole', () => ({ alpha: ['zion', , 'matrix'] })],
    ['holds a list with a hole at the start', () => ({ alpha: new Array(3) })],
    ['holds an entry that is no text', () => ({ alpha: ['zion', 7] })],
    ['holds a getter', withGetter],
    ['holds a list with a getter', listWithGetter],
    [
      'holds a getter that answers a list',
      () =>
        Object.defineProperty({}, 'alpha', {
          enumerable: true,
          get: () => ['zion'],
        }),
    ],
    ['is a revoked Proxy', revoked],
    ['holds a revoked Proxy as a list', () => ({ alpha: revoked() })],
    [
      'throws when it is asked for its keys',
      () =>
        new Proxy(
          {},
          {
            ownKeys: () => {
              throw new Error(CALLER_SECRET);
            },
          }
        ),
    ],
  ])(
    'is one refused finding with no request when it %s',
    async (_what, make) => {
      for (const realm of [undefined, 'alpha', '/']) {
        const held = tenant();

        const result = await pullCirclesOfTrustConfig({
          realm,
          select: make() as Record<string, string[]>,
          state: held.state,
        });

        expect(held.seen()).toEqual([]);
        expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
        expect(result.findings).toEqual([
          {
            kind: 'refused',
            message:
              'the selection is not an object that holds a list of ids for each realm',
          },
        ]);
        expect(everythingOf(new Error(JSON.stringify(result)))).not.toContain(
          CALLER_SECRET
        );
      }
    }
  );
});

describe('a name on Object.prototype', () => {
  const polluted = async <T>(
    name: string,
    value: unknown,
    run: () => Promise<T>
  ): Promise<T> => {
    (Object.prototype as unknown as Record<string, unknown>)[name] = value;
    try {
      return await run();
    } finally {
      Reflect.deleteProperty(Object.prototype, name);
    }
  };

  it.each([
    ['select', { alpha: ['zion'] }],
    ['alpha', ['zion']],
  ])(
    'named `%s` selects nothing: every circle of every realm is pulled',
    async (name, value) => {
      const clean = await pullCirclesOfTrustConfig({ state: tenant().state });

      const result = await polluted(name, value, () =>
        pullCirclesOfTrustConfig({ state: tenant().state })
      );

      expect(result).toEqual(clean);
    }
  );

  it('named `alpha` adds no id to a selection that holds no list for it', async () => {
    const held = tenant();

    await polluted('alpha', ['zion'], () =>
      pullCirclesOfTrustConfig({ select: {}, state: held.state })
    );

    expect(held.seen()).toEqual([]);
  });
});

describe('the facade', () => {
  it('passes the realm and the selection on, in that order', async () => {
    const held = tenant();

    const result = await facadeOf(
      held
    ).saml2.circlesOfTrust.pullCirclesOfTrustConfig('alpha', {
      alpha: ['zion'],
      bravo: ['oracle'],
    });

    expect(held.seen()).toEqual([ONE('alpha', 'zion')]);
    expect(paths(result)).toEqual([`${FOLDER('alpha')}/zion.json`]);
  });

  it('gives the same answer for a selection of `undefined` as for no selection', async () => {
    const without = await pullCirclesOfTrustConfig({ state: tenant().state });

    const given = await pullCirclesOfTrustConfig({
      select: undefined,
      state: tenant().state,
    });

    expect(given).toEqual(without);
    expect(without.fileSet.files).toHaveLength(3);
  });
});
