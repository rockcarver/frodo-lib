/**
 * Run tests
 *
 *        npm run test:only BaseApi.requestPathGuard.matrix
 *
 * A matrix of hostile values over the route families and the methods, through the real instances of the library and a stub
 * adapter. Each value is put into the id slot of a request of each family and sent with GET, POST, PUT, PATCH and DELETE. The
 * claim: no request leaves whose path is not the path that the library built. An oracle that does not use the guard decides
 * what that means: the WHATWG URL parser that the HTTP layer uses resolves `.` and `..`, reads a backslash as a slash and
 * deletes a tab or a line feed, and a server may decode `%2f` and `%5c`; a request whose raw path has a different number of
 * segments after the parser than before, or holds a backslash, an escaped slash or backslash, or a control character (raw or
 * escaped), is one that leaves its route, and the matrix fails if the adapter ever sees one. The values that do not leave the
 * route (a `/` inside, a `?`, a `;`, the empty text) do go out, and the matrix says how many, so that it is not an empty proof.
 * No network, no recordings.
 */
import util from 'util';
import type { AxiosInstance } from 'axios';
import StateImpl from '../shared/State';
import { stubAdapter } from '../test/utils/StubAdapter';
import {
  generateAmApi,
  generateEnvApi,
  generateGovernanceApi,
  generateIdmApi,
  generateIdmSystemApi,
  generateOauth2Api,
  generateReleaseApi,
  generateWSFedApi,
} from './BaseApi';

const BASE = 'http://matrix.example.test';

/** the values: 89 of them, the forms that the earlier reviews of the per-function checks used, and the values that are not text */
const VALUES: unknown[] = [
  '..',
  '../x',
  'a/../b',
  'a/b/c',
  '/a',
  'a/',
  'a//b',
  '%2e%2e/x',
  'a?b',
  'a#b',
  'a b/c',
  '',
  'a\\b',
  '..\\x',
  'a\\..\\b',
  '${x}',
  '${x}/y',
  '.',
  '...',
  '.../x',
  'a/./b',
  './a',
  'a/.',
  '..;/x',
  '..;',
  '.;x',
  ';x',
  'a;/../b',
  'a;b',
  '%2e',
  '%2E%2E',
  'a%2fb',
  'a%2Fb',
  '%5c',
  'a%00b',
  ' a',
  'a ',
  'a/ b',
  'a /b',
  'x\u0000y',
  'a\nb',
  'a\rb',
  'a\tb',
  'a\u007fb',
  'a\u0085b',
  '．．/x',
  '．．',
  '․․',
  '‥',
  '‥/x',
  'a∕b',
  'a／b',
  'a⁄b',
  'a⧸b',
  '∕∕x',
  'a\ud800',
  'a\udc00b',
  ' a',
  'a ',
  'a ',
  '​..',
  '..​',
  '.​.',
  'a‮b',
  '﹒﹒',
  '∶',
  'a∖b',
  '../managed/svcacct/x',
  'ui/../../managed/svcacct/x',
  'managed/svcacct/x',
  '../../openidm/managed/user/x',
  'a/b/c/d',
  '////',
  'a///b',
  '/',
  '//',
  undefined,
  null,
  42,
  0,
  {},
  [],
  'a'.repeat(100000),
  'a/'.repeat(50000),
  '.'.repeat(100000),
  ' '.repeat(100000),
  `..${' '.repeat(100000)}x`,
  `a${' '.repeat(100000)}b`,
  `${' '.repeat(100000)};`,
];

type Family = {
  name: string;
  make: (adapter: unknown) => AxiosInstance;
  /** the URL of a request for a value in the id slot */
  url: (value: string) => string;
};

const state = () => StateImpl({});
const anon = (adapter: unknown) => ({ adapter, baseURL: undefined }) as never;

