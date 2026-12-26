/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetSelect.defaults.telemetry
 *
 * The differential of the selection of one exporter in a pull and a push of a file set: what the two functions do when they are
 * given no selection. With the argument left out, and with it given as `undefined`, they send the same requests (in the same
 * order), give the same file set, the same owned folders, the same findings and the same outcomes as they did before they could
 * take a selection. Each case is pinned twice: by what it says in words (the requests, and the findings or outcomes) and by a
 * digest of everything that the call gave (every request with its body, every file with its bytes, every finding, every outcome
 * with the messages of its error), so that a change of one byte shows.
 *
 * This file was written before the selection was, and it passes on the code that has none; it is the proof that a call without a
 * selection did not change. The digests were taken from that code and are not to be updated to turn a run green.
 *
 * Hermetic: made-up exporters of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no
 * recording.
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
import { pullTelemetryConfig, pushTelemetryConfig } from './cloud/TelemetryOps';
import { type PullResult, type PushOutcome } from './OpsTypes';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/telemetry', import.meta.url)
);
const LIST = 'GET /environment/telemetry';
const SCOPE = 'fr:idc:telemetry:read fr:idc:esv:read';

/** The digest of a value: the SHA-256 of its JSON. */
const digestOf = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

const answer = () =>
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

const exporter = (id: unknown, more: Record<string, unknown> = {}) => ({
  id,
  type: 'HTTP',
  endpoint: 'https://siem.zion.example.com:4317',
  headers: { 'api-key': '' },
  ...more,
});

const tenantOf = (data: unknown) =>
  routedTenant(
    {
      [LIST]: { data },
      'PUT /environment/telemetry/splunk/refused': { status: 409, data: {} },
      'PUT /environment/telemetry/*': ({ body }) => ({ data: body }),
    },
    { scope: SCOPE }
  );

type PullCase = {
  title: string;
  tenant: () => RoutedTenant;
  category?: 'otlp' | 'splunk';
  /** The requests that the pull sends, in order. */
  seen: string[];
  /** The type and the id of each finding. */
  findings: [string, string | undefined][];
  digest: string;
};

const PULLS: PullCase[] = [
  {
    title: 'the golden exporters: one request, a file for each exporter',
    tenant: () => tenantOf(answer()),
    seen: [LIST],
    findings: [],
    digest: '7b05783a0a1e19c6ca0783fb40fd35ebd6f8aa96526cae679e49e33ea32469c0',
  },
  {
    title: 'the golden exporters of one category',
    tenant: () => tenantOf(answer()),
    category: 'splunk',
    seen: [LIST],
    findings: [],
    digest: '72ab21303fbc0f526f2d16fa3822609bb28fb4c54e66e98028eaadacfe1fe55f',
  },
  {
    title: 'no exporter: the folders are owned and hold nothing',
    tenant: () => tenantOf({ otlp: [], splunk: [] }),
    seen: [LIST],
    findings: [],
    digest: 'dc27c929366a145e58d444ddbc7d12862e1b3f85e8ee696a330433a2d033f2f0',
  },
  {
    title:
      'exporters that cannot be written, a list that is not one and a category that is not known',
    tenant: () =>
      tenantOf({
        otlp: [
          exporter('ok'),
          exporter('a/b'),
          exporter('same'),
          exporter('SAME'),
          // a number at a member called like a secret, which no variable can stand for
          exporter('token', { token: 1234 }),
          null,
        ],
        splunk: {},
        zeta: [],
      }),
    seen: [LIST],
    findings: [
      ['unreadable', 'otlp'],
      ['refused', 'otlp/a/b'],
      ['collision', 'otlp/same'],
      ['refused', 'otlp/token'],
      ['unreadable', 'splunk'],
      ['notice', 'zeta'],
    ],
    digest: 'eac377d874f88d9edc4575a84ecacafb55c281a21525f255fbedbd5ad522a1b0',
  },
];

type PushCase = {
  title: string;
  files: () => Record<string, string>;
  category?: 'otlp' | 'splunk';
  /** The requests that the push sends, in order. */
  seen: string[];
  /** The ids of the outcomes, in order, and whether each failed. */
  outcomes: [string, boolean][];
  digest: string;
};

const PUT = (id: string) => `PUT /environment/telemetry/${id}`;
const file = (value: unknown) => JSON.stringify(value);

