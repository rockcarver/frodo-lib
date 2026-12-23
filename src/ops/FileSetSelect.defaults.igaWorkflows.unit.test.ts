/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetSelect.defaults.igaWorkflows
 *
 * The differential of the selection of one IGA workflow in a pull and a push of a file set: what the two functions do when they
 * are given no selection. With the argument left out, and with it given as `undefined`, they send the same requests (in the same
 * order), give the same file set, the same owned folders, the same findings and the same outcomes as they did before they could
 * take a selection, and no finding has a member `name`. Each case is pinned by what it says in words (the requests, and the
 * findings by their type and id) and by a digest of everything that the call gave.
 *
 * This file was written before the selection was, and it passes on the code that has none; it is the proof that a call without a
 * selection did not change. The digests were taken from that code and are not to be updated to turn a run green.
 *
 * Hermetic: made-up workflows of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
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
import {
  pullIgaWorkflowsConfig,
  pushIgaWorkflowsConfig,
} from './cloud/iga/IgaWorkflowOps';
import { type PullResult, type PushOutcome } from './OpsTypes';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/iga-workflows', import.meta.url)
);
const LIST =
  'GET /iga/governance/workflow?_queryString=&_pageSize=10000&_pagedResultsOffset=0';
const PUBLISH = 'POST /iga/governance/workflow?_action=publish';

/**
 * The argument `select` given as `undefined`. It is spread from a value that is typed as an object, so that the file compiles (and
 * runs) on code that has no such argument too.
 */
const UNDEFINED_SELECT: object = { select: undefined };

const digestOf = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

const entities = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

function tenantWith(
  workflows: unknown[],
  publish: unknown = { data: {} }
): RoutedTenant {
  const tenant = routedTenant(
    {
      [LIST]: {
        data: { result: workflows, resultCount: workflows.length },
      },
      [PUBLISH]: publish as never,
      'PUT /iga/governance/workflow/*': { data: {} },
    },
    { scope: 'fr:iga:*' }
  );
  tenant.state.setIsIGA(true);
  return tenant;
}

const pulled = (tenant: RoutedTenant, result: PullResult) => ({
  requests: tenant.requests(),
  files: result.fileSet.files,
  ownedFolders: result.fileSet.ownedFolders,
  findings: result.findings,
});

const pushed = (tenant: RoutedTenant, outcomes: PushOutcome[]) => ({
  requests: tenant.requests(),
  outcomes: outcomes.map((outcome) => ({
    ...outcome,
    error: outcome.error
      ? chainOf(outcome.error).map((error) => (error as Error).message)
      : undefined,
  })),
});

const b = (name: string, more: Record<string, unknown> = {}) => ({
  id: name,
  name,
  mutable: true,
  status: 'published',
  steps: [],
  ...more,
});

type PullCase = {
  title: string;
  workflows: () => unknown[];
  includeReadOnly?: boolean;
  findings: [string, string | undefined][];
  digest: string;
};

const PULL_CASES: PullCase[] = [
  {
    title: 'the workflows of the golden folder',
    workflows: entities,
    findings: [['notice', 'zionGrant']],
    digest: 'c6cd015c31fda0bdca79ab074c9cd5c69569572acfb4642dee131ae2298839fc',
  },
  {
    title: 'the read only workflows as well',
    workflows: entities,
    includeReadOnly: true,
    findings: [['notice', 'zionGrant']],
    digest: '648c7cd4b4c20f293ebaf058f23ed19cf84fd48cb6ae322e3bf425f8727abaaf',
  },
  {
    title: 'what cannot be written',
    workflows: () => [null, b('a', { name: 'x' }), b('b', { name: 'X' })],
    findings: [
      ['unreadable', undefined],
      ['collision', 'b'],
    ],
    digest: 'b03609bf0253277ade0afc585d1615e6754fd9d632fa5de365f1806c5e311787',
  },
];

describe.each(PULL_CASES)(
  'a pull with no selection: $title',
  ({ workflows, includeReadOnly, findings, digest }) => {
    it.each([
      ['left out', {}],
      ['given as undefined', UNDEFINED_SELECT],
    ])('is the pull with the argument %s', async (_how, more) => {
      const tenant = tenantWith(workflows());

      const result = await pullIgaWorkflowsConfig({
        includeReadOnly,
        ...more,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([LIST]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual(
        findings
      );
      expect(
        result.findings.some((finding) => Object.hasOwn(finding, 'name'))
      ).toBe(false);
      expect(digestOf(pulled(tenant, result))).toBe(digest);
    });
  }
);

type PushCase = {
  title: string;
  files: () => Record<string, string>;
  draft?: boolean;
  publish?: unknown;
  requests: string[];
  digest: string;
};

const file = (name: string, more: Record<string, unknown> = {}) => ({
  [`iga/workflows/${name}/${name}.json`]: JSON.stringify(b(name, more)),
});

const PUSH_CASES: PushCase[] = [
  {
    title: 'the golden files, published',
    files: goldenFiles,
    requests: [PUBLISH, PUBLISH],
    digest: '68f94a7d5afa709898ce2fd711d89aabb878d3441b166abc3dc4ed6eb6ea1197',
  },
  {
    title: 'the golden files, saved as drafts',
    files: goldenFiles,
    draft: true,
    requests: [
      'PUT /iga/governance/workflow/zionRemove',
      'PUT /iga/governance/workflow/zionGrant',
    ],
    digest: 'f1b6cf0fbee62aeba792726c880645cc4ba172ca362e1b3ec0109f7c95250b59',
  },
  {
    title: 'a file that cannot be used and a read only workflow',
    files: () => ({
      ...file('a', { mutable: false }),
      'iga/workflows/b/b.json': '[]',
      ...file('c'),
    }),
    requests: [PUBLISH],
    digest: 'f4eab350d6f3c2b3be928ab83328bb9ba8bacb3cf6eb58674e9ef3cca72248a1',
  },
  {
    title: 'a workflow that the tenant refuses',
    files: () => ({ ...file('a'), ...file('c') }),
    publish: { status: 400, data: { message: 'refused' } },
    requests: [PUBLISH, PUBLISH],
    digest: '224df386884b16e4366ac378863c907495e3a66077f8be3e756fb744ea839019',
  },
];

describe.each(PUSH_CASES)(
  'a push with no selection: $title',
  ({ files, draft, publish, requests, digest }) => {
    it.each([
      ['left out', {}],
      ['given as undefined', UNDEFINED_SELECT],
    ])('is the push with the argument %s', async (_how, more) => {
      const tenant = tenantWith([], publish);

      const outcomes = await pushIgaWorkflowsConfig({
        reader: readerOf(files()),
        draft,
        ...more,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual(requests);
      expect(digestOf(pushed(tenant, outcomes))).toBe(digest);
    });
  }
);
