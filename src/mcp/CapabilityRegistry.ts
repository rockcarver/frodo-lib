/**
 * Builds MCP capability inventory records from a Frodo instance.
 *
 * @remarks
 * This module is a transitional registry helper. It provides deterministic
 * discovery and normalization so downstream MCP runtime code can consume a stable
 * descriptor shape while the library evolves toward richer metadata-driven
 * manifests.
 */

import type { Frodo } from '../lib/FrodoLib';
import { getHelpMetadataByMethod } from '../utils/HelpUtils';
import { SECRET_METHOD_NAME } from '../utils/secrets/SecretNames';
import { resolveCapabilityMeta } from './CapabilityMetadata';
import {
  McpCapabilityArgumentMode,
  McpCapabilityDescriptor,
  McpCapabilityInventoryOptions,
  McpCapabilityKind,
  McpCapabilityOperationType,
  McpCapabilityParameter,
  McpCapabilityRiskClass,
  McpToolAnnotations,
  OperationCapabilityMeta,
} from './CapabilityTypes';

/**
 * Top-level domain keys excluded from the capability inventory by default.
 *
 * @remarks
 * `cache` (TokenCacheOps) manages the local on-disk, machine-wide token
 * cache used to bootstrap CLI sessions — a shared file keyed by
 * host/realm/subject, not scoped to any one process. Its `read*`/`save*`
 * methods expose or let a caller inject live session/bearer-token
 * credential material, and `flush` unconditionally wipes every cached
 * token for every host/realm on the machine. None of this is tenant data
 * an agentic client should ever need, and frodo-lib has no visibility into
 * whether the embedding CLI session even has token caching enabled (see
 * `State.getUseTokenCache`) — `TokenCacheOps.ts` itself performs full file
 * I/O unconditionally regardless of that flag. Excluded unconditionally,
 * the same way `state` is, rather than gated dynamically.
 *
 * `factory` (ApiFactoryOps) generates raw, pre-authenticated Axios API
 * client instances (AM/IDM/log/governance/env/release) with a
 * caller-controlled `requestOverride`. It's an instance-factory helper in
 * the same category as {@link DEFAULT_INSTANCE_HELPERS} — not a managed-
 * object operation — and its return value (a function) doesn't survive
 * JSON serialization today, so calling it via MCP is currently just
 * broken rather than a live arbitrary-request proxy. Excluding it removes
 * both the dead capability and the latent risk of it becoming a real one
 * if the runtime's serialization ever changes.
 */
const DEFAULT_EXCLUDED_TOP_LEVEL_DOMAINS = new Set<string>([
  'state',
  'cache',
  'factory',
]);

/**
 * Frodo instance factory helpers that should never appear as MCP tools.
 * These produce new Frodo instances rather than operating on managed objects.
 */
const DEFAULT_INSTANCE_HELPERS = new Set<string>([
  'createInstance',
  'createInstanceWithAdminAccount',
  'createInstanceWithServiceAccount',
  'createInstanceWithAmsterAccount',
  'createInstanceWithBrowserLogin',
  'createInstanceWithAccessToken',
  'createRemoteProxyView',
]);

/**
 * Produces a normalized capability inventory by walking the provided Frodo
 * instance and inferring operation metadata from method signatures and names.
 *
 * @param frodo Frodo instance to inspect.
 * @param options Optional inventory filters.
 * @returns Sorted capability descriptors ready for policy filtering.
 */
