/**
 * Run tests
 *
 *        npm run test:only ToolRuntime.configEntityIds
 *
 * The capabilities `idm.config.*` of the MCP server put the id of a config entity into the path `config/<id>` of a request, and
 * `readConfigEntity` is a capability of the default policy. The id of an entity is one name, or two names joined by one slash
 * (`sync`, `endpoint/xyz`); an id such as `../managed/svcacct/x` is resolved by the request layer to another object
 * (https://github.com/rockcarver/frodo-lib/issues/1241). Each case runs through the runtime against a loopback server that counts
 * the requests: an id that is not an id is a failed invocation and the server sees nothing; an id of a good shape is one request.
 * Unit test: a loopback server answers, no recordings, no tenant.
 */
import '../index';
import http from 'http';
import { AddressInfo } from 'net';
import FrodoLib, { frodo } from '../lib/FrodoLib';
import { FrodoError } from '../ops/FrodoError';
import { buildCapabilityInventory } from './CapabilityRegistry';
import { buildToolManifest } from './ToolManifest';
import { createToolRuntime } from './ToolRuntime';

const inventory = buildCapabilityInventory(frodo, { includeUtils: false });
const manifest = buildToolManifest(inventory);
const context = { auth: { mode: 'state-config', config: {} } } as any;

let server: http.Server;
let host: string;
const seen: string[] = [];

