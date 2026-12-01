import { frodo } from '../lib/FrodoLib';
import { applyCapabilityPolicy, MCP_POLICY_PRESETS } from './CapabilityPolicy';
import { buildCapabilityInventory } from './CapabilityRegistry';

/**
 * The internal system roles in the capability registry. The delete of an internal system role is a critical capability: the
 * `read-only`, `agentic` and `standard` presets deny every critical capability, so only `admin` reaches it. The regular role
 * capabilities do not name a system role, and the system roles have three capabilities of their own, no more.
 * Unit test: the registry is built from the facade, there is no network.
 */

const inventory = buildCapabilityInventory(frodo, {
  excludeTopLevelDomains: ['utils', 'factory'],
});
const byId = (id: string) =>
  inventory.find((capability) => capability.id === id);

const DELETE = 'roleSystem.deleteInternalSystemRole';

describe('the capabilities of the internal system roles', () => {
  test('there are three, and the facade has no other function in that namespace', () => {
    expect(
      inventory
        .filter((capability) => capability.modulePath[0] === 'roleSystem')
        .map((capability) => capability.id)
        .sort()
    ).toEqual([
      DELETE,
      'roleSystem.readInternalSystemRole',
      'roleSystem.readInternalSystemRoles',
    ]);
    expect(Object.keys(frodo.roleSystem).sort()).toEqual([
      'deleteInternalSystemRole',
      'readInternalSystemRole',
      'readInternalSystemRoles',
    ]);
  });

  test('no function of the regular role namespace reads, lists or deletes an internal system role by name', () => {
    expect(
      Object.keys(frodo.role).filter((name) => /System/.test(name))
    ).toEqual([]);
  });

  test('the delete is a critical delete that changes a tenant', () => {
    const capability = byId(DELETE);
    expect(capability).toMatchObject({
      operationType: 'delete',
      riskClass: 'critical',
      mutating: true,
      destructive: true,
      supportsRealm: false,
    });
  });

  test('the reads are not critical, and change nothing', () => {
    for (const id of [
      'roleSystem.readInternalSystemRole',
      'roleSystem.readInternalSystemRoles',
    ]) {
      expect(byId(id)).toMatchObject({ mutating: false, destructive: false });
      expect(byId(id)?.riskClass).not.toBe('critical');
    }
  });

  test.each(['read-only', 'agentic', 'standard'] as const)(
    'the %s preset denies the delete',
    (preset) => {
      const allowed = applyCapabilityPolicy(
        [byId(DELETE)!],
        MCP_POLICY_PRESETS[preset]
      );
      expect(allowed).toEqual([]);
    }
  );

  test('the admin preset allows the delete', () => {
    expect(
      applyCapabilityPolicy([byId(DELETE)!], MCP_POLICY_PRESETS.admin).map(
        (capability) => capability.id
      )
    ).toEqual([DELETE]);
  });
});
