/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ThemeOps.themesSelect
 *
 * What is true of the pull and the push of the themes as a file set when they are given `select`, which names one theme by its
 * id or its name, or some by the start of their names (`pullThemesConfig` and `pushThemesConfig` in `src/ops/ThemeOps.ts`, and
 * the methods of the facade). What they do when `select` is left out is in `ThemeOps.themesFileSet.unit.test.ts` and, as a
 * differential, in `FileSetSelect.defaults.themesServices.unit.test.ts`; the engines under them are in
 * `internal/FileSetEngine.select.unit.test.ts`.
 *
 * - The pull sends the requests of the pull of every theme, and its folders are the folders of that pull for the selected themes,
 *   byte for byte; the set owns the folder of each theme that it wrote; its findings are about the selected themes and say their
 *   names; a realm without the theme says so.
 * - The push reads every folder up to its JSON as it does without a selection, and reads the pages, checks the ESVs and writes
 *   only for the selected themes, with the one write of the realm; a folder that cannot be used is an error, or is left alone when
 *   the selected theme is elsewhere.
 * - A selection that is refused sends nothing: a finding for the pull, a throw for the push.
 *
 * Hermetic: made-up themes of the sample data and the golden folder of the themes, a tenant that is an axios adapter, a reader
 * over memory; no tenant, no recording.
 */
