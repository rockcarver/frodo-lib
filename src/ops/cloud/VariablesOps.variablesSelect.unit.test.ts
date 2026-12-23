/**
 * Run tests
 *
 *        npm run test:only -- src/ops/cloud/VariablesOps.variablesSelect
 *
 * What is true of the pull and the push of the variables as a file set when they are given `select`, which names one variable by
 * its id (`pullVariablesConfig` and `pushVariablesConfig` in `src/ops/cloud/VariablesOps.ts`, and the methods of the facade). A
 * variable has no name of its own that a file or a list holds, so the variables take an id and refuse the other two members of a
 * selection. What they do when `select` is left out is in `FileSetSelect.defaults.variables.unit.test.ts`, and what they do for
 * every variable is in `VariablesOps.variablesFileSet.unit.test.ts`; the engine under them is in
 * `internal/FileSetEngine.select.unit.test.ts`.
 *
 * - The pull sends the one request of the list and splits the whole answer, so that the file of the selected variable is the
 *   file of the pull of every variable, byte for byte, and the findings are those that are about that variable; the set owns no
 *   folder, because a set that holds one variable must not make a caller remove the others; a list that holds no such variable
 *   says so in one finding.
 * - The push lists and reads every file of the folder up to its JSON, and reads, checks the ESVs of, and writes only the
 *   selected variable; the file of a variable that was not selected has no outcome and no request; a file that cannot be used is
 *   an error, or is left alone when the selected variable is in another file.
 * - A selection that is refused sends nothing: a finding for the pull, a throw for the push.
 *
 * Hermetic: the variables of the golden folder, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrodoLib } from '../../lib/FrodoLib';
import {
  routedTenant,
  type RoutedTenant,
} from '../../test/utils/AgentFamilyKit';
import {
  countingReader,
  esvListRoutes,
  everythingOf,
  filesBelow,
  readerOf,
  restoreAdapter,
} from '../../test/utils/FileSetTestKit';
import {
  CALLER_SECRET,
  HOSTILE_SELECTIONS,
  ODD_BUT_FINE_SELECTIONS,
} from '../../test/utils/HostileSelections';
import { getHelpMetadata } from '../../utils/HelpUtils';
import { FrodoError } from '../FrodoError';
import { type PullResult } from '../OpsTypes';
import {
  mergeVariablesConfig,
  pullVariablesConfig,
  pushVariablesConfig,
  splitVariablesConfig,
} from './VariablesOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../../test/golden/variables', import.meta.url)
);
const FOLDER = 'esvs/variables';
const LIST = 'GET /environment/variables';
const SCOPE = 'fr:idc:esv:read fr:idc:esv:update';
const ONE = (id: string) => `/environment/variables/${id}`;

/** The id of each golden variable. */
const URL_ID = 'esv-matrix-url';
const GREETING = 'esv-zion-greeting';
const PORT = 'esv-zion-port';
const NO_DESCRIPTION = 'esv-zion-no-description';

const COMMAND_LINE_WORDS = /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/;

const b64 = (text: string): string => Buffer.from(text).toString('base64');
const entities = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

const variable = (
  id: unknown,
  more: Record<string, unknown> = {}
): Record<string, unknown> => ({
  _id: id,
  description: 'a sample description',
  expressionType: 'string',
  lastChangeDate: '2026-01-02T03:04:05.123456Z',
  lastChangedBy: 'sample-service-account',
  loaded: true,
  valueBase64: b64('sample-clear-value'),
  ...more,
});

const page = (
  result: unknown,
  more: Record<string, unknown> = {}
): { data: unknown } => ({
  data: {
    result,
    resultCount: Array.isArray(result) ? result.length : 0,
    pagedResultsCookie: null,
    totalPagedResultsPolicy: 'NONE',
    totalPagedResults: -1,
    remainingPagedResults: -1,
    ...more,
  },
});

const fileOf = (id: string, more: Record<string, unknown> = {}): string =>
  `${JSON.stringify(
    {
      _id: id,
      description: 'a sample description',
      expressionType: 'string',
      valueBase64: `\${${id.toUpperCase().replaceAll('-', '_')}}`,
      ...more,
    },
    null,
    2
  )}\n`;

const envName = (id: string): string => id.toUpperCase().replaceAll('-', '_');

/** A tenant whose list holds the given entries. */
const listing = (result: unknown[] = entities()): RoutedTenant =>
  routedTenant({ [LIST]: page(result) }, { scope: SCOPE });

/** A tenant that writes any variable and holds none, with a value in the state for each variable of the golden folder. */
const writing = (
  extra: Record<string, unknown> = {},
  ids: string[] = entities().map((entity) => entity._id as string)
): RoutedTenant => {
  const tenant = routedTenant(
    {
      'GET /environment/variables/*': { status: 404, data: {} },
      'PUT /environment/variables/*': ({ body }) => ({ data: body }),
      ...(extra as never),
    },
    { scope: SCOPE }
  );
  for (const id of ids) tenant.state.setEnv(envName(id), `${id} value`);
  return tenant;
};

