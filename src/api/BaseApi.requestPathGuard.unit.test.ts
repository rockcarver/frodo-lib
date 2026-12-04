/**
 * Run tests
 *
 *        npm run test:only BaseApi.requestPathGuard.unit
 *
 * The request path guard is wired into every instance that the library makes: a request whose path leaves its route is refused
 * before it reaches the adapter, by every generator and for every method; it is refused before the credential is resolved (a
 * stale token causes no refresh, no escalation); the error is a `FrodoError` with the code `REQUEST_PATH_REFUSED`, holds no
 * value and no request configuration, and is never retried; the request that is sent again after a rejected credential goes
 * through the guard as well. The rules themselves are in `src/utils/RequestPathGuard.unit.test.ts`.
 * No network, no recordings: a stub adapter takes the request after all interceptors ran.
 */
import fs from 'fs';
import path from 'path';
import type { AxiosError, AxiosInstance } from 'axios';
import { FrodoError } from '../ops/FrodoError';
import StateImpl, { State } from '../shared/State';
import { stubAdapter } from '../test/utils/StubAdapter';
import {
  generateAmApi,
  generateAmAuthApi,
  generateEnvApi,
  generateGovernanceApi,
  generateIdmApi,
  generateIdmSystemApi,
  generateLogApi,
  generateLogKeysApi,
  generateOauth2Api,
  generateReleaseApi,
  generateWSFedApi,
} from './BaseApi';
import * as BaseApi from './BaseApi';
import {
  assertRequestPath,
  RequestPathRefusedError,
} from './RequestPathRefusal';

const BASE_URL = 'http://guard.example.test';
const MARK = 'zz-marker';
const PAST = () => Date.now() - 60 * 60 * 1000;
const FUTURE = () => Date.now() + 60 * 60 * 1000;

type Variant = {
  name: string;
  generator: string;
  make: (state: State, adapter: unknown, baseURL?: string) => AxiosInstance;
  /** a credential that is stale, so that a request that is sent resolves it by a refresh */
  stale?: (state: State) => void;
};

const override = (adapter: unknown, baseURL?: string) =>
  ({ adapter, ...(baseURL && { baseURL }) }) as never;

const staleBearer = (state: State) => {
  state.setUseBearerTokenForAmApis(true);
  state.setBearerTokenMeta({
    access_token: 'MARKER-A-0001',
    token_type: 'Bearer',
    expires: PAST(),
    scope: 'fr:am:* fr:idm:* fr:idc:* fr:iga:*',
  } as never);
};
const staleCookie = (state: State) => {
  state.setCookieName('iPlanetDirectoryPro');
  state.setUserSessionTokenMeta({
    tokenId: 'MARKER-B-0001',
    realm: '/',
    successUrl: '/',
    expires: PAST(),
  });
};
const stalePingFederate = (state: State) => {
  state.setPfBearerTokenMeta({
    access_token: 'MARKER-E-0001',
    token_type: 'Bearer',
    expires: PAST(),
    scope: 'fr:pingfederate:*',
  } as never);
};

