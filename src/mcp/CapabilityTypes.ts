/**
 * Defines the canonical type contracts used by the MCP capability layer.
 *
 * @remarks
 * This module is intentionally declarative. It provides the shared vocabulary for
 * capability discovery, policy filtering, and runtime registration so each layer
 * can evolve independently without breaking shape compatibility.
 */

import { OperationType } from '../shared/OperationType';

/**
 * Normalized operation kinds inferred from Frodo methods or explicitly supplied by
 * metadata in future registry manifests.
 *
 * @remarks
 * A type alias of the core library's deployment-agnostic `OperationType`
 * (`shared/OperationType.ts`), not an independent definition — the MCP
 * capability layer may depend on core library vocabulary, but core library
 * code must never depend on `mcp/`, so the canonical union lives there.
 */
export type McpCapabilityOperationType = OperationType;

/**
 * Risk classification used by policy presets and launch-time exposure controls.
 */
export type McpCapabilityRiskClass = 'low' | 'medium' | 'high' | 'critical';

/**
 * High-level classification of whether a capability maps to the generic MCP tool
 * surface or must be exposed as a domain-specific operation.
 */
export type McpCapabilityKind = 'generic' | 'special';

/**
 * Caller-privilege tier a capability is safe to expose to.
 *
 * @remarks
 * Deliberately not named "audience" — that term already has a specific,
 * unrelated meaning in OAuth2/OIDC (a token's `aud` claim, matched against a
 * resource server's own identifier). This is Frodo's own concept: today's
 * `admin-account` and `service-account` auth modes are already full-trust
 * identities, so `'full-trust'` is the universal default every capability
 * gets unless explicitly narrowed. `'delegated'` marks a capability safe for
 * a non-admin caller resolved via a real interactive (browser) login — see
 * `ops/CallerTrustTierOps.ts`'s `determineCallerTrustTier()`. `'both'`
 * covers capabilities safe for either.
 */
export type McpCapabilityTrustTier = 'full-trust' | 'delegated' | 'both';

/**
 * Deployment families that can be used to constrain capability exposure.
 */
export type McpDeploymentType = 'cloud' | 'classic' | 'forgeops' | 'any';

/**
 * MCP tool behavior hints that clients and models may use during tool selection.
 */
export type McpToolAnnotations = {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
};

/**
 * Argument-shape contract surfaced to MCP callers for a capability.
 */
export type McpCapabilityArgumentMode =
  'none' | 'positional' | 'named' | 'mixed';

/**
 * Lightweight JSON-schema-style contract for a structured MCP parameter value.
 *
 * @remarks
 * This intentionally supports only the subset needed for agent guidance and
 * runtime validation.
 */
export type McpCapabilityParameterSchema = {
  type?: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array';
  description?: string;
  enum?: unknown[];
  properties?: Record<string, McpCapabilityParameterSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: McpCapabilityParameterSchema;
};

/**
 * Parameter definition for a capability exposed through discovery metadata.
 */
export type McpCapabilityParameter = {
  name: string;
  type: string;
  required?: boolean;
  position?: number;
  description?: string;
  /** Optional MCP-side default applied when the caller omits this parameter. */
  defaultValue?: unknown;
  /** Optional schema contract for structured or enum-like parameter values. */
  schema?: McpCapabilityParameterSchema;
  /** Optional example values surfaced in discovery and validation errors. */
  examples?: unknown[];
};

/**
 * Per-parameter annotation overlay applied on top of an auto-derived
 * parameter (see {@link OperationCapabilityMeta.parameterOverrides}).
 *
 * @remarks
 * Deliberately excludes `name` and `position`: which parameters exist, in
 * which order, always comes from the auto-derived signature (Help.ts,
 * falling back to name-based inference) so it can't silently drift from the
 * real bound method. `type` and `required` may be set here too, but only
 * for refinements the type system can't express on its own (e.g. narrowing
 * a `number` to a JSON-Schema `integer`, or documenting an MCP-dispatch-
 * layer default that makes an otherwise-required parameter effectively
 * optional at the call site) — not as a general-purpose escape hatch.
 */
export type McpCapabilityParameterOverlay = Partial<
  Pick<
    McpCapabilityParameter,
    'type' | 'required' | 'description' | 'defaultValue' | 'schema' | 'examples'
  >
>;

/**
 * Optional selector that disambiguates multiple capabilities sharing the same
 * generic `(operationType, domain, objectType)` tuple.
 */
export type McpCapabilityScope = 'single' | 'bulk';

/**
 * Canonical capability descriptor produced by inventory/registry builders.
 */
