/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ScriptOps.scriptsSelect
 *
 * What is true of the pull and the push of the scripts as a file set when they are given `select`, which names one script by its
 * id or its name, or some by the start of their names (`pullScriptsConfig` and `pushScriptsConfig` in `src/ops/ScriptOps.ts`, and
 * the methods of the facade). What they do when `select` is left out is in `ScriptOps.scriptsFileSet.unit.test.ts` and, as a
 * differential, in `FileSetSelect.defaults.unit.test.ts`; the engine under them is in
 * `internal/FileSetEngine.select.unit.test.ts`.
 *
 * - The pull sends the requests of the pull of every script, and its files are the files of that pull for the selected scripts,
 *   byte for byte; its findings are about the selected scripts and say their names; a realm without the script says so.
 * - The push reads every file as it does without a selection, and reads the text, checks the ESVs of the text and writes only
 *   for the selected scripts; a file that cannot be used is an error, or is left alone when the selected script is elsewhere.
 * - A selection that is refused sends nothing: a finding for the pull, a throw for the push.
 *
 * Hermetic: made-up scripts of the sample data and the golden folder of the scripts, a tenant that is an axios adapter, a reader
 * over memory; no tenant, no recording.
 */
import { readFileSync } from 'node:fs';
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
import {
  countingReader,
  esvListRoutes,
  everythingOf,
  readerOf,
  restoreAdapter,
  SCOPE_WITH_ESV_READ,
} from '../test/utils/FileSetTestKit';
import {
  CALLER_SECRET,
  HOSTILE_SELECTIONS,
} from '../test/utils/HostileSelections';
import { getHelpMetadata } from '../utils/HelpUtils';
import { FrodoError } from './FrodoError';
import { type ObjectSelector, type PullResult } from './OpsTypes';
import {
  pullScriptsConfig,
  pushScriptsConfig,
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
const ZION_DECISION = ALPHA[0]._id as string;
const CRLF_HANDLER = ALPHA[1]._id as string;
const ZION_UTILS = ALPHA[3]._id as string;
const GROOVY_ID = ALPHA[5]._id as string;
const MATRIX_DEFAULT = ENTITIES.bravo[0]._id as string;
const ZION_LOGIN = ENTITIES.bravo[1]._id as string;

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
    text = 'outcome = "true";\n',
    more = {},
  }: { name?: string; text?: string; more?: Record<string, unknown> } = {}
): Record<string, string> {
  const reference = `scripts-content/AUTHENTICATION_SERVER_SIDE/${name}.js`;
  return {
    [CONFIG(realm, id)]: `${JSON.stringify(
      {
        _id: id,
        name,
        description: '',
        default: false,
        language: 'JAVASCRIPT',
        context: 'AUTHENTICATION_SERVER_SIDE',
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

/** The files of the full pull that belong to the scripts with these ids in one realm: their JSON and the text that it refers to. */
function filesOfFullPull(realm: string, ids: string[], full: PullResult) {
  return full.fileSet.files.filter(({ path }) => {
    if (!path.startsWith(`${FOLDER(realm)}/`)) return false;
    return ids.some((id) => {
      const config = full.fileSet.files.find(
        (file) => file.path === CONFIG(realm, id)
      );
      if (!config) return false;
      const reference = JSON.parse(config.content).script.file as string;
      return (
        path === CONFIG(realm, id) || path === `${FOLDER(realm)}/${reference}`
      );
    });
  });
}

/** A library instance that talks to a tenant of the tests with the token of its state. */
const facadeOf = (tenant: RoutedTenant) => {
  const library = FrodoLib({
    host: tenant.state.getHost(),
    deploymentType: 'cloud',
  });
  library.state.setUseBearerTokenForAmApis(true);
  library.state.setBearerTokenMeta(tenant.state.getBearerTokenMeta() as never);
  return library;
};

/** Run something with a member of `Object.prototype` that no object should be read from, and take it away again. */
async function withPolluted<T>(
  member: string,
  value: unknown,
  run: () => Promise<T>
): Promise<T> {
  Object.defineProperty(Object.prototype, member, {
    value,
    configurable: true,
    writable: true,
    enumerable: false,
  });
  try {
    return await run();
  } finally {
    delete (Object.prototype as unknown as Record<string, unknown>)[member];
  }
}

/** What a finding says about a command line: nothing. */
const COMMAND_LINE_WORDS = /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/;

describe('pullScriptsConfig with select', () => {
  let full: PullResult;
  beforeAll(async () => {
    full = await pullScriptsConfig({
      state: routedTenant(goldenRoutes()).state,
    });
  });

  it('sends the requests of the pull of every script, and none more, for an id, a name and prefixes', async () => {
    const reference = routedTenant(goldenRoutes());
    await pullScriptsConfig({ state: reference.state });

    for (const select of [
      { id: ZION_DECISION },
      { name: 'Zion Decision' },
      { prefixes: ['Zion'] },
    ] as ObjectSelector[]) {
      const tenant = routedTenant(goldenRoutes());

      await pullScriptsConfig({ select, state: tenant.state });

      expect(tenant.seen()).toEqual(reference.seen());
      expect(tenant.seen()).toEqual([
        REALMS_ROUTE,
        LIST('alpha'),
        LIST('bravo'),
      ]);
    }
  });

  it('sends the requests of one realm when one was asked for, and nothing for the list of realms', async () => {
    const tenant = routedTenant(goldenRoutes());

    await pullScriptsConfig({
      realm: 'alpha',
      select: { id: ZION_DECISION },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([LIST('alpha')]);
  });

  describe('by id', () => {
    it('gives the files of the full pull for the script, byte for byte, and no other file, and owns no folder', async () => {
      const tenant = routedTenant(goldenRoutes());

      const result = await pullScriptsConfig({
        realm: 'alpha',
        select: { id: ZION_DECISION },
        state: tenant.state,
      });

      expect(result.fileSet.files).toEqual(
        filesOfFullPull('alpha', [ZION_DECISION], full)
      );
      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        CONFIG('alpha', ZION_DECISION),
        `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_TREE_DECISION_NODE/Zion Decision.js`,
      ]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings).toEqual([]);
    });

    it('says in each realm that was read and has no script with the id, with one unreadable finding that names the realm folder and the id', async () => {
      const tenant = routedTenant(goldenRoutes());

      const result = await pullScriptsConfig({
        select: { id: MATRIX_DEFAULT },
        state: tenant.state,
      });

      expect(result.fileSet.files).toEqual(
        filesOfFullPull('bravo', [MATRIX_DEFAULT], full)
      );
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: `alpha/${MATRIX_DEFAULT}`,
          message: 'the realm has no object with this id',
        },
      ]);
    });

    it('compares the id as it is: not in another case, not with a blank, not as a number', async () => {
      for (const id of [
        ZION_DECISION.toUpperCase(),
        ` ${ZION_DECISION}`,
        ZION_DECISION.slice(0, -1),
      ]) {
        const result = await pullScriptsConfig({
          realm: 'alpha',
          select: { id },
          state: routedTenant(goldenRoutes()).state,
        });

        expect(result.fileSet.files).toEqual([]);
        expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
      }
    });
  });

  describe('by name', () => {
    it('gives the files of the full pull for the script with the name, byte for byte', async () => {
      const result = await pullScriptsConfig({
        realm: 'bravo',
        select: { name: 'Zion: Login' },
        state: routedTenant(goldenRoutes()).state,
      });

      expect(result.fileSet.files).toEqual(
        filesOfFullPull('bravo', [ZION_LOGIN], full)
      );
      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        CONFIG('bravo', ZION_LOGIN),
        `${FOLDER('bravo')}/scripts-content/AUTHENTICATION_CLIENT_SIDE/Zion%3A Login.js`,
      ]);
      expect(result.findings).toEqual([]);
    });

    it('says in each realm that was read and has no script with the name, with one unreadable finding that has the name and no id, and the realm in its message', async () => {
      const result = await pullScriptsConfig({
        select: { name: 'Zion: Login' },
        state: routedTenant(goldenRoutes()).state,
      });

      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          name: 'Zion: Login',
          message:
            'the realm has no object with this name (in the realm alpha)',
        },
      ]);
      expect(Object.hasOwn(result.findings[0], 'id')).toBe(false);
    });

    it('compares the name as it is: not in another case, not by its start, and not in another form of Unicode', async () => {
      for (const name of [
        'zion decision',
        'Zion',
        'Zion Decision ',
        'Schlüssel Prüfung',
      ]) {
        const result = await pullScriptsConfig({
          realm: 'alpha',
          select: { name },
          state: routedTenant(goldenRoutes()).state,
        });

        expect(result.fileSet.files).toEqual([]);
        expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
      }
      const found = await pullScriptsConfig({
        realm: 'alpha',
        select: { name: 'Schlüssel Prüfung' },
        state: routedTenant(goldenRoutes()).state,
      });
      expect(found.fileSet.files).toHaveLength(2);
    });
  });

  describe('by prefixes', () => {
    it('gives the files of the full pull for the scripts whose name starts with one of the prefixes, in every realm, byte for byte', async () => {
      const result = await pullScriptsConfig({
        select: { prefixes: ['Zion', 'zion/'] },
        state: routedTenant(goldenRoutes()).state,
      });

      expect(result.fileSet.files).toEqual(
        [
          ...filesOfFullPull('alpha', [ZION_DECISION, ZION_UTILS], full),
          ...filesOfFullPull('bravo', [ZION_LOGIN], full),
        ].sort((a, b) => (a.path < b.path ? -1 : 1))
      );
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings).toEqual([]);
    });

    it('does not take a prefix for a part of a name, and says nothing for a prefix that matches nothing', async () => {
      const result = await pullScriptsConfig({
        select: { prefixes: ['Decision', 'Nothing'] },
        state: routedTenant(goldenRoutes()).state,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toEqual([]);
    });
  });

  describe('a script that is not written, or not written whole', () => {
    it('gives a Groovy script its files, the text in a `.groovy` file, and no finding, whatever the selection', async () => {
      for (const select of [
        { id: GROOVY_ID },
        { name: 'Matrix Groovy' },
        { prefixes: ['Matrix G'] },
      ] as ObjectSelector[]) {
        const result = await pullScriptsConfig({
          realm: 'alpha',
          select,
          state: routedTenant(goldenRoutes()).state,
        });

        expect(result.fileSet.files).toEqual(
          filesOfFullPull('alpha', [GROOVY_ID], full)
        );
        expect(result.fileSet.files.map(({ path }) => path)).toEqual([
          CONFIG('alpha', GROOVY_ID),
          `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.groovy`,
        ]);
        expect(result.findings).toEqual([]);
      }
    });

    it('is a refused finding with the id and the name when the name is not a name that a file can have, and does not make the others fail', async () => {
      const tenant = routedTenant({
        [LIST('alpha')]: listAnswer(
          { ...ALPHA[1], _id: 'dots', name: '..' },
          { ...ALPHA[1], _id: 'fine', name: 'Fine' }
        ),
      });

      const dots = await pullScriptsConfig({
        realm: 'alpha',
        select: { name: '..' },
        state: tenant.state,
      });
      const fine = await pullScriptsConfig({
        realm: 'alpha',
        select: { prefixes: ['F'] },
        state: routedTenant({
          [LIST('alpha')]: listAnswer(
            { ...ALPHA[1], _id: 'dots', name: '..' },
            { ...ALPHA[1], _id: 'fine', name: 'Fine' }
          ),
        }).state,
      });

      expect(dots.fileSet.files).toEqual([]);
      expect(
        dots.findings.map(({ kind, id, name }) => [kind, id, name])
      ).toEqual([['refused', 'alpha/dots', '..']]);
      expect(fine.findings).toEqual([]);
      expect(fine.fileSet.files).toHaveLength(2);
    });

    it('is a collision finding for the script that does not have the file name, whether the selected script is the one that has it or the one that has not', async () => {
      const answer = () =>
        routedTenant({
          [LIST('alpha')]: listAnswer(
            { ...ALPHA[1], _id: 'id-2', name: 'same' },
            { ...ALPHA[1], _id: 'id-1', name: 'Same' }
          ),
        });

      const winner = await pullScriptsConfig({
        realm: 'alpha',
        select: { id: 'id-1' },
        state: answer().state,
      });
      const loser = await pullScriptsConfig({
        realm: 'alpha',
        select: { id: 'id-2' },
        state: answer().state,
      });

      const finding = {
        kind: 'collision',
        id: 'alpha/id-2',
        firstId: 'alpha/id-1',
        name: 'same',
        message:
          'one of its files has the same name as a file of another object',
      };
      // the selected script that has the file name is written, and the finding says who else would have it
      expect(winner.findings).toEqual([finding]);
      expect(winner.fileSet.files.map(({ path }) => path)).toEqual([
        CONFIG('alpha', 'id-1'),
        `${FOLDER('alpha')}/scripts-content/OAUTH2_ACCESS_TOKEN_MODIFICATION/Same.js`,
      ]);
      // the selected script that has not is not written at all, although the one that has it was not selected
      expect(loser.findings).toEqual([finding]);
      expect(loser.fileSet.files).toEqual([]);
    });

    it('is an unreadable finding with the name for an entry that has no id, when the name selects it', async () => {
      const answer = () =>
        routedTenant({
          [LIST('alpha')]: listAnswer(
            { ...ALPHA[1], _id: undefined, name: 'No id' },
            { ...ALPHA[1], _id: 'fine', name: 'Fine' }
          ),
        });

      const named = await pullScriptsConfig({
        realm: 'alpha',
        select: { name: 'No id' },
        state: answer().state,
      });
      const other = await pullScriptsConfig({
        realm: 'alpha',
        select: { id: 'fine' },
        state: answer().state,
      });

      expect(named.findings).toEqual([
        {
          kind: 'unreadable',
          name: 'No id',
          message:
            'the entry is not an object that holds an id that is a text (in the realm alpha)',
        },
      ]);
      expect(named.fileSet.files).toEqual([]);
      expect(other.findings).toEqual([]);
      expect(other.fileSet.files).toHaveLength(2);
    });
  });

  describe('what is not about the script', () => {
    it('is the finding of the full pull for a realm that cannot be read, and the other realm is still selected from', async () => {
      const tenant = routedTenant({
        ...goldenRoutes(),
        [LIST('alpha')]: { status: 500, data: { message: 'boom' } },
      });

      const result = await pullScriptsConfig({
        select: { id: MATRIX_DEFAULT },
        state: tenant.state,
      });

      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'alpha',
          message: 'the realm could not be read (HTTP 500)',
        },
      ]);
      expect(result.fileSet.files).toHaveLength(2);
    });

    it('is the one finding of the full pull for a list of realms that cannot be read', async () => {
      const result = await pullScriptsConfig({
        select: { id: ZION_DECISION },
        state: routedTenant({
          [REALMS_ROUTE]: { status: 500, data: { message: 'boom' } },
        }).state,
      });

      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['unreadable', 'realms'],
      ]);
      expect(result.fileSet.files).toEqual([]);
    });

    it('is the notice of the full pull for the root realm of a Cloud deployment, with no request', async () => {
      const tenant = routedTenant(goldenRoutes());

      const result = await pullScriptsConfig({
        realm: '/',
        select: { id: ZION_DECISION },
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['notice', 'root'],
      ]);
    });

    it('is the pull of the root realm of another deployment, which can hold the script', async () => {
      const tenant = routedTenant(
        { [LIST('/')]: listAnswer(ENTITIES.bravo[0]) },
        { deployment: 'forgeops' }
      );

      const result = await pullScriptsConfig({
        realm: '/',
        select: { id: MATRIX_DEFAULT },
        state: tenant.state,
      });

      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        `${FOLDER('root')}/scripts-config/${MATRIX_DEFAULT}.json`,
        `${FOLDER('root')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Default.js`,
      ]);
    });

    it('leaves the realm of the state as the caller had it', async () => {
      const tenant = routedTenant(goldenRoutes());
      tenant.state.setRealm('zion');

      await pullScriptsConfig({
        select: { name: 'Matrix Default' },
        state: tenant.state,
      });

      expect(tenant.state.getRealm()).toBe('zion');
    });
  });

  describe('a selection that is refused', () => {
    it.each([
      ['nothing in it', {}],
      ['two members', { id: ZION_DECISION, name: 'Zion Decision' }],
      ['an empty id', { id: '' }],
      ['an empty name', { name: '' }],
      ['an id that is not a text', { id: 5 }],
      ['prefixes that are a text', { prefixes: 'Zion' }],
      ['an empty list of prefixes', { prefixes: [] }],
      ['a prefix that is empty', { prefixes: ['Zion', ''] }],
      ['a member that no selection has', { ids: [ZION_DECISION] }],
      ['no object', null],
    ])(
      'sends no request and gives one refused finding that names nothing of the selection: %s',
      async (_what, select) => {
        for (const realm of [undefined, 'alpha', '/']) {
          const tenant = routedTenant(goldenRoutes());

          const result = await pullScriptsConfig({
            realm,
            select: select as never,
            state: tenant.state,
          });

          expect(tenant.seen()).toEqual([]);
          expect(result.fileSet.files).toEqual([]);
          expect(result.fileSet.ownedFolders).toEqual([]);
          expect(result.findings).toEqual([
            { kind: 'refused', message: expect.any(String) },
          ]);
          expect(result.findings[0].message).not.toContain(ZION_DECISION);
        }
      }
    );
  });

  describe('a selection that the caller controls beyond its data', () => {
    it.each(HOSTILE_SELECTIONS)(
      'is refused for %s: one refused finding with a fixed sentence, no request, and nothing of the caller in the result',
      async (_label, make) => {
        for (const realm of [undefined, 'alpha', '/']) {
          const tenant = routedTenant(goldenRoutes());

          const result = await pullScriptsConfig({
            realm,
            select: make() as never,
            state: tenant.state,
          });

          expect(tenant.seen()).toEqual([]);
          expect(result.fileSet.files).toEqual([]);
          expect(result.fileSet.ownedFolders).toEqual([]);
          expect(result.findings).toEqual([
            {
              kind: 'refused',
              message: expect.stringMatching(/selection/),
            },
          ]);
          expect(JSON.stringify(result)).not.toContain(CALLER_SECRET);
        }
      }
    );

    it('is refused through the facade as well, for a revoked Proxy, with no request', async () => {
      const tenant = routedTenant(goldenRoutes());
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();

      const result = await facadeOf(tenant).script.pullScriptsConfig(
        'alpha',
        proxy as never
      );

      expect(result.findings).toEqual([
        { kind: 'refused', message: 'the selection could not be read' },
      ]);
      expect(tenant.seen()).toEqual([]);
    });

    it.each(['id', 'name', 'prefixes'])(
      'is not made by a `%s` in Object.prototype: a pull without a selection is the full pull, and an empty selection is refused',
      async (member) => {
        const polluted = member === 'prefixes' ? ['Zion'] : 'polluted-value';
        const reference = routedTenant(goldenRoutes());
        const expected = await pullScriptsConfig({ state: reference.state });

        await withPolluted(member, polluted, async () => {
          const tenant = routedTenant(goldenRoutes());
          const plain = await pullScriptsConfig({ state: tenant.state });
          const viaFacade = await facadeOf(
            routedTenant(goldenRoutes())
          ).script.pullScriptsConfig();
          const empty = await pullScriptsConfig({
            select: {} as never,
            state: routedTenant(goldenRoutes()).state,
          });

          expect(plain).toEqual(expected);
          expect(tenant.seen()).toEqual(reference.seen());
          expect(viaFacade).toEqual(expected);
          expect(empty.findings.map(({ kind }) => kind)).toEqual(['refused']);
        });
      }
    );

    it('is not made by a `select` in Object.prototype: the options that hold none of their own pull every script', async () => {
      const reference = await pullScriptsConfig({
        state: routedTenant(goldenRoutes()).state,
      });
      const referenceViaFacade = await facadeOf(
        routedTenant(goldenRoutes())
      ).script.pullScriptsConfig('alpha');

      await withPolluted('select', { id: 'polluted-value' }, async () => {
        const plain = await pullScriptsConfig({
          state: routedTenant(goldenRoutes()).state,
        });
        const viaFacade = await facadeOf(
          routedTenant(goldenRoutes())
        ).script.pullScriptsConfig('alpha');

        expect(plain).toEqual(reference);
        expect(viaFacade).toEqual(referenceViaFacade);
        expect(viaFacade.fileSet.files.length).toBeGreaterThan(0);
      });
    });

    it('is valid when it is the one member that is given, whatever Object.prototype holds for the others', async () => {
      await withPolluted('id', 'polluted-value', async () => {
        const result = await pullScriptsConfig({
          realm: 'alpha',
          select: { name: 'Zion Decision' },
          state: routedTenant(goldenRoutes()).state,
        });

        expect(result.findings).toEqual([]);
        expect(result.fileSet.files).toHaveLength(2);
      });
    });

    it('is copied once: what the caller changes while the list of realms is read changes nothing', async () => {
      const select = { id: ZION_DECISION };
      const tenant = routedTenant({
        ...goldenRoutes(),
        [LIST('alpha')]: () => {
          // the caller's object is changed under the pull while the tenant answers
          select.id = 'not-an-id';
          return listAnswer(...ENTITIES.alpha);
        },
      });

      const result = await pullScriptsConfig({
        realm: 'alpha',
        select,
        state: tenant.state,
      });

      expect(result.findings).toEqual([]);
      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        CONFIG('alpha', ZION_DECISION),
        `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_TREE_DECISION_NODE/Zion Decision.js`,
      ]);
    });
  });

  describe('an answer of the tenant that is odd', () => {
    it('holds entries that are not objects, which a selection never names and which never make it throw', async () => {
      const tenant = routedTenant({
        [LIST('alpha')]: listAnswer(
          null as never,
          7 as never,
          'a text' as never,
          [] as never,
          { ...ALPHA[1], _id: 'fine', name: 'Fine' }
        ),
      });

      const result = await pullScriptsConfig({
        realm: 'alpha',
        select: { name: 'Fine' },
        state: tenant.state,
      });

      expect(result.findings).toEqual([]);
      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        CONFIG('alpha', 'fine'),
        `${FOLDER('alpha')}/scripts-content/OAUTH2_ACCESS_TOKEN_MODIFICATION/Fine.js`,
      ]);
    });

    it('holds an id twice: the script that comes first has the files, a selection that names only the later one gives none and its finding carries its name', async () => {
      const answer = () =>
        routedTenant({
          [LIST('alpha')]: listAnswer(
            { ...ALPHA[1], _id: 'dup', name: 'dup first' },
            { ...ALPHA[1], _id: 'dup', name: 'dup second' }
          ),
        }).state;

      const first = await pullScriptsConfig({
        realm: 'alpha',
        select: { name: 'dup first' },
        state: answer(),
      });
      const second = await pullScriptsConfig({
        realm: 'alpha',
        select: { name: 'dup second' },
        state: answer(),
      });

      expect(first.fileSet.files.map(({ path }) => path)).toEqual([
        CONFIG('alpha', 'dup'),
        `${FOLDER('alpha')}/scripts-content/OAUTH2_ACCESS_TOKEN_MODIFICATION/dup first.js`,
      ]);
      expect(first.findings.map(({ kind, name }) => [kind, name])).toEqual([
        ['collision', 'dup first'],
      ]);
      expect(second.fileSet.files).toEqual([]);
      expect(
        second.findings.map(({ kind, id, name }) => [kind, id, name])
      ).toEqual([['collision', 'alpha/dup', 'dup second']]);
    });

    it('gives a finding about a script that has no name that is a text no member `name` of its own', async () => {
      const result = await pullScriptsConfig({
        realm: 'alpha',
        select: { id: '../no-name' },
        state: routedTenant({
          [LIST('alpha')]: listAnswer(
            { ...ALPHA[1], _id: '../no-name', name: undefined },
            { ...ALPHA[1], _id: 'fine', name: 'Fine' }
          ),
        }).state,
      });

      expect(result.findings).toHaveLength(1);
      expect(Object.keys(result.findings[0]).sort()).toEqual([
        'id',
        'kind',
        'message',
      ]);
    });
  });

  describe('the findings', () => {
    it('are all about a script that was selected: none names another script, by id or by name', async () => {
      const result = await pullScriptsConfig({
        realm: 'alpha',
        select: { prefixes: ['..', 'Zion D'] },
        state: routedTenant({
          [LIST('alpha')]: listAnswer(
            ALPHA[0],
            { ...ALPHA[1], _id: 'dots', name: '..' },
            { ...ALPHA[1], _id: 'not-text', name: 'Not Text', script: 5 }
          ),
        }).state,
      });

      const about = result.findings.map(({ id }) => id);
      expect(about).toEqual(['alpha/dots']);
      expect(JSON.stringify(result.findings)).not.toContain('not-text');
      expect(JSON.stringify(result.findings)).not.toContain('Not Text');
    });

    it('hold neither the id nor the name of a script in their messages, and no word of a command line', async () => {
      const tenant = routedTenant(goldenRoutes());
      const results = await Promise.all(
        [
          { id: MATRIX_DEFAULT },
          { name: 'Zion: Login' },
          { id: GROOVY_ID },
          {},
        ].map((select) =>
          pullScriptsConfig({
            select: select as never,
            state: tenant.state,
          })
        )
      );

      for (const { findings } of results) {
        for (const { message } of findings) {
          expect(message).not.toContain(MATRIX_DEFAULT);
          expect(message).not.toContain('Zion: Login');
          expect(message).not.toContain('Matrix Groovy');
          expect(message).not.toMatch(COMMAND_LINE_WORDS);
        }
      }
    });
  });

  it('is the pull of the facade, with the same arguments', async () => {
    const tenant = routedTenant(goldenRoutes());
    const facade = facadeOf(tenant);

    const viaFacade = await facade.script.pullScriptsConfig('alpha', {
      id: ZION_DECISION,
    });
    const direct = await pullScriptsConfig({
      realm: 'alpha',
      select: { id: ZION_DECISION },
      state: routedTenant(goldenRoutes()).state,
    });

    expect(viaFacade).toEqual(direct);
    expect(viaFacade.fileSet.files).toHaveLength(2);
    expect(tenant.seen()).toEqual([LIST('alpha')]);
  });
});

describe('pushScriptsConfig with select', () => {
  /** A tenant that holds nothing, answers every write with the body that it got, and holds the ESVs given. */
  function writingTenant(
    esvs: string[] = ['esv-zion-hostname', 'esv-zion-key'],
    more: Record<string, never> = {},
    scope = SCOPE_WITH_ESV_READ
  ): RoutedTenant {
    return routedTenant(
      {
        ...esvListRoutes(esvs),
        'GET *': { status: 404, data: { code: 404, message: 'Not Found' } },
        'PUT *': ({ body }) => ({ data: body as never }),
        ...more,
      },
      { scope }
    );
  }
  const requestsOf = (tenant: RoutedTenant) =>
    tenant.seen().filter((line) => !line.includes('/environment/'));
  const esvReads = (tenant: RoutedTenant) =>
    tenant.requests().filter(({ path }) => path.startsWith('/environment/'));
  const summary = (
    outcomes: { id: string; error?: Error; skipped?: string }[]
  ) =>
    outcomes.map(({ id, error, skipped }) => [
      id,
      error === undefined ? undefined : 'error',
      skipped === undefined ? undefined : 'skipped',
    ]);

  describe('by id, by name and by prefixes', () => {
    it('reads from the tenant and writes only the script that the id names, and gives one outcome for it', async () => {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf(goldenFiles()),
        realm: 'alpha',
        select: { id: CRLF_HANDLER },
        state: tenant.state,
      });

      expect(requestsOf(tenant)).toEqual([
        READ('alpha', CRLF_HANDLER),
        PUT('alpha', CRLF_HANDLER),
      ]);
      expect(outcomes).toEqual([{ id: `alpha/${CRLF_HANDLER}` }]);
    });

    it('sends for the selected script what a push of every script sends for it: the same body', async () => {
      const every = writingTenant();
      await pushScriptsConfig({
        reader: readerOf(goldenFiles()),
        realm: 'alpha',
        state: every.state,
      });
      const one = writingTenant();

      await pushScriptsConfig({
        reader: readerOf(goldenFiles()),
        realm: 'alpha',
        select: { name: 'CRLF Handler' },
        state: one.state,
      });

      const bodies = (tenant: RoutedTenant) =>
        tenant
          .requests()
          .filter(
            ({ method, path }) =>
              method === 'PUT' && path.endsWith(`/scripts/${CRLF_HANDLER}`)
          )
          .map(({ body: sent }) => sent);
      expect(bodies(one)).toHaveLength(1);
      expect(bodies(one)).toEqual(bodies(every));
    });

    it('writes the script with the name in a realm that has it, and says in the realm that has not that no file holds it, when no realm was asked for', async () => {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf(goldenFiles()),
        select: { name: 'Zion: Login' },
        state: tenant.state,
      });

      expect(requestsOf(tenant)).toEqual([
        READ('bravo', ZION_LOGIN),
        PUT('bravo', ZION_LOGIN),
      ]);
      expect(summary(outcomes)).toEqual([
        ['alpha', 'error', undefined],
        [`bravo/${ZION_LOGIN}`, undefined, undefined],
      ]);
      expect(outcomes[0].error?.message).toBe(
        'No file of the realm holds the object that was selected.'
      );
    });

    it('writes the scripts whose name starts with a prefix, realm by realm, in the order of the ids, and says nothing for a realm that has none', async () => {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf(goldenFiles()),
        select: { prefixes: ['Zion', 'CRLF'] },
        state: tenant.state,
      });

      expect(requestsOf(tenant)).toEqual([
        READ('alpha', ZION_DECISION),
        PUT('alpha', ZION_DECISION),
        READ('alpha', CRLF_HANDLER),
        PUT('alpha', CRLF_HANDLER),
        READ('bravo', ZION_LOGIN),
        PUT('bravo', ZION_LOGIN),
      ]);
      expect(outcomes.map(({ id }) => id)).toEqual([
        `alpha/${ZION_DECISION}`,
        `alpha/${CRLF_HANDLER}`,
        `bravo/${ZION_LOGIN}`,
      ]);
      const none = await pushScriptsConfig({
        reader: readerOf(goldenFiles()),
        select: { prefixes: ['Nothing'] },
        state: writingTenant().state,
      });
      expect(none).toEqual([]);
    });

    it('matches the script as the file holds it, so the name of the file and the case of the id do not select', async () => {
      const files = goldenFiles();
      const tenant = writingTenant();

      const byFileName = await pushScriptsConfig({
        reader: readerOf(files),
        realm: 'alpha',
        select: { name: ZION_DECISION },
        state: tenant.state,
      });
      const byCase = await pushScriptsConfig({
        reader: readerOf(files),
        realm: 'alpha',
        select: { id: ZION_DECISION.toUpperCase() },
        state: tenant.state,
      });

      expect(summary(byFileName)).toEqual([['alpha', 'error', undefined]]);
      expect(summary(byCase)).toEqual([['alpha', 'error', undefined]]);
      expect(requestsOf(tenant)).toEqual([]);
    });

    it('writes nothing for a script that is identical to the tenant, as it does when every script is pushed, and still gives its outcome', async () => {
      const [script] = ALPHA;
      const tenant = writingTenant(undefined, {
        [`GET ${amRealm('alpha')}/scripts/${script._id}`]: { data: script },
      } as never);

      const outcomes = await pushScriptsConfig({
        reader: readerOf(goldenFiles()),
        realm: 'alpha',
        select: { id: script._id as string },
        state: tenant.state,
      });

      expect(requestsOf(tenant)).toEqual([READ('alpha', script._id as string)]);
      expect(outcomes).toEqual([{ id: `alpha/${script._id}` }]);
    });
  });

  describe('what is read, and what is not', () => {
    it('reads every file of the folder of configuration and the text of the selected script only', async () => {
      const counting = countingReader(goldenFiles());

      await pushScriptsConfig({
        reader: counting.reader,
        realm: 'alpha',
        select: { id: CRLF_HANDLER },
        state: writingTenant().state,
      });

      expect(counting.asked.listed).toEqual([
        `${FOLDER('alpha')}/scripts-config`,
      ]);
      const configs = counting.asked.read.filter((path) =>
        path.includes('/scripts-config/')
      );
      const texts = counting.asked.read.filter((path) =>
        path.includes('/scripts-content/')
      );
      expect(configs).toHaveLength(6);
      expect(texts).toEqual([
        `${FOLDER('alpha')}/scripts-content/OAUTH2_ACCESS_TOKEN_MODIFICATION/CRLF Handler.js`,
      ]);
    });

    it('has no outcome, no error and no request for a script that was not selected, whose text is not there', async () => {
      const files = {
        ...scriptFiles('alpha', 'a', { name: 'Wanted' }),
        ...scriptFiles('alpha', 'b', { name: 'Other' }),
      };
      delete files[
        `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Other.js`
      ];
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf(files),
        realm: 'alpha',
        select: { id: 'a' },
        state: tenant.state,
      });

      expect(summary(outcomes)).toEqual([['alpha/a', undefined, undefined]]);
      expect(requestsOf(tenant)).toEqual([
        READ('alpha', 'a'),
        PUT('alpha', 'a'),
      ]);
    });

    it('fills the placeholders of every file, so that a script is matched by the name that its placeholders make', async () => {
      const tenant = writingTenant();
      tenant.state.setEnv('SCRIPT_NAME', 'Filled');
      const files = scriptFiles('alpha', 'a', { name: 'Plain' });
      files[CONFIG('alpha', 'a')] = files[CONFIG('alpha', 'a')].replace(
        '"name": "Plain"',
        '"name": "${SCRIPT_NAME}"'
      );

      const outcomes = await pushScriptsConfig({
        reader: readerOf(files),
        realm: 'alpha',
        select: { name: 'Filled' },
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'alpha/a' }]);
    });
  });

  describe('a file that cannot be used', () => {
    const NO_ID = '{ "name": "No id" }\n';
    const files = (more: Record<string, string> = {}) => ({
      ...scriptFiles('alpha', 'a', { name: 'Wanted' }),
      ...scriptFiles('alpha', 'b', { name: 'Other' }),
      [CONFIG('alpha', 'a0-broken')]: NO_ID,
      ...more,
    });

    it('is left alone when the selected script was found in another file: its outcome is skipped, has no error and has the path for its id, and the script is pushed', async () => {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf(files()),
        realm: 'alpha',
        select: { id: 'a' },
        state: tenant.state,
      });

      // the outcomes are in the order of the ids, and the id of a file that cannot be used is its path
      expect(summary(outcomes)).toEqual([
        ['alpha/a', undefined, undefined],
        [CONFIG('alpha', 'a0-broken'), undefined, 'skipped'],
      ]);
      expect(outcomes[1].skipped).toEqual(expect.any(String));
      expect(requestsOf(tenant)).toEqual([
        READ('alpha', 'a'),
        PUT('alpha', 'a'),
      ]);
    });

    it('keeps its error when no file holds the selected script, and the realm is not said to lack the script, because the script may be in that file', async () => {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf(files()),
        realm: 'alpha',
        select: { id: 'zz' },
        state: tenant.state,
      });

      expect(summary(outcomes)).toEqual([
        [CONFIG('alpha', 'a0-broken'), 'error', undefined],
      ]);
      expect(requestsOf(tenant)).toEqual([]);
    });

    it('keeps its error when the selection is by prefix and found nothing', async () => {
      const outcomes = await pushScriptsConfig({
        reader: readerOf(files()),
        realm: 'alpha',
        select: { prefixes: ['Nothing'] },
        state: writingTenant().state,
      });

      expect(summary(outcomes)).toEqual([
        [CONFIG('alpha', 'a0-broken'), 'error', undefined],
      ]);
    });

    it('does not hide the error of the selected script when its own file fails: the text that it refers to is not there, and the other broken file is left alone', async () => {
      const broken = files();
      delete broken[
        `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Wanted.js`
      ];
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf(broken),
        realm: 'alpha',
        select: { id: 'a' },
        state: tenant.state,
      });

      expect(summary(outcomes)).toEqual([
        [CONFIG('alpha', 'a'), 'error', undefined],
        [CONFIG('alpha', 'a0-broken'), undefined, 'skipped'],
      ]);
      expect(requestsOf(tenant)).toEqual([]);
      expect(everythingOf(outcomes[0].error)).toContain(
        'The file of the script does not exist.'
      );
    });

    it('is the error of the outcome of a file that holds no usable id, whatever it is, in every realm when the script is in none', async () => {
      const outcomes = await pushScriptsConfig({
        reader: readerOf({
          ...files(),
          [CONFIG('bravo', 'b0-broken')]: NO_ID,
        }),
        select: { id: 'zz' },
        state: writingTenant().state,
      });

      expect(summary(outcomes)).toEqual([
        [CONFIG('alpha', 'a0-broken'), 'error', undefined],
        [CONFIG('bravo', 'b0-broken'), 'error', undefined],
      ]);
    });
  });

  describe('files that hold one id', () => {
    const twins = () => {
      const all = {
        ...scriptFiles('alpha', 'a1', { name: 'One' }),
        ...scriptFiles('alpha', 'a2', { name: 'Two' }),
      };
      all[CONFIG('alpha', 'a2')] = all[CONFIG('alpha', 'a2')].replace(
        '"_id": "a2"',
        '"_id": "a1"'
      );
      return all;
    };

    it('refuses the later of two files that hold the selected id, names the earlier path and not the id, and writes the earlier', async () => {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf(twins()),
        realm: 'alpha',
        select: { id: 'a1' },
        state: tenant.state,
      });

      expect(summary(outcomes)).toEqual([
        ['alpha/a1', undefined, undefined],
        [CONFIG('alpha', 'a2'), 'error', undefined],
      ]);
      expect(everythingOf(outcomes[1].error)).toContain(
        `holds the same _id as the file ${CONFIG('alpha', 'a1')}`
      );
      expect(everythingOf(outcomes[1].error)).not.toContain('only in case');
      expect(everythingOf(outcomes[1].error)).not.toContain('"a1"');
      expect(requestsOf(tenant)).toEqual([
        READ('alpha', 'a1'),
        PUT('alpha', 'a1'),
      ]);
    });

    it('does not count a file of a script that was not selected: the selected script is pushed and has no refusal', async () => {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf(twins()),
        realm: 'alpha',
        select: { name: 'Two' },
        state: tenant.state,
      });

      expect(summary(outcomes)).toEqual([['alpha/a1', undefined, undefined]]);
      expect(requestsOf(tenant)).toEqual([
        READ('alpha', 'a1'),
        PUT('alpha', 'a1'),
      ]);
    });
  });

  describe('a selection that is refused', () => {
    it.each([
      ['nothing in it', {}],
      ['two members', { id: 'a', prefixes: ['b'] }],
      ['an empty id', { id: '' }],
      ['prefixes that are an empty list', { prefixes: [] }],
      ['a member that no selection has', { names: ['a'] }],
      ['no object', null],
    ])('throws before it lists or reads a file: %s', async (_what, select) => {
      const counting = countingReader(goldenFiles());
      const tenant = writingTenant();

      const outcome = pushScriptsConfig({
        reader: counting.reader,
        select: select as never,
        state: tenant.state,
      });

      await expect(outcome).rejects.toThrow(FrodoError);
      expect(counting.asked).toEqual({ read: [], listed: [] });
      expect(tenant.seen()).toEqual([]);
    });
  });

  describe('a selection that the caller controls beyond its data', () => {
    it.each(HOSTILE_SELECTIONS)(
      'is refused for %s: a FrodoError with a fixed sentence before a file is listed or read, and nothing of the caller in it',
      async (_label, make) => {
        const counting = countingReader(goldenFiles());
        const tenant = writingTenant();

        const error = await pushScriptsConfig({
          reader: counting.reader,
          select: make() as never,
          state: tenant.state,
        }).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(FrodoError);
        expect((error as Error).message).toMatch(/selection.*\.$/);
        expect(everythingOf(error)).not.toContain(CALLER_SECRET);
        expect(counting.asked).toEqual({ read: [], listed: [] });
        expect(tenant.seen()).toEqual([]);
      }
    );

    it('is refused through the facade as well, for a revoked Proxy', async () => {
      const tenant = writingTenant();
      const counting = countingReader(goldenFiles());
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();

      await expect(
        facadeOf(tenant).script.pushScriptsConfig(
          counting.reader,
          'alpha',
          proxy as never
        )
      ).rejects.toThrow('The selection could not be read.');

      expect(counting.asked).toEqual({ read: [], listed: [] });
    });

    it.each(['id', 'name', 'prefixes'])(
      'is not made by a `%s` in Object.prototype: a push without a selection pushes every script, and an empty selection is refused',
      async (member) => {
        const polluted = member === 'prefixes' ? ['Zion'] : 'polluted-value';
        const reference = writingTenant();
        await pushScriptsConfig({
          reader: readerOf(goldenFiles()),
          realm: 'alpha',
          state: reference.state,
        });

        await withPolluted(member, polluted, async () => {
          const tenant = writingTenant();
          const outcomes = await pushScriptsConfig({
            reader: readerOf(goldenFiles()),
            realm: 'alpha',
            state: tenant.state,
          });
          const refused = await pushScriptsConfig({
            reader: readerOf(goldenFiles()),
            select: {} as never,
            state: writingTenant().state,
          }).catch((caught: unknown) => caught);

          expect(requestsOf(tenant)).toEqual(requestsOf(reference));
          expect(outcomes.length).toBeGreaterThan(1);
          expect(refused).toBeInstanceOf(FrodoError);
        });
      }
    );

    it('is not made by a `select` in Object.prototype: the options that hold none of their own push every script', async () => {
      // the tenant that is made last gets every request, so each is made right before the push that uses it
      const reference = writingTenant();
      await pushScriptsConfig({
        reader: readerOf(goldenFiles()),
        realm: 'alpha',
        state: reference.state,
      });
      const expected = requestsOf(reference);

      await withPolluted('select', { id: 'polluted-value' }, async () => {
        const standalone = writingTenant();
        const outcomes = await pushScriptsConfig({
          reader: readerOf(goldenFiles()),
          realm: 'alpha',
          state: standalone.state,
        });
        const viaFacade = writingTenant();
        await facadeOf(viaFacade).script.pushScriptsConfig(
          readerOf(goldenFiles()),
          'alpha'
        );

        expect(outcomes.length).toBeGreaterThan(1);
        expect(expected.length).toBeGreaterThan(2);
        expect(requestsOf(standalone)).toEqual(expected);
        expect(requestsOf(viaFacade)).toEqual(expected);
      });
    });

    it.each(['skipped', 'selected', 'refusal'])(
      'is not changed by a `%s` in Object.prototype, which the engine sets on its own results: a push of every script writes them all, and a selection is refused with its own sentence',
      async (name) => {
        // the tenant that is made last gets every request, so each is made right before the call that uses it
        const run = async () => {
          const every = writingTenant();
          const outcomes = await pushScriptsConfig({
            reader: readerOf(goldenFiles()),
            realm: 'alpha',
            state: every.state,
          });
          const one = writingTenant();
          await pushScriptsConfig({
            reader: readerOf(goldenFiles()),
            realm: 'alpha',
            select: { id: CRLF_HANDLER },
            state: one.state,
          });
          const refusedPush = await pushScriptsConfig({
            reader: readerOf(goldenFiles()),
            select: {} as never,
            state: writingTenant().state,
          }).catch((caught: unknown) => (caught as Error).message);
          const refusedPull = await pullScriptsConfig({
            select: { ids: ['a'] } as never,
            state: routedTenant(goldenRoutes()).state,
          });
          return {
            outcomes: outcomes.length,
            every: requestsOf(every),
            one: requestsOf(one),
            refusedPush,
            refusedPull: refusedPull.findings,
          };
        };
        const clean = await run();
        const polluted = await withPolluted(name, 'POLLUTED', run);

        expect(clean.every.length).toBeGreaterThan(2);
        expect(clean.refusedPull).toEqual([
          { kind: 'refused', message: expect.stringMatching(/member that no/) },
        ]);
        expect(polluted).toEqual(clean);
      }
    );

    it('is copied once: what the caller changes while the folder is listed changes nothing', async () => {
      const select = { id: CRLF_HANDLER };
      const counting = countingReader(goldenFiles());
      const reader = {
        ...counting.reader,
        listDirectory: async (path: string) => {
          // the caller's object is changed under the push while it lists
          select.id = ZION_DECISION;
          return counting.reader.listDirectory(path);
        },
      };
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader,
        realm: 'alpha',
        select,
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: `alpha/${CRLF_HANDLER}` }]);
    });
  });

  describe('the ESVs that a script names', () => {
    const NAMING = (name: string, esv: string) => ({
      ...scriptFiles('alpha', name, {
        name,
        text: `// &{esv.${esv}}\n`,
      }),
    });

    it('refuses the selected script that names an ESV that the tenant does not hold, before anything is written, with the error of the check', async () => {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf({
          ...NAMING('a', 'zion.hostname'),
          ...NAMING('b', 'missing.one'),
        }),
        realm: 'alpha',
        select: { id: 'b' },
        state: tenant.state,
      });

      expect(outcomes.map(({ id }) => id)).toEqual(['alpha/b']);
      expect(everythingOf(outcomes[0].error)).toContain(
        'ESV_PLACEHOLDER_UNRESOLVED'
      );
      expect(
        requestsOf(tenant).filter((line) => line.startsWith('PUT'))
      ).toEqual([]);
    });

    it('does not check, and does not write, a script that names a missing ESV when it was not selected, and sends no request for the ESVs when no selected script names one', async () => {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf({
          ...NAMING('a', 'missing.one'),
          ...scriptFiles('alpha', 'b', { name: 'b' }),
        }),
        realm: 'alpha',
        select: { id: 'b' },
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'alpha/b' }]);
      expect(esvReads(tenant)).toEqual([]);
      expect(requestsOf(tenant)).toEqual([
        READ('alpha', 'b'),
        PUT('alpha', 'b'),
      ]);
    });

    it('writes the selected script whose ESV exists, after one read of the two lists', async () => {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf({
          ...NAMING('a', 'zion.hostname'),
          ...NAMING('b', 'missing.one'),
        }),
        realm: 'alpha',
        select: { id: 'a' },
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'alpha/a' }]);
      expect(esvReads(tenant)).toHaveLength(2);
    });

    it('refuses the selected script when the ESVs of the tenant cannot be read, as it does without a selection, and writes nothing', async () => {
      const tenant = writingTenant([], {
        'GET /environment/variables': { status: 500, data: {} },
        'GET /environment/secrets': { status: 500, data: {} },
      } as never);

      const outcomes = await pushScriptsConfig({
        reader: readerOf(NAMING('a', 'zion.hostname')),
        realm: 'alpha',
        select: { id: 'a' },
        state: tenant.state,
      });

      expect(everythingOf(outcomes[0].error)).toContain(
        'ESV_PLACEHOLDER_UNVERIFIED'
      );
      expect(
        requestsOf(tenant).filter((line) => line.startsWith('PUT'))
      ).toEqual([]);
    });
  });

  it('is the push of the facade, with the same arguments', async () => {
    const tenant = writingTenant();
    const facade = facadeOf(tenant);

    const outcomes = await facade.script.pushScriptsConfig(
      readerOf(goldenFiles()),
      'alpha',
      { id: CRLF_HANDLER }
    );

    expect(outcomes).toEqual([{ id: `alpha/${CRLF_HANDLER}` }]);
  });

  it('leaves the realm of the state as the caller had it', async () => {
    const tenant = writingTenant();
    tenant.state.setRealm('zion');

    await pushScriptsConfig({
      reader: readerOf(goldenFiles()),
      select: { name: 'Zion: Login' },
      state: tenant.state,
    });

    expect(tenant.state.getRealm()).toBe('zion');
  });
});

describe('the generated help of the facade', () => {
  const helpOf = (name: string) =>
    getHelpMetadata().find((doc) => doc.methodName === name);

  it.each(['pullScriptsConfig', 'pushScriptsConfig'])(
    'names `select` as an optional selection in %s, and names no command line',
    (method) => {
      const doc = helpOf(method);

      expect(doc?.signature).toContain('select?: ObjectSelector');
      expect(doc?.params.map((p) => p.name)).toContain('select');
      expect(doc?.params.find((p) => p.name === 'select')?.description).toMatch(
        /^Optional\./
      );
      expect(JSON.stringify(doc)).not.toMatch(COMMAND_LINE_WORDS);
    }
  );
});
