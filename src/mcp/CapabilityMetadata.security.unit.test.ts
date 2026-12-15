/**
 * Run tests
 *
 *        npm run test:only -- src/mcp/CapabilityMetadata.security
 *
 * The MCP metadata of the planning of security mitigations
 * (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0001-every-special-capability-has-a-reviewed-risk-entry.md,
 * every special capability has a reviewed risk entry). `security.mitigate.plan` changes nothing in a tenant, but its
 * result holds raw configuration values, so it is not a low-risk read, and it stays out of the capability inventory
 * until the security capabilities are reviewed for MCP.
 *
 * Hermetic: no tenant, no recording.
 */
import { frodo } from '../lib/FrodoLib';
import { CAPABILITY_META } from './CapabilityMetadata';
import { applyCapabilityPolicy, MCP_POLICY_PRESETS } from './CapabilityPolicy';
import { buildCapabilityInventory } from './CapabilityRegistry';
import type { McpCapabilityDescriptor } from './CapabilityTypes';

describe('the MCP metadata of the planning of security mitigations', () => {
  const meta = CAPABILITY_META['security.mitigate.plan'];

  it('has a reviewed entry that does not write but is medium risk', () => {
    expect(meta).toMatchObject({
      excluded: true,
      operationType: 'special',
      mutating: false,
      riskClass: 'medium',
    });
  });

  it('says in its note that the result holds raw configuration values and must not be printed or sent', () => {
    expect(meta.notes).toContain('raw configuration values');
    expect(meta.notes).toContain('do not print, log, store or send it');
    expect(meta.notes).toContain(
      'https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0013-secrets-are-never-exported-in-the-clear.md'
    );
  });

  it('is a method of the facade, and in no inventory', () => {
    expect(typeof frodo.security.mitigate.plan).toBe('function');
    const ids = new Set(
      buildCapabilityInventory(frodo, { includeUtils: false }).map(
        (capability) => capability.id
      )
    );
    expect(ids.has('security.mitigate.plan')).toBe(false);
  });

  it('is excluded like every other security capability', () => {
    const security = Object.entries(CAPABILITY_META).filter(([id]) =>
      id.startsWith('security.')
    );
    expect(security.length).toBeGreaterThan(1);
    for (const [, entry] of security) expect(entry.excluded).toBe(true);
  });
});

describe('the MCP metadata of the writes of security mitigations', () => {
  const ids = ['security.mitigate.apply', 'security.mitigate.revert'] as const;

  it.each(ids)(
    '%s has a reviewed entry that writes to a tenant and is critical',
    (id) => {
      expect(CAPABILITY_META[id]).toMatchObject({
        excluded: true,
        operationType: 'special',
        mutating: true,
        riskClass: 'critical',
      });
      // the default is the full-trust tier: no entry says another
      expect(CAPABILITY_META[id].trustTier).toBeUndefined();
    }
  );

  it.each(ids)(
    '%s says in its note that it writes, and that raw values must be handled like the configuration',
    (id) => {
      const notes = CAPABILITY_META[id].notes ?? '';
      expect(notes).toContain('Writes to the tenant');
      expect(notes).toContain('raw configuration values');
      expect(notes).toContain(
        'https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0013-secrets-are-never-exported-in-the-clear.md'
      );
    }
  );

  it.each(ids)('%s is a method of the facade, and in no inventory', (id) => {
    const [, , method] = id.split('.');
    expect(typeof frodo.security.mitigate[method]).toBe('function');
    const inventory = buildCapabilityInventory(frodo, { includeUtils: false });
    expect(inventory.some((capability) => capability.id === id)).toBe(false);
  });

  it.each(ids)(
    '%s is not a kind of capability that the read-only dispatch takes',
    (id) => {
      // the read-only dispatch takes these operation types and no others
      const readOnly = ['count', 'read', 'list', 'search'];
      expect(readOnly).not.toContain(CAPABILITY_META[id].operationType);
    }
  );

  it.each(ids)(
    '%s would be offered by the admin preset alone, if it were not excluded',
    (id) => {
      const meta = CAPABILITY_META[id];
      const descriptor = {
        id,
        kind: 'special',
        operationType: meta.operationType,
        riskClass: meta.riskClass,
        trustTier: meta.trustTier ?? 'full-trust',
      } as McpCapabilityDescriptor;
      const offered = Object.values(MCP_POLICY_PRESETS)
        .filter(
          (policy) => applyCapabilityPolicy([descriptor], policy).length === 1
        )
        .map((policy) => policy.name);
      expect(offered).toEqual(['admin']);
    }
  );
});
