/**
 * Run tests
 *
 *        npm run test:only -- src/ops/PolicySetOps.policySetsSelect
 *
 * The selection of policy sets in `pullPolicySetsConfig` and `pushPolicySetsConfig` (`src/ops/PolicySetOps.ts`): the names of
 * the sets, for each realm. A pull reads each named set by its name and lists none, and owns no folder; a push reads the folders
 * of the named sets and no other, and of the resource types those that the sets and their policies use. A selection is read once
 * and only as plain values of its own, and one that is not an object of lists of texts is refused before anything is sent or read.
 *
 * Hermetic: made-up objects of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type Route,
} from '../test/utils/AgentFamilyKit';
import {
  countingReader,
  everythingOf,
  filesBelow,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { type PushOutcome } from './OpsTypes';
import policySetOps, {
  pullPolicySetsConfig,
  pushPolicySetsConfig,
} from './PolicySetOps';

const GOLDEN = fileURLToPath(
  new URL('../test/golden/authz-policies', import.meta.url)
);
type Entity = Record<string, unknown>;
const ENTITIES: Record<
  string,
  { policySets: Entity[]; policies: Entity[]; resourceTypes: Entity[] }
> = JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

const ZION_URL = '0f7b2a51-1c1e-4a5e-9a58-7a0a3f6a2b10';
const MATRIX_OAUTH = '4c2d9e77-6b0a-4f3c-8f1d-2a9b7c5e1d42';
const SECRET = 'zz-caller-secret-4711';

const LIST = (realm: string) =>
  `GET ${amRealm(realm)}/applications?_sortKeys=name&_queryFilter=name+eq+%22%5E(%3F!sunAMDelegationService%24).*%22`;
const SET = (realm: string, name: string) =>
  `GET ${amRealm(realm)}/applications/${name}`;
const POLICIES = (realm: string, name: string) =>
  `GET ${amRealm(realm)}/policies?_queryFilter=applicationName+eq+%22${encodeURIComponent(name)}%22`;
const TYPE = (realm: string, uuid: string) =>
  `GET ${amRealm(realm)}/resourcetypes/${uuid}`;

const AUTHORIZATION = (folder: string) => `realms/${folder}/authorization`;
const SET_FILE = (folder: string, name: string) =>
  `${AUTHORIZATION(folder)}/policy-sets/${name}/${name}.json`;
const TYPE_FILE = (folder: string, name: string) =>
  `${AUTHORIZATION(folder)}/resource-types/${name}.json`;

const json = (value: unknown): string => `${JSON.stringify(value)}\n`;

afterEach(restoreAdapter);

function goldenRoutes(): Record<string, Route> {
  const routes: Record<string, Route> = {
    [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
    [LIST('/')]: listAnswer(),
  };
  for (const [realm, read] of Object.entries(ENTITIES)) {
    routes[LIST(realm)] = listAnswer(...read.policySets);
    for (const set of read.policySets) {
      routes[SET(realm, set.name as string)] = { data: set };
      routes[POLICIES(realm, set.name as string)] = listAnswer(
        ...read.policies.filter((policy) => policy.applicationName === set.name)
      );
    }
    for (const type of read.resourceTypes) {
      routes[TYPE(realm, type.uuid as string)] = { data: type };
    }
  }
  return routes;
}

const emptyTenant = (routes: Record<string, Route> = {}) =>
  routedTenant({
    'GET *': { status: 404, data: { message: 'none' } },
    'PUT *': { data: {} },
    'POST *': { data: {} },
    ...routes,
  });

const revoked = (target: object): object => {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
};
const throwing = (): never => {
  throw new Error(SECRET);
};
const withAHole = (list: string[]): string[] => {
  const copy = [...list];
  delete copy[1];
  return copy;
};

/** The selections that are refused: each is not an object that holds a list of texts for each realm, as a plain value of its own. */
const REFUSED: [string, () => unknown][] = [
  ['null', () => null],
  ['a list', () => ['alpha']],
  ['a text', () => 'alpha'],
  ['a list for no realm but a text', () => ({ alpha: 'zion-policy-set' })],
  ['a realm with null', () => ({ alpha: null })],
  ['a realm with an object', () => ({ alpha: {} })],
  ['a name that is a number', () => ({ alpha: [1] })],
  ['a list with a hole', () => ({ alpha: withAHole(['a', 'b', 'c']) })],
  ['a list of one place without a value', () => ({ alpha: new Array(1) })],
  [
    'a realm that is a getter',
    () =>
      Object.defineProperty({}, 'alpha', { get: throwing, enumerable: true }),
  ],
  [
    'a name that is not enumerable',
    () => ({
      alpha: Object.defineProperty([], 0, { value: 'a', enumerable: false }),
    }),
  ],
  [
    'a name that is a getter',
    () => ({
      alpha: Object.defineProperty([], 0, { get: () => 'a', enumerable: true }),
    }),
  ],
  ['a revoked Proxy', () => revoked({})],
  ['a list that is a revoked Proxy', () => ({ alpha: revoked([]) })],
  [
    'a Proxy whose ownKeys trap throws',
    () => new Proxy({ alpha: [] }, { ownKeys: throwing }),
  ],
  [
    'a Proxy whose getOwnPropertyDescriptor trap throws',
    () => new Proxy({ alpha: ['a'] }, { getOwnPropertyDescriptor: throwing }),
  ],
];

