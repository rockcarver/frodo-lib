/**
 * Unit tests for what a connection profile keeps about Identity Governance: only what was found out is saved, and only a stored
 * `true` is loaded. A `false` that a profile holds is not used, so that the login determines the status itself.
 *
 * Run with:
 *
 *        npm run test:only ConnectionProfileOps.isIga
 *
 * Real file I/O in a temporary directory, one `State` to save and a fresh one to load, no login and no request.
 */
import fs from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
// the package barrel first, as the other tests of this module do, so that the modules initialize in order
import '../index';
import StateImpl from '../shared/State';
import {
  loadConnectionProfileByHost,
  saveConnectionProfile,
} from './ConnectionProfileOps';

const HOST = 'https://openam-matrix.example.com/am';

let directory: string;
let profiles: string;
const savedIgaOverride = process.env.FRODO_IGA;

beforeEach(() => {
  delete process.env.FRODO_IGA;
  directory = fs.mkdtempSync(join(tmpdir(), 'frodo-profile-iga-'));
  profiles = join(directory, 'Connections.json');
});

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

afterAll(() => {
  if (savedIgaOverride !== undefined) process.env.FRODO_IGA = savedIgaOverride;
});

/** A state of a new process for the host, with the profiles of this test. */
function newState(deploymentType?: string, isIGA?: boolean) {
  const state = StateImpl({ host: HOST });
  state.setConnectionProfilesPath(profiles);
  state.setMasterKeyPath(join(directory, 'masterkey.key'));
  if (deploymentType !== undefined) state.setDeploymentType(deploymentType);
  if (isIGA !== undefined) state.setIsIGA(isIGA);
  return state;
}

const save = (deploymentType?: string, isIGA?: boolean) =>
  saveConnectionProfile({
    host: HOST,
    state: newState(deploymentType, isIGA),
  });

const saved = () => JSON.parse(fs.readFileSync(profiles, 'utf8'))[HOST];

const write = (profile: object) =>
  fs.writeFileSync(
    profiles,
    JSON.stringify({ [HOST]: { tenant: HOST, ...profile } })
  );

/** What a new process knows after it loaded the profile and, as a login does, found out that the deployment is Cloud. */
async function loaded(state = newState()) {
  await loadConnectionProfileByHost({ host: HOST, state });
  if (!state.getDeploymentType()) state.setDeploymentType('cloud');
  return state.getIsIGA();
}

describe('saving a connection profile', () => {
  test('a Cloud status that is not known is not saved, and a later process does not know it either', async () => {
    await save('cloud');

    expect(saved().deploymentType).toBe('cloud');
    expect(saved()).not.toHaveProperty('isIGA');
    await expect(loaded()).resolves.toBeUndefined();
  });

  test.each([
    [true, true],
    [false, undefined],
  ])(
    'a status that is known is saved: %p, and a later process takes it as %p',
    async (isIGA, taken) => {
      await save('cloud', isIGA);

      expect(saved().isIGA).toBe(isIGA);
      await expect(loaded()).resolves.toBe(taken);
    }
  );

  test.each([true, false])(
    'a save that does not know the status keeps the one that the profile holds: %p',
    async (isIGA) => {
      write({ deploymentType: 'cloud', isIGA });

      await save('cloud');

      expect(saved().isIGA).toBe(isIGA);
    }
  );

  test('a status from the environment variable is saved, as before', async () => {
    process.env.FRODO_IGA = 'true';
    try {
      await save('cloud');

      expect(saved().isIGA).toBe(true);
    } finally {
      delete process.env.FRODO_IGA;
    }
  });

  test.each(['forgeops', 'classic', undefined])(
    'a deployment type %s saves no status',
    async (deploymentType) => {
      await save(deploymentType, true);

      expect(saved()).not.toHaveProperty('isIGA');
    }
  );
});

describe('loading a connection profile', () => {
  test('a profile without a deployment type leaves the status unknown, for the login to find out', async () => {
    write({});

    await expect(loaded()).resolves.toBeUndefined();
  });

  test.each([true, false])(
    'a profile without a deployment type does not replace the status that the caller set: %p',
    async (isIGA) => {
      write({});

      await expect(loaded(newState(undefined, isIGA))).resolves.toBe(isIGA);
    }
  );

  test('a Cloud profile without a status leaves it unknown', async () => {
    write({ deploymentType: 'cloud' });

    await expect(loaded()).resolves.toBeUndefined();
  });

  test('a Cloud profile that holds `true` gives it', async () => {
    write({ deploymentType: 'cloud', isIGA: true });

    await expect(loaded()).resolves.toBe(true);
  });

  test.each([false, 'true', 'false', null, 0, 1])(
    'a Cloud profile that holds %p leaves the status unknown, for the login to determine',
    async (isIGA) => {
      write({ deploymentType: 'cloud', isIGA });

      await expect(loaded()).resolves.toBeUndefined();
    }
  );

  test('the status that the caller set wins over the one of the profile', async () => {
    write({ deploymentType: 'cloud', isIGA: false });

    await expect(loaded(newState(undefined, true))).resolves.toBe(true);
  });

  test('a stored `true` does not replace a status that the state knows', async () => {
    write({ deploymentType: 'cloud', isIGA: true });

    await expect(loaded(newState(undefined, false))).resolves.toBe(false);
  });

  test('the deployment type that the caller set wins over the one of the profile, and holds on every host', async () => {
    write({ deploymentType: 'cloud' });
    const state = newState('forgeops');

    await loadConnectionProfileByHost({ host: HOST, state });
    state.setHost('https://openam-zion.example.com/am');

    expect(state.getDeploymentType()).toBe('forgeops');
  });

  test.each(['forgeops', 'classic'])(
    'a %s profile has no Identity Governance, and keeps no status in the state',
    async (deploymentType) => {
      write({ deploymentType });
      const state = newState();

      await loadConnectionProfileByHost({ host: HOST, state });

      expect(state.getIsIGA()).toBe(false);
      state.setDeploymentType('cloud');
      expect(state.getIsIGA()).toBeUndefined();
    }
  );
});
