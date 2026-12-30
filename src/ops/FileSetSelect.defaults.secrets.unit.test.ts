/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetSelect.defaults.secrets
 *
 * The differential of the selection of one secret in a pull and a push of a file set: what the two functions do when they are
 * given no selection. With the argument left out, and with it given as `undefined`, they send the same requests (in the same
 * order), give the same file set, the same owned folders, the same findings and the same outcomes as they did before they could
 * take a selection, and no finding has a member `name`. Each case is pinned twice: by what it says in words (the requests, and the
 * findings by their type and id) and by a digest of everything that the call gave (every request with its body, every file with
 * its bytes, every finding, every outcome with the messages of its error), so that a change of one byte shows.
 *
 * This file was written before the selection was, and it passes on the code that has none; it is the proof that a call without a
 * selection did not change. The digests were taken from that code and are not to be updated to turn a run green.
 *
 * Hermetic: made-up secrets of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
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
import { pullSecretsConfig, pushSecretsConfig } from './cloud/SecretsOps';
import { type PullResult, type PushOutcome } from './OpsTypes';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/secrets', import.meta.url)
);
const LIST = 'GET /environment/secrets';
const SCOPE = 'fr:idc:esv:read fr:idc:esv:update';
const VERSIONS = (id: string) => `GET /environment/secrets/${id}/versions`;

/** The digest of a value: the SHA-256 of its JSON. */
const digestOf = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

const entities = (): {
  secrets: { result: unknown[] };
  versions: Record<string, unknown[]>;
} => JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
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

/** An entry of the list. */
const entry = (
  id: unknown,
  more: Record<string, unknown> = {}
): Record<string, unknown> => ({
  _id: id,
  activeVersion: '1',
  description: 'a sample description',
  encoding: 'generic',
  useInPlaceholders: true,
  lastChangeDate: '2026-01-02T03:04:05.123456Z',
  lastChangedBy: 'sample-service-account',
  loaded: true,
  ...more,
});

const ONE_VERSION = { data: [{ version: '1', status: 'ENABLED' }] };

/** A tenant that holds the golden secrets. */
const goldenTenant = (): RoutedTenant => {
  const held = entities();
  return routedTenant(
    {
      [LIST]: { data: held.secrets },
      ...Object.fromEntries(
        Object.entries(held.versions).map(([id, versions]) => [
          VERSIONS(id),
          { data: versions },
        ])
      ),
    },
    { scope: SCOPE }
  );
};

type PullCase = {
  title: string;
  tenant: () => RoutedTenant;
  activeOnly?: true;
  /** The requests that the pull sends, in order. */
  seen: string[];
  /** The type and the id of each finding. */
  findings: [string, string | undefined][];
  digest: string;
};