describe('a selection that is refused', () => {
  it.each(REFUSED)(
    '%s is one finding of a pull and no request, and a push throws before anything is listed or read',
    async (_what, make) => {
      const select = make() as Record<string, string[]>;
      const tenant = routedTenant(goldenRoutes());
      const { reader, asked } = countingReader(goldenFiles());

      const result = await pullPolicySetsConfig({
        select,
        state: tenant.state,
      });
      const error = await pushPolicySetsConfig({
        reader,
        select,
        state: tenant.state,
      }).catch((caught: unknown) => caught);

      expect(result).toEqual({
        fileSet: { files: [], ownedFolders: [] },
        findings: [
          {
            kind: 'refused',
            message:
              'the selection is not an object that holds a list of policy set names for each realm',
          },
        ],
      });
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(
        'The selection is not an object that holds a list of policy set names for each realm.'
      );
      expect(everythingOf(error)).not.toContain(SECRET);
      expect(tenant.seen()).toEqual([]);
      expect(asked).toEqual({ read: [], listed: [] });
    }
  );
});

describe('a selection and Object.prototype', () => {
  const withPolluted = async <T>(
    members: Record<string, unknown>,
    work: () => Promise<T>
  ): Promise<T> => {
    const prototype = Object.prototype as unknown as Record<string, unknown>;
    Object.assign(prototype, members);
    try {
      return await work();
    } finally {
      for (const key of Object.keys(members)) delete prototype[key];
    }
  };

  it('counts only a select of the options themselves: one that the prototype holds is no selection', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await withPolluted(
      { select: { alpha: ['oauth2Scopes'] } },
      () => pullPolicySetsConfig({ state: tenant.state })
    );

    expect(tenant.seen()).toContain(LIST('bravo'));
    expect(result.fileSet.ownedFolders).toHaveLength(6);
  });

  it('reads only the realms that the selection holds itself', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await withPolluted({ alpha: ['oauth2Scopes'] }, () =>
      pullPolicySetsConfig({ select: {}, state: tenant.state })
    );

    expect(tenant.seen()).toEqual([]);
    expect(result.fileSet.files).toEqual([]);
  });

  it('does the same for a push', async () => {
    const tenant = emptyTenant();
    const { reader, asked } = countingReader(goldenFiles());

    const outcomes = await withPolluted({ alpha: ['oauth2Scopes'] }, () =>
      pushPolicySetsConfig({ reader, select: {}, state: tenant.state })
    );

    expect(outcomes).toEqual([]);
    expect(tenant.seen()).toEqual([]);
    expect(asked).toEqual({ read: [], listed: [] });
  });
});

