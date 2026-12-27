/**
 * Run tests
 *
 *        npm run test:only -- src/ops/NodeOps.customNodesFileSet
 *
 * What is true of the custom nodes (the node types of the node designer) as a file set, and of nothing else:
 *
 * - The pull gives a folder for each custom node, `custom-nodes/nodes/<display name>/`, with the JSON `<display name>.json`
 *   (the script replaced by `{ "file": "<display name>.js" }`, no `_rev`, the keys in order, every `${` escaped) and the script
 *   `<display name>.js` as it is, and owns the folder `custom-nodes/nodes`. The golden folder is the two files of each of the two
 *   custom nodes that the reference exports of the command line hold, byte for byte.
 * - The pull sends the one request of `readCustomNodes`, the list of the node types. A custom node that cannot be written (no
 *   display name, a script that is not a text, a name that is not a name of a file, a folder name that another node has) is a
 *   finding and the other nodes are written; the pull then owns no folder, so that a caller that cleans owned folders cannot
 *   remove the folder of a node that it lacks (proved with a real folder and a writer that cleans).
 * - The push reads the folders in the order of their names and imports each node with `importCustomNodes`: the requests are the
 *   ones that the command line makes, node by node (a create that the tenant answers with a conflict, then an update). The script
 *   is the file of the folder, raw. An id that is not one name, a file without its script, a folder that cannot be used are the
 *   error of their own outcome; a failed write keeps no request.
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
  newState,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
  writeFileSet,
} from '../test/utils/FileSetTestKit';
import { saveJsonToFile, saveTextToFile } from '../utils/ExportImportUtils';
import { getHelpMetadata } from '../utils/HelpUtils';
import { FrodoError } from './FrodoError';
import {
  customNodesConfigType,
  importCustomNodes,
  mergeCustomNodesConfig,
  pullCustomNodesConfig,
  pushCustomNodesConfig,
  readCustomNodes,
  splitCustomNodesConfig,
} from './NodeOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/custom-nodes', import.meta.url)
);
const FOLDER = 'custom-nodes/nodes';
const LIST_URL = 'GET /am/json/node-designer/node-type?_queryFilter=true';
const CREATE = 'POST /am/json/node-designer/node-type';

/** The custom nodes as the tenant answers: the entities of the golden folder, with a `_rev` that the files do not keep. */
const entities = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));

const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

/** A custom node as the tenant has it. */
const node = (more: Record<string, unknown> = {}): Record<string, unknown> => ({
  _id: 'abc-1',
  _rev: '-1',
  serviceName: 'abc',
  displayName: 'Abc',
  description: 'An example.',
  outcomes: ['out'],
  outputs: [],
  inputs: [],
  script: 'action.goTo("out");',
  errorOutcome: false,
  tags: [],
  properties: {},
  ...more,
});

/** The text of a JSON file as a pull writes it. */
const jsonText = (value: unknown): string =>
  `${JSON.stringify(value, null, 2)}\n`;

/** The files of one custom node as a pull writes them, by path. */
const filesOf = (
  name: string,
  more: Record<string, unknown> = {},
  script = 'action.goTo("out");\n'
): Record<string, string> => ({
  [`${FOLDER}/${name}/${name}.json`]: jsonText({
    ...node(),
    _rev: undefined,
    script: { file: `${name}.js` },
    ...more,
  }),
  [`${FOLDER}/${name}/${name}.js`]: script,
});