export function buildCapabilityInventory(
  frodo: Frodo,
  options: McpCapabilityInventoryOptions = {}
): McpCapabilityDescriptor[] {
  const includeTopLevelDomains =
    options.includeTopLevelDomains && options.includeTopLevelDomains.length
      ? new Set(options.includeTopLevelDomains)
      : undefined;
  const excludeTopLevelDomains = new Set<string>([
    ...DEFAULT_EXCLUDED_TOP_LEVEL_DOMAINS,
    ...(options.excludeTopLevelDomains || []),
  ]);
  if (options.includeUtils === false) {
    excludeTopLevelDomains.add('utils');
  }

  const descriptors: McpCapabilityDescriptor[] = [];
  const visited = new WeakSet<object>();

  /**
   * Recursively walks a node of the Frodo object graph, collecting descriptors
   * for every function encountered. Cycles are broken via a WeakSet.
   *
   * @param node Current node being inspected.
   * @param path Dot-separated path segments from the Frodo root to this node.
   */
  const walk = (node: unknown, path: string[]): void => {
    if (!node || (typeof node !== 'object' && typeof node !== 'function')) {
      return;
    }

    if (typeof node === 'object') {
      if (visited.has(node)) {
        return;
      }
      visited.add(node);
    }

    for (const key of Object.keys(node)) {
      const value = (node as Record<string, unknown>)[key];
      const nextPath = [...path, key];
      if (
        !shouldTraverse(
          nextPath,
          includeTopLevelDomains,
          excludeTopLevelDomains
        )
      ) {
        continue;
      }
      if (typeof value === 'function') {
        if (shouldIncludeMethod(nextPath)) {
          descriptors.push(buildDescriptor(nextPath));
        }
        continue;
      }
      if (value && typeof value === 'object') {
        walk(value, nextPath);
      }
    }
  };

  walk(frodo, []);
  return dedupeDescriptors(descriptors).sort((a, b) =>
    a.id.localeCompare(b.id)
  );
}

/**
 * Determines whether a given path node should be visited during the walk.
 *
 * @remarks
 * Only the first path segment (the top-level domain) is evaluated. Deeper
 * segments are always traversed once the domain passes this gate.
 *
 * @param path Current path being evaluated.
 * @param includeTopLevelDomains Allowlist of top-level domain keys, or
 *   `undefined` to allow all domains not explicitly excluded.
 * @param excludeTopLevelDomains Blocklist of top-level domain keys.
 * @returns `true` if the path should be traversed; `false` to skip it.
 */
function shouldTraverse(
  path: string[],
  includeTopLevelDomains: Set<string> | undefined,
  excludeTopLevelDomains: Set<string>
): boolean {
  if (!path.length) {
    return true;
  }
  const topLevel = path[0];
  if (includeTopLevelDomains && !includeTopLevelDomains.has(topLevel)) {
    return false;
  }
  if (excludeTopLevelDomains.has(topLevel)) {
    return false;
  }
  return true;
}

/**
 * Returns `false` for low-level Frodo instance factory helpers that should
 * never be surfaced as MCP tools.
 *
 * @param path Full path from the Frodo root to the method, where the last
 *   segment is the method name.
 * @returns `true` if the method should be included in the inventory.
 */
function shouldIncludeMethod(path: string[]): boolean {
  const methodName = path[path.length - 1];
  if (DEFAULT_INSTANCE_HELPERS.has(methodName)) {
    return false;
  }
  if (resolveCapabilityMeta(path.join('.'))?.excluded) {
    return false;
  }
  return true;
}

/**
 * The name of the parameter through which a bulk function of the facade
 * reports its items one by one.
 */
export const RESULT_CALLBACK_PARAMETER = 'resultCallback';

/**
 * Callbacks that an MCP JSON payload cannot carry: the runtime or the registry
 * supplies them, and they are not "left out of the arguments" in the sense of
 * {@link findExcludedParameters}.
 */
const CALLBACK_PARAMETERS: readonly string[] = [
  RESULT_CALLBACK_PARAMETER,
  'leftOutCallback',
];

/**
 * Finds the parameters of a facade method that its capability leaves out of
 * its arguments on purpose (`excludeParameters` of the capability metadata),
 * with the position that the signature gives them.
 *
 * @remarks
 * The trailing callbacks are not among them: they are supplied by the runtime.
 * A parameter in this list is documented in the TSDoc of the method and is not
 * an argument of the capability, so no route may supply it.
 *
 * @param capabilityId Full dot-path id of the capability.
 * @param methodName Bare method name to look up.
 * @returns The excluded parameters in signature order, or an empty list.
 */
