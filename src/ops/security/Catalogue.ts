import { createHash } from 'node:crypto';
import { getVersionFromPackage } from '../../shared/Version';
import { FrodoError } from '../FrodoError';
import capabilitiesJson from './catalogue/capabilities.json' with { type: 'json' };
import catalogueJson from './catalogue/catalogue.json' with { type: 'json' };
import { BUILTIN_SECURITY_CHECKS } from './catalogue/checks/index';
import { securityComponentOfSource } from './Components';
import { resolveSecurityDocumentation } from './Documentation';
import { SECURITY_SUPPORTED, securityCapabilitiesOf } from './Evaluate';
import { securityFamilyLabel } from './Family';
import {
  SECURITY_MITIGATION_NOT_A_LIST,
  securityMitigationEntries,
  securityMitigationEntriesOf,
  securityMitigationListProblems,
} from './Levels';
import {
  BUILTIN_SECURITY_PROFILES,
  resolveSecurityProfile,
  SECURITY_SCHEDULE_NAMES,
  securityEvaluationDay,
  securityLoweredChecks,
  securityProfileRisk,
  securityProfileSelects,
  type ResolvedSecurityProfile,
} from './Profiles';
import {
  safeSecurityPathProblem,
  securityHasOwn,
  securityOwnMember,
  securityOwnText,
  securityPathProblem,
  securityRegexProblem,
} from './Safety';
import type {
  SecurityCapabilities,
  SecurityCapability,
  SecurityCatalogueDocument,
  SecurityCatalogueInput,
  SecurityCatalogueLayer,
  SecurityCheck,
  SecurityDisabledCheck,
  SecurityLoadedCatalogue,
  SecurityMitigationEntry,
  SecurityNotLoaded,
  SecurityOverriddenCheck,
  SecurityPredicate,
  SecurityProfileInput,
  SecurityRequirement,
  SecurityRisk,
  SecurityScheduleName,
  SecurityScriptStep,
  SecurityVersions,
} from './SecurityTypes';
import {
  compareSecurityVersions,
  isSecurityVersion,
  securityVersionAtLeast,
} from './Version';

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
const STRATEGIES = ['assisted', 'manual'];
/** What is said of a strategy of an earlier version: it names the one to write, and the check is not loaded. */
const FORMER_STRATEGIES = new Map<unknown, string>([
  ['guarded', 'the strategy "guarded" is now "assisted"'],
  [
    'automatic',
    'the strategy "automatic" was removed, the strategies are "assisted" and "manual"',
  ],
]);
/** The options of a run that have another name now, each with the name to use. */
const FORMER_OPTIONS = [['allowCustomAutomatic', 'allowCustomMitigations']];

/**
 * Refuse an option of a run by the name that an earlier version gave it, so
 * that the caller learns the new one. An old name is never read for anything
 * else, so it switches nothing on.
 *
 * @internal
 * @param options - The options of a call, as data.
 * @throws FrodoError if the options hold an old name with a value.
 */
export function assertSecurityOptionNames(options: unknown): void {
  for (const [former, name] of FORMER_OPTIONS)
    if (securityOwnMember(options, former) !== undefined)
      throw new FrodoError(`The option ${former} is now ${name}`);
}
const PRECONDITIONS = ['confirm', 'references', 'traffic'];
/** Longest text of a predicate value, a parameter default or a script step. */
const SECURITY_SCRIPT_TEXT_MAX_LENGTH = 1000;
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
  /** For a check of a customer layer: whether the layer allows mitigations that are not `manual`. */
  custom?: { allowMitigations: boolean } | false;
  namespace?: string;
  policy?: Record<string, unknown>;
}

/**
 * The id of a check as a problem names it: the text that the check holds, or
 * that it has none. A value of another type is never written out: it can read
 * as the id of another check, and writing it out can throw.
 */
const securityCheckIdText = (check: unknown): string =>
  securityOwnText(check, 'id') ?? '(no id)';

