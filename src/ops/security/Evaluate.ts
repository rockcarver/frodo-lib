import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { FrodoError } from '../FrodoError';
import { securityComponentOfSource } from './Components';
import {
  SECURITY_DEFAULT_LEVEL,
  SECURITY_NO_MITIGATION_AT_LEVEL,
  securityHardStopPreconditions,
  securityMitigationEntries,
  securityMitigationEntriesOf,
} from './Levels';
import { securityReadHash, securityReadMap, securityReadOf } from './ReadHash';
import {
  boundedSecurityText,
  compileSecurityRegex,
  safeSecurityEvidenceValue,
  safeSecurityPlanValue,
  securityHasOwn,
  securityOwnMember,
  securityOwnText,
  securityOwnTexts,
  securityPathProblem,
  securityRegexTest,
} from './Safety';
import type {
  SecurityCapability,
  SecurityCheck,
  SecurityComponent,
  SecurityDeployment,
  SecurityEvidenceList,
  SecurityEvidenceMatching,
  SecurityFinding,
  SecurityMitigation,
  SecurityMitigationEntry,
  SecurityMitigationPlan,
  SecurityNotApplicableCheck,
  SecurityPredicate,
  SecurityResolvedWrite,
  SecurityRisk,
  SecurityScriptStep,
  SecuritySourceFailure,
  SecuritySourceName,
  SecuritySourceReader,
  SecuritySubject,
  SecuritySubjectData,
} from './SecurityTypes';
import { securityStrategyOf } from './Writers';

const RISK_ORDER: SecurityRisk[] = [
  'critical',
  'high',
  'medium',
  'low',
  'review',
  'info',
];

export const SECURITY_SUPPORTED = {
  sources: [
    'authn-settings',
    'session-service',
    'oauth2-provider',
    'oauth2-clients',
    'password-policy',
    'journeys',
    'idm-access',
    'env-certificates',
    'oauth2-jwks',
    'saml-entities',
    'secret-mappings',
    'secret-mapping-targets',
  ] as SecuritySourceName[],
  evaluate: ['property', 'each', 'lacks', 'select'],
  predicates: [
    'eq',
    'ne',
    'gt',
    'lt',
    'in',
    'absent',
    'present',
    'containsAny',
    'anyMatches',
  ],
  script: [
    'set',
    'remove-values',
    'add-element',
    'set-in-element',
    'foreach',
    'assert',
  ],
  features: ['schedule'],
};

type DataObject = Record<string, unknown>;
type Scope = Record<string, unknown>;
type SourceResult =
  | { ok: true; data: unknown }
  | { ok: false; failure: SecuritySourceFailure }
  | { ok: false; notApplicable: string };

function isObject(value: unknown): value is DataObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as AsyncIterable<unknown>)[Symbol.asyncIterator] ===
      'function'
  );
}

function unwrap(value: unknown): unknown {
  return isObject(value) && Object.hasOwn(value, 'value') ? value.value : value;
}

/**
 * A source answered with data that does not have the shape a check needs, for
 * example a text where a list was expected. The scan reports the check as not
 * evaluated, with the check named, instead of aborting.
 */
export class SecurityShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecurityShapeError';
  }
}

/**
 * The member under which a source says what of its answer it could not read:
 * the paths, and why. A check that reads one of them is reported as
 * unreadable, never as run without a finding; a check that reads none of them,
 * and a predicate that is not reached, are not touched.
 */
export const SECURITY_UNREAD: unique symbol = Symbol('securityUnread');

/** What the member {@link SECURITY_UNREAD} of a source's answer holds. */
export interface SecurityUnread {
  paths: readonly string[];
  reason: string;
}

/**
 * A source is not offered by this deployment (for example the OAuth2 clients
 * of the root realm of a Cloud tenant). It is neither a failed read nor an
 * empty list: the scan lists the source and its checks as not applicable.
 */
export class SecuritySourceNotApplicableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecuritySourceNotApplicableError';
  }
}

function failureText(error: unknown): string {
  try {
    const text = String(error instanceof Error ? error.message : error);
    return text.length > 300 ? `${text.slice(0, 300)}...` : text;
  } catch {
    return 'The source failed with an error that cannot be printed';
  }
}

function lastGoodCookieOf(error: unknown): string | undefined {
  try {
    const cookie = (error as { lastGoodCookie?: unknown })?.lastGoodCookie;
    return typeof cookie === 'string' && cookie ? cookie : undefined;
  } catch {
    return undefined;
  }
}

function isNotApplicable(error: unknown): error is Error {
  try {
    return error instanceof SecuritySourceNotApplicableError;
  } catch {
    return false;
  }
}

/** The list at a path: absent or null is an empty list, anything else must be a list. */
function listAt(data: unknown, path: string): unknown[] {
  const value = securityGet(data, path);
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value))
    throw new SecurityShapeError(`The value at "${path}" is not a list`);
  return value;
}

function sha(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Evidence as it enters a fingerprint: a list of scalar values is sorted, so
 * that a tenant that returns the same values in another order does not turn a
 * known finding into a reopened one.
 */
function sortedForFingerprint(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(sortedForFingerprint);
    return items.every((item) => item === null || typeof item !== 'object')
      ? items.sort((left, right) => {
          const a = JSON.stringify(left) ?? '';
          const b = JSON.stringify(right) ?? '';
          return a < b ? -1 : a > b ? 1 : 0;
        })
      : items;
  }
  if (isObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        sortedForFingerprint(item),
      ])
    );
  return value;
}

/** Read a dot-separated property path from exported configuration data. */
export function securityGet(data: unknown, path: string): unknown {
  if (path === '.') return data;
  // Only own properties are read, so a path cannot reach `constructor` or other
  // inherited members. A `{ value }` wrapper is removed at every step, the
  // last one included.
  return unwrap(
    path.split('.').reduce((value: unknown, key) => {
      if (value == null) return undefined;
      const holder = unwrap(value);
      return holder !== null &&
        typeof holder === 'object' &&
        Object.hasOwn(holder, key)
        ? (holder as DataObject)[key]
        : undefined;
    }, data)
  );
}

/** Deep merge policy overrides without merging arrays. */
export function deepMergeSecurityPolicy(
  base: DataObject,
  overrides: DataObject
): DataObject {
  const output = { ...base };
  for (const [key, value] of Object.entries(overrides)) {
    if (securityPathProblem(key))
      throw new Error(`Unsafe object key in configuration data: ${key}`);
    output[key] = isObject(value)
      ? deepMergeSecurityPolicy(
          isObject(base[key]) ? (base[key] as DataObject) : {},
          value
        )
      : value;
  }
  return output;
}

/** The most entries of a list of a policy, and the most characters of one. */
const POLICY_LIST_MAX_ITEMS = 500;
const POLICY_TEXT_MAX_LENGTH = 200;

/** Whether a value is a list of different, non-empty texts within the bounds. */
function isPolicyList(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length <= POLICY_LIST_MAX_ITEMS &&
    value.every(
      (item) =>
        typeof item === 'string' &&
        item !== '' &&
        item.length <= POLICY_TEXT_MAX_LENGTH
    ) &&
    new Set(value).size === value.length
  );
}

/**
 * Compare a policy with the defaults it overrides, strictly: a value whose
 * default is a number, text or boolean must have the same type (a number must
 * be finite), a list must be a list of at most 500 different, non-empty texts
 * of at most 200 characters, a section must stay a section, and a section of
 * the library takes no key of its own. At the top, a key that the defaults do
 * not have is refused unless it is the namespace of a layer of the call, where
 * a customer keeps keys of their own.
 *
 * @param policy - The merged policy.
 * @param defaults - The shipped defaults.
 * @param options - The namespaces of the layers, and whether a key that is not a key of the policy is named (a call that writes says nothing that its caller wrote); `prefix` is left out by callers.
 * @returns One problem for each value that cannot be used.
 */
