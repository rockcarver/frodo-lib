/**
 * Unit tests for what the request path guard does NOT catch in the id of a `delete*` function.
 *
 * Run with:
 *
 *        npm run test:only src/ops/RequestPathGaps
 *
 * The guard reads the path of a request and refuses what leaves its route: a dot segment in any form, a backslash, an escaped
 * slash, a control character, a fragment, and on the routes that have a row in its table (`src/utils/RequestPathGuard.ts`) a
 * path that is deeper than the route is. It does not know which part of a path is the id of a function. So an id that holds a
 * query, a path parameter with no name, a blank at the end, or that is empty, reaches the route of the function that is given it
 * on a route that has no row: a `?` starts a query, an empty id is the collection. A delete by id writes a slash in the id as
 * `%2F` (`encodePathName`), which the guard refuses, so a slash is no gap there; the id of a config entity is a path of names,
 * whose slashes stay as they are. Before the guard, every one of these was refused by the
 * `delete*` function itself, with a check of one name that the guard replaced. The gap is named in the record of the request path
 * guard (the decisions folder of the library), and each row of this file is the place to look when a route gets a row: a row that
 * refuses the value makes the case here fail, and the case is then moved to the table of refused values of the function.
 *
 * Each case calls one function with one such value and shows that ONE request goes out for it, to the path that the value makes
 * (a function that reads first, as `deleteFullService` does, sends its reads as well, each with the same value). Nothing here
 * needs a tenant or a recording: the HTTP layer (`BaseApi`) is replaced by a fake that records every request and refuses the path
 * of a request as the instances of the library do (it calls `assertRequestPath` first).
 */
import { jest } from '@jest/globals';
import { checkRequestPath } from '../utils/RequestPathGuard';

type Call = { method: string; url: string };

const calls: Call[] = [];

