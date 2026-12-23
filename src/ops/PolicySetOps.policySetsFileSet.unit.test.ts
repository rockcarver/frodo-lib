/**
 * Run tests
 *
 *        npm run test:only -- src/ops/PolicySetOps.policySetsFileSet
 *
 * The authorization policies as a file set (`pullPolicySetsConfig`, `pushPolicySetsConfig`, `splitPolicySetsConfig` and
 * `mergePolicySetsConfig` in `src/ops/PolicySetOps.ts`): the policy sets of every realm, their policies and the resource types
 * that the policies use, `realms/<realm folder>/authorization/policy-sets/<set>/<set>.json`, `.../policies/<policy>.json` and
 * `.../authorization/resource-types/<name>.json`. The files are the files that the command line writes today, except that a
 * `${` of a text is escaped, as every file of a file set escapes it. The push writes the resource types, then the sets, then
 * the policies of each realm, each object with the function that imports one object of its sort.
 *
 * Hermetic: made-up objects of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no
 * recording. The golden folder is read, nothing is written.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frodo } from '../lib/FrodoLib';
import { resolveCapabilityMeta } from '../mcp/CapabilityMetadata';
import {
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type Route,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  chainOf,
  esvListRoutes,
  everythingOf,
  facadePaths,
  filesBelow,
  reachableTextOf,
  readerOf,
  restoreAdapter,
  SCOPE_WITH_ESV_READ,
} from '../test/utils/FileSetTestKit';
import { type FileSetReader } from '../utils/FileSetUtils';
import { ConfigTypeRegistry } from './ConfigTypeRegistry';
import { type PushOutcome } from './OpsTypes';
import {
  mergePolicySetsConfig,
  policySetsConfigType,
  pullPolicySetsConfig,
  pushPolicySetsConfig,
  splitPolicySetsConfig,
} from './PolicySetOps';

const GOLDEN = fileURLToPath(
  new URL('../test/golden/authz-policies', import.meta.url)
);

type Entity = Record<string, unknown>;
type Read = {
  policySets: Entity[];
  policies: Entity[];
  resourceTypes: Entity[];
};

const ENTITIES: Record<string, Read> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);

const ZION_URL = '0f7b2a51-1c1e-4a5e-9a58-7a0a3f6a2b10';
const MATRIX_OAUTH = '4c2d9e77-6b0a-4f3c-8f1d-2a9b7c5e1d42';

const SETS = (realm: string) =>
  `${amRealm(realm)}/applications?_sortKeys=name&_queryFilter=name+eq+%22%5E(%3F!sunAMDelegationService%24).*%22`;
const LIST = (realm: string) => `GET ${SETS(realm)}`;
const SET = (realm: string, name: string) =>
  `${amRealm(realm)}/applications/${name}`;
const POLICIES = (realm: string, name: string) =>
  `GET ${amRealm(realm)}/policies?_queryFilter=applicationName+eq+%22${encodeURIComponent(name)}%22`;
const TYPE = (realm: string, uuid: string) =>
  `${amRealm(realm)}/resourcetypes/${uuid}`;
const POLICY = (realm: string, name: string) =>
  `${amRealm(realm)}/policies/${name}`;
const CREATE_SET = (realm: string) =>
  `POST ${amRealm(realm)}/applications/?_action=create`;
const CREATE_TYPE = (realm: string) =>
  `POST ${amRealm(realm)}/resourcetypes?_action=create`;

const AUTHORIZATION = (folder: string) => `realms/${folder}/authorization`;
const SET_FILE = (folder: string, name: string) =>
  `${AUTHORIZATION(folder)}/policy-sets/${name}/${name}.json`;
const POLICY_FILE = (folder: string, set: string, name: string) =>
  `${AUTHORIZATION(folder)}/policy-sets/${set}/policies/${name}.json`;
const TYPE_FILE = (folder: string, name: string) =>
  `${AUTHORIZATION(folder)}/resource-types/${name}.json`;

const json = (value: unknown): string => `${JSON.stringify(value)}\n`;

afterEach(restoreAdapter);

/** The golden files as a push reads them. */
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

/** The entities of the golden folder as the split takes them, realm by realm. */
const readOfEntities = (entities: Record<string, Read> = ENTITIES) =>
  Object.entries(entities).map(([realm, read]) => ({ realm, ...read }));

/** The routes of a tenant that answers with the golden entities; the root realm has no policy set. */
function goldenRoutes(
  entities: Record<string, Read> = ENTITIES
): Record<string, Route> {
  const routes: Record<string, Route> = {
    [REALMS_ROUTE]: realmsAnswer('/', ...Object.keys(entities)),
    [LIST('/')]: listAnswer(),
  };
  for (const [realm, read] of Object.entries(entities)) {
    routes[LIST(realm)] = listAnswer(...read.policySets);
    for (const set of read.policySets) {
      const name = set.name as string;
      routes[`GET ${SET(realm, name)}`] = { data: set };
      routes[POLICIES(realm, name)] = listAnswer(
        ...read.policies.filter((policy) => policy.applicationName === name)
      );
    }
    for (const type of read.resourceTypes) {
      routes[`GET ${TYPE(realm, type.uuid as string)}`] = { data: type };
    }
  }
  return routes;
}

const paths = (result: { fileSet: { files: { path: string }[] } }) =>
  result.fileSet.files.map(({ path }) => path);

const contentOf = (
  result: { fileSet: { files: { path: string; content: string }[] } },
  path: string
) =>
  JSON.parse(
    result.fileSet.files.find((file) => file.path === path)?.content as string
  );

const messages = (outcomes: PushOutcome[]) =>
  outcomes.map(({ id, error, skipped }) => [
    id,
    error
      ? `error: ${error.originalErrors.map((e) => e.message).join(' / ')}`
      : (skipped ?? 'pushed'),
  ]);

describe('the authorization policies in the registry and on the facade', () => {
  it('are one type, on the facade with a pull and a push, and split and merge are not on it', () => {
    expect(
      ConfigTypeRegistry.filter(({ key }) => key === 'authz-policies')
    ).toEqual([policySetsConfigType]);
    const facade = facadePaths(frodo);
    expect(facade).toContain('authz.policySet.pullPolicySetsConfig');
    expect(facade).toContain('authz.policySet.pushPolicySetsConfig');
    expect(facade.filter((path) => /PolicySetsConfig$/.test(path))).toEqual([
      'authz.policySet.pullPolicySetsConfig',
      'authz.policySet.pushPolicySetsConfig',
    ]);
  });

  it('are not offered to the MCP server', () => {
    for (const path of [
      'authz.policySet.pullPolicySetsConfig',
      'authz.policySet.pushPolicySetsConfig',
    ]) {
      expect(resolveCapabilityMeta(path)).toMatchObject({ excluded: true });
    }
  });
});

