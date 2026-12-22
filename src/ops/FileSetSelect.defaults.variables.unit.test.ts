/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetSelect.defaults.variables
 *
 * The differential of the selection of one variable in a pull and a push of a file set: what the two functions do when they are
 * given no selection. With the argument left out, and with it given as `undefined`, they send the same requests (in the same
 * order), give the same file set, the same owned folders, the same findings and the same outcomes as they did before they could
 * take a selection, and no finding has a member `name`. Each case is pinned twice: by what it says in words (the requests, and the
 * findings by their kind and id) and by a digest of everything that the call gave (every request with its body, every file with
 * its bytes, every finding, every outcome with the messages of its error), so that a change of one byte shows.
 *
 * This file was written before the selection was, and it passes on the code that has none; it is the proof that a call without a
 * selection did not change. The digests were taken from that code and are not to be updated to turn a run green.
 *
 * Hermetic: made-up variables of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { routedTenant, type RoutedTenant } from '../test/utils/AgentFamilyKit';
import {
  chainOf,
  filesBelow,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { pullVariablesConfig, pushVariablesConfig } from './cloud/VariablesOps';
import { type PullResult, type PushOutcome } from './OpsTypes';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/variables', import.meta.url)
);
const LIST = 'GET /environment/variables';
const SCOPE = 'fr:idc:esv:read fr:idc:esv:update';

/** The digest of a value: the SHA-256 of its JSON. */
const digestOf = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

const entities = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

/** What a pull gave, and what the tenant saw of it, as plain data. */
const pulled = (tenant: RoutedTenant, result: PullResult) => ({
  requests: tenant.requests(),
  files: result.fileSet.files,
  ownedFolders: result.fileSet.ownedFolders,
  findings: result.findings,
});

/** What a push gave, and what the tenant saw of it, as plain data: the messages and codes of the errors, never their stacks. */
const pushed = (tenant: RoutedTenant, outcomes: PushOutcome[]) => ({
  requests: tenant.requests(),
  outcomes: outcomes.map((outcome) => ({
    ...outcome,
    error: outcome.error
      ? chainOf(outcome.error).map((error) => ({
          message: (error as Error).message,
          code: (error as { code?: unknown }).code,
        }))
      : undefined,
  })),
});

/**
 * The argument `select` given as `undefined`. It is spread from a value that is typed as an object, so that the file compiles (and
 * runs) on code that has no such argument too.
 */
const UNDEFINED_SELECT: object = { select: undefined };

/** Whether a finding has an own member `name`. */
const hasName = (findings: PullResult['findings']): boolean =>
  findings.some((finding) => Object.hasOwn(finding, 'name'));

const b64 = (text: string): string => Buffer.from(text).toString('base64');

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

const ONE = (id: string) => `/environment/variables/${id}`;

type PullCase = {
  title: string;
  tenant: () => RoutedTenant;
  /** The requests that the pull sends, in order. */
  seen: string[];
  /** The kind and the id of each finding. */
  findings: [string, string | undefined][];
  digest: string;
};

type PushCase = {
  title: string;
  files: () => Record<string, string>;
  tenant: () => RoutedTenant;
  /** The requests that the push sends, in order. */
  seen: string[];
  /** The ids of the outcomes, in order, and whether each failed. */
  outcomes: [string, boolean][];
  force?: true;
  digest: string;
};

const PULLS: PullCase[] = [
  {
    title: 'the golden variables: one list request, a file for each variable',
    tenant: () => routedTenant({ [LIST]: page(entities()) }, { scope: SCOPE }),
    seen: [LIST],
    findings: [],
    digest: 'fcfc98e814cfa05fdc3e014e66e1f08a1ab393f1f746ecda42552aee54c66d9d',
  },
  {
    title: 'no variable: the folder is owned and holds nothing',
    tenant: () => routedTenant({ [LIST]: page([]) }, { scope: SCOPE }),
    seen: [LIST],
    findings: [],
    digest: '5b4e7e464ae8a7ee9ee967ea3eaaf72f87f9a6efcf72eedc6f296318731a2c83',
  },
  {
    title:
      'variables that cannot be written: an id that is not one name, a placeholder that is not made of capital letters, two ids of one placeholder, a description that is not a text, an entry that is not an object',
    tenant: () =>
      routedTenant(
        {
          [LIST]: page([
            variable('esv-ok'),
            variable('esv-a/b'),
            variable('esv-é'),
            variable('esv-same'),
            variable('esv-SAME'),
            variable('esv-text', { description: 5 }),
            null,
          ]),
        },
        { scope: SCOPE }
      ),
    seen: [LIST],
    findings: [
      ['unreadable', undefined],
      ['refused', 'esv-a/b'],
      ['collision', 'esv-same'],
      ['refused', 'esv-text'],
      ['refused', 'esv-é'],
    ],
    digest: '0ecd2e9d3d5adb67821971ba8198540a0b4b0799e5840cf2c0f79516da47b308',
  },
  {
    title:
      'a list that the tenant cuts: the files are there, the folder is not owned, and one finding says why',
    tenant: () =>
      routedTenant(
        { [LIST]: page(entities(), { remainingPagedResults: 2 }) },
        { scope: SCOPE }
      ),
    seen: [LIST],
    findings: [['unreadable', undefined]],
    digest: '8153260ea4b64ffab0cd41e5f02cdfb736894830f21d643c12914205ed3a1c50',
  },
];

