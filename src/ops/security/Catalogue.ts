import { createHash } from 'node:crypto';
import capabilitiesJson from './catalogue/capabilities.json' with { type: 'json' };
import catalogueJson from './catalogue/catalogue.json' with { type: 'json' };
import { BUILTIN_SECURITY_CHECKS } from './catalogue/checks/index';
import { resolveSecurityDocumentation } from './Documentation';
import { SECURITY_SUPPORTED, securityCapabilitiesOf } from './Evaluate';
import { securityFamilyLabel } from './Family';
import { safeSecurityPathProblem, securityPathProblem } from './Safety';
import type {
  SecurityCapabilities,
  SecurityCapability,
  SecurityCatalogueDocument,
  SecurityCatalogueInput,
  SecurityCatalogueLayer,
  SecurityCheck,
  SecurityLoadedCatalogue,
  SecurityNotLoaded,
  SecurityPredicate,
  SecurityRequirement,
  SecurityRisk,
  SecurityScriptStep,
  SecurityVersions,
} from './SecurityTypes';
import { compareSecurityVersions, securityVersionAtLeast } from './Version';

export const SECURITY_CAPABILITIES = capabilitiesJson as SecurityCapabilities;
export const BUILTIN_SECURITY_CATALOGUE = {
  ...catalogueJson,
  checks: BUILTIN_SECURITY_CHECKS,
} as SecurityCatalogueDocument;

const RISKS: SecurityRisk[] = [
  'critical',
  'high',
  'medium',
  'low',
  'review',
  'info',
];
const DEPLOYMENTS = ['cloud', 'forgeops', 'classic'];
const STRATEGIES = ['automatic', 'guarded', 'manual'];
const PRECONDITIONS = ['confirm', 'references', 'traffic'];
const ID = /^[a-z0-9]+(\.[a-z0-9-]+)+$/;

function maxVersion(versions: (string | undefined)[]): string | null {
  return versions
    .filter((version): version is string => Boolean(version))
    .reduce<string | null>(
      (maximum, version) =>
        maximum === null || compareSecurityVersions(version, maximum) > 0
          ? version
          : maximum,
      null
    );
}

/** Derive minimum library versions from a check's declared capabilities. */
export function derivedSecurityMinimum(check: SecurityCheck): {
  check: string | null;
  mitigation: string | null;
  unknown: string[];
} {
  const capabilities = securityCapabilitiesOf(check);
  const unknown: string[] = [];
  const minimum = (used: SecurityCapability[]) =>
    maxVersion(
      used.map((capability) => {
        const version =
          SECURITY_CAPABILITIES[capability.kind]?.[capability.name];
        if (!version) unknown.push(`${capability.kind}:${capability.name}`);
        return version;
      })
    );
  return {
    check: minimum(capabilities.check),
    mitigation: minimum(capabilities.mitigation),
    unknown,
  };
}

export interface ValidateSecurityCheckOptions {
  custom?: { allowAutomatic: boolean } | false;
  namespace?: string;
  policy?: Record<string, unknown>;
}