const VARIANTS: Variant[] = [
  {
    name: 'generateAmApi',
    generator: 'generateAmApi',
    make: (state, adapter, baseURL) =>
      generateAmApi({
        resource: {},
        requiredScopes: [],
        state,
        requestOverride: override(adapter, baseURL),
      }),
    stale: staleCookie,
  },
  {
    name: 'generateAmApi, no credential',
    generator: 'generateAmApi',
    make: (state, adapter, baseURL) =>
      generateAmApi({
        resource: {},
        requiredScopes: [],
        anonymous: true,
        state,
        requestOverride: override(adapter, baseURL),
      }),
  },
  {
    name: 'generateAmAuthApi',
    generator: 'generateAmAuthApi',
    make: (state, adapter, baseURL) =>
      generateAmAuthApi({
        resource: {},
        state,
        requestOverride: override(adapter, baseURL),
      }),
  },
  {
    name: 'generateOauth2Api',
    generator: 'generateOauth2Api',
    make: (state, adapter, baseURL) =>
      generateOauth2Api({
        resource: {},
        state,
        requestOverride: override(adapter, baseURL),
      }),
  },
  {
    name: 'generateIdmApi',
    generator: 'generateIdmApi',
    make: (state, adapter, baseURL) =>
      generateIdmApi({
        requiredScopes: [],
        state,
        requestOverride: override(adapter, baseURL),
      }),
    stale: staleBearer,
  },
  {
    name: 'generateIdmSystemApi',
    generator: 'generateIdmSystemApi',
    make: (state, adapter, baseURL) =>
      generateIdmSystemApi({
        requiredScopes: [],
        state,
        requestOverride: override(adapter, baseURL),
      }),
    stale: staleBearer,
  },
  {
    name: 'generateEnvApi',
    generator: 'generateEnvApi',
    make: (state, adapter, baseURL) =>
      generateEnvApi({
        resource: {},
        requiredScopes: [],
        state,
        requestOverride: override(adapter, baseURL),
      }),
    stale: staleBearer,
  },
  {
    name: 'generateGovernanceApi',
    generator: 'generateGovernanceApi',
    make: (state, adapter, baseURL) =>
      generateGovernanceApi({
        resource: {},
        requiredScopes: [],
        state,
        requestOverride: override(adapter, baseURL),
      }),
    stale: staleBearer,
  },
  {
    name: 'generateWSFedApi',
    generator: 'generateWSFedApi',
    make: (state, adapter, baseURL) =>
      generateWSFedApi({
        requiredScopes: [],
        state,
        requestOverride: override(adapter, baseURL),
      }),
    stale: stalePingFederate,
  },
  {
    name: 'generateLogApi',
    generator: 'generateLogApi',
    make: (state, adapter, baseURL) =>
      generateLogApi({ state, requestOverride: override(adapter, baseURL) }),
  },
  {
    name: 'generateLogKeysApi',
    generator: 'generateLogKeysApi',
    make: (state, adapter, baseURL) =>
      generateLogKeysApi({
        state,
        requestOverride: override(adapter, baseURL),
      }),
  },
  {
    name: 'generateReleaseApi',
    generator: 'generateReleaseApi',
    make: (state, adapter, baseURL) =>
      generateReleaseApi({
        baseUrl: baseURL ?? BASE_URL,
        state,
        requestOverride: { adapter } as never,
      }),
  },
];

type Method = 'get' | 'delete' | 'post' | 'put' | 'patch';
const METHODS: Method[] = ['get', 'delete', 'post', 'put', 'patch'];

function send(instance: AxiosInstance, method: Method, url: string) {
  return method === 'get' || method === 'delete'
    ? instance[method](url)
    : instance[method](url, { a: 1 });
}

/** URLs that the guard refuses, with the rule. The marker makes a value that a message must not hold. */
const HOSTILE: [string, string, string][] = [
  [
    'a path to another object',
    '/openidm/recon/../managed/svcacct/x',
    'dot-segment',
  ],
  [
    'an escaped parent folder',
    '/am/json/realms/root/scripts/%2e%2e/x',
    'dot-segment',
  ],
  [
    'the parent folder with a parameter',
    '/am/json/realms/root/scripts/..;x',
    'dot-segment',
  ],
  [
    'an escaped slash',
    `/am/json/realms/root/scripts/${MARK}%2fx`,
    'encoded-slash',
  ],
  ['a backslash', `/am/json/realms/root/scripts/..\\${MARK}`, 'backslash'],
  [
    'a control character',
    `/am/json/realms/root/scripts/${MARK}%00`,
    'control-character',
  ],
  ['a fragment', `/am/json/realms/root/scripts/${MARK}#x`, 'fragment'],
  [
    'a configuration entity of three names',
    `/openidm/config/${MARK}/b/c`,
    'route-depth',
  ],
  [
    'a configuration entity with an empty name',
    `/openidm/config//${MARK}`,
    'route-empty-name',
  ],
  [
    'a blank at the end of the URL',
    `/am/json/realms/root/scripts/${MARK} `,
    'url-edge-blank',
  ],
];

/** The URLs of every request of a good flow: they must go through. */
const GOOD: string[] = [
  '/openidm/config/ui/themerealm',
  '/openidm/config?_queryFilter=true',
  '/am/json/realms/root/realms/alpha/realm-config/scripts?_queryFilter=true',
  '/am/json/realms/root/realms/alpha/realm-config/agents/CIMDProfile/https%3A%2F%2Fx.example.com%2Fa',
  '/openidm/managed/alpha_user/03f4f90e-d1fa-433d-bc67-6349a8a6ca77/',
  '/am/json/realms/root/realms/alpha/realm-config/scripts/Google%20Test',
];