export function securityPolicyProblems(
  policy: DataObject,
  defaults: DataObject,
  {
    namespaces = new Set<string>(),
    nameKeys = true,
    prefix = '',
  }: {
    namespaces?: ReadonlySet<string>;
    nameKeys?: boolean;
    prefix?: string;
  } = {}
): string[] {
  const problems: string[] = [];
  for (const key of Object.keys(policy)) {
    if (Object.hasOwn(defaults, key)) continue;
    if (prefix === '' && namespaces.has(key)) continue;
    // the key is text of the caller: cut and masked like every such text
    problems.push(
      `${nameKeys ? `policy ${prefix}${boundedSecurityText(key).slice(0, 100)}` : 'a key of the policy'} is not a key of the policy; a key of your own stands under the namespace of your layer`
    );
  }
  for (const [key, expected] of Object.entries(defaults)) {
    const actual = policy[key];
    const name = `${prefix}${key}`;
    if (isObject(expected)) {
      if (isObject(actual))
        problems.push(
          ...securityPolicyProblems(actual, expected, {
            nameKeys,
            prefix: `${name}.`,
          })
        );
      else if (actual !== undefined)
        problems.push(`policy ${name} must be an object`);
    } else if (Array.isArray(expected)) {
      if (!isPolicyList(actual))
        problems.push(
          `policy ${name} must be a list of texts: at most ${POLICY_LIST_MAX_ITEMS} different, non-empty texts of at most ${POLICY_TEXT_MAX_LENGTH} characters`
        );
    } else if (typeof expected === 'number') {
      if (typeof actual !== 'number' || !Number.isFinite(actual))
        problems.push(`policy ${name} must be a number`);
    } else if (typeof actual !== typeof expected) {
      problems.push(`policy ${name} must be of type ${typeof expected}`);
    }
  }
  return problems;
}

/** Set a dot-separated property path on a copy of configuration data. */
export function securitySetPath(
  data: unknown,
  path: string,
  value: unknown
): void {
  const pathProblem = securityPathProblem(path);
  if (pathProblem)
    throw new Error(`Unsafe mitigation write path: ${pathProblem}`);
  const keys = path.split('.');
  let current = data as DataObject;
  for (const key of keys.slice(0, -1)) {
    if (!Object.hasOwn(current, key) || !isObject(current[key]))
      current[key] = Object.create(null) as DataObject;
    current = current[key] as DataObject;
    if (Object.hasOwn(current, 'value') && isObject(current.value))
      current = current.value;
  }
  const last = keys.at(-1);
  if (!last) throw new Error('A mitigation write needs a non-empty path');
  const existing = current[last];
  if (isObject(existing) && Object.hasOwn(existing, 'value'))
    existing.value = value;
  else current[last] = value;
}

/**
 * Replace the `${name.field}` templates of a script value. With `output` the
 * value is going into a plan, and what a template takes from the data (an item
 * of a `foreach`, but also the policy and the parameters, whose values are
 * scalars) is bounded and masked like evidence: text is cut and the user info
 * of its URLs is masked. A template copies one text, number or boolean: an
 * object or a list is not copied (`[object omitted]`), because a field of the
 * allow-list holds a scalar and what a tenant stores under it beyond that is
 * not for a report. Without `output` the value is only compared, and stays as
 * it is. With `strict` (a value that is going to be written, not reported) a
 * template inside a text must find one text, number or boolean: a text that
 * would hold `undefined`, `null` or `[object Object]` is refused, not written.
 */
function resolve(
  value: unknown,
  scope: Scope,
  output = false,
  strict = false
): unknown {
  if (Array.isArray(value))
    return value.map((item) => resolve(item, scope, output, strict));
  if (isObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        resolve(item, scope, output, strict),
      ])
    );
  if (typeof value !== 'string') return value;
  const take = (name: string, path: string | undefined): unknown => {
    const found = path ? securityGet(scope[name], path) : scope[name];
    if (!output) return found;
    return found !== null && typeof found === 'object'
      ? '[object omitted]'
      : safeSecurityEvidenceValue(found);
  };
  const whole = value.match(/^\$\{([a-zA-Z]+)(?:\.([^}]+))?\}$/);
  if (whole && Object.hasOwn(scope, whole[1])) return take(whole[1], whole[2]);
  return value.replace(
    /\$\{([a-zA-Z]+)(?:\.([^}]+))?\}/g,
    (match, name: string, path: string | undefined) => {
      if (!Object.hasOwn(scope, name)) return match;
      const found = take(name, path);
      if (
        strict &&
        (found === null || ['object', 'undefined'].includes(typeof found))
      )
        throw new SecurityShapeError(
          `The template ${match} in a text finds no single text, number or boolean`
        );
      return String(found);
    }
  );
}

function testPredicate(
  predicate: SecurityPredicate,
  data: unknown,
  scope: Scope
): boolean {
  if (predicate.all)
    return predicate.all.every((item) => testPredicate(item, data, scope));
  if (predicate.any)
    return predicate.any.some((item) => testPredicate(item, data, scope));
  if (predicate.not) return !testPredicate(predicate.not, data, scope);
  const unread = (data as { [SECURITY_UNREAD]?: SecurityUnread } | null)?.[
    SECURITY_UNREAD
  ];
  if (unread?.paths.includes(predicate.path ?? '.'))
    throw new SecurityShapeError(unread.reason);
  const actual = securityGet(data, predicate.path ?? '.');
  const expected = resolve(predicate.value, scope);
  switch (predicate.op) {
    case 'eq':
      return actual === expected;
    case 'ne':
      return actual !== expected;
    case 'gt':
      return typeof actual === 'number' && actual > Number(expected);
    case 'lt':
      return typeof actual === 'number' && actual < Number(expected);
    case 'in':
      return Array.isArray(expected) && expected.includes(actual);
    case 'absent':
      return actual === undefined || actual === null;
    case 'present':
      return actual !== undefined && actual !== null;
    case 'containsAny':
      return (
        Array.isArray(actual) &&
        Array.isArray(expected) &&
        expected.some((item) => actual.includes(item))
      );
    case 'anyMatches': {
      const expression = compileSecurityRegex(expected);
      const values = Array.isArray(actual)
        ? actual
        : actual == null
          ? []
          : [actual];
      return values.some((item) => securityRegexTest(expression, item));
    }
    default:
      throw new Error(`Unknown predicate operator: ${String(predicate.op)}`);
  }
}

function collectPredicateCapabilities(
  predicate: SecurityPredicate | undefined,
  capabilities: SecurityCapability[]
): void {
  if (!predicate) return;
  if (predicate.all || predicate.any) {
    for (const item of predicate.all ?? predicate.any ?? [])
      collectPredicateCapabilities(item, capabilities);
    return;
  }
  if (predicate.not) {
    collectPredicateCapabilities(predicate.not, capabilities);
    return;
  }
  if (predicate.op)
    capabilities.push({ kind: 'predicates', name: predicate.op });
}