describe('a pull with a selection', () => {
  it('reads each named set by its name, its policies and the types that they use, and lists neither the realms nor the sets', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullPolicySetsConfig({
      select: { bravo: ['matrix-policy-set'], alpha: ['zion-policy-set'] },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      SET('alpha', 'zion-policy-set'),
      POLICIES('alpha', 'zion-policy-set'),
      TYPE('alpha', ZION_URL),
      SET('bravo', 'matrix-policy-set'),
      POLICIES('bravo', 'matrix-policy-set'),
      TYPE('bravo', MATRIX_OAUTH),
    ]);
    expect(result.findings).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(result.fileSet.files.map(({ path }) => path)).toContain(
      SET_FILE('alpha', 'zion-policy-set')
    );
    expect(result.fileSet.files.map(({ path }) => path)).not.toContain(
      SET_FILE('alpha', 'oauth2Scopes')
    );
  });

  it('takes a name once', async () => {
    const tenant = routedTenant(goldenRoutes());

    await pullPolicySetsConfig({
      select: { alpha: ['oauth2Scopes', 'oauth2Scopes'] },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      SET('alpha', 'oauth2Scopes'),
      POLICIES('alpha', 'oauth2Scopes'),
    ]);
  });

  it('is a finding for a name that no set of the realm has and for one that is not a name, and sends no request for the latter', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [SET('alpha', 'gone')]: { status: 404, data: {} },
      [SET('alpha', 'OAuth2Scopes')]: { data: { name: 'oauth2Scopes' } },
    });

    const result = await pullPolicySetsConfig({
      select: { alpha: ['gone', 'a/b', 'OAuth2Scopes'] },
      state: tenant.state,
    });

    expect(result.findings.map(({ id, kind }) => [id, kind])).toEqual([
      ['alpha/policy-sets/OAuth2Scopes', 'unreadable'],
      ['alpha/policy-sets/a/b', 'refused'],
      ['alpha/policy-sets/gone', 'unreadable'],
    ]);
    expect(tenant.seen()).toEqual([
      SET('alpha', 'OAuth2Scopes'),
      SET('alpha', 'gone'),
    ]);
    expect(result.fileSet.files).toEqual([]);
  });

  it('reads nothing for a realm with no name, and nothing at all for an empty selection', async () => {
    const tenant = routedTenant(goldenRoutes());

    const empty = await pullPolicySetsConfig({
      select: {},
      state: tenant.state,
    });
    const none = await pullPolicySetsConfig({
      select: { alpha: [] },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(empty).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [],
    });
    expect(none).toEqual(empty);
  });

  it('reads the one realm that was asked for, with the names that the selection has for it and no other', async () => {
    const tenant = routedTenant(goldenRoutes());

    await pullPolicySetsConfig({
      realm: 'alpha',
      select: { alpha: ['oauth2Scopes'], bravo: ['matrix-policy-set'] },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      SET('alpha', 'oauth2Scopes'),
      POLICIES('alpha', 'oauth2Scopes'),
    ]);

    const other = routedTenant(goldenRoutes());
    await pullPolicySetsConfig({
      realm: 'bravo',
      select: { alpha: ['oauth2Scopes'] },
      state: other.state,
    });
    expect(other.seen()).toEqual([]);
  });

  it('is a finding and no request for a realm of the selection that is not a name', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullPolicySetsConfig({
      select: { '..': ['a'], __default__realm__: ['a'] },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.findings.map(({ id }) => id)).toEqual([
      '..',
      '__default__realm__',
    ]);
  });

  it('takes a realm that is a member of the selection with no list for no realm', async () => {
    const tenant = routedTenant(goldenRoutes());

    await pullPolicySetsConfig({
      select: {
        alpha: undefined as unknown as string[],
        bravo: ['matrix-policy-set'],
      },
      state: tenant.state,
    });

    expect(tenant.seen()[0]).toBe(SET('bravo', 'matrix-policy-set'));
  });
});

