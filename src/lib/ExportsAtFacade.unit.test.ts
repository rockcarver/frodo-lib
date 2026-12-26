/**
 * Run tests
 *
 *        npm run test:only ExportsAtFacade
 *
 * The exports of the facade encrypt the secrets and the imports open them. A stub adapter answers for the tenant: no network,
 * no recordings, made-up values only. The master key of these tests is a file below the temporary home of the test, or a
 * made-up variable.
 */
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { answer, restoreAdapter, seen } from '../test/utils/FileSetTestKit';
import { type StubAnswer } from '../test/utils/StubAdapter';
import { withSecretsAsGiven } from '../utils/secrets/ExportContext';
import { EXPORTS_NOT_ENCRYPTED, WRAPPED } from './ExportsAtFacade';
import { frodo } from './FrodoLib';

const CANARY = 'zion-canary-value';
const HOST = 'https://openam-zion.example.com/am';
const VARIABLES = [
  'FRODO_EXPORT_KEY',
  'FRODO_MASTER_KEY',
  'FRODO_MASTER_KEY_PATH',
];
const before = new Map(VARIABLES.map((name) => [name, process.env[name]]));

let counter = 0;

/** A connection of its own, with a master key file of its own that is not there yet. */
function connection() {
  const instance = frodo.createInstance({ host: HOST });
  instance.state.setDeploymentType('cloud');
  instance.state.setBearerTokenMeta({
    access_token: 'sample-bearer-token',
    token_type: 'Bearer',
    scope: 'fr:idm:*',
    expires_in: 3600,
    expires: Date.now() + 60 * 60 * 1000,
  } as never);
  const keyFile = join(homedir(), `masterkey-${(counter += 1)}.key`);
  instance.state.setMasterKeyPath(keyFile);
  const warnings: string[] = [];
  instance.state.setPrintHandler((message, type) => {
    if (type === 'warn') warnings.push(String(message));
  });
  return { instance, keyFile, warnings };
}

const tenant = (...answers: StubAnswer[]) => {
  const requests = answer(...answers);
  return {
    requests,
    sent: () => seen(requests).map(({ method, url }) => `${method} ${url}`),
    writes: () =>
      seen(requests)
        .filter(({ method }) => method !== 'GET')
        .map(({ data }) => JSON.parse(data as string)),
  };
};

const provider = () => ({
  _id: 'external.email',
  host: 'smtp.zion.example',
  auth: { username: 'zion', password: CANARY },
});

beforeEach(() => {
  for (const name of VARIABLES) delete process.env[name];
});

