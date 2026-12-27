/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetSelect.defaults.policySets
 *
 * The differential of the selection of policy sets in a pull and a push of a file set: what the pull and the push of the
 * authorization policies do when they are given no selection. With the argument left out, and with it given as `undefined`, they
 * send the same requests (in the same order), give the same file set, the same owned folders, the same findings and the same
 * outcomes as they did before they could take a selection, and no finding has a member `name`. Each case is pinned twice: by
 * what it says in words (the requests and the findings by their id) and by a digest of everything that the call gave (every
 * request with its body, every file with its bytes, every finding, every outcome with the messages of its error), so that a
 * change of one byte shows.
 *
 * This file was written before the selection was, and it passes on the code that has none; it is the proof that a call without a
 * selection did not change. The digests were taken from that code and are not to be updated to turn a run green.
 *
 * Hermetic: made-up objects of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type Route,
  type RoutedTenant,
} from '../test/utils/AgentFamilyKit';
import {
  chainOf,
  filesBelow,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { type PushOutcome } from './OpsTypes';
import { pullPolicySetsConfig, pushPolicySetsConfig } from './PolicySetOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/authz-policies', import.meta.url)
);
type Entity = Record<string, unknown>;
const ENTITIES: Record<
  string,
  { policySets: Entity[]; policies: Entity[]; resourceTypes: Entity[] }
> = JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));
const ZION_URL = '0f7b2a51-1c1e-4a5e-9a58-7a0a3f6a2b10';

const SETS = (realm: string) =>
  `GET ${amRealm(realm)}/applications?_sortKeys=name&_queryFilter=name+eq+%22%5E(%3F!sunAMDelegationService%24).*%22`;

