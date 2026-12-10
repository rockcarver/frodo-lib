/**
 * Run tests
 *
 *        npm run test:only -- src/ops/SecretStoreOps.secretMappingsFileSet
 *
 * The secret mappings as a file set (`pullSecretMappingsConfig`, `pushSecretMappingsConfig`, `splitSecretMappingsConfig` and
 * `mergeSecretMappingsConfig` in `src/ops/SecretStoreOps.ts`). The shared suite of the types that are visited by realm
 * (`ConfigTypeRegistry.realmLists.unit.test.ts`) is built on the folders and the key sets of the agents, so this file holds the
 * tests of this type: its descriptor, its golden folder, the requests that the command line made for these mappings before the
 * move (the list of realms, one list of the store `ESV` for each realm, one `PUT` for each mapping, `_rev` kept in the file and
 * not sent), the realms that fail or are refused, the ids and the names of the files, the root realm, and the texts that hold `${`.
 *
 * Hermetic: made-up mappings, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrodoLib } from '../lib/FrodoLib';
import {
  amRealm,
  listAnswer,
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
  mergeSecretMappingsConfig,
  pullSecretMappingsConfig,
  pushSecretMappingsConfig,
  secretMappingsConfigType,
  splitSecretMappingsConfig,
} from './SecretStoreOps';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'secret-mappings'
);
const ENTITIES: Record<string, Record<string, unknown>[]> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);

const STORE = 'secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV';
const LIST = (realm: string) =>
  `GET ${amRealm(realm)}/realm-config/${STORE}/mappings?_queryFilter=true`;
const PUT = (realm: string, id: string) =>
  `PUT ${amRealm(realm)}/realm-config/${STORE}/mappings/${id}`;
const FOLDER = (realm: string) => `realms/${realm}/secret-mappings`;
const file = (id: string, more: Record<string, unknown> = {}) =>
  `${JSON.stringify({ _id: id, secretId: id, ...more })}\n`;

/** The routes of a tenant that has the golden mappings in two realms. */
const goldenRoutes = () => ({
  [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
  [LIST('alpha')]: listAnswer(...ENTITIES.alpha),
  [LIST('bravo')]: listAnswer(...ENTITIES.bravo),
});

describe('the descriptor', () => {
  it('lists the secret mappings with the fields that their owner gave them: Cloud only, a realm each, static, the 25th of the pull and the 24th of the static list', () => {
    expect(secretMappingsConfigType).toEqual({
      key: 'secret-mappings',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud'],
      exportOrder: 250,
      importOrder: 240,
      pull: pullSecretMappingsConfig,
      push: pushSecretMappingsConfig,
    });
  });
});

describe('the split', () => {
  it('gives the golden folder byte for byte: one file for each mapping, `_rev` kept, the modified property left out, `${` escaped', () => {
    const result = splitSecretMappingsConfig({ mappings: ENTITIES });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('owns the folder of every realm that was split, also when the realm has no mapping', () => {
    const result = splitSecretMappingsConfig({
      mappings: { alpha: [], bravo: [] },
    });

    expect(result.fileSet.files).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([
      FOLDER('alpha'),
      FOLDER('bravo'),
    ]);
  });

  it('names the file of an id after the id, and writes the characters that a file name cannot have as %XX (a colon after a drive letter, say)', () => {
    const result = splitSecretMappingsConfig({
      mappings: { alpha: [{ _id: 'am.a b' }, { _id: 'am.AC:x' }] },
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('alpha')}/am.AC%3Ax.json`,
      `${FOLDER('alpha')}/am.a b.json`,
    ]);
  });

  it('cuts the name of a long id and ends it with a checksum of the whole id, and keeps the id in the file', () => {
    const id = `am.${'long'.repeat(80)}`;

    const result = splitSecretMappingsConfig({
      mappings: { alpha: [{ _id: id, secretId: id }] },
    });

    expect(result.findings).toEqual([]);
    const [written] = result.fileSet.files;
    expect(written.path).toMatch(/\/[^/]{1,255}~[0-9a-f]{8}\.json$/);
    expect(written.path.endsWith(`${id}.json`)).toBe(false);
    expect(JSON.parse(written.content)._id).toBe(id);
  });

  it('writes nothing for an id that is not one name, or holds `${`, and says so with a finding that does not hold the id', () => {
    const result = splitSecretMappingsConfig({
      mappings: {
        alpha: [
          { _id: '../x' },
          { _id: 'a/b' },
          { _id: '${NAME}' },
          { _id: 'am.ok' },
        ],
      },
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('alpha')}/am.ok.json`,
    ]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', 'alpha/${NAME}'],
      ['refused', 'alpha/../x'],
      ['refused', 'alpha/a/b'],
    ]);
    for (const finding of result.findings) {
      expect(finding.message).not.toContain('../x');
      expect(finding.message).not.toContain('a/b');
      expect(finding.message).not.toContain('NAME');
    }
  });

  it('reports two ids that have one file name on a file system that ignores case: the id that sorts first keeps it', () => {
    const result = splitSecretMappingsConfig({
      mappings: { alpha: [{ _id: 'am.Zion' }, { _id: 'am.zion' }] },
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('alpha')}/am.Zion.json`,
    ]);
    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'alpha/am.zion',
        firstId: 'alpha/am.Zion',
        message: 'another object has the same file name',
      },
    ]);
  });

  it.each([
    ['Alpha', 'alpha', 'alpha'],
    ['alpha', '/alpha', 'alpha'],
  ])(
    'gives a collision for the realm %s whose folder is the folder of the realm %s, writes the first and owns the folder of the first only, and does not throw',
    (first, second, secondFolder) => {
      const result = splitSecretMappingsConfig({
        mappings: {
          [first]: [{ _id: 'am.one' }],
          bravo: [{ _id: 'am.two' }],
          [second]: [{ _id: 'am.three' }],
        },
      });

      expect(result.fileSet.files.map((f) => f.path)).toEqual([
        `${FOLDER(first)}/am.one.json`,
        `${FOLDER('bravo')}/am.two.json`,
      ]);
      expect(result.fileSet.ownedFolders).toEqual([
        FOLDER(first),
        FOLDER('bravo'),
      ]);
      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: secondFolder,
          firstId: first,
          message: 'another realm has the same file name',
        },
      ]);
    }
  );

  it('gives a collision for a realm that has no mapping, when its folder is the folder of an earlier realm that has one', () => {
    const result = splitSecretMappingsConfig({
      mappings: { Alpha: [{ _id: 'am.one' }], alpha: [] },
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('Alpha')}/am.one.json`,
    ]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER('Alpha')]);
    expect(
      result.findings.map(({ kind, id, firstId }) => [kind, id, firstId])
    ).toEqual([['collision', 'alpha', 'Alpha']]);
  });

  it('reports an entry that is not an object that holds an id as unreadable', () => {
    const result = splitSecretMappingsConfig({
      mappings: { alpha: ['text', {}, null, { _id: 'am.ok' }] },
    });

    expect(result.fileSet.files).toHaveLength(1);
    expect(result.findings.map(({ kind }) => kind)).toEqual([
      'unreadable',
      'unreadable',
      'unreadable',
    ]);
  });
});