export type McpCapabilityDescriptor = {
  id: string;
  methodName: string;
  modulePath: string[];
  domain: string;
  objectType: string;
  operationType: McpCapabilityOperationType;
  /** Optional MCP-facing argument contract for this capability. */
  argumentMode?: McpCapabilityArgumentMode;
  /** Optional ordered/named parameter metadata for this capability. */
  parameters?: McpCapabilityParameter[];
  /** Optional selector value used to disambiguate generic capabilities. */
  scope?: McpCapabilityScope;
  /** Whether the generic tool supports realm override for this capability. */
  supportsRealm?: boolean;
  /** Whether the generic tool supports paging hints for this capability. */
  supportsPaging?: boolean;
  /** Whether the generic tool supports includeTotal for this capability. */
  supportsIncludeTotal?: boolean;
  kind: McpCapabilityKind;
  riskClass: McpCapabilityRiskClass;
  mutating: boolean;
  destructive: boolean;
  /**
   * Whether this capability has no platform-native undo once it completes.
   * Set from {@link OperationCapabilityMeta.irreversible} when declared;
   * absent otherwise (not inferred, unlike {@link destructive}/{@link riskClass} —
   * there's no reliable naming-convention signal for irreversibility).
   */
  irreversible?: boolean;
  /** Deployment families where this capability is functional. Defaults to `['any']`. */
  deploymentTypes: McpDeploymentType[];
  /**
   * Deployment families where this capability is the preferred/optimal choice.
   * Set from {@link OperationCapabilityMeta.preferredDeploymentTypes} when available;
   * absent when no explicit preference has been declared.
   */
  preferredDeploymentTypes?: McpDeploymentType[];
  /**
   * Identity surface this capability operates on.
   * Set from {@link OperationCapabilityMeta.identitySurface} when available.
   */
  identitySurface?: McpIdentitySurface;
  /**
   * Glob-style object type patterns this capability applies to.
   * Set from {@link OperationCapabilityMeta.objectTypePatterns} when available.
   */
  objectTypePatterns?: string[];
  /** Optional human-readable note surfaced in discovery and validation output. */
  notes?: string;
  /** Curated natural-language phrases used to retrieve this capability. */
  semanticAliases?: string[];
  /**
   * One sentence that says how to narrow a result of this capability that is large for inline agent use. Set from
   * {@link OperationCapabilityMeta.largeResultHint} when declared; absent otherwise.
   */
  largeResultHint?: string;
  /**
   * The call makes a secret that the caller asks for, so its result is not masked and it takes no `<frodo:masked>` in
   * its arguments. Set from {@link OperationCapabilityMeta.unmaskedResult} when declared; absent otherwise.
   */
  unmaskedResult?: boolean;
  /**
   * The result of the call is a secret as a whole, so that every text and number in it is masked unless the server shows
   * secrets. Set from {@link OperationCapabilityMeta.secretResult} when declared; absent otherwise.
   */
  secretResult?: boolean;
  /**
   * A credential beyond the standard AM/IDM bearer token this capability
   * requires. When set, the runtime verifies it's present on the dispatching
   * Frodo instance's state before invoking the descriptor, and fails fast with
   * an actionable error instead of letting the underlying API call 401.
   * Set from {@link OperationCapabilityMeta.requiredCredential} when available.
   */
  requiredCredential?: McpRequiredCredential;
  requiredScopes: string[];
  /**
   * Caller-privilege tier this capability is safe to expose to. Defaults to
   * `'full-trust'` (see {@link McpCapabilityTrustTier}) — a conservative
   * allow-list posture where every capability requires the maintainer to
   * deliberately opt in a narrower tier, mirroring how {@link deploymentTypes}
   * always resolves to at least `['any']` rather than being left unset.
   * Set from {@link OperationCapabilityMeta.trustTier} when declared.
   */
  trustTier: McpCapabilityTrustTier;
  annotations: McpToolAnnotations;
};

/**
 * Controls for capability inventory generation.
 */
export type McpCapabilityInventoryOptions = {
  includeTopLevelDomains?: string[];
  excludeTopLevelDomains?: string[];
  includeUtils?: boolean;
};

/**
 * Policy model used to include or exclude capabilities before registration.
 */
export type McpCapabilityPolicy = {
  name: string;
  allowOperationTypes?: McpCapabilityOperationType[];
  denyOperationTypes?: McpCapabilityOperationType[];
  allowRiskClasses?: McpCapabilityRiskClass[];
  denyRiskClasses?: McpCapabilityRiskClass[];
  /** Statically pre-filters capabilities by {@link McpCapabilityTrustTier} at manifest-build time — see `ToolRuntime.ts`'s `assertTrustTierAllowed` for the complementary per-request dynamic check. */
  allowTrustTiers?: McpCapabilityTrustTier[];
  denyTrustTiers?: McpCapabilityTrustTier[];
  allowDomains?: string[];
  denyDomains?: string[];
  /** Optional allow-list of capability module/id path prefixes. */
  allowCapabilityPathPrefixes?: string[];
  /** Optional deny-list of capability module/id path prefixes. */
  denyCapabilityPathPrefixes?: string[];
  includeSpecial?: boolean;
};

