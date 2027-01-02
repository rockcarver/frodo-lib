/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ConnectionProfileOps.automaticSave
 *
 * A save that nobody asked for, like the one after a sign-in, writes no value that only an environment variable gives. A
 * save that is asked for does, and so does every save for what a caller or the profile put into the state. All values are
 * made up, and every variable is put back after each test.
 *
 * Hermetic: a temporary directory per test with a master key that the test writes, no network, nothing under the real
 * frodo home.
 */
import { generateKeyPairSync } from 'crypto';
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

const amsterKey = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString();

const VARIABLES: Record<string, string> = {
  FRODO_IDM_HOST: 'https://idm-variable.example.com/openidm',
  FRODO_USERNAME: 'variable-user',
  FRODO_PASSWORD: 'made-up-password',
  FRODO_LOG_KEY: 'variable-log-key',
  FRODO_LOG_SECRET: 'made-up-log-secret',
  FRODO_SA_ID: 'variable-account',
  FRODO_SA_JWK: '{"kty":"RSA","kid":"variable"}',
  FRODO_AMSTER_PRIVATE_KEY: amsterKey,
  FRODO_AUTHENTICATION_SERVICE: 'VariableLogin',
  FRODO_LOGIN_CLIENT_ID: 'variable-client',
  FRODO_LOGIN_REDIRECT_URI: 'https://openam-matrix.example.com/variable.html',
  FRODO_PINGONE_ENV_ID: 'variable-pingone-env-id',
  FRODO_PINGONE_REGION: 'NA',
  FRODO_PINGONE_CLIENT_ID: 'variable-pingone-client-id',
  FRODO_PINGONE_CLIENT_SECRET: 'made-up-pingone-client-secret',
};

/** The members of a saved profile that hold what the variables give. */
const MEMBERS = [
  'idmHost',
  'username',
  'encodedPassword',
  'logApiKey',
  'encodedLogApiSecret',
  'svcacctId',
  'encodedSvcacctJwk',
  'encodedAmsterPrivateKey',
  'authenticationService',
  'adminClientId',
  'adminClientRedirectUri',
  'pingOneEnvironmentId',
  'pingOneRegion',
  'pingOneClientId',
  'encodedPingOneClientSecret',
];