describe('against the file that the command line writes', () => {
  it('gives the bytes of `saveJsonToFile` with `_rev` kept and no envelope, for each mapping of the golden entities that has no `${`', () => {
    let compared = 0;
    for (const [realm, mappings] of Object.entries(ENTITIES)) {
      for (const mapping of mappings) {
        const given = JSON.parse(
          JSON.stringify(mapping).replace(/\$\{([^}]*)\}/g, '$1')
        );
        const folder = mkdtempSync(join(tmpdir(), 'secret-mappings-'));
        try {
          const target = join(folder, 'x.json');
          saveJsonToFile({
            data: given,
            filename: target,
            includeMeta: false,
            keepRev: true,
            state: newState(),
          });

          const [file] = splitSecretMappingsConfig({
            mappings: { [realm]: [given] },
          }).fileSet.files;

          expect(file.content).toBe(readFileSync(target, 'utf8'));
          compared += 1;
        } finally {
          rmSync(folder, { recursive: true, force: true });
        }
      }
    }
    expect(compared).toBe(4);
  });
});

describe('the pull', () => {
  it('reads the list of realms, then the list of the store ESV once for each realm except the root realm, in that order, and gives the golden folder', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullSecretMappingsConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([REALMS_ROUTE, LIST('alpha'), LIST('bravo')]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('reads the list of realms of a deployment that is not Cloud with the root realm in it, and makes no request for the root realm', async () => {
    const tenant = routedTenant(goldenRoutes(), { deployment: 'forgeops' });

    const result = await pullSecretMappingsConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([REALMS_ROUTE, LIST('alpha'), LIST('bravo')]);
    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'root',
        message: 'the realm does not offer this type of object',
      },
    ]);
    expect(result.fileSet.files).toHaveLength(4);
  });

  it('reads one realm without reading the list of realms', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullSecretMappingsConfig({
      realm: 'bravo',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([LIST('bravo')]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('bravo')}/am.authentication.nodes.persistentcookie.encryption.json`,
    ]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER('bravo')]);
  });

  it('answers the root realm of a Cloud deployment with a notice and sends no request', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullSecretMappingsConfig({
      realm: '/',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.fileSet.files).toEqual([]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['notice', 'root'],
    ]);
  });

  it('turns the failure of one realm into one finding that names the realm with the status and the combined message, pulls the others, and owns no folder for the failed realm', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [LIST('alpha')]: { status: 500, data: { message: 'boom' } },
    });

    const result = await pullSecretMappingsConfig({ state: tenant.state });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER('bravo')}/am.authentication.nodes.persistentcookie.encryption.json`,
    ]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER('bravo')]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      kind: 'unreadable',
      id: 'alpha',
    });
    expect(result.findings[0].message).toContain('HTTP 500');
  });

  it.each([
    ['Alpha', 'alpha', 'alpha'],
    ['alpha', '/alpha', 'alpha'],
  ])(
    'gives a collision for the realm %s whose folder is the folder of the realm %s, reads both, writes the first and the other realms, and does not throw',
    async (first, second, secondFolder) => {
      const tenant = routedTenant({
        [REALMS_ROUTE]: realmsAnswer('/', first, 'bravo', second),
        [LIST(first)]: listAnswer(...ENTITIES.alpha),
        [LIST('bravo')]: listAnswer(...ENTITIES.bravo),
        [LIST(secondFolder)]: listAnswer(...ENTITIES.alpha),
      });

      const result = await pullSecretMappingsConfig({ state: tenant.state });

      expect(tenant.seen()).toEqual([
        REALMS_ROUTE,
        LIST(first),
        LIST('bravo'),
        LIST(secondFolder),
      ]);
      expect([
        ...new Set(result.fileSet.files.map((f) => f.path.split('/')[1])),
      ]).toEqual([first, 'bravo']);
      expect(result.fileSet.ownedFolders).toEqual([
        FOLDER(first),
        FOLDER('bravo'),
      ]);
      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: secondFolder,
          firstId: first,
          message: 'another realm has the same file name',
        },
      ]);
    }
  );

  it('gives one finding that names the list when the list of realms cannot be read, and no file set to clean', async () => {
    const tenant = routedTenant({
      [REALMS_ROUTE]: { status: 403, data: { message: 'no' } },
    });

    const result = await pullSecretMappingsConfig({ state: tenant.state });

    expect(result.fileSet.files).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'realms',
        message: 'the list of realms could not be read (HTTP 403)',
      },
    ]);
  });

  it('does not take an answer that holds no list for an empty list: the realm is unreadable and owns no folder', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [LIST('alpha')]: { data: { message: 'not a page' } },
    });

    const result = await pullSecretMappingsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', 'alpha'],
    ]);
  });

  it('refuses a realm that is not a name before any request, and reads the others', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [REALMS_ROUTE]: realmsAnswer(
        'alpha',
        '..',
        '../x',
        'a%2fb',
        ';x',
        '${REALM}'
      ),
    });

    const result = await pullSecretMappingsConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([REALMS_ROUTE, LIST('alpha')]);
    expect(result.findings.map(({ kind }) => kind)).toEqual([
      'refused',
      'refused',
      'refused',
      'refused',
      'refused',
    ]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER('alpha')]);
  });

  it('sends nothing with a token of another scope: the realm is a finding and no request goes out', async () => {
    const tenant = routedTenant(goldenRoutes(), { scope: 'fr:idm:*' });

    const result = await pullSecretMappingsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', 'alpha'],
    ]);
  });

  it('leaves the realm of the state as the caller had it, also when a realm fails', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [LIST('bravo')]: { status: 500, data: {} },
    });
    tenant.state.setRealm('zion');

    await pullSecretMappingsConfig({ state: tenant.state });

    expect(tenant.state.getRealm()).toBe('zion');
  });
});

