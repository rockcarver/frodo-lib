/**
 * Run tests
 *
 *        npm run test:only -- src/ops/MappingOps.connectorMappingsFileSet
 *
 * What is true of the connector mappings as a file set, and of nothing else:
 *
 * - The pull gives one folder for each mapping, `sync/mappings/<name>/`, with `<name>.json` (`_rev` kept, the modified properties
 *   left out, the keys in order, every `${` escaped) and one file for each script of the top level of the mapping,
 *   `<name>.<member>.js` (the source as it is), and owns the folder `sync/mappings` unless a mapping of the tenant could not be
 *   written. The golden folder is what a pull must write for three sample mappings, byte for byte; its files were derived by a
 *   script that does not use the code under test.
 * - By default the pull sends the two requests of `readMappings`; with `legacyOnly` it sends one, and writes the entries of the
 *   `sync` configuration as they are stored.
 * - A new mapping and a legacy mapping of one name are a `collision` and the legacy one is written.
 * - The push reads the folders in the order of their names, and writes each mapping by the `_id` that its file holds (none:
 *   legacy), and deletes nothing. A legacy mapping is written into the `sync` configuration as it is stored: the entry that has
 *   its name is replaced or the mapping is added, and every other entry and every other property is written back as it was read. A file that cannot be used, an `_id` that is not the one of its name and a
 *   name that cannot be the name of a mapping configuration are the error of their own outcome and send no request.
 * - With `replaceAll` the push sends one `PUT config/sync` of `{ _id: 'sync', mappings }` in the order of the folder names, and
 *   sends nothing when a folder cannot be used, when a folder is a new mapping, or when the file set holds no mapping.
 *
 * Hermetic: made-up data and the golden folder, no tenant, no recording. The sample host is `https://openam-matrix.example.com/am`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frodo, FrodoLib } from '../lib/FrodoLib';
import { resolveCapabilityMeta } from '../mcp/CapabilityMetadata';
import { routedTenant } from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  countingReader,
  everythingOf,
  facadePaths,
  filesBelow,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { getHelpMetadata } from '../utils/HelpUtils';
import { FrodoError } from './FrodoError';
import {
  connectorMappingsConfigType,
  deleteMapping,
  mergeConnectorMappingsConfig,
  pullConnectorMappingsConfig,
  pushConnectorMappingsConfig,
  splitConnectorMappingsConfig,
} from './MappingOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/connector-mappings', import.meta.url)
);
const FOLDER = 'sync/mappings';
const SYNC = 'GET /openidm/config/sync';
const PUT_SYNC = 'PUT /openidm/config/sync';
/** The list read of the mappings that are configurations of their own. */
const LIST = "GET /openidm/config?_queryFilter=_id%20sw%20'mapping'";

const ZION = 'systemZionAccounts_managedUser';
const MATRIX = 'managedUser_systemMatrixAccounts';
const TRINITY = 'systemTrinityGroups_managedRole';

/** The mappings as the tenant answers (with the `_id` and the `syncAfter` that `readMappings` derives): the entities of the golden folder. */
const entities = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

/** An entry of the `sync` configuration as it is stored: without the `_id` and the `syncAfter` that the library derives. */
const stored = (entity: Record<string, unknown>) => {
  const { _id, syncAfter, ...rest } = entity;
  void _id;
  void syncAfter;
  return rest;
};
const legacyEntities = () =>
  entities().filter(({ _id }) => String(_id).startsWith('sync/'));
const newEntities = () =>
  entities().filter(({ _id }) => String(_id).startsWith('mapping/'));

/** A mapping with the members given. */
const mapping = (
  name: string,
  more: Record<string, unknown> = {}
): Record<string, unknown> => ({
  name,
  source: 'managed/alpha_user',
  target: 'system/zion/account',
  ...more,
});

/** A script as a pull takes it out of a mapping. */
const script = (source: string | string[]) => ({
  type: 'text/javascript',
  source,
});

/** The golden entity of the first legacy mapping as a push sends it: without the derived members, and the scripts of the top level are texts that end with the newline of their files. */
const zionAsPushed = () => ({
  ...stored(entities().find(({ name }) => name === ZION)!),
  correlationQuery: script(
    "var map = {'linkQualifier': 'default', 'expressionTree': {'all': ['userName']}};\nmap;\n"
  ),
  onCreate: script(
    "if (object.mail == null) {\n  object.mail = source.uid + '@zion.example.com';\n}\ntarget.cost = 'US${price}';\n"
  ),
  validSource: script('source.enabled === true\n'),
});

/** The text of a JSON file as a pull writes it. */
const jsonText = (value: unknown): string =>
  `${JSON.stringify(value, null, 2)}\n`;

const pathsOf = (fileSet: { files: { path: string }[] }): string[] =>
  fileSet.files.map((file) => file.path);

/** The tenant of a default pull: the `sync` configuration, and the list of the mapping configurations. */
const pullTenant = (
  sync: unknown = { _id: 'sync', mappings: legacyEntities().map(stored) },
  list: unknown[] = newEntities()
) =>
  routedTenant({
    [SYNC]: { data: sync },
    [LIST]: { data: { result: list } },
  });