describe('splitCustomNodesConfig', () => {
  it('gives the golden file set, byte for byte: the JSON and the script of each node, and the folder `custom-nodes/nodes` owned', () => {
    const result = splitCustomNodesConfig(entities());

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('gives the bytes that the command line writes today: the JSON of `saveJsonToFile` without `_rev`, and the script of `saveTextToFile`', () => {
    const directory = mkdtempSync(join(tmpdir(), 'frodo-nodes-'));
    try {
      const state = newState();
      const source = node({ script: 'no newline at the end' });
      saveTextToFile({
        data: source.script as string,
        filename: join(directory, 'Abc.js'),
        state,
      });
      saveJsonToFile({
        data: { ...source, script: { file: 'Abc.js' } },
        filename: join(directory, 'Abc.json'),
        includeMeta: false,
        state,
      });

      const { fileSet } = splitCustomNodesConfig([source]);

      expect(
        Object.fromEntries(fileSet.files.map((f) => [f.path, f.content]))
      ).toEqual({
        [`${FOLDER}/Abc/Abc.js`]: readFileSync(
          join(directory, 'Abc.js'),
          'utf8'
        ),
        [`${FOLDER}/Abc/Abc.json`]: readFileSync(
          join(directory, 'Abc.json'),
          'utf8'
        ),
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('leaves `_rev` out, writes the keys in order and escapes every `${` of the JSON, and writes the script as it is', () => {
    const { fileSet } = splitCustomNodesConfig([
      node({ description: 'costs ${X}', script: 'let a = `${y}`;' }),
    ]);

    const byPath = Object.fromEntries(
      fileSet.files.map((f) => [f.path, f.content])
    );
    expect(byPath[`${FOLDER}/Abc/Abc.json`]).not.toContain('_rev');
    expect(byPath[`${FOLDER}/Abc/Abc.json`]).toContain('costs \\\\${X}');
    expect(byPath[`${FOLDER}/Abc/Abc.js`]).toBe('let a = `${y}`;\n');
    expect(Object.keys(JSON.parse(byPath[`${FOLDER}/Abc/Abc.json`]))).toEqual(
      Object.keys(JSON.parse(byPath[`${FOLDER}/Abc/Abc.json`])).sort()
    );
  });

  it('refuses a node with no display name, or with a script that is not a text (a list included), and writes the others and owns no folder', () => {
    for (const bad of [
      node({ _id: 'bad-1', displayName: undefined }),
      node({ _id: 'bad-1', displayName: '' }),
      node({ _id: 'bad-1', displayName: 7 }),
      node({ _id: 'bad-1', script: undefined }),
      node({ _id: 'bad-1', script: ['a', 'b'] }),
      node({ _id: 'bad-1', script: { file: 'x.js' } }),
    ]) {
      const { fileSet, findings } = splitCustomNodesConfig([node(), bad]);

      expect(findings).toEqual([
        {
          kind: 'refused',
          id: 'bad-1',
          message: expect.stringMatching(
            /^it has no display name that is a text$|^its script is not a text$/
          ),
        },
      ]);
      expect(fileSet.files.map((f) => f.path)).toEqual([
        `${FOLDER}/Abc/Abc.js`,
        `${FOLDER}/Abc/Abc.json`,
      ]);
      expect(fileSet.ownedFolders).toEqual([]);
    }
  });

  it('refuses an id that is not one name or holds `${`, and an entry that has no id, with no id in the message', () => {
    const { fileSet, findings } = splitCustomNodesConfig([
      node(),
      node({ _id: 'a/b-1', displayName: 'Slash' }),
      node({ _id: '..', displayName: 'Dots' }),
      node({ _id: '${X}-1', displayName: 'Placeholder' }),
      node({ _id: 'a\u0007b', displayName: 'Control' }),
      { displayName: 'No id', script: 'x' },
    ]);

    expect(fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/Abc/Abc.js`,
      `${FOLDER}/Abc/Abc.json`,
    ]);
    expect(findings.map(({ kind }) => kind).sort()).toEqual([
      'refused',
      'refused',
      'refused',
      'refused',
      'unreadable',
    ]);
    for (const { message } of findings) {
      expect(message).not.toMatch(/a\/b-1|\$\{X\}|Slash|Dots/);
    }
    expect(fileSet.ownedFolders).toEqual([]);
  });

  it('turns a display name into a name that a file can have: the characters of a path are `%XX`, a drive letter is kept as a name', () => {
    const { fileSet, findings } = splitCustomNodesConfig([
      node({ _id: 'a-1', displayName: 'a/b' }),
      node({ _id: 'b-1', displayName: 'with space' }),
      node({ _id: 'c-1', displayName: 'C:x' }),
      node({ _id: 'd-1', displayName: 'x\u0007y' }),
      node({ _id: 'e-1', displayName: '${NAME}' }),
    ]);

    expect(findings).toEqual([]);
    expect(
      [...new Set(fileSet.files.map((f) => f.path.split('/')[2]))].sort()
    ).toEqual(['C%3Ax', 'a%2Fb', 'with space', 'x%07y', '${NAME}'].sort());
  });

  it('names the script of a node whose display name starts with a letter and a colon like the folder, as the command line did, and not with the `%3A` that the files of other types use after such a letter', () => {
    const { fileSet, findings } = splitCustomNodesConfig([
      node({ displayName: 'a:b' }),
    ]);

    expect(findings).toEqual([]);
    expect(fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/a:b/a:b.js`,
      `${FOLDER}/a:b/a:b.json`,
    ]);
    expect(JSON.parse(fileSet.files[1].content).script).toEqual({
      file: 'a:b.js',
    });
  });

  it('refuses a display name that leaves no name of a file (`..`, `.`), and writes the others', () => {
    const { fileSet, findings } = splitCustomNodesConfig([
      node({ _id: 'a-1', displayName: '..' }),
      node({ _id: 'b-1', displayName: '.' }),
      node(),
    ]);

    expect(findings.map(({ id, kind }) => [id, kind])).toEqual([
      ['a-1', 'refused'],
      ['b-1', 'refused'],
    ]);
    expect(fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/Abc/Abc.js`,
      `${FOLDER}/Abc/Abc.json`,
    ]);
  });

  it('gives the folder of two nodes whose names differ only in case to the id that sorts first, and a collision for the other', () => {
    const { fileSet, findings } = splitCustomNodesConfig([
      node({ _id: 'b-1', displayName: 'node' }),
      node({ _id: 'a-1', displayName: 'Node' }),
    ]);

    expect(fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/Node/Node.js`,
      `${FOLDER}/Node/Node.json`,
    ]);
    expect(findings).toEqual([
      {
        kind: 'collision',
        id: 'b-1',
        firstId: 'a-1',
        message: 'another object has the same folder name',
      },
    ]);
  });

  it('names a display name of 300 characters with a cut name and a checksum, the same for the JSON and the script, and two that start alike apart', () => {
    const long = 'n'.repeat(300);
    const { fileSet, findings } = splitCustomNodesConfig([
      node({ _id: 'a-1', displayName: long }),
      node({ _id: 'b-1', displayName: `${long}x` }),
    ]);

    expect(findings).toEqual([]);
    const folders = [
      ...new Set(fileSet.files.map((f) => f.path.split('/')[2])),
    ];
    expect(folders).toHaveLength(2);
    for (const folder of folders) {
      expect(folder).toMatch(/^n+~[0-9a-f]{8}$/);
      expect(Buffer.byteLength(`${folder}.json`)).toBeLessThanOrEqual(255);
      expect(
        fileSet.files
          .filter((f) => f.path.startsWith(`${FOLDER}/${folder}/`))
          .map((f) => f.path.split('/')[3])
          .sort()
      ).toEqual([`${folder}.js`, `${folder}.json`]);
    }
  });

  it('does not change what it is given', () => {
    const given = entities();
    const before = JSON.stringify(given);
    splitCustomNodesConfig(given);
    expect(JSON.stringify(given)).toBe(before);
  });

  it('owns the folder, empty, when the tenant has no custom node', () => {
    expect(splitCustomNodesConfig([])).toEqual({
      fileSet: { files: [], ownedFolders: [FOLDER] },
      findings: [],
    });
  });
});

describe('pullCustomNodesConfig', () => {
  it('sends the one request of `readCustomNodes`, the list of the node types, and nothing else', async () => {
    const reference = routedTenant({ [LIST_URL]: { data: { result: [] } } });
    await readCustomNodes({ state: reference.state });
    const tenant = routedTenant({
      [LIST_URL]: { data: { result: entities() } },
    });

    await pullCustomNodesConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([LIST_URL]);
    expect(tenant.seen()).toEqual(reference.seen());
  });

  it('gives the golden file set for what the tenant answers, and no finding', async () => {
    const tenant = routedTenant({
      [LIST_URL]: { data: { result: entities() } },
    });

    const result = await pullCustomNodesConfig({ state: tenant.state });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('rejects with the error of the read, and gives no partial file set', async () => {
    const tenant = routedTenant({
      [LIST_URL]: { status: 500, data: { message: 'boom' } },
    });

    await expect(
      pullCustomNodesConfig({ state: tenant.state })
    ).rejects.toThrow('Error reading custom nodes');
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

      const rejection = await pullCustomNodesConfig({
        state: tenant.state,
      }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(rejection).toBeInstanceOf(FrodoError);
      expect((rejection as FrodoError).message).toBe(
        'Error reading the custom-nodes: the answer of the tenant holds no list'
      );
    }
  );

  it('needs the scope of Access Management: a token of another scope sends nothing, and the pull rejects', async () => {
    const tenant = routedTenant(
      { [LIST_URL]: { data: { result: entities() } } },
      { scope: 'fr:idm:*' }
    );

    await expect(
      pullCustomNodesConfig({ state: tenant.state })
    ).rejects.toThrow();
    expect(tenant.seen()).toEqual([]);
  });
});

describe('the ownership of the folder', () => {
  it('lets a writer that cleans owned folders remove the folder of a node that the tenant no longer has, and keeps the folder of a node that the pull could not write', () => {
    const root = mkdtempSync(join(tmpdir(), 'frodo-nodes-'));
    try {
      writeFileSet(
        root,
        splitCustomNodesConfig([
          node(),
          node({ _id: 'old-1', displayName: 'Old' }),
        ]).fileSet
      );
      expect(existsSync(join(root, FOLDER, 'Old', 'Old.json'))).toBe(true);

      // the tenant no longer has `Old`: its folder goes
      writeFileSet(root, splitCustomNodesConfig([node()]).fileSet);
      expect(existsSync(join(root, FOLDER, 'Old'))).toBe(false);
      expect(existsSync(join(root, FOLDER, 'Abc', 'Abc.json'))).toBe(true);

      // the tenant has `Abc` with a script that cannot be written: the folder that is there stays, whole
      const before = filesBelow(join(root, FOLDER));
      const refused = splitCustomNodesConfig([
        node({ script: ['a'] }),
        node({ _id: 'new-1', displayName: 'New' }),
      ]);
      expect(refused.findings).toHaveLength(1);
      writeFileSet(root, refused.fileSet);
      expect(filesBelow(join(root, FOLDER, 'Abc'))).toEqual(
        Object.fromEntries(
          Object.entries(before)
            .filter(([path]) => path.startsWith('Abc/'))
            .map(([path, text]) => [path.slice('Abc/'.length), text])
        )
      );
      expect(existsSync(join(root, FOLDER, 'New', 'New.json'))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('mergeCustomNodesConfig', () => {
  it('reads the folders in the order of their names, with the script of each in the place of its reference, as the file holds it', async () => {
    const reads = await mergeCustomNodesConfig({
      reader: readerOf({
        ...filesOf('Zed', { _id: 'zed-1' }, 'z();\n'),
        ...filesOf('Abc', {}, 'let a = `${NOT_FILLED}`;\n'),
        [`${FOLDER}/loose.txt`]: 'not a folder',
      }),
      state: newState(),
    });

    expect(reads.map((read) => read.id)).toEqual(['abc-1', 'zed-1']);
    expect(reads[0].object?.script).toBe('let a = `${NOT_FILLED}`;\n');
    expect(reads[1].object?.script).toBe('z();\n');
  });

  it('reads the script from the file named like the folder and not from the reference of the JSON', async () => {
    const reads = await mergeCustomNodesConfig({
      reader: readerOf({
        ...filesOf('Abc', { script: { file: '../Other/Other.js' } }),
        [`${FOLDER}/Other/Other.js`]: 'other\n',
      }),
      state: newState(),
    });

    expect(reads[0].error).toBeUndefined();
    expect(reads[0].object?.script).toBe('action.goTo("out");\n');
  });

  it('fails a folder without its script or without its JSON, and names the file', async () => {
    const reads = await mergeCustomNodesConfig({
      reader: readerOf({
        [`${FOLDER}/NoScript/NoScript.json`]: jsonText({ _id: 'a-1' }),
        [`${FOLDER}/NoJson/NoJson.js`]: 'x',
      }),
      state: newState(),
    });

    expect(reads.map((read) => [read.id, read.error?.message])).toEqual([
      [
        `${FOLDER}/NoJson/NoJson.json`,
        `The file ${FOLDER}/NoJson/NoJson.json does not exist.`,
      ],
      [
        `${FOLDER}/NoScript/NoScript.json`,
        'The file of the script does not exist.',
      ],
    ]);
  });
});

describe('pushCustomNodesConfig', () => {
  const routes = {
    [CREATE]: { status: 409, data: { message: 'Node Type already exists' } },
    'PUT *': { data: {} },
  };

  it('sends for each node the create request and, when the tenant answers with a conflict, the update request, in the order of the folders: the requests of `importCustomNodes`, node by node', async () => {
    const reference = routedTenant(routes);
    for (const source of [
      node({ script: 'abc();\n' }),
      node({ _id: 'zed-1', displayName: 'Zed', script: 'zed();\n' }),
    ]) {
      await importCustomNodes({
        importData: { nodeTypes: { [source._id as string]: source as never } },
        options: { reUuid: false, wait: false },
        state: reference.state,
      });
    }
    const tenant = routedTenant(routes);

    const outcomes = await pushCustomNodesConfig({
      reader: readerOf({
        ...filesOf(
          'Zed',
          { _id: 'zed-1', displayName: 'Zed', serviceName: 'zed' },
          'zed();\n'
        ),
        ...filesOf('Abc', {}, 'abc();\n'),
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'abc-1' }, { id: 'zed-1' }]);
    expect(tenant.seen()).toEqual([
      CREATE,
      'PUT /am/json/node-designer/node-type/abc-1',
      CREATE,
      'PUT /am/json/node-designer/node-type/zed-1',
    ]);
    expect(
      tenant.requests().map(({ method, path }) => `${method} ${path}`)
    ).toEqual(
      reference.requests().map(({ method, path }) => `${method} ${path}`)
    );
  });

  it('sends the node with the script of the file as its body, and no reference', async () => {
    const tenant = routedTenant(routes);

    await pushCustomNodesConfig({
      reader: readerOf(
        filesOf('Abc', { description: 'plain' }, 'let a = 1;\n')
      ),
      state: tenant.state,
    });

    const [create, update] = tenant.requests();
    expect(create.body).toEqual(
      expect.objectContaining({
        _id: 'abc-1',
        description: 'plain',
        script: 'let a = 1;\n',
      })
    );
    expect(update.body).toEqual(create.body);
  });

  it('gives one outcome for each folder; a folder that cannot be used sends no request, and the others are pushed', async () => {
    const tenant = routedTenant(routes);

    const outcomes = await pushCustomNodesConfig({
      reader: readerOf({
        ...filesOf('Abc'),
        ...filesOf('Other', { _id: 'managed' }),
        ...filesOf('Slash', { _id: 'a/b' }),
        ...filesOf('Placeholder', { _id: '${X}' }),
        [`${FOLDER}/NoScript/NoScript.json`]: jsonText({ _id: 'n-1' }),
        [`${FOLDER}/Twin/Twin.json`]: jsonText({ _id: 'abc-1' }),
        [`${FOLDER}/Twin/Twin.js`]: 'twin',
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error === undefined])).toEqual([
      ['abc-1', true],
      [`${FOLDER}/NoScript/NoScript.json`, false],
      ['managed', true],
      [`${FOLDER}/Placeholder/Placeholder.json`, false],
      [`${FOLDER}/Slash/Slash.json`, false],
      [`${FOLDER}/Twin/Twin.json`, false],
    ]);
    // `managed` is one name: it is an id that the tenant may have for a node type; the engine only refuses what is not a name
    expect(
      tenant.seen().filter((line) => line.startsWith('POST'))
    ).toHaveLength(2);
    expect(everythingOf(outcomes[5].error)).toContain(
      `The file ${FOLDER}/Twin/Twin.json holds the same _id as the file ${FOLDER}/Abc/Abc.json.`
    );
  });

  it('is the error of the outcome of a node that the tenant refuses, with the status in its causes, and goes on with the others', async () => {
    const tenant = routedTenant({
      [CREATE]: (request) =>
        (request.body as { _id?: string })._id === 'abc-1'
          ? { status: 500, data: { message: 'broken' } }
          : { status: 409, data: { message: 'exists' } },
      'PUT *': { data: {} },
    });

    const outcomes = await pushCustomNodesConfig({
      reader: readerOf({
        ...filesOf('Abc'),
        ...filesOf('Zed', { _id: 'zed-1' }),
      }),
      state: tenant.state,
    });

    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[0].error)).toContain('500');
    expect(outcomes[1]).toEqual({ id: 'zed-1' });
  });

  it('gives nothing for a file set that has no folder of custom nodes, and sends nothing', async () => {
    const tenant = routedTenant(routes);

    expect(
      await pushCustomNodesConfig({ reader: readerOf({}), state: tenant.state })
    ).toEqual([]);
    expect(tenant.seen()).toEqual([]);
  });

  it('rejects when the reader cannot list the folder', async () => {
    const tenant = routedTenant(routes);

    await expect(
      pushCustomNodesConfig({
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
  it.each(ROUND_TRIP_TEXTS)(
    'gives the tenant the node that it had, with $name in a value and in the script',
    async ({ text, state: values }) => {
      const pulled = splitCustomNodesConfig([
        node({ description: text, script: `// ${text}\n` }),
      ]);
      const tenant = routedTenant({
        [CREATE]: { status: 409, data: { message: 'exists' } },
        'PUT *': { data: {} },
      });
      for (const [name, value] of Object.entries(values ?? {})) {
        tenant.state.setEnv(name, value);
      }

      await pushCustomNodesConfig({
        reader: readerOf(
          Object.fromEntries(
            pulled.fileSet.files.map((f) => [f.path, f.content])
          )
        ),
        state: tenant.state,
      });

      const body = tenant.requests()[0].body as Record<string, unknown>;
      // a node import fills no placeholder again, whatever the state holds
      expect(body.description).toBe(text);
      // the script is read as it is: nothing is filled in it
      expect(body.script).toBe(`// ${text}\n`);
    }
  );
});

describe('the methods of the facade', () => {
  const instance = () => {
    const tenant = routedTenant({
      [LIST_URL]: { data: { result: entities() } },
      [CREATE]: { status: 409, data: { message: 'exists' } },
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

    const result = await library.authn.node.pullCustomNodesConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(tenant.seen()).toEqual([LIST_URL]);
  });

  it('pushes with the state of the instance: the create and the update request of each node', async () => {
    const { library, tenant } = instance();

    const outcomes = await library.authn.node.pushCustomNodesConfig(
      readerOf(goldenFiles())
    );

    expect(outcomes.map(({ error }) => error)).toEqual([undefined, undefined]);
    expect(tenant.seen().map((line) => line.split(' ')[0])).toEqual([
      'POST',
      'PUT',
      'POST',
      'PUT',
    ]);
  });

  it('takes the reader and a selection: the push has no result callback, in the code and in the generated help', () => {
    expect(instance().library.authn.node.pushCustomNodesConfig.length).toBe(2);
    expect(helpOf('pushCustomNodesConfig')?.params.map((p) => p.name)).toEqual([
      'reader',
      'select',
    ]);
    expect(helpOf('pushCustomNodesConfig')?.signature).toBe(
      'pushCustomNodesConfig( reader: FileSetReader, select?: ObjectSelector ): Promise<PushOutcome[]>'
    );
    expect(helpOf('pullCustomNodesConfig')?.params.map((p) => p.name)).toEqual([
      'select',
    ]);
    expect(helpOf('pullCustomNodesConfig')?.signature).toBe(
      'pullCustomNodesConfig(select?: ObjectSelector): Promise<PullResult>'
    );
  });

  it('has each of the two methods once on the facade and once in the generated help, and no word of the command line in its help', () => {
    const names = Object.keys(instance().library.authn.node).filter((name) =>
      /^(pull|push)CustomNodesConfig$/.test(name)
    );

    expect(names.sort()).toEqual([
      'pullCustomNodesConfig',
      'pushCustomNodesConfig',
    ]);
    expect(
      getHelpMetadata().filter((doc) =>
        /^(pull|push)CustomNodesConfig$/.test(doc.methodName)
      )
    ).toHaveLength(2);
    for (const name of ['pullCustomNodesConfig', 'pushCustomNodesConfig']) {
      expect(JSON.stringify(helpOf(name))).not.toMatch(
        /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/
      );
    }
  });

  it.each([
    'authn.node.pullCustomNodesConfig',
    'authn.node.pushCustomNodesConfig',
  ])('is left out of MCP for now: %s has an entry that excludes it', (id) => {
    expect(resolveCapabilityMeta(id)?.excluded).toBe(true);
  });
});

describe('the descriptor of the type', () => {
  it('says what the type is: the places in the lists of the full pull and push, every deployment, and no volume', () => {
    expect(customNodesConfigType).toEqual({
      key: 'custom-nodes',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 80,
      importOrder: 90,
      pull: pullCustomNodesConfig,
      push: pushCustomNodesConfig,
      secrets: 'replace',
    });
    expect(Object.keys(customNodesConfigType)).not.toContain('volume');
  });
});