/** List every evaluator and mitigation capability used by a check. */
export function securityCapabilitiesOf(check: SecurityCheck): {
  check: SecurityCapability[];
  mitigation: SecurityCapability[];
} {
  const capabilities: SecurityCapability[] = [
    { kind: 'sources', name: check.read },
    { kind: 'evaluate', name: check.evaluate?.type },
    // a library without the feature would read the check without its dates
    ...(securityOwnMember(check, 'schedule') !== undefined
      ? [{ kind: 'features', name: 'schedule' } as const]
      : []),
  ];
  if (check.evaluate?.type === 'property')
    collectPredicateCapabilities(check.evaluate, capabilities);
  else {
    collectPredicateCapabilities(check.evaluate?.where, capabilities);
    collectPredicateCapabilities(check.evaluate?.then, capabilities);
  }
  const mitigation: SecurityCapability[] = [];
  const walkStep = (step: SecurityScriptStep): void => {
    mitigation.push({ kind: 'script', name: step.op });
    collectPredicateCapabilities(step.where, mitigation);
    collectPredicateCapabilities(step.when, mitigation);
    collectPredicateCapabilities(step.that, mitigation);
    for (const nested of step.do ?? []) walkStep(nested);
  };
  // the scripts of every entry: a mitigation that is not a list of entries has none, and is a problem of the loader
  for (const entry of securityMitigationEntries(
    securityOwnMember(check, 'mitigation')
  ) ?? [])
    for (const step of (securityOwnMember(entry, 'script') as
      SecurityScriptStep[] | undefined) ?? [])
      walkStep(step);
  return { check: capabilities, mitigation };
}

/**
 * What the evaluation of a check holds about one finding at the moment it is
 * made: the live data the finding was made from, which a report never carries.
 * It is for a caller that plans the mitigation of the finding on the data that
 * is there now, and it is not part of any result.
 */
export interface SecurityFindingCapture {
  /** The finding as it enters the result; its `id` is the short form, before ids that collide are made longer. */
  finding: SecurityFinding;
  check: SecurityCheck;
  /** The whole subject id: the finding shows it cut. */
  subjectId: string;
  /** The data the mitigation plan of the finding is resolved from (for an `each` check the one element, otherwise the whole answer of the source). It is the live object of the source: copy it before you change it. */
  data: unknown;
  /** The resolved parameters of the mitigation. */
  params: Record<string, unknown>;
  /** The digest that the id of the finding is cut from, in upper case hex. */
  digest: string;
}

/** The sentence of the refusal of a NUL character in a part of the recipe of a finding id. */
const NUL_IN_ID_PART =
  'A finding id cannot be made from a check id, a realm or a subject type that holds a NUL character';

/** The sentence that reports a check whose source belongs to no component. */
const NO_COMPONENT = 'The source of the check has no component';

/** The character that joins the parts of the recipe of a finding id. */
const NUL = '\u0000';

const holdsNul = (text: string): boolean => text.includes(NUL);

/** What the id of a finding is derived from. */
export interface SecurityFindingDigestInput {
  /** The component of the source of the check. */
  component: SecurityComponent;
  /** The id of the check. */
  check: string;
  /** The realm exactly as the engine was given it (`alpha` and `/alpha` are two texts); absent for a component that has no realm. */
  realm?: string;
  subjectType: string;
  /** The whole subject id, not the cut one a report shows. */
  subjectId: string;
}

/**
 * The digest that the id of a finding is cut from: SHA-256, in upper case hex,
 * of the component, the check id, the realm, the subject type and the whole
 * subject id, joined with a NUL character in that order. The subject id, which
 * can be any text, comes last, and the other four parts must not hold a NUL
 * character: one that does is refused before anything is hashed, because with
 * one in it two different inputs could be joined into the same text. So the
 * joined text can be split in one way only. The component is one of a closed
 * set of words. A realm that is not there counts as the empty text, and the
 * realm is hashed as it is given: nothing here turns `alpha` into `/alpha`, and
 * `/Alpha` and `/alpha` are two realms. This is the only place that knows the
 * recipe: changing it changes every finding id.
 *
 * @internal
 * @param input - What the id is derived from.
 * @returns The digest, 64 characters of upper case hex.
 * @throws FrodoError if the check id, the realm or the subject type holds a NUL character.
 */
export function securityFindingDigest({
  component,
  check,
  realm,
  subjectType,
  subjectId,
}: SecurityFindingDigestInput): string {
  if ([component, check, realm ?? '', subjectType].some(holdsNul))
    throw new FrodoError(NUL_IN_ID_PART);
  return sha(
    [component, check, realm ?? '', subjectType, subjectId].join(NUL)
  ).toUpperCase();
}

/** How many characters of the digest the short form of a finding id holds. */
export const SECURITY_SHORT_ID_DIGITS = 8;

/**
 * The short form of the id of a finding: `SEC-<family>-` and the first
 * characters of its digest. The only place that writes the form of an id.
 *
 * @internal
 * @param family - The family of the check of the finding.
 * @param digest - The digest of the finding, as {@link securityFindingDigest} returns it.
 * @returns The short id.
 */
export function securityFindingShortId(family: string, digest: string): string {
  return `SEC-${family}-${digest.slice(0, SECURITY_SHORT_ID_DIGITS)}`;
}

/**
 * Whether an id is the id that a finding of this family and digest has: the
 * short form, or a longer form of the same digest (a finding whose short id
 * collides with another's gets a longer one). Only an id that starts like the
 * digest is matched, so an id of another finding that merely collides with this
 * one does not match.
 */
export function securityFindingIdMatches(
  id: string,
  family: string,
  digest: string
): boolean {
  const prefix = `SEC-${family}-`;
  if (!id.startsWith(prefix)) return false;
  const tail = id.slice(prefix.length);
  return tail.length >= SECURITY_SHORT_ID_DIGITS && digest.startsWith(tail);
}

/** The characters of the digest that the longer id of a colliding finding starts with, and how many it gains each time that it still collides. */
const LONG_ID_DIGITS = 12;
const LONG_ID_STEP = 4;

/**
 * The ids that a run gives to its findings once the ones that collide are made
 * longer. A finding whose short id another finding of the run has too gets the
 * stem of its id (`SEC-<family>-`) and the first 12 characters of its digest,
 * and four more at a time until no other finding of the run has that id. The
 * ids are looked at in the order of the findings, and a finding looks at the
 * ids that the findings before it already have. A finding that no other finding
 * collides with keeps its id. The digest is asked for only by a finding that
 * collides. An id can never be longer than its digest, so findings whose
 * digests are alike all the way keep one id and the work ends.
 *
 * One function, for the scan that makes the ids and for the search that has to
 * give a candidate the id that the scan would give it.
 *
 * @internal
 * @param findings - The short id and the digest of each finding of the run, in the order of the findings.
 * @returns The id of each finding, in the same order. The input is not changed.
 */
export function extendCollidingSecurityIds(
  findings: ReadonlyArray<{ id: string; digest: () => string }>
): string[] {
  const ids = findings.map((finding) => finding.id);
  const collisions = new Map<string, number>();
  for (const id of ids) collisions.set(id, (collisions.get(id) ?? 0) + 1);
  findings.forEach((finding, index) => {
    if ((collisions.get(finding.id) ?? 0) < 2) return;
    const digest = finding.digest();
    const stem = finding.id.slice(0, -SECURITY_SHORT_ID_DIGITS);
    let length = LONG_ID_DIGITS;
    let extended = `${stem}${digest.slice(0, length)}`;
    while (
      length < digest.length &&
      ids.some((other, at) => at !== index && other === extended)
    ) {
      length += LONG_ID_STEP;
      extended = `${stem}${digest.slice(0, length)}`;
    }
    ids[index] = extended;
  });
  return ids;
}

/** The most plans that a finding lists: a check has at most five levels. */
const MITIGATION_PLANS_MAX = 5;

/** The sentence for a finding whose plans cannot be read as a list of plans. */
const NOT_A_LIST_OF_PLANS =
  'The mitigation of a finding must be a list of one to five plans, each with its own level, in the order of the levels';

