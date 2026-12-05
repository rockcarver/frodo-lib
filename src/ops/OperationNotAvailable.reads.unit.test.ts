/**
 * A read does not hide a refusal: the matrix of answers of the reads that used to answer an empty list or null for the
 * answer "This operation is not available in PingOne Advanced Identity Cloud." (HTTP 403). The rows are the twelve
 * facade reads that threw nothing for it (`readSaml2ProviderStubs`, `getListOfServices`, `getFullServices`,
 * `readAuthenticationSettings`, `readAgents`, `readAgentGroups`, `readAgentTypes`, `readOAuth2Clients`,
 * `readOAuth2TrustedJwtIssuers`, `readOAuth2Provider`, `readSecretStores`, `readSocialIdentityProviders`), the two
 * internal reads that they share (`readSaml2EntityIds`, `readAgentTypeItems`), and `readCirclesOfTrust`, which threw
 * the failure before and now carries the code; `readSecretStores` has a row for each of its two paths. `readAgents` of a
 * realm, which asks the agent types first, has a block of its own below.
 *
 * For every read the same answers are asked of the api layer, which is the only thing that is faked, with real
 * AxiosErrors as the api layer raises them:
 *
 * - 200 with items: the items, and one request,
 * - 200 with an empty page: an empty list (an empty page is believed, whatever `resultCount` says),
 * - 403 with the text of the platform: an error with the code OPERATION_NOT_AVAILABLE, with the answer as its cause (it
 *   was an empty list, or null, before),
 * - every other failure (another 403, 400, 401, 404, 500, with and without the text of the platform in the body, the
 *   network, a credential without a scope): an error without that code, with the failure as its cause; the three
 *   reads that answer an empty list or null for a 404 still do,
 * - 200 that is not a page (or not an object): an error that names what was not an answer (it was an odd value before),
 * - 200 with a page that says that it is cut: an error.
 *
 * Run with:
 *
 *        npm run test:only src/ops/OperationNotAvailable.reads.unit
 *
 * Unit test: no recording and no tenant is needed. All values are made up.
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';
import State from '../shared/State';
import { FrodoError } from './FrodoError';
import { InsufficientScopeError } from './RequiredScopesOps';

const TEXT =
  'This operation is not available in PingOne Advanced Identity Cloud.';

const api = {
  getProviderStubs: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getListOfServices: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getService: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getServiceDescendents: jest.fn(
    async (_args?: unknown): Promise<unknown> => []
  ),
  getAuthenticationSettings: jest.fn(
    async (_args?: unknown): Promise<unknown> => ({})
  ),
  getAgents: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getAgentsByType: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getAgentTypes: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getAgentGroups: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getOAuth2Clients: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getOAuth2TrustedJwtIssuers: jest.fn(
    async (_args?: unknown): Promise<unknown> => ({})
  ),
  getOAuth2Provider: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getSecretStores: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getSecretStore: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
  getSocialIdentityProviders: jest.fn(
    async (_args?: unknown): Promise<unknown> => ({})
  ),
  getCirclesOfTrust: jest.fn(async (_args?: unknown): Promise<unknown> => ({})),
};

const actualSaml2Api = await import('../api/Saml2Api');
const actualServiceApi = await import('../api/ServiceApi');
const actualAuthenticationSettingsApi =
  await import('../api/AuthenticationSettingsApi');
const actualAgentApi = await import('../api/AgentApi');
const actualOAuth2ClientApi = await import('../api/OAuth2ClientApi');
const actualOAuth2TrustedJwtIssuerApi =
  await import('../api/OAuth2TrustedJwtIssuerApi');
const actualOAuth2ProviderApi = await import('../api/OAuth2ProviderApi');
const actualSecretStoreApi = await import('../api/SecretStoreApi');
const actualSocialApi = await import('../api/SocialIdentityProvidersApi');
const actualCirclesApi = await import('../api/CirclesOfTrustApi');

jest.unstable_mockModule('../api/Saml2Api', () => ({
  ...actualSaml2Api,
  getProviderStubs: api.getProviderStubs,
}));
jest.unstable_mockModule('../api/ServiceApi', () => ({
  ...actualServiceApi,
  getListOfServices: api.getListOfServices,
  getService: api.getService,
  getServiceDescendents: api.getServiceDescendents,
}));
jest.unstable_mockModule('../api/AuthenticationSettingsApi', () => ({
  ...actualAuthenticationSettingsApi,
  getAuthenticationSettings: api.getAuthenticationSettings,
}));
jest.unstable_mockModule('../api/AgentApi', () => ({
  ...actualAgentApi,
  getAgents: api.getAgents,
  getAgentsByType: api.getAgentsByType,
  getAgentTypes: api.getAgentTypes,
  getAgentGroups: api.getAgentGroups,
}));
jest.unstable_mockModule('../api/OAuth2ClientApi', () => ({
  ...actualOAuth2ClientApi,
  getOAuth2Clients: api.getOAuth2Clients,
}));
jest.unstable_mockModule('../api/OAuth2TrustedJwtIssuerApi', () => ({
  ...actualOAuth2TrustedJwtIssuerApi,
  getOAuth2TrustedJwtIssuers: api.getOAuth2TrustedJwtIssuers,
}));
jest.unstable_mockModule('../api/OAuth2ProviderApi', () => ({
  ...actualOAuth2ProviderApi,
  getOAuth2Provider: api.getOAuth2Provider,
}));
jest.unstable_mockModule('../api/SecretStoreApi', () => ({
  ...actualSecretStoreApi,
  getSecretStores: api.getSecretStores,
  getSecretStore: api.getSecretStore,
}));
jest.unstable_mockModule('../api/SocialIdentityProvidersApi', () => ({
  ...actualSocialApi,
  getSocialIdentityProviders: api.getSocialIdentityProviders,
}));
jest.unstable_mockModule('../api/CirclesOfTrustApi', () => ({
  ...actualCirclesApi,
  getCirclesOfTrust: api.getCirclesOfTrust,
}));

const { readSaml2EntityIds, readSaml2ProviderStubs } =
  await import('./Saml2Ops');
const { getFullServices, getListOfServices } = await import('./ServiceOps');
const { readAuthenticationSettings } =
  await import('./AuthenticationSettingsOps');
const { readAgentGroups, readAgents, readAgentTypes } =
  await import('./AgentOps');
const { readAgentTypeItems } = await import('./internal/AgentTypeHelpers');
const { readOAuth2Clients } = await import('./OAuth2ClientOps');
const { readOAuth2TrustedJwtIssuers } =
  await import('./OAuth2TrustedJwtIssuerOps');
const { readOAuth2Provider } = await import('./OAuth2ProviderOps');
const { readSecretStores } = await import('./SecretStoreOps');
const { readSocialIdentityProviders } = await import('./IdpOps');
const { readCirclesOfTrust } = await import('./CirclesOfTrustOps');

let hostCounter = 0;
/** A state of its own: the list of the agent types is cached for the life of the process, per host, realm and deployment. */
function makeState(deployment = 'cloud') {
  const state = State({});
  hostCounter += 1;
  state.setHost(`https://am-${hostCounter}.example.com/am`);
  state.setRealm('alpha');
  state.setDeploymentType(deployment);
  return state;
}

