/**
 * Run tests
 *
 *        npm run test:only AuthenticateOps.chosenSignIn
 *
 * A sign-in that the caller or the connection profile chose (a forced user
 * login, a credential override, a preferred credential) is the only one: a call
 * that needs more rights fails and says so, and no other credential that is
 * held, a service account of the environment included, is used in its place,
 * also not when the token is refreshed. When nothing was chosen, the library
 * goes on to the next credential as before.
 *
 * The network layers are mocked, so no tenant is needed. All values are made up.
 */
import { jest } from '@jest/globals';

jest.unstable_mockModule('./JoseOps', () => ({
  createSignedJwtToken: jest.fn(async () => 'made.up.jwt'),
}));

const accessToken = jest.fn(async (_args?: any): Promise<any> => ({
  access_token: 'made-up-service-account-token',
  token_type: 'Bearer',
  scope: 'fr:am:* fr:idm:* fr:idc:esv:*',
  expires_in: 3600,
  expires: Date.now() + 3_600_000,
}));
jest.unstable_mockModule('./OAuth2OidcOps', () => ({
  accessToken,
  authorize: jest.fn(async () => ({
    status: 302,
    headers: {
      location:
        'https://openam-zion.example.com/platform/appAuthHelperRedirect.html?code=made-up-code',
    },
  })),
  deviceAuthorizationRequest: jest.fn(),
  getTokenInfo: jest.fn(),
}));

const step = jest.fn(async (_args?: any): Promise<any> => ({
  tokenId: 'made-up-session',
  successUrl: '',
  realm: '/',
}));
jest.unstable_mockModule('../api/AuthenticateApi', () => ({ step }));

jest.unstable_mockModule('../api/ServerInfoApi', () => ({
  getServerInfo: jest.fn(async () => ({
    cookieName: 'iPlanetDirectoryPro',
  })),
  getServerVersionInfo: jest.fn(async () => ({})),
  getIdmServerVersionInfo: jest.fn(),
}));

jest.unstable_mockModule('./SessionOps', () => ({
  getSessionInfo: jest.fn(async () => ({
    maxIdleExpirationTime: new Date(Date.now() + 3_600_000).toISOString(),
    maxSessionExpirationTime: new Date(Date.now() + 7_200_000).toISOString(),
  })),
}));

jest.unstable_mockModule('./ConnectionProfileOps', () => ({
  findSavedConnectionTarget: () => undefined,
  decryptSavedAuthenticationHeaderOverrides: async () => ({}),
  getConnectionProfile: jest.fn(),
  loadConnectionProfile: jest.fn(),
  saveConnectionProfile: jest.fn(async () => true),
}));

jest.unstable_mockModule('./UserOps', () => ({
  readUser: jest.fn(async () => ({})),
}));

const encoded = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');
jest.unstable_mockModule('./BrowserAuthenticateOps', () => ({
  runInteractiveAuthorizationCodeFlow: jest.fn(async () => ({
    access_token: `${encoded({ typ: 'JWT' })}.${encoded({ sub: 'made-up-browser-user' })}.made-up`,
    token_type: 'Bearer',
    scope: 'fr:am:* fr:idm:*',
    expires_in: 1800,
    expires: Date.now() + 1_800_000,
  })),
  startDeviceAuthorizationFlow: jest.fn(),
  refreshBrowserBearerToken: jest.fn(),
  exchangeTokenForScope: jest.fn(),
  readMayActClientId: () => undefined,
}));
jest.unstable_mockModule('./ManagedObjectOps', () => ({
  resolveIdentity: jest.fn(async () => ({
    id: 'made-up-browser-user',
    kind: 'unknown',
  })),
}));

const { getTokens, getTokensInteractive } = await import('./AuthenticateOps');
const { default: StateImpl } = await import('../shared/State');
const { InsufficientScopeError } = await import('./RequiredScopesOps');

const WITHHELD = 'no other credential was used in its place';

/** How many token requests a service account made: the ones with a signed assertion. */
const serviceAccountRequests = () =>
  accessToken.mock.calls.filter(([request]) =>
    String(request?.data).includes('jwt-bearer')
  ).length;

function stateWith(deploymentType: string) {
  const state = StateImpl({
    host: 'https://openam-zion.example.com/am',
    deploymentType,
  });
  state.setServiceAccountId('made-up-service-account');
  state.setServiceAccountJwk({ kty: 'RSA' } as any);
  state.setUsername('made-up-user');
  state.setPassword('made-up-password');
  state.setUseTokenCache(false);
  return state;
}