describe('the merge', () => {
  it('reads only the .json files of the folder of each realm, in the order of their paths', async () => {
    const merged = await mergeSecretMappingsConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/b.json`]: file('am.b'),
        [`${FOLDER('alpha')}/a.json`]: file('am.a'),
        [`${FOLDER('alpha')}/notes.txt`]: 'not json',
        [`${FOLDER('bravo')}/c.json`]: file('am.c'),
      }),
      state: routedTenant({}).state,
    });

    expect(Object.keys(merged)).toEqual(['alpha', 'bravo']);
    expect(merged.alpha.map((read) => read.id)).toEqual(['am.a', 'am.b']);
    expect(merged.bravo.map((read) => read.id)).toEqual(['am.c']);
  });

  it('refuses a file whose id is not one name, with an error that never holds the id', async () => {
    const merged = await mergeSecretMappingsConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/x.json`]: file('../managed/x'),
      }),
      realm: 'alpha',
      state: routedTenant({}).state,
    });

    expect(merged.alpha).toHaveLength(1);
    expect(merged.alpha[0].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(merged.alpha[0].error)).not.toContain('managed');
    expect(merged.alpha[0].id).toBe(`${FOLDER('alpha')}/x.json`);
  });
});

describe('the push', () => {
  /** The files of the golden folder, as a reader has them. */
  const goldenFiles = (): Record<string, string> => {
    const split = splitSecretMappingsConfig({ mappings: ENTITIES });
    return Object.fromEntries(
      split.fileSet.files.map((f) => [f.path, f.content])
    );
  };

  it('writes each mapping of every realm with one PUT to the url of its secretId, in the order of the realms and the ids, without a request for the list of realms', async () => {
    const tenant = routedTenant({
      '*': { status: 200, data: {} },
    });
    tenant.route({ 'PUT *': { status: 200, data: {} } });

    const outcomes = await pushSecretMappingsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      PUT(
        'alpha',
        'am.applications.agents.remote.consent.request.signing.ES256'
      ),
      PUT('alpha', 'am.services.oauth2.oidc.signing.RSA'),
      PUT('alpha', 'am.services.zion.worker.credential'),
      PUT('bravo', 'am.authentication.nodes.persistentcookie.encryption'),
    ]);
    expect(outcomes).toEqual([
      {
        id: 'alpha/am.applications.agents.remote.consent.request.signing.ES256',
      },
      { id: 'alpha/am.services.oauth2.oidc.signing.RSA' },
      { id: 'alpha/am.services.zion.worker.credential' },
      { id: 'bravo/am.authentication.nodes.persistentcookie.encryption' },
    ]);
  });

  it('sends the body of the file without `_rev`, keeps `_id`, `_type` and `secretId`, and reads the escaped `${` as text', async () => {
    const tenant = routedTenant({ 'PUT *': { status: 200, data: {} } });

    await pushSecretMappingsConfig({
      reader: readerOf(goldenFiles()),
      realm: 'alpha',
      state: tenant.state,
    });

    const bodies = tenant.requests().map(({ body }) => body as never);
    const signing = bodies.find(
      (body: Record<string, unknown>) =>
        body._id ===
        'am.applications.agents.remote.consent.request.signing.ES256'
    ) as Record<string, unknown>;
    expect(signing).toEqual({
      _id: 'am.applications.agents.remote.consent.request.signing.ES256',
      _type: { _id: 'mappings', collection: true, name: 'Mappings' },
      aliases: ['esv-matrix-signing-${HOST}', 'Schlüssel für Signatur'],
      secretId: 'am.applications.agents.remote.consent.request.signing.ES256',
    });
    for (const body of bodies) {
      expect(Object.keys(body)).not.toContain('_rev');
    }
  });

  it('pushes the realm that was asked for and no other', async () => {
    const tenant = routedTenant({ 'PUT *': { status: 200, data: {} } });

    const outcomes = await pushSecretMappingsConfig({
      reader: readerOf(goldenFiles()),
      realm: 'bravo',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      PUT('bravo', 'am.authentication.nodes.persistentcookie.encryption'),
    ]);
    expect(outcomes).toHaveLength(1);
  });

  it('makes the root realm of a Cloud deployment no request and no outcome, and answers the root realm of another deployment with one outcome that is skipped and not an error', async () => {
    const files = {
      'realms/root/secret-mappings/a.json': file('am.a'),
      [`${FOLDER('alpha')}/b.json`]: file('am.b'),
    };
    const cloud = routedTenant({ 'PUT *': { status: 200, data: {} } });
    const onCloud = await pushSecretMappingsConfig({
      reader: readerOf(files),
      state: cloud.state,
    });
    const other = routedTenant(
      { 'PUT *': { status: 200, data: {} } },
      { deployment: 'forgeops' }
    );
    const onForgeOps = await pushSecretMappingsConfig({
      reader: readerOf(files),
      state: other.state,
    });

    expect(cloud.seen()).toEqual([PUT('alpha', 'am.b')]);
    expect(onCloud).toEqual([{ id: 'alpha/am.b' }]);
    expect(other.seen()).toEqual([PUT('alpha', 'am.b')]);
    expect(onForgeOps).toEqual([
      { id: 'root', skipped: 'the realm does not offer this type of object' },
      { id: 'alpha/am.b' },
    ]);
  });

  it('sends nothing for a file whose secretId is not its _id, or whose _id is not one name, and the error never holds either', async () => {
    const tenant = routedTenant({ 'PUT *': { status: 200, data: {} } });

    const outcomes = await pushSecretMappingsConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/a.json`]: file('am.a', {
          secretId: 'am.zz-leaked-secret-id',
        }),
        [`${FOLDER('alpha')}/b.json`]: file('../managed/y'),
        [`${FOLDER('alpha')}/c.json`]: `${JSON.stringify({ _id: 'am.c' })}\n`,
        [`${FOLDER('alpha')}/d.json`]: file('am.d'),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('alpha', 'am.d')]);
    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/am.a', true],
      ['alpha/am.c', true],
      ['alpha/am.d', false],
      [`${FOLDER('alpha')}/b.json`, true],
    ]);
    for (const outcome of outcomes.filter(({ error }) => error)) {
      expect(everythingOf(outcome.error)).not.toContain('zz-leaked');
      expect(everythingOf(outcome.error)).not.toContain('managed/y');
    }
  });

  it('does not push the later of two files whose ids differ only in case, and says which file is the earlier', async () => {
    const tenant = routedTenant({ 'PUT *': { status: 200, data: {} } });

    const outcomes = await pushSecretMappingsConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/a.json`]: file('am.Zion'),
        [`${FOLDER('alpha')}/b.json`]: file('am.zion'),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('alpha', 'am.Zion')]);
    const failed = outcomes.find(({ error }) => error);
    expect(failed?.id).toBe(`${FOLDER('alpha')}/b.json`);
    expect(everythingOf(failed?.error)).toContain(`${FOLDER('alpha')}/a.json`);
  });

  it('makes a mapping that the tenant refuses the error of its outcome and pushes the others', async () => {
    const tenant = routedTenant({
      [PUT('alpha', 'am.a')]: { status: 500, data: { message: 'boom' } },
      [PUT('alpha', 'am.b')]: { status: 200, data: {} },
    });

    const outcomes = await pushSecretMappingsConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/a.json`]: file('am.a'),
        [`${FOLDER('alpha')}/b.json`]: file('am.b'),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('alpha', 'am.a'), PUT('alpha', 'am.b')]);
    expect(outcomes[0].id).toBe('alpha/am.a');
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(outcomes[1]).toEqual({ id: 'alpha/am.b' });
  });

  it('fills the placeholders of a file from the state, and fails the file whose placeholder has no value without showing a value', async () => {
    const tenant = routedTenant({ 'PUT *': { status: 200, data: {} } });
    tenant.state.setEnv('ALIAS', 'esv-filled-by-the-state');

    const outcomes = await pushSecretMappingsConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/a.json`]: file('am.a', {
          aliases: ['${ALIAS}'],
        }),
        [`${FOLDER('alpha')}/b.json`]: file('am.b', {
          aliases: ['${GONE}'],
        }),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.requests().map(({ body }) => body)).toEqual([
      {
        _id: 'am.a',
        aliases: ['esv-filled-by-the-state'],
        secretId: 'am.a',
      },
    ]);
    expect(outcomes[1].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[1].error)).not.toContain(
      'esv-filled-by-the-state'
    );
  });

  it('sends nothing with a token of another scope', async () => {
    const tenant = routedTenant(
      { 'PUT *': { status: 200, data: {} } },
      { scope: 'fr:idm:*' }
    );

    const outcomes = await pushSecretMappingsConfig({
      reader: readerOf({ [`${FOLDER('alpha')}/a.json`]: file('am.a') }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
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
      pushSecretMappingsConfig({ reader, state: tenant.state })
    ).rejects.toBeInstanceOf(Error);
  });
});