const URL = 'https://am.example.com/am/json/realms/root/realms/alpha/things';

/** The answer of the server, as the api layer raises it: an AxiosError that carries the response. */
function answer(status: number, data: object | null): AxiosError {
  const error = new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_REQUEST'
  );
  error.config = { url: URL, method: 'get' } as AxiosError['config'];
  error.response = { status, data } as AxiosError['response'];
  return error;
}

const page = (items: object[], extra: object = {}) => ({
  result: items,
  resultCount: items.length,
  pagedResultsCookie: null,
  totalPagedResultsPolicy: 'NONE',
  totalPagedResults: -1,
  remainingPagedResults: -1,
  ...extra,
});

type Read = {
  /** the name of the read, as the facade calls it */
  name: string;
  shape: 'page' | 'object';
  /** the api function that the read asks */
  api: jest.Mock<(args?: unknown) => Promise<unknown>>;
  /** what the thing is called in the error of an answer that is not a page or not an object */
  things: string;
  /** the message of the error that the read throws */
  message: string;
  /** when the read wraps the failure of another read once more: the message of the error of that read */
  wrapped?: string;
  /** what the read answers for a 404, when it is not an error */
  onNotFound?: unknown;
  deployment?: string;
  /** the answer of the api layer that holds one item, and what the read returns for it */
  item: unknown;
  expected: (item: unknown) => unknown;
  call: (state: ReturnType<typeof makeState>) => Promise<unknown>;
};