const FILE = (id: string, more: Record<string, unknown> = {}): string =>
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

/** A tenant that holds the variables given (id to value), and writes any variable. */
const tenantHolding = (held: Record<string, string> = {}): RoutedTenant => {
  const tenant = routedTenant(
    {
      'GET /environment/variables/*': ({ path }) => {
        const id = path.slice('/environment/variables/'.length);
        return id in held
          ? {
              data: {
                _id: id,
                description: 'a sample description',
                expressionType: 'string',
                loaded: true,
                valueBase64: b64(held[id]),
              },
            }
          : { status: 404, data: { code: 404 } };
      },
      'PUT /environment/variables/*': ({ body }) => ({ data: body }),
      'POST /environment/variables/*': { data: {} },
    },
    { scope: SCOPE }
  );
  for (const id of [
    'esv-a',
    'esv-b',
    'esv-matrix-url',
    'esv-zion-greeting',
    'esv-zion-no-description',
    'esv-zion-port',
  ]) {
    tenant.state.setEnv(id.toUpperCase().replaceAll('-', '_'), `${id} value`);
  }
  return tenant;
};

const PUSHES: PushCase[] = [
  {
    title:
      'the golden files: a read and an update for each variable, in the order of the ids',
    files: goldenFiles,
    tenant: () => tenantHolding(),
    seen: [
      'esv-matrix-url',
      'esv-zion-greeting',
      'esv-zion-no-description',
      'esv-zion-port',
    ].flatMap((id) => [`GET ${ONE(id)}`, `PUT ${ONE(id)}`]),
    outcomes: [
      ['esv-matrix-url', false],
      ['esv-zion-greeting', false],
      ['esv-zion-no-description', false],
      ['esv-zion-port', false],
    ],
    digest: '0ee31e4e5d1dc607cd3473b07c9b27181e36f5102a024bffbbf0e38bf8269354',
  },
  {
    title:
      'variables that the tenant holds as the files say: a read for each, no update',
    files: () => ({
      'esvs/variables/a.json': FILE('esv-a'),
      'esvs/variables/b.json': FILE('esv-b'),
    }),
    tenant: () =>
      tenantHolding({ 'esv-a': 'esv-a value', 'esv-b': 'esv-b value' }),
    seen: [`GET ${ONE('esv-a')}`, `GET ${ONE('esv-b')}`],
    outcomes: [
      ['esv-a', false],
      ['esv-b', false],
    ],
    digest: '4b4129922160015b1c4884d2929b47699faebaf3279b2b76b28fb62bcdce7092',
  },
  {
    title: 'an update that is forced: no read, an update for each',
    files: () => ({
      'esvs/variables/a.json': FILE('esv-a'),
      'esvs/variables/b.json': FILE('esv-b'),
    }),
    tenant: () =>
      tenantHolding({ 'esv-a': 'esv-a value', 'esv-b': 'esv-b value' }),
    force: true,
    seen: [`PUT ${ONE('esv-a')}`, `PUT ${ONE('esv-b')}`],
    outcomes: [
      ['esv-a', false],
      ['esv-b', false],
    ],
    digest: '4b4a27d2b9e28ce96fa4fc6fd570f368436ea2c90d6b2a1840aee1649ab82345',
  },
  {
    title:
      'files that cannot be used: no value for the placeholder, not JSON, an id that is not one name, and one that can: the one is written',
    files: () => ({
      'esvs/variables/a-ok.json': FILE('esv-a'),
      'esvs/variables/b-no-value.json': FILE('esv-no-value'),
      'esvs/variables/c-not-json.json': '{ nope',
      'esvs/variables/d-slash.json': JSON.stringify({
        _id: 'esv-a/b',
        valueBase64: 'x',
      }),
    }),
    tenant: () => tenantHolding(),
    seen: [`GET ${ONE('esv-a')}`, `PUT ${ONE('esv-a')}`],
    outcomes: [
      ['esv-a', false],
      ['esvs/variables/b-no-value.json', true],
      ['esvs/variables/c-not-json.json', true],
      ['esvs/variables/d-slash.json', true],
    ],
    digest: '89e5be26a3e4d4790cdc6e357e07f974c272f615b5c665dddac91b652f551a51',
  },
  {
    title:
      'a write that the tenant refuses: its outcome has the error, the next variable is written',
    files: () => ({
      'esvs/variables/a.json': FILE('esv-a'),
      'esvs/variables/b.json': FILE('esv-b'),
    }),
    tenant: () => {
      const tenant = tenantHolding();
      tenant.route({
        [`PUT ${ONE('esv-a')}`]: {
          status: 400,
          data: { message: 'the tenant refused it' },
        },
      });
      return tenant;
    },
    seen: [
      `GET ${ONE('esv-a')}`,
      `PUT ${ONE('esv-a')}`,
      `GET ${ONE('esv-b')}`,
      `PUT ${ONE('esv-b')}`,
    ],
    outcomes: [
      ['esv-a', true],
      ['esv-b', false],
    ],
    digest: 'b6bd21d92c2f3cd49629329b35a6e3ba703d4fbd5780c930eca4902441576d91',
  },
  {
    title:
      'files whose names sort in another order than the ids that they hold: the variables are written in the order of the ids',
    files: () => ({
      'esvs/variables/a-last.json': FILE('esv-b'),
      'esvs/variables/b-first.json': FILE('esv-a'),
    }),
    tenant: () => tenantHolding(),
    seen: [
      `GET ${ONE('esv-a')}`,
      `PUT ${ONE('esv-a')}`,
      `GET ${ONE('esv-b')}`,
      `PUT ${ONE('esv-b')}`,
    ],
    outcomes: [
      ['esv-a', false],
      ['esv-b', false],
    ],
    digest: 'c241e2e168f5af789646de2029894983d66428ada09976cee00d5fa9d6c9e660',
  },
  {
    title: 'no file of the folder: no request, no outcome',
    files: () => ({}),
    tenant: () => tenantHolding(),
    seen: [],
    outcomes: [],
    digest: '64489145f89f5cffd85793af9ec0d98fc58297456e937eef99703a494fc5c68a',
  },
];

