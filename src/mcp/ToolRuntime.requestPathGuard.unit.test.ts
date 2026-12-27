/**
 * Run tests
 *
 *        npm run test:only ToolRuntime.requestPathGuard
 *
 * A capability of the MCP server that puts an id into the path of a request reaches the request path guard: an id with a
 * dot segment (`../managed/svcacct/x`, also escaped, with a path parameter or with backslashes) is a failed invocation and
 * the server sees nothing, whatever the capability is and whatever the id is for. That includes the capabilities of the
 * read-only preset (`idm.recon.readRecon`, `cloud.idmFeature.readIdmFeature`, `idm.system.readSystemObject`,
 * `idm.config.readConfigEntity` and the others below), which could reach the managed system objects through a `..` before the
 * guard existed. A good id is one request. Each case runs through the runtime against a loopback server that counts the
 * requests. Unit test: no recordings, no tenant.
 */
import '../index';
import { FrodoError } from '../ops/FrodoError';
import { Loopback, startLoopback } from '../test/utils/McpRouteKit';

let loopback: Loopback;

beforeAll(async () => {
  loopback = await startLoopback();
});

afterAll(async () => {
  await loopback.close();
});

beforeEach(() => {
  loopback.seen.length = 0;
});

/** the codes of an error and of the errors that it wraps */
function codesOf(error: FrodoError, seen = new Set<unknown>()): string[] {
  if (!error || seen.has(error)) return [];
  seen.add(error);
  return [
    ...(error.code ? [error.code] : []),
    ...(error.originalErrors ?? []).flatMap((cause) =>
      codesOf(cause as FrodoError, seen)
    ),
  ];
}

/** the ids that leave the route of the capability for another object: each is one failed invocation with no request */
const LEAVES_THE_ROUTE: [string, string][] = [
  ['a path to a managed system object', '../managed/svcacct/x'],
  ['a path one level deeper', 'a/../../managed/svcacct/x'],
  ['the parent folder', '..'],
  ['an escaped parent folder', '%2e%2e/managed/svcacct/x'],
  ['an escaped parent folder in upper case', '%2E%2E/managed/svcacct/x'],
  ['a path parameter on the parent folder', '..;x/managed/svcacct/x'],
  ['an escaped slash', '..%2fmanaged%2fsvcacct%2fx'],
  ['an escaped slash, escaped twice', '..%252fmanaged%252fsvcacct%252fx'],
  ['backslashes', '..\\managed\\svcacct\\x'],
  ['an escaped backslash', '..%5cmanaged%5csvcacct%5cx'],
  ['a control character', 'x%00'],
  ['a fragment', 'x#y'],
];

type Capability = {
  capabilityId: string;
  /** which preset reaches it: the read-only preset (low risk reads) or an agent */
  who: 'read-only' | 'other';
  /** the slot that is under test, in words */
  slot: string;
  args: (value: string) => Record<string, unknown>;
  /** the start of the request that a good value gives */
  request: (value: string) => string;
  noGoodValue?: boolean;
  /**
   * The text of the check that refuses before the request is built, for a slot that has one besides the guard: the id of a
   * regular role is compared with the list of the system roles, so it has to be one name first
   * (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0022-a-platform-defined-object-has-its-own-system-modules-and-a-hard-coded-list.md:
   * a platform-defined object has its own system modules and a hard-coded list).
   */
  precondition?: string;
};