/**
 * Built-in policy preset names recognized by the baseline MCP capability layer.
 */
export type McpCapabilityPolicyPresetName =
  'read-only' | 'agentic' | 'standard' | 'admin';

/**
 * Identifies the identity data surface a capability operates on.
 *
 * @remarks
 * - `managed` — IDM managed objects accessed via `openidm/managed/` (cloud + forgeops only)
 * - `am-user` — AM realm users accessed via the AM REST API (classic only)
 * - `connector-system` — Objects in an ICF connector system via `openidm/system/` (cloud + forgeops only)
 * - `unknown` — Surface not classified
 */
export type McpIdentitySurface =
  'managed' | 'am-user' | 'connector-system' | 'unknown';

/**
 * Identifies a credential a capability needs beyond the standard AM/IDM bearer
 * token, which the MCP runtime should verify is present before dispatching.
 *
 * @remarks
 * - `logApi` — a Log API key/secret (`state.getLogApiKey()`/`getLogApiSecret()`),
 *   used by the Identity Cloud debug/audit log endpoints, which authenticate
 *   with `X-API-Key`/`X-API-Secret` rather than the AM session bearer token.
 */
export type McpRequiredCredential = 'logApi';

/**
 * Explicit capability metadata entry stored in the static {@link CAPABILITY_META} map.
 *
 * @remarks
 * Entries in the static map are keyed by a capability ID (exact dot-path match, e.g.
 * `"idm.managed.countManagedObjects"`) or by a module prefix (e.g. `"idm.managed"`) that
 * covers all capabilities whose IDs start with that prefix. Exact matches take priority
 * over prefix matches. All fields are optional — only overrides need to be specified; the
 * registry falls back to inferred defaults for absent fields.
 */
