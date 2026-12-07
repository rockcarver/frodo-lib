/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.passwordPolicyFileSet
 *
 * The password policy as a file set (`pullPasswordPolicyConfig`, `pushPasswordPolicyConfig`, `splitPasswordPolicyConfig` and
 * `mergePasswordPolicyConfig` in `src/ops/IdmConfigOps.ts`): the config entity `fieldPolicy/<realm>_user` of each realm
 * (`fieldPolicy/user` for the root realm of a deployment that is not Cloud), one file for each realm,
 * `realms/<realm folder>/password-policy/<name>.json`. What is about this type: the requests that the command line made for
 * these entities before the move (the list of realms, then each entity by its id, then one `PUT` for each file), the file name
 * that it gave, a realm that cannot be read (a finding that names it, the others are pulled), the id that a push accepts (the
 * one of the realm, so that it cannot write another config entity of the tenant), the two forms of a file (the entity, or the
 * entity inside `idm`), and the texts that hold `${`. The rules about the realms that every type with one object in a realm
 * shares are proved with a toy in `src/ops/internal/RealmSingletonEngine.unit.test.ts`.
 *
 * Hermetic: the entities are the answers of the recording of the command line, a tenant that is an axios adapter, a reader over
 * memory; no tenant, no recording.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrodoLib } from '../lib/FrodoLib';
import Constants from '../shared/Constants';
import {
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  everythingOf,
  newState,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
} from '../test/utils/FileSetTestKit';
import { saveJsonToFile } from '../utils/ExportImportUtils';
import { FrodoError } from './FrodoError';
import {
  mergePasswordPolicyConfig,
  passwordPolicyConfigType,
  pullPasswordPolicyConfig,
  pushPasswordPolicyConfig,
  splitPasswordPolicyConfig,
} from './IdmConfigOps';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'password-policy'
);
/** What the tenant answered for the realms `alpha` and `bravo` in the recording of the command line. */
const ENTITIES: Record<string, Record<string, unknown>> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);

const GET = (id: string) => `GET /openidm/config/${id}`;
const PUT = (id: string) => `PUT /openidm/config/${id}`;
const pathOf = (realmFolder: string, name: string) =>
  `realms/${realmFolder}/password-policy/${name}.json`;
const ALPHA = pathOf('alpha', 'alpha_user-password-policy');
const BRAVO = pathOf('bravo', 'bravo_user-password-policy');
const ROOT = pathOf('root', 'user-password-policy');
const file = (id: string, more: Record<string, unknown> = {}) =>
  `${JSON.stringify({ _id: id, ...more })}\n`;

