/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.schedulesFileSet
 *
 * What is true of the schedules as a file set, and of nothing else:
 *
 * - The pull gives a folder for each schedule, `schedules/<name>/`, with the JSON `<name>.json` (`_rev` kept, the keys in order,
 *   every `${` escaped) and, for a schedule that runs a script, the script `<name>.js` as the tenant has it, and owns the folder
 *   `schedules`. The script is taken out in two places only: `invokeContext.script.source` of a schedule that invokes the service
 *   `script`, and `invokeContext.task.script.source` of one that invokes `taskscanner`; where it was is `{ "file": "<name>.js" }`.
 *   The golden folder is the files of the four schedules that the reference exports of the command line hold, byte for byte.
 * - The pull sends the one request of `readConfigEntitiesByType`, the list of the config entities whose id starts with
 *   `schedule`. The settings of the scheduler (`scheduler`) are a `not-of-type` finding and leave the folder owned. A schedule
 *   that cannot be written (a script that is not a text, an id or a name that is not a name of a file, a folder name that another
 *   schedule has) is a finding and the other schedules are written; the pull then owns no folder, so that a caller that cleans
 *   owned folders cannot remove the folder of a schedule that it lacks (proved with a real folder and a writer that cleans).
 * - The push reads the folders in the order of their names and imports each schedule with `importConfigEntities`: the requests
 *   are the ones that the command line makes, one update for each schedule, in the order of the folders. The script is the file
 *   that the JSON refers to in the place where a pull put it, raw. A folder that holds no JSON of its own is not a schedule and
 *   gets no outcome, as the command line skipped it. An id that is not `schedule/` and one name, a file that is not there, a
 *   reference that a placeholder made or that leaves the folder, a folder that cannot be used are the error of their own outcome
 *   with no request; a failed write keeps no request.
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
  importConfigEntities,
  mergeSchedulesConfig,
  pullSchedulesConfig,
  pushSchedulesConfig,
  readConfigEntitiesByType,
  schedulesConfigType,
  splitSchedulesConfig,
} from './IdmConfigOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/schedules', import.meta.url)
);
const FOLDER = 'schedules';
/** The one request of a pull: the config entities whose id starts with `schedule`. */
const LIST_URL = "GET /openidm/config?_queryFilter=_id%20sw%20'schedule'";
const PUT = 'PUT /openidm/config/schedule';

/** The schedules as the tenant answers: the entities of the golden folder, the scripts inside. */
const entities = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

/** A schedule that invokes the service `script`, as the tenant has it. */
const schedule = (
  more: Record<string, unknown> = {},
  source: unknown = 'return {};'
): Record<string, unknown> => ({
  _id: 'schedule/sample',
  _rev: '-1',
  enabled: true,
  invokeService: 'script',
  invokeContext: { script: { type: 'text/javascript', source } },
  schedule: '0 0 0 * * ?',
  type: 'cron',
  ...more,
});

/** A schedule that invokes the service `taskscanner`, as the tenant has it. */
const scanner = (
  more: Record<string, unknown> = {},
  source: unknown = 'return {};'
): Record<string, unknown> => ({
  _id: 'schedule/scan',
  enabled: false,
  invokeService: 'taskscanner',
  invokeContext: {
    scan: { object: 'managed/user' },
    task: { script: { type: 'text/javascript', source } },
  },
  type: 'simple',
  ...more,
});

/** The text of a JSON file as a pull writes it. */
const jsonText = (value: unknown): string =>
  `${JSON.stringify(value, null, 2)}\n`;

/** The files of one schedule that invokes `script`, as a pull writes them, by path. */
function filesOf(
  name: string,
  more: Record<string, unknown> = {},
  script = 'return {};\n'
): Record<string, string> {
  return {
    [`${FOLDER}/${name}/${name}.json`]: jsonText({
      _id: `schedule/${name}`,
      enabled: true,
      invokeContext: {
        script: { file: `${name}.js`, type: 'text/javascript' },
      },
      invokeService: 'script',
      ...more,
    }),
    [`${FOLDER}/${name}/${name}.js`]: script,
  };
}

