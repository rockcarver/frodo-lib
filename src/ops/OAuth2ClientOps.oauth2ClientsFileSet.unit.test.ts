/**
 * Run tests
 *
 *        npm run test:only -- src/ops/OAuth2ClientOps.oauth2ClientsFileSet
 *
 * The OAuth2 clients as a file set (`pullOAuth2ClientsConfig`, `pushOAuth2ClientsConfig`, `splitOAuth2ClientsConfig` and
 * `mergeOAuth2ClientsConfig` in `src/ops/OAuth2ClientOps.ts`): what is about this type alone, which is the secret of a client
 * and what a push refuses so that no secret of the tenant is lost. What every type that has a list of objects in every realm has
 * (the golden folder, the realms, the overrides, the selection, the key sets, the order of a push, the texts that hold `${`) is
 * in the shared suite `ConfigTypeRegistry.realmLists.unit.test.ts`.
 *
 * The clients are read page by page, because a deployment that registers them dynamically can have more of them than can be
 * held: the pull gives a file set for each page of the list, and the push reads the files in batches. Besides the page size and
 * the cookie of the list, the requests are the ones that the command line made for the clients: the list, then one read for each
 * client by its id, and one write for each file.
 *
 * Hermetic: made-up clients, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import axios, { type AxiosAdapter } from 'axios';
import {
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type Route,
} from '../test/utils/AgentFamilyKit';
import { APPLICATIONS } from '../test/utils/ApplicationFileSetKit';
import {
  everythingOf,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import {
  pushApplicationsConfig,
  splitApplicationsConfig,
} from './ApplicationOps';
import { type FrodoError } from './FrodoError';
import { toPlainShape } from './internal/AgentFileShape';
import { agentVariableName } from './internal/AgentVariableName';
import {
  mergeOAuth2ClientsConfig,
  pullOAuth2ClientsConfig,
  pushOAuth2ClientsConfig,
  readOAuth2ClientPages,
  splitOAuth2ClientsConfig,
} from './OAuth2ClientOps';
import { type PullPage } from './OpsTypes';
import { PaginationError } from './PaginationError';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'oauth-clients'
);
const ENTITIES: Record<string, Record<string, unknown>[]> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);
const goldenFile = (realm: string, name: string): string =>
  readFileSync(
    join(
      GOLDEN,
      'files/realms',
      realm,
      'realm-config/agents/OAuth2Client',
      `${name}.json`
    ),
    'utf8'
  );

/**
 * A tenant that answers each request by its verb and its whole url: the size and the cookie of a page of a list are parameters
 * of the request, which the adapter of the kit does not see in the url.
 */
function pagedTenant(routes: Record<string, Route | undefined>) {
  const tenant = routedTenant(routes);
  const inner = axios.defaults.adapter as AxiosAdapter;
  axios.defaults.adapter = (config) =>
    inner({ ...config, url: axios.getUri(config), params: undefined });
  return tenant;
}

const BASE = (realm: string) =>
  `${amRealm(realm)}/realm-config/agents/OAuth2Client`;
const LIST = (realm: string, cookie?: string) =>
  `GET ${BASE(realm)}?_queryFilter=true&_pageSize=100${cookie ? `&_pagedResultsCookie=${cookie}` : ''}`;
const ONE = (realm: string, id: string) => `GET ${BASE(realm)}/${id}`;
const PUT = (realm: string, id: string) => `PUT ${BASE(realm)}/${id}`;
const PATH = (name: string) =>
  `realms/alpha/realm-config/agents/OAuth2Client/${name}.json`;

/** A value that stands for a secret: it must be in the request that writes it and nowhere else. */
const SECRET = 'canary-client-secret-9b21c4';

/** A confidential client as a single read answers it, with the members given in `coreOAuth2ClientConfig` and at the top. */
const client = (
  id: string,
  core: Record<string, unknown> = {},
  more: Record<string, unknown> = {}
): Record<string, unknown> => ({
  _id: id,
  _type: { _id: 'OAuth2Client', name: 'OAuth2 Clients', collection: true },
  coreOAuth2ClientConfig: {
    userpassword: null,
    clientType: { inherited: false, value: 'Confidential' },
    ...core,
  },
  ...more,
});

/** The one file of the split of one client of the realm `alpha`, as data, and the findings. */
function split(
  object: Record<string, unknown>,
  overrides?: Record<string, unknown>
) {
  const result = splitOAuth2ClientsConfig({
    clients: { alpha: [object] },
    overrides:
      overrides === undefined
        ? undefined
        : { alpha: [{ id: object._id as string, overrides }] },
  });
  return {
    data: JSON.parse(result.fileSet.files[0].content),
    text: result.fileSet.files[0].content,
    findings: result.findings,
  };
}

describe('the secret of a client in a file set', () => {
  it('is the variable APP_<REALM>_<ID>_CLIENT_SECRET for a confidential client, said as a notice', () => {
    const { data, findings } = split(client('zion-worker'));

    expect(data.userpassword).toBe('${APP_ALPHA_ZION_WORKER_CLIENT_SECRET}');
    expect(data.coreOAuth2ClientConfig).not.toHaveProperty('userpassword');
    expect(findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha/zion-worker',
        message:
          'The secret is not written: the file has ${APP_ALPHA_ZION_WORKER_CLIENT_SECRET} in its place, and a push fills it from the variable of that name',
      },
    ]);
  });

  it('is named by the client id, as the applications name the secret of the client that one of them owns', () => {
    for (const id of ['zion-worker', 'Zion.Worker', 'x'.repeat(120)]) {
      expect(split(client(id)).data.userpassword).toBe(
        `\${${agentVariableName('alpha', id, 'CLIENT_SECRET')}}`
      );
    }
  });

  it.each([
    ['of the writable shape', { inherited: false, value: SECRET }],
    ['of the plain shape', SECRET],
  ])(
    'writes a variable for the registration access token of a client, %s',
    (_what, updateAccessToken) => {
      const registered = client(
        'zion-dynamic',
        {},
        { advancedOAuth2ClientConfig: { updateAccessToken } }
      );
      const own = split(registered);
      const owned = splitApplicationsConfig({
        applications: {
          alpha: [
            {
              record: {
                _id: 'zion-record',
                name: 'Zion',
                ssoEntities: { oidcId: 'zion-dynamic' },
              },
              client: registered,
            },
          ],
        },
      });

      expect(own.data.advancedOAuth2ClientConfig.updateAccessToken).toMatch(
        /^\$\{OAUTH_CLIENTS_ALPHA_[A-Z0-9_]*UPDATEACCESSTOKEN[A-Z0-9_]*\}$/
      );
      const [applicationClient] = owned.fileSet.files.filter(({ path }) =>
        path.endsWith('/oauth2-client.json')
      );
      expect(
        JSON.parse(applicationClient.content as string)
          .advancedOAuth2ClientConfig.updateAccessToken
      ).toMatch(
        /^\$\{APPLICATIONS_ALPHA_[A-Z0-9_]*UPDATEACCESSTOKEN[A-Z0-9_]*\}$/
      );
      expect(JSON.stringify([own, owned])).not.toContain(SECRET);
    }
  );

  it('is written for a client that inherits that it is confidential, although the plain shape leaves the type out', () => {
    const { data } = split(
      client('zion-grouped', {
        clientType: { inherited: true, value: 'Confidential' },
      })
    );

    expect(data.coreOAuth2ClientConfig).not.toHaveProperty('clientType');
    expect(data.userpassword).toBe('${APP_ALPHA_ZION_GROUPED_CLIENT_SECRET}');
  });

  it('is not written for a public client, nor for one whose type no answer says', () => {
    for (const type of [{ inherited: false, value: 'Public' }, null]) {
      const { data, findings } = split(client('neo-spa', { clientType: type }));

      expect(data).not.toHaveProperty('userpassword');
      expect(findings).toEqual([]);
    }
  });

  it.each([
    ['in the group of the client', { userpassword: SECRET }, {}],
    ['at the top of the client', {}, { userpassword: SECRET }],
    [
      'wrapped as a single read wraps',
      { userpassword: { inherited: false, value: SECRET } },
      {},
    ],
  ])(
    'is never written although the tenant answers it %s',
    (_words, core, more) => {
      const { data, text } = split(client('zion-worker', core, more));

      expect(text).not.toContain(SECRET);
      expect(data.userpassword).toBe('${APP_ALPHA_ZION_WORKER_CLIENT_SECRET}');
      expect(data.coreOAuth2ClientConfig).not.toHaveProperty('userpassword');
    }
  );

  it('is written as the variable that an override names, and not replaced', () => {
    for (const overrides of [
      { userpassword: '${MY_CLIENT_SECRET}' },
      { coreOAuth2ClientConfig: { userpassword: '${MY_CLIENT_SECRET}' } },
      { userpassword: '&{esv.zion.client.secret}' },
    ]) {
      const { data, findings } = split(client('zion-worker'), overrides);

      expect(data).toMatchObject(overrides);
      expect(findings).toEqual([]);
    }
  });

  it('keeps the variable of an override and drops a password that stands in the other place, and says so', () => {
    const { data, text, findings } = split(
      client('zion-worker', { userpassword: SECRET }),
      { userpassword: '${MY_CLIENT_SECRET}' }
    );

    expect(data.userpassword).toBe('${MY_CLIENT_SECRET}');
    expect(data.coreOAuth2ClientConfig).not.toHaveProperty('userpassword');
    expect(text).not.toContain(SECRET);
    expect(findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha/zion-worker',
        message:
          'A secret is not written: the client names the variable of its secret in another place',
      },
    ]);
  });

  it('takes the place of a value in the clear that an override gives', () => {
    const { data, text } = split(client('zion-worker'), {
      userpassword: SECRET,
    });

    expect(data.userpassword).toBe('${APP_ALPHA_ZION_WORKER_CLIENT_SECRET}');
    expect(text).not.toContain(SECRET);
  });

  it('follows the type that an override gives the client', () => {
    const { data } = split(client('zion-worker'), {
      coreOAuth2ClientConfig: { clientType: 'Public' },
    });

    expect(data).not.toHaveProperty('userpassword');
  });

  it('leaves the other secrets to the rule of the pull, with a variable of the clients', () => {
    const { data, text } = split(
      client(
        'zion-worker',
        {},
        { advancedOAuth2ClientConfig: { clientSecret: SECRET } }
      )
    );

    expect(text).not.toContain(SECRET);
    expect(data.advancedOAuth2ClientConfig.clientSecret).toMatch(
      /^\$\{OAUTH_CLIENTS_ALPHA_[A-Z0-9_]+\}$/
    );
  });

  it('keeps the bytes of the plain file of the command line, but for the secret', () => {
    for (const [realm, list] of Object.entries(ENTITIES)) {
      for (const entity of list) {
        // what `pull oauth-clients` wrote: the plain shape, with every `${` escaped
        const plain = toPlainShape(entity).value;
        const written = JSON.parse(
          goldenFile(realm, entity._id as string)
        ) as Record<string, unknown>;
        delete written.userpassword;

        expect(JSON.stringify(written)).toBe(
          JSON.stringify(
            sorted(
              JSON.parse(
                JSON.stringify(plain).replace(/\$\{/g, '\\\\${')
              ) as unknown
            )
          )
        );
      }
    }
  });
});