/** Validate one catalogue definition and return every discovered problem. */
export function validateSecurityCheck(
  check: SecurityCheck,
  { custom = false, namespace, policy }: ValidateSecurityCheckOptions = {}
): string[] {
  const problems: string[] = [];
  const at = (message: string): void => {
    problems.push(`${check?.id ?? '(no id)'}: ${message}`);
  };
  if (!check || typeof check !== 'object') return ['check is not an object'];
  if (!ID.test(check.id ?? '')) at('id must use the lower-case area.name form');
  if (custom && namespace && !String(check.id).startsWith(`${namespace}.`))
    at(`custom check ids must start with "${namespace}."`);
  if (!/^[A-Z][A-Z0-9]{2}$/.test(check.family ?? ''))
    at('family must contain three upper-case letters or digits');
  else if (custom && !check.family.startsWith('X'))
    at('custom families must start with X');
  if (!check.title) at('title is required');
  if (!custom && !check.name?.trim()) at('name is required');
  if (!custom && !check.explanation?.trim()) at('explanation is required');
  if (!custom && !check.riskRationale?.trim()) at('riskRationale is required');
  if (!RISKS.includes(check.risk))
    at(`risk must be one of ${RISKS.join(', ')}`);
  if (
    !Array.isArray(check.applies?.deployments) ||
    !check.applies.deployments.length ||
    check.applies.deployments.some(
      (deployment) => !DEPLOYMENTS.includes(deployment)
    )
  )
    at(`applies.deployments must be a non-empty subset of ${DEPLOYMENTS}`);
  if (!check.subject?.type || !check.subject.id)
    at('subject needs type and id');
  if (!Array.isArray(check.evidence) || !check.evidence.length)
    at('evidence needs at least one allow-listed property');
  else
    for (const evidence of check.evidence) {
      if (typeof evidence === 'string') {
        const problem = safeSecurityPathProblem(check.read, evidence);
        if (problem) at(`evidence ${evidence}: ${problem}`);
      } else if (!evidence || typeof evidence !== 'object') {
        at('structured evidence must be an object');
      } else if ('matching' in evidence) {
        const problem = safeSecurityPathProblem(check.read, evidence.path);
        if (problem) at(`evidence ${evidence.name}: ${problem}`);
        try {
          new RegExp(String(evidence.matching));
        } catch {
          at(`evidence ${evidence.name}: invalid regular expression`);
        }
      } else {
        const problem = safeSecurityPathProblem(
          check.read,
          `${String(evidence.list)}.${String(evidence.path)}`
        );
        if (problem) at(`evidence ${evidence.name}: ${problem}`);
      }
    }
  if (!check.requires?.lib) at('requires.lib is required');
  const validVersions = new Set<string>();
  for (const [where, requirement] of [
    ['requires', check.requires],
    ['mitigation.requires', check.mitigation?.requires],
  ] as const) {
    for (const tool of ['lib', 'cli'] as const) {
      const version = requirement?.[tool];
      if (!version) continue;
      try {
        compareSecurityVersions(version, version);
        validVersions.add(`${where}.${tool}`);
      } catch {
        at(`${where}.${tool} is not a valid semantic version: ${version}`);
      }
    }
  }

  const validatePolicyKey = (
    predicate: SecurityPredicate,
    where: string
  ): void => {
    const match =
      typeof predicate.value === 'string' &&
      predicate.value.match(/^\$\{policy\.([^}]+)\}$/);
    if (
      match &&
      policy &&
      match[1]
        .split('.')
        .reduce<unknown>(
          (value, key) =>
            value !== null && typeof value === 'object'
              ? (value as Record<string, unknown>)[key]
              : undefined,
          policy
        ) === undefined
    )
      at(`${where}: policy key ${match[1]} is not defined`);
  };
  const predicate = (value: SecurityPredicate, where: string): void => {
    if (!value || typeof value !== 'object') {
      at(`${where}: predicate missing`);
      return;
    }
    if (value.all || value.any) {
      for (const item of value.all ?? value.any ?? []) predicate(item, where);
      return;
    }
    if (value.not) {
      predicate(value.not, where);
      return;
    }
    if (!SECURITY_SUPPORTED.predicates.includes(value.op ?? ''))
      at(`${where}: unknown op ${String(value.op)}`);
    if (typeof value.path !== 'string') at(`${where}: predicate needs a path`);
    else {
      const problem = securityPathProblem(value.path);
      if (problem) at(`${where}: ${problem}`);
    }
    if (value.op === 'anyMatches' && typeof value.value === 'string')
      try {
        new RegExp(value.value);
      } catch {
        at(`${where}: invalid regular expression: ${value.value}`);
      }
    validatePolicyKey(value, where);
  };

  const evaluation = check.evaluate ?? ({} as SecurityCheck['evaluate']);
  if (!SECURITY_SUPPORTED.evaluate.includes(evaluation.type))
    at(`evaluate.type must be one of ${SECURITY_SUPPORTED.evaluate}`);
  else if (evaluation.type === 'property') predicate(evaluation, 'evaluate');
  else if (evaluation.type === 'each')
    predicate(evaluation.where, 'evaluate.where');
  else if (evaluation.type === 'lacks') {
    predicate(evaluation.where, 'evaluate.where');
    if (!evaluation.from) at('evaluate.from is required');
  } else if (evaluation.type === 'select') {
    predicate(evaluation.where, 'evaluate.where');
    predicate(evaluation.then, 'evaluate.then');
    if (!evaluation.from) at('evaluate.from is required');
  }
  if (!SECURITY_SUPPORTED.sources.includes(check.read))
    at(`read must be one of ${SECURITY_SUPPORTED.sources.join(', ')}`);

  const mitigation = check.mitigation;
  if (!mitigation) at('mitigation is required: every finding gets a plan');
  else {
    if (!STRATEGIES.includes(mitigation.strategy))
      at(`mitigation.strategy must be one of ${STRATEGIES}`);
    if (custom && mitigation.strategy === 'automatic' && !custom.allowAutomatic)
      at('custom automatic mitigations require allowAutomatic on the layer');
    if (!mitigation.summary) at('mitigation.summary is required');
    if (
      !mitigation.manual?.console &&
      !mitigation.manual?.rest &&
      !mitigation.manual?.docs?.length
    )
      at('mitigation.manual needs a console path, REST call, or docs');
    if (mitigation.strategy !== 'manual' && !(mitigation.script ?? []).length)
      at('automatic and guarded mitigations need a script');
    if (
      mitigation.strategy !== 'manual' &&
      !(check.tests ?? []).some((test) => test.expect === 'finding')
    )
      at('scriptable mitigations need a finding test');
    const step = (value: SecurityScriptStep, depth: number): void => {
      if (!SECURITY_SUPPORTED.script.includes(value.op)) {
        at(`unknown script op ${String(value.op)}`);
        return;
      }
      if (value.when) predicate(value.when, `script ${value.op}.when`);
      for (const [key, path] of [
        ['path', value.path],
        ['from', value.from],
        ['in', value.in],
        ['to', value.op === 'add-element' ? value.to : undefined],
      ] as const) {
        if (path === undefined) continue;
        const problem = securityPathProblem(path);
        if (problem) at(`script ${value.op}.${key}: ${problem}`);
      }
      if (value.op === 'remove-values' && value.matching !== undefined)
        try {
          new RegExp(String(value.matching));
        } catch {
          at('script remove-values.matching: invalid regular expression');
        }
      if (value.op === 'foreach') {
        if (value.where) predicate(value.where, 'script foreach.where');
        if (depth > 0) at('foreach cannot be nested');
        if (!value.in || !value.as) at('foreach needs in and as');
        for (const nested of value.do ?? []) step(nested, depth + 1);
      }
      if (value.op === 'assert') predicate(value.that, 'script assert.that');
      if (value.op === 'set-in-element')
        predicate(value.where, 'script set-in-element.where');
      for (const key of ['to', 'value'] as const) {
        const match =
          typeof value[key] === 'string' &&
          String(value[key]).match(/^\$\{param\.([^}]+)\}$/);
        if (match && !(mitigation.params ?? {})[match[1]])
          at(`script refers to undeclared parameter ${match[1]}`);
      }
    };
    for (const value of mitigation.script ?? []) step(value, 0);
    for (const [name, specification] of Object.entries(mitigation.params ?? {}))
      if (!['number', 'string', 'boolean'].includes(specification.type))
        at(`parameter ${name}: type must be number, string, or boolean`);
    for (const precondition of mitigation.preconditions ?? [])
      if (!PRECONDITIONS.includes(precondition.kind))
        at(`unknown precondition kind ${precondition.kind}`);
    if (typeof mitigation.reversible !== 'boolean')
      at('mitigation.reversible must be true or false');
  }

  const derived = derivedSecurityMinimum(check);
  for (const unknown of derived.unknown)
    at(`uses capability ${unknown}, which capabilities.json does not list`);
  if (
    check.requires?.lib &&
    derived.check &&
    validVersions.has('requires.lib') &&
    (() => {
      try {
        return compareSecurityVersions(check.requires.lib, derived.check) < 0;
      } catch {
        return false;
      }
    })()
  )
    at(`requires.lib is lower than the required ${derived.check}`);
  if (
    mitigation?.requires?.lib &&
    validVersions.has('mitigation.requires.lib') &&
    validVersions.has('requires.lib') &&
    compareSecurityVersions(
      mitigation.requires.lib,
      check.requires?.lib ?? '0.0.0'
    ) < 0
  )
    at("mitigation.requires.lib is lower than the check's own");
  const mitigationNeed = maxVersion([derived.mitigation, derived.check]);
  if (
    mitigation &&
    mitigationNeed &&
    validVersions.has('requires.lib') &&
    (!mitigation.requires?.lib ||
      validVersions.has('mitigation.requires.lib')) &&
    compareSecurityVersions(
      maxVersion([mitigation.requires?.lib, check.requires?.lib]) ?? '0.0.0',
      mitigationNeed
    ) < 0
  )
    at(`mitigation script needs frodo-lib ${mitigationNeed}`);
  return problems;
}