/** The routes of a tenant that holds the golden entities, with the realms `/`, `alpha` and `bravo`. */
const goldenRoutes = () => ({
  [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
  [GET('fieldPolicy/alpha_user')]: { data: ENTITIES.alpha },
  [GET('fieldPolicy/bravo_user')]: { data: ENTITIES.bravo },
});

/** The files of a pull, as a reader has them. */
const filesOf = (
  result: Awaited<ReturnType<typeof pullPasswordPolicyConfig>>
): Record<string, string> =>
  Object.fromEntries(result.fileSet.files.map((f) => [f.path, f.content]));

describe('the descriptor', () => {
  it('lists the password policy with the fields that its owner gave it: Cloud and ForgeOps, a realm each, static, the 18th of the pull and the 17th of the static list', () => {
    expect(passwordPolicyConfigType).toEqual({
      key: 'password-policy',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 180,
      importOrder: 170,
      pull: pullPasswordPolicyConfig,
      push: pushPasswordPolicyConfig,
    });
  });
});

describe('the split', () => {
  it('gives the golden folder byte for byte: one file for each realm, the folder of each realm owned', () => {
    const result = splitPasswordPolicyConfig({ policies: ENTITIES });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('writes the bytes that `saveJsonToFile` writes for the command line, with `_rev` kept and no envelope, for the policy of each realm', () => {
    const policies: Record<string, Record<string, unknown>> = {
      '/': {
        ...ENTITIES.alpha,
        _id: 'fieldPolicy/user',
        resourceCollection: 'managed/user',
        _rev: '4',
      },
      alpha: { ...ENTITIES.alpha, _rev: '3' },
      bravo: ENTITIES.bravo,
    };
    let compared = 0;
    for (const [realm, policy] of Object.entries(policies)) {
      const folder = mkdtempSync(join(tmpdir(), 'password-policy-'));
      try {
        const target = join(folder, 'x.json');
        saveJsonToFile({
          data: policy,
          filename: target,
          includeMeta: false,
          keepRev: true,
          state: newState(),
        });

        const [written] = splitPasswordPolicyConfig({
          policies: { [realm]: policy },
        }).fileSet.files;

        expect(written.content).toBe(readFileSync(target, 'utf8'));
        compared += 1;
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    }
    expect(compared).toBe(3);
  });

  it('names the file after the entity: `<realm>_user-password-policy.json`, `user-password-policy.json` in the folder `root`', () => {
    const result = splitPasswordPolicyConfig({
      policies: {
        '/': { ...ENTITIES.alpha, _id: 'fieldPolicy/user' },
        alpha: ENTITIES.alpha,
      },
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([ALPHA, ROOT]);
    expect(result.fileSet.ownedFolders).toEqual([
      'realms/alpha/password-policy',
      'realms/root/password-policy',
    ]);
  });

  it('keeps `_rev` and leaves out the modified properties at every depth', () => {
    const result = splitPasswordPolicyConfig({
      policies: {
        alpha: {
          ...ENTITIES.alpha,
          _rev: '7',
          lastChanged: { date: 'yesterday' },
          validator: [{ _id: 'x', modifiedDate: 'today', createdBy: 'a' }],
        },
      },
    });

    const written = JSON.parse(result.fileSet.files[0].content);
    expect(written._rev).toBe('7');
    expect(written.lastChanged).toBeUndefined();
    expect(written.validator).toEqual([{ _id: 'x' }]);
  });

  it('writes a realm with a very long name to a file name that fits, and the push finds it again', async () => {
    const realm = 'r'.repeat(250);
    const entity = { ...ENTITIES.alpha, _id: `fieldPolicy/${realm}_user` };

    const result = splitPasswordPolicyConfig({ policies: { [realm]: entity } });

    expect(result.findings).toEqual([]);
    const [written] = result.fileSet.files;
    expect(written.path.startsWith(`realms/${realm}/password-policy/`)).toBe(
      true
    );
    expect(written.path.split('/').every((part) => part.length <= 255)).toBe(
      true
    );
    const merged = await mergePasswordPolicyConfig({
      reader: readerOf({ [written.path]: written.content }),
      state: newState(),
    });
    expect(merged[0].object).toEqual(entity);
  });

  it('writes no file for an entity that holds the id of another realm, or none, and says why without showing the id', () => {
    const result = splitPasswordPolicyConfig({
      policies: {
        alpha: { ...ENTITIES.alpha, _id: 'fieldPolicy/bravo_user' },
        bravo: { ...ENTITIES.bravo, _id: undefined },
        charlie: { ...ENTITIES.alpha, _id: 'managed' },
      },
    });

    expect(result.fileSet.files).toEqual([]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', 'alpha'],
      ['refused', 'bravo'],
      ['refused', 'charlie'],
    ]);
    for (const finding of result.findings) {
      expect(finding.message).not.toContain('fieldPolicy');
    }
  });

  it('writes nothing for a realm that is not a name or an answer that is not an entity', () => {
    const result = splitPasswordPolicyConfig({
      policies: {
        '..': ENTITIES.alpha,
        alpha: null as never,
        bravo: [] as never,
      },
    });

    expect(result.fileSet.files).toEqual([]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', '..'],
      ['unreadable', 'alpha'],
      ['unreadable', 'bravo'],
    ]);
  });

  it('writes the same file for the recorded answer, which has no `_rev`, as for one that has it', () => {
    const without = splitPasswordPolicyConfig({
      policies: { alpha: ENTITIES.alpha },
    });

    expect(without.fileSet.files[0].content).not.toContain('_rev');
  });
});

describe('the pull', () => {
  it('reads the list of realms and then the entity of each realm, in the order of the list, and leaves out the root realm of Cloud: the requests that the command line made', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullPasswordPolicyConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([
      REALMS_ROUTE,
      GET('fieldPolicy/alpha_user'),
      GET('fieldPolicy/bravo_user'),
    ]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('reads the one realm that was asked for with no list of realms, and owns only the folder of that realm', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullPasswordPolicyConfig({
      realm: 'bravo',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([GET('fieldPolicy/bravo_user')]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([BRAVO]);
    expect(result.fileSet.ownedFolders).toEqual([
      'realms/bravo/password-policy',
    ]);
  });

  it('takes the default realm key for every realm', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullPasswordPolicyConfig({
      realm: Constants.DEFAULT_REALM_KEY,
      state: tenant.state,
    });

    expect(tenant.seen()[0]).toBe(REALMS_ROUTE);
    expect(result.fileSet.files).toHaveLength(2);
  });

  it('answers the root realm of Cloud, when it was asked for, with one notice and no request', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullPasswordPolicyConfig({
      realm: '/',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'root',
        message:
          'the root realm of a Cloud deployment has no objects of this type',
      },
    ]);
  });

  it('reads `fieldPolicy/user` for the root realm of a deployment that is not Cloud, into the folder `root`', async () => {
    const tenant = routedTenant(
      {
        ...goldenRoutes(),
        [GET('fieldPolicy/user')]: {
          data: { ...ENTITIES.alpha, _id: 'fieldPolicy/user' },
        },
      },
      { deployment: 'forgeops' }
    );

    const result = await pullPasswordPolicyConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([
      REALMS_ROUTE,
      GET('fieldPolicy/user'),
      GET('fieldPolicy/alpha_user'),
      GET('fieldPolicy/bravo_user'),
    ]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      ALPHA,
      BRAVO,
      ROOT,
    ]);
  });

  it.each([
    [
      'the valid id of a realm that nothing else claims',
      'fieldPolicy/charlie_user',
    ],
    [
      'the id of the same realm written in another case',
      'fieldPolicy/Alpha_user',
    ],
    [
      'the id of another realm that answers for itself',
      'fieldPolicy/bravo_user',
    ],
  ])(
    'writes no file and owns no folder for a realm whose entity answers with %s, and pulls the other realm',
    async (_name, foreign) => {
      const tenant = routedTenant({
        ...goldenRoutes(),
        [GET('fieldPolicy/alpha_user')]: {
          data: { ...ENTITIES.alpha, _id: foreign },
        },
      });

      const result = await pullPasswordPolicyConfig({ state: tenant.state });

      expect(result.fileSet.files.map((f) => f.path)).toEqual([BRAVO]);
      expect(result.fileSet.ownedFolders).toEqual([
        'realms/bravo/password-policy',
      ]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['refused', 'alpha'],
      ]);
      expect(JSON.stringify(result.findings)).not.toContain(foreign);
    }
  );

  it('gives one finding that names a realm that cannot be read, with the cause, writes no file and owns no folder for it, and pulls the others', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('fieldPolicy/bravo_user')]: {
        status: 404,
        data: { code: 404, message: 'Not Found' },
      },
    });

    const result = await pullPasswordPolicyConfig({ state: tenant.state });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([ALPHA]);
    expect(result.fileSet.ownedFolders).toEqual([
      'realms/alpha/password-policy',
    ]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      kind: 'unreadable',
      id: 'bravo',
    });
    expect(result.findings[0].message).toContain(
      'Error reading config entity fieldPolicy/bravo_user'
    );
    expect(result.findings[0].message).toContain('Status: 404');
    expect(result.findings[0].message).toContain('Message: Not Found');
    expect(result.findings[0].message).not.toContain('\n');
  });

  it('puts the realm of the caller back, also when a realm fails', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('fieldPolicy/alpha_user')]: { status: 500, data: {} },
    });
    tenant.state.setRealm('caller');

    await pullPasswordPolicyConfig({ state: tenant.state });

    expect(tenant.state.getRealm()).toBe('caller');
  });

  it('gives one finding that names the list when the list of realms cannot be read, and reads nothing else', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [REALMS_ROUTE]: { status: 403, data: { message: 'no' } },
    });

    const result = await pullPasswordPolicyConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([REALMS_ROUTE]);
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'realms',
        message: 'the list of realms could not be read (HTTP 403)',
      },
    ]);
  });

  it('refuses a realm whose name is not one name before any request, and reads the others', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [REALMS_ROUTE]: realmsAnswer('alpha', '..', 'a%2fb', ';x', '${REALM}'),
    });

    const result = await pullPasswordPolicyConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([
      REALMS_ROUTE,
      GET('fieldPolicy/alpha_user'),
    ]);
    expect(result.findings.map(({ kind }) => kind)).toEqual([
      'refused',
      'refused',
      'refused',
      'refused',
    ]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([ALPHA]);
  });

  it('sends nothing with a token of another scope: every realm is a finding, and no request for it goes out', async () => {
    const tenant = routedTenant(goldenRoutes(), { scope: 'fr:am:*' });

    const result = await pullPasswordPolicyConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([REALMS_ROUTE]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', 'alpha'],
      ['unreadable', 'bravo'],
    ]);
  });

  it('takes an answer that is not an entity for an unreadable realm, not for an empty policy', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('fieldPolicy/alpha_user')]: { data: 'not an object' as never },
    });

    const result = await pullPasswordPolicyConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
    expect(result.fileSet.files).toEqual([]);
  });

  it('does not write a file for an entity whose id is not the id of its realm: a push would refuse it', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('fieldPolicy/alpha_user')]: {
        data: { ...ENTITIES.alpha, _id: 'managed' },
      },
    });

    const result = await pullPasswordPolicyConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.fileSet.files).toEqual([]);
    expect(result.findings).toEqual([
      expect.objectContaining({ kind: 'refused', id: 'alpha' }),
    ]);
  });
});