describe('splitConnectorMappingsConfig', () => {
  it('gives the golden file set, byte for byte: a folder for each mapping with its JSON and its scripts, and the folder `sync/mappings` owned', () => {
    const result = splitConnectorMappingsConfig(entities());

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
    expect(result.findings).toEqual([]);
  });

  it('takes out the script of a member of the top level and leaves a reference in its place: a list of lines joined, a text as it is, a newline added when it has none, and a `${` in a script as it is', () => {
    const { fileSet } = splitConnectorMappingsConfig([
      mapping('zion', {
        onCreate: script(['a ${x}', 'b']),
        onUpdate: script('c\n'),
        onDelete: script('d'),
      }),
    ]);

    expect(
      Object.fromEntries(fileSet.files.map((f) => [f.path, f.content]))
    ).toEqual({
      [`${FOLDER}/zion/zion.json`]: jsonText({
        name: 'zion',
        onCreate: { file: 'zion.onCreate.js', type: 'text/javascript' },
        onDelete: { file: 'zion.onDelete.js', type: 'text/javascript' },
        onUpdate: { file: 'zion.onUpdate.js', type: 'text/javascript' },
        source: 'managed/alpha_user',
        target: 'system/zion/account',
      }),
      [`${FOLDER}/zion/zion.onCreate.js`]: 'a ${x}\nb\n',
      [`${FOLDER}/zion/zion.onDelete.js`]: 'd\n',
      [`${FOLDER}/zion/zion.onUpdate.js`]: 'c\n',
    });
  });

  it('leaves in place what a pull does not take out: a script below the top level, a script with no source, and a reference to a file of the server', () => {
    const inline = {
      properties: [{ target: 'a', transform: script('x') }],
      onDelete: { type: 'text/javascript', source: '' },
      result: { type: 'text/javascript', file: 'script/matrix.js' },
      correlation: { type: 'text/groovy', source: 'y' },
    };
    const { fileSet } = splitConnectorMappingsConfig([mapping('zion', inline)]);

    expect(pathsOf(fileSet)).toEqual([`${FOLDER}/zion/zion.json`]);
    expect(JSON.parse(fileSet.files[0].content)).toMatchObject(inline);
  });

  it('writes an entry of the `sync` configuration as it is stored: no `_id` and no `syncAfter` is made for it', () => {
    const { fileSet } = splitConnectorMappingsConfig(
      legacyEntities().map(stored)
    );

    for (const file of fileSet.files.filter((f) => f.path.endsWith('.json'))) {
      const data = JSON.parse(file.content);
      expect(data).not.toHaveProperty('_id');
      expect(data).not.toHaveProperty('syncAfter');
    }
    expect(fileSet.files).toHaveLength(5);
  });

  it('keeps `_rev` and leaves out the modified properties, at the top level and below it', () => {
    const { fileSet } = splitConnectorMappingsConfig([
      mapping('zion', {
        _rev: '7-sample',
        lastChangedBy: 'someone',
        properties: [{ target: 'a', createdBy: 'someone' }],
      }),
    ]);

    expect(JSON.parse(fileSet.files[0].content)).toEqual({
      _rev: '7-sample',
      name: 'zion',
      properties: [{ target: 'a' }],
      source: 'managed/alpha_user',
      target: 'system/zion/account',
    });
  });

  it('does not change what it is given', () => {
    const given = entities();
    const copy = structuredClone(given);

    splitConnectorMappingsConfig(given);

    expect(given).toEqual(copy);
  });

  it('owns the folder, empty, when the tenant has no mapping, and rejects an answer that holds no list', () => {
    expect(splitConnectorMappingsConfig([])).toEqual({
      fileSet: { files: [], ownedFolders: [FOLDER] },
      findings: [],
    });
    expect(() =>
      splitConnectorMappingsConfig({} as unknown as unknown[])
    ).toThrow(
      'Error reading the connector-mappings: the answer of the tenant holds no list'
    );
  });

  it('says `unreadable` for an entry that is not an object with a name that is a text, first and in the order of the answer, and owns no folder', () => {
    const { fileSet, findings } = splitConnectorMappingsConfig([
      mapping('zion'),
      null,
      { source: 'x' },
      { name: 7 },
      [],
      { name: '' },
    ]);

    expect(findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', undefined],
      ['unreadable', undefined],
      ['unreadable', undefined],
      ['unreadable', undefined],
      ['unreadable', undefined],
    ]);
    expect(pathsOf(fileSet)).toEqual([`${FOLDER}/zion/zion.json`]);
    expect(fileSet.ownedFolders).toEqual([]);
  });

  describe('the name of a mapping', () => {
    it('is the `name` and not the `_id`: the folder and the files are named after it', () => {
      const { fileSet } = splitConnectorMappingsConfig([
        mapping('zion', { _id: 'sync/other', onCreate: script('x') }),
      ]);

      expect(pathsOf(fileSet)).toEqual([
        `${FOLDER}/zion/zion.json`,
        `${FOLDER}/zion/zion.onCreate.js`,
      ]);
    });

    it('is written as `%XX` in the folder when it is not one name of a file, and is the name in the JSON all the same', () => {
      const { fileSet } = splitConnectorMappingsConfig([mapping('a/b')]);

      expect(pathsOf(fileSet)).toEqual([`${FOLDER}/a%2Fb/a%2Fb.json`]);
      expect(JSON.parse(fileSet.files[0].content).name).toBe('a/b');
    });

    it('is cut when it is long, once, with the longest ending of its files, so that the JSON and every script have one cut name and the reference names the script', () => {
      const long = `zion${'x'.repeat(300)}`;
      const { fileSet } = splitConnectorMappingsConfig([
        mapping(long, {
          onCreate: script('x'),
          onUpdateLongerMember: script('y'),
        }),
      ]);

      const [json, ...scripts] = fileSet.files;
      const folder = json.path.split('/')[2];
      expect(folder.length).toBeLessThan(long.length);
      expect(json.path).toBe(`${FOLDER}/${folder}/${folder}.json`);
      expect(scripts.map(({ path }) => path).sort()).toEqual([
        `${FOLDER}/${folder}/${folder}.onCreate.js`,
        `${FOLDER}/${folder}/${folder}.onUpdateLongerMember.js`,
      ]);
      expect(JSON.parse(json.content).onCreate.file).toBe(
        `${folder}.onCreate.js`
      );
      for (const { path } of fileSet.files) {
        expect(Buffer.byteLength(path.split('/')[3])).toBeLessThanOrEqual(255);
      }
    });

    it('gives two long names that start alike two folders', () => {
      const start = `zion${'x'.repeat(300)}`;
      const { fileSet, findings } = splitConnectorMappingsConfig([
        mapping(`${start}1`),
        mapping(`${start}2`),
      ]);

      expect(findings).toEqual([]);
      expect(new Set(pathsOf(fileSet).map((p) => p.split('/')[2])).size).toBe(
        2
      );
    });

    it('is written with `%3A` in the reference and in the file name of a script when it starts with a letter and a colon, which a reference may not', () => {
      const { fileSet } = splitConnectorMappingsConfig([
        mapping('a:b', { onCreate: script('x') }),
      ]);

      expect(pathsOf(fileSet).sort()).toEqual([
        `${FOLDER}/a:b/a%3Ab.onCreate.js`,
        `${FOLDER}/a:b/a:b.json`,
      ]);
      const json = fileSet.files.find(({ path }) => path.endsWith('.json'));
      expect(JSON.parse(json?.content ?? '{}').onCreate.file).toBe(
        'a%3Ab.onCreate.js'
      );
    });

    it('is refused for a mapping configuration when it is not one name of a request path, and is a folder for a legacy mapping all the same', () => {
      const { fileSet, findings } = splitConnectorMappingsConfig([
        mapping('a/b', { _id: 'mapping/a/b' }),
        mapping('c d ', { _id: 'mapping/c d ' }),
        mapping('..', { _id: 'mapping/..' }),
        mapping('e/f', { _id: 'sync/e/f' }),
      ]);

      expect(findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['refused', '..'],
        ['refused', 'a/b'],
        ['refused', 'c d '],
      ]);
      for (const { message } of findings) {
        expect(message).toBe(
          'its name is not a name that a mapping configuration can have'
        );
      }
      expect(pathsOf(fileSet)).toEqual([`${FOLDER}/e%2Ff/e%2Ff.json`]);
      expect(fileSet.ownedFolders).toEqual([]);
    });

    it('is refused when it holds a placeholder, with no value in the message', () => {
      const { findings } = splitConnectorMappingsConfig([mapping('a${X}b')]);

      expect(findings.map(({ kind }) => kind)).toEqual(['refused']);
    });
  });

  describe('a member that holds a script', () => {
    it('is refused, with its mapping and no other, when its name cannot be a name of a file', () => {
      const { fileSet, findings } = splitConnectorMappingsConfig([
        mapping('zion', { '..': script('x') }),
        mapping('matrix'),
      ]);

      expect(findings).toEqual([
        {
          kind: 'refused',
          id: 'zion',
          message:
            'a member that holds a script has a name that a file cannot have',
        },
      ]);
      expect(pathsOf(fileSet)).toEqual([`${FOLDER}/matrix/matrix.json`]);
      expect(fileSet.ownedFolders).toEqual([]);
    });

    it('is refused when its source is neither a text nor a list of texts', () => {
      const { findings } = splitConnectorMappingsConfig([
        mapping('zion', { onCreate: script(7 as never) }),
        mapping('matrix', { onCreate: script([1, 2] as never) }),
      ]);

      expect(findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['refused', 'matrix'],
        ['refused', 'zion'],
      ]);
      for (const { message } of findings) {
        expect(message).toBe(
          'a script of the mapping has a source that is not a text or a list of texts'
        );
      }
    });

    it('is refused when two members would have one file name, also on a file system that ignores case', () => {
      const { fileSet, findings } = splitConnectorMappingsConfig([
        mapping('zion', { 'a/b': script('x'), 'a%2Fb': script('y') }),
        mapping('trinity', { onCreate: script('x'), oncreate: script('y') }),
      ]);

      expect(findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['refused', 'trinity'],
        ['refused', 'zion'],
      ]);
      expect(fileSet.files).toEqual([]);
    });
  });

  describe('two entries with one name', () => {
    const legacy = mapping('zion', { _id: 'sync/zion', description: 'legacy' });
    const added = mapping('zion', {
      _id: 'mapping/zion',
      description: 'new',
    });

    it('write the legacy one of a legacy and a new mapping, say `collision` for the new one, whatever order the tenant answered in, and own no folder', () => {
      for (const answered of [
        [legacy, added],
        [added, legacy],
      ]) {
        const { fileSet, findings } = splitConnectorMappingsConfig(answered);

        expect(findings).toEqual([
          {
            kind: 'collision',
            id: 'zion',
            firstId: 'zion',
            message:
              'a mapping of the sync configuration has the same name: it is written, and the mapping configuration is not',
          },
        ]);
        expect(JSON.parse(fileSet.files[0].content).description).toBe('legacy');
        expect(fileSet.ownedFolders).toEqual([]);
      }
    });

    it('write the first of two legacy mappings, and say `collision` for the other', () => {
      const { fileSet, findings } = splitConnectorMappingsConfig([
        mapping('zion', { description: 'first' }),
        mapping('zion', { description: 'second' }),
      ]);

      expect(findings.map(({ kind }) => kind)).toEqual(['collision']);
      expect(JSON.parse(fileSet.files[0].content).description).toBe('first');
    });

    it('say `collision` for names that differ only in case, and keep the one that sorts first', () => {
      const { fileSet, findings } = splitConnectorMappingsConfig([
        mapping('Zion'),
        mapping('zion'),
      ]);

      expect(pathsOf(fileSet)).toEqual([`${FOLDER}/Zion/Zion.json`]);
      expect(findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['collision', 'zion'],
      ]);
    });

    it('put the finding of the collision of a legacy and a new mapping among the others in the order of the names', () => {
      const { findings } = splitConnectorMappingsConfig([
        mapping('b/c', { _id: 'mapping/b/c' }),
        mapping('a', { _id: 'mapping/a' }),
        mapping('a', { _id: 'sync/a' }),
        { nothing: true },
      ]);

      expect(findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['unreadable', undefined],
        ['collision', 'a'],
        ['refused', 'b/c'],
      ]);
    });
  });
});

