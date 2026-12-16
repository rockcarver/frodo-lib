/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetSelect.themesServices
 *
 * What the pull and the push of the themes and of the services have in common when they are given `select` (a selection of the
 * objects) and, for the push, `realmOrder` (the order of the realms): the same test runs for both types. What is true of one of
 * them is in `ThemeOps.themesSelect.unit.test.ts` and `ServiceOps.servicesSelect.unit.test.ts`.
 *
 * - A selection that is refused, or that the caller controls beyond its data (a getter, a revoked Proxy, a list with a hole),
 *   is a finding for the pull and a throw for the push, with a fixed sentence and before anything is requested, listed or read.
 * - A name on `Object.prototype` that the options, a selection, or a read or a result of the engines have of their own (the
 *   13 names of the table below) does not change the results, whatever it holds. Other names (`error`, `headers`, `realm`, ...)
 *   still change what the engines do, with a selection or without, as they do on `origin/main`.
 * - The selection is copied once; the facade passes the arguments on; the realm of the state is left as it was.
 * - `realmOrder` is the order of the names of the realms (the default) or of the folders; it changes the order and nothing else,
 *   and a value that is none of the two is refused.
 * - The generated help names both arguments.
 *
 * Hermetic: the golden folders, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { type RoutedTenant } from '../test/utils/AgentFamilyKit';
