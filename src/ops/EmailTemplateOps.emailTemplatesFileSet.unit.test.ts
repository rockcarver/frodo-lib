/**
 * Run tests
 *
 *        npm run test:only -- src/ops/EmailTemplateOps.emailTemplatesFileSet
 *
 * What is true of the email templates as a file set, and of nothing else:
 *
 * - The pull gives a folder for each template, `email-templates/<name>/`, with the JSON `<name>.json` (each text replaced by
 *   `{ "file": "<file name>" }`, `_rev` kept, the keys in order, every `${` escaped) and a file for each text that a person edits:
 *   the page of each language `<name>.<language>.html`, the message of each language `<name>.<language>.md`, the style sheet
 *   `<name>.css`, each as the tenant has it. It owns the folder `email-templates`. The golden folder is the files of the five
 *   templates that the reference exports of the command line hold, byte for byte.
 * - The pull sends the one request of `readEmailTemplates`, the list of the config entities whose id starts with `emailTemplate`.
 *   A template that cannot be written (pages that are not an object of texts, a style sheet that is not a text, a language or a
 *   name that is not a name of a file, a folder name that another template has) is a finding and the other templates are written;
 *   the pull then owns no folder, so that a caller that cleans owned folders cannot remove the folder of a template that it lacks
 *   (proved with a real folder and a writer that cleans). An entry of another type is a notice and does not stop the folder from
 *   being owned.
 * - The push reads the folders in the order of their names and imports each template with `importEmailTemplates`: the requests
 *   are the ones that the command line makes, one update for each template, in the order of the folders. The texts are the files
 *   that the JSON refers to, raw. An id that is not `emailTemplate/` and one name, a file that a reference names and that is not
 *   there, a reference that a placeholder made or that leaves the folder, a folder that cannot be used are the error of their own
 *   outcome with no request; a template that Cloud protects is an outcome that was skipped; a failed write keeps no request.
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
import {
  emailTemplatesConfigType,
  importEmailTemplates,
  mergeEmailTemplatesConfig,
  pullEmailTemplatesConfig,
  pushEmailTemplatesConfig,
  readEmailTemplates,
  splitEmailTemplatesConfig,
  type EmailTemplateSkeleton,
} from './EmailTemplateOps';
import { FrodoError } from './FrodoError';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/email-templates', import.meta.url)
);
const FOLDER = 'email-templates';
/** The one request of a pull: the config entities whose id starts with `emailTemplate`. */
const LIST_URL = "GET /openidm/config?_queryFilter=_id%20sw%20'emailTemplate'";
const PUT = 'PUT /openidm/config/emailTemplate';

/** The templates as the tenant answers: the entities of the golden folder, the texts inside. */
const entities = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

/** A template as the tenant has it. */
const template = (
  more: Record<string, unknown> = {}
): Record<string, unknown> => ({
  _id: 'emailTemplate/sample',
  _rev: '-1',
  defaultLocale: 'en',
  enabled: true,
  from: '',
  mimeType: 'text/html',
  subject: { en: 'A subject' },
  html: { en: '<p>Hello</p>\n', fr: '<p>Bonjour</p>\n' },
  message: { en: 'Hello\n' },
  styles: 'body{color:red}\n',
  ...more,
});

/** The text of a JSON file as a pull writes it. */
const jsonText = (value: unknown): string =>
  `${JSON.stringify(value, null, 2)}\n`;

/** The files of the sample template as a pull writes them, by path, for the name `name`. */
function filesOf(
  name: string,
  more: Record<string, unknown> = {},
  texts: { page?: string; style?: string } = {}
): Record<string, string> {
  return {
    [`${FOLDER}/${name}/${name}.json`]: jsonText({
      _id: `emailTemplate/${name}`,
      defaultLocale: 'en',
      html: { en: { file: `${name}.en.html` } },
      styles: { file: `${name}.css` },
      subject: { en: 'A subject' },
      ...more,
    }),
    [`${FOLDER}/${name}/${name}.en.html`]: texts.page ?? '<p>Hello</p>\n',
    [`${FOLDER}/${name}/${name}.css`]: texts.style ?? 'body{color:red}\n',
  };
}

/** The paths of the files of a file set, in order. */
const pathsOf = (fileSet: { files: { path: string }[] }): string[] =>
  fileSet.files.map((file) => file.path);

/** The text of the JSON of the first template of a file set. */
const jsonOf = (fileSet: { files: { path: string; content: string }[] }) =>
  fileSet.files.find((file) => file.path.endsWith('.json'))?.content ?? '';

