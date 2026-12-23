/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.termsAndConditionsFileSet
 *
 * What is true of the terms and conditions (the config entity `selfservice.terms`: the versions of the terms, each with its
 * text in one or more languages) as a file set, and of nothing else. The type is a singleton with companion files, so it has no
 * row in the shared suite of the types that have one object (`ConfigTypeRegistry.singletons.unit.test.ts`):
 *
 * - The pull gives the JSON of the entity, `terms-conditions/terms-conditions.json`, in which each text is a reference
 *   `{ "file": "<version>/<language>.html" }`, and one file for each text, `terms-conditions/<version>/<language>.html`. The
 *   files are what the command line writes today, byte for byte (`saveJsonToFile` without `_rev`, `saveTextToFile` for the
 *   texts, which ends a text with a newline), and the folder `terms-conditions` is owned by the set.
 * - The texts are HTML that a person wrote: they are written and read as they are, with no `${` escaped and no placeholder
 *   filled; the JSON is escaped and filled as every file of a file set is.
 * - The pull is all or nothing, as it is today: a name that cannot be a file name, a text that is not a text, or two texts that
 *   would have one file name give no file and no owned folder and one `refused` finding, so that the folder is never written
 *   with some of the texts.
 * - A push reads the files that the JSON refers to, with the rules for a reference (it stays inside `terms-conditions`), takes a
 *   text that is a text in the JSON as it is, and is all or nothing: a file that cannot be used is the one failed outcome, and
 *   nothing is sent.
 * - The pull sends the one request of `readConfigEntity`, and the push the one PUT of `importConfigEntities` after the command
 *   line has read the files. The methods of the facade use the state of their instance, the push takes the reader and nothing
 *   else, and the descriptor says what the type is.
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
  FILL_SECRET_START,
  holdFillValues,
  HOST,
  newState,
  notOneJsonValue,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
  seen,
  textsThatFailAfterTheFill,
} from '../test/utils/FileSetTestKit';
import { sourceText } from '../test/utils/SourceText';
import {
  readJsonFile,
  saveJsonToFile,
  saveTextToFile,
} from '../utils/ExportImportUtils';
import { assertFileSetPath } from '../utils/FileSetPathUtils';
import {
  createMemoryFileSetReader,
  type FileSetReader,
} from '../utils/FileSetUtils';
import { getHelpMetadata } from '../utils/HelpUtils';
import { FrodoError } from './FrodoError';
import {
  importConfigEntities,
  mergeTermsAndConditionsConfig,
  pullTermsAndConditionsConfig,
  pushTermsAndConditionsConfig,
  readConfigEntity,
  splitTermsAndConditionsConfig,
  termsAndConditionsConfigType,
} from './IdmConfigOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/terms-and-conditions', import.meta.url)
);
const FOLDER = 'terms-conditions';
const JSON_PATH = `${FOLDER}/terms-conditions.json`;
const ID = 'selfservice.terms';
const URL_OF_THE_TYPE =
  'https://openam-matrix.example.com/openidm/config/selfservice.terms';

/** The entity as the tenant has it: a revision, a modified property, two versions with three texts, one `${` in a text. */
const entity = (): IdObjectSkeletonInterface =>
  JSON.parse(readFileSync(join(GOLDEN, 'entity.json'), 'utf8'));

/** The text of a golden file, by its path in the file set. */
const goldenText = (path: string): string =>
  readFileSync(join(GOLDEN, 'files', path), 'utf8');

/** The four golden files, by path. */
const goldenFiles = (): Record<string, string> =>
  Object.fromEntries(
    [
      JSON_PATH,
      `${FOLDER}/0.0/en.html`,
      `${FOLDER}/0.1/en.html`,
      `${FOLDER}/0.1/fr.html`,
    ].map((path) => [path, goldenText(path)])
  );

/** An entity with the given versions. */
const entityWith = (versions: unknown): IdObjectSkeletonInterface =>
  ({ _id: ID, active: '1', versions }) as IdObjectSkeletonInterface;

/** The messages of an error and of every error in it, one text. */
const messagesOf = (error: unknown): string =>
  chainOf(error)
    .map((e) => (e as Error).message)
    .join(' | ');

/** The JSON file of the terms that refers to the texts in the given files, as a push reads it. */
const jsonRefering = (
  translations: Record<string, unknown>,
  more: Record<string, unknown> = {}
): string =>
  JSON.stringify({
    _id: ID,
    versions: [{ version: '1.0', termsTranslations: translations }],
    ...more,
  });

/**
 * What the command line writes for an entity: the files of its export, with the call that it makes for each (the JSON through
 * `saveJsonToFile` without `_rev`, each text through `saveTextToFile`), read back from a temporary folder.
 * @param {IdObjectSkeletonInterface} data the entity, as the tenant has it
 * @returns {Record<string, string>} the text of each file, by path
 */
