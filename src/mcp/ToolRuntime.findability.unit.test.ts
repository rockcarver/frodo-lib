/**
 * Run tests
 *
 *        npm run test:only ToolRuntime.findability
 *
 * The definition of one managed object type (its scripts, its notification settings, its
 * schema) is read by two capabilities, `idm.config.readSubConfigEntity` (the whole definition
 * with the scripts inline) and `idm.managed.schema.readManagedObjectSchema` (the schema only).
 * An agent that asks for it in the words of a user has to find them with `frodo_find_capabilities`.
 * These tests rank the offline catalog for those words, under the three policies that offer
 * the capabilities, and pin that the other questions keep their first result. Unit test: no
 * recordings, no tenant, a fake root that is never called.
 */
import { jest } from '@jest/globals';
import { frodo } from '../lib/FrodoLib';
import type { McpCapabilityPolicyPresetName } from './CapabilityTypes';
import type { McpService } from './McpService';

const SUB_CONFIG = 'idm.config.readSubConfigEntity';
const SCHEMA = 'idm.managed.schema.readManagedObjectSchema';

const PRESETS: McpCapabilityPolicyPresetName[] = [
  'read-only',
  'agentic',
  'admin',
];

/** The services are built once per policy: the catalog is large. */
const services = new Map<McpCapabilityPolicyPresetName, McpService>();

function serviceFor(preset: McpCapabilityPolicyPresetName): McpService {
  let service = services.get(preset);
  if (!service) {
    // The root is never called by a search: it only has to have the login the runtime asks for.
    const root = { login: { getTokens: jest.fn(async () => undefined) } };
    service = frodo.mcp.createService({
      profileName: 'all',
      policyPreset: preset,
      runtimeOptions: { resolveFrodoForRequest: () => root as never },
    });
    services.set(preset, service);
  }
  return service;
}

/** The ids that `frodo_find_capabilities` returns for `query` under `preset`, best first. */
async function rank(
  preset: McpCapabilityPolicyPresetName,
  query: string,
  limit = 10
): Promise<string[]> {
  const result = await serviceFor(preset).executeTool({
    toolName: 'frodo_find_capabilities',
    arguments: { query, limit },
    context: { auth: { mode: 'state-config', config: {} } },
  });
  return (
    result.data as { capabilities: { capabilityId: string }[] }
  ).capabilities.map((capability) => capability.capabilityId);
}

// The phrases that name the definition of a type. Both capabilities hold it (the schema route has
// the properties, the config route has the properties and the scripts), so both must be near the top.
const DEFINITION_PHRASES = [
  'managed object definition',
  'managed object type definition',
];

// The phrases that ask for what only the whole definition holds: the type-level scripts and the
// notification settings. The schema route holds the properties and no type-level scripts or
// notification settings, so only the config route is required.
const WHOLE_DEFINITION_PHRASES = [
  'scripts of a managed object',
  'notification settings of a managed object',
  'onCreate or onUpdate script of a managed object',
  'managed object configuration',
];

describe.each(PRESETS)(
  'finding the definition of a managed object type (%s)',
  (preset) => {
    test.each(DEFINITION_PHRASES)(
      'the schema route and the config route are both among the first three results for "%s"',
      async (phrase) => {
        const top = (await rank(preset, phrase)).slice(0, 3);
        expect(top).toEqual(expect.arrayContaining([SUB_CONFIG, SCHEMA]));
      }
    );

    test.each(WHOLE_DEFINITION_PHRASES)(
      'the config route is among the first three results for "%s"',
      async (phrase) => {
        const top = (await rank(preset, phrase)).slice(0, 3);
        expect(top).toContain(SUB_CONFIG);
      }
    );

    test('"alpha_user schema" still ranks the schema route first', async () => {
      expect((await rank(preset, 'alpha_user schema'))[0]).toBe(SCHEMA);
    });
  }
);

// The first result of questions that have nothing to do with a managed object definition, as they
// were on main before the aliases: an alias for one question must not move the answer of another.
const FIRST_RESULT_BEFORE: Record<string, Record<string, string>> = {
  'list journeys': {
    'read-only': 'authn.journey.getTreeDescendents',
    agentic: 'authn.journey.getTreeDescendents',
    admin: 'authn.journey.getTreeDescendents',
  },
  'count users': {
    'read-only': 'user.countUsers',
    agentic: 'user.countUsers',
    admin: 'user.countUsers',
  },
  'read script': {
    'read-only': 'script.readScript',
    agentic: 'script.readScript',
    admin: 'script.readScript',
  },
  'list scripts': {
    'read-only': 'script.listScripts',
    agentic: 'script.listScripts',
    admin: 'script.listScripts',
  },
  'list oauth2 clients': {
    'read-only': 'oauth2oidc.client.readOAuth2Clients',
    agentic: 'oauth2oidc.client.readOAuth2Clients',
    admin: 'oauth2oidc.client.readOAuth2Clients',
  },
};

describe.each(PRESETS)('questions about other things (%s)', (preset) => {
  test.each(Object.keys(FIRST_RESULT_BEFORE))(
    'the first result for "%s" is the one it was before the aliases',
    async (query) => {
      expect((await rank(preset, query))[0]).toBe(
        FIRST_RESULT_BEFORE[query][preset]
      );
    }
  );
});