const reads: Read[] = [
  {
    name: 'readSaml2ProviderStubs',
    shape: 'page',
    api: api.getProviderStubs,
    things: 'saml2 entity providers',
    message: 'Error reading alpha realm saml2 provider stubs',
    item: { _id: 'c3AxLmV4YW1wbGUuY29t', entityId: 'sp1', location: 'hosted' },
    expected: (item) => [item],
    call: (state) => readSaml2ProviderStubs({ state }),
  },
  {
    name: 'readSaml2EntityIds',
    shape: 'page',
    api: api.getProviderStubs,
    things: 'saml2 entity providers',
    message: 'Error reading alpha realm saml2 entity ids',
    item: { _id: 'c3AxLmV4YW1wbGUuY29t', entityId: 'sp1', location: 'hosted' },
    expected: () => ['sp1'],
    call: (state) => readSaml2EntityIds({ state }),
  },
  {
    name: 'getListOfServices',
    shape: 'page',
    api: api.getListOfServices,
    things: 'services',
    message: 'Error getting list of alpha realm services',
    item: { _id: 'SocialIdentityProviders', _type: { name: 'Social' } },
    expected: (item) => [item],
    call: (state) => getListOfServices({ globalConfig: false, state }),
  },
  {
    name: 'getFullServices',
    shape: 'page',
    api: api.getListOfServices,
    things: 'services',
    message: 'Error getting alpha realm full service configs',
    wrapped: 'Error getting list of alpha realm services',
    item: { _id: 'svc1', _type: { name: 'Social' } },
    // the list names the service, the read of the service and of its descendents give the rest
    expected: () => [
      { _id: 'svc1', _type: { _id: 'svc1', name: 'x' }, nextDescendents: [] },
    ],
    call: (state) => getFullServices({ globalConfig: false, state }),
  },
  {
    name: 'readAuthenticationSettings',
    shape: 'object',
    api: api.getAuthenticationSettings,
    things: 'authentication settings',
    message: 'Error reading alpha realm authentication settings',
    item: { _id: '', core: { orgConfig: 'ldapService' } },
    expected: (item) => item,
    call: (state) => readAuthenticationSettings({ globalConfig: false, state }),
  },
  {
    name: 'readAgents (global)',
    shape: 'page',
    api: api.getAgents,
    things: 'agents',
    message: 'Error reading alpha realm agents',
    onNotFound: [],
    item: { _id: 'agent1', _type: { _id: 'WebAgent' } },
    expected: (item) => [item],
    call: (state) => readAgents({ globalConfig: true, state }),
  },
  {
    name: 'readAgentGroups',
    shape: 'page',
    api: api.getAgentGroups,
    things: 'agent groups',
    message: 'Error reading alpha realm agent groups',
    item: { _id: 'group1' },
    expected: (item) => [item],
    call: (state) => readAgentGroups({ state }),
  },
  {
    name: 'readAgentTypeItems',
    shape: 'page',
    api: api.getAgentTypes,
    things: 'agent types',
    message: 'Error reading alpha realm agent types',
    onNotFound: [],
    item: { _id: 'WebAgent', name: 'Web Agents', collection: true },
    expected: (item) => [item],
    call: (state) => readAgentTypeItems({ refreshCache: true, state }),
  },
  {
    name: 'readAgentTypes',
    shape: 'page',
    api: api.getAgentTypes,
    things: 'agent types',
    message: 'Error reading alpha realm agent types',
    onNotFound: [],
    item: { _id: 'WebAgent', name: 'Web Agents', collection: true },
    expected: () => ['WebAgent'],
    call: (state) => readAgentTypes({ refreshCache: true, state }),
  },
  {
    name: 'readOAuth2Clients',
    shape: 'page',
    api: api.getOAuth2Clients,
    things: 'oauth2 clients',
    message: 'Error reading alpha realm oauth2 clients',
    item: { _id: 'client1' },
    expected: (item) => [item],
    call: (state) => readOAuth2Clients({ state }),
  },
  {
    name: 'readOAuth2TrustedJwtIssuers',
    shape: 'page',
    api: api.getOAuth2TrustedJwtIssuers,
    things: 'trusted issuers',
    message: 'Error reading alpha realm trusted issuers',
    item: { _id: 'issuer1' },
    expected: (item) => [item],
    call: (state) => readOAuth2TrustedJwtIssuers({ state }),
  },
  {
    name: 'readOAuth2Provider',
    shape: 'object',
    api: api.getOAuth2Provider,
    things: 'the oauth2 provider',
    message: 'Error reading oauth2 provider',
    onNotFound: null,
    item: { _id: '', advancedOAuth2Config: {} },
    expected: (item) => item,
    call: (state) => readOAuth2Provider({ state }),
  },
  {
    name: 'readSecretStores (a deployment with a list of stores)',
    shape: 'page',
    api: api.getSecretStores,
    things: 'secret stores',
    message: 'Error reading alpha realm secret stores',
    deployment: 'forgeops',
    item: { _id: 'default-keystore', _type: { _id: 'KeyStoreSecretStore' } },
    expected: (item) => [item],
    call: (state) => readSecretStores({ globalConfig: false, state }),
  },
  {
    name: 'readSecretStores (Cloud: the one store ESV)',
    shape: 'object',
    api: api.getSecretStore,
    things: 'the secret store ESV',
    message: 'Error reading alpha realm secret stores',
    item: {
      _id: 'ESV',
      _type: { _id: 'GoogleSecretManagerSecretStoreProvider' },
    },
    expected: (item) => [item],
    call: (state) => readSecretStores({ globalConfig: false, state }),
  },
  {
    name: 'readSocialIdentityProviders',
    shape: 'page',
    api: api.getSocialIdentityProviders,
    things: 'social identity providers',
    message: 'Error reading alpha realm providers',
    item: { _id: 'google', _type: { _id: 'googleConfig' } },
    expected: (item) => [item],
    call: (state) => readSocialIdentityProviders({ state }),
  },
  {
    name: 'readCirclesOfTrust',
    shape: 'page',
    api: api.getCirclesOfTrust,
    things: 'circles of trust',
    message: 'Error reading alpha realm circles of trust',
    item: { _id: 'cot1', status: 'active', trustedProviders: ['sp1|saml2'] },
    expected: (item) => [item],
    call: (state) => readCirclesOfTrust({ state }),
  },
];