const PULLS: PullCase[] = [
  {
    title: 'the golden secrets: the list, then the versions of each',
    tenant: goldenTenant,
    seen: [
      LIST,
      VERSIONS('esv-matrix-api-key'),
      VERSIONS('esv-matrix-signing-pem'),
      VERSIONS('esv-zion-hmac-key'),
      VERSIONS('esv-zion-no-description'),
    ],
    findings: [],
    digest: 'd17c85ac0cebbaf065c666e0f9d8aa9c6cd3cfd819d5c8d653b3763b718a9b5d',
  },
  {
    title: 'the golden secrets with the active version only: the list only',
    tenant: goldenTenant,
    activeOnly: true,
    seen: [LIST],
    findings: [],
    digest: '6a22ef29b468e11087ac411f4f78ade1ef70acc5d054fbf4fad408ec96c6815d',
  },
  {
    title: 'no secret: the folder is owned and holds nothing',
    tenant: () => routedTenant({ [LIST]: page([]) }, { scope: SCOPE }),
    seen: [LIST],
    findings: [],
    digest: '7f0d6f6938b50d7b528666310dbd0e1b5ae5f2971b61d062699f330dd142e067',
  },
  {
    title:
      'secrets that cannot be written: an id that is not one name, a placeholder that is not made of capital letters, two ids of one placeholder, a description that is not a text, a version that cannot be read, an entry that is not an object',
    tenant: () =>
      routedTenant(
        {
          [LIST]: page([
            entry('esv-ok'),
            entry('esv-a/b'),
            entry('esv-é'),
            entry('esv-same'),
            entry('esv-SAME'),
            entry('esv-text', { description: 5 }),
            entry('esv-unread'),
            null,
          ]),
          [VERSIONS('esv-ok')]: ONE_VERSION,
          [VERSIONS('esv-SAME')]: ONE_VERSION,
          [VERSIONS('esv-same')]: ONE_VERSION,
          [VERSIONS('esv-text')]: ONE_VERSION,
          [VERSIONS('esv-unread')]: { status: 500, data: {} },
        },
        { scope: SCOPE }
      ),
    seen: [
      LIST,
      VERSIONS('esv-SAME'),
      VERSIONS('esv-ok'),
      VERSIONS('esv-same'),
      VERSIONS('esv-text'),
      VERSIONS('esv-unread'),
    ],
    findings: [
      ['unreadable', undefined],
      ['refused', 'esv-a/b'],
      ['collision', 'esv-same'],
      ['refused', 'esv-text'],
      ['unreadable', 'esv-unread'],
      ['refused', 'esv-é'],
    ],
    digest: '2df3fd93ac4d74c647ae04ae3d545c2574318879a1203609c2af5b276e73a125',
  },
  {
    title:
      'a list that the tenant cuts: the files are there, the folder is not owned, and one finding says why',
    tenant: () =>
      routedTenant(
        {
          [LIST]: page([entry('esv-a')], { remainingPagedResults: 2 }),
          [VERSIONS('esv-a')]: ONE_VERSION,
        },
        { scope: SCOPE }
      ),
    seen: [LIST, VERSIONS('esv-a')],
    findings: [['unreadable', undefined]],
    digest: '55d8555b3c07a8a8991ece65b316d2d848deb33784141b73e855bc596c301640',
  },
];

const FILE = (id: string, more: Record<string, unknown> = {}): string =>
  `${JSON.stringify(
    {
      _id: id,
      description: 'a sample description',
      encoding: 'generic',
      useInPlaceholders: true,
      versions: [
        {
          status: 'ENABLED',
          valueBase64: `\${${id.toUpperCase().replaceAll('-', '_')}_1}`,
          version: '1',
        },
      ],
      ...more,
    },
    null,
    2
  )}\n`;

const filesFor = (...files: [string, string][]): Record<string, string> =>
  Object.fromEntries(
    files.map(([name, content]) => [`esvs/secrets/${name}.json`, content])
  );

/** A tenant that holds `esv-held` and nothing else, and answers every write. */
const heldTenant = (): RoutedTenant =>
  routedTenant(
    {
      [LIST]: page([entry('esv-held', { activeVersion: '1' })]),
      'GET /environment/secrets/*': {
        data: { _id: 'esv-held', encoding: 'generic', activeVersion: '1' },
      },
      'PUT /environment/secrets/*': { data: { activeVersion: '1' } },
      'POST /environment/secrets/*': { data: { version: '2' } },
    },
    { scope: SCOPE }
  );

type PushCase = {
  title: string;
  files: () => Record<string, string>;
  tenant: () => RoutedTenant;
  /** The requests that the push sends, in order. */
  seen: string[];
  /** The ids of the outcomes, in order, and whether each failed. */
  outcomes: [string, boolean][];
  digest: string;
};

