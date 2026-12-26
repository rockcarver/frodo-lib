/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.endpointsFileSet
 *
 * What is true of the custom endpoints as a file set, and of nothing else:
 *
 * - The pull gives a folder for each endpoint, `endpoints/<name>/`, with the JSON `<name>.json` (the script replaced by
 *   `{ "file": "<script file name>" }` under the key `file`, `_rev` kept, the keys in order, every `${` escaped) and the script as
 *   the tenant has it, `<name>.groovy` for a script of Groovy and `<name>.js` for any other, and owns the folder `endpoints`.
 *   The golden folder is the files of the two endpoints that the reference exports of the command line hold, byte for byte.
 * - The pull sends the one request of `readConfigEntitiesByType`, the list of the config entities whose id starts with
 *   `endpoint`. What is not a custom endpoint of the tenant (a script that is a file on the server, a utility context, the
 *   endpoint `linkedView`, an id of another type) is a `not-of-type` finding with its reason and leaves the folder owned. An
 *   endpoint that cannot be written (no script that is a text, an id or a name that is not a name of a file, a folder name that
 *   another endpoint has) is a finding and the other endpoints are written; the pull then owns no folder, so that a caller that
 *   cleans owned folders cannot remove the folder of an endpoint that it lacks (proved with a real folder and a writer that
 *   cleans).
 * - The push reads the folders in the order of their names and imports each endpoint with `importConfigEntities`: the requests
 *   are the ones that the command line makes, one update for each endpoint, in the order of the folders. The script is the file
 *   that the JSON refers to, raw. An id that is not `endpoint/` and one name, a file that is not there, a reference that a
 *   placeholder made or that leaves the folder, a folder that cannot be used are the error of their own outcome with no request;
 *   a failed write keeps no request.
 *
 * Hermetic: made-up data and the reference exports, no tenant, no recording; the one folder that is written is a temporary folder
 * that the test removes. The sample host is `https://openam-matrix.example.com/am`.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrodoLib } from '../lib/FrodoLib';
import { resolveCapabilityMeta } from '../mcp/CapabilityMetadata';
import { routedTenant } from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  everythingOf,
  filesBelow,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
  writeFileSet,
} from '../test/utils/FileSetTestKit';
import { saveJsonToFile, saveTextToFile } from '../utils/ExportImportUtils';
import { getHelpMetadata } from '../utils/HelpUtils';
import { FrodoError } from './FrodoError';
import {
  endpointsConfigType,
  importConfigEntities,
  mergeEndpointsConfig,
  pullEndpointsConfig,
  pushEndpointsConfig,
  readConfigEntitiesByType,
  splitEndpointsConfig,
} from './IdmConfigOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/endpoints', import.meta.url)
);
const FOLDER = 'endpoints';
/** The one request of a pull: the config entities whose id starts with `endpoint`. */
const LIST_URL = "GET /openidm/config?_queryFilter=_id%20sw%20'endpoint'";
const PUT = 'PUT /openidm/config/endpoint';

/** The endpoints as the tenant answers: the entities of the golden folder, the scripts inside. */
const entities = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

/** An endpoint as the tenant has it. */
const endpoint = (
  more: Record<string, unknown> = {}
): Record<string, unknown> => ({
  _id: 'endpoint/sample',
  _rev: '-1',
  description: 'An example.',
  type: 'text/javascript',
  source: 'return {};',
  ...more,
});

/** The text of a JSON file as a pull writes it. */
const jsonText = (value: unknown): string =>
  `${JSON.stringify(value, null, 2)}\n`;

/** The files of one endpoint as a pull writes them, by path. */
function filesOf(
  name: string,
  more: Record<string, unknown> = {},
  script = 'return {};\n'
): Record<string, string> {
  return {
    [`${FOLDER}/${name}/${name}.json`]: jsonText({
      _id: `endpoint/${name}`,
      description: 'An example.',
      file: `${name}.js`,
      type: 'text/javascript',
      ...more,
    }),
    [`${FOLDER}/${name}/${name}.js`]: script,
  };
}