/** Whether a value is an object that is not a list and not a proxy. */
const isPlainObject = (value: unknown): value is object =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  !types.isProxy(value);

/**
 * The plans that a finding lists, read as the data that they must be: a finding
 * that is not a proxy, holding a list (not a proxy) of one to five entries,
 * every entry an object that has itself a `level` that is a whole number from 1
 * to the number of plans allowed, the levels strictly rising, and a `hardStop`
 * that is a boolean when it is there, true on one entry at most. Only members
 * that the finding, the list and its entries have themselves, as data, are
 * read: a member that a prototype holds, a getter and a member of the list that
 * is not an index are never looked at. Anything else, and anything that throws
 * when it is asked, is one fixed sentence that holds no value of the finding.
 *
 * @internal A helper of the security module, not part of the facade.
 * @param finding - A finding.
 * @returns The list, as the finding holds it: the plans are not copied.
 * @throws Error if the finding does not hold a list of plans of this form.
 */
export function securityMitigationPlansOf(
  finding: unknown
): SecurityMitigationPlan[] {
  try {
    if (types.isProxy(finding)) throw new Error();
    const list = securityOwnMember(finding, 'mitigation');
    if (!Array.isArray(list) || types.isProxy(list)) throw new Error();
    if (list.length < 1 || list.length > MITIGATION_PLANS_MAX)
      throw new Error();
    let previous = 0;
    let hardStops = 0;
    for (let index = 0; index < list.length; index++) {
      const plan = securityOwnMember(list, String(index));
      if (!isPlainObject(plan)) throw new Error();
      const level = securityOwnMember(plan, 'level');
      if (
        typeof level !== 'number' ||
        !Number.isInteger(level) ||
        level <= previous ||
        level > MITIGATION_PLANS_MAX
      )
        throw new Error();
      previous = level;
      if (securityHasOwn(plan, 'hardStop')) {
        const hardStop = securityOwnMember(plan, 'hardStop');
        if (typeof hardStop !== 'boolean') throw new Error();
        if (hardStop) hardStops++;
      }
    }
    if (hardStops > 1) throw new Error();
    return list as SecurityMitigationPlan[];
  } catch {
    throw new Error(NOT_A_LIST_OF_PLANS);
  }
}

/**
 * The plan of the first level that a finding lists: the first of its plans.
 * What a plan of a write is made for is the plan of the level that a call asks
 * for, see `securityPlanAtLevel`.
 *
 * @internal A helper of the security module, not part of the facade.
 * @param finding - A finding.
 * @returns The first plan of the list; the plan is not copied.
 * @throws Error if the finding does not hold a list of plans, see {@link securityMitigationPlansOf}.
 */
export function securityFirstMitigationPlan(
  finding: unknown
): SecurityMitigationPlan {
  return securityMitigationPlansOf(finding)[0];
}

export interface RunSecurityChecksOptions {
  checks: SecurityCheck[];
  policy?: DataObject;
  deployment?: SecurityDeployment;
  /** The realm of the findings of the component `am`; a finding of another component belongs to no realm and ignores it. */
  realm?: string;
  /** The components that this run covers, as {@link resolveSecurityComponents} returns them: a check of any other component is left out of the run, and its source is not read. All components when it is left out. */
  components?: SecurityComponent[];
  readSource: SecuritySourceReader;
  only?: string[] | null;
  params?: Record<string, Record<string, unknown>>;
  /** Called for every finding as it is made. It must not change the data it is given. */
  onFinding?: (capture: SecurityFindingCapture) => void;
  /** Whether the result says what each check read about the subject of each of its findings. Nothing else of the result depends on it. */
  subjects?: boolean;
  /** Subjects that a check reported once: with `subjects`, the result also says what was read of each of them that is still there and that the check does not report now. */
  gone?: ReadonlyArray<{ check: string; subject: SecuritySubject }>;
}

export interface RunSecurityChecksResult {
  findings: SecurityFinding[];
  skipped: number;
  checksRun: number;
  evaluatedChecks: string[];
  unreadable: SecuritySourceFailure[];
  /** Checks that could not run because their source is not offered here. */
  notApplicable: SecurityNotApplicableCheck[];
  /** What was read about the subject of each finding, and about each subject of `gone` that is there and not reported; present only when it was asked for. */
  subjects?: SecuritySubjectData[];
}

/**
 * The value of every parameter of a check's mitigation: the one that the caller
 * gave, else the default (which may name a policy value), checked against the
 * type, the bounds and the enumeration of the parameter. The parameters are
 * those of every entry of the mitigation, whether the finding lists a plan for
 * the entry or not: a name that two entries declare is declared the same by
 * both, and is resolved once.
 */
export function resolveSecurityParameters(
  check: SecurityCheck,
  params: Record<string, Record<string, unknown>>,
  policy: DataObject
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  // the declared parameters and the values given are members that the objects have themselves
  const declared = new Map<
    string,
    NonNullable<SecurityMitigation['params']>[string]
  >();
  for (const entry of securityMitigationEntriesOf(check))
    for (const [name, specification] of Object.entries(
      (securityOwnMember(entry, 'params') ?? {}) as NonNullable<
        SecurityMitigation['params']
      >
    ))
      if (!declared.has(name)) declared.set(name, specification);
  for (const [name, specification] of declared) {
    const raw =
      securityOwnMember(securityOwnMember(params, check.id), name) ??
      resolve(specification.default, { policy });
    const value = specification.type === 'number' ? Number(raw) : raw;
    if (
      (specification.type === 'number' &&
        (Number.isNaN(value) ||
          (specification.min !== undefined &&
            Number(value) < specification.min) ||
          (specification.max !== undefined &&
            Number(value) > specification.max))) ||
      (specification.type === 'string' && typeof value !== 'string') ||
      (specification.type === 'boolean' && typeof value !== 'boolean')
    )
      throw new Error(`${check.id}: parameter ${name} has an invalid value`);
    if (specification.enum && !specification.enum.includes(value))
      throw new Error(
        `${check.id}: parameter ${name}=${String(raw)} is not allowed`
      );
    output[name] = value;
  }
  return output;
}

/**
 * Turn the script of a mitigation into the writes it would make on this data.
 * By default the values are bounded and masked like evidence, because the
 * writes go into a report. With `raw` they are exactly what would be written
 * (and what they replace): whole, unmasked, and copied, so that the writes do
 * not share a value with the data they come from. Raw writes are for a writer
 * and for the simulation of a mitigation, never for a report.
 */
