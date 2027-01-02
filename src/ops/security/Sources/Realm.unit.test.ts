import { jest } from '@jest/globals';
import StateImpl from '../../../shared/State';
import { FrodoError } from '../../FrodoError';

const readAuthentication = jest.fn(async ({ state }) => ({
  realm: state.getRealm(),
}));
const readSession = jest.fn(async ({ state }) => ({ realm: state.getRealm() }));
const readProvider = jest.fn(async ({ state }) => ({
  realm: state.getRealm(),
}));
const readClients = jest.fn(async ({ state }) => [{ realm: state.getRealm() }]);
const readPassword = jest.fn(async ({ realm }) => ({ realm }));
const readJourneys = jest.fn(async ({ state }) => [
  { realm: state.getRealm() },
]);
const readIdmAccess = jest.fn(async ({ state }) => [
  { realm: state.getRealm() },
]);

jest.unstable_mockModule('./AuthenticationSettings', () => ({
  // DefaultJourneys.ts (imported transitively through this module's own
  // wrapper) statically imports the plain reader too, so the mock must
  // answer both names, even though this file exercises only the wrapper.
  readAuthenticationSecuritySource: readAuthentication,
  readAuthenticationSecuritySourceWithDefaultJourney: readAuthentication,
}));
jest.unstable_mockModule('./SessionService', () => ({
  readSessionSecuritySource: readSession,
}));
jest.unstable_mockModule('./OAuth2Provider', () => ({
  readProviderSecuritySource: readProvider,
}));
jest.unstable_mockModule('./OAuth2Clients', () => ({
  readClientsSecuritySourceWithDefaultJourney: readClients,
}));
jest.unstable_mockModule('./PasswordPolicy', () => ({
  readPasswordSecuritySource: readPassword,
}));
jest.unstable_mockModule('./Journeys', () => ({
  readJourneysSecuritySource: readJourneys,
}));

jest.unstable_mockModule('./IdmAccess', () => ({
  readIdmAccessSecuritySource: readIdmAccess,
}));

const { createSecuritySourceReader, SECURITY_SOURCE_NEEDS_REALM } =
  await import('./index');

const state = StateImpl({ realm: 'parent' });

describe('security source realm isolation', () => {
  it('uses a realm-specific state view for every AM reader without mutating parent state', async () => {
    const reader = createSecuritySourceReader({
      realm: '/child/grandchild',
      state,
    });
    for (const source of [
      'authn-settings',
      'session-service',
      'oauth2-provider',
      'oauth2-clients',
      'journeys',
    ] as const) {
      await reader(source);
    }
    for (const call of [
      ...readAuthentication.mock.calls,
      ...readSession.mock.calls,
      ...readProvider.mock.calls,
      ...readClients.mock.calls,
      ...readJourneys.mock.calls,
    ]) {
      expect(call[0].state.getRealm()).toBe('/child/grandchild');
      expect(call[0].state).not.toBe(state);
    }
    expect(readJourneys).toHaveBeenCalledTimes(1);
    expect(state.getRealm()).toBe('parent');
    await reader('password-policy');
    expect(readPassword).toHaveBeenCalledWith(
      expect.objectContaining({ realm: '/child/grandchild' })
    );
  });
});

describe('a source reader that was made without a realm', () => {
  const AM_SOURCES = [
    'authn-settings',
    'session-service',
    'oauth2-provider',
    'oauth2-clients',
    'password-policy',
    'journeys',
  ] as const;
  const mocks = [
    readAuthentication,
    readSession,
    readProvider,
    readClients,
    readPassword,
    readJourneys,
    readIdmAccess,
  ];
  beforeEach(() => mocks.forEach((mock) => mock.mockClear()));

  it.each(AM_SOURCES)(
    'refuses the source %s of Access Management with a fixed text, and reads nothing',
    async (source) => {
      const reader = createSecuritySourceReader({ state });
      const error = await Promise.resolve()
        .then(() => reader(source))
        .catch((thrown) => thrown);
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe(SECURITY_SOURCE_NEEDS_REALM);
      expect(SECURITY_SOURCE_NEEDS_REALM).toBe(
        'A source of Access Management is read for one realm, and no realm was given'
      );
      for (const mock of mocks) expect(mock).not.toHaveBeenCalled();
    }
  );

  it('reads the source of Identity Management with the state it was given, never with a realm view of it', async () => {
    const reader = createSecuritySourceReader({ state });
    await reader('idm-access');
    expect(readIdmAccess).toHaveBeenCalledTimes(1);
    expect(readIdmAccess.mock.calls[0][0].state).toBe(state);
    // the same for a reader that has a realm: the source of Identity Management has none
    const withRealm = createSecuritySourceReader({ realm: '/child', state });
    await withRealm('idm-access');
    expect(readIdmAccess).toHaveBeenCalledTimes(2);
    expect(readIdmAccess.mock.calls[1][0].state).toBe(state);
    expect(state.getRealm()).toBe('parent');
  });
});
