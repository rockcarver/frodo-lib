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
import { type PullResult, type PushOutcome } from './OpsTypes';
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

const PULLS: {
  name: string;
  routes: () => Record<string, Route>;
  realm?: string;
  findings: string[];
  requests: number;
  digest: string;
}[] = [
  {
    name: 'a pull of every realm',
    routes: goldenRoutes,
    findings: [],
    requests: 12,
    digest: '9326d5ef93937334fbb46b7148316c8b8acc76d289b1ec752ba206b1e5d9b96b',
  },
  {
    name: 'a pull of one realm',
    routes: goldenRoutes,
    realm: 'alpha',
    findings: [],
    requests: 6,
    digest: 'f72da80fafe802da494db6350a66cea46e5772939308fd3afdae05fcbbdaf20a',
  },
  {
    name: 'a pull with a set, a type and a realm that cannot be read',
    routes: () => ({
      ...goldenRoutes(),
      [`GET ${amRealm('alpha')}/applications/oauth2Scopes`]: {
        status: 404,
        data: {},
      },
      [`GET ${amRealm('alpha')}/resourcetypes/0f7b2a51-1c1e-4a5e-9a58-7a0a3f6a2b10`]:
        { status: 500, data: {} },
      [SETS('bravo')]: { status: 403, data: {} },
    }),
    findings: [
      'bravo',
      'alpha/policies/Zion Read',
      'alpha/policies/Zion Write',
      'alpha/policy-sets/oauth2Scopes',
    ],
    requests: 8,
    digest: '50bc898bf233824be0e6d65228b3267d4f79f85f7eac6434e88449b5a7e28301',
  },
  {
    name: 'a pull whose list of realms fails',
    routes: () => ({ [REALMS_ROUTE]: { status: 500, data: {} } }),
    findings: ['realms'],
    requests: 1,
    digest: '466459d4e722b0fe1498681ae39754723338a072bb2f2123844e8cd360745719',
  },
];

const PUSHES: {
  name: string;
  files: () => Record<string, string>;
  tenant: () => RoutedTenant;
  errors: string[];
  requests: number;
  digest: string;
}[] = [
  {
    name: 'a push of the golden files to a tenant that knows nothing',
    files: goldenFiles,
    tenant: () => emptyTenant(),
    errors: [],
    requests: 16,
    digest: '9dbdffc111df2e919714088dbb24e1ac3f655d618e1ec22c52460e52cb84124e',
  },
  {
    name: 'a forced push of the golden files',
    files: goldenFiles,
    tenant: () => {
      const tenant = emptyTenant();
      tenant.state.setForceUpdate(true);
      return tenant;
    },
    errors: [],
    requests: 8,
    digest: 'ec34bc1ec5b19591dbbc83695f93697701f05b04a14952747957bf22643a16f7',
  },
  {
    name: 'a push in which a resource type and a file fail',
    files: () => ({
      ...goldenFiles(),
      'realms/bravo/authorization/policy-sets/matrix-policy-set/policies/broken.json':
        '{',
    }),
    tenant: () =>
      emptyTenant({
        [`PUT ${amRealm('alpha')}/resourcetypes/0f7b2a51-1c1e-4a5e-9a58-7a0a3f6a2b10`]:
          { status: 500, data: { message: 'down' } },
      }),
    errors: [
      'alpha/resource-types/0f7b2a51-1c1e-4a5e-9a58-7a0a3f6a2b10',
      'alpha/policy-sets/oauth2Scopes',
      'alpha/policy-sets/zion-policy-set',
      'alpha/policies/Zion Read',
      'alpha/policies/Zion Write',
      'realms/bravo/authorization/policy-sets/matrix-policy-set/policies/broken.json',
    ],
    requests: 8,
    digest: '24148176a817dfc98fd4a8bf6a843e16145798d627a8f9323732c07e7e022f54',
  },
];

describe.each(PULLS)(
  '$name',
  ({ routes, realm, findings, requests, digest }) => {
    it.each([
      ['left out', {}],
      ['undefined', UNDEFINED_SELECT],
    ])('is what it was, with the selection %s', async (_how, more) => {
      const tenant = routedTenant(routes());

      const result = await pullPolicySetsConfig({
        realm,
        ...more,
        state: tenant.state,
      });

      expect(result.findings.map(({ id }) => id)).toEqual(findings);
      expect(
        result.findings.filter((finding) => Object.hasOwn(finding, 'name'))
      ).toEqual([]);
      expect(tenant.requests()).toHaveLength(requests);
      expect(digestOf(pulled(tenant, result))).toBe(digest);
    });
  }
);

describe.each(PUSHES)(
  '$name',
  ({ files, tenant: tenantOf, errors, requests, digest }) => {
    it.each([
      ['left out', {}],
      ['undefined', UNDEFINED_SELECT],
    ])('is what it was, with the selection %s', async (_how, more) => {
      const tenant = tenantOf();

      const outcomes = await pushPolicySetsConfig({
        reader: readerOf(files()),
        ...more,
        state: tenant.state,
      });

      expect(outcomes.filter(({ error }) => error).map(({ id }) => id)).toEqual(
        errors
      );
      expect(tenant.requests()).toHaveLength(requests);
      expect(digestOf(pushed(tenant, outcomes))).toBe(digest);
    });
  }
);