export function interpretSecurityScript(
  script: SecurityScriptStep[],
  data: unknown,
  scope: Scope,
  raw = false
): SecurityResolvedWrite[] {
  const output: SecurityResolvedWrite[] = [];
  for (const step of script) {
    if (step.when && !testPredicate(step.when, data, scope)) continue;
    if (step.op === 'set') {
      if (!step.path) throw new Error('A set step needs a path');
      output.push({
        op: step.op,
        path: step.path,
        from: raw
          ? structuredClone(securityGet(data, step.path))
          : safeSecurityEvidenceValue(securityGet(data, step.path)),
        to: raw
          ? structuredClone(resolve(step.to, scope, false, true))
          : safeSecurityPlanValue(resolve(step.to, scope, true)),
        writes: true,
      });
    } else if (step.op === 'remove-values') {
      if (!step.path) throw new Error('A remove-values step needs a path');
      const current = listAt(data, step.path);
      const matching = securityOwnMember(step, 'matching') as
        string | undefined;
      const expression = matching ? compileSecurityRegex(matching) : null;
      const gone = expression
        ? current.filter((item) => securityRegexTest(expression, item))
        : (resolve(step.values, scope) as unknown[]);
      if (!Array.isArray(gone))
        throw new SecurityShapeError(
          'The values of a remove-values step are not a list'
        );
      output.push({
        op: step.op,
        path: step.path,
        from: raw
          ? structuredClone(current)
          : safeSecurityEvidenceValue(current),
        to: raw
          ? structuredClone(current.filter((item) => !gone.includes(item)))
          : safeSecurityEvidenceValue(
              current.filter((item) => !gone.includes(item))
            ),
        writes: true,
      });
    } else if (step.op === 'add-element') {
      if (typeof step.to !== 'string')
        throw new Error('An add-element step needs a target path in to');
      output.push({
        op: step.op,
        path: step.to,
        from: null,
        to: raw
          ? structuredClone(resolve(step.value, scope, false, true))
          : safeSecurityPlanValue(resolve(step.value, scope, true)),
        writes: true,
      });
    } else if (step.op === 'set-in-element') {
      if (!step.from || !step.path)
        throw new Error('A set-in-element step needs from and path');
      const list = listAt(data, step.from) as DataObject[];
      const index = list.findIndex((item) =>
        step.where ? testPredicate(step.where, item, scope) : false
      );
      const element = list[index];
      output.push({
        op: step.op,
        list: step.from,
        path: step.path,
        index,
        element: raw
          ? String(element?.type ?? element?._id ?? null)
          : (safeSecurityEvidenceValue(
              String(element?.type ?? element?._id ?? null)
            ) as string),
        from: raw
          ? structuredClone(securityGet(element, step.path))
          : safeSecurityEvidenceValue(securityGet(element, step.path)),
        to: raw
          ? structuredClone(resolve(step.to, scope, false, true))
          : safeSecurityPlanValue(resolve(step.to, scope, true)),
        writes: true,
      });
    } else if (step.op === 'foreach') {
      // One step per item, however long the list: a plan is never cut, because
      // a cut plan would describe a change that is not the one to make (the
      // values inside a step are bounded, the number of steps is not).
      if (!step.in || !step.as)
        throw new Error('A foreach step needs in and as');
      for (const item of listAt(data, step.in)) {
        const nestedScope = { ...scope, [step.as]: item };
        if (step.where && !testPredicate(step.where, item, nestedScope))
          continue;
        output.push(
          ...interpretSecurityScript(step.do ?? [], data, nestedScope, raw)
        );
      }
    } else if (step.op === 'assert') {
      output.push({ op: step.op, that: step.that, writes: false });
    } else {
      throw new Error(`Unknown mitigation operation: ${String(step.op)}`);
    }
  }
  return output;
}

/**
 * A template of a check (a title, a subject id) with its placeholders filled:
 * `{realm}`, `{element._id}` and `{policy.<path>}`. The one place that does it,
 * for the scan and for the search that works out which subject an id was made
 * from, so that the two cannot give one check two subjects.
 *
 * @internal
 * @param options - The template, the element that `{element._id}` is taken from, the realm and the policy; `bounded` cuts and masks the id of the element, as the title of a finding does; `component` is the component of the check, because a finding of any component but `am` has no realm to put in its text.
 * @returns The filled text.
 */
export function fillSecurityTemplate({
  template,
  element,
  realm,
  policy,
  bounded = false,
  component,
}: {
  template: string;
  element?: DataObject;
  realm?: string;
  policy: DataObject;
  bounded?: boolean;
  component?: SecurityComponent;
}): string {
  return template.replace(
    /\{(realm|element\._id|policy\.[a-zA-Z.]+)\}/g,
    (match: string, key: string) => {
      // a finding of another component has no realm to put in its text
      if (key === 'realm') return component === 'am' ? realm : match;
      if (key === 'element._id') {
        const id = String(element?._id);
        return bounded ? boundedSecurityText(id) : id;
      }
      return String(securityGet(policy, key.slice(7)));
    }
  );
}

/**
 * The subject that a check makes a finding about: its type, and its id filled
 * from the realm, the policy and (for an `each` check) the element, whole, not
 * cut. The id of a finding is made from it.
 *
 * @internal
 * @param options - The check, the element of an `each` check, the realm and the policy.
 * @returns The subject type and the whole subject id.
 */
export function securityCheckSubject({
  check,
  element,
  realm,
  policy,
}: {
  check: SecurityCheck;
  element?: DataObject;
  realm?: string;
  policy: DataObject;
}): { type: string; id: string } {
  return {
    type: check.subject.type,
    id: fillSecurityTemplate({
      template: check.subject.id,
      element,
      realm,
      policy,
      component: securityComponentOfSource(check.read),
    }),
  };
}

/** The form of a digest, so that nothing else is ever taken for one. */
const DIGEST = /^[0-9a-f]{16}$/;

/** The paths that a predicate reads. */
function predicatePaths(predicate: SecurityPredicate | undefined): string[] {
  if (!predicate) return [];
  const nested =
    predicate.all ??
    predicate.any ??
    (predicate.not ? [predicate.not] : undefined);
  return nested ? nested.flatMap(predicatePaths) : [predicate.path ?? '.'];
}

/**
 * A digest of each path of the data that a check names, in what it evaluates and
 * in its evidence: of an element for a check that takes one at a time, of the
 * list that it looks through, of the source otherwise. A list of scalar values
 * counts as a set, as it does for the fingerprint of a finding.
 */
function securityDataRead(
  check: SecurityCheck,
  data: unknown,
  sourceData: unknown
): Record<string, string> {
  const evaluation = check.evaluate;
  const evidence = check.evidence.map((entry) =>
    typeof entry === 'string'
      ? entry
      : securityHasOwn(entry, 'list')
        ? (entry as SecurityEvidenceList).list
        : (entry as SecurityEvidenceMatching).path
  );
  // the paths of a check that looks through a list are those of the list and those of its elements
  const through =
    evaluation.type === 'lacks' || evaluation.type === 'select'
      ? [evaluation.from ?? '.']
      : [];
  const inside =
    evaluation.type === 'property'
      ? predicatePaths(evaluation)
      : evaluation.type === 'each'
        ? predicatePaths(evaluation.where)
        : predicatePaths(evaluation.then);
  const values = new Map<string, unknown[]>();
  const take = (from: unknown, path: string): void => {
    let held = values.get(path);
    if (!held) values.set(path, (held = []));
    // absent and null are one value to every predicate
    held.push(securityGet(from, path) ?? null);
  };
  for (const path of through) take(sourceData, path);
  for (const path of new Set([...inside, ...evidence])) take(data, path);
  return securityReadMap(
    [...values].map(([path, held]) => [
      path,
      securityReadHash(held.length === 1 ? held[0] : held, {
        without: ['_rev', '_type'],
        unordered: true,
        configuration: true,
      }),
    ])
  );
}

/**
 * What a journey finding says of the other ways beside its `path`: members of
 * the record that are added to its evidence after its fingerprint is made. So a
 * finding keeps the fingerprint that it has, whatever other ways there are; a
 * new way is told by the wires that a baseline holds. A check whose own evidence
 * has a member of the name keeps it.
 */
function securityOtherPaths(
  check: SecurityCheck,
  record: unknown,
  evidence: Record<string, unknown>
): Record<string, unknown> {
  if (
    check.read !== 'journeys' ||
    !securityHasOwn(evidence, 'path') ||
    securityHasOwn(evidence, 'otherPaths')
  )
    return {};
  const paths = securityOwnMember(record, 'otherPaths');
  if (!Array.isArray(paths)) return {};
  const counted = securityOwnMember(record, 'morePaths');
  const more = typeof counted === 'number' ? counted : 0;
  const minimum = securityOwnMember(record, 'morePathsIsMinimum') === true;
  if (!paths.length && !more && !minimum) return {};
  return {
    otherPaths: safeSecurityEvidenceValue(paths),
    morePaths: more,
    ...(minimum ? { morePathsIsMinimum: true } : {}),
  };
}

