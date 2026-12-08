/**
 * Run tests
 *
 *        npm run test:only -- src/ops/EmailTemplateOps.emailTemplatesSelect
 *
 * What is true of the pull of the email templates when it is given `select`, the names of the templates to read, and of nothing
 * else (the pull of all the templates is in `EmailTemplateOps.emailTemplatesFileSet.unit.test.ts`):
 *
 * - Without `select` (and with `select` undefined) nothing changes: the one request of the list, the golden file set, the folder
 *   `email-templates` owned.
 * - With `select` the pull sends one request for each name, `GET config/emailTemplate/<name>`, in the order of the names, and no
 *   request for the list; a name that is given twice is read once. The files are the files of the full pull for those templates,
 *   byte for byte, and the set owns the folder of each template that it wrote and no other folder.
 * - A named template that the tenant does not have, or that cannot be read, is a finding that names it, and the others are still
 *   read; a template that cannot be written is a finding as it is for the list. A name that is not one name of a request sends
 *   nothing and is a refused finding; an empty list reads nothing, sends nothing and says so in a notice.
 * - A writer that cleans the owned folders replaces the folders of the templates that were named and leaves the others alone.
 *
 * Hermetic: made-up data and the golden folder of the email templates, no tenant, no recording; the one folder that is written is
 * a temporary folder that the test removes. The sample host is `https://openam-matrix.example.com/am`.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import axios from 'axios';
import { FrodoLib } from '../lib/FrodoLib';
import { routedTenant } from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  filesBelow,
  restoreAdapter,
  writeFileSet,
} from '../test/utils/FileSetTestKit';
import { getHelpMetadata } from '../utils/HelpUtils';
import {
  pullEmailTemplatesConfig,
  readEmailTemplate,
  splitEmailTemplatesConfig,
} from './EmailTemplateOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/email-templates', import.meta.url)
);
const FOLDER = 'email-templates';
/** The one request of a pull of all the templates: the config entities whose id starts with `emailTemplate`. */
const LIST_URL = "GET /openidm/config?_queryFilter=_id%20sw%20'emailTemplate'";
/** The request that reads one template. */
const ONE = (name: string) => `GET /openidm/config/emailTemplate/${name}`;

/** The templates as the tenant answers: the entities of the golden folder, the texts inside. */
const entities = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));

/** The name of a template without its prefix. */
const nameOf = (entity: Record<string, unknown>): string =>
  String(entity._id).slice('emailTemplate/'.length);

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

/** The tenant: the list, and each template of the answer on its own route. */
const tenantOf = (answer: Record<string, unknown>[] = entities()) =>
  routedTenant({
    [LIST_URL]: { data: { result: answer } },
    ...Object.fromEntries(
      answer.map((entity) => [ONE(nameOf(entity)), { data: entity }])
    ),
  });

/** The files of the full pull that belong to the templates with these names. */
const filesOfFullPull = (names: string[], answer = entities()) =>
  splitEmailTemplatesConfig(answer).fileSet.files.filter(({ path }) =>
    names.some((name) => path.startsWith(`${FOLDER}/${name}/`))
  );

/** What a finding says about a command line: nothing. */
const COMMAND_LINE_WORDS = /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/;