const MIXED = (): Record<string, string> => ({
  'telemetry/otlp/b.json': file(exporter('b', { headers: {} })),
  'telemetry/otlp/a.json': file(exporter('a', { headers: {} })),
  'telemetry/otlp/bad.json': '{ not json',
  'telemetry/splunk/refused.json': file(exporter('refused', { headers: {} })),
  'telemetry/zfoo/c.json': file(exporter('c')),
});

const PUSHES: PushCase[] = [
  {
    title: 'the golden files: one PUT for each exporter, in order',
    files: goldenFiles,
    seen: [PUT('otlp/zion-otlp'), PUT('splunk/matrix-splunk')],
    outcomes: [
      ['otlp/zion-otlp', false],
      ['splunk/matrix-splunk', false],
    ],
    digest: '8ce58d8c506a3ab4ed1acc6d2edb2a1e7fc031af9a840cf15f605a7e92a0b4d0',
  },
  {
    title:
      'good files, a file that is not JSON, a refusal of the tenant and a folder that is no category',
    files: MIXED,
    seen: [PUT('otlp/a'), PUT('otlp/b'), PUT('splunk/refused')],
    outcomes: [
      ['otlp/a', false],
      ['otlp/b', false],
      ['telemetry/otlp/bad.json', true],
      ['splunk/refused', true],
      ['telemetry/zfoo', true],
    ],
    digest: '15ec71e6d59defa1500aa8fe2a92a709d6d943581d198426627dcbc336bccbe6',
  },
  {
    title: 'the files of one category',
    files: MIXED,
    category: 'splunk',
    seen: [PUT('splunk/refused')],
    outcomes: [['splunk/refused', true]],
    digest: '1badcc1b55c9492d87dce36d22f64ca9f62fdd4d344b6b09ebf5e83a33e81020',
  },
  {
    title: 'no folder: no request, no outcome',
    files: () => ({}),
    seen: [],
    outcomes: [],
    digest: '64489145f89f5cffd85793af9ec0d98fc58297456e937eef99703a494fc5c68a',
  },
];

/** The state of a push: the values of the placeholders of the golden files, and the ESV that a file names taken for present. */
const ready = (tenant: RoutedTenant) => {
  tenant.state.setEnv('TELEMETRY_HEADER_OTLP_ZION_OTLP_API_KEY', 'a key');
  tenant.state.setEnv('TELEMETRY_HEADER_OTLP_ZION_OTLP_X_TRACE.ID', 'trace');
  tenant.state.setEnv('INDEX', 'main');
  tenant.state.setAllowUnresolvedEsvPlaceholders(true);
  return tenant;
};

describe('pullTelemetryConfig without a selection', () => {
  it.each(PULLS)(
    'is what it was: $title',
    async ({ tenant, category, seen, findings, digest }) => {
      const left = tenant();
      const result = await pullTelemetryConfig({ category, state: left.state });
      const given = tenant();
      const withUndefined = await pullTelemetryConfig({
        ...UNDEFINED_SELECT,
        category,
        state: given.state,
      });

      expect(left.seen()).toEqual(seen);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual(
        findings
      );
      expect(digestOf(pulled(left, result))).toBe(digest);
      // the argument given as `undefined` is the argument left out
      expect(pulled(given, withUndefined)).toEqual(pulled(left, result));
    }
  );
});

describe('pushTelemetryConfig without a selection', () => {
  it.each(PUSHES)(
    'is what it was: $title',
    async ({ files, category, seen, outcomes, digest }) => {
      const left = ready(tenantOf({}));
      const result = await pushTelemetryConfig({
        reader: readerOf(files()),
        category,
        state: left.state,
      });
      const given = ready(tenantOf({}));
      const withUndefined = await pushTelemetryConfig({
        reader: readerOf(files()),
        category,
        ...UNDEFINED_SELECT,
        state: given.state,
      });

      expect(left.seen()).toEqual(seen);
      expect(result.map(({ id, error }) => [id, error !== undefined])).toEqual(
        outcomes
      );
      expect(digestOf(pushed(left, result))).toBe(digest);
      // the argument given as `undefined` is the argument left out
      expect(pushed(given, withUndefined)).toEqual(pushed(left, result));
      // an outcome of a push without a selection never says that it was skipped
      for (const outcome of [...result, ...withUndefined]) {
        expect(Object.hasOwn(outcome, 'skipped')).toBe(false);
      }
    }
  );
});