/** What a check read about a subject, without the members that name it. */
type SecuritySubjectRead = Pick<
  SecuritySubjectData,
  'wires' | 'labels' | 'multipleWays' | 'read'
>;

/** What the record of a journey says of what was read: digests only, so that a reader of a caller cannot put anything else into it. */
function securityJourneyRead(record: unknown): SecuritySubjectRead {
  const data: SecuritySubjectRead = {};
  const wires = securityOwnTexts(record, 'wires');
  if (wires?.length && wires.every((wire) => DIGEST.test(wire))) {
    data.wires = [...wires];
    const labels = securityOwnMember(record, 'labels');
    data.labels = Object.fromEntries(
      wires.map((wire) => [
        wire,
        boundedSecurityText(securityOwnText(labels, wire) ?? ''),
      ])
    );
    if (securityOwnMember(record, 'multipleWays') === true)
      data.multipleWays = true;
  }
  const read = securityReadOf(record);
  if (isObject(read)) {
    const entries = Object.keys(read).map((key): [string, unknown] => [
      key,
      securityOwnMember(read, key),
    ]);
    if (
      entries.length &&
      entries.every(
        ([, digest]) => typeof digest === 'string' && DIGEST.test(digest)
      )
    )
      // the keys are masked and ordered as the reader of the library writes them, whatever reader made the record
      data.read = securityReadMap(entries as [string, string][]);
  }
  return data;
}

/** What a check read about a subject; empty when it cannot be said, and never a failure of the check. */
function securitySubjectRead(
  check: SecurityCheck,
  data: unknown,
  sourceData: unknown
): SecuritySubjectRead {
  try {
    return check.read === 'journeys'
      ? securityJourneyRead(data)
      : { read: securityDataRead(check, data, sourceData) };
  } catch {
    return {};
  }
}

/** The subjects that are asked about whether or not a check reports them now, by check, each as its type and id. */
function securityGoneSubjects(gone: unknown): Map<string, Set<string>> {
  const wanted = new Map<string, Set<string>>();
  for (const item of Array.isArray(gone) ? gone : []) {
    const check = securityOwnText(item, 'check');
    const subject = securityOwnMember(item, 'subject');
    const type = securityOwnMember(subject, 'type');
    const id = securityOwnMember(subject, 'id');
    if (check && typeof type === 'string' && typeof id === 'string') {
      let ids = wanted.get(check);
      if (!ids) wanted.set(check, (ids = new Set()));
      ids.add(JSON.stringify([type, id]));
    }
  }
  return wanted;
}

/**
 * The dates of a finding of a check: its schedule, since when its risk holds and
 * the next day on which it rises, as the loader worked them out. The evaluator
 * has no clock.
 */
function findingScheduleOf(
  check: SecurityCheck
): Pick<SecurityFinding, 'schedule'> {
  const dates = securityOwnMember(
    check,
    'riskDates'
  ) as SecurityCheck['riskDates'];
  const name = securityOwnMember(
    check,
    'schedule'
  ) as SecurityCheck['schedule'];
  if (!dates || !name) return {};
  const since = securityOwnText(dates, 'since');
  const next = dates.rises[0];
  return {
    schedule: {
      name,
      ...(since === undefined ? {} : { since }),
      ...(next === undefined ? {} : { next: { ...next } }),
    },
  };
}

