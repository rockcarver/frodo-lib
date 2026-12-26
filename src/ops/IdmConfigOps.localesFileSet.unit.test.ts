/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.localesFileSet
 *
 * What is true of the UI locales (the config entities `uilocale/<name>`, one for each language of the user interfaces) as a
 * file set, and of nothing else: the first configuration type that holds a list of objects, one file for each in the folder
 * `locales`. What every type with a list of objects has is tested for each of them in the shared suite
 * `ConfigTypeRegistry.lists.unit.test.ts` (the golden folder, the check of an id, the findings, the names of the files, the
 * merge, the pull, the push, the round trip of the texts that hold `${`, the facade); the rules of the list functions
 * themselves are the engine's and are tested with it (`FileSetEngine.list.unit.test.ts`). What is left here is about the
 * locales alone:
 *
 * - The bytes of the golden files that are particular to the locales (the revisions, the order of a list, the UTF-8 of the
 *   texts), and a bare `uilocale`, which the command line wrote as `locales/undefined.json`.
 * - The pull sends the one request of the recorded runs of the command line and of `readConfigEntitiesByType`, and an answer
 *   that holds no list is an error; the push sends the requests that `importConfigEntities` makes after the command line has
 *   read the files.
 * - The descriptor says what the type is, and the module block stays as the pattern says.
 *
 * Hermetic: made-up data, no tenant, no recording. The sample host is `https://openam-matrix.example.com/am`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type IdObjectSkeletonInterface } from '../api/ApiTypes';
import {
  answer,
  chainOf,
  newState,
  readerOf,
  restoreAdapter,
  seen,
} from '../test/utils/FileSetTestKit';
import { sourceText } from '../test/utils/SourceText';
import { readJsonFile } from '../utils/ExportImportUtils';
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

/** The messages of an error and of every error in it, one text. */
const messagesOf = (error: unknown): string =>
  chainOf(error)
    .map((e) => (e as Error).message)
    .join(' | ');

describe('splitLocalesConfig', () => {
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

  describe('the id of a locale: the prefix `uilocale/` and one name', () => {
    it('does not ask the tenant about the entries that are not locales: the bare `uilocale` is a notice, not `locales/undefined.json`', () => {
      const result = splitLocalesConfig([{ _id: 'uilocale', text: 'x' }]);

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map((finding) => finding.kind)).toEqual([
        'not-of-type',
      ]);
    });
  });
});

describe('mergeLocalesConfig', () => {
  const merge = (files: Record<string, string>, state = newState()) =>
    mergeLocalesConfig({ reader: readerOf(files), state });

  it('turns the escaped `${` of the golden file of `fr` back into text', async () => {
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
});

describe('pushLocalesConfig', () => {
  const golden = () => readerOf(goldenFiles());
  const PUTS = ['en-US', 'fr', 'ko'].map(
    (name) => `PUT ${CONFIG_URL}/uilocale/${name}`
  );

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
      secrets: 'pending',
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