describe('the facade methods', () => {
  it('pass the realm and the selection on, for a pull and for a push', async () => {
    const pull = routedTenant(goldenRoutes());
    const result = await policySetOps(pull.state).pullPolicySetsConfig(
      'alpha',
      {
        alpha: ['oauth2Scopes'],
        bravo: ['matrix-policy-set'],
      }
    );
    expect(pull.seen()).toEqual([
      SET('alpha', 'oauth2Scopes'),
      POLICIES('alpha', 'oauth2Scopes'),
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);

    const push = emptyTenant();
    const outcomes = await policySetOps(push.state).pushPolicySetsConfig(
      readerOf(goldenFiles()),
      'alpha',
      { alpha: ['oauth2Scopes'] }
    );
    expect(outcomes.map(({ id }) => id)).toEqual([
      'alpha/policy-sets/oauth2Scopes',
    ]);
  });
});

describe('a push with a selection', () => {
  const listed = (asked: { listed: string[] }) => asked.listed.sort();
  const lines = (outcomes: PushOutcome[]) =>
    outcomes.map(({ id, error, skipped }) => [
      id,
      error
        ? error.originalErrors.map((e) => e.message).join() || error.message
        : (skipped ?? 'pushed'),
    ]);

  it('reads the folders of the selected sets only, and writes them, their policies and the types that they use and list', async () => {
    const tenant = emptyTenant();
    const { reader, asked } = countingReader(goldenFiles());

    const outcomes = await pushPolicySetsConfig({
      reader,
      select: { alpha: ['zion-policy-set'] },
      state: tenant.state,
    });

    expect(lines(outcomes)).toEqual([
      [`alpha/resource-types/${ZION_URL}`, 'pushed'],
      ['alpha/policy-sets/zion-policy-set', 'pushed'],
      ['alpha/policies/Zion Read', 'pushed'],
      ['alpha/policies/Zion Write', 'pushed'],
    ]);
    expect(asked.read.filter((path) => path.includes('oauth2Scopes'))).toEqual(
      []
    );
    expect(
      asked.listed.filter((path) => path.includes('oauth2Scopes'))
    ).toEqual([]);
    expect(
      asked.listed.filter((path) => path.startsWith('realms/bravo'))
    ).toEqual([]);
    expect(listed(asked)).not.toContain('realms');
    expect(
      tenant.seen().filter((line) => line.includes('oauth2Scopes'))
    ).toEqual([]);
  });

  it('pushes a resource type that a selected set lists and no selected policy uses, when the set has a file for it', async () => {
    const tenant = emptyTenant();

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf({
        ...goldenFiles(),
        [TYPE_FILE('alpha', 'Unused')]: json({
          uuid: '0f7b2a51-1c1e-4a5e-9a58-7a0a3f6a2b19',
          name: 'Unused',
        }),
        [TYPE_FILE('alpha', 'Other')]: json({ uuid: 'other', name: 'Other' }),
      }),
      select: { alpha: ['zion-policy-set'] },
      state: tenant.state,
    });

    expect(outcomes.map(({ id }) => id)).toContain(
      'alpha/resource-types/0f7b2a51-1c1e-4a5e-9a58-7a0a3f6a2b19'
    );
    expect(outcomes.map(({ id }) => id)).not.toContain(
      'alpha/resource-types/other'
    );
  });

  it('gives no other file of a resource type that the selected sets do not use an outcome', async () => {
    const outcomes = await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      select: { alpha: ['oauth2Scopes'] },
      state: emptyTenant().state,
    });

    // the set lists a type that only bravo has a file of, and has no policy: nothing but the set is pushed
    expect(outcomes.map(({ id }) => id)).toEqual([
      'alpha/policy-sets/oauth2Scopes',
    ]);
  });

  it('pushes the selected sets of every realm that it names, in the order of the folders of the realms', async () => {
    const outcomes = await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      select: { bravo: ['matrix-policy-set'], alpha: ['oauth2Scopes'] },
      state: emptyTenant().state,
    });

    expect(outcomes.map(({ id }) => id)).toEqual([
      'alpha/policy-sets/oauth2Scopes',
      `bravo/resource-types/${MATRIX_OAUTH}`,
      'bravo/policy-sets/matrix-policy-set',
      'bravo/policies/Matrix Read',
    ]);
  });

  it('is an error for a name that no file holds, and stops no other object', async () => {
    const outcomes = await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      select: { alpha: ['gone', 'zion-policy-set'] },
      state: emptyTenant().state,
    });

    expect(lines(outcomes)).toEqual([
      [
        'alpha/policy-sets/gone',
        'No file of the realm holds the policy set that was selected.',
      ],
      [`alpha/resource-types/${ZION_URL}`, 'pushed'],
      ['alpha/policy-sets/zion-policy-set', 'pushed'],
      ['alpha/policies/Zion Read', 'pushed'],
      ['alpha/policies/Zion Write', 'pushed'],
    ]);
  });

  it('is an error for each name of a realm that the file set has no folder for', async () => {
    const outcomes = await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      select: { gamma: ['a', 'b'] },
      state: emptyTenant().state,
    });

    expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
      ['gamma/policy-sets/a', true],
      ['gamma/policy-sets/b', true],
    ]);
  });

  it.each(['a/b', '..', '.', 'a?b', 'a%2Fb', 'x${y}', '', ';a'])(
    'is an error for the name %j, which no request is sent for and no path is made of',
    async (name) => {
      const tenant = emptyTenant();
      const { reader, asked } = countingReader(goldenFiles());

      const outcomes = await pushPolicySetsConfig({
        reader,
        select: { alpha: [name] },
        state: tenant.state,
      });

      expect(lines(outcomes)).toEqual([
        [
          `alpha/policy-sets/${name}`,
          'It is not the name of a policy set: a request is never sent for it.',
        ],
      ]);
      expect(tenant.seen()).toEqual([]);
      expect(asked.read.filter((path) => path.includes('policy-sets'))).toEqual(
        []
      );
    }
  );

  it('pushes a set whose name is shortened in its folder, under that name', async () => {
    const long = 'n'.repeat(300);
    const pulled = routedTenant({
      [LIST('alpha')]: listAnswer({ name: long }),
      [SET('alpha', long)]: { data: { name: long } },
      [POLICIES('alpha', long)]: listAnswer(),
    });
    const { fileSet } = await pullPolicySetsConfig({
      realm: 'alpha',
      state: pulled.state,
    });

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf(
        Object.fromEntries(
          fileSet.files.map(({ path, content }) => [path, content])
        )
      ),
      select: { alpha: [long] },
      state: emptyTenant().state,
    });

    expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
      [`alpha/policy-sets/${long}`, undefined],
    ]);
  });

  it('leaves a resource type file that cannot be used alone when every type that the policies use has a file', async () => {
    // a policy file that cannot be used names no type, so it needs none
    const policy = `${AUTHORIZATION('alpha')}/policy-sets/zion-policy-set/policies/x.json`;
    const outcomes = await pushPolicySetsConfig({
      reader: readerOf({
        ...goldenFiles(),
        [TYPE_FILE('alpha', 'broken')]: '{',
        [policy]: '{',
      }),
      select: { alpha: ['zion-policy-set'] },
      state: emptyTenant().state,
    });

    expect(lines(outcomes).slice(0, 2)).toEqual([
      [`alpha/resource-types/${ZION_URL}`, 'pushed'],
      [
        TYPE_FILE('alpha', 'broken'),
        'the file cannot be used, and every resource type that the selected policies use has a file that can, so this one is left alone',
      ],
    ]);
    expect(outcomes.filter(({ error }) => error).map(({ id }) => id)).toEqual([
      policy,
    ]);
  });

  it('keeps the error of a resource type file that cannot be used when a type that a policy uses has no file, and does not push the sets', async () => {
    const files = goldenFiles();
    delete files[TYPE_FILE('alpha', 'Zion URL')];

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf({ ...files, [TYPE_FILE('alpha', 'broken')]: '{' }),
      select: { alpha: ['zion-policy-set'] },
      state: emptyTenant().state,
    });

    expect(outcomes.map(({ id }) => id)).toEqual([
      TYPE_FILE('alpha', 'broken'),
      'alpha/policy-sets/zion-policy-set',
      'alpha/policies/Zion Read',
      'alpha/policies/Zion Write',
    ]);
    expect(outcomes.every(({ error }) => error)).toBe(true);
  });

  it('keeps the error of a second file of a resource type that the policies use', async () => {
    const outcomes = await pushPolicySetsConfig({
      reader: readerOf({
        ...goldenFiles(),
        [TYPE_FILE('alpha', 'zz copy')]: json({ uuid: ZION_URL, name: 'Copy' }),
      }),
      select: { alpha: ['zion-policy-set'] },
      state: emptyTenant().state,
    });

    expect(outcomes.filter(({ error }) => error).length).toBeGreaterThan(0);
    expect(outcomes.filter(({ skipped }) => skipped)).toEqual([]);
  });

  it('does not read a file of another set, however broken it is', async () => {
    const outcomes = await pushPolicySetsConfig({
      reader: readerOf({
        ...goldenFiles(),
        [`${AUTHORIZATION('alpha')}/policy-sets/oauth2Scopes/policies/x.json`]:
          '{',
      }),
      select: { alpha: ['zion-policy-set'] },
      state: emptyTenant().state,
    });

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
  });

  it('keeps the error of a broken file of a selected set, and does not write the policies of a realm whose set failed', async () => {
    const outcomes = await pushPolicySetsConfig({
      reader: readerOf({
        ...goldenFiles(),
        [SET_FILE('alpha', 'zion-policy-set')]: '{',
      }),
      select: { alpha: ['zion-policy-set'] },
      state: emptyTenant().state,
    });

    expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
      [`alpha/resource-types/${ZION_URL}`, false],
      [SET_FILE('alpha', 'zion-policy-set'), true],
      ['alpha/policies/Zion Read', true],
      ['alpha/policies/Zion Write', true],
    ]);
  });

  it('pushes the one realm that was asked for with the names that the selection has for it, and nothing for a realm without', async () => {
    const tenant = emptyTenant();
    const { reader, asked } = countingReader(goldenFiles());

    const outcomes = await pushPolicySetsConfig({
      reader,
      realm: 'bravo',
      select: { alpha: ['oauth2Scopes'] },
      state: tenant.state,
    });

    expect(outcomes).toEqual([]);
    expect(tenant.seen()).toEqual([]);
    expect(asked).toEqual({ read: [], listed: [] });
  });

  it('lists and reads nothing for a realm whose list of names is empty, and gives it no outcome', async () => {
    const tenant = emptyTenant();
    const { reader, asked } = countingReader(goldenFiles());

    const outcomes = await pushPolicySetsConfig({
      reader,
      select: { alpha: [], '..': [] },
      state: tenant.state,
    });

    expect(outcomes).toEqual([]);
    expect(tenant.seen()).toEqual([]);
    expect(asked).toEqual({ read: [], listed: [] });
  });

  it.each([
    ['`/` named first', { '/': ['a'], root: ['a'] }],
    ['`root` named first', { root: ['a'], '/': ['a'] }],
  ])(
    'reads and writes nothing for `/` and a realm named root, which have one folder, with %s',
    async (_how, select) => {
      const tenant = emptyTenant();
      const { reader, asked } = countingReader({
        [SET_FILE('root', 'a')]: json({ name: 'a' }),
      });

      const pulled = await pullPolicySetsConfig({
        select,
        state: tenant.state,
      });
      const outcomes = await pushPolicySetsConfig({
        reader,
        select,
        state: tenant.state,
      });

      expect(pulled.findings.map(({ id, kind }) => [id, kind])).toEqual([
        ['root', 'refused'],
        ['root', 'refused'],
      ]);
      expect(pulled.fileSet.files).toEqual([]);
      expect(outcomes.map(({ id, error }) => [id, error?.message])).toEqual([
        [
          'root',
          'Another of the realms has the same folder, or one that differs only in case, so nothing is read or written for any of them.',
        ],
        [
          'root',
          'Another of the realms has the same folder, or one that differs only in case, so nothing is read or written for any of them.',
        ],
      ]);
      expect(asked.read).toEqual([]);
      expect(tenant.seen()).toEqual([]);
    }
  );

  it('gives a realm of the selection that is not a name its own outcome, and pushes the others', async () => {
    const outcomes = await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      select: { 'a%b': ['x'], alpha: ['oauth2Scopes'] },
      state: emptyTenant().state,
    });

    expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
      ['a%b', true],
      ['alpha/policy-sets/oauth2Scopes', false],
    ]);
  });
});