describe('pullEmailTemplatesConfig without select', () => {
  it('is the pull of the list when select is left out: the one request, the golden file set, the folder owned', async () => {
    const tenant = tenantOf();

    const result = await pullEmailTemplatesConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([LIST_URL]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('is the pull of the list when select is undefined: the same request and the same bytes as when it is left out', async () => {
    const left = tenantOf();
    const without = await pullEmailTemplatesConfig({ state: left.state });
    const given = tenantOf();

    const result = await pullEmailTemplatesConfig({
      select: undefined,
      state: given.state,
    });

    expect(given.seen()).toEqual([LIST_URL]);
    expect(given.seen()).toEqual(left.seen());
    expect(result).toEqual(without);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
  });
});

describe('pullEmailTemplatesConfig with select', () => {
  it('sends one request for the name, the one that reads a template, and no request for the list', async () => {
    const reference = tenantOf();
    await readEmailTemplate({
      templateId: 'registration',
      state: reference.state,
    });
    const tenant = tenantOf();

    await pullEmailTemplatesConfig({
      select: ['registration'],
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([ONE('registration')]);
    expect(tenant.seen()).toEqual(reference.seen());
    expect(tenant.seen()).not.toContain(LIST_URL);
  });

  it('gives the files that the full pull gives for that template, byte for byte, and no finding', async () => {
    const tenant = tenantOf();

    const result = await pullEmailTemplatesConfig({
      select: ['registration'],
      state: tenant.state,
    });

    expect(result.fileSet.files.length).toBeGreaterThan(1);
    expect(result.fileSet.files).toEqual(filesOfFullPull(['registration']));
    expect(result.findings).toEqual([]);
  });

  it('gives the files of the full pull for the templates that are named, the same result for every order of the names, and reads them in the order that they are named', async () => {
    const orders = [
      ['welcome', 'forgottenUsername', 'registration'],
      ['registration', 'forgottenUsername', 'welcome'],
      ['forgottenUsername', 'registration', 'welcome'],
    ];
    const results = [];
    for (const select of orders) {
      const tenant = tenantOf();

      const result = await pullEmailTemplatesConfig({
        select,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual(select.map(ONE));
      expect(result.fileSet.files).toEqual(filesOfFullPull(select));
      expect(result.findings).toEqual([]);
      const sorted = [...result.fileSet.files.map(({ path }) => path)].sort();
      expect(result.fileSet.files.map(({ path }) => path)).toEqual(sorted);
      results.push(result);
    }
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  });

  it('gives the golden files when every template is named, and owns the folder of each of them and not the folder of the type', async () => {
    const tenant = tenantOf();

    const result = await pullEmailTemplatesConfig({
      select: entities().map(nameOf),
      state: tenant.state,
    });

    const differences = goldenDifferences(result.fileSet, GOLDEN).filter(
      (line) => !line.startsWith('owned folders')
    );
    expect(differences).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual(
      entities()
        .map((entity) => `${FOLDER}/${nameOf(entity)}`)
        .sort()
    );
    expect(result.fileSet.ownedFolders).not.toContain(FOLDER);
  });

  it('owns only the folders of the templates that were named', async () => {
    const tenant = tenantOf();

    const result = await pullEmailTemplatesConfig({
      select: ['welcome', 'registration'],
      state: tenant.state,
    });

    expect(result.fileSet.ownedFolders).toEqual([
      `${FOLDER}/registration`,
      `${FOLDER}/welcome`,
    ]);
  });

  it.each([
    ['next to each other', ['registration', 'registration'], ['registration']],
    ['again later', ['b', 'a', 'b', 'c', 'a'], ['b', 'a', 'c']],
  ])(
    'reads a name that is given twice once, also when it comes %s, and in the order of its first appearance',
    async (_where, select, requested) => {
      const answer = ['a', 'b', 'c', 'registration'].map((name) =>
        template({ _id: `emailTemplate/${name}` })
      );
      const tenant = tenantOf(answer);

      const result = await pullEmailTemplatesConfig({
        select,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual(requested.map(ONE));
      expect(result.fileSet.files).toEqual(filesOfFullPull(requested, answer));
      expect(result.findings).toEqual([]);
    }
  );

  it('does not change the list of names that it is given', async () => {
    const tenant = tenantOf();
    const select = ['welcome', 'registration', 'welcome'];

    await pullEmailTemplatesConfig({ select, state: tenant.state });

    expect(select).toEqual(['welcome', 'registration', 'welcome']);
  });

  it('writes the same files for a template whose name is too long for a file name: the same cut name and the same checksum as the full pull', async () => {
    const long = `${'a'.repeat(300)}`;
    const answer = [
      template({ _id: `emailTemplate/${long}` }),
      template({ _id: `emailTemplate/${long}b` }),
    ];
    const tenant = tenantOf(answer);

    const result = await pullEmailTemplatesConfig({
      select: [long],
      state: tenant.state,
    });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files.length).toBeGreaterThan(1);
    const full = splitEmailTemplatesConfig(answer).fileSet.files;
    const folder = result.fileSet.files[0].path.split('/')[1];
    expect(folder.length).toBeLessThan(long.length);
    expect(result.fileSet.files).toEqual(
      full.filter(({ path }) => path.startsWith(`${FOLDER}/${folder}/`))
    );
    expect(result.fileSet.ownedFolders).toEqual([`${FOLDER}/${folder}`]);
  });

  it('keeps the folder name that the full pull gives to the id that sorts first, and gives a collision for the other when both are named', async () => {
    const answer = [
      template({ _id: 'emailTemplate/Mail' }),
      template({ _id: 'emailTemplate/mail' }),
    ];
    const tenant = tenantOf(answer);

    const result = await pullEmailTemplatesConfig({
      select: ['mail', 'Mail'],
      state: tenant.state,
    });

    expect(result.fileSet.ownedFolders).toEqual([`${FOLDER}/Mail`]);
    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'emailTemplate/mail',
        firstId: 'emailTemplate/Mail',
        message: expect.any(String),
      },
    ]);
  });
});

describe('a named template that cannot be read', () => {
  it('is a finding that names it when the tenant has none of that name (404), and the others are still pulled', async () => {
    const tenant = tenantOf();
    tenant.route({ [ONE('nothing')]: { status: 404, data: { code: 404 } } });

    const result = await pullEmailTemplatesConfig({
      select: ['nothing', 'registration'],
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([ONE('nothing'), ONE('registration')]);
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'emailTemplate/nothing',
        message: 'the tenant has no email template of this name (HTTP 404)',
      },
    ]);
    expect(result.fileSet.files).toEqual(filesOfFullPull(['registration']));
    expect(result.fileSet.ownedFolders).toEqual([`${FOLDER}/registration`]);
  });

  it('is a finding with the status for any other failure, never the text of the answer, and does not throw', async () => {
    const tenant = tenantOf();
    tenant.route({
      [ONE('broken')]: {
        status: 500,
        data: { message: 'secret text of the answer' },
      },
    });

    const result = await pullEmailTemplatesConfig({
      select: ['broken', 'welcome'],
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'emailTemplate/broken',
        message: 'it could not be read from the tenant (HTTP 500)',
      },
    ]);
    expect(JSON.stringify(result.findings)).not.toContain('secret text');
    expect(result.fileSet.files).toEqual(filesOfFullPull(['welcome']));
  });

  it.each([
    ['another name', 'welcome', 'emailTemplate/other'],
    ['the same name in another case', 'welcome', 'emailTemplate/Welcome'],
    [
      'the same name with a blank at the end',
      'welcome',
      'emailTemplate/welcome ',
    ],
    [
      'the same name in another Unicode form',
      'e\u0301',
      'emailTemplate/\u00e9',
    ],
    ['no prefix', 'welcome', 'welcome'],
  ])(
    'is a finding when the tenant answers with a template of another id than the one that was asked for (%s), and writes no file for it',
    async (_difference, name, answered) => {
      const tenant = tenantOf();
      // the route of the name, and the one that catches the name when the path of the request spells it another way
      const answer = { data: template({ _id: answered }) };
      tenant.route({
        [ONE(name)]: answer,
        'GET /openidm/config/emailTemplate/*': answer,
      });

      const result = await pullEmailTemplatesConfig({
        select: [name],
        state: tenant.state,
      });

      expect(tenant.seen()).toHaveLength(1);
      expect(result.fileSet.files).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: `emailTemplate/${name}`,
          message: expect.any(String),
        },
      ]);
    }
  );

  it.each([
    ['a text', '<html>bad gateway</html>'],
    ['a list', []],
    ['nothing', undefined],
  ])(
    'is a finding when the tenant answers with %s and not with a template, and writes no file for it',
    async (_name, data) => {
      const tenant = tenantOf();
      tenant.route({ [ONE('welcome')]: { data: data as never } });

      const result = await pullEmailTemplatesConfig({
        select: ['welcome'],
        state: tenant.state,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0]).toMatchObject({
        kind: 'unreadable',
        id: 'emailTemplate/welcome',
      });
    }
  );

  it.each([[null], [0], [false], [''], ['text'], [[]], [[1]]])(
    'is a finding, and not a TypeError, when the body of the answer is %j (an adapter that answers with it as it is)',
    async (data) => {
      const tenant = tenantOf();
      axios.defaults.adapter = async (config) => ({
        status: 200,
        statusText: 'sample status',
        headers: {},
        config,
        data,
      });

      const result = await pullEmailTemplatesConfig({
        select: ['welcome'],
        state: tenant.state,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'emailTemplate/welcome',
          message: expect.any(String),
        },
      ]);
    }
  );

  it('says what is wrong without a word of the command line, and no message holds a name', async () => {
    const tenant = tenantOf();
    tenant.route({
      [ONE('nothing')]: { status: 404, data: {} },
      [ONE('broken')]: { status: 500, data: {} },
    });

    const result = await pullEmailTemplatesConfig({
      select: ['nothing', 'broken', '../x', ''],
      state: tenant.state,
    });

    expect(result.findings).toHaveLength(4);
    for (const finding of result.findings) {
      expect(finding.message).not.toMatch(COMMAND_LINE_WORDS);
      for (const name of ['nothing', 'broken']) {
        expect(finding.message).not.toContain(name);
      }
    }
  });

  it('is a finding for a template that cannot be written, as for the list, and the others are written and owned', async () => {
    const answer = [
      template({ _id: 'emailTemplate/bad', html: 'a text' }),
      template({ _id: 'emailTemplate/good' }),
    ];
    const tenant = tenantOf(answer);

    const result = await pullEmailTemplatesConfig({
      select: ['bad', 'good'],
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'refused',
        id: 'emailTemplate/bad',
        message: expect.any(String),
      },
    ]);
    expect(result.fileSet.files).toEqual(filesOfFullPull(['good'], answer));
    expect(result.fileSet.ownedFolders).toEqual([`${FOLDER}/good`]);
  });

  it('gives the findings of the names first, in the order that the names are given, and then the findings of the templates that could not be written', async () => {
    const answer = [
      template({ _id: 'emailTemplate/bad', html: 'a text' }),
      template({ _id: 'emailTemplate/good' }),
    ];
    const tenant = tenantOf(answer);
    tenant.route({ [ONE('nothing')]: { status: 404, data: {} } });

    const result = await pullEmailTemplatesConfig({
      select: ['bad', 'nothing', '../x', 'good'],
      state: tenant.state,
    });

    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', 'emailTemplate/nothing'],
      ['refused', 'emailTemplate/../x'],
      ['refused', 'emailTemplate/bad'],
    ]);
  });
});

