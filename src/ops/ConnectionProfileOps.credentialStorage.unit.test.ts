/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ConnectionProfileOps.credentialStorage
 *
 * The rule about saving credentials: an upper environment of Cloud (any but
 * development and other, and one that cannot be read) does not store them while
 * the master key that encrypts them is a file on the local disk. Every writer of
 * the connection profiles applies it. All values are made up.
 *
 * Hermetic: a temporary frodo home and profiles file per test with a master key
 * that the test writes, and a fake tenant on the loopback interface that answers
 * the environment info endpoint; nothing under the real frodo home.
 */
import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import { homedir, tmpdir } from 'os';
import { join } from 'path';
import { jest } from '@jest/globals';
import '../index';
import StateImpl, { State } from '../shared/State';
import {
  addAdditionalServiceAccount,
  addNewServiceAccount,
  readCredentialStoragePolicy,
  readStoredCredentialExposure,
  saveConnectionProfile,
} from './ConnectionProfileOps';
import {
  environmentNameOf,
  isUpperEnvironment,
  readMasterKeyLocation,
} from './internal/CredentialStorage';

const jwk = { kty: 'RSA', n: 'made-up', e: 'AQAB', d: 'made-up' } as any;

/** What the fake tenant answers, and what it was asked. */
let info: unknown;
let infoStatus: number;
// another answer than the JSON of the environment info: a web page, or no answer at all
let infoInstead: 'page' | 'hang up' | undefined;
const requests: string[] = [];
let server: http.Server;
let host: string;

