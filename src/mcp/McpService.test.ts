/**
 * Verifies service-level MCP composition behavior.
 *
 * @remarks
 * These tests validate that preset policy composition, manifest flattening, and
 * runtime execution are correctly wired by `createMcpService`.
 */

import { jest } from '@jest/globals';
import { frodo } from '../lib/FrodoLib';
import type { McpCapabilityDescriptor } from './CapabilityTypes';
import { composeCapabilityPolicy, createMcpService } from './McpService';

/**
 * Builds a descriptor fixture for MCP service tests.
 *
 * @param overrides Optional descriptor overrides.
 * @returns Descriptor fixture.
 */
function makeDescriptor(
  overrides: Partial<McpCapabilityDescriptor> = {}
): McpCapabilityDescriptor {
  return {
    id: 'authn.journey.readJourney',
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

/** The five tools of the MCP surface, with the annotation hints that each of them carries. */
const FIVE_TOOLS = [
  'frodo_find_capabilities',
  'frodo_describe_capability',
  'frodo_dispatch_read_only',
  'frodo_dispatch',
  'frodo_discover',
] as const;

const FIVE_TOOL_ANNOTATIONS: Record<
  (typeof FIVE_TOOLS)[number],
  {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  }
> = {
  frodo_find_capabilities: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  frodo_describe_capability: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  frodo_dispatch_read_only: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  frodo_dispatch: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  },
  frodo_discover: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
};

describe('composeCapabilityPolicy', () => {
  test('merges override fields on top of preset', () => {
    const policy = composeCapabilityPolicy('read-only', {
      denyDomains: ['state'],
      name: 'read-only-custom',
    });

    expect(policy.name).toBe('read-only-custom');
    expect(policy.allowOperationTypes).toEqual([
      'count',
      'read',
      'search',
      'list',
    ]);
    expect(policy.includeSpecial).toBe(false);
    expect(policy.denyDomains).toEqual(['state']);
  });

  test('agentic preset excludes import and export operations', () => {
    const policy = composeCapabilityPolicy('agentic');

    expect(policy.name).toBe('agentic');
    expect(policy.allowOperationTypes).toEqual([
      'create',
      'count',
      'read',
      'update',
      'search',
      'list',
    ]);
    expect(policy.denyOperationTypes).toEqual(['delete', 'import', 'export']);
    expect(policy.includeSpecial).toBe(true);
  });
});

describe('createMcpService', () => {
  test('creates service with discovery tool in listTools output', () => {
    const service = createMcpService(frodo, {
      inventoryOptions: { includeTopLevelDomains: ['authn'] },
      policyPreset: 'read-only',
    });

    const toolNames = service.listTools().map((tool) => tool.name);
    expect(toolNames).toContain('frodo_discover');
    expect(service.manifest.totalToolCount).toBeGreaterThanOrEqual(1);
  });

  test('executes generic tool using request-scoped state-config instance', async () => {
    const readJourney = jest.fn(async (journeyId: string) => ({
      id: journeyId,
      found: true,
    }));
    const scopedInstance = {
      login: { getTokens: jest.fn(async () => {}) },
      authn: {
        journey: {
          readJourney,
        },
      },
    };
    const rootInstance = {
      state: {},
      authn: {
        journey: {
          readJourney,
        },
      },
      createInstance: jest.fn().mockReturnValue(scopedInstance),
      createInstanceWithAdminAccount: jest.fn(),
      createInstanceWithServiceAccount: jest.fn(),
      createInstanceWithAmsterAccount: jest.fn(),
    } as any;

    const service = createMcpService(rootInstance, {
      policyPreset: 'read-only',
      inventoryOptions: {
        includeTopLevelDomains: ['authn'],
      },
    });

    const result = await service.executeTool({
      toolName: 'frodo_dispatch_read_only',
      arguments: {
        capabilityId: 'authn.journey.readJourney',
        positionalArgs: ['journey-123'],
      },
      context: {
        auth: {
          mode: 'state-config',
          config: { host: 'https://tenant.example/am' },
        },
      },
    });

    expect(rootInstance.createInstance).toHaveBeenCalledWith({
      host: 'https://tenant.example/am',
    });
    expect(readJourney).toHaveBeenCalledWith('journey-123');
    expect(result.descriptorId).toBe('authn.journey.readJourney');
    expect(result.data).toEqual({ id: 'journey-123', found: true });
  });

  test('listTools includes annotation hints for discovery and generic tools', () => {
    const service = createMcpService(frodo, {
      inventoryOptions: { includeTopLevelDomains: ['authn'] },
      policyPreset: 'read-only',
    });

    const tools = service.listTools();
    const discovery = tools.find((tool) => tool.name === 'frodo_discover');
    expect(discovery).toBeDefined();
    expect(discovery?.annotations?.readOnlyHint).toBe(true);

    const findCapabilities = tools.find(
      (tool) => tool.name === 'frodo_find_capabilities'
    );
    expect(findCapabilities).toBeDefined();
    expect(findCapabilities?.description.length).toBeGreaterThan(0);
  });

  test.each(['read-only', 'agentic', 'standard', 'admin'] as const)(
    'lists exactly the five tools, each with its annotation hints, under the %s policy',
    (policyPreset) => {
      const service = createMcpService(frodo, {
        inventoryOptions: { includeTopLevelDomains: ['authn'] },
        policyPreset,
      });

      const tools = service.listTools();
      expect(tools).toHaveLength(5);
      expect(new Set(tools.map((tool) => tool.name))).toEqual(
        new Set(FIVE_TOOLS)
      );
      for (const tool of tools) {
        expect([tool.name, tool.annotations]).toEqual([
          tool.name,
          FIVE_TOOL_ANNOTATIONS[tool.name as (typeof FIVE_TOOLS)[number]],
        ]);
        expect(tool.description.length).toBeGreaterThan(0);
      }
    }
  );

  test('supports policyOverride to exclude authn domain', () => {
    const service = createMcpService(frodo, {
      inventoryOptions: { includeTopLevelDomains: ['authn'] },
      policyPreset: 'read-only',
      policyOverride: {
        denyDomains: ['authn'],
      },
    });

    // Canonical tools + discovery remain even when all descriptors are filtered out.
    expect(service.manifest.backingDescriptorCount).toBe(0);
    expect(service.manifest.totalToolCount).toBe(5);
    expect(service.listTools()).toHaveLength(5);
    expect(new Set(service.listTools().map((tool) => tool.name))).toEqual(
      new Set(FIVE_TOOLS)
    );
  });

  test('agentic policy exposes canonical dispatch surface and not legacy CRUD tools', () => {
    const service = createMcpService(frodo, {
      inventoryOptions: { includeTopLevelDomains: ['authn'] },
      policyPreset: 'agentic',
    });

    const toolNames = service.listTools().map((tool) => tool.name);
    expect(toolNames).not.toContain('frodo_export');
    expect(toolNames).not.toContain('frodo_import');
    expect(toolNames).not.toContain('frodo_read');
    expect(toolNames).toContain('frodo_dispatch');
    expect(toolNames).toContain('frodo_dispatch_read_only');
  });

  test('builds from explicit descriptor fixture through custom runtime resolver', async () => {
    const descriptor = makeDescriptor();
    const readJourney = jest.fn(async () => ({ ok: true }));

    const service = createMcpService(
      {
        state: {},
        authn: { journey: { readJourney } },
        createInstance: jest.fn(),
        createInstanceWithAdminAccount: jest.fn(),
        createInstanceWithServiceAccount: jest.fn(),
        createInstanceWithAmsterAccount: jest.fn(),
      } as any,
      {
        policyPreset: 'admin',
        runtimeOptions: {
          resolveFrodoForRequest: async () =>
            ({
              login: { getTokens: jest.fn(async () => {}) },
              authn: {
                journey: {
                  readJourney,
                },
              },
            }) as any,
        },
        inventoryOptions: {
          includeTopLevelDomains: ['authn'],
        },
      }
    );

    const result = await service.executeTool({
      toolName: 'frodo_dispatch_read_only',
      arguments: {
        capabilityId: descriptor.id,
        namedArgs: { journeyId: 'Login' },
      },
      context: {
        auth: {
          mode: 'state-config',
          config: {},
        },
      },
    });

    expect(result.toolName).toBe('frodo_dispatch_read_only');
    expect(result.data).toEqual({ ok: true });
    expect(readJourney).toHaveBeenCalledWith('Login');
  });
});