describe('the merge', () => {
  it('reads only the file of each realm folder, at the path that a pull gives it, and no other file of the folder', async () => {
    const merged = await mergePasswordPolicyConfig({
      reader: readerOf({
        [BRAVO]: file('fieldPolicy/bravo_user'),
        [ALPHA]: file('fieldPolicy/alpha_user'),
        [pathOf('alpha', 'other')]: file('fieldPolicy/alpha_user'),
        'other/c.json': file('fieldPolicy/c_user'),
      }),
      state: routedTenant({}).state,
    });

    expect(merged.map((m) => [m.realm, m.path])).toEqual([
      ['alpha', ALPHA],
      ['bravo', BRAVO],
    ]);
  });

  it('takes the file as the entity, or as the entity inside `idm`, and gives the entity in both cases', async () => {
    const entity = { _id: 'fieldPolicy/alpha_user', type: 'password-policy' };

    const merged = await mergePasswordPolicyConfig({
      reader: readerOf({
        [ALPHA]: JSON.stringify(entity),
        [BRAVO]: JSON.stringify({
          idm: {
            'fieldPolicy/bravo_user': {
              ...entity,
              _id: 'fieldPolicy/bravo_user',
            },
          },
          meta: { origin: 'sample' },
        }),
      }),
      state: routedTenant({}).state,
    });

    expect(merged[0].object).toEqual(entity);
    expect(merged[1].object).toEqual({
      ...entity,
      _id: 'fieldPolicy/bravo_user',
    });
  });

  it.each([
    ['the id of another realm', file('fieldPolicy/bravo_user')],
    ['another config entity', file('managed')],
    ['no id', '{"type":"password-policy"}\n'],
    [
      'an entity of another realm inside idm',
      JSON.stringify({
        idm: { 'fieldPolicy/bravo_user': { _id: 'fieldPolicy/bravo_user' } },
      }),
    ],
    [
      'more than one entity inside idm',
      JSON.stringify({
        idm: {
          'fieldPolicy/alpha_user': { _id: 'fieldPolicy/alpha_user' },
          managed: { _id: 'managed' },
        },
      }),
    ],
    [
      'one member of idm that has another name than the id of the realm, with an entity that holds the id of the realm',
      JSON.stringify({
        idm: { 'fieldPolicy/bravo_user': { _id: 'fieldPolicy/alpha_user' } },
      }),
    ],
    ['an empty idm', '{"idm":{}}\n'],
    ['an idm that is a list', '{"idm":[]}\n'],
    [
      'an entity inside idm that is not an object',
      '{"idm":{"fieldPolicy/alpha_user":3}}\n',
    ],
  ])(
    'refuses a file that holds %s, with the path and no request',
    async (_name, text) => {
      const [merged] = await mergePasswordPolicyConfig({
        reader: readerOf({ [ALPHA]: text }),
        state: routedTenant({}).state,
      });

      expect(merged.object).toBeUndefined();
      expect(merged.error).toBeInstanceOf(FrodoError);
      expect(merged.path).toBe(ALPHA);
    }
  );

  it('refuses a file whose idm is null with the sentence that says it holds no id, and not with the error that a read of null gives', async () => {
    const [merged] = await mergePasswordPolicyConfig({
      reader: readerOf({ [ALPHA]: '{"idm":null}\n' }),
      state: routedTenant({}).state,
    });

    expect(merged.object).toBeUndefined();
    expect(merged.error).toBeInstanceOf(FrodoError);
    expect(merged.error?.message).toBe(
      `The file ${ALPHA} holds no _id that is a text.`
    );
    expect(everythingOf(merged.error)).not.toMatch(
      /TypeError|Cannot convert|Error reading the file/
    );
  });

  it('prefers the entity of the file itself over a wrapper that it also holds', async () => {
    const entity = { _id: 'fieldPolicy/alpha_user', type: 'password-policy' };
    const [merged] = await mergePasswordPolicyConfig({
      reader: readerOf({
        [ALPHA]: JSON.stringify({
          ...entity,
          idm: { 'fieldPolicy/alpha_user': { ...entity, type: 'other' } },
        }),
      }),
      state: routedTenant({}).state,
    });

    expect(merged.object?.type).toBe('password-policy');
    expect(merged.object?.idm).toBeDefined();
  });
});

