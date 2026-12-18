/**
 * Which capabilities of the features of the two frameworks each built-in policy preset offers, and which profile holds them.
 *
 * Run with:
 *
 *        npm run test:only CapabilityPolicy.feature
 *
 * The reads of the features are low-risk reads that every preset with reads offers. The installs and the uninstall of
 * the environment features, and the two functions of the facade that route to them, are `critical`: an install can turn a
 * server or a workload of the tenant on and an uninstall can stop it, so only the `admin` preset offers them. This test pins
 * the decision (a change of the class makes it fail) and the place of the functions in the profiles: the apps profile
 * reads the features and never installs them, the platform-admin profile holds all of them. No tenant is needed.
 */
import { frodo } from '../lib/FrodoLib';
import { applyCapabilityPolicy, MCP_POLICY_PRESETS } from './CapabilityPolicy';
import { buildCapabilityInventory } from './CapabilityRegistry';
import { resolveMcpProfileSelection } from './ProfileRegistry';

const READS = [
  'cloud.env.readEnvFeatures',
  'cloud.env.readEnvFeature',
  'cloud.feature.readFeatures',
  'cloud.feature.readFeature',
];
const WRITES = [
  'cloud.env.installEnvFeature',
  'cloud.env.uninstallEnvFeature',
  'cloud.feature.installFeature',
  'cloud.feature.uninstallFeature',
];

const inventory = buildCapabilityInventory(frodo, {
  includeTopLevelDomains: ['cloud'],
  includeUtils: false,
});
const byId = (id: string) =>
  inventory.find((capability) => capability.id === id)!;
const offered = (preset: keyof typeof MCP_POLICY_PRESETS, ids: string[]) =>
  applyCapabilityPolicy(
    inventory.filter((capability) => ids.includes(capability.id)),
    MCP_POLICY_PRESETS[preset]
  )
    .map((capability) => capability.id)
    .sort();

describe('the feature capabilities in the inventory', () => {
  test('1: all eight are there', () => {
    for (const id of [...READS, ...WRITES]) expect(byId(id)).toBeDefined();
  });

  test.each(READS)('2: %s is a low-risk read that changes nothing', (id) => {
    expect(byId(id)).toMatchObject({
      riskClass: 'low',
      annotations: { readOnlyHint: true, destructiveHint: false },
    });
  });

  test.each(WRITES)('3: %s is critical and not a read', (id) => {
    expect(byId(id).riskClass).toBe('critical');
    expect(byId(id).annotations.readOnlyHint).toBe(false);
  });

  test.each([
    'cloud.env.uninstallEnvFeature',
    'cloud.feature.uninstallFeature',
  ])('4: %s is destructive', (id) => {
    expect(byId(id).annotations.destructiveHint).toBe(true);
  });

  test('5: installFeature carries the flag irreversible, because its id may name an IDM feature that only support can roll back; no other feature capability does', () => {
    expect(byId('cloud.feature.installFeature').irreversible).toBe(true);
    expect(byId('cloud.feature.installFeature').annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
    expect(byId('cloud.feature.installFeature').notes).toContain(
      'Irreversible because the id may name an IDM feature'
    );
    for (const id of [...READS, ...WRITES]) {
      if (id !== 'cloud.feature.installFeature') {
        expect(byId(id).irreversible).not.toBe(true);
      }
    }
  });

  test('6: the notes of the two installs say how to tell them from the one-way IDM install', () => {
    expect(byId('cloud.env.installEnvFeature').notes).toContain(
      'cloud.idmFeature.installIdmFeature'
    );
    expect(byId('cloud.feature.uninstallFeature').notes).toContain(
      'cannot be undone'
    );
  });

  test.each(WRITES)(
    '6b: the notes of %s name the default and the ceiling of the wait, which holds a tool call open',
    (id) => {
      const notes = byId(id).notes as string;
      expect(notes).toContain('default 5000');
      expect(notes).toContain('default 20 minutes, 1200000');
      expect(notes).toContain('at most 2147483647');
      expect(notes).toContain('holds the tool call open');
    }
  );
});

describe('the policy presets', () => {
  test.each(['read-only', 'agentic', 'standard', 'admin'] as const)(
    '7: %s offers the reads of the features',
    (preset) => {
      expect(offered(preset, READS)).toEqual([...READS].sort());
    }
  );

  test.each(['read-only', 'agentic', 'standard'] as const)(
    '8: %s offers none of the installs and the uninstalls',
    (preset) => {
      expect(offered(preset, WRITES)).toEqual([]);
    }
  );

  test('9: admin offers all four installs and uninstalls', () => {
    expect(offered('admin', WRITES)).toEqual([...WRITES].sort());
  });
});

describe('the profiles', () => {
  /** The capabilities that the profile lets through when the admin preset is used (the profile is the filter). */
  const inProfile = (profile: 'apps' | 'platform-admin') =>
    new Set(
      applyCapabilityPolicy(inventory, {
        ...MCP_POLICY_PRESETS.admin,
        ...resolveMcpProfileSelection(profile).policyOverride,
      }).map((capability) => capability.id)
    );

  test('10: the apps profile reads the features of both frameworks and never installs or uninstalls one', () => {
    const apps = inProfile('apps');
    expect(apps.has('cloud.feature.readFeatures')).toBe(true);
    expect(apps.has('cloud.feature.readFeature')).toBe(true);
    expect(apps.has('cloud.feature.hasFeature')).toBe(true);
    for (const id of WRITES) expect(apps.has(id)).toBe(false);
  });

  test('11: the platform-admin profile holds the reads and the writes', () => {
    const admin = inProfile('platform-admin');
    for (const id of [...READS, ...WRITES]) expect(admin.has(id)).toBe(true);
  });
});