function generate() {
  const record =
    (method: string) =>
    async (url: string, body?: unknown): Promise<{ data: unknown }> => {
      // a request whose path leaves its route is refused and recorded nowhere, as the instance of the library does
      assertRequestPath(url);
      calls.push({ method, url });
      if (method === 'PUT') return { data: body };
      if (method === 'DELETE') return { data: { _id: 'deleted' } };
      return { data: { result: [] } };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
}

// the one function that every instance of the library calls before a request: the fake calls it too
const { assertRequestPath } = await import('../api/RequestPathRefusal');

jest.unstable_mockModule('../api/BaseApi', () => ({
  generateAmApi: generate,
  generateAmAuthApi: generate,
  generateOauth2Api: generate,
  generateIdmApi: generate,
  generateIdmSystemApi: generate,
  generateLogKeysApi: generate,
  generateLogApi: generate,
  generateEnvApi: generate,
  generateGovernanceApi: generate,
  generateWSFedApi: generate,
  generateReleaseApi: generate,
}));

const { default: FrodoLib } = await import('../lib/FrodoLib');
const { FrodoError } = await import('./FrodoError');

type Frodo = ReturnType<typeof FrodoLib>;

const HOST = 'https://openam-matrix.example.com/am';
const AM = `${HOST}/json/realms/root/realms/alpha`;
const ENV = 'https://openam-matrix.example.com/environment';
const IDM = 'https://openam-matrix.example.com/openidm';
const IGA = 'https://openam-matrix.example.com/iga';
const frodo = FrodoLib({ host: HOST, deploymentType: 'cloud', realm: 'alpha' });

/** a text that makes the id of a test one that can be looked for in the requests */
const MARK = 'zz-marker';

beforeEach(() => {
  calls.length = 0;
});

/** The ids with a slash, which a delete by id writes as `%2F`, so that the guard refuses them. */
const SLASHES = [`${MARK}/x`, `${MARK}//x`, `/${MARK}`, `${MARK}/`];

/** What the guard does not catch in an id, each with what it makes of the path. */
const GAPS: [string, string][] = [
  ['a slash inside, which adds a segment', `${MARK}/x`],
  ['two slashes, which add an empty segment', `${MARK}//x`],
  ['a slash at the start, which adds an empty segment', `/${MARK}`],
  ['a slash at the end, which is a trailing slash', `${MARK}/`],
  ['a query, which the path ends before', `${MARK}?_action=x`],
  ['a path parameter and no name before it', `;${MARK}`],
  ['the empty text, which is the collection', ''],
];

type Case = {
  /** the function of the facade */
  name: string;
  /** the call, with the value as the id (and good values for everything else) */
  call: (f: Frodo, id: string) => Promise<unknown>;
  /** the requests that the call sends for the value, as `METHOD url`, reads included */
  requests: (id: string) => string[];
  /** the values that this function does not take as a gap, because a row of the table refuses them */
  except?: string[];
};

// `script.deleteScript` and `service.deleteFullService` are not in this list any more: they refuse an id that is not a plain id (one
// name that holds no `;`) before any request, as the other functions of their groups do. Their rows are in
// `DeleteFunctions.oddIds.unit.test.ts`.
const CASES: Case[] = [
  {
    name: 'oauth2oidc.client.deleteOAuth2Client',
    call: (f, id) => f.oauth2oidc.client.deleteOAuth2Client(id),
    requests: (id) => [`DELETE ${AM}/realm-config/agents/OAuth2Client/${id}`],
    except: SLASHES,
  },
  {
    name: 'cloud.secret.deleteSecret',
    call: (f, id) => f.cloud.secret.deleteSecret(id),
    requests: (id) => [`DELETE ${ENV}/secrets/${id}`],
    except: SLASHES,
  },
  {
    name: 'cloud.iga.event.deleteEvent',
    call: (f, id) => f.cloud.iga.event.deleteEvent(id),
    requests: (id) => [`DELETE ${IGA}/governance/event/${id}`],
    except: SLASHES,
  },
  {
    name: 'idm.managed.deleteManagedObject',
    call: (f, id) => f.idm.managed.deleteManagedObject('alpha_user', id),
    requests: (id) => [`DELETE ${IDM}/managed/alpha_user/${id}`],
    except: SLASHES,
  },
  {
    name: 'idm.system.deleteSystemObject',
    call: (f, id) => f.idm.system.deleteSystemObject('OUD', '__ACCOUNT__', id),
    requests: (id) => [`DELETE ${IDM}/system/OUD/__ACCOUNT__/${id}`],
    except: SLASHES,
  },
  {
    // the route `config` has a row: at most two names and no empty name, so only a query is a gap
    name: 'idm.config.deleteConfigEntity',
    call: (f, id) => f.idm.config.deleteConfigEntity(id),
    requests: (id) => [`DELETE ${IDM}/config/${id}`],
    except: [`${MARK}/x`, `${MARK}//x`, `/${MARK}`, `${MARK}/`, `;${MARK}`, ''],
  },
];

describe.each(CASES)('$name', ({ call, requests, except = [] }) => {
  const gaps = GAPS.filter(([, id]) => !except.includes(id));

  test.each(gaps)(
    'is given %s: one request goes out for it',
    async (_why, id) => {
      await call(frodo, id);

      expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual(
        requests(id)
      );
      // the guard read each of these paths and let it through
      for (const { url } of calls) expect(checkRequestPath(url)).toBeNull();
    }
  );
});

describe('a delete by id writes a slash as `%2F`, which the guard refuses', () => {
  const written = CASES.filter(
    ({ name }) => name !== 'idm.config.deleteConfigEntity'
  );

  test.each(written)('$name sends nothing', async ({ call }) => {
    for (const id of SLASHES) {
      const error = await call(frodo, id).then(
        () => undefined,
        (e: unknown) => e
      );
      expect(error).toBeInstanceOf(FrodoError);
    }
    expect(calls).toEqual([]);
  });
});

describe('a service of a realm', () => {
  test('whose id is the id of a federation service of the global configuration is sent: `federation/<name>` is the one id of a service that may hold a slash, in a realm as well', async () => {
    await frodo.service.deleteFullService('federation/common');

    expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `POST ${AM}/realm-config/services/federation/common?_action=nextdescendents`,
      `DELETE ${AM}/realm-config/services/federation/common`,
    ]);
  });
});