describe('pullVariablesConfig without a selection', () => {
  it.each(PULLS)(
    'is what it was: $title',
    async ({ tenant, seen, findings, digest }) => {
      const left = tenant();
      const result = await pullVariablesConfig({ state: left.state });
      const given = tenant();
      const withUndefined = await pullVariablesConfig({
        ...UNDEFINED_SELECT,
        state: given.state,
      });

      expect(left.seen()).toEqual(seen);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual(
        findings
      );
      expect(digestOf(pulled(left, result))).toBe(digest);
      // the argument given as `undefined` is the argument left out
      expect(given.seen()).toEqual(seen);
      expect(pulled(given, withUndefined)).toEqual(pulled(left, result));
      expect(digestOf(pulled(given, withUndefined))).toBe(digest);
      expect(hasName(result.findings)).toBe(false);
      expect(hasName(withUndefined.findings)).toBe(false);
    }
  );
});

describe('pushVariablesConfig without a selection', () => {
  it.each(PUSHES)(
    'is what it was: $title',
    async ({ files, tenant, force, seen, outcomes, digest }) => {
      const left = tenant();
      if (force) left.state.setForceUpdate(true);
      const result = await pushVariablesConfig({
        reader: readerOf(files()),
        state: left.state,
      });
      const given = tenant();
      if (force) given.state.setForceUpdate(true);
      const withUndefined = await pushVariablesConfig({
        reader: readerOf(files()),
        ...UNDEFINED_SELECT,
        state: given.state,
      });

      expect(left.seen()).toEqual(seen);
      expect(result.map(({ id, error }) => [id, error !== undefined])).toEqual(
        outcomes
      );
      expect(digestOf(pushed(left, result))).toBe(digest);
      // the argument given as `undefined` is the argument left out
      expect(given.seen()).toEqual(seen);
      expect(pushed(given, withUndefined)).toEqual(pushed(left, result));
      expect(digestOf(pushed(given, withUndefined))).toBe(digest);
      // an outcome of a push without a selection never says that it was skipped
      for (const outcome of [...result, ...withUndefined]) {
        expect(Object.hasOwn(outcome, 'skipped')).toBe(false);
      }
    }
  );
});
