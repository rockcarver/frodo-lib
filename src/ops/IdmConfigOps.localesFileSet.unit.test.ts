/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.localesFileSet
 *
 * What is true of the UI locales (the config entities `uilocale/<name>`, one for each language of the user interfaces) as a
 * file set, and of nothing else: the first configuration type that holds a list of objects, one file for each in the folder
 * `locales`. The rules of the list functions (the check of an id, the findings, the names of files, the order) are the engine's
 * and are tested with it (`FileSetEngine.list.unit.test.ts`); here is the proof that this type is wired to them, so that each
 * rule is shown at the one place where a user meets it. Written so that the generic part lifts into a suite shared by every
 * list type when the second one comes.
 *
 * - The files that the pull gives are the files that the command line writes today (`saveJsonToFile` with the revision kept
 *   and the modified properties left out), byte for byte, but for the differences that are accepted: `${` is written escaped,
 *   and a name is a name (the shapes of an id that the command line took, and a push would send to another object, are
 *   refused).
 * - The pull sends the one request of the recorded runs of the command line and of `readConfigEntitiesByType`; the push sends
 *   one PUT for each file, the request that `importConfigEntities` makes, in the order of the ids.
 * - An id is the prefix `uilocale/` and one name. A file that holds anything else sends nothing, whatever the id says.
 * - The methods of the facade use the state of their instance, and the descriptor says what the type is.
 *
 * Hermetic: made-up data, no tenant, no recording; the one folder that is written is a temporary folder that the test removes.
 * The sample host is `https://openam-matrix.example.com/am`.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jest } from '@jest/globals';
import { type IdObjectSkeletonInterface } from '../api/ApiTypes';
import { FrodoLib } from '../lib/FrodoLib';
import { resolveCapabilityMeta } from '../mcp/CapabilityMetadata';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  answer,
  axiosTenant,
  chainOf,
  countingReader,
  everythingOf,
  HOST,
  newState,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
  seen,
} from '../test/utils/FileSetTestKit';
import { sourceText } from '../test/utils/SourceText';
import { readJsonFile, saveJsonToFile } from '../utils/ExportImportUtils';
import {
  createMemoryFileSetReader,
  type FileSetReader,
} from '../utils/FileSetUtils';
import { getHelpMetadata } from '../utils/HelpUtils';
import { FrodoError } from './FrodoError';
import {
  importConfigEntities,
  localesConfigType,
  mergeLocalesConfig,
  pullLocalesConfig,
  pushLocalesConfig,
  readConfigEntitiesByType,
  splitLocalesConfig,
} from './IdmConfigOps';
import { type PullFinding } from './OpsTypes';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/locales', import.meta.url)
);
const CONFIG_URL = 'https://openam-matrix.example.com/openidm/config';
/** The one request of a pull: the config entities whose id starts with `uilocale`, a query that holds no slash. */
const PULL_URL = `${CONFIG_URL}?_queryFilter=_id%20sw%20'uilocale'`;
/** The same request as the recordings of the command line hold it: the URL parser writes the quotes as `%27`. */
const RECORDED_PULL_URL = `${CONFIG_URL}?_queryFilter=_id%20sw%20%27uilocale%27`;

/** What the tenant answers: the three locales of the golden folder, keys out of order, with a revision and modified properties. */
const entities = (): IdObjectSkeletonInterface[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));

/** The text of a golden file, which the split of `entities.json` gives. */
const goldenText = (name: string): string =>
  readFileSync(join(GOLDEN, 'files/locales', `${name}.json`), 'utf8');

/** The three golden files, by path. */
const goldenFiles = (): Record<string, string> => ({
  'locales/en-US.json': goldenText('en-US'),
  'locales/fr.json': goldenText('fr'),
  'locales/ko.json': goldenText('ko'),
});

/** The answer of the tenant to the query for the locales. */
const answerWith = (result: unknown[]) => answer({ data: { result } });

/** The text of a file that holds an object with the id, as a push reads it. */
const fileOf = (id: unknown, more: Record<string, unknown> = {}): string =>
  JSON.stringify({ _id: id, ...more });

/** The messages of an error and of every error in it, one text. */
const messagesOf = (error: unknown): string =>
  chainOf(error)
    .map((e) => (e as Error).message)
    .join(' | ');

/** A reader whose listing is in the reverse of the order of the paths: the listing of a reader is in its own order. */
function reversedReader(files: Record<string, string>): FileSetReader {
  const inner = readerOf(files);
  return {
    async listDirectory(path) {
      return (await inner.listDirectory(path))?.reverse();
    },
    readFile: (path) => inner.readFile(path),
  };
}

