/**
 * Unit tests for what a login knows about Identity Governance. The list of service account scopes tells it. Where that list
 * cannot be read, or is empty, the status stays unknown: it is not taken for "no Identity Governance", so deletes leave what
 * Identity Governance provides, a connection profile does not keep it, and a later login reads again. A `false` that a
 * connection profile holds is not used: the login determines the status. The status of one tenant is not the status of
 * another that the same instance moves to.
 *
 * Run with:
 *
 *        npm run test:only AuthenticateOps.igaStatus
 *
 * The real login code against a fake AM in the test process, whose first reads of the scopes can answer 500.
 */
import fs from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import '../index';
import { startFakeAm, type FakeAm } from '../../test/support/fakeAm';
import FrodoLib from '../lib/FrodoLib';
import Constants from '../shared/Constants';
import { loadConnectionProfileByHost } from './ConnectionProfileOps';
import { createJwkRsa } from './JoseOps';

const IGA = { scope: Constants.AVAILABLE_SCOPES.IGAFullScope };
const IDM = { scope: 'fr:idm:*' };
const SCOPES = '/environment/scopes/service-accounts';
// one of the schedules that Identity Governance provides
const IGA_SCHEDULE = { _id: 'schedule/RefreshAllItems' };

const ams: FakeAm[] = [];
const directories: string[] = [];
const savedIgaOverride = process.env.FRODO_IGA;

beforeEach(() => {
  delete process.env.FRODO_IGA;
});

afterEach(async () => {
  await Promise.all(ams.splice(0).map((a) => a.close()));
  for (const directory of directories.splice(0))
    fs.rmSync(directory, { recursive: true, force: true });
});

afterAll(() => {
  if (savedIgaOverride !== undefined) process.env.FRODO_IGA = savedIgaOverride;
});

/** A service account instance for a fake tenant that keeps its connection profiles in a temporary directory. */
async function instanceFor(options: Parameters<typeof startFakeAm>[0]) {
  const am = await startFakeAm(options);
  ams.push(am);
  const directory = fs.mkdtempSync(join(tmpdir(), 'frodo-iga-status-'));
  directories.push(directory);
  const profiles = join(directory, 'Connections.json');
  const frodo = FrodoLib({ host: am.host, deploymentType: 'cloud' });
  frodo.state.setUseTokenCache(false);
  frodo.state.setConnectionProfilesPath(profiles);
  frodo.state.setMasterKeyPath(join(directory, 'masterkey.key'));
  frodo.state.setServiceAccountId('sa-1');
  frodo.state.setServiceAccountJwk(await createJwkRsa());
  /** The saved profile of a tenant; with no tenant named, the one of the instance is saved first. */
  const savedProfile = async (host?: string) => {
    if (host === undefined) {
      // a save reads the service account of the profile, which the fake tenant does not hold: it is saved without it
      frodo.state.setServiceAccountId(undefined);
      frodo.state.setServiceAccountJwk(undefined);
      await frodo.conn.saveConnectionProfile(am.host);
    }
    return JSON.parse(fs.readFileSync(profiles, 'utf8'))[host ?? am.host];
  };
  /** Loads a saved profile of the tenant that holds this status, as a login does before it logs in. */
  const loadProfile = async (isIGA: unknown) => {
    const tenant = { tenant: am.host, deploymentType: 'cloud', isIGA };
    fs.writeFileSync(profiles, JSON.stringify({ [am.host]: tenant }));
    const jwk = frodo.state.getServiceAccountJwk();
    await loadConnectionProfileByHost({ host: am.host, state: frodo.state });
    frodo.state.setServiceAccountId('sa-1');
    frodo.state.setServiceAccountJwk(jwk);
  };
  return { am, frodo, profiles, savedProfile, loadProfile };
}

/** Makes the access token of an instance about to expire, so that its next getTokens() logs in again. */
function expireCredentials(frodo: ReturnType<typeof FrodoLib>) {
  frodo.state.setBearerTokenMeta({
    ...frodo.state.getBearerTokenMeta(),
    expires: Date.now() + 1000,
  });
}