function writtenByTheCommandLine(
  data: IdObjectSkeletonInterface
): Record<string, string> {
  const folder = mkdtempSync(join(tmpdir(), 'terms-file-set-'));
  try {
    const state = newState();
    const copy = JSON.parse(JSON.stringify(data));
    const written: Record<string, string> = {};
    for (const version of copy.versions) {
      for (const [language, text] of Object.entries(
        version.termsTranslations
      )) {
        const file = `${version.version}/${language}.html`;
        saveTextToFile({
          data: String(text),
          filename: join(folder, FOLDER, file),
          state,
        });
        written[`${FOLDER}/${file}`] = readFileSync(
          join(folder, FOLDER, file),
          'utf8'
        );
        version.termsTranslations[language] = { file };
      }
    }
    saveJsonToFile({
      data: copy,
      filename: join(folder, JSON_PATH),
      includeMeta: false,
      state,
    });
    written[JSON_PATH] = readFileSync(join(folder, JSON_PATH), 'utf8');
    return written;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The files of a split by path. */
const filesOf = (entityToSplit: IdObjectSkeletonInterface) =>
  Object.fromEntries(
    splitTermsAndConditionsConfig(entityToSplit).fileSet.files.map((file) => [
      file.path,
      file.content,
    ])
  );

describe('splitTermsAndConditionsConfig', () => {
  it('gives the golden file set, byte for byte: the JSON and a file for each text, and the folder `terms-conditions` owned', () => {
    const result = splitTermsAndConditionsConfig(entity());

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
    expect(result.fileSet.files.map((file) => file.path)).toEqual([
      `${FOLDER}/0.0/en.html`,
      `${FOLDER}/0.1/en.html`,
      `${FOLDER}/0.1/fr.html`,
      JSON_PATH,
    ]);
    result.fileSet.files.forEach((file) =>
      expect(() => assertFileSetPath(file.path)).not.toThrow()
    );
  });

  it('refers to each text with `{ "file": "<version>/<language>.html" }`, the path of the file below the folder', () => {
    const json = JSON.parse(filesOf(entity())[JSON_PATH]);

    expect(json.versions[0].termsTranslations).toEqual({
      en: { file: '0.1/en.html' },
      fr: { file: '0.1/fr.html' },
    });
    expect(json.versions[1].termsTranslations).toEqual({
      en: { file: '0.0/en.html' },
    });
    // the order of the versions is the order of the tenant
    expect(json.versions.map((v: { version: string }) => v.version)).toEqual([
      '0.1',
      '0.0',
    ]);
  });

  it('leaves `_rev` and the modified properties out of the JSON, writes its keys in order, and escapes the `${` of its fields', () => {
    const text = filesOf(entity())[JSON_PATH];
    const json = JSON.parse(text);

    expect(json._rev).toBeUndefined();
    expect(json.lastModifiedBy).toBeUndefined();
    expect(Object.keys(json)).toEqual([
      '_id',
      'active',
      'uiConfig',
      'versions',
    ]);
    expect(text).toContain("We've updated our terms, \\\\${sampleUser}");
    expect(text).not.toMatch(/[^\\]\$\{/);
    expect(text.endsWith('}\n')).toBe(true);
  });

  it('writes a text as it is: no `${` escaped, the non-ASCII text as UTF-8, and one newline at the end, added only when the text has none', () => {
    const files = filesOf(entity());

    // `${sampleUser}` is in the text and not escaped: the pull writes HTML that a person wrote
    expect(files[`${FOLDER}/0.1/en.html`]).toBe(
      '<div class="content"><p>Sample terms, version 0.1, for ${sampleUser}.</p></div>\n'
    );
    expect(files[`${FOLDER}/0.1/fr.html`]).toContain('Conditions d’exemple');
    // the text of the version 0.0 has its newline from the tenant: it does not get a second one
    expect(files[`${FOLDER}/0.0/en.html`]).toBe(
      '<div class="content"><p>Sample terms, version 0.0.</p></div>\n'
    );
    for (const [path, content] of Object.entries(files)) {
      if (path.endsWith('.html')) expect(content.endsWith('\n\n')).toBe(false);
    }
  });

  it('gives the bytes that the command line writes today: the JSON of `saveJsonToFile` without `_rev` and each text of `saveTextToFile`, for an entity without a `${`', () => {
    const given = JSON.parse(
      JSON.stringify(entity()).replace(/\$\{([^}]*)\}/g, '$1')
    );

    expect(filesOf(given)).toEqual(writtenByTheCommandLine(given));
  });

  it('gives the bytes of the command line for the recorded shape: a version of a text and an empty `termsTranslations`', () => {
    const given = {
      _id: ID,
      active: '0.0',
      versions: [
        { version: '0.0', termsTranslations: { en: 'Lorem ipsum' } },
        { version: '0.1', termsTranslations: {} },
      ],
    } as unknown as IdObjectSkeletonInterface;
    const expected = writtenByTheCommandLine(given);

    expect(filesOf(given)).toEqual(expected);
    expect(Object.keys(expected)).toEqual([`${FOLDER}/0.0/en.html`, JSON_PATH]);
  });

  describe('the names of the files', () => {
    it.each([
      ['en', 'en'],
      ['en-US', 'en-US'],
      ['zh_CN', 'zh_CN'],
      ['a:b', 'a:b'],
      ['a/b', 'a%2Fb'],
      ['a b', 'a b'],
    ])('names the file of the language %j %s', (language, name) => {
      const files = filesOf(
        entityWith([{ version: '1.0', termsTranslations: { [language]: 'x' } }])
      );

      expect(Object.keys(files)).toContain(`${FOLDER}/1.0/${name}.html`);
      expect(
        JSON.parse(files[JSON_PATH]).versions[0].termsTranslations
      ).toEqual({
        [language]: { file: `1.0/${name}.html` },
      });
    });

    it.each([
      ['0.1', '0.1'],
      ['v 2', 'v 2'],
      ['a:b', 'a%3Ab'],
      ['c:1', 'c%3A1'],
      ['Login:SSO', 'Login:SSO'],
      ['x/y', 'x%2Fy'],
    ])(
      'names the folder of the version %j %s, a colon after one letter written as `%3A`',
      (version, stem) => {
        const files = filesOf(
          entityWith([{ version, termsTranslations: { en: 'x' } }])
        );

        expect(Object.keys(files)).toContain(`${FOLDER}/${stem}/en.html`);
        expect(
          JSON.parse(files[JSON_PATH]).versions[0].termsTranslations.en
        ).toEqual({
          file: `${stem}/en.html`,
        });
      }
    );

    it('shortens a name that does not fit in a file name and ends it with a checksum, the same one in the reference', () => {
      const long = 'a'.repeat(300);
      const files = filesOf(
        entityWith([{ version: long, termsTranslations: { [long]: 'x' } }])
      );
      const short = `${'a'.repeat(241)}~e8722168`;

      expect(
        Object.keys(files).filter((path) => path.endsWith('.html'))
      ).toEqual([`${FOLDER}/${short}/${short}.html`]);
      expect(
        JSON.parse(files[JSON_PATH]).versions[0].termsTranslations[long].file
      ).toBe(`${short}/${short}.html`);
      // the name of the version is in the JSON as it is, which is where a push reads it from
      expect(JSON.parse(files[JSON_PATH]).versions[0].version).toBe(long);
    });
  });

  describe('a pull is all or nothing', () => {
    const refused = (given: unknown) =>
      splitTermsAndConditionsConfig(given as IdObjectSkeletonInterface);
    /** What the finding says for each case, in words: each case has its own reason. */
    const WHY: Record<string, string> = {
      'a version called `..`': 'is not a name that a file can have',
      'a version called `.`': 'is not a name that a file can have',
      'a language called `..`': 'is not a name that a file can have',
      'a language called `.`': 'is not a name that a file can have',
      'a language that is empty': 'is not a name that a file can have',
      'a version that is empty': 'has no name that is a text',
      'a version that is a number': 'has no name that is a text',
      'a version that is missing': 'has no name that is a text',
      'a text that is an object': 'is not a text',
      'a text that is null': 'is not a text',
      'a text that is a number': 'is not a text',
      'texts that are a list': 'are not an object',
      'texts that are a text': 'are not an object',
      'versions that are not a list': 'versions is not a list',
      'a version that is not an object': 'is not an object',
      'two versions with one name': 'would have the file name of another text',
      'two versions that differ in case':
        'would have the file name of another text',
      'two languages that differ in case':
        'would have the file name of another text',
      'two languages that a file system that ignores case takes for one name':
        'would have the file name of another text',
      'a version that is called like the JSON':
        'do not make distinct files in the folder',
      'an answer that is not an object': 'is not an object',
      'an answer that is a list': 'is not an object',
      'an answer that is a text': 'is not an object',
    };

    it.each([
      [
        'a version called `..`',
        entityWith([{ version: '..', termsTranslations: { en: 'x' } }]),
      ],
      [
        'a version called `.`',
        entityWith([{ version: '.', termsTranslations: { en: 'x' } }]),
      ],
      [
        'a language called `..`',
        entityWith([{ version: '1.0', termsTranslations: { '..': 'x' } }]),
      ],
      [
        'a language called `.`',
        entityWith([{ version: '1.0', termsTranslations: { '.': 'x' } }]),
      ],
      [
        'a language that is empty',
        entityWith([{ version: '1.0', termsTranslations: { '': 'x' } }]),
      ],
      [
        'a version that is empty',
        entityWith([{ version: '', termsTranslations: { en: 'x' } }]),
      ],
      [
        'a version that is a number',
        entityWith([{ version: 1, termsTranslations: { en: 'x' } }]),
      ],
      [
        'a version that is missing',
        entityWith([{ termsTranslations: { en: 'x' } }]),
      ],
      [
        'a text that is an object',
        entityWith([
          { version: '1.0', termsTranslations: { en: { html: 'x' } } },
        ]),
      ],
      [
        'a text that is null',
        entityWith([{ version: '1.0', termsTranslations: { en: null } }]),
      ],
      [
        'a text that is a number',
        entityWith([{ version: '1.0', termsTranslations: { en: 5 } }]),
      ],
      [
        'texts that are a list',
        entityWith([{ version: '1.0', termsTranslations: ['x'] }]),
      ],
      [
        'texts that are a text',
        entityWith([{ version: '1.0', termsTranslations: 'x' }]),
      ],
      ['versions that are not a list', entityWith({ version: '1.0' })],
      ['a version that is not an object', entityWith(['1.0'])],
      [
        'two versions with one name',
        entityWith([
          { version: '1.0', termsTranslations: { en: 'x' } },
          { version: '1.0', termsTranslations: { en: 'y' } },
        ]),
      ],
      [
        'two versions that differ in case',
        entityWith([
          { version: 'V1', termsTranslations: { en: 'x' } },
          { version: 'v1', termsTranslations: { en: 'y' } },
        ]),
      ],
      [
        'two languages that differ in case',
        entityWith([
          { version: '1.0', termsTranslations: { en: 'x', EN: 'y' } },
        ]),
      ],
      [
        'two languages that a file system that ignores case takes for one name',
        entityWith([
          {
            version: '1.0',
            termsTranslations: { 'stra\u00dfe': 'x', strasse: 'y' },
          },
        ]),
      ],
      [
        'a version that is called like the JSON',
        entityWith([
          { version: 'terms-conditions.json', termsTranslations: { en: 'x' } },
        ]),
      ],
      ['an answer that is not an object', null],
      ['an answer that is a list', []],
      ['an answer that is a text', 'text'],
    ])(
      'gives no file, no owned folder and one finding that holds the id of the entity, for %s',
      (name, given) => {
        const result = refused(given);

        expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
        expect(result.findings).toEqual([
          { kind: 'refused', id: ID, message: expect.any(String) },
        ]);
        expect(result.findings[0].message).toContain(WHY[name]);
      }
    );

    it('refuses the whole entity for one name that cannot be a file name, also when the other texts are good', () => {
      const result = refused(
        entityWith([
          { version: '1.0', termsTranslations: { en: 'good', fr: 'good' } },
          { version: '..', termsTranslations: { en: 'bad' } },
        ])
      );

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toHaveLength(1);
    });

    it('names a version or a language by its name, escaped and cut, and holds no text of a translation', () => {
      const name = `bad\u0007${'z'.repeat(100)}\u202e`;
      const result = refused(
        entityWith([
          {
            version: '1.0',
            termsTranslations: { en: 'secret-html-text', [name]: 5 },
          },
        ])
      );

      const [finding] = result.findings;
      expect(finding.message).toContain('\\u{7}');
      expect(finding.message).toContain('...');
      expect(finding.message).not.toContain('\u0007');
      expect(finding.message).not.toContain('\u202e');
      expect(finding.message).not.toContain('secret-html-text');
      expect(finding.message).not.toContain('z'.repeat(65));
    });

    it.each([
      ['no versions', { _id: ID, active: '1' }],
      ['an empty list of versions', { _id: ID, versions: [] }],
      ['a version without texts', { _id: ID, versions: [{ version: '1.0' }] }],
      [
        'a version with an empty set of texts',
        { _id: ID, versions: [{ version: '1.0', termsTranslations: {} }] },
      ],
    ])(
      'writes the JSON alone and owns the folder when the entity holds %s',
      (_name, given) => {
        const result = refused(given);

        expect(result.findings).toEqual([]);
        expect(result.fileSet.files.map((file) => file.path)).toEqual([
          JSON_PATH,
        ]);
        expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
      }
    );
  });

  it('does not change what it is given, and shares nothing with it', () => {
    const given = entity();
    const before = JSON.stringify(given);

    const result = splitTermsAndConditionsConfig(given);
    (given.versions as { version: string }[])[0].version = 'changed';

    expect(JSON.stringify(entity())).toBe(before);
    expect(
      result.fileSet.files.map((file) => file.content).join('')
    ).not.toContain('changed');
  });
});

describe('mergeTermsAndConditionsConfig', () => {
  const merge = (files: Record<string, string>, state = newState()) =>
    mergeTermsAndConditionsConfig({ reader: readerOf(files), state });
  const textsOf = (merged: Awaited<ReturnType<typeof merge>>) =>
    (
      merged.idm[ID].versions as {
        version: string;
        termsTranslations: Record<string, unknown>;
      }[]
    ).map((v) => [v.version, v.termsTranslations]);

  it('gives the entity with the text of every file that the JSON refers to, as the files hold them', async () => {
    const merged = await merge(goldenFiles());

    expect(textsOf(merged)).toEqual([
      [
        '0.1',
        {
          en: '<div class="content"><p>Sample terms, version 0.1, for ${sampleUser}.</p></div>\n',
          fr: '<div class="content"><p>Conditions d’exemple, version 0.1, pour ${sampleUser}.</p></div>\n',
        },
      ],
      [
        '0.0',
        {
          en: '<div class="content"><p>Sample terms, version 0.0.</p></div>\n',
        },
      ],
    ]);
    expect(Object.keys(merged.idm)).toEqual([ID]);
    expect(merged.idm[ID].active).toBe('0.1');
  });

  it('asks for the JSON and the files that it refers to, in the order of the versions and their languages, and lists nothing', async () => {
    const { reader, asked } = countingReader({
      ...goldenFiles(),
      [`${FOLDER}/0.2/en.html`]: 'not referred to',
      [`${FOLDER}/other.json`]: '{}',
    });

    await mergeTermsAndConditionsConfig({ reader, state: newState() });

    expect(asked.listed).toEqual([]);
    expect(asked.read).toEqual([
      JSON_PATH,
      `${FOLDER}/0.1/en.html`,
      `${FOLDER}/0.1/fr.html`,
      `${FOLDER}/0.0/en.html`,
    ]);
  });

  it('reads a text as it is: a `${NAME}` in it is not filled, also when the state holds a value for the name, and a `\\${` is not unescaped', async () => {
    const state = newState();
    state.setEnv('sampleUser', 'Ada');
    state.setEnv('KEPT', 'filled');

    const merged = await merge(
      {
        [JSON_PATH]: jsonRefering({ en: { file: '1.0/en.html' } }),
        [`${FOLDER}/1.0/en.html`]:
          'for ${sampleUser} and \\${KEPT} and ${NOT_SET}\n',
      },
      state
    );

    expect(textsOf(merged)[0][1]).toEqual({
      en: 'for ${sampleUser} and \\${KEPT} and ${NOT_SET}\n',
    });
  });

  it('fills the placeholders of the JSON, and puts an escaped `${` of the JSON back as text', async () => {
    const state = newState();
    state.setEnv('LABEL', 'Accept');
    const merged = await merge(
      {
        [JSON_PATH]: jsonRefering(
          { en: 'plain text' },
          { uiConfig: { buttonText: '${LABEL}', note: 'see \\${LABEL_KEPT}' } }
        ),
      },
      state
    );

    expect(merged.idm[ID].uiConfig).toEqual({
      buttonText: 'Accept',
      note: 'see ${LABEL_KEPT}',
    });
  });

  it('takes a text that the JSON holds as a text, and reads no file for it', async () => {
    const { reader, asked } = countingReader({
      [JSON_PATH]: jsonRefering({
        en: 'plain text',
        fr: { file: '1.0/fr.html' },
      }),
      [`${FOLDER}/1.0/fr.html`]: 'texte',
    });

    const merged = await mergeTermsAndConditionsConfig({
      reader,
      state: newState(),
    });

    expect(textsOf(merged)[0][1]).toEqual({ en: 'plain text', fr: 'texte' });
    expect(asked.read).toEqual([JSON_PATH, `${FOLDER}/1.0/fr.html`]);
  });

  it('refuses a version without translations while merging', async () => {
    await expect(
      merge({
        [JSON_PATH]: JSON.stringify({
          _id: ID,
          active: '1',
          versions: [{ version: '1.0' }],
        }),
      })
    ).rejects.toThrow(
      'Version number 1 must hold an object of terms translations.'
    );
  });

  describe('a reference that does not name a file below the folder', () => {
    it.each([
      '../x.html',
      '../../etc/hosts',
      'a/../../x.html',
      '/etc/hosts',
      'C:\\x.html',
      'c:x.html',
      '..\\x.html',
      'a/C:/x.html',
      '',
      'x\u0000.html',
    ])(
      'is refused for %j: the file is never asked for and the push has nothing to send',
      async (file) => {
        const { reader, asked } = countingReader({
          [JSON_PATH]: jsonRefering({ en: { file } }),
          'x.html': 'outside',
          [`${FOLDER}/x.html`]: 'inside',
        });

        const error = await mergeTermsAndConditionsConfig({
          reader,
          state: newState(),
        }).catch((e) => e);

        expect(error).toBeInstanceOf(FrodoError);
        expect(messagesOf(error)).toContain(
          'refers to a file that is not inside the folder terms-conditions'
        );
        // the message names the text by its version and language, and holds nothing of the reference
        expect(messagesOf(error)).toContain(
          'the text "en" of the version "1.0"'
        );
        if (file.length > 2) expect(everythingOf(error)).not.toContain(file);
        expect(asked.read).toEqual([JSON_PATH]);
      }
    );

    it.each([
      [
        'a path that goes down and comes back',
        'a/../b/en.html',
        `${FOLDER}/b/en.html`,
      ],
      ['a path with a dot', './en.html', `${FOLDER}/en.html`],
      ['a name with two dots', 'a..b.html', `${FOLDER}/a..b.html`],
    ])('is read for %s', async (_name, file, path) => {
      const merged = await merge({
        [JSON_PATH]: jsonRefering({ en: { file } }),
        [path]: 'the text',
      });

      expect(textsOf(merged)[0][1]).toEqual({ en: 'the text' });
    });
  });

  describe('a reference is never made by a placeholder', () => {
    // the JSON is filled before a reference is read, so a `file` of `${TOKEN}` would be the value of the name: a path of the reader
    // and a word of a message that carry a value of the state, or of the environment of the process
    const TOKEN = 'zz-sentinel-terms-4f2a';
    const withToken = (): ReturnType<typeof newState> => {
      const state = newState();
      state.setEnv('TOKEN', TOKEN);
      return state;
    };

    it.each([
      '${TOKEN}',
      '${TOKEN}/en.html',
      '1.0/${TOKEN}.html',
      '../${TOKEN}',
    ])(
      'refuses a `file` of %j, shows no value, and never asks the reader for a path made of it',
      async (file) => {
        const { reader, asked } = countingReader({
          [JSON_PATH]: jsonRefering({ en: { file } }),
          [`${FOLDER}/${TOKEN}/en.html`]: 'a file that the value would name',
          [`${FOLDER}/1.0/${TOKEN}.html`]: 'a file that the value would name',
        });

        const requests = answer({ data: {} });

        const outcomes = await pushTermsAndConditionsConfig({
          reader,
          state: withToken(),
        });

        expect(requests).toHaveLength(0);
        expect(outcomes[0].error).toBeInstanceOf(FrodoError);
        expect(messagesOf(outcomes[0].error)).toContain(
          'refers to a file by a name that holds a placeholder'
        );
        expect(everythingOf(outcomes[0].error)).not.toContain(TOKEN);
        expect(asked.read).toEqual([JSON_PATH]);
      }
    );

    it.each(['${BASE64:TOKEN}', '${NOT_SET}'])(
      'fails for a `file` of %j before a reference is looked at, with no value shown and no path asked for',
      async (file) => {
        const { reader, asked } = countingReader({
          [JSON_PATH]: jsonRefering({ en: { file } }),
        });

        const error = await mergeTermsAndConditionsConfig({
          reader,
          state: withToken(),
        }).catch((e) => e);

        expect(error).toBeInstanceOf(FrodoError);
        expect(everythingOf(error)).not.toContain(TOKEN);
        expect(asked.read).toEqual([JSON_PATH]);
      }
    );

    it('shows no value of the environment of the process either, when the state is told to fill from it', async () => {
      process.env.TERMS_TEST_FILE = TOKEN;
      try {
        const state = newState();
        state.setUseProcessEnvironmentForPlaceholders(true);
        const { reader, asked } = countingReader({
          [JSON_PATH]: jsonRefering({ en: { file: '${TERMS_TEST_FILE}' } }),
        });

        const error = await mergeTermsAndConditionsConfig({
          reader,
          state,
        }).catch((e) => e);

        expect(error).toBeInstanceOf(FrodoError);
        expect(everythingOf(error)).not.toContain(TOKEN);
        expect(asked.read).toEqual([JSON_PATH]);
      } finally {
        delete process.env.TERMS_TEST_FILE;
      }
    });

    it('names a text by what the file says and never by what a placeholder in it was filled with: a version called `${TOKEN}`', async () => {
      const state = withToken();
      const file = JSON.stringify({
        _id: ID,
        versions: [
          {
            version: '${TOKEN}',
            termsTranslations: { en: { file: '2.0/en.html' } },
          },
        ],
      });

      const error = await mergeTermsAndConditionsConfig({
        reader: readerOf({ [JSON_PATH]: file }),
        state,
      }).catch((e) => e);

      expect(error).toBeInstanceOf(FrodoError);
      expect(messagesOf(error)).toContain(
        'The file of the text "en" of the version "${TOKEN}" does not exist.'
      );
      expect(everythingOf(error)).not.toContain(TOKEN);
    });

    it('names a text that is neither a text nor a reference by the file, not by the filled name', async () => {
      const file = JSON.stringify({
        _id: ID,
        versions: [{ version: '${TOKEN}', termsTranslations: { en: 5 } }],
      });

      const error = await mergeTermsAndConditionsConfig({
        reader: readerOf({ [JSON_PATH]: file }),
        state: withToken(),
      }).catch((e) => e);

      expect(messagesOf(error)).toContain(
        'the text "en" of the version "${TOKEN}" is neither a text nor a reference'
      );
      expect(everythingOf(error)).not.toContain(TOKEN);
    });

    it('refuses texts whose names a placeholder changes, because the references can no longer be matched with what the file wrote', async () => {
      const state = newState();
      state.setEnv('LANGUAGE', 'en');
      const file = JSON.stringify({
        _id: ID,
        versions: [
          {
            version: '1.0',
            termsTranslations: {
              en: { file: '1.0/en.html' },
              '${LANGUAGE}': { file: '1.0/other.html' },
            },
          },
        ],
      });

      const error = await mergeTermsAndConditionsConfig({
        reader: readerOf({ [JSON_PATH]: file }),
        state,
      }).catch((e) => e);

      expect(messagesOf(error)).toContain(
        'holds a placeholder in the name of a member'
      );
    });

    describe.each(['state', 'env'] as const)(
      'the ways that a parsed text hides a placeholder from the check, with the values in the %s',
      (mode) => {
        // the fill works on the text of the file and the check on what the text parses to: a JSON escape of a backslash or of a
        // dollar is one character to the check and six to the fill, and a name that the state makes a number moves in the object
        const SECRET = 'zz-sentinel-terms-routes-77c1';
        const BS = String.fromCharCode(92);
        const NAMES = ['TOKEN', 'PORT', 'LANG'];
        afterEach(() => {
          for (const name of NAMES) Reflect.deleteProperty(process.env, name);
        });

        /** A state that holds the values, in the state or in the environment of the process as the mode says. */
        const stateOf = (values: Record<string, string>) => {
          const state = newState();
          if (mode === 'state') {
            for (const [name, value] of Object.entries(values)) {
              state.setEnv(name, value);
            }
          } else {
            state.setUseProcessEnvironmentForPlaceholders(true);
            for (const [name, value] of Object.entries(values)) {
              process.env[name] = value;
            }
          }
          return state;
        };

        /** A reader like the one of a file system: a file that is not there is an error that holds the path. */
        const fileSystemReader = (
          files: Record<string, string>,
          asked: string[]
        ): FileSetReader => {
          const inner = readerOf(files);
          return {
            listDirectory: (path) => inner.listDirectory(path),
            async readFile(path) {
              asked.push(path);
              const content = await inner.readFile(path);
              if (content === undefined) {
                throw new Error(
                  `ENOENT: no such file or directory, open '/work/${path}'`
                );
              }
              return content;
            },
          };
        };

        const push = async (json: string, values: Record<string, string>) => {
          const asked: string[] = [];
          const requests = answer({ data: {} });
          const outcomes = await pushTermsAndConditionsConfig({
            reader: fileSystemReader(
              { [JSON_PATH]: json, [`${FOLDER}/ok.html`]: '<p>ok</p>' },
              asked
            ),
            state: stateOf(values),
          });
          return { outcomes, asked, requests };
        };
        const wrap = (translations: string): string =>
          `{"_id":"${ID}","versions":[{"version":"1.0","termsTranslations":${translations}}]}`;

        it.each([
          [
            'a backslash that the file writes as a JSON escape before the placeholder',
            `{"en":{"file":"a${BS}u005c\${TOKEN}"}}`,
          ],
          [
            'the same one in a folder',
            `{"en":{"file":"a/${BS}u005c\${TOKEN}"}}`,
          ],
          [
            'a dollar that the file writes as a JSON escape',
            `{"en":{"file":"${BS}u0024{TOKEN}"}}`,
          ],
          [
            'an opening brace that the file writes as a JSON escape',
            `{"en":{"file":"$${BS}u007bTOKEN}"}}`,
          ],
          [
            'a name that the state turns into a number, which moves the texts in the object',
            `{"x":{"file":"ok.html"},"\${PORT}":{"file":"\${TOKEN}"}}`,
          ],
          [
            'a name that the state turns into a number, with the escaped backslash too',
            `{"x":{"file":"ok.html"},"\${PORT}":{"file":"a${BS}u005c\${TOKEN}"}}`,
          ],
        ])(
          'refuses %s, shows no value, and asks the reader for nothing but the JSON',
          async (_name, translations) => {
            const { outcomes, asked, requests } = await push(
              wrap(translations),
              { TOKEN: SECRET, PORT: '8080' }
            );

            expect(requests).toHaveLength(0);
            expect(outcomes).toHaveLength(1);
            expect(outcomes[0].error).toBeInstanceOf(FrodoError);
            expect(everythingOf(outcomes[0].error)).not.toContain(SECRET);
            expect(asked).toEqual([JSON_PATH]);
            expect(asked.some((path) => path.includes(SECRET))).toBe(false);
          }
        );

        it('says that the placeholders changed the reference, for the escaped backslash', async () => {
          const { outcomes } = await push(
            wrap(`{"en":{"file":"a${BS}u005c\${TOKEN}"}}`),
            { TOKEN: SECRET }
          );

          expect(messagesOf(outcomes[0].error)).toContain(
            'a name that the placeholders changed'
          );
          expect(messagesOf(outcomes[0].error)).toContain(
            'the text "en" of the version "1.0"'
          );
        });

        it('refuses a reference whose value is as long as the placeholder text that it replaces: the whole text is compared, not its length', async () => {
          // as the file writes it the reference is a backslash and `${TOKEN}`; the check compares what the fill made of it with the
          // written reference less its escape, `${TOKEN}`, 8 characters. A value of 7 characters makes `\` and the value 8 too, so a
          // comparison of lengths would let the reference through and ask the reader for a path that is made of the value
          const SAME_LENGTH = 'zq7x9wk';
          expect(SAME_LENGTH).toHaveLength('${TOKEN}'.length - 1);

          const { outcomes, asked, requests } = await push(
            wrap(`{"en":{"file":"${BS}u005c\${TOKEN}"}}`),
            { TOKEN: SAME_LENGTH }
          );

          expect(requests).toHaveLength(0);
          expect(outcomes).toHaveLength(1);
          expect(messagesOf(outcomes[0].error)).toContain(
            'a name that the placeholders changed'
          );
          expect(everythingOf(outcomes[0].error)).not.toContain(SAME_LENGTH);
          expect(asked).toEqual([JSON_PATH]);
        });

        it('refuses a placeholder in the name of a text, when it would make one a number', async () => {
          const { outcomes } = await push(
            wrap(`{"x":{"file":"ok.html"},"\${PORT}":{"file":"ok.html"}}`),
            { PORT: '8080' }
          );

          expect(messagesOf(outcomes[0].error)).toContain(
            'holds a placeholder in the name of a member'
          );
        });

        it('refuses the name of a text that a placeholder changed, also when it moves nothing', async () => {
          const { outcomes, asked } = await push(
            wrap(`{"\${LANG}":{"file":"ok.html"}}`),
            { LANG: 'fr' }
          );

          expect(messagesOf(outcomes[0].error)).toContain(
            'holds a placeholder in the name of a member'
          );
          expect(asked).toEqual([JSON_PATH]);
        });

        it('still reads what a pull wrote: a reference, a version and a language that hold an escaped `${`', async () => {
          answer({
            data: entityWith([
              {
                version: 'v${a}',
                termsTranslations: { 'l${b}': 'text of the language' },
              },
            ]),
          });
          const { fileSet } = await pullTermsAndConditionsConfig({
            state: newState(),
          });
          const asked: string[] = [];
          const requests = answer({ data: {} });

          const outcomes = await pushTermsAndConditionsConfig({
            reader: fileSystemReader(
              Object.fromEntries(
                fileSet.files.map((file) => [file.path, file.content])
              ),
              asked
            ),
            state: stateOf({ TOKEN: SECRET }),
          });

          expect(outcomes).toEqual([{ id: ID }]);
          expect(requests).toHaveLength(1);
          expect(asked).toEqual([JSON_PATH, `${FOLDER}/v\${a}/l\${b}.html`]);
        });
      }
    );

    it('takes a placeholder without quotes beside a reference, and refuses a reference that one makes', async () => {
      const state = newState();
      state.setEnv('COUNT', '1');
      state.setEnv('REFERENCE', '{"file":"1.0/en.html"}');
      const fileWith = (translation: string) =>
        `{"_id":"selfservice.terms","count":\${COUNT},"versions":[{"version":"1.0","termsTranslations":{"en":${translation}}}]}`;
      const merge = (translation: string) =>
        mergeTermsAndConditionsConfig({
          reader: readerOf({
            [JSON_PATH]: fileWith(translation),
            [`${FOLDER}/1.0/en.html`]: 'x',
          }),
          state,
        });

      const merged = await merge('{"file":"1.0/en.html"}');
      const error = await merge('${REFERENCE}').catch((e) => e);

      expect(merged.idm[ID]).toMatchObject({
        count: 1,
        versions: [{ version: '1.0', termsTranslations: { en: 'x' } }],
      });
      expect(messagesOf(error)).toContain(
        'a reference is never made by a placeholder'
      );
    });

    it('reads a reference that a pull wrote for a version with a `${` in its name: the escape is text, and the file is found', async () => {
      const answered = entityWith([
        { version: 'v${x}', termsTranslations: { en: 'text of v' } },
      ]);
      answer({ data: answered });
      const { fileSet } = await pullTermsAndConditionsConfig({
        state: newState(),
      });
      expect(fileSet.files.map((file) => file.path)).toContain(
        'terms-conditions/v${x}/en.html'
      );

      const merged = await mergeTermsAndConditionsConfig({
        reader: createMemoryFileSetReader(fileSet),
        state: newState(),
      });

      expect(textsOf(merged)[0][1]).toEqual({ en: 'text of v\n' });
    });

    it('takes a text that holds a placeholder in the JSON as a text, and fills it: only a reference is kept from the fill', async () => {
      const merged = await merge(
        { [JSON_PATH]: jsonRefering({ en: 'for ${TOKEN}' }) },
        withToken()
      );

      expect(textsOf(merged)[0][1]).toEqual({ en: `for ${TOKEN}` });
    });
  });

  describe.each(['state', 'environment'] as const)(
    'a JSON that is not JSON once its placeholders are filled, with the values in the %s',
    (mode) => {
      // V8 puts a window of the text that failed into the message of its parse error, the whole text when it is short, and the text
      // is the one after the fill: a value of the state or of the process would reach the error, its causes and its stack
      let restore: () => void = () => undefined;
      afterEach(() => restore());

      it.each(textsThatFailAfterTheFill(`"_id":"${ID}",`))(
        'is refused by the merge, which names the file and shows no part of the value, for a file that is $name',
        async ({ text }) => {
          const given = newState();
          restore = holdFillValues(given, mode);

          const error = await merge({ [JSON_PATH]: text }, given).catch(
            (e) => e
          );

          expect(error).toBeInstanceOf(FrodoError);
          expect(error.message).toBe(notOneJsonValue(JSON_PATH));
          expect(everythingOf(error)).not.toContain(FILL_SECRET_START);
          expect(chainOf(error).some((e) => e instanceof SyntaxError)).toBe(
            false
          );
        }
      );
    }
  );

  describe('a text that cannot be used', () => {
    it('rejects for a file that is not there, and names the text by its version and language, not by the path', async () => {
      const error = await merge({
        [JSON_PATH]: jsonRefering({ en: { file: '1.0/en.html' } }),
      }).catch((e) => e);

      expect(error).toBeInstanceOf(FrodoError);
      expect(messagesOf(error)).toContain(
        'The file of the text "en" of the version "1.0" does not exist.'
      );
      expect(everythingOf(error)).not.toContain('1.0/en.html');
    });

    it.each([
      ['a number', 5],
      ['null', null],
      ['a list', ['x']],
      ['an object with no file', { html: 'x' }],
      ['an object whose file is not a text', { file: 5 }],
    ])('rejects for a text that is %s', async (_name, translation) => {
      await expect(
        merge({ [JSON_PATH]: jsonRefering({ en: translation }) })
      ).rejects.toBeInstanceOf(FrodoError);
    });

    it('rejects for a file that the reader cannot read, with the cause', async () => {
      const inner = readerOf({
        [JSON_PATH]: jsonRefering({ en: { file: '1.0/en.html' } }),
      });
      const reader: FileSetReader = {
        listDirectory: (path) => inner.listDirectory(path),
        async readFile(path) {
          if (path.endsWith('.html')) throw new Error('sample read failure');
          return inner.readFile(path);
        },
      };

      const error = await mergeTermsAndConditionsConfig({
        reader,
        state: newState(),
      }).catch((e) => e);

      expect(messagesOf(error)).toContain(
        'Error reading the file of the text "en" of the version "1.0"'
      );
      expect(messagesOf(error)).toContain('sample read failure');
    });

    it('rejects for a reader that gives something that is not text for a file', async () => {
      const reader: FileSetReader = {
        listDirectory: async () => undefined,
        async readFile(path) {
          return path === JSON_PATH
            ? jsonRefering({ en: { file: '1.0/en.html' } })
            : (5 as never);
        },
      };

      const error = await mergeTermsAndConditionsConfig({
        reader,
        state: newState(),
      }).catch((e) => e);

      expect(messagesOf(error)).toContain(
        'did not return text for the file of the text "en" of the version "1.0"'
      );
      expect(everythingOf(error)).not.toContain('1.0/en.html');
    });
  });

  describe('the JSON', () => {
    it.each([
      ['is not there', undefined],
      ['is not JSON', '{"_id":'],
      ['holds null', 'null'],
      ['holds a list', '[]'],
      ['holds no `_id`', '{"versions":[]}'],
      ['holds an `_id` that is empty', '{"_id":"","versions":[]}'],
      ['holds the id of another entity', '{"_id":"selfservice.other"}'],
      ['holds a path as its id', '{"_id":"../managed/alpha_user"}'],
      ['holds the id in other letters', '{"_id":"SELFSERVICE.TERMS"}'],
    ])('is refused when it %s', async (_name, text) => {
      await expect(
        merge(text === undefined ? {} : { [JSON_PATH]: text })
      ).rejects.toBeInstanceOf(FrodoError);
    });

    it('never shows the id that it holds, which can be the value of a placeholder', async () => {
      const state = newState();
      state.setEnv('TERMS_ID', 'zz-sentinel-9f3a');

      const error = await merge(
        { [JSON_PATH]: '{"_id":"${TERMS_ID}"}' },
        state
      ).catch((e) => e);

      expect(error).toBeInstanceOf(FrodoError);
      expect(everythingOf(error)).not.toContain('zz-sentinel-9f3a');
    });

    it('fails for a placeholder that has no value, and names it', async () => {
      const error = await merge({
        [JSON_PATH]: JSON.stringify({
          _id: ID,
          uiConfig: { text: '${NOT_SET}' },
        }),
      }).catch((e) => e);

      expect(messagesOf(error)).toContain('NOT_SET');
    });
  });
});

describe('pullTermsAndConditionsConfig', () => {
  it('sends the one request of `readConfigEntity`, a GET of the entity, with no body', async () => {
    const reference = answer({ data: entity() });
    await readConfigEntity({ entityId: ID, state: newState() });
    const expected = seen(reference);

    const requests = answer({ data: entity() });
    await pullTermsAndConditionsConfig({ state: newState() });

    expect(seen(requests)).toEqual(expected);
    expect(
      seen(requests).map(({ method, url, data }) => ({ method, url, data }))
    ).toEqual([{ method: 'GET', url: URL_OF_THE_TYPE, data: undefined }]);
  });

  it('gives the golden file set for what the tenant answers, and no finding', async () => {
    answer({ data: entity() });

    const result = await pullTermsAndConditionsConfig({ state: newState() });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(Object.keys(result).sort()).toEqual(['fileSet', 'findings']);
  });

  it('gives the same file set twice for the same answer', async () => {
    answer({ data: entity() });
    const first = await pullTermsAndConditionsConfig({ state: newState() });
    answer({ data: entity() });

    expect(await pullTermsAndConditionsConfig({ state: newState() })).toEqual(
      first
    );
  });

  it('gives no file and the finding for a name that cannot be a file name: a finding is returned, not thrown', async () => {
    answer({
      data: entityWith([{ version: '..', termsTranslations: { en: 'x' } }]),
    });

    const result = await pullTermsAndConditionsConfig({ state: newState() });

    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(result.findings).toEqual([
      { kind: 'refused', id: ID, message: expect.any(String) },
    ]);
  });

  it('reads the entity as it is: a value that the state holds is not put back as a placeholder in the JSON or in a text', async () => {
    const state = newState();
    state.setEnv('SAMPLE_WORD', 'Accept');
    answer({ data: entity() });

    const { fileSet } = await pullTermsAndConditionsConfig({ state });

    expect(fileSet.files.map((file) => file.content).join('')).not.toContain(
      'SAMPLE_WORD'
    );
  });

  it('rejects with the error of the read as it is, and gives no partial file set', async () => {
    answer({ status: 500, data: { code: 500, message: 'sample failure' } });

    const error = await pullTermsAndConditionsConfig({
      state: newState(),
    }).catch((e) => e);

    expect(error).toBeInstanceOf(FrodoError);
    expect(
      chainOf(error).some(
        (cause) =>
          (cause as { response?: { status?: number } }).response?.status === 500
      )
    ).toBe(true);
  });

  it('needs the scope of the IDM api: a token of another scope sends nothing, and the pull rejects', async () => {
    const tenant = axiosTenant();
    tenant.answer({ data: entity() });

    await expect(
      pullTermsAndConditionsConfig({
        state: newState({ scope: 'fr:unrelated:*' }),
      })
    ).rejects.toBeInstanceOf(FrodoError);

    expect(tenant.seen()).toEqual([]);
  });
});

describe('pushTermsAndConditionsConfig', () => {
  const golden = () => readerOf(goldenFiles());
  const sentBody = (requests: Parameters<typeof seen>[0]) =>
    JSON.parse(String(seen(requests)[0].data));

  it('sends one PUT to `config/selfservice.terms`, and gives one outcome: the id of the entity', async () => {
    const requests = answer({ data: {} });

    const outcomes = await pushTermsAndConditionsConfig({
      reader: golden(),
      state: newState(),
    });

    expect(outcomes).toEqual([{ id: ID }]);
    expect(seen(requests).map(({ method, url }) => `${method} ${url}`)).toEqual(
      [`PUT ${URL_OF_THE_TYPE}`]
    );
    expect(seen(requests)[0].url).not.toContain('?');
  });

  it('sends the entity with the text of each file as the body: the JSON of the file with its references replaced', async () => {
    const requests = answer({ data: {} });

    await pushTermsAndConditionsConfig({ reader: golden(), state: newState() });

    const body = sentBody(requests);
    expect(Object.keys(body)).toEqual([
      '_id',
      'active',
      'uiConfig',
      'versions',
    ]);
    expect(body.uiConfig.displayName).toBe(
      "We've updated our terms, ${sampleUser}"
    );
    expect(body.versions[0].termsTranslations).toEqual({
      en: '<div class="content"><p>Sample terms, version 0.1, for ${sampleUser}.</p></div>\n',
      fr: '<div class="content"><p>Conditions d’exemple, version 0.1, pour ${sampleUser}.</p></div>\n',
    });
    expect(body.versions[1].termsTranslations.en).toBe(
      '<div class="content"><p>Sample terms, version 0.0.</p></div>\n'
    );
  });

  it('sends the request that `importConfigEntities` makes after the command line has read the files', async () => {
    const state = newState();
    const root = join(GOLDEN, 'files', FOLDER);
    const read = readJsonFile({
      filePath: join(root, 'terms-conditions.json'),
      state,
    }) as {
      _id: string;
      versions: {
        version: string;
        termsTranslations: Record<string, unknown>;
      }[];
    };
    for (const version of read.versions) {
      for (const language of Object.keys(version.termsTranslations)) {
        version.termsTranslations[language] = readFileSync(
          join(root, version.version, `${language}.html`),
          'utf8'
        );
      }
    }
    const reference = answer({ data: {} });
    await importConfigEntities({
      importData: { idm: { [read._id]: read as never } },
      options: { validate: false },
      state,
    });
    const expected = seen(reference);

    const requests = answer({ data: {} });
    await pushTermsAndConditionsConfig({ reader: golden(), state: newState() });

    expect(seen(requests)).toEqual(expected);
  });

  it('fills a `${NAME}` of a text that the state holds once more, as the import of a config entity always did, and leaves any other as it is', async () => {
    const state = newState();
    state.setEnv('sampleUser', 'Ada');
    const requests = answer({ data: {} });

    await pushTermsAndConditionsConfig({ reader: golden(), state });

    expect(sentBody(requests).versions[0].termsTranslations.en).toContain(
      'for Ada.'
    );
    expect(sentBody(requests).uiConfig.displayName).toContain('Ada');
  });

  it('sends the files that the JSON refers to and no other: an other file of the folder is never read', async () => {
    const { reader, asked } = countingReader({
      ...goldenFiles(),
      [`${FOLDER}/0.2/en.html`]: 'not referred to',
    });
    answer({ data: {} });

    await pushTermsAndConditionsConfig({ reader, state: newState() });

    expect(asked.read).not.toContain(`${FOLDER}/0.2/en.html`);
    expect(asked.listed).toEqual([]);
  });

  describe('a file that cannot be used: all or nothing', () => {
    it.each([
      [
        'no versions',
        { _id: ID },
        'The terms and conditions file must hold a list of versions.',
      ],
      [
        'versions that are not a list',
        { _id: ID, versions: {} },
        'The terms and conditions file must hold a list of versions.',
      ],
      [
        'a version without translations',
        { _id: ID, versions: [{}] },
        'Version number 1 must hold an object of terms translations.',
      ],
      [
        'translations that are a list',
        { _id: ID, versions: [{ termsTranslations: [] }] },
        'Version number 1 must hold an object of terms translations.',
      ],
      [
        'a version that is not an object',
        { _id: ID, versions: [null] },
        'Version number 1 must hold an object of terms translations.',
      ],
      [
        'translations that are null',
        { _id: ID, versions: [{ termsTranslations: null }] },
        'Version number 1 must hold an object of terms translations.',
      ],
    ])(
      'refuses %s without sending a request',
      async (_name, entity, message) => {
        const requests = answer({ data: {} });

        const outcomes = await pushTermsAndConditionsConfig({
          reader: readerOf({ [JSON_PATH]: JSON.stringify(entity) }),
          state: newState(),
        });

        expect(requests).toHaveLength(0);
        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].id).toBe(JSON_PATH);
        expect(outcomes[0].error).toBeInstanceOf(FrodoError);
        expect(messagesOf(outcomes[0].error)).toContain(message);
      }
    );

    it.each([
      [
        'a text file that is not there',
        { [JSON_PATH]: jsonRefering({ en: { file: '1.0/en.html' } }) },
      ],
      [
        'a reference that leaves the folder',
        {
          [JSON_PATH]: jsonRefering({ en: { file: '../x.html' } }),
          'x.html': 'outside',
        },
      ],
      [
        'a reference to an absolute path',
        { [JSON_PATH]: jsonRefering({ en: { file: '/etc/hosts' } }) },
      ],
      ['a text that is a number', { [JSON_PATH]: jsonRefering({ en: 5 }) }],
      ['a JSON that is not there', {}],
      ['a JSON that is not JSON', { [JSON_PATH]: '{"_id":' }],
      ['a JSON of another id', { [JSON_PATH]: '{"_id":"selfservice.other"}' }],
      [
        'a JSON with an id that is a path',
        { [JSON_PATH]: '{"_id":"../managed/alpha_user"}' },
      ],
    ])(
      'sends nothing and gives one outcome with the path of the JSON, for %s',
      async (_name, files) => {
        const requests = answer({ data: {} });

        const outcomes = await pushTermsAndConditionsConfig({
          reader: readerOf(files),
          state: newState(),
        });

        expect(requests).toHaveLength(0);
        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].id).toBe(JSON_PATH);
        expect(outcomes[0].error).toBeInstanceOf(FrodoError);
      }
    );

    it('never shows the id that a file holds, or a value of the state, in the error', async () => {
      const state = newState();
      state.setEnv('TERMS_ID', 'zz-sentinel-9f3a');

      const outcomes = await pushTermsAndConditionsConfig({
        reader: readerOf({ [JSON_PATH]: '{"_id":"${TERMS_ID}"}' }),
        state,
      });

      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
      expect(everythingOf(outcomes[0].error)).not.toContain('zz-sentinel-9f3a');
    });

    it('does not read a text file for a version that follows a reference that failed', async () => {
      const { reader, asked } = countingReader({
        [JSON_PATH]: JSON.stringify({
          _id: ID,
          versions: [
            { version: '1.0', termsTranslations: { en: { file: '../x' } } },
            {
              version: '2.0',
              termsTranslations: { en: { file: '2.0/en.html' } },
            },
          ],
        }),
        [`${FOLDER}/2.0/en.html`]: 'later',
      });
      answer({ data: {} });

      await pushTermsAndConditionsConfig({ reader, state: newState() });

      expect(asked.read).toEqual([JSON_PATH]);
    });
  });

  it.each([
    ['an empty versions list', { _id: ID, versions: [] }],
    [
      'an empty translations object',
      { _id: ID, versions: [{ termsTranslations: {} }] },
    ],
  ])('allows %s', async (_name, entity) => {
    const requests = answer({ data: {} });

    const outcomes = await pushTermsAndConditionsConfig({
      reader: readerOf({ [JSON_PATH]: JSON.stringify(entity) }),
      state: newState(),
    });

    expect(outcomes).toEqual([{ id: ID }]);
    expect(sentBody(requests)).toEqual(entity);
  });

  it('is the error of the outcome of an entity that the tenant refuses, with the status in its causes', async () => {
    const requests = answer({
      status: 400,
      data: { code: 400, message: 'sample refusal' },
    });

    const outcomes = await pushTermsAndConditionsConfig({
      reader: golden(),
      state: newState(),
    });

    expect(seen(requests)).toHaveLength(1);
    expect(outcomes.map((outcome) => outcome.id)).toEqual([ID]);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(
      chainOf(outcomes[0].error).some(
        (cause) =>
          (cause as { response?: { status?: number } }).response?.status === 400
      )
    ).toBe(true);
  });

  it('takes the reader and nothing else: a callback that is handed to it is never called', async () => {
    const callback = jest.fn();
    answer({ data: {} });

    const outcomes = await pushTermsAndConditionsConfig({
      reader: golden(),
      resultCallback: callback,
      state: newState(),
    } as never);

    expect(outcomes).toEqual([{ id: ID }]);
    expect(callback).not.toHaveBeenCalled();
  });

  it('needs the scope of the IDM api: a token of another scope sends nothing, and the outcome is an error', async () => {
    const tenant = axiosTenant();
    tenant.answer({ data: {} });

    const outcomes = await pushTermsAndConditionsConfig({
      reader: golden(),
      state: newState({ scope: 'fr:unrelated:*' }),
    });

    expect(tenant.seen()).toEqual([]);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
  });
});

