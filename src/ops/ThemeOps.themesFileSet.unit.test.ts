/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ThemeOps.themesFileSet
 *
 * The themes as a file set (`pullThemesConfig`, `pushThemesConfig`, `splitThemesConfig` and `mergeThemesConfig` in
 * `src/ops/ThemeOps.ts`). The themes of every realm are one entity of IDM, `ui/themerealm`, so a pull is one read of it for each
 * realm and a push is one read and one write of it for each realm, however many themes the realm has. A theme is a folder,
 * `realms/<realm>/themes/<name>/`, with its JSON and the pages that were taken out of it (`<member>.html`, or
 * `<member>/<locale>.html` for a page that has a text for each locale); the two script tags are base64 in the tenant and are
 * text in the file.
 *
 * Hermetic: made-up themes, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AxiosError, AxiosHeaders } from 'axios';
import { FrodoLib } from '../lib/FrodoLib';
import {
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type RoutedTenant,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  countingReader,
  everythingOf,
  facadePaths,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { FrodoError } from './FrodoError';
import {
  mergeThemesConfig,
  pullThemesConfig,
  pushThemesConfig,
  splitThemesConfig,
  themesConfigType,
} from './ThemeOps';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'themes'
);
/** The themes of the golden folder, by realm, as the tenant holds them. */
const ENTITIES: Record<string, Record<string, unknown>[]> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);
/** The files of the golden folder, as the pull writes them. */
const goldenFiles = (): Record<string, string> =>
  Object.fromEntries(
    splitThemesConfig({ themes: ENTITIES }).fileSet.files.map((file) => [
      file.path,
      file.content,
    ])
  );

const PAGE_MEMBERS = [
  'accountFooter',
  'journeyFooter',
  'journeyHeader',
  'journeyJustifiedContent',
];
const SCRIPT_TAG_MEMBERS = ['journeyFooterScriptTag', 'accountFooterScriptTag'];
const withNewline = (text: string) =>
  text.endsWith('\n') ? text : `${text}\n`;
/**
 * A theme after a trip through a file set: the one change of the files is that a page that is not empty ends with a newline (the
 * script tags, which the tenant holds as base64, are encoded again with it).
 */
const afterTrip = (theme: Record<string, unknown>): Record<string, unknown> => {
  const result = { ...theme };
  for (const member of [...PAGE_MEMBERS, ...SCRIPT_TAG_MEMBERS]) {
    const value = theme[member];
    if (!value) continue;
    const encoded = SCRIPT_TAG_MEMBERS.includes(member);
    const tripped = (text: string) =>
      encoded
        ? Buffer.from(
            withNewline(Buffer.from(text, 'base64').toString())
          ).toString('base64')
        : withNewline(text);
    result[member] =
      typeof value === 'string'
        ? tripped(value)
        : Object.fromEntries(
            Object.entries(value as Record<string, string>).map(([k, v]) => [
              k,
              tripped(v),
            ])
          );
  }
  return result;
};

const ENTITY = '/openidm/config/ui/themerealm';
const READ = `GET ${ENTITY}`;
const WRITE = `PUT ${ENTITY}`;
const stored = (realm: Record<string, unknown[]>) => ({
  _id: 'ui/themerealm',
  realm,
});
/**
 * A tenant that holds the themes given, keeps what it is sent (the answer of a read is a copy of what it holds, so that a function
 * that changes what it read cannot change the tenant), answers a write with what it was sent, and lists the realms alpha and bravo.
 */
const tenantOf = (
  realm: Record<string, unknown[]> = ENTITIES,
  more: Record<string, never> = {},
  options: { scope?: string; deployment?: string } = {}
): RoutedTenant & { held(): Record<string, any[]> } => {
  let current: unknown = stored(structuredClone(realm));
  const tenant = routedTenant(
    {
      [REALMS_ROUTE]: realmsAnswer('alpha', 'bravo'),
      [READ]: () => ({ data: structuredClone(current) as never }),
      [WRITE]: ({ body }) => {
        current = structuredClone(body);
        return { data: body as never };
      },
      ...more,
    },
    options
  );
  return Object.assign(tenant, {
    held: () => (current as { realm: Record<string, any[]> }).realm,
  });
};
/** The body of the writes that a tenant saw. */
const writtenBodies = (tenant: RoutedTenant) =>
  tenant
    .requests()
    .filter(({ method }) => method === 'PUT')
    .map(({ body }) => body as { realm: Record<string, any[]> });

const file = (members: Record<string, unknown>) =>
  `${JSON.stringify(members, null, 2)}\n`;
/** The files of one theme, as a pull writes them. */
const themeFiles = (
  realm: string,
  name: string,
  members: Record<string, unknown>,
  pages: Record<string, string> = {}
): Record<string, string> => ({
  [`realms/${realm}/themes/${name}/${name}.json`]: file(members),
  ...Object.fromEntries(
    Object.entries(pages).map(([path, text]) => [
      `realms/${realm}/themes/${name}/${path}`,
      text,
    ])
  ),
});

describe('the descriptor', () => {
  it('lists the themes: a type of the realms, static, for Cloud and ForgeOps, in the places of the full pull and of the static push that the plan names', () => {
    expect(themesConfigType).toEqual({
      key: 'themes',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 290,
      importOrder: 220,
      pull: pullThemesConfig,
      push: pushThemesConfig,
      secrets: 'pending',
    });
  });
});