beforeAll(async () => {
  server = http.createServer((request, response) => {
    seen.push(`${request.method} ${request.url}`);
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({
        _id: 'id-1',
        result: [{ _id: 'id-1' }],
        resultCount: 1,
        pagedResultsCookie: null,
        totalPagedResults: 1,
      })
    );
    request.resume();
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

beforeEach(() => {
  seen.length = 0;
});

function idmInstance() {
  const instance = FrodoLib({
    host,
    deploymentType: 'cloud',
    realm: 'alpha',
  });
  instance.state.setUseTokenCache(false);
  instance.state.setBearerTokenMeta({
    access_token: 'MARKER-A-0001',
    token_type: 'Bearer',
    scope: 'fr:idm:*',
    expires_in: 3600,
    expires: Date.now() + 3600 * 1000,
  } as any);
  (instance.login as any).getTokens = async () => undefined;
  return instance;
}

/** The outcome of one invocation: what the runtime returned, or the error that it threw. */
async function invoke(
  skillId: string,
  namedArgs: Record<string, unknown>,
  options: { positionalArgs?: unknown[]; toolName?: string } = {}
): Promise<{ ok: true; value: unknown } | { ok: false; error: FrodoError }> {
  const instance = idmInstance();
  const runtime = createToolRuntime(manifest, inventory, {} as any, {
    resolveFrodoForRequest: () => instance,
  });
  try {
    const value = await runtime.executeTool({
      toolName: options.toolName ?? 'frodo_dispatch_read_only',
      arguments: options.positionalArgs
        ? { skillId, positionalArgs: options.positionalArgs }
        : { skillId, namedArgs },
      context,
    });
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: error as FrodoError };
  }
}

const caps = ((inventory as any).capabilities ?? inventory) as {
  id: string;
  operationType: string;
}[];
/** the tool that a capability is invoked with: read capabilities through the read-only tool, the others through the other */
function toolFor(skillId: string): string {
  const operation =
    caps.find((capability) => capability.id === skillId)?.operationType ??
    'update';
  return ['read', 'list', 'search', 'count'].includes(operation)
    ? 'frodo_dispatch_read_only'
    : 'frodo_dispatch';
}

const MESSAGE =
  'The config entity id is not one name, or two names joined by one "/"';

const CAPABILITIES: [string, (id: string) => Record<string, unknown>][] = [
  ['idm.config.readConfigEntity', (entityId) => ({ entityId })],
  ['idm.config.exportConfigEntity', (entityId) => ({ entityId })],
  [
    'idm.config.updateConfigEntity',
    (entityId) => ({ entityId, entityData: { _id: 'x' } }),
  ],
  [
    'idm.config.createConfigEntity',
    (entityId) => ({ entityId, entityData: { _id: 'x' } }),
  ],
  [
    'idm.config.readSubConfigEntity',
    (entityId) => ({ entityId, name: 'alpha_user' }),
  ],
];

const HOSTILE: [string, string][] = [
  ['a path to a managed system object', '../managed/svcacct/x'],
  ['three names', 'a/b/c'],
  ['an empty name inside', 'a//b'],
  ['a leading slash', '/OrgPrivileges'],
  ['the parent folder', '..'],
  ['a query', 'a?b'],
  ['a fragment', 'a#b'],
  ['an escape of the parent folder', '%2e%2e'],
  ['a blank at the end', 'sync '],
];

describe('the capabilities idm.config.*: an id that is not the id of a config entity sends no request', () => {
  test.each(
    CAPABILITIES.flatMap(([skillId, args]) =>
      HOSTILE.map(([why, id]) => ({ skillId, args, why, id }))
    )
  )(
    '$skillId refuses $why as the id, and the server sees nothing',
    async ({ skillId, args, id }) => {
      const outcome = await invoke(skillId, args(id), {
        toolName: toolFor(skillId),
      });
      expect(outcome.ok).toBe(false);
      const error = (outcome as { error: FrodoError }).error;
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.getCombinedMessage()).toContain(MESSAGE);
      expect(seen).toEqual([]);
    }
  );

  test.each([
    'idm.config.readConfigEntity',
    'idm.config.exportConfigEntity',
    'idm.config.updateConfigEntity',
  ])(
    '%s lets the ids sync and endpoint/xyz through: one request each',
    async (skillId) => {
      const args = CAPABILITIES.find(([id]) => id === skillId)[1];
      for (const id of ['sync', 'endpoint/xyz']) {
        seen.length = 0;
        const outcome = await invoke(skillId, args(id), {
          toolName: toolFor(skillId),
        });
        expect(outcome.ok).toBe(true);
        expect(seen).toHaveLength(1);
        expect(seen[0]).toContain(`/openidm/config/${id}`);
      }
    }
  );

  test.each(HOSTILE)(
    'idm.config.importConfigEntities refuses %s as a key of the file: one failed item that does not hold the key, nothing is sent',
    async (_why, id) => {
      const outcome = await invoke(
        'idm.config.importConfigEntities',
        {
          importData: { meta: {}, idm: { [id]: { _id: 'x' } } },
          options: { entitiesToImport: undefined, validate: false },
        },
        { toolName: 'frodo_dispatch' }
      );
      expect(outcome.ok).toBe(true);
      const value = (outcome as unknown as { value: any }).value;
      expect(value.partial).toBe(true);
      expect(value.itemResults.failedCount).toBe(1);
      expect(value.itemResults.failures[0].message).toContain(MESSAGE);
      // a short key can be a part of the words of the rule (`..`), so only a longer one is looked for
      if (id.length > 2) expect(JSON.stringify(value)).not.toContain(id);
      expect(seen).toEqual([]);
    }
  );

  test('idm.config.importConfigEntities imports the keys of a good shape and fails the others, in one call', async () => {
    const outcome = await invoke(
      'idm.config.importConfigEntities',
      {
        importData: {
          meta: {},
          idm: {
            sync: { _id: 'sync' },
            '../managed/svcacct/x': { _id: 'x' },
            'endpoint/xyz': { _id: 'endpoint/xyz' },
          },
        },
        options: { entitiesToImport: undefined, validate: false },
      },
      { toolName: 'frodo_dispatch' }
    );
    expect(outcome.ok).toBe(true);
    const value = (outcome as unknown as { value: any }).value;
    expect(value.itemResults.succeededCount).toBe(2);
    expect(value.itemResults.failedCount).toBe(1);
    expect(seen.sort()).toEqual([
      'PUT /openidm/config/endpoint/xyz',
      'PUT /openidm/config/sync',
    ]);
  });
});