/** What a function of the ops layer answers for a 200: the page or the object that the api layer returned. */
const answerWithItem = (read: Read) =>
  read.shape === 'page' ? page([read.item as object]) : read.item;

async function thrownBy(call: () => Promise<unknown>): Promise<FrodoError> {
  try {
    await call();
  } catch (error) {
    return error as FrodoError;
  }
  throw new Error('expected the call to throw, but it returned');
}

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  api.getService.mockImplementation(async (args: unknown) => ({
    _id: (args as { serviceId: string }).serviceId,
    _type: { _id: (args as { serviceId: string }).serviceId, name: 'x' },
  }));
  api.getServiceDescendents.mockResolvedValue([]);
});

describe.each(reads)('$name', (read) => {
  const stateOf = () => makeState(read.deployment);
  /** the error of the read itself: the thrown error, or the error that it wraps once more */
  const innerOf = (error: FrodoError): FrodoError =>
    read.wrapped ? (error.originalErrors[0] as FrodoError) : error;
  const reject = (error: unknown) => {
    read.api.mockRejectedValue(error);
    // the read of the agent types is asked first by the realm path of readAgents; this matrix asks the global path
  };

  test('1: a 200 with an item answers the item, after one request', async () => {
    const state = stateOf();
    const answered = answerWithItem(read);
    read.api.mockResolvedValue(answered);
    expect(await read.call(state)).toEqual(read.expected(read.item));
    expect(read.api).toHaveBeenCalledTimes(1);
  });

  if (read.shape === 'page') {
    test('2: a 200 with an empty page answers an empty list: the realm holds none', async () => {
      read.api.mockResolvedValue(page([]));
      expect(await read.call(stateOf())).toEqual([]);
    });

    test.each([
      ['a resultCount that says 7', { resultCount: 7 }],
      ['no resultCount', { resultCount: undefined }],
    ])('3: an empty page with %s is believed', async (_name, extra) => {
      read.api.mockResolvedValue(page([], extra));
      expect(await read.call(stateOf())).toEqual([]);
    });
  }

  test('4: a 403 with the text of the platform is an error with the code OPERATION_NOT_AVAILABLE, and the answer is its cause', async () => {
    const cause = answer(403, { code: 403, message: TEXT });
    reject(cause);

    const error = await thrownBy(() => read.call(stateOf()));

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe(read.message);
    expect(error.code).toBe('OPERATION_NOT_AVAILABLE');
    // the error at the top reads like the error of the request, also when it wraps the error of another read
    expect(error.isHttpError).toBe(true);
    expect(error.httpStatus).toBe(403);
    expect(error.httpMessage).toBe(TEXT);
    // the error of the read that asked: the answer is its cause
    const inner = innerOf(error);
    if (read.wrapped) {
      expect(inner.message).toBe(read.wrapped);
      expect(inner.code).toBe('OPERATION_NOT_AVAILABLE');
    }
    expect(inner.isHttpError).toBe(true);
    expect(inner.httpStatus).toBe(403);
    expect(inner.httpMessage).toBe(TEXT);
    expect(inner.originalErrors[0]).toBe(cause);
  });

  test.each([
    ['a 403 with another text', () => answer(403, { message: 'Forbidden' })],
    [
      'a 403 with the text but without the final dot',
      () => answer(403, { message: TEXT.replace(/\.$/, '') }),
    ],
    ['a 403 without a message', () => answer(403, { code: 403 })],
    ['a 403 without a body', () => answer(403, null)],
    ['a 400', () => answer(400, { message: 'Bad Request' })],
    [
      'a 400 with the text of the platform',
      () => answer(400, { message: TEXT }),
    ],
    ['a 401', () => answer(401, { message: 'Unauthorized' })],
    [
      'a 401 with the text of the platform',
      () => answer(401, { message: TEXT }),
    ],
    ['a 500', () => answer(500, { message: 'Server Error' })],
    [
      'a 500 with the text of the platform',
      () => answer(500, { message: TEXT }),
    ],
    ['a 500 without a body', () => answer(500, null)],
    [
      'a network error',
      () => {
        const error = new AxiosError('connect ECONNRESET', 'ECONNRESET');
        error.config = { url: URL, method: 'get' } as AxiosError['config'];
        return error;
      },
    ],
    ['a plain error', () => new Error('boom')],
  ])(
    '5: %s is an error without the code, and the failure is its cause',
    async (_name, makeCause) => {
      const cause = makeCause();
      reject(cause);

      const error = await thrownBy(() => read.call(stateOf()));

      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe(read.message);
      expect(error.code).toBeUndefined();
      expect(innerOf(error).originalErrors[0]).toBe(cause);
    }
  );

  if (read.onNotFound === undefined) {
    test.each([
      ['a 404', () => answer(404, { message: 'Not Found' })],
      [
        'a 404 with the text of the platform',
        () => answer(404, { message: TEXT }),
      ],
    ])('6: %s is an error without the code', async (_name, makeCause) => {
      const cause = makeCause();
      reject(cause);
      const error = await thrownBy(() => read.call(stateOf()));
      expect(error.code).toBeUndefined();
      expect(innerOf(error).originalErrors[0]).toBe(cause);
    });
  } else {
    test.each([
      ['a 404', () => answer(404, { message: 'Not Found' })],
      [
        'a 404 with the text of the platform',
        () => answer(404, { message: TEXT }),
      ],
    ])(
      '6: %s still answers %j (the swallow of a 404 is not changed)',
      async (_name, makeCause) => {
        reject(makeCause());
        expect(await read.call(stateOf())).toEqual(read.onNotFound);
      }
    );
  }

  test('7: a credential that lacks a scope is an error without the code OPERATION_NOT_AVAILABLE; INSUFFICIENT_SCOPE is found in the chain', async () => {
    const cause = new InsufficientScopeError(
      'the credential lacks a scope',
      null,
      'INSUFFICIENT_SCOPE'
    );
    reject(cause);

    const error = await thrownBy(() => read.call(stateOf()));

    expect(error.code).toBeUndefined();
    expect(innerOf(error).originalErrors[0]).toBe(cause);
    expect((innerOf(error).originalErrors[0] as FrodoError).code).toBe(
      'INSUFFICIENT_SCOPE'
    );
  });

  if (read.shape === 'page') {
    test.each([
      ['an empty object', {}],
      ['an empty text', ''],
      ['a login page', '<html><body>Sign in</body></html>'],
      ['a result that is null', { result: null }],
      ['a result that is an object', { result: {} }],
      ['a result that is a text', { result: 'x' }],
      ['a list as the body', [{ _id: 'x' }]],
      ['results in the plural', { results: [] }],
      ['no body', null],
    ])(
      '8: a 200 with %s is not a page: an error that says so, with no http fields',
      async (_name, body) => {
        read.api.mockResolvedValue(body);

        const error = await thrownBy(() => read.call(stateOf()));

        expect(error.message).toBe(read.message);
        expect(error.code).toBeUndefined();
        expect(error.isHttpError).toBe(false);
        expect(error.originalErrors).toHaveLength(1);
        expect(innerOf(error).originalErrors[0].message).toBe(
          `The answer is not a page of ${read.things}`
        );
      }
    );

    test.each([
      ['a paged results cookie', { pagedResultsCookie: 'abc' }],
      ['more results remaining', { remainingPagedResults: 4 }],
    ])(
      '9: a page with %s that holds items is cut: an error, the items are not answered',
      async (_name, extra) => {
        read.api.mockResolvedValue(page([read.item as object], extra));

        const error = await thrownBy(() => read.call(stateOf()));

        expect(error.message).toBe(read.message);
        expect(innerOf(error).originalErrors[0].message).toContain(
          `a page of ${read.things} that was cut`
        );
      }
    );

    test('10: an empty page that says that it is cut is an error as well', async () => {
      read.api.mockResolvedValue(page([], { pagedResultsCookie: 'abc' }));
      const error = await thrownBy(() => read.call(stateOf()));
      expect(innerOf(error).originalErrors[0].message).toContain(
        'that was cut'
      );
    });

    test('11: a page that is complete (no cookie, nothing remaining) is answered', async () => {
      read.api.mockResolvedValue(
        page([read.item as object], {
          pagedResultsCookie: null,
          remainingPagedResults: -1,
        })
      );
      expect(await read.call(stateOf())).toEqual(read.expected(read.item));
    });
  } else {
    test.each([
      ['an empty text', ''],
      ['a login page', '<html><body>Sign in</body></html>'],
      ['a list', []],
      ['a number', 1],
      ['no body', null],
    ])(
      '8: a 200 with %s is not an object: an error that says so, with no http fields',
      async (_name, body) => {
        read.api.mockResolvedValue(body);

        const error = await thrownBy(() => read.call(stateOf()));

        expect(error.message).toBe(read.message);
        expect(error.code).toBeUndefined();
        expect(error.isHttpError).toBe(false);
        expect(innerOf(error).originalErrors[0].message).toBe(
          `The answer is not an object of ${read.things}`
        );
      }
    );
  }
});