const CAPABILITIES: Capability[] = [
  {
    capabilityId: 'idm.recon.readRecon',
    who: 'read-only',
    slot: 'the id of the run',
    args: (reconId) => ({ reconId }),
    request: (v) => `GET /openidm/recon/${v}`,
  },
  {
    capabilityId: 'idm.recon.cancelRecon',
    who: 'other',
    slot: 'the id of the run',
    args: (reconId) => ({ reconId }),
    request: (v) => `POST /openidm/recon/${v}?_action=cancel`,
  },
  {
    capabilityId: 'cloud.idmFeature.readIdmFeature',
    who: 'read-only',
    slot: 'the id of the feature',
    args: (featureId) => ({ featureId }),
    request: (v) => `GET /openidm/feature/${v}`,
  },
  {
    capabilityId: 'cloud.idmFeature.validateIdmFeature',
    who: 'read-only',
    slot: 'the id of the feature',
    args: (featureId) => ({ featureId }),
    request: (v) => `POST /openidm/feature/${v}?_action=validate`,
  },
  {
    capabilityId: 'cloud.idmFeature.installIdmFeature',
    who: 'other',
    slot: 'the id of the feature',
    args: (featureId) => ({ featureId }),
    request: (v) => `POST /openidm/feature/${v}?_action=install`,
  },
  {
    capabilityId: 'idm.system.readSystemObject',
    who: 'read-only',
    slot: 'the id of the object',
    args: (systemObjectId) => ({
      systemName: 'Entra',
      systemObjectType: 'User',
      systemObjectId,
    }),
    request: (v) => `GET /openidm/system/Entra/User/${v}`,
  },
  {
    capabilityId: 'idm.system.readSystemObject',
    who: 'read-only',
    slot: 'the type of the object',
    args: (systemObjectType) => ({
      systemName: 'Entra',
      systemObjectType,
      systemObjectId: 'x',
    }),
    request: (v) => `GET /openidm/system/Entra/${v}/x`,
  },
  {
    capabilityId: 'idm.system.readSystemObject',
    who: 'read-only',
    slot: 'the name of the system',
    args: (systemName) => ({
      systemName,
      systemObjectType: 'User',
      systemObjectId: 'x',
    }),
    request: (v) => `GET /openidm/system/${v}/User/x`,
  },
  {
    capabilityId: 'idm.system.queryAllSystemObjectIds',
    who: 'read-only',
    slot: 'the name of the system',
    args: (systemName) => ({ systemName, systemObjectType: 'User' }),
    request: (v) => `GET /openidm/system/${v}/User?_queryId=query-all-ids`,
  },
  {
    capabilityId: 'idm.system.updateSystemObject',
    who: 'other',
    slot: 'the id of the object',
    args: (systemObjectId) => ({
      systemName: 'Entra',
      systemObjectType: 'User',
      systemObjectId,
      systemObjectData: { _id: 'x' },
    }),
    request: (v) => `PUT /openidm/system/Entra/User/${v}`,
  },
  {
    capabilityId: 'idm.system.deleteSystemObject',
    who: 'other',
    slot: 'the id of the object',
    args: (systemObjectId) => ({
      systemName: 'Entra',
      systemObjectType: 'User',
      systemObjectId,
    }),
    request: (v) => `DELETE /openidm/system/Entra/User/${v}`,
  },
  {
    capabilityId: 'idm.config.readConfigEntity',
    who: 'read-only',
    slot: 'the id of the entity',
    args: (entityId) => ({ entityId }),
    request: (v) => `GET /openidm/config/${v}`,
  },
  {
    capabilityId: 'idm.config.updateConfigEntity',
    who: 'other',
    slot: 'the id of the entity',
    args: (entityId) => ({ entityId, entityData: { _id: 'x' } }),
    request: (v) => `PUT /openidm/config/${v}`,
  },
  {
    capabilityId: 'idm.managed.readManagedObject',
    who: 'read-only',
    slot: 'the id of the object',
    args: (id) => ({ type: 'alpha_user', id }),
    request: (v) => `GET /openidm/managed/alpha_user/${v}`,
  },
  {
    capabilityId: 'role.readInternalRole',
    who: 'read-only',
    slot: 'the id of the role',
    precondition: 'The internal role id is not one name',
    args: (roleId) => ({ roleId }),
    request: (v) => `GET /openidm/internal/role/${v}`,
  },
  {
    capabilityId: 'script.readScript',
    who: 'read-only',
    slot: 'the id of the script',
    args: (scriptId) => ({ scriptId }),
    request: (v) => `GET /am/json/realms/root/realms/alpha/scripts/${v}`,
  },
  {
    capabilityId: 'cloud.variable.readVariable',
    // the answer of the loopback server is not a variable: the good value is not tested for this one
    noGoodValue: true,
    who: 'read-only',
    slot: 'the id of the variable',
    args: (variableId) => ({ variableId }),
    request: (v) => `GET /environment/variables/${v}`,
  },
];