/** What the command line writes for a locale: the call that its pull makes, the revision kept and no envelope. */
function writtenByTheCommandLine(data: object): string {
  const folder = mkdtempSync(join(tmpdir(), 'locales-file-set-'));
  try {
    const file = join(folder, 'locales/x.json');
    saveJsonToFile({
      data,
      filename: file,
      includeMeta: false,
      keepRev: true,
      state: newState(),
    });
    return readFileSync(file, 'utf8');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The split of one entry, plus a good locale that must come out whatever the entry is. */
const splitOne = (entry: unknown) =>
  splitLocalesConfig([entry, { _id: 'uilocale/zz', text: 'kept' }]);

describe('splitLocalesConfig', () => {
  it('gives the golden file set, byte for byte: the files at their paths and the folder `locales` owned', () => {
    const result = splitLocalesConfig(entities());

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(Object.keys(result).sort()).toEqual(['fileSet', 'findings']);
  });

  it('keeps `_rev` of the locales that have one, and has none for a locale that has none', () => {
    const files = Object.fromEntries(
      splitLocalesConfig(entities()).fileSet.files.map((file) => [
        file.path,
        JSON.parse(file.content),
      ])
    );

    expect(files['locales/fr.json']._rev).toBe(
      '5d0c7e21-8a3b-4f6e-9c14-2b7a1e0d6f38-77'
    );
    expect(files['locales/en-US.json']._rev).toBe(
      '0b9f3c64-1d2e-4a58-8e07-6c3d5a9b7e21-3'
    );
    expect(Object.keys(files['locales/ko.json'])).not.toContain('_rev');
  });

  it('leaves the modified properties out at every depth', () => {
    const written = Object.fromEntries(
      splitLocalesConfig(entities()).fileSet.files.map((file) => [
        file.path,
        file.content,
      ])
    );

    // the answer holds a `lastChanged` at the top and one inside `admin`, a `modifiedDate` and a `createdDate` deep inside, a
    // `lastModifiedBy` and a `creationDate`
    for (const key of [
      'lastChanged',
      'modifiedDate',
      'createdDate',
      'lastModifiedBy',
      'creationDate',
    ]) {
      for (const content of Object.values(written)) {
        expect(content).not.toContain(`"${key}"`);
      }
    }
    expect(written['locales/fr.json']).toContain('"Name": "Intitulé"');
  });

  it('writes the keys in order at every depth, also inside a list, and a list keeps its order', () => {
    const { content } = splitLocalesConfig(entities()).fileSet.files.find(
      (file) => file.path === 'locales/en-US.json'
    );
    const written = JSON.parse(content);

    expect(Object.keys(written)).toEqual([
      '_id',
      '_rev',
      'banner',
      'login',
      'retries',
      'showHelp',
      'tips',
    ]);
    expect(written.tips[0]).toBe('second tip');
    expect(Object.keys(written.tips[1])).toEqual(['level', 'text']);
    expect(content.startsWith('{\n  "_id": "uilocale/en-US",\n')).toBe(true);
    expect(content.endsWith('}\n')).toBe(true);
  });

  it('escapes the `${` of a text, so that a push does not take it for a placeholder', () => {
    const { content } = splitLocalesConfig(entities()).fileSet.files.find(
      (file) => file.path === 'locales/fr.json'
    );

    expect(content).toContain('Salut \\\\${sampleUser}, soyez le bienvenu');
    expect(content).not.toMatch(/[^\\]\$\{/);
  });

  it('writes the non-ASCII text as UTF-8, `é` in two bytes and each Korean letter in three', () => {
    const files = splitLocalesConfig(entities()).fileSet.files;
    const fr = files.find((file) => file.path === 'locales/fr.json');
    const ko = files.find((file) => file.path === 'locales/ko.json');

    expect(fr.content).toContain('Tableau d’essai');
    expect(ko.content).toContain('예시 현황판');
    expect(Buffer.byteLength(fr.content, 'utf8')).toBe(727);
    expect(Buffer.byteLength(ko.content, 'utf8')).toBe(227);
  });

  describe('against the file that the command line writes', () => {
    it.each(['fr', 'ko', 'en-US'])(
      'gives the bytes of `saveJsonToFile` with the revision kept, for the locale %s without a `${`',
      (name) => {
        const given = JSON.parse(
          JSON.stringify(entities()).replaceAll('${sampleUser}', 'sampleUser')
        ).find((entity: IdObjectSkeletonInterface) =>
          entity._id.endsWith(`/${name}`)
        );

        const { content } = splitLocalesConfig([given]).fileSet.files[0];

        expect(content).toBe(writtenByTheCommandLine(given));
      }
    );

    it('gives a file that is a fixed point of the command line: the file, read and split again, is the file', () => {
      for (const [path, text] of Object.entries(goldenFiles())) {
        // the file holds `\${` for a `${`, and the pull of the tenant's answer escapes the `${` of that text again
        const read = JSON.parse(text.replaceAll('\\\\${', '${'));

        expect(splitLocalesConfig([read]).fileSet.files).toEqual([
          { path, content: text },
        ]);
      }
    });
  });

  describe('the id of a locale: the prefix `uilocale/` and one name', () => {
    const OK_AND_NOT: [string, 'ok' | PullFinding['kind']][] = [
      ['uilocale/fr', 'ok'],
      ['uilocale/en-US', 'ok'],
      ['uilocale/a:b', 'ok'],
      ['uilocale/Login:SSO', 'ok'],
      ['uilocale/é', 'ok'],
      ['uilocale/..foo', 'ok'],
      ['uilocale/a b', 'ok'],
      ['uilocale', 'not-of-type'],
      ['uilocalefoo/x', 'not-of-type'],
      ['access', 'not-of-type'],
      ['ui/configuration', 'not-of-type'],
      ['uilocale/a/b', 'refused'],
      ['uilocale/..', 'refused'],
      ['uilocale/.', 'refused'],
      ['uilocale/', 'refused'],
      ['uilocale//', 'refused'],
      ['uilocale/x?y', 'refused'],
      ['uilocale/x#y', 'refused'],
      ['uilocale/a%2f', 'refused'],
      ['uilocale/a\\b', 'refused'],
      ['uilocale/fr ', 'refused'],
      ['uilocale/ fr', 'refused'],
      ['uilocale/a\tb', 'refused'],
      ['uilocale/x${y}', 'refused'],
    ];

    it.each(OK_AND_NOT)(
      'sorts %j as %s: a file for an id of the type, a finding for any other, and the good locale next to it is written',
      (id, verdict) => {
        const result = splitOne({ _id: id, text: 'x' });
        const paths = result.fileSet.files.map((file) => file.path);

        expect(paths).toContain('locales/zz.json');
        if (verdict === 'ok') {
          expect(paths).toEqual(
            [
              `locales/${id.slice('uilocale/'.length)}.json`,
              'locales/zz.json',
            ].sort()
          );
          expect(result.findings).toEqual([]);
        } else {
          expect(paths).toEqual(['locales/zz.json']);
          expect(result.findings).toEqual([
            { kind: verdict, id, message: expect.any(String) },
          ]);
        }
      }
    );

    it('says why in one message for each reason, and never with the id in it', () => {
      const messages = new Set<string>();
      for (const [id, verdict] of OK_AND_NOT) {
        if (verdict === 'ok') continue;
        const [finding] = splitOne({ _id: id, text: 'x' }).findings;
        messages.add(finding.message);
      }

      // the table has three reasons: the id does not start with the prefix, it is not the prefix and one name, and it holds
      // `${`; an id in a message would make a message for each id
      expect(messages.size).toBe(3);
      for (const message of messages) {
        for (const [id] of OK_AND_NOT) {
          if (id.length > 12) expect(message).not.toContain(id);
        }
      }
    });

    it('does not ask the tenant about the entries that are not locales: the bare `uilocale` is a notice, not `locales/undefined.json`', () => {
      const result = splitLocalesConfig([{ _id: 'uilocale', text: 'x' }]);

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map((finding) => finding.kind)).toEqual([
        'not-of-type',
      ]);
    });
  });

  describe('an entry that is not an object that holds an id that is a text', () => {
    it.each([
      ['an object with no `_id`', {}],
      ['null', null],
      ['a text', 'uilocale/fr'],
      ['a number', 5],
      ['a list', [{ _id: 'uilocale/fr' }]],
      ['an `_id` that is a number', { _id: 5 }],
      ['an `_id` that is empty', { _id: '' }],
    ])(
      'is an `unreadable` finding with no id, and the good locale is written: %s',
      (_name, entry) => {
        const result = splitOne(entry);

        expect(result.findings).toEqual([
          { kind: 'unreadable', message: expect.any(String) },
        ]);
        expect(result.fileSet.files.map((file) => file.path)).toEqual([
          'locales/zz.json',
        ]);
      }
    );
  });

  describe('two locales that would be one file', () => {
    it('keeps the id that sorts first, and says so for the other, whatever order the tenant answers in', () => {
      for (const answered of [
        [{ _id: 'uilocale/fr' }, { _id: 'uilocale/FR' }],
        [{ _id: 'uilocale/FR' }, { _id: 'uilocale/fr' }],
      ]) {
        const result = splitLocalesConfig(answered);

        expect(result.fileSet.files.map((file) => file.path)).toEqual([
          'locales/FR.json',
        ]);
        expect(result.findings).toEqual([
          {
            kind: 'collision',
            id: 'uilocale/fr',
            firstId: 'uilocale/FR',
            message: expect.any(String),
          },
        ]);
      }
    });

    it('treats a name that is the same on a file system that ignores the form of Unicode as one name', () => {
      const composed = 'uilocale/é';
      const decomposed = 'uilocale/é';

      const result = splitLocalesConfig([
        { _id: decomposed },
        { _id: composed },
      ]);

      // the composed form sorts after the decomposed one (`e` is before `é`), so the decomposed id keeps the name
      expect(result.fileSet.files).toHaveLength(1);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0]).toMatchObject({
        kind: 'collision',
        id: composed,
        firstId: decomposed,
      });
    });

    it('keeps the first of two entries that hold one id, and says so', () => {
      const result = splitLocalesConfig([
        { _id: 'uilocale/fr', n: 1 },
        { _id: 'uilocale/fr', n: 2 },
      ]);

      expect(JSON.parse(result.fileSet.files[0].content).n).toBe(1);
      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: 'uilocale/fr',
          firstId: 'uilocale/fr',
          message: expect.any(String),
        },
      ]);
    });
  });

  it('gives the findings in one order: the entries that have no id as they came, then the others by id', () => {
    const result = splitLocalesConfig([
      {},
      { _id: 'uilocale/x/y' },
      { _id: 'access' },
      { _id: 'uilocale/fr' },
      { _id: 'uilocale/FR' },
      5,
    ]);

    expect(
      result.findings.map((finding) => [finding.kind, finding.id])
    ).toEqual([
      ['unreadable', undefined],
      ['unreadable', undefined],
      ['not-of-type', 'access'],
      ['collision', 'uilocale/fr'],
      ['refused', 'uilocale/x/y'],
    ]);
  });

  describe('the names of the files', () => {
    it.each([
      ['uilocale/a:b', 'locales/a:b.json'],
      ['uilocale/Login:SSO', 'locales/Login:SSO.json'],
      ['uilocale/en-US', 'locales/en-US.json'],
      ['uilocale/a b', 'locales/a b.json'],
      ['uilocale/..foo', 'locales/..foo.json'],
      ['uilocale/ABC:x', 'locales/ABC%3Ax.json'],
    ])('names the file of %s %s, as the command line does', (id, path) => {
      expect(
        splitLocalesConfig([{ _id: id }]).fileSet.files.map((file) => file.path)
      ).toEqual([path]);
    });

    it.each([
      ['a'.repeat(300), `${'a'.repeat(241)}~e8722168`],
      ['a'.repeat(250), 'a'.repeat(250)],
      ['é'.repeat(200), `${'é'.repeat(120)}~bf52c47b`],
      ['😀'.repeat(70), `${'😀'.repeat(60)}~4a62e2af`],
    ])(
      'gives a name that does not fit the shortened name of the table of the rule (%#), and a name that fits stays as it is',
      (name, expected) => {
        const result = splitLocalesConfig([{ _id: `uilocale/${name}` }]);

        expect(result.findings).toEqual([]);
        expect(result.fileSet.files.map((file) => file.path)).toEqual([
          `locales/${expected}.json`,
        ]);
      }
    );

    it('keeps the id of a locale in its file, which is the only place that a push reads it from', () => {
      const { files } = splitLocalesConfig([
        { _id: `uilocale/${'a'.repeat(300)}`, text: 'x' },
      ]).fileSet;

      expect(JSON.parse(files[0].content)._id).toBe(
        `uilocale/${'a'.repeat(300)}`
      );
    });
  });

  it('gives the same files and findings whatever order the tenant answers in', () => {
    const forward = splitLocalesConfig(entities());
    const reversed = splitLocalesConfig([...entities()].reverse());

    expect(reversed).toEqual(forward);
    expect(forward.fileSet.files.map((file) => file.path)).toEqual([
      'locales/en-US.json',
      'locales/fr.json',
      'locales/ko.json',
    ]);
  });

  it('owns the folder `locales` when the tenant has no locale, and when it has none that can be written', () => {
    expect(splitLocalesConfig([])).toEqual({
      fileSet: { files: [], ownedFolders: ['locales'] },
      findings: [],
    });
    const none = splitLocalesConfig([{ _id: 'uilocale' }, null]);
    expect(none.fileSet).toEqual({ files: [], ownedFolders: ['locales'] });
    expect(none.findings).toHaveLength(2);
  });

  it('does not change what it is given, and shares nothing with it', () => {
    const given = entities();
    const before = JSON.stringify(given);

    const result = splitLocalesConfig(given);

    expect(JSON.stringify(given)).toBe(before);
    given[0]._id = 'uilocale/changed';
    expect(result.fileSet.files.map((file) => file.path)).toContain(
      'locales/fr.json'
    );
  });
});