/** The paths of the files of a file set, in order. */
const pathsOf = (fileSet: { files: { path: string }[] }): string[] =>
  fileSet.files.map((file) => file.path);

const refused = (id: string) => ({
  kind: 'refused',
  id,
  message: expect.any(String),
});

describe('splitEndpointsConfig', () => {
  it('gives the golden file set, byte for byte: the JSON and the script of each endpoint, and the folder `endpoints` owned', () => {
    const result = splitEndpointsConfig(entities());

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('takes an endpoint whose `file` is empty for an endpoint of the tenant that holds its script, as the command line did, and not for a file on the server', () => {
    const { fileSet, findings } = splitEndpointsConfig([
      endpoint({ file: '', source: 'return 1;' }),
    ]);

    expect(findings).toEqual([]);
    expect(pathsOf(fileSet)).toEqual([
      `${FOLDER}/sample/sample.js`,
      `${FOLDER}/sample/sample.json`,
    ]);
    expect(fileSet.files[0].content).toBe('return 1;\n');
    expect(JSON.parse(fileSet.files[1].content).file).toBe('sample.js');
  });

  it('gives the bytes that the command line writes today: the JSON of `saveJsonToFile` with its `_rev`, and the script of `saveTextToFile`', () => {
    const directory = mkdtempSync(join(tmpdir(), 'frodo-endpoints-'));
    try {
      const state = routedTenant({}).state;
      const source = endpoint({ source: 'no newline at the end' });
      saveTextToFile({
        data: 'no newline at the end',
        filename: join(directory, 'sample.js'),
        state,
      });
      saveJsonToFile({
        data: { ...source, source: undefined, file: 'sample.js' },
        filename: join(directory, 'sample.json'),
        includeMeta: false,
        keepRev: true,
        state,
      });

      const { fileSet } = splitEndpointsConfig([source]);

      expect(
        Object.fromEntries(fileSet.files.map((f) => [f.path, f.content]))
      ).toEqual({
        [`${FOLDER}/sample/sample.js`]: readFileSync(
          join(directory, 'sample.js'),
          'utf8'
        ),
        [`${FOLDER}/sample/sample.json`]: readFileSync(
          join(directory, 'sample.json'),
          'utf8'
        ),
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('keeps `_rev`, writes the keys in order and escapes every `${` of the JSON, and writes the script as it is', () => {
    const { fileSet } = splitEndpointsConfig([
      endpoint({ description: 'costs ${X}', source: 'let a = `${y}`;' }),
    ]);

    const byPath = Object.fromEntries(
      fileSet.files.map((f) => [f.path, f.content])
    );
    const json = byPath[`${FOLDER}/sample/sample.json`];
    expect(JSON.parse(json)._rev).toBe('-1');
    expect(json).toContain('costs \\\\${X}');
    expect(json).not.toContain('source');
    expect(Object.keys(JSON.parse(json))).toEqual(
      [...Object.keys(JSON.parse(json))].sort()
    );
    expect(byPath[`${FOLDER}/sample/sample.js`]).toBe('let a = `${y}`;\n');
  });

  it('writes the script of an endpoint of Groovy as `<name>.groovy` and any other as `<name>.js`, and names the file in the reference', () => {
    const { fileSet, findings } = splitEndpointsConfig([
      endpoint({ _id: 'endpoint/g', type: 'groovy' }),
      endpoint({ _id: 'endpoint/j', type: 'text/javascript' }),
      endpoint({ _id: 'endpoint/n', type: undefined }),
    ]);

    expect(findings).toEqual([]);
    expect(pathsOf(fileSet)).toEqual([
      `${FOLDER}/g/g.groovy`,
      `${FOLDER}/g/g.json`,
      `${FOLDER}/j/j.js`,
      `${FOLDER}/j/j.json`,
      `${FOLDER}/n/n.js`,
      `${FOLDER}/n/n.json`,
    ]);
    const files = Object.fromEntries(
      fileSet.files.map((f) => [f.path, f.content])
    );
    expect(JSON.parse(files[`${FOLDER}/g/g.json`]).file).toBe('g.groovy');
    expect(JSON.parse(files[`${FOLDER}/j/j.json`]).file).toBe('j.js');
  });

  it('leaves out what is not a custom endpoint of the tenant, each with its reason, and still owns the folder', () => {
    const { fileSet, findings } = splitEndpointsConfig([
      endpoint(),
      endpoint({
        _id: 'endpoint/onserver',
        source: undefined,
        file: 'x.groovy',
      }),
      endpoint({ _id: 'endpoint/util1', context: 'util/ping' }),
      endpoint({ _id: 'endpoint/linkedView' }),
      { _id: 'endpointOther', source: 'x' },
      { _id: 'other/z' },
    ]);

    expect(pathsOf(fileSet)).toEqual([
      `${FOLDER}/sample/sample.js`,
      `${FOLDER}/sample/sample.json`,
    ]);
    expect(findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['not-of-type', 'endpoint/linkedView'],
      ['not-of-type', 'endpoint/onserver'],
      ['not-of-type', 'endpoint/util1'],
      ['not-of-type', 'endpointOther'],
      ['not-of-type', 'other/z'],
    ]);
    expect(new Set(findings.map(({ message }) => message)).size).toBe(4);
    expect(fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('keeps an endpoint whose context is not a text, as the command line did', () => {
    const { fileSet, findings } = splitEndpointsConfig([
      endpoint({ context: 7 }),
      endpoint({ _id: 'endpoint/b', context: ['util'] }),
      endpoint({ _id: 'endpoint/c', context: 'script' }),
    ]);

    expect(findings).toEqual([]);
    expect(pathsOf(fileSet)).toHaveLength(6);
  });

  it('refuses an endpoint with no script that is a text, writes the others and owns no folder', () => {
    for (const bad of [
      endpoint({ _id: 'endpoint/bad', source: undefined }),
      endpoint({ _id: 'endpoint/bad', source: null }),
      endpoint({ _id: 'endpoint/bad', source: 7 }),
      endpoint({ _id: 'endpoint/bad', source: ['a', 'b'] }),
      endpoint({ _id: 'endpoint/bad', source: { file: 'x.js' } }),
    ]) {
      const { fileSet, findings } = splitEndpointsConfig([endpoint(), bad]);

      expect(findings).toEqual([refused('endpoint/bad')]);
      expect(pathsOf(fileSet)).toEqual([
        `${FOLDER}/sample/sample.js`,
        `${FOLDER}/sample/sample.json`,
      ]);
      expect(fileSet.ownedFolders).toEqual([]);
    }
  });

  it('says what is wrong without a value of the endpoint in the message', () => {
    const { findings } = splitEndpointsConfig([
      endpoint({ _id: 'endpoint/bad', source: { canary: 'SCRIPT-CANARY' } }),
    ]);

    expect(findings).toHaveLength(1);
    expect(findings[0].message).not.toMatch(/CANARY|bad/);
  });

  it('refuses an id that is not `endpoint/` and one name or holds `${`, an entry that has no id, with no id in the message', () => {
    const { fileSet, findings } = splitEndpointsConfig([
      endpoint(),
      endpoint({ _id: 'endpoint/a/b' }),
      endpoint({ _id: 'endpoint/..' }),
      endpoint({ _id: 'endpoint/${X}' }),
      endpoint({ _id: 'endpoint/a\u0007b' }),
      endpoint({ _id: 'endpoint/' }),
      { source: 'x' },
    ]);

    expect(pathsOf(fileSet)).toHaveLength(2);
    expect(findings.map(({ kind }) => kind).sort()).toEqual([
      'refused',
      'refused',
      'refused',
      'refused',
      'refused',
      'unreadable',
    ]);
    for (const { message } of findings) {
      expect(message).not.toMatch(/a\/b|\$\{X\}/);
    }
    expect(fileSet.ownedFolders).toEqual([]);
  });

  it('turns the name of an endpoint into a name that a file can have: the characters of a path are `%XX`, a drive letter is kept as a name', () => {
    const { fileSet, findings } = splitEndpointsConfig([
      endpoint({ _id: 'endpoint/with space' }),
      endpoint({ _id: 'endpoint/C:x' }),
      endpoint({ _id: 'endpoint/x\u0007y' }),
    ]);

    expect(findings).toEqual([refused('endpoint/x\u0007y')]);
    expect(
      [...new Set(fileSet.files.map((f) => f.path.split('/')[1]))].sort()
    ).toEqual(['C%3Ax', 'with space'].sort());
    // the reference starts with the name, so a drive letter is not the start of a reference
    const json = JSON.parse(
      fileSet.files.find((f) => f.path === `${FOLDER}/C%3Ax/C%3Ax.json`)
        ?.content ?? '{}'
    );
    expect(json.file).toBe('C%3Ax.js');
  });

  it('gives the folder of two names that differ only in case to the id that sorts first, and a collision for the other', () => {
    const { fileSet, findings } = splitEndpointsConfig([
      endpoint({ _id: 'endpoint/node' }),
      endpoint({ _id: 'endpoint/Node' }),
    ]);

    expect([
      ...new Set(fileSet.files.map((f) => f.path.split('/')[1])),
    ]).toEqual(['Node']);
    expect(findings).toEqual([
      {
        kind: 'collision',
        id: 'endpoint/node',
        firstId: 'endpoint/Node',
        message: 'another object has the same folder name',
      },
    ]);
    expect(fileSet.ownedFolders).toEqual([]);
  });

  it('names an endpoint of 300 characters with a cut name and a checksum, the same for both files, and two that start alike apart', () => {
    const long = 'n'.repeat(300);
    const { fileSet, findings } = splitEndpointsConfig([
      endpoint({ _id: `endpoint/${long}` }),
      endpoint({ _id: `endpoint/${long}x`, type: 'groovy' }),
    ]);

    expect(findings).toEqual([]);
    const folders = [
      ...new Set(fileSet.files.map((f) => f.path.split('/')[1])),
    ];
    expect(folders).toHaveLength(2);
    for (const folder of folders) {
      expect(folder).toMatch(/^n+~[0-9a-f]{8}$/);
      const names = fileSet.files
        .filter((f) => f.path.startsWith(`${FOLDER}/${folder}/`))
        .map((f) => f.path.split('/')[2]);
      expect(names).toHaveLength(2);
      expect(names.every((name) => name.startsWith(`${folder}.`))).toBe(true);
      for (const name of names) {
        expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
      }
    }
  });

  it('cuts a name once for a script of Groovy, whose ending is longer than the one of the JSON', () => {
    // 250 characters fit with `.json` (255 bytes) and do not fit with `.groovy` (257 bytes)
    const name = 'n'.repeat(250);
    const js = splitEndpointsConfig([endpoint({ _id: `endpoint/${name}` })]);
    const groovy = splitEndpointsConfig([
      endpoint({ _id: `endpoint/${name}`, type: 'groovy' }),
    ]);

    expect(js.fileSet.files[0].path.split('/')[1]).toBe(name);
    const cut = groovy.fileSet.files[0].path.split('/')[1];
    expect(cut).toMatch(/^n+~[0-9a-f]{8}$/);
    for (const file of groovy.fileSet.files) {
      expect(Buffer.byteLength(file.path.split('/')[2])).toBeLessThanOrEqual(
        255
      );
    }
  });

  it('does not change what it is given', () => {
    const given = entities();
    const before = JSON.stringify(given);
    splitEndpointsConfig(given);
    expect(JSON.stringify(given)).toBe(before);
  });

  it('owns the folder, empty, when the tenant has no endpoint', () => {
    expect(splitEndpointsConfig([])).toEqual({
      fileSet: { files: [], ownedFolders: [FOLDER] },
      findings: [],
    });
  });
});

describe('pullEndpointsConfig', () => {
  it('sends the one request of `readConfigEntitiesByType`, the list of the config entities, and nothing else', async () => {
    const reference = routedTenant({ [LIST_URL]: { data: { result: [] } } });
    await readConfigEntitiesByType({
      type: 'endpoint',
      state: reference.state,
    });
    const tenant = routedTenant({
      [LIST_URL]: { data: { result: entities() } },
    });

    await pullEndpointsConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([LIST_URL]);
    expect(tenant.seen()).toEqual(reference.seen());
  });

  it('gives the golden file set for what the tenant answers, and no finding', async () => {
    const tenant = routedTenant({
      [LIST_URL]: { data: { result: entities() } },
    });

    const result = await pullEndpointsConfig({ state: tenant.state });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('rejects with the error of the read, and gives no partial file set', async () => {
    const tenant = routedTenant({
      [LIST_URL]: { status: 500, data: { message: 'boom' } },
    });

    await expect(pullEndpointsConfig({ state: tenant.state })).rejects.toThrow(
      'Error reading config entities by type'
    );
  });

  it.each([
    ['an object that holds no result', {}],
    ['a list', []],
    ['a text', '<html>bad gateway</html>'],
    ['a result that is not a list', { result: {} }],
  ])(
    'rejects for an answer that is %s and not a page of a list: no file set is made for it, as one with no folder to own would let a cleaning consumer remove every folder of the type',
    async (_name, data) => {
      const tenant = routedTenant({ [LIST_URL]: { data } });

      const rejection = await pullEndpointsConfig({ state: tenant.state }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(rejection).toBeInstanceOf(FrodoError);
      expect((rejection as FrodoError).message).toBe(
        'Error reading the endpoints: the answer of the tenant holds no list'
      );
    }
  );
});

describe('the ownership of the folder', () => {
  it('lets a writer that cleans owned folders remove the folder of an endpoint that the tenant no longer has, and keeps the folder of an endpoint that the pull could not write', () => {
    const root = mkdtempSync(join(tmpdir(), 'frodo-endpoints-'));
    try {
      writeFileSet(
        root,
        splitEndpointsConfig([endpoint(), endpoint({ _id: 'endpoint/old' })])
          .fileSet
      );
      expect(existsSync(join(root, FOLDER, 'old', 'old.json'))).toBe(true);

      // the tenant no longer has `old`: its folder goes
      writeFileSet(root, splitEndpointsConfig([endpoint()]).fileSet);
      expect(existsSync(join(root, FOLDER, 'old'))).toBe(false);
      expect(existsSync(join(root, FOLDER, 'sample', 'sample.json'))).toBe(
        true
      );

      // the tenant has `sample` with a script that cannot be written: the folder that is there stays, whole
      const before = filesBelow(join(root, FOLDER, 'sample'));
      const result = splitEndpointsConfig([
        endpoint({ source: ['a'] }),
        endpoint({ _id: 'endpoint/new' }),
      ]);
      expect(result.findings).toHaveLength(1);
      writeFileSet(root, result.fileSet);
      expect(filesBelow(join(root, FOLDER, 'sample'))).toEqual(before);
      expect(existsSync(join(root, FOLDER, 'new', 'new.json'))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('mergeEndpointsConfig', () => {
  const state = () => routedTenant({}).state;

  it('reads the folders in the order of their names, with the script in the place of its reference, as the file holds it', async () => {
    const reads = await mergeEndpointsConfig({
      reader: readerOf({
        ...filesOf('zed', {}, 'z();\n'),
        ...filesOf('abc', {}, 'let a = `${NOT_FILLED}`;\n'),
        [`${FOLDER}/loose.txt`]: 'not a folder',
      }),
      state: state(),
    });

    expect(reads.map((read) => read.id)).toEqual([
      'endpoint/abc',
      'endpoint/zed',
    ]);
    expect(reads[0].object?.source).toBe('let a = `${NOT_FILLED}`;\n');
    expect(reads[0].object).not.toHaveProperty('file');
    expect(reads[1].object?.source).toBe('z();\n');
  });

  it('fills the placeholders of the JSON and of the script with the values of the state, once', async () => {
    const s = state();
    s.setEnv('DESCRIPTION', 'filled');
    const reads = await mergeEndpointsConfig({
      reader: readerOf(
        filesOf(
          'abc',
          { description: '${DESCRIPTION} and \\${KEPT}' },
          'let a = `${DESCRIPTION} ${own} \\${DESCRIPTION}`;\n'
        )
      ),
      state: s,
    });

    expect(reads[0].error).toBeUndefined();
    expect(reads[0].object?.description).toBe('filled and ${KEPT}');
    // a `${...}` that is no name of the state is the script's own, and so is an escaped one
    expect(reads[0].object?.source).toBe(
      'let a = `filled ${own} \\${DESCRIPTION}`;\n'
    );
  });

  it('sends the script that the JSON holds when it holds no reference, as the command line did', async () => {
    const reads = await mergeEndpointsConfig({
      reader: readerOf({
        [`${FOLDER}/abc/abc.json`]: jsonText({
          _id: 'endpoint/abc',
          source: 'inline();',
        }),
        [`${FOLDER}/empty/empty.json`]: jsonText({
          _id: 'endpoint/empty',
          file: '',
          source: 'x',
        }),
      }),
      state: state(),
    });

    expect(reads.map((read) => read.error)).toEqual([undefined, undefined]);
    expect(reads[0].object).toEqual({
      _id: 'endpoint/abc',
      source: 'inline();',
    });
    expect(reads[1].object?.source).toBe('x');
  });

  it('fails the folder with a reference that is not one that a pull wrote, and names no reference', async () => {
    const s = state();
    s.setEnv('PLACE', 'placeholder');
    const reads = await mergeEndpointsConfig({
      reader: readerOf({
        ...filesOf('up', { file: '../other/x.js' }),
        [`${FOLDER}/other/x.js`]: 'other',
        ...filesOf('drive', { file: 'C:x.js' }),
        ...filesOf('number', { file: 7 }),
        ...filesOf('list', { file: ['a.js'] }),
        ...filesOf('gone', { file: 'missing.js' }),
        ...filesOf('placeholder', { file: '${PLACE}.js' }),
      }),
      state: s,
    });

    expect(reads.map(({ id, error }) => [id, error !== undefined])).toEqual(
      ['drive', 'gone', 'list', 'number', 'other', 'placeholder', 'up'].map(
        (name) => [`${FOLDER}/${name}/${name}.json`, true]
      )
    );
    const messages = Object.fromEntries(
      reads.map(({ id, error }) => [id.split('/')[1], everythingOf(error)])
    );
    expect(messages.up).toContain('is not inside the folder of the object');
    expect(messages.placeholder).toContain('holds a placeholder');
    expect(messages.gone).toContain('does not exist');
    for (const name of ['number', 'list']) {
      expect(messages[name]).toContain(
        'its reference to the script is not a text'
      );
    }
    for (const message of Object.values(messages)) {
      expect(message).not.toMatch(/other\/x|C:x|missing\.js|PLACE/);
    }
  });
});

describe('pushEndpointsConfig', () => {
  const routes = { 'PUT *': { data: {} } };
  const bodyOf = (request: { body: unknown }) =>
    request.body as Record<string, unknown>;

  it('sends the update request of each endpoint of the golden folder, in the order of the folders, with the scripts in the body: the requests of `importConfigEntities`, endpoint by endpoint', async () => {
    const reference = routedTenant(routes);
    for (const entry of entities()) {
      await importConfigEntities({
        importData: { idm: { [entry._id as string]: entry as never } },
        options: { validate: false },
        state: reference.state,
      });
    }
    const expected = reference.requests();
    const tenant = routedTenant(routes);

    const outcomes = await pushEndpointsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(outcomes).toEqual([
      { id: 'endpoint/groovy' },
      { id: 'endpoint/javascript' },
    ]);
    expect(tenant.seen()).toEqual([`${PUT}/groovy`, `${PUT}/javascript`]);
    expect(tenant.requests()).toEqual(expected);
    expect(tenant.requests().map(bodyOf)).toEqual(entities());
  });

  it('sends the file as the script and no reference', async () => {
    const tenant = routedTenant(routes);

    await pushEndpointsConfig({
      reader: readerOf(filesOf('abc', {}, 'let a = `${NOT_FILLED}`;\n')),
      state: tenant.state,
    });

    expect(bodyOf(tenant.requests()[0])).toEqual({
      _id: 'endpoint/abc',
      description: 'An example.',
      source: 'let a = `${NOT_FILLED}`;\n',
      type: 'text/javascript',
    });
  });

  it('gives one outcome for each folder; a folder that cannot be used sends no request, and the others are pushed', async () => {
    const tenant = routedTenant(routes);

    const outcomes = await pushEndpointsConfig({
      reader: readerOf({
        ...filesOf('abc'),
        ...filesOf('other', { _id: 'managed' }),
        ...filesOf('slash', { _id: 'endpoint/a/b' }),
        ...filesOf('placeholder', { _id: 'endpoint/${X}' }),
        ...filesOf('typed', { _id: 7 }),
        [`${FOLDER}/noscript/noscript.json`]: jsonText({
          _id: 'endpoint/noscript',
          file: 'noscript.js',
        }),
        [`${FOLDER}/twin/twin.json`]: jsonText({ _id: 'endpoint/abc' }),
        [`${FOLDER}/empty/empty.js`]: 'a();',
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error === undefined])).toEqual([
      ['endpoint/abc', true],
      [`${FOLDER}/empty/empty.json`, false],
      [`${FOLDER}/noscript/noscript.json`, false],
      [`${FOLDER}/other/other.json`, false],
      [`${FOLDER}/placeholder/placeholder.json`, false],
      [`${FOLDER}/slash/slash.json`, false],
      [`${FOLDER}/twin/twin.json`, false],
      [`${FOLDER}/typed/typed.json`, false],
    ]);
    expect(tenant.seen()).toEqual([`${PUT}/abc`]);
    expect(everythingOf(outcomes[6].error)).toContain(
      `The file ${FOLDER}/twin/twin.json holds the same _id as the file ${FOLDER}/abc/abc.json.`
    );
  });

  it('is the error of the outcome of an endpoint that the tenant refuses, with the status in its causes, and goes on with the others', async () => {
    const tenant = routedTenant({
      [`${PUT}/abc`]: { status: 500, data: { message: 'broken' } },
      'PUT *': { data: {} },
    });

    const outcomes = await pushEndpointsConfig({
      reader: readerOf({ ...filesOf('abc'), ...filesOf('zed') }),
      state: tenant.state,
    });

    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[0].error)).toContain('500');
    expect(outcomes[1]).toEqual({ id: 'endpoint/zed' });
  });

  it('gives nothing for a file set that has no folder of endpoints, and sends nothing', async () => {
    const tenant = routedTenant(routes);

    expect(
      await pushEndpointsConfig({ reader: readerOf({}), state: tenant.state })
    ).toEqual([]);
    expect(tenant.seen()).toEqual([]);
  });

  it('rejects when the reader cannot list the folder', async () => {
    const tenant = routedTenant(routes);

    await expect(
      pushEndpointsConfig({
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
});

describe('a pull then a push', () => {
  // the JSON is escaped by the pull and read as text by the push, a script is written and read as it is; what the tenant is sent
  // is what it had, but for a name that the state holds in the script, where it is filled
  it.each(ROUND_TRIP_TEXTS)(
    'sends the text back as it was: $name',
    async ({ text, state: values, inTextFile }) => {
      const script = `// ${text}\n`;
      const pulled = splitEndpointsConfig([
        endpoint({ description: text, source: script }),
      ]);
      const tenant = routedTenant({ 'PUT *': { data: {} } });
      for (const [name, value] of Object.entries(values ?? {})) {
        tenant.state.setEnv(name, value);
      }

      await pushEndpointsConfig({
        reader: readerOf(
          Object.fromEntries(
            pulled.fileSet.files.map((f) => [f.path, f.content])
          )
        ),
        state: tenant.state,
      });

      const body = tenant.requests()[0].body as Record<string, unknown>;
      // the script is a file of its own
      const after = (value: string): string =>
        inTextFile === undefined ? value : value.replaceAll(text, inTextFile);
      expect(body.description).toBe(text);
      expect(body.source).toBe(after(script));
    }
  );
});

describe('the methods of the facade', () => {
  const instance = () => {
    const tenant = routedTenant({
      [LIST_URL]: { data: { result: entities() } },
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

  it('pulls with the state of the instance: one GET, the golden file set, no findings', async () => {
    const { library, tenant } = instance();

    const result = await library.idm.config.pullEndpointsConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(tenant.seen()).toEqual([LIST_URL]);
  });

  it('pushes with the state of the instance: the update request of each endpoint', async () => {
    const { library, tenant } = instance();

    const outcomes = await library.idm.config.pushEndpointsConfig(
      readerOf(goldenFiles())
    );

    expect(outcomes.map(({ error }) => error)).toEqual([undefined, undefined]);
    expect(tenant.seen()).toEqual([`${PUT}/groovy`, `${PUT}/javascript`]);
  });

  it('takes the reader and a selection: the push has no result callback, in the code and in the generated help', () => {
    expect(instance().library.idm.config.pushEndpointsConfig.length).toBe(2);
    expect(helpOf('pushEndpointsConfig')?.params.map((p) => p.name)).toEqual([
      'reader',
      'select',
    ]);
    expect(helpOf('pushEndpointsConfig')?.signature).toBe(
      'pushEndpointsConfig( reader: FileSetReader, select?: ObjectSelector ): Promise<PushOutcome[]>'
    );
    expect(helpOf('pullEndpointsConfig')?.params.map((p) => p.name)).toEqual([
      'select',
    ]);
    expect(helpOf('pullEndpointsConfig')?.signature).toBe(
      'pullEndpointsConfig(select?: ObjectSelector): Promise<PullResult>'
    );
  });

  it('has each of the two methods once on the facade and once in the generated help, and no word of the command line in its help', () => {
    const names = Object.keys(instance().library.idm.config).filter((name) =>
      /^(pull|push)EndpointsConfig$/.test(name)
    );

    expect(names.sort()).toEqual([
      'pullEndpointsConfig',
      'pushEndpointsConfig',
    ]);
    expect(
      getHelpMetadata().filter((doc) =>
        /^(pull|push)EndpointsConfig$/.test(doc.methodName)
      )
    ).toHaveLength(2);
    for (const name of ['pullEndpointsConfig', 'pushEndpointsConfig']) {
      expect(JSON.stringify(helpOf(name))).not.toMatch(
        /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/
      );
    }
  });

  it.each(['idm.config.pullEndpointsConfig', 'idm.config.pushEndpointsConfig'])(
    'is left out of MCP for now: %s has an entry that excludes it',
    (id) => {
      expect(resolveCapabilityMeta(id)?.excluded).toBe(true);
    }
  );
});

describe('the descriptor of the type', () => {
  it('says what the type is: the places in the lists of the full pull and push, Cloud and ForgeOps, and no volume', () => {
    expect(endpointsConfigType).toEqual({
      key: 'endpoints',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 110,
      importOrder: 120,
      pull: pullEndpointsConfig,
      push: pushEndpointsConfig,
      secrets: 'pending',
    });
    expect(Object.keys(endpointsConfigType)).not.toContain('volume');
  });
});