/** A value with the keys of every object in order, without `_rev`, as a file holds it. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => key !== '_rev')
      .sort()
      .map((key) => [key, sorted((value as Record<string, unknown>)[key])])
  );
}

/** A page of the list of clients with the ids given, and the cookie of the next page when there is one. */
const listPage = (ids: string[], cookie?: string) => ({
  data: {
    result: ids.map((_id) => ({ _id })),
    resultCount: ids.length,
    pagedResultsCookie: cookie ?? null,
    remainingPagedResults: -1,
  },
});

/** A route that answers the read of each of the clients of the realm that are given. */
const clientRoutes = (
  realm: string,
  ...clients: Record<string, unknown>[]
): Record<string, Route> =>
  Object.fromEntries(
    clients.map((one) => [ONE(realm, one._id as string), { data: one }])
  );

const notAvailable = {
  status: 403,
  data: {
    code: 403,
    reason: 'Forbidden',
    message:
      'This operation is not available in PingOne Advanced Identity Cloud.',
  },
};

/** Every item of an iteration, and the error that ended it, if one did. */
async function drain<T>(
  items: AsyncIterable<T>
): Promise<{ all: T[]; error?: any }> {
  const all: T[] = [];
  try {
    for await (const item of items) all.push(item);
  } catch (error) {
    return { all, error };
  }
  return { all };
}

const filesOf = (pages: PullPage[]) =>
  pages.flatMap((page) => page.fileSet.files);
const idsOf = (pages: PullPage[]) =>
  filesOf(pages).map((file) => JSON.parse(file.content)._id);
const findingsOf = (pages: PullPage[]) =>
  pages.flatMap((page) => page.findings);
const completedOf = (pages: PullPage[]) =>
  pages.flatMap((page) => page.completedFolders);
const FOLDER = (realm: string) =>
  `realms/${realm}/realm-config/agents/OAuth2Client`;

/** The resource versions that the requests from now on ask for. */
function askedVersions(): string[] {
  const inner = axios.defaults.adapter as AxiosAdapter;
  const versions: string[] = [];
  axios.defaults.adapter = async (config) => {
    versions.push(String(config.headers['Accept-API-Version']));
    return inner(config);
  };
  return versions;
}

/** A public client, which has no secret. */
const publicClient = (id: string, more: Record<string, unknown> = {}) =>
  client(id, { clientType: { inherited: false, value: 'Public' } }, more);

describe('the paged read of the clients', () => {
  it('asks for one page after the other with the cookie of the page before, with resource version 2.0', async () => {
    const tenant = pagedTenant({
      [LIST('alpha')]: listPage(['a', 'b'], 'one'),
      [LIST('alpha', 'one')]: listPage(['c'], 'two'),
      [LIST('alpha', 'two')]: listPage([]),
    });
    tenant.state.setRealm('alpha');
    const versions = askedVersions();

    const { all, error } = await drain(
      readOAuth2ClientPages({ state: tenant.state })
    );

    expect(error).toBeUndefined();
    expect(all.map((page) => page.map(({ _id }) => _id))).toEqual([
      ['a', 'b'],
      ['c'],
      [],
    ]);
    expect(tenant.seen()).toEqual([
      LIST('alpha'),
      LIST('alpha', 'one'),
      LIST('alpha', 'two'),
    ]);
    expect(new Set(versions)).toEqual(new Set(['protocol=2.1,resource=2.0']));
  });

  it('asks for a page of the size that is named', async () => {
    const small = `GET ${BASE('alpha')}?_queryFilter=true&_pageSize=4`;
    const tenant = pagedTenant({ [small]: listPage(['a']) });
    tenant.state.setRealm('alpha');

    await drain(readOAuth2ClientPages({ pageSize: 4, state: tenant.state }));

    expect(tenant.seen()).toEqual([small]);
  });

  it('stops at a page that cannot be read, with the cookie to resume from, and resumes there', async () => {
    const tenant = pagedTenant({
      [LIST('alpha')]: listPage(['a'], 'one'),
      [LIST('alpha', 'one')]: { status: 500, data: {} },
    });
    tenant.state.setRealm('alpha');

    const { all, error } = await drain(
      readOAuth2ClientPages({ state: tenant.state })
    );

    expect(all).toHaveLength(1);
    expect(error).toBeInstanceOf(PaginationError);
    expect(error.lastGoodCookie).toBe('one');
    expect(error.realm).toBe('alpha');
    expect(error.message).not.toContain('one');
    // neither the token nor the request is in the error
    expect(everythingOf(error)).not.toContain('sample-bearer-token');

    tenant.route({ [LIST('alpha', 'one')]: listPage(['b']) });
    const resumed = await drain(
      readOAuth2ClientPages({
        pageCookie: error.lastGoodCookie,
        state: tenant.state,
      })
    );

    expect(resumed.error).toBeUndefined();
    expect(resumed.all.map((page) => page.map(({ _id }) => _id))).toEqual([
      ['b'],
    ]);
  });

  it.each([
    [
      'repeats a cookie',
      { [LIST('alpha', 'one')]: listPage(['b'], 'one') },
      'no cookie that leads to the next page',
    ],
    [
      'says that more remain and gives no cookie',
      {
        [LIST('alpha', 'one')]: {
          data: {
            result: [{ _id: 'b' }],
            pagedResultsCookie: null,
            remainingPagedResults: 5,
          },
        },
      },
      'was cut',
    ],
    [
      'answers something that is not a page',
      { [LIST('alpha', 'one')]: { data: 'a login page' } },
      'not a page',
    ],
  ])(
    'fails for a list that %s: no short list looks complete',
    async (_words, routes, message) => {
      const tenant = pagedTenant({
        [LIST('alpha')]: listPage(['a'], 'one'),
        ...routes,
      });
      tenant.state.setRealm('alpha');

      const { all, error } = await drain(
        readOAuth2ClientPages({ state: tenant.state })
      );

      expect(all).toHaveLength(1);
      expect(error.getCombinedMessage()).toContain(message);
      expect(error.lastGoodCookie).toBe('one');
    }
  );

  it('asks with resource version 1.0 when the first page of 2.0 is answered with 404, and pages with it', async () => {
    let calls = 0;
    const tenant = pagedTenant({
      [LIST('alpha')]: () =>
        (calls += 1) === 1
          ? { status: 404, data: { message: 'Not Found' } }
          : listPage(['a'], 'one'),
      [LIST('alpha', 'one')]: listPage(['b']),
    });
    tenant.state.setRealm('alpha');
    const versions = askedVersions();

    const { all, error } = await drain(
      readOAuth2ClientPages({ state: tenant.state })
    );

    expect(error).toBeUndefined();
    expect(all).toHaveLength(2);
    expect(versions).toEqual([
      'protocol=2.1,resource=2.0',
      'protocol=2.1,resource=1.0',
      'protocol=2.1,resource=1.0',
    ]);
  });

  it('does not ask with 1.0 again for a later page, and fails when both versions are answered with 404', async () => {
    const later = pagedTenant({
      [LIST('alpha')]: listPage(['a'], 'one'),
      [LIST('alpha', 'one')]: { status: 404, data: {} },
    });
    later.state.setRealm('alpha');
    await drain(readOAuth2ClientPages({ state: later.state }));
    expect(later.seen()).toEqual([LIST('alpha'), LIST('alpha', 'one')]);

    const none = pagedTenant({ [LIST('alpha')]: { status: 404, data: {} } });
    none.state.setRealm('alpha');
    const { error } = await drain(readOAuth2ClientPages({ state: none.state }));

    expect(error).toBeInstanceOf(PaginationError);
    expect(error.lastGoodCookie).toBeUndefined();
    expect(none.seen()).toEqual([LIST('alpha'), LIST('alpha')]);
  });

  it.each([400, 401, 500])(
    'does not ask with 1.0 when the first page is answered with %s',
    async (status) => {
      const tenant = pagedTenant({ [LIST('alpha')]: { status, data: {} } });
      tenant.state.setRealm('alpha');
      const versions = askedVersions();

      const { error } = await drain(
        readOAuth2ClientPages({ state: tenant.state })
      );

      expect(error).toBeInstanceOf(PaginationError);
      expect(versions).toEqual(versions.map(() => 'protocol=2.1,resource=2.0'));
      expect(versions.length).toBeGreaterThan(0);
    }
  );

  it('holds no request and no token anywhere in the error of a page', async () => {
    const tenant = pagedTenant({
      [LIST('alpha')]: listPage(['a'], 'one'),
      [LIST('alpha', 'one')]: { status: 500, data: {} },
    });
    tenant.state.setRealm('alpha');

    const { error } = await drain(
      readOAuth2ClientPages({ state: tenant.state })
    );

    expect(error).toBeInstanceOf(PaginationError);
    expect(reachableTextOf(error)).not.toContain('sample-bearer-token');
  });

  it('fails with the code of the operation that is not available for a realm that does not offer the clients', async () => {
    const tenant = pagedTenant({ [LIST('alpha')]: notAvailable });
    tenant.state.setRealm('alpha');

    const { error } = await drain(
      readOAuth2ClientPages({ state: tenant.state })
    );

    expect(error.code).toBe('OPERATION_NOT_AVAILABLE');
  });

  it('reads every page from the realm that the iteration started in, and leaves the realm of the caller between pages', async () => {
    const tenant = pagedTenant({
      [LIST('alpha')]: listPage(['a'], 'one'),
      [LIST('alpha', 'one')]: listPage(['b']),
    });
    tenant.state.setRealm('alpha');
    const between: string[] = [];

    for await (const page of readOAuth2ClientPages({ state: tenant.state })) {
      tenant.state.setRealm('bravo');
      between.push(tenant.state.getRealm() + page[0]._id);
    }

    expect(between).toEqual(['bravoa', 'bravob']);
    expect(tenant.seen()).toEqual([LIST('alpha'), LIST('alpha', 'one')]);
    expect(tenant.state.getRealm()).toBe('bravo');
  });
});