describe('a pull then a push', () => {
  it('gives the tenant the entity that it had: the texts with a newline at the end where they had none, and no `_rev`', async () => {
    answer({ data: entity() });
    const { fileSet } = await pullTermsAndConditionsConfig({
      state: newState(),
    });
    const requests = answer({ data: {} });

    const outcomes = await pushTermsAndConditionsConfig({
      reader: createMemoryFileSetReader(fileSet),
      state: newState(),
    });

    expect(outcomes).toEqual([{ id: ID }]);
    const sent = JSON.parse(String(seen(requests)[0].data));
    const had = entity() as Record<string, unknown> & {
      versions: { termsTranslations: Record<string, string> }[];
    };
    for (const version of had.versions) {
      for (const [language, text] of Object.entries(
        version.termsTranslations
      )) {
        version.termsTranslations[language] = text.endsWith('\n')
          ? text
          : `${text}\n`;
      }
    }
    delete had._rev;
    delete had.lastModifiedBy;
    expect(sent).toEqual(had);
  });

  describe('the texts that hold `${`, in a field of the JSON and in a text', () => {
    // the JSON is escaped by the pull and read as text by the push, a text is written and read as it is; what the tenant is sent
    // is what it had, but for a name that the state holds, which the import fills in again, as it always did
    it.each(ROUND_TRIP_TEXTS)(
      'sends the text back as it was: $name',
      async ({ text, state: values, afterImport }) => {
        const state = newState();
        for (const [name, value] of Object.entries(values ?? {})) {
          state.setEnv(name, value);
        }
        const given = {
          _id: ID,
          active: '1',
          uiConfig: { displayName: text, [`key ${text}`]: text },
          versions: [
            {
              version: '1.0',
              termsTranslations: { en: `${text}\n`, fr: text },
            },
          ],
        };
        answer({ data: JSON.parse(JSON.stringify(given)) });
        const { fileSet } = await pullTermsAndConditionsConfig({ state });
        const requests = answer({ data: {} });

        const outcomes = await pushTermsAndConditionsConfig({
          reader: createMemoryFileSetReader(fileSet),
          state,
        });

        expect(outcomes).toEqual([{ id: ID }]);
        const sent = JSON.parse(String(seen(requests)[0].data));
        const after = (value: string): string =>
          afterImport === undefined
            ? value
            : value.replaceAll(text, afterImport);
        expect(sent.uiConfig).toEqual({
          displayName: after(text),
          [`key ${after(text)}`]: after(text),
        });
        expect(sent.versions[0].termsTranslations).toEqual({
          en: `${after(text)}\n`,
          fr: `${after(text)}\n`,
        });
      }
    );
  });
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

  it('documents the refusal of malformed versions and translations in generated help', () => {
    expect(helpOf('pushTermsAndConditionsConfig')?.description).toContain(
      'A file without a list of versions, or with a version without an object of translations, is refused and nothing is sent.'
    );
  });

  it('pulls with the state of the instance: one GET, the golden file set, no findings', async () => {
    const requests = answer({ data: entity() });

    const result = await instance().idm.config.pullTermsAndConditionsConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'GET', url: URL_OF_THE_TYPE },
    ]);
  });

  it('pushes with the state of the instance: one PUT', async () => {
    const requests = answer({ data: {} });

    const outcomes = await instance().idm.config.pushTermsAndConditionsConfig(
      readerOf(goldenFiles())
    );

    expect(outcomes).toEqual([{ id: ID }]);
    expect(seen(requests).map(({ method, url }) => `${method} ${url}`)).toEqual(
      [`PUT ${URL_OF_THE_TYPE}`]
    );
  });

  it('keeps the state of each instance: two instances with two hosts send to their own', async () => {
    const requests = answer({ data: entity() });
    const first = instance();
    const second = instance('https://openam-zion.example.com/am');

    await first.idm.config.pullTermsAndConditionsConfig();
    await second.idm.config.pullTermsAndConditionsConfig();
    await first.idm.config.pushTermsAndConditionsConfig(
      readerOf(goldenFiles())
    );
    await second.idm.config.pushTermsAndConditionsConfig(
      readerOf(goldenFiles())
    );

    expect(seen(requests).map(({ method, url }) => `${method} ${url}`)).toEqual(
      [
        `GET ${URL_OF_THE_TYPE}`,
        `GET ${URL_OF_THE_TYPE.replace('openam-matrix', 'openam-zion')}`,
        `PUT ${URL_OF_THE_TYPE}`,
        `PUT ${URL_OF_THE_TYPE.replace('openam-matrix', 'openam-zion')}`,
      ]
    );
  });

  it('takes the reader and nothing else: the push has no result callback, in the code and in the generated help', () => {
    expect(instance().idm.config.pushTermsAndConditionsConfig.length).toBe(1);
    expect(
      helpOf('pushTermsAndConditionsConfig')?.params.map((p) => p.name)
    ).toEqual(['reader']);
    expect(helpOf('pushTermsAndConditionsConfig')?.signature).toBe(
      'pushTermsAndConditionsConfig(reader: FileSetReader): Promise<PushOutcome[]>'
    );
    expect(helpOf('pullTermsAndConditionsConfig')?.params).toEqual([]);
    expect(helpOf('pullTermsAndConditionsConfig')?.signature).toBe(
      'pullTermsAndConditionsConfig(): Promise<PullResult>'
    );
  });

  it('has each of the two methods once on the facade and once in the generated help', () => {
    const names = Object.keys(instance().idm.config).filter((name) =>
      /^(pull|push)TermsAndConditionsConfig$/.test(name)
    );

    expect(names.sort()).toEqual([
      'pullTermsAndConditionsConfig',
      'pushTermsAndConditionsConfig',
    ]);
    expect(
      getHelpMetadata().filter((doc) =>
        /^(pull|push)TermsAndConditionsConfig$/.test(doc.methodName)
      )
    ).toHaveLength(2);
  });

  it('has no word of the command line in its help: no option, no command', () => {
    for (const name of [
      'pullTermsAndConditionsConfig',
      'pushTermsAndConditionsConfig',
    ]) {
      const doc = JSON.stringify(helpOf(name));

      expect(doc).not.toMatch(
        /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/
      );
    }
  });

  it.each([
    'idm.config.pullTermsAndConditionsConfig',
    'idm.config.pushTermsAndConditionsConfig',
  ])('is left out of MCP for now: %s has an entry that excludes it', (id) => {
    expect(resolveCapabilityMeta(id)?.excluded).toBe(true);
  });
});