const writesOf = (tenant: RoutedTenant) =>
  tenant.seen().filter((line) => line.startsWith('PUT '));

/** What a caller sees of each outcome: the id, whether it failed, and whether it was left alone (own members only). */
const summaryOf = (
  outcomes: { id: string; error?: Error; skipped?: string }[]
): [string, 'error' | undefined, 'skipped' | undefined][] =>
  outcomes.map((outcome) => [
    outcome.id,
    Object.hasOwn(outcome, 'error') && outcome.error !== undefined
      ? 'error'
      : undefined,
    Object.hasOwn(outcome, 'skipped') && outcome.skipped !== undefined
      ? 'skipped'
      : undefined,
  ]);

describe('pullVariablesConfig with select', () => {
  let full: PullResult;
  beforeAll(async () => {
    full = await pullVariablesConfig({ state: listing().state });
  });
  const fileOfFullPull = (id: string) =>
    full.fileSet.files.filter(({ path }) => path === `${FOLDER}/${id}.json`);

  describe('what is requested', () => {
    it('sends the one request of the list, as the pull of every variable does, and reads no variable by itself', async () => {
      const tenant = listing();

      await pullVariablesConfig({ select: { id: PORT }, state: tenant.state });

      expect(tenant.seen()).toEqual([LIST]);
    });

    it('sends nothing with a token that has not the scope that reads the ESVs, and fails as the pull of every variable does', async () => {
      const tenant = routedTenant(
        { [LIST]: page(entities()) },
        { scope: 'fr:idc:esv:update' }
      );

      await expect(
        pullVariablesConfig({ select: { id: PORT }, state: tenant.state })
      ).rejects.toThrow(FrodoError);
      expect(tenant.seen()).toEqual([]);
    });
  });

  describe('by id', () => {
    it.each([URL_ID, GREETING, NO_DESCRIPTION, PORT])(
      'gives the file of the pull of every variable for %s, byte for byte, and no other file, and owns no folder',
      async (id) => {
        const result = await pullVariablesConfig({
          select: { id },
          state: listing().state,
        });

        expect(result.fileSet.files).toEqual(fileOfFullPull(id));
        expect(result.fileSet.files).toHaveLength(1);
        expect(result.fileSet.ownedFolders).toEqual([]);
        expect(result.findings).toEqual([]);
      }
    );

    it('gives the file of a variable that the answer holds with other members, as the pull of every variable does, and no value', async () => {
      const result = await pullVariablesConfig({
        select: { id: 'esv-zion-more' },
        state: listing([
          variable('esv-zion-more', { value: 'sample-clear-value', _rev: '3' }),
        ]).state,
      });

      expect(result.fileSet.files).toHaveLength(1);
      expect(JSON.stringify(result)).not.toContain('sample-clear-value');
      expect(JSON.stringify(result)).not.toContain(b64('sample-clear-value'));
    });

    it.each([
      ['in another case', 'ESV-ZION-PORT'],
      ['with a blank', ` ${PORT}`],
      ['as the start of an id', 'esv-zion'],
      ['with the placeholder instead of the id', 'ESV_ZION_PORT'],
    ])('compares the id as it is: not %s', async (_what, id) => {
      const tenant = listing();

      const result = await pullVariablesConfig({
        select: { id },
        state: tenant.state,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id,
          message: 'the list holds no variable with this id',
        },
      ]);
      expect(tenant.seen()).toEqual([LIST]);
    });

    it('says in one finding that the list holds no variable with the id, and the finding has no name and no word of a command line', async () => {
      const result = await pullVariablesConfig({
        select: { id: 'esv-nowhere' },
        state: listing().state,
      });

      expect(result.findings).toHaveLength(1);
      expect(Object.hasOwn(result.findings[0], 'name')).toBe(false);
      expect(result.findings[0].message).not.toContain('esv-nowhere');
      expect(result.findings[0].message).not.toMatch(COMMAND_LINE_WORDS);
    });

    it('says the same for an empty list', async () => {
      const result = await pullVariablesConfig({
        select: { id: PORT },
        state: listing([]).state,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['unreadable', PORT],
      ]);
    });
  });

  describe('a variable that cannot be written, or not whole', () => {
    const entries = [
      variable('esv-a'),
      variable('esv-b/c'),
      variable('esv-same'),
      variable('esv-SAME'),
      variable('esv-text', { description: 5 }),
      variable('esv-é'),
      null,
    ];

    it.each([
      ['esv-b/c', 'refused'],
      ['esv-text', 'refused'],
      ['esv-é', 'refused'],
    ])(
      'gives the finding of the pull of every variable for the selected %s, and no file',
      async (id, kind) => {
        const result = await pullVariablesConfig({
          select: { id },
          state: listing(entries).state,
        });

        expect(result.fileSet.files).toEqual([]);
        // the findings about the other entries (the entry that is no object, the ids that collide) are not given
        expect(result.findings).toEqual([
          { kind, id, message: expect.any(String) },
        ]);
      }
    );

    it('has no finding for a variable that was not selected, whatever is wrong with it', async () => {
      const result = await pullVariablesConfig({
        select: { id: 'esv-a' },
        state: listing(entries).state,
      });

      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        `${FOLDER}/esv-a.json`,
      ]);
      const ids = result.findings.map(({ id }) => id);
      for (const other of ['esv-b/c', 'esv-text', 'esv-é', 'esv-same']) {
        expect(ids).not.toContain(other);
      }
    });

    it('names the id that keeps the placeholder in the collision of the selected variable, whichever of the two ids is selected', async () => {
      const kept = await pullVariablesConfig({
        select: { id: 'esv-SAME' },
        state: listing(entries).state,
      });
      const lost = await pullVariablesConfig({
        select: { id: 'esv-same' },
        state: listing(entries).state,
      });

      // the id that sorts first keeps the placeholder and has its file, and the finding of the other one names it
      expect(kept.fileSet.files.map(({ path }) => path)).toEqual([
        `${FOLDER}/esv-SAME.json`,
      ]);
      expect(lost.fileSet.files).toEqual([]);
      expect(lost.findings).toEqual(
        expect.arrayContaining([
          {
            kind: 'collision',
            id: 'esv-same',
            firstId: 'esv-SAME',
            message: 'its placeholder is the placeholder of another variable',
          },
        ])
      );
      // the finding is the finding of the other one when the first is selected
      expect(
        kept.findings.some(
          ({ kind, firstId }) => kind === 'collision' && firstId === 'esv-SAME'
        )
      ).toBe(true);
    });

    it('gives the file of the selected variable and the finding that the list is cut, and still owns no folder', async () => {
      const tenant = routedTenant(
        { [LIST]: page(entities(), { remainingPagedResults: 4 }) },
        { scope: SCOPE }
      );

      const result = await pullVariablesConfig({
        select: { id: PORT },
        state: tenant.state,
      });

      expect(result.fileSet.files).toEqual(fileOfFullPull(PORT));
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0].kind).toBe('unreadable');
    });
  });

  describe('an answer of the tenant that is odd', () => {
    it('lists entries that are not objects or hold no id of their own, which the selection never names and which never make it throw', async () => {
      const result = await pullVariablesConfig({
        select: { id: 'esv-wanted' },
        state: listing([
          7,
          'text',
          ['list'],
          { description: 'no id' },
          { _id: 7 },
          variable('esv-wanted'),
        ]).state,
      });

      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        `${FOLDER}/esv-wanted.json`,
      ]);
    });

    it('is not given an id by an `_id` in Object.prototype, for an entry of the list that has none of its own', async () => {
      Object.defineProperty(Object.prototype, '_id', {
        value: 'esv-wanted',
        configurable: true,
        writable: true,
        enumerable: false,
      });
      try {
        const tenant = listing([{ description: 'no id of its own' }]);

        const result = await pullVariablesConfig({
          select: { id: 'esv-wanted' },
          state: tenant.state,
        });

        expect(result.fileSet.files).toEqual([]);
        expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
          ['unreadable', 'esv-wanted'],
        ]);
      } finally {
        delete (Object.prototype as Record<string, unknown>)._id;
      }
    });
  });

  describe('a selection that is refused', () => {
    it.each([
      ['a name', { name: 'a name' }],
      ['prefixes', { prefixes: ['esv'] }],
      ['an id and a name', { id: PORT, name: 'a name' }],
      ['an id and prefixes', { id: PORT, prefixes: ['esv'] }],
      ['none of the members', {}],
      ['an id that is empty', { id: '' }],
      ['an id that is a number', { id: 5 }],
      ['an id that is a list', { id: [PORT] }],
      ['an id that is null', { id: null }],
      ['a member that no selection has', { id: PORT, other: 'x' }],
      ['a list', [PORT]],
      ['null', null],
      ['a text', PORT],
      ['a number', 7],
    ])(
      'is one refused finding, with no id and no name, an empty file set and no request, for %s',
      async (_what, select) => {
        const tenant = listing();

        const result = await pullVariablesConfig({
          select: select as never,
          state: tenant.state,
        });

        expect(tenant.seen()).toEqual([]);
        expect(result.fileSet.files).toEqual([]);
        expect(result.fileSet.ownedFolders).toEqual([]);
        expect(result.findings).toHaveLength(1);
        expect(result.findings[0].kind).toBe('refused');
        expect(Object.hasOwn(result.findings[0], 'id')).toBe(false);
        expect(Object.hasOwn(result.findings[0], 'name')).toBe(false);
        expect(result.findings[0].message).not.toMatch(COMMAND_LINE_WORDS);
      }
    );

    it('says what a variable can be selected by when the selection holds a name or prefixes', async () => {
      const result = await pullVariablesConfig({
        select: { name: 'a name' } as never,
        state: listing().state,
      });

      expect(result.findings[0].message).toMatch(/does not take/);
      expect(result.findings[0].message).toMatch(/id/);
    });

    it.each(HOSTILE_SELECTIONS)(
      'is refused for %s: one refused finding with a fixed sentence, no request, and nothing of the caller in the result',
      async (_label, make) => {
        const tenant = listing();

        const result = await pullVariablesConfig({
          select: make() as never,
          state: tenant.state,
        });

        expect(tenant.seen()).toEqual([]);
        expect(result.fileSet.files).toEqual([]);
        expect(result.fileSet.ownedFolders).toEqual([]);
        expect(result.findings).toEqual([
          { kind: 'refused', message: expect.stringMatching(/selection/) },
        ]);
        expect(JSON.stringify(result)).not.toContain(CALLER_SECRET);
      }
    );

    it.each(
      // the selections of the table that take the id `a`, the one id that the made-up list holds
      ODD_BUT_FINE_SELECTIONS.filter(
        ([, , taken]) => JSON.stringify(taken) === '{"id":"a"}'
      )
    )(
      'takes the selection that looks odd and is a plain value: %s',
      async (_label, make) => {
        const tenant = listing([variable('a')]);

        const result = await pullVariablesConfig({
          select: make() as never,
          state: tenant.state,
        });

        expect(result.findings).toEqual([]);
        expect(result.fileSet.files.map(({ path }) => path)).toEqual([
          `${FOLDER}/a.json`,
        ]);
      }
    );

    it.each(['id', 'name', 'prefixes'])(
      'is not made by a `%s` in Object.prototype: a pull without a selection is the full pull, and an empty selection is refused',
      async (member) => {
        const polluted = member === 'prefixes' ? ['esv'] : PORT;
        Object.defineProperty(Object.prototype, member, {
          value: polluted,
          configurable: true,
          writable: true,
          enumerable: false,
        });
        try {
          const without = await pullVariablesConfig({
            state: listing().state,
          });
          const empty = await pullVariablesConfig({
            select: {} as never,
            state: listing().state,
          });

          expect(without).toEqual(full);
          expect(empty.findings.map(({ kind }) => kind)).toEqual(['refused']);
          expect(empty.fileSet.files).toEqual([]);
        } finally {
          delete (Object.prototype as Record<string, unknown>)[member];
        }
      }
    );

    it('refuses a selection whose id is a getter, and reads nothing through it', async () => {
      let reads = 0;
      const select = {};
      Object.defineProperty(select, 'id', {
        enumerable: true,
        get() {
          reads += 1;
          return reads === 1 ? PORT : GREETING;
        },
      });

      const result = await pullVariablesConfig({
        select: select as never,
        state: listing().state,
      });

      // a getter is not a plain value: the selection is refused, and nothing was read through it
      expect(result.findings.map(({ kind }) => kind)).toEqual(['refused']);
      expect(reads).toBe(0);
    });
  });
});