describe('what stays as it was', () => {
  test('12: a service account in the root realm of a Cloud tenant that may not list the social identity providers still gets an empty list', async () => {
    const state = makeState('cloud');
    state.setRealm('/');
    state.setUseBearerTokenForAmApis(true);
    // the recorded answer of that case is not JSON; any 403 counts
    api.getSocialIdentityProviders.mockRejectedValue(
      answer(403, { code: 403, message: 'Forbidden' })
    );
    expect(await readSocialIdentityProviders({ state })).toEqual([]);
  });

  test('13: the same 403 for a password session, or in another realm, is an error without the code', async () => {
    const state = makeState('cloud');
    api.getSocialIdentityProviders.mockRejectedValue(
      answer(403, { code: 403, message: 'Forbidden' })
    );
    const error = await thrownBy(() => readSocialIdentityProviders({ state }));
    expect(error.code).toBeUndefined();
  });

  // the clause holds when all four conditions do: a Cloud tenant, a 403, a service account (it sends a bearer token
  // to AM) and the root realm; each of the others, with the other three true, is an error
  test.each([
    [
      'a service account in another realm',
      { deployment: 'cloud', bearer: true, realm: 'alpha', status: 403 },
    ],
    [
      'a password session in the root realm',
      { deployment: 'cloud', bearer: false, realm: '/', status: 403 },
    ],
    [
      'a service account in the root realm of a deployment that is not the Cloud',
      { deployment: 'forgeops', bearer: true, realm: '/', status: 403 },
    ],
    [
      'a service account in the root realm that is answered with a 500',
      { deployment: 'cloud', bearer: true, realm: '/', status: 500 },
    ],
  ])(
    '13b: %s is an error without the code: the clause needs all four conditions',
    async (_name, { deployment, bearer, realm, status }) => {
      const state = makeState(deployment);
      state.setRealm(realm);
      state.setUseBearerTokenForAmApis(bearer);
      const cause = answer(status, { code: status, message: 'Forbidden' });
      api.getSocialIdentityProviders.mockRejectedValue(cause);

      const error = await thrownBy(() =>
        readSocialIdentityProviders({ state })
      );

      expect(error.code).toBeUndefined();
      expect(error.originalErrors[0]).toBe(cause);
    }
  );

  test('13c: the same service account in the root realm of a Cloud tenant gets an empty list for a 403, and only for a 403', async () => {
    const state = makeState('cloud');
    state.setRealm('/');
    state.setUseBearerTokenForAmApis(true);
    api.getSocialIdentityProviders.mockRejectedValue(
      answer(403, { code: 403, message: 'Forbidden' })
    );
    expect(await readSocialIdentityProviders({ state })).toEqual([]);
    api.getSocialIdentityProviders.mockRejectedValue(
      answer(401, { code: 401, message: 'Unauthorized' })
    );
    expect(
      (await thrownBy(() => readSocialIdentityProviders({ state }))).code
    ).toBeUndefined();
  });

  test('14: a 403 with the text of the platform for such a service account is answered by the same first clause: an empty list, as it was', async () => {
    // the first clause of the read of the social providers is the 403 of any text (out of scope here); it answers first
    const state = makeState('cloud');
    state.setRealm('/');
    state.setUseBearerTokenForAmApis(true);
    api.getSocialIdentityProviders.mockRejectedValue(
      answer(403, { code: 403, message: TEXT })
    );
    expect(await readSocialIdentityProviders({ state })).toEqual([]);
  });

  test('14b: readCirclesOfTrust filters the circles to the entity providers after the page is checked, as it did', async () => {
    api.getCirclesOfTrust.mockResolvedValue(
      page([
        { _id: 'cot1', trustedProviders: ['sp1|saml2', 'sp2|saml2'] },
        { _id: 'cot2', trustedProviders: ['sp3|saml2'] },
      ])
    );
    expect(
      (
        await readCirclesOfTrust({
          entityProviders: ['sp2'],
          state: makeState(),
        })
      ).map((cot) => cot._id)
    ).toEqual(['cot1']);
    // a page that says that it is cut is refused before it is filtered
    api.getCirclesOfTrust.mockResolvedValue(
      page([{ _id: 'cot1', trustedProviders: ['sp2|saml2'] }], {
        pagedResultsCookie: 'abc',
      })
    );
    const error = await thrownBy(() =>
      readCirclesOfTrust({ entityProviders: ['sp2'], state: makeState() })
    );
    expect(error.originalErrors[0].message).toContain(
      'a page of circles of trust that was cut'
    );
  });

  test('15: the list of services leaves out the Scripting service, as it did', async () => {
    api.getListOfServices.mockResolvedValue(
      page([
        { _id: 'a', _type: { name: 'Social' } },
        { _id: 'scripting', _type: { name: 'Scripting' } },
      ])
    );
    expect(
      (
        await getListOfServices({ globalConfig: false, state: makeState() })
      ).map((service) => service._id)
    ).toEqual(['a']);
  });

  test('16: the types that the generic agent code does not handle are left out of readAgentTypes, as they were', async () => {
    api.getAgentTypes.mockResolvedValue(
      page([
        { _id: 'WebAgent', name: 'Web', collection: true },
        { _id: 'OAuth2Client', name: 'Clients', collection: true },
        { _id: 'CIMDProfile', name: 'CIMD', collection: true },
      ])
    );
    expect(
      await readAgentTypes({ refreshCache: true, state: makeState() })
    ).toEqual(['WebAgent']);
  });
});