export interface LoadSecurityCatalogueOptions {
  layers?: SecurityCatalogueInput[];
  policy?: Record<string, unknown>;
  versions?: SecurityVersions;
  mode?: 'runtime' | 'author';
  allowCustomAutomatic?: boolean;
}

function unmetRequirement(
  requirement: SecurityRequirement | undefined,
  versions: SecurityVersions | undefined
): Pick<SecurityNotLoaded, 'need' | 'have'> | null {
  if (!versions) return null;
  if (
    requirement?.lib &&
    versions.lib &&
    !securityVersionAtLeast(versions.lib, requirement.lib)
  )
    return {
      need: `frodo-lib >= ${requirement.lib}`,
      have: `frodo-lib ${versions.lib}`,
    };
  if (
    requirement?.cli &&
    versions.cli &&
    !securityVersionAtLeast(versions.cli, requirement.cli)
  )
    return {
      need: `frodo-cli >= ${requirement.cli}`,
      have: `frodo-cli ${versions.cli}`,
    };
  return null;
}

function normalizeSecurityCatalogue(
  input: SecurityCatalogueInput
): SecurityCatalogueDocument {
  if (
    input &&
    typeof input === 'object' &&
    !Array.isArray((input as SecurityCatalogueDocument).checks) &&
    'id' in input &&
    'evaluate' in input &&
    'mitigation' in input
  ) {
    const id = String((input as SecurityCheck).id);
    return {
      schema: 1,
      catalogue: `custom:${id}`,
      namespace: id.split('.')[0],
      checks: [input as SecurityCheck],
    };
  }
  return input as SecurityCatalogueDocument;
}