describe('a login that cannot read the service account scopes', () => {
  test('1: leaves the Identity Governance status unknown, so that a delete leaves what it provides', async () => {
    const { am, frodo } = await instanceFor({
      serviceAccountScopes: [IDM, IGA],
      failedServiceAccountScopeReads: 1,
    });

    await frodo.login.getTokens();

    expect(am.count(SCOPES)).toBeGreaterThan(0);
    expect(frodo.state.getIsIGA()).toBeUndefined();
    expect(frodo.idm.config.isBuiltInConfigEntity(IGA_SCHEDULE)).toBe(true);
  });

  test('2: saves no status in the connection profile', async () => {
    const { frodo, savedProfile } = await instanceFor({
      serviceAccountScopes: [IDM, IGA],
      failedServiceAccountScopeReads: 1,
    });

    await frodo.login.getTokens();
    const profile = await savedProfile();

    expect(profile.deploymentType).toBe('cloud');
    expect(profile).not.toHaveProperty('isIGA');
  });

  test.each([
    ['a tenant with Identity Governance', [IDM, IGA], true],
    ['a tenant without it', [IDM], false],
  ])(
    '3: is followed by a login that reads again and finds out: %s',
    async (_name, serviceAccountScopes, isIGA) => {
      const { frodo, savedProfile } = await instanceFor({
        serviceAccountScopes,
        // both reads of the first login fail: the one for Identity Governance and the one for PingFederate
        failedServiceAccountScopeReads: 2,
      });

      await frodo.login.getTokens();
      expect(frodo.state.getIsIGA()).toBeUndefined();
      expireCredentials(frodo);
      await frodo.login.getTokens();

      expect(frodo.state.getIsIGA()).toBe(isIGA);
      expect((await savedProfile()).isIGA).toBe(isIGA);
    }
  );
});

describe('a login with a connection profile', () => {
  test.each([
    ['the IGA scope is offered', [IDM, IGA], true],
    ['the IGA scope is not offered', [IDM], false],
  ])(
    'that holds `false` determines the status itself: %s',
    async (_name, serviceAccountScopes, isIGA) => {
      const { am, frodo, savedProfile, loadProfile } = await instanceFor({
        serviceAccountScopes,
      });
      await loadProfile(false);
      expect(frodo.state.getIsIGA()).toBeUndefined();

      await frodo.login.getTokens();

      expect(frodo.state.getIsIGA()).toBe(isIGA);
      expect(frodo.idm.config.isBuiltInConfigEntity(IGA_SCHEDULE)).toBe(isIGA);
      // the list is read once: the determinations of one login share it
      expect(am.count(SCOPES)).toBe(1);
      expect((await savedProfile()).isIGA).toBe(isIGA);
    }
  );

  test('that holds `false` leaves the status unknown when the scopes cannot be read, so that a delete keeps the items', async () => {
    const { frodo, loadProfile } = await instanceFor({
      serviceAccountScopes: [IDM, IGA],
      failedServiceAccountScopeReads: 2,
    });
    await loadProfile(false);

    await frodo.login.getTokens();

    expect(frodo.state.getIsIGA()).toBeUndefined();
    expect(frodo.idm.config.isBuiltInConfigEntity(IGA_SCHEDULE)).toBe(true);
  });

  test('that holds `true` gives it, whatever the list says', async () => {
    const { frodo, loadProfile } = await instanceFor({
      serviceAccountScopes: [IDM],
    });
    await loadProfile(true);

    await frodo.login.getTokens();

    expect(frodo.state.getIsIGA()).toBe(true);
  });
});

describe('an empty list of scopes', () => {
  test('says nothing about the tenant: the status stays unknown and is not saved', async () => {
    const { frodo, savedProfile } = await instanceFor({
      serviceAccountScopes: [],
    });

    await frodo.login.getTokens();

    expect(frodo.state.getIsIGA()).toBeUndefined();
    expect(frodo.idm.config.isBuiltInConfigEntity(IGA_SCHEDULE)).toBe(true);
    expect(await savedProfile()).not.toHaveProperty('isIGA');
  });
});