describe('readAgents of a realm (the types, then the agents of each type)', () => {
  const types = () =>
    page([{ _id: 'WebAgent', name: 'Web', collection: true }]);

  test('17: answers the agents of every type', async () => {
    api.getAgentTypes.mockResolvedValue(types());
    api.getAgentsByType.mockResolvedValue(
      page([{ _id: 'b', _type: { _id: 'WebAgent' } }, { _id: 'a' }])
    );
    const agents = await readAgents({
      globalConfig: false,
      state: makeState(),
    });
    expect(agents.map((agent) => agent._id)).toEqual(['a', 'b']);
  });

  test('18: a realm whose list of types is refused is an error with the code, and no agent is asked for', async () => {
    api.getAgentTypes.mockRejectedValue(answer(403, { message: TEXT }));
    const error = await thrownBy(() =>
      readAgents({ globalConfig: false, state: makeState() })
    );
    expect(error.message).toBe('Error reading alpha realm agents');
    expect(error.code).toBe('OPERATION_NOT_AVAILABLE');
    // it wraps the error of the read of the agent types, and reads like the error of the request
    expect(error.originalErrors[0].message).toBe(
      'Error reading alpha realm agent types'
    );
    expect(error.isHttpError).toBe(true);
    expect(error.httpStatus).toBe(403);
    expect(error.httpMessage).toBe(TEXT);
    expect(api.getAgentsByType).not.toHaveBeenCalled();
  });

  test('19: a 404 for the list of types is still an empty list of agents', async () => {
    api.getAgentTypes.mockRejectedValue(answer(404, { message: 'Not Found' }));
    expect(
      await readAgents({ globalConfig: false, state: makeState() })
    ).toEqual([]);
  });

  test('20: the list of agents of one type that answers 403 with the text is an error of that type, without the code of the read', async () => {
    api.getAgentTypes.mockResolvedValue(types());
    const cause = answer(403, { message: TEXT });
    api.getAgentsByType.mockRejectedValue(cause);
    const error = await thrownBy(() =>
      readAgents({ globalConfig: false, state: makeState() })
    );
    expect(error.message).toBe(
      'Error reading alpha realm agents of types: WebAgent'
    );
    expect(error.code).toBeUndefined();
  });

  test.each([
    ['not a page', {}],
    ['a cut page', page([{ _id: 'a' }], { pagedResultsCookie: 'abc' })],
  ])(
    '21: the list of agents of one type that is %s is an error that names the type',
    async (_name, body) => {
      api.getAgentTypes.mockResolvedValue(types());
      api.getAgentsByType.mockResolvedValue(body);
      const error = await thrownBy(() =>
        readAgents({ globalConfig: false, state: makeState() })
      );
      expect(error.message).toBe(
        'Error reading alpha realm agents of types: WebAgent'
      );
      expect(error.originalErrors[0].message).toBe(
        "Error reading alpha realm agents of type 'WebAgent'"
      );
    }
  );

  test('22: a type whose list answers 501 has no agent and is no error, as it did', async () => {
    api.getAgentTypes.mockResolvedValue(types());
    api.getAgentsByType.mockRejectedValue(
      answer(501, { message: 'OAuth 2.0 for Things is not enabled' })
    );
    expect(
      await readAgents({ globalConfig: false, state: makeState() })
    ).toEqual([]);
  });
});
