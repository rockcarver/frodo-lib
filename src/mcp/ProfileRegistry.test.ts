/**
 * Verifies profile registry coverage and subtree mapping completeness.
 */

import { frodo } from '../lib/FrodoLib';
import { buildCapabilityInventory } from './CapabilityRegistry';
import {
  capabilityMatchesAnyProfile,
  capabilityMatchesDisabled,
  getMcpProfileDefinition,
  listAllMcpProfiles,
  listMcpProfiles,
  resolveMcpProfileSelection,
} from './ProfileRegistry';

describe('MCP profile registry', () => {
  test('derives all from the non-disabled profile universe', () => {
    const all = getMcpProfileDefinition('all');
    const visibleProfiles = listMcpProfiles();

    expect(all.derived).toBe(true);
    expect(all.includePathPrefixes).toBeDefined();
    expect(all.includePathPrefixes?.length).toBeGreaterThan(0);
    expect(visibleProfiles.map((profile) => profile.name)).toContain('all');
    expect(listAllMcpProfiles().map((profile) => profile.name)).toContain(
      'disabled'
    );
  });

  test('covers every discovered capability with a profile or disabled mapping', () => {
    const capabilities = buildCapabilityInventory(frodo, {
      includeUtils: false,
    });

    const uncovered = capabilities
      .filter((capability) => !capabilityMatchesAnyProfile(capability))
      .filter((capability) => !capabilityMatchesDisabled(capability))
      .map((capability) => capability.id)
      .sort();

    expect(uncovered).toEqual([]);
  });

  test('P1: lists the security profile after managed-objects and before self-service, and names the security capabilities by their path', () => {
    const names = listMcpProfiles().map((profile) => profile.name);
    expect(names.slice(names.indexOf('managed-objects'))).toEqual([
      'managed-objects',
      'security',
      'self-service',
    ]);
    expect(listAllMcpProfiles().map((profile) => profile.name)).toContain(
      'security'
    );
    expect(getMcpProfileDefinition('security')).toMatchObject({
      name: 'security',
      description:
        'Security findings and checks. Reads only: nothing is written and no mitigation is offered.',
      includePathPrefixes: ['security'],
    });
    expect(getMcpProfileDefinition('security').hidden).not.toBe(true);
    // the profile takes the domain of the security capabilities and no other, and `all` takes it too
    expect(
      resolveMcpProfileSelection('security').inventoryOptions
        ?.includeTopLevelDomains
    ).toEqual(['security']);
    expect(getMcpProfileDefinition('all').includePathPrefixes).toContain(
      'security'
    );
  });

  test('P1: no profile but security and all names the security capabilities', () => {
    for (const profile of listAllMcpProfiles()) {
      if (profile.name === 'security' || profile.name === 'all') continue;
      expect({
        profile: profile.name,
        prefixes: (profile.includePathPrefixes ?? []).filter(
          (prefix) => prefix === 'security' || prefix.startsWith('security.')
        ),
      }).toEqual({ profile: profile.name, prefixes: [] });
    }
  });
});