import { REALMS_ROUTE } from '../test/utils/AgentFamilyKit';
import {
  countingReader,
  everythingOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import {
  goldenThemeFiles,
  summaryOf,
  THEME_ENTITIES,
  THEME_READ,
  THEME_WRITE,
  themesTenant,
  withPolluted,
} from '../test/utils/ThemesServicesKit';
import {
  type ObjectSelector,
  type PullResult,
  type PushOutcome,
} from './OpsTypes';
import { pullThemesConfig, pushThemesConfig } from './ThemeOps';

afterEach(restoreAdapter);

const COMMAND_LINE_WORDS = /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/;

const ZION = THEME_ENTITIES.alpha[0];
const NEO = THEME_ENTITIES.alpha[1];
const BRAVO = THEME_ENTITIES.bravo[0];
const ZION_ID = ZION._id as string;
const NEO_ID = NEO._id as string;
const BRAVO_ID = BRAVO._id as string;

const FOLDER = (realm: string, name: string) =>
  `realms/${realm}/themes/${name}`;

/** A theme as an entry of the answer, with the members that matter. */
const theme = (_id: unknown, name: unknown, more: object = {}) => ({
  _id,
  name,
  isDefault: false,
  linkedTrees: [],
  ...more,
});

/** The JSON of a theme as a file holds it. */
const themeJson = (members: object) => `${JSON.stringify(members, null, 2)}\n`;

/** The files of a theme with no page, as a reader has them. */
const themeFiles = (
  realm: string,
  name: string,
  members: object
): Record<string, string> => ({
  [`${FOLDER(realm, name)}/${name}.json`]: themeJson(members),
});

/** What a theme config of the tenant holds for a realm, by the names of the themes. */
const heldNames = (held: Record<string, { name: string }[]>, realm: string) =>
  (held[realm] ?? []).map(({ name }) => name);

describe('pullThemesConfig with select', () => {
  let full: PullResult;
  const filesOfFullPull = (...folders: string[]) =>
    full.fileSet.files.filter(({ path }) =>
      folders.some((folder) => path.startsWith(`${folder}/`))
    );
  beforeAll(async () => {
    full = await pullThemesConfig({ state: themesTenant().state });
  });

  it('sends the requests of the pull of every theme, and none more, for an id, a name and prefixes', async () => {
    const reference = themesTenant();
    await pullThemesConfig({ state: reference.state });

    for (const select of [
      { id: ZION_ID },
      { name: 'Zion Light' },
      { prefixes: ['Zion'] },
    ] as ObjectSelector[]) {
      const tenant = themesTenant();

      await pullThemesConfig({ select, state: tenant.state });

      expect(tenant.seen()).toEqual(reference.seen());
      expect(tenant.seen()).toEqual([REALMS_ROUTE, THEME_READ, THEME_READ]);
    }
  });

  it('sends the request of one realm when one was asked for, and nothing for the list of realms', async () => {
    const tenant = themesTenant();

    await pullThemesConfig({
      realm: 'alpha',
      select: { id: ZION_ID },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([THEME_READ]);
  });

  describe('by id', () => {
    it('gives the folder of the full pull for the theme, byte for byte, and no other file, and owns the folder of the theme and no other', async () => {
      const tenant = themesTenant();

      const result = await pullThemesConfig({
        realm: 'alpha',
        select: { id: ZION_ID },
        state: tenant.state,
      });

      expect(result.fileSet.files).toEqual(
        filesOfFullPull(FOLDER('alpha', 'Zion Light'))
      );
      expect(result.fileSet.files).toHaveLength(6);
      expect(result.fileSet.ownedFolders).toEqual([
        FOLDER('alpha', 'Zion Light'),
      ]);
      expect(result.findings).toEqual([]);
    });

    it('says in each realm that was read and has no theme with the id, with one unreadable finding that names the realm folder and the id', async () => {
      const result = await pullThemesConfig({
        select: { id: BRAVO_ID },
        state: themesTenant().state,
      });

      expect(result.fileSet.files).toEqual(
        filesOfFullPull(FOLDER('bravo', 'Bravo Default'))
      );
      expect(result.fileSet.ownedFolders).toEqual([
        FOLDER('bravo', 'Bravo Default'),
      ]);
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: `alpha/${BRAVO_ID}`,
          message: 'the realm has no object with this id',
        },
      ]);
    });

    it.each([
      ['in another case', ZION_ID.toUpperCase()],
      ['with a blank', ` ${ZION_ID}`],
      ['as the start of an id', ZION_ID.slice(0, 8)],
    ])('compares the id as it is: not %s', async (_what, id) => {
      const result = await pullThemesConfig({
        realm: 'alpha',
        select: { id },
        state: themesTenant().state,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
    });
  });

  describe('by name', () => {
    it('gives the folder of the full pull for the theme with the name, byte for byte', async () => {
      const result = await pullThemesConfig({
        realm: 'alpha',
        select: { name: 'Neo Dark' },
        state: themesTenant().state,
      });

      expect(result.fileSet.files).toEqual(
        filesOfFullPull(FOLDER('alpha', 'Neo Dark'))
      );
      expect(result.fileSet.ownedFolders).toEqual([
        FOLDER('alpha', 'Neo Dark'),
      ]);
      expect(result.findings).toEqual([]);
    });

    it('says in each realm that was read and has no theme with the name, with one unreadable finding that has the name and no id, and the realm in its message', async () => {
      const result = await pullThemesConfig({
        select: { name: 'Bravo Default' },
        state: themesTenant().state,
      });

      expect(result.fileSet.files).toEqual(
        filesOfFullPull(FOLDER('bravo', 'Bravo Default'))
      );
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          name: 'Bravo Default',
          message:
            'the realm has no object with this name (in the realm alpha)',
        },
      ]);
      expect(Object.hasOwn(result.findings[0], 'id')).toBe(false);
    });

    it.each([
      ['in another case', 'neo dark'],
      ['by its start', 'Neo'],
      ['with a blank', 'Neo Dark '],
      ['in another form of Unicode', 'Neó Dark'],
    ])('compares the name as it is: not %s', async (_what, name) => {
      const result = await pullThemesConfig({
        realm: 'alpha',
        select: { name },
        state: themesTenant().state,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
    });
  });

  describe('by prefixes', () => {
    it('gives the folders of the full pull for the themes whose name starts with one of the prefixes, in every realm, byte for byte', async () => {
      const result = await pullThemesConfig({
        select: { prefixes: ['Zion', 'Bravo'] },
        state: themesTenant().state,
      });

      expect(result.fileSet.files).toEqual(
        filesOfFullPull(
          FOLDER('alpha', 'Zion Light'),
          FOLDER('bravo', 'Bravo Default')
        )
      );
      expect(result.fileSet.ownedFolders).toEqual([
        FOLDER('alpha', 'Zion Light'),
        FOLDER('bravo', 'Bravo Default'),
      ]);
      expect(result.findings).toEqual([]);
    });

    it('does not take a prefix for a part of a name, and says nothing for a prefix that matches nothing', async () => {
      const result = await pullThemesConfig({
        select: { prefixes: ['ion', 'Nothing'] },
        state: themesTenant().state,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings).toEqual([]);
    });
  });

  describe('a theme that is not written, or not written whole', () => {
    const entries = [
      theme('id-1', 'Same'),
      theme('id-2', 'same'),
      theme('id-3', 7),
      theme('id-4', 'Pages', { journeyHeader: 5 }),
      theme(undefined, 'No id'),
      theme('id-5', 'Fine', { accountFooter: '<p>fine</p>' }),
    ];
    const pull = (select: ObjectSelector) =>
      pullThemesConfig({
        realm: 'alpha',
        select,
        state: themesTenant({ alpha: entries }).state,
      });
    const fullFinding = async (id: string) =>
      (
        await pullThemesConfig({
          realm: 'alpha',
          state: themesTenant({ alpha: entries }).state,
        })
      ).findings.filter((finding) => finding.id === `alpha/${id}`);

    it('is a collision finding with the name for the theme that does not have the folder name, and no folder', async () => {
      const result = await pull({ id: 'id-2' });

      expect(result.fileSet.files).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings).toEqual([
        {
          ...(await fullFinding('id-2'))[0],
          name: 'same',
        },
      ]);
      expect(result.findings[0]).toMatchObject({
        kind: 'collision',
        id: 'alpha/id-2',
        firstId: 'alpha/id-1',
      });
    });

    it('is the same collision finding when the selected theme is the one that has the folder name, which gets its folder', async () => {
      for (const select of [
        { id: 'id-1' },
        { name: 'Same' },
      ] as ObjectSelector[]) {
        const result = await pull(select);

        expect(result.fileSet.files.map(({ path }) => path)).toEqual([
          `${FOLDER('alpha', 'Same')}/Same.json`,
        ]);
        expect(result.fileSet.ownedFolders).toEqual([FOLDER('alpha', 'Same')]);
        expect(result.findings).toEqual([
          { ...(await fullFinding('id-2'))[0], name: 'same' },
        ]);
      }
    });

    it('is a refused finding with the id and no name when the name is not a text, and with the name when a page is not a text, and no folder', async () => {
      const notText = await pull({ id: 'id-3' });
      const page = await pull({ name: 'Pages' });

      expect(notText.fileSet.files).toEqual([]);
      expect(notText.findings).toEqual(await fullFinding('id-3'));
      expect(Object.hasOwn(notText.findings[0], 'name')).toBe(false);
      expect(page.fileSet.files).toEqual([]);
      expect(page.fileSet.ownedFolders).toEqual([]);
      expect(page.findings).toEqual([
        { ...(await fullFinding('id-4'))[0], name: 'Pages' },
      ]);
      expect(page.findings[0].kind).toBe('refused');
    });

    it('is an unreadable finding with the name for an entry that has no id, when the name selects it, and no finding for the realm', async () => {
      const result = await pull({ name: 'No id' });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          name: 'No id',
          message:
            'the entry is not an object that holds an id that is a text (in the realm alpha)',
        },
      ]);
    });
  });

  describe('what is not about the theme', () => {
    it('is the finding of the full pull for a realm that cannot be read, and the other realm is still selected from', async () => {
      let reads = 0;
      const tenant = themesTenant(THEME_ENTITIES, {
        [THEME_READ]: () =>
          (reads += 1) === 1
            ? { status: 500, data: { message: 'boom' } }
            : { data: { _id: 'ui/themerealm', realm: THEME_ENTITIES } },
      });

      const result = await pullThemesConfig({
        select: { name: 'Bravo Default' },
        state: tenant.state,
      });

      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'alpha',
          message: 'the realm could not be read (HTTP 500)',
        },
      ]);
      expect(result.fileSet.files.map(({ path }) => path)).toEqual(
        expect.arrayContaining([
          `${FOLDER('bravo', 'Bravo Default')}/Bravo Default.json`,
        ])
      );
    });

    it('is the notice of the full pull for the root realm of a Cloud deployment, with no request', async () => {
      const tenant = themesTenant();

      const result = await pullThemesConfig({
        realm: '/',
        select: { id: ZION_ID },
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toEqual([
        {
          kind: 'notice',
          id: 'root',
          message:
            'the root realm of a Cloud deployment has no objects of this type',
        },
      ]);
    });
  });

  describe('an answer of the tenant that is odd', () => {
    it('holds entries that are not objects, which a selection never names and which never make it throw', async () => {
      const tenant = themesTenant({
        alpha: [null, 7, 'text', ['list'], theme('id-1', 'Wanted')] as never,
      });

      const result = await pullThemesConfig({
        realm: 'alpha',
        select: { name: 'Wanted' },
        state: tenant.state,
      });

      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        `${FOLDER('alpha', 'Wanted')}/Wanted.json`,
      ]);
      expect(result.findings).toEqual([]);
    });

    it('holds an id twice: a selection that names one of the two themes keeps the folders that it names and the findings about the id, which carry the name that it names', async () => {
      const entries = [
        theme('id-1', 'First', { journeyHeader: 5 }),
        theme('id-1', 'Second'),
      ];
      const pull = (select: ObjectSelector) =>
        pullThemesConfig({
          realm: 'alpha',
          select,
          state: themesTenant({ alpha: entries }).state,
        });

      const byId = await pull({ id: 'id-1' });
      const bySecond = await pull({ name: 'Second' });

      expect(byId.fileSet.files.map(({ path }) => path)).toEqual([
        `${FOLDER('alpha', 'Second')}/Second.json`,
      ]);
      expect(bySecond.fileSet.files).toEqual(byId.fileSet.files);
      expect(byId.findings).toEqual([
        {
          kind: 'refused',
          id: 'alpha/id-1',
          name: 'First',
          message: expect.any(String),
        },
      ]);
      expect(bySecond.findings).toEqual([
        { ...byId.findings[0], name: 'Second' },
      ]);
    });

    it('is not given a name by a `name` in Object.prototype, for a finding about an entry that has none', async () => {
      await withPolluted('name', 'Polluted', async () => {
        const result = await pullThemesConfig({
          realm: 'alpha',
          select: { id: 'id-3' },
          state: themesTenant({
            alpha: [{ _id: 'id-3', isDefault: false }],
          }).state,
        });

        expect(result.findings).toHaveLength(1);
        expect(Object.hasOwn(result.findings[0], 'name')).toBe(false);
      });
    });
  });

  describe('the findings', () => {
    it('are all about a theme that was selected: none names another theme, by id or by name', async () => {
      const result = await pullThemesConfig({
        select: { name: 'Zion Light' },
        state: themesTenant({
          alpha: THEME_ENTITIES.alpha,
          bravo: [theme('id-b', 7), theme(undefined, 'Other')],
        }).state,
      });

      const text = JSON.stringify(result.findings);
      expect(text).not.toContain('id-b');
      expect(text).not.toContain('Other');
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['unreadable', undefined],
      ]);
    });

    it('hold neither the id nor the name of a theme in their messages, and no word of a command line', async () => {
      const result = await pullThemesConfig({
        select: { name: 'Pages' },
        state: themesTenant({
          alpha: [theme('id-4', 'Pages', { journeyHeader: 5 })],
          bravo: [],
        }).state,
      });

      expect(result.findings.length).toBeGreaterThan(1);
      for (const { message } of result.findings) {
        expect(message).not.toContain('id-4');
        expect(message).not.toContain('Pages');
        expect(message).not.toMatch(
          /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/
        );
      }
    });
  });
});