describe('mergeLocalesConfig', () => {
  const merge = (files: Record<string, string>, state = newState()) =>
    mergeLocalesConfig({ reader: readerOf(files), state });

  it('reads the `.json` files of the folder `locales`, in the order of their paths, and nothing else', async () => {
    const { reader, asked } = countingReader({
      ...goldenFiles(),
      'locales/notes.md': 'notes',
      'locales/.DS_Store': 'junk',
      'locales/fr.json.bak': fileOf('uilocale/bak'),
      'locales/old.json/ko.json': fileOf('uilocale/old'),
      'locales/archive/en.json': fileOf('uilocale/archive'),
      'other/x.json': fileOf('uilocale/other'),
    });

    const reads = await mergeLocalesConfig({ reader, state: newState() });

    expect(asked.listed).toEqual(['locales']);
    expect(asked.read).toEqual([
      'locales/en-US.json',
      'locales/fr.json',
      'locales/ko.json',
    ]);
    expect(reads.map((read) => [read.id, read.path])).toEqual([
      ['uilocale/en-US', 'locales/en-US.json'],
      ['uilocale/fr', 'locales/fr.json'],
      ['uilocale/ko', 'locales/ko.json'],
    ]);
    expect(reads.every((read) => read.error === undefined)).toBe(true);
  });

  it('puts the escaped `${` back as text, and fills a placeholder that the state has a value for', async () => {
    const state = newState();
    state.setEnv('SAMPLE_USER', 'Ada');
    const text = JSON.stringify({
      _id: 'uilocale/en',
      escaped: 'Hi \\${KEPT_AS_TEXT}',
      filled: 'Hi ${SAMPLE_USER}',
    });

    const [read] = await merge({ 'locales/en.json': text }, state);

    expect(read.error).toBeUndefined();
    expect(read.object).toMatchObject({
      escaped: 'Hi ${KEPT_AS_TEXT}',
      filled: 'Hi Ada',
    });
    // the golden file of the pull holds the escape too: the text of a locale comes back as it was
    const fr = (await merge(goldenFiles())).find(
      (read) => read.id === 'uilocale/fr'
    );
    expect(
      (fr.object as { enduser: { pages: unknown } }).enduser.pages
    ).toEqual({
      dashboard: {
        widgets: {
          welcome: { greeting: 'Salut ${sampleUser}, soyez le bienvenu' },
        },
      },
    });
  });

  it('takes the id from the content of the file, never from its name', async () => {
    const reads = await merge({
      'locales/whatever-at-all.json': fileOf('uilocale/fr', { a: 1 }),
      'locales/uilocale-ko.json': fileOf('uilocale/en'),
    });

    expect(reads.map((read) => [read.id, read.path])).toEqual([
      ['uilocale/en', 'locales/uilocale-ko.json'],
      ['uilocale/fr', 'locales/whatever-at-all.json'],
    ]);
  });

  describe('an id that is not one of a locale', () => {
    it.each([
      'access',
      'ui/configuration',
      'uilocale/a/b',
      '../managed/alpha_user',
      'uilocale/..',
      'uilocale/.',
      'uilocale',
      'uilocale/',
      'uilocale/x?_action=y',
      'uilocale/a%2fb',
      'uilocale/a\\b',
      'managed/alpha_user',
    ])(
      'is refused for the file that holds %j, with the path of the file and not the id',
      async (id) => {
        const reads = await merge({ 'locales/x.json': fileOf(id) });

        expect(reads).toHaveLength(1);
        expect(reads[0].id).toBe('locales/x.json');
        expect(reads[0].object).toBeUndefined();
        const message = messagesOf(reads[0].error);
        expect(message).toContain('locales/x.json');
        if (!'uilocale/'.includes(id)) expect(message).not.toContain(id);
      }
    );

    it.each([
      ['has no `_id`', '{}'],
      ['holds an `_id` that is a number', '{"_id":5}'],
      ['holds an `_id` that is empty', '{"_id":""}'],
      ['holds `null`', 'null'],
      ['holds a list', '[{"_id":"uilocale/fr"}]'],
      ['is not JSON', '{"_id":'],
    ])('is refused for a file that %s', async (_name, text) => {
      const reads = await merge({ 'locales/x.json': text });

      expect(reads).toHaveLength(1);
      expect(reads[0].id).toBe('locales/x.json');
      expect(reads[0].error).toBeInstanceOf(Error);
    });
  });

  it('refuses an `_id` that holds `${`, whether or not the state has a value for the name, and never shows a value', async () => {
    const withValue = newState();
    withValue.setEnv('LOCALE_NAME', 'sentinel-value-1f3a');
    const text = fileOf('uilocale/${LOCALE_NAME}');

    for (const state of [newState(), withValue]) {
      const [read] = await merge({ 'locales/x.json': text }, state);

      expect(read.id).toBe('locales/x.json');
      expect(read.error).toBeInstanceOf(Error);
      expect(everythingOf(read.error)).not.toContain('sentinel-value-1f3a');
      expect(messagesOf(read.error)).toContain('placeholder opener');
    }
  });

  it('refuses the later file of two that hold one id, in the order of the paths, whatever order the reader lists them in', async () => {
    const files = {
      'locales/b.json': fileOf('uilocale/fr', { from: 'b' }),
      'locales/a.json': fileOf('uilocale/fr', { from: 'a' }),
      'locales/c.json': fileOf('uilocale/ko'),
    };

    for (const reader of [readerOf(files), reversedReader(files)]) {
      const reads = await mergeLocalesConfig({ reader, state: newState() });

      expect(reads.map((read) => read.id)).toEqual([
        'uilocale/fr',
        'locales/b.json',
        'uilocale/ko',
      ]);
      expect(reads[0].object).toMatchObject({ from: 'a' });
      expect(messagesOf(reads[1].error)).toContain('locales/a.json');
      expect(messagesOf(reads[1].error)).not.toContain('uilocale/fr');
    }
  });

  it('refuses two ids that differ in case as two ids: the comparison is exact', async () => {
    const reads = await merge({
      'locales/a.json': fileOf('uilocale/FR'),
      'locales/b.json': fileOf('uilocale/fr'),
    });

    expect(reads.map((read) => read.id)).toEqual([
      'uilocale/FR',
      'uilocale/fr',
    ]);
    expect(reads.every((read) => read.error === undefined)).toBe(true);
  });

  it('refuses a file whose id a placeholder changes: a value that closes the string and adds another `_id` does not retarget the push', async () => {
    const state = newState();
    state.setEnv('INJECTED', '","_id":"uilocale/other","y":"');

    const reads = await merge(
      { 'locales/x.json': '{"_id":"uilocale/a","x":"${INJECTED}"}' },
      state
    );

    expect(reads).toHaveLength(1);
    expect(reads[0].id).toBe('locales/x.json');
    expect(messagesOf(reads[0].error)).toContain('its placeholders changed');
    expect(everythingOf(reads[0].error)).not.toContain('uilocale/other');
  });

  it('refuses a file that is JSON only after its placeholders are filled, so that its `_id` cannot be checked', async () => {
    const state = newState();
    state.setEnv('INJECTED', '1');

    const reads = await merge(
      { 'locales/x.json': '{"_id":"uilocale/a","x":${INJECTED}}' },
      state
    );

    expect(reads).toHaveLength(1);
    expect(reads[0].id).toBe('locales/x.json');
    expect(messagesOf(reads[0].error)).toContain(
      'is not JSON until its placeholders are filled'
    );
  });

  it('does not stop at a file that the reader cannot read: it is the result of its own, with the cause, and the others are read', async () => {
    const inner = readerOf({
      'locales/a.json': fileOf('uilocale/fr'),
      'locales/b.json': fileOf('uilocale/ko'),
    });
    const reader: FileSetReader = {
      listDirectory: (path) => inner.listDirectory(path),
      async readFile(path) {
        if (path === 'locales/a.json') throw new Error('sample read failure');
        return inner.readFile(path);
      },
    };

    const reads = await mergeLocalesConfig({ reader, state: newState() });

    expect(reads.map((read) => read.id)).toEqual([
      'locales/a.json',
      'uilocale/ko',
    ]);
    expect(messagesOf(reads[0].error)).toContain('Error reading file');
    expect(messagesOf(reads[0].error)).toContain('sample read failure');
  });

  it('does not stop at a file that cannot be used: the others are read', async () => {
    const reads = await merge({
      'locales/a.json': '{"_id":',
      'locales/b.json': fileOf('access'),
      'locales/c.json': fileOf('uilocale/fr'),
      'locales/d.json': '{"_id":"uilocale/ko","text":"${NOT_SET}"}',
      'locales/e.json': fileOf('uilocale/en'),
    });

    expect(reads.map((read) => read.id)).toEqual([
      'locales/a.json',
      'locales/b.json',
      'uilocale/fr',
      'locales/d.json',
      'uilocale/en',
    ]);
    // a placeholder that has no value fails the one file, and names the placeholder
    expect(messagesOf(reads[3].error)).toContain('NOT_SET');
  });

  it('gives no file for a folder that is not there, and none for an empty one', async () => {
    expect(await merge({ 'other/x.json': fileOf('uilocale/fr') })).toEqual([]);
    const empty = createMemoryFileSetReader({
      files: [],
      ownedFolders: ['locales'],
    });
    expect(
      await mergeLocalesConfig({ reader: empty, state: newState() })
    ).toEqual([]);
  });

  it('rejects when the reader cannot list the folder: nothing can be read then', async () => {
    const reader: FileSetReader = {
      async listDirectory() {
        throw new Error('no access');
      },
      readFile: async () => undefined,
    };

    const error = await mergeLocalesConfig({
      reader,
      state: newState(),
    }).catch((e) => e);

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error listing the folder locales');
  });
});

