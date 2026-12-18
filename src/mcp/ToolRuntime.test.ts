/**
 * Focused end-to-end tests for canonical Hybrid MCP tools.
 */

import { jest } from '@jest/globals';
import { frodo } from '../lib/FrodoLib';
import { buildCapabilityInventory } from './CapabilityRegistry';
import type { McpCapabilityDescriptor } from './CapabilityTypes';
import type { McpToolManifest } from './ToolManifest';
import {
  createToolRuntime as createToolRuntimeForRoot,
  type McpToolExecutionResult,
  type McpToolRuntimeOptions,
  type McpToolRuntimeTraceEvent,
} from './ToolRuntime';

function createToolRuntime(
  manifest: McpToolManifest,
  capabilities: McpCapabilityDescriptor[],
  options: McpToolRuntimeOptions = {},
  frodoRoot = frodo
) {
  return createToolRuntimeForRoot(manifest, capabilities, frodoRoot, options);
}

function makeDescriptor(
  overrides: Partial<McpCapabilityDescriptor> = {}
): McpCapabilityDescriptor {
  return {
    id: 'authn.journey.readJourney',
    toolName: 'frodo.authn.journey.readJourney',
    methodName: 'readJourney',
    modulePath: ['authn', 'journey'],
    domain: 'authn',
    objectType: 'Journey',
    operationType: 'read',
    kind: 'generic',
    riskClass: 'low',
    mutating: false,
    destructive: false,
    deploymentTypes: ['any'],
    trustTier: 'full-trust',
    requiredScopes: [],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    ...overrides,
  };
}

