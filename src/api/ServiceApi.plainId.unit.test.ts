/**
 * Unit tests for the id of a service that a function puts into the path of a request.
 *
 * Run with:
 *
 *        npm run test:only src/api/ServiceApi.plainId
 *
 * The functions that read a service, read its next descendents and delete it or one of its descendents take the id of the service
 * from a list that the tenant gave, or from a caller. The request path guard leaves a `?`, a `;` after a name and a slash inside an
 * id on a route that has no row alone, so each of these functions refuses an id that is not a plain id (one name that holds no `;`,
 * with `federation/<name>` the one id of a service that holds a slash) before it makes a request. A plain id sends the request that
 * it always sent. The type and the id of a next descendent are encoded into one segment each, and stay as they were.
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake that runs the request path guard first, as every instance of the library does,
 * and records the requests that it did not refuse, so the test shows that the refusal is the check of the id and not the guard.
 */
import { jest } from '@jest/globals';

type Call = { method: string; url: string };

const calls: Call[] = [];

function generate() {
  const record = (method: string) => async (url: string) => {
    // the guard that every instance of the library has refuses before anything is recorded
    refusal.assertRequestPath(url);
    calls.push({ method, url });
    if (method === 'POST') return { data: { result: [] } };
    return { data: { _id: 'answer' } };
  };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    delete: record('DELETE'),
  };
}