/** Load bundled and custom data layers, applying version and safety gates. */
export function loadSecurityCatalogue({
  layers = [],
  policy,
  versions,
  mode = 'runtime',
  allowCustomAutomatic = false,
}: LoadSecurityCatalogueOptions = {}): SecurityLoadedCatalogue {
  const problems: string[] = [];
  const loadedLayers: SecurityCatalogueLayer[] = [];
  const notLoaded: SecurityNotLoaded[] = [];
  let checks: SecurityCheck[] = [];
  const allowAutomatic = allowCustomAutomatic || mode === 'author';

  for (const [index, document] of [
    BUILTIN_SECURITY_CATALOGUE,
    ...layers.map(normalizeSecurityCatalogue),
  ].entries()) {
    if (!document || typeof document !== 'object') {
      problems.push(`layer ${index}: catalogue layer is not an object`);
      continue;
    }
    const layerName =
      typeof document.catalogue === 'string' && document.catalogue
        ? document.catalogue
        : `layer ${index}`;
    if (!Array.isArray(document.checks)) {
      problems.push(`${layerName}: checks must be an array`);
      continue;
    }
    const custom =
      index === 0
        ? false
        : { allowAutomatic: document.allowAutomatic === true };
    const origin = custom ? 'custom' : 'frodo';
    const namespace = document.namespace;
    if (custom && !namespace) {
      problems.push(
        `${layerName}: customer layers need a namespace for check ids`
      );
      continue;
    }
    const loaded: SecurityCheck[] = [];
    for (const original of document.checks) {
      if (!original || typeof original !== 'object') {
        const problem = `${layerName}: check is not an object`;
        if (mode === 'author') problems.push(problem);
        else
          notLoaded.push({
            id: '(no id)',
            scope: 'check',
            layer: layerName,
            reason: problem,
          });
        continue;
      }
      try {
        const found = validateSecurityCheck(original, {
          custom,
          namespace,
          policy,
        });
        if (
          checks.some((check) => check.id === original.id) ||
          document.checks.filter(
            (candidate) => candidate?.id && candidate.id === original.id
          ).length > 1
        )
          found.push(`${original.id}: already defined by an earlier check`);
        const capabilities = securityCapabilitiesOf(original);
        const unsupported = [...capabilities.check, ...capabilities.mitigation]
          .filter(
            (capability) =>
              !(SECURITY_SUPPORTED[capability.kind] as string[]).includes(
                capability.name
              )
          )
          .map((capability) => `${capability.kind}:${capability.name}`);
        if (mode === 'author')
          for (const problem of found)
            problems.push(`${layerName}: ${problem}`);
        if (unsupported.length) {
          notLoaded.push({
            id: original.id,
            scope: 'check',
            layer: layerName,
            reason: `uses unsupported ${[...new Set(unsupported)].join(', ')}`,
          });
          continue;
        }
        if (found.length) {
          if (mode === 'runtime')
            notLoaded.push({
              id: original.id,
              scope: 'check',
              layer: layerName,
              reason: `invalid definition: ${found[0]}${found.length > 1 ? ` (+${found.length - 1} more)` : ''}`,
            });
          continue;
        }
        const unmet = unmetRequirement(original.requires, versions);
        if (unmet) {
          notLoaded.push({
            id: original.id,
            scope: 'check',
            layer: layerName,
            reason: `needs ${unmet.need}`,
            ...unmet,
          });
          continue;
        }

        const documentationReferences = [
          ...new Set([
            ...(original.guide ?? []),
            ...(original.mitigation?.manual?.docs ?? []),
          ]),
        ];
        let check: SecurityCheck = {
          ...original,
          origin,
          familyLabel: securityFamilyLabel(original.family),
          ...(documentationReferences.length
            ? {
                documentation: documentationReferences.map(
                  resolveSecurityDocumentation
                ),
              }
            : {}),
        };
        const mitigationUnmet = unmetRequirement(
          original.mitigation?.requires,
          versions
        );
        const automaticDisabled =
          Boolean(custom) &&
          original.mitigation?.strategy === 'automatic' &&
          !allowAutomatic;
        if (
          (mitigationUnmet || automaticDisabled) &&
          original.mitigation.strategy !== 'manual'
        ) {
          const reasons: string[] = [];
          if (automaticDisabled)
            reasons.push('custom automatic mitigation is disabled');
          if (mitigationUnmet)
            reasons.push(`the mitigation needs ${mitigationUnmet.need}`);
          reasons.push('findings retain a manual plan');
          notLoaded.push({
            id: original.id,
            scope: 'mitigation',
            layer: layerName,
            reason: reasons.join('; '),
            ...mitigationUnmet,
          });
          check = {
            ...check,
            mitigation: {
              ...original.mitigation,
              strategy: 'manual',
              script: [],
              degraded: {
                was: original.mitigation.strategy,
                customAutomaticDisabled: automaticDisabled,
                ...mitigationUnmet,
              },
            },
          };
        }
        loaded.push(check);
      } catch (error) {
        const reason = `malformed definition: ${error instanceof Error ? error.message : String(error)}`;
        if (mode === 'author')
          problems.push(`${layerName}: ${original.id ?? '(no id)'}: ${reason}`);
        else
          notLoaded.push({
            id: original.id ?? '(no id)',
            scope: 'check',
            layer: layerName,
            reason,
          });
      }
    }
    checks = checks.concat(loaded);
    if (custom) {
      if (document.disable !== undefined && !Array.isArray(document.disable)) {
        problems.push(`${layerName}: disable must be an array`);
      }
      for (const id of Array.isArray(document.disable)
        ? document.disable
        : []) {
        if (!checks.some((check) => check.id === id))
          problems.push(`${layerName}: disable names unknown check ${id}`);
      }
      checks = checks.filter(
        (check) =>
          !(Array.isArray(document.disable) ? document.disable : []).includes(
            check.id
          )
      );
      if (
        document.override !== undefined &&
        (!document.override || typeof document.override !== 'object')
      ) {
        problems.push(`${layerName}: override must be an object`);
      }
      for (const [id, override] of Object.entries(
        document.override && typeof document.override === 'object'
          ? document.override
          : {}
      )) {
        if (!override || typeof override !== 'object') {
          problems.push(`${layerName}: override for ${id} must be an object`);
          continue;
        }
        const target = checks.find((check) => check.id === id);
        if (!target) {
          problems.push(`${layerName}: override names unknown check ${id}`);
          continue;
        }
        for (const key of Object.keys(override))
          if (key !== 'risk')
            problems.push(`${layerName}: override may only change risk`);
        if (override.risk) {
          if (!RISKS.includes(override.risk))
            problems.push(`${layerName}: override has invalid risk`);
          else target.risk = override.risk;
        }
      }
    }
    loadedLayers.push({
      name: layerName,
      origin,
      checks: loaded.length,
      declared: document.checks?.length ?? 0,
      sha256: createHash('sha256')
        .update(JSON.stringify(document))
        .digest('hex'),
    });
  }
  return { checks, layers: loadedLayers, problems, notLoaded };
}