describe('pullLocalesConfig', () => {
  it('sends the one request of the recorded runs of the command line, and the same as `readConfigEntitiesByType`', async () => {
    const reference = answerWith(entities());
    await readConfigEntitiesByType({ type: 'uilocale', state: newState() });
    const expected = seen(reference);

    const requests = answerWith(entities());
    await pullLocalesConfig({ state: newState() });

    expect(seen(requests)).toEqual(expected);
    // the recordings hold a GET of the query on the type `uilocale`, with no slash, no body and no other query
    expect(
      seen(requests).map(({ method, url, data }) => ({ method, url, data }))
    ).toEqual([{ method: 'GET', url: PULL_URL, data: undefined }]);
    expect(new URL(PULL_URL).href).toBe(RECORDED_PULL_URL);
  });

  it('gives the golden file set for what the tenant answers, and no finding', async () => {
    answerWith(entities());

    const result = await pullLocalesConfig({ state: newState() });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(Object.keys(result).sort()).toEqual(['fileSet', 'findings']);
  });

  it('gives a finding for an entry that is not a locale, and the files of the others: a finding is returned, not thrown', async () => {
    answerWith([
      { _id: 'uilocale', note: 'a prefix match' },
      { _id: 'uilocale/fr' },
      { _id: 'uilocale/x/y' },
      { _id: 'uilocale/FR' },
      {},
    ]);

    const result = await pullLocalesConfig({ state: newState() });

    expect(result.fileSet.files.map((file) => file.path)).toEqual([
      'locales/FR.json',
    ]);
    expect(
      result.findings.map((finding) => [finding.kind, finding.id])
    ).toEqual([
      ['unreadable', undefined],
      ['not-of-type', 'uilocale'],
      ['collision', 'uilocale/fr'],
      ['refused', 'uilocale/x/y'],
    ]);
  });

  it('gives a file set that owns `locales` when the tenant has no locale', async () => {
    answerWith([]);

    expect(await pullLocalesConfig({ state: newState() })).toEqual({
      fileSet: { files: [], ownedFolders: ['locales'] },
      findings: [],
    });
  });

  it.each([
    ['no `result`', {}],
    ['`result` null', { result: null }],
    ['`result` a text', { result: 'a text' }],
    ['`result` an object', { result: { _id: 'uilocale/fr' } }],
    ['a text instead of the page', '<html>sample</html>'],
  ])(
    'rejects with a FrodoError and gives no file set when the answer holds no list: %s',
    async (_name, data) => {
      const requests = answer({ data });

      const error = await pullLocalesConfig({ state: newState() }).catch(
        (e) => e
      );

      expect(error).toBeInstanceOf(FrodoError);
      expect(messagesOf(error)).toContain('holds no list');
      expect(seen(requests)).toHaveLength(1);
    }
  );

  it('gives an `unreadable` finding for each element of the answer that is not an object that holds a text id, and the file of the others', async () => {
    answerWith([
      { _id: 'uilocale/fr', text: 'kept' },
      'uilocale/ko',
      null,
      5,
      [{ _id: 'uilocale/en' }],
      { _id: 7 },
      { text: 'no id' },
    ]);

    const result = await pullLocalesConfig({ state: newState() });

    expect(result.fileSet.files.map((file) => file.path)).toEqual([
      'locales/fr.json',
    ]);
    expect(result.findings).toHaveLength(6);
    for (const finding of result.findings) {
      expect(finding).toEqual({
        kind: 'unreadable',
        message: expect.any(String),
      });
    }
  });

  it.each([1500, 3000])(
    'has no cap: an answer of %i locales is split completely, one file for each, sorted, with no finding',
    async (count) => {
      const named = (index: number) => `l${String(index).padStart(4, '0')}`;
      // the tenant answers in the reverse of the order of the ids
      const answered = Array.from({ length: count }, (_, index) => ({
        _id: `uilocale/${named(count - 1 - index)}`,
        text: `text ${count - 1 - index}`,
      }));
      const requests = answerWith(answered);

      const result = await pullLocalesConfig({ state: newState() });

      expect(seen(requests)).toHaveLength(1);
      expect(result.findings).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual(['locales']);
      expect(result.fileSet.files).toHaveLength(count);
      expect(result.fileSet.files[0].path).toBe(`locales/${named(0)}.json`);
      expect(result.fileSet.files[count - 1].path).toBe(
        `locales/${named(count - 1)}.json`
      );
      expect(JSON.parse(result.fileSet.files[count - 1].content).text).toBe(
        `text ${count - 1}`
      );
    }
  );

  it('reads the entities as they are: a value that the state holds is not put back as a placeholder', async () => {
    const state = newState();
    state.setEnv('SAMPLE_WORD', 'Intitulé');
    answerWith(entities());

    const { fileSet: set } = await pullLocalesConfig({ state });

    expect(set.files[1].content).toContain('"Name": "Intitulé"');
    expect(set.files.map((file) => file.content).join('')).not.toContain(
      'SAMPLE_WORD'
    );
  });

  it('rejects with the error of the read as it is, and gives no partial file set', async () => {
    answer({ status: 500, data: { code: 500, message: 'sample failure' } });

    const error = await pullLocalesConfig({ state: newState() }).catch(
      (e) => e
    );

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error reading config entities by type');
    expect(
      chainOf(error).some(
        (cause) =>
          (cause as { response?: { status?: number } }).response?.status === 500
      )
    ).toBe(true);
  });

  it('needs the scope of the IDM api: a token of another scope sends nothing, and the pull rejects', async () => {
    const tenant = axiosTenant();
    tenant.answer({ data: { result: entities() } });

    await expect(
      pullLocalesConfig({ state: newState({ scope: 'fr:unrelated:*' }) })
    ).rejects.toBeInstanceOf(FrodoError);

    expect(tenant.seen()).toEqual([]);
  });
});

