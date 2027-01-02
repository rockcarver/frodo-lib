/**
 * Run tests
 *
 *        npm run test:only Sources.scope
 *
 * The scope that a source reader takes as its second argument reaches the journeys source and no other source, so does the
 * function that is told what a read did, and a reader that was written with one parameter is still a source reader.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../../shared/State';
import type { SecuritySourceReader } from '../SecurityTypes';

const answer = jest.fn(async () => []);
const readAuthentication = jest.fn(answer);
const readSession = jest.fn(answer);
const readProvider = jest.fn(answer);
const readClients = jest.fn(answer);
const readPassword = jest.fn(answer);
const readJourneys = jest.fn(answer);
const readIdmAccess = jest.fn(answer);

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

const { createSecuritySourceReader } = await import('./index');

const state = StateImpl({ realm: 'alpha' });
const OTHERS = [
  readAuthentication,
  readSession,
  readProvider,
  readClients,
  readPassword,
  readIdmAccess,
];
const SOURCES = [
  'authn-settings',
  'session-service',
  'oauth2-provider',
  'oauth2-clients',
  'password-policy',
  'idm-access',
] as const;

describe('the scope of a source reader', () => {
  beforeEach(() =>
    [readJourneys, ...OTHERS].forEach((mock) => mock.mockClear())
  );

  it('is handed to the journeys source, as it was given', async () => {
    const scope = {
      subjects: ['bravo'],
      checks: ['journey.session-not-gated'],
    };
    await createSecuritySourceReader({ realm: 'alpha', state })(
      'journeys',
      scope
    );
    expect(readJourneys).toHaveBeenCalledTimes(1);
    const [options] = readJourneys.mock.calls[0] as unknown as [
      { scope: unknown; state: { getRealm: () => string } },
    ];
    expect(options.scope).toBe(scope);
    expect(options.state.getRealm()).toBe('alpha');
  });

  it('is undefined for the journeys source when no scope is given', async () => {
    await createSecuritySourceReader({ realm: 'alpha', state })('journeys');
    const [options] = readJourneys.mock.calls[0] as unknown as [
      { scope: unknown },
    ];
    expect(options.scope).toBeUndefined();
  });

  it('hands the function that is told what a read did to the journeys source, which a reader that has none does not', async () => {
    const onCoverage = jest.fn();
    await createSecuritySourceReader({ realm: 'alpha', state, onCoverage })(
      'journeys',
      { subjects: ['bravo'] }
    );
    const [options] = readJourneys.mock.calls[0] as unknown as [
      { onCoverage: unknown },
    ];
    expect(options.onCoverage).toBe(onCoverage);
    readJourneys.mockClear();
    await createSecuritySourceReader({ realm: 'alpha', state })('journeys');
    const [bare] = readJourneys.mock.calls[0] as unknown as [
      { onCoverage: unknown },
    ];
    expect(bare.onCoverage).toBeUndefined();
  });

  it.each(SOURCES)('is not handed to the source %s', async (source) => {
    const onCoverage = jest.fn();
    await createSecuritySourceReader({ realm: 'alpha', state, onCoverage })(
      source,
      { subjects: ['bravo'] }
    );
    const calls = OTHERS.flatMap((mock) => mock.mock.calls as unknown[][]);
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls[0])).not.toContain('bravo');
    expect(calls[0][0]).not.toHaveProperty('onCoverage');
    expect(readJourneys).not.toHaveBeenCalled();
  });

  it('may be left out by a reader that was written before it existed', async () => {
    const legacy: SecuritySourceReader = (name) => [name];
    expect(await legacy('journeys', { subjects: ['bravo'] })).toEqual([
      'journeys',
    ]);
  });
});