describe('the pull', () => {
  const twoPages = () =>
    pagedTenant({
      [LIST('alpha')]: listPage(['zion', 'neo'], 'one'),
      [LIST('alpha', 'one')]: listPage(['matrix']),
      ...clientRoutes('alpha', client('neo'), client('zion'), client('matrix')),
    });

  it('gives one file set for each page of the list, reads each client of it by its id, and names the folder after the last', async () => {
    const tenant = twoPages();

    const { all, error } = await drain(
      pullOAuth2ClientsConfig({ realm: 'alpha', state: tenant.state })
    );

    expect(error).toBeUndefined();
    expect(tenant.seen()).toEqual([
      LIST('alpha'),
      ONE('alpha', 'neo'),
      ONE('alpha', 'zion'),
      LIST('alpha', 'one'),
      ONE('alpha', 'matrix'),
    ]);
    expect(all.map((page) => idsOf([page]))).toEqual([
      ['neo', 'zion'],
      ['matrix'],
      [],
    ]);
    // no page owns a folder, and only the last says that the folder of the realm is complete
    expect(all.map((page) => page.fileSet.ownedFolders)).toEqual([[], [], []]);
    expect(all.map((page) => page.completedFolders)).toEqual([
      [],
      [],
      [FOLDER('alpha')],
    ]);
    expect(findingsOf(all).map(({ id }) => id)).toEqual([
      'alpha/neo',
      'alpha/zion',
      'alpha/matrix',
    ]);
  });

  it('reads no page before the caller asks for it', async () => {
    const tenant = twoPages();

    for await (const page of pullOAuth2ClientsConfig({
      realm: 'alpha',
      state: tenant.state,
    })) {
      expect(idsOf([page])).toEqual(['neo', 'zion']);
      break;
    }

    expect(tenant.seen()).toEqual([
      LIST('alpha'),
      ONE('alpha', 'neo'),
      ONE('alpha', 'zion'),
    ]);
  });

  it('throws out of the pages for a page of the list that cannot be read, and resumes after the last one that was', async () => {
    const tenant = twoPages();
    tenant.route({ [LIST('alpha', 'one')]: { status: 500, data: {} } });

    const first = await drain(
      pullOAuth2ClientsConfig({ realm: 'alpha', state: tenant.state })
    );

    expect(idsOf(first.all)).toEqual(['neo', 'zion']);
    expect(completedOf(first.all)).toEqual([]);
    expect(first.error).toBeInstanceOf(PaginationError);
    expect([first.error.realm, first.error.lastGoodCookie]).toEqual([
      'alpha',
      'one',
    ]);

    tenant.route({ [LIST('alpha', 'one')]: listPage(['matrix']) });
    const rest = await drain(
      pullOAuth2ClientsConfig({
        realm: 'alpha',
        pageCookie: first.error.lastGoodCookie,
        state: tenant.state,
      })
    );

    expect(rest.error).toBeUndefined();
    expect(idsOf(rest.all)).toEqual(['matrix']);
    // a pull that did not read every page cannot say that the folder is complete
    expect(completedOf(rest.all)).toEqual([]);
  });

  it.each([
    ['no realm', {}],
    ['a selection', { realm: 'alpha', select: { alpha: ['zion'] } }],
  ])(
    'refuses a page cookie with %s, before any request',
    async (_words, options) => {
      const tenant = pagedTenant({});

      const { error } = await drain(
        pullOAuth2ClientsConfig({
          ...options,
          pageCookie: 'one',
          state: tenant.state,
        })
      );

      expect(error.message).toContain('A page cookie is a place in the list');
      expect(tenant.seen()).toEqual([]);
    }
  );

  it('throws for a list of realms that cannot be read, and for the realm that fails, after the realms before it', async () => {
    const noRealms = pagedTenant({
      [REALMS_ROUTE]: { status: 500, data: {} },
    });
    const list = await drain(
      pullOAuth2ClientsConfig({ state: noRealms.state })
    );
    expect(list.all).toEqual([]);
    expect(list.error.message).toBe('Error reading the list of realms');
    expect(list.error.realm).toBeUndefined();

    const tenant = pagedTenant({
      [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
      [LIST('alpha')]: listPage(['neo']),
      ...clientRoutes('alpha', client('neo')),
      [LIST('bravo')]: { status: 500, data: {} },
    });
    const { all, error } = await drain(
      pullOAuth2ClientsConfig({ state: tenant.state })
    );
    expect(idsOf(all)).toEqual(['neo']);
    expect(completedOf(all)).toEqual([FOLDER('alpha')]);
    expect(error.realm).toBe('bravo');
  });

  it('says for a realm that does not offer the clients that it does not offer the type, completes no folder, and goes on', async () => {
    const tenant = pagedTenant({
      [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
      [LIST('alpha')]: notAvailable,
      [LIST('bravo')]: listPage(['neo']),
      ...clientRoutes('bravo', client('neo')),
    });

    const { all, error } = await drain(
      pullOAuth2ClientsConfig({ state: tenant.state })
    );

    expect(error).toBeUndefined();
    expect(findingsOf(all)[0]).toEqual({
      kind: 'notice',
      id: 'alpha',
      message: 'the realm does not offer this type of object',
    });
    expect(idsOf(all)).toEqual(['neo']);
    expect(completedOf(all)).toEqual([FOLDER('bravo')]);
  });

  it('fails for a later page that is answered "not available", and does not take the realm for one without the type', async () => {
    const tenant = pagedTenant({
      [LIST('alpha')]: listPage(['a'], 'one'),
      [LIST('alpha', 'one')]: notAvailable,
      ...clientRoutes('alpha', client('a')),
    });

    const { all, error } = await drain(
      pullOAuth2ClientsConfig({ realm: 'alpha', state: tenant.state })
    );

    expect(error).toBeInstanceOf(PaginationError);
    expect(error.lastGoodCookie).toBe('one');
    expect(completedOf(all)).toEqual([]);
    expect(findingsOf(all).map(({ message }) => message)).not.toContainEqual(
      expect.stringContaining('does not offer')
    );
  });

  it('completes no folder of a realm of which one client could not be read, and completes the others', async () => {
    const tenant = pagedTenant({
      [REALMS_ROUTE]: realmsAnswer('alpha', 'bravo'),
      [LIST('alpha')]: listPage(['a', 'b'], 'one'),
      [LIST('alpha', 'one')]: listPage(['c']),
      [LIST('bravo')]: listPage(['d']),
      ...clientRoutes('alpha', client('a'), client('c')),
      [ONE('alpha', 'b')]: { status: 503, data: {} },
      ...clientRoutes('bravo', client('d')),
    });

    const { all, error } = await drain(
      pullOAuth2ClientsConfig({ state: tenant.state })
    );

    expect(error).toBeUndefined();
    expect(findingsOf(all).filter(({ kind }) => kind === 'unreadable')).toEqual(
      [expect.objectContaining({ id: 'alpha/b' })]
    );
    expect(idsOf(all)).toEqual(['a', 'c', 'd']);
    expect(completedOf(all)).toEqual([FOLDER('bravo')]);
  });

  it('completes the folder of a realm that has no client, on a page without a file', async () => {
    const tenant = pagedTenant({ [LIST('alpha')]: listPage([]) });

    const { all } = await drain(
      pullOAuth2ClientsConfig({ realm: 'alpha', state: tenant.state })
    );

    expect(all).toEqual([
      {
        fileSet: { files: [], ownedFolders: [] },
        findings: [],
        completedFolders: [FOLDER('alpha')],
      },
    ]);
  });

  it('keeps one file for two clients of two pages whose names are one name, and says so', async () => {
    const tenant = pagedTenant({
      [LIST('alpha')]: listPage(['Zion'], 'one'),
      [LIST('alpha', 'one')]: listPage(['zion']),
      ...clientRoutes('alpha', client('Zion'), client('zion')),
    });

    const { all } = await drain(
      pullOAuth2ClientsConfig({ realm: 'alpha', state: tenant.state })
    );

    expect(idsOf(all)).toEqual(['Zion']);
    expect(findingsOf(all).map(({ kind, id }) => [kind, id])).toEqual([
      ['notice', 'alpha/Zion'],
      ['collision', 'alpha/zion'],
    ]);
    expect(findingsOf(all)[1]).toMatchObject({ firstId: 'alpha/Zion' });
  });

  it('gives a client that the list gives twice once, with no second finding', async () => {
    const tenant = pagedTenant({
      [LIST('alpha')]: listPage(['neo'], 'one'),
      [LIST('alpha', 'one')]: listPage(['neo']),
      ...clientRoutes('alpha', client('neo')),
    });

    const { all } = await drain(
      pullOAuth2ClientsConfig({ realm: 'alpha', state: tenant.state })
    );

    expect(idsOf(all)).toEqual(['neo']);
    expect(findingsOf(all)).toHaveLength(1);
  });

  it('applies an override to the client of any page, and tells an entry that matched none once, after the last page', async () => {
    const tenant = twoPages();

    const { all } = await drain(
      pullOAuth2ClientsConfig({
        realm: 'alpha',
        overrides: {
          alpha: [
            { id: 'MATRIX', overrides: { userpassword: '${MATRIX_SECRET}' } },
            { id: 'ghost', overrides: { userpassword: '${GHOST}' } },
          ],
        },
        state: tenant.state,
      })
    );

    expect(JSON.parse(filesOf(all)[2].content).userpassword).toBe(
      '${MATRIX_SECRET}'
    );
    expect(
      findingsOf(all).filter(({ message }) =>
        message.includes('matched no object')
      )
    ).toEqual([
      {
        kind: 'notice',
        id: 'alpha/ghost',
        message:
          'this entry of the overrides matched no object, so its overrides were not applied',
      },
    ]);
    expect(all.at(-1)?.findings).toHaveLength(1);
  });

  it('tells the variable of a key set that clients of two pages share', async () => {
    const jwkSet = JSON.stringify({ keys: [{ kty: 'oct', k: 'c2FtcGxl' }] });
    const holder = (id: string) =>
      publicClient(id, { signEncOAuth2ClientConfig: { jwkSet } });
    // two ids whose checksums meet, found by a search over ids of the same words
    const [one, other] = ['Zion ~++@HR', 'Zion,,(+!HR'];
    const tenant = pagedTenant({
      [LIST('alpha')]: listPage([one], 'one'),
      [LIST('alpha', 'one')]: listPage([other]),
      [ONE('alpha', one)]: { data: holder(one) },
      [ONE('alpha', other)]: { data: holder(other) },
    });

    const { all } = await drain(
      pullOAuth2ClientsConfig({ realm: 'alpha', state: tenant.state })
    );

    expect(filesOf(all)).toHaveLength(2);
    expect(findingsOf(all).at(-1)?.message).toContain(
      'the variable APP_ALPHA_ZION_HR_JWKSET_95238026 is also the variable of another object'
    );
  });

  it('reads the clients that are selected by their ids, 100 to a page, with no list and no folder', async () => {
    const ids = Array.from(
      { length: 150 },
      (_one, index) => `zion-${String(index).padStart(3, '0')}`
    );
    const tenant = pagedTenant(
      clientRoutes('alpha', ...ids.map((id) => publicClient(id)))
    );

    const { all } = await drain(
      pullOAuth2ClientsConfig({
        realm: 'alpha',
        select: { alpha: ids },
        state: tenant.state,
      })
    );

    expect(all.map((page) => page.fileSet.files.length)).toEqual([100, 50]);
    expect(completedOf(all)).toEqual([]);
    expect(tenant.seen()).toHaveLength(150);
  });

  it('gives the variable of the secret to a client that was read by its id and that inherits its type', async () => {
    const tenant = pagedTenant({
      [ONE('alpha', 'zion')]: {
        data: client('zion', {
          clientType: { inherited: true, value: 'Confidential' },
        }),
      },
    });

    const { all } = await drain(
      pullOAuth2ClientsConfig({
        realm: 'alpha',
        select: { alpha: ['zion'] },
        state: tenant.state,
      })
    );

    expect(JSON.parse(filesOf(all)[0].content).userpassword).toBe(
      '${APP_ALPHA_ZION_CLIENT_SECRET}'
    );
  });
});

/** A tenant that takes every write, and answers a read of a client with the client that is given. */
function pushTenant(routes: Record<string, Route> = {}) {
  return pagedTenant({
    'PUT *': ({ body }) => ({ data: body as never }),
    ...routes,
  });
}

/** Push files of the realm `alpha`, by name. */
function push(
  tenant: ReturnType<typeof routedTenant>,
  files: Record<string, string>
) {
  return pushOAuth2ClientsConfig({
    reader: readerOf(
      Object.fromEntries(
        Object.entries(files).map(([name, text]) => [PATH(name), text])
      )
    ),
    realm: 'alpha',
    state: tenant.state,
  });
}

const fileOf = (object: Record<string, unknown>): string =>
  `${JSON.stringify(object, null, 2)}\n`;

const confidential = (more: Record<string, unknown> = {}) => ({
  _id: 'zion',
  coreOAuth2ClientConfig: { clientType: 'Confidential' },
  ...more,
});

const messageOf = (error: unknown): string =>
  (error as FrodoError).getCombinedMessage();

describe('the push', () => {
  it('writes the files that a pull wrote: the secret from its variable, as the member of the group of the client, with no read', async () => {
    const tenant = pushTenant();
    tenant.state.setEnv('APP_ALPHA_ZION_APP_CLIENT_SECRET', SECRET);
    tenant.state.setEnv(
      'APP_ALPHA_MATRIX_WORKER_CLIENT_SECRET_59062550',
      `${SECRET}-2`
    );

    const outcomes = await push(tenant, {
      'zion-app': goldenFile('alpha', 'zion-app'),
      'neo-public': goldenFile('alpha', 'neo-public'),
      'Matrix.Worker': goldenFile('alpha', 'Matrix.Worker'),
    });

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(tenant.seen()).toEqual([
      PUT('alpha', 'Matrix.Worker'),
      PUT('alpha', 'neo-public'),
      PUT('alpha', 'zion-app'),
    ]);
    const [worker, spa, portal] = tenant
      .requests()
      .map(({ body }) => body as Record<string, any>);
    expect(portal.coreOAuth2ClientConfig.userpassword).toBe(SECRET);
    expect(worker.coreOAuth2ClientConfig.userpassword).toBe(`${SECRET}-2`);
    expect(spa.coreOAuth2ClientConfig.userpassword).toBeNull();
    for (const body of [worker, spa, portal]) {
      expect(body).not.toHaveProperty('userpassword');
      expect(body).not.toHaveProperty('_id');
      expect(body._type._id).toBe('OAuth2Client');
    }
    // what a pull escaped is text again
    expect(portal.advancedOAuth2ClientConfig.descriptions).toEqual([
      'The ${greeting} of the matrix',
    ]);
  });

  it.each([
    [
      'a variable of the secret that has no value',
      confidential({ userpassword: '${ZION_SECRET}' }),
      undefined,
      'ZION_SECRET',
    ],
    [
      'a variable of the secret that is empty',
      confidential({ userpassword: '${ZION_SECRET}' }),
      '',
      'the value for it is empty',
    ],
    [
      'a variable of the secret in the group that is empty',
      {
        _id: 'zion',
        coreOAuth2ClientConfig: {
          clientType: 'Public',
          userpassword: '${ZION_SECRET}',
        },
      },
      '',
      'the value for it is empty',
    ],
    [
      'a variable of a key set that is empty',
      {
        _id: 'zion',
        coreOAuth2ClientConfig: { clientType: 'Public' },
        signEncOAuth2ClientConfig: { jwkSet: '${ZION_SECRET}' },
      },
      '',
      'the value for it is empty',
    ],
    [
      'a variable of another secret that is empty',
      {
        _id: 'zion',
        coreOAuth2ClientConfig: { clientType: 'Public' },
        advancedOAuth2ClientConfig: { clientSecret: '${ZION_SECRET}' },
      },
      '',
      'the value for it is empty',
    ],
  ])(
    'sends nothing for %s: the secret of the tenant stays',
    async (_words, file, value, message) => {
      const tenant = pushTenant();
      if (value !== undefined) tenant.state.setEnv('ZION_SECRET', value);

      const [outcome] = await push(tenant, { zion: fileOf(file) });

      expect(messageOf(outcome.error)).toContain(message);
      expect(tenant.seen()).toEqual([]);
    }
  );

  it('sends nothing for a placeholder without quotes that gives an empty secret', async () => {
    const tenant = pushTenant();
    tenant.state.setEnv('ZION_SECRET', '""');

    const [outcome] = await push(tenant, {
      zion: '{ "_id": "zion", "userpassword": ${ZION_SECRET} }\n',
    });

    expect(messageOf(outcome.error)).toContain('the value for it is empty');
    expect(tenant.seen()).toEqual([]);
  });

  it('writes an empty text that the file writes itself at a member that holds a key set', async () => {
    const tenant = pushTenant();

    const [outcome] = await push(tenant, {
      zion: fileOf({
        _id: 'zion',
        coreOAuth2ClientConfig: { clientType: 'Public' },
        signEncOAuth2ClientConfig: { jwkSet: '' },
      }),
    });

    expect(outcome.error).toBeUndefined();
    expect(tenant.seen()).toEqual([PUT('alpha', 'zion')]);
  });

  it.each([
    ['no userpassword', {}],
    ['a userpassword that is null', { userpassword: null }],
    ['a userpassword that is an empty text', { userpassword: '' }],
  ])(
    'refuses a confidential client with %s: it would be written without its secret',
    async (_words, more) => {
      const tenant = pushTenant({
        [ONE('alpha', 'zion')]: { data: client('zion') },
      });

      const [outcome] = await push(tenant, {
        zion: fileOf(confidential(more)),
      });

      expect(messageOf(outcome.error)).toContain(
        `The file ${PATH('zion')} is of a confidential client and holds no userpassword, and how it authenticates cannot be told`
      );
      expect(messageOf(outcome.error)).toContain(
        'a pull writes "userpassword": "${APP_ALPHA_ZION_CLIENT_SECRET}" there. Nothing was written for the client.'
      );
      // the client of the tenant was read for what the file does not state; nothing was written
      expect(tenant.seen()).toEqual([ONE('alpha', 'zion')]);
    }
  );

  it('writes a confidential client that shows who it is without a secret, with a userpassword that is null', async () => {
    const tenant = pushTenant({
      [ONE('alpha', 'zion')]: { data: client('zion') },
    });

    const [outcome] = await push(tenant, {
      zion: fileOf(
        confidential({
          advancedOAuth2ClientConfig: {
            tokenEndpointAuthMethod: 'private_key_jwt',
          },
        })
      ),
    });

    expect(outcome.error).toBeUndefined();
    const body = tenant.requests().pop()?.body as Record<string, any>;
    expect(body.coreOAuth2ClientConfig.userpassword).toBeNull();
    expect(body).not.toHaveProperty('userpassword');
  });

  it('refuses a file with two different secrets', async () => {
    const tenant = pushTenant();

    const [outcome] = await push(tenant, {
      zion: fileOf({
        _id: 'zion',
        userpassword: 'one',
        coreOAuth2ClientConfig: { userpassword: 'other' },
      }),
    });

    expect(messageOf(outcome.error)).toContain('holds two different secrets');
    expect(tenant.seen()).toEqual([]);
  });

  it('refuses a file of another agent type, without a request', async () => {
    const tenant = pushTenant();

    const [outcome] = await push(tenant, {
      zion: fileOf({ _id: 'zion', _type: { _id: 'WebAgent' } }),
    });

    expect(messageOf(outcome.error)).toContain(
      'The _type of the file is not the agent type OAuth2Client.'
    );
    expect(tenant.seen()).toEqual([]);
  });

  it('holds the secret in no part of the outcome of a write that the tenant refused', async () => {
    const tenant = pagedTenant({
      [PUT('alpha', 'zion')]: {
        status: 400,
        data: { message: 'Invalid attribute specified.' },
      },
    });
    tenant.state.setEnv('ZION_SECRET', SECRET);

    const outcomes = await push(tenant, {
      zion: fileOf(confidential({ userpassword: '${ZION_SECRET}' })),
    });

    // the request was sent with the secret, and the tenant refused it
    expect(JSON.stringify(tenant.requests())).toContain(SECRET);
    expect(outcomes[0].error).toBeDefined();
    expect(everythingOf(outcomes[0].error)).not.toContain(SECRET);
    expect(JSON.stringify(outcomes)).not.toContain(SECRET);
  });
});

describe('an application and another client whose id is the name of the application', () => {
  // the application `portal` owns the client `portal-v2`, and `portal` is a client of its own
  const record = {
    _id: 'portal-record',
    name: 'portal',
    ssoEntities: { oidcId: 'portal-v2' },
  };
  // each has a secret and a private key set of its own
  const keySetOf = (k: string) => JSON.stringify({ keys: [{ kty: 'oct', k }] });
  const holding = (id: string, k: string) =>
    client(id, {}, { signEncOAuth2ClientConfig: { jwkSet: keySetOf(k) } });
  const owned = holding('portal-v2', 'c2FtcGxlLXYy');
  const other = holding('portal', 'c2FtcGxl');
  const pulled = () => {
    const applications = splitApplicationsConfig({
      applications: { alpha: [{ record, client: owned }] },
    }).fileSet.files;
    const clients = splitOAuth2ClientsConfig({
      clients: { alpha: [owned, other] },
    }).fileSet.files;
    return { applications, clients };
  };
  const variablesOf = (
    files: { path: string; content: string }[],
    end: string
  ) => {
    const data = JSON.parse(
      files.find(({ path }) => path.endsWith(end)).content
    );
    return [data.userpassword, data.signEncOAuth2ClientConfig.jwkSet];
  };

  it('have variables each, and the client of the application has the same in both file sets', () => {
    const { applications, clients } = pulled();
    const ofPortalV2 = [
      '${APP_ALPHA_PORTAL_V2_CLIENT_SECRET}',
      '${APP_ALPHA_PORTAL_V2_JWKSET}',
    ];

    expect(variablesOf(applications, '/oauth2-client.json')).toEqual(
      ofPortalV2
    );
    expect(variablesOf(clients, '/portal-v2.json')).toEqual(ofPortalV2);
    expect(variablesOf(clients, '/portal.json')).toEqual([
      '${APP_ALPHA_PORTAL_CLIENT_SECRET}',
      '${APP_ALPHA_PORTAL_JWKSET}',
    ]);
  });

  it('are each pushed with their own secret and key set, by the push of the applications and the push of the clients', async () => {
    const { applications, clients } = pulled();
    const tenant = pushTenant({
      [APPLICATIONS('alpha')]: { data: { result: [], resultCount: 0 } },
      'GET /openidm/config/sync': { data: { _id: 'sync', mappings: [] } },
      'POST *': ({ body }) => ({ data: body as never }),
    });
    tenant.state.setEnv('APP_ALPHA_PORTAL_V2_CLIENT_SECRET', `${SECRET}-v2`);
    tenant.state.setEnv('APP_ALPHA_PORTAL_CLIENT_SECRET', SECRET);
    tenant.state.setEnv('APP_ALPHA_PORTAL_V2_JWKSET', keySetOf('djI'));
    tenant.state.setEnv('APP_ALPHA_PORTAL_JWKSET', keySetOf('djE'));
    const readerFor = (files: { path: string; content: string }[]) =>
      readerOf(
        Object.fromEntries(files.map(({ path, content }) => [path, content]))
      );

    const outcomes = [
      ...(await pushApplicationsConfig({
        reader: readerFor(applications),
        realm: 'alpha',
        state: tenant.state,
      })),
      ...(await pushOAuth2ClientsConfig({
        reader: readerFor(
          clients.filter(({ path }) => path.endsWith('/portal.json'))
        ),
        realm: 'alpha',
        state: tenant.state,
      })),
    ];

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    const sent = Object.fromEntries(
      tenant
        .requests()
        .filter(({ path }) => path.includes('/agents/OAuth2Client/'))
        .map(({ path, body }) => [
          path.split('/').at(-1),
          [
            (body as Record<string, any>).coreOAuth2ClientConfig.userpassword,
            (body as Record<string, any>).signEncOAuth2ClientConfig.jwkSet,
          ],
        ])
    );
    expect(sent).toEqual({
      'portal-v2': [`${SECRET}-v2`, keySetOf('djI')],
      portal: [SECRET, keySetOf('djE')],
    });
  });

  it('have the realm in the name, so that one client id of two realms has two variables', () => {
    const { fileSet } = splitOAuth2ClientsConfig({
      clients: { alpha: [other], bravo: [other] },
    });

    expect(
      fileSet.files.map(
        ({ content }) =>
          JSON.parse(content).signEncOAuth2ClientConfig.jwkSet as string
      )
    ).toEqual(['${APP_ALPHA_PORTAL_JWKSET}', '${APP_BRAVO_PORTAL_JWKSET}']);
  });
});

describe('the push of many files', () => {
  const name = (index: number) => `zion-${String(index).padStart(3, '0')}`;
  const publicFile = (id: string) =>
    fileOf({ _id: id, coreOAuth2ClientConfig: { clientType: 'Public' } });

  it('reads no more than 100 files before it writes them', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 250 }, (_one, index) => [
        PATH(name(index)),
        publicFile(name(index)),
      ])
    );
    const inner = readerOf(files);
    let read = 0;
    const readAtWrite: number[] = [];
    const tenant = pagedTenant({
      'PUT *': ({ body }) => {
        readAtWrite.push(read);
        return { data: body as never };
      },
    });

    const outcomes = await pushOAuth2ClientsConfig({
      reader: {
        listDirectory: (path) => inner.listDirectory(path),
        readFile: (path) => {
          read += 1;
          return inner.readFile(path);
        },
      },
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(outcomes).toHaveLength(250);
    expect([readAtWrite[0], readAtWrite[100], readAtWrite[200]]).toEqual([
      100, 200, 250,
    ]);
  });

  it.each([
    ['the same id', name(0)],
    ['an id that differs only in case', name(0).toUpperCase()],
  ])(
    'writes once when a file of a later batch holds %s',
    async (_words, again) => {
      const tenant = pushTenant();

      const outcomes = await push(tenant, {
        ...Object.fromEntries(
          Array.from({ length: 100 }, (_one, index) => [
            name(index),
            publicFile(name(index)),
          ])
        ),
        'zz-again': publicFile(again),
      });

      const failed = outcomes.filter(({ error }) => error);
      expect(failed.map(({ id }) => id)).toEqual([`alpha/${again}`]);
      expect(messageOf(failed[0].error)).toContain(
        `The file ${PATH('zz-again')} holds an _id that the file ${PATH(name(0))} holds too`
      );
      expect(tenant.requests()).toHaveLength(100);
    }
  );
});

