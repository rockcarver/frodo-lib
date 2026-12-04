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
  REQUEST_PATH_ROWS,
  REQUEST_PATH_RULE_TEXT,
} from '../utils/RequestPathGuard';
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
  isRequestPathRefusal,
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

/** What the message of a refusal says: the text of the rule, or the `why` of the row for a rule of a row. */
function textOf(rule: string, row?: string): string {
  if (row !== undefined) {
    const found = REQUEST_PATH_ROWS.find((candidate) => candidate.id === row);
    if (!found) throw new Error(`no row ${row}`);
    return found.why;
  }
  return REQUEST_PATH_RULE_TEXT[rule as keyof typeof REQUEST_PATH_RULE_TEXT];
}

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
      // the text is the one of the rule, or the one of the row that refused it
      expect(error.message).toBe(
        `The request was not sent: ${textOf(rule, error.row)}.`
      );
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

describe('a url that is not text is guarded as the text that the adapter reads', () => {
  // the adapter reads the URL as `new URL(url)` does, as the text of the value: a URL object, an object that has a
  // `toString` and an array are written as text. The values here are absolute URLs, so a `baseURL` is not joined to them
  const HOSTILE_VALUES: [string, () => unknown, string][] = [
    [
      'a URL object with an escaped slash',
      () => new URL(`${BASE_URL}/openidm/config/${MARK}%2fx`),
      'encoded-slash',
    ],
    [
      'a URL object with a parameter on the parent folder',
      () => new URL(`${BASE_URL}/am/json/realms/root/scripts/..;x`),
      'dot-segment',
    ],
    [
      'an object that writes a parent folder',
      () => ({
        toString: () => `${BASE_URL}/am/json/realms/root/scripts/..;x`,
      }),
      'dot-segment',
    ],
    [
      'an object that writes a backslash',
      () => ({
        toString: () => `${BASE_URL}/am/json/realms/root/scripts/..\\${MARK}`,
      }),
      'backslash',
    ],
    [
      'a function that writes a parent folder',
      () =>
        Object.assign(() => undefined, {
          toString: () => `${BASE_URL}/am/json/realms/root/scripts/..;x`,
        }),
      'dot-segment',
    ],
    [
      'an array of one text',
      () => [`${BASE_URL}/openidm/recon/../managed/svcacct/x`],
      'dot-segment',
    ],
    [
      'an array of two texts, which the adapter joins with a comma',
      () => [`${BASE_URL}/openidm/config/a`, '/..;x'],
      'dot-segment',
    ],
  ];

  test.each(
    VARIANTS.flatMap((variant) =>
      HOSTILE_VALUES.map(([why, build, rule]) => ({
        variant,
        why,
        build,
        rule,
      }))
    )
  )(
    '$variant.name: $why is refused, nothing reaches the adapter',
    async ({ variant, build, rule }) => {
      const { adapter, requests } = stubAdapter([{ status: 200 }]);
      const instance = variant.make(StateImpl({}), adapter);
      const error = (await instance
        .request({ url: build() as never, method: 'get' })
        .then(
          () => undefined,
          (caught: unknown) => caught
        )) as RequestPathRefusedError | undefined;
      expect(requests).toHaveLength(0);
      expect(error).toBeInstanceOf(RequestPathRefusedError);
      expect(error?.rule).toBe(rule);
    }
  );

  test.each(METHODS)(
    '%s: a value that writes a good URL goes through, and the adapter is handed the text that was checked',
    async (method) => {
      const { adapter, requests } = stubAdapter([{ status: 200 }]);
      const instance = generateIdmApi({
        requiredScopes: [],
        state: StateImpl({}),
        requestOverride: override(adapter),
      });
      const good = `${BASE_URL}/openidm/config/ui/themerealm`;
      await instance.request({
        url: new URL(good) as never,
        method,
        data: { a: 1 },
      });
      expect(requests).toHaveLength(1);
      expect(typeof requests[0].url).toBe('string');
      expect(requests[0].url).toBe(good);
    }
  );

  test('an object is written once: the text that is checked is the text that is sent', async () => {
    const { adapter, requests } = stubAdapter([{ status: 200 }]);
    const instance = generateIdmApi({
      requiredScopes: [],
      state: StateImpl({}),
      requestOverride: override(adapter),
    });
    const good = `${BASE_URL}/openidm/config/ui/themerealm`;
    const bad = `${BASE_URL}/am/json/realms/root/scripts/..;x`;
    let written = 0;
    const changing = { toString: () => (++written === 1 ? good : bad) };
    await instance.request({ url: changing as never, method: 'get' });
    expect(written).toBe(1);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(good);
  });

  test('a function is written once as well: the text that is checked is the text that is sent', async () => {
    const { adapter, requests } = stubAdapter([{ status: 200 }]);
    const instance = generateIdmApi({
      requiredScopes: [],
      state: StateImpl({}),
      requestOverride: override(adapter),
    });
    const good = `${BASE_URL}/openidm/config/ui/themerealm`;
    const bad = `${BASE_URL}/am/json/realms/root/scripts/..;x`;
    let written = 0;
    const changing = Object.assign(() => undefined, {
      toString: () => (++written === 1 ? good : bad),
    });
    await instance.request({ url: changing as never, method: 'get' });
    expect(written).toBe(1);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(good);
  });

  test('an array is handed to the adapter as the text with commas that String writes', async () => {
    const { adapter, requests } = stubAdapter([{ status: 200 }]);
    const instance = generateIdmApi({
      requiredScopes: [],
      state: StateImpl({}),
      requestOverride: override(adapter),
    });
    const first = `${BASE_URL}/openidm/config/a/..`;
    await instance.request({ url: [first, ''] as never, method: 'get' });
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(`${first},`);
  });

  test('a value that cannot be written as text fails by itself and nothing is sent', async () => {
    const { adapter, requests } = stubAdapter([{ status: 200 }]);
    const instance = generateIdmApi({
      requiredScopes: [],
      state: StateImpl({}),
      requestOverride: override(adapter),
    });
    const broken = {
      toString: () => {
        throw new Error('no text for this value');
      },
    };
    const error = (await instance
      .request({ url: broken as never, method: 'get' })
      .then(
        () => undefined,
        (caught: unknown) => caught
      )) as Error | undefined;
    expect(error?.message).toBe('no text for this value');
    expect(requests).toHaveLength(0);
  });

  test('a request without a URL is not examined', async () => {
    const { adapter, requests } = stubAdapter([{ status: 200 }]);
    const instance = generateIdmApi({
      requiredScopes: [],
      state: StateImpl({}),
      requestOverride: override(adapter),
    });
    await instance.request({ method: 'get' });
    await instance.request({ url: null as never, method: 'get' });
    expect(requests).toHaveLength(2);
    // and the adapter is handed what the caller gave, not the text `null`
    expect(requests[0].url).toBeUndefined();
    expect(requests[1].url).toBeNull();
  });
});

