/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ScriptOps.scriptsFileSet
 *
 * The scripts as a file set (`pullScriptsConfig`, `pushScriptsConfig`, `splitScriptsConfig` and `mergeScriptsConfig` in
 * `src/ops/ScriptOps.ts`): the descriptor, the golden folder, the bytes that the command line wrote for the same scripts (the
 * oracle: the writers of `ExportImportUtils.ts` called as the command line called them), the requests of a pull and a push
 * (the list of realms, one list of scripts for each realm, one read and one `PUT` for each script), what a push refuses,
 * and what it does with a script that names an ESV.
 *
 * Hermetic: made-up scripts of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no
 * recording.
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
  type RoutedTenant,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  esvListRoutes,
  everythingOf,
  newState,
  readerOf,
  restoreAdapter,
  SCOPE_WITH_ESV_READ,
} from '../test/utils/FileSetTestKit';
import { decode, encode } from '../utils/Base64Utils';
import { saveJsonToFile, saveTextToFile } from '../utils/ExportImportUtils';
import { encodedName, nameInFolder } from '../utils/FileSetPathUtils';
import { FrodoError } from './FrodoError';
import { type ListRead } from './internal/FileSetEngine';
import {
  mergeScriptsConfig,
  pullScriptsConfig,
  pushScriptsConfig,
  scriptsConfigType,
  splitScriptsConfig,
} from './ScriptOps';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'scripts'
);
const ENTITIES: Record<string, Record<string, unknown>[]> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);
const ALPHA = ENTITIES.alpha;
const GROOVY_ID = 'a1000000-0000-4000-8000-000000000006';

const LIST = (realm: string) =>
  `GET ${amRealm(realm)}/scripts?_queryFilter=true`;
const READ = (realm: string, id: string) =>
  `GET ${amRealm(realm)}/scripts/${id}`;
const PUT = (realm: string, id: string) =>
  `PUT ${amRealm(realm)}/scripts/${id}`;
const FOLDER = (realm: string) => `realms/${realm}/scripts`;
const CONFIG = (realm: string, id: string) =>
  `${FOLDER(realm)}/scripts-config/${id}.json`;

/** The files of a script as a pull writes them: its JSON, and the text of its script. */
function scriptFiles(
  realm: string,
  id: string,
  {
    name = 'Sample',
    context = 'AUTHENTICATION_SERVER_SIDE',
    text = 'outcome = "true";\n',
    more = {},
  }: {
    name?: unknown;
    context?: string;
    text?: string;
    more?: Record<string, unknown>;
  } = {}
): Record<string, string> {
  const reference = `scripts-content/${context}/${String(name)}.js`;
  return {
    [CONFIG(realm, id)]: `${JSON.stringify(
      {
        _id: id,
        name,
        description: '',
        default: false,
        language: 'JAVASCRIPT',
        context,
        script: { file: reference },
        ...more,
      },
      null,
      2
    )}\n`,
    [`${FOLDER(realm)}/${reference}`]: text,
  };
}