export function findExcludedParameters(
  capabilityId: string,
  methodName: string
): McpCapabilityParameter[] {
  const excluded = (
    resolveCapabilityMeta(capabilityId)?.excludeParameters ?? []
  ).filter((name) => !CALLBACK_PARAMETERS.includes(name));
  if (excluded.length === 0) {
    return [];
  }
  return (deriveParametersFromHelp(methodName) ?? []).filter((parameter) =>
    excluded.includes(parameter.name)
  );
}

/**
 * Says which excluded positions a positional call supplies.
 *
 * @remarks
 * An excluded position after the last offered parameter is supplied by any
 * array that reaches it, `null` and `undefined` included: such a value is one
 * more value than the capability offers. An excluded position in front of an
 * offered parameter is a placeholder that the caller has to write to reach the
 * parameter behind it, so only a value that is neither `null` nor `undefined`
 * supplies it.
 *
 * @param positionalArgs Positional arguments of the call.
 * @param excludedPositions Positions of the parameters that the capability leaves out.
 * @param lastOfferedPosition Position of the last parameter that the capability offers, `-1` for none.
 * @returns The excluded positions that the call supplies, in ascending order.
 */
export function findSuppliedExcludedPositions(
  positionalArgs: unknown[],
  excludedPositions: number[],
  lastOfferedPosition: number
): number[] {
  return excludedPositions
    .filter(
      (position) =>
        position < positionalArgs.length &&
        (position > lastOfferedPosition ||
          (positionalArgs[position] !== null &&
            positionalArgs[position] !== undefined))
    )
    .sort((left, right) => left - right);
}

/**
 * Finds where a facade method takes its result callback.
 *
 * @remarks
 * Derived from the parameter list of the generated Help.ts catalog, which is
 * parsed from the signature of the facade method, so a new function with a
 * result callback is found without an entry in `CAPABILITY_META`. The tool
 * runtime passes its collecting callback at this position (see
 * ResultCollector.ts).
 *
 * @param methodName Bare method name to look up.
 * @returns The zero-based position of the `resultCallback` parameter, or
 *   `undefined` when the method has none.
 */
export function findResultCallbackPosition(
  methodName: string
): number | undefined {
  const position = deriveParametersFromHelp(methodName)?.findIndex(
    (parameter) => parameter.name === RESULT_CALLBACK_PARAMETER
  );
  return position === undefined || position < 0 ? undefined : position;
}

/**
 * Applies a capability's `excludeParameters`/`parameterOverrides` metadata
 * on top of its auto-derived parameter list.
 *
 * @remarks
 * The auto-derived list (from Help.ts, falling back to name-based
 * inference) is always the baseline for which parameters exist, their
 * order, and their `required`ness — a hand-authored `CAPABILITY_META` entry
 * can only annotate a real, currently-derived parameter (by name) or
 * exclude one; it can never fabricate a parameter that isn't in the
 * baseline, since `parameterOverrides` keys that don't match a baseline
 * parameter name are silently inert here (see the
 * `describe capability parameter overlays` test suite for the drift check
 * that turns a stale/renamed key into a failure instead).
 *
 * @param baseline Auto-derived parameters for this capability, or
 *   `undefined` if neither Help.ts nor name-based inference produced any.
 * @param meta Resolved capability metadata, if any.
 * @returns The overlaid parameter list, or `undefined` if there's nothing
 *   to report (mirrors the baseline's own undefined-when-empty contract).
 */
function applyParameterOverlay(
  baseline: McpCapabilityParameter[] | undefined,
  meta: OperationCapabilityMeta | undefined
): McpCapabilityParameter[] | undefined {
  if (!baseline) {
    return undefined;
  }
  const excluded = new Set(meta?.excludeParameters ?? []);
  // A trailing result callback is never offered, whatever the metadata says:
  // an MCP JSON payload cannot carry a function, and the runtime passes its
  // own collecting callback in its place (see ResultCollector.ts).
  const last = baseline[baseline.length - 1];
  if (last?.name === RESULT_CALLBACK_PARAMETER) {
    excluded.add(last.name);
  }
  const overrides = meta?.parameterOverrides;
  const overlaid = baseline
    .filter((parameter) => !excluded.has(parameter.name))
    .map((parameter) => {
      const overlay = overrides?.[parameter.name];
      return overlay ? { ...parameter, ...overlay } : parameter;
    });
  return overlaid.length > 0 ? overlaid : undefined;
}