jest.unstable_mockModule('./BaseApi', () => ({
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

const refusal = await import('./RequestPathRefusal');
const api = await import('./ServiceApi');
const { default: State } = await import('../shared/State');

const HOST = 'https://openam-matrix.example.com/am';
const NOT_PLAIN = 'The service id is not a plain id';
const MARK = 'zz-marker';

function newState() {
  const state = State({});
  state.setHost(HOST);
  state.setDeploymentType('cloud');
  state.setRealm('alpha');
  return state;
}

type Row = {
  name: string;
  call: (serviceId: string, globalConfig: boolean) => Promise<unknown>;
  /** the request that a plain id sends, for the realm and for the global configuration */
  url: (id: string, globalConfig: boolean) => string;
  method: string;
};

const SERVICES = (globalConfig: boolean) =>
  globalConfig
    ? `${HOST}/json/global-config/services`
    : `${HOST}/json/realms/root/realms/alpha/realm-config/services`;

const ROWS: Row[] = [
  {
    name: 'getService',
    call: (serviceId, globalConfig) =>
      api.getService({ serviceId, globalConfig, state: newState() }),
    url: (id, g) => `${SERVICES(g)}/${id}`,
    method: 'GET',
  },
  {
    name: 'getServiceDescendents',
    call: (serviceId, globalConfig) =>
      api.getServiceDescendents({ serviceId, globalConfig, state: newState() }),
    url: (id, g) => `${SERVICES(g)}/${id}?_action=nextdescendents`,
    method: 'POST',
  },
  {
    name: 'deleteService',
    call: (serviceId, globalConfig) =>
      api.deleteService({ serviceId, globalConfig, state: newState() }),
    url: (id, g) => `${SERVICES(g)}/${id}`,
    method: 'DELETE',
  },
  {
    name: 'deleteServiceNextDescendent',
    call: (serviceId, globalConfig) =>
      api.deleteServiceNextDescendent({
        serviceId,
        serviceType: 'a-type',
        serviceNextDescendentId: 'an-id',
        globalConfig,
        state: newState(),
      }),
    url: (id, g) => `${SERVICES(g)}/${id}/a-type/an-id`,
    method: 'DELETE',
  },
];

/** ids that a list could hold, that the guard leaves alone or refuses for another reason, and that are not plain ids */
const ODD_IDS: [string, string][] = [
  ['a?b', 'a question mark: the query would start there'],
  ['a;b', 'a path parameter after a name'],
  ['a;', 'an empty path parameter'],
  [';x', 'a path parameter and no name'],
  [` ${MARK}`, 'a blank at the start'],
  [`${MARK} `, 'a blank at the end'],
  ['a/b', 'a slash inside the id'],
  ['a/', 'a slash at the end'],
  ['/a', 'a slash at the start'],
  ['a//b', 'two slashes'],
  ['federation/a/b', 'two slashes after the federation prefix'],
  ['federation/', 'nothing after the federation prefix'],
  ['federation/a;b', 'a path parameter after the federation prefix'],
  ['federation/a?b', 'a question mark after the federation prefix'],
  ['federation/ a', 'a blank after the federation prefix'],
  ['federation/..', 'the parent folder after the federation prefix'],
  ['federations/a', 'a prefix that is not the federation prefix'],
  [
    'federation?x',
    'the word federation and a question mark: no slash, so no prefix',
  ],
  [
    'federation;x',
    'the word federation and a path parameter: no slash, so no prefix',
  ],
  [
    'federation ',
    'the word federation and a blank at the end: no slash, so no prefix',
  ],
  [
    'federation#x',
    'the word federation and a fragment: no slash, so no prefix',
  ],
  [
    'federation%2fx',
    'the word federation and an escaped slash: no slash, so no prefix',
  ],
  [
    'federation\\x',
    'the word federation and a backslash: no slash, so no prefix',
  ],
  ['Federation/a', 'a prefix that differs in case'],
  ['..', 'the parent folder'],
  ['.', 'the current folder'],
  ['a#b', 'a fragment'],
  ['', 'empty'],
  ['%3f', 'an escape of a question mark: it is not decoded and then accepted'],
  ['a%3bb', 'an escape of a semicolon'],
  ['a\u0000b', 'a null character'],
  ['a\\b', 'a backslash'],
];

const PLAIN_IDS = [
  'SocialIdentityProviders',
  'My Service',
  'a:b',
  'baseurl',
  'é€😀',
  'a'.repeat(2000),
  'federation/common',
  'federation/saml2soapbinding',
  'federation/My Name',
  // the word alone, and words that start with it, hold no slash: they are ids of their own and not a prefix of anything
  'federation',
  'federationx',
  'federation-common',
];

beforeEach(() => {
  calls.length = 0;
});

describe.each(ROWS)('$name', (row) => {
  test.each(ODD_IDS)(
    'refuses the service id %j (%s) in the realm and in the global configuration, and sends no request',
    async (id) => {
      for (const globalConfig of [false, true]) {
        const error = await row.call(id, globalConfig).then(
          () => undefined,
          (e: unknown) => e as Error
        );
        expect(error).toBeInstanceOf(Error);
        expect(error.message).toContain(NOT_PLAIN);
        // the message holds the words of the rule and never the id (`.` and `..` are in those words)
        if (id.length > 2) expect(error.message).not.toContain(id);
      }
      expect(calls).toEqual([]);
    }
  );

  test.each(PLAIN_IDS)(
    'sends the same request for the plain service id %j as it did',
    async (id) => {
      for (const globalConfig of [false, true]) {
        calls.length = 0;
        await row.call(id, globalConfig);
        expect(calls).toEqual([
          { method: row.method, url: row.url(id, globalConfig) },
        ]);
      }
    }
  );

  test('refuses a value that is not text, and never turns it into text', async () => {
    const asText = jest.fn(() => 'a-service');
    const values: unknown[] = [
      undefined,
      null,
      7,
      true,
      ['a-service'],
      { toString: asText },
      // eslint-disable-next-line no-new-wrappers
      new String('a-service'),
      Symbol('a-service'),
    ];
    for (const value of values) {
      await expect(row.call(value as string, false)).rejects.toThrow(NOT_PLAIN);
    }
    expect(asText).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});

describe('the type and the id of a next descendent', () => {
  test('are written as one encoded segment each, as they were: a `;` and a `?` are encoded, not refused', async () => {
    await api.deleteServiceNextDescendent({
      serviceId: 'SocialIdentityProviders',
      serviceType: 'oidc;Config',
      serviceNextDescendentId: 'a?b;c',
      globalConfig: false,
      state: newState(),
    });

    expect(calls).toEqual([
      {
        method: 'DELETE',
        url: `${SERVICES(false)}/SocialIdentityProviders/oidc%3BConfig/a%3Fb%3Bc`,
      },
    ]);
  });
});

describe('the functions that write a service', () => {
  test('are not changed: the id that they write comes from a file or a caller, and the file sets have their own rule for it', async () => {
    // the rule of a plain id is for the ids that a list gave, so a write still sends what it was given
    await api.putService({
      serviceId: 'a;b',
      serviceData: { _id: 'a;b' },
      globalConfig: false,
      state: newState(),
    });

    expect(calls).toEqual([{ method: 'PUT', url: `${SERVICES(false)}/a;b` }]);
  });
});
