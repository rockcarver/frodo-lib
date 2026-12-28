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
        password: { $frodoSecret: { version: 2 } },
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

describe('an import opens an entry only where an export wrote it', () => {
  /** An entry of the password of the provider, and the export that holds it. */
  const exported = async () => {
    const { instance } = connection();
    process.env.FRODO_EXPORT_KEY = 'zion-export-key';
    tenant({ data: provider() });
    const result =
      await instance.idm.config.exportConfigEntity('external.email');
    const copy = JSON.parse(JSON.stringify(result));
    return { copy, entry: copy.idm['external.email'].auth.password };
  };

  test.each([
    [
      'another configuration object',
      (entry: unknown) => ({
        idm: {
          'zion/matrix': {
            _id: 'zion/matrix',
            auth: { password: entry },
          },
        },
      }),
    ],
    [
      'the object under another id',
      (entry: unknown) => ({
        idm: {
          'zion/matrix': {
            _id: 'external.email',
            auth: { password: entry },
          },
        },
      }),
    ],
  ])('refuses %s, before anything is sent', async (_name, moved) => {
    const { entry } = await exported();
    const { instance } = connection();
    const requests = tenant({ data: {} });
    await expect(
      instance.idm.config.importConfigEntities(moved(entry) as never)
    ).rejects.toThrow(
      /The encrypted secret at "idm.zion\/matrix.auth.password" cannot be opened there: .* Nothing was imported\./
    );
    expect(requests.sent()).toEqual([]);
  });

  test('refuses an entry in a section that an export encrypts nothing of', async () => {
    const { entry } = await exported();
    const { instance } = connection();
    const requests = tenant({ data: {} });
    await expect(
      instance.theme.importThemes({
        theme: { zion: { _id: 'zion', name: 'zion', password: entry } },
      } as never)
    ).rejects.toThrow('an export does not write an encrypted secret there');
    expect(requests.sent()).toEqual([]);
  });

  test('refuses it in the functions of the library for secrets too', async () => {
    const { copy } = await exported();
    const { instance } = connection();
    copy.idm['external.email'].auth.other =
      copy.idm['external.email'].auth.password;
    delete copy.idm['external.email'].auth.password;
    expect(() => instance.utils.secrets.decryptSecrets(copy)).toThrow(
      'cannot be opened there'
    );
  });

  test('keeps the value of the tenant for an entry of an earlier prerelease', async () => {
    const { copy, entry } = await exported();
    entry.$frodoSecret.version = 1;
    const { instance, warnings } = connection();
    const stored = {
      ...provider(),
      auth: { username: 'zion', password: { $crypto: { type: 'x' } } },
    };
    const requests = tenant({ data: stored }, { data: {} });
    await instance.idm.config.importConfigEntities(copy);
    expect(requests.writes()).toEqual([stored]);
    expect(warnings[0]).toContain('export them again');
  });

  const definition = {
    name: 'alpha_zion',
    schema: { properties: { apiKey: { type: 'string', default: CANARY } } },
  };

  test.each([
    [
      'encrypted on its own',
      (encrypt: <T>(data: T) => T) => encrypt(definition),
    ],
    [
      'taken out of an export of the configuration',
      (encrypt: <T>(data: T) => T) =>
        encrypt({
          meta: {},
          idm: { managed: { _id: 'managed', objects: [definition] } },
        }).idm.managed.objects[0],
    ],
  ])(
    'opens a managed object definition that is %s',
    async (_name, held: (encrypt: <T>(data: T) => T) => unknown) => {
      const { instance } = connection();
      process.env.FRODO_EXPORT_KEY = 'zion-export-key';
      const data = held((value) =>
        instance.utils.secrets.encryptSecrets(value)
      );
      expect(JSON.stringify(data)).not.toContain(CANARY);
      const requests = tenant({
        data: { _id: 'managed', objects: [{ name: 'alpha_zion' }] },
      });
      await instance.idm.config.importSubConfigEntity(
        'managed',
        data as never,
        { validate: false }
      );
      expect(requests.writes()).toEqual([
        { _id: 'managed', objects: [definition] },
      ]);
    }
  );

  /** An entry that a definition on its own, or in an export of the configuration, holds. */
  const definitionEntry = (
    instance: ReturnType<typeof connection>['instance']
  ) =>
    (instance.utils.secrets.encryptSecrets(definition) as any).schema.properties
      .apiKey.default;

  test.each([
    ['a raw configuration object', 'openidm/config/zion/matrix'],
    ['a raw object of Access Management', 'am/json/realms/root/zion'],
  ])('opens nothing in %s', async (_name, path) => {
    const { instance } = connection();
    process.env.FRODO_EXPORT_KEY = 'zion-export-key';
    const entry = definitionEntry(instance);
    const requests = tenant({ data: {} });
    for (const data of [
      {
        name: 'alpha_zion',
        schema: { properties: { apiKey: { default: entry } } },
      },
      { _id: 'zion', password: entry },
    ]) {
      await expect(
        instance.rawConfig.importRawConfig({ path }, data as never)
      ).rejects.toThrow('an export does not write an encrypted secret there');
    }
    expect(requests.sent()).toEqual([]);
  });

  test('opens a part of no configuration entity but a managed object', async () => {
    const { instance } = connection();
    process.env.FRODO_EXPORT_KEY = 'zion-export-key';
    const entry = definitionEntry(instance);
    const requests = tenant({ data: { _id: 'zion/matrix', objects: [] } });
    await expect(
      instance.idm.config.importSubConfigEntity(
        'zion/matrix',
        {
          name: 'alpha_zion',
          schema: { properties: { apiKey: { default: entry } } },
        } as never,
        { validate: false }
      )
    ).rejects.toThrow('Nothing was imported');
    expect(requests.sent()).toEqual([]);
  });

  test.each([
    [
      'an import of realms',
      (instance: any, client: unknown) =>
        instance.realm.importRealms({
          meta: {},
          realm: {
            x: {},
            zion: { _id: 'zion', name: 'zion', application: { zion: client } },
          },
        }),
    ],
    [
      'an import of servers',
      (instance: any, client: unknown) =>
        instance.server.importServers(
          { meta: {}, server: { server: {}, application: { zion: client } } },
          {}
        ),
    ],
  ])('refuses the secret of a client inside %s', async (_name, run) => {
    const { instance } = connection();
    process.env.FRODO_EXPORT_KEY = 'zion-export-key';
    const client = (
      instance.utils.secrets.encryptSecrets({
        meta: {},
        application: {
          zion: {
            _id: 'zion',
            _type: { _id: 'OAuth2Client' },
            userpassword: CANARY,
          },
        },
      }) as any
    ).application.zion;
    const requests = tenant({ data: {} });
    await expect(run(instance, client)).rejects.toThrow('Nothing was imported');
    expect(requests.sent()).toEqual([]);
  });

  test('opens a client that an export handed to its callback', async () => {
    const { instance } = connection();
    instance.state.setRealm('alpha');
    process.env.FRODO_EXPORT_KEY = 'zion-export-key';
    const client = {
      _id: 'zion',
      _type: { _id: 'OAuth2Client' },
      coreOAuth2ClientConfig: { userpassword: CANARY },
    };
    // the provider, and the clients
    tenant(
      { data: { _id: '', _type: { _id: 'oauth-oidc' } } },
      {
        data: { result: [client] },
      }
    );
    const handed: { _id: string }[] = [];
    await instance.oauth2oidc.client.exportOAuth2Clients(
      { deps: false, useStringArrays: true },
      (_error, result) => result && handed.push(result as never)
    );
    expect(handed).toHaveLength(1);
    expect(JSON.stringify(handed)).not.toContain(CANARY);
    const requests = tenant({ data: {} });
    await instance.oauth2oidc.client.importOAuth2Client(
      'zion',
      { application: { zion: handed[0] } } as never,
      { deps: false }
    );
    expect(requests.writes()).toEqual([
      expect.objectContaining({
        coreOAuth2ClientConfig: { userpassword: CANARY },
      }),
    ]);
  });

  test('opens an object that an export handed to its callback', async () => {
    const { instance } = connection();
    process.env.FRODO_EXPORT_KEY = 'zion-export-key';
    tenant(
      { data: { result: [{ _id: 'external.email' }] } },
      { data: provider() }
    );
    const handed: { _id: string }[] = [];
    await instance.idm.config.exportConfigEntities(
      undefined,
      (_error, entity) => handed.push(entity as never)
    );
    const requests = tenant({ data: {} });
    await instance.idm.config.importConfigEntities({
      idm: { [handed[0]._id]: handed[0] },
    } as never);
    expect(requests.writes()).toEqual([provider()]);
  });

  test('opens the secret of a node before it gets a new id', async () => {
    const { instance } = connection();
    instance.state.setRealm('alpha');
    process.env.FRODO_EXPORT_KEY = 'zion-export-key';
    const id = '11111111-1111-4111-8111-111111111111';
    const journey = instance.utils.secrets.encryptSecrets({
      meta: {},
      nodes: {
        [id]: {
          _id: id,
          _type: { _id: 'OneTimePasswordSmtpSenderNode' },
          password: CANARY,
        },
      },
      tree: { _id: 'zion', entryNodeId: id, nodes: { [id]: {} } },
    });
    expect(JSON.stringify(journey)).not.toContain(CANARY);
    const requests = tenant({ data: {} });
    await instance.authn.journey.importJourney(journey as never, {
      reUuid: true,
      deps: false,
    });
    const node = requests.writes().find((body) => 'password' in body);
    expect(node.password).toBe(CANARY);
    expect(node._id).not.toBe(id);
  });
});

describe('the data of the import functions', () => {
  test('is a document, but for the functions that are named here', () => {
    const other: string[] = [];
    const walk = (node: object) => {
      for (const [name, member] of Object.entries(node)) {
        if (typeof member === 'function') {
          const parameters = member.toString().split('{')[0];
          if (
            name.startsWith('import') &&
            !/\b(importData|treeObject|treesMap)\b/.test(parameters)
          ) {
            other.push(name);
          }
        } else if (member && typeof member === 'object' && name !== 'state') {
          walk(member);
        }
      }
    };
    walk(frodo);
    // a new name here needs a decision on how its data is read (`ExportsAtFacade.ts`)
    expect(other.sort()).toEqual(['importRawConfig', 'importSubConfigEntity']);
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