describe('the golden folder', () => {
  it('is what a split of the themes of the tenant gives, byte for byte, with no finding', () => {
    const result = splitThemesConfig({ themes: ENTITIES });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('is what a pull of a tenant gives: one request for the list of realms and one read of the themes for each realm', async () => {
    const tenant = tenantOf();

    const result = await pullThemesConfig({ state: tenant.state });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(tenant.seen()).toEqual([REALMS_ROUTE, READ, READ]);
  });

  it('is the same for a second pull, whatever order the tenant lists the themes in', async () => {
    const reversed = Object.fromEntries(
      Object.entries(ENTITIES).map(([realm, themes]) => [
        realm,
        [...themes].reverse(),
      ])
    );

    const first = await pullThemesConfig({ state: tenantOf().state });
    const second = await pullThemesConfig({ state: tenantOf(reversed).state });

    expect(second.fileSet).toEqual(first.fileSet);
  });

  it('is a push that sends the themes back as the tenant holds them, in one read and one write for each realm', async () => {
    const files = goldenFiles();
    const tenant = tenantOf({ alpha: [], bravo: [] });

    const outcomes = await pushThemesConfig({
      reader: readerOf(files),
      state: tenant.state,
    });

    expect(outcomes.map(({ error }) => error)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(tenant.seen()).toEqual([READ, WRITE, READ, WRITE]);
    // the themes of a realm that were there keep their places and the new ones follow, in the order of the folder names
    expect(tenant.held()).toEqual({
      alpha: [ENTITIES.alpha[1], ENTITIES.alpha[0]].map(afterTrip),
      bravo: ENTITIES.bravo.map(afterTrip),
    });
  });
});

describe('the facade', () => {
  it('has the pull and the push of the themes, and not the split and the merge', () => {
    const library = FrodoLib({
      host: 'https://openam-facade-theme.example.com/am',
      deploymentType: 'cloud',
    });

    const paths = facadePaths(library).filter((path) =>
      path.startsWith('theme.')
    );

    expect(paths).toContain('theme.pullThemesConfig');
    expect(paths).toContain('theme.pushThemesConfig');
    expect(paths.filter((path) => /split|merge/i.test(path))).toEqual([]);
  });

  it('goes to the host of the instance that it is called on', async () => {
    const library = FrodoLib({
      host: 'https://openam-facade-theme-2.example.com/am',
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta({
      access_token: 'sample-bearer-token',
      token_type: 'Bearer',
      scope: 'fr:am:* fr:idm:*',
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    const tenant = tenantOf();
    // the routes of a tenant are keyed by path, and the host of the instance is not the one of the tenant: the adapter is shared
    const result = await library.theme.pullThemesConfig('alpha');

    expect(result.fileSet.files.map(({ path }) => path)).toContain(
      'realms/alpha/themes/Zion Light/Zion Light.json'
    );
    expect(tenant.seen()).toEqual([READ]);
  });
});

describe('the layout of a theme', () => {
  const theme = (members: Record<string, unknown>) => ({
    _id: 'theme-1',
    name: 'Zion',
    ...members,
  });
  const split = (...themes: unknown[]) =>
    splitThemesConfig({ themes: { alpha: themes } });
  const paths = (themes: unknown[]) =>
    split(...themes).fileSet.files.map(({ path }) => path);

  it('takes a text page into <member>.html and an object of texts into <member>/<locale>.html, and the JSON refers to each file', () => {
    const result = split(
      theme({
        journeyFooter: '<p>x</p>',
        journeyHeader: { en: '<p>e</p>', 'fr-CA': '<p>f</p>' },
      })
    );

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/alpha/themes/Zion/Zion.json',
      'realms/alpha/themes/Zion/journeyFooter.html',
      'realms/alpha/themes/Zion/journeyHeader/en.html',
      'realms/alpha/themes/Zion/journeyHeader/fr-CA.html',
    ]);
    const json = JSON.parse(result.fileSet.files[0].content);
    expect(json.journeyFooter).toEqual({ file: 'journeyFooter.html' });
    expect(json.journeyHeader).toEqual({
      en: { file: 'journeyHeader/en.html' },
      'fr-CA': { file: 'journeyHeader/fr-CA.html' },
    });
  });

  it('gives no file and no reference for an empty page or none: the JSON keeps what it held', () => {
    const result = split(
      theme({
        journeyFooter: '',
        accountFooter: null,
        journeyJustifiedContent: undefined,
      })
    );

    expect(result.fileSet.files).toHaveLength(1);
    expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
      _id: 'theme-1',
      name: 'Zion',
      journeyFooter: '',
      accountFooter: null,
    });
  });

  it('writes the two script tags decoded, and a script tag that is not base64 as it is', () => {
    const result = split(
      theme({
        journeyFooterScriptTag: Buffer.from('<script>a()</script>').toString(
          'base64'
        ),
        accountFooterScriptTag: '<script>b()</script>',
      })
    );

    const byPath = Object.fromEntries(
      result.fileSet.files.map((f) => [f.path, f.content])
    );
    expect(byPath['realms/alpha/themes/Zion/journeyFooterScriptTag.html']).toBe(
      '<script>a()</script>\n'
    );
    expect(byPath['realms/alpha/themes/Zion/accountFooterScriptTag.html']).toBe(
      '<script>b()</script>\n'
    );
  });

  it('writes the pages as they are, and escapes every ${ of the JSON, so that a push reads it as text', () => {
    const result = split(
      theme({
        journeyFooter: '<p>${year}</p>',
        logo: 'https://${HOST}/logo.svg',
      })
    );

    expect(result.fileSet.files[1].content).toBe('<p>${year}</p>\n');
    expect(result.fileSet.files[0].content).toContain(
      'https://\\\\${HOST}/logo'
    );
  });

  it('writes the file of a theme by its name with every character of a path as %XX, and the folder of the root realm as root', () => {
    const result = splitThemesConfig({
      themes: { '/': [theme({ name: 'a/b' })] },
    });

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/root/themes/a%2Fb/a%2Fb.json',
    ]);
  });

  it('writes the file of a page by its locale as it writes every name of a file: a character of a path is %XX', () => {
    const result = split(
      theme({
        journeyHeader: {
          'a/b': '<p>1</p>',
          '../../evil': '<p>2</p>',
          en: '<p>3</p>',
        },
      })
    );

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/alpha/themes/Zion/Zion.json',
      'realms/alpha/themes/Zion/journeyHeader/..%2F..%2Fevil.html',
      'realms/alpha/themes/Zion/journeyHeader/a%2Fb.html',
      'realms/alpha/themes/Zion/journeyHeader/en.html',
    ]);
    expect(
      JSON.parse(result.fileSet.files[0].content).journeyHeader['a/b']
    ).toEqual({ file: 'journeyHeader/a%2Fb.html' });
  });

  it('writes two realms whose names differ only in case as one folder: the later realm is a collision and leaves no file', () => {
    const result = splitThemesConfig({
      themes: { Alpha: [theme({})], alpha: [theme({ _id: 'other' })] },
    });

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/Alpha/themes/Zion/Zion.json',
    ]);
    expect(result.fileSet.ownedFolders).toEqual(['realms/Alpha/themes']);
    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'alpha',
        firstId: 'Alpha',
        message: expect.any(String),
      },
    ]);
  });

  it('cuts the name of a theme that is too long, with the room that the ending .json takes: no name of a file or of a folder is more than 255 bytes', () => {
    for (let length = 240; length <= 262; length += 1) {
      const name = 'n'.repeat(length);

      const result = split(theme({ name, journeyFooter: '<p>x</p>' }));

      expect(result.findings).toEqual([]);
      expect(result.fileSet.files).toHaveLength(2);
      for (const { path } of result.fileSet.files) {
        for (const segment of path.split('/')) {
          expect(Buffer.byteLength(segment)).toBeLessThanOrEqual(255);
        }
      }
    }
    const [json] = split(theme({ name: 'n'.repeat(251) })).fileSet.files;
    expect(json.path).not.toContain('n'.repeat(251));
    expect(JSON.parse(json.content).name).toBe('n'.repeat(251));
  });

  it('cuts the name of a page by a locale that is too long, with the room that the ending .html takes: no name of a file or of a folder is more than 255 bytes, and the JSON refers to the file', () => {
    for (let length = 240; length <= 262; length += 1) {
      const locale = 'l'.repeat(length);

      const result = split(theme({ journeyHeader: { [locale]: '<p>x</p>' } }));

      expect(result.findings).toEqual([]);
      expect(result.fileSet.files).toHaveLength(2);
      for (const { path } of result.fileSet.files) {
        for (const segment of path.split('/')) {
          expect(Buffer.byteLength(segment)).toBeLessThanOrEqual(255);
        }
      }
      const reference = JSON.parse(result.fileSet.files[0].content)
        .journeyHeader[locale].file;
      expect(result.fileSet.files[1].path).toBe(
        `realms/alpha/themes/Zion/${reference}`
      );
    }
    const [, page] = split(
      theme({ journeyHeader: { ['l'.repeat(251)]: '<p>x</p>' } })
    ).fileSet.files;
    expect(page.path).not.toContain('l'.repeat(251));
  });

  it('leaves out _rev and the modified properties, and keeps every other member', () => {
    const result = split(
      theme({ _rev: '7', lastModifiedBy: 'x', other: [1, { a: 2 }] })
    );

    expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
      _id: 'theme-1',
      name: 'Zion',
      other: [1, { a: 2 }],
    });
  });

  it('does not change what the tenant answered', () => {
    const answered = { alpha: [theme({ journeyFooter: { en: '<p>e</p>' } })] };
    const before = JSON.stringify(answered);

    splitThemesConfig({ themes: answered });

    expect(JSON.stringify(answered)).toBe(before);
  });

  describe('a theme that cannot be written is a finding, and the others are written', () => {
    it('with no _id that is a text: unreadable, no id is made up, and the folder is not owned', () => {
      const result = split(theme({}), { name: 'No id' }, { _id: 7, name: 'x' });

      expect(paths([theme({})])).toHaveLength(1);
      expect(result.fileSet.files).toHaveLength(1);
      expect(result.findings.map(({ kind }) => kind)).toEqual([
        'unreadable',
        'unreadable',
      ]);
      expect(result.fileSet.ownedFolders).toEqual([]);
    });

    it('with no name that is a text: refused', () => {
      const result = split({ _id: 'x', name: 3 });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id: 'alpha/x',
          message: expect.stringContaining('name'),
        },
      ]);
    });

    it('with a name that is an empty text: refused as well, and the others are written', () => {
      const result = split({ _id: 'x', name: '' }, theme({}));

      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        'realms/alpha/themes/Zion/Zion.json',
      ]);
      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id: 'alpha/x',
          message: expect.stringContaining('name'),
        },
      ]);
    });

    it('with a page of a member that is neither a text nor an object of texts: refused', () => {
      const result = split(
        theme({ journeyFooter: 3 }),
        theme({ _id: 'two', name: 'Two', journeyHeader: { en: 4 } }),
        theme({ _id: 'three', name: 'Three', accountFooter: ['x'] })
      );

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map(({ kind }) => kind)).toEqual([
        'refused',
        'refused',
        'refused',
      ]);
    });

    it('with a locale named __proto__: refused, because the file would not be named by the JSON', () => {
      const header = JSON.parse('{"__proto__": "<p>x</p>"}');

      const result = split(theme({ journeyHeader: header }));

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id: 'alpha/theme-1',
          message: expect.stringContaining('__proto__'),
        },
      ]);
    });

    it('with the name of another theme in other case: a collision for the later one', () => {
      const result = split(
        theme({ _id: 'a', name: 'Zion' }),
        theme({ _id: 'b', name: 'ZION' })
      );

      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: 'alpha/b',
          firstId: 'alpha/a',
          message: expect.any(String),
        },
      ]);
      expect(result.fileSet.files).toHaveLength(1);
    });

    it('with a realm that is not a name: the realm is refused and leaves no file', () => {
      const result = splitThemesConfig({
        themes: { '..': [theme({})], alpha: [theme({})] },
      });

      expect(result.findings).toEqual([
        { kind: 'refused', id: '..', message: expect.any(String) },
      ]);
      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        'realms/alpha/themes/Zion/Zion.json',
      ]);
    });
  });
});

