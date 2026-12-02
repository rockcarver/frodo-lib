/**
 * Run tests
 *
 *        npm run test:only ToolRuntime.managedObjectNames
 *
 * A capability of the MCP server that reads managed objects puts a type, an id, the name of a schema property or the name of
 * a relationship into the path of a request. The functions that it reaches refuse a value that is not one name before any
 * request (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0022-a-platform-defined-object-has-its-own-system-modules-and-a-hard-coded-list.md,
 * the key is checked as it is addressed), and the capability `idm.managed.queryManagedObjects` calls the api layer itself, so
 * a test shows that it is closed too. Each case runs through the runtime, against a loopback server that counts the requests:
 * a value that is not one name is a failed invocation and the server sees nothing; a value that is one name is one request.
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

const NOT_ONE_NAME_TYPE = 'The managed object type is not one name';
const SYSTEM_TYPE = 'is a managed system object type';

describe('idm.managed.queryManagedObjects (the capability that calls the api layer itself)', () => {
  test.each([
    ['a path to a system type', 'x/../svcacct', NOT_ONE_NAME_TYPE],
    ['a slash inside', 'a/b', NOT_ONE_NAME_TYPE],
    ['the parent folder', '..', NOT_ONE_NAME_TYPE],
    ['an escape of the parent folder', '%2e%2e', NOT_ONE_NAME_TYPE],
    ['a query', 'a?b', NOT_ONE_NAME_TYPE],
    ['a fragment', 'a#b', NOT_ONE_NAME_TYPE],
    ['a trailing slash', 'alpha_user/', NOT_ONE_NAME_TYPE],
    ['a blank at the end of a system type', 'svcacct ', NOT_ONE_NAME_TYPE],
    ['a system type', 'svcacct', SYSTEM_TYPE],
    ['the other system type', 'teammember', SYSTEM_TYPE],
    ['a system type before a path parameter', 'svcacct;x', SYSTEM_TYPE],
  ])(
    'refuses %s as the type, and the server sees nothing',
    async (_why, type, message) => {
      const outcome = await invoke('idm.managed.queryManagedObjects', { type });
      expect(outcome.ok).toBe(false);
      const error = (outcome as { error: FrodoError }).error;
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toContain(
        "failed invoking 'idm.managed.queryManagedObjects'"
      );
      expect(error.getCombinedMessage()).toContain(message);
      expect(seen).toEqual([]);
    }
  );

  test.each(['alpha_user', 'SVCACCT', 'a b'])(
    'lets the type %s through: one request',
    async (type) => {
      const outcome = await invoke('idm.managed.queryManagedObjects', { type });
      expect(outcome.ok).toBe(true);
      expect(seen).toHaveLength(1);
      expect(seen[0]).toContain(`/openidm/managed/${type.replace(' ', '%20')}`);
    }
  );
});

describe('the capabilities that put an id, a property name or a relationship name into the path', () => {
  const VALUES: [string, string][] = [
    ['a path to a system type', '../svcacct/x'],
    ['a slash inside', 'a/b'],
    ['the parent folder', '..'],
    ['the current folder', '.'],
    ['an escape of the parent folder', '%2e%2e'],
    ['a query', 'a?b'],
    ['a fragment', 'a#b'],
    ['a trailing slash', 'x/'],
    ['a blank at the end', 'a '],
  ];
  const CAPABILITIES: [
    string,
    string,
    (value: string) => Record<string, unknown>,
    string,
  ][] = [
    [
      'idm.managed.readManagedObject',
      'the id',
      (id) => ({ type: 'alpha_user', id, fields: ['*'] }),
      'The managed object id is not one name',
    ],
    [
      'idm.managed.queryRelatedManagedObjects',
      'the id',
      (id) => ({ type: 'alpha_role', id, relationship: 'members' }),
      'The managed object id is not one name',
    ],
    [
      'idm.managed.queryRelatedManagedObjects',
      'the relationship name',
      (relationship) => ({ type: 'alpha_role', id: 'id-1', relationship }),
      'The managed object relationship name is not one name',
    ],
    [
      'idm.managed.schema.readManagedObjectSchemaProperty',
      'the property name',
      (propertyName) => ({ type: 'alpha_user', propertyName }),
      'The managed object schema property name is not one name',
    ],
  ];

  test.each(
    CAPABILITIES.flatMap(([skillId, parameter, args, message]) =>
      VALUES.map(([why, value]) => ({
        skillId,
        parameter,
        args,
        message,
        why,
        value,
      }))
    )
  )(
    '$skillId refuses $why as $parameter, and the server sees nothing',
    async ({ skillId, args, message, value }) => {
      const outcome = await invoke(skillId, args(value));
      expect(outcome.ok).toBe(false);
      const error = (outcome as { error: FrodoError }).error;
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.getCombinedMessage()).toContain(message);
      expect(seen).toEqual([]);
    }
  );

  test.each(
    CAPABILITIES.map(([skillId, parameter, args]) => ({
      skillId,
      parameter,
      args,
    }))
  )(
    '$skillId lets $parameter through when it is one name: one request',
    async ({ skillId, args }) => {
      const outcome = await invoke(skillId, args('ok-1'));
      expect(outcome.ok).toBe(true);
      expect(seen).toHaveLength(1);
      expect(seen[0]).toContain('ok-1');
    }
  );
});

describe('idm.managed.resolveIdentity (a capability of the default policy: it reads a system object by the id that it is given)', () => {
  test.each([
    [
      'a DN whose id steers to the managed configuration',
      'id=../../config/managed,ou=user,ou=am-config',
    ],
    [
      'a bare id that steers to the managed configuration',
      '../../config/managed',
    ],
    ['a bare id that is a path to another type', '../alpha_user/x'],
    ['the parent folder', '..'],
    ['a query', 'a?b'],
  ])(
    'with %s the identity is unknown and the server sees nothing',
    async (_why, idOrDn) => {
      const outcome = await invoke(
        'idm.managed.resolveIdentity',
        {},
        { positionalArgs: [idOrDn] }
      );
      expect(outcome.ok).toBe(true);
      expect(JSON.stringify((outcome as { value: unknown }).value)).toContain(
        '"kind":"unknown"'
      );
      expect(seen).toEqual([]);
    }
  );

  test.each([
    ['a uuid', '03f4f90e-d1fa-433d-bc67-6349a8a6ca77'],
    [
      'a DN without a realm',
      'id=03f4f90e-d1fa-433d-bc67-6349a8a6ca77,ou=user,ou=am-config',
    ],
  ])(
    'with %s it reads the service account: one request to the type svcacct',
    async (_why, idOrDn) => {
      const outcome = await invoke(
        'idm.managed.resolveIdentity',
        {},
        { positionalArgs: [idOrDn] }
      );
      expect(outcome.ok).toBe(true);
      expect(seen).toHaveLength(1);
      expect(seen[0]).toContain(
        'GET /openidm/managed/svcacct/03f4f90e-d1fa-433d-bc67-6349a8a6ca77?'
      );
    }
  );
});

describe('idm.managedSystem capabilities that take an id (critical: only the admin policy reaches them)', () => {
  const CAPABILITIES: [
    string,
    (id: string) => Record<string, unknown>,
    string,
  ][] = [
    [
      'idm.managedSystem.readManagedSystemObject',
      (id) => ({ type: 'svcacct', id, fields: ['*'] }),
      'frodo_dispatch_read_only',
    ],
    [
      'idm.managedSystem.updateManagedSystemObjectProperties',
      (id) => ({
        type: 'svcacct',
        id,
        operations: [
          { operation: 'replace', field: '/description', value: 'x' },
        ],
      }),
      'frodo_dispatch',
    ],
  ];

  test.each(
    CAPABILITIES.flatMap(([skillId, args, toolName]) =>
      [
        ['a path to the managed configuration', '../../config/managed'],
        ['the parent folder', '..'],
        ['a path to another type', '../alpha_user/x'],
        ['a query', 'a?b'],
      ].map(([why, id]) => ({ skillId, args, toolName, why, id }))
    )
  )(
    '$skillId refuses $why as the id, and the server sees nothing',
    async ({ skillId, args, toolName, id }) => {
      const outcome = await invoke(skillId, args(id), { toolName });
      expect(outcome.ok).toBe(false);
      expect(
        (outcome as { error: FrodoError }).error.getCombinedMessage()
      ).toContain('The managed system object id is not one name');
      expect(seen).toEqual([]);
    }
  );

  test.each(CAPABILITIES)(
    '%s lets a service account id through: one request',
    async (skillId, args, toolName) => {
      const outcome = await invoke(skillId, args('ok-1'), { toolName });
      expect(outcome.ok).toBe(true);
      expect(seen).toHaveLength(1);
      expect(seen[0]).toContain('/openidm/managed/svcacct/ok-1');
    }
  );
});