describe('the merge', () => {
  it('reads the files of the clients of each realm, and refuses a file whose variable of a secret is empty', async () => {
    const { state } = pagedTenant({});
    state.setEnv('ZION_SECRET', '');

    const merged = await mergeOAuth2ClientsConfig({
      reader: readerOf({
        [PATH('neo')]: fileOf({ _id: 'neo' }),
        [PATH('zion')]: fileOf(
          confidential({ userpassword: '${ZION_SECRET}' })
        ),
      }),
      state,
    });

    expect(
      merged.alpha.map(({ id, error }) => [id, error !== undefined])
    ).toEqual([
      ['neo', false],
      [PATH('zion'), true],
    ]);
  });
});

describe('a client that uses no secret', () => {
  const VARIABLE = '${APP_ALPHA_ZION_CLIENT_SECRET}';
  const method = (value: unknown) => ({
    advancedOAuth2ClientConfig: {
      tokenEndpointAuthMethod: { inherited: false, value },
    },
  });
  /** A client that authenticates with a key, with the members given in `signEncOAuth2ClientConfig`. */
  const signing = (
    members: Record<string, unknown>,
    authentication = 'private_key_jwt'
  ) =>
    client(
      'zion',
      {},
      {
        ...method(authentication),
        signEncOAuth2ClientConfig: Object.fromEntries(
          Object.entries(members).map(([name, value]) => [
            name,
            { inherited: false, value },
          ])
        ),
      }
    );

  it.each([
    'private_key_jwt',
    'tls_client_auth',
    'self_signed_tls_client_auth',
  ])('has no variable for a secret when it authenticates with %s', (name) => {
    const { data, findings } = split(client('zion', {}, method(name)));

    expect(data).not.toHaveProperty('userpassword');
    expect(data.coreOAuth2ClientConfig).not.toHaveProperty('userpassword');
    expect(findings).toEqual([]);
  });

  it.each([
    'client_secret_basic',
    'client_secret_post',
    'client_secret_jwt',
    // a confidential client with `none` has nothing but its secret to show
    'none',
    '',
    undefined,
  ])(
    'has the variable when its method is %s, which does not rule the secret out',
    (name) => {
      expect(split(client('zion', {}, method(name))).data.userpassword).toBe(
        VARIABLE
      );
    }
  );

  it.each<[string, Record<string, unknown>]>([
    ['signs ID tokens with it', { idTokenSignedResponseAlg: 'HS256' }],
    ['signs the user info with it', { userinfoSignedResponseAlg: 'HS384' }],
    [
      'signs introspection answers with it',
      { tokenIntrospectionSignedResponseAlg: 'HS512' },
    ],
    [
      'signs authorization answers with it',
      { authorizationResponseSigningAlgorithm: 'HS256' },
    ],
    ['signs request objects with it', { requestParameterSignedAlg: 'HS256' }],
    [
      'may only sign its assertion with it',
      { tokenEndpointAuthSigningAlgorithm: 'HS256' },
    ],
    [
      'encrypts ID tokens with it',
      { idTokenEncryptionEnabled: true, idTokenEncryptionAlgorithm: 'dir' },
    ],
    ['encrypts the user info with it', { userinfoEncryptedResponseAlg: 'dir' }],
    [
      'encrypts introspection answers with it',
      { tokenIntrospectionEncryptedResponseAlg: 'A128KW' },
    ],
    [
      'encrypts authorization answers with it',
      { authorizationResponseEncryptionAlgorithm: 'A256KW' },
    ],
    [
      'encrypts request objects with it',
      { requestParameterEncryptedAlg: 'A192GCMKW' },
    ],
    [
      'encrypts ID tokens with it, which a text turns on',
      {
        idTokenEncryptionEnabled: 'true',
        idTokenEncryptionAlgorithm: 'A256KW',
      },
    ],
    ['names a signature in lower case', { idTokenSignedResponseAlg: 'hs256' }],
    [
      'names a signature with blanks around it',
      { userinfoSignedResponseAlg: ' HS256 ' },
    ],
    ['names a signature in a list', { requestParameterSignedAlg: ['HS256'] }],
    [
      'names the algorithm of its assertion in lower case',
      { tokenEndpointAuthSigningAlgorithm: 'hs256' },
    ],
    [
      'names an encryption in another case',
      { userinfoEncryptedResponseAlg: 'DIR' },
    ],
    [
      'names a key wrap in lower case, with blanks around it',
      { requestParameterEncryptedAlg: ' a256kw ' },
    ],
  ])('has the variable when it %s', (_words, members) => {
    expect(split(signing(members)).data.userpassword).toBe(VARIABLE);
  });

  it.each<[string, Record<string, unknown>, string]>([
    [
      'signs and encrypts with keys',
      {
        idTokenSignedResponseAlg: 'RS256',
        userinfoEncryptedResponseAlg: 'RSA-OAEP-256',
        tokenEndpointAuthSigningAlgorithm: 'RS256',
      },
      'private_key_jwt',
    ],
    [
      'does not encrypt its ID tokens',
      { idTokenEncryptionEnabled: false, idTokenEncryptionAlgorithm: 'A256KW' },
      'private_key_jwt',
    ],
    [
      'names an algorithm that its method does not read',
      { tokenEndpointAuthSigningAlgorithm: 'HS256' },
      'tls_client_auth',
    ],
  ])('has none when it %s', (_words, members, authentication) => {
    expect(split(signing(members, authentication)).data).not.toHaveProperty(
      'userpassword'
    );
  });

  it('follows the method and the algorithms that the overrides give', () => {
    const basic = client('zion', {}, method('client_secret_basic'));
    const keyed = client('zion', {}, method('private_key_jwt'));
    const written = (
      object: Record<string, unknown>,
      overrides: Record<string, unknown>
    ) => split(object, overrides).data.userpassword;

    expect(
      written(basic, {
        advancedOAuth2ClientConfig: {
          tokenEndpointAuthMethod: 'private_key_jwt',
        },
      })
    ).toBeUndefined();
    expect(
      written(keyed, {
        advancedOAuth2ClientConfig: {
          tokenEndpointAuthMethod: 'client_secret_post',
        },
      })
    ).toBe(VARIABLE);
    // what a placeholder stands for is not known before the push
    expect(
      written(keyed, {
        advancedOAuth2ClientConfig: { tokenEndpointAuthMethod: '${METHOD}' },
      })
    ).toBe(VARIABLE);
    expect(
      written(keyed, {
        signEncOAuth2ClientConfig: { idTokenSignedResponseAlg: '${ALG}' },
      })
    ).toBe(VARIABLE);
  });

  it('has the variable for a password that it holds all the same, which is not written', () => {
    const { data, text } = split(
      client('zion', { userpassword: SECRET }, method('private_key_jwt'))
    );

    expect(data.userpassword).toBe(VARIABLE);
    expect(text).not.toContain(SECRET);
  });

  const GROUPS = `POST ${amRealm('alpha')}/realm-config/agents/groups?_action=nextdescendents`;
  /** The agent groups of the tenant: one that signs with keys, and one that signs with the secret. */
  const groups: Route = {
    data: {
      result: [
        ['keys', 'RS256'],
        ['hmac', 'HS256'],
      ].map(([_id, alg]) => ({
        _id,
        _type: { _id: 'OAuth2Client' },
        coreOAuth2ClientConfig: { clientType: 'Confidential' },
        advancedOAuth2ClientConfig: {
          tokenEndpointAuthMethod: 'private_key_jwt',
        },
        signEncOAuth2ClientConfig: { userinfoSignedResponseAlg: alg },
      })),
    },
  };
  const inherited = (value: unknown) => ({ inherited: true, value });
  /** A client of a group, with the method of the group. */
  const member = (id: string, agentgroup: string) =>
    client(
      id,
      { agentgroup, clientType: inherited('Confidential') },
      {
        advancedOAuth2ClientConfig: {
          tokenEndpointAuthMethod: inherited('private_key_jwt'),
        },
      }
    );
  const tenantWith = (
    clients: Record<string, unknown>[],
    routes: Record<string, Route> = {}
  ) =>
    pagedTenant({
      [LIST('alpha')]: listPage(clients.map(({ _id }) => _id as string)),
      ...clientRoutes('alpha', ...clients),
      [GROUPS]: groups,
      ...routes,
    });
  const pull = async (tenant: ReturnType<typeof tenantWith>) => {
    const { all, error } = await drain(
      pullOAuth2ClientsConfig({ realm: 'alpha', state: tenant.state })
    );
    expect(error).toBeUndefined();
    const files = Object.fromEntries(
      filesOf(all).map((file) => [
        JSON.parse(file.content)._id as string,
        file.content,
      ])
    );
    return { files, findings: findingsOf(all), pages: all };
  };
  const passwordOf = (files: Record<string, string>, id: string) =>
    JSON.parse(files[id]).userpassword;

  it('is pushed unchanged after a pull, with no variable set, and without a secret', async () => {
    const clients = [
      client('zion', {}, method('private_key_jwt')),
      client('neo', {}, method('tls_client_auth')),
      member('trinity', 'keys'),
      member('morpheus', 'keys'),
    ];
    const source = tenantWith(clients);
    const { files } = await pull(source);

    // the groups are read once, for the first client that needs them
    expect(source.seen().filter((line) => line === GROUPS)).toHaveLength(1);
    const target = pushTenant({ [GROUPS]: groups });
    const outcomes = await push(target, files);

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    const written = target
      .requests()
      .map(({ body }) => body as Record<string, any>)
      .filter((body) => body?.coreOAuth2ClientConfig !== undefined);
    expect(written).toHaveLength(4);
    for (const body of written) {
      expect(body).not.toHaveProperty('userpassword');
      expect(body.coreOAuth2ClientConfig.userpassword).toBeNull();
    }
    expect(target.seen().filter((line) => line.startsWith('GET'))).toEqual([]);
  });

  it('keeps the variable of a client whose group signs with the secret, and the push asks for it', async () => {
    const { files } = await pull(tenantWith([member('zion', 'hmac')]));

    expect(passwordOf(files, 'zion')).toBe(VARIABLE);
    const target = pushTenant({ [GROUPS]: groups });
    const [outcome] = await push(target, files);
    expect(messageOf(outcome.error)).toContain('APP_ALPHA_ZION_CLIENT_SECRET');
    expect(target.seen()).not.toContain(PUT('alpha', 'zion'));
  });

  it('keeps the variable of a client whose group is not among the groups', async () => {
    const { files } = await pull(tenantWith([member('zion', 'another')]));

    expect(passwordOf(files, 'zion')).toBe(VARIABLE);
  });

  it('keeps the variable of a client that states its method and names a group which is not at hand', async () => {
    // what it inherits from the group says HS256, and its file does not state that
    const own = client(
      'zion',
      { agentgroup: 'another' },
      {
        ...method('private_key_jwt'),
        signEncOAuth2ClientConfig: {
          idTokenSignedResponseAlg: inherited('HS256'),
        },
      }
    );

    const { files } = await pull(tenantWith([own]));

    expect(passwordOf(files, 'zion')).toBe(VARIABLE);
  });

  it('keeps the variables of the clients of groups that cannot be read, and says so', async () => {
    const tenant = tenantWith(
      [
        member('trinity', 'keys'),
        client('zion', {}, method('private_key_jwt')),
      ],
      { [GROUPS]: { status: 500, data: { code: 500, message: 'no' } } }
    );

    const { files, findings, pages } = await pull(tenant);

    expect(passwordOf(files, 'trinity')).toBe(
      '${APP_ALPHA_TRINITY_CLIENT_SECRET}'
    );
    expect(passwordOf(files, 'zion')).toBeUndefined();
    expect(findings).toContainEqual({
      kind: 'notice',
      id: 'alpha',
      message:
        'the agent groups of the realm could not be read (HTTP 500), so each confidential client that names one has a variable for a secret',
    });
    expect(completedOf(pages)).toEqual([FOLDER('alpha')]);
  });

  it('reads no agent group for a client that uses its secret to authenticate', async () => {
    const tenant = tenantWith([
      client('zion', { agentgroup: 'keys' }, method('client_secret_basic')),
    ]);

    const { files } = await pull(tenant);

    expect(passwordOf(files, 'zion')).toBe(VARIABLE);
    expect(tenant.seen()).not.toContain(GROUPS);
  });
});