const PUSHES: PushCase[] = [
  {
    title:
      'a secret that the tenant holds and one that it does not, each with a version',
    files: () => filesFor(['h', FILE('esv-held')], ['n', FILE('esv-new')]),
    tenant: heldTenant,
    seen: [
      LIST,
      'GET /environment/secrets/esv-held',
      'POST /environment/secrets/esv-held/versions?_action=create',
      'PUT /environment/secrets/esv-new',
    ],
    outcomes: [
      ['esv-held', false],
      ['esv-new', false],
    ],
    digest: '6754bc1856a64d6c498d90bf7e0432f1727e1757d6bc6eed50692d340c42e0d9',
  },
  {
    title: 'the golden files, none of them held by the tenant',
    files: goldenFiles,
    tenant: () =>
      routedTenant(
        {
          [LIST]: page([]),
          'GET /environment/secrets/*': { data: { encoding: 'generic' } },
          'PUT /environment/secrets/*': { data: { activeVersion: '1' } },
          'POST /environment/secrets/*': { data: { version: '2' } },
        },
        { scope: SCOPE }
      ),
    seen: [
      LIST,
      'PUT /environment/secrets/esv-matrix-api-key',
      'GET /environment/secrets/esv-matrix-api-key',
      'POST /environment/secrets/esv-matrix-api-key/versions?_action=create',
      'GET /environment/secrets/esv-matrix-api-key',
      'POST /environment/secrets/esv-matrix-api-key/versions?_action=create',
      'PUT /environment/secrets/esv-matrix-signing-pem',
      'PUT /environment/secrets/esv-zion-hmac-key',
      'GET /environment/secrets/esv-zion-hmac-key',
      'POST /environment/secrets/esv-zion-hmac-key/versions?_action=create',
      'PUT /environment/secrets/esv-zion-no-description',
    ],
    outcomes: [
      ['esv-matrix-api-key', false],
      ['esv-matrix-signing-pem', false],
      ['esv-zion-hmac-key', false],
      ['esv-zion-no-description', false],
    ],
    digest: '59c9dfbe6c922e6c14d834420d4f2847c66802a470ba525a77e941f838cd5f20',
  },
  {
    title: 'a file that cannot be used, and a secret that the tenant refuses',
    files: () =>
      filesFor(
        ['a', FILE('esv-new')],
        ['b', FILE('esv-bad', { useInPlaceholders: 1 })]
      ),
    tenant: () =>
      routedTenant(
        {
          [LIST]: page([]),
          'PUT /environment/secrets/*': { status: 400, data: {} },
        },
        { scope: SCOPE }
      ),
    seen: [LIST, 'PUT /environment/secrets/esv-new'],
    outcomes: [
      ['esv-new', true],
      ['esvs/secrets/b.json', true],
    ],
    digest: '125361b27865317bf4655579d68e123b492b08d563424c784e41319461ec9662',
  },
  {
    title: 'no folder',
    files: () => ({}),
    tenant: heldTenant,
    seen: [],
    outcomes: [],
    digest: '64489145f89f5cffd85793af9ec0d98fc58297456e937eef99703a494fc5c68a',
  },
];

/** The values of the placeholders of the files, which the state holds. */
function holdValues(tenant: RoutedTenant): void {
  for (const id of [
    'ESV_HELD_1',
    'ESV_NEW_1',
    'ESV_BAD_1',
    'ESV_MATRIX_API_KEY_1',
    'ESV_MATRIX_API_KEY_2',
    'ESV_MATRIX_API_KEY_3',
    'ESV_MATRIX_SIGNING_PEM_1',
    'ESV_ZION_HMAC_KEY_1',
    'ESV_ZION_HMAC_KEY_2',
    'ESV_ZION_NO_DESCRIPTION_1',
  ]) {
    tenant.state.setEnv(id, `value of ${id}`);
  }
}

describe('a pull of the secrets without a selection', () => {
  it.each(PULLS)('$title', async (row) => {
    for (const given of [undefined, UNDEFINED_SELECT]) {
      const tenant = row.tenant();

      const result = await pullSecretsConfig({
        ...(given as object),
        activeOnly: row.activeOnly === true,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual(row.seen);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual(
        row.findings
      );
      expect(hasName(result.findings)).toBe(false);
      expect(digestOf(pulled(tenant, result))).toBe(row.digest);
    }
  });
});

describe('a push of the secrets without a selection', () => {
  it.each(PUSHES)('$title', async (row) => {
    for (const given of [undefined, UNDEFINED_SELECT]) {
      const tenant = row.tenant();
      holdValues(tenant);

      const outcomes = await pushSecretsConfig({
        ...(given as object),
        reader: readerOf(row.files()),
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual(row.seen);
      expect(
        outcomes.map(({ id, error }) => [id, Boolean(error)] as const)
      ).toEqual(row.outcomes);
      expect(digestOf(pushed(tenant, outcomes))).toBe(row.digest);
    }
  });
});