describe('pushVariablesConfig with select', () => {
  describe('by id', () => {
    it('writes the variable and no other, and has no outcome for the variables that were not selected', async () => {
      const tenant = writing();

      const outcomes = await pushVariablesConfig({
        reader: readerOf(goldenFiles()),
        select: { id: PORT },
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: PORT }]);
      expect(tenant.seen()).toEqual([`GET ${ONE(PORT)}`, `PUT ${ONE(PORT)}`]);
    });

    it('sends for the selected variable the requests that the push of every variable sends for it', async () => {
      // the tenant that is made last gets every request, so each is made right before the push that uses it
      const every = writing();
      await pushVariablesConfig({
        reader: readerOf(goldenFiles()),
        state: every.state,
      });
      const one = writing();
      await pushVariablesConfig({
        reader: readerOf(goldenFiles()),
        select: { id: GREETING },
        state: one.state,
      });

      const requestsFor = (tenant: RoutedTenant) =>
        tenant
          .requests()
          .filter(({ path }) => path === ONE(GREETING))
          .map(({ method, body }) => ({ method, body }));
      expect(requestsFor(one)).toHaveLength(2);
      expect(requestsFor(one)).toEqual(requestsFor(every));
      expect(one.seen()).toHaveLength(2);
      expect(every.seen()).toHaveLength(8);
    });

    it.each([
      ['in another case', 'ESV-ZION-PORT'],
      ['with a blank', ` ${PORT}`],
      ['as the start of an id', 'esv-zion'],
    ])(
      'is matched by the id of the file as it is: not %s',
      async (_what, id) => {
        const tenant = writing();

        const outcomes = await pushVariablesConfig({
          reader: readerOf(goldenFiles()),
          select: { id },
          state: tenant.state,
        });

        expect(summaryOf(outcomes)).toEqual([[id, 'error', undefined]]);
        expect(outcomes[0].error?.message).toBe(
          'No file of the folder esvs/variables holds the variable that was selected.'
        );
        expect(tenant.seen()).toEqual([]);
      }
    );

    it('does not write a variable that is not in the files, says so with the selected id for the id of the outcome, and sends nothing', async () => {
      const tenant = writing();

      const outcomes = await pushVariablesConfig({
        reader: readerOf(goldenFiles()),
        select: { id: 'esv-nowhere' },
        state: tenant.state,
      });

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].id).toBe('esv-nowhere');
      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
      expect(outcomes[0].error?.message).not.toMatch(COMMAND_LINE_WORDS);
      expect(tenant.seen()).toEqual([]);
    });

    it('does the same for a folder with no file', async () => {
      const tenant = writing();

      const outcomes = await pushVariablesConfig({
        reader: readerOf({}),
        select: { id: PORT },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([[PORT, 'error', undefined]]);
      expect(tenant.seen()).toEqual([]);
    });

    it('matches a file whose id is made by a value of the state by the id that it makes', async () => {
      const tenant = writing();
      tenant.state.setEnv('PART', 'filled');

      const outcomes = await pushVariablesConfig({
        reader: readerOf({
          [`${FOLDER}/a.json`]: JSON.stringify({
            _id: 'esv-${PART}',
            valueBase64: 'a plain value',
          }),
        }),
        select: { id: 'esv-filled' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        ['esv-filled', undefined, undefined],
      ]);
      expect(writesOf(tenant)).toEqual([
        'PUT /environment/variables/esv-filled',
      ]);
    });

    it('does not find a variable that only a value would name in a file that writes another id', async () => {
      const tenant = writing();
      tenant.state.setEnv(
        'REST',
        '"_id": "esv-evil", "valueBase64": "a plain value"'
      );

      const outcomes = await pushVariablesConfig({
        reader: readerOf({
          [`${FOLDER}/esv-a.json`]: '{ "_id": "esv-a", ${REST} }',
        }),
        select: { id: 'esv-evil' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        [`${FOLDER}/esv-a.json`, 'error', undefined],
      ]);
      expect(tenant.seen()).toEqual([]);
    });
  });

  describe('what is read, and what is not', () => {
    it('lists the folder and reads every file of it up to its JSON, and nothing else', async () => {
      const counting = countingReader(goldenFiles());

      await pushVariablesConfig({
        reader: counting.reader,
        select: { id: PORT },
        state: writing().state,
      });

      expect(counting.asked.listed).toEqual([FOLDER]);
      expect(counting.asked.read.sort()).toEqual(
        Object.keys(goldenFiles()).sort()
      );
    });

    it('leaves alone a file that cannot be used, whatever is wrong with it, when the selected variable is in another file: no error and no request for it', async () => {
      const tenant = writing();
      const files = {
        ...goldenFiles(),
        // the placeholder of this variable has no value in the state, and the file of another variable holds an id that is not one name
        [`${FOLDER}/zz-no-value.json`]: fileOf('esv-no-value'),
        [`${FOLDER}/zz-slash.json`]: JSON.stringify({
          _id: 'esv-a/b',
          valueBase64: 'x',
        }),
      };

      const outcomes = await pushVariablesConfig({
        reader: readerOf(files),
        select: { id: PORT },
        state: tenant.state,
      });

      // the files that cannot be used might be the file of the selected variable: nobody can tell, so they are not hidden
      expect(summaryOf(outcomes)).toEqual([
        [PORT, undefined, undefined],
        [`${FOLDER}/zz-no-value.json`, undefined, 'skipped'],
        [`${FOLDER}/zz-slash.json`, undefined, 'skipped'],
      ]);
      expect(writesOf(tenant)).toEqual([`PUT ${ONE(PORT)}`]);
    });

    it('does not check the ESVs of a variable that was not selected: the selected one names none, so the lists of the ESVs are not read at all', async () => {
      const tenant = routedTenant(
        {
          ...esvListRoutes(['esv-held']),
          'GET /environment/variables/*': { status: 404, data: {} },
          'PUT /environment/variables/*': ({ body }) => ({ data: body }),
        },
        { scope: SCOPE }
      );
      tenant.state.setEnv('ESV_A', 'a value');
      tenant.state.setEnv('ESV_B', 'b value');
      const files = {
        [`${FOLDER}/a.json`]: fileOf('esv-a', {
          description: 'uses &{esv.missing}',
        }),
        [`${FOLDER}/b.json`]: fileOf('esv-b'),
      };

      const outcomes = await pushVariablesConfig({
        reader: readerOf(files),
        select: { id: 'esv-b' },
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'esv-b' }]);
      expect(
        tenant.seen().filter((line) => line.includes('/environment/'))
      ).toEqual([`GET ${ONE('esv-b')}`, `PUT ${ONE('esv-b')}`]);
    });

    it('checks the ESVs of the selected variable, refuses it when it names an ESV that the tenant does not hold, and sends no write', async () => {
      const tenant = routedTenant(
        {
          ...esvListRoutes(['esv-held']),
          'GET /environment/variables/*': { status: 404, data: {} },
          'PUT /environment/variables/*': ({ body }) => ({ data: body }),
        },
        { scope: SCOPE }
      );
      tenant.state.setEnv('ESV_A', 'a value');

      const outcomes = await pushVariablesConfig({
        reader: readerOf({
          [`${FOLDER}/a.json`]: fileOf('esv-a', {
            description: 'uses &{esv.missing}',
          }),
        }),
        select: { id: 'esv-a' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([['esv-a', 'error', undefined]]);
      expect(writesOf(tenant)).toEqual([]);
    });
  });

  describe('a file that cannot be used', () => {
    const FILES: Record<string, string> = {
      // sorts before the selected variable, so that the outcome of the selected one is not the next one that ran
      [`${FOLDER}/0-not-json.json`]: '{ nope',
      [`${FOLDER}/a-ok.json`]: fileOf('esv-ok'),
      [`${FOLDER}/b-no-id.json`]: JSON.stringify({ valueBase64: 'x' }),
      [`${FOLDER}/d-slash.json`]: JSON.stringify({
        _id: 'esv-a/b',
        valueBase64: 'x',
      }),
    };

    it('is left alone when the selected variable was found in another file: its outcome is skipped, has no error and has the path for its id, and the variable is written', async () => {
      const tenant = writing({}, ['esv-ok']);

      const outcomes = await pushVariablesConfig({
        reader: readerOf(FILES),
        select: { id: 'esv-ok' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        ['esv-ok', undefined, undefined],
        [`${FOLDER}/0-not-json.json`, undefined, 'skipped'],
        [`${FOLDER}/b-no-id.json`, undefined, 'skipped'],
        [`${FOLDER}/d-slash.json`, undefined, 'skipped'],
      ]);
      expect(writesOf(tenant)).toEqual([`PUT ${ONE('esv-ok')}`]);
    });

    it('puts the outcome of a file that is left alone in the order of the ids, also when the selected variable sorts after the path of the file', async () => {
      // `esw-ok` sorts after `esvs/variables/...`, so the file that is left alone is the first of the reads
      const tenant = writing({}, ['esw-ok']);

      const outcomes = await pushVariablesConfig({
        reader: readerOf({
          [`${FOLDER}/0-not-json.json`]: '{ nope',
          [`${FOLDER}/a-ok.json`]: fileOf('esw-ok'),
        }),
        select: { id: 'esw-ok' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        [`${FOLDER}/0-not-json.json`, undefined, 'skipped'],
        ['esw-ok', undefined, undefined],
      ]);
      expect(writesOf(tenant)).toEqual([`PUT ${ONE('esw-ok')}`]);
    });

    it('keeps its error when no file holds the selected variable: the variable may be in that file', async () => {
      const tenant = writing({}, ['esv-ok']);

      const outcomes = await pushVariablesConfig({
        reader: readerOf(FILES),
        select: { id: 'esv-nowhere' },
        state: tenant.state,
      });

      // the file of the variable that was not selected (`a-ok`) has no outcome
      expect(summaryOf(outcomes)).toEqual([
        [`${FOLDER}/0-not-json.json`, 'error', undefined],
        [`${FOLDER}/b-no-id.json`, 'error', undefined],
        [`${FOLDER}/d-slash.json`, 'error', undefined],
      ]);
      expect(tenant.seen()).toEqual([]);
    });

    it('keeps the error of a file of the selected variable that cannot be used, also when another file that holds the id sorts after it', async () => {
      const tenant = writing({}, ['esv-dup']);

      const outcomes = await pushVariablesConfig({
        reader: readerOf({
          // the first file fails for its description, the second for the id that the first holds
          [`${FOLDER}/a.json`]: fileOf('esv-dup', { description: 5 }),
          [`${FOLDER}/b.json`]: fileOf('esv-dup'),
        }),
        select: { id: 'esv-dup' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        [`${FOLDER}/a.json`, 'error', undefined],
        [`${FOLDER}/b.json`, 'error', undefined],
      ]);
      expect(tenant.seen()).toEqual([]);
    });

    it('takes for present only the variable that it writes: a description that names a new variable that was not selected is refused', async () => {
      const tenant = routedTenant(
        {
          ...esvListRoutes([]),
          'GET /environment/variables/*': { status: 404, data: {} },
          'PUT /environment/variables/*': ({ body }) => ({ data: body }),
        },
        { scope: SCOPE }
      );
      tenant.state.setEnv('ESV_A', 'a value');
      tenant.state.setEnv('ESV_B', 'b value');

      const outcomes = await pushVariablesConfig({
        reader: readerOf({
          [`${FOLDER}/a.json`]: fileOf('esv-a', {
            description: 'uses &{esv.b}',
          }),
          [`${FOLDER}/b.json`]: fileOf('esv-b'),
        }),
        select: { id: 'esv-a' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([['esv-a', 'error', undefined]]);
      expect(writesOf(tenant)).toEqual([]);
    });

    it('refuses the later of two files that hold the selected id, names the earlier path and not the id, and writes the earlier', async () => {
      const tenant = writing({}, ['esv-twin']);

      const outcomes = await pushVariablesConfig({
        reader: readerOf({
          [`${FOLDER}/a-first.json`]: fileOf('esv-twin'),
          [`${FOLDER}/b-twin.json`]: fileOf('esv-twin'),
        }),
        select: { id: 'esv-twin' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        ['esv-twin', undefined, undefined],
        [`${FOLDER}/b-twin.json`, 'error', undefined],
      ]);
      expect(everythingOf(outcomes[1].error)).toContain(
        `${FOLDER}/a-first.json`
      );
      expect(everythingOf(outcomes[1].error)).not.toContain('esv-twin');
      expect(writesOf(tenant)).toEqual([`PUT ${ONE('esv-twin')}`]);
    });

    it('fails the selected variable on its own when the write fails, and has no outcome for the others', async () => {
      const tenant = writing({
        [`PUT ${ONE(PORT)}`]: { status: 400, data: { message: 'refused' } },
      });

      const outcomes = await pushVariablesConfig({
        reader: readerOf(goldenFiles()),
        select: { id: PORT },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([[PORT, 'error', undefined]]);
      expect(everythingOf(outcomes[0].error)).not.toContain('Bearer ');
    });
  });

  describe('a selection that is refused', () => {
    it.each([
      ['a name', { name: 'a name' }],
      ['prefixes', { prefixes: ['esv'] }],
      ['an id and a name', { id: PORT, name: 'a name' }],
      ['none of the members', {}],
      ['an id that is empty', { id: '' }],
      ['an id that is a number', { id: 5 }],
      ['a member that no selection has', { id: PORT, other: 'x' }],
      ['a list', [PORT]],
      ['null', null],
      ['a text', PORT],
    ])(
      'throws before a file is listed or read, with a sentence that holds nothing of the caller, for %s',
      async (_what, select) => {
        const counting = countingReader(goldenFiles());
        const tenant = writing();

        const error = await pushVariablesConfig({
          reader: counting.reader,
          select: select as never,
          state: tenant.state,
        }).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(FrodoError);
        expect((error as Error).message).toMatch(/^The .*selection.*\.$/);
        expect((error as Error).message).not.toMatch(COMMAND_LINE_WORDS);
        expect(counting.asked).toEqual({ read: [], listed: [] });
        expect(tenant.seen()).toEqual([]);
      }
    );

    it.each(HOSTILE_SELECTIONS)(
      'is refused for %s: a FrodoError with a fixed sentence before a file is listed or read, and nothing of the caller in it',
      async (_label, make) => {
        const counting = countingReader(goldenFiles());
        const tenant = writing();

        const error = await pushVariablesConfig({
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

    it.each(['id', 'name', 'prefixes'])(
      'is not made by a `%s` in Object.prototype: a push without a selection pushes every variable, and an empty selection is refused',
      async (member) => {
        const polluted = member === 'prefixes' ? ['esv'] : PORT;
        Object.defineProperty(Object.prototype, member, {
          value: polluted,
          configurable: true,
          writable: true,
          enumerable: false,
        });
        try {
          const tenant = writing();
          const outcomes = await pushVariablesConfig({
            reader: readerOf(goldenFiles()),
            state: tenant.state,
          });
          const refused = await pushVariablesConfig({
            reader: readerOf(goldenFiles()),
            select: {} as never,
            state: writing().state,
          }).catch((caught: unknown) => caught);

          expect(outcomes).toHaveLength(entities().length);
          expect(refused).toBeInstanceOf(FrodoError);
        } finally {
          delete (Object.prototype as Record<string, unknown>)[member];
        }
      }
    );
  });
});

describe('a changed `Object.prototype` gives none of the four functions a selection, and changes nothing that they give', () => {
  /** Everything that the split, the merge, the pull and the push give without a selection, with one and with an empty one. */
  const scenario = async (): Promise<unknown> => {
    const results: Record<string, unknown> = {};
    const options = (select: object | undefined) =>
      // no member `select` of its own when there is no selection: one of the prototype would be read through it
      select === undefined ? {} : { select: select as never };
    const failure = (caught: unknown) => (caught as Error).message;
    for (const [word, select] of [
      ['all', undefined],
      ['one', { id: PORT }],
      ['refused', {}],
    ] as const) {
      try {
        results[`split ${word}`] = splitVariablesConfig({
          variables: entities(),
          ...options(select),
        });
      } catch (caught) {
        results[`split ${word}`] = failure(caught);
      }
      results[`merge ${word}`] = await mergeVariablesConfig({
        reader: readerOf(goldenFiles()),
        state: writing().state,
        ...options(select),
      })
        .then((reads) =>
          reads.map((read) => ({
            id: read.id,
            path: read.path,
            object: Object.hasOwn(read, 'object') ? read.object : null,
            error: Object.hasOwn(read, 'error') ? read.error?.message : null,
          }))
        )
        .catch(failure);
      const listed = listing();
      results[`pull ${word}`] = await pullVariablesConfig({
        state: listed.state,
        ...options(select),
      }).catch(failure);
      results[`pull ${word} requests`] = listed.seen();
      const written = writing();
      results[`push ${word}`] = await pushVariablesConfig({
        reader: readerOf(goldenFiles()),
        state: written.state,
        ...options(select),
      })
        .then((outcomes) => summaryOf(outcomes))
        .catch(failure);
      results[`push ${word} requests`] = written.seen();
    }
    return JSON.parse(JSON.stringify(results));
  };

  const NAMES = [
    'select',
    'selector',
    'refused',
    'refusal',
    'selected',
    'skipped',
    'id',
    'name',
    'prefixes',
    'object',
  ];
  const FORMS: [string, unknown][] = [
    ['a text', 'POLLUTED'],
    ['true', true],
    ['an object', { id: 'POLLUTED', name: 'POLLUTED' }],
    ['a list', ['POLLUTED']],
  ];

  it('is not the run that these tests vary when it is clean: it finds, writes and refuses', async () => {
    const clean = (await scenario()) as Record<string, any>;

    expect(clean['pull all'].fileSet.files).toHaveLength(entities().length);
    expect(clean['pull one'].fileSet.files).toHaveLength(1);
    expect(clean['pull refused'].findings).toHaveLength(1);
    expect(clean['push all']).toHaveLength(entities().length);
    expect(clean['push one']).toEqual([[PORT, null, null]]);
    expect(clean['push refused']).toMatch(/selection/);
  });

  it.each(
    NAMES.flatMap((member) =>
      FORMS.map(([form, value]) => ({ member, form, value }))
    )
  )(
    'gives the same with a `$member` in `Object.prototype` that is $form',
    async ({ member, value }) => {
      const clean = await scenario();

      Object.defineProperty(Object.prototype, member, {
        value,
        configurable: true,
        writable: true,
        enumerable: false,
      });
      try {
        expect(await scenario()).toEqual(clean);
      } finally {
        delete (Object.prototype as unknown as Record<string, unknown>)[member];
      }
    }
  );
});

describe('the methods of the facade with select', () => {
  const instance = (tenant: RoutedTenant) => {
    const library = FrodoLib({
      host: tenant.state.getHost(),
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta(
      tenant.state.getBearerTokenMeta() as never
    );
    return library;
  };
  const helpOf = (name: string) =>
    getHelpMetadata().find((doc) => doc.methodName === name);

  it('pulls the selected variable with the state of the instance', async () => {
    const tenant = listing();

    const result = await instance(tenant).cloud.variable.pullVariablesConfig({
      id: PORT,
    });

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      `${FOLDER}/${PORT}.json`,
    ]);
    expect(tenant.seen()).toEqual([LIST]);
  });

  it('pushes the selected variable with the state of the instance', async () => {
    const tenant = writing();
    const library = instance(tenant);
    // every file is usable, so that none of them is the file that the selected variable might be in
    for (const entity of entities()) {
      library.state.setEnv(envName(entity._id as string), 'a value');
    }

    const outcomes = await library.cloud.variable.pushVariablesConfig(
      readerOf(goldenFiles()),
      { id: PORT }
    );

    expect(outcomes).toEqual([{ id: PORT }]);
    expect(tenant.seen()).toEqual([`GET ${ONE(PORT)}`, `PUT ${ONE(PORT)}`]);
  });

  it('refuses a selection that is not an id through the facade as it does without it, with no request', async () => {
    const tenant = listing();
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();

    const result = await instance(tenant).cloud.variable.pullVariablesConfig(
      proxy as never
    );

    expect(result.findings).toEqual([
      { kind: 'refused', message: 'the selection could not be read' },
    ]);
    expect(tenant.seen()).toEqual([]);
  });

  it('takes the selection in the code and in the generated help, and says in the help what it narrows and what it refuses', () => {
    expect(helpOf('pullVariablesConfig')?.params.map((p) => p.name)).toEqual([
      'select',
    ]);
    expect(helpOf('pushVariablesConfig')?.params.map((p) => p.name)).toEqual([
      'reader',
      'select',
    ]);
    expect(helpOf('pullVariablesConfig')?.signature).toBe(
      'pullVariablesConfig(select?: ObjectSelector): Promise<PullResult>'
    );
    expect(helpOf('pushVariablesConfig')?.signature).toMatch(
      /^pushVariablesConfig\(\s*reader: FileSetReader,\s*select\?: ObjectSelector\s*\): Promise<PushOutcome\[\]>$/
    );
    for (const name of ['pullVariablesConfig', 'pushVariablesConfig']) {
      const text = JSON.stringify(helpOf(name));
      expect(text).toMatch(/refused/);
      expect(text).not.toMatch(COMMAND_LINE_WORDS);
    }
  });
});