describe('a login after the state moved to another tenant', () => {
  /** An instance that logged in to a tenant without Identity Governance, and a second tenant that has it. */
  async function movedTo(options: Parameters<typeof startFakeAm>[0]) {
    const first = await instanceFor({ serviceAccountScopes: [IDM] });
    await first.frodo.login.getTokens();
    expect(first.frodo.state.getIsIGA()).toBe(false);
    const second = await startFakeAm(options);
    ams.push(second);
    return { ...first, second };
  }

  test('determines the status of that tenant, so that a delete keeps what Identity Governance provides', async () => {
    const { frodo, second } = await movedTo({
      serviceAccountScopes: [IDM, IGA],
    });

    frodo.state.setHost(second.host);
    expireCredentials(frodo);
    await frodo.login.getTokens();

    expect(second.count(SCOPES)).toBe(1);
    expect(frodo.state.getIsIGA()).toBe(true);
    expect(frodo.idm.config.isBuiltInConfigEntity(IGA_SCHEDULE)).toBe(true);
  });

  test('leaves the status unknown when the scopes of that tenant cannot be read', async () => {
    const { frodo, second } = await movedTo({
      serviceAccountScopes: [IDM, IGA],
      failedServiceAccountScopeReads: 2,
    });

    frodo.state.setHost(second.host);
    expireCredentials(frodo);
    await frodo.login.getTokens();

    expect(frodo.state.getIsIGA()).toBeUndefined();
    expect(frodo.idm.config.isBuiltInConfigEntity(IGA_SCHEDULE)).toBe(true);
  });

  test('saves no status of the first tenant in the profile of the second', async () => {
    const { frodo, savedProfile, second } = await movedTo({});

    frodo.state.setHost(second.host);
    frodo.state.setServiceAccountId(undefined);
    frodo.state.setServiceAccountJwk(undefined);
    await frodo.conn.saveConnectionProfile(second.host);

    expect(frodo.state.getIsIGA()).toBeUndefined();
    await expect(savedProfile(second.host)).resolves.not.toHaveProperty(
      'isIGA'
    );
  });

  test.each([
    ['holds `true`', true, true],
    ['holds `false`', false, undefined],
    ['holds no status', undefined, undefined],
  ])(
    'takes from a profile of that tenant which %s only its own status',
    async (_name, stored, taken) => {
      const { frodo, profiles, second } = await movedTo({});
      const tenant = {
        tenant: second.host,
        deploymentType: 'cloud',
        isIGA: stored,
      };
      fs.writeFileSync(profiles, JSON.stringify({ [second.host]: tenant }));

      await loadConnectionProfileByHost({
        host: second.host,
        state: frodo.state,
      });

      expect(frodo.state.getIsIGA()).toBe(taken);
    }
  );
});

describe('a login after the state moved from a host of another deployment type', () => {
  /** A Cloud tenant with Identity Governance, and the profile of it, which holds no type: the login has to detect it. */
  async function cloudTenant(profiles: string, deploymentType?: string) {
    const am = await startFakeAm({
      serviceAccountScopes: [IDM, IGA],
      authorizationCode: 'code-cloud',
    });
    ams.push(am);
    fs.writeFileSync(
      profiles,
      JSON.stringify({ [am.host]: { tenant: am.host, deploymentType } })
    );
    return am;
  }

  /** Logs in with a user name and password. */
  async function userLogin(frodo: ReturnType<typeof FrodoLib>) {
    frodo.state.setUsername('someone');
    frodo.state.setPassword('password');
    await frodo.login.getTokens();
  }

  /** An instance whose login to a first host detected that it is a classic deployment. */
  async function onClassic() {
    const classic = await am({});
    const frodo = FrodoLib({ host: classic.host });
    frodo.state.setUseTokenCache(false);
    const directory = fs.mkdtempSync(join(tmpdir(), 'frodo-iga-moved-'));
    directories.push(directory);
    const profiles = join(directory, 'Connections.json');
    frodo.state.setConnectionProfilesPath(profiles);
    frodo.state.setMasterKeyPath(join(directory, 'masterkey.key'));
    await userLogin(frodo);
    expect(frodo.state.getDeploymentType()).toBe('classic');
    return { frodo, profiles };
  }

  test('logs in with the service account of a Cloud host, and a delete keeps what Identity Governance provides', async () => {
    const { frodo, profiles } = await onClassic();
    const cloud = await cloudTenant(profiles, 'cloud');

    await loadConnectionProfileByHost({ host: cloud.host, state: frodo.state });
    frodo.state.setServiceAccountId('sa-1');
    frodo.state.setServiceAccountJwk(await createJwkRsa());
    await frodo.login.getTokens();

    expect(frodo.state.getDeploymentType()).toBe('cloud');
    expect(frodo.state.getIsIGA()).toBe(true);
    expect(frodo.idm.config.isBuiltInConfigEntity(IGA_SCHEDULE)).toBe(true);
  });

  test('detects the type of a host whose profile holds none', async () => {
    const { frodo, profiles } = await onClassic();
    const cloud = await cloudTenant(profiles);

    await loadConnectionProfileByHost({ host: cloud.host, state: frodo.state });
    expect(frodo.state.getDeploymentType()).toBeUndefined();
    await userLogin(frodo);

    expect(frodo.state.getDeploymentType()).toBe('cloud');
    expect(frodo.idm.config.isBuiltInConfigEntity(IGA_SCHEDULE)).toBe(true);
  });

  test('uses the admin client of the detected type, not the one of the first host', async () => {
    const forgeops = await am({ authorizationCode: 'code-forgeops' });
    const frodo = forgeopsUserInstance(forgeops.host);
    await frodo.login.getTokens();
    const directory = fs.mkdtempSync(join(tmpdir(), 'frodo-iga-moved-'));
    directories.push(directory);
    const profiles = join(directory, 'Connections.json');
    frodo.state.setConnectionProfilesPath(profiles);
    frodo.state.setMasterKeyPath(join(directory, 'masterkey.key'));
    // the type of the first host came from its profile, so it is not the type of the next one
    frodo.state.setDeploymentType('forgeops', true);
    const cloud = await cloudTenant(profiles);

    await loadConnectionProfileByHost({ host: cloud.host, state: frodo.state });
    await userLogin(frodo);

    expect(frodo.state.getDeploymentType()).toBe('cloud');
    const clientIds = cloud
      .bodies('/authorize')
      .map((body) => new URLSearchParams(body).get('client_id'));
    expect(clientIds).toEqual(['idmAdminClient', 'idmAdminClient']);
  });
});