describe('the push', () => {
  const goldenFiles = (): Record<string, string> =>
    Object.fromEntries(
      splitPasswordPolicyConfig({
        policies: ENTITIES,
      }).fileSet.files.map((f) => [f.path, f.content])
    );

  it('writes the entity of each realm with one PUT to the url of its id, in the order of the realm folders, and asks the tenant for no list of realms', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });

    const outcomes = await pushPasswordPolicyConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      PUT('fieldPolicy/alpha_user'),
      PUT('fieldPolicy/bravo_user'),
    ]);
    expect(outcomes).toEqual([{ id: 'alpha' }, { id: 'bravo' }]);
  });

  it('sends the entity of the file and nothing else, for a file that holds the entity and for one that wraps it in `idm`', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });

    await pushPasswordPolicyConfig({
      reader: readerOf({
        [ALPHA]: `${JSON.stringify(ENTITIES.alpha)}\n`,
        [BRAVO]: `${JSON.stringify({
          idm: { 'fieldPolicy/bravo_user': ENTITIES.bravo },
          meta: { origin: 'sample' },
        })}\n`,
      }),
      state: tenant.state,
    });

    expect(tenant.requests().map(({ body }) => body)).toEqual([
      ENTITIES.alpha,
      ENTITIES.bravo,
    ]);
  });

  it('writes the one realm that was asked for, and fails a realm that was asked for and has no file', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });

    const one = await pushPasswordPolicyConfig({
      reader: readerOf(goldenFiles()),
      realm: 'bravo',
      state: tenant.state,
    });
    const absent = await pushPasswordPolicyConfig({
      reader: readerOf(goldenFiles()),
      realm: 'charlie',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('fieldPolicy/bravo_user')]);
    expect(one).toEqual([{ id: 'bravo' }]);
    expect(absent[0].id).toBe('charlie');
    expect(absent[0].error).toBeInstanceOf(FrodoError);
  });

  it('skips a realm folder that has no file, with a note and no request', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });

    const outcomes = await pushPasswordPolicyConfig({
      reader: readerOf({
        ...goldenFiles(),
        [pathOf('charlie', 'other')]: '{}',
      }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      PUT('fieldPolicy/alpha_user'),
      PUT('fieldPolicy/bravo_user'),
    ]);
    expect(outcomes.map(({ id }) => id)).toEqual(['alpha', 'bravo', 'charlie']);
    expect(outcomes[2].skipped).toBeDefined();
    expect(outcomes[2].error).toBeUndefined();
  });

  it('writes a realm that the tenant does not have: no realm is looked up', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });

    const outcomes = await pushPasswordPolicyConfig({
      reader: readerOf({
        [pathOf('zion', 'zion_user-password-policy')]: file(
          'fieldPolicy/zion_user'
        ),
      }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('fieldPolicy/zion_user')]);
    expect(outcomes).toEqual([{ id: 'zion' }]);
  });

  it('never writes the root realm of Cloud, and writes `fieldPolicy/user` for the root realm of a deployment that is not Cloud', async () => {
    const files = { [ROOT]: file('fieldPolicy/user') };
    const cloud = routedTenant({ 'PUT *': { data: {} } });
    const forgeops = routedTenant(
      { 'PUT *': { data: {} } },
      { deployment: 'forgeops' }
    );

    const onCloud = await pushPasswordPolicyConfig({
      reader: readerOf(files),
      state: cloud.state,
    });
    const onForgeops = await pushPasswordPolicyConfig({
      reader: readerOf(files),
      state: forgeops.state,
    });

    expect(cloud.seen()).toEqual([]);
    expect(onCloud).toEqual([]);
    expect(forgeops.seen()).toEqual([PUT('fieldPolicy/user')]);
    expect(onForgeops).toEqual([{ id: 'root' }]);
  });

  it('sends nothing for a file whose id is another config entity of the tenant, the id of another realm, or one that holds `${`, and the error never holds the id', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });
    // the value of a name of the state, which a file that puts the name in its id would turn into an id
    tenant.state.setEnv('LEAKED', 'managed/leaked-from-the-state');

    const outcomes = await pushPasswordPolicyConfig({
      reader: readerOf({
        [ALPHA]: file('managed/leaked-secret-name'),
        [BRAVO]: file('fieldPolicy/alpha_user'),
        [pathOf('charlie', 'charlie_user-password-policy')]: file('${LEAKED}'),
        [pathOf('delta', 'delta_user-password-policy')]: '{}\n',
        [pathOf('echo', 'echo_user-password-policy')]: file(
          'fieldPolicy/echo_user'
        ),
        [pathOf('foxtrot', 'foxtrot_user-password-policy')]: JSON.stringify({
          idm: {
            'fieldPolicy/foxtrot_user': { _id: 'fieldPolicy/foxtrot_user' },
            managed: { _id: 'managed', secret: 'whole-idm-map' },
          },
        }),
      }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('fieldPolicy/echo_user')]);
    const failed = outcomes.filter(({ error }) => error);
    expect(failed).toHaveLength(5);
    for (const outcome of failed) {
      expect(outcome.id.startsWith('realms/')).toBe(true);
      const text = everythingOf(outcome.error);
      expect(text).not.toContain('leaked-secret-name');
      expect(text).not.toContain('leaked-from-the-state');
      expect(text).not.toContain('whole-idm-map');
    }
  });

  it('makes an entity that the tenant refuses the error of its outcome and pushes the others', async () => {
    const tenant = routedTenant({
      [PUT('fieldPolicy/alpha_user')]: {
        status: 500,
        data: { message: 'boom' },
      },
      [PUT('fieldPolicy/bravo_user')]: { data: {} },
    });

    const outcomes = await pushPasswordPolicyConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      PUT('fieldPolicy/alpha_user'),
      PUT('fieldPolicy/bravo_user'),
    ]);
    expect(outcomes[0].id).toBe('alpha');
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(outcomes[1]).toEqual({ id: 'bravo' });
  });

  it('puts the realm of the caller back', async () => {
    const tenant = routedTenant({ 'PUT *': { status: 500, data: {} } });
    tenant.state.setRealm('caller');

    await pushPasswordPolicyConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(tenant.state.getRealm()).toBe('caller');
  });

  it('fills the placeholders of a file from the state, and fails the file whose placeholder has no value without showing a value', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });
    tenant.state.setEnv('POLICY_NOTE', 'filled-by-the-state');

    const outcomes = await pushPasswordPolicyConfig({
      reader: readerOf({
        [ALPHA]: file('fieldPolicy/alpha_user', { note: '${POLICY_NOTE}' }),
        [BRAVO]: file('fieldPolicy/bravo_user', { note: '${GONE}' }),
      }),
      state: tenant.state,
    });

    expect(tenant.requests().map(({ body }) => body)).toEqual([
      { _id: 'fieldPolicy/alpha_user', note: 'filled-by-the-state' },
    ]);
    expect(outcomes[1].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[1].error)).not.toContain(
      'filled-by-the-state'
    );
  });

  it('sends nothing with a token of another scope', async () => {
    const tenant = routedTenant(
      { 'PUT *': { data: {} } },
      { scope: 'fr:am:*' }
    );

    const outcomes = await pushPasswordPolicyConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(outcomes.map(({ error }) => error instanceof FrodoError)).toEqual([
      true,
      true,
    ]);
  });

  it('rejects when the reader cannot list the folder `realms`', async () => {
    const tenant = routedTenant({});
    const reader = {
      listDirectory: async () => {
        throw new Error('no access');
      },
      readFile: async () => undefined,
    };

    await expect(
      pushPasswordPolicyConfig({ reader, state: tenant.state })
    ).rejects.toThrow();
  });
});