describe('a client whose secret a secret label supplies', () => {
  const LABEL = 'am.applications.oauth2.client.zion.web.secret';
  const VARIABLE = '${APP_ALPHA_ZION_CLIENT_SECRET}';
  const stated = (value: unknown) => ({ inherited: false, value });
  const inherited = (value: unknown) => ({ inherited: true, value });
  /** A confidential client with a Secret Label Identifier, the method and the members of `signEncOAuth2ClientConfig` given. */
  const labelled = ({
    method = 'client_secret_basic',
    identifier = 'zion.web' as unknown,
    signing = {} as Record<string, unknown>,
    id = 'zion',
  } = {}) =>
    client(
      id,
      { secretLabelIdentifier: stated(identifier) },
      {
        advancedOAuth2ClientConfig: {
          tokenEndpointAuthMethod: stated(method),
        },
        signEncOAuth2ClientConfig: Object.fromEntries(
          Object.entries(signing).map(([name, value]) => [name, stated(value)])
        ),
      }
    );

  const STORE = `${amRealm('alpha')}/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV`;
  const MAPPINGS = `GET ${STORE}/mappings?_queryFilter=true`;
  /** The ESV secret store of the realm, which maps the labels given. */
  const store = (...labels: string[]): Record<string, Route> => ({
    [`GET ${STORE}`]: {
      data: {
        _id: 'ESV',
        _type: { _id: 'GoogleSecretManagerSecretStoreProvider' },
      },
    },
    [MAPPINGS]: listAnswer(
      ...labels.map((secretId) => ({ _id: secretId, secretId }))
    ),
  });
  const BROKEN = { status: 500, data: { code: 500, message: 'no' } };
  const UNMAPPED = `no secret store of the realm maps the secret label ${LABEL}: until one does, AM takes the password that the tenant holds for the client, and a new client has none`;

  const pull = async (
    clients: Record<string, unknown>[],
    routes: Record<string, Route> = store(LABEL)
  ) => {
    const tenant = pagedTenant({
      [LIST('alpha')]: listPage(clients.map(({ _id }) => _id as string)),
      ...clientRoutes('alpha', ...clients),
      ...routes,
    });
    const { all, error } = await drain(
      pullOAuth2ClientsConfig({ realm: 'alpha', state: tenant.state })
    );
    expect(error).toBeUndefined();
    const files = Object.fromEntries(
      filesOf(all).map((file) => [
        JSON.parse(file.content)._id as string,
        file.content,
      ])
    );
    return { tenant, files, findings: findingsOf(all) };
  };
  const passwordOf = (files: Record<string, string>, id = 'zion') =>
    JSON.parse(files[id]).userpassword;
  const sentPassword = (tenant: ReturnType<typeof pushTenant>) =>
    (tenant.requests().find(({ method }) => method === 'PUT')?.body as any)
      .coreOAuth2ClientConfig.userpassword;

  it.each(['client_secret_basic', 'client_secret_post'])(
    'has no variable for a secret when it authenticates with %s',
    (method) => {
      const { data, findings } = split(labelled({ method }));

      expect(data).not.toHaveProperty('userpassword');
      expect(data.coreOAuth2ClientConfig.secretLabelIdentifier).toBe(
        'zion.web'
      );
      expect(findings).toEqual([]);
    }
  );

  it.each(['client_secret_jwt', 'none', ''])(
    'keeps the variable when its method is %s, for which the label is not known to supply the secret',
    (method) => {
      expect(split(labelled({ method })).data.userpassword).toBe(VARIABLE);
    }
  );

  it.each<[string, Record<string, unknown>]>([
    ['signs ID tokens with it', { idTokenSignedResponseAlg: 'HS256' }],
    ['signs the user info with it', { userinfoSignedResponseAlg: 'HS256' }],
    [
      'signs introspection answers with it',
      { tokenIntrospectionSignedResponseAlg: 'HS256' },
    ],
    [
      'signs authorization answers with it',
      { authorizationResponseSigningAlgorithm: 'HS256' },
    ],
    ['signs request objects with it', { requestParameterSignedAlg: 'HS256' }],
    [
      'may sign an assertion with it',
      { tokenEndpointAuthSigningAlgorithm: 'HS256' },
    ],
    [
      'encrypts ID tokens with it',
      { idTokenEncryptionEnabled: true, idTokenEncryptionAlgorithm: 'A256KW' },
    ],
    ['encrypts the user info with it', { userinfoEncryptedResponseAlg: 'dir' }],
    [
      'encrypts request objects with it',
      { requestParameterEncryptedAlg: 'A128KW' },
    ],
  ])('keeps the variable when it %s', (_words, signing) => {
    expect(split(labelled({ signing })).data.userpassword).toBe(VARIABLE);
  });

  it.each([
    '',
    '.zion',
    'zion.',
    'zion web',
    'zion-web',
    'zion_web',
    '&{esv.zion.label}',
    '${LABEL}',
  ])(
    'keeps the variable when its identifier is %j, which names no label for certain',
    (identifier) => {
      expect(split(labelled({ identifier })).data.userpassword).toBe(VARIABLE);
    }
  );

  it('is pushed unchanged after a pull, with no variable set, and with a userpassword that is null', async () => {
    const source = await pull([labelled()]);

    expect(passwordOf(source.files)).toBeUndefined();
    expect(source.findings).toEqual([]);
    const target = pushTenant(store(LABEL));
    const [outcome] = await push(target, source.files);

    expect(outcome).toEqual({ id: 'alpha/zion' });
    expect(sentPassword(target)).toBeNull();
  });

  it('is told of by the pull and by the push when no secret store of the realm maps its label', async () => {
    const source = await pull([labelled()], store('am.other.secret'));

    expect(passwordOf(source.files)).toBeUndefined();
    expect(source.findings).toEqual([
      { kind: 'notice', id: 'alpha/zion', message: UNMAPPED },
    ]);
    const target = pushTenant(store());
    const [outcome] = await push(target, source.files);

    expect(outcome).toEqual({ id: 'alpha/zion', notices: [UNMAPPED] });
    expect(sentPassword(target)).toBeNull();
  });

  it('is told of when the secret mappings cannot be read, and is pushed all the same', async () => {
    const broken = { ...store(), [MAPPINGS]: BROKEN };
    const unknown = `the secret mappings of the realm could not be read (HTTP 500), so whether one maps the secret label ${LABEL} of the client is not known`;

    const source = await pull([labelled()], broken);
    expect(source.findings).toEqual([
      { kind: 'notice', id: 'alpha/zion', message: unknown },
    ]);
    const [outcome] = await push(pushTenant(broken), source.files);

    expect(outcome).toEqual({ id: 'alpha/zion', notices: [unknown] });
  });

  it('has the mappings of a realm read once for all its clients, and not at all without one', async () => {
    const two = [labelled(), labelled({ id: 'neo' })];
    const source = await pull(two);
    const target = pushTenant(store(LABEL));
    await push(target, source.files);

    for (const tenant of [source.tenant, target]) {
      expect(tenant.seen().filter((line) => line === MAPPINGS)).toHaveLength(1);
    }
    const without = await pull([client('zion')]);
    expect(without.tenant.seen()).not.toContain(MAPPINGS);
  });

  it('has the mappings of every store of a realm read, besides Cloud', async () => {
    const STORES = `${amRealm('alpha')}/realm-config/secrets/stores`;
    const of = (type: string, id: string) => ({
      _id: id,
      _type: { _id: type },
    });
    const target = pushTenant({
      [`POST ${STORES}?_action=nextdescendents`]: listAnswer(
        of('FileSystemSecretStore', 'files'),
        of('KeyStoreSecretStore', 'keys')
      ),
      [`GET ${STORES}/KeyStoreSecretStore/keys/mappings?_queryFilter=true`]:
        listAnswer({ _id: LABEL, secretId: LABEL }),
    });
    target.state.setDeploymentType('forgeops');

    const [outcome] = await push(target, {
      zion: fileOf({
        _id: 'zion',
        coreOAuth2ClientConfig: {
          clientType: 'Confidential',
          secretLabelIdentifier: 'zion.web',
        },
        advancedOAuth2ClientConfig: {
          tokenEndpointAuthMethod: 'client_secret_basic',
        },
      }),
    });

    expect(outcome).toEqual({ id: 'alpha/zion' });
  });

  it('takes the identifier and the method that its agent group holds', async () => {
    const GROUPS = `POST ${amRealm('alpha')}/realm-config/agents/groups?_action=nextdescendents`;
    const groups: Route = {
      data: {
        result: [
          {
            _id: 'web',
            _type: { _id: 'OAuth2Client' },
            coreOAuth2ClientConfig: {
              clientType: 'Confidential',
              secretLabelIdentifier: 'zion.web',
            },
            advancedOAuth2ClientConfig: {
              tokenEndpointAuthMethod: 'client_secret_post',
            },
          },
        ],
      },
    };
    const member = client(
      'zion',
      {
        agentgroup: 'web',
        clientType: inherited('Confidential'),
        secretLabelIdentifier: inherited('zion.web'),
      },
      {
        advancedOAuth2ClientConfig: {
          tokenEndpointAuthMethod: inherited('client_secret_post'),
        },
      }
    );
    const routes = { ...store(LABEL), [GROUPS]: groups };

    const source = await pull([member], routes);
    expect(passwordOf(source.files)).toBeUndefined();
    const target = pushTenant(routes);
    const [outcome] = await push(target, source.files);

    expect(outcome).toEqual({ id: 'alpha/zion' });
    expect(sentPassword(target)).toBeNull();
  });

  /** The file of a labelled client, with the members given. */
  const file = (more: Record<string, unknown> = {}, signing = {}) => ({
    zion: fileOf({
      _id: 'zion',
      coreOAuth2ClientConfig: {
        clientType: 'Confidential',
        secretLabelIdentifier: 'zion.web',
      },
      advancedOAuth2ClientConfig: {
        tokenEndpointAuthMethod: 'client_secret_basic',
      },
      signEncOAuth2ClientConfig: signing,
      ...more,
    }),
  });

  it('is not written without its label by a server that does not take the attribute', async () => {
    const target = pushTenant({
      ...store(),
      [PUT('alpha', 'zion')]: {
        status: 400,
        data: {
          code: 400,
          message: 'Invalid attribute specified.',
          detail: {
            validAttributes: [
              'clientType',
              'tokenEndpointAuthMethod',
              'userpassword',
            ],
          },
        },
      },
    });

    const [outcome] = await push(target, file());

    expect(messageOf(outcome.error)).toContain(
      'the server does not list secretLabelIdentifier among the attributes that it takes'
    );
    expect(outcome.notices).toBeUndefined();
    expect(target.seen()).toEqual([PUT('alpha', 'zion')]);
  });

  it('still sends the secret of a file that holds its variable, and asks for no mapping', async () => {
    const target = pushTenant(store());
    target.state.setEnv('APP_ALPHA_ZION_CLIENT_SECRET', SECRET);

    const [outcome] = await push(target, file({ userpassword: VARIABLE }));

    expect(outcome).toEqual({ id: 'alpha/zion' });
    expect(sentPassword(target)).toBe(SECRET);
    expect(target.seen()).toEqual([PUT('alpha', 'zion')]);
  });

  it('takes a userpassword that is null as no secret', async () => {
    const target = pushTenant(store(LABEL));

    const [outcome] = await push(target, file({ userpassword: null }));

    expect(outcome).toEqual({ id: 'alpha/zion' });
    expect(sentPassword(target)).toBeNull();
  });

  it('is refused without a secret when it signs with it too, and says that the label does not supply that', async () => {
    const target = pushTenant(store(LABEL));

    const [outcome] = await push(
      target,
      file({}, { idTokenSignedResponseAlg: 'HS256' })
    );

    expect(messageOf(outcome.error)).toContain(
      'the client signs or encrypts with its secret (idTokenSignedResponseAlg), which its secret label does not supply'
    );
    expect(target.seen()).toEqual([]);
  });

  it('is refused without a secret when it authenticates with client_secret_jwt', async () => {
    const target = pushTenant(store(LABEL));

    const [outcome] = await push(
      target,
      file({
        advancedOAuth2ClientConfig: {
          tokenEndpointAuthMethod: 'client_secret_jwt',
        },
      })
    );

    expect(messageOf(outcome.error)).toContain('holds no userpassword');
    expect(target.seen()).not.toContain(PUT('alpha', 'zion'));
  });
});