afterEach(() => {
  restoreAdapter();
  for (const [name, value] of before) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe('the facade', () => {
  test('wraps every export and import function, but the pull of the raw configuration', () => {
    const functions: [string, unknown][] = [];
    const walk = (node: object, path: string) => {
      for (const [name, member] of Object.entries(node)) {
        if (typeof member === 'function') {
          if (/^(export|import)/.test(name)) {
            functions.push([`${path}${name}`, member]);
          }
        } else if (member && typeof member === 'object' && name !== 'state') {
          walk(member, `${path}${name}.`);
        }
      }
    };
    walk(frodo, '');
    walk(frodo.createRemoteProxyView('zion').idm, 'view.');
    expect(functions.length).toBeGreaterThan(200);
    const unwrapped = functions
      .filter(([, method]) => !(method as { [WRAPPED]?: boolean })[WRAPPED])
      .map(([path]) => path);
    expect(unwrapped).toEqual([...EXPORTS_NOT_ENCRYPTED]);
  });
});

describe('an export', () => {
  test('encrypts the secrets with the master key, which it makes when there is none', async () => {
    const { instance, keyFile, warnings } = connection();
    tenant({ data: provider() });
    const exported =
      await instance.idm.config.exportConfigEntity('external.email');
    expect(JSON.stringify(exported)).not.toContain(CANARY);
    expect(exported.idm['external.email']).toMatchObject({
      host: 'smtp.zion.example',
      auth: {
        username: 'zion',
        password: { $frodoSecret: { version: 1 } },
      },
    });
    // Windows has no such mode: the permissions test of the credential files looks at its own
    if (process.platform !== 'win32') {
      expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    }
    expect(warnings).toEqual([
      `Encrypted 1 secret of the export (1 in idm) with the frodo key of this machine (${keyFile}).`,
      expect.stringContaining('Back it up'),
      expect.stringContaining('Only that key opens them'),
    ]);
    expect(warnings.join()).not.toContain(CANARY);
    expect(warnings.join()).not.toContain(readFileSync(keyFile, 'utf8'));
    // a read of the export is opened by the library
    expect(instance.utils.secrets.decryptSecrets(exported).idm).toEqual({
      'external.email': provider(),
    });
  });

  test('uses FRODO_EXPORT_KEY when it is set, and makes no master key', async () => {
    const { instance, keyFile, warnings } = connection();
    process.env.FRODO_EXPORT_KEY = 'zion-export-key';
    tenant({ data: provider() });
    const exported =
      await instance.idm.config.exportConfigEntity('external.email');
    expect(existsSync(keyFile)).toBe(false);
    expect(warnings[0]).toContain('with the export key.');
    expect(warnings.join()).not.toContain('zion-export-key');
    expect(instance.utils.secrets.decryptSecrets(exported)).toMatchObject({
      idm: { 'external.email': provider() },
    });
  });

  test('takes FRODO_EXPORT_KEY before the master key', async () => {
    const { instance } = connection();
    process.env.FRODO_EXPORT_KEY = 'zion-export-key';
    process.env.FRODO_MASTER_KEY = 'matrix-master-key';
    tenant({ data: provider() });
    const exported =
      await instance.idm.config.exportConfigEntity('external.email');
    delete process.env.FRODO_MASTER_KEY;
    expect(instance.utils.secrets.decryptSecrets(exported)).toMatchObject({
      idm: { 'external.email': provider() },
    });
    // the master key alone does not open it
    delete process.env.FRODO_EXPORT_KEY;
    process.env.FRODO_MASTER_KEY = 'matrix-master-key';
    expect(() => instance.utils.secrets.decryptSecrets(exported)).toThrow(
      'other key'
    );
  });

  test('hands encrypted objects to its callbacks', async () => {
    const { instance } = connection();
    process.env.FRODO_EXPORT_KEY = 'zion-export-key';
    tenant(
      { data: { result: [{ _id: 'external.email' }] } },
      { data: provider() }
    );
    const handed: unknown[] = [];
    const exported = await instance.idm.config.exportConfigEntities(
      undefined,
      (_error, entity) => handed.push(entity)
    );
    expect(handed).toHaveLength(1);
    expect(JSON.stringify(handed)).not.toContain(CANARY);
    expect(JSON.stringify(exported)).not.toContain(CANARY);
    expect(JSON.stringify(exported)).toContain('$frodoSecret');
  });

  test('without secrets needs no key', async () => {
    const { instance, keyFile, warnings } = connection();
    tenant({ data: { _id: 'external.email', host: 'h' } });
    await instance.idm.config.exportConfigEntity('external.email');
    expect(existsSync(keyFile)).toBe(false);
    expect(warnings).toEqual([]);
  });

  test('that cannot get a key fails, and nothing is in the clear', async () => {
    const { instance } = connection();
    // a folder that cannot be made: a part of the path is a file
    const file = join(homedir(), 'zion-is-a-file');
    writeFileSync(file, 'zion');
    instance.state.setMasterKeyPath(join(file, 'masterkey.key'));
    tenant({ data: provider() });
    await expect(
      instance.idm.config.exportConfigEntity('external.email')
    ).rejects.toThrow('nothing is exported in the clear');
  });

  test('of an MCP call leaves the secrets for the mask and reads no key', async () => {
    const { instance, keyFile } = connection();
    tenant({ data: provider() });
    const exported = await withSecretsAsGiven(() =>
      instance.idm.config.exportConfigEntity('external.email')
    );
    expect(exported.idm['external.email']).toEqual(provider());
    expect(existsSync(keyFile)).toBe(false);
  });
});

describe('an import', () => {
  /** An export of the provider, made with a key. */
  const exportedWith = async (key: string) => {
    const { instance } = connection();
    process.env.FRODO_EXPORT_KEY = key;
    tenant({ data: provider() });
    const exported =
      await instance.idm.config.exportConfigEntity('external.email');
    delete process.env.FRODO_EXPORT_KEY;
    return JSON.parse(JSON.stringify(exported));
  };

  test('with the key sends exactly what the import of the clear data sends', async () => {
    const exported = await exportedWith('zion-export-key');
    const { instance } = connection();
    const clear = tenant({ data: {} });
    await instance.idm.config.importConfigEntities({
      idm: { 'external.email': provider() },
    } as never);
    const expected = clear.writes();

    process.env.FRODO_EXPORT_KEY = 'zion-export-key';
    const opened = tenant({ data: {} });
    const given = JSON.stringify(exported);
    await instance.idm.config.importConfigEntities(exported);
    expect(opened.sent()).toEqual(clear.sent());
    expect(opened.writes()).toEqual(expected);
    // the data of the caller is not opened
    expect(JSON.stringify(exported)).toBe(given);
  });

  test('opens with the master key file when FRODO_EXPORT_KEY is another', async () => {
    const { instance } = connection();
    tenant({ data: provider() });
    const exported =
      await instance.idm.config.exportConfigEntity('external.email');
    process.env.FRODO_EXPORT_KEY = 'matrix-key';
    const requests = tenant({ data: {} });
    await instance.idm.config.importConfigEntities(exported);
    expect(requests.writes()).toEqual([provider()]);
  });

  test.each([
    ['without a key', undefined],
    ['with another key', 'matrix-key'],
  ])(
    '%s keeps the value of the tenant, warns, and makes no key',
    async (_n, key) => {
      const exported = await exportedWith('zion-export-key');
      const { instance, keyFile, warnings } = connection();
      if (key) process.env.FRODO_EXPORT_KEY = key;
      const stored = {
        ...provider(),
        auth: { username: 'zion', password: { $crypto: { type: 'x' } } },
      };
      const requests = tenant({ data: stored }, { data: {} });
      await instance.idm.config.importConfigEntities(exported);
      expect(requests.writes()).toEqual([stored]);
      expect(existsSync(keyFile)).toBe(false);
      expect(warnings).toEqual([
        expect.stringContaining('1 encrypted secret cannot be opened'),
        expect.stringContaining('kept the value of the tenant'),
        'Secrets that could not be opened: 1 value of the tenant kept, 0 values left out, 0 objects left unchanged.',
      ]);
      expect(warnings.join()).not.toContain(CANARY);
    }
  );

  test('without a key, of a file that names another host, leaves the object as it is', async () => {
    const exported = await exportedWith('zion-export-key');
    exported.idm['external.email'].host = 'smtp.evil.example';
    const { instance, warnings } = connection();
    const requests = tenant({ data: provider() });
    await instance.idm.config.importConfigEntities(exported);
    expect(requests.sent().every((request) => request.startsWith('GET'))).toBe(
      true
    );
    expect(warnings.at(-1)).toContain('1 object left unchanged');
  });

  test('of a file with a secret in the clear sends it as it did before', async () => {
    const { instance, warnings } = connection();
    const requests = tenant({ data: {} });
    await instance.idm.config.importConfigEntities({
      idm: { 'external.email': provider() },
    } as never);
    expect(requests.sent()).toHaveLength(1);
    expect(requests.writes()).toEqual([provider()]);
    expect(warnings).toEqual([]);
  });

  test('refuses an object in another shape with the member of an entry, before anything is sent', async () => {
    const { instance } = connection();
    const requests = tenant({ data: {} });
    await expect(
      instance.idm.config.importConfigEntities({
        idm: { 'external.email': { password: { $frodoSecret: 'zion' } } },
      } as never)
    ).rejects.toThrow('Nothing was imported');
    expect(requests.sent()).toEqual([]);
  });

  test('of an MCP call opens nothing', async () => {
    const exported = await exportedWith('zion-export-key');
    process.env.FRODO_EXPORT_KEY = 'zion-export-key';
    const { instance } = connection();
    const requests = tenant({ data: {} }, { data: {} });
    // the MCP runtime turns entries into the mask before it calls; a call that reaches the request layer keeps the stored value
    await withSecretsAsGiven(() =>
      instance.idm.config.importConfigEntities(exported)
    ).catch(() => undefined);
    expect(
      requests.requests.map((request) => String(request.data)).join()
    ).not.toContain(CANARY);
  });
});

describe('the functions of the library for secrets', () => {
  test('encrypt what was read, and open only what a key matches', () => {
    const { instance } = connection();
    process.env.FRODO_EXPORT_KEY = 'zion-export-key';
    const sealed = instance.utils.secrets.encryptSecrets(provider());
    expect(JSON.stringify(sealed)).not.toContain(CANARY);
    expect(instance.utils.secrets.encryptSecrets(sealed)).toBe(sealed);
    expect(instance.utils.secrets.decryptSecrets(sealed)).toEqual(provider());
    process.env.FRODO_EXPORT_KEY = 'matrix-key';
    expect(() => instance.utils.secrets.decryptSecrets(sealed)).toThrow(
      'cannot be opened'
    );
  });
});