/**
 * Builds a fully populated {@link McpCapabilityDescriptor} for the method at
 * the given path by running all inference helpers.
 *
 * @param path Full dot-path from the Frodo root to the method, where the last
 *   segment is the method name.
 * @returns A complete capability descriptor ready for policy filtering.
 */
function buildDescriptor(path: string[]): McpCapabilityDescriptor {
  const methodName = path[path.length - 1];
  const modulePath = path.slice(0, -1);
  const domain = modulePath[0] || 'root';
  const sourcePath = [...modulePath, methodName].join('.');
  const meta = resolveCapabilityMeta(sourcePath);

  const operationType = meta?.operationType ?? inferOperationType(methodName);
  const objectType =
    meta?.objectType ?? inferObjectType(methodName, modulePath, operationType);
  const kind: McpCapabilityKind =
    operationType === 'special' ? 'special' : 'generic';
  const riskClass =
    meta?.riskClass ?? inferRiskClass(operationType, methodName);
  const mutating = meta?.mutating ?? isMutating(operationType);
  const destructive =
    meta?.destructive ?? isDestructive(operationType, methodName);
  const annotations = inferAnnotations(operationType, mutating, destructive);

  const derivedParameters =
    deriveParametersFromHelp(methodName) ??
    inferParameters(methodName, objectType, operationType);
  const parameters = applyParameterOverlay(derivedParameters, meta);
  const argumentMode =
    meta?.argumentMode ?? inferArgumentMode(operationType, parameters);
  const supportsPaging =
    meta?.supportsPaging ??
    (operationType === 'list' || operationType === 'search');
  const supportsIncludeTotal =
    meta?.supportsIncludeTotal ??
    (operationType === 'list' || operationType === 'search');
  const supportsRealm = meta?.supportsRealm ?? kind === 'generic';

  return {
    id: sourcePath,
    methodName,
    modulePath,
    domain,
    objectType,
    operationType,
    argumentMode,
    ...(parameters !== undefined && { parameters }),
    ...(meta?.scope !== undefined && { scope: meta.scope }),
    supportsRealm,
    supportsPaging,
    supportsIncludeTotal,
    kind,
    riskClass,
    mutating,
    destructive,
    deploymentTypes: meta?.deploymentTypes ?? ['any'],
    trustTier: meta?.trustTier ?? 'full-trust',
    ...(meta?.preferredDeploymentTypes !== undefined && {
      preferredDeploymentTypes: meta.preferredDeploymentTypes,
    }),
    ...(meta?.identitySurface !== undefined && {
      identitySurface: meta.identitySurface,
    }),
    ...(meta?.requiredCredential !== undefined && {
      requiredCredential: meta.requiredCredential,
    }),
    ...(meta?.objectTypePatterns !== undefined && {
      objectTypePatterns: meta.objectTypePatterns,
    }),
    ...(meta?.notes !== undefined && {
      notes: meta.notes,
    }),
    ...(meta?.irreversible !== undefined && {
      irreversible: meta.irreversible,
    }),
    ...(meta?.semanticAliases !== undefined && {
      semanticAliases: meta.semanticAliases,
    }),
    ...(meta?.largeResultHint !== undefined && {
      largeResultHint: meta.largeResultHint,
    }),
    ...(meta?.unmaskedResult !== undefined && {
      unmaskedResult: meta.unmaskedResult,
    }),
    ...(meta?.secretResult !== undefined && {
      secretResult: meta.secretResult,
    }),
    requiredScopes: [],
    annotations,
  };
}

/**
 * Infers the default MCP-facing argument mode for a capability.
 *
 * @remarks
 * A `list` or `count` method takes no arguments by naming convention
 * (`readJourneys()`), but not always (`readManagedObjects(type, fields?)`,
 * `countUsers(filter?)`). The mode is therefore derived from the parameters the
 * descriptor declares, so that a descriptor never lists parameters and, at the
 * same time, rejects every argument at dispatch (`'none'`).
 *
 * @param operationType Normalized operation type of the capability.
 * @param parameters Parameters the descriptor declares, if any.
 * @returns The default argument mode.
 */