/** The scripts of the golden folder as the tenant answers them for each realm. */
const goldenRoutes = () => ({
  [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
  [LIST('alpha')]: listAnswer(...ENTITIES.alpha),
  [LIST('bravo')]: listAnswer(...ENTITIES.bravo),
});

/** The files of the golden folder, as a reader has them: what a pull gives for the golden scripts. */
const goldenFiles = (): Record<string, string> =>
  Object.fromEntries(
    splitScriptsConfig({ scripts: ENTITIES }).fileSet.files.map((file) => [
      file.path,
      file.content,
    ])
  );

/**
 * A tenant that writes scripts: it answers a read of a script with what it holds (a script that it does not hold is not found), and
 * every write with the body that it got.
 * @param {Record<string, unknown>} held what the tenant holds, by the path of the read of the script
 * @param {Record<string, unknown>} more more routes
 * @param {{ scope?: string }} options the scope of the token
 * @returns {RoutedTenant} the tenant
 */
function writingTenant(
  held: Record<string, unknown> = {},
  more: Record<string, never> = {},
  options: { scope?: string } = {}
): RoutedTenant {
  const reads = Object.fromEntries(
    Object.entries(held).map(([key, value]) => [`GET ${key}`, { data: value }])
  );
  return routedTenant(
    {
      ...esvListRoutes([]),
      'GET *': { status: 404, data: { code: 404, message: 'Not Found' } },
      'PUT *': ({ body }) => ({ data: body as never }),
      ...reads,
      ...more,
    },
    { scope: options.scope ?? SCOPE_WITH_ESV_READ }
  );
}

/** The requests that asked for the ESVs. */
const esvReads = (tenant: RoutedTenant) =>
  tenant.requests().filter(({ path }) => path.startsWith('/environment/'));

/** The bodies of the requests that wrote a script. */
const putBodies = (tenant: RoutedTenant) =>
  tenant
    .requests()
    .filter(({ method }) => method === 'PUT')
    .map(({ body }) => body as Record<string, unknown>);

/** The error of the guard that checks a script for the ESVs that it names, in the error of an outcome. */
const codeOf = (error: unknown): string | undefined => {
  const seen: unknown[] = [error];
  for (let i = 0; i < seen.length; i += 1) {
    const current = seen[i] as FrodoError | undefined;
    if (current?.code) return current.code;
    seen.push(...(current?.originalErrors ?? []));
  }
  return undefined;
};

describe('the descriptor', () => {
  it('lists the scripts with the fields that their owner gave them: every deployment, a realm each, static, the 23rd of the pull and the 25th of the static list', () => {
    expect(scriptsConfigType).toEqual({
      key: 'scripts',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 230,
      importOrder: 250,
      volume: 'bounded',
      pull: pullScriptsConfig,
      push: pushScriptsConfig,
      secrets: 'replace',
    });
  });
});

describe('the split', () => {
  it('gives the golden folder byte for byte: the configuration of each script, of any language, with a reference in the place of its text, the text as the tenant holds it, `_rev` gone, the modified properties kept, `${` escaped in the JSON only', () => {
    const result = splitScriptsConfig({ scripts: ENTITIES });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
  });

  it('keeps the tab, the CRLF and the template literal of a text, and adds a newline to a text that has none', () => {
    const { files } = splitScriptsConfig({ scripts: ENTITIES }).fileSet;
    const textOf = (path: string) =>
      files.find((file) => file.path.endsWith(path))?.content;

    expect(textOf('Zion Decision.js')).toContain('\toutcome = "true";\n');
    expect(textOf('CRLF Handler.js')).toBe('var a = 1;\r\nvar b = 2;\n');
    expect(textOf('Template Literal.js')).toContain('`Hello ${user}`');
    expect(textOf('Zion%3A Login.js')).toBe(
      '// key: &{esv.zion.key}\nvar x = 1;\n'
    );
  });

  it('leaves `_rev` out and keeps the modified properties, and escapes the `${` of the JSON but not of the text', () => {
    const { files } = splitScriptsConfig({ scripts: ENTITIES }).fileSet;
    const json = files.find(
      (file) => file.path === CONFIG('alpha', ALPHA[0]._id as string)
    )?.content as string;

    expect(json).not.toContain('_rev');
    expect(json).toContain('"lastModifiedBy"');
    expect(json).toContain('"createdBy"');
    expect(json).toContain('Decides for \\\\${REALM}');
    const text = files.find((file) => file.path.endsWith('Template Literal.js'))
      ?.content as string;
    expect(text).not.toContain('\\${');
  });

  it('gives a Groovy script its two files and no finding: the text is in a `.groovy` file, every other text in a `.js` file, and the language stays in the configuration', () => {
    const result = splitScriptsConfig({ scripts: ENTITIES });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files).toHaveLength(2 * 6 + 2 * 2);
    expect(
      result.fileSet.files
        .filter(
          (file) =>
            file.path.includes(GROOVY_ID) || file.path.includes('Matrix Groovy')
        )
        .map((file) => file.path)
    ).toEqual([
      CONFIG('alpha', GROOVY_ID),
      `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.groovy`,
    ]);
    const endings = result.fileSet.files
      .filter((file) => !file.path.endsWith('.json'))
      .map((file) => file.path.slice(file.path.lastIndexOf('.')));
    expect(endings.filter((ending) => ending === '.groovy')).toHaveLength(1);
    expect(endings.filter((ending) => ending === '.js')).toHaveLength(7);
    const config = result.fileSet.files.find(
      (file) => file.path === CONFIG('alpha', GROOVY_ID)
    );
    expect(JSON.parse(config?.content as string)).toMatchObject({
      language: 'GROOVY',
      script: {
        file: 'scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.groovy',
      },
    });
  });

  it('owns the folders of the configuration and of the texts of every realm that was split, also when the realm has no script', () => {
    const result = splitScriptsConfig({ scripts: { alpha: [], bravo: [] } });

    expect(result.fileSet.files).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([
      `${FOLDER('alpha')}/scripts-config`,
      `${FOLDER('alpha')}/scripts-content`,
      `${FOLDER('bravo')}/scripts-config`,
      `${FOLDER('bravo')}/scripts-content`,
    ]);
  });

  it('writes the root realm in the folder `root`', () => {
    const result = splitScriptsConfig({
      scripts: { '/': [ENTITIES.bravo[0]] },
    });

    expect(result.fileSet.files.map((file) => file.path)).toEqual([
      'realms/root/scripts/scripts-config/b2000000-0000-4000-8000-000000000001.json',
      'realms/root/scripts/scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Default.js',
    ]);
  });

  it('joins a text that is a list of lines with a newline', () => {
    const [lines] = splitScriptsConfig({
      scripts: {
        alpha: [{ ...ALPHA[0], script: ['var a = 1;', 'var b = 2;'] }],
      },
    }).fileSet.files.slice(-1);

    expect(lines.content).toBe('var a = 1;\nvar b = 2;\n');
  });

  it('keeps the newlines at the end of a text as the tenant has them: none gets one, one or more are not cut', () => {
    const textOf = (name: string, text: string) => ({
      ...ALPHA[1],
      _id: `id-${name}`,
      name,
      script: encode(text),
    });

    const { files } = splitScriptsConfig({
      scripts: {
        alpha: [
          textOf('None', 'a;'),
          textOf('Two', 'a;\n\n'),
          textOf('Three', 'a;\n\n\n'),
          textOf('Crlf', 'a;\r\n\r\n'),
        ],
      },
    }).fileSet;

    const contentOf = (name: string) =>
      files.find((file) => file.path.endsWith(`/${name}.js`))?.content;
    expect(contentOf('None')).toBe('a;\n');
    expect(contentOf('Two')).toBe('a;\n\n');
    expect(contentOf('Three')).toBe('a;\n\n\n');
    expect(contentOf('Crlf')).toBe('a;\r\n\r\n');
  });

  it('refuses a script whose text is not a text, whose name or context is not a name that a file can have, or whose id is not one name or holds `${`, with a finding that holds neither the id nor the name', () => {
    const base = ALPHA[0];
    const result = splitScriptsConfig({
      scripts: {
        alpha: [
          { ...base, _id: 'a-text', script: 5 },
          { ...base, _id: 'a-dots', name: '..' },
          { ...base, _id: 'a-empty', name: '' },
          { ...base, _id: 'a-device', name: 'CON' },
          { ...base, _id: 'a-name', name: 7 },
          { ...base, _id: 'a-context', context: '..' },
          { ...base, _id: '../x' },
          { ...base, _id: '${NAME}' },
          { ...base, _id: undefined },
        ],
      },
    });

    expect(result.fileSet.files).toEqual([]);
    // an entry that has no id cannot be named: it is unreadable, and the others are refused
    expect(result.findings.map(({ kind }) => kind).sort()).toEqual([
      ...Array(8).fill('refused'),
      'unreadable',
    ]);
    for (const { message } of result.findings) {
      expect(message).not.toContain('Zion Decision');
      expect(message).not.toContain('a-name');
    }
  });

  it('reports two scripts whose text files are one file on a file system that ignores case as a collision: the id that sorts first keeps the files, and the later script has no file at all', () => {
    const result = splitScriptsConfig({
      scripts: {
        alpha: [
          { ...ALPHA[1], _id: 'id-2', name: 'same' },
          { ...ALPHA[1], _id: 'id-1', name: 'Same' },
        ],
      },
    });

    expect(
      result.findings.map(({ kind, id, firstId }) => [kind, id, firstId])
    ).toEqual([['collision', 'alpha/id-2', 'alpha/id-1']]);
    expect(result.fileSet.files.map((file) => file.path)).toEqual([
      CONFIG('alpha', 'id-1'),
      `${FOLDER('alpha')}/scripts-content/OAUTH2_ACCESS_TOKEN_MODIFICATION/Same.js`,
    ]);
  });

  it('reports two scripts whose names differ only in the Unicode form as a collision, as it does for case: the later one has no file at all', () => {
    const composed = 'Caf\u00e9';
    const decomposed = 'Cafe\u0301';
    expect(composed).not.toBe(decomposed);

    const result = splitScriptsConfig({
      scripts: {
        alpha: [
          { ...ALPHA[1], _id: 'id-2', name: decomposed },
          { ...ALPHA[1], _id: 'id-1', name: composed },
        ],
      },
    });

    expect(
      result.findings.map(({ kind, id, firstId }) => [kind, id, firstId])
    ).toEqual([['collision', 'alpha/id-2', 'alpha/id-1']]);
    expect(result.fileSet.files).toHaveLength(2);
    expect(
      result.fileSet.files.some((file) => file.path.includes('id-2'))
    ).toBe(false);
  });

  it('keeps the text files of two scripts of one name apart when their contexts differ', () => {
    const result = splitScriptsConfig({
      scripts: {
        alpha: [
          { ...ALPHA[1], _id: 'id-1', name: 'Same' },
          { ...ALPHA[2], _id: 'id-2', name: 'Same' },
        ],
      },
    });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files).toHaveLength(4);
  });

  it('refuses two scripts of one name and one context even when the spelling is the same, and names the first', () => {
    const result = splitScriptsConfig({
      scripts: {
        alpha: [
          { ...ALPHA[1], _id: 'id-1', name: 'Same' },
          { ...ALPHA[1], _id: 'id-2', name: 'Same' },
        ],
      },
    });

    expect(
      result.findings.map(({ kind, id, firstId }) => [kind, id, firstId])
    ).toEqual([['collision', 'alpha/id-2', 'alpha/id-1']]);
  });

  it('cuts the name of a long script and ends it with a checksum of the whole name, and keeps the name in the file', () => {
    const name = `n${'ame'.repeat(120)}`;

    const result = splitScriptsConfig({
      scripts: { alpha: [{ ...ALPHA[1], name }] },
    });

    expect(result.findings).toEqual([]);
    const text = result.fileSet.files.find((file) => file.path.endsWith('.js'));
    expect(text?.path).toMatch(/\/[^/]{1,255}~[0-9a-f]{8}\.js$/);
    const config = result.fileSet.files.find((file) =>
      file.path.endsWith('.json')
    );
    expect(JSON.parse(config?.content as string).name).toBe(name);
  });

  it('gives a collision for a realm whose folder is the folder of an earlier realm, and changes nothing that it was given', () => {
    const given = JSON.parse(JSON.stringify(ENTITIES));
    const result = splitScriptsConfig({
      scripts: { ...given, Alpha: [] },
    });

    expect(result.findings.map(({ kind, id }) => [kind, id])).toContainEqual([
      'collision',
      'Alpha',
    ]);
    expect(given).toEqual(ENTITIES);
  });
});