beforeAll(async () => {
  server = http.createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    if (request.url === '/environment/info') {
      if (infoInstead === 'hang up') {
        request.socket.destroy();
        return;
      }
      if (infoInstead === 'page') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end('<!doctype html><title>Sign in</title>');
        return;
      }
      response.writeHead(infoStatus, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(info));
      return;
    }
    response.writeHead(404, { 'Content-Type': 'application/json' });
    response.end('{}');
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  host = `http://127.0.0.1:${(server.address() as AddressInfo).port}/am`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const VARIABLES = [
  'FRODO_MASTER_KEY',
  'FRODO_MASTER_KEY_PATH',
  'FRODO_PASSWORD',
  'FRODO_SA_ID',
  'FRODO_SA_JWK',
  'FRODO_LOG_KEY',
  'FRODO_LOG_SECRET',
];
const original: Record<string, string | undefined> = {};
const platform = Object.getOwnPropertyDescriptor(process, 'platform');
/** `process.platform` is read only, but can be defined anew. */
const setPlatform = (value: string) =>
  Object.defineProperty(process, 'platform', { ...platform, value });
let home: string;
let filename: string;
let keyFile: string;

beforeEach(() => {
  for (const name of VARIABLES) {
    original[name] = process.env[name];
    delete process.env[name];
  }
  home = fs.mkdtempSync(join(tmpdir(), 'frodo-credential-storage-'));
  filename = join(home, 'Connections.json');
  keyFile = join(home, 'key');
  fs.writeFileSync(keyFile, 'test-only-master-key');
  info = tier('uat2', 'staging');
  infoStatus = 200;
  infoInstead = undefined;
  requests.length = 0;
});

afterEach(() => {
  jest.restoreAllMocks();
  Object.defineProperty(process, 'platform', platform);
  for (const name of VARIABLES) {
    if (original[name] === undefined) delete process.env[name];
    else process.env[name] = original[name];
  }
  fs.rmSync(home, { recursive: true, force: true });
});

/** The answer of the environment info endpoint. */
function tier(tierDisplayName: string, name = tierDisplayName) {
  return { tier: name, promotionTierInfo: { tierDisplayName, tiers: [name] } };
}

/** A state of a Cloud tenant that signed in, unless said otherwise. */
function newState({
  deploymentType = 'cloud',
  signedIn = true,
}: { deploymentType?: string; signedIn?: boolean } = {}): State {
  const state = StateImpl({ host });
  state.setConnectionProfilesPath(filename);
  state.setMasterKeyPath(keyFile);
  if (deploymentType) state.setDeploymentType(deploymentType);
  if (signedIn) {
    state.setCookieName('session');
    state.setUserSessionTokenMeta({
      tokenId: 'made-up-session',
      successUrl: '',
      realm: '/',
      expires: Date.now() + 3600000,
    });
  }
  return state;
}

/** A state that holds what `conn save` with a user name and password holds. */
function withPassword(
  options?: Parameters<typeof newState>[0],
  password = 'made-up-password'
): State {
  const state = newState(options);
  state.setUsername('neo');
  state.setPassword(password);
  return state;
}

const profiles = () =>
  fs.existsSync(filename) ? JSON.parse(fs.readFileSync(filename, 'utf8')) : {};
const profile = () => profiles()[host];

/** A profile as it was saved before the rule: with what it holds, and no acceptance and no name of its environment. */
async function legacyProfile(state = withPassword()): Promise<void> {
  state.setAllowLocalMasterKey(true);
  await saveConnectionProfile({ host, state });
  const saved = profiles();
  delete saved[host].tierDisplayName;
  delete saved[host].allowLocalMasterKey;
  fs.writeFileSync(filename, JSON.stringify(saved));
  requests.length = 0;
}

async function refusalOf(action: Promise<unknown>) {
  try {
    await action;
  } catch (error) {
    return error;
  }
  throw new Error('nothing was refused');
}

describe('the name of an environment', () => {
  test('is the tier display name of the promotion tier, else the tier', () => {
    expect(environmentNameOf(tier('uat2', 'staging'))).toBe('uat2');
    expect(environmentNameOf({ tier: 'production' })).toBe('production');
    expect(
      environmentNameOf({
        tier: 'other',
        promotionTierInfo: { tierDisplayName: '' },
      })
    ).toBe('other');
    expect(environmentNameOf({})).toBeUndefined();
    expect(environmentNameOf(null)).toBeUndefined();
    expect(environmentNameOf({ tier: 7 })).toBeUndefined();
  });

  test('takes nothing from a polluted prototype', () => {
    (Object.prototype as any).tier = 'development';
    try {
      expect(environmentNameOf({})).toBeUndefined();
    } finally {
      delete (Object.prototype as any).tier;
    }
  });

  test('is an upper one for any but development and other, and when it is not known', () => {
    for (const name of ['development', 'other', 'Development']) {
      expect(isUpperEnvironment(name)).toBe(false);
    }
    for (const name of [
      'uat',
      'uat2',
      'staging',
      'production',
      'sandbox',
      '',
      undefined,
    ]) {
      expect(isUpperEnvironment(name)).toBe(true);
    }
  });
});

describe('where the master key is', () => {
  // the home of the tests is a temporary one, see test/jest-no-real-home.setup.js
  const homeKey = () => {
    fs.mkdirSync(join(homedir(), '.frodo'), { recursive: true });
    return join(homedir(), '.frodo', 'masterkey.key');
  };
  afterEach(() => {
    fs.rmSync(join(homedir(), '.frodo', 'masterkey.key'), { force: true });
  });

  const onFileSystem = (type: number, system = 'linux') => {
    setPlatform(system);
    jest.spyOn(fs, 'statfsSync').mockReturnValue({ type } as any);
  };

  test('is elsewhere when FRODO_MASTER_KEY gives it and the frodo home holds no copy', () => {
    process.env.FRODO_MASTER_KEY = 'made-up-key';
    expect(readMasterKeyLocation(newState())).toBe('environment');
    fs.writeFileSync(homeKey(), 'another-key');
    expect(readMasterKeyLocation(newState())).toBe('environment');
  });

  test('is on the local disk when the frodo home holds the value of FRODO_MASTER_KEY', () => {
    process.env.FRODO_MASTER_KEY = 'made-up-key';
    fs.writeFileSync(homeKey(), 'made-up-key\n');
    expect(readMasterKeyLocation(newState())).toBe('local-disk');
  });

  test('is on the local disk for a key file that FRODO_MASTER_KEY_PATH names on a disk', () => {
    process.env.FRODO_MASTER_KEY_PATH = keyFile;
    const state = newState();
    state.setMasterKeyPath(undefined);
    expect(readMasterKeyLocation(state)).toBe('local-disk');
  });

  test.each([
    ['tmpfs', 0x01021994],
    ['ramfs', 0x858458f6],
    ['ramfs as a 32-bit system reads it', 0x858458f6 - 0x100000000],
  ])('is elsewhere for a key file on %s on Linux', (_name, type) => {
    onFileSystem(type);
    expect(readMasterKeyLocation(newState())).toBe('memory-file-system');
  });

  test('is on the local disk on any other file system, and on another system', () => {
    onFileSystem(0xef53);
    expect(readMasterKeyLocation(newState())).toBe('local-disk');
    jest.restoreAllMocks();
    onFileSystem(0x01021994, 'darwin');
    expect(readMasterKeyLocation(newState())).toBe('local-disk');
  });

  test('asks the folder where a key file that is not there would be made', () => {
    onFileSystem(0x01021994);
    const state = newState();
    state.setMasterKeyPath(join(home, 'mounted', 'key'));
    expect(readMasterKeyLocation(state)).toBe('memory-file-system');
    expect(fs.statfsSync).toHaveBeenCalledWith(home, { bigint: true });
  });

  /** A folder that lives in memory, as a mounted secret does, on a computer whose other folders are on a disk. */
  const mounted = () => {
    const folder = join(home, 'mounted');
    fs.mkdirSync(folder, { recursive: true });
    setPlatform('linux');
    jest.spyOn(fs, 'statfsSync').mockImplementation(
      (file) =>
        ({
          type: String(file).startsWith(folder) ? 0x01021994n : 0xef53n,
        }) as any
    );
    return folder;
  };

  /** A state whose key file is the mounted one. */
  const mountedKey = (folder: string, key = 'made-up-key') => {
    const file = join(folder, 'masterkey.key');
    fs.writeFileSync(file, key);
    const state = newState();
    state.setMasterKeyPath(file);
    return state;
  };

  test('is on the local disk for a mounted key that the frodo home holds a copy of', () => {
    const state = mountedKey(mounted());
    fs.writeFileSync(homeKey(), 'made-up-key\n');
    expect(readMasterKeyLocation(state)).toBe('local-disk');
    fs.writeFileSync(homeKey(), 'another-made-up-key');
    expect(readMasterKeyLocation(state)).toBe('memory-file-system');
  });

  test('is elsewhere when the frodo home only links to the mounted key', () => {
    const folder = mounted();
    const state = mountedKey(folder);
    fs.symlinkSync(join(folder, 'masterkey.key'), homeKey());
    expect(readMasterKeyLocation(state)).toBe('memory-file-system');
  });

  test('is on the local disk for a mounted key when the copy of the frodo home cannot be read', () => {
    const state = mountedKey(mounted());
    fs.mkdirSync(homeKey(), { recursive: true });
    try {
      expect(readMasterKeyLocation(state)).toBe('local-disk');
    } finally {
      fs.rmdirSync(homeKey());
    }
  });

  test('is on the local disk when the file of FRODO_MASTER_KEY_PATH on a disk holds the value of FRODO_MASTER_KEY', () => {
    process.env.FRODO_MASTER_KEY = 'made-up-key';
    process.env.FRODO_MASTER_KEY_PATH = keyFile;
    const state = newState();
    state.setMasterKeyPath(undefined);
    fs.writeFileSync(keyFile, 'made-up-key\n');
    expect(readMasterKeyLocation(state)).toBe('local-disk');
    fs.writeFileSync(keyFile, 'another-made-up-key');
    expect(readMasterKeyLocation(state)).toBe('environment');
  });

  test('is elsewhere for FRODO_MASTER_KEY with the same value in a mounted file', () => {
    const file = join(mounted(), 'masterkey.key');
    fs.writeFileSync(file, 'made-up-key');
    process.env.FRODO_MASTER_KEY = 'made-up-key';
    process.env.FRODO_MASTER_KEY_PATH = file;
    const state = newState();
    state.setMasterKeyPath(undefined);
    expect(readMasterKeyLocation(state)).toBe('environment');
  });

  test('keeps an upper environment from saving next to the copy of a mounted key', async () => {
    const state = mountedKey(mounted());
    state.setUsername('neo');
    state.setPassword('made-up-password');
    fs.writeFileSync(homeKey(), 'made-up-key');
    const error: any = await refusalOf(saveConnectionProfile({ host, state }));
    expect(error.code).toBe('CREDENTIAL_STORAGE_REFUSED');
    expect(profiles()).toEqual({});
  });

  test('is on the local disk when the file system cannot be asked', () => {
    setPlatform('linux');
    jest.spyOn(fs, 'statfsSync').mockImplementation(() => {
      throw new Error('not here');
    });
    expect(readMasterKeyLocation(newState())).toBe('local-disk');
  });
});

describe('a save of a new connection', () => {
  test.each([
    ['uat2', 'staging'],
    ['uat', 'staging'],
    ['staging', 'staging'],
    ['production', 'production'],
  ])(
    'is refused for the environment %s with the key on the local disk, and writes nothing',
    async (display, name) => {
      info = tier(display, name);
      const error: any = await refusalOf(
        saveConnectionProfile({ host, state: withPassword() })
      );
      expect(error.code).toBe('CREDENTIAL_STORAGE_REFUSED');
      expect(error.credentialStorage).toMatchObject({
        refused: true,
        environment: display,
        credentials: ['user'],
        masterKey: 'local-disk',
      });
      expect(error.message).toContain(`'${display}'`);
      // a message of the library names no option and no command of an interface
      expect(error.message).not.toMatch(/--|verbose|option|flag|frodo /);
      expect(error.message).not.toContain('made-up-password');
      expect(profiles()).toEqual({});
    }
  );

  test.each(['development', 'other'])(
    'stores the password and the name of the environment %s',
    async (name) => {
      info = tier(name);
      await saveConnectionProfile({ host, state: withPassword() });
      expect(profile().encodedPassword).toBeDefined();
      expect(profile().tierDisplayName).toBe(name);
      expect(profile().allowLocalMasterKey).toBeUndefined();
    }
  );

  test('is refused when the environment info cannot be read', async () => {
    infoStatus = 500;
    const error: any = await refusalOf(
      saveConnectionProfile({ host, state: withPassword() })
    );
    expect(error.code).toBe('CREDENTIAL_STORAGE_REFUSED');
    expect(error.credentialStorage.environment).toBeUndefined();
    expect(profiles()).toEqual({});
  });

  test('is refused without a sign-in, and asks the host nothing', async () => {
    await refusalOf(
      saveConnectionProfile({
        host,
        state: withPassword({ signedIn: false }),
      })
    );
    expect(requests).toEqual([]);
    expect(profiles()).toEqual({});
  });

  test('is refused without a sign-in and without a known deployment type', async () => {
    const error: any = await refusalOf(
      saveConnectionProfile({
        host,
        state: withPassword({ signedIn: false, deploymentType: '' }),
      })
    );
    expect(error.code).toBe('CREDENTIAL_STORAGE_REFUSED');
  });

  test('a token without the AM scope is not exchanged for another credential to read the environment', async () => {
    const state = withPassword({ signedIn: false });
    state.setUseBearerTokenForAmApis(true);
    state.setBearerTokenMeta({
      access_token: 'made-up-token',
      scope: 'fr:idm:*',
      expires: Date.now() + 3600000,
    } as any);
    const escalate = jest.fn(async () => true);
    state.setPrivilegeEscalationHandler(escalate);

    const error: any = await refusalOf(saveConnectionProfile({ host, state }));

    expect(error.code).toBe('CREDENTIAL_STORAGE_REFUSED');
    expect(escalate).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
    expect(state.getPrivilegeEscalationHandler()).toBe(escalate);
  });

  test('the name of the environment is asked once for a check and the save that follows it', async () => {
    info = tier('development');
    const state = withPassword();
    await readCredentialStoragePolicy({ host, state });
    await saveConnectionProfile({ host, state });
    expect(requests).toEqual(['GET /environment/info']);
  });

  test.each(['classic', 'forgeops'])(
    'is not affected for a %s deployment, which answers the environment info with 404',
    async (deploymentType) => {
      infoStatus = 404;
      await saveConnectionProfile({
        host,
        state: withPassword({ deploymentType }),
      });
      expect(profile().encodedPassword).toBeDefined();
      expect(profile().tierDisplayName).toBeUndefined();
      expect(profile().allowLocalMasterKey).toBeUndefined();
      expect(requests).toEqual(['GET /environment/info']);
      // a later save that adds nothing asks nothing
      requests.length = 0;
      await saveConnectionProfile({
        host,
        state: withPassword({ deploymentType }),
      });
      expect(requests).toEqual([]);
    }
  );

  const refusesDeclared = async (deploymentType: string) => {
    const error: any = await refusalOf(
      saveConnectionProfile({
        host,
        state: withPassword({ deploymentType }),
      })
    );
    expect(error.code).toBe('CREDENTIAL_STORAGE_REFUSED');
    expect(error.credentialStorage.environment).toBeUndefined();
    expect(profiles()).toEqual({});
  };

  test.each([
    ['classic', 401],
    ['classic', 403],
    ['classic', 500],
    ['forgeops', 403],
    ['forgeops', 503],
  ])(
    'takes a declared %s type for unknown when the read is answered with %i',
    async (deploymentType, status) => {
      infoStatus = status;
      await refusesDeclared(deploymentType);
    }
  );

  test.each(['page', 'hang up'] as const)(
    'takes a declared type for unknown when the read gets a %s',
    async (instead) => {
      infoInstead = instead;
      await refusesDeclared('classic');
    }
  );

  test.each(['classic', 'forgeops'])(
    'is not lifted by the declared type %s for a host that answers as a Cloud environment',
    async (deploymentType) => {
      const error: any = await refusalOf(
        saveConnectionProfile({
          host,
          state: withPassword({ deploymentType }),
        })
      );
      expect(error.code).toBe('CREDENTIAL_STORAGE_REFUSED');
      expect(error.credentialStorage.environment).toBe('uat2');
      expect(profiles()).toEqual({});
    }
  );

  test('keeps the declared type of a Cloud development tenant and its name', async () => {
    info = tier('development');
    await saveConnectionProfile({
      host,
      state: withPassword({ deploymentType: 'classic' }),
    });
    expect(profile()).toMatchObject({ tierDisplayName: 'development' });
  });

  test('takes the declared type without a sign-in for a connection that was never a Cloud one', async () => {
    await saveConnectionProfile({
      host,
      state: withPassword({ signedIn: false, deploymentType: 'classic' }),
    });
    expect(profile().encodedPassword).toBeDefined();
    expect(requests).toEqual([]);
  });

  test('stores the password while the key is held elsewhere, with the environment', async () => {
    process.env.FRODO_MASTER_KEY = 'made-up-key';
    await saveConnectionProfile({ host, state: withPassword() });
    expect(profile().encodedPassword).toBeDefined();
    expect(profile().tierDisplayName).toBe('uat2');
    expect(profile().allowLocalMasterKey).toBeUndefined();
  });

  test('without a credential is allowed for an upper environment', async () => {
    const state = newState();
    state.setUsername('neo');
    state.setAlias('matrix');
    await saveConnectionProfile({ host, state });
    expect(profile()).toMatchObject({
      username: 'neo',
      alias: 'matrix',
      tierDisplayName: 'uat2',
    });
  });

  test.each([
    ['service account key', (s: State) => s.setServiceAccountJwk(jwk)],
    ['log API key', (s: State) => s.setLogApiKey('made-up-key-id')],
    ['log API secret', (s: State) => s.setLogApiSecret('made-up-secret')],
    ['Amster key', (s: State) => s.setAmsterPrivateKey('made-up-pem')],
  ])('counts a %s as a credential', async (_name, set) => {
    const state = newState();
    set(state);
    const error: any = await refusalOf(saveConnectionProfile({ host, state }));
    expect(error.code).toBe('CREDENTIAL_STORAGE_REFUSED');
    expect(profiles()).toEqual({});
  });

  test('with the acceptance of the caller stores them and records it, and later saves do not ask again', async () => {
    const state = withPassword();
    state.setAllowLocalMasterKey(true);
    await saveConnectionProfile({ host, state });
    expect(profile().allowLocalMasterKey).toBe(true);
    expect(profile().encodedPassword).toBeDefined();

    await saveConnectionProfile({
      host,
      state: withPassword({}, 'made-up-new-password'),
    });
    expect(profile().allowLocalMasterKey).toBe(true);
  });

  test('records no acceptance where none was needed', async () => {
    info = tier('development');
    const state = withPassword();
    state.setAllowLocalMasterKey(true);
    await saveConnectionProfile({ host, state });
    expect(profile().allowLocalMasterKey).toBeUndefined();
  });

  test('is not allowed by a polluted prototype', async () => {
    (Object.prototype as any).allowLocalMasterKey = true;
    try {
      await refusalOf(saveConnectionProfile({ host, state: withPassword() }));
    } finally {
      delete (Object.prototype as any).allowLocalMasterKey;
    }
    expect(profiles()).toEqual({});
  });
});

describe('a connection that was saved before', () => {
  test('keeps what it holds, and takes a change that adds no credential', async () => {
    await legacyProfile();
    const kept = profile().encodedPassword;
    const state = withPassword();
    state.setAlias('matrix');
    await saveConnectionProfile({ host, state });
    expect(profile()).toMatchObject({
      alias: 'matrix',
      encodedPassword: kept,
      tierDisplayName: 'uat2',
    });
  });

  test('takes no new password, and is left as it was', async () => {
    await legacyProfile();
    const before = fs.readFileSync(filename, 'utf8');
    await refusalOf(
      saveConnectionProfile({
        host,
        state: withPassword({}, 'made-up-new-password'),
      })
    );
    expect(fs.readFileSync(filename, 'utf8')).toBe(before);
  });

  test('gets no new secret from a save that nobody asked for, which writes the rest', async () => {
    await legacyProfile();
    const kept = profile().encodedPassword;
    const state = withPassword({}, 'made-up-new-password');
    state.setUsername('trinity');
    state.setLogApiKey('made-up-key-id');
    state.setLogApiSecret('made-up-secret');
    state.setServiceAccountId('made-up-account');
    state.setServiceAccountJwk(jwk);
    state.setIdmHost('https://idm-matrix.example.com/openidm');

    await saveConnectionProfile({ host, automatic: true, state });

    expect(profile()).toMatchObject({
      username: 'neo',
      encodedPassword: kept,
      idmHost: 'https://idm-matrix.example.com/openidm',
    });
    for (const member of [
      'logApiKey',
      'encodedLogApiSecret',
      'svcacctId',
      'encodedSvcacctJwk',
    ]) {
      expect(profile()).not.toHaveProperty(member);
    }
  });

  test('stays a Cloud one, whatever type is declared without a sign-in', async () => {
    await legacyProfile();
    const before = fs.readFileSync(filename, 'utf8');
    const state = withPassword(
      { signedIn: false, deploymentType: 'classic' },
      'made-up-new-password'
    );
    const error: any = await refusalOf(saveConnectionProfile({ host, state }));
    expect(error.code).toBe('CREDENTIAL_STORAGE_REFUSED');
    expect(fs.readFileSync(filename, 'utf8')).toBe(before);
    await expect(
      readStoredCredentialExposure({
        host,
        state: newState({ deploymentType: 'classic' }),
      })
    ).resolves.toMatchObject({ credentials: ['user'] });
  });

  test('stays a Cloud one by the name it holds, after another type was saved into it', async () => {
    await legacyProfile();
    const saved = profiles();
    Object.assign(saved[host], {
      deploymentType: 'classic',
      tierDisplayName: 'uat2',
    });
    fs.writeFileSync(filename, JSON.stringify(saved));
    const error: any = await refusalOf(
      saveConnectionProfile({
        host,
        state: withPassword(
          { signedIn: false, deploymentType: 'classic' },
          'made-up-new-password'
        ),
      })
    );
    expect(error.code).toBe('CREDENTIAL_STORAGE_REFUSED');
    await expect(
      readStoredCredentialExposure({
        host,
        state: newState({ deploymentType: 'classic' }),
      })
    ).resolves.toMatchObject({ environment: 'uat2' });
  });

  test('is asked nothing by an automatic save that adds nothing', async () => {
    await legacyProfile();
    await saveConnectionProfile({
      host,
      automatic: true,
      state: withPassword(),
    });
    expect(requests).toEqual([]);
  });

  test('gets new secrets from an automatic save once the acceptance is given', async () => {
    await legacyProfile();
    const state = withPassword();
    state.setLogApiKey('made-up-key-id');
    state.setLogApiSecret('made-up-secret');
    state.setAllowLocalMasterKey(true);
    await saveConnectionProfile({ host, automatic: true, state });
    expect(profile()).toMatchObject({
      logApiKey: 'made-up-key-id',
      allowLocalMasterKey: true,
    });
  });
});

describe('service accounts', () => {
  test('none is made in the tenant when its key could not be saved', async () => {
    await refusalOf(addNewServiceAccount({ state: withPassword() })).then(
      (error: any) => expect(error.code).toBe('CREDENTIAL_STORAGE_REFUSED')
    );
    expect(requests).toEqual(['GET /environment/info']);
  });

  test('an additional one is not saved for an upper environment', async () => {
    await legacyProfile();
    const before = fs.readFileSync(filename, 'utf8');
    const error: any = await refusalOf(
      addAdditionalServiceAccount({
        host,
        name: 'readonly',
        svcacctId: 'made-up-account',
        svcacctJwk: jwk,
        state: newState(),
      })
    );
    expect(error.code).toBe('CREDENTIAL_STORAGE_REFUSED');
    expect(fs.readFileSync(filename, 'utf8')).toBe(before);
  });

  test('an additional one is saved with the environment that the profile holds, without a sign-in', async () => {
    info = tier('development');
    await saveConnectionProfile({ host, state: withPassword() });
    requests.length = 0;
    await addAdditionalServiceAccount({
      host,
      name: 'readonly',
      svcacctId: 'made-up-account',
      svcacctJwk: jwk,
      state: newState({ signedIn: false }),
    });
    expect(profile().additionalServiceAccounts).toHaveLength(1);
    expect(requests).toEqual([]);
  });

  test('an additional one with the acceptance records it', async () => {
    await legacyProfile();
    const state = newState();
    state.setAllowLocalMasterKey(true);
    await addAdditionalServiceAccount({
      host,
      name: 'readonly',
      svcacctId: 'made-up-account',
      svcacctJwk: jwk,
      state,
    });
    expect(profile().allowLocalMasterKey).toBe(true);
    expect(profile().additionalServiceAccounts).toHaveLength(1);
  });
});

describe('the policy that a caller reads before it creates anything', () => {
  test('refuses what a caller is about to create, and writes nothing', async () => {
    const policy = await readCredentialStoragePolicy({
      host,
      adding: ['logApi'],
      state: newState(),
    });
    expect(policy).toMatchObject({
      tenant: host,
      refused: true,
      restricted: true,
      accepted: false,
      credentials: ['logApi'],
      environment: 'uat2',
    });
    expect(fs.existsSync(filename)).toBe(false);
  });

  test('asks nothing when there is nothing to save', async () => {
    await legacyProfile();
    const policy = await readCredentialStoragePolicy({
      host,
      state: withPassword(),
    });
    expect(policy).toMatchObject({ refused: false, credentials: [] });
    expect(requests).toEqual([]);
  });

  test('says that the connection is restricted to a caller that would record an acceptance', async () => {
    await legacyProfile();
    const policy = await readCredentialStoragePolicy({
      host,
      accepting: true,
      state: withPassword(),
    });
    expect(policy).toMatchObject({ refused: false, restricted: true });
  });
});

describe('what a saved connection holds for an upper environment', () => {
  test('is told after a sign-in, with the name of the environment', async () => {
    await legacyProfile();
    await expect(
      readStoredCredentialExposure({ host, state: newState() })
    ).resolves.toEqual({
      tenant: host,
      environment: 'uat2',
      credentials: ['user'],
    });
  });

  test('asks the tenant nothing when the profile holds the name', async () => {
    info = tier('production');
    const state = withPassword();
    state.setAllowLocalMasterKey(true);
    await saveConnectionProfile({ host, state });
    requests.length = 0;
    await expect(
      readStoredCredentialExposure({ host, state: newState() })
    ).resolves.toMatchObject({ environment: 'production' });
    expect(requests).toEqual([]);
  });

  test('is told when the environment cannot be read', async () => {
    await legacyProfile();
    infoStatus = 500;
    await expect(
      readStoredCredentialExposure({ host, state: newState() })
    ).resolves.toMatchObject({ credentials: ['user'] });
  });

  test('is nothing for a lower environment and for a key held elsewhere', async () => {
    await legacyProfile();
    process.env.FRODO_MASTER_KEY = 'made-up-key';
    await expect(
      readStoredCredentialExposure({ host, state: newState() })
    ).resolves.toBeUndefined();
    delete process.env.FRODO_MASTER_KEY;
    info = tier('other');
    await expect(
      readStoredCredentialExposure({ host, state: newState() })
    ).resolves.toBeUndefined();
  });

  test('is nothing for a connection of another deployment, which is asked nothing', async () => {
    await saveConnectionProfile({
      host,
      state: withPassword({ signedIn: false, deploymentType: 'classic' }),
    });
    await expect(
      readStoredCredentialExposure({
        host,
        state: newState({ deploymentType: 'classic' }),
      })
    ).resolves.toBeUndefined();
    expect(requests).toEqual([]);
  });

  test('is nothing for a connection without a credential', async () => {
    const state = newState();
    state.setUsername('neo');
    await saveConnectionProfile({ host, state });
    requests.length = 0;
    await expect(
      readStoredCredentialExposure({ host, state: newState() })
    ).resolves.toBeUndefined();
    expect(requests).toEqual([]);
  });
});