function inferArgumentMode(
  operationType: McpCapabilityOperationType,
  parameters: McpCapabilityParameter[] | undefined
): McpCapabilityArgumentMode {
  if (
    (operationType === 'list' || operationType === 'count') &&
    (parameters ?? []).length === 0
  ) {
    return 'none';
  }
  if (operationType === 'search') {
    return 'mixed';
  }
  return 'mixed';
}

/**
 * Derives parameter metadata from the build-time JSDoc-derived Help.ts
 * catalog (generated by scripts/generate-help.mjs), when available.
 *
 * @remarks
 * Help.ts's `required` flag is parsed from the real TS signature (not JSDoc
 * prose), so it can't silently disagree with the compiler the way a
 * hand-authored {@link OperationCapabilityMeta.parameters} override or the
 * operationType-based `inferParameters` default can. Method names are
 * effectively unique across the library (806 of 811 as of this writing).
 * Four of the five collisions are `ManagedObject`/`ManagedSystemObject`
 * relationship methods that share an identical parameter shape; the fifth,
 * `getRealmUsingExportFormat`, is a pre-existing duplicate method signature
 * inside `FRUtils` in src/utils/ForgeRockUtils.ts (harmless here since both
 * declarations describe the same real function, but worth cleaning up at
 * the source). A lookup by bare method name — without needing a
 * typeName-to-domain-path bridge table — is sufficient to resolve the right
 * entry.
 *
 * One rule is added to what the signature says: a parameter typed
 * `T | undefined` is optional ({@link typeAllowsUndefined}). The signature of
 * such a parameter cannot say `?` where a required parameter follows it, but a
 * caller may leave it out and the method receives `undefined`.
 *
 * Takes priority over `inferParameters`'s naming-convention default: that
 * default forces an empty parameter list for any method classified as `list`
 * or `count`, which is wrong for a method that was merely mis-classified
 * (see `script.getLibraryScriptNames`, excluded outright for this reason) —
 * Help.ts's real signature data should win that conflict.
 *
 * @param methodName Bare method name to look up.
 * @returns Derived parameters, or `undefined` if Help.ts has no entry for
 *   this method (e.g. methods outside `src/ops/**` and `src/utils/**`, which
 *   generate-help.mjs does not scan, or methods declared outside an
 *   `export type X = {...}` interface block).
 */
function deriveParametersFromHelp(
  methodName: string
): McpCapabilityParameter[] | undefined {
  const docs = getHelpMetadataByMethod(methodName);
  if (docs.length === 0) {
    return undefined;
  }
  return docs[0].params.map((param, index) => ({
    name: param.name,
    type: param.type,
    // a parameter typed `T | undefined` is one that the caller may leave out, also
    // where a required parameter follows it and the signature cannot say `?`
    required: param.required && !typeAllowsUndefined(param.type),
    position: index,
    ...(param.description ? { description: param.description } : {}),
  }));
}

/**
 * Says whether a type text has `undefined` as one member of a union at its top
 * level (`string | undefined`), so that a call may pass nothing for it.
 *
 * @remarks
 * A union inside brackets, braces, parentheses or generics does not count:
 * `Record<string, string | undefined>` takes a value, not nothing. Neither does
 * a union in the return type of a function type: `(value: string) => void | undefined`
 * is a function, while `((value: string) => void) | undefined` is a function
 * that may be left out.
 *
 * @param type Type text of a parameter, as the TSDoc `@param` tag writes it.
 * @returns `true` when `undefined` is a member of the union at the top level.
 */
export function typeAllowsUndefined(type: string | undefined): boolean {
  if (!type) {
    return false;
  }
  let level = 0;
  let member = '';
  const members: string[] = [];
  for (let i = 0; i < type.length; i++) {
    const ch = type[i];
    const arrow = ch === '>' && type[i - 1] === '=';
    // an arrow at the top level makes the rest the return type of a function type, `(value: string) => void | undefined`,
    // and a union there is a union of the return type, not one of the parameter
    if (arrow && level === 0) break;
    if ('({[<'.includes(ch)) level++;
    if (')}]>'.includes(ch) && !arrow) level--;
    if (ch === '|' && level === 0) {
      members.push(member);
      member = '';
    } else {
      member += ch;
    }
  }
  members.push(member);
  return members.some((entry) => entry.trim() === 'undefined');
}