describe('pushLocalesConfig', () => {
  const golden = () => readerOf(goldenFiles());
  const PUTS = ['en-US', 'fr', 'ko'].map(
    (name) => `PUT ${CONFIG_URL}/uilocale/${name}`
  );

  it('sends one PUT for each file to `config/uilocale/<name>`, the slash as it is, in the order of the ids, and gives one outcome for each', async () => {
    const requests = answer({ data: {} });

    const outcomes = await pushLocalesConfig({
      reader: golden(),
      state: newState(),
    });

    expect(outcomes).toEqual([
      { id: 'uilocale/en-US' },
      { id: 'uilocale/fr' },
      { id: 'uilocale/ko' },
    ]);
    expect(seen(requests).map(({ method, url }) => `${method} ${url}`)).toEqual(
      PUTS
    );
    // no query: the push does not wait for the service to confirm
    expect(seen(requests).every(({ url }) => !url.includes('?'))).toBe(true);
  });

  it('sends the file as the body: the parsed golden file with its escaped `${` as text, `_rev` and all', async () => {
    const requests = answer({ data: {} });

    await pushLocalesConfig({ reader: golden(), state: newState() });

    const bodies = seen(requests).map(({ data }) => JSON.parse(String(data)));
    expect(bodies.map((body) => body._id)).toEqual([
      'uilocale/en-US',
      'uilocale/fr',
      'uilocale/ko',
    ]);
    expect(bodies[1]._rev).toBe('5d0c7e21-8a3b-4f6e-9c14-2b7a1e0d6f38-77');
    expect(bodies[1].enduser.pages.dashboard.widgets.welcome.greeting).toBe(
      'Salut ${sampleUser}, soyez le bienvenu'
    );
    expect(bodies[2].shared.sideMenu.dashboard).toBe('예시 현황판');
  });

  it('sends the requests that `importConfigEntities` makes for the locales after the command line has read the files', async () => {
    const state = newState();
    const importData = {
      idm: Object.fromEntries(
        ['en-US', 'fr', 'ko'].map((name) => {
          const read = readJsonFile({
            filePath: join(GOLDEN, 'files/locales', `${name}.json`),
            state,
          }) as IdObjectSkeletonInterface;
          return [read._id, read];
        })
      ),
    };
    const reference = answer({ data: {} });
    await importConfigEntities({
      importData,
      options: { validate: false },
      state,
    });
    const expected = seen(reference);
    expect(expected).toHaveLength(3);

    const requests = answer({ data: {} });
    await pushLocalesConfig({ reader: golden(), state: newState() });

    expect(seen(requests)).toEqual(expected);
  });

  it('sends in the order of the ids and not in the order of the files, and a file is for the id it holds, whatever its name', async () => {
    const requests = answer({ data: {} });

    const outcomes = await pushLocalesConfig({
      reader: readerOf({
        'locales/a.json': fileOf('uilocale/zz'),
        'locales/b.json': fileOf('uilocale/aa'),
        'locales/c.json': fileOf('uilocale/mm'),
      }),
      state: newState(),
    });

    expect(outcomes.map((outcome) => outcome.id)).toEqual([
      'uilocale/aa',
      'uilocale/mm',
      'uilocale/zz',
    ]);
    expect(seen(requests).map(({ url }) => url)).toEqual([
      `${CONFIG_URL}/uilocale/aa`,
      `${CONFIG_URL}/uilocale/mm`,
      `${CONFIG_URL}/uilocale/zz`,
    ]);
  });

  it('pushes what a pull gave, and the files of the pull of a hostile answer: only the locales are sent', async () => {
    answerWith([
      ...entities(),
      { _id: 'access' },
      { _id: 'uilocale/a/b' },
      { _id: 'uilocale' },
    ]);
    const { fileSet: set, findings } = await pullLocalesConfig({
      state: newState(),
    });
    const requests = answer({ data: {} });

    const outcomes = await pushLocalesConfig({
      reader: createMemoryFileSetReader(set),
      state: newState(),
    });

    expect(findings).toHaveLength(3);
    expect(outcomes.map((outcome) => outcome.id)).toEqual([
      'uilocale/en-US',
      'uilocale/fr',
      'uilocale/ko',
    ]);
    expect(seen(requests).map(({ method }) => method)).toEqual([
      'PUT',
      'PUT',
      'PUT',
    ]);
  });

  describe('a file that does not hold an id of a locale', () => {
    it.each([
      'access',
      'ui/configuration',
      'uilocale/a/b',
      '../managed/alpha_user',
      '../../am/json/realms/root/users/x',
      'uilocale/..',
      'uilocale',
      'uilocale/x?_action=y',
      'managed/alpha_user',
    ])(
      'sends nothing for the file that holds %j: the outcome is the path of the file, and the error does not show the id',
      async (id) => {
        const requests = answer({ data: {} });

        const outcomes = await pushLocalesConfig({
          reader: readerOf({
            'locales/bad.json': fileOf(id),
            'locales/good.json': fileOf('uilocale/fr'),
          }),
          state: newState(),
        });

        // one request, for the good file: the library does not send a request to another path
        expect(
          seen(requests).map(({ method, url }) => `${method} ${url}`)
        ).toEqual([`PUT ${CONFIG_URL}/uilocale/fr`]);
        expect(outcomes.map((outcome) => outcome.id)).toEqual([
          'locales/bad.json',
          'uilocale/fr',
        ]);
        expect(outcomes[0].error).toBeInstanceOf(FrodoError);
        expect(outcomes[1].error).toBeUndefined();
        const message = messagesOf(outcomes[0].error);
        expect(message).toContain('locales/bad.json');
        if (!'uilocale/'.includes(id)) expect(message).not.toContain(id);
      }
    );

    it('shows nothing of an id that is the value of a placeholder, and never sends it', async () => {
      const state = newState();
      state.setEnv('LOCALE_ID', 'zz-sentinel-9f3a');
      const requests = answer({ data: {} });

      const outcomes = await pushLocalesConfig({
        reader: readerOf({
          'locales/placeholder.json': fileOf('${LOCALE_ID}'),
          'locales/prefixed.json': fileOf('uilocale/${LOCALE_ID}'),
          'locales/plain.json': fileOf('zz-sentinel-9f3a'),
        }),
        state,
      });

      expect(requests).toHaveLength(0);
      expect(outcomes.map((outcome) => outcome.id)).toEqual([
        'locales/placeholder.json',
        'locales/plain.json',
        'locales/prefixed.json',
      ]);
      for (const outcome of outcomes) {
        expect(outcome.error).toBeInstanceOf(FrodoError);
        expect(everythingOf(outcome.error)).not.toContain('zz-sentinel-9f3a');
      }
    });

    it('refuses the later of two files that hold one id: one request for the id, and an outcome for each file', async () => {
      const requests = answer({ data: {} });

      const outcomes = await pushLocalesConfig({
        reader: readerOf({
          'locales/a.json': fileOf('uilocale/fr', { from: 'a' }),
          'locales/b.json': fileOf('uilocale/fr', { from: 'b' }),
        }),
        state: newState(),
      });

      expect(outcomes.map((outcome) => outcome.id)).toEqual([
        'locales/b.json',
        'uilocale/fr',
      ]);
      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
      expect(seen(requests)).toHaveLength(1);
      expect(JSON.parse(String(seen(requests)[0].data)).from).toBe('a');
    });

    it('sends nothing for a file whose id a placeholder changes to the id of another locale, and the others are sent', async () => {
      const state = newState();
      state.setEnv('INJECTED', '","_id":"uilocale/other","y":"');
      const requests = answer({ data: {} });

      const outcomes = await pushLocalesConfig({
        reader: readerOf({
          'locales/a.json': '{"_id":"uilocale/a","x":"${INJECTED}"}',
          'locales/b.json': fileOf('uilocale/ko'),
        }),
        state,
      });

      expect(outcomes.map((outcome) => outcome.id)).toEqual([
        'locales/a.json',
        'uilocale/ko',
      ]);
      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
      expect(seen(requests).map(({ url }) => url)).toEqual([
        `${CONFIG_URL}/uilocale/ko`,
      ]);
    });

    it('is the outcome of a file that the reader cannot read, and the other files are sent', async () => {
      const inner = readerOf(goldenFiles());
      const reader: FileSetReader = {
        listDirectory: (path) => inner.listDirectory(path),
        async readFile(path) {
          if (path === 'locales/fr.json') throw new Error('sample failure');
          return inner.readFile(path);
        },
      };
      const requests = answer({ data: {} });

      const outcomes = await pushLocalesConfig({ reader, state: newState() });

      expect(outcomes.map((outcome) => outcome.id)).toEqual([
        'locales/fr.json',
        'uilocale/en-US',
        'uilocale/ko',
      ]);
      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
      expect(seen(requests)).toHaveLength(2);
    });

    it('is the outcome of a file with a placeholder that has no value, and the other files are sent', async () => {
      const requests = answer({ data: {} });

      const outcomes = await pushLocalesConfig({
        reader: readerOf({
          'locales/a.json': fileOf('uilocale/fr', { text: '${NOT_SET}' }),
          'locales/b.json': fileOf('uilocale/ko'),
        }),
        state: newState(),
      });

      expect(outcomes.map((outcome) => outcome.id)).toEqual([
        'locales/a.json',
        'uilocale/ko',
      ]);
      expect(messagesOf(outcomes[0].error)).toContain('NOT_SET');
      expect(seen(requests)).toHaveLength(1);
    });
  });

  it('reads only the `.json` files of the folder, and sends nothing for the others', async () => {
    const { reader, asked } = countingReader({
      ...goldenFiles(),
      'locales/notes.md': '# notes',
      'locales/.DS_Store': 'junk',
      'locales/old.json/fr.json': fileOf('uilocale/old'),
    });
    const requests = answer({ data: {} });

    const outcomes = await pushLocalesConfig({ reader, state: newState() });

    expect(outcomes).toHaveLength(3);
    expect(asked.listed).toEqual(['locales']);
    expect(asked.read).toEqual([
      'locales/en-US.json',
      'locales/fr.json',
      'locales/ko.json',
    ]);
    expect(seen(requests)).toHaveLength(3);
  });

  it('is the error of the outcome of the one locale that the tenant refuses, with the status in its causes, and the others are written', async () => {
    const requests = answer(
      { data: {} },
      { status: 400, data: { code: 400, message: 'sample refusal' } },
      { data: {} }
    );

    const outcomes = await pushLocalesConfig({
      reader: golden(),
      state: newState(),
    });

    expect(seen(requests)).toHaveLength(3);
    expect(outcomes.map((outcome) => outcome.id)).toEqual([
      'uilocale/en-US',
      'uilocale/fr',
      'uilocale/ko',
    ]);
    expect(outcomes[0].error).toBeUndefined();
    expect(outcomes[2].error).toBeUndefined();
    expect(outcomes[1].error).toBeInstanceOf(FrodoError);
    expect(
      chainOf(outcomes[1].error).some(
        (cause) =>
          (cause as { response?: { status?: number } }).response?.status === 400
      )
    ).toBe(true);
    // the message names the locale that failed
    expect(messagesOf(outcomes[1].error)).toContain('uilocale/fr');
  });

  it.each([1500, 3000])(
    'has no cap: %i files are read, and one PUT for each is sent, in the order of the ids, with one outcome for each',
    async (count) => {
      const named = (index: number) => `l${String(index).padStart(4, '0')}`;
      answerWith(
        Array.from({ length: count }, (_, index) => ({
          _id: `uilocale/${named(index)}`,
          text: `text ${index}`,
        }))
      );
      const { fileSet: set } = await pullLocalesConfig({ state: newState() });
      expect(set.files).toHaveLength(count);
      const requests = answer({ data: {} });

      const outcomes = await pushLocalesConfig({
        reader: createMemoryFileSetReader(set),
        state: newState(),
      });

      expect(outcomes).toHaveLength(count);
      expect(outcomes.every((outcome) => outcome.error === undefined)).toBe(
        true
      );
      expect(outcomes[0].id).toBe(`uilocale/${named(0)}`);
      expect(outcomes[count - 1].id).toBe(`uilocale/${named(count - 1)}`);
      const urls = seen(requests).map(({ url }) => url);
      expect(urls).toHaveLength(count);
      expect(new Set(urls).size).toBe(count);
      expect(urls[0]).toBe(`${CONFIG_URL}/uilocale/${named(0)}`);
      expect(urls[count - 1]).toBe(
        `${CONFIG_URL}/uilocale/${named(count - 1)}`
      );
      expect(JSON.parse(String(seen(requests)[count - 1].data)).text).toBe(
        `text ${count - 1}`
      );
    }
  );

  it('gives no outcome and sends nothing for a folder that is not there, or one that is empty', async () => {
    const requests = answer({ data: {} });

    expect(
      await pushLocalesConfig({ reader: readerOf({}), state: newState() })
    ).toEqual([]);
    expect(
      await pushLocalesConfig({
        reader: createMemoryFileSetReader({
          files: [],
          ownedFolders: ['locales'],
        }),
        state: newState(),
      })
    ).toEqual([]);
    expect(requests).toHaveLength(0);
  });

  it('takes the reader and nothing else: a callback that is handed to it is never called', async () => {
    const callback = jest.fn();
    answer({ data: {} });

    const outcomes = await pushLocalesConfig({
      reader: golden(),
      resultCallback: callback,
      state: newState(),
    } as never);

    expect(outcomes).toHaveLength(3);
    expect(callback).not.toHaveBeenCalled();
  });

  it('needs the scope of the IDM api: a token of another scope sends nothing, and every locale fails', async () => {
    const tenant = axiosTenant();
    tenant.answer({ data: {} });

    const outcomes = await pushLocalesConfig({
      reader: golden(),
      state: newState({ scope: 'fr:unrelated:*' }),
    });

    expect(tenant.seen()).toEqual([]);
    expect(outcomes.map((outcome) => outcome.id)).toEqual([
      'uilocale/en-US',
      'uilocale/fr',
      'uilocale/ko',
    ]);
    expect(
      outcomes.every((outcome) => outcome.error instanceof FrodoError)
    ).toBe(true);
  });
});