describe('the descriptor of the type', () => {
  it('names the pull and the push as they are', () => {
    expect(termsAndConditionsConfigType.pull).toBe(
      pullTermsAndConditionsConfig
    );
    expect(termsAndConditionsConfigType.push).toBe(
      pushTermsAndConditionsConfig
    );
  });

  it('says what the type is: the places in the lists of the full pull and push, and no volume', () => {
    expect(termsAndConditionsConfigType).toEqual({
      key: 'terms-and-conditions',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 280,
      importOrder: 210,
      pull: pullTermsAndConditionsConfig,
      push: pushTermsAndConditionsConfig,
    });
    expect(Object.keys(termsAndConditionsConfigType)).not.toContain('volume');
  });
});

describe('the module stays as the pattern says', () => {
  const block = (): string => {
    const text = sourceText('ops/IdmConfigOps.ts');
    const start = text.indexOf('// ── The terms and conditions ');
    const end = text.indexOf('// ── ', start + 1);
    return text.slice(start, end === -1 ? undefined : end);
  };

  it('has a block for the terms and conditions that takes no result callback, prints nothing and reads no file', () => {
    expect(block().length).toBeGreaterThan(1000);
    expect(block()).not.toMatch(
      /resultCallback|leftOutCallback|printMessage|verboseMessage|console\.|from 'fs'|from 'node:/
    );
  });
});