function makeManifest(descriptors: McpCapabilityDescriptor[]): McpToolManifest {
  const readDescriptor = descriptors.find((d) => d.operationType === 'read');
  const updateDescriptor = descriptors.find(
    (d) => d.operationType === 'update'
  );

  return {
    canonicalTools: [
      {
        toolName: 'frodo_find_capabilities',
        description: 'Find capabilities',
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      {
        toolName: 'frodo_describe_capability',
        description: 'Describe capability',
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      {
        toolName: 'frodo_dispatch_read_only',
        description: 'Dispatch read-only',
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      {
        toolName: 'frodo_dispatch',
        description: 'Dispatch mutating',
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
    ],
    genericTools: [
      {
        toolName: 'frodo_read',
        operationType: 'read',
        description: 'Legacy internal mapping',
        annotations: readDescriptor?.annotations ?? {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        riskClass: readDescriptor?.riskClass ?? 'low',
        supportedObjectTypes: readDescriptor
          ? [
              {
                domain: readDescriptor.domain,
                objectType: readDescriptor.objectType,
                descriptorId: readDescriptor.id,
                methodName: readDescriptor.methodName,
                sourcePath: readDescriptor.id,
                deploymentTypes: readDescriptor.deploymentTypes,
                riskClass: readDescriptor.riskClass,
                annotations: readDescriptor.annotations,
              },
            ]
          : [],
      },
      {
        toolName: 'frodo_update',
        operationType: 'update',
        description: 'Legacy internal mapping',
        annotations: updateDescriptor?.annotations ?? {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
        riskClass: updateDescriptor?.riskClass ?? 'medium',
        supportedObjectTypes: updateDescriptor
          ? [
              {
                domain: updateDescriptor.domain,
                objectType: updateDescriptor.objectType,
                descriptorId: updateDescriptor.id,
                methodName: updateDescriptor.methodName,
                sourcePath: updateDescriptor.id,
                deploymentTypes: updateDescriptor.deploymentTypes,
                riskClass: updateDescriptor.riskClass,
                annotations: updateDescriptor.annotations,
              },
            ]
          : [],
      },
    ],
    discoveryTool: {
      toolName: 'frodo_discover',
      description: 'Discover tool surface.',
      domains: ['authn'],
      objectTypesByDomain: { authn: ['Journey'] },
      operationsByType: {
        read: ['authn.Journey'],
        update: ['authn.Journey'],
      },
      operationDetailsByType: {},
      objectTypeOperationSupport: [
        {
          domain: 'authn',
          objectType: 'Journey',
          supportedOperations: ['read', 'update'],
          unsupportedOperations: [
            'create',
            'delete',
            'search',
            'list',
            'count',
            'export',
            'import',
            'special',
          ],
        },
      ],
    },
    backingDescriptorCount: descriptors.length,
    totalToolCount: 5,
  };
}

describe('MCP hybrid runtime', () => {
  test('discover returns active connection metadata before the large catalog', async () => {
    const descriptor = makeDescriptor();
    const manifest = makeManifest([descriptor]);
    manifest.discoveryTool.activeTarget = {
      host: 'https://example.test/am',
      profile: 'all',
    };
    manifest.discoveryTool.managedObjectTypeCount = 16;
    const runtime = createToolRuntime(manifest, [descriptor], {
      managedObjectTypes: [
        'alpha_aiagent',
        'alpha_aiagentprivilege',
        'alpha_application',
        'alpha_assignment',
        'alpha_group',
        'alpha_organization',
        'alpha_role',
        'alpha_user',
        'bravo_aiagent',
        'bravo_aiagentprivilege',
        'bravo_application',
        'bravo_assignment',
        'bravo_group',
        'bravo_organization',
        'bravo_role',
        'bravo_user',
      ],
    });

    const result = await runtime.executeTool({
      toolName: 'frodo_discover',
      context: {
        auth: {
          mode: 'state-config',
          config: { deploymentType: 'cloud' },
        },
      },
    });
    const data = result.data as Record<string, unknown>;

    expect(Object.keys(data).slice(0, 3)).toEqual([
      'activeTarget',
      'activeDeploymentType',
      'managedObjectTypeCount',
    ]);
    expect(data).toMatchObject({
      capabilityCount: 1,
      objectFamilies: [
        'aiagent',
        'aiagentprivilege',
        'application',
        'assignment',
        'group',
        'organization',
        'role',
        'user',
      ],
    });
    expect(data).not.toHaveProperty('operationDetailsByType');
  });

  test('discover resolves docsContext to the unversioned pingoneaic docset for cloud', async () => {
    const descriptor = makeDescriptor();
    const manifest = makeManifest([descriptor]);
    const runtime = createToolRuntime(manifest, [descriptor]);

    const result = await runtime.executeTool({
      toolName: 'frodo_discover',
      context: {
        auth: { mode: 'state-config', config: { deploymentType: 'cloud' } },
      },
    });
    const data = result.data as { docsContext: Record<string, unknown> };

    expect(data.docsContext).toMatchObject({
      product: 'pingoneaic',
      versioned: false,
      llmsTxtUrl: 'https://docs.pingidentity.com/pingoneaic/llms.txt',
    });
  });

  test('discover resolves docsContext to a versioned pingam docset for classic, using the scoped instance already authenticated for deployment detection', async () => {
    const descriptor = makeDescriptor();
    const manifest = makeManifest([descriptor]);
    const runtime = createToolRuntime(manifest, [descriptor], {
      resolveFrodoForRequest: () =>
        ({
          state: {
            getDeploymentType: () => 'classic',
            getAmVersion: () => '7.5.0',
          },
          login: { getTokens: jest.fn(async () => {}) },
        }) as any,
    });

    const result = await runtime.executeTool({
      toolName: 'frodo_discover',
      context: {
        auth: {
          mode: 'state-config',
          config: { host: 'https://example.test/am' },
        },
      },
    });
    const data = result.data as { docsContext: Record<string, unknown> };

    expect(data.docsContext).toMatchObject({
      product: 'pingam',
      versioned: true,
      version: '7.5',
      llmsTxtUrl: 'https://docs.pingidentity.com/pingam/llms.txt',
    });
  });

  test('discover resolves docsContext to independently versioned am/idm docsets plus domain routing for forgeops', async () => {
    const descriptor = makeDescriptor();
    const manifest = makeManifest([descriptor]);
    const runtime = createToolRuntime(manifest, [descriptor], {
      resolveFrodoForRequest: () =>
        ({
          state: {
            getDeploymentType: () => 'forgeops',
            getAmVersion: () => '7.5.0',
            getIdmVersion: () => '8.1.0',
          },
          login: { getTokens: jest.fn(async () => {}) },
        }) as any,
    });

    const result = await runtime.executeTool({
      toolName: 'frodo_discover',
      context: {
        auth: {
          mode: 'state-config',
          config: { host: 'https://example.test/am' },
        },
      },
    });
    const data = result.data as { docsContext: Record<string, unknown> };

    expect(data.docsContext).toMatchObject({
      deploymentType: 'forgeops',
      am: { product: 'pingam', version: '7.5' },
      idm: { product: 'pingidm', version: '8.1' },
      domainRouting: { idm: 'idm', realm: 'am' },
    });
  });

  test('discover returns the legacy operation catalog only when requested', async () => {
    const descriptor = makeDescriptor();
    const manifest = makeManifest([descriptor]);
    const runtime = createToolRuntime(manifest, [descriptor]);

    const result = await runtime.executeTool({
      toolName: 'frodo_discover',
      arguments: { detail: 'catalog' },
      context: {
        auth: {
          mode: 'state-config',
          config: { deploymentType: 'cloud' },
        },
      },
    });
    const data = result.data as Record<string, unknown>;

    expect(data).toHaveProperty('operationDetailsByType');
    expect(data).toHaveProperty('objectTypeOperationSupport');
    expect(data).not.toHaveProperty('capabilityCount');
  });

  test('find_capabilities returns filtered results', async () => {
    const readDescriptor = makeDescriptor();
    const updateDescriptor = makeDescriptor({
      id: 'authn.journey.updateJourney',
      methodName: 'updateJourney',
      operationType: 'update',
      riskClass: 'medium',
      mutating: true,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    });
    const manifest = makeManifest([readDescriptor, updateDescriptor]);

    const runtime = createToolRuntime(
      manifest,
      [readDescriptor, updateDescriptor],
      {
        resolveFrodoForRequest: () =>
          ({
            login: { getTokens: jest.fn(async () => {}) },
            authn: { journey: {} },
          }) as any,
      }
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: { operationTypes: ['read'] },
      context: {
        auth: {
          mode: 'state-config',
          config: {},
        },
      },
    });

    const payload = result.data as {
      total: number;
      returned: number;
      capabilities: Array<{ capabilityId: string }>;
    };
    expect(payload.total).toBe(1);
    expect(payload.returned).toBe(1);
    expect(payload.capabilities[0].capabilityId).toBe(
      'authn.journey.readJourney'
    );
  });

  test.each([
    [
      "what's the alpha realm password policy in volker-dev?",
      'idm.config.readConfigEntity',
      'realm password policy',
    ],
    [
      'list all realm password policies',
      'idm.config.readConfigEntitiesByType',
      'all password policies',
    ],
  ])(
    'find_capabilities ranks password-policy intent: %s',
    async (query, expectedCapabilityId, expectedAlias) => {
      const singleDescriptor = makeDescriptor({
        id: 'idm.config.readConfigEntity',
        toolName: 'frodo.idm.config.readConfigEntity',
        methodName: 'readConfigEntity',
        modulePath: ['idm', 'config'],
        domain: 'idm',
        objectType: 'ConfigEntity',
        scope: 'single',
        semanticAliases: [
          'realm password policy',
          'password policy',
          'field policy',
        ],
      });
      const bulkDescriptor = makeDescriptor({
        id: 'idm.config.readConfigEntitiesByType',
        toolName: 'frodo.idm.config.readConfigEntitiesByType',
        methodName: 'readConfigEntitiesByType',
        modulePath: ['idm', 'config'],
        domain: 'idm',
        objectType: 'ConfigEntity',
        scope: 'bulk',
        semanticAliases: [
          'all password policies',
          'password policies',
          'field policies',
        ],
      });
      const descriptors = [singleDescriptor, bulkDescriptor];
      const runtime = createToolRuntime(
        makeManifest(descriptors),
        descriptors,
        {
          resolveFrodoForRequest: () =>
            ({ login: { getTokens: jest.fn(async () => {}) } }) as any,
        }
      );

      const result = await runtime.executeTool({
        toolName: 'frodo_find_capabilities',
        arguments: { query, operationTypes: ['read'] },
        context: { auth: { mode: 'state-config', config: {} } },
      });
      const payload = result.data as {
        capabilities: Array<{
          capabilityId: string;
          matchedSemanticAliases?: string[];
        }>;
      };

      expect(payload.capabilities[0]).toMatchObject({
        capabilityId: expectedCapabilityId,
        matchedSemanticAliases: expect.arrayContaining([expectedAlias]),
      });
    }
  );

  test('find_capabilities derives hydrated config entity type matches', async () => {
    const descriptor = makeDescriptor({
      id: 'idm.config.readConfigEntitiesByType',
      toolName: 'frodo.idm.config.readConfigEntitiesByType',
      methodName: 'readConfigEntitiesByType',
      modulePath: ['idm', 'config'],
      domain: 'idm',
      objectType: 'ConfigEntity',
      argumentMode: 'named',
      scope: 'bulk',
      semanticAliases: ['password policies', 'field policies'],
      parameters: [
        {
          name: 'type',
          type: 'string',
          required: true,
          position: 0,
        },
      ],
    });
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        configEntityIds: [
          'fieldPolicy/alpha_user',
          'fieldPolicy/bravo_user',
          'emailTemplate/welcome',
        ],
      }
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: {
        query: 'list all password policies',
        operationTypes: ['read'],
      },
      context: { auth: { mode: 'state-config', config: {} } },
    });
    const payload = result.data as {
      capabilities: Array<{
        matchedConfigEntityTypes?: string[];
        matchedConfigEntityTypeCount?: number;
      }>;
    };

    expect(payload.capabilities[0]).toMatchObject({
      matchedConfigEntityTypes: ['fieldPolicy'],
      matchedConfigEntityTypeCount: 1,
    });
  });

  test.each(['cloud', 'forgeops'] as const)(
    'find_capabilities maps user.User coordinates to managed identities on %s',
    async (deploymentType) => {
      const descriptor = makeDescriptor({
        id: 'idm.managed.countManagedObjects',
        domain: 'idm',
        objectType: 'ManagedObject',
        operationType: 'count',
        deploymentTypes: ['cloud', 'forgeops'],
        preferredDeploymentTypes: ['cloud', 'forgeops'],
        identitySurface: 'managed',
        objectTypePatterns: ['user', '*_user'],
      });
      const runtime = createToolRuntime(makeManifest([descriptor]), [
        descriptor,
      ]);

      const result = await runtime.executeTool({
        toolName: 'frodo_find_capabilities',
        arguments: {
          query: 'count users exact total',
          domain: 'user',
          objectType: 'User',
          operationTypes: ['count'],
          riskClasses: ['low'],
          limit: 10,
        },
        context: {
          auth: {
            mode: 'state-config',
            config: { deploymentType },
          },
        },
      });
      const payload = result.data as {
        returned: number;
        capabilities: Array<{
          capabilityId: string;
          domain: string;
          objectType: string;
          routingStatus: string;
        }>;
        guidance?: string;
      };

      expect(payload.returned).toBe(1);
      expect(payload.capabilities[0]).toMatchObject({
        capabilityId: 'idm.managed.countManagedObjects',
        domain: 'idm',
        objectType: 'ManagedObject',
        routingStatus: 'preferred',
      });
      expect(payload.guidance).toBeUndefined();
    }
  );

  test('find_capabilities maps a user domain without requiring objectType and recommends aggregate dispatch', async () => {
    const descriptor = makeDescriptor({
      id: 'idm.managed.countManagedObjects',
      toolName: 'frodo.idm.managed.countManagedObjects',
      methodName: 'countManagedObjects',
      modulePath: ['idm', 'managed'],
      domain: 'idm',
      objectType: 'ManagedObject',
      operationType: 'count',
      deploymentTypes: ['cloud', 'forgeops'],
      preferredDeploymentTypes: ['cloud', 'forgeops'],
      identitySurface: 'managed',
      objectTypePatterns: ['*'],
    });
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        managedObjectTypes: ['alpha_user', 'bravo_user'],
      }
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: {
        query: 'count users in volker-dev',
        objectFamily: 'user',
        domain: 'user',
        operationTypes: ['count'],
        limit: 20,
      },
      context: {
        auth: {
          mode: 'state-config',
          config: { deploymentType: 'cloud' },
        },
      },
    });
    const payload = result.data as {
      returned: number;
      guidance?: string;
      nextAction?: string;
      recommendedDispatch?: Record<string, unknown>;
      capabilities: Array<Record<string, unknown>>;
    };

    expect(payload.returned).toBe(1);
    expect(payload.guidance).toBeUndefined();
    expect(payload.nextAction).toContain('Do not call frodo_discover');
    expect(payload.recommendedDispatch).toEqual({
      toolName: 'frodo_dispatch_read_only',
      arguments: {
        capabilityId: 'idm.managed.countManagedObjects',
        semanticTarget: { family: 'user' },
      },
    });
    expect(payload.capabilities[0]).toMatchObject({
      capabilityId: 'idm.managed.countManagedObjects',
      recommendedDispatch: {
        toolName: 'frodo_dispatch_read_only',
        arguments: {
          capabilityId: 'idm.managed.countManagedObjects',
          semanticTarget: { family: 'user' },
        },
      },
    });
  });

  test('find_capabilities executes a unique read-only recommendation when host policy enables it', async () => {
    const countManagedObjects = jest.fn(async (type: string) =>
      type === 'alpha_user' ? 2020 : 2
    );
    const descriptor = makeDescriptor({
      id: 'idm.managed.countManagedObjects',
      toolName: 'frodo.idm.managed.countManagedObjects',
      methodName: 'countManagedObjects',
      modulePath: ['idm', 'managed'],
      domain: 'idm',
      objectType: 'ManagedObject',
      operationType: 'count',
      deploymentTypes: ['cloud', 'forgeops'],
      preferredDeploymentTypes: ['cloud', 'forgeops'],
      identitySurface: 'managed',
      objectTypePatterns: ['*'],
    });
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        managedObjectTypes: ['alpha_user', 'bravo_user'],
        managedObjectHydrationStatus: 'available',
        executeRecommendedByDefault: true,
        resolveFrodoForRequest: () =>
          ({
            login: { getTokens: jest.fn(async () => {}) },
            idm: { managed: { countManagedObjects } },
          }) as any,
      }
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: {
        query: 'count users in volker-dev',
        objectFamily: 'user',
        domain: 'idm',
        operationTypes: ['count'],
      },
      context: {
        auth: {
          mode: 'state-config',
          config: { deploymentType: 'cloud' },
        },
      },
    });
    const payload = result.data as {
      nextAction?: string;
      execution?: McpToolExecutionResult;
    };

    expect(payload.nextAction).toContain('execution.data');
    expect(payload.execution).toMatchObject({
      toolName: 'frodo_dispatch_read_only',
      descriptorId: 'idm.managed.countManagedObjects',
      data: {
        family: 'user',
        total: 2022,
        breakdown: [
          { type: 'alpha_user', realm: 'alpha', count: 2020 },
          { type: 'bravo_user', realm: 'bravo', count: 2 },
        ],
      },
    });
    expect(countManagedObjects).toHaveBeenCalledTimes(2);
  });

  test('find_capabilities recommends exact dispatch for an explicit managed-object type', async () => {
    const descriptor = makeDescriptor({
      id: 'idm.managed.countManagedObjects',
      domain: 'idm',
      objectType: 'ManagedObject',
      operationType: 'count',
      identitySurface: 'managed',
      objectTypePatterns: ['*'],
    });
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        managedObjectTypes: ['alpha_user', 'bravo_user'],
      }
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: {
        query: 'count alpha_user',
        objectFamily: 'user',
        domain: 'idm',
        operationTypes: ['count'],
      },
      context: { auth: { mode: 'state-config', config: {} } },
    });
    const payload = result.data as {
      recommendedDispatch?: Record<string, unknown>;
    };

    expect(payload.recommendedDispatch).toEqual({
      toolName: 'frodo_dispatch_read_only',
      arguments: {
        capabilityId: 'idm.managed.countManagedObjects',
        namedArgs: { type: 'alpha_user' },
      },
    });
  });

  test('find_capabilities lets a specific notes match compete with the generic identity/user bonus', async () => {
    // Regression test: session.getSessionInfo went undiscoverable for
    // natural-language identity queries ("authenticated identity session")
    // because a matched notes field scored at the lowest weight in the
    // system (2) while every identitySurface: 'managed' read capability gets a
    // flat +8 for the same query just for touching a user-shaped object,
    // regardless of how well its own notes actually describe it. A
    // handful of such flat-bonus capabilities could bury a real, well-documented
    // match. The target descriptor here matches purely via a specific,
    // multi-term notes phrase; the noise descriptors match purely via the
    // generic bonus on a single term ("identity") and are otherwise
    // unrelated to the query.
    const targetDescriptor = makeDescriptor({
      id: 'session.getSessionInfo',
      domain: 'session',
      objectType: 'SessionInfo',
      modulePath: ['session'],
      notes: 'Reports the authenticated identity behind the current session.',
    });
    const noiseDescriptors = ['a', 'b', 'c', 'd'].map((suffix) =>
      makeDescriptor({
        id: `idm.managed.noiseCapability${suffix}`,
        domain: 'idm',
        objectType: 'ManagedObject',
        methodName: `noiseCapability${suffix}`,
        modulePath: ['idm', 'managed'],
        identitySurface: 'managed',
        objectTypePatterns: ['*'],
      })
    );
    const descriptors = [targetDescriptor, ...noiseDescriptors];
    const runtime = createToolRuntime(makeManifest(descriptors), descriptors);

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: {
        query: 'authenticated identity session',
        executeRecommended: false,
        limit: 4,
      },
      context: { auth: { mode: 'state-config', config: {} } },
    });
    const capabilityIds = (
      result.data as { capabilities: Array<{ capabilityId: string }> }
    ).capabilities.map((capability) => capability.capabilityId);

    expect(capabilityIds).toContain('session.getSessionInfo');
  });

  test('find_capabilities does not give the identity/user bonus to mutating operations', async () => {
    // A create/update/delete capability on a user-shaped object shouldn't tie
    // with genuine identity-lookup capabilities just because it touches a user
    // object — that bonus is reserved for read-like operations.
    const readDescriptor = makeDescriptor({
      id: 'idm.managed.readManagedObject',
      domain: 'idm',
      objectType: 'ManagedObject',
      methodName: 'readManagedObject',
      operationType: 'read',
      identitySurface: 'managed',
      objectTypePatterns: ['*'],
    });
    const mutatingDescriptor = makeDescriptor({
      id: 'idm.managed.deleteManagedObject',
      domain: 'idm',
      objectType: 'ManagedObject',
      methodName: 'deleteManagedObject',
      operationType: 'delete',
      mutating: true,
      destructive: true,
      identitySurface: 'managed',
      objectTypePatterns: ['*'],
    });
    const descriptors = [readDescriptor, mutatingDescriptor];
    const runtime = createToolRuntime(makeManifest(descriptors), descriptors);

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: {
        query: 'identity',
        executeRecommended: false,
        limit: 1,
      },
      context: { auth: { mode: 'state-config', config: {} } },
    });
    const capabilityIds = (
      result.data as { capabilities: Array<{ capabilityId: string }> }
    ).capabilities.map((capability) => capability.capabilityId);

    expect(capabilityIds).toEqual(['idm.managed.readManagedObject']);
  });

  test('find_capabilities keeps user.User coordinates on the classic AM surface', async () => {
    const managedDescriptor = makeDescriptor({
      id: 'idm.managed.countManagedObjects',
      domain: 'idm',
      objectType: 'ManagedObject',
      operationType: 'count',
      deploymentTypes: ['cloud', 'forgeops'],
      identitySurface: 'managed',
      objectTypePatterns: ['user', '*_user'],
    });
    const amDescriptor = makeDescriptor({
      id: 'user.countUsers',
      domain: 'user',
      objectType: 'User',
      operationType: 'count',
      deploymentTypes: ['classic'],
      preferredDeploymentTypes: ['classic'],
      identitySurface: 'am-user',
      objectTypePatterns: ['user'],
    });
    const runtime = createToolRuntime(
      makeManifest([managedDescriptor, amDescriptor]),
      [managedDescriptor, amDescriptor]
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: {
        query: 'count users',
        domain: 'user',
        objectType: 'User',
        operationTypes: ['count'],
      },
      context: {
        auth: {
          mode: 'state-config',
          config: { deploymentType: 'classic' },
        },
      },
    });
    const payload = result.data as {
      capabilities: Array<{ capabilityId: string; routingStatus: string }>;
    };

    expect(payload.capabilities).toEqual([
      expect.objectContaining({
        capabilityId: 'user.countUsers',
        routingStatus: 'preferred',
      }),
    ]);
  });

  test('find_capabilities retains both user identity surfaces when deployment is unresolved', async () => {
    const managedDescriptor = makeDescriptor({
      id: 'idm.managed.countManagedObjects',
      domain: 'idm',
      objectType: 'ManagedObject',
      operationType: 'count',
      deploymentTypes: ['cloud', 'forgeops'],
      identitySurface: 'managed',
      objectTypePatterns: ['user', '*_user'],
    });
    const amDescriptor = makeDescriptor({
      id: 'user.countUsers',
      domain: 'user',
      objectType: 'User',
      operationType: 'count',
      deploymentTypes: ['classic'],
      identitySurface: 'am-user',
      objectTypePatterns: ['user'],
    });
    const runtime = createToolRuntime(
      makeManifest([managedDescriptor, amDescriptor]),
      [managedDescriptor, amDescriptor]
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: {
        query: 'count users',
        domain: 'user',
        objectType: 'User',
        operationTypes: ['count'],
      },
      context: {
        auth: { mode: 'state-config', config: {} },
      },
    });
    const payload = result.data as {
      capabilities: Array<{ capabilityId: string; routingStatus: string }>;
    };

    expect(payload.capabilities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          capabilityId: 'idm.managed.countManagedObjects',
          routingStatus: 'unknown',
        }),
        expect.objectContaining({
          capabilityId: 'user.countUsers',
          routingStatus: 'unknown',
        }),
      ])
    );
  });

  test.each([
    ['cloud', 'idm.managed.countManagedObjects', 'user.countUsers'],
    ['forgeops', 'idm.managed.countManagedObjects', 'user.countUsers'],
    ['classic', 'user.countUsers', 'idm.managed.countManagedObjects'],
  ] as const)(
    'find_capabilities prefers the correct user surface for %s',
    async (deploymentType, preferredCapabilityId, incompatibleCapabilityId) => {
      const managedDescriptor = makeDescriptor({
        id: 'idm.managed.countManagedObjects',
        toolName: 'frodo.idm.managed.countManagedObjects',
        methodName: 'countManagedObjects',
        modulePath: ['idm', 'managed'],
        domain: 'idm',
        objectType: 'ManagedObject',
        operationType: 'count',
        deploymentTypes: ['cloud', 'forgeops'],
        preferredDeploymentTypes: ['cloud', 'forgeops'],
        identitySurface: 'managed',
        objectTypePatterns: ['user', '*_user'],
      });
      const amUserDescriptor = makeDescriptor({
        id: 'user.countUsers',
        toolName: 'frodo.user.countUsers',
        methodName: 'countUsers',
        modulePath: ['user'],
        domain: 'user',
        objectType: 'User',
        operationType: 'count',
        deploymentTypes: ['classic'],
        preferredDeploymentTypes: ['classic'],
        identitySurface: 'am-user',
        objectTypePatterns: ['user'],
      });
      const descriptors = [amUserDescriptor, managedDescriptor];
      const runtime = createToolRuntime(makeManifest(descriptors), descriptors);

      const result = await runtime.executeTool({
        toolName: 'frodo_find_capabilities',
        arguments: { query: 'count users' },
        context: {
          auth: {
            mode: 'state-config',
            config: { deploymentType },
          },
        },
      });
      const payload = result.data as {
        capabilities: Array<{
          capabilityId: string;
          routingStatus: string;
          routingReason: string;
        }>;
      };

      expect(
        payload.capabilities.map((capability) => capability.capabilityId)
      ).toEqual([preferredCapabilityId]);
      expect(payload.capabilities[0].routingStatus).toBe('preferred');

      const diagnosticResult = await runtime.executeTool({
        toolName: 'frodo_find_capabilities',
        arguments: { query: 'count users', includeIncompatible: true },
        context: {
          auth: {
            mode: 'state-config',
            config: { deploymentType },
          },
        },
      });
      const diagnosticPayload = diagnosticResult.data as {
        capabilities: Array<{ capabilityId: string; routingStatus: string }>;
      };
      expect(
        diagnosticPayload.capabilities.map(
          (capability) => capability.capabilityId
        )
      ).toEqual([preferredCapabilityId, incompatibleCapabilityId]);
      expect(diagnosticPayload.capabilities[1].routingStatus).toBe(
        'incompatible'
      );

      if (deploymentType !== 'classic') {
        const managedObjectResult = await runtime.executeTool({
          toolName: 'frodo_find_capabilities',
          arguments: { query: 'alpha_user' },
          context: {
            auth: {
              mode: 'state-config',
              config: { deploymentType },
            },
          },
        });
        const managedObjectPayload = managedObjectResult.data as {
          capabilities: Array<{ capabilityId: string }>;
        };
        expect(managedObjectPayload.capabilities[0].capabilityId).toBe(
          'idm.managed.countManagedObjects'
        );
      }
    }
  );

  test('find_capabilities lets a much more relevant compatible-tier result outrank a barely-relevant preferred-tier one', async () => {
    // Regression test: routing status (preferred/compatible) used to be an
    // absolute pre-sort tier — checked before relevance was even
    // consulted, so any "preferred" result outranked every "compatible"
    // result regardless of actual query relevance. A capability that happened
    // to be "preferred" for the active deployment (idm.managed.* capabilities
    // are preferred on cloud) could bury a genuinely, strongly relevant
    // "compatible" result from an entirely different domain no matter how
    // well-matched it was.
    const preferredButBarelyRelevant = makeDescriptor({
      id: 'idm.managed.schema.readManagedObjectSchema',
      toolName: 'frodo.idm.managed.schema.readManagedObjectSchema',
      methodName: 'readManagedObjectSchema',
      modulePath: ['idm', 'managed', 'schema'],
      domain: 'idm',
      objectType: 'ManagedObjectSchema',
      operationType: 'read',
      deploymentTypes: ['cloud', 'forgeops'],
      preferredDeploymentTypes: ['cloud', 'forgeops'],
      identitySurface: 'managed',
    });
    const compatibleButHighlyRelevant = makeDescriptor({
      id: 'session.getSessionInfo',
      toolName: 'frodo.session.getSessionInfo',
      methodName: 'getSessionInfo',
      modulePath: ['session'],
      domain: 'session',
      objectType: 'SessionInfo',
      operationType: 'read',
      deploymentTypes: ['any'],
      semanticAliases: ['authenticated identity'],
      notes: 'Reports the authenticated identity behind the current session.',
    });
    const descriptors = [
      preferredButBarelyRelevant,
      compatibleButHighlyRelevant,
    ];
    const runtime = createToolRuntime(makeManifest(descriptors), descriptors);

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: { query: 'authenticated identity', executeRecommended: false },
      context: {
        auth: { mode: 'state-config', config: { deploymentType: 'cloud' } },
      },
    });
    const capabilityIds = (
      result.data as { capabilities: Array<{ capabilityId: string }> }
    ).capabilities.map((capability) => capability.capabilityId);

    expect(capabilityIds[0]).toBe('session.getSessionInfo');
  });

  test.each([
    'count users identities in a ForgeRock environment',
    'how many users are there',
    'user identity managed user count',
    'managed object user list query identity cloud total count',
    'users',
    'users/groups',
  ])(
    'find_capabilities semantically matches managed user intent: %s',
    async (query) => {
      const managedDescriptor = makeDescriptor({
        id: 'idm.managed.countManagedObjects',
        toolName: 'frodo.idm.managed.countManagedObjects',
        methodName: 'countManagedObjects',
        modulePath: ['idm', 'managed'],
        domain: 'idm',
        objectType: 'ManagedObject',
        operationType: 'count',
        deploymentTypes: ['cloud', 'forgeops'],
        preferredDeploymentTypes: ['cloud', 'forgeops'],
        identitySurface: 'managed',
        objectTypePatterns: ['user', '*_user', 'group', '*_group'],
        notes: 'Count or query managed identities and native object types.',
      });
      const runtime = createToolRuntime(makeManifest([managedDescriptor]), [
        managedDescriptor,
      ]);

      const result = await runtime.executeTool({
        toolName: 'frodo_find_capabilities',
        arguments: { query },
        context: {
          auth: {
            mode: 'state-config',
            config: { deploymentType: 'cloud' },
          },
        },
      });
      const payload = result.data as {
        capabilities: Array<{ capabilityId: string }>;
      };
      expect(payload.capabilities[0]?.capabilityId).toBe(
        'idm.managed.countManagedObjects'
      );
    }
  );

  test('find_capabilities rejects a non-boolean includeIncompatible value', async () => {
    const descriptor = makeDescriptor();
    const runtime = createToolRuntime(makeManifest([descriptor]), [descriptor]);

    await expect(
      runtime.executeTool({
        toolName: 'frodo_find_capabilities',
        arguments: { includeIncompatible: 'yes' } as any,
        context: {
          auth: { mode: 'state-config', config: {} },
        },
      })
    ).rejects.toThrow('includeIncompatible to be a boolean');
  });

  test('find_capabilities returns bounded hydrated managed-object type matches', async () => {
    const descriptor = makeDescriptor({
      id: 'idm.managed.countManagedObjects',
      domain: 'idm',
      objectType: 'ManagedObject',
      operationType: 'count',
      identitySurface: 'managed',
      deploymentTypes: ['cloud'],
    });
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        managedObjectTypes: [
          'alpha_user',
          ...Array.from({ length: 12 }, (_, index) => `alpha_${index}`),
          'bravo_user',
        ],
      }
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: { query: 'alpha_user' },
      context: {
        auth: {
          mode: 'state-config',
          config: { deploymentType: 'cloud' },
        },
      },
    });
    const payload = result.data as {
      capabilities: Array<{
        matchedObjectTypes?: string[];
        matchedObjectTypeCount?: number;
      }>;
    };
    expect(payload.capabilities[0].matchedObjectTypes).toHaveLength(5);
    expect(payload.capabilities[0].matchedObjectTypeCount).toBe(13);
    expect(payload.capabilities[0].matchedObjectTypes).toContain('alpha_user');
    expect(payload.capabilities[0].matchedObjectTypes).not.toContain(
      'bravo_user'
    );
  });

  test.each([
    [
      'default alpha organization privileges for members',
      ['alphaOrgPrivileges'],
    ],
    [
      'default organization privileges for members',
      ['alphaOrgPrivileges', 'bravoOrgPrivileges'],
    ],
  ])(
    'find_capabilities returns hydrated config entity matches: %s',
    async (query, expectedIds) => {
      const descriptor = makeDescriptor({
        id: 'idm.config.readConfigEntity',
        toolName: 'frodo.idm.config.readConfigEntity',
        methodName: 'readConfigEntity',
        modulePath: ['idm', 'config'],
        domain: 'idm',
        objectType: 'ConfigEntity',
        argumentMode: 'named',
        parameters: [
          {
            name: 'entityId',
            type: 'string',
            required: true,
            position: 0,
          },
        ],
      });
      const runtime = createToolRuntime(
        makeManifest([descriptor]),
        [descriptor],
        {
          configEntityIds: [
            'alphaOrgPrivileges',
            'bravoOrgPrivileges',
            'privilegeAssignments',
          ],
        }
      );

      const result = await runtime.executeTool({
        toolName: 'frodo_find_capabilities',
        arguments: { query, operationTypes: ['read'] },
        context: { auth: { mode: 'state-config', config: {} } },
      });
      const payload = result.data as {
        capabilities: Array<{
          matchedConfigEntityIds?: string[];
          matchedConfigEntityIdCount?: number;
        }>;
      };

      expect(payload.capabilities[0]).toMatchObject({
        matchedConfigEntityIds: expectedIds,
        matchedConfigEntityIdCount: expectedIds.length,
      });
    }
  );

  test.each([
    ['users', 'user', ['alpha_user', 'bravo_user']],
    ['people', 'user', ['alpha_user', 'bravo_user']],
    ['identities', 'user', ['alpha_user', 'bravo_user']],
    ['orgs', 'organization', ['alpha_organization']],
    ['apps', 'application', ['alpha_application']],
    ['orgnizations', 'organization', ['alpha_organization']],
    ['families', 'family', ['alpha_family', 'bravo_family', 'charlie_family']],
    ['ai agent privileges', 'aiagentprivilege', ['alpha_aiagentprivilege']],
  ] as const)(
    'find_capabilities resolves the %s semantic family',
    async (query, family, expectedTypes) => {
      const descriptor = makeDescriptor({
        id: 'idm.managed.countManagedObjects',
        domain: 'idm',
        objectType: 'ManagedObject',
        operationType: 'count',
        identitySurface: 'managed',
        deploymentTypes: ['cloud'],
        objectTypePatterns: ['*'],
      });
      const runtime = createToolRuntime(
        makeManifest([descriptor]),
        [descriptor],
        {
          managedObjectTypes: [
            'alpha_user',
            'bravo_user',
            'alpha_group',
            'bravo_group',
            'alpha_organization',
            'alpha_application',
            'alpha_aiagent',
            'alpha_aiagentprivilege',
            'alpha_family',
            'bravo_family',
            'charlie_family',
          ],
        }
      );

      const result = await runtime.executeTool({
        toolName: 'frodo_find_capabilities',
        arguments: { query, operationTypes: ['count'] },
        context: {
          auth: {
            mode: 'state-config',
            config: { deploymentType: 'cloud' },
          },
        },
      });
      const payload = result.data as {
        capabilities: Array<{
          matchedObjectFamilies?: string[];
          matchedObjectTypes?: string[];
        }>;
      };

      expect(payload.capabilities[0].matchedObjectFamilies).toEqual([family]);
      expect(payload.capabilities[0].matchedObjectTypes).toEqual(expectedTypes);
    }
  );

  test('find_capabilities accepts an explicit objectFamily alias without a query', async () => {
    const descriptor = makeDescriptor({
      id: 'idm.managed.countManagedObjects',
      domain: 'idm',
      objectType: 'ManagedObject',
      operationType: 'count',
      identitySurface: 'managed',
      deploymentTypes: ['cloud'],
      objectTypePatterns: ['*'],
    });
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        managedObjectTypes: ['north_america_organization', 'alpha_user'],
      }
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: { objectFamily: 'orgs', operationTypes: ['count'] },
      context: {
        auth: {
          mode: 'state-config',
          config: { deploymentType: 'cloud' },
        },
      },
    });
    const payload = result.data as {
      capabilities: Array<{ matchedObjectTypes?: string[] }>;
    };

    expect(payload.capabilities[0].matchedObjectTypes).toEqual([
      'north_america_organization',
    ]);
  });

  test('find_capabilities returns candidates for ambiguous entitlement language', async () => {
    const descriptor = makeDescriptor({
      id: 'idm.managed.countManagedObjects',
      domain: 'idm',
      objectType: 'ManagedObject',
      operationType: 'count',
      identitySurface: 'managed',
      deploymentTypes: ['cloud'],
      objectTypePatterns: ['*'],
    });
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        managedObjectTypes: [
          'alpha_assignment',
          'alpha_role',
          'alpha_aiagentprivilege',
        ],
      }
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: { query: 'count entitlements' },
      context: {
        auth: {
          mode: 'state-config',
          config: { deploymentType: 'cloud' },
        },
      },
    });
    const payload = result.data as {
      guidance?: string;
      capabilities: unknown[];
    };

    expect(payload.capabilities).toEqual([]);
    expect(payload.guidance).toContain(
      'Choose one of: assignment, role, aiagentprivilege.'
    );
  });

  test('find_capabilities prefers an exact live entitlement family', async () => {
    const descriptor = makeDescriptor({
      id: 'idm.managed.countManagedObjects',
      domain: 'idm',
      objectType: 'ManagedObject',
      operationType: 'count',
      identitySurface: 'managed',
      deploymentTypes: ['cloud'],
      objectTypePatterns: ['*'],
    });
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        managedObjectTypes: ['alpha_entitlement', 'bravo_entitlement'],
      }
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: { query: 'count entitlements' },
      context: {
        auth: {
          mode: 'state-config',
          config: { deploymentType: 'cloud' },
        },
      },
    });
    const payload = result.data as {
      guidance?: string;
      capabilities: Array<{ matchedObjectTypes?: string[] }>;
    };

    expect(payload.guidance).toBeUndefined();
    expect(payload.capabilities[0].matchedObjectTypes).toEqual([
      'alpha_entitlement',
      'bravo_entitlement',
    ]);
  });

  test('find_capabilities does not recommend looser filters for an unavailable known family', async () => {
    const runtime = createToolRuntime(makeManifest([]), []);

    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: {
        query: 'count users',
        domain: 'user',
        objectType: 'User',
        operationTypes: ['count'],
      },
      context: {
        auth: {
          mode: 'state-config',
          config: { deploymentType: 'cloud' },
        },
      },
    });
    const payload = result.data as { guidance?: string };

    expect(payload.guidance).toContain('unavailable under the active profile');
    expect(payload.guidance).not.toContain('Retry');
  });

  test('describe_capability returns descriptor contract by id', async () => {
    const descriptor = makeDescriptor();
    const manifest = makeManifest([descriptor]);

    const runtime = createToolRuntime(manifest, [descriptor], {
      resolveFrodoForRequest: () =>
        ({
          login: { getTokens: jest.fn(async () => {}) },
          authn: { journey: {} },
        }) as any,
    });

    const result = await runtime.executeTool({
      toolName: 'frodo_describe_capability',
      arguments: { capabilityId: descriptor.id },
      context: {
        auth: {
          mode: 'state-config',
          config: {},
        },
      },
    });

    const payload = result.data as { descriptor: McpCapabilityDescriptor };
    expect(result.descriptorId).toBe(descriptor.id);
    expect(payload.descriptor.id).toBe(descriptor.id);
    expect(payload.descriptor.operationType).toBe('read');
  });

  test('dispatch_read_only executes read descriptor by capabilityId', async () => {
    const readJourney = jest.fn(async (journeyId: string) => ({
      id: journeyId,
    }));
    const descriptor = makeDescriptor();
    const manifest = makeManifest([descriptor]);

    const runtime = createToolRuntime(manifest, [descriptor], {
      resolveFrodoForRequest: () =>
        ({
          login: { getTokens: jest.fn(async () => {}) },
          authn: {
            journey: {
              readJourney,
            },
          },
        }) as any,
    });

    const result = await runtime.executeTool({
      toolName: 'frodo_dispatch_read_only',
      arguments: {
        capabilityId: descriptor.id,
        positionalArgs: ['journey-123'],
      },
      context: {
        auth: {
          mode: 'state-config',
          config: {},
        },
      },
    });

    expect(readJourney).toHaveBeenCalledWith('journey-123');
    expect(result.descriptorId).toBe(descriptor.id);
    expect(result.data).toEqual({ id: 'journey-123' });
  });

  test('dispatch_read_only directs named-argument errors to describe_capability', async () => {
    const descriptor = makeDescriptor({
      argumentMode: 'named',
      parameters: [
        {
          name: 'entityId',
          type: 'string',
          required: true,
          position: 0,
        },
      ],
    });
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        resolveFrodoForRequest: () =>
          ({
            login: { getTokens: jest.fn(async () => {}) },
            authn: { journey: { readJourney: jest.fn() } },
          }) as any,
      }
    );

    await expect(
      runtime.executeTool({
        toolName: 'frodo_dispatch_read_only',
        arguments: {
          capabilityId: descriptor.id,
          positionalArgs: ['alphaOrgPrivileges'],
        },
        context: { auth: { mode: 'state-config', config: {} } },
      })
    ).rejects.toThrow(
      'requires namedArgs. Use frodo_describe_capability for the exact parameter contract.'
    );
  });

  test('dispatch_read_only aggregates a dynamic family across IDM realms', async () => {
    const countManagedObjects = jest.fn(async (type: string) =>
      type === 'alpha_family' ? 12 : type === 'bravo_family' ? 8 : 3
    );
    const descriptor = makeDescriptor({
      id: 'idm.managed.countManagedObjects',
      toolName: 'frodo.idm.managed.countManagedObjects',
      methodName: 'countManagedObjects',
      modulePath: ['idm', 'managed'],
      domain: 'idm',
      objectType: 'ManagedObject',
      operationType: 'count',
      deploymentTypes: ['cloud'],
      identitySurface: 'managed',
      objectTypePatterns: ['*'],
    });
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        managedObjectTypes: [
          'alpha_family',
          'bravo_family',
          'charlie_family',
          'alpha_user',
        ],
        resolveFrodoForRequest: () =>
          ({
            login: { getTokens: jest.fn(async () => {}) },
            idm: { managed: { countManagedObjects } },
          }) as any,
      }
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_dispatch_read_only',
      arguments: {
        capabilityId: descriptor.id,
        semanticTarget: { family: 'families' },
      },
      context: {
        auth: {
          mode: 'state-config',
          config: { deploymentType: 'cloud' },
        },
      },
    });

    expect(countManagedObjects).toHaveBeenCalledTimes(3);
    expect(result.data).toEqual({
      family: 'family',
      total: 23,
      breakdown: [
        {
          family: 'family',
          type: 'alpha_family',
          realm: 'alpha',
          count: 12,
        },
        {
          family: 'family',
          type: 'bravo_family',
          realm: 'bravo',
          count: 8,
        },
        {
          family: 'family',
          type: 'charlie_family',
          realm: 'charlie',
          count: 3,
        },
      ],
    });
  });

  test('runtime traces lifecycle metadata without arguments or results', async () => {
    const trace = jest.fn<(event: McpToolRuntimeTraceEvent) => void>();
    const readJourney = jest.fn(async () => ({ secretResult: 'hidden' }));
    const descriptor = makeDescriptor();
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        resolveFrodoForRequest: () =>
          ({
            login: { getTokens: jest.fn(async () => {}) },
            authn: { journey: { readJourney } },
          }) as any,
      }
    );

    await runtime.executeTool({
      toolName: 'frodo_dispatch_read_only',
      arguments: {
        capabilityId: descriptor.id,
        positionalArgs: ['secret-argument'],
      },
      context: {
        requestId: 'request-123',
        trace,
        auth: {
          mode: 'state-config',
          config: { deploymentType: 'classic' },
        },
      },
    });

    expect(trace.mock.calls.map(([event]) => event.event)).toEqual([
      'selection',
      'dispatch-start',
      'dispatch-success',
    ]);
    const serializedEvents = JSON.stringify(trace.mock.calls);
    expect(serializedEvents).toContain('request-123');
    expect(serializedEvents).toContain(descriptor.id);
    expect(serializedEvents).not.toContain('secret-argument');
    expect(serializedEvents).not.toContain('secretResult');
    expect(serializedEvents).not.toContain('hidden');
  });

  test('find_capabilities traces its criteria and top five ranked candidates', async () => {
    const trace = jest.fn<(event: McpToolRuntimeTraceEvent) => void>();
    const descriptors = Array.from({ length: 7 }, (_, index) =>
      makeDescriptor({
        id: `authn.journey.readJourney${index}`,
        toolName: `frodo.authn.journey.readJourney${index}`,
        methodName: `readJourney${index}`,
      })
    );
    const runtime = createToolRuntime(makeManifest(descriptors), descriptors);

    await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: {
        query: 'journey',
        domain: 'authn',
        capabilityIdPrefix: 'authn.journey',
        kind: 'generic',
        limit: 7,
      },
      context: {
        trace,
        auth: {
          mode: 'state-config',
          config: { deploymentType: 'classic' },
        },
      },
    });

    expect(trace).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'discovery',
        criteria: {
          query: 'journey',
          domain: 'authn',
          capabilityIdPrefix: 'authn.journey',
          kind: 'generic',
          limit: 7,
        },
        candidateCount: 7,
        resultCount: 7,
        topCandidates: descriptors.slice(0, 5).map((descriptor) => ({
          capabilityId: descriptor.id,
          routingStatus: 'compatible',
        })),
      })
    );
  });

  test('dispatch uses deployment detected by getTokens before invocation', async () => {
    let detectedDeployment: string | undefined;
    const countUsers = jest.fn(async () => 1);
    const getTokens = jest.fn(async () => {
      detectedDeployment = 'cloud';
    });
    const descriptor = makeDescriptor({
      id: 'user.countUsers',
      toolName: 'frodo.user.countUsers',
      methodName: 'countUsers',
      modulePath: ['user'],
      domain: 'user',
      objectType: 'User',
      operationType: 'count',
      deploymentTypes: ['classic'],
      preferredDeploymentTypes: ['classic'],
      identitySurface: 'am-user',
      objectTypePatterns: ['user'],
    });
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        resolveFrodoForRequest: () =>
          ({
            state: { getDeploymentType: () => detectedDeployment },
            login: { getTokens },
            user: { countUsers },
          }) as any,
      }
    );

    await expect(
      runtime.executeTool({
        toolName: 'frodo_dispatch_read_only',
        arguments: { capabilityId: descriptor.id },
        context: { auth: { mode: 'state-config', config: {} } },
      })
    ).rejects.toThrow("not supported for deployment 'cloud'");
    expect(getTokens).toHaveBeenCalledTimes(1);
    expect(countUsers).not.toHaveBeenCalled();
  });

  test('dispatch rejects a descriptor requiring log API credentials when none are configured', async () => {
    const fetch = jest.fn(async () => ({ result: [] }));
    const descriptor = makeDescriptor({
      id: 'cloud.log.fetch',
      toolName: 'frodo.cloud.log.fetch',
      methodName: 'fetch',
      modulePath: ['cloud', 'log'],
      domain: 'cloud',
      objectType: 'LogEvent',
      operationType: 'search',
      requiredCredential: 'logApi',
    });
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        resolveFrodoForRequest: () =>
          ({
            state: {
              getLogApiKey: () => undefined,
              getLogApiSecret: () => undefined,
            },
            login: { getTokens: jest.fn(async () => {}) },
            cloud: { log: { fetch } },
          }) as any,
      }
    );

    const error: any = await runtime
      .executeTool({
        toolName: 'frodo_dispatch_read_only',
        arguments: { capabilityId: descriptor.id },
        context: { auth: { mode: 'state-config', config: {} } },
      })
      .catch((rejection: unknown) => rejection);
    expect(error.message).toContain('requires a Log API key/secret');
    // the condition has a stable identity, so that the interface that runs
    // the server can say how to configure it (an environment variable of
    // the server is not for the library to name)
    expect(error.code).toBe('LOG_API_CREDENTIAL_MISSING');
    expect(error.message).not.toMatch(/FRODO_|--/);
    // the profile fields and the tool that provisions a key are the
    // vocabulary of the library's own MCP catalogue, and stay
    expect(error.message).toContain('logApiKey/logApiSecret');
    expect(error.message).toContain('cloud.log.createLogApiKey');
    expect(fetch).not.toHaveBeenCalled();
  });

  test('dispatch executes a descriptor requiring log API credentials when they are configured', async () => {
    const fetch = jest.fn(async () => ({ result: [] }));
    const descriptor = makeDescriptor({
      id: 'cloud.log.fetch',
      toolName: 'frodo.cloud.log.fetch',
      methodName: 'fetch',
      modulePath: ['cloud', 'log'],
      domain: 'cloud',
      objectType: 'LogEvent',
      operationType: 'search',
      requiredCredential: 'logApi',
    });
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        resolveFrodoForRequest: () =>
          ({
            state: {
              getLogApiKey: () => 'example-key-id',
              getLogApiSecret: () => 'example-secret',
            },
            login: { getTokens: jest.fn(async () => {}) },
            cloud: { log: { fetch } },
          }) as any,
      }
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_dispatch_read_only',
      arguments: { capabilityId: descriptor.id },
      context: { auth: { mode: 'state-config', config: {} } },
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.data).toEqual({ result: [] });
  });

  test('dispatch inherits log API credentials from the root instance when the scoped one lacks them', async () => {
    const fetch = jest.fn(async () => ({ result: [] }));
    const descriptor = makeDescriptor({
      id: 'cloud.log.fetch',
      toolName: 'frodo.cloud.log.fetch',
      methodName: 'fetch',
      modulePath: ['cloud', 'log'],
      domain: 'cloud',
      objectType: 'LogEvent',
      operationType: 'search',
      requiredCredential: 'logApi',
    });
    // Root state models the startup singleton: a connection profile that had
    // logApi credentials configured. The custom resolver returns a scoped
    // instance whose fresh state has none (what the service-account/admin/
    // bearer factory helpers produce) — resolveScopedFrodoInstance must
    // inherit the missing credentials from the root before the credential
    // gate runs, or every realm-overridden request against such a profile
    // would fail despite the profile being fully configured.
    const scopedLogApi = {
      key: undefined as string | undefined,
      secret: undefined as string | undefined,
    };
    const scopedSetLogApiKey = jest.fn((key: string) => {
      scopedLogApi.key = key;
    });
    const scopedSetLogApiSecret = jest.fn((secret: string) => {
      scopedLogApi.secret = secret;
    });
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        resolveFrodoForRequest: () =>
          ({
            state: {
              getLogApiKey: () => scopedLogApi.key,
              getLogApiSecret: () => scopedLogApi.secret,
              setLogApiKey: scopedSetLogApiKey,
              setLogApiSecret: scopedSetLogApiSecret,
            },
            login: { getTokens: jest.fn(async () => {}) },
            cloud: { log: { fetch } },
          }) as any,
      },
      {
        state: {
          getLogApiKey: () => 'root-key-id',
          getLogApiSecret: () => 'root-secret',
        },
      } as any
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_dispatch_read_only',
      arguments: { capabilityId: descriptor.id },
      context: { auth: { mode: 'state-config', config: {} } },
    });

    expect(scopedSetLogApiKey).toHaveBeenCalledWith('root-key-id');
    expect(scopedSetLogApiSecret).toHaveBeenCalledWith('root-secret');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.data).toEqual({ result: [] });
  });

  test('dispatch leaves scoped log API credentials untouched when the root has none', async () => {
    const fetch = jest.fn(async () => ({ result: [] }));
    const descriptor = makeDescriptor({
      id: 'cloud.log.fetch',
      toolName: 'frodo.cloud.log.fetch',
      methodName: 'fetch',
      modulePath: ['cloud', 'log'],
      domain: 'cloud',
      objectType: 'LogEvent',
      operationType: 'search',
      requiredCredential: 'logApi',
    });
    // Neither root nor scoped state has credentials (no profile, no env
    // vars) — the inheritance must not write undefined values onto the
    // scoped instance, and the credential gate must raise its own clean,
    // actionable error.
    const scopedSetLogApiKey = jest.fn();
    const scopedSetLogApiSecret = jest.fn();
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        resolveFrodoForRequest: () =>
          ({
            state: {
              getLogApiKey: () => undefined,
              getLogApiSecret: () => undefined,
              setLogApiKey: scopedSetLogApiKey,
              setLogApiSecret: scopedSetLogApiSecret,
            },
            login: { getTokens: jest.fn(async () => {}) },
            cloud: { log: { fetch } },
          }) as any,
      },
      {
        state: {
          getLogApiKey: () => undefined,
          getLogApiSecret: () => undefined,
        },
      } as any
    );

    await expect(
      runtime.executeTool({
        toolName: 'frodo_dispatch_read_only',
        arguments: { capabilityId: descriptor.id },
        context: { auth: { mode: 'state-config', config: {} } },
      })
    ).rejects.toThrow('requires a Log API key/secret');
    expect(scopedSetLogApiKey).not.toHaveBeenCalled();
    expect(scopedSetLogApiSecret).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  test('dispatch keeps scoped-instance log API credentials that already exist', async () => {
    const fetch = jest.fn(async () => ({ result: [] }));
    const descriptor = makeDescriptor({
      id: 'cloud.log.fetch',
      toolName: 'frodo.cloud.log.fetch',
      methodName: 'fetch',
      modulePath: ['cloud', 'log'],
      domain: 'cloud',
      objectType: 'LogEvent',
      operationType: 'search',
      requiredCredential: 'logApi',
    });
    // A scoped instance that already carries its own credentials (e.g. a
    // state-config mode seeded with the full profile state) must not be
    // overwritten by the root's values.
    const scopedSetLogApiKey = jest.fn();
    const scopedSetLogApiSecret = jest.fn();
    const runtime = createToolRuntime(
      makeManifest([descriptor]),
      [descriptor],
      {
        resolveFrodoForRequest: () =>
          ({
            state: {
              getLogApiKey: () => 'scoped-key-id',
              getLogApiSecret: () => 'scoped-secret',
              setLogApiKey: scopedSetLogApiKey,
              setLogApiSecret: scopedSetLogApiSecret,
            },
            login: { getTokens: jest.fn(async () => {}) },
            cloud: { log: { fetch } },
          }) as any,
      },
      {
        state: {
          getLogApiKey: () => 'root-key-id',
          getLogApiSecret: () => 'root-secret',
        },
      } as any
    );

    const result = await runtime.executeTool({
      toolName: 'frodo_dispatch_read_only',
      arguments: { capabilityId: descriptor.id },
      context: { auth: { mode: 'state-config', config: {} } },
    });

    expect(scopedSetLogApiKey).not.toHaveBeenCalled();
    expect(scopedSetLogApiSecret).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.data).toEqual({ result: [] });
  });

  test('dispatch executes mutating descriptor selected by tuple', async () => {
    const updateJourney = jest.fn(
      async (journeyId: string, payload: unknown) => ({
        id: journeyId,
        payload,
        updated: true,
      })
    );
    const descriptor = makeDescriptor({
      id: 'authn.journey.updateJourney',
      methodName: 'updateJourney',
      operationType: 'update',
      mutating: true,
      riskClass: 'medium',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    });
    const manifest = makeManifest([descriptor]);

    const runtime = createToolRuntime(manifest, [descriptor], {
      resolveFrodoForRequest: () =>
        ({
          login: { getTokens: jest.fn(async () => {}) },
          authn: {
            journey: {
              updateJourney,
            },
          },
        }) as any,
    });

    const result = await runtime.executeTool({
      toolName: 'frodo_dispatch',
      arguments: {
        operationType: 'update',
        domain: 'authn',
        objectType: 'Journey',
        positionalArgs: ['journey-321', { status: 'active' }],
      },
      context: {
        auth: {
          mode: 'state-config',
          config: {},
        },
      },
    });

    expect(updateJourney).toHaveBeenCalledWith('journey-321', {
      status: 'active',
    });
    expect(result.descriptorId).toBe('authn.journey.updateJourney');
    expect(result.data).toEqual({
      id: 'journey-321',
      payload: { status: 'active' },
      updated: true,
    });
  });

  test('dispatch_read_only rejects mutating descriptors', async () => {
    const descriptor = makeDescriptor({
      id: 'authn.journey.updateJourney',
      methodName: 'updateJourney',
      operationType: 'update',
      mutating: true,
      riskClass: 'medium',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    });
    const manifest = makeManifest([descriptor]);

    const runtime = createToolRuntime(manifest, [descriptor], {
      resolveFrodoForRequest: () =>
        ({
          login: { getTokens: jest.fn(async () => {}) },
          authn: { journey: { updateJourney: jest.fn() } },
        }) as any,
    });

    await expect(
      runtime.executeTool({
        toolName: 'frodo_dispatch_read_only',
        arguments: {
          capabilityId: descriptor.id,
        },
        context: {
          auth: {
            mode: 'state-config',
            config: {},
          },
        },
      })
    ).rejects.toThrow("'frodo_dispatch_read_only' cannot execute 'update'");
  });

  test('legacy CRUD tool names are rejected', async () => {
    const descriptor = makeDescriptor();
    const manifest = makeManifest([descriptor]);

    const runtime = createToolRuntime(manifest, [descriptor], {
      resolveFrodoForRequest: () =>
        ({
          login: { getTokens: jest.fn(async () => {}) },
          authn: { journey: { readJourney: jest.fn() } },
        }) as any,
    });

    await expect(
      runtime.executeTool({
        toolName: 'frodo_read',
        arguments: {
          domain: 'authn',
          objectType: 'Journey',
        },
        context: {
          auth: {
            mode: 'state-config',
            config: {},
          },
        },
      })
    ).rejects.toThrow("unknown tool 'frodo_read'");
  });

  describe('default response-size safety net for list/search results', () => {
    function makeListDescriptor(): McpCapabilityDescriptor {
      return makeDescriptor({
        id: 'script.readScripts',
        toolName: 'frodo.script.readScripts',
        methodName: 'readScripts',
        modulePath: ['script'],
        domain: 'script',
        objectType: 'Script',
        operationType: 'list',
      });
    }

    function makeItems(count: number, blobSize: number) {
      return Array.from({ length: count }, (_, i) => ({
        _id: `item-${i}`,
        blob: 'x'.repeat(blobSize),
      }));
    }

    test('slices an oversized array result by default, with no paging args from the caller', async () => {
      const items = makeItems(50, 50);
      const readScripts = jest.fn(async () => items);
      const descriptor = makeListDescriptor();
      const runtime = createToolRuntime(
        makeManifest([descriptor]),
        [descriptor],
        {
          resultWarningThresholdBytes: 500,
          resolveFrodoForRequest: () =>
            ({
              login: { getTokens: jest.fn(async () => {}) },
              script: { readScripts },
            }) as any,
        }
      );

      const result = await runtime.executeTool({
        toolName: 'frodo_dispatch_read_only',
        arguments: { capabilityId: descriptor.id },
        context: { auth: { mode: 'state-config', config: {} } },
      });

      const data = result.data as Array<{ _id: string }>;
      // The full 50-item, ~2.5KB result must not pass through untouched when
      // the byte budget is only 500 bytes — this is the exact failure mode
      // that originally broke script.readScripts for MCP callers.
      expect(data.length).toBeGreaterThan(0);
      expect(data.length).toBeLessThan(items.length);
      expect(result.metadata?.pagination).toMatchObject({
        isPartial: true,
        hasMore: true,
        totalCount: 50,
        returnedCount: data.length,
        nextPageOffset: data.length,
      });
    });

    test('an explicit pageOffset continues from where the previous page left off', async () => {
      const items = makeItems(10, 10);
      const readScripts = jest.fn(async () => items);
      const descriptor = makeListDescriptor();
      const runtime = createToolRuntime(
        makeManifest([descriptor]),
        [descriptor],
        {
          resolveFrodoForRequest: () =>
            ({
              login: { getTokens: jest.fn(async () => {}) },
              script: { readScripts },
            }) as any,
        }
      );

      const result = await runtime.executeTool({
        toolName: 'frodo_dispatch_read_only',
        arguments: { capabilityId: descriptor.id, pageOffset: 4, pageSize: 3 },
        context: { auth: { mode: 'state-config', config: {} } },
      });

      const data = result.data as Array<{ _id: string }>;
      expect(data.map((item) => item._id)).toEqual([
        'item-4',
        'item-5',
        'item-6',
      ]);
      expect(result.metadata?.pagination).toMatchObject({
        hasMore: true,
        nextPageOffset: 7,
        totalCount: 10,
      });
    });

    test('the byte budget still wins even when the caller requests a large explicit pageSize', async () => {
      const items = makeItems(20, 200);
      const readScripts = jest.fn(async () => items);
      const descriptor = makeListDescriptor();
      const runtime = createToolRuntime(
        makeManifest([descriptor]),
        [descriptor],
        {
          resultWarningThresholdBytes: 500,
          resolveFrodoForRequest: () =>
            ({
              login: { getTokens: jest.fn(async () => {}) },
              script: { readScripts },
            }) as any,
        }
      );

      const result = await runtime.executeTool({
        toolName: 'frodo_dispatch_read_only',
        // Caller asks for all 20, well past what the 500-byte budget allows.
        arguments: { capabilityId: descriptor.id, pageSize: 20 },
        context: { auth: { mode: 'state-config', config: {} } },
      });

      const data = result.data as Array<{ _id: string }>;
      expect(data.length).toBeLessThan(20);
      expect(result.metadata?.pagination?.hasMore).toBe(true);
    });

    test('a single item exceeding the byte budget on its own is still returned, not dropped', async () => {
      const items = makeItems(3, 2000);
      const readScripts = jest.fn(async () => items);
      const descriptor = makeListDescriptor();
      const runtime = createToolRuntime(
        makeManifest([descriptor]),
        [descriptor],
        {
          resultWarningThresholdBytes: 500,
          resolveFrodoForRequest: () =>
            ({
              login: { getTokens: jest.fn(async () => {}) },
              script: { readScripts },
            }) as any,
        }
      );

      const result = await runtime.executeTool({
        toolName: 'frodo_dispatch_read_only',
        arguments: { capabilityId: descriptor.id },
        context: { auth: { mode: 'state-config', config: {} } },
      });

      const data = result.data as Array<{ _id: string }>;
      expect(data.length).toBe(1);
      expect(data[0]._id).toBe('item-0');
      expect(result.metadata?.pagination?.hasMore).toBe(true);
    });

    test('a small array within budget passes through unmodified with no truncation metadata', async () => {
      const items = makeItems(3, 5);
      const readScripts = jest.fn(async () => items);
      const descriptor = makeListDescriptor();
      const runtime = createToolRuntime(
        makeManifest([descriptor]),
        [descriptor],
        {
          resolveFrodoForRequest: () =>
            ({
              login: { getTokens: jest.fn(async () => {}) },
              script: { readScripts },
            }) as any,
        }
      );

      const result = await runtime.executeTool({
        toolName: 'frodo_dispatch_read_only',
        arguments: { capabilityId: descriptor.id },
        context: { auth: { mode: 'state-config', config: {} } },
      });

      expect(result.data).toEqual(items);
      expect(result.metadata?.pagination?.hasMore).toBeUndefined();
    });
  });

  describe('managed-object type arguments', () => {
    // Real descriptors from the capability registry, so that the argument
    // contract under test is the one an MCP client actually sees.
    const idmCapabilities = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['idm'],
      includeUtils: false,
    });
    const realDescriptor = (id: string): McpCapabilityDescriptor => {
      const found = idmCapabilities.find((capability) => capability.id === id);
      if (!found) {
        throw new Error(`descriptor ${id} not found in the registry`);
      }
      return found;
    };
    const cloudContext = {
      auth: {
        mode: 'state-config' as const,
        config: { deploymentType: 'cloud' as const },
      },
    };
    const managedObjectTypes = ['alpha_user', 'bravo_user', 'alpha_role'];

    function runtimeWith(
      descriptors: McpCapabilityDescriptor[],
      managed: Record<string, unknown>,
      options: McpToolRuntimeOptions = {}
    ) {
      return createToolRuntime(makeManifest(descriptors), descriptors, {
        managedObjectTypes,
        managedObjectHydrationStatus: 'available',
        resolveFrodoForRequest: () =>
          ({
            login: { getTokens: jest.fn(async () => {}) },
            idm: { managed },
          }) as any,
        ...options,
      });
    }

    test('dispatch passes namedArgs to idm.managed.readManagedObjects', async () => {
      const readManagedObjects = jest.fn(async () => [{ _id: 'u1' }]);
      const descriptor = realDescriptor('idm.managed.readManagedObjects');
      const runtime = runtimeWith([descriptor], { readManagedObjects });

      const result = await runtime.executeTool({
        toolName: 'frodo_dispatch_read_only',
        arguments: {
          capabilityId: descriptor.id,
          namedArgs: { type: 'alpha_user', fields: ['_id'] },
        },
        context: cloudContext,
      });

      expect(readManagedObjects).toHaveBeenCalledWith('alpha_user', ['_id']);
      expect(result.data).toEqual([{ _id: 'u1' }]);
    });

    test('find_capabilities recommends a dispatch for an exact type that the capability accepts', async () => {
      const readManagedObjects = jest.fn(async () => [{ _id: 'u1' }]);
      const descriptor = realDescriptor('idm.managed.readManagedObjects');
      const runtime = runtimeWith([descriptor], { readManagedObjects });

      const found = await runtime.executeTool({
        toolName: 'frodo_find_capabilities',
        arguments: {
          query: 'list alpha_user',
          capabilityIdPrefix: descriptor.id,
          executeRecommended: false,
        },
        context: cloudContext,
      });
      const recommended = (
        found.data as {
          recommendedDispatch?: {
            toolName: string;
            arguments: Record<string, unknown>;
          };
        }
      ).recommendedDispatch;
      expect(recommended).toEqual({
        toolName: 'frodo_dispatch_read_only',
        arguments: {
          capabilityId: descriptor.id,
          namedArgs: { type: 'alpha_user' },
        },
      });

      await runtime.executeTool({
        toolName: recommended!.toolName as 'frodo_dispatch_read_only',
        arguments: recommended!.arguments,
        context: cloudContext,
      });
      expect(readManagedObjects).toHaveBeenCalledWith('alpha_user', undefined);
    });

    test('every namedArgs recommendation of find_capabilities is accepted by the capability it targets', async () => {
      // Registry-wide: whatever find_capabilities recommends for an exact
      // managed-object type must pass the descriptor's own argument contract.
      const rejected: string[] = [];
      let recommendations = 0;
      for (const descriptor of idmCapabilities.filter(
        (capability) => capability.operationType !== 'special'
      )) {
        const runtime = runtimeWith(
          [descriptor],
          new Proxy({}, { get: () => jest.fn(async () => ({})) })
        );
        const found = await runtime.executeTool({
          toolName: 'frodo_find_capabilities',
          arguments: {
            query: 'list alpha_user',
            capabilityIdPrefix: descriptor.id,
            includeIncompatible: true,
            executeRecommended: false,
          },
          context: cloudContext,
        });
        const recommended = (
          found.data as {
            recommendedDispatch?: {
              toolName: string;
              arguments: Record<string, unknown>;
            };
          }
        ).recommendedDispatch;
        if (!recommended?.arguments.namedArgs) {
          continue;
        }
        recommendations += 1;
        try {
          await runtime.executeTool({
            toolName: recommended.toolName as 'frodo_dispatch_read_only',
            arguments: recommended.arguments,
            context: cloudContext,
          });
        } catch (error) {
          const message = (error as Error).message;
          if (
            /does not accept|is missing required|requires (namedArgs|positionalArgs)/.test(
              message
            )
          ) {
            rejected.push(`${descriptor.id}: ${message}`);
          }
        }
      }
      expect(recommendations).toBeGreaterThan(0);
      expect(rejected).toEqual([]);
    });

    test('find_capabilities recommends an exact type only for a read-only capability that needs nothing else', async () => {
      const typeOnly = {
        name: 'type',
        type: 'string',
        required: true,
        position: 0,
      };
      const readOnlyTwin = makeDescriptor({
        id: 'idm.managed.readTypeInfo',
        methodName: 'readTypeInfo',
        modulePath: ['idm', 'managed'],
        domain: 'idm',
        objectType: 'ManagedObject',
        operationType: 'read',
        argumentMode: 'mixed',
        parameters: [typeOnly],
        identitySurface: 'managed',
        objectTypePatterns: ['*'],
      });
      const mutatingTwin = makeDescriptor({
        id: 'idm.managed.removeTypeInfo',
        methodName: 'removeTypeInfo',
        modulePath: ['idm', 'managed'],
        domain: 'idm',
        objectType: 'ManagedObject',
        operationType: 'delete',
        argumentMode: 'mixed',
        parameters: [typeOnly],
        mutating: true,
        destructive: true,
        identitySurface: 'managed',
        objectTypePatterns: ['*'],
      });
      const recommendationFor = async (descriptor: McpCapabilityDescriptor) => {
        const found = await runtimeWith([descriptor], {}).executeTool({
          toolName: 'frodo_find_capabilities',
          arguments: {
            query: 'alpha_user',
            capabilityIdPrefix: descriptor.id,
            executeRecommended: false,
          },
          context: cloudContext,
        });
        return (found.data as { recommendedDispatch?: unknown })
          .recommendedDispatch;
      };

      expect(await recommendationFor(readOnlyTwin)).toEqual({
        toolName: 'frodo_dispatch_read_only',
        arguments: {
          capabilityId: readOnlyTwin.id,
          namedArgs: { type: 'alpha_user' },
        },
      });
      expect(await recommendationFor(mutatingTwin)).toBeUndefined();
    });

    test('dispatch resolves a semanticTarget into the type argument of a single-type capability', async () => {
      const readManagedObjects = jest.fn(async () => [{ _id: 'r1' }]);
      const descriptor = realDescriptor('idm.managed.readManagedObjects');
      const runtime = runtimeWith([descriptor], { readManagedObjects });

      await runtime.executeTool({
        toolName: 'frodo_dispatch_read_only',
        arguments: {
          capabilityId: descriptor.id,
          semanticTarget: { family: 'role' },
        },
        context: cloudContext,
      });
      expect(readManagedObjects).toHaveBeenCalledTimes(1);
      expect(readManagedObjects).toHaveBeenCalledWith('alpha_role', undefined);
    });

    test('dispatch narrows a semanticTarget by realm and keeps the other arguments', async () => {
      const readManagedObjects = jest.fn(async () => []);
      const descriptor = realDescriptor('idm.managed.readManagedObjects');
      const runtime = runtimeWith([descriptor], { readManagedObjects });

      await runtime.executeTool({
        toolName: 'frodo_dispatch_read_only',
        arguments: {
          capabilityId: descriptor.id,
          semanticTarget: { family: 'user', realm: 'bravo' },
          namedArgs: { fields: ['userName'] },
        },
        context: cloudContext,
      });
      expect(readManagedObjects).toHaveBeenCalledWith('bravo_user', [
        'userName',
      ]);
    });

    test('dispatch refuses a semanticTarget that matches several types and calls nothing', async () => {
      const readManagedObjects = jest.fn(async () => []);
      const descriptor = realDescriptor('idm.managed.readManagedObjects');
      const runtime = runtimeWith([descriptor], { readManagedObjects });

      await expect(
        runtime.executeTool({
          toolName: 'frodo_dispatch_read_only',
          arguments: {
            capabilityId: descriptor.id,
            semanticTarget: { family: 'user' },
          },
          context: cloudContext,
        })
      ).rejects.toThrow(
        "semantic family 'user' matched 2 managed-object types (alpha_user, bravo_user)"
      );
      expect(readManagedObjects).not.toHaveBeenCalled();
    });

    test('dispatch refuses a semanticTarget that matches no type and calls nothing', async () => {
      const readManagedObjects = jest.fn(async () => []);
      const descriptor = realDescriptor('idm.managed.readManagedObjects');
      const runtime = runtimeWith([descriptor], { readManagedObjects });

      await expect(
        runtime.executeTool({
          toolName: 'frodo_dispatch_read_only',
          arguments: {
            capabilityId: descriptor.id,
            semanticTarget: { family: 'user', realm: 'charlie' },
          },
          context: cloudContext,
        })
      ).rejects.toThrow('no managed-object types matched semantic family');
      expect(readManagedObjects).not.toHaveBeenCalled();
    });

    test('dispatch refuses a semanticTarget combined with an explicit type', async () => {
      const readManagedObjects = jest.fn(async () => []);
      const descriptor = realDescriptor('idm.managed.readManagedObjects');
      const runtime = runtimeWith([descriptor], { readManagedObjects });

      await expect(
        runtime.executeTool({
          toolName: 'frodo_dispatch_read_only',
          arguments: {
            capabilityId: descriptor.id,
            semanticTarget: { family: 'role' },
            namedArgs: { type: 'alpha_role' },
          },
          context: cloudContext,
        })
      ).rejects.toThrow('either semanticTarget or an explicit type');
      expect(readManagedObjects).not.toHaveBeenCalled();
    });

    test('dispatch refuses a semanticTarget for a capability that takes no managed-object type', async () => {
      const readMappings = jest.fn(async () => []);
      const descriptor = realDescriptor('idm.mapping.readMappings');
      const runtime = createToolRuntime(
        makeManifest([descriptor]),
        [descriptor],
        {
          managedObjectTypes,
          managedObjectHydrationStatus: 'available',
          resolveFrodoForRequest: () =>
            ({
              login: { getTokens: jest.fn(async () => {}) },
              idm: { mapping: { readMappings } },
            }) as any,
        }
      );

      await expect(
        runtime.executeTool({
          toolName: 'frodo_dispatch_read_only',
          arguments: {
            capabilityId: descriptor.id,
            semanticTarget: { family: 'user' },
          },
          context: cloudContext,
        })
      ).rejects.toThrow('does not accept semanticTarget');
      expect(readMappings).not.toHaveBeenCalled();
    });

    test('dispatch refuses a semanticTarget while the managed-object types are not hydrated', async () => {
      const readManagedObjects = jest.fn(async () => []);
      const descriptor = realDescriptor('idm.managed.readManagedObjects');
      const runtime = runtimeWith(
        [descriptor],
        { readManagedObjects },
        {
          managedObjectHydrationStatus: 'failed',
        }
      );

      await expect(
        runtime.executeTool({
          toolName: 'frodo_dispatch_read_only',
          arguments: {
            capabilityId: descriptor.id,
            semanticTarget: { family: 'role' },
          },
          context: cloudContext,
        })
      ).rejects.toThrow('hydration failed');
      expect(readManagedObjects).not.toHaveBeenCalled();
    });

    test('dispatch never calls a capability with required parameters without any arguments', async () => {
      const readManagedObjects = jest.fn(async () => []);
      const descriptor = realDescriptor('idm.managed.readManagedObjects');
      const runtime = runtimeWith([descriptor], { readManagedObjects });

      await expect(
        runtime.executeTool({
          toolName: 'frodo_dispatch_read_only',
          arguments: { capabilityId: descriptor.id },
          context: cloudContext,
        })
      ).rejects.toThrow(
        "descriptor 'idm.managed.readManagedObjects' requires arguments"
      );
      expect(readManagedObjects).not.toHaveBeenCalled();
    });
  });
});
