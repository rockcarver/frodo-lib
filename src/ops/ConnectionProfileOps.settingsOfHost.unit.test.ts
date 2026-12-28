/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ConnectionProfileOps.settingsOfHost
 *
 * What a saved connection profile says about how to reach its host and how to sign in to it (the IDM URL, whether the
 * connection is checked, the OAuth2 client of the login, the login journey, the browser login) counts for that host
 * only: a second profile that is loaded into the same state does not get it, another host does not, and it is not saved
 * into the profile of another one.
 *
 * Hermetic: a temporary directory per test with a master key that the test writes, no network, nothing under the real
 * frodo home.
 */
import fs from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import '../index';
import StateImpl, { State } from '../shared/State';
import {
  getConnectionProfileByHost,
  loadConnectionProfileByHost,
  saveConnectionProfile,
} from './ConnectionProfileOps';

const host = 'https://openam-matrix.example.com/am';
const otherHost = 'https://openam-zion.example.com/am';
const idmHost = 'https://idm-matrix.example.com/openidm';

/** What the profile of `host` holds, as the getters of a state give it. */
const OF_THE_PROFILE = {
  idmHost,
  insecure: true,
  adminClientId: 'sample-client',
  redirectUri: 'https://openam-matrix.example.com/platform/sample.html',
  authenticationService: 'SampleLogin',
  preferredCredential: 'browser',
  deviceFlow: true,
  browserClientId: 'sample-browser-client',
  browserScope: 'sample-scope',
};

/** What a state gives that has nothing of any profile. */
const OF_NO_PROFILE = {
  idmHost: undefined,
  insecure: undefined,
  adminClientId: undefined,
  redirectUri: undefined,
  authenticationService: undefined,
  preferredCredential: undefined,
  deviceFlow: undefined,
  browserClientId: undefined,
  browserScope: undefined,
};

const settingsOf = (state: State) => ({
  idmHost: state.getIdmHost() || undefined,
  insecure: state.getAllowInsecureConnection() || undefined,
  adminClientId: state.getAdminClientId() || undefined,
  redirectUri: state.getAdminClientRedirectUri() || undefined,
  authenticationService: state.getAuthenticationService() || undefined,
  preferredCredential: state.getPreferredCredential(),
  deviceFlow: state.getPreferredDeviceFlow(),
  browserClientId: state.getBrowserLoginClientId(),
  browserScope: state.getBrowserLoginScope(),
});

