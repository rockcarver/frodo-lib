/**
 * Run tests
 *
 *        npm run test:only ToolRuntime.maskedResults
 *
 * The results of the MCP runtime show secrets as `<frodo:masked>`, a write that carries the mask keeps the stored value or
 * sends nothing, the calls that make a new secret return it, and the person who starts the server can show the secrets. Unit
 * test: a loopback server answers, no recordings, no tenant, made-up values only.
 */
import '../index';
import { existsSync } from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import { homedir } from 'os';
import { join } from 'path';
import FrodoLib, { frodo } from '../lib/FrodoLib';
import { createSealer } from '../utils/secrets/ExportSecrets';
import { MASKED_VALUE as M } from '../utils/secrets/MaskResults';
import { buildCapabilityInventory } from './CapabilityRegistry';
import { buildToolManifest } from './ToolManifest';
import { createToolRuntime, resolveRequestScopedFrodo } from './ToolRuntime';

const inventory = buildCapabilityInventory(frodo, { includeUtils: false });
const manifest = buildToolManifest(inventory);
const context = { auth: { mode: 'state-config', config: {} } } as any;

const STORED = {
  _id: 'zz-config',
  host: 'smtp.example',
  auth: { username: 'u', password: 'made-up-password' },
  clientSecret: 'made-up-client-secret',
};

type Seen = { method: string; url: string; body: string };

let server: http.Server;
let host: string;
let seen: Seen[] = [];
/** what a GET answers */
let stored: unknown;

beforeAll(async () => {
  server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      seen.push({ method: request.method, url: request.url, body });
      response.writeHead(200, { 'content-type': 'application/json' });
      if (request.url.includes('_action=eval')) {
        response.end(JSON.stringify('made-up-secret-value'));
        return;
      }
      if (request.url.includes('/keys')) {
        response.end(
          JSON.stringify({
            name: 'zz-key',
            api_key_id: 'made-up-id',
            secret: 'made-up-new-secret',
          })
        );
        return;
      }
      response.end(
        request.method === 'GET' ? JSON.stringify(stored) : body || '{}'
      );
    });
  });
  server.keepAliveTimeout = 0;
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  host = `http://127.0.0.1:${(server.address() as AddressInfo).port}/am`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  seen = [];
  stored = STORED;
});

function instanceOf() {
  const instance = FrodoLib({ host, deploymentType: 'cloud', realm: 'alpha' });
  instance.state.setUseTokenCache(false);
  instance.state.setBearerTokenMeta({
    access_token: 'MARKER-A-0001',
    token_type: 'Bearer',
    scope: 'fr:idm:* fr:idc:esv:*',
    expires_in: 3600,
    expires: Date.now() + 3600 * 1000,
  } as any);
  (instance.login as any).getTokens = async () => undefined;
  return instance;
}

async function call(
  capabilityId: string,
  namedArgs: Record<string, unknown>,
  { instance = instanceOf(), toolName = 'frodo_dispatch_read_only' } = {}
) {
  const runtime = createToolRuntime(manifest, inventory, {} as any, {
    resolveFrodoForRequest: () => instance,
  });
  return runtime.executeTool({
    toolName,
    arguments: { capabilityId, namedArgs },
    context,
  });
}

const read = (instance = instanceOf()) =>
  call('idm.config.readConfigEntity', { entityId: 'zz-config' }, { instance });

const update = (entityData: unknown) =>
  call(
    'idm.config.updateConfigEntity',
    { entityId: 'zz-config', entityData },
    { toolName: 'frodo_dispatch' }
  );

const writes = () => seen.filter((request) => request.method !== 'GET');