describe('the pull', () => {
  it('reads the themes of the realm that was asked for, and does not ask the tenant for its realms', async () => {
    const tenant = tenantOf();

    const result = await pullThemesConfig({
      realm: 'bravo',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([READ]);
    expect(result.fileSet.ownedFolders).toEqual(['realms/bravo/themes']);
    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'realms/bravo/themes/Bravo Default/Bravo Default.json',
      'realms/bravo/themes/Bravo Default/journeyJustifiedContent.html',
    ]);
  });

  it('sends no request for the root realm of a Cloud deployment, and says so', async () => {
    const tenant = tenantOf();

    const result = await pullThemesConfig({ realm: '/', state: tenant.state });

    expect(tenant.seen()).toEqual([]);
    expect(result.fileSet.files).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(result.findings).toEqual([
      { kind: 'notice', id: 'root', message: expect.any(String) },
    ]);
  });

  it('leaves the root realm out of the realms of a Cloud deployment, and pulls it on ForgeOps', async () => {
    const cloud = routedTenant({
      [REALMS_ROUTE]: realmsAnswer('/', 'alpha'),
      [READ]: { data: stored({ '/': [], alpha: [] }) },
    });
    const forgeops = routedTenant(
      {
        [REALMS_ROUTE]: realmsAnswer('/', 'alpha'),
        [READ]: { data: stored({ '/': [], alpha: [] }) },
      },
      { deployment: 'forgeops' }
    );

    const onCloud = await pullThemesConfig({ state: cloud.state });
    const onForgeops = await pullThemesConfig({ state: forgeops.state });

    expect(onCloud.fileSet.ownedFolders).toEqual(['realms/alpha/themes']);
    expect(onForgeops.fileSet.ownedFolders).toEqual([
      'realms/alpha/themes',
      'realms/root/themes',
    ]);
  });

  it('is one finding that names the list when the realms cannot be read, and reads nothing else', async () => {
    const tenant = tenantOf(ENTITIES, {
      [REALMS_ROUTE]: { status: 500, data: { message: 'down' } } as never,
    });

    const result = await pullThemesConfig({ state: tenant.state });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'realms',
        message: 'the list of realms could not be read (HTTP 500)',
      },
    ]);
    expect(result.fileSet.files).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(tenant.seen()).toEqual([REALMS_ROUTE]);
  });

  it('is a finding of the realm, with its status, when the read of a realm fails: the realm leaves no file and no owned folder, and the others are pulled', async () => {
    let reads = 0;
    const tenant = tenantOf(ENTITIES, {
      [READ]: () => {
        reads += 1;
        return reads === 2
          ? { status: 500, data: { message: 'down' } }
          : { data: stored(ENTITIES) };
      },
    } as never);

    const result = await pullThemesConfig({ state: tenant.state });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'bravo',
        message: 'the realm could not be read (HTTP 500)',
      },
    ]);
    expect(result.fileSet.ownedFolders).toEqual(['realms/alpha/themes']);
    expect(
      result.fileSet.files.every(({ path }) =>
        path.startsWith('realms/alpha/themes/')
      )
    ).toBe(true);
  });

  it('sends no request for a realm that is not a name', async () => {
    const tenant = tenantOf();

    const result = await pullThemesConfig({ realm: '..', state: tenant.state });

    expect(tenant.seen()).toEqual([]);
    expect(result.findings).toEqual([
      { kind: 'refused', id: '..', message: expect.any(String) },
    ]);
  });

  it('skips an entry of the list of themes that is null, as the read of the themes does', async () => {
    const tenant = tenantOf({
      alpha: [null as never, ENTITIES.alpha[1]],
    });

    const result = await pullThemesConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files.map(({ path }) => path)).toContain(
      'realms/alpha/themes/Neo Dark/Neo Dark.json'
    );
  });

  it('puts the realm that the state had back, and leaves the themes of the other realms alone', async () => {
    const tenant = tenantOf();
    tenant.state.setRealm('bravo');

    await pullThemesConfig({ realm: 'alpha', state: tenant.state });

    expect(tenant.state.getRealm()).toBe('bravo');
  });
});

