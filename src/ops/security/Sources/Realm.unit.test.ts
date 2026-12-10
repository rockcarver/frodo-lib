import { jest } from '@jest/globals';
import StateImpl from '../../../shared/State';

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

jest.unstable_mockModule('./AuthenticationSettings', () => ({
  readAuthenticationSecuritySource: readAuthentication,
}));
jest.unstable_mockModule('./SessionService', () => ({
  readSessionSecuritySource: readSession,
}));
jest.unstable_mockModule('./OAuth2Provider', () => ({
  readProviderSecuritySource: readProvider,
}));
jest.unstable_mockModule('./OAuth2Clients', () => ({
  readClientsSecuritySource: readClients,
}));
jest.unstable_mockModule('./PasswordPolicy', () => ({
  readPasswordSecuritySource: readPassword,
}));
jest.unstable_mockModule('./Journeys', () => ({
  readJourneysSecuritySource: readJourneys,
}));

const { createSecuritySourceReader } = await import('./index');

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