describe('a name that is not one name of a request', () => {
  const HOSTILE = [
    '',
    '.',
    '..',
    '../registration',
    'a/b',
    'a\\b',
    'emailTemplate/registration',
    'a?b',
    'a#b',
    'a%2Fb',
    ';x',
    '..;x',
    'a\u0000b',
    'a\u007fb',
    ' registration',
    'registration ',
    'a${NAME}',
    'a\ud800b',
  ];

  it.each(HOSTILE.map((name) => [JSON.stringify(name), name]))(
    'sends no request for %s and gives a refused finding that names it',
    async (_shown, name) => {
      const tenant = tenantOf();

      const result = await pullEmailTemplatesConfig({
        select: [name],
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id: `emailTemplate/${name}`,
          message: expect.any(String),
        },
      ]);
      expect(result.findings[0].message).not.toMatch(COMMAND_LINE_WORDS);
    }
  );

  it('reads the names that are fine and refuses the others, in one pull', async () => {
    const tenant = tenantOf();

    const result = await pullEmailTemplatesConfig({
      select: ['../welcome', 'registration', 'a/b'],
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([ONE('registration')]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', 'emailTemplate/../welcome'],
      ['refused', 'emailTemplate/a/b'],
    ]);
    expect(result.fileSet.files).toEqual(filesOfFullPull(['registration']));
  });

  it.each([
    ['a number', 5],
    ['null', null],
    ['an object', { name: 'welcome' }],
    ['a list', ['welcome']],
  ])(
    'sends no request for a name that is %s and not a text, and says so in a refused finding',
    async (_shown, name) => {
      const tenant = tenantOf();

      const result = await pullEmailTemplatesConfig({
        select: [name as never],
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(result.findings).toEqual([
        { kind: 'refused', message: expect.any(String) },
      ]);
    }
  );

  it.each([
    ['a text', 'registration'],
    ['null', null],
    ['an object', { registration: true }],
  ])(
    'sends no request when select is %s and not a list, and says so in one refused finding',
    async (_shown, select) => {
      const tenant = tenantOf();

      const result = await pullEmailTemplatesConfig({
        select: select as never,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(result.findings).toEqual([
        { kind: 'refused', message: expect.any(String) },
      ]);
      expect(result.findings[0].message).not.toMatch(COMMAND_LINE_WORDS);
    }
  );
});

describe('an empty select', () => {
  it('reads nothing, sends no request, owns no folder and says so in a notice and not an error', async () => {
    const tenant = tenantOf();

    const result = await pullEmailTemplatesConfig({
      select: [],
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(result.findings).toEqual([
      { kind: 'notice', message: expect.any(String) },
    ]);
    expect(result.findings[0].message).not.toMatch(COMMAND_LINE_WORDS);
  });

  it('is not the pull of the list: no template of the tenant is in it', async () => {
    const tenant = tenantOf();

    const result = await pullEmailTemplatesConfig({
      select: [],
      state: tenant.state,
    });

    expect(result.fileSet.files).toEqual([]);
    expect(tenant.seen()).not.toContain(LIST_URL);
  });
});

describe('the folders that a selected pull owns', () => {
  it('lets a writer that cleans owned folders replace the folder of the template that was named and leave the other folders as they were', async () => {
    const root = mkdtempSync(join(tmpdir(), 'frodo-email-select-'));
    try {
      writeFileSet(
        root,
        splitEmailTemplatesConfig([
          template(),
          template({ _id: 'emailTemplate/other' }),
        ]).fileSet
      );
      const before = filesBelow(join(root, FOLDER));
      expect(Object.keys(before)).toContain('sample/sample.fr.html');
      expect(Object.keys(before)).toContain('sample/sample.css');
      // the tenant changed `sample`: no French page and no style sheet any more
      const tenant = routedTenant({
        [ONE('sample')]: {
          data: template({
            html: { en: '<p>Hello</p>\n' },
            styles: undefined,
          }),
        },
      });

      const result = await pullEmailTemplatesConfig({
        select: ['sample'],
        state: tenant.state,
      });
      writeFileSet(root, result.fileSet);

      const after = filesBelow(join(root, FOLDER));
      expect(Object.keys(after).sort()).toEqual([
        'other/other.css',
        'other/other.en.html',
        'other/other.en.md',
        'other/other.fr.html',
        'other/other.json',
        'sample/sample.en.html',
        'sample/sample.en.md',
        'sample/sample.json',
      ]);
      for (const path of Object.keys(after).filter((p) =>
        p.startsWith('other/')
      )) {
        expect(after[path]).toBe(before[path]);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('removes nothing for a name that the tenant does not have: its folder is not owned, so a writer leaves what lies there', async () => {
    const root = mkdtempSync(join(tmpdir(), 'frodo-email-select-'));
    try {
      writeFileSet(root, splitEmailTemplatesConfig([template()]).fileSet);
      const before = filesBelow(join(root, FOLDER));
      const tenant = routedTenant({
        [ONE('sample')]: { status: 404, data: {} },
      });

      const result = await pullEmailTemplatesConfig({
        select: ['sample'],
        state: tenant.state,
      });
      writeFileSet(root, result.fileSet);

      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings).toHaveLength(1);
      expect(filesBelow(join(root, FOLDER))).toEqual(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('the method of the facade', () => {
  const instance = () => {
    const tenant = tenantOf();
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

  it('pulls the named templates with the state of the instance: one request for each name, the files of the full pull', async () => {
    const { library, tenant } = instance();

    const result = await library.email.template.pullEmailTemplatesConfig([
      'welcome',
      'registration',
    ]);

    expect(tenant.seen()).toEqual([ONE('welcome'), ONE('registration')]);
    expect(result.fileSet.files).toEqual(
      filesOfFullPull(['welcome', 'registration'])
    );
    expect(result.findings).toEqual([]);
  });

  it('pulls the list when it is given no list: one request, the golden file set', async () => {
    const { library, tenant } = instance();

    const result = await library.email.template.pullEmailTemplatesConfig();

    expect(tenant.seen()).toEqual([LIST_URL]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
  });

  it('says in the generated help that select is a list of names that is left out for all of the templates, and names no command line', () => {
    const doc = helpOf('pullEmailTemplatesConfig');

    expect(doc?.signature).toBe(
      'pullEmailTemplatesConfig(select?: string[]): Promise<PullResult>'
    );
    expect(doc?.params.map((p) => p.name)).toEqual(['select']);
    expect(doc?.params[0].description).toMatch(/^Optional\./);
    expect(JSON.stringify(doc)).not.toMatch(COMMAND_LINE_WORDS);
  });

  it('names in the generated help the read that sends the requests, and every rule that refuses a name, the one of the semicolon included', () => {
    const description = helpOf('pullEmailTemplatesConfig')?.description ?? '';

    expect(description).toContain('`readEmailTemplate`');
    expect(description).toContain('`;x`, `.;x`, `..;x`');
    for (const refused of ['`.` or `..`', 'a slash', 'a backslash', '`${`']) {
      expect(description).toContain(refused);
    }
  });
});