describe('the merge', () => {
  it('gives back what the tenant held: the pages are put into the themes, the script tags are encoded again, and a ${ of the file is the text it was', async () => {
    const answered = {
      alpha: [
        {
          ...(ENTITIES.alpha[0] as object),
          logo: 'https://${HOST}/logo.svg',
        },
        ENTITIES.alpha[1],
      ],
      bravo: ENTITIES.bravo,
    };
    const files = Object.fromEntries(
      splitThemesConfig({ themes: answered }).fileSet.files.map((f) => [
        f.path,
        f.content,
      ])
    );

    const merged = await mergeThemesConfig({
      reader: readerOf(files),
      state: tenantOf().state,
    });

    expect(Object.keys(merged)).toEqual(['alpha', 'bravo']);
    // the folders are in the order of their names
    expect(merged.alpha.map(({ object }) => object)).toEqual([
      afterTrip(answered.alpha[1] as Record<string, unknown>),
      afterTrip(answered.alpha[0] as Record<string, unknown>),
    ]);
    expect(merged.bravo.map(({ object }) => object)).toEqual(
      answered.bravo.map(afterTrip)
    );
    // the engine ends a page with a newline: that is the one difference that the file may have, and the page is read back with it
  });

  it('fills the placeholders of the JSON from the state, and leaves the pages alone', async () => {
    const tenant = tenantOf();
    tenant.state.setEnv('HOST', 'zion.example.com');
    const files = themeFiles(
      'alpha',
      'Zion',
      {
        _id: 'one',
        name: 'Zion',
        logo: 'https://${HOST}/logo.svg',
        journeyFooter: { file: 'journeyFooter.html' },
      },
      { 'journeyFooter.html': '<p>${HOST}</p>' }
    );

    const merged = await mergeThemesConfig({
      reader: readerOf(files),
      state: tenant.state,
    });

    expect(merged.alpha[0].object).toEqual({
      _id: 'one',
      name: 'Zion',
      logo: 'https://zion.example.com/logo.svg',
      journeyFooter: '<p>${HOST}</p>',
    });
  });

  it('refuses a folder whose JSON refers to a page that is not there, and says nothing of the theme in the error', async () => {
    const files = {
      ...themeFiles('alpha', 'Zion', {
        _id: 'one-id',
        name: 'Zion',
        journeyFooter: { file: 'journeyFooter.html' },
      }),
      ...themeFiles('alpha', 'Neo', { _id: 'two-id', name: 'Neo' }),
    };

    const merged = await mergeThemesConfig({
      reader: readerOf(files),
      state: tenantOf().state,
    });

    expect(merged.alpha.map(({ error }) => Boolean(error))).toEqual([
      false,
      true,
    ]);
    expect(
      reachableTextOf(merged.alpha.map(({ error }) => error))
    ).not.toContain('one-id');
  });

  it('refuses a reference that leaves the folder of the theme, and one that is not a text', async () => {
    const files = {
      ...themeFiles('alpha', 'A', {
        _id: 'a',
        name: 'A',
        journeyFooter: { file: '../B/B.json' },
      }),
      ...themeFiles('alpha', 'B', {
        _id: 'b',
        name: 'B',
        journeyHeader: { en: { file: 3 } },
      }),
      ...themeFiles('alpha', 'C', {
        _id: 'c',
        name: 'C',
        accountFooter: ['x'],
      }),
    };

    const merged = await mergeThemesConfig({
      reader: readerOf(files),
      state: tenantOf().state,
    });

    expect(merged.alpha.map(({ error }) => Boolean(error))).toEqual([
      true,
      true,
      true,
    ]);
  });

  it('refuses a locale named __proto__ in a reference', async () => {
    const files = themeFiles(
      'alpha',
      'A',
      { _id: 'a', name: 'A' },
      { 'journeyHeader/en.html': '<p>x</p>' }
    );
    files['realms/alpha/themes/A/A.json'] =
      '{"_id":"a","name":"A","journeyHeader":{"__proto__":{"file":"journeyHeader/en.html"}}}\n';

    const merged = await mergeThemesConfig({
      reader: readerOf(files),
      state: tenantOf().state,
    });

    expect(merged.alpha[0].error).toBeInstanceOf(Error);
    expect(merged.alpha[0].object).toBeUndefined();
  });

  it('sends a page that is a text in the JSON as it is, and does not read a file that nothing refers to', async () => {
    const files = {
      ...themeFiles(
        'alpha',
        'A',
        { _id: 'a', name: 'A', journeyFooter: '<p>inline</p>' },
        { 'notes.txt': 'not a page' }
      ),
    };
    const { reader, asked } = countingReader(files);

    const merged = await mergeThemesConfig({
      reader,
      state: tenantOf().state,
    });

    expect(merged.alpha[0].object).toEqual({
      _id: 'a',
      name: 'A',
      journeyFooter: '<p>inline</p>',
    });
    expect(asked.read).toEqual(['realms/alpha/themes/A/A.json']);
  });

  it('reads only the realm that was asked for', async () => {
    const { reader, asked } = countingReader(goldenFiles());

    const merged = await mergeThemesConfig({
      reader,
      realm: 'bravo',
      state: tenantOf().state,
    });

    expect(Object.keys(merged)).toEqual(['bravo']);
    expect(asked.read.every((path) => path.startsWith('realms/bravo/'))).toBe(
      true
    );
  });

  it('is an error of the realm, and not of the others, when the reader cannot list the folder of its themes', async () => {
    const files = goldenFiles();
    const inner = readerOf(files);
    const reader = {
      readFile: inner.readFile,
      listDirectory: async (path: string) => {
        if (path === 'realms/alpha/themes') throw new Error('cannot list');
        return inner.listDirectory(path);
      },
    };

    const merged = await mergeThemesConfig({
      reader,
      state: tenantOf().state,
    });

    expect(merged.alpha).toHaveLength(1);
    expect(merged.alpha[0].error).toBeInstanceOf(FrodoError);
    expect(merged.bravo.map(({ error }) => error)).toEqual([undefined]);
  });
});