describe('against the files that the command line writes', () => {
  /**
   * The path of the text of a script, as the command line named it (`.js`), and `.groovy` for a script whose language is `GROOVY`:
   * the rule is written out here, independently of the code under test, and the name is budgeted for the ending it gets.
   */
  const referenceOf = (script: Record<string, unknown>) => {
    const ending = script.language === 'GROOVY' ? '.groovy' : '.js';
    return `scripts-content/${nameInFolder(script.context as string)}/${encodedName(script.name as string, ending)}${ending}`;
  };

  it('gives the bytes of `saveJsonToFile` and `saveTextToFile` for each script of the golden entities, whatever its language, except that the `${` of the JSON is escaped and a Groovy text is in a `.groovy` file', () => {
    let compared = 0;
    for (const [realm, scripts] of Object.entries(ENTITIES)) {
      for (const script of scripts) {
        const folder = mkdtempSync(join(tmpdir(), 'scripts-'));
        try {
          const jsonTarget = join(folder, 'x.json');
          const textTarget = join(folder, 'x.js');
          // what `exportScriptToFiles` does: the configuration with the reference, and the decoded text
          saveJsonToFile({
            data: { ...script, script: { file: referenceOf(script) } },
            filename: jsonTarget,
            includeMeta: false,
            keepRev: false,
            keepModifiedProperties: true,
            state: newState(),
          });
          saveTextToFile({
            data: decode(script.script as string),
            filename: textTarget,
            state: newState(),
          });

          const { files } = splitScriptsConfig({
            scripts: { [realm]: [script] },
          }).fileSet;
          const config = files.find((file) => file.path.endsWith('.json'));
          const text = files.find((file) => !file.path.endsWith('.json'));

          expect(config?.content.replaceAll('\\\\${', '${')).toBe(
            readFileSync(jsonTarget, 'utf8')
          );
          expect(text?.path).toBe(`${FOLDER(realm)}/${referenceOf(script)}`);
          expect(text?.content).toBe(readFileSync(textTarget, 'utf8'));
          compared += 2;
        } finally {
          rmSync(folder, { recursive: true, force: true });
        }
      }
    }
    expect(compared).toBe(2 * 8);
  });
});