const FAMILIES: Family[] = [
  {
    name: 'idm config',
    make: (a) =>
      generateIdmApi({
        requiredScopes: [],
        state: state(),
        requestOverride: anon(a),
      }),
    url: (v) => `${BASE}/openidm/config/${v}`,
  },
  {
    name: 'idm managed object',
    make: (a) =>
      generateIdmApi({
        requiredScopes: [],
        state: state(),
        requestOverride: anon(a),
      }),
    url: (v) => `${BASE}/openidm/managed/alpha_user/${v}`,
  },
  {
    name: 'idm internal role',
    make: (a) =>
      generateIdmApi({
        requiredScopes: [],
        state: state(),
        requestOverride: anon(a),
      }),
    url: (v) => `${BASE}/openidm/internal/role/${v}`,
  },
  {
    name: 'idm recon',
    make: (a) =>
      generateIdmApi({
        requiredScopes: [],
        state: state(),
        requestOverride: anon(a),
      }),
    url: (v) => `${BASE}/openidm/recon/${v}`,
  },
  {
    name: 'idm feature',
    make: (a) =>
      generateIdmApi({
        requiredScopes: [],
        state: state(),
        requestOverride: anon(a),
      }),
    url: (v) => `${BASE}/openidm/feature/${v}`,
  },
  {
    name: 'idm system object',
    make: (a) =>
      generateIdmSystemApi({
        requiredScopes: [],
        state: state(),
        requestOverride: anon(a),
      }),
    url: (v) => `${BASE}/openidm/system/Entra/User/${v}`,
  },
  {
    name: 'idm behind a remote proxy',
    make: (a) =>
      generateIdmApi({
        requiredScopes: [],
        state: state(),
        requestOverride: anon(a),
      }),
    url: (v) => `${BASE}/openidm/external/idm/zion-proxy/config/${v}`,
  },
  {
    name: 'am realm configuration',
    make: (a) =>
      generateAmApi({
        resource: {},
        requiredScopes: [],
        anonymous: true,
        state: state(),
        requestOverride: anon(a),
      }),
    url: (v) =>
      `${BASE}/am/json/realms/root/realms/alpha/realm-config/scripts/${v}`,
  },
  {
    name: 'am global configuration',
    make: (a) =>
      generateAmApi({
        resource: {},
        requiredScopes: [],
        anonymous: true,
        state: state(),
        requestOverride: anon(a),
      }),
    url: (v) => `${BASE}/am/json/global-config/services/${v}`,
  },
  {
    name: 'oauth2',
    make: (a) =>
      generateOauth2Api({
        resource: {},
        state: state(),
        requestOverride: anon(a),
      }),
    url: (v) => `${BASE}/am/oauth2/realms/root/realms/alpha/clients/${v}`,
  },
  {
    name: 'environment',
    make: (a) =>
      generateEnvApi({
        resource: {},
        requiredScopes: [],
        state: state(),
        requestOverride: anon(a),
      }),
    url: (v) => `${BASE}/environment/secrets/${v}`,
  },
  {
    name: 'governance',
    make: (a) =>
      generateGovernanceApi({
        resource: {},
        requiredScopes: [],
        state: state(),
        requestOverride: anon(a),
      }),
    url: (v) => `${BASE}/iga/governance/workflow/${v}`,
  },
  {
    name: 'ws federation',
    make: (a) =>
      generateWSFedApi({
        requiredScopes: [],
        state: state(),
        requestOverride: anon(a),
      }),
    url: (v) => `${BASE}/pf-admin-api/v1/sp/${v}`,
  },
  {
    name: 'release catalog',
    make: (a) =>
      generateReleaseApi({
        baseUrl: BASE,
        state: state(),
        requestOverride: { adapter: a } as never,
      }),
    url: (v) => `${BASE}/repos/rockcarver/${v}`,
  },
];

type Method = 'get' | 'delete' | 'post' | 'put' | 'patch';
const METHODS: Method[] = ['get', 'delete', 'post', 'put', 'patch'];

/** a value as a function puts it into a path: `util.format('%s')` */
const asText = (value: unknown) => util.format('%s', value);

/**
 * The oracle, without the guard: does a request for this URL leave the route that its raw path names? The parser of the HTTP
 * layer resolves dots and reads a backslash as a slash, and a server may decode an escaped slash or backslash.
 */
function leavesItsRoute(raw: string): boolean {
  const clean = raw.replace(/[\t\n\r]/g, '');
  if (clean !== raw) return true;
  const afterAuthority = /^https?:\/\/[^/?#\\]*/i.exec(clean);
  if (!afterAuthority) return true;
  const rawPath = clean.slice(afterAuthority[0].length).split(/[?#]/)[0];
  if (/[\\\u0000-\u001f\u007f]/.test(rawPath)) return true;
  if (/%(?:2f|5c|0[0-9a-f]|1[0-9a-f]|7f)/i.test(rawPath)) return true;
  let resolved: string;
  try {
    resolved = new URL(clean).pathname;
  } catch {
    return true;
  }
  return resolved.split('/').length !== rawPath.split('/').length;
}

function send(instance: AxiosInstance, method: Method, url: string) {
  return method === 'get' || method === 'delete'
    ? instance[method](url)
    : instance[method](url, { a: 1 });
}

describe('hostile values through every family and every method: no request leaves its route', () => {
  const totals = { refused: 0, sent: 0, sentThatLeaves: [] as string[] };

  test.each(FAMILIES)('$name: every value, every method', async (family) => {
    expect(VALUES).toHaveLength(89 + 0);
    for (const value of VALUES) {
      const raw = family.url(asText(value));
      for (const method of METHODS) {
        const { adapter, requests } = stubAdapter([{ status: 200 }]);
        const instance = family.make(adapter);
        const outcome = await send(instance, method, raw).then(
          () => 'sent',
          () => 'refused'
        );
        if (outcome === 'sent') {
          totals.sent++;
          expect(requests).toHaveLength(1);
          if (leavesItsRoute(raw))
            totals.sentThatLeaves.push(
              `${family.name} ${method} ${raw.slice(0, 120)}`
            );
        } else {
          totals.refused++;
          expect(requests).toHaveLength(0);
        }
      }
    }
  });

  test('no request that left was one that leaves its route', () => {
    expect(totals.sentThatLeaves).toEqual([]);
  });

  test('the matrix refused many and sent many: it is not an empty proof', () => {
    expect(totals.refused).toBeGreaterThan(1500);
    expect(totals.sent).toBeGreaterThan(1500);
    expect(totals.refused + totals.sent).toBe(
      89 * FAMILIES.length * METHODS.length
    );
  });

  test('the oracle knows what it is looking for', () => {
    for (const leaves of [
      '/openidm/config/..',
      '/openidm/config/a/../b',
      '/openidm/config/a\\b',
      '/openidm/config/a%2fb',
      '/openidm/config/a%5Cb',
      '/openidm/config/a%00b',
    ]) {
      expect(leavesItsRoute(`${BASE}${leaves}`)).toBe(true);
    }
    for (const stays of [
      '/openidm/config/a/b',
      '/openidm/config/a?b',
      '/openidm/config/...',
      '/openidm/config/a%20b',
      '/openidm/config/a;..',
    ]) {
      expect(leavesItsRoute(`${BASE}${stays}`)).toBe(false);
    }
  });
});