/**
 * Infers parameter metadata when it is obvious from the operation type alone.
 */
function inferParameters(
  _methodName: string,
  _objectType: string,
  operationType: McpCapabilityOperationType
): McpCapabilityParameter[] | undefined {
  if (operationType === 'list' || operationType === 'count') {
    return [];
  }
  return undefined;
}

/**
 * Infers a normalized operation type from a Frodo method name.
 *
 * @remarks
 * Frodo follows a consistent naming convention where the *singular* form reads
 * one object by id or name (`readJourney`) and the *plural* form reads all
 * objects of that type (`readJourneys`). This function maps the plural form to
 * the `list` operation type so policy filtering and tooling can reliably
 * distinguish single-object reads from collection reads without requiring
 * explicit per-method metadata.
 *
 * @param methodName Method name to classify.
 * @returns Inferred operation type.
 */
export function inferOperationType(
  methodName: string
): McpCapabilityOperationType {
  if (/^create[A-Z]/.test(methodName)) return 'create';
  if (/^count[A-Z]/.test(methodName)) return 'count';
  // Plural read<ObjectType>s → list all objects; singular read<ObjectType> → read one.
  if (/^read[A-Z].*s$/.test(methodName)) return 'list';
  if (/^read[A-Z]/.test(methodName)) return 'read';
  if (/^update[A-Z]/.test(methodName)) return 'update';
  if (/^delete[A-Z]/.test(methodName)) return 'delete';
  if (/^(search|query)[A-Z]/.test(methodName)) return 'search';
  if (/^(list|getListOf|getFull)[A-Z]/.test(methodName)) return 'list';
  if (/^export[A-Z]/.test(methodName)) return 'export';
  // a pull reads the tenant and returns a file set, as an export reads it and returns data: not mutating, not read-only
  if (/^pull[A-Z]/.test(methodName)) return 'export';
  if (/^import[A-Z]/.test(methodName)) return 'import';
  // a push writes to the tenant, with the risk of an import
  if (/^push[A-Z]/.test(methodName)) return 'import';
  return 'special';
}

/**
 * Infers an object type label from a method name and module path.
 *
 * @param methodName Method name to inspect.
 * @param modulePath Path of containing modules.
 * @param operationType Previously inferred operation type.
 * @returns Inferred object type or fallback token.
 */
export function inferObjectType(
  methodName: string,
  modulePath: string[],
  operationType: McpCapabilityOperationType
): string {
  const operationPrefixes = [
    'create',
    'count',
    'read',
    'update',
    'delete',
    'search',
    'query',
    'list',
    'getListOf',
    'getFull',
    'export',
    'import',
    'pull',
    'push',
  ];
  const matchedPrefix = operationPrefixes.find((prefix) =>
    methodName.startsWith(prefix)
  );

  if (matchedPrefix) {
    const suffix = methodName.slice(matchedPrefix.length);
    if (suffix) {
      return normalizeObjectTypeSuffix(suffix);
    }
  }

  if (operationType === 'special' && modulePath.length > 0) {
    return modulePath[modulePath.length - 1];
  }

  return 'unknown';
}

/**
 * Strips trailing plurality markers from an object-type suffix to produce a
 * canonical singular PascalCase label.
 *
 * @remarks
 * Replacement order is significant: `ies→y` and `IES→Y` must execute before
 * the generic trailing-`s` strip so that e.g. `Policies` correctly becomes
 * `Policy` rather than `Policie`.
 *
 * @param suffix The portion of a method name that follows the operation prefix,
 *   e.g. `"Journeys"` extracted from `readJourneys`.
 * @returns Normalised singular label, e.g. `"Journey"`.
 */