describe('a pull then a push of the texts that hold `${`', () => {
  // the entities of the tenant go through the pull, the files and the push: what the tenant is sent is what it had, whether or
  // not a complete `${NAME}` is in the text, in the line or anywhere in the file
  it.each(ROUND_TRIP_TEXTS)(
    'sends the text back as it was: $name',
    async ({ text, state: values, afterImport }) => {
      const state = newState();
      for (const [name, value] of Object.entries(values ?? {})) {
        state.setEnv(name, value);
      }
      const given = {
        _id: 'uilocale/fr',
        _rev: '1-a',
        login: { overrides: { Label: text, [`key ${text}`]: text } },
      };
      answerWith([JSON.parse(JSON.stringify(given))]);
      const { fileSet: set } = await pullLocalesConfig({ state });
      const requests = answer({ data: {} });

      const outcomes = await pushLocalesConfig({
        reader: createMemoryFileSetReader(set),
        state,
      });

      expect(outcomes).toEqual([{ id: 'uilocale/fr' }]);
      const sent = JSON.parse(String(seen(requests)[0].data));
      // the import fills `${NAME}` again for a name that the state holds, which is all that may differ
      const after = (value: string): string =>
        afterImport === undefined ? value : afterImport;
      expect(sent).toEqual({
        _id: 'uilocale/fr',
        _rev: '1-a',
        login: {
          overrides: {
            Label: after(text),
            [`key ${after(text)}`]: after(text),
          },
        },
      });
    }
  );
});