describe('an id that leaves the route is a failed invocation, and the server sees nothing', () => {
  test.each(
    CAPABILITIES.flatMap((capability) =>
      LEAVES_THE_ROUTE.map(([why, value]) => ({ ...capability, why, value }))
    )
  )(
    '$capabilityId ($who) refuses $why as $slot',
    async ({ capabilityId, args, value, precondition }) => {
      const outcome = await loopback.invoke(capabilityId, args(value));
      expect(outcome.ok).toBe(false);
      const error = (outcome as { error: FrodoError }).error;
      expect(error).toBeInstanceOf(FrodoError);
      if (precondition) {
        // refused before the request is built, by the one-name check that the list compare needs
        expect(error.getCombinedMessage()).toContain(precondition);
      } else {
        expect(codesOf(error)).toContain('REQUEST_PATH_REFUSED');
        expect(error.getCombinedMessage()).toContain(
          'The request was not sent'
        );
      }
      expect(loopback.seen).toEqual([]);
    }
  );

  test.each(CAPABILITIES.filter((c) => !c.noGoodValue))(
    '$capabilityId lets a good value through as $slot: one request',
    async ({ capabilityId, args, request }) => {
      const outcome = await loopback.invoke(capabilityId, args('ok-1'));
      expect(outcome.ok).toBe(true);
      expect(loopback.seen).toHaveLength(1);
      expect(loopback.seen[0].startsWith(request('ok-1'))).toBe(true);
    }
  );

  test('the capabilities of the read-only preset never reach a managed system object through a dot segment', async () => {
    const readOnly = CAPABILITIES.filter((c) => c.who === 'read-only');
    expect(readOnly.length).toBeGreaterThan(8);
    for (const capability of readOnly) {
      for (const [, value] of LEAVES_THE_ROUTE) {
        await loopback.invoke(capability.capabilityId, capability.args(value));
      }
    }
    expect(loopback.seen).toEqual([]);
  });

  test('a configuration entity of three names, and an empty name, are refused by the row of the table', async () => {
    for (const entityId of ['a/b/c', 'a//b', '/OrgPrivileges', 'a/']) {
      const outcome = await loopback.invoke('idm.config.readConfigEntity', {
        entityId,
      });
      expect(outcome.ok).toBe(false);
      expect(
        (outcome as { error: FrodoError }).error.getCombinedMessage()
      ).toContain('configuration entity');
    }
    expect(loopback.seen).toEqual([]);
    for (const entityId of ['sync', 'endpoint/xyz', 'ui/themerealm']) {
      loopback.seen.length = 0;
      const outcome = await loopback.invoke('idm.config.readConfigEntity', {
        entityId,
      });
      expect(outcome.ok).toBe(true);
      expect(loopback.seen).toEqual([`GET /openidm/config/${entityId}`]);
    }
  });

  test('an id that is a feature of four names goes through, and a feature with a dot segment does not', async () => {
    const good = await loopback.invoke('cloud.idmFeature.readIdmFeature', {
      featureId: 'audit/activity/watchedFields/wildcard',
    });
    expect(good.ok).toBe(true);
    expect(loopback.seen).toHaveLength(1);
    loopback.seen.length = 0;
    const bad = await loopback.invoke('cloud.idmFeature.readIdmFeature', {
      featureId: 'audit/../../managed/svcacct/x',
    });
    expect(bad.ok).toBe(false);
    expect(loopback.seen).toEqual([]);
  });
});