describe('a pull then a push of the texts that hold `${`', () => {
  it.each(ROUND_TRIP_TEXTS)(
    'gives back the alias that holds $name',
    async ({ text, state: values, afterImport }) => {
      void afterImport;
      const answered = {
        _id: 'am.a',
        _rev: '1',
        aliases: [text],
        secretId: 'am.a',
      };
      const pulled = splitSecretMappingsConfig({
        mappings: { alpha: [answered] },
      });
      const tenant = routedTenant({ 'PUT *': { status: 200, data: {} } });
      // a `${NAME}` that the state holds is filled by the push, as the push of the command line did
      if (values) tenant.state.setEnvs(values);

      await pushSecretMappingsConfig({
        reader: readerOf(
          Object.fromEntries(
            pulled.fileSet.files.map((f) => [f.path, f.content])
          )
        ),
        realm: 'alpha',
        state: tenant.state,
      });

      const [sent] = tenant.requests().map(({ body }) => body as never);
      // a push reads `\\${` as text, and it fills a `${NAME}` that the state holds only when the pull wrote it unescaped, which a pull never does
      expect((sent as { aliases: string[] }).aliases).toEqual([text]);
    }
  );
});

describe('the methods of the facade use the state of their instance', () => {
  it('pull and push go through the instance that they are called on', async () => {
    const library = FrodoLib({
      host: 'https://openam-facade-4.example.com/am',
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta({
      access_token: 'sample-bearer-token',
      token_type: 'Bearer',
      scope: 'fr:am:*',
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    const tenant = routedTenant({
      ...goldenRoutes(),
      'PUT *': { status: 200, data: {} },
    });

    const pulled = await library.secretStore.pullSecretMappingsConfig('bravo');
    const pushed = await library.secretStore.pushSecretMappingsConfig(
      readerOf(
        Object.fromEntries(pulled.fileSet.files.map((f) => [f.path, f.content]))
      ),
      'bravo'
    );

    expect(tenant.seen()).toEqual([
      LIST('bravo'),
      PUT('bravo', 'am.authentication.nodes.persistentcookie.encryption'),
    ]);
    expect(pushed).toEqual([
      { id: 'bravo/am.authentication.nodes.persistentcookie.encryption' },
    ]);
  });
});