describe('where a row says how deep the route is, a slash that is one name too many is refused', () => {
  test.each([
    [
      'a system object whose id holds a slash',
      (f: Frodo) =>
        f.idm.system.deleteSystemObject('OUD', '__ACCOUNT__', `${MARK}/x`),
    ],
    [
      'a configuration entity of three names',
      (f: Frodo) => f.idm.config.deleteConfigEntity(`${MARK}/a/b`),
    ],
    [
      'an email template whose name adds a third name to the entity',
      (f: Frodo) => f.email.template.deleteEmailTemplate(`${MARK}/x`),
    ],
    [
      'a connector whose name adds a third name to the entity',
      (f: Frodo) => f.idm.connector.deleteConnector(`${MARK}/x`),
    ],
  ])('%s', async (_why, run) => {
    const error = await run(frodo).then(
      () => undefined,
      (e: unknown) => e
    );

    expect(error).toBeInstanceOf(FrodoError);
    expect(calls).toEqual([]);
  });
});

describe('an id that is not text is written into the path as text, and the request goes out', () => {
  // a caller that passes no id, or a value of another type, asks for the object that the text names: the guard reads a URL and
  // cannot know that the slot was meant to hold text. The named consequence of removing the check of each function
  test.each([
    [
      'deleteManagedObject(type, undefined)',
      (f: Frodo) =>
        f.idm.managed.deleteManagedObject('alpha_user', undefined as never),
      [`DELETE ${IDM}/managed/alpha_user/undefined`],
    ],
    [
      'deleteConfigEntity(undefined)',
      (f: Frodo) => f.idm.config.deleteConfigEntity(undefined as never),
      [`DELETE ${IDM}/config/undefined`],
    ],
    [
      'deleteConfigEntity({})',
      (f: Frodo) => f.idm.config.deleteConfigEntity({} as never),
      [`DELETE ${IDM}/config/{}`],
    ],
    [
      'deleteConfigEntity(42)',
      (f: Frodo) => f.idm.config.deleteConfigEntity(42 as never),
      [`DELETE ${IDM}/config/42`],
    ],
    [
      'deleteSecret(undefined)',
      (f: Frodo) => f.cloud.secret.deleteSecret(undefined as never),
      [`DELETE ${ENV}/secrets/undefined`],
    ],
  ])('%s', async (_name, run, expected) => {
    await run(frodo);

    expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual(
      expected
    );
    for (const { url } of calls) expect(checkRequestPath(url)).toBeNull();
  });
});

describe('a `?` in an id addresses the object before it', () => {
  // the first `?` starts the query, so `x?y` is the object `x`: the request that deletes `x?y` deletes `x`. The ids that the
  // functions are given by a person or a tenant are checked by the caller that knows that they are ids, not by the guard
  test.each([
    [
      'deleteConfigEntity',
      (f: Frodo) => f.idm.config.deleteConfigEntity(`${MARK}?b=c`),
      `DELETE ${IDM}/config/${MARK}?b=c`,
      `${IDM}/config/${MARK}`,
    ],
    [
      'deleteManagedObject',
      (f: Frodo) =>
        f.idm.managed.deleteManagedObject('alpha_user', `${MARK}?b=c`),
      `DELETE ${IDM}/managed/alpha_user/${MARK}?b=c`,
      `${IDM}/managed/alpha_user/${MARK}`,
    ],
  ])('%s', async (_name, run, sent, addressed) => {
    await run(frodo);

    expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual([sent]);
    // the object that the request addresses is the one before the `?`: what the URL parser reads as the path
    expect(new URL(calls[0].url).origin + new URL(calls[0].url).pathname).toBe(
      addressed
    );
  });
});