describe('what only an environment variable gives', () => {
  const before: Record<string, string> = {};
  const names = [...Object.keys(VARIABLES), 'FRODO_IGA', 'FRODO_MASTER_KEY'];
  let directory: string;
  let filename: string;
  let keyFile: string;

  function newState(): State {
    const state = StateImpl({ host });
    state.setConnectionProfilesPath(filename);
    state.setMasterKeyPath(keyFile);
    // this test is not about the rule on upper environments: no host here is signed in to
    state.setAllowLocalMasterKey(true);
    return state;
  }

  const readProfile = () => JSON.parse(fs.readFileSync(filename, 'utf8'))[host];

  const setVariables = (variables = VARIABLES) =>
    Object.assign(process.env, variables);

  beforeEach(() => {
    for (const name of names) {
      before[name] = process.env[name];
      delete process.env[name];
    }
    directory = fs.mkdtempSync(join(tmpdir(), 'frodo-automatic-save-'));
    filename = join(directory, 'Connections.json');
    keyFile = join(directory, 'masterkey.key');
    fs.writeFileSync(keyFile, 'test-only-master-key');
    fs.writeFileSync(filename, JSON.stringify({ [host]: {} }));
  });

  afterEach(() => {
    for (const name of names) {
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
    }
    fs.rmSync(directory, { recursive: true, force: true });
  });

  test('1: a save that nobody asked for writes none of it', async () => {
    setVariables();
    await saveConnectionProfile({ host, automatic: true, state: newState() });
    const profile = readProfile();
    for (const member of MEMBERS) {
      expect([member, profile[member]]).toEqual([member, undefined]);
    }
  });

  test('2: a save that is asked for writes all of it', async () => {
    setVariables();
    await saveConnectionProfile({ host, state: newState() });
    const profile = readProfile();
    for (const member of MEMBERS) {
      expect([member, !!profile[member]]).toEqual([member, true]);
    }
  });

  test('3: what a caller set is written, also where a variable is set', async () => {
    setVariables();
    const state = newState();
    state.setIdmHost(VARIABLES.FRODO_IDM_HOST);
    state.setUsername('neo');
    state.setPassword('typed-password');
    state.setLogApiKey('typed-log-key');
    state.setLogApiSecret('typed-log-secret');
    state.setServiceAccountId('typed-account');
    state.setServiceAccountJwk({ kty: 'RSA', kid: 'typed' } as never);
    state.setAmsterPrivateKey(amsterKey);
    state.setAuthenticationService('TypedLogin');
    state.setAdminClientId('typed-client');
    state.setAdminClientRedirectUri('https://openam-matrix.example.com/typed');
    state.setPingOneEnvironmentId('typed-pingone-env-id');
    state.setPingOneRegion('EU');
    state.setPingOneClientId('typed-pingone-client-id');
    state.setPingOneClientSecret('typed-pingone-client-secret');

    await saveConnectionProfile({ host, automatic: true, state });

    const saved = await getConnectionProfileByHost({ host, state: newState() });
    expect(saved).toMatchObject({
      idmHost: VARIABLES.FRODO_IDM_HOST,
      username: 'neo',
      password: 'typed-password',
      logApiKey: 'typed-log-key',
      logApiSecret: 'typed-log-secret',
      svcacctId: 'typed-account',
      svcacctJwk: { kty: 'RSA', kid: 'typed' },
      amsterPrivateKey: amsterKey,
      authenticationService: 'TypedLogin',
      adminClientId: 'typed-client',
      adminClientRedirectUri: 'https://openam-matrix.example.com/typed',
      pingOneEnvironmentId: 'typed-pingone-env-id',
      pingOneRegion: 'EU',
      pingOneClientId: 'typed-pingone-client-id',
      pingOneClientSecret: 'typed-pingone-client-secret',
    });
  });

  test('4: a profile keeps its values, and the variables still go ahead of them', async () => {
    const first = newState();
    first.setUsername('neo');
    first.setIdmHost('https://idm-matrix.example.com/openidm');
    first.setAdminClientId('profile-client');
    first.setAdminClientRedirectUri(
      'https://openam-matrix.example.com/profile'
    );
    first.setAuthenticationService('ProfileLogin');
    await saveConnectionProfile({ host, state: first });
    const profile = readProfile();

    setVariables();
    const state = newState();
    await loadConnectionProfileByHost({ host, state });
    expect(state.getIdmHost()).toEqual(VARIABLES.FRODO_IDM_HOST);
    expect(state.getAdminClientId()).toEqual(VARIABLES.FRODO_LOGIN_CLIENT_ID);
    expect(state.getAdminClientRedirectUri()).toEqual(
      VARIABLES.FRODO_LOGIN_REDIRECT_URI
    );
    expect(state.getAuthenticationService()).toEqual(
      VARIABLES.FRODO_AUTHENTICATION_SERVICE
    );

    await saveConnectionProfile({ host, automatic: true, state });
    expect(readProfile()).toEqual(profile);
  });

  test.each([
    ['FRODO_SA_JWK', 'the ID that the caller set'],
    ['FRODO_SA_ID', 'the key that the caller set'],
  ])(
    '5: an account of which %s gives one part is not written',
    async (variable) => {
      const first = newState();
      first.setServiceAccountId('profile-account');
      first.setServiceAccountJwk({ kty: 'RSA', kid: 'profile' } as never);
      await saveConnectionProfile({ host, state: first });
      const profile = readProfile();

      process.env[variable] = VARIABLES[variable];
      const state = newState();
      if (variable === 'FRODO_SA_JWK') {
        state.setServiceAccountId('typed-account');
      } else {
        state.setServiceAccountJwk({ kty: 'RSA', kid: 'typed' } as never);
      }
      await saveConnectionProfile({ host, automatic: true, state });
      expect(readProfile()).toEqual(profile);
    }
  );

  test.each([
    [
      'FRODO_PINGONE_ENV_ID',
      'the region, the client ID and the secret that the caller set',
    ],
    [
      'FRODO_PINGONE_REGION',
      'the environment ID, the client ID and the secret that the caller set',
    ],
    [
      'FRODO_PINGONE_CLIENT_ID',
      'the environment ID, the region and the secret that the caller set',
    ],
    [
      'FRODO_PINGONE_CLIENT_SECRET',
      'the environment ID, the region and the client ID that the caller set',
    ],
  ])(
    '6: a PingOne platform connection of which %s gives one part is not written',
    async (variable) => {
      const first = newState();
      first.setPingOneEnvironmentId('profile-pingone-env-id');
      first.setPingOneRegion('NA');
      first.setPingOneClientId('profile-pingone-client-id');
      first.setPingOneClientSecret('profile-pingone-client-secret');
      await saveConnectionProfile({ host, state: first });
      const profile = readProfile();

      process.env[variable] = VARIABLES[variable];
      const state = newState();
      if (variable !== 'FRODO_PINGONE_ENV_ID') {
        state.setPingOneEnvironmentId('typed-pingone-env-id');
      }
      if (variable !== 'FRODO_PINGONE_REGION') {
        state.setPingOneRegion('EU');
      }
      if (variable !== 'FRODO_PINGONE_CLIENT_ID') {
        state.setPingOneClientId('typed-pingone-client-id');
      }
      if (variable !== 'FRODO_PINGONE_CLIENT_SECRET') {
        state.setPingOneClientSecret('typed-pingone-client-secret');
      }
      await saveConnectionProfile({ host, automatic: true, state });
      expect(readProfile()).toEqual(profile);
    }
  );

  test('6b: an explicit region next to an environment ID that only the variable gives is not written either, and the saved region, environment, client ID and secret are all kept as they were (N3)', async () => {
    const first = newState();
    first.setPingOneEnvironmentId('profile-pingone-env-id');
    first.setPingOneRegion('NA');
    first.setPingOneClientId('profile-pingone-client-id');
    first.setPingOneClientSecret('profile-pingone-client-secret');
    await saveConnectionProfile({ host, state: first });
    const profile = readProfile();

    process.env.FRODO_PINGONE_ENV_ID = VARIABLES.FRODO_PINGONE_ENV_ID;
    const state = newState();
    // the caller set a new region, without touching the environment ID, the client ID or the secret this run
    state.setPingOneRegion('EU');
    await saveConnectionProfile({ host, automatic: true, state });

    // nothing of the PingOne connection changed: the region is not paired with the environment ID of the variable
    expect(readProfile()).toEqual(profile);
    expect(readProfile().pingOneRegion).toEqual('NA');
  });

  test('7: the client ID of a browser login that the variable gave is not written', async () => {
    process.env.FRODO_LOGIN_CLIENT_ID = 'variable-client';
    const state = newState();
    state.setPreferredCredential('browser');
    // a login without a client ID of its own takes the one of the variable
    state.setBrowserLoginClientId(state.getAdminClientId(), true);
    await saveConnectionProfile({ host, automatic: true, state });
    expect(readProfile().browserLoginClientId).toBeUndefined();

    state.setBrowserLoginClientId('other-client', true);
    await saveConnectionProfile({ host, automatic: true, state });
    expect(readProfile().browserLoginClientId).toEqual('other-client');
  });

  test('8: the Amster key of the variable is given and not put into the state', () => {
    process.env.FRODO_AMSTER_PRIVATE_KEY = amsterKey;
    const state = newState();
    expect(state.getAmsterPrivateKey()).toContain('PRIVATE KEY');
    expect(state.getState().amsterPrivateKey).toBeUndefined();
    delete process.env.FRODO_AMSTER_PRIVATE_KEY;
    expect(state.getAmsterPrivateKey()).toBeUndefined();
  });

  test('9: the Identity Governance status of the variable is not written', async () => {
    process.env.FRODO_IGA = 'true';
    const state = newState();
    state.setDeploymentType('cloud');
    await saveConnectionProfile({ host, automatic: true, state });
    expect(readProfile().isIGA).toBeUndefined();
    await saveConnectionProfile({ host, state });
    expect(readProfile().isIGA).toBe(true);
  });
});