/** Evaluate checks against caller-supplied source data, reading each source once. */
export async function runSecurityChecks({
  checks,
  policy = {},
  deployment = 'cloud',
  realm = 'alpha',
  components,
  readSource,
  only = null,
  params = {},
  onFinding,
  subjects: saysSubjects = false,
  gone,
}: RunSecurityChecksOptions): Promise<RunSecurityChecksResult> {
  // The realm is part of every finding id, so a realm that cannot be hashed is
  // refused before any source is read.
  if (holdsNul(realm)) throw new FrodoError(NUL_IN_ID_PART);
  const cache = new Map<SecuritySourceName, Promise<SourceResult>>();
  const unreadable: SecuritySourceFailure[] = [];
  const notApplicable: SecurityNotApplicableCheck[] = [];
  const source = (name: SecuritySourceName): Promise<SourceResult> => {
    if (!cache.has(name)) {
      cache.set(
        name,
        Promise.resolve()
          .then(() => readSource(name))
          .then(
            (data): SourceResult => ({ ok: true, data }),
            (error): SourceResult => {
              if (isNotApplicable(error))
                return { ok: false, notApplicable: failureText(error) };
              const failure = { source: name, error: failureText(error) };
              unreadable.push(failure);
              return { ok: false, failure };
            }
          )
      );
    }
    return cache.get(name);
  };

  const fill = (
    template: string,
    context: { element?: DataObject },
    bounded = false,
    component?: SecurityComponent
  ): string =>
    fillSecurityTemplate({
      template,
      element: context.element,
      realm,
      policy,
      bounded,
      component,
    });

  /**
   * The plan of one level of a finding, as data of its own: the whole plan is
   * copied here, in this one place, so that nothing in it is an object that the
   * check holds (a predicate of an `assert` step, a precondition, the manual
   * text, what a degraded plan says) or that another finding holds (the
   * parameters). Whoever changes the plan of a finding changes neither the check
   * nor another finding. The plan of a hard stop always holds the sentence of the
   * library, as the first of its confirmations.
   */
  const plan = (
    check: SecurityCheck,
    mitigation: SecurityMitigationEntry,
    data: unknown,
    parameters: Record<string, unknown>
  ): SecurityMitigationPlan => {
    const hardStop = securityOwnMember(mitigation, 'hardStop') === true;
    const steps = interpretSecurityScript(
      (securityOwnMember(mitigation, 'script') as
        SecurityScriptStep[] | undefined) ?? [],
      data,
      {
        policy,
        param: parameters,
      }
    );
    return structuredClone({
      level: securityOwnMember(mitigation, 'level') as number,
      ...(hardStop ? { hardStop: true } : {}),
      // a script that writes nothing on this data is not a change that is made
      strategy: steps.some((step) => step.writes)
        ? securityStrategyOf({ check, mitigation, deployment })
        : 'manual',
      summary: mitigation.summary,
      params: parameters,
      steps,
      preconditions: hardStop
        ? securityHardStopPreconditions(mitigation.preconditions)
        : mitigation.preconditions,
      reversible: mitigation.reversible,
      manual: mitigation.manual,
      degraded: mitigation.degraded,
      warning:
        check.origin === 'custom'
          ? 'Custom mitigation: review the definition before applying it.'
          : undefined,
    });
  };

  /**
   * The plans of a finding, in the order of the levels: the plan of every entry
   * of the check that applies to this data. An entry that is done by hand always
   * applies; one with a script applies when the script resolves to at least one
   * write on this data. When no entry applies, the first one is kept, so that a
   * finding always has a plan, and a check with one entry behaves as it did when
   * a check had no levels.
   */
  const plansOf = (
    check: SecurityCheck,
    data: unknown,
    parameters: Record<string, unknown>
  ): SecurityMitigationPlan[] => {
    const entries = securityMitigationEntriesOf(check);
    const plans = entries.map((entry) => plan(check, entry, data, parameters));
    // by what the check says of the level, not by what the plan tells: a level
    // with a script that the library does not write applies by its script
    const applying = plans.filter(
      (item, index) =>
        entries[index].strategy === 'manual' ||
        item.steps.some((step) => step.writes)
    );
    return applying.length ? applying : [plans[0]];
  };

  const findings: SecurityFinding[] = [];
  const subjects: SecuritySubjectData[] | undefined = saysSubjects
    ? []
    : undefined;
  const wanted = securityGoneSubjects(saysSubjects ? gone : undefined);
  /** Say what a check read about a subject, of the realm of its findings. */
  const say = (
    check: SecurityCheck,
    subject: { type: string; id: string },
    data: unknown,
    sourceData: unknown
  ): void => {
    const component = securityComponentOfSource(
      check.read
    ) as SecurityComponent;
    subjects?.push({
      component,
      check: check.id,
      ...(component === 'am' ? { realm } : {}),
      subject,
      ...securitySubjectRead(check, data, sourceData),
    });
  };
  /** The whole subject id of each finding: the report shows it cut, the identity of the finding does not. */
  const wholeSubjectIds = new Map<SecurityFinding, string>();
  let skipped = 0;
  let checksRun = 0;
  const evaluatedChecks: string[] = [];
  const failedChecks = new Set<SecurityCheck>();
  const add = (
    check: SecurityCheck,
    subject: { type: string; id: string },
    data: unknown,
    context: { element?: DataObject },
    planData: unknown = data
  ): void => {
    // The component comes from the source the check reads, never from the
    // check or from a caller: a check cannot move its findings to another
    // component by what it says about itself. A check whose source has none is
    // reported before its source is read, so one is there.
    const component = securityComponentOfSource(
      check.read
    ) as SecurityComponent;
    // Only a finding of the component `am` has a realm. The realm that the
    // engine was given is not the realm of a finding of any other component,
    // and does not enter its id.
    const findingRealm = component === 'am' ? realm : undefined;
    const digest = securityFindingDigest({
      component,
      check: check.id,
      realm: findingRealm,
      subjectType: subject.type,
      subjectId: subject.id,
    });
    const id = securityFindingShortId(check.family, digest);
    const evidence = Object.fromEntries(
      check.evidence.map((entry) => {
        if (typeof entry === 'string')
          return [entry, safeSecurityEvidenceValue(securityGet(data, entry))];
        if (securityHasOwn(entry, 'matching')) {
          const matching = entry as SecurityEvidenceMatching;
          const expression = compileSecurityRegex(matching.matching);
          return [
            matching.name,
            safeSecurityEvidenceValue(
              listAt(data, matching.path).filter((item) =>
                securityRegexTest(expression, item)
              )
            ),
          ];
        }
        const list = entry as SecurityEvidenceList;
        return [
          list.name,
          safeSecurityEvidenceValue(
            [
              ...new Set(
                (listAt(data, list.list) as DataObject[]).map((item) =>
                  isObject(item) ? item[list.path] : undefined
                )
              ),
            ].sort()
          ),
        ];
      })
    );
    const parameters = resolveSecurityParameters(check, params, policy);
    const finding: SecurityFinding = {
      component,
      id,
      ...(findingRealm === undefined ? {} : { realm: findingRealm }),
      check: check.id,
      familyLabel: check.familyLabel,
      // The id above is hashed from the whole subject id, so that it does not
      // change for an id that is cut here.
      subject: { ...subject, id: boundedSecurityText(subject.id) },
      risk: check.risk,
      ...(check.riskOverriddenBy
        ? { riskOverriddenBy: check.riskOverriddenBy }
        : {}),
      ...findingScheduleOf(check),
      title: fill(check.title, context, true, component),
      name: check.name,
      explanation: check.explanation,
      riskRationale: check.riskRationale,
      evidence: { ...evidence, ...securityOtherPaths(check, data, evidence) },
      fingerprint: sha(JSON.stringify(sortedForFingerprint(evidence))).slice(
        0,
        12
      ),
      origin: check.origin ?? 'frodo',
      guide: check.guide,
      documentation: check.documentation,
      mitigation: plansOf(check, planData, parameters),
    };
    wholeSubjectIds.set(finding, subject.id);
    findings.push(finding);
    if (subjects) say(check, { ...finding.subject }, data, planData);
    onFinding?.({
      finding,
      check,
      subjectId: subject.id,
      data: planData,
      params: parameters,
      digest,
    });
  };

  const evaluateCheck = (check: SecurityCheck, data: unknown): void => {
    const evaluation = check.evaluate;
    const subjectOf = (context: { element?: DataObject }) =>
      securityCheckSubject({
        check,
        element: context.element,
        realm,
        policy,
      });
    /** A subject that the check does not report now: say what was read of it, when it was asked about. */
    const unreported = (
      context: { element?: DataObject },
      read: unknown,
      sourceData: unknown = read
    ): void => {
      const ids = wanted.get(check.id);
      if (!ids) return;
      const subject = subjectOf(context);
      const shown = boundedSecurityText(subject.id);
      if (ids.has(JSON.stringify([subject.type, shown])))
        say(check, { type: subject.type, id: shown }, read, sourceData);
    };
    if (evaluation.type === 'property') {
      if (testPredicate(evaluation, data, { policy }))
        add(check, subjectOf({}), data, {});
      else unreported({}, data);
    } else if (evaluation.type === 'each') {
      if (data !== undefined && data !== null && !Array.isArray(data))
        throw new SecurityShapeError('The source did not answer a list');
      for (const element of (data as DataObject[]) ?? []) {
        if (
          evaluation.where &&
          testPredicate(evaluation.where, element, { policy })
        )
          add(check, subjectOf({ element }), element, { element });
        else unreported({ element }, element);
      }
    } else if (evaluation.type === 'lacks') {
      if (
        !listAt(data, evaluation.from ?? '.').some(
          (item) =>
            evaluation.where &&
            testPredicate(evaluation.where, item, { policy })
        )
      )
        add(check, subjectOf({}), data, {});
      else unreported({}, data);
    } else if (evaluation.type === 'select') {
      const element = (
        listAt(data, evaluation.from ?? '.') as DataObject[]
      ).find(
        (item) =>
          evaluation.where && testPredicate(evaluation.where, item, { policy })
      );
      if (
        element &&
        evaluation.then &&
        testPredicate(evaluation.then, element, { policy })
      )
        add(check, subjectOf({}), element, {}, data);
      else unreported({}, element, data);
    }
  };

  // One check that cannot be evaluated on what the source answered is that
  // check's problem: it is reported with its name, its findings so far are
  // dropped, and the other checks of the source keep going.
  const guarded = (check: SecurityCheck, data: unknown): void => {
    if (failedChecks.has(check)) return;
    try {
      evaluateCheck(check, data);
    } catch (error) {
      failedChecks.add(check);
      for (let index = findings.length - 1; index >= 0; index--)
        if (findings[index].check === check.id) findings.splice(index, 1);
      for (let index = (subjects?.length ?? 0) - 1; index >= 0; index--)
        if (subjects[index].check === check.id) subjects.splice(index, 1);
      unreadable.push({
        source: check.read,
        check: check.id,
        error: `check ${check.id}: ${failureText(error)}`,
      });
    }
  };

  const processed = new Set<SecurityCheck>();
  for (const [index, check] of checks.entries()) {
    if (processed.has(check) || (only && !only.includes(check.id))) continue;
    const checkComponent = securityComponentOfSource(check.read);
    // A check of a component that this run does not cover is not part of the
    // run: it is neither read nor counted as skipped, and its source is never
    // asked for.
    if (
      components !== undefined &&
      checkComponent !== undefined &&
      !components.includes(checkComponent)
    )
      continue;
    if (!check.applies.deployments.includes(deployment)) {
      skipped++;
      continue;
    }
    if (!securityComponentOfSource(check.read)) {
      // Decided once for the check, before its source is read, and whether the
      // check would fire or not: a source with no component is not read.
      unreadable.push({
        source: check.read,
        check: check.id,
        error: `check ${check.id}: ${NO_COMPONENT}`,
      });
      continue;
    }
    const result = await source(check.read);
    if (!result.ok) {
      if (securityHasOwn(result, 'notApplicable'))
        notApplicable.push({
          check: check.id,
          source: check.read,
          reason: result.notApplicable,
        });
      continue;
    }
    let paged: boolean;
    try {
      paged = isAsyncIterable(result.data);
    } catch (error) {
      unreadable.push({
        source: check.read,
        check: check.id,
        error: `check ${check.id}: ${failureText(error)}`,
      });
      continue;
    }
    if (paged) {
      // Every check of this source sees each page before the next page is
      // requested. No complete client list is accumulated or reread.
      const pagedChecks = checks
        .slice(index)
        .filter(
          (candidate) =>
            !processed.has(candidate) &&
            candidate.read === check.read &&
            (!only || only.includes(candidate.id)) &&
            candidate.applies.deployments.includes(deployment)
        );
      for (const candidate of pagedChecks) processed.add(candidate);
      let complete = false;
      try {
        for await (const page of result.data as AsyncIterable<unknown>)
          for (const candidate of pagedChecks) guarded(candidate, page);
        complete = true;
      } catch (error) {
        if (isNotApplicable(error)) {
          for (const candidate of pagedChecks)
            notApplicable.push({
              check: candidate.id,
              source: check.read,
              reason: failureText(error),
            });
        } else {
          const lastGoodCookie = lastGoodCookieOf(error);
          unreadable.push({
            source: check.read,
            error: failureText(error),
            ...(lastGoodCookie ? { lastGoodCookie } : {}),
          });
        }
      }
      // A failed stream is not an evaluated check: its baseline entries must
      // not become resolved merely because later pages were not evaluated.
      if (complete) {
        const done = pagedChecks.filter(
          (candidate) => !failedChecks.has(candidate)
        );
        checksRun += done.length;
        evaluatedChecks.push(...done.map((candidate) => candidate.id));
      }
      continue;
    }
    guarded(check, result.data);
    if (!failedChecks.has(check)) {
      checksRun++;
      evaluatedChecks.push(check.id);
    }
  }
  // The id of a finding is a handle for a person to quote: it is made different
  // within one run, by this loop, and a baseline never reads it to decide what a
  // record is about (it matches by the identity of the finding), so a longer id
  // never makes a finding a different finding.
  const extended = extendCollidingSecurityIds(
    findings.map((finding) => ({
      id: finding.id,
      // the realm as the first digest of this run took it: the realm of the run
      // for a finding of the component `am`, none for every other component, and
      // never a member that a prototype gives the finding
      digest: () =>
        securityFindingDigest({
          component: finding.component,
          check: finding.check,
          realm: finding.component === 'am' ? realm : undefined,
          subjectType: finding.subject.type,
          subjectId: wholeSubjectIds.get(finding) ?? finding.subject.id,
        }),
    }))
  );
  findings.forEach((finding, index) => {
    finding.id = extended[index];
  });
  findings.sort(
    (a, b) =>
      RISK_ORDER.indexOf(a.risk) - RISK_ORDER.indexOf(b.risk) ||
      a.id.localeCompare(b.id)
  );
  return {
    findings,
    skipped,
    checksRun,
    evaluatedChecks,
    unreadable,
    notApplicable,
    ...(subjects ? { subjects } : {}),
  };
}