/** What a failed scope check does with the handler that the login installed. */
async function escalate(state: ReturnType<typeof stateWith>) {
  const error = new InsufficientScopeError(
    'This operation requires scope(s) [made:up].'
  );
  const escalated = await state.getPrivilegeEscalationHandler()(error);
  return { escalated, message: error.message };
}

beforeEach(() => {
  accessToken.mockClear();
  step.mockClear();
});

describe('a chosen sign-in is not exchanged for another credential', () => {
  test.each([
    ['a forced user login', { forceLoginAsUser: true }, undefined],
    ['the override user', { credentialOverride: 'user' as const }, undefined],
    ['the preference for the user', {}, 'user' as const],
  ])(
    '%s stays, also when a service account is held',
    async (_name, options, preferred) => {
      const state = stateWith('cloud');
      if (preferred) state.setPreferredCredential(preferred);

      await getTokens({ ...options, autoRefresh: false, state });
      const result = await escalate(state);

      expect(result.escalated).toBe(false);
      expect(result.message).toContain(WITHHELD);
      expect(serviceAccountRequests()).toBe(0);
      expect(state.getActiveCredentialSource()).toBe('user');
    }
  );

  test.each([
    ['the override', { credentialOverride: 'svcacct' as const }, undefined],
    ['the preference', {}, 'svcacct' as const],
  ])(
    '%s for the service account keeps it, also when a user is held',
    async (_name, options, preferred) => {
      const state = stateWith('cloud');
      if (preferred) state.setPreferredCredential(preferred);

      await getTokens({ ...options, autoRefresh: false, state });
      const result = await escalate(state);

      expect(result.escalated).toBe(false);
      expect(result.message).toContain(WITHHELD);
      expect(step).not.toHaveBeenCalled();
      expect(state.getActiveCredentialSource()).toBe('svcacct');
    }
  );

  test('the message of the error is left alone when no other credential is held', async () => {
    const state = stateWith('classic');
    state.setServiceAccountId(undefined);
    state.setServiceAccountJwk(undefined);

    await getTokens({
      credentialOverride: 'user',
      autoRefresh: false,
      state,
    });
    const result = await escalate(state);

    expect(result.escalated).toBe(false);
    expect(result.message).not.toContain(WITHHELD);
  });

  test('a refresh of the token logs in with the chosen credential again', async () => {
    const state = stateWith('cloud');

    await getTokens({ credentialOverride: 'user', state });
    // the tokens are gone, so the refresh logs in again
    state.setUserSessionTokenMeta(undefined);
    state.setBearerTokenMeta(undefined);
    step.mockClear();
    await state.getTokenRefreshHandler()();
    state.getAutoRefreshTimer() && clearTimeout(state.getAutoRefreshTimer());

    expect(step).toHaveBeenCalled();
    expect(serviceAccountRequests()).toBe(0);
    expect(state.getActiveCredentialSource()).toBe('user');
  });

  test.each([
    [
      'the browser login that the caller asks for',
      async (state: ReturnType<typeof stateWith>) => {
        await getTokensInteractive({
          deploymentType: 'cloud',
          promptHandler: async () => {},
          state,
        });
      },
    ],
    [
      'the browser login of a profile of an earlier version',
      async (state: ReturnType<typeof stateWith>) => {
        state.setAuthMode('interactive');
        state.setBrowserLoginClientId('made-up-browser-client');
        await getTokens({
          autoRefresh: false,
          promptHandler: async () => {},
          state,
        });
      },
    ],
  ])('%s stays, also when a service account is held', async (_name, login) => {
    const state = stateWith('cloud');

    await login(state);
    const result = await escalate(state);

    expect(result.escalated).toBe(false);
    expect(result.message).toContain(WITHHELD);
    expect(serviceAccountRequests()).toBe(0);
    expect(state.getActiveCredentialSource()).toBe('browser');
  });

  test('when nothing was chosen, the next credential is still used', async () => {
    const state = stateWith('cloud');

    await getTokens({ autoRefresh: false, state });
    expect(state.getActiveCredentialSource()).toBe('svcacct');
    const result = await escalate(state);

    expect(step).toHaveBeenCalled();
    expect(result.message).not.toContain(WITHHELD);
  });
});