describe('every generator guards its instance', () => {
  test.each(
    VARIANTS.flatMap((variant) =>
      HOSTILE.flatMap(([why, pathText, rule]) =>
        METHODS.map((method) => ({ variant, why, pathText, rule, method }))
      )
    )
  )(
    '$variant.name, $method: $why is refused, nothing reaches the adapter',
    async ({ variant, pathText, rule, method }) => {
      const { adapter, requests } = stubAdapter([{ status: 200 }]);
      const instance = variant.make(StateImpl({}), adapter);
      const error = await send(instance, method, `${BASE_URL}${pathText}`).then(
        () => {
          throw new Error('the request was meant to be refused');
        },
        (caught: unknown) => caught as RequestPathRefusedError
      );
      expect(requests).toHaveLength(0);
      expect(error).toBeInstanceOf(RequestPathRefusedError);
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.code).toBe('REQUEST_PATH_REFUSED');
      expect(error.rule).toBe(rule);
    }
  );

  test.each(
    VARIANTS.flatMap((variant) =>
      GOOD.flatMap((pathText) =>
        METHODS.map((method) => ({ variant, pathText, method }))
      )
    )
  )(
    '$variant.name, $method: $pathText goes through',
    async ({ variant, pathText, method }) => {
      const { adapter, requests } = stubAdapter([{ status: 200 }]);
      const instance = variant.make(StateImpl({}), adapter);
      await send(instance, method, `${BASE_URL}${pathText}`);
      expect(requests).toHaveLength(1);
    }
  );

  test.each(
    VARIANTS.flatMap((variant) =>
      HOSTILE.slice(0, 4).map(([why, pathText, rule]) => ({
        variant,
        why,
        pathText,
        rule,
      }))
    )
  )(
    '$variant.name: $why is refused when the URL is relative to the baseURL of the instance',
    async ({ variant, pathText, rule }) => {
      const { adapter, requests } = stubAdapter([{ status: 200 }]);
      const instance = variant.make(StateImpl({}), adapter, BASE_URL);
      const error = (await instance.get(pathText).then(
        () => undefined,
        (caught: unknown) => caught
      )) as RequestPathRefusedError | undefined;
      expect(requests).toHaveLength(0);
      expect(error?.rule).toBe(rule);
    }
  );

  test('a query that holds the forms is not read, and params only add a query', async () => {
    const { adapter, requests } = stubAdapter([{ status: 200 }]);
    const instance = generateIdmApi({
      requiredScopes: [],
      state: StateImpl({}),
      requestOverride: override(adapter),
    });
    await instance.get(
      `${BASE_URL}/openidm/managed/alpha_user?_queryFilter=a%2fb..\\x`,
      {
        params: { x: '../..', y: '%2e%2e' },
      }
    );
    expect(requests).toHaveLength(1);
  });
});

describe('the error', () => {
  async function refused(): Promise<RequestPathRefusedError> {
    const { adapter } = stubAdapter([{ status: 200 }]);
    const instance = generateIdmApi({
      requiredScopes: [],
      state: StateImpl({}),
      requestOverride: override(adapter),
    });
    return instance.get(`${BASE_URL}/openidm/recon/..%2f..${MARK}`).then(
      () => {
        throw new Error('the request was meant to be refused');
      },
      (caught: unknown) => caught as RequestPathRefusedError
    );
  }

  test('is a FrodoError with the code, a rule and a fixed text that holds no value', async () => {
    const error = await refused();
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.name).toBe('RequestPathRefusedError');
    expect(error.code).toBe('REQUEST_PATH_REFUSED');
    expect(error.rule).toBe('dot-segment');
    expect(error.message).toMatch(/^The request was not sent: /);
    for (const text of [
      error.message,
      error.getCombinedMessage(),
      String(error),
      JSON.stringify(error),
      JSON.stringify(error.toJSON()),
    ]) {
      expect(text).not.toContain(MARK);
      expect(text).not.toContain('guard.example.test');
      expect(text).not.toContain('/openidm');
    }
  });

  test('has no request configuration, so a retry never sends it again', async () => {
    const error = await refused();
    expect((error as unknown as AxiosError).config).toBeUndefined();
    expect((error as unknown as AxiosError).request).toBeUndefined();
    expect((error as unknown as AxiosError).response).toBeUndefined();
  });

  test('a wrapper keeps the code in the chain, and the first line of the message is the wrapper', async () => {
    const error = await refused();
    const wrapper = new FrodoError('Error reading thing x', error);
    expect(wrapper.getCombinedMessage()).toContain('Error reading thing x');
    expect(wrapper.getCombinedMessage()).toContain('The request was not sent');
    expect(wrapper.originalErrors[0]).toBe(error);
  });

  test('assertRequestPath is the function that the instances call, and a test that fakes the HTTP layer can call it', () => {
    expect(() => assertRequestPath(`${BASE_URL}/a/b`)).not.toThrow();
    expect(() => assertRequestPath(`${BASE_URL}/a/../b`)).toThrow(
      RequestPathRefusedError
    );
    expect(() => assertRequestPath(undefined)).not.toThrow();
  });

  test('a rule of a row names the row', () => {
    try {
      assertRequestPath(`${BASE_URL}/openidm/config/a/b/c`);
      throw new Error('not refused');
    } catch (error) {
      expect((error as RequestPathRefusedError).rule).toBe('route-depth');
      expect((error as RequestPathRefusedError).row).toBe('idm-config');
      expect((error as RequestPathRefusedError).message).toContain(
        'configuration entity'
      );
    }
  });
});