describe('splitPolicySetsConfig', () => {
  it('gives the golden files, byte for byte, with the two folders of each realm owned and nothing to report', () => {
    const result = splitPolicySetsConfig({ realms: readOfEntities() });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('gives the same files whatever order the tenant answered in, and does not change what it was given', () => {
    const before = JSON.stringify(ENTITIES);
    const reversed = readOfEntities().map((read) => ({
      ...read,
      policySets: [...read.policySets].reverse(),
      policies: [...read.policies].reverse(),
      resourceTypes: [...read.resourceTypes].reverse(),
    }));

    const result = splitPolicySetsConfig({ realms: reversed });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(JSON.stringify(ENTITIES)).toBe(before);
  });

  it('writes a resource type that two policies use once, keeps _rev and the modified properties, and gives a set and a type their _id', () => {
    const result = splitPolicySetsConfig({ realms: readOfEntities() });

    expect(
      paths(result).filter(
        (path) =>
          path.includes('realms/alpha') && path.includes('resource-types')
      )
    ).toEqual([TYPE_FILE('alpha', 'Zion URL')]);
    expect(
      contentOf(result, SET_FILE('alpha', 'zion-policy-set'))
    ).toMatchObject({
      _id: 'zion-policy-set',
      lastModifiedBy: 'id=sample,ou=user,ou=am-config',
      creationDate: 1767225600000,
    });
    expect(contentOf(result, TYPE_FILE('alpha', 'Zion URL'))).toMatchObject({
      _id: ZION_URL,
      uuid: ZION_URL,
    });
    expect(
      contentOf(result, POLICY_FILE('alpha', 'zion-policy-set', 'Zion Read'))
    ).toMatchObject({ _id: 'Zion Read', _rev: '1767312000000' });
  });

  const base = (): Read & { realm: string } => ({
    realm: 'alpha',
    ...(JSON.parse(JSON.stringify(ENTITIES.alpha)) as Read),
  });
  const splitOf = (change: (read: Read) => void) => {
    const read = base();
    change(read);
    return splitPolicySetsConfig({ realms: [read] });
  };
  const findingIds = (result: { findings: { id?: string }[] }) =>
    result.findings.map(({ id }) => id);

  it('keeps the name of the first of two types that have one file name, and owns no folder then', () => {
    const result = splitOf((read) => {
      read.resourceTypes.push({
        ...read.resourceTypes[0],
        uuid: 'zzzz',
        name: 'ZION url',
      });
      read.policies.push({
        ...read.policies[0],
        _id: 'Zion Other',
        name: 'Zion Other',
        resourceTypeUuid: 'zzzz',
      });
    });

    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'alpha/resource-types/zzzz',
        firstId: `alpha/resource-types/${ZION_URL}`,
        message: 'its file is the file of another object',
      },
    ]);
    expect(paths(result).filter((p) => p.includes('resource-types'))).toEqual([
      TYPE_FILE('alpha', 'Zion URL'),
    ]);
    // a policy that uses the type is written: the type is there on the tenant
    expect(paths(result)).toContain(
      POLICY_FILE('alpha', 'zion-policy-set', 'Zion Other')
    );
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it.each([
    [
      'two sets that differ in case only',
      'policySets',
      1,
      'oauth2scopes',
      'policy-sets/oauth2Scopes',
      'policy-sets/oauth2scopes',
    ],
    [
      'two policies that differ in case only',
      'policies',
      0,
      'zion write',
      'policies/Zion Write',
      'policies/zion write',
    ],
  ])(
    'keeps the first of %s in the order of their names',
    (_what, member, place, other, kept, dropped) => {
      const result = splitOf((read) => {
        const list = read[member as keyof Read];
        list.push({ ...list[place], _id: other, name: other });
      });

      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: `alpha/${dropped}`,
          firstId: `alpha/${kept}`,
          message: 'its file is the file of another object',
        },
      ]);
    }
  );

  it('gives an object that the answer holds twice one file, and reports the second', () => {
    const result = splitOf((read) => {
      read.policies.push({ ...read.policies[0] });
    });

    expect(findingIds(result)).toEqual(['alpha/policies/Zion Write']);
    expect(result.findings[0].kind).toBe('collision');
  });

  it('writes one file for a resource type whose uuid the answer holds twice, under other names too', () => {
    const result = splitOf((read) => {
      read.resourceTypes.push({
        ...read.resourceTypes[0],
        name: 'Zion URL again',
      });
    });

    expect(result.findings).toEqual([
      expect.objectContaining({
        kind: 'collision',
        id: `alpha/resource-types/${ZION_URL}`,
        firstId: `alpha/resource-types/${ZION_URL}`,
      }),
    ]);
    expect(paths(result).filter((p) => p.includes('resource-types'))).toEqual([
      TYPE_FILE('alpha', 'Zion URL'),
    ]);
  });

  it('writes no policy whose set is not in the file set, and none whose resource type was not read', () => {
    const result = splitOf((read) => {
      read.policies.push(
        {
          name: 'Elsewhere',
          applicationName: 'nowhere',
          resourceTypeUuid: ZION_URL,
        },
        {
          name: 'Unknown type',
          applicationName: 'zion-policy-set',
          resourceTypeUuid: 'gone',
        },
        { name: 'No type', applicationName: 'zion-policy-set' },
        {
          name: 'Odd type',
          applicationName: 'zion-policy-set',
          resourceTypeUuid: 'a/b',
        }
      );
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/policies/Elsewhere',
        message: 'its policy set is not in the file set',
      },
      {
        kind: 'refused',
        id: 'alpha/policies/No type',
        message: 'it names no resource type that can be read',
      },
      {
        kind: 'refused',
        id: 'alpha/policies/Odd type',
        message: 'it names no resource type that can be read',
      },
      {
        kind: 'unreadable',
        id: 'alpha/policies/Unknown type',
        message: 'its resource type could not be read from the tenant',
      },
    ]);
    // the other policies are written
    expect(paths(result)).toContain(
      POLICY_FILE('alpha', 'zion-policy-set', 'Zion Read')
    );
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('adds the status of the answer for a type that the tenant could not give', () => {
    const result = splitPolicySetsConfig({
      realms: [
        {
          ...base(),
          resourceTypes: [],
          unreadTypes: new Map([[ZION_URL, ' (HTTP 404)']]),
        },
      ],
    });

    expect(result.findings.map(({ message }) => message)).toEqual([
      'its resource type could not be read from the tenant (HTTP 404)',
      'its resource type could not be read from the tenant (HTTP 404)',
    ]);
  });

  it.each([
    ['a slash', 'a/b'],
    ['a backslash', 'a\\b'],
    ['two dots', '..'],
    ['one dot', '.'],
    ['a question mark', 'a?b'],
    ['a number sign', 'a#b'],
    ['a percent sign', 'a%2Fb'],
    ['a leading semicolon', ';x'],
    ['a placeholder opener', 'a${b}'],
    ['a control character', 'a\u0001b'],
    ['a blank at the end', 'a '],
    ['a lone surrogate', 'a\ud800'],
  ])(
    'refuses a set, a policy and a type whose id holds %s, and writes nothing for it',
    (_what, id) => {
      const result = splitOf((read) => {
        read.policySets.push({ ...read.policySets[0], name: id });
        read.policies.push({ ...read.policies[0], name: id });
        read.resourceTypes.push({
          ...read.resourceTypes[0],
          uuid: id,
          name: 'Other',
        });
      });

      expect(result.findings.map(({ kind }) => kind)).toEqual([
        'refused',
        'refused',
        'refused',
      ]);
      expect(paths(result)).toHaveLength(5);
    }
  );

  it('never puts the id of an object into the message of its finding', () => {
    const result = splitOf((read) => {
      read.policies.push({ ...read.policies[0], name: 'zq-marker/b' });
    });

    expect(result.findings.map(({ message }) => message).join()).not.toContain(
      'zq-marker'
    );
  });

  it('writes names that a file cannot hold as they are in their encoded or shortened form', () => {
    const long = 'n'.repeat(300);
    const result = splitOf((read) => {
      read.policies.push(
        { ...read.policies[0], _id: 'C:x', name: 'C:x' },
        { ...read.policies[0], _id: long, name: long }
      );
    });

    expect(result.findings).toEqual([]);
    const folder = `${AUTHORIZATION('alpha')}/policy-sets/zion-policy-set/policies`;
    expect(paths(result)).toContain(`${folder}/C%3Ax.json`);
    expect(
      paths(result).filter((path) => path.startsWith(`${folder}/nnn`))
    ).toEqual([expect.stringMatching(/\/n+~[0-9a-f]{8}\.json$/)]);
    for (const path of paths(result)) {
      expect(
        Buffer.byteLength(path.split('/').pop() as string)
      ).toBeLessThanOrEqual(255);
    }
  });

  it.each(['undefined', 'null', '__proto__', 'constructor', 'toString'])(
    'writes a policy whose name is %s like any other',
    (name) => {
      const result = splitOf((read) => {
        read.policies.push({ ...read.policies[0], _id: name, name });
      });

      expect(result.findings).toEqual([]);
      expect(paths(result)).toContain(
        POLICY_FILE('alpha', 'zion-policy-set', name)
      );
    }
  );

  it('reads the names, ids and references of an object only when the object holds them itself', () => {
    const prototype = Object.prototype as unknown as Record<string, unknown>;
    prototype.name = 'Polluted';
    prototype.uuid = 'polluted';
    prototype.applicationName = 'zion-policy-set';
    prototype.resourceTypeUuid = ZION_URL;
    let result: ReturnType<typeof splitPolicySetsConfig>;
    try {
      result = splitPolicySetsConfig({
        realms: [
          {
            realm: 'alpha',
            policySets: [
              { applicationType: 'sample' },
              ENTITIES.alpha.policySets[0],
            ],
            policies: [
              { active: true },
              { name: 'No set' },
              { name: 'No type', applicationName: 'zion-policy-set' },
            ],
            resourceTypes: [{ actions: {} }, ENTITIES.alpha.resourceTypes[0]],
          },
        ],
      });
    } finally {
      delete prototype.name;
      delete prototype.uuid;
      delete prototype.applicationName;
      delete prototype.resourceTypeUuid;
    }

    expect(paths(result)).toEqual([
      SET_FILE('alpha', 'zion-policy-set'),
      TYPE_FILE('alpha', 'Zion URL'),
    ]);
    expect(result.findings.map(({ id, message }) => [id, message])).toEqual([
      [
        undefined,
        'an entry of the policies holds no name that is a text (in the realm alpha)',
      ],
      [
        undefined,
        'an entry of the policy sets holds no name that is a text (in the realm alpha)',
      ],
      [
        undefined,
        'an entry of the resource types holds no uuid that is a text (in the realm alpha)',
      ],
      ['alpha/policies/No set', 'its policy set is not in the file set'],
      ['alpha/policies/No type', 'it names no resource type that can be read'],
    ]);
  });

  const revoked = (target: object): object => {
    const { proxy, revoke } = Proxy.revocable(target, {});
    revoke();
    return proxy;
  };
  const getter = (member: string) =>
    Object.defineProperty({}, member, {
      get: () => {
        throw new Error('zz-caller-secret-4711');
      },
      enumerable: true,
    });

  it.each([
    ['null', () => null],
    ['a number', () => 5],
    ['a text', () => 'text'],
    ['a list', () => []],
    ['a revoked Proxy', () => revoked({})],
    ['a revoked Proxy of a list', () => revoked([])],
    ['an object whose name is a getter', () => getter('name')],
    ['an object whose uuid is a getter', () => getter('uuid')],
  ])(
    'reports an entry that is %s in each of the three lists, and writes the others',
    (_what, entry) => {
      const result = splitOf((read) => {
        read.policySets.push(entry() as Entity);
        read.policies.push(entry() as Entity);
        read.resourceTypes.push(entry() as Entity);
      });

      expect(result.findings).toHaveLength(3);
      expect(result.findings.every(({ kind }) => kind === 'unreadable')).toBe(
        true
      );
      expect(paths(result)).toHaveLength(5);
      expect(everythingOf(result.findings)).not.toContain('zz-caller');
    }
  );

  it('refuses an object that cannot be written to a file', () => {
    const result = splitOf((read) => {
      read.policies.push({
        ...read.policies[0],
        _id: 'Big',
        name: 'Big',
        count: BigInt(1),
      });
    });

    expect(result.findings).toEqual([
      {
        kind: 'refused',
        id: 'alpha/policies/Big',
        message: 'it cannot be written to a file',
      },
    ]);
  });

  it('reports a list with a place that holds nothing, and does not walk a list that claims billions of places', () => {
    const sparse = [ENTITIES.alpha.policies[0]];
    sparse.length = 2 ** 32 - 1;

    const result = splitPolicySetsConfig({
      realms: [{ ...base(), policies: sparse }],
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        message:
          'an entry of the policies holds no name that is a text (in the realm alpha)',
      },
    ]);
    expect(paths(result)).toContain(
      POLICY_FILE('alpha', 'zion-policy-set', 'Zion Write')
    );
  });

  it('takes a list that is no list for one entry that cannot be read', () => {
    const result = splitPolicySetsConfig({
      realms: [{ ...base(), resourceTypes: 'none' as unknown as Entity[] }],
    });

    expect(result.findings[0]).toEqual({
      kind: 'unreadable',
      message:
        'an entry of the resource types holds no uuid that is a text (in the realm alpha)',
    });
  });

  it.each(['..', 'a?b', 'a%2fb', ';x', '${x}', '__default__realm__', ''])(
    'writes nothing for a realm that is named %j',
    (realm) => {
      const result = splitPolicySetsConfig({
        realms: [{ ...base(), realm }],
      });

      expect(paths(result)).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id: realm,
          message:
            'it is not the name of a realm: a request is never sent for it',
        },
      ]);
    }
  );

  it('writes the second of two realms that are one folder on a file system that ignores case as a collision', () => {
    const result = splitPolicySetsConfig({
      realms: [base(), { ...base(), realm: 'Alpha' }],
    });

    expect(result.findings).toEqual([
      expect.objectContaining({
        kind: 'collision',
        id: 'Alpha',
        firstId: 'alpha',
      }),
    ]);
    expect(
      paths(result).every((path) => path.startsWith('realms/alpha/'))
    ).toBe(true);
  });

  it('escapes a ${ of a text, so that a push reads it as text', () => {
    const result = splitPolicySetsConfig({ realms: readOfEntities() });

    expect(
      result.fileSet.files.find(
        ({ path }) => path === SET_FILE('alpha', 'zion-policy-set')
      )?.content
    ).toContain('not a placeholder: \\\\${oracle}');
  });
});