describe('the pull', () => {
  it('reads the list of realms, then the list of scripts of each realm in that order, makes no request for the root realm of Cloud and none for a library script, and gives the golden folder', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullScriptsConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([REALMS_ROUTE, LIST('alpha'), LIST('bravo')]);
    expect(tenant.seen().filter((line) => line.includes('libraries'))).toEqual(
      []
    );
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('reads the root realm of a deployment that is not Cloud too, in the order of the realms', async () => {
    const tenant = routedTenant(
      { ...goldenRoutes(), [LIST('/')]: listAnswer(ENTITIES.bravo[0]) },
      { deployment: 'forgeops' }
    );

    const result = await pullScriptsConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([
      REALMS_ROUTE,
      LIST('/'),
      LIST('alpha'),
      LIST('bravo'),
    ]);
    expect(result.fileSet.ownedFolders).toContain(
      'realms/root/scripts/scripts-config'
    );
    expect(
      result.fileSet.files.some((file) => file.path.startsWith('realms/root/'))
    ).toBe(true);
  });

  it('reads one realm without reading the list of realms', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullScriptsConfig({
      realm: 'bravo',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([LIST('bravo')]);
    expect(result.fileSet.ownedFolders).toEqual([
      `${FOLDER('bravo')}/scripts-config`,
      `${FOLDER('bravo')}/scripts-content`,
    ]);
    expect(result.fileSet.files).toHaveLength(4);
  });

  it('answers the root realm of a Cloud deployment with a notice and sends no request', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullScriptsConfig({ realm: '/', state: tenant.state });

    expect(tenant.seen()).toEqual([]);
    expect(result.fileSet.files).toEqual([]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['notice', 'root'],
    ]);
  });

  it('turns the failure of one realm into one finding that names the realm, pulls the others, and owns no folder for the failed realm', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [LIST('alpha')]: { status: 500, data: { message: 'boom' } },
    });

    const result = await pullScriptsConfig({ state: tenant.state });

    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', 'alpha'],
    ]);
    expect(result.fileSet.ownedFolders).toEqual([
      `${FOLDER('bravo')}/scripts-config`,
      `${FOLDER('bravo')}/scripts-content`,
    ]);
    expect(result.fileSet.files).toHaveLength(4);
  });

  it('does not take an answer that holds no list for an empty list: the realm is unreadable and owns no folder', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [LIST('bravo')]: { data: {} },
    });

    const result = await pullScriptsConfig({
      realm: 'bravo',
      state: tenant.state,
    });

    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', 'bravo'],
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('gives one finding that names the list when the list of realms cannot be read, and no file set to clean', async () => {
    const tenant = routedTenant({
      [REALMS_ROUTE]: { status: 500, data: { message: 'boom' } },
    });

    const result = await pullScriptsConfig({ state: tenant.state });

    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', 'realms'],
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('sends nothing with a token of another scope: the realm is a finding and no request goes out', async () => {
    const tenant = routedTenant(goldenRoutes(), { scope: 'fr:idm:*' });

    const result = await pullScriptsConfig({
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

    await pullScriptsConfig({ state: tenant.state });

    expect(tenant.state.getRealm()).toBe('zion');
  });
});

describe('the merge', () => {
  /** What a push reads of the files, for the realm alpha. */
  const mergedAlpha = async (
    files: Record<string, string>
  ): Promise<ListRead[]> =>
    (
      await mergeScriptsConfig({
        reader: readerOf(files),
        realm: 'alpha',
        state: routedTenant({}).state,
      })
    ).alpha;

  it('reads only the .json files of the folder `scripts-config` of each realm, in the order of their paths, and gives the script with its text', async () => {
    const merged = await mergeScriptsConfig({
      reader: readerOf({
        ...scriptFiles('alpha', 'b', { name: 'B', text: 'text b\n' }),
        ...scriptFiles('alpha', 'a', { name: 'A', text: 'text a\n' }),
        ...scriptFiles('bravo', 'c', { name: 'C' }),
        [`${FOLDER('alpha')}/scripts-config/notes.txt`]: 'not json',
        [`${FOLDER('alpha')}/scripts-content/notes.json`]: 'not json',
      }),
      state: routedTenant({}).state,
    });

    expect(Object.keys(merged)).toEqual(['alpha', 'bravo']);
    expect(merged.alpha.map((read) => read.id)).toEqual(['a', 'b']);
    expect(merged.alpha.map((read) => read.object?.script)).toEqual([
      'text a\n',
      'text b\n',
    ]);
    expect(merged.bravo.map((read) => read.id)).toEqual(['c']);
  });

  it('reads the text as it is: the tab, the CRLF and the `${` stay, and no placeholder is filled', async () => {
    const text = 'var a = `${x}`;\r\n\tvar b = "${GONE}";';
    const state = routedTenant({}).state;
    state.setEnv('GONE', 'a-value-that-must-not-appear');

    const [read] = (
      await mergeScriptsConfig({
        reader: readerOf(scriptFiles('alpha', 'a', { text })),
        realm: 'alpha',
        state,
      })
    ).alpha;

    expect(read.error).toBeUndefined();
    expect(read.object?.script).toBe(text);
  });

  it('reads the reference relative to the folder of the scripts of its realm', async () => {
    const [read] = await mergedAlpha({
      ...scriptFiles('alpha', 'a', { text: 'the text of alpha\n' }),
      ...scriptFiles('bravo', 'a', { text: 'the text of bravo\n' }),
    });

    expect(read.object?.script).toBe('the text of alpha\n');
  });

  it.each([
    ['leaves the folder of the scripts', '../../bravo/scripts/x.js'],
    ['leaves the folder with a backslash', '..\\..\\x.js'],
    ['is an absolute path', '/etc/passwd'],
    ['starts with a drive letter', 'C:\\x.js'],
  ])(
    'refuses a reference that %s, and the error holds neither the reference nor the id',
    async (_why, file) => {
      const files = scriptFiles('alpha', 'zz-id');
      files[CONFIG('alpha', 'zz-id')] = files[CONFIG('alpha', 'zz-id')].replace(
        /"file": ".*"/,
        `"file": ${JSON.stringify(file)}`
      );

      const [read] = await mergedAlpha(files);

      expect(read.object).toBeUndefined();
      expect(read.error).toBeInstanceOf(FrodoError);
      expect(read.id).toBe(CONFIG('alpha', 'zz-id'));
      const shown = everythingOf(read.error);
      expect(shown).not.toContain(file);
      expect(shown).not.toContain('zz-id');
    }
  );

  it('refuses a reference that a placeholder made, however it is written, and reads no text for it', async () => {
    const files = scriptFiles('alpha', 'a');
    files[CONFIG('alpha', 'a')] = files[CONFIG('alpha', 'a')].replace(
      /"file": ".*"/,
      '"file": "scripts-content/${PART}/Sample.js"'
    );
    files[`${FOLDER('alpha')}/scripts-content/x/Sample.js`] = 'a text\n';
    const state = routedTenant({}).state;
    state.setEnv('PART', 'x');

    const [read] = (
      await mergeScriptsConfig({
        reader: readerOf(files),
        realm: 'alpha',
        state,
      })
    ).alpha;

    expect(read.object).toBeUndefined();
    expect(read.error).toBeInstanceOf(FrodoError);
    expect(everythingOf(read.error)).not.toContain('PART');
  });

  it('refuses a script whose text file is missing, and the error does not name the file', async () => {
    const files = scriptFiles('alpha', 'a');
    delete files[
      `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Sample.js`
    ];

    const [read] = await mergedAlpha(files);

    expect(read.object).toBeUndefined();
    expect(read.error).toBeInstanceOf(FrodoError);
    expect(everythingOf(read.error)).not.toContain('Sample');
  });

  it.each([
    ['has no name', {}],
    ['has a name that is not a text', { name: 5 }],
    ['has a blank name', { name: '  ' }],
  ])(
    'refuses a script that %s, as the command line did',
    async (_why, more) => {
      const files = scriptFiles('alpha', 'a');
      const config = JSON.parse(files[CONFIG('alpha', 'a')]);
      delete config.name;
      files[CONFIG('alpha', 'a')] = JSON.stringify({ ...config, ...more });

      const [read] = await mergedAlpha(files);

      expect(read.object).toBeUndefined();
      expect(read.error).toBeInstanceOf(FrodoError);
    }
  );

  it.each([
    ['a text', 'var a = 1;'],
    ['a list', ['var a = 1;']],
    ['a reference whose file is not a text', { file: 5 }],
    ['a reference without a file', {}],
  ])(
    'refuses a script whose `script` member is %s and not a reference to a file, and says so without showing the member',
    async (_what, member) => {
      const files = scriptFiles('alpha', 'a');
      files[CONFIG('alpha', 'a')] = JSON.stringify({
        _id: 'a',
        name: 'Sample',
        script: member,
      });

      const [read] = await mergedAlpha(files);

      expect(read.object).toBeUndefined();
      expect(read.error).toBeInstanceOf(FrodoError);
      expect(everythingOf(read.error)).toContain(
        'its script is not a reference to a file'
      );
      expect(everythingOf(read.error)).not.toContain('var a');
    }
  );

  it('takes the id of a script from its file and refuses a file without one, one that is not one name and one that is not a text', async () => {
    const files = {
      ...scriptFiles('alpha', 'a', { name: 'A' }),
      ...scriptFiles('alpha', 'b', { name: 'B' }),
      ...scriptFiles('alpha', 'c', { name: 'C' }),
      ...scriptFiles('alpha', 'd', { name: 'D' }),
    };
    const change = (id: string, members: Record<string, unknown>) => {
      const config = JSON.parse(files[CONFIG('alpha', id)]);
      delete config._id;
      files[CONFIG('alpha', id)] = JSON.stringify({ ...config, ...members });
    };
    change('a', {});
    change('b', { _id: '../managed/x' });
    change('c', { _id: 7 });
    change('d', { _id: 'the-id-of-d' });

    const reads = await mergedAlpha(files);

    expect(reads.map((read) => [read.id, read.error === undefined])).toEqual([
      [CONFIG('alpha', 'a'), false],
      [CONFIG('alpha', 'b'), false],
      [CONFIG('alpha', 'c'), false],
      ['the-id-of-d', true],
    ]);
    expect(everythingOf(reads[1].error)).not.toContain('managed');
  });

  it('refuses the later of two files with one id, and of two ids that differ only in case, and names the path of the earlier', async () => {
    const files = {
      ...scriptFiles('alpha', 'a1', { name: 'One' }),
      ...scriptFiles('alpha', 'a2', { name: 'Two' }),
      ...scriptFiles('alpha', 'a3', { name: 'Three' }),
    };
    files[CONFIG('alpha', 'a2')] = files[CONFIG('alpha', 'a2')].replace(
      '"_id": "a2"',
      '"_id": "a1"'
    );
    files[CONFIG('alpha', 'a3')] = files[CONFIG('alpha', 'a3')].replace(
      '"_id": "a3"',
      '"_id": "A1"'
    );

    const reads = await mergedAlpha(files);

    expect(reads.map((read) => read.error === undefined)).toEqual([
      true,
      false,
      false,
    ]);
    expect(everythingOf(reads[1].error)).toContain(CONFIG('alpha', 'a1'));
    expect(everythingOf(reads[2].error)).toContain(CONFIG('alpha', 'a1'));
  });
});

describe('the push', () => {
  it('reads each script from the tenant and writes it with one PUT when it differs, in the order of the realms and the ids, without a request for the list of realms', async () => {
    // two of the golden texts name an ESV: the tenant holds both
    const tenant = writingTenant(
      {},
      esvListRoutes(['esv-zion-hostname', 'esv-zion-key']) as never
    );

    const outcomes = await pushScriptsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(
      tenant.seen().filter((line) => !line.includes('/environment/'))
    ).toEqual([
      ...ALPHA.flatMap(({ _id }) => [
        READ('alpha', _id as string),
        PUT('alpha', _id as string),
      ]),
      ...ENTITIES.bravo.flatMap(({ _id }) => [
        READ('bravo', _id as string),
        PUT('bravo', _id as string),
      ]),
    ]);
    expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
      ...ALPHA.map(({ _id }) => [`alpha/${_id}`, undefined]),
      ...ENTITIES.bravo.map(({ _id }) => [`bravo/${_id}`, undefined]),
    ]);
  });

  it('sends the script of the file as the base64 of its text, byte for byte, and the rest of the configuration without `_rev`', async () => {
    const tenant = writingTenant();
    const text = 'if (a) {\r\n\treturn `${b}`;\r\n}';

    await pushScriptsConfig({
      reader: readerOf(
        scriptFiles('alpha', 'a', {
          text,
          more: { description: 'Decides for \\${REALM}', _rev: '1' },
        })
      ),
      realm: 'alpha',
      state: tenant.state,
    });

    const [body] = putBodies(tenant);
    expect(Buffer.from(body.script as string, 'base64').toString('utf8')).toBe(
      text
    );
    expect(body.script).toBe(encode(text));
    expect(body.description).toBe('Decides for ${REALM}');
    expect(body.name).toBe('Sample');
  });

  it('encodes a text that happens to be valid base64: it is a text, and `updateScript` would take it for an encoded one', async () => {
    const tenant = writingTenant();

    await pushScriptsConfig({
      reader: readerOf(scriptFiles('alpha', 'a', { text: 'abcd' })),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(putBodies(tenant).map(({ script }) => script)).toEqual([
      encode('abcd'),
    ]);
    expect(encode('abcd')).not.toBe('abcd');
  });

  it("writes nothing for a script that is identical to the tenant's", async () => {
    const [script] = ALPHA;
    const tenant = writingTenant({
      [READ('alpha', script._id as string).slice('GET '.length)]: script,
    });

    const outcomes = await pushScriptsConfig({
      reader: readerOf(goldenFiles()),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(putBodies(tenant).map(({ _id }) => _id)).not.toContain(script._id);
    expect(outcomes.find(({ id }) => id === `alpha/${script._id}`)).toEqual({
      id: `alpha/${script._id}`,
    });
  });

  it('writes with a PUT only, and no read, when the update is forced', async () => {
    const tenant = writingTenant();
    tenant.state.setForceUpdate(true);

    await pushScriptsConfig({
      reader: readerOf(scriptFiles('alpha', 'a')),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('alpha', 'a')]);
  });

  it('writes a script that the tenant refuses with 409 once more under the name `<name> - imported (1)`', async () => {
    let puts = 0;
    const tenant = writingTenant({}, {
      [PUT('alpha', 'a')]: () => {
        puts += 1;
        return puts === 1
          ? { status: 409, data: { code: 409, message: 'Conflict' } }
          : { data: {} };
      },
    } as never);
    tenant.state.setForceUpdate(true);

    const outcomes = await pushScriptsConfig({
      reader: readerOf(scriptFiles('alpha', 'a')),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(putBodies(tenant).map(({ name }) => name)).toEqual([
      'Sample',
      'Sample - imported (1)',
    ]);
    expect(outcomes).toEqual([{ id: 'alpha/a' }]);
  });

  it('pushes the realm that was asked for and no other', async () => {
    const tenant = writingTenant();

    const outcomes = await pushScriptsConfig({
      reader: readerOf(goldenFiles()),
      realm: 'bravo',
      state: tenant.state,
    });

    expect(outcomes.map(({ id }) => id)).toEqual(
      ENTITIES.bravo.map(({ _id }) => `bravo/${_id}`)
    );
    expect(tenant.seen().some((line) => line.includes('/realms/alpha/'))).toBe(
      false
    );
  });

  it('makes the root realm of a Cloud deployment no request and no outcome, and writes it on another deployment', async () => {
    const files = scriptFiles('root', 'r');
    const cloud = writingTenant();

    const none = await pushScriptsConfig({
      reader: readerOf(files),
      state: cloud.state,
    });

    expect(none).toEqual([]);
    expect(cloud.seen()).toEqual([]);

    const classic = routedTenant(
      { 'GET *': { status: 404, data: {} }, 'PUT *': { data: {} } },
      { deployment: 'classic' }
    );
    const written = await pushScriptsConfig({
      reader: readerOf(files),
      state: classic.state,
    });

    expect(written).toEqual([{ id: 'root/r' }]);
    expect(classic.seen()).toEqual([
      `GET ${amRealm('/')}/scripts/r`,
      `PUT ${amRealm('/')}/scripts/r`,
    ]);
  });

  it('makes a script that the tenant refuses the error of its outcome, without the request or the token, and pushes the others', async () => {
    const tenant = writingTenant({}, {
      [PUT('alpha', 'a')]: { status: 500, data: { message: 'boom' } },
    } as never);

    const outcomes = await pushScriptsConfig({
      reader: readerOf({
        ...scriptFiles('alpha', 'a', { name: 'A' }),
        ...scriptFiles('alpha', 'b', { name: 'B' }),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes[0].id).toBe('alpha/a');
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[0].error)).not.toContain(
      'sample-bearer-token'
    );
    expect(outcomes[1]).toEqual({ id: 'alpha/b' });
    expect(outcomes.some(({ skipped }) => skipped !== undefined)).toBe(false);
  });

  it('fills the placeholders of the configuration from the state, and fails the file whose placeholder has no value without showing a value', async () => {
    const tenant = writingTenant();
    tenant.state.setEnv('WHO', 'a-value-of-the-state');

    const outcomes = await pushScriptsConfig({
      reader: readerOf({
        ...scriptFiles('alpha', 'a', {
          name: 'A',
          more: { description: '${WHO}' },
        }),
        ...scriptFiles('alpha', 'b', {
          name: 'B',
          more: { description: '${GONE}' },
        }),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(putBodies(tenant).map(({ description }) => description)).toEqual([
      'a-value-of-the-state',
    ]);
    expect(outcomes[1].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[1].error)).not.toContain(
      'a-value-of-the-state'
    );
  });

  it('sends nothing with a token of another scope', async () => {
    const tenant = writingTenant({}, {}, { scope: 'fr:idm:*' });

    const outcomes = await pushScriptsConfig({
      reader: readerOf(scriptFiles('alpha', 'a')),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(putBodies(tenant)).toEqual([]);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
  });

  it('leaves the realm of the state as the caller had it', async () => {
    const tenant = writingTenant();
    tenant.state.setRealm('zion');

    await pushScriptsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(tenant.state.getRealm()).toBe('zion');
  });

  it('rejects when the reader cannot list the folder `realms`', async () => {
    const tenant = writingTenant();
    const reader = {
      listDirectory: async () => {
        throw new Error('no access');
      },
      readFile: async () => undefined,
    };

    await expect(
      pushScriptsConfig({ reader, state: tenant.state })
    ).rejects.toBeInstanceOf(Error);
  });
});

describe('a script that names an ESV', () => {
  const MISSING = '&{esv.example.name}';

  it('is refused when its text names an ESV that the tenant does not hold: the outcome has the error of the check, no request writes it, the other scripts are written, and each list was read once', async () => {
    const tenant = writingTenant();

    const outcomes = await pushScriptsConfig({
      reader: readerOf({
        ...scriptFiles('alpha', 'a', { name: 'A', text: `// ${MISSING}\n` }),
        ...scriptFiles('alpha', 'b', { name: 'B', text: 'plain\n' }),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(codeOf(outcomes[0].error)).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(outcomes[1]).toEqual({ id: 'alpha/b' });
    expect(putBodies(tenant).map(({ _id }) => _id)).toEqual(['b']);
    expect(esvReads(tenant).map(({ path }) => path)).toEqual([
      '/environment/variables',
      '/environment/secrets',
    ]);
  });

  it('is written when the tenant holds the ESV', async () => {
    const tenant = writingTenant(
      {},
      esvListRoutes(['esv-example-name']) as never
    );

    const outcomes = await pushScriptsConfig({
      reader: readerOf(scriptFiles('alpha', 'a', { text: `// ${MISSING}\n` })),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'alpha/a' }]);
    expect(putBodies(tenant)).toHaveLength(1);
  });

  it("is not checked when it is identical to the tenant's: no request for the ESVs and no write", async () => {
    const [script] = ENTITIES.bravo;
    const named = {
      ...script,
      script: encode(`// ${MISSING}\n`),
    };
    const tenant = writingTenant({
      [`${amRealm('bravo')}/scripts/${script._id}`]: named,
    });
    const files = scriptFiles('bravo', script._id as string, {
      name: script.name,
      context: script.context as string,
      text: `// ${MISSING}\n`,
      more: {
        description: script.description,
        default: script.default,
        evaluatorVersion: script.evaluatorVersion,
      },
    });

    const outcomes = await pushScriptsConfig({
      reader: readerOf(files),
      realm: 'bravo',
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: `bravo/${script._id}` }]);
    expect(putBodies(tenant)).toEqual([]);
    expect(esvReads(tenant)).toEqual([]);
  });

  it('is written when its description names an ESV that the tenant does not hold: the description is sent as it stands in the file, and no request asks for the ESVs', async () => {
    const tenant = writingTenant();

    const outcomes = await pushScriptsConfig({
      reader: readerOf(
        scriptFiles('alpha', 'a', {
          text: 'plain\n',
          more: { description: 'Uses &{esv.other.name}' },
        })
      ),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'alpha/a' }]);
    expect(putBodies(tenant).map(({ description }) => description)).toEqual([
      'Uses &{esv.other.name}',
    ]);
    expect(esvReads(tenant)).toEqual([]);
  });

  it('is written when another member than its text, or the name of a member, names an ESV that the tenant does not hold', async () => {
    const tenant = writingTenant();

    const outcomes = await pushScriptsConfig({
      reader: readerOf(
        scriptFiles('alpha', 'a', {
          text: 'plain\n',
          more: {
            note: '&{esv.third.name}',
            [`&{esv.fourth.name}`]: 'x',
          },
        })
      ),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'alpha/a' }]);
    expect(putBodies(tenant)).toHaveLength(1);
    expect(putBodies(tenant)[0]).toMatchObject({
      note: '&{esv.third.name}',
      '&{esv.fourth.name}': 'x',
    });
    expect(esvReads(tenant)).toEqual([]);
  });

  it('refuses the script when its text names a missing ESV, also when its description names one: only the text is asked about, no request writes it, and the other scripts are written', async () => {
    const tenant = writingTenant();

    const outcomes = await pushScriptsConfig({
      reader: readerOf({
        ...scriptFiles('alpha', 'a', {
          text: `// ${MISSING}\n`,
          more: { description: '&{esv.other.name}' },
        }),
        ...scriptFiles('alpha', 'b', {
          name: 'B',
          text: 'plain\n',
          more: { description: '&{esv.other.name}' },
        }),
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(codeOf(outcomes[0].error)).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    const shown = everythingOf(outcomes[0].error);
    expect(shown).toContain('Script text names');
    expect(shown).toContain('&{esv.example.name}');
    expect(shown).not.toContain('&{esv.other.name}');
    expect(outcomes[1]).toEqual({ id: 'alpha/b' });
    expect(putBodies(tenant).map(({ _id }) => _id)).toEqual(['b']);
    expect(esvReads(tenant)).toHaveLength(2);
  });

  it('is written with the override of the state, and checked once, as script text', async () => {
    const tenant = writingTenant();
    tenant.state.setAllowUnresolvedEsvPlaceholders(true);
    const debugged: string[] = [];
    tenant.state.setDebugHandler((message) => debugged.push(String(message)));

    const outcomes = await pushScriptsConfig({
      reader: readerOf(scriptFiles('alpha', 'a', { text: `// ${MISSING}\n` })),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'alpha/a' }]);
    expect(putBodies(tenant)).toHaveLength(1);
    const checks = debugged.filter((line) => line.includes('ESV placeholder'));
    expect(checks).toHaveLength(1);
    expect(checks[0]).toContain('in script text');
  });

  it('is not verified, and refused, when the ESVs cannot be read', async () => {
    const tenant = writingTenant({}, {}, { scope: 'fr:am:* fr:idm:*' });

    const outcomes = await pushScriptsConfig({
      reader: readerOf(scriptFiles('alpha', 'a', { text: `// ${MISSING}\n` })),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(codeOf(outcomes[0].error)).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(putBodies(tenant)).toEqual([]);
  });

  it('is written, with no request for the ESVs, when the reference has a default or the text only has a template literal', async () => {
    const tenant = writingTenant();

    const outcomes = await pushScriptsConfig({
      reader: readerOf(
        scriptFiles('alpha', 'a', {
          text: '// &{esv.example.name|fallback}\nvar a = `${x}`;\n',
        })
      ),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'alpha/a' }]);
    expect(esvReads(tenant)).toEqual([]);
  });
});

describe('a pull then a push', () => {
  it('writes only the scripts whose text has no newline at its end (the pull added one), and sends the text of those with the newline', async () => {
    const pulled = await pullScriptsConfig({
      realm: 'alpha',
      state: routedTenant(goldenRoutes()).state,
    });
    const held = Object.fromEntries(
      ALPHA.map((script) => [
        `${amRealm('alpha')}/scripts/${script._id}`,
        script,
      ])
    );
    const tenant = writingTenant(held);

    const outcomes = await pushScriptsConfig({
      reader: readerOf(
        Object.fromEntries(pulled.fileSet.files.map((f) => [f.path, f.content]))
      ),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    // the text of the Groovy script has no newline either: it is one of the scripts that the pull gave one
    expect(putBodies(tenant).map(({ name }) => name)).toEqual([
      'CRLF Handler',
      'Matrix Groovy',
    ]);
    expect(decode(putBodies(tenant)[0].script as string)).toBe(
      'var a = 1;\r\nvar b = 2;\n'
    );
    expect(decode(putBodies(tenant)[1].script as string)).toBe(
      "outcome = 'true'\n"
    );
    expect(putBodies(tenant)[1].language).toBe('GROOVY');
  });

  it('writes nothing for scripts whose text ends with one newline, with more than one, or with none and gets one from the pull only in the last case', async () => {
    const own = (name: string, text: string) => ({
      ...ALPHA[1],
      _id: `id-${name}`,
      name,
      script: encode(text),
    });
    const scripts = [
      own('One', 'a;\n'),
      own('Two', 'a;\n\n'),
      own('Three', 'a;\n\n\n'),
    ];
    const pulled = splitScriptsConfig({ scripts: { alpha: scripts } });
    const tenant = writingTenant(
      Object.fromEntries(
        scripts.map((script) => [
          `${amRealm('alpha')}/scripts/${script._id}`,
          script,
        ])
      )
    );

    const outcomes = await pushScriptsConfig({
      reader: readerOf(
        Object.fromEntries(pulled.fileSet.files.map((f) => [f.path, f.content]))
      ),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(putBodies(tenant)).toEqual([]);
  });

  it('pulls the same set twice', async () => {
    const first = await pullScriptsConfig({
      state: routedTenant(goldenRoutes()).state,
    });
    const second = await pullScriptsConfig({
      state: routedTenant(goldenRoutes()).state,
    });

    expect(second).toEqual(first);
  });
});

/**
 * A library instance of a Cloud deployment with a token that can read the ESVs.
 * @param {string} host the made-up host of the instance
 * @returns {ReturnType<typeof FrodoLib>} the instance
 */
function facadeLibrary(host: string): ReturnType<typeof FrodoLib> {
  const library = FrodoLib({ host, deploymentType: 'cloud' });
  library.state.setUseBearerTokenForAmApis(true);
  library.state.setBearerTokenMeta({
    access_token: 'sample-bearer-token',
    token_type: 'Bearer',
    scope: SCOPE_WITH_ESV_READ,
    expires_in: 3600,
    expires: Date.now() + 60 * 60 * 1000,
  } as never);
  return library;
}

describe('the methods of the facade use the state of their instance', () => {
  it('pull and push go through the instance that they are called on', async () => {
    const library = facadeLibrary('https://openam-facade-5.example.com/am');
    const tenant = routedTenant({
      ...goldenRoutes(),
      // the second script of the realm bravo names an ESV
      ...esvListRoutes(['esv-zion-key']),
      'GET /am/json/realms/root/realms/bravo/scripts/*': {
        status: 404,
        data: {},
      },
      'PUT *': { data: {} },
    });

    const pulled = await library.script.pullScriptsConfig('bravo');
    const pushed = await library.script.pushScriptsConfig(
      readerOf(
        Object.fromEntries(pulled.fileSet.files.map((f) => [f.path, f.content]))
      ),
      'bravo'
    );

    // the text of the second script names an ESV: its check reads the two lists, once, just before that script is written
    expect(esvReads(tenant)).toHaveLength(2);
    expect(
      tenant.seen().filter((line) => !line.includes('/environment/'))
    ).toEqual([
      LIST('bravo'),
      ...ENTITIES.bravo.flatMap(({ _id }) => [
        READ('bravo', _id as string),
        PUT('bravo', _id as string),
      ]),
    ]);
    expect(pushed.map(({ id }) => id)).toEqual(
      ENTITIES.bravo.map(({ _id }) => `bravo/${_id}`)
    );
  });

  it('pushes the realm that it is asked for and no other, from a file set that holds two realms', async () => {
    const library = facadeLibrary('https://openam-facade-6.example.com/am');
    const tenant = routedTenant({
      ...esvListRoutes(['esv-zion-hostname', 'esv-zion-key']),
      'GET /am/json/realms/root/realms/*': { status: 404, data: {} },
      'PUT *': { data: {} },
    });

    const pushed = await library.script.pushScriptsConfig(
      readerOf(goldenFiles()),
      'bravo'
    );

    expect(pushed.map(({ id }) => id)).toEqual(
      ENTITIES.bravo.map(({ _id }) => `bravo/${_id}`)
    );
    expect(tenant.seen().some((line) => line.includes('/realms/alpha/'))).toBe(
      false
    );
    expect(putBodies(tenant)).toHaveLength(ENTITIES.bravo.length);
  });
});