const refused = (id: string) => ({
  kind: 'refused',
  id,
  message: expect.any(String),
});

describe('splitEmailTemplatesConfig', () => {
  it('gives the golden file set, byte for byte: the JSON, the pages, the messages and the style sheet of each template, and the folder `email-templates` owned', () => {
    const result = splitEmailTemplatesConfig(entities());

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('gives the bytes that the command line writes today: the JSON of `saveJsonToFile` with its `_rev`, and the texts of `saveTextToFile`', () => {
    const directory = mkdtempSync(join(tmpdir(), 'frodo-email-'));
    try {
      const state = routedTenant({}).state;
      const source = template({ message: { en: 'no newline at the end' } });
      const stem = join(directory, 'sample');
      saveTextToFile({
        data: (source.html as Record<string, string>).en,
        filename: `${stem}.en.html`,
        state,
      });
      saveTextToFile({
        data: (source.html as Record<string, string>).fr,
        filename: `${stem}.fr.html`,
        state,
      });
      saveTextToFile({
        data: 'no newline at the end',
        filename: `${stem}.en.md`,
        state,
      });
      saveTextToFile({
        data: source.styles as string,
        filename: `${stem}.css`,
        state,
      });
      saveJsonToFile({
        data: {
          ...source,
          html: {
            en: { file: 'sample.en.html' },
            fr: { file: 'sample.fr.html' },
          },
          message: { en: { file: 'sample.en.md' } },
          styles: { file: 'sample.css' },
        },
        filename: `${stem}.json`,
        includeMeta: false,
        keepRev: true,
        state,
      });

      const { fileSet } = splitEmailTemplatesConfig([source]);

      const written = Object.fromEntries(
        Object.entries(filesBelow(directory)).map(([name, text]) => [
          `${FOLDER}/sample/${name}`,
          text,
        ])
      );
      expect(
        Object.fromEntries(fileSet.files.map((f) => [f.path, f.content]))
      ).toEqual(written);
      expect(Object.keys(written)).toHaveLength(5);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('keeps `_rev`, writes the keys in order and escapes every `${` of the JSON, and writes the texts as they are', () => {
    const { fileSet } = splitEmailTemplatesConfig([
      template({
        subject: { en: 'costs ${X}' },
        html: { en: '<p>${object.name}</p>' },
        styles: '/* ${y} */',
      }),
    ]);

    const byPath = Object.fromEntries(
      fileSet.files.map((f) => [f.path, f.content])
    );
    const json = byPath[`${FOLDER}/sample/sample.json`];
    expect(JSON.parse(json)._rev).toBe('-1');
    expect(json).toContain('costs \\\\${X}');
    expect(json).not.toContain('<p>');
    expect(Object.keys(JSON.parse(json))).toEqual(
      [...Object.keys(JSON.parse(json))].sort()
    );
    expect(byPath[`${FOLDER}/sample/sample.en.html`]).toBe(
      '<p>${object.name}</p>\n'
    );
    expect(byPath[`${FOLDER}/sample/sample.css`]).toBe('/* ${y} */\n');
  });

  it('writes a file for each language of the pages and of the messages, named for the language, and the reference of the JSON names it', () => {
    const { fileSet, findings } = splitEmailTemplatesConfig([
      template({
        html: { en: 'a', 'fr-CA': 'b', 'a/b': 'c' },
        message: { de: 'd' },
        styles: undefined,
      }),
    ]);

    expect(findings).toEqual([]);
    // the files of a file set are in the order of their paths
    expect(pathsOf(fileSet)).toEqual([
      `${FOLDER}/sample/sample.a%2Fb.html`,
      `${FOLDER}/sample/sample.de.md`,
      `${FOLDER}/sample/sample.en.html`,
      `${FOLDER}/sample/sample.fr-CA.html`,
      `${FOLDER}/sample/sample.json`,
    ]);
    expect(JSON.parse(jsonOf(fileSet))).toEqual(
      expect.objectContaining({
        html: {
          en: { file: 'sample.en.html' },
          'fr-CA': { file: 'sample.fr-CA.html' },
          'a/b': { file: 'sample.a%2Fb.html' },
        },
        message: { de: { file: 'sample.de.md' } },
      })
    );
  });

  it('leaves what is not text to edit in the JSON: no pages, a page that is null, an empty style sheet, and writes no file for them', () => {
    const { fileSet, findings } = splitEmailTemplatesConfig([
      template({ html: null, message: {}, styles: '' }),
    ]);

    expect(findings).toEqual([]);
    expect(pathsOf(fileSet)).toEqual([`${FOLDER}/sample/sample.json`]);
    expect(JSON.parse(jsonOf(fileSet))).toEqual(
      expect.objectContaining({ html: null, message: {}, styles: '' })
    );
  });

  it('leaves a style sheet that is null in the JSON as it is, and writes no file for it, as for a template that holds none', () => {
    const { fileSet, findings } = splitEmailTemplatesConfig([
      template({ html: {}, message: {}, styles: null }),
    ]);

    expect(findings).toEqual([]);
    expect(pathsOf(fileSet)).toEqual([`${FOLDER}/sample/sample.json`]);
    expect(JSON.parse(jsonOf(fileSet))).toEqual(
      expect.objectContaining({ styles: null })
    );
  });

  it('refuses a template whose pages or messages are not an object of texts, whose style sheet is not a text, or whose language is not a name, writes the others and owns no folder', () => {
    for (const bad of [
      template({ _id: 'emailTemplate/bad', html: '<p>a text</p>' }),
      template({ _id: 'emailTemplate/bad', html: ['<p>a list</p>'] }),
      template({ _id: 'emailTemplate/bad', html: { en: 7 } }),
      template({ _id: 'emailTemplate/bad', message: { en: { file: 'x' } } }),
      template({ _id: 'emailTemplate/bad', message: 'text' }),
      template({ _id: 'emailTemplate/bad', styles: { file: 'x.css' } }),
      template({ _id: 'emailTemplate/bad', styles: 7 }),
      template({ _id: 'emailTemplate/bad', html: { '..': 'x' } }),
      template({ _id: 'emailTemplate/bad', message: { '': 'x' } }),
    ]) {
      const { fileSet, findings } = splitEmailTemplatesConfig([
        template(),
        bad,
      ]);

      expect(findings).toEqual([refused('emailTemplate/bad')]);
      expect(
        pathsOf(fileSet).every((p) => p.startsWith(`${FOLDER}/sample/`))
      ).toBe(true);
      expect(pathsOf(fileSet)).toHaveLength(5);
      expect(fileSet.ownedFolders).toEqual([]);
    }
  });

  it('refuses a template with a language named `__proto__` and writes no file for it, where the JSON could not name the page', () => {
    // JSON.parse makes `__proto__` an own key, as the answer of a tenant does
    const named = (property: 'html' | 'message') =>
      template({
        _id: 'emailTemplate/proto',
        [property]: JSON.parse('{"en":"fine","__proto__":"<p>lost</p>"}'),
      });
    for (const bad of [named('html'), named('message')]) {
      const { fileSet, findings } = splitEmailTemplatesConfig([
        template(),
        bad,
      ]);

      expect(findings).toEqual([
        {
          kind: 'refused',
          id: 'emailTemplate/proto',
          message: 'a language is named __proto__, which cannot be written',
        },
      ]);
      // not even the page of the other language is written: no file of the template is left that its JSON does not refer to
      expect(
        pathsOf(fileSet).every((p) => p.startsWith(`${FOLDER}/sample/`))
      ).toBe(true);
      expect(fileSet.ownedFolders).toEqual([]);
    }
  });

  it('says what is wrong without a value of the template in the message', () => {
    const { findings } = splitEmailTemplatesConfig([
      template({
        _id: 'emailTemplate/bad',
        html: { 'LANG-CANARY/..': 'x' },
        styles: 'STYLE-CANARY',
        message: 'MESSAGE-CANARY',
      }),
    ]);

    expect(findings).toHaveLength(1);
    expect(findings[0].message).not.toMatch(/CANARY|bad/);
  });

  it('refuses an id that is not `emailTemplate/` and one name or holds `${`, an entry that has no id, and takes an id of another type for a notice that leaves the folder owned', () => {
    const { fileSet, findings } = splitEmailTemplatesConfig([
      template(),
      template({ _id: 'emailTemplate/a/b' }),
      template({ _id: 'emailTemplate/..' }),
      template({ _id: 'emailTemplate/${X}' }),
      template({ _id: 'emailTemplate/a\u0007b' }),
      template({ _id: 'emailTemplate/' }),
      { html: { en: 'x' } },
    ]);

    expect(pathsOf(fileSet)).toHaveLength(5);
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

    const other = splitEmailTemplatesConfig([
      template(),
      { _id: 'emailTemplateX/y', subject: {} },
      { _id: 'other/z' },
    ]);
    expect(other.findings.map(({ kind }) => kind)).toEqual([
      'not-of-type',
      'not-of-type',
    ]);
    expect(other.fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('turns the name of a template into a name that a file can have: the characters of a path are `%XX`, a drive letter is kept as a name', () => {
    const { fileSet, findings } = splitEmailTemplatesConfig([
      template({ _id: 'emailTemplate/with space' }),
      template({ _id: 'emailTemplate/C:x' }),
      template({ _id: 'emailTemplate/x\u0007y' }),
    ]);

    expect(findings).toEqual([refused('emailTemplate/x\u0007y')]);
    expect(
      [...new Set(fileSet.files.map((f) => f.path.split('/')[1]))].sort()
    ).toEqual(['C%3Ax', 'with space'].sort());
  });

  it('gives the folder of two names that differ only in case to the id that sorts first, and a collision for the other', () => {
    const { fileSet, findings } = splitEmailTemplatesConfig([
      template({ _id: 'emailTemplate/node' }),
      template({ _id: 'emailTemplate/Node' }),
    ]);

    expect([
      ...new Set(fileSet.files.map((f) => f.path.split('/')[1])),
    ]).toEqual(['Node']);
    expect(findings).toEqual([
      {
        kind: 'collision',
        id: 'emailTemplate/node',
        firstId: 'emailTemplate/Node',
        message: 'another object has the same folder name',
      },
    ]);
    expect(fileSet.ownedFolders).toEqual([]);
  });

  it('names a template of 300 characters with a cut name and a checksum, the same for every file of the template, and two that start alike apart', () => {
    const long = 'n'.repeat(300);
    const { fileSet, findings } = splitEmailTemplatesConfig([
      template({ _id: `emailTemplate/${long}` }),
      template({ _id: `emailTemplate/${long}x` }),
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
      expect(names).toEqual(
        [
          `${folder}.css`,
          `${folder}.en.html`,
          `${folder}.en.md`,
          `${folder}.fr.html`,
          `${folder}.json`,
        ].sort()
      );
      for (const name of names) {
        expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
      }
    }
  });

  it('counts the longest ending in bytes: a language of five two-byte characters makes the name of the folder short enough for every file, though another language has the longer ending in characters', () => {
    const name = 'n'.repeat(240);
    const { fileSet, findings } = splitEmailTemplatesConfig([
      template({
        _id: `emailTemplate/${name}`,
        html: { ééééé: 'x', abcdefgh: 'y' },
        message: undefined,
        styles: undefined,
      }),
    ]);

    expect(findings).toEqual([]);
    const folder = fileSet.files[0].path.split('/')[1];
    // `.ééééé.html` is eleven characters and sixteen bytes, `.abcdefgh.html` is fourteen of both: counted in characters the second
    // is the longer ending and the name of 240 characters would fit (254 bytes), counted in bytes the first is, and it does not
    expect(folder).toMatch(/~[0-9a-f]{8}$/);
    for (const file of fileSet.files) {
      expect(Buffer.byteLength(file.path.split('/')[2])).toBeLessThanOrEqual(
        255
      );
    }
  });

  it('does not change what it is given', () => {
    const given = entities();
    const before = JSON.stringify(given);
    splitEmailTemplatesConfig(given);
    expect(JSON.stringify(given)).toBe(before);
  });

  it('owns the folder, empty, when the tenant has no template', () => {
    expect(splitEmailTemplatesConfig([])).toEqual({
      fileSet: { files: [], ownedFolders: [FOLDER] },
      findings: [],
    });
  });
});

describe('pullEmailTemplatesConfig', () => {
  it('sends the one request of `readEmailTemplates`, the list of the config entities, and nothing else', async () => {
    const reference = routedTenant({ [LIST_URL]: { data: { result: [] } } });
    await readEmailTemplates({ state: reference.state });
    const tenant = routedTenant({
      [LIST_URL]: { data: { result: entities() } },
    });

    await pullEmailTemplatesConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([LIST_URL]);
    expect(tenant.seen()).toEqual(reference.seen());
  });

  it('gives the golden file set for what the tenant answers, and no finding', async () => {
    const tenant = routedTenant({
      [LIST_URL]: { data: { result: entities() } },
    });

    const result = await pullEmailTemplatesConfig({ state: tenant.state });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('rejects with the error of the read, and gives no partial file set', async () => {
    const tenant = routedTenant({
      [LIST_URL]: { status: 500, data: { message: 'boom' } },
    });

    await expect(
      pullEmailTemplatesConfig({ state: tenant.state })
    ).rejects.toThrow('Error reading email templates');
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

      const rejection = await pullEmailTemplatesConfig({
        state: tenant.state,
      }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(rejection).toBeInstanceOf(FrodoError);
      expect((rejection as FrodoError).message).toBe(
        'Error reading the email-templates: the answer of the tenant holds no list'
      );
    }
  );
});

describe('the ownership of the folder', () => {
  it('lets a writer that cleans owned folders remove the folder of a template that the tenant no longer has, and keeps the folder of a template that the pull could not write', () => {
    const root = mkdtempSync(join(tmpdir(), 'frodo-email-'));
    try {
      writeFileSet(
        root,
        splitEmailTemplatesConfig([
          template(),
          template({ _id: 'emailTemplate/old' }),
        ]).fileSet
      );
      expect(existsSync(join(root, FOLDER, 'old', 'old.json'))).toBe(true);

      // the tenant no longer has `old`: its folder goes
      writeFileSet(root, splitEmailTemplatesConfig([template()]).fileSet);
      expect(existsSync(join(root, FOLDER, 'old'))).toBe(false);
      expect(existsSync(join(root, FOLDER, 'sample', 'sample.json'))).toBe(
        true
      );

      // the tenant has `sample` with pages that cannot be written: the folder that is there stays, whole
      const before = filesBelow(join(root, FOLDER, 'sample'));
      const result = splitEmailTemplatesConfig([
        template({ html: 'a text' }),
        template({ _id: 'emailTemplate/new' }),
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

describe('mergeEmailTemplatesConfig', () => {
  const state = () => routedTenant({}).state;

  it('reads the folders in the order of their names, with the texts in the place of their references, as the files hold them', async () => {
    const reads = await mergeEmailTemplatesConfig({
      reader: readerOf({
        ...filesOf('zed', {}, { page: '<p>z</p>\n' }),
        ...filesOf('abc', {}, { page: '<p>${NOT_FILLED}</p>\n' }),
        [`${FOLDER}/loose.txt`]: 'not a folder',
      }),
      state: state(),
    });

    expect(reads.map((read) => read.id)).toEqual([
      'emailTemplate/abc',
      'emailTemplate/zed',
    ]);
    expect(reads[0].object?.html).toEqual({ en: '<p>${NOT_FILLED}</p>\n' });
    expect(reads[0].object?.styles).toBe('body{color:red}\n');
    expect(reads[1].object?.html).toEqual({ en: '<p>z</p>\n' });
  });

  it('fills the placeholders of the JSON with the values of the state, and leaves the texts of the files as they are', async () => {
    const s = state();
    s.setEnv('SUBJECT', 'filled');
    const reads = await mergeEmailTemplatesConfig({
      reader: readerOf(
        filesOf(
          'abc',
          { subject: { en: '${SUBJECT} and \\${KEPT}' } },
          { page: '<p>${SUBJECT}</p>\n' }
        )
      ),
      state: s,
    });

    expect(reads[0].error).toBeUndefined();
    expect(reads[0].object?.subject).toEqual({
      en: 'filled and ${KEPT}',
    });
    expect(reads[0].object?.html).toEqual({ en: '<p>${SUBJECT}</p>\n' });
  });

  it('fails a folder whose JSON names a page or a message of a language `__proto__`, and reads no file for it', async () => {
    const asked: string[] = [];
    const inner = readerOf({
      [`${FOLDER}/abc/abc.json`]: `{"_id":"emailTemplate/abc","html":{"en":{"file":"abc.en.html"},"__proto__":{"file":"abc.__proto__.html"}}}\n`,
      [`${FOLDER}/abc/abc.en.html`]: '<p>x</p>\n',
      [`${FOLDER}/abc/abc.__proto__.html`]: '<p>y</p>\n',
    });

    const reads = await mergeEmailTemplatesConfig({
      reader: {
        listDirectory: (path) => inner.listDirectory(path),
        readFile: (path) => {
          asked.push(path);
          return inner.readFile(path);
        },
      },
      state: state(),
    });

    expect(reads[0].object).toBeUndefined();
    expect(everythingOf(reads[0].error)).toContain(
      'a language is named __proto__, which cannot be written'
    );
    expect(asked).toEqual([`${FOLDER}/abc/abc.json`]);
  });

  it('sends a page or a style sheet that is a text as it is, as the command line did', async () => {
    const reads = await mergeEmailTemplatesConfig({
      reader: readerOf({
        [`${FOLDER}/abc/abc.json`]: jsonText({
          _id: 'emailTemplate/abc',
          html: '<p>inline</p>',
          message: null,
          styles: 'a{}',
        }),
      }),
      state: state(),
    });

    expect(reads[0].error).toBeUndefined();
    expect(reads[0].object).toEqual({
      _id: 'emailTemplate/abc',
      html: '<p>inline</p>',
      message: null,
      styles: 'a{}',
    });
  });

  it('fails the folder with a reference that is not one that a pull wrote, and names no reference', async () => {
    const reads = await mergeEmailTemplatesConfig({
      reader: readerOf({
        ...filesOf('up', { html: { en: { file: '../other/x.html' } } }),
        [`${FOLDER}/other/x.html`]: 'other',
        ...filesOf('drive', { html: { en: { file: 'C:x.html' } } }),
        ...filesOf('number', { html: { en: { file: 7 } } }),
        ...filesOf('plain', { html: { en: { note: 'no file' } } }),
        ...filesOf('list', { html: [{ file: 'x' }] }),
        ...filesOf('style', { styles: { file: 7 } }),
        ...filesOf('gone', { html: { en: { file: 'gone.html' } } }),
        ...filesOf('placeholder', {
          html: { en: { file: '${PLACE}.html' } },
        }),
      }),
      state: (() => {
        const s = state();
        s.setEnv('PLACE', 'placeholder.en');
        return s;
      })(),
    });

    expect(reads.map(({ id, error }) => [id, error !== undefined])).toEqual(
      [
        ['drive', true],
        ['gone', true],
        ['list', true],
        ['number', true],
        ['other', true],
        ['placeholder', true],
        ['plain', true],
        ['style', true],
        ['up', true],
      ].map(([name, failed]) => [`${FOLDER}/${name}/${name}.json`, failed])
    );
    const messages = Object.fromEntries(
      reads.map(({ id, error }) => [id.split('/')[1], everythingOf(error)])
    );
    expect(messages.up).toContain('is not inside the folder of the object');
    expect(messages.placeholder).toContain('holds a placeholder');
    expect(messages.gone).toContain('does not exist');
    for (const name of ['number', 'plain']) {
      expect(messages[name]).toContain(
        'does not refer to a file by a name that is a text'
      );
    }
    expect(messages.list).toContain('are a list');
    expect(messages.style).toContain(
      'the style sheet does not refer to a file by a name that is a text'
    );
    for (const message of Object.values(messages)) {
      expect(message).not.toMatch(/other\/x|C:x|gone\.html|PLACE/);
    }
  });
});

describe('pushEmailTemplatesConfig', () => {
  const routes = { 'PUT *': { data: {} } };
  const bodyOf = (request: { body: unknown }) =>
    request.body as Record<string, unknown>;

  it('sends the update request of each template of the golden folder, in the order of the folders, with the texts in the body: the requests of `importEmailTemplates` for all of them', async () => {
    const reference = routedTenant(routes);
    await importEmailTemplates({
      importData: {
        emailTemplate: Object.fromEntries(
          entities().map((entry) => [
            (entry._id as string).slice('emailTemplate/'.length),
            entry as EmailTemplateSkeleton,
          ])
        ),
      },
      state: reference.state,
    });
    const expected = reference.requests();
    const tenant = routedTenant(routes);

    const outcomes = await pushEmailTemplatesConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(outcomes).toEqual(entities().map(({ _id }) => ({ id: _id })));
    expect(tenant.seen()).toEqual(
      entities().map(({ _id }) => `${PUT}/${(_id as string).split('/')[1]}`)
    );
    expect(tenant.requests()).toEqual(expected);
    expect(tenant.requests().map(bodyOf)).toEqual(entities());
  });

  it('sends the files as the body and no reference', async () => {
    const tenant = routedTenant(routes);

    await pushEmailTemplatesConfig({
      reader: readerOf(
        filesOf('abc', {}, { page: '<p>${NOT_FILLED}</p>\n', style: 'b{}\n' })
      ),
      state: tenant.state,
    });

    expect(bodyOf(tenant.requests()[0])).toEqual({
      _id: 'emailTemplate/abc',
      defaultLocale: 'en',
      html: { en: '<p>${NOT_FILLED}</p>\n' },
      styles: 'b{}\n',
      subject: { en: 'A subject' },
    });
  });

  it('gives one outcome for each folder; a folder that cannot be used sends no request, and the others are pushed', async () => {
    const tenant = routedTenant(routes);

    const outcomes = await pushEmailTemplatesConfig({
      reader: readerOf({
        ...filesOf('abc'),
        ...filesOf('other', { _id: 'managed' }),
        ...filesOf('slash', { _id: 'emailTemplate/a/b' }),
        ...filesOf('placeholder', { _id: 'emailTemplate/${X}' }),
        ...filesOf('typed', { _id: 7 }),
        [`${FOLDER}/nofile/nofile.json`]: jsonText({
          _id: 'emailTemplate/nofile',
          html: { en: { file: 'nofile.en.html' } },
        }),
        [`${FOLDER}/twin/twin.json`]: jsonText({ _id: 'emailTemplate/abc' }),
        [`${FOLDER}/empty/empty.css`]: 'a{}',
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error === undefined])).toEqual([
      ['emailTemplate/abc', true],
      [`${FOLDER}/empty/empty.json`, false],
      [`${FOLDER}/nofile/nofile.json`, false],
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

  it('is the error of the outcome of a template that the tenant refuses, with the status in its causes, and goes on with the others', async () => {
    const tenant = routedTenant({
      [`${PUT}/abc`]: { status: 500, data: { message: 'broken' } },
      'PUT *': { data: {} },
    });

    const outcomes = await pushEmailTemplatesConfig({
      reader: readerOf({ ...filesOf('abc'), ...filesOf('zed') }),
      state: tenant.state,
    });

    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[0].error)).toContain('500');
    expect(outcomes[1]).toEqual({ id: 'emailTemplate/zed' });
  });

  it('gives a template that Cloud protects the outcome `skipped`, and no error, and a template that it does not protect that answers the same way an error', async () => {
    const forbidden = {
      status: 403,
      data: { code: 403, message: 'forbidden' },
    };
    const tenant = routedTenant({
      [`${PUT}/frOnboarding`]: forbidden,
      [`${PUT}/other`]: forbidden,
      'PUT *': { data: {} },
    });

    const outcomes = await pushEmailTemplatesConfig({
      reader: readerOf({
        ...filesOf('frOnboarding'),
        ...filesOf('other'),
        ...filesOf('zed'),
      }),
      state: tenant.state,
    });

    expect(outcomes[0]).toEqual({
      id: 'emailTemplate/frOnboarding',
      skipped: expect.any(String),
    });
    expect(outcomes[0].skipped).not.toMatch(/frOnboarding/);
    expect(outcomes[1].error).toBeInstanceOf(FrodoError);
    expect(outcomes[1].skipped).toBeUndefined();
    expect(outcomes[2]).toEqual({ id: 'emailTemplate/zed' });
  });

  it('names a template that Cloud protects by the text of its file when its `_id` holds a placeholder, and never by the value that the state holds for the name', async () => {
    const forbidden = {
      status: 403,
      data: { code: 403, message: 'forbidden' },
    };
    const tenant = routedTenant({
      [`${PUT}/frOnboarding`]: forbidden,
      'PUT *': { data: {} },
    });
    tenant.state.setEnv('PROTECTED', 'frOnboarding');

    const outcomes = await pushEmailTemplatesConfig({
      reader: readerOf({
        ...filesOf('first', { _id: 'emailTemplate/${PROTECTED}' }),
        ...filesOf('zed'),
      }),
      state: tenant.state,
    });

    // the write went to the id that the state filled in
    expect(tenant.seen()).toEqual([`${PUT}/frOnboarding`, `${PUT}/zed`]);
    expect(outcomes[0]).toEqual({
      id: 'emailTemplate/${PROTECTED}',
      skipped: expect.any(String),
    });
    expect(outcomes[0].skipped).not.toMatch(/frOnboarding/);
    expect(outcomes[1]).toEqual({ id: 'emailTemplate/zed' });
  });

  it('does not skip the same template on a deployment that is not Cloud: its refusal is an error', async () => {
    const tenant = routedTenant(
      {
        [`${PUT}/frOnboarding`]: { status: 403, data: { code: 403 } },
      },
      { deployment: 'forgeops' }
    );

    const outcomes = await pushEmailTemplatesConfig({
      reader: readerOf(filesOf('frOnboarding')),
      state: tenant.state,
    });

    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(outcomes[0].skipped).toBeUndefined();
  });

  it('gives nothing for a file set that has no folder of email templates, and sends nothing', async () => {
    const tenant = routedTenant(routes);

    expect(
      await pushEmailTemplatesConfig({
        reader: readerOf({}),
        state: tenant.state,
      })
    ).toEqual([]);
    expect(tenant.seen()).toEqual([]);
  });

  it('rejects when the reader cannot list the folder', async () => {
    const tenant = routedTenant(routes);

    await expect(
      pushEmailTemplatesConfig({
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
    'gives the tenant the template that it had, with $name in a value and in a page',
    async ({ text, state: values }) => {
      const page = `<p>${text}</p>\n`;
      const pulled = splitEmailTemplatesConfig([
        template({
          subject: { en: text },
          html: { en: page },
          message: undefined,
          styles: undefined,
        }),
      ]);
      const tenant = routedTenant({ 'PUT *': { data: {} } });
      for (const [name, value] of Object.entries(values ?? {})) {
        tenant.state.setEnv(name, value);
      }

      await pushEmailTemplatesConfig({
        reader: readerOf(
          Object.fromEntries(
            pulled.fileSet.files.map((f) => [f.path, f.content])
          )
        ),
        state: tenant.state,
      });

      const body = tenant.requests()[0].body as Record<string, any>;
      // an import fills no placeholder again, whatever the state holds
      expect(body.subject.en).toBe(text);
      // the page is read as it is: nothing is filled in it
      expect(body.html.en).toBe(page);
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

    const result = await library.email.template.pullEmailTemplatesConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(tenant.seen()).toEqual([LIST_URL]);
  });

  it('pushes with the state of the instance: the update request of each template', async () => {
    const { library, tenant } = instance();

    const outcomes = await library.email.template.pushEmailTemplatesConfig(
      readerOf(goldenFiles())
    );

    expect(outcomes.map(({ error }) => error)).toEqual(
      entities().map(() => undefined)
    );
    expect(tenant.seen()).toHaveLength(entities().length);
    expect(tenant.seen().every((line) => line.startsWith(`${PUT}/`))).toBe(
      true
    );
  });

  it('takes the reader and a selection for the push, which has no result callback, and the names of the templates for the pull: in the code and in the generated help', () => {
    expect(
      instance().library.email.template.pushEmailTemplatesConfig.length
    ).toBe(2);
    expect(
      helpOf('pushEmailTemplatesConfig')?.params.map((p) => p.name)
    ).toEqual(['reader', 'select']);
    expect(helpOf('pushEmailTemplatesConfig')?.signature).toBe(
      'pushEmailTemplatesConfig( reader: FileSetReader, select?: ObjectSelector ): Promise<PushOutcome[]>'
    );
    // the pull takes the names of the templates to read and nothing else (see `EmailTemplateOps.emailTemplatesSelect`)
    expect(
      helpOf('pullEmailTemplatesConfig')?.params.map((p) => p.name)
    ).toEqual(['select']);
    expect(helpOf('pullEmailTemplatesConfig')?.signature).toBe(
      'pullEmailTemplatesConfig(select?: string[]): Promise<PullResult>'
    );
  });

  it('has each of the two methods once on the facade and once in the generated help, and no word of the command line in its help', () => {
    const names = Object.keys(instance().library.email.template).filter(
      (name) => /^(pull|push)EmailTemplatesConfig$/.test(name)
    );

    expect(names.sort()).toEqual([
      'pullEmailTemplatesConfig',
      'pushEmailTemplatesConfig',
    ]);
    expect(
      getHelpMetadata().filter((doc) =>
        /^(pull|push)EmailTemplatesConfig$/.test(doc.methodName)
      )
    ).toHaveLength(2);
    for (const name of [
      'pullEmailTemplatesConfig',
      'pushEmailTemplatesConfig',
    ]) {
      expect(JSON.stringify(helpOf(name))).not.toMatch(
        /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/
      );
    }
  });

  it.each([
    'email.template.pullEmailTemplatesConfig',
    'email.template.pushEmailTemplatesConfig',
  ])('is left out of MCP for now: %s has an entry that excludes it', (id) => {
    expect(resolveCapabilityMeta(id)?.excluded).toBe(true);
  });
});

describe('the descriptor of the type', () => {
  it('says what the type is: the places in the lists of the full pull and push, Cloud and ForgeOps, and no volume', () => {
    expect(emailTemplatesConfigType).toEqual({
      key: 'email-templates',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 100,
      importOrder: 110,
      pull: pullEmailTemplatesConfig,
      push: pushEmailTemplatesConfig,
      secrets: 'pending',
    });
    expect(Object.keys(emailTemplatesConfigType)).not.toContain('volume');
  });
});