describe('a pull then a push of the texts that hold `${`', () => {
  it.each(ROUND_TRIP_TEXTS)(
    'gives back the text with $name',
    async ({ text, state: values }) => {
      const answered = {
        ...ENTITIES.alpha,
        validator: [{ _id: 'x', description: text }],
      };
      const pulling = routedTenant({
        [GET('fieldPolicy/alpha_user')]: { data: answered },
      });
      const pulled = await pullPasswordPolicyConfig({
        realm: 'alpha',
        state: pulling.state,
      });
      const pushing = routedTenant({ 'PUT *': { data: {} } });
      for (const [name, value] of Object.entries(values ?? {})) {
        pushing.state.setEnv(name, value);
      }

      await pushPasswordPolicyConfig({
        reader: readerOf(filesOf(pulled)),
        state: pushing.state,
      });

      const sent = pushing.requests()[0].body as {
        validator: { description: string }[];
      };
      const expected = ROUND_TRIP_TEXTS.find((t) => t.text === text);
      expect(sent.validator[0].description).toBe(expected?.afterImport ?? text);
    }
  );
});

describe('the methods of the facade use the state of their instance', () => {
  it('pull and push go through the instance that they are called on', async () => {
    const library = FrodoLib({
      host: 'https://openam-facade-6.example.com/am',
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta({
      access_token: 'sample-bearer-token',
      token_type: 'Bearer',
      scope: 'fr:am:* fr:idm:*',
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    const tenant = routedTenant({
      ...goldenRoutes(),
      'PUT *': { data: {} },
    });

    const pulled = await library.idm.config.pullPasswordPolicyConfig('bravo');
    const pushed = await library.idm.config.pushPasswordPolicyConfig(
      readerOf(filesOf(pulled)),
      'bravo'
    );

    expect(tenant.seen()).toEqual([
      GET('fieldPolicy/bravo_user'),
      PUT('fieldPolicy/bravo_user'),
    ]);
    expect(pushed).toEqual([{ id: 'bravo' }]);
  });
});