function normalizeObjectTypeSuffix(suffix: string): string {
  // ies→y and IES→Y must run before the generic trailing-s strip so that
  // e.g. 'Policies' correctly becomes 'Policy' rather than 'Policie'.
  return suffix
    .replace(/ByName$/, '')
    .replace(/ies$/, 'y')
    .replace(/IES$/, 'Y')
    .replace(/s$/, '');
}

/**
 * Infers a baseline risk class from the operation and method name.
 *
 * @remarks
 * The sensitive-keyword check runs before the operation-type branches, not
 * after: a `create`/`update`/`export` on a secret, credential, or
 * service-account is at least as sensitive as reading one, but until this
 * ordering was fixed the operation-type branches returned first and the
 * keyword check never ran, silently capping methods like
 * `cloud.secret.createSecret` and `cloud.serviceAccount.createServiceAccount`
 * at `'medium'` no matter what they were named.
 *
 * @param operationType Inferred operation type.
 * @param methodName Method name used for keyword-based risk escalation.
 * @returns Inferred risk class.
 */
export function inferRiskClass(
  operationType: McpCapabilityOperationType,
  methodName: string
): McpCapabilityRiskClass {
  if (SECRET_METHOD_NAME.test(methodName)) {
    return 'critical';
  }
  if (operationType === 'delete') return 'high';
  if (operationType === 'import') return 'high';
  if (operationType === 'export') return 'medium';
  if (operationType === 'create' || operationType === 'update') return 'medium';
  return 'low';
}

/**
 * Returns `true` for operation types that write, create, or destroy data.
 *
 * @param operationType Operation type to evaluate.
 * @returns `true` if the operation mutates managed state.
 */
function isMutating(operationType: McpCapabilityOperationType): boolean {
  return ['create', 'update', 'delete', 'import'].includes(operationType);
}

/**
 * Returns `true` when calling the method may irreversibly remove or invalidate
 * data. `delete` operations are always destructive; other operations are
 * classified by scanning for destructive verb keywords in the method name.
 *
 * @param operationType Inferred operation type.
 * @param methodName Full method name for keyword scanning.
 * @returns `true` if the operation should carry a destructive hint.
 */
function isDestructive(
  operationType: McpCapabilityOperationType,
  methodName: string
): boolean {
  if (operationType === 'delete') {
    return true;
  }
  return /(disable|revoke|remove|reset|purge|truncate)/i.test(methodName);
}

/**
 * Builds the MCP tool annotation hints from pre-computed operation properties.
 *
 * @remarks
 * `openWorldHint` is always `false` because Frodo tools operate on a specific,
 * bounded AM/IDM environment; they do not produce broad side-effects beyond
 * that tenant.
 *
 * @param operationType Inferred operation type, used to set `idempotentHint`.
 * @param mutating Whether the operation writes data, used to set `readOnlyHint`.
 * @param destructive Whether the operation is destructive, forwarded directly.
 * @returns Populated {@link McpToolAnnotations} object.
 */
function inferAnnotations(
  operationType: McpCapabilityOperationType,
  mutating: boolean,
  destructive: boolean
): McpToolAnnotations {
  const readOnlyHint = !mutating;
  const idempotentHint = ['count', 'read', 'search', 'list', 'export'].includes(
    operationType
  );
  return {
    readOnlyHint,
    destructiveHint: destructive,
    idempotentHint,
    openWorldHint: false,
  };
}

/**
 * Removes duplicate descriptors from an array, keeping the first occurrence of
 * each unique {@link McpCapabilityDescriptor.id}.
 *
 * @param descriptors Unsorted descriptor array, potentially containing
 *   duplicates generated by the walk.
 * @returns New array with duplicates removed, preserving order of first
 *   occurrence.
 */
function dedupeDescriptors(
  descriptors: McpCapabilityDescriptor[]
): McpCapabilityDescriptor[] {
  const seen = new Set<string>();
  const deduped: McpCapabilityDescriptor[] = [];
  for (const descriptor of descriptors) {
    if (seen.has(descriptor.id)) {
      continue;
    }
    seen.add(descriptor.id);
    deduped.push(descriptor);
  }
  return deduped;
}