describe('mergePolicySetsConfig', () => {
  it('gives the objects of the golden files, without what the tenant keeps for them, and a policy with its name as _id', async () => {
    const tenant = routedTenant({});
    const files = await mergePolicySetsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(files.map(({ realm }) => realm)).toEqual(['alpha', 'bravo']);
    const [alpha] = files;
    const objects = (reads: { object?: Entity }[]) =>
      reads.map(({ object }) => object);
    expect(alpha.resourceTypes.map(({ id }) => id)).toEqual([ZION_URL]);
    expect(Object.keys(objects(alpha.resourceTypes)[0] as Entity)).not.toEqual(
      expect.arrayContaining(['_id', 'createdBy'])
    );
    expect(objects(alpha.resourceTypes)[0]).toMatchObject({ uuid: ZION_URL });
    expect(alpha.policySets.map(({ id }) => id)).toEqual([
      'oauth2Scopes',
      'zion-policy-set',
    ]);
    for (const set of objects(alpha.policySets)) {
      for (const member of [
        '_id',
        '_rev',
        'createdBy',
        'creationDate',
        'lastModifiedBy',
        'lastModifiedDate',
      ]) {
        expect(Object.hasOwn(set as Entity, member)).toBe(false);
      }
    }
    expect(alpha.policies.map(({ id }) => id)).toEqual([
      'Zion Read',
      'Zion Write',
    ]);
    expect(objects(alpha.policies)[0]).toMatchObject({
      _id: 'Zion Read',
      name: 'Zion Read',
      applicationName: 'zion-policy-set',
      // the escaped ${ is text again
      description: 'Read ${oracle}',
    });
    expect(Object.hasOwn(objects(alpha.policies)[0] as Entity, '_rev')).toBe(
      false
    );
    expect(tenant.seen()).toEqual([]);
  });

  const set = (name: string, more: Entity = {}) => json({ name, ...more });
  const pol = (name: string, application: string, more: Entity = {}) =>
    json({
      name,
      applicationName: application,
      resourceTypeUuid: 'u',
      ...more,
    });
  const type = (uuid: string, more: Entity = {}) => json({ uuid, ...more });

  const mergeOf = async (files: Record<string, string>) =>
    (
      await mergePolicySetsConfig({
        reader: readerOf(files),
        state: routedTenant({}).state,
      })
    )[0];
  const problems = (reads: { error?: Error; path: string }[]) =>
    reads
      .filter(({ error }) => error)
      .map(({ path, error }) => [path, error?.message]);

  it('refuses a set file that holds the name of another folder, and keeps the policies of the folder', async () => {
    const files = await mergeOf({
      [SET_FILE('alpha', 'zion')]: set('matrix'),
      [POLICY_FILE('alpha', 'zion', 'a')]: pol('a', 'zion'),
    });

    expect(problems(files.policySets)).toEqual([
      [
        SET_FILE('alpha', 'zion'),
        `The file ${SET_FILE('alpha', 'zion')} holds the name of another folder than the one that it lies in.`,
      ],
    ]);
    expect(files.policies.map(({ id }) => id)).toEqual(['a']);
  });

  it('refuses a folder of a set that has no file of the set, as a file that does not exist', async () => {
    const files = await mergeOf({
      [POLICY_FILE('alpha', 'zion', 'a')]: pol('a', 'zion'),
    });

    expect(problems(files.policySets)).toEqual([
      [
        SET_FILE('alpha', 'zion'),
        `The file ${SET_FILE('alpha', 'zion')} does not exist.`,
      ],
    ]);
  });

  it.each([
    ['another set', 'matrix'],
    ['no set', undefined],
  ])(
    'refuses a policy that names %s in applicationName',
    async (_what, application) => {
      const files = await mergeOf({
        [SET_FILE('alpha', 'zion')]: set('zion'),
        [POLICY_FILE('alpha', 'zion', 'a')]: json({
          name: 'a',
          applicationName: application,
        }),
      });

      expect(files.policies).toEqual([
        expect.objectContaining({ id: POLICY_FILE('alpha', 'zion', 'a') }),
      ]);
      expect(files.policies[0].error?.message).toBe(
        `The file ${POLICY_FILE('alpha', 'zion', 'a')} does not name the policy set of its folder in applicationName.`
      );
    }
  );

  it.each([
    ['no name', json({ x: 1 }), 'holds no name that is a text'],
    ['an empty name', json({ name: '' }), 'holds no name that is a text'],
    [
      'a name that is a number',
      json({ name: 5 }),
      'holds no name that is a text',
    ],
    [
      'a name with a slash',
      json({ name: '../x' }),
      'holds a name that is not one name',
    ],
    ['a list', json([1]), 'does not hold a JSON object'],
    ['a text', '"a"\n', 'does not hold a JSON object'],
  ])('refuses a set file that holds %s', async (_what, content, why) => {
    const path = SET_FILE('alpha', 'zion');
    const files = await mergeOf({ [path]: content });

    expect(problems(files.policySets)).toEqual([
      [path, `The file ${path} ${why}.`],
    ]);
  });

  it('refuses a file that is not JSON, and one that is JSON only after its placeholders are filled', async () => {
    const tenant = routedTenant({});
    tenant.state.setEnv('WHOLE', '{"name":"zion"}');
    const [files] = await mergePolicySetsConfig({
      reader: readerOf({
        [SET_FILE('alpha', 'zion')]: '${WHOLE}',
        [SET_FILE('alpha', 'matrix')]: '{"name":',
      }),
      state: tenant.state,
    });

    expect(problems(files.policySets).map(([, message]) => message)).toEqual([
      expect.stringMatching(/^Error parsing JSON from /),
      `The file ${SET_FILE('alpha', 'zion')} is not JSON until its placeholders are filled, so its name cannot be checked.`,
    ]);
  });

  it.each([
    ['a name that a placeholder writes', '{"name":"${N}"}', 'zion'],
    [
      'a second name that a filled value writes',
      '{"name":"zion","d":"${N}"}',
      '","name":"matrix',
    ],
  ])('refuses %s', async (_what, content, value) => {
    const tenant = routedTenant({});
    tenant.state.setEnv('N', value);
    const path = SET_FILE('alpha', 'zion');
    const [files] = await mergePolicySetsConfig({
      reader: readerOf({ [path]: content }),
      state: tenant.state,
    });

    expect(files.policySets[0].object).toBeUndefined();
    expect(files.policySets[0].error?.message).toBe(
      `The file ${path} holds a name that its placeholders write or change, which a name never does.`
    );
  });

  it('refuses a uuid of a type that a placeholder writes', async () => {
    const tenant = routedTenant({});
    tenant.state.setEnv('N', 'abc');
    const path = TYPE_FILE('alpha', 't');
    const [files] = await mergePolicySetsConfig({
      reader: readerOf({ [path]: '{"uuid":"${N}"}' }),
      state: tenant.state,
    });

    expect(files.resourceTypes[0].error?.message).toContain(
      'holds a uuid that its placeholders write'
    );
  });

  /** A reader over files whose paths differ in case only, which the memory reader of the library does not take. */
  const caseSensitiveReader = (
    files: Record<string, string>
  ): FileSetReader => ({
    async listDirectory(folder) {
      const children = new Map<string, boolean>();
      for (const path of Object.keys(files)) {
        if (!path.startsWith(`${folder}/`)) continue;
        const [name, ...rest] = path.slice(folder.length + 1).split('/');
        children.set(name, rest.length > 0);
      }
      return children.size === 0
        ? undefined
        : [...children].map(([name, isDirectory]) => ({ name, isDirectory }));
    },
    async readFile(path) {
      return Object.hasOwn(files, path) ? files[path] : undefined;
    },
  });

  it('refuses the later of two files with one id, also when they differ in case, for the three sorts', async () => {
    const [files] = await mergePolicySetsConfig({
      state: routedTenant({}).state,
      reader: caseSensitiveReader({
        [TYPE_FILE('alpha', 'a')]: type('u'),
        [TYPE_FILE('alpha', 'b')]: type('U'),
        [SET_FILE('alpha', 'Zion')]: set('Zion'),
        [SET_FILE('alpha', 'zion')]: set('zion'),
        [POLICY_FILE('alpha', 'Zion', 'x')]: pol('p', 'Zion'),
        [POLICY_FILE('alpha', 'zion', 'y')]: pol('p', 'zion'),
      }),
    });

    for (const reads of [
      files.resourceTypes,
      files.policySets,
      files.policies,
    ]) {
      expect(reads.map(({ error }) => Boolean(error))).toEqual([false, true]);
    }
    expect(files.policies[1].error?.message).toBe(
      `The file ${POLICY_FILE('alpha', 'zion', 'y')} holds the same name as the file ${POLICY_FILE('alpha', 'Zion', 'x')}, or one that differs from it only in case, which the server takes for one object: it is not pushed.`
    );
  });

  it('never reads the name of a file as an id, and reads .json files only', async () => {
    const files = await mergeOf({
      [TYPE_FILE('alpha', 'renamed by hand')]: type('u'),
      [`${AUTHORIZATION('alpha')}/resource-types/readme.txt`]: 'x',
      [SET_FILE('alpha', 'zion')]: set('zion'),
      [POLICY_FILE('alpha', 'zion', 'renamed by hand')]: pol('real', 'zion'),
      [`${AUTHORIZATION('alpha')}/policy-sets/zion/notes.json`]: 'x',
      [`${AUTHORIZATION('alpha')}/policy-sets/loose.json`]: 'x',
    });

    expect(files.resourceTypes.map(({ id }) => id)).toEqual(['u']);
    expect(files.policySets.map(({ id }) => id)).toEqual(['zion']);
    expect(files.policies.map(({ id }) => id)).toEqual(['real']);
    expect(files.policySets[0].error).toBeUndefined();
  });

  it('visits the realms in the order of their folders, root last, and no realm for a folder whose name is not one', async () => {
    const files = await mergePolicySetsConfig({
      reader: readerOf({
        [SET_FILE('root', 'a')]: set('a'),
        [SET_FILE('alpha', 'a')]: set('a'),
        [SET_FILE('bravo', 'a')]: set('a'),
        [SET_FILE('a%b', 'a')]: set('a'),
      }),
      state: routedTenant({}).state,
    });

    expect(files.map(({ realm }) => realm)).toEqual([
      'a%b',
      'alpha',
      'bravo',
      '/',
    ]);
    expect(files[0].error?.message).toBe(
      'It is not the name of a realm: a request is never sent for it.'
    );
    expect(files[0].policySets).toEqual([]);
  });

  it('reads one realm only when one is asked for', async () => {
    const files = await mergePolicySetsConfig({
      reader: readerOf({
        [SET_FILE('root', 'a')]: set('a'),
        [SET_FILE('alpha', 'b')]: set('b'),
      }),
      realm: '/',
      state: routedTenant({}).state,
    });

    expect(files.map(({ realm }) => realm)).toEqual(['/']);
    expect(files[0].policySets.map(({ id }) => id)).toEqual(['a']);
  });

  /** A reader that lists what it is told to, and whose reads and listings can fail with an error that holds a request. */
  function oddReader({
    names = {},
    fail = '',
  }: {
    names?: Record<string, { name: string; isDirectory: boolean }[]>;
    fail?: string;
  }): FileSetReader {
    const inner = readerOf({ [SET_FILE('alpha', 'zion')]: set('zion') });
    const failing = () =>
      Object.assign(new Error('down'), {
        config: { headers: { Authorization: 'Bearer zz-reader-secret' } },
      });
    return {
      async listDirectory(path) {
        if (path === fail) throw failing();
        return names[path] ?? inner.listDirectory(path);
      },
      readFile: (path) => inner.readFile(path),
    };
  }

  it.each([
    [
      'the resource types',
      `${AUTHORIZATION('alpha')}/resource-types`,
      'resourceTypes',
    ],
    ['the sets', `${AUTHORIZATION('alpha')}/policy-sets`, 'policySets'],
    [
      'the policies of a set',
      `${AUTHORIZATION('alpha')}/policy-sets/zion/policies`,
      'policies',
    ],
  ])(
    'makes a folder that cannot be listed, %s, one result without the request',
    async (_what, folder, member) => {
      const [files] = await mergePolicySetsConfig({
        reader: oddReader({ fail: folder }),
        state: routedTenant({}).state,
      });

      const reads = files[member as 'policies'];
      expect(reads.map(({ id, error }) => [id, error?.message])).toContainEqual(
        [folder, `Error listing the folder ${folder}`]
      );
      expect(reachableTextOf(files)).not.toContain('zz-reader-secret');
    }
  );

  it('rejects when the realms cannot be listed, without the request', async () => {
    const error = await mergePolicySetsConfig({
      reader: oddReader({ fail: 'realms' }),
      state: routedTenant({}).state,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect(reachableTextOf(error)).not.toContain('zz-reader-secret');
  });

  it('never asks the reader for a path of a name that is not one name', async () => {
    const asked: string[] = [];
    const inner = oddReader({
      names: {
        [`${AUTHORIZATION('alpha')}/resource-types`]: [
          { name: '../x.json', isDirectory: false },
          { name: 'a/b.json', isDirectory: false },
        ],
        [`${AUTHORIZATION('alpha')}/policy-sets`]: [
          { name: '..', isDirectory: true },
          { name: 'a/b', isDirectory: true },
          { name: 'zion', isDirectory: true },
        ],
      },
    });
    const [files] = await mergePolicySetsConfig({
      reader: {
        listDirectory: (path) => {
          asked.push(path);
          return inner.listDirectory(path);
        },
        readFile: (path) => {
          asked.push(path);
          return inner.readFile(path);
        },
      },
      state: routedTenant({}).state,
    });

    expect(
      asked.filter((path) => path.includes('..') || path.includes('a/b'))
    ).toEqual([]);
    expect(files.resourceTypes.filter(({ error }) => error)).toHaveLength(2);
    expect(files.policySets.filter(({ error }) => error)).toHaveLength(2);
    expect(files.policySets.map(({ id }) => id)).toContain('zion');
  });
});

describe('pullPolicySetsConfig', () => {
  it('lists the realms, lists and reads each set and its policies, and reads each resource type that a policy uses once', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullPolicySetsConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([
      REALMS_ROUTE,
      LIST('/'),
      LIST('alpha'),
      `GET ${SET('alpha', 'oauth2Scopes')}`,
      POLICIES('alpha', 'oauth2Scopes'),
      `GET ${SET('alpha', 'zion-policy-set')}`,
      POLICIES('alpha', 'zion-policy-set'),
      // two policies use one type: it is read once; the type that the set lists and no policy uses is not read
      `GET ${TYPE('alpha', ZION_URL)}`,
      LIST('bravo'),
      `GET ${SET('bravo', 'matrix-policy-set')}`,
      POLICIES('bravo', 'matrix-policy-set'),
      `GET ${TYPE('bravo', MATRIX_OAUTH)}`,
    ]);
    expect(result.findings).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([
      `${AUTHORIZATION('alpha')}/policy-sets`,
      `${AUTHORIZATION('alpha')}/resource-types`,
      `${AUTHORIZATION('bravo')}/policy-sets`,
      `${AUTHORIZATION('bravo')}/resource-types`,
      `${AUTHORIZATION('root')}/policy-sets`,
      `${AUTHORIZATION('root')}/resource-types`,
    ]);
    // the files are the golden files; the root realm has none
    expect(
      goldenDifferences(
        {
          files: result.fileSet.files,
          ownedFolders: result.fileSet.ownedFolders.filter(
            (folder) => !folder.includes('/root/')
          ),
        },
        GOLDEN
      )
    ).toEqual([]);
  });

  it('gives the same file set when it is run twice', async () => {
    const tenant = routedTenant(goldenRoutes());

    const first = await pullPolicySetsConfig({ state: tenant.state });
    const second = await pullPolicySetsConfig({ state: tenant.state });

    expect(second).toEqual(first);
  });

  it.each(['cloud', 'forgeops', 'classic'])(
    'visits the root realm of a %s deployment',
    async (deployment) => {
      const tenant = routedTenant(goldenRoutes(), { deployment });

      await pullPolicySetsConfig({ realm: '/', state: tenant.state });

      expect(tenant.seen()).toEqual([LIST('/')]);
    }
  );

  it('reads one realm without the list of realms when one is asked for, and puts the realm of the caller back', async () => {
    const tenant = routedTenant(goldenRoutes());
    tenant.state.setRealm('bravo');

    const result = await pullPolicySetsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()[0]).toBe(LIST('alpha'));
    expect(
      paths(result).every((path) => path.startsWith('realms/alpha/'))
    ).toBe(true);
    expect(tenant.state.getRealm()).toBe('bravo');
  });

  it('makes a list of realms that cannot be read one finding, and reads nothing else', async () => {
    const tenant = routedTenant({
      [REALMS_ROUTE]: { status: 500, data: { message: 'down' } },
    });

    const result = await pullPolicySetsConfig({ state: tenant.state });

    expect(result).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [
        {
          kind: 'unreadable',
          id: 'realms',
          message: 'the list of realms could not be read (HTTP 500)',
        },
      ],
    });
  });

  it('reads the other realms when one cannot be listed, and owns no folder of the one that failed', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [LIST('alpha')]: { status: 403, data: { message: 'no' } },
    });

    const result = await pullPolicySetsConfig({ state: tenant.state });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha',
        message:
          'the policy sets of the realm could not be read from the tenant (HTTP 403)',
      },
    ]);
    expect(paths(result).some((path) => path.startsWith('realms/bravo/'))).toBe(
      true
    );
    expect(
      result.fileSet.ownedFolders.filter((f) => f.includes('alpha'))
    ).toEqual([]);
    expect(
      result.fileSet.ownedFolders.filter((f) => f.includes('bravo'))
    ).toHaveLength(2);
  });

  it('takes a list of sets that says that more remain for a realm that cannot be read', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [LIST('alpha')]: {
        data: {
          result: ENTITIES.alpha.policySets,
          remainingPagedResults: 1,
          pagedResultsCookie: null,
        },
      },
    });

    const result = await pullPolicySetsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings.map(({ id }) => id)).toEqual(['alpha']);
    expect(paths(result)).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('reads the other sets when one set cannot be read, and owns no folder', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [`GET ${SET('alpha', 'oauth2Scopes')}`]: { status: 404, data: {} },
    });

    const result = await pullPolicySetsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/policy-sets/oauth2Scopes',
        message: 'it could not be read from the tenant (HTTP 404)',
      },
    ]);
    expect(paths(result)).toContain(SET_FILE('alpha', 'zion-policy-set'));
    expect(paths(result)).not.toContain(SET_FILE('alpha', 'oauth2Scopes'));
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(tenant.seen()).not.toContain(POLICIES('alpha', 'oauth2Scopes'));
  });

  it('writes the set whose policies cannot be read, with a finding, and none of its policies', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [POLICIES('alpha', 'zion-policy-set')]: { status: 500, data: {} },
    });

    const result = await pullPolicySetsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/policy-sets/zion-policy-set',
        message: 'its policies could not be read from the tenant (HTTP 500)',
      },
    ]);
    expect(paths(result)).toContain(SET_FILE('alpha', 'zion-policy-set'));
    expect(paths(result).filter((path) => path.includes('/policies/'))).toEqual(
      []
    );
  });

  it('takes a list of policies that was cut for one that cannot be read', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [POLICIES('alpha', 'zion-policy-set')]: {
        data: {
          result: [],
          pagedResultsCookie: 'more',
          remainingPagedResults: -1,
        },
      },
    });

    const result = await pullPolicySetsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings.map(({ id }) => id)).toEqual([
      'alpha/policy-sets/zion-policy-set',
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('reads a resource type that the tenant cannot give once, and reports every policy that uses it', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [`GET ${TYPE('alpha', ZION_URL)}`]: { status: 404, data: {} },
    });

    const result = await pullPolicySetsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/policies/Zion Read',
        message:
          'its resource type could not be read from the tenant (HTTP 404)',
      },
      {
        kind: 'unreadable',
        id: 'alpha/policies/Zion Write',
        message:
          'its resource type could not be read from the tenant (HTTP 404)',
      },
    ]);
    expect(
      tenant.seen().filter((line) => line === `GET ${TYPE('alpha', ZION_URL)}`)
    ).toHaveLength(1);
    expect(paths(result)).toEqual([
      SET_FILE('alpha', 'oauth2Scopes'),
      SET_FILE('alpha', 'zion-policy-set'),
    ]);
  });

  it.each(['a?b', 'a%2Fb', '../x', 'a\u0000', 'x${y}', ';a'])(
    'sends no request for a set that the list names %j, and reports it',
    async (name) => {
      const tenant = routedTenant({
        ...goldenRoutes(),
        [LIST('alpha')]: listAnswer({ name }),
      });

      const result = await pullPolicySetsConfig({
        realm: 'alpha',
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([LIST('alpha')]);
      expect(result.findings).toEqual([
        expect.objectContaining({
          kind: 'refused',
          id: `alpha/policy-sets/${name}`,
        }),
      ]);
    }
  );

  it.each(['a?b', 'a/b', '..', 'a b?', 7, undefined])(
    'sends no request for a resource type that a policy names %j',
    async (uuid) => {
      const tenant = routedTenant({
        ...goldenRoutes(),
        [POLICIES('alpha', 'zion-policy-set')]: listAnswer({
          name: 'Odd',
          applicationName: 'zion-policy-set',
          resourceTypeUuid: uuid,
        }),
      });

      const result = await pullPolicySetsConfig({
        realm: 'alpha',
        state: tenant.state,
      });

      expect(
        tenant.seen().filter((line) => line.includes('resourcetypes'))
      ).toEqual([]);
      expect(result.findings).toEqual([
        expect.objectContaining({ id: 'alpha/policies/Odd', kind: 'refused' }),
      ]);
    }
  );

  it('reports a set that the tenant answers under another name, and writes nothing for it', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [`GET ${SET('alpha', 'oauth2Scopes')}`]: {
        data: { name: 'oauth2SCOPES' },
      },
    });

    const result = await pullPolicySetsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      expect.objectContaining({
        id: 'alpha/policy-sets/oauth2Scopes',
        message: 'the tenant answered with a policy set of another name',
      }),
    ]);
    expect(paths(result)).not.toContain(SET_FILE('alpha', 'oauth2Scopes'));
    expect(tenant.seen()).not.toContain(POLICIES('alpha', 'oauth2Scopes'));
  });

  it('reports an entry of the list of sets that holds no name, and reads the others', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [LIST('alpha')]: listAnswer({ x: 1 }, null, ...ENTITIES.alpha.policySets),
    });

    const result = await pullPolicySetsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings).toHaveLength(2);
    expect(result.findings.every(({ kind }) => kind === 'unreadable')).toBe(
      true
    );
    expect(paths(result)).toContain(SET_FILE('alpha', 'zion-policy-set'));
  });

  it('asks for no realm that is not a name, and reports it', async () => {
    const tenant = routedTenant({
      [REALMS_ROUTE]: realmsAnswer('..', 'a?b'),
    });

    const result = await pullPolicySetsConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([REALMS_ROUTE]);
    expect(result.findings.map(({ id, kind }) => [id, kind])).toEqual([
      ['..', 'refused'],
      ['a?b', 'refused'],
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });
});

