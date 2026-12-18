/**
 * Verifies that the manifest builder correctly collapses a capability inventory
 * into the reduced MCP tool surface.
 *
 * @remarks
 * Tests focus on structural correctness (tool counts, shape, property values)
 * and the policy-transparent ceiling guarantee that ensures agent usability.
 * Integration with live Frodo inventory is intentionally lightweight — the
 * `authn` and `idm` domains are used as representative domains rather than
 * the full library surface.
 */

import { frodo } from '../lib/FrodoLib';
import { applyCapabilityPolicy, MCP_POLICY_PRESETS } from './CapabilityPolicy';
import { buildCapabilityInventory } from './CapabilityRegistry';
import { buildToolManifest } from './ToolManifest';
import type { McpToolManifest } from './ToolManifest';

describe('MCP tool manifest builder', () => {
  test('includes target metadata and catalog counts without catalog contents', () => {
    const inventory = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['idm'],
    });
    const manifest = buildToolManifest(inventory, {
      managedObjectTypes: ['alpha_user', 'group'],
      configEntityIds: ['alphaOrgPrivileges', 'fieldPolicy/alpha_user'],
      configEntityHydrationStatus: 'available',
      activeTarget: {
        host: 'https://example.test',
        profile: 'managed-objects',
      },
    });

    expect(manifest.discoveryTool.activeTarget).toEqual({
      host: 'https://example.test',
      profile: 'managed-objects',
    });
    expect(manifest.discoveryTool.managedObjectTypeCount).toBe(2);
    expect(manifest.discoveryTool.configEntityIdCount).toBe(2);
    expect(manifest.discoveryTool.configEntityHydrationStatus).toBe(
      'available'
    );
    expect(manifest.discoveryTool).not.toHaveProperty('managedObjectTypes');
    expect(manifest.discoveryTool).not.toHaveProperty('configEntityIds');
  });

  test('produces a valid manifest shape from a domain inventory', () => {
    const inventory = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['authn'],
    });
    const manifest: McpToolManifest = buildToolManifest(inventory);

    expect(manifest.backingDescriptorCount).toBe(inventory.length);
    expect(manifest.totalToolCount).toBe(manifest.canonicalTools.length + 1);
    expect(manifest.discoveryTool.toolName).toBe('frodo_discover');
  });

  test('every generic tool has at least one supported object type', () => {
    const inventory = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['authn'],
    });
    const manifest = buildToolManifest(inventory);

    for (const tool of manifest.genericTools) {
      expect(tool.supportedObjectTypes.length).toBeGreaterThan(0);
    }
  });

  test('generic tool names follow the frodo_<operationType> convention', () => {
    const inventory = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['authn'],
    });
    const manifest = buildToolManifest(inventory);

    for (const tool of manifest.genericTools) {
      expect(tool.toolName).toBe(`frodo_${tool.operationType}`);
    }
  });

  test('read-only policy restricts generic tools to count/read/list/search', () => {
    const inventory = applyCapabilityPolicy(
      buildCapabilityInventory(frodo, { includeTopLevelDomains: ['authn'] }),
      MCP_POLICY_PRESETS['read-only']
    );
    const manifest = buildToolManifest(inventory);

    const ops = manifest.genericTools.map((t) => t.operationType);
    expect(
      ops.every((op) => ['count', 'read', 'list', 'search'].includes(op))
    ).toBe(true);
  });

  test('discovery tool lists all domains present in generic tools', () => {
    const inventory = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['authn'],
    });
    const manifest = buildToolManifest(inventory);

    const genericDomains = new Set(
      manifest.genericTools.flatMap((t) =>
        t.supportedObjectTypes.map((e) => e.domain)
      )
    );
    for (const domain of genericDomains) {
      expect(manifest.discoveryTool.domains).toContain(domain);
    }
  });

  test('discovery tool operationsByType entries match generic tools', () => {
    const inventory = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['authn'],
    });
    const manifest = buildToolManifest(inventory);

    for (const tool of manifest.genericTools) {
      expect(
        manifest.discoveryTool.operationsByType[tool.operationType]
      ).toBeDefined();
    }
  });

  test('discovery tool includes rich operation details for agent planning', () => {
    const inventory = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['authn'],
    });
    const manifest = buildToolManifest(inventory);

    expect(manifest.discoveryTool.operationDetailsByType?.read).toBeDefined();

    const nodeRead = manifest.discoveryTool.operationDetailsByType?.read?.find(
      (entry) => entry.descriptorId === 'authn.node.readNode'
    );

    expect(nodeRead).toBeDefined();
    expect(nodeRead?.argumentMode).toBe('named');
    expect(nodeRead?.parameters?.map((param) => param.name)).toEqual(
      expect.arrayContaining(['nodeId', 'nodeType'])
    );
  });

  test('discovery exposes deployment-aware identity routing metadata', () => {
    const inventory = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['idm', 'user'],
    });
    const manifest = buildToolManifest(inventory);
    const managedCount =
      manifest.discoveryTool.operationDetailsByType?.count?.find(
        (entry) => entry.descriptorId === 'idm.managed.countManagedObjects'
      );
    const amUserCount =
      manifest.discoveryTool.operationDetailsByType?.count?.find(
        (entry) => entry.descriptorId === 'user.countUsers'
      );

    expect(managedCount).toMatchObject({
      deploymentTypes: ['cloud', 'forgeops'],
      preferredDeploymentTypes: ['cloud', 'forgeops'],
      identitySurface: 'managed',
    });
    expect(managedCount?.objectTypePatterns).toEqual(['*']);
    expect(amUserCount).toMatchObject({
      deploymentTypes: ['classic'],
      preferredDeploymentTypes: ['classic'],
      identitySurface: 'am-user',
      objectTypePatterns: ['user'],
    });
  });

  test('discovery keeps single and bulk journey exports distinct', () => {
    const inventory = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['authn'],
    });
    const manifest = buildToolManifest(inventory);

    const journeyExports =
      manifest.discoveryTool.operationDetailsByType?.export?.filter(
        (entry) => entry.domain === 'authn' && entry.objectType === 'Journey'
      ) ?? [];

    expect(journeyExports.some((entry) => entry.scope === 'single')).toBe(true);
    expect(journeyExports.some((entry) => entry.scope === 'bulk')).toBe(true);

    const singleExport = journeyExports.find(
      (entry) => entry.scope === 'single'
    );
    const optionsParam = singleExport?.parameters?.find(
      (param) => param.name === 'options'
    );
    expect(optionsParam?.defaultValue).toEqual({
      deps: false,
      useStringArrays: true,
      coords: true,
    });
    expect(optionsParam?.schema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: {
        deps: { type: 'boolean' },
        useStringArrays: { type: 'boolean' },
        coords: { type: 'boolean' },
      },
    });
    expect(optionsParam?.examples).toEqual(
      expect.arrayContaining([
        { deps: false, useStringArrays: true, coords: true },
      ])
    );
  });

  test('discovery explicitly marks unsupported search combinations by object type', () => {
    const inventory = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['authn', 'role'],
    });
    const manifest = buildToolManifest(inventory);

    const journeySupport =
      manifest.discoveryTool.objectTypeOperationSupport?.find(
        (entry) => entry.domain === 'authn' && entry.objectType === 'Journey'
      );

    expect(journeySupport).toBeDefined();
    expect(journeySupport?.supportedOperations).toEqual(
      expect.arrayContaining(['read', 'list', 'export'])
    );
    expect(journeySupport?.unsupportedOperations).toContain('search');
  });

  test('discovery includes actionable parameter contracts for supported search operations', () => {
    const inventory = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['idm', 'role'],
    });
    const manifest = buildToolManifest(inventory);

    const systemSearch =
      manifest.discoveryTool.operationDetailsByType?.search?.find(
        (entry) => entry.domain === 'idm' && entry.objectType === 'SystemObject'
      );
    const roleSearch =
      manifest.discoveryTool.operationDetailsByType?.search?.find(
        (entry) =>
          entry.domain === 'role' && entry.objectType === 'InternalRole'
      );

    expect(systemSearch?.argumentMode).toBe('named');
    expect(systemSearch?.parameters?.map((param) => param.name)).toEqual(
      expect.arrayContaining([
        'systemName',
        'systemObjectType',
        'filter',
        'fields',
        'pageSize',
        'pageCookie',
      ])
    );
    expect(systemSearch?.supportsPaging).toBe(true);
    expect(roleSearch?.argumentMode).toBe('named');
    expect(roleSearch?.parameters?.map((param) => param.name)).toEqual(
      expect.arrayContaining(['filter', 'fields'])
    );
  });

  test('read-only manifest exposes canonical tool count', () => {
    const inventory = applyCapabilityPolicy(
      buildCapabilityInventory(frodo),
      MCP_POLICY_PRESETS['read-only']
    );
    const manifest = buildToolManifest(inventory);

    expect(manifest.totalToolCount).toBe(5);
  });

  test('admin manifest keeps canonical tool count while exposing more capabilities', () => {
    const readOnlyManifest = buildToolManifest(
      applyCapabilityPolicy(
        buildCapabilityInventory(frodo),
        MCP_POLICY_PRESETS['read-only']
      )
    );
    const adminManifest = buildToolManifest(
      applyCapabilityPolicy(
        buildCapabilityInventory(frodo),
        MCP_POLICY_PRESETS['admin']
      )
    );

    expect(readOnlyManifest.totalToolCount).toBe(5);
    expect(adminManifest.totalToolCount).toBe(5);
    expect(adminManifest.backingDescriptorCount).toBeGreaterThan(
      readOnlyManifest.backingDescriptorCount
    );
  });

  test('annotations are conservatively merged on generic tools', () => {
    const inventory = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['authn'],
    });
    const manifest = buildToolManifest(inventory);

    for (const tool of manifest.genericTools) {
      // openWorldHint is always false.
      expect(tool.annotations.openWorldHint).toBe(false);

      // readOnlyHint must match conservative union of backed descriptors.
      const expectedReadOnly = tool.supportedObjectTypes.every(
        (e) => e.annotations.readOnlyHint
      );
      expect(tool.annotations.readOnlyHint).toBe(expectedReadOnly);
    }
  });

  test('empty inventory produces a manifest with only the discovery tool', () => {
    const manifest = buildToolManifest([]);

    expect(manifest.canonicalTools).toHaveLength(4);
    expect(manifest.genericTools).toHaveLength(0);
    expect(manifest.totalToolCount).toBe(5);
    expect(manifest.backingDescriptorCount).toBe(0);
    expect(manifest.discoveryTool.domains).toHaveLength(0);
  });
});