describe('the guard runs before the credential is resolved', () => {
  test.each(VARIANTS.filter((variant) => variant.stale))(
    '$name: a refused request causes no refresh and no escalation, a good one refreshes',
    async (variant) => {
      const state = StateImpl({});
      variant.stale!(state);
      let refreshed = 0;
      let escalated = 0;
      state.setTokenRefreshHandler(async () => {
        refreshed++;
        // the refresh makes the credential fresh, as a login does
        state.setBearerTokenMeta({
          access_token: 'MARKER-A-0002',
          token_type: 'Bearer',
          expires: FUTURE(),
          scope: 'fr:am:* fr:idm:* fr:idc:* fr:iga:*',
        } as never);
        state.setPfBearerTokenMeta({
          access_token: 'MARKER-E-0002',
          token_type: 'Bearer',
          expires: FUTURE(),
          scope: 'fr:pingfederate:*',
        } as never);
        state.setUserSessionTokenMeta({
          tokenId: 'MARKER-B-0002',
          realm: '/',
          successUrl: '/',
          expires: FUTURE(),
        });
        state.setCookieValue?.('MARKER-B-0002');
      });
      state.setPrivilegeEscalationHandler(async () => {
        escalated++;
        return false;
      });
      const { adapter, requests } = stubAdapter([{ status: 200 }]);
      const instance = variant.make(state, adapter);
      await expect(
        instance.get(`${BASE_URL}/openidm/managed/alpha_user/../svcacct/x`)
      ).rejects.toBeInstanceOf(RequestPathRefusedError);
      expect(refreshed).toBe(0);
      expect(escalated).toBe(0);
      expect(requests).toHaveLength(0);
      // the same instance with a good request does what it did before: the stale credential is refreshed
      await instance.get(`${BASE_URL}/openidm/managed/alpha_user/x`);
      expect(refreshed).toBe(1);
      expect(requests).toHaveLength(1);
    }
  );

  test('a credential that cannot be refreshed does not mask the refusal', async () => {
    const state = StateImpl({});
    staleBearer(state);
    const { adapter, requests } = stubAdapter([{ status: 200 }]);
    const instance = generateIdmApi({
      requiredScopes: [],
      state,
      requestOverride: override(adapter),
    });
    // no refresh handler: a good request fails on the credential, a refused one on the path
    await expect(
      instance.get(`${BASE_URL}/openidm/managed/alpha_user/x`)
    ).rejects.not.toBeInstanceOf(RequestPathRefusedError);
    await expect(
      instance.get(`${BASE_URL}/openidm/managed/alpha_user/..`)
    ).rejects.toBeInstanceOf(RequestPathRefusedError);
    expect(requests).toHaveLength(0);
  });

  test('a provider of the credential is not asked for a request that is refused', async () => {
    const state = StateImpl({});
    let asked = 0;
    state.setAmCredentialProvider(async () => {
      asked++;
      return { header: 'Authorization', value: 'Bearer MARKER-F-0001' };
    });
    const { adapter, requests } = stubAdapter([{ status: 200 }]);
    const instance = generateAmApi({
      resource: {},
      requiredScopes: [],
      state,
      requestOverride: override(adapter),
    });
    await expect(
      instance.get(`${BASE_URL}/am/json/realms/root/scripts/%2e%2e`)
    ).rejects.toBeInstanceOf(RequestPathRefusedError);
    expect(asked).toBe(0);
    expect(requests).toHaveLength(0);
    await instance.get(`${BASE_URL}/am/json/realms/root/scripts/x`);
    expect(asked).toBe(1);
  });
});