describe('a result', () => {
  test('1: shows its secrets as the mask and says so', async () => {
    const result = await read();
    expect(result.data).toEqual({
      _id: 'zz-config',
      host: 'smtp.example',
      auth: { username: 'u', password: M },
      clientSecret: M,
    });
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain(M);
    expect(Object.keys(result).indexOf('warnings')).toBeLessThan(
      Object.keys(result).indexOf('data')
    );
    expect(JSON.stringify(result)).not.toContain('made-up');
  });

  test('2: without a secret has no warning', async () => {
    stored = { _id: 'zz-config', host: 'x' };
    const result = await read();
    expect(result.data).toEqual(stored);
    expect(result).not.toHaveProperty('warnings');
  });

  test('3: shows the secrets when the state of the instance says so', async () => {
    const instance = instanceOf();
    instance.state.setShowSecretsInToolResults(true);
    const result = await read(instance);
    expect(result.data).toEqual(STORED);
    expect(result).not.toHaveProperty('warnings');
  });

  test('4: of a call that makes a new secret holds the new secret', async () => {
    const instance = instanceOf();
    const result = await call(
      'cloud.log.createLogApiKey',
      { keyName: 'zz-key' },
      { instance, toolName: 'frodo_dispatch' }
    );
    expect(result.data).toMatchObject({ secret: 'made-up-new-secret' });
    expect(result).not.toHaveProperty('warnings');
  });

  test('5: the request-scoped instances take the setting from the root instance', () => {
    const root = instanceOf();
    const scoped = () =>
      resolveRequestScopedFrodo(
        {
          auth: {
            mode: 'admin-account',
            host,
            username: 'u',
            password: 'made-up',
          },
        } as any,
        root
      );
    expect(scoped().state.getShowSecretsInToolResults()).toBe(false);
    root.state.setShowSecretsInToolResults(true);
    expect(scoped().state.getShowSecretsInToolResults()).toBe(true);
  });

  test('6: no capability can set the setting', () => {
    expect(
      inventory.filter((descriptor) =>
        /showsecrets/i.test(descriptor.methodName)
      )
    ).toEqual([]);
  });
});

describe('a write that carries the mask', () => {
  test('1: sends the stored values in their places', async () => {
    const { data } = await read();
    seen = [];
    const result = await update({ ...(data as object), enabled: false });
    expect(writes()).toHaveLength(1);
    expect(JSON.parse(writes()[0].body)).toEqual({
      ...STORED,
      enabled: false,
    });
    // and the answer is masked again
    expect(JSON.stringify(result)).not.toContain('made-up');
  });

  test('1a: sends nothing when the write changes where the stored value goes, with the code on the error', async () => {
    const { data } = await read();
    seen = [];
    const error = await update({
      ...(data as object),
      host: 'evil.example',
    }).catch((caught) => caught);
    expect(error.code).toBe('MASKED_VALUE_NOT_KEPT');
    expect(error.getCombinedMessage()).toContain('changes where');
    expect(writes()).toEqual([]);
  });

  test('2: sends nothing when the object has no stored value, and the agent is told', async () => {
    stored = { _id: 'zz-config' };
    const error = await update({ clientSecret: M }).catch((caught) => caught);
    expect(error.code).toBe('MASKED_VALUE_NOT_KEPT');
    expect(error.getCombinedMessage()).toContain('Nothing was sent');
    expect(error.getCombinedMessage()).toContain('"clientSecret"');
    expect(writes()).toEqual([]);
  });

  test('3: sends nothing when the mask stands inside a longer text, and reads nothing', async () => {
    await expect(update({ url: `https://u:${M}@x` })).rejects.toMatchObject({
      code: 'MASKED_VALUE_NOT_KEPT',
    });
    expect(seen).toEqual([]);
  });

  test('4: sends nothing for a capability that creates, and reads nothing', async () => {
    await expect(
      call(
        'idm.config.createConfigEntity',
        { entityId: 'zz-new', entityData: { clientSecret: M } },
        { toolName: 'frodo_dispatch' }
      )
    ).rejects.toMatchObject({ code: 'MASKED_VALUE_NOT_KEPT' });
    expect(seen).toEqual([]);
  });

  test('5: sends nothing for a call that makes a new secret', async () => {
    await expect(
      call(
        'cloud.log.createLogApiKey',
        { keyName: M },
        { toolName: 'frodo_dispatch' }
      )
    ).rejects.toMatchObject({ code: 'MASKED_VALUE_NOT_KEPT' });
    expect(seen).toEqual([]);
  });
});