describe('pullConnectorMappingsConfig', () => {
  it('sends the two requests of `readMappings` by default, the `sync` configuration and the list of the mapping configurations, and gives the golden file set', async () => {
    const tenant = pullTenant();

    const result = await pullConnectorMappingsConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([SYNC, LIST]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('writes the `_id` and the `syncAfter` that `readMappings` derives for the legacy mappings, and the `_id` of the new ones', async () => {
    const tenant = pullTenant();

    const { fileSet } = await pullConnectorMappingsConfig({
      state: tenant.state,
    });

    const data = Object.fromEntries(
      fileSet.files
        .filter(({ path }) => path.endsWith('.json'))
        .map(({ path, content }) => [path, JSON.parse(content)])
    );
    expect(data[`${FOLDER}/${ZION}/${ZION}.json`]).toMatchObject({
      _id: `sync/${ZION}`,
      syncAfter: [],
    });
    expect(data[`${FOLDER}/${TRINITY}/${TRINITY}.json`]).toMatchObject({
      _id: `sync/${TRINITY}`,
      syncAfter: [ZION],
    });
    expect(data[`${FOLDER}/${MATRIX}/${MATRIX}.json`]._id).toBe(
      `mapping/${MATRIX}`
    );
  });

  it('sends the one request for the `sync` configuration with `legacyOnly`, and writes the entries as they are stored', async () => {
    const tenant = routedTenant({
      [SYNC]: { data: { _id: 'sync', mappings: legacyEntities().map(stored) } },
    });

    const { fileSet, findings } = await pullConnectorMappingsConfig({
      legacyOnly: true,
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([SYNC]);
    expect(findings).toEqual([]);
    expect(pathsOf(fileSet)).toEqual(
      expect.arrayContaining([
        `${FOLDER}/${ZION}/${ZION}.json`,
        `${FOLDER}/${TRINITY}/${TRINITY}.json`,
      ])
    );
    expect(pathsOf(fileSet).some((path) => path.includes(MATRIX))).toBe(false);
    const json = fileSet.files.find(({ path }) =>
      path.endsWith(`${ZION}.json`)
    );
    const data = JSON.parse(json?.content ?? '{}');
    expect(data).not.toHaveProperty('_id');
    expect(data).not.toHaveProperty('syncAfter');
    expect(data.name).toBe(ZION);
  });

  it('is told of an entry that is not an object with `legacyOnly` (the other read drops it, as `readSyncMappings` does)', async () => {
    const sync = { _id: 'sync', mappings: [null, mapping('zion')] };

    const only = await pullConnectorMappingsConfig({
      legacyOnly: true,
      state: pullTenant(sync).state,
    });
    const both = await pullConnectorMappingsConfig({
      state: pullTenant(sync, []).state,
    });

    expect(only.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
    expect(only.fileSet.ownedFolders).toEqual([]);
    expect(both.findings).toEqual([]);
    expect(pathsOf(both.fileSet)).toEqual([`${FOLDER}/zion/zion.json`]);
  });

  it.each([true, false])(
    'owns the folder, empty, for a tenant that has no `sync` configuration (the answer is 404), with legacyOnly %s',
    async (legacyOnly) => {
      const tenant = routedTenant({
        [SYNC]: { status: 404, data: { message: 'Not Found' } },
        [LIST]: { data: { result: [] } },
      });

      const result = await pullConnectorMappingsConfig({
        legacyOnly,
        state: tenant.state,
      });

      expect(result).toEqual({
        fileSet: { files: [], ownedFolders: [FOLDER] },
        findings: [],
      });
    }
  );

  it.each([true, false])(
    'rejects for a `sync` configuration that holds no list of mappings, and gives no file set, with legacyOnly %s',
    async (legacyOnly) => {
      for (const sync of [{ _id: 'sync' }, { mappings: {} }, '<html>']) {
        const tenant = pullTenant(sync);

        await expect(
          pullConnectorMappingsConfig({ legacyOnly, state: tenant.state })
        ).rejects.toThrow(/Error reading (sync )?mappings/);
      }
    }
  );

  it('rejects for an answer of the list read that holds no list, as an empty file set that owns the folder would let a caller that cleans remove every mapping', async () => {
    for (const data of [{}, '<html>bad gateway</html>', { result: {} }]) {
      const tenant = routedTenant({
        [SYNC]: { data: { _id: 'sync', mappings: [] } },
        [LIST]: { data },
      });

      await expect(
        pullConnectorMappingsConfig({ state: tenant.state })
      ).rejects.toThrow('Error reading mappings');
    }
  });

  it('rejects with the error of the read, for the `sync` configuration and for the list, and for the one request of legacyOnly', async () => {
    const failing = {
      status: 500,
      data: { message: 'boom' },
    };
    for (const [routes, legacyOnly] of [
      [{ [SYNC]: failing }, true],
      [{ [SYNC]: failing }, false],
      [
        { [SYNC]: { data: { _id: 'sync', mappings: [] } }, [LIST]: failing },
        false,
      ],
    ] as const) {
      const tenant = routedTenant({ ...routes });

      const rejection = await pullConnectorMappingsConfig({
        legacyOnly,
        state: tenant.state,
      }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(rejection).toBeInstanceOf(FrodoError);
      expect(everythingOf(rejection)).toContain('500');
    }
  });

  it('rejects for a tenant that answers 404 to the list read and not to the `sync` configuration: a 404 for the list is no list', async () => {
    const tenant = routedTenant({
      [SYNC]: { data: { _id: 'sync', mappings: [] } },
      [LIST]: { status: 404, data: { message: 'Not Found' } },
    });

    await expect(
      pullConnectorMappingsConfig({ state: tenant.state })
    ).rejects.toBeInstanceOf(FrodoError);
  });
});

describe('mergeConnectorMappingsConfig', () => {
  it('reads the folders in the order of their names, with the name that the file holds and never the name of the folder, and puts the text of each script in the place of its reference', async () => {
    const tenant = routedTenant({});
    tenant.state.setEnv('HOST', 'zion.example.com');

    const reads = await mergeConnectorMappingsConfig({
      reader: readerOf({
        [`${FOLDER}/b/b.json`]: jsonText(
          mapping('renamed', {
            onCreate: { type: 'text/javascript', file: 'b.onCreate.js' },
          })
        ),
        [`${FOLDER}/b/b.onCreate.js`]: 'return 1;\n',
        [`${FOLDER}/a/a.json`]: jsonText(
          mapping('zion', { description: 'https://${HOST}/' })
        ),
      }),
      state: tenant.state,
    });

    expect(reads.map(({ id, path }) => [id, path])).toEqual([
      ['zion', `${FOLDER}/a/a.json`],
      ['renamed', `${FOLDER}/b/b.json`],
    ]);
    expect(reads[0].object?.description).toBe('https://zion.example.com/');
    expect(reads[1].object?.onCreate).toEqual({
      type: 'text/javascript',
      source: 'return 1;\n',
    });
  });

  it('lists the one folder and the folders below it, and reads the JSON and the scripts that it refers to, and nothing else', async () => {
    const { reader, asked } = countingReader({
      [`${FOLDER}/a/a.json`]: jsonText(
        mapping('a', {
          onCreate: { type: 'text/javascript', file: 'a.onCreate.js' },
        })
      ),
      [`${FOLDER}/a/a.onCreate.js`]: 'x',
      [`${FOLDER}/a/notes.txt`]: 'not read',
      'sync/connectors/c.json': '{}',
    });

    await mergeConnectorMappingsConfig({
      reader,
      state: routedTenant({}).state,
    });

    expect(asked.listed).toEqual([FOLDER]);
    expect(asked.read).toEqual([
      `${FOLDER}/a/a.json`,
      `${FOLDER}/a/a.onCreate.js`,
    ]);
  });

  it('leaves a script that names a file of the server as it is, and does not read a file for it', async () => {
    const { reader, asked } = countingReader({
      [`${FOLDER}/a/a.json`]: jsonText(
        mapping('a', {
          result: { type: 'text/javascript', file: 'script/matrix.js' },
          third: { type: 'text/javascript', file: 'sub\\x.js' },
          // a reference that is not a script is not looked at, wherever it points
          note: { type: 'text/plain', file: '../x.js' },
          // a script that holds its source is not a reference, whatever else it holds
          both: { type: 'text/javascript', source: 'x', file: 'x.js' },
        })
      ),
    });

    const [read] = await mergeConnectorMappingsConfig({
      reader,
      state: routedTenant({}).state,
    });

    expect(read.error).toBeUndefined();
    expect(read.object).toMatchObject({
      result: { type: 'text/javascript', file: 'script/matrix.js' },
      third: { type: 'text/javascript', file: 'sub\\x.js' },
      note: { file: '../x.js' },
      both: { type: 'text/javascript', source: 'x', file: 'x.js' },
    });
    expect(asked.read).toEqual([`${FOLDER}/a/a.json`]);
  });

  it('is an error of its own, with no request, for a script file that is not there, a script below the top level that refers to a file, and a reference that a placeholder made', async () => {
    const tenant = routedTenant({});
    tenant.state.setEnv('FILE', 'a.onCreate.js');
    const ref = { type: 'text/javascript', file: 'missing.js' };

    const reads = await mergeConnectorMappingsConfig({
      reader: readerOf({
        [`${FOLDER}/a/a.json`]: jsonText(mapping('a', { onCreate: ref })),
        [`${FOLDER}/b/b.json`]: jsonText(
          mapping('b', {
            properties: [{ transform: { ...ref, file: 'b.js' } }],
          })
        ),
        [`${FOLDER}/b/b.js`]: 'x',
        [`${FOLDER}/c/c.json`]: jsonText(
          mapping('c', { onCreate: { ...ref, file: '${FILE}' } })
        ),
        [`${FOLDER}/c/a.onCreate.js`]: 'x',
        [`${FOLDER}/d/d.json`]: jsonText(
          mapping('d', { deeper: { more: [{ ...ref, file: 'd.js' }] } })
        ),
      }),
      state: tenant.state,
    });

    expect(reads.map(({ error }) => error !== undefined)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(reads[0].error?.message).toBe(
      'The file of the script in "onCreate" does not exist.'
    );
    expect(reads[1].error?.message).toContain(
      'a script below the top level of the mapping refers to a file'
    );
    expect(reads[2].error?.message).toContain(
      'it refers to a file by a name that holds a placeholder'
    );
    expect(reads[3].error?.message).toContain('below the top level');
  });

  it('walks a mapping that is nested deeply without a call for each level, and finds the reference at the bottom', async () => {
    const levels = 3000;
    const nested = `${'{"d":'.repeat(levels)}{"type":"text/javascript","file":"x.js"}${'}'.repeat(levels)}`;
    const [read] = await mergeConnectorMappingsConfig({
      reader: readerOf({
        [`${FOLDER}/a/a.json`]: `{"name":"a","x":${nested}}\n`,
      }),
      state: routedTenant({}).state,
    });

    expect(read.error?.message).toContain('below the top level');
  });

  it('refuses a file whose name is a placeholder that has no value, and one that holds no name or the name of another file', async () => {
    const reads = await mergeConnectorMappingsConfig({
      reader: readerOf({
        [`${FOLDER}/1/1.json`]: jsonText({ source: 'x' }),
        [`${FOLDER}/2/2.json`]: jsonText(mapping('same')),
        [`${FOLDER}/3/3.json`]: jsonText(mapping('same')),
        [`${FOLDER}/4/4.json`]: jsonText(mapping('${NOT_SET}')),
        [`${FOLDER}/5/5.json`]: '{ not json',
      }),
      state: routedTenant({}).state,
    });

    expect(reads.map(({ error }) => error !== undefined)).toEqual([
      true,
      false,
      true,
      true,
      true,
    ]);
    expect(reads[2].error?.message).toContain(`${FOLDER}/2/2.json`);
    expect(reads[2].error?.message).toContain('holds the same name');
  });
});

describe('pushConnectorMappingsConfig', () => {
  /** An answer to every write of the `sync` configuration that gives back what was written, as IDM does. */
  const echo = (request: { body: unknown }) => ({ data: request.body });
  const routes = {
    [SYNC]: { data: { _id: 'sync', mappings: [] } },
    'PUT /openidm/config/sync': echo,
    'PUT *': { data: {} },
  };
  const bodyOf = (request: { body: unknown }) =>
    request.body as Record<string, unknown>;

  it('writes each mapping of the golden folder in the order of the folder names: one write for a new mapping, a read and a write of the `sync` configuration for a legacy one, and nothing is deleted or read besides', async () => {
    const tenant = routedTenant(routes);

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: MATRIX }, { id: TRINITY }, { id: ZION }]);
    expect(tenant.seen()).toEqual([
      `PUT /openidm/config/mapping/${MATRIX}`,
      SYNC,
      PUT_SYNC,
      SYNC,
      PUT_SYNC,
    ]);
  });

  describe('a legacy mapping, which is one entry of the stored `sync` configuration', () => {
    /** The configuration as the tenant stores it: another property, entries of every shape, and no `_id` or `syncAfter` that was not stored. */
    const stored = () => ({
      _id: 'sync',
      other: 1,
      mappings: [
        { name: 'c', source: 'm', target: 't' },
        null,
        { name: 'b', source: 'old', target: 'old', syncAfter: ['c'] },
        { description: 'an entry with no name' },
        {
          name: 'd',
          source: 'm',
          target: 't',
          policies: [{ action: 'ASYNC' }],
        },
      ],
    });
    const oneFile = (value: Record<string, unknown>) =>
      readerOf({
        [`${FOLDER}/${value.name}/${value.name}.json`]: jsonText(value),
      });

    it('puts the mapping in the place of the entry that has its name and writes every other entry and every other property as they were read: nothing is derived and nothing is dropped', async () => {
      const tenant = routedTenant({
        [SYNC]: { data: stored() },
        [PUT_SYNC]: echo,
      });
      const file = mapping('b', {
        _id: 'sync/b',
        source: 'new',
        syncAfter: ['d'],
      });

      const outcomes = await pushConnectorMappingsConfig({
        reader: oneFile(file),
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'b' }]);
      expect(tenant.seen()).toEqual([SYNC, PUT_SYNC]);
      const before = stored();
      expect(bodyOf(tenant.requests()[1])).toEqual({
        ...before,
        mappings: [
          before.mappings[0],
          null,
          // without the `_id` and the `syncAfter` that the file holds
          mapping('b', { source: 'new' }),
          before.mappings[3],
          before.mappings[4],
        ],
      });
    });

    it('adds a mapping that the stored configuration lacks at the end of the list, and still changes nothing else', async () => {
      const tenant = routedTenant({
        [SYNC]: { data: stored() },
        [PUT_SYNC]: echo,
      });
      const file = mapping('a');

      await pushConnectorMappingsConfig({
        reader: oneFile(file),
        state: tenant.state,
      });

      const before = stored();
      expect(bodyOf(tenant.requests()[1])).toEqual({
        ...before,
        mappings: [...before.mappings, file],
      });
    });

    it('finds the entry by its name exactly, capital letters and all: a name that differs in case only is another mapping, which is added, and the entry with the same name is replaced', async () => {
      const names = ['Alpha', 'alpha', 'systemZionAccounts_managedUser'];
      const entries = () =>
        names.map((name) => ({ name, source: 'old', target: 'old' }));
      const storedConfiguration = () => ({ _id: 'sync', mappings: entries() });
      // the name in the stored configuration and the name in the file are the same text, or they differ in case only
      const pushed = async (name: string) => {
        const tenant = routedTenant({
          [SYNC]: { data: storedConfiguration() },
          [PUT_SYNC]: echo,
        });
        const file = mapping(name, { source: 'new' });
        const outcomes = await pushConnectorMappingsConfig({
          reader: oneFile(file),
          state: tenant.state,
        });
        expect(outcomes).toEqual([{ id: name }]);
        return {
          file,
          written: (bodyOf(tenant.requests()[1]).mappings as unknown[]) ?? [],
        };
      };

      // the same name: the entry is replaced in its place and the entry that differs in case is untouched
      for (const [place, name] of names.entries()) {
        const { file, written } = await pushed(name);
        expect(written).toEqual(
          entries().map((entry, at) => (at === place ? file : entry))
        );
      }
      // a name that differs in case only: the mapping is added at the end and no entry is touched
      for (const name of [
        'ALPHA',
        'alPha',
        'SystemZionAccounts_managedUser',
        'systemzionaccounts_manageduser',
      ]) {
        const { file, written } = await pushed(name);
        expect(written).toEqual([...entries(), file]);
      }
    });

    it('writes the configuration with a list of the one mapping for a tenant that has none (the answer is 404)', async () => {
      const tenant = routedTenant({
        [SYNC]: { status: 404, data: { message: 'Not Found' } },
        [PUT_SYNC]: echo,
      });
      const file = mapping('a');

      const outcomes = await pushConnectorMappingsConfig({
        reader: oneFile(file),
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'a' }]);
      expect(bodyOf(tenant.requests()[1])).toEqual({ mappings: [file] });
    });

    it('is the error of the outcome, with no write, when the stored configuration cannot be read or holds no list', async () => {
      for (const answer of [
        { status: 500, data: { message: 'broken' } },
        { data: { _id: 'sync' } },
        { data: { _id: 'sync', mappings: {} } },
      ]) {
        const tenant = routedTenant({ [SYNC]: answer, [PUT_SYNC]: echo });

        const outcomes = await pushConnectorMappingsConfig({
          reader: oneFile(mapping('a')),
          state: tenant.state,
        });

        expect(outcomes[0].error).toBeInstanceOf(FrodoError);
        expect(tenant.seen()).toEqual([SYNC]);
      }
    });
  });

  it('sends the new mapping with its scripts in place of the references, and the `_id` that the file holds', async () => {
    const tenant = routedTenant(routes);

    await pushConnectorMappingsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(bodyOf(tenant.requests()[0])).toEqual(newEntities()[0]);
  });

  it('sends the legacy mapping with its scripts in place of the references: the entry that the `sync` configuration gets is the entity of the golden folder', async () => {
    const tenant = routedTenant(routes);

    await pushConnectorMappingsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    const written = tenant.requests().filter(({ method }) => method === 'PUT');
    const lastSync = bodyOf(written[written.length - 1]) as {
      mappings: Record<string, unknown>[];
    };
    expect(lastSync.mappings).toContainEqual(zionAsPushed());
  });

  it('routes a file by its `_id`: none or `sync/<name>` is a legacy mapping, `mapping/<name>` is a new one', async () => {
    const tenant = routedTenant(routes);

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf({
        [`${FOLDER}/a/a.json`]: jsonText(mapping('a')),
        [`${FOLDER}/b/b.json`]: jsonText(mapping('b', { _id: 'sync/b' })),
        [`${FOLDER}/c/c.json`]: jsonText(mapping('c', { _id: 'mapping/c' })),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ error }) => error)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(tenant.seen()).toEqual([
      SYNC,
      PUT_SYNC,
      SYNC,
      PUT_SYNC,
      'PUT /openidm/config/mapping/c',
    ]);
  });

  it('refuses a file whose `_id` is not one of the two ids of its name, or whose name cannot be the name of a mapping configuration, and sends no request for it, while the others are written', async () => {
    const tenant = routedTenant(routes);

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf({
        [`${FOLDER}/1/1.json`]: jsonText(mapping('one', { _id: 'sync/other' })),
        [`${FOLDER}/2/2.json`]: jsonText(
          mapping('two', { _id: 'mapping/other' })
        ),
        [`${FOLDER}/3/3.json`]: jsonText(mapping('three', { _id: 7 })),
        [`${FOLDER}/4/4.json`]: jsonText(
          mapping('a/b', { _id: 'mapping/a/b' })
        ),
        [`${FOLDER}/5/5.json`]: jsonText(mapping('..', { _id: 'mapping/..' })),
        [`${FOLDER}/6/6.json`]: jsonText(mapping('six', { _id: 'config/six' })),
        [`${FOLDER}/7/7.json`]: jsonText(
          mapping('seven', { _id: 'mapping/seven' })
        ),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
    expect(tenant.seen()).toEqual(['PUT /openidm/config/mapping/seven']);
    for (const { error } of outcomes.slice(0, 6)) {
      expect(everythingOf(error)).not.toMatch(/other|config\/six/);
    }
    // the name is refused by the mapping and not by the check that every request goes through: the reason is the mapping's
    for (const place of [3, 4]) {
      expect(everythingOf(outcomes[place].error)).toContain(
        'its name is not a name that a mapping configuration can have'
      );
    }
  });

  it('writes a legacy mapping under its name when its place in the list is already taken: the entry is replaced and no second one is added', async () => {
    const tenant = routedTenant({
      [SYNC]: {
        data: {
          _id: 'sync',
          mappings: [mapping('a', { description: 'old' }), mapping('b')],
        },
      },
      [PUT_SYNC]: echo,
    });

    await pushConnectorMappingsConfig({
      reader: readerOf({
        [`${FOLDER}/a/a.json`]: jsonText(
          mapping('a', { _id: 'sync/a', description: 'new' })
        ),
      }),
      state: tenant.state,
    });

    const names = (
      bodyOf(tenant.requests()[1]).mappings as Record<string, unknown>[]
    ).map(({ name, description }) => [name, description]);
    expect(names).toEqual([
      ['a', 'new'],
      ['b', undefined],
    ]);
  });

  it('fills the placeholders of the JSON with the values of the state, and not those of a script', async () => {
    const tenant = routedTenant(routes);
    tenant.state.setEnv('HOST', 'zion.example.com');

    await pushConnectorMappingsConfig({
      reader: readerOf({
        [`${FOLDER}/a/a.json`]: jsonText(
          mapping('a', {
            _id: 'mapping/a',
            description: 'https://${HOST}/',
            onCreate: { type: 'text/javascript', file: 'a.onCreate.js' },
          })
        ),
        [`${FOLDER}/a/a.onCreate.js`]: 'x = "${HOST}";\n',
      }),
      state: tenant.state,
    });

    expect(bodyOf(tenant.requests()[0])).toMatchObject({
      description: 'https://zion.example.com/',
      onCreate: { type: 'text/javascript', source: 'x = "${HOST}";\n' },
    });
  });

  it('gives one outcome for each folder; a folder that cannot be used sends no request, and the others are pushed', async () => {
    const tenant = routedTenant(routes);

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf({
        [`${FOLDER}/a/a.json`]: '{ not json',
        [`${FOLDER}/b/b.json`]: jsonText(mapping('b', { _id: 'mapping/b' })),
        [`${FOLDER}/c/c.json`]: jsonText(
          mapping('c', {
            onCreate: { type: 'text/javascript', file: 'gone.js' },
          })
        ),
        [`${FOLDER}/d/d.json`]: jsonText({ source: 'no name' }),
        [`${FOLDER}/e/e.json`]: jsonText(mapping('e', { _id: 'mapping/e' })),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      [`${FOLDER}/a/a.json`, true],
      ['b', false],
      [`${FOLDER}/c/c.json`, true],
      [`${FOLDER}/d/d.json`, true],
      ['e', false],
    ]);
    expect(tenant.seen()).toEqual([
      'PUT /openidm/config/mapping/b',
      'PUT /openidm/config/mapping/e',
    ]);
  });

  it('is an error of its own for a folder that holds no JSON, with the path of the JSON for an id, and no request', async () => {
    const tenant = routedTenant(routes);

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf({
        [`${FOLDER}/a/a.onCreate.js`]: 'x',
        [`${FOLDER}/b/b.json`]: jsonText(mapping('b', { _id: 'mapping/b' })),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      [`${FOLDER}/a/a.json`, true],
      ['b', false],
    ]);
    expect(tenant.seen()).toEqual(['PUT /openidm/config/mapping/b']);
  });

  it('is the error of the outcome of a mapping that the tenant refuses, with the status in its causes, and goes on with the others', async () => {
    const tenant = routedTenant({
      'PUT /openidm/config/mapping/a': {
        status: 500,
        data: { message: 'broken' },
      },
      'PUT *': { data: {} },
    });

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf({
        [`${FOLDER}/a/a.json`]: jsonText(mapping('a', { _id: 'mapping/a' })),
        [`${FOLDER}/b/b.json`]: jsonText(mapping('b', { _id: 'mapping/b' })),
      }),
      state: tenant.state,
    });

    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[0].error)).toContain('500');
    expect(outcomes[1]).toEqual({ id: 'b' });
  });

  it('sends nothing when the token has not the scope of IDM, and every outcome is an error', async () => {
    const tenant = routedTenant(routes, { scope: 'fr:am:*' });

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
      true,
      true,
      true,
    ]);
    expect(tenant.seen()).toEqual([]);
  });

  it('gives nothing for a file set that has no folder of mappings, and rejects when the reader cannot list the folder', async () => {
    const tenant = routedTenant(routes);

    expect(
      await pushConnectorMappingsConfig({
        reader: readerOf({}),
        state: tenant.state,
      })
    ).toEqual([]);
    expect(tenant.seen()).toEqual([]);
    await expect(
      pushConnectorMappingsConfig({
        reader: {
          listDirectory: async () => {
            throw new Error('gone');
          },
          readFile: async () => undefined,
        },
        state: tenant.state,
      })
    ).rejects.toThrow(`Error listing the folder ${FOLDER}`);
  });

  describe('with replaceAll', () => {
    const legacyOnlyFiles = () =>
      Object.fromEntries(
        Object.entries(goldenFiles()).filter(([path]) => !path.includes(MATRIX))
      );

    it('sends one `PUT config/sync` of `{ _id: "sync", mappings }` with the legacy mappings in the order of the folder names, and nothing else', async () => {
      const tenant = routedTenant(routes);

      const outcomes = await pushConnectorMappingsConfig({
        reader: readerOf(legacyOnlyFiles()),
        replaceAll: true,
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: TRINITY }, { id: ZION }]);
      expect(tenant.seen()).toEqual([PUT_SYNC]);
      expect(bodyOf(tenant.requests()[0])).toEqual({
        _id: 'sync',
        mappings: [
          stored(entities().find(({ name }) => name === TRINITY)!),
          zionAsPushed(),
        ],
      });
    });

    it('writes the entries as the files hold them, without the `_id` and the `syncAfter` of a legacy mapping', async () => {
      const tenant = routedTenant(routes);

      await pushConnectorMappingsConfig({
        reader: readerOf({
          [`${FOLDER}/a/a.json`]: jsonText(mapping('a')),
          [`${FOLDER}/b/b.json`]: jsonText(
            mapping('b', { _id: 'sync/b', syncAfter: ['a'] })
          ),
        }),
        replaceAll: true,
        state: tenant.state,
      });

      expect(bodyOf(tenant.requests()[0]).mappings).toEqual([
        mapping('a'),
        mapping('b'),
      ]);
    });

    it('sends nothing for a file set that holds no mapping, and rejects: an empty list would delete every mapping', async () => {
      const tenant = routedTenant(routes);

      for (const files of [{}, { [`${FOLDER}/notes.txt`]: 'x' }]) {
        await expect(
          pushConnectorMappingsConfig({
            reader: readerOf(files),
            replaceAll: true,
            state: tenant.state,
          })
        ).rejects.toThrow(
          'Nothing was sent: the file set holds no mapping, and replacing the sync configuration with an empty list would delete every mapping.'
        );
      }
      expect(tenant.seen()).toEqual([]);
    });

    it('sends nothing when a folder cannot be used, and every folder has an outcome with an error: its own, or that nothing was sent', async () => {
      const tenant = routedTenant(routes);

      const outcomes = await pushConnectorMappingsConfig({
        reader: readerOf({
          [`${FOLDER}/a/a.json`]: jsonText(mapping('a')),
          [`${FOLDER}/b/b.json`]: '{ not json',
          [`${FOLDER}/c/c.json`]: jsonText(mapping('c')),
        }),
        replaceAll: true,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(outcomes.map(({ id }) => id)).toEqual([
        'a',
        `${FOLDER}/b/b.json`,
        'c',
      ]);
      expect(outcomes.every(({ error }) => error instanceof FrodoError)).toBe(
        true
      );
      expect(outcomes[0].error?.message).toBe('Error processing a');
      expect(everythingOf(outcomes[0].error)).toContain(
        'Nothing was sent: the sync configuration is replaced only when every folder'
      );
      expect(everythingOf(outcomes[1].error)).toContain('not valid JSON');
    });

    it('sends nothing when a folder holds a mapping configuration or an `_id` that is not its name: a replacement writes the `sync` configuration only', async () => {
      for (const own of [
        { _id: 'mapping/b' },
        { _id: 'sync/other' },
        { _id: 7 },
      ]) {
        const tenant = routedTenant(routes);

        const outcomes = await pushConnectorMappingsConfig({
          reader: readerOf({
            [`${FOLDER}/a/a.json`]: jsonText(mapping('a')),
            [`${FOLDER}/b/b.json`]: jsonText(mapping('b', own)),
          }),
          replaceAll: true,
          state: tenant.state,
        });

        expect(tenant.seen()).toEqual([]);
        expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
          true,
          true,
        ]);
      }
    });

    it('gives every folder the error of the write when the tenant refuses it, a copy that holds no request', async () => {
      const tenant = routedTenant({
        [PUT_SYNC]: { status: 500, data: { message: 'broken' } },
      });

      const outcomes = await pushConnectorMappingsConfig({
        reader: readerOf(legacyOnlyFiles()),
        replaceAll: true,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([PUT_SYNC]);
      expect(outcomes.map(({ id }) => id)).toEqual([TRINITY, ZION]);
      for (const outcome of outcomes) {
        expect(outcome.error).toBeInstanceOf(FrodoError);
        expect(everythingOf(outcome.error)).toContain('500');
        // no header and no body of the request is reachable: the bearer token, and the mappings that were sent
        const reachable = reachableTextOf(outcome);
        expect(reachable).not.toContain('sample-bearer-token');
        expect(reachable).not.toContain('Bearer ');
        expect(reachable).not.toContain('managed/alpha_role');
      }
    });

    it('sends nothing when the token has not the scope of IDM', async () => {
      const tenant = routedTenant(routes, { scope: 'fr:am:*' });

      const outcomes = await pushConnectorMappingsConfig({
        reader: readerOf(legacyOnlyFiles()),
        replaceAll: true,
        state: tenant.state,
      });

      expect(outcomes.every(({ error }) => error !== undefined)).toBe(true);
      expect(tenant.seen()).toEqual([]);
    });

    it('is the same push without the option, written one mapping after the other: the option is what makes it a replacement', async () => {
      const tenant = routedTenant(routes);

      await pushConnectorMappingsConfig({
        reader: readerOf(legacyOnlyFiles()),
        replaceAll: false,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([SYNC, PUT_SYNC, SYNC, PUT_SYNC]);
    });
  });
});

describe('a pull then a push', () => {
  it('writes back what was pulled: every mapping of the golden entities, with its scripts', async () => {
    const pulled = splitConnectorMappingsConfig(entities());
    const tenant = routedTenant({
      [SYNC]: { data: { _id: 'sync', mappings: [] } },
      [PUT_SYNC]: (request) => ({ data: request.body }),
      'PUT *': { data: {} },
    });

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf(
        Object.fromEntries(pulled.fileSet.files.map((f) => [f.path, f.content]))
      ),
      state: tenant.state,
    });

    expect(outcomes.map(({ error }) => error)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(bodyOf(tenant.requests()[0])).toEqual(newEntities()[0]);
  });

  const bodyOf = (request: { body: unknown }) =>
    request.body as Record<string, unknown>;
});