describe('the methods of the facade', () => {
  /** An instance of the library, with its own state: what a caller of the facade has. */
  const instance = (host = HOST) => {
    const library = FrodoLib({ host, deploymentType: 'cloud' });
    library.state.setBearerTokenMeta({
      access_token: 'sample-bearer-token',
      token_type: 'Bearer',
      scope: 'fr:idm:*',
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    return library;
  };
  const helpOf = (name: string) =>
    getHelpMetadata().find((doc) => doc.methodName === name);

  it('pulls with the state of the instance: one GET, the golden file set, no findings', async () => {
    const requests = answerWith(entities());

    const result = await instance().idm.config.pullLocalesConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'GET', url: PULL_URL },
    ]);
  });

  it('pushes with the state of the instance: one PUT for each file, in the order of the ids', async () => {
    const requests = answer({ data: {} });

    const outcomes = await instance().idm.config.pushLocalesConfig(
      readerOf(goldenFiles())
    );

    expect(outcomes.map((outcome) => outcome.id)).toEqual([
      'uilocale/en-US',
      'uilocale/fr',
      'uilocale/ko',
    ]);
    expect(seen(requests).map(({ method, url }) => `${method} ${url}`)).toEqual(
      ['en-US', 'fr', 'ko'].map((name) => `PUT ${CONFIG_URL}/uilocale/${name}`)
    );
  });

  it('keeps the state of each instance: two instances with two hosts send to their own', async () => {
    const requests = answerWith(entities());
    const first = instance();
    const second = instance('https://openam-zion.example.com/am');

    await first.idm.config.pullLocalesConfig();
    await second.idm.config.pullLocalesConfig();
    await first.idm.config.pushLocalesConfig(
      readerOf({ 'locales/x.json': fileOf('uilocale/x') })
    );
    await second.idm.config.pushLocalesConfig(
      readerOf({ 'locales/x.json': fileOf('uilocale/x') })
    );

    expect(seen(requests).map(({ method, url }) => `${method} ${url}`)).toEqual(
      [
        `GET ${PULL_URL}`,
        `GET ${PULL_URL.replace('openam-matrix', 'openam-zion')}`,
        `PUT ${CONFIG_URL}/uilocale/x`,
        `PUT ${CONFIG_URL.replace('openam-matrix', 'openam-zion')}/uilocale/x`,
      ]
    );
  });

  it('takes the reader and nothing else: the push has no result callback, in the code and in the generated help', () => {
    expect(instance().idm.config.pushLocalesConfig.length).toBe(1);
    expect(helpOf('pushLocalesConfig')?.params.map((p) => p.name)).toEqual([
      'reader',
    ]);
    expect(helpOf('pushLocalesConfig')?.signature).not.toContain(
      'resultCallback'
    );
    expect(helpOf('pushLocalesConfig')?.signature).toBe(
      'pushLocalesConfig(reader: FileSetReader): Promise<PushOutcome[]>'
    );
    expect(helpOf('pullLocalesConfig')?.params).toEqual([]);
    expect(helpOf('pullLocalesConfig')?.signature).toBe(
      'pullLocalesConfig(): Promise<PullResult>'
    );
  });

  it('has each of the two methods once on the facade and once in the generated help', () => {
    const names = Object.keys(instance().idm.config).filter((name) =>
      /^(pull|push)LocalesConfig$/.test(name)
    );

    expect(names.sort()).toEqual(['pullLocalesConfig', 'pushLocalesConfig']);
    expect(
      getHelpMetadata().filter((doc) =>
        /^(pull|push)LocalesConfig$/.test(doc.methodName)
      )
    ).toHaveLength(2);
  });

  it('has no word of the command line in its help: no option, no command', () => {
    for (const name of ['pullLocalesConfig', 'pushLocalesConfig']) {
      const doc = JSON.stringify(helpOf(name));

      expect(doc).not.toMatch(
        /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/
      );
    }
  });

  it.each(['idm.config.pullLocalesConfig', 'idm.config.pushLocalesConfig'])(
    'is left out of MCP for now: %s has an entry that excludes it',
    (id) => {
      expect(resolveCapabilityMeta(id)?.excluded).toBe(true);
    }
  );
});

describe('the descriptor of the type', () => {
  it('names the pull and the push as they are', () => {
    expect(localesConfigType.pull).toBe(pullLocalesConfig);
    expect(localesConfigType.push).toBe(pushLocalesConfig);
  });

  it('says what the type is: the places in the lists of the full pull and push, and no volume', () => {
    expect(localesConfigType).toEqual({
      key: 'locales',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 150,
      importOrder: 140,
      pull: pullLocalesConfig,
      push: pushLocalesConfig,
    });
    expect(Object.keys(localesConfigType)).not.toContain('volume');
  });
});

describe('the module stays as the pattern says', () => {
  const block = (): string => {
    const text = sourceText('ops/IdmConfigOps.ts');
    const start = text.indexOf('// ── The UI locales ');
    const end = text.indexOf('// ── ', start + 1);
    return text.slice(start, end === -1 ? undefined : end);
  };

  it('has a block for the locales that takes no result callback, prints nothing and reads no file', () => {
    expect(block().length).toBeGreaterThan(1000);
    expect(block()).not.toMatch(
      /resultCallback|leftOutCallback|printMessage|verboseMessage|console\.|from 'fs'|from 'node:/
    );
  });
});