describe('a baseURL that is not text is written once, like the url', () => {
  // the adapter joins `baseURL` and a relative `url` as text, so a `baseURL` whose text or whose `slice` changes between the
  // check and the request must not reach it as it is
  const GOOD = `${BASE_URL}/openidm`;
  const BAD = `${BASE_URL}/openidm/config/../managed`;

  test.each(VARIANTS)(
    '$name: a baseURL that writes a parent folder is refused, nothing reaches the adapter',
    async (variant) => {
      const { adapter, requests } = stubAdapter([{ status: 200 }]);
      const instance = variant.make(StateImpl({}), adapter);
      const error = (await instance
        .request({
          baseURL: {
            toString: () => `${BASE_URL}/am/json/scripts/..;x`,
          } as never,
          url: 'a',
          method: 'get',
        })
        .then(
          () => undefined,
          (caught: unknown) => caught
        )) as RequestPathRefusedError | undefined;
      expect(requests).toHaveLength(0);
      expect(error).toBeInstanceOf(RequestPathRefusedError);
      expect(error?.rule).toBe('dot-segment');
    }
  );

  test('a String object whose slice answers differently the second time is handed to the adapter as the text that was checked', async () => {
    const { adapter, requests } = stubAdapter([{ status: 200 }]);
    const instance = generateIdmApi({
      requiredScopes: [],
      state: StateImpl({}),
      requestOverride: override(adapter),
    });
    let reads = 0;
    const stateful = Object.assign(new String(GOOD), {
      slice: () => (++reads === 1 ? GOOD : BAD),
    });
    await instance.request({
      baseURL: stateful as never,
      url: 'config/ok',
      method: 'get',
    });
    expect(requests).toHaveLength(1);
    expect(typeof requests[0].baseURL).toBe('string');
    // what the adapter joins is what the guard saw
    const joined = instance.getUri(requests[0]);
    expect(joined).toBe(`${GOOD}/config/ok`);
    expect(assertRequestPath(joined)).toBeUndefined();
  });

  test('an object that writes a different text the second time is written once', async () => {
    const { adapter, requests } = stubAdapter([{ status: 200 }]);
    const instance = generateIdmApi({
      requiredScopes: [],
      state: StateImpl({}),
      requestOverride: override(adapter),
    });
    let written = 0;
    const changing = { toString: () => (++written === 1 ? GOOD : BAD) };
    await instance.request({
      baseURL: changing as never,
      url: 'config/ok',
      method: 'get',
    });
    expect(written).toBe(1);
    expect(requests[0].baseURL).toBe(GOOD);
  });

  test('a function is written once as well', async () => {
    const { adapter, requests } = stubAdapter([{ status: 200 }]);
    const instance = generateIdmApi({
      requiredScopes: [],
      state: StateImpl({}),
      requestOverride: override(adapter),
    });
    let written = 0;
    const changing = Object.assign(() => undefined, {
      toString: () => (++written === 1 ? GOOD : BAD),
    });
    await instance.request({
      baseURL: changing as never,
      url: 'config/ok',
      method: 'get',
    });
    expect(written).toBe(1);
    expect(requests[0].baseURL).toBe(GOOD);
  });

  test('a baseURL that is text is left as it is, and so is none', async () => {
    const { adapter, requests } = stubAdapter([{ status: 200 }]);
    const instance = generateIdmApi({
      requiredScopes: [],
      state: StateImpl({}),
      requestOverride: override(adapter),
    });
    await instance.request({ baseURL: GOOD, url: 'config/ok', method: 'get' });
    await instance.request({ url: `${GOOD}/config/ok`, method: 'get' });
    expect(requests).toHaveLength(2);
    expect(requests[0].baseURL).toBe(GOOD);
    expect(requests[1].baseURL).toBeUndefined();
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

  test('the refusal is found in the chain of an error that wraps it, and only there', async () => {
    const error = await refused();
    expect(isRequestPathRefusal(error)).toBe(true);
    expect(isRequestPathRefusal(new FrodoError('wrapper', error))).toBe(true);
    expect(
      isRequestPathRefusal(
        new FrodoError('outer', new FrodoError('inner', error))
      )
    ).toBe(true);
    expect(
      isRequestPathRefusal(new FrodoError('outer', [new Error('a'), error]))
    ).toBe(true);
    expect(
      isRequestPathRefusal(new FrodoError('wrapper', new Error('a')))
    ).toBe(false);
    expect(isRequestPathRefusal(new Error('a'))).toBe(false);
    for (const other of [undefined, null, 'text', 42, {}]) {
      expect(isRequestPathRefusal(other)).toBe(false);
    }
    // a chain that holds itself ends
    const loop = new FrodoError('loop');
    loop.originalErrors.push(loop);
    expect(isRequestPathRefusal(loop)).toBe(false);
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

  test.each(Object.entries(REQUEST_PATH_RULE_TEXT))(
    'the text of the rule %s is the text of the error, and the rules have different texts',
    (rule, text) => {
      const error = new RequestPathRefusedError({ rule: rule as never });
      expect(error.message).toBe(`The request was not sent: ${text}.`);
      expect(
        Object.values(REQUEST_PATH_RULE_TEXT).filter((other) => other === text)
      ).toHaveLength(1);
    }
  );

  test.each(REQUEST_PATH_ROWS)(
    'the text of a refusal by the row $id is the reason of the row',
    (row) => {
      for (const rule of ['route-depth', 'route-empty-name'] as const) {
        const error = new RequestPathRefusedError({ rule, row: row.id });
        expect(error.message).toBe(`The request was not sent: ${row.why}.`);
        expect(error.row).toBe(row.id);
        expect(error.rule).toBe(rule);
      }
    }
  );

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