export interface SimulateSecurityMitigationOptions {
  check: SecurityCheck;
  finding: SecurityFinding;
  /** The level to simulate; level 1 when it is left out, and never another: a finding that has no plan at that level is refused. */
  level?: number;
  data: unknown;
  policy?: DataObject;
  deployment?: SecurityDeployment;
  realm?: string;
  params?: Record<string, Record<string, unknown>>;
}

export interface SecuritySimulationResult {
  ok: boolean;
  remaining: number;
  assertsOk: boolean;
  after: unknown;
}

/**
 * Apply resolved writes to data, in order. The data is changed in place, so a
 * caller gives it a copy. Steps that do not write (assertions) are skipped.
 *
 * @param target - The data the writes were resolved from (the one element of an `each` check, otherwise the whole answer of the source).
 * @param steps - The resolved writes, as the report has them or as a raw resolution has them.
 * @internal A helper of the security module, not part of the facade.
 */
export function applySecurityWrites(
  target: unknown,
  steps: SecurityResolvedWrite[]
): void {
  for (const step of steps) {
    if (step.op === 'set' || step.op === 'remove-values')
      securitySetPath(target, step.path ?? '.', step.to);
    else if (step.op === 'add-element') {
      const list = (securityGet(target, step.path ?? '.') as unknown[]) ?? [];
      if (!securityGet(target, step.path ?? '.')) {
        securitySetPath(target, step.path ?? '.', list);
      }
      list.push(structuredClone(step.to));
    } else if (step.op === 'set-in-element') {
      const element = (securityGet(target, step.list ?? '.') as DataObject[])?.[
        step.index ?? -1
      ];
      if (element && step.path) element[step.path] = step.to;
    }
  }
}

/**
 * Whether every assertion of a plan holds on data that its writes were applied
 * to.
 *
 * @param steps - The resolved steps of the plan.
 * @param target - The data after the writes.
 * @param policy - The policy that the assertions may name.
 * @returns True when there is no assertion, or all of them hold.
 * @internal A helper of the security module, not part of the facade.
 */
export function securityAssertionsHold(
  steps: SecurityResolvedWrite[],
  target: unknown,
  policy: DataObject = {}
): boolean {
  return steps
    .filter((step) => step.op === 'assert')
    .every(
      (assertion) =>
        assertion.that && testPredicate(assertion.that, target, { policy })
    );
}

/** Apply a resolved plan to a copy and prove its finding disappears. */
export async function simulateSecurityMitigation({
  check,
  finding,
  level,
  data,
  policy = {},
  deployment = 'cloud',
  realm = 'alpha',
  params = {},
}: SimulateSecurityMitigationOptions): Promise<SecuritySimulationResult> {
  // the plans come first: a finding that is not a list of plans is refused
  // before anything else of it is looked at
  const plans = securityMitigationPlansOf(finding);
  const chosen = plans.find(
    (candidate) => candidate.level === (level ?? SECURITY_DEFAULT_LEVEL)
  );
  if (!chosen) throw new Error(SECURITY_NO_MITIGATION_AT_LEVEL);
  const { steps } = chosen;
  const copy = structuredClone(data);
  const root =
    check.evaluate.type === 'each'
      ? (copy as DataObject[]).find(
          (item) =>
            boundedSecurityText(String(item._id)) === String(finding.subject.id)
        )
      : copy;
  const target = check.evaluate.type === 'select' ? copy : root;
  applySecurityWrites(target, steps);
  const { findings: after } = await runSecurityChecks({
    checks: [check],
    policy,
    deployment,
    realm,
    readSource: () => copy,
    params,
  });
  const remaining = after.filter((item) => item.id === finding.id);
  const assertsOk = securityAssertionsHold(steps, target, policy);
  return {
    ok: remaining.length === 0 && Boolean(assertsOk),
    remaining: remaining.length,
    assertsOk: Boolean(assertsOk),
    after: copy,
  };
}
