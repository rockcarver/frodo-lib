/**
 * Run tests
 *
 *        npm run test:only AuthenticateOps.featureScope
 *
 * The token request of a service account that has no scope list of its own asks for the default scopes, and the default
 * scopes now hold the scope of the features API. A service account that was created without that scope is refused for it
 * by the platform with `invalid_scope`; the library then asks once more without the scopes that the platform names. This
 * is the cost of the default: one more token request per fresh token for such an account, and none for an account that has
 * the scope. The test pins both, and that the retry never keeps the scope that the platform refused.
 */
import { jest } from '@jest/globals';

const createSignedJwtToken = jest.fn(
  async (_payload?: any, _jwk?: any): Promise<string> => 'fake.jwt.token'
);

jest.unstable_mockModule('./JoseOps', () => ({
  createSignedJwtToken,
}));

jest.unstable_mockModule('./ConnectionProfileOps', () => ({
  findSavedConnectionTarget: () => undefined,
  decryptSavedAuthenticationHeaderOverrides: async () => ({}),
  getConnectionProfile: jest.fn(async () => {
    throw new Error('getConnectionProfile mock not configured');
  }),
  loadConnectionProfile: jest.fn(async () => {
    throw new Error('loadConnectionProfile mock not configured');
  }),
  saveConnectionProfile: jest.fn(async () => {
    throw new Error('saveConnectionProfile mock not configured');
  }),
}));

const accessToken = jest.fn(async (_args?: any): Promise<any> => {
  throw new Error('accessToken mock not configured');
});
jest.unstable_mockModule('./OAuth2OidcOps', () => ({
  accessToken,
  authorize: jest.fn(),
  deviceAuthorizationRequest: jest.fn(),
  getTokenInfo: jest.fn(),
}));

jest.unstable_mockModule('./UserOps', () => ({
  readUser: jest.fn(async (_args?: any): Promise<any> => ({})),
}));

const { getFreshSaBearerToken } = await import('./AuthenticateOps');
const { FrodoError } = await import('./FrodoError');
const { default: StateImpl } = await import('../shared/State');
const { SERVICE_ACCOUNT_DEFAULT_SCOPES } =
  await import('./cloud/ServiceAccountOps');

const FEATURE_SCOPE = 'fr:idc:feature:*';

const stateOf = (scope?: string) =>
  StateImpl({
    host: 'https://openam-sa.example.com/am',
    serviceAccountId: 'svc-account-uuid',
    serviceAccountJwk: { kid: 'test-key' } as any,
    ...(scope ? { serviceAccountScope: scope } : {}),
  });

const tokenResponse = (scope: string) => ({
  access_token: 'sa-access-token',
  token_type: 'Bearer',
  scope,
  expires_in: 1800,
  expires: Date.now() + 1_800_000,
});

/** The error that the token endpoint produces for a scope that the service account does not have. */
const unsupportedScope = (scopes: string[]) =>
  new FrodoError('Error getting access token', {
    name: 'AxiosError',
    message: 'Request failed with status code 400',
    response: {
      status: 400,
      data: {
        error: 'invalid_scope',
        error_description: `Unsupported scope for service account: ${scopes.join(',')}`,
      },
    },
  } as unknown as Error);

/** The scopes that the token requests asked for, in order. */
const requestedScopes = () =>
  accessToken.mock.calls.map(
    (call) => /scope=([^&]*)$/.exec((call[0] as any).data)![1]
  );

describe('the token request of a service account without a scope list of its own', () => {
  beforeEach(() => {
    accessToken.mockReset();
  });

  test('1: the default scopes of the first request hold the scope of the features API', async () => {
    accessToken.mockResolvedValueOnce(tokenResponse('fr:idm:*'));
    await getFreshSaBearerToken({ state: stateOf() });
    expect(accessToken).toHaveBeenCalledTimes(1);
    const first = requestedScopes()[0].split(' ');
    expect(first).toContain(FEATURE_SCOPE);
    expect(first).toEqual([...SERVICE_ACCOUNT_DEFAULT_SCOPES]);
  });

  test('2: an account that has the scope needs one request', async () => {
    accessToken.mockResolvedValueOnce(
      tokenResponse('fr:idm:* fr:idc:feature:*')
    );
    const token = await getFreshSaBearerToken({ state: stateOf() });
    expect(token).toMatchObject({ access_token: 'sa-access-token' });
    expect(accessToken).toHaveBeenCalledTimes(1);
  });

  test('3: an account that lacks the scope is asked a second time without it, and the others are kept: two requests', async () => {
    accessToken.mockRejectedValueOnce(unsupportedScope([FEATURE_SCOPE]));
    accessToken.mockResolvedValueOnce(tokenResponse('fr:idm:*'));
    const token = await getFreshSaBearerToken({ state: stateOf() });
    expect(token).toMatchObject({ access_token: 'sa-access-token' });
    expect(accessToken).toHaveBeenCalledTimes(2);
    const [first, second] = requestedScopes().map((scopes) =>
      scopes.split(' ')
    );
    expect(first).toContain(FEATURE_SCOPE);
    expect(second).not.toContain(FEATURE_SCOPE);
    expect(second).toEqual(
      SERVICE_ACCOUNT_DEFAULT_SCOPES.filter((scope) => scope !== FEATURE_SCOPE)
    );
  });

  test('4: the retry is made once: a second refusal is an error, not a third request', async () => {
    accessToken.mockRejectedValueOnce(unsupportedScope([FEATURE_SCOPE]));
    accessToken.mockRejectedValueOnce(unsupportedScope(['fr:idm:*']));
    await expect(
      getFreshSaBearerToken({ state: stateOf() })
    ).rejects.toBeInstanceOf(FrodoError);
    expect(accessToken).toHaveBeenCalledTimes(2);
  });

  test('5: a refusal for another reason is not a missing scope: it throws and no second request is made', async () => {
    accessToken.mockRejectedValueOnce(
      new FrodoError('Error getting access token', {
        name: 'AxiosError',
        message: 'Request failed with status code 401',
        response: {
          status: 401,
          data: { error: 'invalid_client', error_description: 'denied' },
        },
      } as unknown as Error)
    );
    await expect(
      getFreshSaBearerToken({ state: stateOf() })
    ).rejects.toBeInstanceOf(FrodoError);
    expect(accessToken).toHaveBeenCalledTimes(1);
  });

  test('6: an account with a scope list of its own is asked for that list only: the default does not add the scope', async () => {
    accessToken.mockResolvedValueOnce(tokenResponse('fr:idm:*'));
    await getFreshSaBearerToken({ state: stateOf('fr:idm:*') });
    expect(requestedScopes()).toEqual(['fr:idm:*']);
  });
});