/** Validate one catalogue definition and return every discovered problem. */
export function validateSecurityCheck(
  check: SecurityCheck,
  { custom = false, namespace, policy }: ValidateSecurityCheckOptions = {}
): string[] {
  const problems: string[] = [];
  // what a problem of an entry of a list of several says first, so that a person can tell which entry it is about
  let scope = '';
  const at = (message: string): void => {
    problems.push(`${securityCheckIdText(check)}: ${scope}${message}`);
  };
  // a problem that names its own place, never given the scope
  const atPlace = (message: string): void => {
    problems.push(`${securityCheckIdText(check)}: ${message}`);
  };
  if (!check || typeof check !== 'object') return ['check is not an object'];
  // What says what a check is, or what a finding of it is about, is a text that
  // the check holds itself. A test of a form takes any value by its text, so
  // that a list of one id would pass as that id: the type is asked first.
  const id = securityOwnMember(check, 'id');
  if (id !== undefined && typeof id !== 'string') at('id must be a text');
  else if (typeof id !== 'string' || !ID.test(id))
    at('id must use the lower-case area.name form');
  if (
    custom &&
    namespace &&
    typeof id === 'string' &&
    !id.startsWith(`${namespace}.`)
  )
    at(`custom check ids must start with "${namespace}."`);
  const family = securityOwnMember(check, 'family');
  if (typeof family !== 'string' || !/^[A-Z][A-Z0-9]{2}$/.test(family))
    at('family must contain three upper-case letters or digits');
  else if (custom && !family.startsWith('X'))
    at('custom families must start with X');
  if (!check.title) at('title is required');
  if (!custom && !check.name?.trim()) at('name is required');
  if (!custom && !check.explanation?.trim()) at('explanation is required');
  if (!custom && !check.riskRationale?.trim()) at('riskRationale is required');
  if (!RISKS.includes(check.risk))
    at(`risk must be one of ${RISKS.join(', ')}`);
  const schedule = securityOwnMember(check, 'schedule');
  if (
    schedule !== undefined &&
    !SECURITY_SCHEDULE_NAMES.includes(schedule as SecurityScheduleName)
  )
    at(`schedule must be one of ${SECURITY_SCHEDULE_NAMES.join(', ')}`);
  if (
    !Array.isArray(check.applies?.deployments) ||
    !check.applies.deployments.length ||
    check.applies.deployments.some(
      (deployment) => !DEPLOYMENTS.includes(deployment)
    )
  )
    at(`applies.deployments must be a non-empty subset of ${DEPLOYMENTS}`);
  const subject = securityOwnMember(check, 'subject');
  const subjectParts = [
    securityOwnMember(subject, 'type'),
    securityOwnMember(subject, 'id'),
  ];
  if (subjectParts.some((part) => !part)) at('subject needs type and id');
  else if (subjectParts.some((part) => typeof part !== 'string'))
    at('subject type and id must be text');
  if (!Array.isArray(check.evidence) || !check.evidence.length)
    at('evidence needs at least one allow-listed property');
  else
    for (const evidence of check.evidence) {
      if (typeof evidence === 'string') {
        const problem = safeSecurityPathProblem(check.read, evidence);
        if (problem) at(`evidence ${evidence}: ${problem}`);
      } else if (!evidence || typeof evidence !== 'object') {
        at('structured evidence must be an object');
      } else if (securityHasOwn(evidence, 'matching')) {
        const problem = safeSecurityPathProblem(check.read, evidence.path);
        if (problem) at(`evidence ${evidence.name}: ${problem}`);
        const regexProblem = securityRegexProblem(evidence.matching);
        if (regexProblem) at(`evidence ${evidence.name}: ${regexProblem}`);
      } else {
        const problem = safeSecurityPathProblem(
          check.read,
          `${String(evidence.list)}.${String(evidence.path)}`
        );
        if (problem) at(`evidence ${evidence.name}: ${problem}`);
      }
    }
  if (!check.requires?.lib) at('requires.lib is required');
  // the mitigation of the check as a list of entries; a value that is not a list of one to five objects has none
  const rawMitigation = securityOwnMember(check, 'mitigation');
  const entries = rawMitigation
    ? securityMitigationEntries(rawMitigation)
    : undefined;
  // `mitigation` for the only entry, `mitigation[1]` for an entry of a list of several
  const labelOf = (index: number): string =>
    entries?.length === 1 ? 'mitigation' : `mitigation[${index}]`;
  const validVersions = new Set<string>();
  for (const [where, requirement] of [
    ['requires', check.requires],
    ...(entries ?? []).map(
      (entry, index) => [`${labelOf(index)}.requires`, entry.requires] as const
    ),
  ] as const) {
    for (const tool of ['lib', 'cli'] as const) {
      const version = requirement?.[tool];
      if (!version) continue;
      try {
        compareSecurityVersions(version, version);
        validVersions.add(`${where}.${tool}`);
      } catch {
        atPlace(`${where}.${tool} is not a valid semantic version: ${version}`);
      }
    }
  }

  // the parameters that the entry which is looked at declares: a script names the parameters of its own entry only
  let declaredParams: object = {};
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
  // A path that a mitigation script reads or writes must be on the evidence
  // allow-list of the check's source, exactly like an evidence path, because
  // a plan is printed as part of a finding. `base` is the list a path is
  // relative to (the list of a set-in-element or foreach step).
  const scriptPathProblem = (path: unknown, base?: string): string | null => {
    const direct = safeSecurityPathProblem(check.read, path);
    if (!direct) return null;
    if (base && typeof path === 'string' && !securityPathProblem(path)) {
      if (!safeSecurityPathProblem(check.read, `${base}.${path}`)) return null;
    }
    return direct;
  };
  interface ScriptScope {
    base?: string;
    variables: Map<string, string>;
  }
  const textsOf = (value: unknown, out: string[] = []): string[] => {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) for (const item of value) textsOf(item, out);
    else if (value !== null && typeof value === 'object')
      for (const item of Object.values(value)) textsOf(item, out);
    return out;
  };
  // A text is scanned for templates when a check is validated and when it runs,
  // and the scan is quadratic on a long unclosed template: cap the length.
  const longTexts = (value: unknown, where: string): boolean => {
    const long = textsOf(value).some(
      (text) => text.length > SECURITY_SCRIPT_TEXT_MAX_LENGTH
    );
    if (long)
      at(
        `${where}: a text may have at most ${SECURITY_SCRIPT_TEXT_MAX_LENGTH} characters`
      );
    return long;
  };
  const templates = (value: unknown, where: string, scope: ScriptScope) => {
    if (longTexts(value, where)) return;
    for (const text of textsOf(value)) {
      for (const found of text.matchAll(/\$\{([a-zA-Z]+)(?:\.([^}]+))?\}/g)) {
        const [, name, field] = found;
        if (name === 'policy') continue;
        if (name === 'param') {
          const declared = String(field ?? '').split('.')[0];
          if (!Object.hasOwn(declaredParams, declared))
            at(`${where}: script refers to undeclared parameter ${declared}`);
          continue;
        }
        const list = scope.variables.get(name);
        if (list === undefined) {
          at(`${where}: unknown template variable ${name}`);
        } else if (!field) {
          at(`${where}: template ${name} must name a field`);
        } else {
          const problem = scriptPathProblem(field, list);
          if (problem) at(`${where}: template ${name}.${field}: ${problem}`);
        }
      }
    }
  };
  const predicate = (
    value: SecurityPredicate,
    where: string,
    script?: ScriptScope
  ): void => {
    if (!value || typeof value !== 'object') {
      at(`${where}: predicate missing`);
      return;
    }
    if (value.all || value.any) {
      for (const item of value.all ?? value.any ?? [])
        predicate(item, where, script);
      return;
    }
    if (value.not) {
      predicate(value.not, where, script);
      return;
    }
    if (!SECURITY_SUPPORTED.predicates.includes(value.op ?? ''))
      at(`${where}: unknown op ${String(value.op)}`);
    if (typeof value.path !== 'string') at(`${where}: predicate needs a path`);
    else {
      const problem = script
        ? scriptPathProblem(value.path, script.base)
        : securityPathProblem(value.path);
      if (problem) at(`${where}: ${problem}`);
    }
    if (script) templates(value.value, where, script);
    else longTexts(value.value, where);
    if (value.op === 'anyMatches') {
      const policyValue =
        typeof value.value === 'string' && /^\$\{policy\./.test(value.value);
      const problem = policyValue ? null : securityRegexProblem(value.value);
      if (problem) at(`${where}: ${problem}`);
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

  if (!rawMitigation) at('mitigation is required: every finding gets a plan');
  else if (!entries) at(SECURITY_MITIGATION_NOT_A_LIST);
  else {
    try {
      for (const problem of securityMitigationListProblems(entries))
        atPlace(problem);
    } catch {
      atPlace(SECURITY_MITIGATION_NOT_A_LIST);
    }
    for (const [index, mitigation] of entries.entries()) {
      const label = labelOf(index);
      scope = entries.length === 1 ? '' : `${label}: `;
      declaredParams = (securityOwnMember(mitigation, 'params') ??
        {}) as object;
      const strategy = securityOwnMember(mitigation, 'strategy');
      const former = FORMER_STRATEGIES.get(strategy);
      if (former) atPlace(`${label}.strategy: ${former}`);
      else if (!STRATEGIES.includes(strategy as string))
        atPlace(`${label}.strategy must be one of ${STRATEGIES}`);
      if (custom && strategy !== 'manual' && !custom.allowMitigations)
        at(
          'custom mitigations that are not manual require allowMitigations on the layer'
        );
      if (!mitigation.summary) atPlace(`${label}.summary is required`);
      if (
        !mitigation.manual?.console &&
        !mitigation.manual?.rest &&
        !mitigation.manual?.docs?.length
      )
        atPlace(`${label}.manual needs a console path, REST call, or docs`);
      if (strategy !== 'manual' && !(mitigation.script ?? []).length)
        at('assisted mitigations need a script');
      if (
        strategy !== 'manual' &&
        !(check.tests ?? []).some((test) => test.expect === 'finding')
      )
        at('scriptable mitigations need a finding test');
      const step = (
        value: SecurityScriptStep,
        depth: number,
        variables: Map<string, string>
      ): void => {
        if (!value || typeof value !== 'object') {
          at('script step is not an object');
          return;
        }
        if (!SECURITY_SUPPORTED.script.includes(value.op)) {
          at(`unknown script op ${String(value.op)}`);
          return;
        }
        const root: ScriptScope = { variables };
        const inList: ScriptScope = {
          base: value.op === 'set-in-element' ? value.from : value.in,
          variables,
        };
        if (value.when) predicate(value.when, `script ${value.op}.when`, root);
        for (const [key, path, base] of [
          [
            'path',
            value.path,
            value.op === 'set-in-element' ? value.from : undefined,
          ],
          ['from', value.from, undefined],
          ['in', value.in, undefined],
          ['to', value.op === 'add-element' ? value.to : undefined, undefined],
        ] as const) {
          if (path === undefined) continue;
          const problem = scriptPathProblem(path, base);
          if (problem) at(`script ${value.op}.${key}: ${problem}`);
        }
        const matching = securityOwnMember(value, 'matching') as
          string | undefined;
        if (value.op === 'remove-values' && matching !== undefined) {
          const problem = securityRegexProblem(matching);
          if (problem) at(`script remove-values.matching: ${problem}`);
        }
        for (const key of ['to', 'value', 'values'] as const)
          if (!(value.op === 'add-element' && key === 'to'))
            templates(value[key], `script ${value.op}.${key}`, root);
        if (value.op === 'foreach') {
          if (value.where)
            predicate(value.where, 'script foreach.where', inList);
          if (depth > 0) at('foreach cannot be nested');
          if (!value.in || !value.as) at('foreach needs in and as');
          else if (
            !/^[a-zA-Z]+$/.test(value.as) ||
            ['policy', 'param'].includes(value.as)
          )
            at(
              `foreach name ${String(value.as)} must be letters only and not policy or param`
            );
          const nested = new Map(variables);
          if (value.as && typeof value.in === 'string')
            nested.set(String(value.as), value.in);
          for (const inner of value.do ?? []) step(inner, depth + 1, nested);
        }
        if (value.op === 'assert')
          predicate(value.that, 'script assert.that', root);
        if (value.op === 'set-in-element')
          predicate(value.where, 'script set-in-element.where', inList);
      };
      if (mitigation.script !== undefined && !Array.isArray(mitigation.script))
        atPlace(`${label}.script must be a list`);
      else
        for (const value of mitigation.script ?? []) step(value, 0, new Map());
      for (const [name, specification] of Object.entries(
        (securityOwnMember(mitigation, 'params') ?? {}) as NonNullable<
          SecurityMitigationEntry['params']
        >
      )) {
        if (!['number', 'string', 'boolean'].includes(specification.type))
          at(`parameter ${name}: type must be number, string, or boolean`);
        longTexts(specification.default, `parameter ${name}`);
      }
      for (const precondition of mitigation.preconditions ?? [])
        if (!PRECONDITIONS.includes(precondition.kind))
          at(`unknown precondition kind ${precondition.kind}`);
      if (typeof mitigation.reversible !== 'boolean')
        atPlace(`${label}.reversible must be true or false`);
    }
    scope = '';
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
  for (const [index, mitigation] of (entries ?? []).entries()) {
    const label = labelOf(index);
    if (
      mitigation?.requires?.lib &&
      validVersions.has(`${label}.requires.lib`) &&
      validVersions.has('requires.lib') &&
      compareSecurityVersions(
        mitigation.requires.lib,
        check.requires?.lib ?? '0.0.0'
      ) < 0
    )
      atPlace(`${label}.requires.lib is lower than the check's own`);
    // what this entry needs of the library: its own script, and what the check reads
    const mitigationNeed = maxVersion([
      derivedSecurityMinimum({ ...check, mitigation: [mitigation] }).mitigation,
      derived.check,
    ]);
    if (
      mitigationNeed &&
      validVersions.has('requires.lib') &&
      (!mitigation.requires?.lib ||
        validVersions.has(`${label}.requires.lib`)) &&
      compareSecurityVersions(
        maxVersion([mitigation.requires?.lib, check.requires?.lib]) ?? '0.0.0',
        mitigationNeed
      ) < 0
    )
      atPlace(
        `${entries.length === 1 ? 'mitigation script' : `${label} script`} needs frodo-lib ${mitigationNeed}`
      );
  }
  return problems;
}

export interface LoadSecurityCatalogueOptions {
  layers?: SecurityCatalogueInput[];
  /**
   * The values of the policy that differ, for example the `password`,
   * `session` or `crypto` section with the settings to change. A call merges
   * them on the defaults and then the profile, and refuses a key that is not a
   * key of the policy.
   */
  policy?: Record<string, unknown>;
  versions?: SecurityVersions;
  mode?: 'runtime' | 'author';
  /**
   * Allow the mitigations of checks of customer layers that are not `manual`,
   * for this run. The layer must allow them too (`allowMitigations`); without
   * both, their findings keep a manual plan. The bundled checks need neither.
   */
  allowCustomMitigations?: boolean;
  /**
   * The profile in force: the id of a bundled profile or a profile document;
   * `nist` when left out. A profile that cannot be used refuses the load.
   */
  profile?: SecurityProfileInput;
  /** The day that dated risks are read at, `YYYY-MM-DD`, today or later: a preview. Today when left out. */
  asOf?: string;
  /** What today is, the current time when left out: for tests and replays; `asOf` previews a later day. */
  now?: Date;
}

/**
 * Resolve the versions a catalogue is gated against. Without `versions` the
 * running library version is used. A `versions` object must carry a usable
 * `lib`, and `cli`, when given, must be usable too: the gate never falls open
 * and never blames every check for a bad runtime version.
 *
 * @param versions - The versions the caller supplied, if any.
 * @returns The versions to gate against.
 * @throws FrodoError if a version is missing or not a semantic version.
 */
export function resolveSecurityVersions(
  versions?: SecurityVersions
): SecurityVersions {
  if (versions === undefined || versions === null)
    return { lib: getVersionFromPackage() };
  if (typeof versions !== 'object' || versions.lib === undefined)
    throw new FrodoError(
      'The versions of a security scan need the frodo-lib version in lib'
    );
  if (!isSecurityVersion(versions.lib))
    throw new FrodoError(
      `The frodo-lib version "${String(versions.lib)}" is not a semantic version`
    );
  if (
    versions.cli !== undefined &&
    versions.cli !== null &&
    !isSecurityVersion(versions.cli)
  )
    throw new FrodoError(
      `The frodo-cli version "${String(versions.cli)}" is not a semantic version`
    );
  return versions.cli == null
    ? { lib: versions.lib }
    : { lib: versions.lib, cli: versions.cli };
}

interface UnmetRequirement {
  need: string;
  have: string;
  reason: string;
}

function unmetRequirement(
  requirement: SecurityRequirement | undefined,
  versions: SecurityVersions
): UnmetRequirement | null {
  if (
    requirement?.lib &&
    !securityVersionAtLeast(versions.lib, requirement.lib)
  )
    return {
      need: `frodo-lib >= ${requirement.lib}`,
      have: `frodo-lib ${versions.lib}`,
      reason: `needs frodo-lib >= ${requirement.lib}`,
    };
  if (requirement?.cli) {
    // A check that needs a frodo-cli version cannot be proven to run on an
    // unknown one: it is not loaded and the reason says so.
    if (!versions.cli)
      return {
        need: `frodo-cli >= ${requirement.cli}`,
        have: 'frodo-cli version not supplied',
        reason: `needs frodo-cli >= ${requirement.cli}, and no frodo-cli version was supplied`,
      };
    if (!securityVersionAtLeast(versions.cli, requirement.cli))
      return {
        need: `frodo-cli >= ${requirement.cli}`,
        have: `frodo-cli ${versions.cli}`,
        reason: `needs frodo-cli >= ${requirement.cli}`,
      };
  }
  return null;
}

function normalizeSecurityCatalogue(
  input: SecurityCatalogueInput
): SecurityCatalogueDocument {
  if (
    input &&
    typeof input === 'object' &&
    !Array.isArray((input as SecurityCatalogueDocument).checks) &&
    Object.hasOwn(input, 'id') &&
    Object.hasOwn(input, 'evaluate') &&
    Object.hasOwn(input, 'mitigation')
  ) {
    // an id that is no text names no layer: the check is refused for it
    const id = securityCheckIdText(input);
    return {
      schema: 1,
      catalogue: `custom:${id}`,
      namespace: id.split('.')[0],
      checks: [input as SecurityCheck],
    };
  }
  return input as SecurityCatalogueDocument;
}

function failureText(error: unknown): string {
  try {
    return error instanceof Error ? error.message : String(error);
  } catch {
    return 'an error that cannot be printed';
  }
}

/**
 * Copy a customer layer through JSON, which is also the proof that it is plain
 * data: a property that throws when read, a revoked proxy, a circular layer or
 * a value that JSON cannot hold becomes a problem of the layer, never an
 * exception of the caller. Everything after this works on the copy, so that what
 * is validated is what is hashed.
 */
function plainSecurityLayer(
  layer: unknown,
  index: number
): { document: SecurityCatalogueDocument | undefined } | { failure: string } {
  try {
    const text = JSON.stringify(layer);
    // undefined, a function and a symbol have no JSON form: not an object, and
    // nothing of it is read again (a function may have a throwing property)
    if (text === undefined) return { document: undefined };
    return {
      document: normalizeSecurityCatalogue(JSON.parse(text)),
    };
  } catch (error) {
    let name = `layer ${index}`;
    try {
      const declared = (layer as { catalogue?: unknown } | null)?.catalogue;
      if (typeof declared === 'string' && declared) name = declared;
    } catch {
      // the name of a layer that throws on read stays its position
    }
    return {
      failure: `${name}: the layer is not plain JSON data (${failureText(error)})`,
    };
  }
}

/**
 * List the checks that the bundled catalogue and the customer layers declare,
 * loaded or not, read from a plain copy of each layer. A layer that cannot be
 * copied declares none: it is reported as a problem by
 * {@link loadSecurityCatalogue}.
 *
 * @param layers - The customer layers.
 * @returns The declared checks.
 */
export function declaredSecurityChecks(
  layers: SecurityCatalogueInput[] = []
): SecurityCheck[] {
  return checksOfLayers(plainSecurityLayers(layers));
}

/**
 * What a profile and a policy are checked against, read from one plain copy of
 * each layer: the checks that the bundled catalogue and the layers declare, and
 * the namespaces of the layers, under which the policy may hold keys of its own.
 *
 * @internal
 * @param layers - The customer layers.
 * @returns The declared checks and the namespaces.
 */
export function securityLayerContext(layers: SecurityCatalogueInput[] = []): {
  checks: SecurityCheck[];
  namespaces: Set<string>;
} {
  const entries = plainSecurityLayers(layers);
  return {
    checks: checksOfLayers(entries),
    namespaces: namespacesOfLayers(entries),
  };
}

type PlainLayer = ReturnType<typeof plainSecurityLayer>;

/** The bundled catalogue and a plain copy of each customer layer. */
function plainSecurityLayers(layers: SecurityCatalogueInput[]): PlainLayer[] {
  return [
    { document: BUILTIN_SECURITY_CATALOGUE },
    ...layers.map((layer, position) => plainSecurityLayer(layer, position + 1)),
  ];
}

/** Every check that the layers declare. */
function checksOfLayers(entries: PlainLayer[]): SecurityCheck[] {
  return entries.flatMap((entry) => {
    const checks = securityHasOwn(entry, 'document')
      ? (entry.document as SecurityCatalogueDocument | undefined)?.checks
      : undefined;
    return Array.isArray(checks) ? checks.filter(Boolean) : [];
  });
}

/** The namespaces of the customer layers. */
function namespacesOfLayers(entries: PlainLayer[]): Set<string> {
  return new Set(
    entries.slice(1).flatMap((entry) => {
      const namespace = securityHasOwn(entry, 'document')
        ? securityOwnMember(entry.document, 'namespace')
        : undefined;
      return typeof namespace === 'string' && namespace ? [namespace] : [];
    })
  );
}

/** Load bundled and custom data layers, applying version and safety gates. */
export function loadSecurityCatalogue(
  options: LoadSecurityCatalogueOptions = {}
): SecurityLoadedCatalogue {
  assertSecurityOptionNames(options);
  const { layers = [], policy, versions: suppliedVersions } = options;
  // read as own members: a prototype names no mode, opt-in, profile or day
  const mode =
    securityOwnMember(options, 'mode') === 'author' ? 'author' : 'runtime';
  const profileInput = securityOwnMember(options, 'profile');
  const asOf = securityOwnMember(options, 'asOf') as string | undefined;
  const now = securityOwnMember(options, 'now') as Date | undefined;
  const versions = resolveSecurityVersions(suppliedVersions);
  const { day } = securityEvaluationDay(asOf, now ?? new Date());
  const problems: string[] = [];
  // copied once: what the profile is checked against is what is loaded
  const entries = plainSecurityLayers(layers);
  const profile: ResolvedSecurityProfile = resolveSecurityProfile(
    profileInput,
    {
      checks: checksOfLayers(entries),
      namespaces: namespacesOfLayers(entries),
      versions,
    }
  );
  /** The risk of each check before any date, as its definition holds it. */
  const floors = new Map<string, SecurityCheck>();
  const loadedLayers: SecurityCatalogueLayer[] = [];
  const notLoaded: SecurityNotLoaded[] = [];
  const disabled: SecurityDisabledCheck[] = [];
  const overridden: SecurityOverriddenCheck[] = [];
  let checks: SecurityCheck[] = [];
  // a validation simulates every mitigation, and writes nothing
  const runAllows =
    securityOwnMember(options, 'allowCustomMitigations') === true ||
    mode === 'author';
  // Every id any earlier layer declared, loaded or not and disabled or not: a
  // later layer can never define it again.
  const definedIds = new Set<string>();
  const bundledNamespaces = new Set(
    BUILTIN_SECURITY_CATALOGUE.checks.map((check) => check.id.split('.')[0])
  );

  for (const [index, entry] of entries.entries()) {
    if (securityHasOwn(entry, 'failure')) {
      problems.push(entry.failure);
      continue;
    }
    const document = entry.document;
    if (!document || typeof document !== 'object') {
      problems.push(`layer ${index}: catalogue layer is not an object`);
      continue;
    }
    const layerName =
      typeof document.catalogue === 'string' && document.catalogue
        ? document.catalogue
        : `layer ${index}`;
    if (document.schema !== undefined && document.schema !== 1) {
      problems.push(`${layerName}: the schema of a layer must be 1`);
      continue;
    }
    if (!Array.isArray(document.checks)) {
      problems.push(`${layerName}: checks must be an array`);
      continue;
    }
    const custom =
      index === 0
        ? false
        : {
            allowMitigations:
              securityOwnMember(document, 'allowMitigations') === true,
          };
    if (custom && securityHasOwn(document, 'allowAutomatic'))
      problems.push(
        `${layerName}: the member allowAutomatic is now allowMitigations`
      );
    const origin = custom ? 'custom' : 'frodo';
    const namespace = securityOwnMember(document, 'namespace') as
      string | undefined;
    if (custom && !namespace) {
      problems.push(
        `${layerName}: customer layers need a namespace for check ids`
      );
      continue;
    }
    if (custom && typeof namespace !== 'string') {
      problems.push(`${layerName}: the namespace of a layer must be a text`);
      continue;
    }
    if (custom && bundledNamespaces.has(namespace as string)) {
      problems.push(
        `${layerName}: the namespace "${namespace}" belongs to the bundled catalogue; choose a namespace of your own`
      );
      continue;
    }
    const sha256 = createHash('sha256')
      .update(JSON.stringify(document))
      .digest('hex');
    // the ids that the checks hold themselves; only a text is an id
    const declaredIds = document.checks.map((candidate) =>
      securityOwnMember(candidate, 'id')
    );
    const idCounts = new Map<string, number>();
    for (const id of declaredIds)
      if (typeof id === 'string') idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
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
          // At run time a layer that allows no mitigation makes no check
          // invalid: the mitigations become manual below, so that the check
          // still finds. A validation reports it.
          custom: custom && {
            allowMitigations: custom.allowMitigations || mode === 'runtime',
          },
          namespace,
          policy,
        });
        const id = securityCheckIdText(original);
        if (definedIds.has(id) || (idCounts.get(id) ?? 0) > 1)
          found.push(`${id}: already defined by an earlier check`);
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
            id,
            scope: 'check',
            layer: layerName,
            reason: `uses unsupported ${[...new Set(unsupported)].join(', ')}`,
          });
          continue;
        }
        if (found.length) {
          if (mode === 'runtime')
            notLoaded.push({
              id,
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
            reason: unmet.reason,
            need: unmet.need,
            have: unmet.have,
          });
          continue;
        }

        // the check is valid: its mitigation is a list of entries
        const entries = securityMitigationEntriesOf(original);
        const documentationReferences = [
          ...new Set([
            ...(original.guide ?? []),
            ...entries.flatMap((entry) => entry.manual?.docs ?? []),
          ]),
        ];
        let check: SecurityCheck = {
          ...original,
          origin,
          familyLabel: securityFamilyLabel(original.family),
          component: securityComponentOfSource(original.read),
          ...(documentationReferences.length
            ? {
                documentation: documentationReferences.map(
                  resolveSecurityDocumentation
                ),
              }
            : {}),
        };
        // an entry whose requirements are not met, or that is not manual in a
        // check of a customer layer that the layer and the run did not both
        // allow, becomes a manual entry: the others keep what they are
        const mitigation = entries.map((entry): SecurityMitigationEntry => {
          const mitigationUnmet = unmetRequirement(entry.requires, versions);
          const manual = securityOwnMember(entry, 'strategy') === 'manual';
          const customDisabled =
            custom !== false && !(custom.allowMitigations && runAllows);
          if (manual || !(mitigationUnmet || customDisabled)) return entry;
          const reasons: string[] = [];
          if (customDisabled)
            reasons.push(
              'custom mitigation is disabled: it needs allowMitigations on the layer and allowCustomMitigations on the run'
            );
          if (mitigationUnmet)
            reasons.push(`the mitigation ${mitigationUnmet.reason}`);
          reasons.push('findings retain a manual plan');
          notLoaded.push({
            id: original.id,
            scope: 'mitigation',
            layer: layerName,
            // an entry of a list of several says which level it is
            reason:
              (entries.length > 1 ? `level ${entry.level}: ` : '') +
              reasons.join('; '),
            ...(mitigationUnmet
              ? { need: mitigationUnmet.need, have: mitigationUnmet.have }
              : {}),
          });
          return {
            ...entry,
            strategy: 'manual',
            script: [],
            degraded: {
              was: entry.strategy,
              customMitigationDisabled: customDisabled,
              ...(mitigationUnmet
                ? { need: mitigationUnmet.need, have: mitigationUnmet.have }
                : {}),
            },
          };
        });
        check = { ...check, mitigation };
        floors.set(check.id, check);
        // the date is applied here: the evaluator has no clock
        const dated = securityProfileRisk(profile, check, day);
        check = { ...check, risk: dated.risk };
        if (dated.riskDates) check.riskDates = dated.riskDates;
        else delete check.riskDates;
        loaded.push(check);
      } catch (error) {
        const reason = `malformed definition: ${failureText(error)}`;
        if (mode === 'author')
          problems.push(
            `${layerName}: ${securityCheckIdText(original)}: ${reason}`
          );
        else
          notLoaded.push({
            id: securityCheckIdText(original),
            scope: 'check',
            layer: layerName,
            reason,
          });
      }
    }
    checks = checks.concat(loaded);
    for (const id of declaredIds)
      if (typeof id === 'string') definedIds.add(id);
    if (custom) {
      if (document.disable !== undefined && !Array.isArray(document.disable)) {
        problems.push(`${layerName}: disable must be an array`);
      }
      const disableIds = Array.isArray(document.disable)
        ? document.disable
        : [];
      for (const id of disableIds) {
        if (typeof id !== 'string')
          problems.push(
            `${layerName}: disable must list the ids of checks as text`
          );
        else if (!definedIds.has(id))
          problems.push(`${layerName}: disable names unknown check ${id}`);
        else if (!disabled.some((entry) => entry.id === id))
          disabled.push({ id, layer: layerName });
      }
      checks = checks.filter((check) => !disableIds.includes(check.id));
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
          if (!definedIds.has(id))
            problems.push(`${layerName}: override names unknown check ${id}`);
          continue;
        }
        for (const key of Object.keys(override))
          if (key !== 'risk')
            problems.push(`${layerName}: override may only change risk`);
        if (override.risk) {
          if (!RISKS.includes(override.risk))
            problems.push(`${layerName}: override has invalid risk`);
          // an override ends the dates of its check, also when it gives the
          // risk that the check has today
          else if (
            override.risk !== target.risk ||
            securityOwnMember(target, 'riskDates')
          ) {
            overridden.push({
              id,
              layer: layerName,
              oldRisk: target.risk,
              newRisk: override.risk,
              ...(securityOwnMember(target, 'riskDates')
                ? { endsSchedule: target.schedule }
                : {}),
            });
            target.risk = override.risk;
            target.riskOverriddenBy = layerName;
            delete target.riskDates;
          }
        }
      }
    }
    loadedLayers.push({
      name: layerName,
      origin,
      checks: loaded.length,
      declared: document.checks?.length ?? 0,
      sha256,
    });
  }
  const selected = checks.filter((check) =>
    securityProfileSelects(profile, check)
  );
  const overriddenIds = new Set(overridden.map((entry) => entry.id));
  return {
    checks: selected,
    layers: loadedLayers,
    problems,
    notLoaded,
    disabled,
    overridden,
    evaluatedOn: day,
    profile: {
      id: profile.id,
      origin: profile.origin,
      sha256: profile.sha256,
      title: profile.title,
      ...(profile.basis === undefined ? {} : { basis: profile.basis }),
      lowered: securityLoweredChecks(
        profile,
        selected
          .filter((check) => !overriddenIds.has(check.id))
          .map((check) => floors.get(check.id) as SecurityCheck),
        day
      ),
      notRun: checks
        .filter((check) => !securityProfileSelects(profile, check))
        .map((check) => check.id),
    },
    profiles: structuredClone([...BUILTIN_SECURITY_PROFILES]),
  };
}