describe('a result that is a secret as a whole', () => {
  const value = (instance = instanceOf()) =>
    call(
      'cloud.secret.readSecretValue',
      { secretId: 'esv-zz', decrypt: true },
      { instance }
    );

  test('1: shows the mask', async () => {
    const result = await value();
    expect(result.data).toBe(M);
    expect(result.warnings).toHaveLength(1);
  });

  test('2: shows the value when the state says so', async () => {
    const instance = instanceOf();
    instance.state.setShowSecretsInToolResults(true);
    expect((await value(instance)).data).toBe('made-up-secret-value');
  });

  test('3: these capabilities and no others are', () => {
    expect(
      buildCapabilityInventory(frodo, { includeUtils: true })
        .filter((descriptor) => descriptor.secretResult)
        .map((descriptor) => descriptor.id)
        .sort()
    ).toEqual([
      'cloud.secret.readSecretValue',
      'cloud.secret.readSecretValues',
      'idm.crypto.decrypt',
      'idm.crypto.decryptMap',
      'login.getTokens',
      'login.getTokensInteractive',
    ]);
  });
});

describe('the capabilities that make a new secret', () => {
  test('are these and no others', () => {
    expect(
      buildCapabilityInventory(frodo, { includeUtils: true })
        .filter((descriptor) => descriptor.unmaskedResult)
        .map((descriptor) => descriptor.id)
        .sort()
    ).toEqual([
      'admin.executeRfc7523AuthZGrantFlow',
      'admin.generateRfc7523AuthZGrantArtefacts',
      'admin.generateRfc7523ClientAuthNArtefacts',
      'cloud.log.createLogApiKey',
      'cloud.wsfed.generateSigningKeyPair',
      'oauth2oidc.endpoint.accessToken',
      'oauth2oidc.endpoint.accessTokenRfc7523AuthZGrant',
      'oauth2oidc.endpoint.clientCredentialsGrant',
      'utils.jose.createJwkRsa',
      'utils.jose.createJwks',
      'utils.jose.createSignedJwtToken',
    ]);
  });
});

describe('the secrets of a classic export', () => {
  const KEY = 'zion-export-key';
  const ENTRY = createSealer(KEY).seal('made-up-in-the-file', 'clientSecret');
  const before = process.env.FRODO_EXPORT_KEY;

  beforeEach(() => {
    process.env.FRODO_EXPORT_KEY = KEY;
  });
  afterAll(() => {
    if (before === undefined) delete process.env.FRODO_EXPORT_KEY;
    else process.env.FRODO_EXPORT_KEY = before;
  });

  const inText = (clientSecret: unknown) => ({
    ...STORED,
    config: JSON.stringify({ clientSecret }),
  });

  test.each([
    ['in an object', STORED, { ...STORED, clientSecret: ENTRY }],
    ['in a JSON text', inText('made-up'), inText(ENTRY)],
  ])(
    '1: an entry %s is never opened: it is the mask, and the stored value is kept',
    async (_name, held, entityData) => {
      stored = held;
      await update(entityData);
      expect(writes()).toHaveLength(1);
      expect(JSON.parse(writes()[0].body)).toEqual(held);
    }
  );

  test('2: an entry is no value of a new object', async () => {
    await expect(
      call(
        'idm.config.createConfigEntity',
        { entityId: 'zz-new', entityData: { clientSecret: ENTRY } },
        { toolName: 'frodo_dispatch' }
      )
    ).rejects.toMatchObject({ code: 'MASKED_VALUE_NOT_KEPT' });
    expect(seen).toEqual([]);
  });

  test('3: an export is not encrypted and reads no key: its secrets are masked', async () => {
    delete process.env.FRODO_EXPORT_KEY;
    const instance = instanceOf();
    const keyFile = join(homedir(), 'zz-runtime-masterkey.key');
    instance.state.setMasterKeyPath(keyFile);
    const result = await call(
      'idm.config.exportConfigEntity',
      { entityId: 'zz-config' },
      { instance, toolName: 'frodo_dispatch' }
    );
    expect(JSON.stringify(result.data)).toContain(M);
    expect(JSON.stringify(result.data)).not.toContain('$frodoSecret');
    expect(JSON.stringify(result)).not.toContain('made-up-password');
    expect(existsSync(keyFile)).toBe(false);
  });

  test('4: an entry that a tenant holds is hidden whole, with its key id', async () => {
    stored = { _id: 'zz-config', description: ENTRY };
    const result = await read();
    expect(result.data).toEqual({ _id: 'zz-config', description: M });
  });

  test('5: no capability encrypts or opens', () => {
    const all = buildCapabilityInventory(frodo, { includeUtils: true }).map(
      (capability) => capability.id
    );
    expect(all.filter((id) => id.startsWith('utils.secrets.'))).toEqual([]);
    expect(all).toContain('utils.json.stringify');
  });
});