describe('deleteMapping, which the file set functions leave as it is', () => {
  it('writes the `sync` configuration back as it was read, minus the one entry: every other property and entry as stored, with no `_id` and no `syncAfter` made for them', async () => {
    const storedSync = {
      _id: 'sync',
      other: 'kept',
      mappings: [mapping('a'), null, mapping('b', { keep: true })],
    };
    const tenant = routedTenant({
      [SYNC]: { data: storedSync },
      [PUT_SYNC]: (request) => ({ data: request.body }),
    });

    await deleteMapping({ mappingId: 'sync/a', state: tenant.state });

    expect(tenant.requests()[1].body).toEqual({
      _id: 'sync',
      other: 'kept',
      mappings: [null, mapping('b', { keep: true })],
    });
  });
});

describe('the methods of the facade', () => {
  const instance = () => {
    const tenant = pullTenant();
    tenant.route({
      [PUT_SYNC]: (request) => ({ data: request.body }),
      'PUT *': { data: {} },
    });
    const library = FrodoLib({
      host: tenant.state.getHost(),
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta(
      tenant.state.getBearerTokenMeta() as never
    );
    return { library, tenant };
  };
  const helpOf = (name: string) =>
    getHelpMetadata().find((doc) => doc.methodName === name);

  it('pulls with the state of the instance: the two requests, the golden file set', async () => {
    const { library, tenant } = instance();

    const result = await library.idm.mapping.pullConnectorMappingsConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(tenant.seen()).toEqual([SYNC, LIST]);
  });

  it('passes `legacyOnly`: one request', async () => {
    const { library, tenant } = instance();

    await library.idm.mapping.pullConnectorMappingsConfig(true);

    expect(tenant.seen()).toEqual([SYNC]);
  });

  it('pushes with the state of the instance, and passes `replaceAll`', async () => {
    const { library, tenant } = instance();
    const files = Object.fromEntries(
      Object.entries(goldenFiles()).filter(([path]) => !path.includes(MATRIX))
    );

    await library.idm.mapping.pushConnectorMappingsConfig(
      readerOf(files),
      true
    );
    expect(tenant.seen()).toEqual([PUT_SYNC]);
    await library.idm.mapping.pushConnectorMappingsConfig(readerOf(files));
    expect(tenant.seen().slice(1)).toEqual([SYNC, PUT_SYNC, SYNC, PUT_SYNC]);
  });

  it('takes the reader, the option and a selection and nothing else, in the code and in the generated help', () => {
    const { library } = instance();

    expect(library.idm.mapping.pushConnectorMappingsConfig.length).toBe(3);
    expect(library.idm.mapping.pullConnectorMappingsConfig.length).toBe(2);
    expect(
      helpOf('pushConnectorMappingsConfig')?.params.map((p) => p.name)
    ).toEqual(['reader', 'replaceAll', 'select']);
    expect(
      helpOf('pullConnectorMappingsConfig')?.params.map((p) => p.name)
    ).toEqual(['legacyOnly', 'select']);
    expect(helpOf('pushConnectorMappingsConfig')?.signature).toBe(
      'pushConnectorMappingsConfig( reader: FileSetReader, replaceAll?: boolean, select?: ObjectSelector ): Promise<PushOutcome[]>'
    );
    expect(helpOf('pullConnectorMappingsConfig')?.signature).toBe(
      'pullConnectorMappingsConfig( legacyOnly?: boolean, select?: ObjectSelector ): Promise<PullResult>'
    );
  });

  it('has each of the two methods once on the facade and once in the generated help, no split or merge on the facade, and no word of the command line in the help', () => {
    const names = facadePaths(frodo).filter((path) =>
      /ConnectorMappingsConfig$/.test(path)
    );

    expect(names.sort()).toEqual([
      'idm.mapping.pullConnectorMappingsConfig',
      'idm.mapping.pushConnectorMappingsConfig',
    ]);
    expect(
      getHelpMetadata().filter((doc) =>
        /^(pull|push)ConnectorMappingsConfig$/.test(doc.methodName)
      )
    ).toHaveLength(2);
    for (const name of [
      'pullConnectorMappingsConfig',
      'pushConnectorMappingsConfig',
    ]) {
      expect(JSON.stringify(helpOf(name))).not.toMatch(
        /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/
      );
    }
  });

  it.each([
    'idm.mapping.pullConnectorMappingsConfig',
    'idm.mapping.pushConnectorMappingsConfig',
  ])('is left out of MCP for now: %s has an entry that excludes it', (id) => {
    expect(resolveCapabilityMeta(id)?.excluded).toBe(true);
  });
});

describe('the descriptor of the type', () => {
  it('says what the type is: the places in the lists of the full pull and push, the deployments that have an IDM, and bounded', () => {
    expect(connectorMappingsConfigType).toEqual({
      key: 'connector-mappings',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 370,
      importOrder: 50,
      volume: 'bounded',
      pull: pullConnectorMappingsConfig,
      push: pushConnectorMappingsConfig,
      secrets: 'pending',
    });
  });
});
