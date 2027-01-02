/**
 * Run tests
 *
 *        npm run test:only -- src/api/pingone/PingOneClient.unit.test.ts
 *
 * Injected fakes only: no live environment needed (`tests.instructions.md`,
 * "A `*.unit.test.ts` file never uses recordings"). `axios` is mocked with
 * `jest.unstable_mockModule`, this codebase's convention for mocking a
 * module under its ESM Jest setup (see `AutoSetupPolly.unit.test.ts`), not
 * the CommonJS-only `jest.mock`.
 */
import { jest } from '@jest/globals';

const getMock = jest.fn();
const postMock = jest.fn();

jest.unstable_mockModule('axios', () => ({
  default: { get: getMock, post: postMock },
}));

const {
  buildApiUrl,
  clearPingOneTokenCache,
  getPingOneAccessToken,
  pingOneGet,
  resolveHost,
} = await import('./PingOneClient');
const { FrodoError } = await import('../../ops/FrodoError');

const credentials = {
  environmentId: 'env-1',
  region: 'US' as const,
  clientId: 'client-1',
  clientSecret: 'secret-1',
};

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  clearPingOneTokenCache();
});

describe('resolveHost()', () => {
  test('1: resolves the North America host for US', () => {
    expect(resolveHost('US')).toEqual({
      authHost: 'auth.pingone.com',
      apiHost: 'api.pingone.com',
    });
  });

  test('2: refuses an unknown region', () => {
    expect(() => resolveHost('XX' as never)).toThrow(FrodoError);
  });
});

describe('buildApiUrl()', () => {
  test('1: joins the API host, the v1 prefix and the path', () => {
    expect(buildApiUrl(credentials, '/environments/env-1/riskPredictors')).toBe(
      'https://api.pingone.com/v1/environments/env-1/riskPredictors'
    );
  });
});

describe('getPingOneAccessToken()', () => {
  test('1: sends a client_credentials grant with HTTP Basic auth, and returns the token', async () => {
    postMock.mockResolvedValueOnce({
      data: { access_token: 'token-1', expires_in: 3600, token_type: 'Bearer' },
    });
    const token = await getPingOneAccessToken(credentials);
    expect(token).toBe('token-1');
    expect(postMock).toHaveBeenCalledTimes(1);
    const [url, body, config] = postMock.mock.calls[0] as [
      string,
      string,
      { auth: { username: string; password: string } },
    ];
    expect(url).toBe('https://auth.pingone.com/env-1/as/token');
    expect(body).toBe('grant_type=client_credentials');
    // the worker's id and secret go in the Basic auth option, never in the body:
    // every Authorization header is already fully redacted by the recording
    // scrubber, whatever scheme it carries (RecordingSecrets.ts's redactHeader)
    expect(config.auth).toEqual({
      username: 'client-1',
      password: 'secret-1',
    });
  });

  test('2: caches the token and does not ask for a new one while it is fresh', async () => {
    postMock.mockResolvedValueOnce({
      data: { access_token: 'token-1', expires_in: 3600 },
    });
    await getPingOneAccessToken(credentials);
    await getPingOneAccessToken(credentials);
    expect(postMock).toHaveBeenCalledTimes(1);
  });

  test('3: asks for a new token once the cached one is no longer fresh', async () => {
    postMock.mockResolvedValueOnce({
      data: { access_token: 'token-1', expires_in: 1 },
    });
    await getPingOneAccessToken(credentials);
    postMock.mockResolvedValueOnce({
      data: { access_token: 'token-2', expires_in: 3600 },
    });
    const second = await getPingOneAccessToken(credentials);
    expect(second).toBe('token-2');
    expect(postMock).toHaveBeenCalledTimes(2);
  });

  test('4: wraps a failed token request in a FrodoError, the secret never appearing in its message', async () => {
    postMock.mockRejectedValueOnce(
      Object.assign(new Error('Request failed with status code 400'), {
        name: 'AxiosError',
        response: {
          status: 400,
          data: {
            error: 'invalid_client',
            error_description: 'Client is disabled',
          },
        },
      })
    );
    let caught: InstanceType<typeof FrodoError> | undefined;
    try {
      await getPingOneAccessToken(credentials);
    } catch (error) {
      caught = error as InstanceType<typeof FrodoError>;
    }
    expect(caught).toBeInstanceOf(FrodoError);
    expect(caught?.httpStatus).toBe(400);
    expect(String(caught?.message)).not.toContain('secret-1');
  });

  test('5: refuses an answer with no access_token', async () => {
    postMock.mockResolvedValueOnce({ data: { token_type: 'Bearer' } });
    await expect(getPingOneAccessToken(credentials)).rejects.toThrow(
      FrodoError
    );
  });
});

describe('pingOneGet()', () => {
  test('1: sends a Bearer token it obtained for the call, and returns the parsed body', async () => {
    postMock.mockResolvedValueOnce({
      data: { access_token: 'token-1', expires_in: 3600 },
    });
    getMock.mockResolvedValueOnce({ data: { hello: 'world' } });
    const data = await pingOneGet<{ hello: string }>({
      credentials,
      path: '/environments/env-1/billOfMaterials',
    });
    expect(data).toEqual({ hello: 'world' });
    expect(getMock).toHaveBeenCalledTimes(1);
    const [url, config] = getMock.mock.calls[0] as [
      string,
      { headers: Record<string, string> },
    ];
    expect(url).toBe(
      'https://api.pingone.com/v1/environments/env-1/billOfMaterials'
    );
    expect(config.headers.Authorization).toBe('Bearer token-1');
  });

  test('2: an absoluteUrl is used as given, for following a HAL next link', async () => {
    postMock.mockResolvedValueOnce({
      data: { access_token: 'token-1', expires_in: 3600 },
    });
    getMock.mockResolvedValueOnce({ data: {} });
    await pingOneGet({
      credentials,
      absoluteUrl:
        'https://api.pingone.com/v1/environments/env-1/riskPredictors?page=2',
    });
    expect(getMock.mock.calls[0][0]).toBe(
      'https://api.pingone.com/v1/environments/env-1/riskPredictors?page=2'
    );
  });

  test('3: wraps a failed read in a FrodoError', async () => {
    postMock.mockResolvedValueOnce({
      data: { access_token: 'token-1', expires_in: 3600 },
    });
    getMock.mockRejectedValueOnce(
      Object.assign(new Error('Request failed with status code 403'), {
        name: 'AxiosError',
        response: { status: 403, data: { message: 'Forbidden' } },
      })
    );
    await expect(
      pingOneGet({ credentials, path: '/environments/env-1/riskPredictors' })
    ).rejects.toThrow(FrodoError);
  });
});
