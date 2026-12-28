/**
 * Verifies baseline capability inference and policy filtering behavior.
 *
 * @remarks
 * These tests intentionally target foundational behavior only, so later registry
 * and MCP runtime work can extend coverage without changing the baseline contract.
 */

import { frodo } from '../lib/FrodoLib';
import { getHelpMetadataByMethod } from '../utils/HelpUtils';
import { CAPABILITY_META, resolveCapabilityMeta } from './CapabilityMetadata';
import { applyCapabilityPolicy, MCP_POLICY_PRESETS } from './CapabilityPolicy';
import {
  buildCapabilityInventory,
  inferObjectType,
  inferOperationType,
  inferRiskClass,
} from './CapabilityRegistry';
import knownContractGaps from './contract-gap-baseline.json' with { type: 'json' };
import { buildToolManifest } from './ToolManifest';
import { createToolRuntime } from './ToolRuntime';

const HIGH_RISK_DOMAINS = ['script', 'oauth2oidc', 'authn', 'idm'];

const KNOWN_CONTRACT_GAPS = [...knownContractGaps].sort();

function getHighRiskMixedContractViolations(): string[] {
  const highRiskDomains = new Set(HIGH_RISK_DOMAINS);
  const capabilities = buildCapabilityInventory(frodo, {
    includeTopLevelDomains: [...highRiskDomains],
    includeUtils: false,
  });

  return capabilities
    .filter((capability) => capability.kind === 'generic')
    .filter((capability) => highRiskDomains.has(capability.domain))
    .filter((capability) =>
      ['create', 'update', 'read', 'search', 'delete'].includes(
        capability.operationType
      )
    )
    .filter((capability) => {
      let node: unknown = frodo;
      for (const segment of capability.modulePath) {
        if (!node || (typeof node !== 'object' && typeof node !== 'function')) {
          return false;
        }
        node = (node as Record<string, unknown>)[segment];
      }
      const method =
        node && (typeof node === 'object' || typeof node === 'function')
          ? (node as Record<string, unknown>)[capability.methodName]
          : undefined;
      if (typeof method !== 'function') {
        return false;
      }

      if ((method as (...args: unknown[]) => unknown).length <= 1) {
        return false;
      }

      const parameters = capability.parameters ?? [];
      return capability.argumentMode === 'mixed' && parameters.length === 0;
    })
    .map((capability) => capability.id)
    .sort();
}

/**
 * Finds every `'special'`-kind capability, library-wide, with no resolvable
 * {@link resolveCapabilityMeta} entry at all — the exact gap class the
 * "Special-capability audit (library-wide)" section of `CapabilityMetadata.ts`
 * closed for every capability that existed at the time it was written.
 *
 * @remarks
 * `buildDescriptor` in `CapabilityRegistry.ts` classifies any method whose
 * name doesn't match the `create`/`update`/`delete`/`import`/`export`/etc.
 * naming-convention regex as `operationType: 'special'`, which in turn
 * defaults to `mutating: false` and `riskClass: 'low'` unless an explicit
 * `CAPABILITY_META` entry overrides it — a permissive default that has
 * nothing to do with whether the method actually mutates anything. This
 * codebase's own `remove*`-prefixed naming convention (as opposed to
 * `delete*`) is a reliable way to trigger it: `idm.managed.schema.
 * removeManagedObjectSchemaFlatProperty`/`removeManagedObjectType`/
 * `removeManagedObjectSchemaRelationshipProperty` all fell through to this
 * default and, as a result, were reachable under the `agentic`/`standard`
 * policy presets — both explicitly designed via `denyOperationTypes:
 * ['delete', ...]`/`denyRiskClasses: ['critical']` to withhold exactly this
 * class of capability — until an explicit entry was added for each.
 * Not restricted to any domain subset (unlike
 * {@link getHighRiskMixedContractViolations}): an unreviewed special-kind
 * capability is a policy-exposure risk in any domain, not just a few.
 */
function getUnreviewedSpecialCapabilities(): string[] {
  const capabilities = buildCapabilityInventory(frodo, { includeUtils: false });
  return capabilities
    .filter((capability) => capability.kind === 'special')
    .filter((capability) => resolveCapabilityMeta(capability.id) === undefined)
    .map((capability) => capability.id)
    .sort();
}

/**
 * Deliberate, MCP-facing parameter name aliases: descriptor parameter name ->
 * accepted actual bound-method parameter name, keyed by capability id. Journey
 * and tree are interchangeable names for the same AM concept, and the journey
 * domain consistently exposes the friendlier "journeyId" even where the
 * underlying method still calls it "treeId" — same position, same value, no
 * functional difference.
 */
const ACCEPTED_PARAMETER_NAME_ALIASES: Record<
  string,
  Record<string, string>
> = {
  'authn.journey.exportJourney': { journeyId: 'treeId' },
};

/**
 * Descriptor ids whose dispatch unconditionally bypasses the generic
 * resolveDescriptorMethod path (see invokeGenericDescriptorMethod in
 * ToolRuntime.ts) in favor of a hand-written invoke function. Their
 * descriptor parameters are validated against that invoke function's own
 * destructuring, not the bound Frodo method below it, so a parameter-count
 * difference from the bound method is expected and not a bug.
 */
const BYPASSES_GENERIC_DISPATCH = new Set([
  'script.createScript',
  'idm.managed.queryManagedObjects',
]);

/**
 * Extracts a compiled method's declared parameter names, in order, by parsing
 * its source. Used to catch drift between a descriptor's declared parameter
 * `position`s and the actual argument order the bound Frodo method expects —
 * a mismatch that toInvocationArgs cannot detect at runtime, because a
 * positional call site has no way to know an argument was meant for a
 * different slot than the one the descriptor put it in.
 */
function extractParameterNames(fn: (...args: unknown[]) => unknown): string[] {
  const source = fn.toString();
  const match = source.match(/^(?:async\s+)?(?:function\s*)?[^(]*\(([^)]*)\)/);
  if (!match) {
    return [];
  }
  const paramsSource = match[1].trim();
  if (!paramsSource) {
    return [];
  }
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of paramsSource) {
    if (char === '(' || char === '[' || char === '{') depth++;
    if (char === ')' || char === ']' || char === '}') depth--;
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  if (current.trim()) {
    parts.push(current);
  }
  return parts.map((part) => part.trim().split('=')[0].trim());
}

function summarizeContractGapsByDomain(ids: string[]): Record<string, unknown> {
  const summary: Record<
    string,
    {
      total: number;
      byOperation: Record<string, number>;
      ids: string[];
    }
  > = {};

  for (const id of ids) {
    const segments = id.split('.');
    const domain = segments[0] ?? 'unknown';
    const methodName = segments[segments.length - 1] ?? '';
    const operationType = inferOperationType(methodName);
    if (!summary[domain]) {
      summary[domain] = {
        total: 0,
        byOperation: {},
        ids: [],
      };
    }

    summary[domain].total += 1;
    summary[domain].byOperation[operationType] =
      (summary[domain].byOperation[operationType] ?? 0) + 1;
    summary[domain].ids.push(id);
  }

  for (const domain of Object.keys(summary)) {
    summary[domain].ids.sort();
  }

  return summary;
}