describe('the push', () => {
  const push = (
    tenant: RoutedTenant,
    files: Record<string, string>,
    realm?: string
  ) =>
    pushThemesConfig({ reader: readerOf(files), realm, state: tenant.state });

  it('sends one read and one write for each realm, however many themes the realm has, and none for the themes one by one', async () => {
    const many = Object.fromEntries(
      [1, 2, 3, 4, 5].flatMap((n) =>
        Object.entries(
          themeFiles('alpha', `T${n}`, { _id: `id-${n}`, name: `T${n}` })
        )
      )
    );
    const tenant = tenantOf({ alpha: [], bravo: [] });

    const outcomes = await push(tenant, many);

    expect(outcomes.map(({ id }) => id)).toEqual([
      'alpha/id-1',
      'alpha/id-2',
      'alpha/id-3',
      'alpha/id-4',
      'alpha/id-5',
    ]);
    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(tenant.seen()).toEqual([READ, WRITE]);
  });

  it('replaces the theme with the id of one that the realm has, adds the others, removes none, and leaves the other realms as they are', async () => {
    const tenant = tenantOf({
      alpha: [
        { _id: 'keep', name: 'Keep', isDefault: false },
        { _id: 'id-1', name: 'Old name', isDefault: false },
      ],
      bravo: [{ _id: 'b', name: 'Bravo', isDefault: true }],
    });
    const files = themeFiles('alpha', 'New', {
      _id: 'id-1',
      name: 'New name',
      isDefault: false,
    });

    await push(tenant, files);

    expect(writtenBodies(tenant)[0].realm).toEqual({
      alpha: [
        { _id: 'keep', name: 'Keep', isDefault: false },
        { _id: 'id-1', name: 'New name', isDefault: false },
      ],
      bravo: [{ _id: 'b', name: 'Bravo', isDefault: true }],
    });
  });

  it('makes the theme of the file the only default theme of the realm when it is the default, and leaves the other realms alone', async () => {
    const tenant = tenantOf({
      alpha: [
        { _id: 'old', name: 'Old', isDefault: true },
        { _id: 'other', name: 'Other', isDefault: false },
      ],
      bravo: [{ _id: 'b', name: 'Bravo', isDefault: true }],
    });
    const files = themeFiles('alpha', 'Zion', {
      _id: 'zion',
      name: 'Zion',
      isDefault: true,
    });

    await push(tenant, files, 'alpha');

    const { realm } = writtenBodies(tenant)[0];
    expect(realm.alpha.map(({ _id, isDefault }) => [_id, isDefault])).toEqual([
      ['old', false],
      ['other', false],
      ['zion', true],
    ]);
    expect(realm.bravo[0].isDefault).toBe(true);
  });

  it('puts the pages into the themes and encodes the two script tags as base64 again', async () => {
    const tenant = tenantOf({ alpha: [], bravo: [] });
    const files = themeFiles(
      'alpha',
      'Zion',
      {
        _id: 'zion',
        name: 'Zion',
        journeyFooter: { file: 'journeyFooter.html' },
        journeyHeader: { en: { file: 'journeyHeader/en.html' } },
        journeyFooterScriptTag: { file: 'journeyFooterScriptTag.html' },
      },
      {
        'journeyFooter.html': '<p>footer</p>\n',
        'journeyHeader/en.html': '<p>header</p>\n',
        'journeyFooterScriptTag.html': '<script>x()</script>\n',
      }
    );

    await push(tenant, files);

    const [written] = writtenBodies(tenant)[0].realm.alpha;
    expect(written.journeyFooter).toBe('<p>footer</p>\n');
    expect(written.journeyHeader).toEqual({ en: '<p>header</p>\n' });
    expect(
      Buffer.from(written.journeyFooterScriptTag, 'base64').toString()
    ).toBe('<script>x()</script>\n');
  });

  it('pushes the one realm that was asked for, with one read and one write, and asks the tenant for no realm', async () => {
    const tenant = tenantOf({ alpha: [], bravo: [] });

    const outcomes = await push(tenant, goldenFiles(), 'bravo');

    expect(outcomes.map(({ id }) => id)).toEqual([
      `bravo/${(ENTITIES.bravo[0] as { _id: string })._id}`,
    ]);
    expect(tenant.seen()).toEqual([READ, WRITE]);
    expect(writtenBodies(tenant)[0].realm.bravo).toEqual(
      ENTITIES.bravo.map(afterTrip)
    );
    expect(writtenBodies(tenant)[0].realm.alpha).toEqual([]);
  });

  it('never pushes the root realm of a Cloud deployment, and pushes it on ForgeOps', async () => {
    const files = themeFiles('root', 'Root', { _id: 'r', name: 'Root' });
    const cloud = tenantOf({ '/': [] });
    const forgeops = tenantOf({ '/': [] }, {}, { deployment: 'forgeops' });

    const onCloud = await push(cloud, files);
    const onForgeops = await push(forgeops, files);

    expect(onCloud).toEqual([]);
    expect(cloud.seen()).toEqual([]);
    expect(onForgeops.map(({ id }) => id)).toEqual(['root/r']);
    expect(writtenBodies(forgeops)[0].realm['/'][0]._id).toBe('r');
  });

  it('sends nothing, and gives no outcome, for a file set that has no realm', async () => {
    const tenant = tenantOf();

    const outcomes = await push(tenant, { 'kba/other.json': '{}' });

    expect(outcomes).toEqual([]);
    expect(tenant.seen()).toEqual([]);
  });

  it('gives the failure of the write as the error of every theme of the realm, writes the other realm, and does not throw', async () => {
    let writes = 0;
    const tenant = tenantOf({ alpha: [], bravo: [] }, {
      [WRITE]: ({ body }) => {
        writes += 1;
        return writes === 1
          ? { status: 500, data: { message: 'down' } }
          : { data: body };
      },
    } as never);

    const outcomes = await push(tenant, goldenFiles());

    expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
      [expect.stringMatching(/^alpha\//), true],
      [expect.stringMatching(/^alpha\//), true],
      [expect.stringMatching(/^bravo\//), false],
    ]);
    expect(reachableTextOf(outcomes)).not.toContain('sample-bearer-token');
    expect(reachableTextOf(outcomes)).not.toContain('Bearer');
    expect(tenant.seen().filter((line) => line === WRITE)).toHaveLength(2);
  });

  describe('an id that is the name of a member of every object is an id like any other', () => {
    it.each(['__proto__', 'toString', 'constructor', 'hasOwnProperty'])(
      'writes a theme with the id %s, and keeps a stored theme with that id',
      async (id) => {
        const tenant = tenantOf({
          alpha: [
            { _id: id, name: 'Stored', isDefault: false },
            { _id: 'keep', name: 'Keep', isDefault: false },
          ],
          bravo: [],
        });
        const files = {
          ...themeFiles('alpha', 'New', { _id: 'new', name: 'New' }),
          ...themeFiles('alpha', 'Other', { _id: 'other', name: 'Other' }),
        };

        const outcomes = await push(tenant, files, 'alpha');

        expect(outcomes.filter(({ error }) => error)).toEqual([]);
        expect(
          writtenBodies(tenant)[0].realm.alpha.map(({ _id, name }) => [
            _id,
            name,
          ])
        ).toEqual([
          [id, 'Stored'],
          ['keep', 'Keep'],
          ['new', 'New'],
          ['other', 'Other'],
        ]);
      }
    );

    it.each(['__proto__', 'toString', 'constructor'])(
      'replaces the stored theme with the id %s by the theme of the file, and writes it when the realm has none',
      async (id) => {
        const files = themeFiles('alpha', 'Zion', { _id: id, name: 'Zion' });
        // one tenant after the other: a tenant takes the adapter of axios
        for (const held of [
          [{ _id: id, name: 'Stored', isDefault: false }],
          [],
        ]) {
          const tenant = tenantOf({ alpha: held, bravo: [] });

          const outcomes = await push(tenant, files, 'alpha');

          expect(outcomes.filter(({ error }) => error)).toEqual([]);
          expect(writtenBodies(tenant)).toHaveLength(1);
          expect(
            writtenBodies(tenant)[0].realm.alpha.map(({ _id, name }) => [
              _id,
              name,
            ])
          ).toEqual([[id, 'Zion']]);
        }
      }
    );
  });

  describe('the default theme', () => {
    it('is the one of the file when it replaces a stored theme and another stored theme that the files do not have was the default', async () => {
      const tenant = tenantOf({
        alpha: [
          { _id: 'a', name: 'A', isDefault: true },
          { _id: 'b', name: 'B', isDefault: false },
        ],
        bravo: [],
      });
      const files = themeFiles('alpha', 'B', {
        _id: 'b',
        name: 'B',
        isDefault: true,
      });

      await push(tenant, files, 'alpha');

      expect(
        writtenBodies(tenant)[0].realm.alpha.map(({ _id, isDefault }) => [
          _id,
          isDefault,
        ])
      ).toEqual([
        ['a', false],
        ['b', true],
      ]);
    });

    it('is the last default theme that the write meets: the stored themes in their order, then the added ones in the order of the folder names', async () => {
      const tenant = tenantOf({
        alpha: [{ _id: 'C', name: 'C', isDefault: true }],
        bravo: [],
      });
      const files = {
        ...themeFiles('alpha', 'A', { _id: 'A', name: 'A', isDefault: true }),
        ...themeFiles('alpha', 'B', { _id: 'B', name: 'B', isDefault: true }),
        ...themeFiles('alpha', 'C', { _id: 'C', name: 'C', isDefault: true }),
      };

      await push(tenant, files, 'alpha');

      expect(
        writtenBodies(tenant)[0].realm.alpha.map(({ _id, isDefault }) => [
          _id,
          isDefault,
        ])
      ).toEqual([
        ['C', false],
        ['A', false],
        ['B', true],
      ]);
    });
  });

  it('does not judge the name of a theme, only its _id: a theme whose name is the empty text, which a pull never writes, is pushed as it is', async () => {
    const tenant = tenantOf({ alpha: [], bravo: [] });
    const files = themeFiles('alpha', 'Empty', { _id: 'empty', name: '' });
    const pulled = splitThemesConfig({
      themes: { alpha: [{ _id: 'empty', name: '' }] },
    });

    const outcomes = await push(tenant, files, 'alpha');

    expect(pulled.fileSet.files).toEqual([]);
    expect(pulled.findings.map(({ kind }) => kind)).toEqual(['refused']);
    expect(outcomes).toEqual([{ id: 'alpha/empty' }]);
    expect(writtenBodies(tenant)[0].realm.alpha).toEqual([
      { _id: 'empty', name: '' },
    ]);
  });

  describe('a reader that fails with the error of a request leaves nothing of the request in what the push gives back', () => {
    const TOKEN = 'SECRET-TOKEN-XYZ';
    const BODY = 'SECRET-BODY';
    /** The error that a reader on a remote store throws: the request of axios, with its headers and its body. */
    const requestError = () =>
      new AxiosError('remote store failed', 'ERR_BAD_RESPONSE', {
        headers: new AxiosHeaders({ Authorization: `Bearer ${TOKEN}` }),
        url: 'https://store.example.com/files',
        method: 'get',
        data: JSON.stringify({ body: BODY }),
      } as never);
    const SET = {
      ...themeFiles(
        'alpha',
        'A',
        { _id: 'a', name: 'A', journeyFooter: { file: 'f.html' } },
        { 'f.html': '<p>x</p>' }
      ),
      ...themeFiles('alpha', 'B', { _id: 'b', name: 'B' }),
    };
    const failingAt = (
      op: 'list' | 'read',
      path: string,
      thrown: unknown[]
    ) => {
      const inner = readerOf(SET);
      const fail = (): never => {
        const error = requestError();
        thrown.push(error);
        throw error;
      };
      return {
        listDirectory: async (at: string) =>
          op === 'list' && at === path ? fail() : inner.listDirectory(at),
        readFile: async (at: string) =>
          op === 'read' && at === path ? fail() : inner.readFile(at),
      };
    };
    const leaks = (shown: unknown) =>
      [TOKEN, BODY, 'Bearer'].filter((canary) =>
        reachableTextOf(shown).includes(canary)
      );

    it.each([
      ['the folder of the themes of the realm', 'list', 'realms/alpha/themes'],
      ['the JSON of a theme', 'read', 'realms/alpha/themes/B/B.json'],
      ['the page of a theme', 'read', 'realms/alpha/themes/A/f.html'],
    ] as const)('when it cannot list or read %s', async (_name, op, path) => {
      const tenant = tenantOf({ alpha: [], bravo: [] });
      const thrown: unknown[] = [];

      const outcomes = await pushThemesConfig({
        reader: failingAt(op, path, thrown),
        realm: 'alpha',
        state: tenant.state,
      });

      // the control: the error as the reader threw it holds the token and the body, so that the check below can fail
      expect(thrown).toHaveLength(1);
      expect(leaks(thrown[0])).toEqual([TOKEN, BODY, 'Bearer']);
      expect(outcomes.some(({ error }) => error)).toBe(true);
      expect(leaks(outcomes)).toEqual([]);
      expect(
        outcomes.some(
          ({ error }) =>
            error !== undefined &&
            everythingOf(error).includes('remote store failed')
        )
      ).toBe(true);
    });

    it('when it cannot list the folder of the realms: the push rejects with the error, without the request', async () => {
      const tenant = tenantOf({ alpha: [], bravo: [] });
      const thrown: unknown[] = [];

      const rejection = await pushThemesConfig({
        reader: failingAt('list', 'realms', thrown),
        state: tenant.state,
      }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(leaks(thrown[0])).toEqual([TOKEN, BODY, 'Bearer']);
      expect(rejection).toBeInstanceOf(Error);
      expect(leaks(rejection)).toEqual([]);
      expect(everythingOf(rejection)).toContain('remote store failed');
    });
  });

  it('gives the error of a realm that is not a name as its outcome, and sends no request for it', async () => {
    const tenant = tenantOf();

    const outcomes = await push(tenant, goldenFiles(), '..');

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(tenant.seen()).toEqual([]);
  });

  describe('a folder that cannot be used is the error of its outcome, and the other themes are written', () => {
    it('with no JSON, with a JSON that is not JSON, and with no _id that is a text', async () => {
      const tenant = tenantOf({ alpha: [], bravo: [] });
      const files = {
        ...themeFiles('alpha', 'Good', { _id: 'good', name: 'Good' }),
        'realms/alpha/themes/Empty/notes.txt': 'only a note',
        'realms/alpha/themes/Broken/Broken.json': '{ not json',
        ...themeFiles('alpha', 'NoId', { name: 'NoId' }),
      };

      const outcomes = await push(tenant, files, 'alpha');

      expect(outcomes.map(({ error }) => Boolean(error))).toEqual([
        true,
        true,
        false,
        true,
      ]);
      expect(outcomes[2].id).toBe('alpha/good');
      expect(
        writtenBodies(tenant)[0].realm.alpha.map(({ _id }) => _id)
      ).toEqual(['good']);
      expect(tenant.seen()).toEqual([READ, WRITE]);
    });

    it('with an _id that another folder has: the later folder', async () => {
      const tenant = tenantOf({ alpha: [], bravo: [] });
      const files = {
        ...themeFiles('alpha', 'A', { _id: 'same', name: 'A' }),
        ...themeFiles('alpha', 'B', { _id: 'same', name: 'B' }),
      };

      const outcomes = await push(tenant, files, 'alpha');

      expect(outcomes.map(({ error }) => Boolean(error))).toEqual([
        false,
        true,
      ]);
      expect(
        writtenBodies(tenant)[0].realm.alpha.map(({ name }) => name)
      ).toEqual(['A']);
    });

    it('sends no write when no folder of the realm can be used', async () => {
      const tenant = tenantOf({ alpha: [], bravo: [] });
      const files = { 'realms/alpha/themes/Broken/Broken.json': '[' };

      const outcomes = await push(tenant, files, 'alpha');

      expect(outcomes.map(({ error }) => Boolean(error))).toEqual([true]);
      expect(tenant.seen()).toEqual([]);
    });
  });

  describe('the check of the ESVs that a theme names', () => {
    const SCOPE = 'fr:am:* fr:idm:* fr:idc:esv:read';
    const page = (ids: string[]) => ({
      result: ids.map((id) => ({
        _id: id,
        loaded: true,
        useInPlaceholders: true,
      })),
      resultCount: ids.length,
      pagedResultsCookie: null,
      totalPagedResultsPolicy: 'NONE',
      totalPagedResults: -1,
      remainingPagedResults: -1,
    });
    const esvTenant = (held: string[]) =>
      tenantOf(
        { alpha: [], bravo: [] },
        {
          'GET /environment/variables': { data: page(held) },
          'GET /environment/secrets': { data: page([]) },
        } as never,
        { scope: SCOPE }
      );
    const named = {
      ...themeFiles('alpha', 'Named', {
        _id: 'named',
        name: 'Named',
        note: '&{esv.example.name}',
      }),
      ...themeFiles('alpha', 'Plain', { _id: 'plain', name: 'Plain' }),
    };

    it('refuses the theme that names an ESV that the tenant does not hold, writes the other theme, and sends one write', async () => {
      const tenant = esvTenant([]);

      const outcomes = await pushThemesConfig({
        reader: readerOf(named),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['alpha/named', true],
        ['alpha/plain', false],
      ]);
      expect(
        (outcomes[0].error as FrodoError & { originalErrors: FrodoError[] })
          .originalErrors[0].code
      ).toBe('ESV_PLACEHOLDER_UNRESOLVED');
      const bodies = writtenBodies(tenant);
      expect(bodies).toHaveLength(1);
      expect(bodies[0].realm.alpha.map(({ _id }) => _id)).toEqual(['plain']);
    });

    it('refuses the theme as not verified when the ESVs cannot be read, writes the theme that names none, and the error holds no request: no token, no header', async () => {
      const tenant = tenantOf(
        { alpha: [], bravo: [] },
        {
          'GET /environment/variables': {
            status: 503,
            data: { code: 503, message: 'down' },
          },
          'GET /environment/secrets': {
            status: 503,
            data: { code: 503, message: 'down' },
          },
        } as never,
        { scope: SCOPE }
      );

      const outcomes = await pushThemesConfig({
        reader: readerOf(named),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['alpha/named', true],
        ['alpha/plain', false],
      ]);
      expect(everythingOf(outcomes[0].error)).toContain('ESV_PLACEHOLDER');
      expect(reachableTextOf(outcomes)).not.toContain('sample-bearer-token');
      expect(reachableTextOf(outcomes)).not.toContain('Bearer');
      expect(
        writtenBodies(tenant)[0].realm.alpha.map(({ _id }) => _id)
      ).toEqual(['plain']);
    });

    it('writes both when the tenant holds the ESV', async () => {
      const tenant = esvTenant(['esv-example-name']);

      const outcomes = await pushThemesConfig({
        reader: readerOf(named),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(writtenBodies(tenant)[0].realm.alpha).toHaveLength(2);
    });

    it('sends no write at all when every theme of the realm is refused', async () => {
      const tenant = esvTenant([]);
      const only = themeFiles('alpha', 'Named', {
        _id: 'named',
        name: 'Named',
        note: '&{esv.example.name}',
      });

      const outcomes = await pushThemesConfig({
        reader: readerOf(only),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(outcomes.map(({ error }) => Boolean(error))).toEqual([true]);
      expect(writtenBodies(tenant)).toEqual([]);
      expect(tenant.seen().filter((line) => line === READ)).toEqual([]);
    });

    it('checks the text of a page as well, and asks for no ESV when no theme names one', async () => {
      const tenant = esvTenant([]);
      const page1 = themeFiles(
        'alpha',
        'Page',
        { _id: 'page', name: 'Page', journeyFooter: { file: 'f.html' } },
        { 'f.html': '<p>&{esv.example.name}</p>' }
      );
      const refused = await pushThemesConfig({
        reader: readerOf(page1),
        realm: 'alpha',
        state: tenant.state,
      });
      const quiet = esvTenant([]);
      await pushThemesConfig({
        reader: readerOf(themeFiles('alpha', 'Plain', { _id: 'p', name: 'P' })),
        realm: 'alpha',
        state: quiet.state,
      });

      expect(refused.map(({ error }) => Boolean(error))).toEqual([true]);
      expect(
        quiet.seen().filter((line) => line.includes('/environment/'))
      ).toEqual([]);
    });
  });
});
