/**
 * Converts a flat capability inventory into the reduced MCP tool surface.
 *
 * @remarks
 * The manifest layer is the bridge between the registry (one descriptor per
 * Frodo method) and the MCP runtime (one registered tool per unique operation
 * category). Generic CRUDS-style tools accept `domain` and `objectType`
 * parameters so the full breadth of the library is reachable via a small,
 * stable set of tool names.
 *
 * A built-in discovery tool is always present in every manifest, enabling
 * agents to introspect the available operation space without requiring
 * out-of-band documentation.
 *
 * Typical usage:
 * ```typescript
 * const inventory = buildCapabilityInventory(frodo);
 * const filtered  = applyCapabilityPolicy(inventory, MCP_POLICY_PRESETS['standard']);
 * const manifest  = buildToolManifest(filtered);
 * ```
 */

import {
  McpCapabilityArgumentMode,
  McpCapabilityDescriptor,
  McpCapabilityOperationType,
  McpCapabilityParameter,
  McpCapabilityRiskClass,
  McpDeploymentType,
  McpIdentitySurface,
  McpToolAnnotations,
} from './CapabilityTypes';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * Ascending order used to compare risk classes numerically.
 * A higher index means higher risk.
 */
const RISK_ORDER: McpCapabilityRiskClass[] = [
  'low',
  'medium',
  'high',
  'critical',
];

/** Fixed tool name for the built-in introspection/discovery tool. */
const DISCOVERY_TOOL_NAME = 'frodo_discover' as const;
const FIND_CAPABILITIES_TOOL_NAME = 'frodo_find_capabilities' as const;
const DESCRIBE_CAPABILITY_TOOL_NAME = 'frodo_describe_capability' as const;
const DISPATCH_READ_ONLY_TOOL_NAME = 'frodo_dispatch_read_only' as const;
const DISPATCH_TOOL_NAME = 'frodo_dispatch' as const;

/**
 * What a capability is. The find tool and the describe tool carry it word for word, so that an agent that has never seen the
 * catalog can tell a capability of the library from the capabilities that client and server exchange when they connect.
 */
const CAPABILITY_DEFINITION =
  'A capability is one operation of the Frodo library, named by a dotted capabilityId such as authn.journey.readJourney; it is not one of the protocol capabilities that client and server exchange when they connect.';

/**
 * What every list or search description says about a result that was cut.
 */
const COMPLETENESS_SENTENCE =
  'A list or search result says whether it is complete (truncated, returned, total): when truncated is true, read on with pageOffset or pageToken or use a count capability, and do not conclude that something is missing from one page.';

/**
 * Human-readable descriptions keyed by operation type.
 * Used when registering generic tools with an MCP runtime.
 */