describe('MCP capability foundation', () => {
  test('infers operation types and risk classes from method names', () => {
    expect(inferOperationType('countUsers')).toBe('count');
    // singular read → read
    expect(inferOperationType('readJourney')).toBe('read');
    // plural read → list (Frodo convention: readJourneys = list all journeys)
    expect(inferOperationType('readJourneys')).toBe('list');
    expect(inferOperationType('readUsers')).toBe('list');
    expect(inferOperationType('readScripts')).toBe('list');
    // ies-plural form
    expect(inferOperationType('readPolicies')).toBe('list');
    expect(inferOperationType('deleteJourney')).toBe('delete');
    // a pull of a file set is classed as an export, a push as an import
    expect(inferOperationType('pullKbaConfig')).toBe('export');
    expect(inferOperationType('pushKbaConfig')).toBe('import');
    expect(inferRiskClass('delete', 'deleteJourney')).toBe('high');
    expect(inferRiskClass('read', 'readServiceAccount')).toBe('critical');
  });

  test('normalizes object type from plural method names correctly', () => {
    // simple plural: strip trailing s
    expect(inferObjectType('readJourneys', ['authn', 'journey'], 'list')).toBe(
      'Journey'
    );
    // ies→y must run before the generic s-strip
    expect(inferObjectType('readPolicies', ['authz', 'policy'], 'list')).toBe(
      'Policy'
    );
    // compound plural
    expect(inferObjectType('readScriptTypes', ['script'], 'list')).toBe(
      'ScriptType'
    );
    // the object type of a pull and a push follows the verb as it follows the other prefixes
    expect(inferObjectType('pullKbaConfig', ['idm', 'config'], 'export')).toBe(
      'KbaConfig'
    );
    expect(inferObjectType('pushKbaConfig', ['idm', 'config'], 'import')).toBe(
      'KbaConfig'
    );
  });

  describe('argument mode follows the declared parameters', () => {
    const capabilities = buildCapabilityInventory(frodo, {
      includeUtils: false,
    });
    const byId = (id: string) =>
      capabilities.find((capability) => capability.id === id);

    test('no capability declares argumentMode none and parameters at the same time', () => {
      // A descriptor that lists parameters but refuses every argument cannot be
      // called: the runtime rejects positionalArgs and namedArgs for 'none'.
      const offenders = capabilities
        .filter((capability) => capability.argumentMode === 'none')
        .filter((capability) => (capability.parameters ?? []).length > 0)
        .map((capability) => capability.id)
        .sort();
      expect(offenders).toEqual([]);
    });

    test('a list or count capability whose method takes parameters accepts arguments', () => {
      const readManagedObjects = byId('idm.managed.readManagedObjects');
      expect(readManagedObjects?.operationType).toBe('list');
      expect(readManagedObjects?.argumentMode).toBe('mixed');
      expect(readManagedObjects?.parameters).toEqual([
        expect.objectContaining({
          name: 'type',
          required: true,
          position: 0,
        }),
        expect.objectContaining({
          name: 'fields',
          required: false,
          position: 1,
        }),
      ]);
      expect(byId('user.countUsers')?.operationType).toBe('count');
      expect(byId('user.countUsers')?.argumentMode).toBe('mixed');
      expect(byId('user.readUsers')?.argumentMode).toBe('mixed');
    });

    test('a list capability without parameters keeps argumentMode none', () => {
      // Explicit metadata entry.
      expect(byId('cloud.log.getLogApiKeys')?.argumentMode).toBe('none');
      expect(byId('cloud.log.getLogApiKeys')?.parameters).toBeUndefined();
      // Inferred: the method takes no parameters at all.
      const inferredNone = capabilities.filter(
        (capability) =>
          capability.operationType === 'list' &&
          capability.argumentMode === 'none' &&
          resolveCapabilityMeta(capability.id)?.argumentMode === undefined
      );
      expect(inferredNone.length).toBeGreaterThan(0);
    });
  });

  test('builds capability inventory for selected domains', () => {
    const capabilities = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['authn'],
      includeUtils: false,
    });

    expect(capabilities.length).toBeGreaterThan(0);
    expect(
      capabilities.some((cap) => cap.id === 'authn.journey.readJourney')
    ).toBe(true);
    expect(capabilities.some((cap) => cap.id.startsWith('state.'))).toBe(false);
  });

  test('applies read-only policy preset', () => {
    const capabilities = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['authn'],
      includeUtils: false,
    });

    const filtered = applyCapabilityPolicy(
      capabilities,
      MCP_POLICY_PRESETS['read-only']
    );

    expect(filtered.length).toBeGreaterThan(0);
    expect(
      filtered.every((cap) =>
        ['count', 'read', 'search', 'list'].includes(cap.operationType)
      )
    ).toBe(true);
  });

  test('exposes explicit script contracts for create/update/read', () => {
    const capabilities = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['script'],
      includeUtils: false,
    });

    const byId = new Map(capabilities.map((cap) => [cap.id, cap]));

    const createScript = byId.get('script.createScript');
    expect(createScript).toBeDefined();
    expect(createScript?.argumentMode).toBe('named');
    expect(
      createScript?.parameters?.map((parameter) => parameter.name)
    ).toEqual(['scriptId', 'scriptName', 'scriptData']);

    const updateScript = byId.get('script.updateScript');
    expect(updateScript).toBeDefined();
    expect(updateScript?.argumentMode).toBe('named');
    expect(
      updateScript?.parameters?.map((parameter) => parameter.name)
    ).toEqual(['scriptId', 'scriptData']);

    const readScript = byId.get('script.readScript');
    expect(readScript).toBeDefined();
    expect(readScript?.argumentMode).toBe('named');
    expect(readScript?.parameters?.map((parameter) => parameter.name)).toEqual([
      'scriptId',
    ]);
  });

  test('exposes explicit oauth2oidc create/update contracts', () => {
    const capabilities = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['oauth2oidc'],
      includeUtils: false,
    });

    const byId = new Map(capabilities.map((cap) => [cap.id, cap]));

    const createClient = byId.get('oauth2oidc.client.createOAuth2Client');
    expect(createClient).toBeDefined();
    expect(createClient?.argumentMode).toBe('named');
    expect(
      createClient?.parameters?.map((parameter) => parameter.name)
    ).toEqual(['clientId', 'clientData']);

    const updateClient = byId.get('oauth2oidc.client.updateOAuth2Client');
    expect(updateClient).toBeDefined();
    expect(updateClient?.argumentMode).toBe('named');
    expect(
      updateClient?.parameters?.map((parameter) => parameter.name)
    ).toEqual(['clientId', 'clientData']);

    const createExternal = byId.get(
      'oauth2oidc.external.createSocialIdentityProvider'
    );
    expect(createExternal).toBeDefined();
    expect(createExternal?.argumentMode).toBe('named');
    expect(
      createExternal?.parameters?.map((parameter) => parameter.name)
    ).toEqual(['providerType', 'providerId', 'providerData']);

    const updateIssuer = byId.get(
      'oauth2oidc.issuer.updateOAuth2TrustedJwtIssuer'
    );
    expect(updateIssuer).toBeDefined();
    expect(updateIssuer?.argumentMode).toBe('named');
    expect(
      updateIssuer?.parameters?.map((parameter) => parameter.name)
    ).toEqual(['issuerId', 'issuerData']);

    for (const method of ['createCIMDProfile', 'updateCIMDProfile']) {
      const cimd = byId.get(`oauth2oidc.cimd.${method}`);
      expect(cimd).toBeDefined();
      expect(cimd?.argumentMode).toBe('named');
      expect(cimd?.parameters?.map((parameter) => parameter.name)).toEqual([
        'profileId',
        'profileData',
      ]);
      expect(cimd?.riskClass).toBe('high');
      expect(cimd?.mutating).toBe(true);
    }
  });

  test('exposes the CIMD profile module with reviewed risk', () => {
    const capabilities = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['oauth2oidc'],
      includeUtils: false,
    });
    const byId = new Map(capabilities.map((cap) => [cap.id, cap]));

    // the question whether the realm offers the type is a read that changes nothing
    const available = byId.get('oauth2oidc.cimd.isCIMDProfileAvailable');
    expect(available).toBeDefined();
    expect(available?.riskClass).toBe('low');
    expect(available?.mutating).toBe(false);
    expect(available?.operationType).toBe('read');

    // the rest follows the CRUDQ naming: reads are low, a delete is high and destructive
    for (const method of [
      'readCIMDProfiles',
      'readCIMDProfile',
      'readCIMDProfileTemplate',
      'readCIMDProfileSchema',
    ]) {
      const read = byId.get(`oauth2oidc.cimd.${method}`);
      expect(read).toBeDefined();
      expect(read?.riskClass).toBe('low');
      expect(read?.mutating).toBe(false);
    }
    const remove = byId.get('oauth2oidc.cimd.deleteCIMDProfile');
    expect(remove).toBeDefined();
    expect(remove?.riskClass).toBe('high');
    expect(remove?.mutating).toBe(true);

    // bulk functions: import and delete are high, export medium
    expect(byId.get('oauth2oidc.cimd.importCIMDProfiles')?.riskClass).toBe(
      'high'
    );
    expect(byId.get('oauth2oidc.cimd.importCIMDProfile')?.riskClass).toBe(
      'high'
    );
    expect(byId.get('oauth2oidc.cimd.deleteCIMDProfiles')?.riskClass).toBe(
      'high'
    );
    expect(byId.get('oauth2oidc.cimd.exportCIMDProfiles')?.riskClass).toBe(
      'medium'
    );
    expect(byId.get('oauth2oidc.cimd.exportCIMDProfile')?.riskClass).toBe(
      'medium'
    );

    // a local scaffold, no value to an agent: not offered
    expect(byId.has('oauth2oidc.cimd.createCIMDProfileExportTemplate')).toBe(
      false
    );
  });

  test('pins the reviewed and inferred risk classes of the trusted JWT issuer module', () => {
    const capabilities = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['oauth2oidc'],
      includeUtils: false,
    });
    const issuer = capabilities.filter((capability) =>
      capability.id.startsWith('oauth2oidc.issuer.')
    );
    const byId = new Map(
      issuer.map((capability) => [capability.id, capability])
    );
    const summary = (name: string) => {
      const capability = byId.get(`oauth2oidc.issuer.${name}`);
      return capability
        ? {
            operationType: capability.operationType,
            mutating: capability.mutating,
            destructive: capability.destructive,
            riskClass: capability.riskClass,
          }
        : undefined;
    };

    // The module has 12 facade methods; the local export template scaffold is
    // excluded from the inventory.
    expect(issuer).toHaveLength(11);
    expect(
      byId.has('oauth2oidc.issuer.createOAuth2TrustedJwtIssuerExportTemplate')
    ).toBe(false);

    // Reviewed entries (CAPABILITY_META): named arguments, high risk.
    for (const name of [
      'createOAuth2TrustedJwtIssuer',
      'updateOAuth2TrustedJwtIssuer',
    ]) {
      const capability = byId.get(`oauth2oidc.issuer.${name}`);
      expect(capability?.argumentMode).toBe('named');
      expect(capability?.parameters?.map((p) => p.name)).toEqual([
        'issuerId',
        'issuerData',
      ]);
      expect(summary(name)).toMatchObject({
        mutating: true,
        riskClass: 'high',
      });
    }

    // Inferred from the method names.
    expect(summary('deleteOAuth2TrustedJwtIssuer')).toMatchObject({
      operationType: 'delete',
      mutating: true,
      destructive: true,
      riskClass: 'high',
    });
    expect(summary('deleteOAuth2TrustedJwtIssuers')).toMatchObject({
      operationType: 'delete',
      mutating: true,
      destructive: true,
      riskClass: 'high',
    });
    for (const name of [
      'importOAuth2TrustedJwtIssuer',
      'importFirstOAuth2TrustedJwtIssuer',
      'importOAuth2TrustedJwtIssuers',
    ]) {
      expect(summary(name)).toMatchObject({
        operationType: 'import',
        mutating: true,
        riskClass: 'high',
      });
    }
    for (const name of [
      'exportOAuth2TrustedJwtIssuer',
      'exportOAuth2TrustedJwtIssuers',
    ]) {
      expect(summary(name)).toMatchObject({
        operationType: 'export',
        mutating: false,
        riskClass: 'medium',
      });
    }
    for (const name of [
      'readOAuth2TrustedJwtIssuer',
      'readOAuth2TrustedJwtIssuers',
    ]) {
      expect(summary(name)).toMatchObject({
        mutating: false,
        riskClass: 'low',
      });
    }
  });

  // Trust-anchor writes: trusted JWT issuers and CIMD profiles are reviewed
  // together (decision: high, not critical). Each write says what it registers,
  // and the generic agent capabilities that can reach the same objects say so.
  test('trust-anchor writes carry the reviewed risk class and say what they write', () => {
    const capabilities = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['oauth2oidc', 'agent'],
      includeUtils: false,
    });
    const byId = new Map(capabilities.map((cap) => [cap.id, cap]));

    const issuerWrites = [
      'oauth2oidc.issuer.createOAuth2TrustedJwtIssuer',
      'oauth2oidc.issuer.updateOAuth2TrustedJwtIssuer',
      'oauth2oidc.issuer.importOAuth2TrustedJwtIssuer',
      'oauth2oidc.issuer.importFirstOAuth2TrustedJwtIssuer',
      'oauth2oidc.issuer.importOAuth2TrustedJwtIssuers',
    ];
    const cimdWrites = [
      'oauth2oidc.cimd.createCIMDProfile',
      'oauth2oidc.cimd.updateCIMDProfile',
      'oauth2oidc.cimd.importCIMDProfile',
      'oauth2oidc.cimd.importCIMDProfiles',
    ];
    for (const id of issuerWrites) {
      const capability = byId.get(id);
      expect(capability).toBeDefined();
      expect(capability?.mutating).toBe(true);
      expect(capability?.riskClass).toBe('high');
      expect(capability?.notes).toMatch(/trust[- ]anchor/);
    }
    for (const id of cimdWrites) {
      const capability = byId.get(id);
      expect(capability).toBeDefined();
      expect(capability?.mutating).toBe(true);
      expect(capability?.riskClass).toBe('high');
      expect(capability?.notes).toMatch(/without registration/);
    }

    for (const id of [
      'oauth2oidc.publisher.importSoftwarePublisher',
      'oauth2oidc.publisher.importSoftwarePublishers',
    ]) {
      const capability = byId.get(id);
      expect(capability).toBeDefined();
      expect(capability?.mutating).toBe(true);
      expect(capability?.riskClass).toBe('high');
      expect(capability?.notes).toMatch(/trust anchor/);
    }
    // a local scaffold, no value to an agent: not offered
    expect(
      byId.has('oauth2oidc.publisher.createSoftwarePublisherExportTemplate')
    ).toBe(false);

    // the generic agent capabilities that can write the same objects, and the deletes that leave them to their modules
    for (const id of [
      'agent.importAgent',
      'agent.importAgents',
      'agent.deleteAgent',
      'agent.deleteAgents',
    ]) {
      const capability = byId.get(id);
      expect(capability).toBeDefined();
      expect(capability?.riskClass).toBe('high');
      expect(capability?.notes).toMatch(/oauth2oidc\.issuer/);
      expect(capability?.notes).toMatch(/oauth2oidc\.cimd/);
      expect(capability?.notes).toMatch(/oauth2oidc\.publisher/);
    }
  });

  test('exposes explicit authn read/create/update/delete contracts', () => {
    const capabilities = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['authn'],
      includeUtils: false,
    });

    const byId = new Map(capabilities.map((cap) => [cap.id, cap]));

    const createJourney = byId.get('authn.journey.createJourney');
    expect(createJourney).toBeDefined();
    expect(createJourney?.argumentMode).toBe('named');
    expect(
      createJourney?.parameters?.map((parameter) => parameter.name)
    ).toEqual(['journeyId', 'journeyData']);

    const deleteJourney = byId.get('authn.journey.deleteJourney');
    expect(deleteJourney).toBeDefined();
    expect(deleteJourney?.argumentMode).toBe('named');
    expect(
      deleteJourney?.parameters?.map((parameter) => parameter.name)
    ).toEqual(['journeyId', 'options']);

    const createNode = byId.get('authn.node.createNode');
    expect(createNode).toBeDefined();
    expect(createNode?.argumentMode).toBe('named');
    expect(createNode?.parameters?.map((parameter) => parameter.name)).toEqual([
      'nodeType',
      'nodeData',
      'nodeTypeVersion',
    ]);

    const updateNode = byId.get('authn.node.updateNode');
    expect(updateNode).toBeDefined();
    expect(updateNode?.argumentMode).toBe('named');
    expect(updateNode?.parameters?.map((parameter) => parameter.name)).toEqual([
      'nodeId',
      'nodeType',
      'nodeData',
      'nodeTypeVersion',
    ]);

    const deleteNode = byId.get('authn.node.deleteNode');
    expect(deleteNode).toBeDefined();
    expect(deleteNode?.argumentMode).toBe('named');
    expect(deleteNode?.parameters?.map((parameter) => parameter.name)).toEqual([
      'nodeId',
      'nodeType',
      'nodeTypeVersion',
    ]);

    // the node type version is the last parameter of the three writes, optional, as text, with an example and no default of
    // its own (the library chooses the version when it is left out)
    for (const write of [createNode, updateNode, deleteNode]) {
      const version = write?.parameters?.find(
        (parameter) => parameter.name === 'nodeTypeVersion'
      );
      expect(version?.required).toBe(false);
      expect(version?.position).toBe((write?.parameters?.length ?? 0) - 1);
      expect(version?.examples).toEqual(['2.0']);
      expect(version?.description).toContain('text');
      expect(version).not.toHaveProperty('defaultValue');
      // descriptor text never names the folder of a skill
      expect(version?.description).not.toMatch(/skill/i);
    }

    const readNodeType = byId.get('authn.node.readNodeType');
    expect(readNodeType).toBeDefined();
    expect(readNodeType?.argumentMode).toBe('named');
    expect(
      readNodeType?.parameters?.map((parameter) => parameter.name)
    ).toEqual(['nodeType', 'nodeTypeVersion']);

    const readNodeSchema = byId.get('authn.node.readNodeSchema');
    expect(readNodeSchema).toBeDefined();
    const schemaVersion = readNodeSchema?.parameters?.find(
      (parameter) => parameter.name === 'nodeTypeVersion'
    );
    // the text that an agent reads is its own descriptor text, not the sentence of the facade type
    expect(schemaVersion?.required).toBe(false);
    expect(schemaVersion?.examples).toEqual(['2.0']);
    expect(schemaVersion?.description).toContain('as text');
    expect(schemaVersion?.description).not.toMatch(/skill/i);

    const readNodesByType = byId.get('authn.node.readNodesByType');
    expect(readNodesByType).toBeDefined();
    expect(readNodesByType?.argumentMode).toBe('named');
    expect(
      readNodesByType?.parameters?.map((parameter) => parameter.name)
    ).toEqual(['nodeType', 'nodeTypeVersion']);

    // the two reads keep a default of '1.0' in their descriptors in this release (the library chooses it): the next change
    // of the series removes both defaults, and this is the line that tells it to
    for (const read of [readNodeType, readNodesByType]) {
      const version = read?.parameters?.find(
        (parameter) => parameter.name === 'nodeTypeVersion'
      );
      expect(version?.defaultValue).toBe('1.0');
    }

    const readCustomNode = byId.get('authn.node.readCustomNode');
    expect(readCustomNode).toBeDefined();
    expect(readCustomNode?.argumentMode).toBe('named');
    expect(
      readCustomNode?.parameters?.map((parameter) => parameter.name)
    ).toEqual(['nodeId', 'nodeName']);

    const updateAuthenticationSettings = byId.get(
      'authn.settings.updateAuthenticationSettings'
    );
    expect(updateAuthenticationSettings).toBeDefined();
    expect(updateAuthenticationSettings?.argumentMode).toBe('named');
    expect(
      updateAuthenticationSettings?.parameters?.map(
        (parameter) => parameter.name
      )
    ).toEqual(['settings', 'globalConfig']);
  });

  test('exposes explicit idm create/read/update/delete contracts', () => {
    const capabilities = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['idm'],
      includeUtils: false,
    });

    const byId = new Map(capabilities.map((cap) => [cap.id, cap]));

    const createConfigEntity = byId.get('idm.config.createConfigEntity');
    expect(createConfigEntity).toBeDefined();
    expect(createConfigEntity?.argumentMode).toBe('named');
    expect(
      createConfigEntity?.parameters?.map((parameter) => parameter.name)
    ).toEqual(['entityId', 'entityData', 'wait']);

    const readConfigEntity = byId.get('idm.config.readConfigEntity');
    expect(readConfigEntity).toMatchObject({
      argumentMode: 'named',
      scope: 'single',
      semanticAliases: expect.arrayContaining([
        'password policy',
        'realm password policy',
      ]),
      parameters: [
        expect.objectContaining({
          name: 'entityId',
        }),
      ],
    });
    expect(readConfigEntity?.parameters?.[0].examples).toBeUndefined();

    const readConfigEntitiesByType = byId.get(
      'idm.config.readConfigEntitiesByType'
    );
    expect(readConfigEntitiesByType).toMatchObject({
      argumentMode: 'named',
      scope: 'bulk',
      semanticAliases: expect.arrayContaining([
        'all password policies',
        'password policies',
      ]),
      parameters: [
        expect.objectContaining({
          name: 'type',
        }),
        expect.objectContaining({ name: 'includeDefault', required: false }),
      ],
    });
    expect(readConfigEntitiesByType?.parameters?.[0].examples).toBeUndefined();

    const readManagedObject = byId.get('idm.managed.readManagedObject');
    expect(readManagedObject).toBeDefined();
    expect(readManagedObject?.argumentMode).toBe('named');
    expect(
      readManagedObject?.parameters?.map((parameter) => parameter.name)
    ).toEqual(['type', 'id', 'fields']);

    const updateManagedObjectsProperties = byId.get(
      'idm.managed.updateManagedObjectsProperties'
    );
    expect(updateManagedObjectsProperties).toBeDefined();
    expect(updateManagedObjectsProperties?.argumentMode).toBe('named');
    expect(
      updateManagedObjectsProperties?.parameters?.map(
        (parameter) => parameter.name
      )
    ).toEqual(['type', 'filter', 'operations', 'rev', 'pageSize']);

    const updateSystemObject = byId.get('idm.system.updateSystemObject');
    expect(updateSystemObject).toBeDefined();
    expect(updateSystemObject?.argumentMode).toBe('named');
    expect(
      updateSystemObject?.parameters?.map((parameter) => parameter.name)
    ).toEqual([
      'systemName',
      'systemObjectType',
      'systemObjectId',
      'systemObjectData',
      'failIfExists',
    ]);
  });

  test('high-risk multi-argument methods do not rely on unconstrained mixed contracts', () => {
    const violations = getHighRiskMixedContractViolations();

    // Enforce a strict no-regression gate while the broader backlog is burned down.
    // Any newly introduced unconstrained mixed contract in high-risk domains will
    // fail this test and force an explicit metadata decision.
    expect(violations).toEqual(KNOWN_CONTRACT_GAPS);
  });

  test('every special-kind capability has an explicit, reviewed CapabilityMetadata.ts entry', () => {
    // Zero-tolerance gate, unlike the mixed-contract check above: the
    // library-wide special-capability audit closed this gap for every
    // capability that existed when it ran, so the bar is "still zero", not
    // "no worse than a known backlog". A newly added method that fails the
    // create/update/delete/import/export naming convention — including one
    // using this codebase's own remove*-not-delete* convention — lands here
    // and must get a reviewed CAPABILITY_META entry (even a minimal one)
    // before this test passes again, rather than silently inheriting the
    // permissive mutating:false/riskClass:'low' default and reaching
    // agentic/standard undetected. See getUnreviewedSpecialCapabilities's
    // own doc comment for the concrete case (three removeManagedObject*
    // schema-mutation functions) that motivated this test.
    expect(getUnreviewedSpecialCapabilities()).toEqual([]);
  });

  test('the pure managed-object schema helpers are not offered as capabilities', () => {
    // A builder, an extractor or a merge is no tenant operation: its CapabilityMetadata.ts
    // entry is `excluded`. Without the entry the helper is listed as a capability that an
    // agent could call, and no other test notices.
    const ids = new Set(
      buildCapabilityInventory(frodo, { includeUtils: false }).map(
        (capability) => capability.id
      )
    );
    expect(
      ids.has('idm.managed.schema.updateManagedObjectSchemaFlatProperty')
    ).toBe(true);
    const pureHelpers = [
      'setSchemaProperty',
      'buildManagedObjectSchemaPropertyPayload',
      'extractManagedObjectSchemaPropertyFields',
      'mergeManagedObjectSchemaPropertyFields',
      'mergeManagedObjectSchemaRelationshipPropertyFields',
    ];
    expect(
      pureHelpers.filter((name) => ids.has(`idm.managed.schema.${name}`))
    ).toEqual([]);
  });

  test('journey validation is one reviewed, low-risk, non-mutating capability', () => {
    const capabilities = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['authn'],
      includeUtils: false,
    });
    const byId = new Map(
      capabilities.map((capability) => [capability.id, capability])
    );
    const validation = byId.get('authn.journey.validateJourneys');
    expect(validation).toBeDefined();
    expect(validation).toMatchObject({
      mutating: false,
      riskClass: 'low',
      objectType: 'Journey',
      argumentMode: 'named',
      supportsRealm: true,
    });
    expect(
      validation?.parameters?.map(({ name, required }) => ({ name, required }))
    ).toEqual([
      { name: 'journeyIds', required: false },
      { name: 'journeysExport', required: false },
    ]);
    expect(validation?.parameters?.[0]?.schema).toEqual({
      type: 'array',
      items: { type: 'string' },
    });
    expect(validation?.parameters?.[0]?.examples).toEqual([['Login']]);
    expect(validation?.parameters?.[1]?.schema).toEqual({
      type: 'object',
      additionalProperties: true,
    });
    expect(
      [...byId.keys()].filter(
        (id) => id.startsWith('authn.journey.validate') && id !== validation?.id
      )
    ).toEqual([]);
  });

  test('finding the references to a journey is one reviewed, low-risk, read-only search', () => {
    const capabilities = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['authn'],
      includeUtils: false,
    });
    const byId = new Map(
      capabilities.map((capability) => [capability.id, capability])
    );
    const references = byId.get('authn.journey.findJourneyReferences');
    expect(references).toBeDefined();
    expect(references).toMatchObject({
      operationType: 'search',
      objectType: 'JourneyReference',
      argumentMode: 'positional',
      mutating: false,
      riskClass: 'low',
      supportsRealm: true,
    });
    expect(
      references?.parameters?.map(({ name, required }) => ({ name, required }))
    ).toEqual([{ name: 'journeyId', required: true }]);
    // the notes carry the blind spots, so that an empty answer is not read as "unused"
    expect(references?.notes).toMatch(/never proof/);
    expect(references?.notes).toMatch(/Fails closed/);
    expect(references?.notes).toMatch(/Configuration Provider/);
    expect(references?.notes).toMatch(/authentication context/);
    expect(references?.notes).toMatch(/inside a Page Node is seen only/);
    expect(references?.notes).toMatch(/no from field/);
    // the dependency flag is explained in plain words and kept apart from what the server does
    expect(references?.notes).toMatch(/hard/);
    expect(references?.notes).toMatch(/soft/);
    expect(references?.notes).toMatch(
      /separate from what Access Management does when the journey is deleted/
    );
    // what was observed is scoped, dated and not presented as a guarantee
    expect(references?.notes).toMatch(
      /a hard holder is not necessarily one that Access Management protects/
    );
    expect(references?.notes).toMatch(/was observed to let the delete through/);
    expect(references?.notes).toMatch(/it may differ between versions/);
    expect(references?.notes).toMatch(
      /observed \(an observation, not a guarantee/
    );
    expect(references?.notes).not.toMatch(/not documented/);
    expect(references?.notes).toMatch(
      /in November 2026, on one Cloud development tenant/
    );
    expect(references?.notes).toMatch(
      /refused to delete a journey that an OAuth2 client, a SAML remote service provider or a SAML hosted service provider names \(a server error, HTTP 500, that names the type of the holder\)/
    );
    expect(references?.notes).toMatch(
      /deleted a journey that an Inner Tree Evaluator node, a Back Channel Initialize node, a policy condition \(authentication by service, transaction\) or an AI agent names/
    );
    expect(references?.notes).toMatch(/\[Empty\]/);
    // an AI agent that dangles can no longer be maintained, and the clear works only while the journey exists
    expect(references?.notes).toMatch(/could no longer be updated or deleted/);
    expect(references?.notes).toMatch(
      /cleared the agent only while the journey still existed/
    );
    expect(references?.notes).toMatch(
      /can block later maintenance of the holder/
    );
    expect(references?.notes).toMatch(
      /Not observed: the default journeys of the realm, the self-service journeys, the password grant journey of the OAuth2 provider, themes, agent groups and CIMD profiles\./
    );
    expect(references?.notes).toMatch(/not a prediction of a refusal/);
    // "an empty array is never proof" is said once
    expect(
      (references?.notes?.match(/never proof|not proof/g) ?? []).length
    ).toBe(1);
    // a hard holder is not equated with a refusal, and the message of the server is not quoted
    expect(references?.notes).not.toMatch(/in use and cannot be deleted/);
    expect(references?.notes).not.toMatch(/hard (means|is when) .{0,40}refus/i);
    expect(references?.notes).toMatch(/inherited true/);
    // it is a reviewed entry, not an inferred default
    expect(getUnreviewedSpecialCapabilities()).toEqual([]);
  });

  test.each([
    {
      id: 'idm.connector.findConnectorReferences',
      objectType: 'ConnectorReference',
      parameter: 'connectorId',
      sources: [
        /mappings/,
        /applications of every realm/,
        /schedules/,
        /login configuration/,
        /the key compared ignoring case; one result per module name and field/,
      ],
      sourceValues: [
        /\(mapping, application, schedule, authentication-module\)/,
      ],
      requests: /about seven requests on Cloud with two realms/,
      dependency: /hard for all four/,
      notSeen: [
        /connector names inside script text/,
        /route patterns of the access configuration/,
        /link tables/,
        /running reconciliations/,
        /governance applications/,
        /an entry of the sync configuration that has no name/,
      ],
    },
    {
      id: 'idm.connector.findConnectorServerReferences',
      objectType: 'ConnectorServerReference',
      parameter: 'serverName',
      sources: [/server clusters/, /connector definitions/],
      sourceValues: [/\(server-cluster, connector\)/],
      requests: /two requests, however many servers are asked for/,
      dependency: /soft for a server cluster/,
      notSeen: [
        /the connector server process itself/,
        /OAuth2 client that a platform keeps/,
        /remoteConnectorServers, remoteConnectorServersGroups\) are not read/,
        /script text/,
      ],
    },
    {
      id: 'idm.mapping.findMappingReferences',
      objectType: 'MappingReference',
      parameter: 'mappingName',
      sources: [
        /the other mappings/,
        /a links that equals the name, or a syncAfter that lists it/,
        /the schedules \(invokeContext\.mapping\)/,
        /applications of every realm \(mappingNames/,
        /a classic deployment is sent no request for them/,
      ],
      sourceValues: [/\(mapping, schedule, application\)/],
      requests: /about six requests on Cloud with two realms/,
      dependency:
        /hard for a schedule, an application and a links.*soft for a syncAfter/,
      notSeen: [
        /scripts and endpoints that name a mapping/,
        /link tables/,
        /running or past reconciliations/,
        /the order of the entries of the sync configuration \(it is not read as a syncAfter\)/,
        /an entry of the sync configuration that has no name/,
      ],
    },
  ])(
    'finding the references to $objectType is one reviewed, low-risk, read-only search',
    ({
      id,
      objectType,
      parameter,
      sources,
      sourceValues,
      requests,
      dependency,
      notSeen,
    }) => {
      const capabilities = buildCapabilityInventory(frodo, {
        includeTopLevelDomains: ['idm'],
        includeUtils: false,
      });
      const references = capabilities.find(
        (capability) => capability.id === id
      );
      expect(references).toBeDefined();
      expect(references).toMatchObject({
        operationType: 'search',
        objectType,
        argumentMode: 'positional',
        mutating: false,
        destructive: false,
        riskClass: 'low',
        supportsRealm: false,
      });
      // one id or a list of ids is one parameter: the type says so in words, the
      // description says what each form answers
      expect(references?.parameters).toEqual([
        expect.objectContaining({
          name: parameter,
          type: 'string | string[]',
          required: true,
          position: 0,
          description: expect.stringMatching(/does not have to exist/),
        }),
      ]);
      expect(references?.parameters?.[0].description).toMatch(
        /One (id|name) answers an array of references; a list answers an object with references and unreadable/
      );
      expect(references?.parameters?.[0].schema).toBeUndefined();
      // the notes name the sources, the flag of each, what is not seen and the rules
      for (const pattern of [...sources, ...sourceValues, ...notSeen]) {
        expect(references?.notes).toMatch(pattern);
      }
      expect(references?.notes).toMatch(requests);
      expect(references?.notes).toMatch(dependency);
      expect(references?.notes).toMatch(/never proof/);
      expect(references?.notes).toMatch(/Fails closed/);
      expect(references?.notes).toMatch(/returns no partial list/);
      expect(references?.notes).toMatch(/is none, not a failure/);
      expect(references?.notes).toMatch(/Read-only\.$/);
      // the list form names what it could not read, and the notes say to read it
      expect(references?.notes).toMatch(
        /unreadable \(the sources that could not be read, empty when every source was read\)/
      );
      expect(references?.notes).toMatch(
        /read unreadable before relying on an empty list/
      );
      // the flag is not equated with what the platform does, and nothing is claimed about it
      expect(references?.notes).toMatch(
        /not what the platform does when the (connector|server|mapping) is deleted, which this tool does not say/
      );
      expect(references?.notes).not.toMatch(/observed/);
      // "an empty array is never proof" is said once
      expect(
        (references?.notes?.match(/never proof|not proof/g) ?? []).length
      ).toBe(1);
      // the notes name no command line option, command or environment variable of the CLI
      expect(references?.notes).not.toMatch(/--|FRODO_|\bfrodo\b/);
      // it is a reviewed entry, not an inferred default
      expect(getUnreviewedSpecialCapabilities()).toEqual([]);
    }
  );

  test('the reference lookups of the connector and mapping families have one Help.ts entry per form, and the first is the one id form', () => {
    for (const [method, single, list] of [
      ['findConnectorReferences', 'connectorId', 'connectorIds'],
      ['findConnectorServerReferences', 'serverName', 'serverNames'],
      ['findMappingReferences', 'mappingName', 'mappingNames'],
    ]) {
      const docs = getHelpMetadataByMethod(method);
      expect(docs.map((doc) => doc.params.map((param) => param.name))).toEqual([
        [single],
        [list],
      ]);
      expect(docs.map((doc) => doc.params[0].type)).toEqual([
        'string',
        'string[]',
      ]);
      for (const doc of docs) {
        expect(doc.description).toMatch(/never proof/);
        // the library does not know the caller's plan, and an object does not keep the order of its keys
        expect(doc.description).not.toMatch(/\bplan\b/);
        expect(doc.description).not.toMatch(
          /in the order the (ids|names) were given/
        );
        expect(doc.description).not.toMatch(/--|FRODO_|\bfrodo\b/);
      }
      // the one id form fails closed, the list form names what it could not read
      expect(docs[0].description).toMatch(/Fails closed/);
      // a caller that holds either form is told what to do: the facade has no union signature
      expect(docs[0].description).toMatch(
        /A caller that holds a value that is either one (id|name) or a list calls the form that fits it \(`Array\.isArray` tells which\).*the facade has no single signature for the union\./
      );
      expect(docs[1].description).toMatch(
        /does not fail when a source cannot be read.*`unreadable`/
      );
    }
  });

  test('never advertises an empty parameter contract when Help.ts reports required params', () => {
    // Regression guard for the script.getLibraryScriptNames bug class: a
    // capability must never end up with an empty/undefined parameter list
    // when the build-time Help.ts catalog (generated from the real TS
    // signature) shows the underlying method has required parameters. Since
    // CAPABILITY_META overrides can only annotate or exclude auto-derived
    // parameters (never replace the list wholesale — see
    // applyParameterOverlay in CapabilityRegistry.ts), this now applies
    // unconditionally: there's no override shape left that could mask a
    // baseline-derivation bug by supplying its own non-empty list.
    const capabilities = buildCapabilityInventory(frodo, {
      includeUtils: false,
    });
    const violations: string[] = [];
    for (const capability of capabilities) {
      const helpDocs = getHelpMetadataByMethod(capability.methodName);
      const requiresParams =
        helpDocs.length > 0 &&
        helpDocs[0].params.some((param) => param.required);
      if (requiresParams && (capability.parameters ?? []).length === 0) {
        violations.push(capability.id);
      }
    }
    expect(violations).toEqual([]);
  });

  test('parameterOverrides/excludeParameters keys always name a currently-derived parameter', () => {
    // Drift guard for the precedence fix in applyParameterOverlay: a
    // CAPABILITY_META entry's parameterOverrides/excludeParameters keys are
    // matched against the auto-derived parameter list by name (see
    // applyParameterOverlay), so a key that no longer matches — because the
    // real method's parameter was renamed or removed — doesn't error, it
    // just silently stops applying. This walks every entry and fails if any
    // key doesn't name a parameter Help.ts currently reports for that
    // method, turning that silent drift into a CI failure instead of a
    // stale/incomplete tool description nobody notices.
    const violations: string[] = [];
    for (const [id, meta] of Object.entries(CAPABILITY_META)) {
      const keys = [
        ...Object.keys(meta.parameterOverrides ?? {}),
        ...(meta.excludeParameters ?? []),
      ];
      if (keys.length === 0) continue;
      const methodName = id.split('.').pop() as string;
      const helpDocs = getHelpMetadataByMethod(methodName);
      const derivedNames = new Set(
        helpDocs.length > 0 ? helpDocs[0].params.map((param) => param.name) : []
      );
      for (const key of keys) {
        if (!derivedNames.has(key)) {
          violations.push(
            `${id}: '${key}' is not a currently-derived parameter`
          );
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test('summarizes known mixed-contract gaps by domain and operation', () => {
    const violations = getHighRiskMixedContractViolations();
    const summary = summarizeContractGapsByDomain(violations) as Record<
      string,
      {
        total: number;
        byOperation: Record<string, number>;
        ids: string[];
      }
    >;

    // Verify summary structure for known gaps
    expect(summary.authn).toBeUndefined();
    expect(summary.oauth2oidc).toBeUndefined();

    // idm.managed.queryRelatedManagedObjects was the sole idm gap; it now
    // gets a real parameter contract from the Help.ts-derived fallback (see
    // deriveParametersFromHelp in CapabilityRegistry.ts), so idm has none.
    expect(summary.idm).toBeUndefined();
  });

  test('named-argument-mode descriptor parameter positions match the bound method signature', () => {
    // Regression test: idm.managed.createManagedObject once declared
    // parameters in order [type, id, moData], but the bound method's real
    // signature is (type, moData, id = undefined). toInvocationArgs trusts
    // the descriptor's declared `position`s to build a positional call, so
    // that mismatch silently sent id's value where moData was expected (and
    // vice versa) on every dispatch — no error, just a corrupted request.
    // This walks every generic, named-argument-mode descriptor and confirms
    // its declared parameter names, in position order, match the actual
    // bound method's parameter names, in declaration order.
    const capabilities = buildCapabilityInventory(frodo, {
      includeUtils: false,
    });
    const mismatches: string[] = [];

    for (const capability of capabilities) {
      if (
        capability.kind !== 'generic' ||
        capability.argumentMode !== 'named'
      ) {
        continue;
      }
      const parameters = capability.parameters ?? [];
      if (parameters.length === 0) {
        continue;
      }

      let node: unknown = frodo;
      for (const segment of capability.modulePath) {
        if (!node || (typeof node !== 'object' && typeof node !== 'function')) {
          node = undefined;
          break;
        }
        node = (node as Record<string, unknown>)[segment];
      }
      const method =
        node && (typeof node === 'object' || typeof node === 'function')
          ? (node as Record<string, unknown>)[capability.methodName]
          : undefined;
      if (typeof method !== 'function') {
        continue;
      }

      const rawActualNames = extractParameterNames(
        method as (...args: unknown[]) => unknown
      );
      // Trailing callbacks (a resultCallback, a leftOutCallback) are JS
      // function references, not something an MCP JSON namedArgs payload can
      // ever carry — every bulk export/delete-style method across the ops
      // layer has a resultCallback, the trusted JWT issuer writes have a
      // leftOutCallback (frodo-lib#1107), and omitting them from the
      // descriptor is correct, not a gap.
      const actualNames = [...rawActualNames];
      while (
        actualNames.length > 0 &&
        ['resultCallback', 'leftOutCallback'].includes(
          actualNames[actualNames.length - 1]
        )
      ) {
        actualNames.pop();
      }
      const declaredNames = parameters
        .slice()
        .sort(
          (left, right) =>
            (left.position ?? Number.MAX_SAFE_INTEGER) -
            (right.position ?? Number.MAX_SAFE_INTEGER)
        )
        .map((parameter) => parameter.name);

      if (actualNames.length !== parameters.length) {
        // A single destructured-object parameter has no positional slots to
        // misalign with — not a bug, nothing more to check.
        if (actualNames.length === 1) {
          continue;
        }
        if (BYPASSES_GENERIC_DISPATCH.has(capability.id)) {
          continue;
        }
        // A declared parameter count that doesn't match the bound method's
        // real arity means some namedArgs the descriptor documents as usable
        // are silently dropped (extra declared params) or some real
        // parameters aren't exposed to callers at all (missing declared
        // params) — a real, if less dangerous, sibling of the position-order
        // bug above.
        mismatches.push(
          `${capability.id}: descriptor declares ${parameters.length} parameter(s) [${declaredNames.join(', ')}] but bound method expects ${actualNames.length} [${actualNames.join(', ')}]`
        );
        continue;
      }

      const aliases = ACCEPTED_PARAMETER_NAME_ALIASES[capability.id];
      const misalignedIndex = declaredNames.findIndex(
        (declaredName, index) =>
          declaredName !== actualNames[index] &&
          aliases?.[declaredName] !== actualNames[index]
      );
      if (misalignedIndex !== -1) {
        mismatches.push(
          `${capability.id}: descriptor declares [${declaredNames.join(', ')}] but bound method expects [${actualNames.join(', ')}]`
        );
      }
    }

    expect(mismatches).toEqual([]);
  });
});

describe('capability metadata pass-through', () => {
  test('agent.createAIAgent surfaces partial-failure guidance via notes', () => {
    const capabilities = buildCapabilityInventory(frodo, {
      includeTopLevelDomains: ['agent'],
      includeUtils: false,
    });
    const descriptor = capabilities.find(
      (capability) => capability.id === 'agent.createAIAgent'
    );
    expect(descriptor?.notes).toMatch(/_provisioningStatus/);
  });

  test('an irreversible: true override surfaces on the built descriptor', () => {
    expect(CAPABILITY_META['idm.config.removeSubConfigEntity']).toBeDefined();
    const original = CAPABILITY_META['idm.config.removeSubConfigEntity'];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (CAPABILITY_META as any)['idm.config.removeSubConfigEntity'] = {
      ...original,
      irreversible: true,
    };
    try {
      const capabilities = buildCapabilityInventory(frodo, {
        includeTopLevelDomains: ['idm'],
        includeUtils: false,
      });
      const descriptor = capabilities.find(
        (capability) => capability.id === 'idm.config.removeSubConfigEntity'
      );
      expect(descriptor?.irreversible).toBe(true);
    } finally {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (CAPABILITY_META as any)['idm.config.removeSubConfigEntity'] = original;
    }
  });
});

describe('the notes about ESV placeholders in script text', () => {
  /** the four capabilities that write the text of an AM script or of a custom node script */
  const WRITERS = [
    'authn.node.updateCustomNode',
    'script.createScript',
    'script.updateScript',
    'script.updateScriptSource',
  ];
  /**
   * what an agent has to learn from the note: the form, that it must exist, that a comment counts, how to read an ESV, and that
   * the ESV must exist in that form too, which the check does not look at
   */
  const NOTE =
    /&\{esv\.<name>\}.* ESV that does not exist, not even in a comment.*systemEnv\.getProperty\("esv\.my\.name"\).*the ESV must exist in that form too, and that form is not checked here\./s;

  const notesOf = () =>
    new Map(
      buildCapabilityInventory(frodo, { includeUtils: false }).map(
        (capability) => [capability.id, capability.notes ?? '']
      )
    );

  test('1: each capability that writes script text carries the note', () => {
    const notes = notesOf();
    for (const id of WRITERS) {
      expect(notes.has(id)).toBe(true);
      expect(notes.get(id)).toMatch(NOTE);
    }
  });

  test('2: the note keeps its place in the notes that were there: the first sentence of each is unchanged', () => {
    const notes = notesOf();
    expect(notes.get('authn.node.updateCustomNode')).toMatch(
      /^Update a custom node with namedArgs \{ nodeId, nodeData \}\.\n/
    );
    expect(notes.get('script.createScript')).toMatch(
      /^Create a script by id\. Prefer namedArgs/
    );
    expect(notes.get('script.updateScript')).toMatch(
      /^Update \(or upsert\) a script by id\./
    );
    expect(notes.get('script.updateScriptSource')).toMatch(
      /^Updates only a script's source code/
    );
  });

  test('3: the note holds neither of the words variable and secret, which the search matches in the notes', () => {
    const notes = notesOf();
    for (const id of WRITERS) {
      const sentence = notes.get(id)?.match(/Script text must not contain.*$/s);
      expect(sentence).not.toBeNull();
      expect(sentence?.[0]).not.toMatch(/variable|secret/i);
    }
  });

  // --- the search ranks by the notes too (weight 6), so a note must not move the results of the questions it is not about ---

  /** the ids that `frodo_find_capabilities` ranks first for a question, for the capabilities of the library */
  async function topCapabilities(query: string, limit = 3): Promise<string[]> {
    const inventory = buildCapabilityInventory(frodo, { includeUtils: false });
    const runtime = createToolRuntime(
      buildToolManifest(inventory),
      inventory,
      { login: { getTokens: async () => undefined } } as never,
      {
        resolveFrodoForRequest: () =>
          ({ login: { getTokens: async () => undefined } }) as never,
      }
    );
    const result = await runtime.executeTool({
      toolName: 'frodo_find_capabilities',
      arguments: { query, limit },
      context: { auth: { mode: 'state-config', config: {} } },
    });
    return (
      result.data as { capabilities: { capabilityId: string }[] }
    ).capabilities.map((capability) => capability.capabilityId);
  }

  /** the first three results of each question, as they were before the notes were added */
  const PINNED: Record<string, string[]> = {
    'list esv variables': [
      'cloud.variable.readVariables',
      'cloud.variable.readVariable',
      'cloud.variable.resolveVariable',
    ],
    'create secret': [
      'cloud.secret.createSecret',
      'cloud.secret.createVersionOfSecret',
      'secretStore.createSecretStoreMapping',
    ],
    'update script': [
      'cloud.secret.updateSecretDescription',
      'cloud.variable.updateVariableDescription',
      'script.updateScript',
    ],
  };

  test.each(Object.entries(PINNED))(
    '4: the first three results for "%s" are the ones that they were before the notes',
    async (query, expected) => {
      expect(await topCapabilities(query)).toEqual(expected);
    }
  );

  test('5: control: a note that holds the words of a question moves a script capability into its first three results, so the test above can fail', async () => {
    const id = 'script.updateScriptSource';
    const original = CAPABILITY_META[id].notes;
    CAPABILITY_META[id].notes =
      'list esv variables variable esv list read create secret update script';
    try {
      const stuffed = await topCapabilities('list esv variables');
      expect(stuffed).toContain(id);
      expect(stuffed).not.toEqual(PINNED['list esv variables']);
    } finally {
      CAPABILITY_META[id].notes = original;
    }
    expect(await topCapabilities('list esv variables')).toEqual(
      PINNED['list esv variables']
    );
  });
});