describe('pushThemesConfig with select', () => {
  /** The tenant of the tests, which holds themes that differ from the files, so that a write shows. */
  const tenantOfOld = () => {
    const old = structuredClone(THEME_ENTITIES);
    for (const realm of Object.values(old)) {
      for (const each of realm) each.backgroundColor = '#000000';
    }
    return themesTenant(old);
  };
  const colorsOf = (tenant: ReturnType<typeof themesTenant>, realm: string) =>
    Object.fromEntries(
      (tenant.held()[realm] ?? []).map(({ name, backgroundColor }) => [
        name,
        backgroundColor,
      ])
    );
  describe('by id, by name and by prefixes', () => {
    it('reads the theme configuration and writes it once for the realm, with the theme that the id names replaced and the others as they were', async () => {
      const tenant = tenantOfOld();

      const outcomes = await pushThemesConfig({
        reader: readerOf(goldenThemeFiles()),
        realm: 'alpha',
        select: { id: NEO_ID },
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([THEME_READ, THEME_WRITE]);
      expect(outcomes).toEqual([{ id: `alpha/${NEO_ID}` }]);
      expect(colorsOf(tenant, 'alpha')).toEqual({
        'Zion Light': '#000000',
        'Neo Dark': '#101820',
      });
      expect(colorsOf(tenant, 'bravo')).toEqual({ 'Bravo Default': '#000000' });
    });

    it('sends for the selected theme what a push of every theme sends for it: the same theme', async () => {
      const every = tenantOfOld();
      await pushThemesConfig({
        reader: readerOf(goldenThemeFiles()),
        realm: 'alpha',
        state: every.state,
      });
      const one = tenantOfOld();

      await pushThemesConfig({
        reader: readerOf(goldenThemeFiles()),
        realm: 'alpha',
        select: { name: 'Zion Light' },
        state: one.state,
      });

      const zion = (tenant: ReturnType<typeof themesTenant>) =>
        tenant.held().alpha.find(({ name }) => name === 'Zion Light');
      expect(zion(one)).toEqual(zion(every));
      expect(zion(one)?.backgroundColor).toBe('#ffffff');
    });

    it('writes the theme with the name in a realm that has it, and says in the realm that has not that no folder holds it, when no realm was asked for', async () => {
      const tenant = tenantOfOld();

      const outcomes = await pushThemesConfig({
        reader: readerOf(goldenThemeFiles()),
        select: { name: 'Bravo Default' },
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([THEME_READ, THEME_WRITE]);
      expect(summaryOf(outcomes)).toEqual([
        ['alpha', 'error', undefined],
        [`bravo/${BRAVO_ID}`, undefined, undefined],
      ]);
      expect(outcomes[0].error?.message).toBe(
        'No file of the realm holds the object that was selected.'
      );
      expect(colorsOf(tenant, 'bravo')).toEqual({
        'Bravo Default': '#f2f2f2',
      });
    });

    it('writes the themes whose name starts with a prefix with the one write of their realm, and says nothing for a realm that has none', async () => {
      const tenant = tenantOfOld();

      const outcomes = await pushThemesConfig({
        reader: readerOf(goldenThemeFiles()),
        select: { prefixes: ['Zion', 'Neo'] },
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([THEME_READ, THEME_WRITE]);
      expect(outcomes.map(({ id }) => id)).toEqual([
        `alpha/${NEO_ID}`,
        `alpha/${ZION_ID}`,
      ]);
      expect(colorsOf(tenant, 'alpha')).toEqual({
        'Zion Light': '#ffffff',
        'Neo Dark': '#101820',
      });
      expect(colorsOf(tenant, 'bravo')).toEqual({ 'Bravo Default': '#000000' });
    });

    it('matches the theme as the folder holds it, so the name of the folder and the case of the id do not select', async () => {
      const files = {
        ...themeFiles('alpha', 'Folder name', theme('id-a', 'Real name')),
      };
      for (const select of [
        { name: 'Folder name' },
        { id: 'ID-A' },
      ] as ObjectSelector[]) {
        const outcomes = await pushThemesConfig({
          reader: readerOf(files),
          realm: 'alpha',
          select,
          state: themesTenant({ alpha: [] }).state,
        });

        expect(summaryOf(outcomes)).toEqual([['alpha', 'error', undefined]]);
      }
    });
  });

  describe('what is read, and what is not', () => {
    it('reads the JSON of every folder and the pages of the selected theme only', async () => {
      const counting = countingReader(goldenThemeFiles());

      await pushThemesConfig({
        reader: counting.reader,
        realm: 'alpha',
        select: { id: NEO_ID },
        state: tenantOfOld().state,
      });

      expect(counting.asked.listed).toContain('realms/alpha/themes');
      const jsons = counting.asked.read.filter((path) =>
        path.endsWith('.json')
      );
      const pages = counting.asked.read.filter((path) =>
        path.endsWith('.html')
      );
      expect(jsons).toEqual([
        `${FOLDER('alpha', 'Neo Dark')}/Neo Dark.json`,
        `${FOLDER('alpha', 'Zion Light')}/Zion Light.json`,
      ]);
      expect(pages.sort()).toEqual([
        `${FOLDER('alpha', 'Neo Dark')}/accountFooterScriptTag.html`,
        `${FOLDER('alpha', 'Neo Dark')}/journeyFooter/en.html`,
        `${FOLDER('alpha', 'Neo Dark')}/journeyFooter/fr-CA.html`,
      ]);
    });

    it('has no outcome, no error and no write for a theme that was not selected, whose page is not there', async () => {
      const files = goldenThemeFiles();
      delete files[`${FOLDER('alpha', 'Zion Light')}/journeyFooter.html`];
      const tenant = tenantOfOld();

      const outcomes = await pushThemesConfig({
        reader: readerOf(files),
        realm: 'alpha',
        select: { id: NEO_ID },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        [`alpha/${NEO_ID}`, undefined, undefined],
      ]);
      expect(colorsOf(tenant, 'alpha')).toEqual({
        'Zion Light': '#000000',
        'Neo Dark': '#101820',
      });
    });

    it('fills the placeholders of every folder, so that a theme is matched by the name that its placeholders make', async () => {
      const tenant = themesTenant({ alpha: [] });
      tenant.state.setEnv('THEME_NAME', 'Filled');

      const outcomes = await pushThemesConfig({
        reader: readerOf(
          themeFiles('alpha', 'Plain', theme('id-a', '${THEME_NAME}'))
        ),
        realm: 'alpha',
        select: { name: 'Filled' },
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'alpha/id-a' }]);
      expect(heldNames(tenant.held(), 'alpha')).toEqual(['Filled']);
    });
  });

  describe('a folder that cannot be used', () => {
    const NO_ID = themeJson({ name: 'No id' });
    const files = (more: Record<string, string> = {}) => ({
      ...themeFiles('alpha', 'Wanted', theme('id-a', 'Wanted')),
      ...themeFiles('alpha', 'Other', theme('id-b', 'Other')),
      'realms/alpha/themes/A broken/A broken.json': NO_ID,
      ...more,
    });

    it('is left alone when the selected theme was found in another folder: its outcome is skipped, has no error and has the path for its id, and the theme is pushed', async () => {
      const tenant = themesTenant({ alpha: [] });

      const outcomes = await pushThemesConfig({
        reader: readerOf(files()),
        realm: 'alpha',
        select: { id: 'id-a' },
        state: tenant.state,
      });

      expect(outcomes).toEqual([
        {
          id: 'realms/alpha/themes/A broken/A broken.json',
          skipped: expect.stringContaining('left alone'),
        },
        { id: 'alpha/id-a' },
      ]);
      expect(heldNames(tenant.held(), 'alpha')).toEqual(['Wanted']);
    });

    it('keeps its error when no folder holds the selected theme, and the realm is not said to lack the theme, because the theme may be in that folder', async () => {
      const tenant = themesTenant({ alpha: [] });

      const outcomes = await pushThemesConfig({
        reader: readerOf(files()),
        realm: 'alpha',
        select: { id: 'id-missing' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        ['realms/alpha/themes/A broken/A broken.json', 'error', undefined],
      ]);
      expect(tenant.seen()).toEqual([]);
    });

    it('does not hide the error of the selected theme when its own folder fails: the page that it refers to is not there, and the other broken folder is left alone', async () => {
      const broken = {
        ...files(),
        ...themeFiles('alpha', 'Needs a page', {
          ...theme('id-c', 'Needs a page'),
          journeyHeader: { file: 'journeyHeader.html' },
        }),
      };

      const outcomes = await pushThemesConfig({
        reader: readerOf(broken),
        realm: 'alpha',
        select: { id: 'id-c' },
        state: themesTenant({ alpha: [] }).state,
      });

      expect(summaryOf(outcomes)).toEqual([
        ['realms/alpha/themes/A broken/A broken.json', undefined, 'skipped'],
        [
          'realms/alpha/themes/Needs a page/Needs a page.json',
          'error',
          undefined,
        ],
      ]);
    });

    it('is the error of the outcome of a folder that holds no usable id, whatever it is, in every realm when the theme is in none', async () => {
      const outcomes = await pushThemesConfig({
        reader: readerOf({
          ...files(),
          ...themeFiles('bravo', 'Wanted', theme('id-z', 'Zzz')),
        }),
        select: { id: 'id-nowhere' },
        state: themesTenant({ alpha: [], bravo: [] }).state,
      });

      expect(summaryOf(outcomes)).toEqual([
        ['realms/alpha/themes/A broken/A broken.json', 'error', undefined],
        ['bravo', 'error', undefined],
      ]);
    });
  });

  describe('folders that hold one id', () => {
    const twin = {
      ...themeFiles('alpha', 'A first', theme('id-a', 'Wanted')),
      ...themeFiles('alpha', 'B second', theme('id-a', 'Wanted too')),
    };

    it('refuses the later of two folders that hold the selected id, names the earlier path and not the id, and writes the earlier', async () => {
      const tenant = themesTenant({ alpha: [] });

      const outcomes = await pushThemesConfig({
        reader: readerOf(twin),
        realm: 'alpha',
        select: { id: 'id-a' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        ['alpha/id-a', undefined, undefined],
        ['realms/alpha/themes/B second/B second.json', 'error', undefined],
      ]);
      expect(everythingOf(outcomes[1].error)).toContain(
        'realms/alpha/themes/A first/A first.json'
      );
      expect(everythingOf(outcomes[1].error)).not.toContain('id-a');
      expect(heldNames(tenant.held(), 'alpha')).toEqual(['Wanted']);
    });

    it('does not count a folder of a theme that was not selected: the selected theme is pushed and has no refusal', async () => {
      const outcomes = await pushThemesConfig({
        reader: readerOf(twin),
        realm: 'alpha',
        select: { name: 'Wanted too' },
        state: themesTenant({ alpha: [] }).state,
      });

      expect(outcomes).toEqual([{ id: 'alpha/id-a' }]);
    });
  });

  describe('a write that fails', () => {
    it('is the error of every theme that was selected in the realm, and the other realm is written', async () => {
      let writes = 0;
      const tenant = tenantOfOld();
      tenant.route({
        [THEME_WRITE]: ({ body }) =>
          (writes += 1) === 1
            ? { status: 500, data: { message: 'boom' } }
            : { data: body as never },
      });

      const outcomes = await pushThemesConfig({
        reader: readerOf(goldenThemeFiles()),
        select: { prefixes: ['Zion', 'Neo', 'Bravo'] },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        [`alpha/${NEO_ID}`, 'error', undefined],
        [`alpha/${ZION_ID}`, 'error', undefined],
        [`bravo/${BRAVO_ID}`, undefined, undefined],
      ]);
      expect(everythingOf(outcomes[0].error)).not.toContain('sample-bearer');
    });
  });
});