/** A tenant that answers with the golden entities; the root realm has no policy set. */
function goldenRoutes(): Record<string, Route> {
  const routes: Record<string, Route> = {
    [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
    [SETS('/')]: listAnswer(),
  };
  for (const [realm, read] of Object.entries(ENTITIES)) {
    routes[SETS(realm)] = listAnswer(...read.policySets);
    for (const set of read.policySets) {
      routes[`GET ${amRealm(realm)}/applications/${set.name}`] = { data: set };
      routes[
        `GET ${amRealm(realm)}/policies?_queryFilter=applicationName+eq+%22${encodeURIComponent(set.name as string)}%22`
      ] = listAnswer(
        ...read.policies.filter((policy) => policy.applicationName === set.name)
      );
    }
    for (const type of read.resourceTypes) {
      routes[`GET ${amRealm(realm)}/resourcetypes/${type.uuid}`] = {
        data: type,
      };
    }
  }
  return routes;
}

/** A tenant that knows nothing yet: every read is answered with 404 and every write is taken. */
const emptyTenant = (routes: Record<string, Route> = {}) =>
  routedTenant({
    'GET *': { status: 404, data: { message: 'none' } },
    'PUT *': { data: {} },
    'POST *': { data: {} },
    ...routes,
  });

/** The digest of a value: the SHA-256 of its JSON. */
const digestOf = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

/**
 * The argument `select` given as `undefined`. It is spread from a value that is typed as an object, so that the file compiles (and
 * runs) on code that has no such argument too.
 */
const UNDEFINED_SELECT: object = { select: undefined };

/** What a call gave: the tenant, the ids of what it reports as missing or failed, and everything as plain data. */
type Seen = {
  tenant: RoutedTenant;
  ids: (string | undefined)[];
  data: unknown;
};

const pull =
  (routes: () => Record<string, Route>, realm?: string) =>
  async (more: object): Promise<Seen> => {
    const tenant = routedTenant(routes());
    const { fileSet, findings } = await pullPolicySetsConfig({
      realm,
      ...more,
      state: tenant.state,
    });
    expect(
      findings.filter((finding) => Object.hasOwn(finding, 'name'))
    ).toEqual([]);
    return {
      tenant,
      ids: findings.map(({ id }) => id),
      data: { requests: tenant.requests(), fileSet, findings },
    };
  };

const push =
  (files: () => Record<string, string>, tenantOf: () => RoutedTenant) =>
  async (more: object): Promise<Seen> => {
    const tenant = tenantOf();
    const outcomes: PushOutcome[] = await pushPolicySetsConfig({
      reader: readerOf(files()),
      ...more,
      state: tenant.state,
    });
    return {
      tenant,
      ids: outcomes.filter(({ error }) => error).map(({ id }) => id),
      data: {
        requests: tenant.requests(),
        // the messages and codes of the errors, never their stacks
        outcomes: outcomes.map((outcome) => ({
          ...outcome,
          error: outcome.error
            ? chainOf(outcome.error).map((error) => ({
                message: (error as Error).message,
                code: (error as { code?: unknown }).code,
              }))
            : undefined,
        })),
      },
    };
  };

const forced = () => {
  const tenant = emptyTenant();
  tenant.state.setForceUpdate(true);
  return tenant;
};

/** The name of a case, the call, the ids that it reports, the number of its requests and the digest of everything that it gave. */
const CASES: [
  string,
  (more: object) => Promise<Seen>,
  (string | undefined)[],
  number,
  string,
][] = [
  [
    'a pull of every realm',
    pull(goldenRoutes),
    [],
    12,
    '674e6277632e763ac94e6a53a38aad28924e41b0c8f4f4ba944d24dc203b8d32',
  ],
  [
    'a pull of one realm',
    pull(goldenRoutes, 'alpha'),
    [],
    6,
    '67d89405ff035d0599c783796a7f4d3b226842f199b5e76c5f659015ff86705c',
  ],
  [
    'a pull with a set, a type and a realm that cannot be read',
    pull(() => ({
      ...goldenRoutes(),
      [`GET ${amRealm('alpha')}/applications/oauth2Scopes`]: {
        status: 404,
        data: {},
      },
      [`GET ${amRealm('alpha')}/resourcetypes/${ZION_URL}`]: {
        status: 500,
        data: {},
      },
      [SETS('bravo')]: { status: 403, data: {} },
    })),
    [
      'bravo',
      'alpha/policies/Zion Read',
      'alpha/policies/Zion Write',
      'alpha/policy-sets/oauth2Scopes',
    ],
    8,
    '546edb73d631fb1e61ff561387048fef9f7b10a588107da54ae1c3a6dffb8d55',
  ],
  [
    'a push of the golden files to a tenant that knows nothing',
    push(goldenFiles, emptyTenant),
    [],
    16,
    'a55931581606614a38089f3dcce14334a58e9af5667595379b53a1a6569f0ee8',
  ],
  [
    'a forced push of the golden files',
    push(goldenFiles, forced),
    [],
    8,
    '55d85235ca807d22eb988a5aa7802f2b49bfdcda6844bb93a73bdc27f89c25de',
  ],
  [
    'a push in which a resource type and a file fail',
    push(
      () => ({
        ...goldenFiles(),
        'realms/bravo/authorization/policy-sets/matrix-policy-set/policies/broken.json':
          '{',
      }),
      () =>
        emptyTenant({
          [`PUT ${amRealm('alpha')}/resourcetypes/${ZION_URL}`]: {
            status: 500,
            data: { message: 'down' },
          },
        })
    ),
    [
      `alpha/resource-types/${ZION_URL}`,
      'alpha/policy-sets/oauth2Scopes',
      'alpha/policy-sets/zion-policy-set',
      'alpha/policies/Zion Read',
      'alpha/policies/Zion Write',
      'realms/bravo/authorization/policy-sets/matrix-policy-set/policies/broken.json',
    ],
    8,
    '2db2c03f15144bf4d5be94d204ed1e67d6d9599c7a880e0fac089d7c4eee842c',
  ],
];

describe.each(CASES)('%s', (_name, call, ids, requests, digest) => {
  it.each([
    ['left out', {}],
    ['undefined', UNDEFINED_SELECT],
  ])('is what it was, with the selection %s', async (_how, more) => {
    const seen = await call(more);

    expect(seen.ids).toEqual(ids);
    expect(seen.tenant.requests()).toHaveLength(requests);
    expect(digestOf(seen.data)).toBe(digest);
  });
});
