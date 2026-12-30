/**
 * Run tests
 *
 *        npm run test:only AuthenticateOps.savedPreference
 *
 * A connection profile can say which of its sign-ins is to be used. The
 * service account that the environment holds (`FRODO_SA_ID`, `FRODO_SA_JWK`)
 * does not take its place: the profile is loaded and its preference is
 * honoured. A service account that the caller gave comes first.
 *
 * The network layers are mocked and the profiles are written to a temporary
 * folder, so no tenant is needed. All values are made up.
 */
import fs from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { jest } from '@jest/globals';

jest.unstable_mockModule('./JoseOps', () => ({
  default: () => ({}),
  createJwkRsa: jest.fn(),
  getJwkRsaPublic: jest.fn(async () => ({})),
  createJwks: jest.fn(),
  createSignedJwtToken: jest.fn(async () => 'made.up.jwt'),
  verifySignedJwtToken: jest.fn(),
  verifyJwtAgainstJwks: jest.fn(),
}));

const accessToken = jest.fn(async (_args?: any): Promise<any> => ({
  access_token: 'made-up-service-account-token',
  token_type: 'Bearer',
  scope: 'fr:am:* fr:idm:* fr:idc:esv:*',
  expires_in: 3600,
  expires: Date.now() + 3_600_000,
}));
jest.unstable_mockModule('./OAuth2OidcOps', () => ({
  default: () => ({}),
  accessTokenRfc7523AuthZGrant: jest.fn(),
  clientCredentialsGrant: jest.fn(),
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

jest.unstable_mockModule('./UserOps', () => ({
  readUser: jest.fn(async () => ({})),
}));

const runInteractiveAuthorizationCodeFlow = jest.fn(
  async (_args?: any): Promise<any> => {
    throw new Error('made-up end of the browser login');
  }
);
jest.unstable_mockModule('./BrowserAuthenticateOps', () => ({
  runInteractiveAuthorizationCodeFlow,
  startDeviceAuthorizationFlow: jest.fn(),
  refreshBrowserBearerToken: jest.fn(),
  exchangeTokenForScope: jest.fn(),
  readMayActClientId: () => undefined,
}));

const { getTokens } = await import('./AuthenticateOps');
const { saveConnectionProfile } = await import('./ConnectionProfileOps');
const { default: StateImpl } = await import('../shared/State');

const HOST = 'https://openam-zion.example.com/am';
const ENVIRONMENT = [
  'FRODO_SA_ID',
  'FRODO_SA_JWK',
  'FRODO_USERNAME',
  'FRODO_PASSWORD',
];
const before = new Map(ENVIRONMENT.map((name) => [name, process.env[name]]));

let folder: string;

beforeEach(() => {
  folder = fs.mkdtempSync(join(tmpdir(), 'frodo-saved-preference-'));
  fs.writeFileSync(join(folder, 'masterkey.key'), 'made-up-master-key');
  for (const name of ENVIRONMENT) delete process.env[name];
  accessToken.mockClear();
  step.mockClear();
  runInteractiveAuthorizationCodeFlow.mockClear();
});

afterEach(() => {
  fs.rmSync(folder, { recursive: true, force: true });
  for (const [name, value] of before) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function newState() {
  const state = StateImpl({ host: HOST });
  state.setConnectionProfilesPath(join(folder, 'Connections.json'));
  state.setMasterKeyPath(join(folder, 'masterkey.key'));
  state.setUseTokenCache(false);
  return state;
}

/** Saves a profile with a user, and then holds a service account in the environment. */
async function savedProfile(
  preferred?: 'user' | 'svcacct' | 'browser'
): Promise<string> {
  const state = newState();
  state.setDeploymentType('cloud');
  // this test is not about the rule on upper environments: no host here is signed in to
  state.setAllowLocalMasterKey(true);
  state.setUsername('made-up-profile-user');
  state.setPassword('made-up-profile-password');
  if (preferred) state.setPreferredCredential(preferred);
  expect(await saveConnectionProfile({ host: HOST, state })).toBe(true);
  process.env.FRODO_SA_ID = 'made-up-service-account';
  process.env.FRODO_SA_JWK = JSON.stringify({ kty: 'RSA' });
  return fs.readFileSync(join(folder, 'Connections.json'), 'utf8');
}

/** How many token requests a service account made: the ones with a signed assertion. */
const serviceAccountRequests = () =>
  accessToken.mock.calls.filter(([request]) =>
    String(request?.data).includes('jwt-bearer')
  ).length;

describe('a saved preference and the service account of the environment', () => {
  test('the preferred user logs in, and the service account is not used', async () => {
    const profiles = await savedProfile('user');
    const state = newState();

    await getTokens({ autoRefresh: false, state });
    const escalated = await state.getPrivilegeEscalationHandler()();

    expect(state.getActiveCredentialSource()).toBe('user');
    expect(state.getUsername()).toBe('made-up-profile-user');
    expect(serviceAccountRequests()).toBe(0);
    expect(escalated).toBe(false);
    // a login with something of the environment is not written back
    expect(fs.readFileSync(join(folder, 'Connections.json'), 'utf8')).toBe(
      profiles
    );
  });

  test('a user and password of the environment stay', async () => {
    await savedProfile('user');
    process.env.FRODO_USERNAME = 'made-up-other-user';
    process.env.FRODO_PASSWORD = 'made-up-other-password';
    const state = newState();

    await getTokens({ autoRefresh: false, state });

    expect(state.getActiveCredentialSource()).toBe('user');
    expect(state.getUsername()).toBe('made-up-other-user');
    expect(state.getPassword()).toBe('made-up-other-password');
  });

  test('another user never gets the password of the profile', async () => {
    await savedProfile('user');
    process.env.FRODO_USERNAME = 'made-up-other-user';
    const state = newState();

    await expect(getTokens({ autoRefresh: false, state })).rejects.toThrow();

    expect(step).not.toHaveBeenCalled();
    expect(serviceAccountRequests()).toBe(0);
    expect(state.getPassword()).toBeUndefined();
  });

  test('a preference for the browser starts the browser login', async () => {
    await savedProfile('browser');
    const state = newState();
    state.setBrowserLoginClientId('made-up-browser-client');

    await expect(
      getTokens({
        autoRefresh: false,
        state,
        promptHandler: async () => {},
      })
    ).rejects.toThrow();

    expect(runInteractiveAuthorizationCodeFlow).toHaveBeenCalled();
    expect(serviceAccountRequests()).toBe(0);
  });

  test.each([undefined, 'svcacct' as const])(
    'with the preference %s the service account of the environment logs in',
    async (preferred) => {
      await savedProfile(preferred);
      const state = newState();
      state.setDeploymentType('cloud');

      await getTokens({ autoRefresh: false, state });

      expect(state.getActiveCredentialSource()).toBe('svcacct');
      expect(step).not.toHaveBeenCalled();
    }
  );

  test('a service account that the caller gave comes before the preference', async () => {
    await savedProfile('user');
    const state = newState();
    state.setDeploymentType('cloud');
    state.setServiceAccountId('made-up-given-service-account');
    state.setServiceAccountJwk({ kty: 'RSA' } as any);

    await getTokens({ autoRefresh: false, state });

    expect(state.getActiveCredentialSource()).toBe('svcacct');
    expect(step).not.toHaveBeenCalled();
  });
});