import {
  countingReader,
  everythingOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import {
  CALLER_SECRET,
  HOSTILE_SELECTIONS,
} from '../test/utils/HostileSelections';
import {
  facadeOf,
  jsonOf,
  realmsListedAs,
  SERVICE_ENTITIES,
  servicesTenant,
  THEME_ENTITIES,
  themesTenant,
  withPolluted,
} from '../test/utils/ThemesServicesKit';
import { getHelpMetadata } from '../utils/HelpUtils';
import { FrodoError } from './FrodoError';
import {
  type ObjectSelector,
  type PullResult,
  type PushOutcome,
} from './OpsTypes';
import {
  pullServicesConfig,
  pushServicesConfig,
  splitServicesConfig,
} from './ServiceOps';
import {
  pullThemesConfig,
  pushThemesConfig,
  splitThemesConfig,
} from './ThemeOps';

afterEach(restoreAdapter);

type Options = Record<string, unknown>;

/** What the two types are, as far as these tests are concerned. */
type Subject = {
  title: string;
  /** The module of the facade. */
  module: 'theme' | 'service';
  pullName: string;
  pushName: string;
  pull: (options: Options) => Promise<PullResult>;
  push: (options: Options) => Promise<PushOutcome[]>;
  /** A tenant that holds the golden objects of alpha and bravo, and one object of the root realm. */
  tenant: (deployment?: string) => RoutedTenant;
  /** The golden files and one object of the root realm. */
  files: () => Record<string, string>;
  /** Files of alpha that cannot be used. */
  broken: Record<string, string>;
  /** A selection that names one object of alpha, and one that names another. */
  one: ObjectSelector;
  another: ObjectSelector;
};

const rootTheme = {
  _id: 'id-root',
  name: 'Root theme',
  isDefault: false,
  linkedTrees: [],
};
const rootService = {
  _id: '',
  _rev: '1',
  _type: { _id: 'r', name: 'r', collection: false },
};

const SUBJECTS: Subject[] = [
  {
    title: 'the themes',
    module: 'theme',
    pullName: 'pullThemesConfig',
    pushName: 'pushThemesConfig',
    pull: (options) => pullThemesConfig(options as never),
    push: (options) => pushThemesConfig(options as never),
    tenant: (deployment = 'cloud') =>
      themesTenant({ ...THEME_ENTITIES, '/': [rootTheme] }, {}, { deployment }),
    files: () => ({
      ...Object.fromEntries(
        splitThemesConfig({ themes: THEME_ENTITIES }).fileSet.files.map(
          (file) => [file.path, file.content]
        )
      ),
      'realms/root/themes/Root theme/Root theme.json': jsonOf(rootTheme),
    }),
    broken: {
      'realms/alpha/themes/zz-broken/zz-broken.json': '{ "name": "x" }',
    },
    one: { id: '7d3a9b10-1c2e-4f56-9a77-3b8e0c5d4e02' },
    another: { name: 'Zion Light' },
  },
  {
    title: 'the services',
    module: 'service',
    pullName: 'pullServicesConfig',
    pushName: 'pushServicesConfig',
    pull: (options) => pullServicesConfig(options as never),
    push: (options) => pushServicesConfig(options as never),
    tenant: (deployment = 'cloud') =>
      servicesTenant(
        { ...SERVICE_ENTITIES, '/': [rootService] },
        {},
        { deployment }
      ),
    files: () => ({
      ...Object.fromEntries(
        splitServicesConfig({ services: SERVICE_ENTITIES }).fileSet.files.map(
          (file) => [file.path, file.content]
        )
      ),
      'realms/root/services/r.json': jsonOf(rootService),
    }),
    broken: { 'realms/alpha/services/zz-broken.json': '{}' },
    one: { id: 'baseurl' },
    another: { id: 'session' },
  },
];

/** The id of each outcome, and its error and its skipped, read as members of the outcome itself. */
const summary = (outcomes: PushOutcome[]) =>
  outcomes.map((outcome) => [
    outcome.id,
    Object.hasOwn(outcome, 'error') ? (outcome.error as Error).message : null,
    Object.hasOwn(outcome, 'skipped') ? outcome.skipped : null,
  ]);

/** What a tenant was sent in writes: the path and the body of each, so that what was written shows. */
const writtenTo = (tenant: RoutedTenant) =>
  tenant
    .requests()
    .filter(({ method }) => method === 'PUT')
    .map(({ path, body }) => `${path} ${JSON.stringify(body)}`);

/** The realms of the outcomes, in the order in which they come. */
const realmsOf = (outcomes: PushOutcome[]) => [
  ...new Set(outcomes.map(({ id }) => id.split('/')[0])),
];

describe.each(SUBJECTS)(
  'select in the pull and the push of $title',
  (subject) => {
    const { pull, push, tenant, files, one, another } = subject;
    /** The module of the facade for the type, with the two methods under test as plain functions. */
    const facade = (held: RoutedTenant) =>
      (
        facadeOf(held) as unknown as Record<
          string,
          Record<string, (...args: unknown[]) => Promise<any>>
        >
      )[subject.module];

    describe('a selection that is refused', () => {
      it.each([
        ['nothing in it', {}],
        ['two members', { id: 'a', name: 'b' }],
        ['an empty id', { id: '' }],
        ['an id that is not a text', { id: 5 }],
        ['a member that no selection has', { ids: ['a'] }],
        ['no object', null],
      ])('sends nothing and says so: %s', async (_what, select) => {
        for (const realm of [undefined, 'alpha', '/']) {
          const held = tenant();
          const result = await pull({ realm, select, state: held.state });

          expect(held.seen()).toEqual([]);
          expect(result.fileSet.files).toEqual([]);
          expect(result.fileSet.ownedFolders).toEqual([]);
          expect(result.findings).toEqual([
            { kind: 'refused', message: expect.stringMatching(/selection/) },
          ]);
        }
        const counting = countingReader(files());
        const held = tenant();

        const refused = push({
          reader: counting.reader,
          select,
          state: held.state,
        });

        await expect(refused).rejects.toThrow(FrodoError);
        expect(counting.asked).toEqual({ read: [], listed: [] });
        expect(held.seen()).toEqual([]);
      });
    });

    describe('a selection that the caller controls beyond its data', () => {
      it.each(HOSTILE_SELECTIONS)(
        'is refused for %s, with a fixed sentence that holds nothing of the caller',
        async (_label, make) => {
          for (const realm of [undefined, 'alpha', '/']) {
            const held = tenant();
            const result = await pull({
              realm,
              select: make(),
              state: held.state,
            });

            expect(held.seen()).toEqual([]);
            expect(result.fileSet.files).toEqual([]);
            expect(result.findings).toEqual([
              { kind: 'refused', message: expect.stringMatching(/selection/) },
            ]);
            expect(JSON.stringify(result)).not.toContain(CALLER_SECRET);
          }
          const counting = countingReader(files());
          const held = tenant();

          const error = await push({
            reader: counting.reader,
            select: make(),
            state: held.state,
          }).catch((caught: unknown) => caught);

          expect(error).toBeInstanceOf(FrodoError);
          expect((error as Error).message).toMatch(/selection.*\.$/);
          expect(everythingOf(error)).not.toContain(CALLER_SECRET);
          expect(counting.asked).toEqual({ read: [], listed: [] });
          expect(held.seen()).toEqual([]);
        }
      );

      it('is refused through the facade as well, for a revoked Proxy', async () => {
        const { proxy, revoke } = Proxy.revocable({}, {});
        revoke();
        const held = tenant();
        const counting = countingReader(files());

        const result = await facade(held)[subject.pullName]('alpha', proxy);
        const error = await facade(held)
          [subject.pushName](counting.reader, 'alpha', proxy)
          .catch((caught: unknown) => caught);

        expect(result.findings).toEqual([
          { kind: 'refused', message: 'the selection could not be read' },
        ]);
        expect((error as Error).message).toBe(
          'The selection could not be read.'
        );
        expect(held.seen()).toEqual([]);
        expect(counting.asked).toEqual({ read: [], listed: [] });
      });

      it('is copied once: what the caller changes while the tenant is asked or the folder is listed changes nothing', async () => {
        const reference = {
          pulled: await pull({ select: { ...one }, state: tenant().state }),
          pushed: await push({
            reader: readerOf(files()),
            realm: 'alpha',
            select: { ...one },
            state: tenant().state,
          }),
        };
        let changes = 0;
        const select = { ...one };
        // the caller's object is changed under the pull and the push while they work
        const change = () => {
          Object.assign(select, another);
          changes += 1;
        };
        const pulling = tenant();
        pulling.state.setDebugHandler(change);
        const inner = readerOf(files());

        const pulled = await pull({ select, state: pulling.state });
        Object.assign(select, one);
        const pushed = await push({
          reader: {
            readFile: (path: string) => inner.readFile(path),
            listDirectory: async (path: string) => {
              change();
              return inner.listDirectory(path);
            },
          },
          realm: 'alpha',
          select,
          state: tenant().state,
        });

        expect(changes).toBeGreaterThan(1);
        expect(pulled).toEqual(reference.pulled);
        expect(pushed).toEqual(reference.pushed);
      });
    });

    describe('a name on Object.prototype', () => {
      /** Everything that the pull and the push give for the golden objects, as plain data. */
      const scenario = async () => {
        const results: Record<string, unknown> = {};
        results.pullAll = await pull({ state: tenant().state });
        results.pullOne = await pull({
          select: { ...one },
          state: tenant().state,
        });
        results.pullNone = await pull({
          select: { id: 'nowhere' },
          state: tenant().state,
        });
        results.pullRefused = await pull({
          select: {},
          state: tenant().state,
        });
        const every = tenant();
        results.pushAll = summary(
          await push({
            reader: readerOf(files()),
            realm: 'alpha',
            state: every.state,
          })
        );
        results.writtenAll = writtenTo(every);
        const selected = tenant();
        results.pushOne = summary(
          await push({
            reader: readerOf({
              ...files(),
              ...subject.broken,
            }),
            select: { ...one },
            state: selected.state,
          })
        );
        results.writtenOne = writtenTo(selected);
        results.pushNone = summary(
          await push({
            // a file that cannot be used and no file for the selection: its outcome is an error that names the file
            reader: readerOf({ ...files(), ...subject.broken }),
            select: { id: 'nowhere' },
            state: tenant().state,
          })
        );
        results.pushRefused = await push({
          reader: readerOf(files()),
          select: {},
          state: tenant().state,
        }).catch((caught: unknown) => (caught as Error).message);
        const ordered = tenant('forgeops');
        results.pushOrdered = summary(
          await push({
            reader: realmsListedAs(readerOf(files()), [
              'bravo',
              'root',
              'alpha',
            ]),
            realmOrder: 'folder-name',
            state: ordered.state,
          })
        );
        return JSON.parse(JSON.stringify(results)) as unknown;
      };

      const NAMES = [
        'skipped',
        'selected',
        'refusal',
        'selector',
        'refused',
        'select',
        'realmOrder',
        'id',
        'name',
        'prefixes',
        'object',
        'service',
        'shown',
      ];
      const FORMS: [string, unknown][] = [
        ['a text', 'POLLUTED'],
        ['true', true],
        [
          'an object',
          { id: 'POLLUTED', name: 'POLLUTED', prefixes: ['POLLUTED'] },
        ],
        ['a list', ['POLLUTED']],
      ];

      it('is not the one that these tests of it vary: a clean run finds, skips, refuses and orders', async () => {
        const clean = (await scenario()) as Record<string, any>;

        expect(clean.pullAll.fileSet.files.length).toBeGreaterThan(
          clean.pullOne.fileSet.files.length
        );
        expect(clean.pullOne.fileSet.files.length).toBeGreaterThan(0);
        expect(clean.pullNone.findings.map((f: any) => f.kind)).toContain(
          'unreadable'
        );
        expect(clean.pullRefused.findings.map((f: any) => f.kind)).toEqual([
          'refused',
        ]);
        expect(clean.pushOne.some(([, , skipped]: unknown[]) => skipped)).toBe(
          true
        );
        expect(clean.pushNone.every(([, error]: unknown[]) => error)).toBe(
          true
        );
        expect(
          clean.pushNone.some(([id]: string[]) => id.includes('zz-broken'))
        ).toBe(true);
        expect(clean.pushRefused).toMatch(/selection/);
        expect(
          realmsOf(clean.pushOrdered.map(([id]: string[]) => ({ id })))
        ).toEqual(['alpha', 'bravo', 'root']);
      });

      describe.each(NAMES)('`%s`', (name) => {
        it.each(FORMS)(
          'holding %s changes none of the results',
          async (_form, value) => {
            const clean = await scenario();

            const polluted = await withPolluted(name, value, scenario);

            expect(polluted).toEqual(clean);
          }
        );
      });
    });

    describe('the facade', () => {
      it('passes the selection and the order on, and has them as its last arguments', async () => {
        const held = tenant('forgeops');
        const viaFacade = await facade(held)[subject.pushName](
          realmsListedAs(readerOf(files()), ['bravo', 'root', 'alpha']),
          undefined,
          undefined,
          'folder-name'
        );
        const selected = await facade(tenant())[subject.pullName]('alpha', one);
        const pushed = await facade(tenant())[subject.pushName](
          readerOf(files()),
          'alpha',
          another
        );

        expect(realmsOf(viaFacade)).toEqual(['alpha', 'bravo', 'root']);
        expect(selected).toEqual(
          await pull({ realm: 'alpha', select: one, state: tenant().state })
        );
        expect(pushed).toHaveLength(1);
      });

      it('leaves the realm of the state as the caller had it', async () => {
        const held = tenant();
        held.state.setRealm('bravo');

        await pull({ select: one, state: held.state });
        await push({
          reader: readerOf(files()),
          select: one,
          state: held.state,
        });

        expect(held.state.getRealm()).toBe('bravo');
      });
    });

    describe('the order of the realms in the push', () => {
      const run = async (
        realmOrder: unknown,
        deployment: string,
        select?: ObjectSelector
      ) => {
        const held = tenant(deployment);
        const outcomes = await push({
          reader: realmsListedAs(readerOf(files()), ['bravo', 'root', 'alpha']),
          ...(realmOrder === undefined ? {} : { realmOrder }),
          ...(select ? { select } : {}),
          state: held.state,
        });
        return { held, outcomes };
      };

      it('is the order of the names of the realms by default, in which the root realm comes first, and the order of the names of the folders when asked for, in which it comes last', async () => {
        const left = await run(undefined, 'forgeops');
        const named = await run('realm-name', 'forgeops');
        const folders = await run('folder-name', 'forgeops');

        expect(realmsOf(left.outcomes)).toEqual(['root', 'alpha', 'bravo']);
        expect(named.outcomes).toEqual(left.outcomes);
        expect(realmsOf(folders.outcomes)).toEqual(['alpha', 'bravo', 'root']);
      });

      it('changes the order and nothing else: the same outcomes, and the same requests in another order', async () => {
        const byRealm = await run('realm-name', 'forgeops');
        const byFolder = await run('folder-name', 'forgeops');

        expect(summary(byFolder.outcomes).sort()).toEqual(
          summary(byRealm.outcomes).sort()
        );
        expect([...byFolder.held.seen()].sort()).toEqual(
          [...byRealm.held.seen()].sort()
        );
        expect(writtenTo(byFolder.held)).toHaveLength(
          writtenTo(byRealm.held).length
        );
      });

      it('does not change the push of a Cloud deployment, which has no root realm to move, nor the push of one realm', async () => {
        const cloud = await run('realm-name', 'cloud');
        const cloudFolders = await run('folder-name', 'cloud');
        const held = tenant('forgeops');
        const oneRealm = await push({
          reader: readerOf(files()),
          realm: 'bravo',
          realmOrder: 'folder-name',
          state: held.state,
        });

        expect(realmsOf(cloud.outcomes)).toEqual(['alpha', 'bravo']);
        expect(cloudFolders.outcomes).toEqual(cloud.outcomes);
        expect(realmsOf(oneRealm)).toEqual(['bravo']);
      });

      it('works together with a selection: the realm that holds no such object has its error, in its place', async () => {
        const left = await run(undefined, 'forgeops', one);
        const folders = await run('folder-name', 'forgeops', one);

        expect(realmsOf(left.outcomes)).toEqual(['root', 'alpha', 'bravo']);
        expect(realmsOf(folders.outcomes)).toEqual(['alpha', 'bravo', 'root']);
        expect(
          summary(folders.outcomes).filter(([, error]) => error)
        ).toHaveLength(2);
      });

      it.each([
        ['a text that is none of the two', 'name'],
        ['an empty text', ''],
        ['another case', 'Realm-Name'],
        ['a number', 5],
        ['null', null],
        ['an object', { order: 'folder-name' }],
        ['a text that holds a secret', CALLER_SECRET],
      ])(
        'is refused before a folder is listed or read: %s',
        async (_what, realmOrder) => {
          const counting = countingReader(files());
          const held = tenant();

          const error = await push({
            reader: counting.reader,
            realmOrder,
            state: held.state,
          }).catch((caught: unknown) => caught);

          expect(error).toBeInstanceOf(FrodoError);
          expect((error as Error).message).toBe(
            'The order of the realms is not one of realm-name and folder-name.'
          );
          expect(everythingOf(error)).not.toContain(CALLER_SECRET);
          expect(counting.asked).toEqual({ read: [], listed: [] });
          expect(held.seen()).toEqual([]);
        }
      );

      it('is read once, as a member of the options themselves: a getter that throws is refused', async () => {
        const options: Options = {
          reader: readerOf(files()),
          state: tenant().state,
        };
        Object.defineProperty(options, 'realmOrder', {
          enumerable: true,
          get() {
            throw new Error(CALLER_SECRET);
          },
        });

        const error = await push(options).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(FrodoError);
        expect(everythingOf(error)).not.toContain(CALLER_SECRET);
      });
    });

    describe('the generated help of the facade', () => {
      const helpOf = (name: string) =>
        getHelpMetadata().find((doc) => doc.methodName === name);
      const COMMAND_LINE_WORDS =
        /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/;

      it('names `select` as an optional selection of the pull and of the push, and `realmOrder` as the last argument of the push, with its two values and its default', () => {
        const pullDoc = helpOf(subject.pullName);
        const pushDoc = helpOf(subject.pushName);

        expect(pullDoc?.params.map((p) => p.name)).toEqual(['realm', 'select']);
        expect(pushDoc?.params.map((p) => p.name)).toEqual([
          'reader',
          'realm',
          'select',
          'realmOrder',
        ]);
        expect(pullDoc?.signature).toContain('select?: ObjectSelector');
        expect(pushDoc?.signature).toContain(
          "realmOrder?: 'realm-name' | 'folder-name'"
        );
        for (const doc of [pullDoc, pushDoc]) {
          expect(
            doc?.params.find((p) => p.name === 'select')?.description
          ).toMatch(/^Optional\./);
          expect(JSON.stringify(doc)).not.toMatch(COMMAND_LINE_WORDS);
        }
        expect(
          pushDoc?.params.find((p) => p.name === 'realmOrder')?.description
        ).toMatch(
          /^Optional\..*realm-name.*folder-name.*Default: `realm-name`/
        );
      });
    });
  }
);