describe('the settings of a connection profile stay with its host', () => {
  let directory: string;
  let filename: string;
  let keyFile: string;

  function newState(profileHost = host): State {
    const state = StateImpl({ host: profileHost });
    state.setConnectionProfilesPath(filename);
    state.setMasterKeyPath(keyFile);
    return state;
  }

  const readProfile = (profileHost: string) =>
    JSON.parse(fs.readFileSync(filename, 'utf8'))[profileHost];

  /** The members of a saved profile that hold the settings of this file. */
  const SETTING_MEMBERS = [
    'idmHost',
    'allowInsecureConnection',
    'adminClientId',
    'adminClientRedirectUri',
    'authenticationService',
    'defaultCredential',
    'preferredDeviceFlow',
    'browserLoginClientId',
    'browserLoginScope',
  ];

  const noSettingOfAnother = (profile: Record<string, unknown>) => {
    for (const member of SETTING_MEMBERS) {
      expect([member, profile[member]]).toEqual([member, undefined]);
    }
  };

  /** A profile for `host` that holds every setting, and one for `otherHost` that holds none. */
  async function saveTwo() {
    const state = newState();
    state.setUsername('neo');
    state.setIdmHost(idmHost);
    state.setAllowInsecureConnection(true);
    state.setAdminClientId(OF_THE_PROFILE.adminClientId);
    state.setAdminClientRedirectUri(OF_THE_PROFILE.redirectUri);
    state.setAuthenticationService(OF_THE_PROFILE.authenticationService);
    state.setPreferredCredential('browser');
    state.setPreferredDeviceFlow(true);
    state.setBrowserLoginClientId(OF_THE_PROFILE.browserClientId);
    state.setBrowserLoginScope(OF_THE_PROFILE.browserScope);
    await saveConnectionProfile({ host, state });

    const other = newState(otherHost);
    other.setUsername('trinity');
    await saveConnectionProfile({ host: otherHost, state: other });
  }

  beforeEach(async () => {
    directory = fs.mkdtempSync(join(tmpdir(), 'frodo-settings-of-host-'));
    filename = join(directory, 'connections.json');
    keyFile = join(directory, 'masterkey.key');
    fs.writeFileSync(keyFile, 'test-only-master-key');
    await saveTwo();
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  test('1: loading a profile gives its settings', async () => {
    const state = newState();
    await loadConnectionProfileByHost({ host, state });
    expect(settingsOf(state)).toEqual(OF_THE_PROFILE);
  });

  test('2: loading a second profile into the state leaves nothing of the first', async () => {
    const state = newState();
    await loadConnectionProfileByHost({ host, state });
    await loadConnectionProfileByHost({ host: otherHost, state });
    expect(settingsOf(state)).toEqual(OF_NO_PROFILE);

    await loadConnectionProfileByHost({ host, state });
    expect(settingsOf(state)).toEqual(OF_THE_PROFILE);
  });

  test('3: another host that is set on the state gets none of them', async () => {
    const state = newState();
    await loadConnectionProfileByHost({ host, state });

    state.setHost(otherHost);
    expect(settingsOf(state)).toEqual(OF_NO_PROFILE);

    state.setHost(host);
    expect(settingsOf(state)).toEqual(OF_THE_PROFILE);
  });

  test('4: they are not saved into the profile of another host', async () => {
    const before = readProfile(otherHost);
    const state = newState();
    await loadConnectionProfileByHost({ host, state });
    await loadConnectionProfileByHost({ host: otherHost, state });
    await saveConnectionProfile({ host: otherHost, state });
    noSettingOfAnother(readProfile(otherHost));
    expect(Object.keys(readProfile(otherHost)).sort()).toEqual(
      Object.keys(before).sort()
    );

    // nor when the other profile is saved without being loaded
    const unloaded = newState();
    await loadConnectionProfileByHost({ host, state: unloaded });
    unloaded.setHost(otherHost);
    await saveConnectionProfile({ host: otherHost, state: unloaded });
    noSettingOfAnother(readProfile(otherHost));
  });

  test('4b: loading and saving a profile without a service account writes no key', async () => {
    const before = readProfile(otherHost);
    const state = newState(otherHost);
    await loadConnectionProfileByHost({ host: otherHost, state });
    expect(state.getServiceAccountJwk()).toBeUndefined();
    await saveConnectionProfile({ host: otherHost, state });
    expect(readProfile(otherHost)).toEqual(before);
  });

  test('4c: the key of the environment applies where the profile holds none', async () => {
    const state = newState(otherHost);
    process.env.FRODO_SA_JWK = JSON.stringify({ kid: 'made-up-key' });
    try {
      await loadConnectionProfileByHost({ host: otherHost, state });
      expect(state.getServiceAccountJwk()).toEqual({ kid: 'made-up-key' });
    } finally {
      delete process.env.FRODO_SA_JWK;
    }
  });

  test.each([undefined, null, {}])(
    '4d: %j set as the key of a service account is no key',
    (jwk) => {
      const state = newState();
      state.setServiceAccountJwk(jwk as any);
      expect(state.getServiceAccountJwk()).toBeUndefined();
    }
  );

  test('5: what a caller set counts for every host, before and after a load', async () => {
    const state = newState();
    state.setIdmHost('https://idm-caller.example.com/openidm');
    state.setAdminClientId('caller-client');
    await loadConnectionProfileByHost({ host, state });
    expect(state.getIdmHost()).toBe('https://idm-caller.example.com/openidm');
    expect(state.getAdminClientId()).toBe('caller-client');

    await loadConnectionProfileByHost({ host: otherHost, state });
    expect(state.getIdmHost()).toBe('https://idm-caller.example.com/openidm');
    expect(state.getAdminClientId()).toBe('caller-client');
  });

  test('6: a value that is set after a load replaces the one of the profile', async () => {
    const state = newState();
    await loadConnectionProfileByHost({ host, state });
    state.setPreferredCredential('svcacct');
    state.setAllowInsecureConnection(false);
    state.setAuthenticationService('OtherLogin');

    expect(state.getPreferredCredential()).toBe('svcacct');
    expect(state.getAllowInsecureConnection()).toBe(false);
    expect(state.getAuthenticationService()).toBe('OtherLogin');
    expect(state.getIdmHost()).toBe(idmHost);
  });

  test('7: saving the loaded profile keeps what it holds', async () => {
    const before = readProfile(host);
    const state = newState();
    await loadConnectionProfileByHost({ host, state });
    await saveConnectionProfile({ host, state });
    const read = await getConnectionProfileByHost({ host, state: newState() });
    expect(read.idmHost).toBe(idmHost);
    for (const member of Object.keys(before)) {
      expect([member, readProfile(host)[member]]).toEqual([
        member,
        before[member],
      ]);
    }
  });

  test('8: a state made from the configuration of another keeps them to their host, and changes only its own', async () => {
    const state = newState();
    await loadConnectionProfileByHost({ host, state });

    const made = StateImpl(state.getState());
    expect(settingsOf(made)).toEqual(OF_THE_PROFILE);
    made.setHost(otherHost);
    expect(settingsOf(made)).toEqual(OF_NO_PROFILE);

    // a configuration that is given a value of its own takes that value
    const given = StateImpl({
      ...state.getState(),
      defaultCredential: 'svcacct',
    });
    expect(given.getPreferredCredential()).toBe('svcacct');

    const shallow = StateImpl({ ...state.getState() });
    shallow.setIdmHost('https://idm-caller.example.com/openidm');
    expect(state.getIdmHost()).toBe(idmHost);
  });
});
