/**
 * Unit tests for what a login knows about Identity Governance when the list of service account scopes, which tells it, cannot
 * be read: the status stays unknown. It is not taken for "no Identity Governance", so deletes leave what Identity Governance
 * provides, a connection profile does not keep it, and a later login reads again.
 *
 * Run with:
 *
 *        npm run test:only AuthenticateOps.igaStatus
 *
 * The real login code against a fake AM in the test process whose first reads of the scopes answer 500.
 */
import fs from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import '../index';
import { startFakeAm, type FakeAm } from '../../test/support/fakeAm';
import FrodoLib from '../lib/FrodoLib';
import Constants from '../shared/Constants';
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
  const savedProfile = async () => {
    // a save reads the service account of the profile, which the fake tenant does not hold: the profile is saved without it
    frodo.state.setServiceAccountId(undefined);
    frodo.state.setServiceAccountJwk(undefined);
    await frodo.conn.saveConnectionProfile(am.host);
    return JSON.parse(fs.readFileSync(profiles, 'utf8'))[am.host];
  };
  return { am, frodo, savedProfile };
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