const GENERIC_TOOL_DESCRIPTIONS: Record<McpCapabilityOperationType, string> = {
  create:
    'Create a new domain object of the specified type in a Ping AM/IDM domain. Use frodo_discover for the exact parameter contract when available.',
  count:
    'Count domain objects of a given type in a Ping AM/IDM domain. Use this for exact totals instead of inferring totals from paginated list/search responses. Use frodo_discover for operation-specific guidance.',
  read: 'Read a single domain object by identifier or name from a Ping AM/IDM domain. Use frodo_discover for the exact parameter contract and preferred named arguments.',
  update:
    'Update an existing domain object in a Ping AM/IDM domain. Use frodo_discover for the exact parameter contract when available.',
  delete:
    'Delete a domain object by identifier or name from a Ping AM/IDM domain. Use frodo_discover for the exact parameter contract when available.',
  list: `List domain objects of a given type in a Ping AM/IDM domain. ${COMPLETENESS_SENTENCE} Provide explicit realm scoping where supported and use frodo_discover for details.`,
  search: `Search for domain objects matching a query in a Ping AM/IDM domain. ${COMPLETENESS_SENTENCE} Not every domain/objectType supports search — call frodo_discover first and inspect explicit operation support details.`,
  export:
    'Export domain objects of the specified type to a portable configuration bundle. Use frodo_discover for scope, payload-shape, and parameter guidance.',
  import:
    'Import domain objects of the specified type from a portable configuration bundle. Use frodo_discover for the exact parameter contract when available.',
  special:
    'Execute a domain-specific operation that does not map to standard CRUDS semantics.',
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * One `(domain, objectType)` combination supported by a generic tool.
 * Each entry corresponds to exactly one backing capability descriptor.
 */
export type McpObjectTypeEntry = {
  /** Domain key the object type lives in, e.g. `'authn'`. */
  domain: string;
  /** Singular PascalCase object type label, e.g. `'Journey'`. */
  objectType: string;
  /** Id of the source {@link McpCapabilityDescriptor} that backs this entry. */
  descriptorId: string;
  /** Backing Frodo method name. */
  methodName: string;
  /** Dot-path source id of the backing descriptor. */
  sourcePath: string;
  /** MCP-facing argument mode for this entry. */
  argumentMode?: McpCapabilityArgumentMode;
  /** Optional parameter metadata for discovery and validation. */
  parameters?: McpCapabilityParameter[];
  /** Optional scope selector used to distinguish single vs bulk semantics. */
  scope?: string;
  /** Whether realm override is supported for this entry. */
  supportsRealm?: boolean;
  /** Whether paging hints are supported for this entry. */
  supportsPaging?: boolean;
  /** Whether includeTotal hints are supported for this entry. */
  supportsIncludeTotal?: boolean;
  /** Optional human-readable notes for agents. */
  notes?: string;
  /** Deployment families where this operation is functional. */
  deploymentTypes: McpDeploymentType[];
  /** Deployment families where this operation is preferred. */
  preferredDeploymentTypes?: McpDeploymentType[];
  /** Identity data surface used by this operation. */
  identitySurface?: McpIdentitySurface;
  /** Managed-object type patterns associated with this operation. */
  objectTypePatterns?: string[];
  /** Risk class of the backing descriptor. */
  riskClass: McpCapabilityRiskClass;
  /** MCP annotations from the backing descriptor. */
  annotations: McpToolAnnotations;
};

/**
 * Rich discovery detail for one concrete `(domain, objectType, operation)` path.
 */
export type McpDiscoveryOperationDetail = {
  toolName: string;
  operationType: McpCapabilityOperationType;
  domain: string;
  objectType: string;
  descriptorId: string;
  methodName: string;
  sourcePath: string;
  argumentMode?: McpCapabilityArgumentMode;
  parameters?: McpCapabilityParameter[];
  scope?: string;
  supportsRealm?: boolean;
  supportsPaging?: boolean;
  supportsIncludeTotal?: boolean;
  deploymentTypes: McpDeploymentType[];
  preferredDeploymentTypes?: McpDeploymentType[];
  identitySurface?: McpIdentitySurface;
  objectTypePatterns?: string[];
  notes?: string;
};

/**
 * Explicit per-object operation support matrix for agent planning.
 * This allows clients to see both supported and unsupported generic
 * operations (for example, that `authn.Journey` can be read/listed/exported
 * but is not searchable).
 */
export type McpDiscoveryObjectTypeSupport = {
  domain: string;
  objectType: string;
  supportedOperations: McpCapabilityOperationType[];
  unsupportedOperations: McpCapabilityOperationType[];
};

/**
 * A single generic CRUDS-style tool in the manifest, parameterized by
 * `domain` and `objectType`. Many source descriptors collapse into one tool.
 */
export type McpGenericTool = {
  /** Stable MCP tool name, e.g. `'frodo_read'`. */
  toolName: string;
  /** Operation type this tool executes. */
  operationType: McpCapabilityOperationType;
  /** Description suitable for MCP tool registration and model guidance. */
  description: string;
  /**
   * Conservative union of MCP annotations across all backed capabilities.
   * - `readOnlyHint`: `true` only when every backed capability is read-only.
   * - `destructiveHint`: `true` if any backed capability is destructive.
   * - `idempotentHint`: `true` only when every backed capability is idempotent.
   * - `openWorldHint`: always `false`.
   */
  annotations: McpToolAnnotations;
  /** Highest risk class present across all backed capabilities. */
  riskClass: McpCapabilityRiskClass;
  /** All `(domain, objectType)` pairs reachable through this tool. */
  supportedObjectTypes: McpObjectTypeEntry[];
};

/**
 * Entry for the built-in introspection tool.
 * Agents can invoke this to learn what object types and operations are
 * available without requiring external documentation.
 */
export type McpDiscoveryEntry = {
  /** Fixed tool name — always `'frodo_discover'`. */
  toolName: typeof DISCOVERY_TOOL_NAME;
  /** Description for MCP tool registration. */
  description: string;
  /** Deployment type resolved for this request, when available. */
  activeDeploymentType?: McpDeploymentType;
  /** Sanitized active MCP target, when supplied by the transport. */
  activeTarget?: McpDiscoveryTarget;
  /** Number of tenant managed-object types available to semantic discovery. */
  managedObjectTypeCount?: number;
  /** Whether tenant managed-object type hydration completed successfully. */
  managedObjectHydrationStatus?: McpManagedObjectHydrationStatus;
  /** Number of tenant config entity IDs available to semantic discovery. */
  configEntityIdCount?: number;
  /** Whether tenant config entity hydration completed successfully. */
  configEntityHydrationStatus?: McpCatalogHydrationStatus;
  /** Sorted list of all domain keys present in the manifest. */
  domains: string[];
  /**
   * Mapping from domain key to the sorted list of object type labels that
   * are reachable within that domain through generic tools.
   */
  objectTypesByDomain: Record<string, string[]>;
  /**
   * Mapping from operation type to sorted `"domain.ObjectType"` strings,
   * listing every `(domain, objectType)` pair that supports that operation.
   */
  operationsByType: Partial<Record<McpCapabilityOperationType, string[]>>;
  /**
   * Rich per-operation details for agent planning, including argument contracts
   * and scope selectors for ambiguous generic operations.
   */
  operationDetailsByType: Partial<
    Record<McpCapabilityOperationType, McpDiscoveryOperationDetail[]>
  >;
  /**
   * Explicit support matrix per `(domain, objectType)` showing which generic
   * operations are supported vs unsupported under the current policy.
   */
  objectTypeOperationSupport?: McpDiscoveryObjectTypeSupport[];
};

export type McpDiscoveryTarget = {
  host?: string;
  profile?: string;
};

export type McpDiscoveryContext = {
  managedObjectTypes?: readonly string[];
  managedObjectHydrationStatus?: McpManagedObjectHydrationStatus;
  configEntityIds?: readonly string[];
  configEntityHydrationStatus?: McpCatalogHydrationStatus;
  activeTarget?: McpDiscoveryTarget;
};

export type McpCatalogHydrationStatus =
  'available' | 'not-applicable' | 'failed' | 'timed-out';

export type McpManagedObjectHydrationStatus = McpCatalogHydrationStatus;

/**
 * The complete reduced tool surface derived from a policy-filtered capability
 * inventory.
 */
export type McpToolManifest = {
  /** Canonical hybrid tools exposed to agents. */
  canonicalTools?: McpCanonicalTool[];
  /** Generic CRUDS tools parameterized by domain and objectType. */
  genericTools: McpGenericTool[];
  /** Built-in introspection tool entry describing the available operation space. */
  discoveryTool: McpDiscoveryEntry;
  /** Number of capability descriptors that back this manifest. */
  backingDescriptorCount: number;
  /** Total exposed tool count: `canonicalTools.length + 1`. */
  totalToolCount: number;
};

export type McpCanonicalTool = {
  /** Stable MCP tool name. */
  toolName:
    | typeof FIND_CAPABILITIES_TOOL_NAME
    | typeof DESCRIBE_CAPABILITY_TOOL_NAME
    | typeof DISPATCH_READ_ONLY_TOOL_NAME
    | typeof DISPATCH_TOOL_NAME;
  /** Description suitable for MCP registration and model guidance. */
  description: string;
  /** MCP annotations for tool behavior guidance. */
  annotations: McpToolAnnotations;
};

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Builds a reduced MCP tool manifest from a policy-filtered capability
 * inventory.
 *
 * @remarks
 * The caller is responsible for applying policy **before** calling this
 * function. Use {@link applyCapabilityPolicy} from `CapabilityPolicy` to
 * filter the inventory first.
 *
 * Generic capabilities (`kind === 'generic'`) are collapsed by
 * `operationType`, each producing one {@link McpGenericTool} with an
 * enumerated `supportedObjectTypes` list. A single
 * {@link McpDiscoveryEntry} is always appended and counted in `totalToolCount`.
 *
 * @param capabilities Policy-filtered capability descriptors.
 * @returns Fully populated tool manifest ready for MCP runtime registration.
 */
export function buildToolManifest(
  capabilities: McpCapabilityDescriptor[],
  discoveryContext: McpDiscoveryContext = {}
): McpToolManifest {
  const generic = capabilities.filter((c) => c.kind === 'generic');

  const canonicalTools = buildCanonicalTools();
  const genericTools = buildGenericTools(generic);
  const discoveryTool = buildDiscoveryEntry(genericTools);
  if (discoveryContext.activeTarget) {
    discoveryTool.activeTarget = { ...discoveryContext.activeTarget };
  }
  if (discoveryContext.managedObjectTypes) {
    discoveryTool.managedObjectTypeCount =
      discoveryContext.managedObjectTypes.length;
  }
  if (discoveryContext.managedObjectHydrationStatus) {
    discoveryTool.managedObjectHydrationStatus =
      discoveryContext.managedObjectHydrationStatus;
  }
  if (discoveryContext.configEntityIds) {
    discoveryTool.configEntityIdCount = discoveryContext.configEntityIds.length;
  }
  if (discoveryContext.configEntityHydrationStatus) {
    discoveryTool.configEntityHydrationStatus =
      discoveryContext.configEntityHydrationStatus;
  }

  // Keep domains comprehensive for discovery even when a domain is represented
  // only by special capabilities.
  const allDomains = [...new Set(capabilities.map((c) => c.domain))].sort();
  discoveryTool.domains = [
    ...new Set([...discoveryTool.domains, ...allDomains]),
  ].sort();

  return {
    canonicalTools,
    genericTools,
    discoveryTool,
    backingDescriptorCount: capabilities.length,
    totalToolCount: canonicalTools.length + 1,
  };
}

function buildCanonicalTools(): McpCanonicalTool[] {
  return [
    {
      toolName: FIND_CAPABILITIES_TOOL_NAME,
      description: `Search available capabilities under the active target and profile. ${CAPABILITY_DEFINITION} A unique deterministic read-only recommendation executes automatically by default and is returned as execution.data; answer from that result without further discovery, unless the answer has executionTruncated: true, in which case read on as its nextAction says. Set executeRecommended=false only for diagnostics.`,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      toolName: DESCRIBE_CAPABILITY_TOOL_NAME,
      description: `Describe one capability by capabilityId: argument mode, parameters, scope hints and deployment constraints. ${CAPABILITY_DEFINITION}`,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    {
      toolName: DISPATCH_READ_ONLY_TOOL_NAME,
      description:
        'Execute a read-only capability (count/read/list/search). Prefer the exact tool name and arguments returned as recommendedDispatch by frodo_find_capabilities. A list or search result states whether it is complete in the fields truncated, returned and total that come before data. When truncated is true, data holds only the first returned of total items: do not count it, and do not conclude that an item does not exist. Read on with pageOffset (from nextPageOffset) and optionally pageSize, or pageToken (from nextPageToken); use a count capability for an exact total. If the result has partial: true, some items failed: data holds the rest and itemResults.failures says why.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    {
      toolName: DISPATCH_TOOL_NAME,
      description:
        'Execute a mutating capability (create/update/delete/import/export/special) by capabilityId or by operation/domain/objectType selector. If the result has partial: true, some items failed: data holds the rest and itemResults.failures says why.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

/**
 * Collapses generic descriptors into one {@link McpGenericTool} per unique
 * operation type.
 *
 * @param descriptors Generic capability descriptors (`kind === 'generic'`).
 * @returns One tool per unique operation type, sorted alphabetically by name.
 */
function buildGenericTools(
  descriptors: McpCapabilityDescriptor[]
): McpGenericTool[] {
  const byOp = new Map<McpCapabilityOperationType, McpCapabilityDescriptor[]>();
  for (const d of descriptors) {
    const group = byOp.get(d.operationType) ?? [];
    group.push(d);
    byOp.set(d.operationType, group);
  }

  const tools: McpGenericTool[] = [];
  for (const [opType, group] of byOp) {
    const supportedObjectTypes: McpObjectTypeEntry[] = group.map((d) => ({
      domain: d.domain,
      objectType: d.objectType,
      descriptorId: d.id,
      methodName: d.methodName,
      sourcePath: d.id,
      argumentMode: d.argumentMode,
      ...(d.parameters !== undefined && { parameters: d.parameters }),
      ...(d.scope !== undefined && { scope: d.scope }),
      supportsRealm: d.supportsRealm,
      supportsPaging: d.supportsPaging,
      supportsIncludeTotal: d.supportsIncludeTotal,
      deploymentTypes: d.deploymentTypes,
      ...(d.preferredDeploymentTypes !== undefined && {
        preferredDeploymentTypes: d.preferredDeploymentTypes,
      }),
      ...(d.identitySurface !== undefined && {
        identitySurface: d.identitySurface,
      }),
      ...(d.objectTypePatterns !== undefined && {
        objectTypePatterns: d.objectTypePatterns,
      }),
      ...(d.notes !== undefined && { notes: d.notes }),
      riskClass: d.riskClass,
      annotations: d.annotations,
    }));

    tools.push({
      toolName: `frodo_${opType}`,
      operationType: opType,
      description: GENERIC_TOOL_DESCRIPTIONS[opType],
      annotations: mergeAnnotations(group.map((d) => d.annotations)),
      riskClass: mergeRiskClass(group.map((d) => d.riskClass)),
      supportedObjectTypes,
    });
  }

  return tools.sort((a, b) => a.toolName.localeCompare(b.toolName));
}

/**
 * Builds the discovery tool entry that enumerates the full operation space of
 * the manifest.
 *
 * @param genericTools Populated generic tools from {@link buildGenericTools}.
 * @returns A fully populated {@link McpDiscoveryEntry}.
 */
function buildDiscoveryEntry(
  genericTools: McpGenericTool[]
): McpDiscoveryEntry {
  const domainSet = new Set<string>();
  const objectTypesByDomain: Record<string, Set<string>> = {};
  const operationsByType: Partial<
    Record<McpCapabilityOperationType, string[]>
  > = {};
  const operationDetailsByType: Partial<
    Record<McpCapabilityOperationType, McpDiscoveryOperationDetail[]>
  > = {};
  const supportedOperationsByObjectType = new Map<
    string,
    {
      domain: string;
      objectType: string;
      supportedOperations: Set<McpCapabilityOperationType>;
    }
  >();

  for (const tool of genericTools) {
    operationsByType[tool.operationType] ??= [];
    operationDetailsByType[tool.operationType] ??= [];
    for (const entry of tool.supportedObjectTypes) {
      domainSet.add(entry.domain);
      const typeSet = (objectTypesByDomain[entry.domain] ??= new Set<string>());
      typeSet.add(entry.objectType);
      operationsByType[tool.operationType]!.push(
        `${entry.domain}.${entry.objectType}`
      );
      const objectTypeKey = `${entry.domain}::${entry.objectType}`;
      const operationSupport = supportedOperationsByObjectType.get(
        objectTypeKey
      ) ?? {
        domain: entry.domain,
        objectType: entry.objectType,
        supportedOperations: new Set<McpCapabilityOperationType>(),
      };
      operationSupport.supportedOperations.add(tool.operationType);
      supportedOperationsByObjectType.set(objectTypeKey, operationSupport);
      operationDetailsByType[tool.operationType]!.push({
        toolName: tool.toolName,
        operationType: tool.operationType,
        domain: entry.domain,
        objectType: entry.objectType,
        descriptorId: entry.descriptorId,
        methodName: entry.methodName,
        sourcePath: entry.sourcePath,
        argumentMode: entry.argumentMode,
        ...(entry.parameters !== undefined && { parameters: entry.parameters }),
        ...(entry.scope !== undefined && { scope: entry.scope }),
        supportsRealm: entry.supportsRealm,
        supportsPaging: entry.supportsPaging,
        supportsIncludeTotal: entry.supportsIncludeTotal,
        deploymentTypes: entry.deploymentTypes,
        ...(entry.preferredDeploymentTypes !== undefined && {
          preferredDeploymentTypes: entry.preferredDeploymentTypes,
        }),
        ...(entry.identitySurface !== undefined && {
          identitySurface: entry.identitySurface,
        }),
        ...(entry.objectTypePatterns !== undefined && {
          objectTypePatterns: entry.objectTypePatterns,
        }),
        ...(entry.notes !== undefined && { notes: entry.notes }),
      });
    }
  }

  // Convert sets to sorted arrays.
  const domains = [...domainSet].sort();
  const objectTypesByDomainResult: Record<string, string[]> = {};
  for (const [domain, typeSet] of Object.entries(objectTypesByDomain)) {
    objectTypesByDomainResult[domain] = [...typeSet].sort();
  }
  for (const key of Object.keys(
    operationsByType
  ) as McpCapabilityOperationType[]) {
    operationsByType[key] = operationsByType[key]!.sort();
    operationDetailsByType[key] = operationDetailsByType[key]!.sort((a, b) =>
      a.descriptorId.localeCompare(b.descriptorId)
    );
  }

  const allGenericOperationTypes = genericTools
    .map((tool) => tool.operationType)
    .filter(
      (operationType, index, list) => list.indexOf(operationType) === index
    )
    .sort();
  const objectTypeOperationSupport = [
    ...supportedOperationsByObjectType.values(),
  ]
    .map((entry) => {
      const supportedOperations = [...entry.supportedOperations].sort();
      const unsupportedOperations = allGenericOperationTypes.filter(
        (operationType) => !entry.supportedOperations.has(operationType)
      );
      return {
        domain: entry.domain,
        objectType: entry.objectType,
        supportedOperations,
        unsupportedOperations,
      };
    })
    .sort(
      (left, right) =>
        left.domain.localeCompare(right.domain) ||
        left.objectType.localeCompare(right.objectType)
    );

  return {
    toolName: DISCOVERY_TOOL_NAME,
    description:
      'Inspect the active Ping AM/IDM target and available semantic object ' +
      'families. The default summary is a lightweight bootstrap; use ' +
      'frodo_find_capabilities for task-specific discovery or request catalog detail ' +
      'only for legacy diagnostics.',
    domains,
    objectTypesByDomain: objectTypesByDomainResult,
    operationsByType,
    operationDetailsByType,
    objectTypeOperationSupport,
  };
}

/**
 * Merges multiple annotation sets into the most conservative union.
 *
 * @remarks
 * Conservative merge rules:
 * - `readOnlyHint`: `true` only if **every** entry is read-only.
 * - `destructiveHint`: `true` if **any** entry is destructive.
 * - `idempotentHint`: `true` only if **every** entry is idempotent.
 * - `openWorldHint`: always `false`.
 *
 * @param annotations Array of annotation sets to merge.
 * @returns Merged annotation set, or safe defaults for an empty array.
 */
function mergeAnnotations(
  annotations: McpToolAnnotations[]
): McpToolAnnotations {
  if (annotations.length === 0) {
    return {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    };
  }
  return {
    readOnlyHint: annotations.every((a) => a.readOnlyHint),
    destructiveHint: annotations.some((a) => a.destructiveHint),
    idempotentHint: annotations.every((a) => a.idempotentHint),
    openWorldHint: false,
  };
}

/**
 * Returns the highest risk class from an array of risk classes.
 *
 * @param classes Array of risk classes to compare.
 * @returns The highest individual risk class, or `'low'` for an empty array.
 */
function mergeRiskClass(
  classes: McpCapabilityRiskClass[]
): McpCapabilityRiskClass {
  let max: McpCapabilityRiskClass = 'low';
  for (const c of classes) {
    if (RISK_ORDER.indexOf(c) > RISK_ORDER.indexOf(max)) {
      max = c;
    }
  }
  return max;
}