describe('pushPolicySetsConfig', () => {
  const emptyTenant = (
    routes: Record<string, Route> = {},
    options: { deployment?: string } = {}
  ) =>
    routedTenant(
      {
        'GET *': { status: 404, data: { message: 'none' } },
        'PUT *': { data: {} },
        'POST *': { data: {} },
        ...routes,
      },
      options
    );

  const lines = (tenant: ReturnType<typeof emptyTenant>) => tenant.seen();
  const steps = (tenant: ReturnType<typeof emptyTenant>, realm: string) =>
    lines(tenant)
      .filter((line) => line.includes(amRealm(realm)))
      .map((line) => line.replace(amRealm(realm), ''));

  it('writes the resource types, then the sets, then the policies of each realm, in the order of the folders, each read first', async () => {
    const tenant = emptyTenant();

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(steps(tenant, 'alpha')).toEqual([
      `GET /resourcetypes/${ZION_URL}`,
      `PUT /resourcetypes/${ZION_URL}`,
      'GET /applications/oauth2Scopes',
      'PUT /applications/oauth2Scopes',
      'GET /applications/zion-policy-set',
      'PUT /applications/zion-policy-set',
      'GET /policies/Zion Read',
      'PUT /policies/Zion Read',
      'GET /policies/Zion Write',
      'PUT /policies/Zion Write',
    ]);
    expect(outcomes.map(({ id, error }) => [id, error])).toEqual(
      [
        `alpha/resource-types/${ZION_URL}`,
        'alpha/policy-sets/oauth2Scopes',
        'alpha/policy-sets/zion-policy-set',
        'alpha/policies/Zion Read',
        'alpha/policies/Zion Write',
        `bravo/resource-types/${MATRIX_OAUTH}`,
        'bravo/policy-sets/matrix-policy-set',
        'bravo/policies/Matrix:Read',
      ].map((id) => [id, undefined])
    );
  });

  it('sends the object of the file without what the tenant keeps for it, and a policy with its name as _id', async () => {
    const tenant = emptyTenant();

    await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      realm: 'alpha',
      state: tenant.state,
    });

    const body = (path: string) =>
      tenant
        .requests()
        .find(({ method, path: p }) => method === 'PUT' && p === path)
        ?.body as Entity;
    const set = body(SET('alpha', 'zion-policy-set'));
    expect(set).toMatchObject({ name: 'zion-policy-set' });
    expect(Object.keys(set)).not.toEqual(expect.arrayContaining(['_id']));
    for (const member of [
      '_id',
      'createdBy',
      'creationDate',
      'lastModifiedBy',
      'lastModifiedDate',
    ]) {
      expect(Object.hasOwn(set, member)).toBe(false);
    }
    expect(body(TYPE('alpha', ZION_URL))).toMatchObject({ uuid: ZION_URL });
    expect(Object.hasOwn(body(TYPE('alpha', ZION_URL)), '_id')).toBe(false);
    const policy = body(POLICY('alpha', 'Zion Read'));
    expect(policy).toMatchObject({ _id: 'Zion Read', name: 'Zion Read' });
    expect(policy.description).toBe('Read ${oracle}');
    expect(Object.hasOwn(policy, '_rev')).toBe(false);
  });

  it('sends no write for an object that does not differ from the one of the tenant, and writes all of them without a read when forced', async () => {
    const same = goldenRoutes();
    same[`GET ${POLICY('alpha', 'Zion Read')}`] = {
      data: ENTITIES.alpha.policies.find(({ name }) => name === 'Zion Read'),
    };
    same[`GET ${POLICY('alpha', 'Zion Write')}`] = {
      data: ENTITIES.alpha.policies.find(({ name }) => name === 'Zion Write'),
    };
    const tenant = emptyTenant(same);

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(lines(tenant).filter((line) => !line.startsWith('GET '))).toEqual(
      []
    );

    const forced = emptyTenant();
    forced.state.setForceUpdate(true);
    await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      realm: 'alpha',
      state: forced.state,
    });

    expect(lines(forced).filter((line) => line.startsWith('GET '))).toEqual([]);
    expect(
      lines(forced).filter((line) => line.startsWith('PUT '))
    ).toHaveLength(5);
  });

  it('creates a resource type and a set that the tenant answers not to know on the update', async () => {
    const missing = { status: 404, data: {} };
    const tenant = emptyTenant({
      [`PUT ${TYPE('alpha', ZION_URL)}`]: missing,
      [`PUT ${SET('alpha', 'zion-policy-set')}`]: missing,
    });

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(lines(tenant)).toContain(CREATE_TYPE('alpha'));
    expect(lines(tenant)).toContain(CREATE_SET('alpha'));
  });

  it('does not try the sets and the policies of a realm whose resource type failed, and pushes the other realms', async () => {
    const tenant = emptyTenant({
      [`PUT ${TYPE('alpha', ZION_URL)}`]: {
        status: 500,
        data: { message: 'down' },
      },
    });

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(steps(tenant, 'alpha')).toEqual([
      `GET /resourcetypes/${ZION_URL}`,
      `PUT /resourcetypes/${ZION_URL}`,
    ]);
    expect(
      messages(outcomes)
        .filter(
          ([id]) => id.startsWith('alpha/') && !id.includes('resource-types')
        )
        .map(([, message]) => message)
    ).toEqual(
      Array(4).fill(
        'error: It was not pushed: a resource type of its realm could not be pushed.'
      )
    );
    expect(
      outcomes
        .filter(({ id }) => id.startsWith('bravo/'))
        .every(({ error }) => !error)
    ).toBe(true);
    expect(steps(tenant, 'bravo')).toHaveLength(6);
  });

  it('tries every set when one of them fails, and not the policies', async () => {
    const tenant = emptyTenant({
      [`PUT ${SET('alpha', 'oauth2Scopes')}`]: {
        status: 400,
        data: { message: 'no' },
      },
    });

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(
      steps(tenant, 'alpha').filter((line) =>
        line.startsWith('PUT /applications')
      )
    ).toEqual([
      'PUT /applications/oauth2Scopes',
      'PUT /applications/zion-policy-set',
    ]);
    expect(lines(tenant).filter((line) => line.includes('/policies/'))).toEqual(
      []
    );
    expect(
      messages(outcomes).filter(([id]) => id.startsWith('alpha/policies/'))
    ).toEqual([
      [
        'alpha/policies/Zion Read',
        'error: It was not pushed: a policy set of its realm could not be pushed.',
      ],
      [
        'alpha/policies/Zion Write',
        'error: It was not pushed: a policy set of its realm could not be pushed.',
      ],
    ]);
  });

  it('writes the other policies when one policy fails', async () => {
    const tenant = emptyTenant({
      [`PUT ${POLICY('alpha', 'Zion Read')}`]: {
        status: 400,
        data: { message: 'no' },
      },
    });

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(lines(tenant)).toContain(`PUT ${POLICY('alpha', 'Zion Write')}`);
    expect(outcomes.filter(({ error }) => error).map(({ id }) => id)).toEqual([
      'alpha/policies/Zion Read',
    ]);
  });

  it('counts a file that cannot be used as a failure of its step: the later steps of the realm are not tried', async () => {
    const tenant = emptyTenant();

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf({
        ...goldenFiles(),
        [TYPE_FILE('alpha', 'broken')]: '{',
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(steps(tenant, 'alpha')).toEqual([
      `GET /resourcetypes/${ZION_URL}`,
      `PUT /resourcetypes/${ZION_URL}`,
    ]);
    expect(outcomes.map(({ id }) => id)).toContain(
      TYPE_FILE('alpha', 'broken')
    );
    expect(outcomes.filter(({ error }) => error)).toHaveLength(5);
  });

  it('pushes an object that has the name of a member of Object.prototype', async () => {
    const tenant = emptyTenant();

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf({
        [SET_FILE('alpha', 'constructor')]: json({ name: 'constructor' }),
        [POLICY_FILE('alpha', 'constructor', '__proto__')]: json({
          name: '__proto__',
          applicationName: 'constructor',
        }),
        [TYPE_FILE('alpha', 'toString')]: json({ uuid: 'toString' }),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error?.message])).toEqual([
      ['alpha/resource-types/toString', undefined],
      ['alpha/policy-sets/constructor', undefined],
      ['alpha/policies/__proto__', undefined],
    ]);
    expect(lines(tenant)).toContain(`PUT ${POLICY('alpha', '__proto__')}`);
  });

  it('gives one outcome for a realm folder that is not a name, and sends nothing for it', async () => {
    const tenant = emptyTenant();

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf({ [SET_FILE('a%b', 'x')]: json({ name: 'x' }) }),
      state: tenant.state,
    });

    expect(messages(outcomes)).toEqual([['a%b', expect.any(String)]]);
    expect(outcomes[0].error?.message).toBe(
      'It is not the name of a realm: a request is never sent for it.'
    );
    expect(lines(tenant)).toEqual([]);
  });

  it('gives no outcome that holds the request that failed: no token, no header', async () => {
    const tenant = emptyTenant({
      'PUT *': { status: 500, data: { message: 'down' } },
      'GET *': { status: 500, data: { message: 'down' } },
    });

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(outcomes.some(({ error }) => error)).toBe(true);
    for (const { error } of outcomes) {
      expect(everythingOf(error ?? new Error('none'))).not.toContain(
        'sample-bearer-token'
      );
    }
    expect(reachableTextOf(outcomes)).not.toContain('sample-bearer-token');
  });

  it('puts the realm of the caller back, also after a failure', async () => {
    const tenant = emptyTenant({ 'PUT *': { status: 500, data: {} } });
    tenant.state.setRealm('bravo');

    await pushPolicySetsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(tenant.state.getRealm()).toBe('bravo');
  });

  it('pushes the realm that was asked for, the root realm included on every deployment', async () => {
    const tenant = emptyTenant({}, { deployment: 'cloud' });

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf({ [SET_FILE('root', 'a')]: json({ name: 'a' }) }),
      realm: '/',
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
      ['root/policy-sets/a', undefined],
    ]);
    expect(lines(tenant)).toContain(`PUT ${SET('/', 'a')}`);
  });

  it('is the round trip of a pull: what was pulled from a tenant is what a push sends back', async () => {
    const pull = routedTenant(goldenRoutes());
    const pulled = await pullPolicySetsConfig({ state: pull.state });
    const tenant = emptyTenant();

    const outcomes = await pushPolicySetsConfig({
      reader: readerOf(
        Object.fromEntries(
          pulled.fileSet.files.map(({ path, content }) => [path, content])
        )
      ),
      state: tenant.state,
    });

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    const sent = tenant
      .requests()
      .filter(({ method }) => method === 'PUT')
      .find(({ path }) => path === POLICY('alpha', 'Zion Read'))
      ?.body as Entity;
    expect(sent.condition).toEqual(ENTITIES.alpha.policies[1].condition);
    expect(sent.resources).toEqual(ENTITIES.alpha.policies[1].resources);
    expect(sent.description).toBe('Read ${oracle}');
  });

  describe('an ESV placeholder that an object names', () => {
    const tenantWith = (variables: string[]) =>
      routedTenant(
        {
          ...esvListRoutes(variables),
          'GET *': { status: 404, data: { message: 'none' } },
          'PUT *': { data: {} },
          'POST *': { data: {} },
        },
        { scope: SCOPE_WITH_ESV_READ }
      );
    const NAMED = '&{esv.example.name}';
    const files = (member: 'set' | 'policy') => ({
      ...goldenFiles(),
      [member === 'set'
        ? SET_FILE('alpha', 'zion-policy-set')
        : POLICY_FILE('alpha', 'zion-policy-set', 'Zion Read')]: json(
        member === 'set'
          ? { name: 'zion-policy-set', description: NAMED }
          : {
              name: 'Zion Read',
              applicationName: 'zion-policy-set',
              resources: [NAMED],
            }
      ),
    });
    const codeOf = (outcome: PushOutcome) =>
      chainOf(outcome.error)
        .map((error) => (error as { code?: string }).code)
        .find((code) => code?.startsWith('ESV_'));

    it('refuses the policy that names an ESV the tenant does not hold, and writes the others', async () => {
      const tenant = tenantWith([]);

      const outcomes = await pushPolicySetsConfig({
        reader: readerOf(files('policy')),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(
        outcomes.filter(({ error }) => error).map((o) => [o.id, codeOf(o)])
      ).toEqual([['alpha/policies/Zion Read', 'ESV_PLACEHOLDER_UNRESOLVED']]);
      expect(tenant.seen()).not.toContain(
        `PUT ${POLICY('alpha', 'Zion Read')}`
      );
      expect(tenant.seen()).toContain(`PUT ${POLICY('alpha', 'Zion Write')}`);
    });

    it('refuses the set that names one, and does not write the policies of the realm', async () => {
      const tenant = tenantWith([]);

      const outcomes = await pushPolicySetsConfig({
        reader: readerOf(files('set')),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(codeOf(outcomes[2])).toBe('ESV_PLACEHOLDER_UNRESOLVED');
      expect(outcomes[2].id).toBe('alpha/policy-sets/zion-policy-set');
      expect(tenant.seen()).not.toContain(
        `PUT ${SET('alpha', 'zion-policy-set')}`
      );
      expect(
        tenant.seen().filter((line) => line.includes('/policies/'))
      ).toEqual([]);
    });

    it.each(['set', 'policy'] as const)(
      'writes the %s that names an ESV the tenant holds',
      async (member) => {
        const tenant = tenantWith(['esv-example-name']);

        const outcomes = await pushPolicySetsConfig({
          reader: readerOf(files(member)),
          realm: 'alpha',
          state: tenant.state,
        });

        expect(outcomes.filter(({ error }) => error)).toEqual([]);
      }
    );

    it('writes it when the state allows unresolved placeholders', async () => {
      const tenant = tenantWith([]);
      tenant.state.setAllowUnresolvedEsvPlaceholders(true);

      const outcomes = await pushPolicySetsConfig({
        reader: readerOf(files('policy')),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
    });
  });
});
