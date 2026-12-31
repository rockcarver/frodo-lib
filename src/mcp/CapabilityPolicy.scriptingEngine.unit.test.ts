import { frodo } from '../lib/FrodoLib';
import { applyCapabilityPolicy, MCP_POLICY_PRESETS } from './CapabilityPolicy';
import { buildCapabilityInventory } from './CapabilityRegistry';

/**
 * The script engine configuration in the capability registry. Its update changes what every script of a type may do on the
 * whole server, so it is critical: only the `admin` preset reaches it.
 * Unit test: the registry is built from the facade, there is no network.
 */

const inventory = buildCapabilityInventory(frodo, {
  excludeTopLevelDomains: ['utils', 'factory'],
});
const byId = (id: string) =>
  inventory.find((capability) => capability.id === id)!;

const READ = 'scriptType.readScriptingEngineConfiguration';
const UPDATE = 'scriptType.updateScriptingEngineConfiguration';

describe('the capabilities of the script engine configuration', () => {
  test('the update is critical, changes the server and takes no realm', () => {
    expect(byId(UPDATE)).toMatchObject({
      operationType: 'update',
      riskClass: 'critical',
      mutating: true,
      supportsRealm: false,
    });
  });

  test('the read changes nothing and takes no realm', () => {
    expect(byId(READ)).toMatchObject({
      riskClass: 'low',
      mutating: false,
      supportsRealm: false,
    });
  });

  test.each(['read-only', 'agentic', 'standard'] as const)(
    'the %s preset denies the update',
    (preset) => {
      expect(
        applyCapabilityPolicy([byId(UPDATE)], MCP_POLICY_PRESETS[preset])
      ).toEqual([]);
    }
  );

  test('the admin preset allows the update', () => {
    expect(
      applyCapabilityPolicy([byId(UPDATE)], MCP_POLICY_PRESETS.admin)
    ).toHaveLength(1);
  });
});