/** A fake AM that is closed after the test. */
async function am(options: Parameters<typeof startFakeAm>[0]) {
  const started = await startFakeAm(options);
  ams.push(started);
  return started;
}

/** A ForgeOps instance that logs in with a user name and password. */
function forgeopsUserInstance(host: string) {
  const frodo = FrodoLib({ host, deploymentType: 'forgeops' });
  frodo.state.setUseTokenCache(false);
  frodo.state.setUsername('someone');
  frodo.state.setPassword('password');
  return frodo;
}

describe('the type of a deployment after a login, on another host', () => {
  const OTHER = 'https://openam-zion.example.com/am';

  /** A classic tenant with a saved profile under an alias, and a state that is given the alias and the user. */
  async function aliasOfClassic() {
    const classic = await am({});
    const directory = fs.mkdtempSync(join(tmpdir(), 'frodo-iga-alias-'));
    directories.push(directory);
    const profiles = join(directory, 'Connections.json');
    const profile = {
      tenant: classic.host,
      alias: 'zz-alias',
      deploymentType: 'classic',
    };
    fs.writeFileSync(profiles, JSON.stringify({ [classic.host]: profile }));
    const frodo = FrodoLib({ host: 'zz-alias' });
    frodo.state.setUseTokenCache(false);
    frodo.state.setConnectionProfilesPath(profiles);
    frodo.state.setMasterKeyPath(join(directory, 'masterkey.key'));
    frodo.state.setUsername('someone');
    frodo.state.setPassword('password');
    return frodo;
  }

  test('a type that the profile of an alias gave is not kept', async () => {
    const frodo = await aliasOfClassic();

    await frodo.login.getTokens();
    expect(frodo.state.getDeploymentType()).toBe('classic');
    frodo.state.setHost(OTHER);

    expect(frodo.state.getDeploymentType()).toBeUndefined();
  });

  test('a type that the caller set is kept, also when the profile of an alias holds the same', async () => {
    const frodo = await aliasOfClassic();
    frodo.state.setDeploymentType('classic');

    await frodo.login.getTokens();
    frodo.state.setHost(OTHER);

    expect(frodo.state.getDeploymentType()).toBe('classic');
  });

  test('a type that the instance was made with is kept after a login', async () => {
    const forgeops = await am({ authorizationCode: 'code-forgeops' });
    const frodo = forgeopsUserInstance(forgeops.host);

    await frodo.login.getTokens();
    frodo.state.setHost(OTHER);

    expect(frodo.state.getDeploymentType()).toBe('forgeops');
  });
});