describe('a refusal is not retried, and a replay is guarded', () => {
  test('three retries are configured and the adapter is never called', async () => {
    const state = StateImpl({});
    state.setAxiosRetryConfig({
      retries: 3,
      retryDelay: () => 0,
      retryCondition: () => true,
    });
    const { adapter, requests } = stubAdapter([
      { status: 503 },
      { status: 503 },
      { status: 503 },
      { status: 503 },
    ]);
    const instance = generateIdmApi({
      requiredScopes: [],
      state,
      requestOverride: override(adapter),
    });
    await expect(
      instance.get(`${BASE_URL}/openidm/recon/..`)
    ).rejects.toBeInstanceOf(RequestPathRefusedError);
    expect(requests).toHaveLength(0);
    // control: the same instance retries a request that is sent and fails
    await expect(
      instance.get(`${BASE_URL}/openidm/recon/x`)
    ).rejects.toBeDefined();
    expect(requests.length).toBe(4);
  });

  test('a request that is sent again with a renewed credential goes through the guard again', async () => {
    const state = StateImpl({});
    staleBearer(state);
    state.setBearerTokenMeta({
      access_token: 'MARKER-A-0001',
      token_type: 'Bearer',
      expires: FUTURE(),
      scope: 'fr:idm:*',
    } as never);
    state.setRejectedCredentialHandler(async () => true);
    state.setTokenRefreshHandler(async () => {
      state.setBearerTokenMeta({
        access_token: 'MARKER-A-0002',
        token_type: 'Bearer',
        expires: FUTURE(),
        scope: 'fr:idm:*',
      } as never);
    });
    const { adapter, requests } = stubAdapter([
      { status: 401 },
      { status: 200 },
    ]);
    const instance = generateIdmApi({
      requiredScopes: [],
      state,
      requestOverride: override(adapter),
    });
    await instance.get(`${BASE_URL}/openidm/managed/alpha_user/x`);
    expect(requests).toHaveLength(2);
  });
});

describe('the registration in the source', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'src', 'api', 'BaseApi.ts'),
    'utf8'
  );

  /** the text of an exported generator, from its declaration to the closing brace at the start of a line */
  function generatorText(name: string): string {
    const start = source.indexOf(`export function ${name}(`);
    expect(start).toBeGreaterThan(-1);
    const end = source.indexOf('\n}\n', start);
    return source.slice(start, end + 3);
  }

  const generators = Object.keys(BaseApi)
    .filter((name) => /^generate.*Api$/.test(name))
    .sort();

  test('every generator is tested here', () => {
    expect(generators).toHaveLength(11);
    expect(
      [...new Set(VARIANTS.map((variant) => variant.generator))].sort()
    ).toEqual(generators);
  });

  test.each(generators)(
    '%s registers the guard as the last statement before it returns the instance',
    (name) => {
      const text = generatorText(name);
      // the last request interceptor runs first: nothing is registered, and nothing happens, after the guard
      expect(
        text.endsWith(
          '  attachRequestPathGuard(request);\n\n  return request;\n}\n'
        )
      ).toBe(true);
      expect(text.split('attachRequestPathGuard(request)')).toHaveLength(2);
      // and it is registered on the instance that createAxiosInstance made
      expect(text).toContain(
        'const request = createAxiosInstance(state, requestConfig);'
      );
    }
  );

  test('the guard is registered by the generators and by nothing else', () => {
    expect(source.split('attachRequestPathGuard(request);').length - 1).toBe(
      11
    );
    const declaration = source.slice(
      source.indexOf('function attachRequestPathGuard(')
    );
    expect(declaration.slice(0, declaration.indexOf('\n}\n'))).toContain(
      'request.interceptors.request.use('
    );
    // createAxiosInstance itself registers none: its interceptors run after the ones that the generators add
    const create = source.slice(
      source.indexOf('function createAxiosInstance('),
      source.indexOf('\n}\n', source.indexOf('function createAxiosInstance('))
    );
    expect(create).not.toContain('RequestPathGuard');
    expect(create).not.toContain('assertRequestPath');
  });

  test('the guard reads the URL the way the request layer joins it', () => {
    expect(source).toContain('assertRequestPath(request.getUri(config));');
  });
});