export type OperationCapabilityMeta = {
  /**
   * Explicit complete list of deployment types where this capability is functional.
   * When set, overrides the default `['any']` inferred by the registry.
   */
  deploymentTypes?: McpDeploymentType[];

  /**
   * Subset of `deploymentTypes` indicating the deployment(s) where this capability
   * is the optimal/recommended choice for the given object surface. Used by
   * `frodo_discover` to produce routing hints for agents.
   */
  preferredDeploymentTypes?: McpDeploymentType[];

  /**
   * The identity data surface this capability operates on.
   * Enables discovery tools to recommend the right domain for a given object type.
   */
  identitySurface?: McpIdentitySurface;

  /**
   * A credential beyond the standard AM/IDM bearer token this capability
   * requires. See {@link McpRequiredCredential}.
   */
  requiredCredential?: McpRequiredCredential;

  /**
   * Glob-style object type patterns this capability applies to.
   * Used by discovery to map object names (e.g. `alpha_user`) to the preferred domain.
   * Examples: `['*_user', '*_organization', '*_application']`
   */
  objectTypePatterns?: string[];

  /** Optional human-readable note surfaced in discovery tool output. */
  notes?: string;

  /** Curated natural-language phrases used for capability retrieval. */
  semanticAliases?: string[];

  /**
   * One sentence that says how to narrow a result of this capability that is large for inline agent use. When the result of a
   * call of the capability is large (`metadata.result.isLarge`), the runtime writes this sentence into
   * `metadata.result.warning` in place of its generic text; a capability without it keeps the generic text.
   *
   * @remarks
   * The generic text names things that most capabilities do not have, so a hint is written for a capability that returns a
   * large result of one object (an export, a read of one entity), or a page that the platform pages and the runtime does not
   * cut, and for which a narrower read or a smaller page exists. Write it as one sentence that stands alone, because it is
   * shown without the rest of the descriptor:
   *
   * - A name in backticks is a capability id, or a parameter of this capability, or a parameter of the capability named
   *   before it in the sentence. The test of the inventory reads the sentence that way and fails for any other name. Put a
   *   value or the key of an option in double quotes, never in backticks.
   * - It never tells the caller to set an option to the value that the call has without it: the call of an export without
   *   `options` passes the default of its descriptor or of the facade, and a hint that asks for that value repeats the large
   *   call. The test of the inventory lists every option key and value that a hint puts in double quotes, and compares it with
   *   those defaults.
   * - A capability that the sentence names is offered by every policy that offers this one, so that the caller can follow it.
   * - It names no option or command of a command line, and no tool of the MCP server.
   *
   * Set it on the exact id of the capability, never on a module prefix: it would reach every capability under the prefix.
   */
  largeResultHint?: string;

  /**
   * The call makes a secret that the caller asks for (a new API key, a token, a private key), which the platform does not
   * give again: its result is not masked, and it takes no `<frodo:masked>` in its arguments. Set it on the exact id of the
   * capability, never on a module prefix.
   */
  unmaskedResult?: boolean;

  /**
   * The result of the call is a secret as a whole (a secret value, a decrypted value, the tokens of a login), whatever its
   * members are called: every text and number in it is masked unless the server shows secrets. Set it on the exact id of the
   * capability, never on a module prefix.
   */
  secretResult?: boolean;

  /** Explicit MCP-facing argument mode override for the capability. */
  argumentMode?: McpCapabilityArgumentMode;

  /**
   * Per-parameter annotation overlay, keyed by the parameter's auto-derived
   * name (from Help.ts, falling back to name-based inference). Only fields
   * present in {@link McpCapabilityParameterOverlay} may be set — the
   * auto-derived parameter list (which parameters exist, their order) is
   * always the baseline, so an entry here can annotate a real parameter but
   * can never fabricate one, silently reorder one, or hide a signature
   * change. Use {@link excludeParameters} to hide a parameter entirely.
   */
  parameterOverrides?: Record<string, McpCapabilityParameterOverlay>;

  /**
   * Names of auto-derived parameters to exclude from this capability's
   * advertised parameter contract. A trailing `resultCallback` (a JS function
   * reference an MCP JSON payload can never carry) is excluded without an
   * entry here: the registry drops it and the tool runtime passes a
   * collecting callback in its place (see ResultCollector.ts).
   */
  excludeParameters?: string[];

  /** Optional selector value used to distinguish single vs bulk semantics, etc. */
  scope?: McpCapabilityScope;

  /** Whether the capability supports MCP realm override controls. */
  supportsRealm?: boolean;

  /** Whether the capability supports MCP paging controls. */
  supportsPaging?: boolean;

  /** Whether the capability supports MCP includeTotal hints. */
  supportsIncludeTotal?: boolean;

  /**
   * Explicit operation-type override for capabilities whose method name doesn't
   * follow the CRUD naming convention `inferOperationType` relies on (e.g. `fetch`,
   * `tail`). When set, this wins over naming-convention inference and also drives
   * the derived `kind` (`'special'` iff `operationType === 'special'`).
   */
  operationType?: McpCapabilityOperationType;

  /**
   * Explicit object-type override for capabilities whose method name doesn't carry
   * an inferable object-type suffix (e.g. `fetch` → `LogEvent`). When set, this wins
   * over naming-convention inference.
   */
  objectType?: string;

  /**
   * Explicit mutating override. Naming-convention inference only recognizes
   * `create`/`update`/`delete`/`import` as mutating, so any capability that writes
   * state under a different verb (including one classified `operationType: 'special'`)
   * needs this set explicitly rather than relying on the permissive `false` default.
   */
  mutating?: boolean;

  /**
   * Explicit destructive-hint override, analogous to {@link mutating}.
   */
  destructive?: boolean;

  /**
   * Marks a capability as having no platform-native undo once it completes —
   * distinct from {@link riskClass}, which describes blast radius. An
   * operation can be `riskClass: 'critical'` without being irreversible (a
   * schema-property delete can be restored from a prior export) or
   * irreversible without being otherwise unusual (an IDM feature install is
   * a single, deliberate, low-frequency action, not "high blast radius" in
   * the everyday sense, but Ping's own docs state that uninstalling
   * requires contacting support and rolling back the tenant). Pure
   * discoverability metadata — surfaced on the descriptor for callers and
   * policy designers to see (like {@link destructive}), not itself wired
   * into policy-tier filtering, since capabilities marked irreversible so
   * far are already `riskClass: 'critical'` and therefore already excluded
   * from every non-admin preset by the existing risk-class filter.
   */
  irreversible?: boolean;

  /**
   * Explicit risk-class override. Naming-convention inference only escalates risk
   * for `delete`/`import`/`export`/`create`/`update` and secret-ish keyword matches,
   * so non-CRUD capabilities that warrant elevated caution need this set explicitly.
   */
  riskClass?: McpCapabilityRiskClass;

  /**
   * Explicit caller-privilege-tier override. See {@link McpCapabilityTrustTier}.
   * The registry defaults every capability to `'full-trust'` when absent —
   * this is the enforceable replacement for an "Admin-only" free-text note
   * in {@link notes} (keep the prose too; it explains *why*, this field says
   * *what's enforced*).
   */
  trustTier?: McpCapabilityTrustTier;

  /**
   * When `true`, this capability is dropped from the inventory entirely instead of
   * becoming a descriptor. Intended for methods that make no tenant/API call (pure
   * local helpers) and therefore aren't remote operations at all.
   */
  excluded?: boolean;
};