/** The paths of the files of a file set, in order. */
const pathsOf = (fileSet: { files: { path: string }[] }): string[] =>
  fileSet.files.map((file) => file.path);

/** The JSON of a path of a file set. */
const jsonAt = (
  fileSet: { files: { path: string; content: string }[] },
  path: string
): Record<string, any> =>
  JSON.parse(fileSet.files.find((file) => file.path === path)?.content ?? '{}');

const refused = (id: string) => ({
  kind: 'refused',
  id,
  message: expect.any(String),
});

describe('splitSchedulesConfig', () => {
  it('gives the golden file set, byte for byte: the JSON of each schedule and the script of the ones that run one, and the folder `schedules` owned', () => {
    const result = splitSchedulesConfig(entities());

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('gives the bytes that the command line writes today: the JSON of `saveJsonToFile` with its `_rev`, and the script of `saveTextToFile`', () => {
    const directory = mkdtempSync(join(tmpdir(), 'frodo-schedules-'));
    try {
      const state = routedTenant({}).state;
      saveTextToFile({
        data: 'no newline at the end',
        filename: join(directory, 'sample.js'),
        state,
      });
      saveJsonToFile({
        data: {
          ...schedule(),
          invokeContext: {
            script: { type: 'text/javascript', file: 'sample.js' },
          },
        },
        filename: join(directory, 'sample.json'),
        includeMeta: false,
        keepRev: true,
        state,
      });

      const { fileSet } = splitSchedulesConfig([
        schedule({}, 'no newline at the end'),
      ]);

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
    const { fileSet } = splitSchedulesConfig([
      schedule({ description: 'costs ${X}' }, 'let a = `${y}`;'),
    ]);

    const json = fileSet.files.find((f) => f.path.endsWith('.json'))
      ?.content as string;
    expect(JSON.parse(json)._rev).toBe('-1');
    expect(json).toContain('costs \\\\${X}');
    expect(json).not.toContain('"source"');
    expect(Object.keys(JSON.parse(json))).toEqual(
      [...Object.keys(JSON.parse(json))].sort()
    );
    expect(fileSet.files.find((f) => f.path.endsWith('.js'))?.content).toBe(
      'let a = `${y}`;\n'
    );
  });

  it('takes the script out of the place of the service that the schedule invokes, and names the file where it was', () => {
    const { fileSet, findings } = splitSchedulesConfig([
      schedule({ _id: 'schedule/a' }, 'script();'),
      scanner({ _id: 'schedule/b' }, 'scan();'),
    ]);

    expect(findings).toEqual([]);
    expect(pathsOf(fileSet)).toEqual([
      `${FOLDER}/a/a.js`,
      `${FOLDER}/a/a.json`,
      `${FOLDER}/b/b.js`,
      `${FOLDER}/b/b.json`,
    ]);
    expect(jsonAt(fileSet, `${FOLDER}/a/a.json`).invokeContext).toEqual({
      script: { type: 'text/javascript', file: 'a.js' },
    });
    expect(jsonAt(fileSet, `${FOLDER}/b/b.json`).invokeContext).toEqual({
      scan: { object: 'managed/user' },
      task: { script: { type: 'text/javascript', file: 'b.js' } },
    });
  });

  it('takes a script out of no other place: a source in the place of the other service, in a schedule that invokes another service, or empty, stays in the JSON and gives no script file', () => {
    const { fileSet, findings } = splitSchedulesConfig([
      // the service `script` has its script in `invokeContext.script`, not in the task
      schedule({
        _id: 'schedule/a',
        invokeContext: { task: { script: { source: 'x();' } } },
      }),
      // the service `taskscanner` has it in the task, not in `invokeContext.script`
      scanner({
        _id: 'schedule/b',
        invokeContext: { script: { source: 'x();' } },
      }),
      // another service has none that is taken out
      schedule({ _id: 'schedule/c', invokeService: 'other' }, 'x();'),
      schedule({ _id: 'schedule/d', invokeService: 'constructor' }, 'x();'),
      // an empty source is not a script
      schedule({ _id: 'schedule/e' }, ''),
      // no invoke context
      schedule({ _id: 'schedule/f', invokeContext: undefined }),
      schedule({ _id: 'schedule/g', invokeContext: 'text' }),
    ]);

    expect(findings).toEqual([]);
    expect(pathsOf(fileSet)).toEqual(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((n) => `${FOLDER}/${n}/${n}.json`)
    );
    expect(jsonAt(fileSet, `${FOLDER}/a/a.json`).invokeContext).toEqual({
      task: { script: { source: 'x();' } },
    });
    expect(jsonAt(fileSet, `${FOLDER}/c/c.json`).invokeContext.script).toEqual({
      type: 'text/javascript',
      source: 'x();',
    });
    expect(jsonAt(fileSet, `${FOLDER}/e/e.json`).invokeContext.script).toEqual({
      type: 'text/javascript',
      source: '',
    });
  });

  it('leaves out the settings of the scheduler and an id of another type, each with its reason, and still owns the folder', () => {
    const { fileSet, findings } = splitSchedulesConfig([
      schedule(),
      { _id: 'scheduler', threadPool: {} },
      { _id: 'scheduleX', enabled: true },
    ]);

    expect(pathsOf(fileSet)).toHaveLength(2);
    expect(findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['not-of-type', 'scheduleX'],
      ['not-of-type', 'scheduler'],
    ]);
    expect(fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('refuses a schedule whose script is not a text, writes the others and owns no folder', () => {
    for (const bad of [
      schedule({ _id: 'schedule/bad' }, { code: 'x' }),
      schedule({ _id: 'schedule/bad' }, ['a', 'b']),
      schedule({ _id: 'schedule/bad' }, 7),
      schedule({ _id: 'schedule/bad' }, true),
      scanner({ _id: 'schedule/bad' }, { code: 'x' }),
    ]) {
      const { fileSet, findings } = splitSchedulesConfig([schedule(), bad]);

      expect(findings).toEqual([refused('schedule/bad')]);
      expect(pathsOf(fileSet)).toEqual([
        `${FOLDER}/sample/sample.js`,
        `${FOLDER}/sample/sample.json`,
      ]);
      expect(fileSet.ownedFolders).toEqual([]);
    }
  });

  it('writes a schedule whose script is a file on the server as its JSON alone, with its own reference, as the command line did, and owns the folder', () => {
    const { fileSet, findings } = splitSchedulesConfig([
      schedule(),
      schedule({
        _id: 'schedule/srv',
        invokeContext: {
          script: { type: 'text/javascript', file: 'script/server.js' },
        },
      }),
    ]);

    expect(findings).toEqual([]);
    expect(pathsOf(fileSet)).toEqual([
      `${FOLDER}/sample/sample.js`,
      `${FOLDER}/sample/sample.json`,
      `${FOLDER}/srv/srv.json`,
    ]);
    expect(jsonAt(fileSet, `${FOLDER}/srv/srv.json`).invokeContext).toEqual({
      script: { file: 'script/server.js', type: 'text/javascript' },
    });
    expect(fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('says what is wrong without a value of the schedule in the message', () => {
    const { findings } = splitSchedulesConfig([
      schedule({ _id: 'schedule/bad' }, { canary: 'SCRIPT-CANARY' }),
    ]);

    expect(findings).toHaveLength(1);
    expect(findings[0].message).not.toMatch(/CANARY|bad/);
  });

  it('refuses an id that is not `schedule/` and one name or holds `${`, an entry that has no id, with no id in the message', () => {
    const { fileSet, findings } = splitSchedulesConfig([
      schedule(),
      schedule({ _id: 'schedule/a/b' }),
      schedule({ _id: 'schedule/..' }),
      schedule({ _id: 'schedule/${X}' }),
      schedule({ _id: 'schedule/a\u0007b' }),
      schedule({ _id: 'schedule/' }),
      { enabled: true },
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

  it('turns the name of a schedule into a name that a file can have: the characters of a path are `%XX`, a drive letter is kept as a name', () => {
    const { fileSet, findings } = splitSchedulesConfig([
      schedule({ _id: 'schedule/with space' }),
      schedule({ _id: 'schedule/C:x' }),
      schedule({ _id: 'schedule/x\u0007y' }),
    ]);

    expect(findings).toEqual([refused('schedule/x\u0007y')]);
    expect(
      [...new Set(fileSet.files.map((f) => f.path.split('/')[1]))].sort()
    ).toEqual(['C%3Ax', 'with space'].sort());
    expect(
      jsonAt(fileSet, `${FOLDER}/C%3Ax/C%3Ax.json`).invokeContext.script.file
    ).toBe('C%3Ax.js');
  });

  it('gives the folder of two names that differ only in case to the id that sorts first, and a collision for the other', () => {
    const { fileSet, findings } = splitSchedulesConfig([
      schedule({ _id: 'schedule/node' }),
      schedule({ _id: 'schedule/Node' }),
    ]);

    expect([
      ...new Set(fileSet.files.map((f) => f.path.split('/')[1])),
    ]).toEqual(['Node']);
    expect(findings).toEqual([
      {
        kind: 'collision',
        id: 'schedule/node',
        firstId: 'schedule/Node',
        message: 'another object has the same folder name',
      },
    ]);
    expect(fileSet.ownedFolders).toEqual([]);
  });

  it('names a schedule of 300 characters with a cut name and a checksum, the same for both files, and two that start alike apart', () => {
    const long = 'n'.repeat(300);
    const { fileSet, findings } = splitSchedulesConfig([
      schedule({ _id: `schedule/${long}` }),
      scanner({ _id: `schedule/${long}x` }),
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
        .map((f) => f.path.split('/')[2])
        .sort();
      expect(names).toEqual([`${folder}.js`, `${folder}.json`]);
      for (const name of names) {
        expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
      }
    }
  });

  it('does not change what it is given', () => {
    const given = entities();
    const before = JSON.stringify(given);
    splitSchedulesConfig(given);
    expect(JSON.stringify(given)).toBe(before);
  });

  it('owns the folder, empty, when the tenant has no schedule', () => {
    expect(splitSchedulesConfig([])).toEqual({
      fileSet: { files: [], ownedFolders: [FOLDER] },
      findings: [],
    });
  });
});

describe('pullSchedulesConfig', () => {
  it('sends the one request of `readConfigEntitiesByType`, the list of the config entities, and nothing else', async () => {
    const reference = routedTenant({ [LIST_URL]: { data: { result: [] } } });
    await readConfigEntitiesByType({
      type: 'schedule',
      state: reference.state,
    });
    const tenant = routedTenant({
      [LIST_URL]: { data: { result: entities() } },
    });

    await pullSchedulesConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([LIST_URL]);
    expect(tenant.seen()).toEqual(reference.seen());
  });

  it('gives the golden file set for what the tenant answers, and no finding', async () => {
    const tenant = routedTenant({
      [LIST_URL]: { data: { result: entities() } },
    });

    const result = await pullSchedulesConfig({ state: tenant.state });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('leaves out the settings of the scheduler that the same list holds', async () => {
    const tenant = routedTenant({
      [LIST_URL]: {
        data: { result: [...entities(), { _id: 'scheduler', threadPool: {} }] },
      },
    });

    const result = await pullSchedulesConfig({ state: tenant.state });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings.map(({ kind }) => kind)).toEqual(['not-of-type']);
  });

  it('rejects with the error of the read, and gives no partial file set', async () => {
    const tenant = routedTenant({
      [LIST_URL]: { status: 500, data: { message: 'boom' } },
    });

    await expect(pullSchedulesConfig({ state: tenant.state })).rejects.toThrow(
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

      const rejection = await pullSchedulesConfig({ state: tenant.state }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(rejection).toBeInstanceOf(FrodoError);
      expect((rejection as FrodoError).message).toBe(
        'Error reading the schedules: the answer of the tenant holds no list'
      );
    }
  );
});

describe('the ownership of the folder', () => {
  it('lets a writer that cleans owned folders remove the folder of a schedule that the tenant no longer has, and keeps the folder of a schedule that the pull could not write', () => {
    const root = mkdtempSync(join(tmpdir(), 'frodo-schedules-'));
    try {
      writeFileSet(
        root,
        splitSchedulesConfig([schedule(), schedule({ _id: 'schedule/old' })])
          .fileSet
      );
      expect(existsSync(join(root, FOLDER, 'old', 'old.json'))).toBe(true);

      // the tenant no longer has `old`: its folder goes
      writeFileSet(root, splitSchedulesConfig([schedule()]).fileSet);
      expect(existsSync(join(root, FOLDER, 'old'))).toBe(false);
      expect(existsSync(join(root, FOLDER, 'sample', 'sample.json'))).toBe(
        true
      );

      // the tenant has `sample` with a script that cannot be written: the folder that is there stays, whole
      const before = filesBelow(join(root, FOLDER, 'sample'));
      const result = splitSchedulesConfig([
        schedule({}, ['a']),
        schedule({ _id: 'schedule/new' }),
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

describe('mergeSchedulesConfig', () => {
  const state = () => routedTenant({}).state;

  it('looks for the file of a script that is a file on the server below the folder of the schedule, as the command line did, and fails the folder when it is not there', async () => {
    const json = jsonText({
      _id: 'schedule/srv',
      enabled: true,
      invokeContext: {
        script: { type: 'text/javascript', file: 'script/server.js' },
      },
      invokeService: 'script',
    });

    const reads = await mergeSchedulesConfig({
      reader: readerOf({
        [`${FOLDER}/srv/srv.json`]: json,
        [`${FOLDER}/there/there.json`]: json.replace(
          'schedule/srv',
          'schedule/there'
        ),
        [`${FOLDER}/there/script/server.js`]: 'return 1;\n',
      }),
      state: state(),
    });

    expect(reads.map(({ id, error }) => [id, error !== undefined])).toEqual([
      [`${FOLDER}/srv/srv.json`, true],
      ['schedule/there', false],
    ]);
    expect(everythingOf(reads[0].error)).toContain('does not exist');
    expect(reads[1].object?.invokeContext).toEqual({
      script: { source: 'return 1;\n', type: 'text/javascript' },
    });
  });

  it('reads the folders in the order of their names, with the script in the place of its reference, as the file holds it', async () => {
    const reads = await mergeSchedulesConfig({
      reader: readerOf({
        ...filesOf('zed', {}, 'z();\n'),
        ...filesOf('abc', {}, 'let a = `${NOT_FILLED}`;\n'),
        [`${FOLDER}/loose.txt`]: 'not a folder',
      }),
      state: state(),
    });

    expect(reads.map((read) => read.id)).toEqual([
      'schedule/abc',
      'schedule/zed',
    ]);
    expect(reads[0].object?.invokeContext).toEqual({
      script: {
        source: 'let a = `${NOT_FILLED}`;\n',
        type: 'text/javascript',
      },
    });
    expect(reads[1].object?.invokeContext).toEqual({
      script: { source: 'z();\n', type: 'text/javascript' },
    });
  });

  it('reads the script of a schedule that invokes the task scanner from the task', async () => {
    const reads = await mergeSchedulesConfig({
      reader: readerOf({
        [`${FOLDER}/scan/scan.json`]: jsonText({
          _id: 'schedule/scan',
          invokeContext: { task: { script: { file: 'scan.js' } } },
          invokeService: 'taskscanner',
        }),
        [`${FOLDER}/scan/scan.js`]: 'scan();\n',
      }),
      state: state(),
    });

    expect(reads[0].error).toBeUndefined();
    expect(reads[0].object?.invokeContext).toEqual({
      task: { script: { source: 'scan();\n' } },
    });
  });

  it('fills the placeholders of the JSON and of the script with the values of the state, once', async () => {
    const s = state();
    s.setEnv('DESCRIPTION', 'filled');
    const reads = await mergeSchedulesConfig({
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
    expect((reads[0].object?.invokeContext as any).script.source).toBe(
      'let a = `filled ${own} \\${DESCRIPTION}`;\n'
    );
  });

  it('skips a folder that holds no JSON of its own, as the command line did, and reads a script that is no reference only where the service has one', async () => {
    const reads = await mergeSchedulesConfig({
      reader: readerOf({
        [`${FOLDER}/nojson/nojson.js`]: 'x();',
        [`${FOLDER}/other/not-the-name.json`]: jsonText({ _id: 'schedule/x' }),
        // the service `script` has its script in `invokeContext.script`: a reference in the task is not read
        [`${FOLDER}/wrong/wrong.json`]: jsonText({
          _id: 'schedule/wrong',
          invokeContext: { task: { script: { file: 'wrong.js' } } },
          invokeService: 'script',
        }),
        [`${FOLDER}/wrong/wrong.js`]: 'wrong();',
        [`${FOLDER}/inline/inline.json`]: jsonText({
          _id: 'schedule/inline',
          invokeContext: { script: { source: 'inline();' } },
          invokeService: 'script',
        }),
      }),
      state: state(),
    });

    expect(reads.map(({ id, error }) => [id, error])).toEqual([
      ['schedule/inline', undefined],
      ['schedule/wrong', undefined],
    ]);
    expect(reads[0].object?.invokeContext).toEqual({
      script: { source: 'inline();' },
    });
    expect(reads[1].object?.invokeContext).toEqual({
      task: { script: { file: 'wrong.js' } },
    });
  });

  it('sends the script that the JSON holds when its reference is empty, as the command line did, and reads no file for it', async () => {
    const reads = await mergeSchedulesConfig({
      reader: readerOf({
        [`${FOLDER}/empty/empty.json`]: jsonText({
          _id: 'schedule/empty',
          invokeContext: { script: { file: '', source: 'inline();' } },
          invokeService: 'script',
        }),
      }),
      state: state(),
    });

    expect(reads.map(({ id, error }) => [id, error])).toEqual([
      ['schedule/empty', undefined],
    ]);
    expect(reads[0].object?.invokeContext).toEqual({
      script: { file: '', source: 'inline();' },
    });
  });

  it('fails the folder with a reference that is not one that a pull wrote, and names no reference', async () => {
    const s = state();
    s.setEnv('PLACE', 'placeholder');
    const inScript = (file: unknown) => ({
      invokeContext: { script: { file } },
    });
    const reads = await mergeSchedulesConfig({
      reader: readerOf({
        ...filesOf('up', inScript('../other/x.js')),
        [`${FOLDER}/other/x.js`]: 'other',
        ...filesOf('drive', inScript('C:x.js')),
        ...filesOf('number', inScript(7)),
        ...filesOf('list', inScript(['a.js'])),
        ...filesOf('gone', inScript('missing.js')),
        ...filesOf('placeholder', inScript('${PLACE}.js')),
      }),
      state: s,
    });

    expect(reads.map(({ id, error }) => [id, error !== undefined])).toEqual(
      ['drive', 'gone', 'list', 'number', 'placeholder', 'up'].map((name) => [
        `${FOLDER}/${name}/${name}.json`,
        true,
      ])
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

describe('pushSchedulesConfig', () => {
  const routes = { 'PUT *': { data: {} } };
  const bodyOf = (request: { body: unknown }) =>
    request.body as Record<string, unknown>;

  it('sends the update request of each schedule of the golden folder, in the order of the folders, with the scripts in the body: the requests of `importConfigEntities`, schedule by schedule', async () => {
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

    const outcomes = await pushSchedulesConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(outcomes).toEqual(entities().map(({ _id }) => ({ id: _id })));
    expect(tenant.seen()).toEqual([
      `${PUT}/Groovy`,
      `${PUT}/Javascript`,
      `${PUT}/taskscan_activate`,
      `${PUT}/taskscan_expire`,
    ]);
    expect(tenant.requests()).toEqual(expected);
    expect(tenant.requests().map(bodyOf)).toEqual(entities());
  });

  it('sends the file as the script and no reference', async () => {
    const tenant = routedTenant(routes);

    await pushSchedulesConfig({
      reader: readerOf(filesOf('abc', {}, 'let a = `${NOT_FILLED}`;\n')),
      state: tenant.state,
    });

    expect(bodyOf(tenant.requests()[0])).toEqual({
      _id: 'schedule/abc',
      enabled: true,
      invokeContext: {
        script: {
          source: 'let a = `${NOT_FILLED}`;\n',
          type: 'text/javascript',
        },
      },
      invokeService: 'script',
    });
  });

  it('gives one outcome for each folder that holds a JSON; a folder that cannot be used sends no request, and the others are pushed', async () => {
    const tenant = routedTenant(routes);

    const outcomes = await pushSchedulesConfig({
      reader: readerOf({
        ...filesOf('abc'),
        ...filesOf('other', { _id: 'managed' }),
        ...filesOf('slash', { _id: 'schedule/a/b' }),
        ...filesOf('placeholder', { _id: 'schedule/${X}' }),
        ...filesOf('typed', { _id: 7 }),
        [`${FOLDER}/noscript/noscript.json`]: jsonText({
          _id: 'schedule/noscript',
          invokeContext: { script: { file: 'noscript.js' } },
          invokeService: 'script',
        }),
        [`${FOLDER}/twin/twin.json`]: jsonText({ _id: 'schedule/abc' }),
        [`${FOLDER}/nojson/nojson.js`]: 'a();',
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error === undefined])).toEqual([
      ['schedule/abc', true],
      [`${FOLDER}/noscript/noscript.json`, false],
      [`${FOLDER}/other/other.json`, false],
      [`${FOLDER}/placeholder/placeholder.json`, false],
      [`${FOLDER}/slash/slash.json`, false],
      [`${FOLDER}/twin/twin.json`, false],
      [`${FOLDER}/typed/typed.json`, false],
    ]);
    expect(tenant.seen()).toEqual([`${PUT}/abc`]);
    expect(everythingOf(outcomes[5].error)).toContain(
      `The file ${FOLDER}/twin/twin.json holds the same _id as the file ${FOLDER}/abc/abc.json.`
    );
  });

  it('is the error of the outcome of a schedule that the tenant refuses, with the status in its causes, and goes on with the others', async () => {
    const tenant = routedTenant({
      [`${PUT}/abc`]: { status: 500, data: { message: 'broken' } },
      'PUT *': { data: {} },
    });

    const outcomes = await pushSchedulesConfig({
      reader: readerOf({ ...filesOf('abc'), ...filesOf('zed') }),
      state: tenant.state,
    });

    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[0].error)).toContain('500');
    expect(outcomes[1]).toEqual({ id: 'schedule/zed' });
  });

  it('gives nothing for a file set that has no folder of schedules, and sends nothing', async () => {
    const tenant = routedTenant(routes);

    expect(
      await pushSchedulesConfig({ reader: readerOf({}), state: tenant.state })
    ).toEqual([]);
    expect(tenant.seen()).toEqual([]);
  });

  it('rejects when the reader cannot list the folder', async () => {
    const tenant = routedTenant(routes);

    await expect(
      pushSchedulesConfig({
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
      const pulled = splitSchedulesConfig([
        schedule({ description: text }, script),
      ]);
      const tenant = routedTenant({ 'PUT *': { data: {} } });
      for (const [name, value] of Object.entries(values ?? {})) {
        tenant.state.setEnv(name, value);
      }

      await pushSchedulesConfig({
        reader: readerOf(
          Object.fromEntries(
            pulled.fileSet.files.map((f) => [f.path, f.content])
          )
        ),
        state: tenant.state,
      });

      const body = tenant.requests()[0].body as Record<string, any>;
      // the script is a file of its own
      const after = (value: string): string =>
        inTextFile === undefined ? value : value.replaceAll(text, inTextFile);
      expect(body.description).toBe(text);
      expect(body.invokeContext.script.source).toBe(after(script));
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

    const result = await library.idm.config.pullSchedulesConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(tenant.seen()).toEqual([LIST_URL]);
  });

  it('pushes with the state of the instance: the update request of each schedule', async () => {
    const { library, tenant } = instance();

    const outcomes = await library.idm.config.pushSchedulesConfig(
      readerOf(goldenFiles())
    );

    expect(outcomes.map(({ error }) => error)).toEqual(
      entities().map(() => undefined)
    );
    expect(tenant.seen()).toHaveLength(4);
    expect(tenant.seen().every((line) => line.startsWith(`${PUT}/`))).toBe(
      true
    );
  });

  it('takes the reader and a selection: the push has no result callback, in the code and in the generated help', () => {
    expect(instance().library.idm.config.pushSchedulesConfig.length).toBe(2);
    expect(helpOf('pushSchedulesConfig')?.params.map((p) => p.name)).toEqual([
      'reader',
      'select',
    ]);
    expect(helpOf('pushSchedulesConfig')?.signature).toBe(
      'pushSchedulesConfig( reader: FileSetReader, select?: ObjectSelector ): Promise<PushOutcome[]>'
    );
    expect(helpOf('pullSchedulesConfig')?.params.map((p) => p.name)).toEqual([
      'select',
    ]);
    expect(helpOf('pullSchedulesConfig')?.signature).toBe(
      'pullSchedulesConfig(select?: ObjectSelector): Promise<PullResult>'
    );
  });

  it('has each of the two methods once on the facade and once in the generated help, and no word of the command line in its help', () => {
    const names = Object.keys(instance().library.idm.config).filter((name) =>
      /^(pull|push)SchedulesConfig$/.test(name)
    );

    expect(names.sort()).toEqual([
      'pullSchedulesConfig',
      'pushSchedulesConfig',
    ]);
    expect(
      getHelpMetadata().filter((doc) =>
        /^(pull|push)SchedulesConfig$/.test(doc.methodName)
      )
    ).toHaveLength(2);
    for (const name of ['pullSchedulesConfig', 'pushSchedulesConfig']) {
      expect(JSON.stringify(helpOf(name))).not.toMatch(
        /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/
      );
    }
  });

  it.each(['idm.config.pullSchedulesConfig', 'idm.config.pushSchedulesConfig'])(
    'is left out of MCP for now: %s has an entry that excludes it',
    (id) => {
      expect(resolveCapabilityMeta(id)?.excluded).toBe(true);
    }
  );
});

describe('the descriptor of the type', () => {
  it('says what the type is: the places in the lists of the full pull and push, Cloud and ForgeOps, and no volume', () => {
    expect(schedulesConfigType).toEqual({
      key: 'schedules',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 220,
      importOrder: 200,
      pull: pullSchedulesConfig,
      push: pushSchedulesConfig,
      secrets: 'replace',
    });
    expect(Object.keys(schedulesConfigType)).not.toContain('volume');
  });
});
