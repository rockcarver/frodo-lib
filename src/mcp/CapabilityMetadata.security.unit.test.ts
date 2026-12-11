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
import { buildCapabilityInventory } from './CapabilityRegistry';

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
