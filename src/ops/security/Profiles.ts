import { createHash } from 'node:crypto';
import { FrodoError } from '../FrodoError';
import policyDefaultsJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { BUILTIN_PROFILE_DOCUMENTS } from './catalogue/profiles/index';
import { isSecurityDay, securityDayOf } from './Days';
import { deepMergeSecurityPolicy, securityPolicyProblems } from './Evaluate';
import { boundedSecurityText, securityOwnMember } from './Safety';
import type {
  SecurityCheck,
  SecurityLoweredCheck,
  SecurityOrigin,
  SecurityProfile,
  SecurityProfileInput,
  SecurityProfileSelection,
  SecurityRisk,
  SecurityRiskDates,
  SecurityRiskStep,
  SecurityScheduleName,
  SecurityScheduleStep,
  SecurityVersions,
} from './SecurityTypes';
import { isSecurityVersion, securityVersionAtLeast } from './Version';

/*
 * Security profiles and the dates of the checks. A profile says which checks
 * run, their risk, the policy values and the dates; one is always in force.
 * A check names a schedule, the profile holds the dated steps of it, and the
 * risk of the check on a day is worked out here, when the catalogue is loaded,
 * so that the evaluator has no clock.
 */

/** The profile that is in force when a caller names none. */
export const SECURITY_DEFAULT_PROFILE = 'nist';

/** The names of the schedules that a check may follow. */
export const SECURITY_SCHEDULE_NAMES: readonly SecurityScheduleName[] = [
  'transport',
  'signatures',
  'encryption',
];

/** The bundled profiles, the default first. */
export const BUILTIN_SECURITY_PROFILES: readonly SecurityProfile[] =
  BUILTIN_PROFILE_DOCUMENTS;

/** The risks, the most severe first. */
const RISKS: SecurityRisk[] = [
  'critical',
  'high',
  'medium',
  'low',
  'review',
  'info',
];

/** The members of a profile document. */
const PROFILE_MEMBERS = [
  'kind',
  'schema',
  'profile',
  'title',
  'basis',
  'extends',
  'requires',
  'schedules',
  'risk',
  'select',
  'policy',
];

/** The id of a profile of a customer: lower-case words joined by dots, as a check id is. */
const CUSTOM_ID = /^[a-z0-9]+(\.[a-z0-9-]+)+$/;

/** The most problems that the refusal of a profile names. */
const PROBLEMS_SHOWN = 10;

const NOT_A_PROFILE =
  'A security profile is the id of a bundled profile or a profile document';
const NOT_PLAIN_DATA = 'The security profile is not plain JSON data';

/** A profile as a run uses it: the extended profile with the changes of this one. */
export interface ResolvedSecurityProfile {
  id: string;
  origin: SecurityOrigin;
  title: string;
  basis?: string;
  sha256: string;
  schedules: Record<SecurityScheduleName, SecurityScheduleStep[]>;
  risk: Record<string, SecurityRisk>;
  select: SecurityProfileSelection;
  policy: Record<string, unknown>;
}

/** What a profile is checked against: what the catalogue of the call declares. */
export interface SecurityProfileContext {
  /** Every check that the bundled catalogue and the layers of the call declare. */
  checks: SecurityCheck[];
  /** The namespaces of the layers of the call: keys of their own in the policy. */
  namespaces: ReadonlySet<string>;
  versions: SecurityVersions;
}

const rankOf = (risk: SecurityRisk): number => RISKS.indexOf(risk);

const higher = (left: SecurityRisk, right: SecurityRisk): SecurityRisk =>
  rankOf(right) < rankOf(left) ? right : left;

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isNonEmptyText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';

/**
 * A member that a value holds itself: a member that only a prototype holds is
 * a member that the profile, the check or the step does not have.
 */
const own = <T>(value: unknown, member: string): T | undefined =>
  securityOwnMember(value, member) as T | undefined;

const shown = (value: unknown): string =>
  JSON.stringify(boundedSecurityText(String(value)).slice(0, 100));

/** A text of a value whose members are sorted, so that one content has one digest. */
function stableText(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    isObject(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0
          )
        )
      : item
  );
}

const bundledProfile = (id: unknown): SecurityProfile | undefined =>
  BUILTIN_SECURITY_PROFILES.find((profile) => own(profile, 'profile') === id);

/**
 * The day that a run reads its dated risks and acceptances at.
 *
 * @internal
 * @param asOf - The day to preview, or nothing for today.
 * @param now - The point in time that today is taken from.
 * @returns The day, and whether it is a preview.
 * @throws FrodoError if the as-of day is not a day, or is before today.
 */
export function securityEvaluationDay(
  asOf: unknown,
  now: Date
): { day: string; preview: boolean } {
  const today = securityDayOf(now);
  if (asOf === undefined) return { day: today, preview: false };
  if (!isSecurityDay(asOf))
    throw new FrodoError('The as-of date must be a day in the form YYYY-MM-DD');
  // a past day would let a pipeline freeze the clock
  if (asOf < today)
    throw new FrodoError(
      `The as-of date ${asOf} is before today; a preview is today or later`
    );
  return { day: asOf, preview: true };
}

/**
 * The risk of a dated check on a day: the floor of the check, raised by the step
 * of the schedule that is in force when that step is higher, and every later
 * day on which it rises.
 *
 * @internal
 * @param floor - The risk of the check before any step.
 * @param steps - The steps of its schedule: the first without a day, the others with rising days and risks.
 * @param day - The evaluation day.
 * @returns The risk, since when, and the later rises.
 */
export function securityRiskOn(
  floor: SecurityRisk,
  steps: readonly SecurityScheduleStep[],
  day: string
): SecurityRiskDates & { risk: SecurityRisk } {
  let risk = floor;
  let since: string | undefined;
  const rises: SecurityRiskStep[] = [];
  let later = floor;
  for (const step of steps) {
    const raised = higher(floor, step.risk);
    if (step.from === undefined || step.from <= day) {
      if (rankOf(raised) < rankOf(risk)) {
        risk = raised;
        since = step.from;
      }
      later = risk;
    } else if (rankOf(raised) < rankOf(later)) {
      rises.push({ on: step.from, risk: raised });
      later = raised;
    }
  }
  return { risk, ...(since === undefined ? {} : { since }), rises };
}

/**
 * The risk that a profile gives a check on a day: the fixed risk of the profile,
 * which ends the dates of the check, or else the floor raised by the schedule of
 * the check.
 *
 * @internal
 * @param profile - The profile in force.
 * @param check - The check, with its risk before any step.
 * @param day - The evaluation day.
 * @returns The risk, and the dates when the check keeps any.
 */
export function securityProfileRisk(
  profile: ResolvedSecurityProfile,
  check: Pick<SecurityCheck, 'id' | 'risk' | 'schedule'>,
  day: string
): { risk: SecurityRisk; riskDates?: SecurityRiskDates } {
  const fixed = own<SecurityRisk>(profile.risk, check.id);
  if (fixed !== undefined) return { risk: fixed };
  const schedule = own<SecurityScheduleName>(check, 'schedule');
  if (schedule === undefined) return { risk: check.risk };
  const { risk, ...riskDates } = securityRiskOn(
    check.risk,
    profile.schedules[schedule],
    day
  );
  return { risk, riskDates };
}

/**
 * Whether a profile runs a check.
 *
 * @internal
 * @param profile - The profile in force.
 * @param check - The check.
 * @returns Whether it runs.
 */
export function securityProfileSelects(
  profile: ResolvedSecurityProfile,
  check: Pick<SecurityCheck, 'id' | 'family'>
): boolean {
  const families = own<string[]>(profile.select, 'families');
  const checks = own<string[]>(profile.select, 'checks');
  const exclude = own<string[]>(profile.select, 'exclude');
  return (
    (!families || families.includes(check.family)) &&
    (!checks || checks.includes(check.id)) &&
    !exclude?.includes(check.id) &&
    !exclude?.includes(check.family)
  );
}

/**
 * The checks whose risk the profile in force puts below what the default
 * profile gives them, on the evaluation day or on a later one, each with the
 * first such day. Nothing is weakened silently.
 *
 * @internal
 * @param profile - The profile in force.
 * @param checks - The checks that run, with their risk before any step.
 * @param day - The evaluation day.
 * @returns The lowered checks.
 */
export function securityLoweredChecks(
  profile: ResolvedSecurityProfile,
  checks: Pick<SecurityCheck, 'id' | 'risk' | 'schedule'>[],
  day: string
): SecurityLoweredCheck[] {
  const nist = defaultSecurityProfile();
  if (profile.id === nist.id) return [];
  return checks.flatMap((check) => {
    const days = new Set([day]);
    const schedule = own<SecurityScheduleName>(check, 'schedule');
    if (schedule !== undefined)
      for (const step of [
        ...profile.schedules[schedule],
        ...nist.schedules[schedule],
      ]) {
        const from = own<string>(step, 'from');
        if (from !== undefined && from > day) days.add(from);
      }
    for (const on of [...days].sort()) {
      const risk = securityProfileRisk(profile, check, on).risk;
      const usual = securityProfileRisk(nist, check, on).risk;
      if (rankOf(risk) > rankOf(usual))
        return [{ check: check.id, on, risk, nist: usual }];
    }
    return [];
  });
}

function scheduleProblems(schedules: unknown): string[] {
  if (schedules === undefined) return [];
  if (!isObject(schedules)) return ['schedules must be an object'];
  const problems: string[] = [];
  for (const [name, steps] of Object.entries(schedules)) {
    if (!(SECURITY_SCHEDULE_NAMES as readonly string[]).includes(name)) {
      problems.push(
        `unknown schedule ${shown(name)}; the schedules are ${SECURITY_SCHEDULE_NAMES.join(', ')}`
      );
      continue;
    }
    if (!Array.isArray(steps) || !steps.length) {
      problems.push(`schedule ${name} needs at least one step`);
      continue;
    }
    let previous: SecurityScheduleStep | undefined;
    for (const [index, step] of steps.entries()) {
      const label = `step ${index + 1} of schedule ${name}`;
      if (
        !isObject(step) ||
        Object.keys(step).some((key) => key !== 'from' && key !== 'risk')
      ) {
        problems.push(`${label} must hold a risk and, after the first, a from`);
        break;
      }
      if (!RISKS.includes(own<SecurityRisk>(step, 'risk'))) {
        problems.push(`${label} needs a risk, one of ${RISKS.join(', ')}`);
        break;
      }
      if (index === 0 && Object.hasOwn(step, 'from')) {
        problems.push(
          `the first step of schedule ${name} applies from the start and has no from`
        );
        break;
      }
      if (index > 0 && !isSecurityDay(own(step, 'from'))) {
        problems.push(`${label} needs a from, a day in the form YYYY-MM-DD`);
        break;
      }
      const current = step as unknown as SecurityScheduleStep;
      const before = own<string>(previous, 'from');
      if (
        previous &&
        ((before !== undefined && own<string>(current, 'from') <= before) ||
          rankOf(current.risk) >= rankOf(previous.risk))
      ) {
        problems.push(
          `the days and the risks of schedule ${name} must rise from step to step`
        );
        break;
      }
      previous = current;
    }
  }
  return problems;
}

/** The problems of a list of different texts that must not be empty. */
function textListProblems(
  list: unknown,
  label: string,
  known: (value: string) => boolean,
  unknown: string
): string[] {
  if (
    !Array.isArray(list) ||
    !list.every(isNonEmptyText) ||
    new Set(list).size !== list.length
  )
    return [`${label} must be a list of different texts`];
  if (!list.length) return [`${label} must not be empty`];
  return list
    .filter((value) => !known(value))
    .map((value) => `${label} names ${unknown} ${shown(value)}`);
}

/**
 * Every problem of a profile document of a customer. The document is strict: an
 * unknown member, schedule, check or family, another schema, days or risks that
 * do not rise, a policy that is not usable and a newer library are problems.
 *
 * @internal
 * @param profile - A plain copy of the profile document.
 * @param context - What the catalogue of the call declares.
 * @returns The problems, none when the profile can be used.
 */
export function securityProfileProblems(
  profile: Record<string, unknown>,
  { checks, namespaces, versions }: SecurityProfileContext
): string[] {
  const problems: string[] = [];
  const checkIds = new Set(checks.map((check) => own<string>(check, 'id')));
  const families = new Set(checks.map((check) => own<string>(check, 'family')));
  for (const key of Object.keys(profile))
    if (!PROFILE_MEMBERS.includes(key))
      problems.push(`unknown member ${shown(key)}`);
  if (own(profile, 'kind') !== 'profile')
    problems.push('kind must be "profile"');
  if (own(profile, 'schema') !== 1) problems.push('schema must be 1');
  const id = own(profile, 'profile');
  if (bundledProfile(id))
    problems.push('the id of a bundled profile cannot be used again');
  else if (typeof id !== 'string' || !CUSTOM_ID.test(id))
    problems.push('profile must be an id of lower-case words with a dot');
  if (!isNonEmptyText(own(profile, 'title')))
    problems.push('title is required');
  const basis = own(profile, 'basis');
  if (basis !== undefined && !isNonEmptyText(basis))
    problems.push('basis must be a text');
  const extended = own(profile, 'extends');
  if (extended !== undefined && !bundledProfile(extended))
    problems.push(
      `extends must name a bundled profile: ${BUILTIN_SECURITY_PROFILES.map((item) => item.profile).join(', ')}`
    );

  const requires = own(profile, 'requires');
  const lib = own<string>(requires, 'lib');
  const cli = own<string>(requires, 'cli');
  if (
    !isObject(requires) ||
    !isSecurityVersion(lib) ||
    (cli !== undefined && !isSecurityVersion(cli)) ||
    Object.keys(requires).some((key) => key !== 'lib' && key !== 'cli')
  )
    problems.push('requires needs the frodo-lib version in lib');
  else {
    if (!securityVersionAtLeast(versions.lib, lib))
      problems.push(`needs frodo-lib >= ${lib}`);
    if (
      cli !== undefined &&
      (!versions.cli || !securityVersionAtLeast(versions.cli, cli))
    )
      problems.push(`needs frodo-cli >= ${cli}`);
  }

  problems.push(...scheduleProblems(own(profile, 'schedules')));

  const fixed = own(profile, 'risk');
  if (fixed !== undefined) {
    if (!isObject(fixed)) problems.push('risk must be an object');
    else
      for (const [id, risk] of Object.entries(fixed)) {
        if (!checkIds.has(id))
          problems.push(`risk names unknown check ${shown(id)}`);
        if (!RISKS.includes(risk as SecurityRisk))
          problems.push(
            `the risk of ${shown(id)} must be one of ${RISKS.join(', ')}`
          );
      }
  }

  const select = own(profile, 'select');
  if (select !== undefined) {
    if (!isObject(select)) problems.push('select must be an object');
    else
      for (const [key, list] of Object.entries(select)) {
        if (key === 'families')
          problems.push(
            ...textListProblems(
              list,
              'select.families',
              (value) => families.has(value),
              'unknown family'
            )
          );
        else if (key === 'checks')
          problems.push(
            ...textListProblems(
              list,
              'select.checks',
              (value) => checkIds.has(value),
              'unknown check'
            )
          );
        else if (key === 'exclude')
          problems.push(
            ...textListProblems(
              list,
              'select.exclude',
              (value) => checkIds.has(value) || families.has(value),
              'unknown check or family'
            )
          );
        else problems.push(`select has unknown member ${shown(key)}`);
      }
  }

  const policy = own(profile, 'policy');
  if (policy !== undefined) {
    if (!isObject(policy)) problems.push('policy must be an object');
    else
      try {
        problems.push(
          ...securityPolicyProblems(
            deepMergeSecurityPolicy(
              policyDefaultsJson as Record<string, unknown>,
              policy
            ),
            policyDefaultsJson as Record<string, unknown>,
            { namespaces }
          )
        );
      } catch (error) {
        problems.push(
          `policy cannot be merged (${error instanceof Error ? error.message : 'unknown error'})`
        );
      }
  }
  return problems;
}

/** A resolved profile of a document that has no problem. */
function resolved(
  document: SecurityProfile,
  origin: SecurityOrigin
): ResolvedSecurityProfile {
  const changes = structuredClone(document);
  const base = structuredClone(
    origin === 'custom'
      ? bundledProfile(own(changes, 'extends') ?? SECURITY_DEFAULT_PROFILE)
      : changes
  );
  const effective = {
    id: own<string>(changes, 'profile'),
    schedules: {
      ...own<object>(base, 'schedules'),
      ...own<object>(changes, 'schedules'),
    } as Record<SecurityScheduleName, SecurityScheduleStep[]>,
    risk: {
      ...own<object>(base, 'risk'),
      ...own<object>(changes, 'risk'),
    } as Record<string, SecurityRisk>,
    select:
      own<SecurityProfileSelection>(changes, 'select') ??
      own<SecurityProfileSelection>(base, 'select') ??
      {},
    policy: deepMergeSecurityPolicy(
      own<Record<string, unknown>>(base, 'policy') ?? {},
      own<Record<string, unknown>>(changes, 'policy') ?? {}
    ),
  };
  const basis = own<string>(changes, 'basis');
  return {
    ...effective,
    origin,
    title: own<string>(changes, 'title'),
    ...(basis === undefined ? {} : { basis }),
    sha256: createHash('sha256').update(stableText(effective)).digest('hex'),
  };
}

/** The default profile, `nist`. */
function defaultSecurityProfile(): ResolvedSecurityProfile {
  return resolved(bundledProfile(SECURITY_DEFAULT_PROFILE), 'frodo');
}

/**
 * A copy of the profile of a call as plain data, made once: the id of a bundled
 * profile as it is, and a document copied through JSON, so that a getter is read
 * once and what is checked is what is used.
 *
 * @internal
 * @param profile - What the caller gave, or nothing for the default.
 * @returns The id or the plain document.
 * @throws FrodoError if it is neither an id nor plain JSON data.
 */
export function securityProfileData(
  profile: unknown
): SecurityProfileInput | Record<string, unknown> {
  if (profile === undefined || profile === null)
    return SECURITY_DEFAULT_PROFILE;
  if (typeof profile === 'string') return profile;
  if (typeof profile !== 'object') throw new FrodoError(NOT_A_PROFILE);
  let copy: unknown;
  try {
    copy = JSON.parse(JSON.stringify(profile));
  } catch {
    throw new FrodoError(NOT_PLAIN_DATA);
  }
  if (!isObject(copy)) throw new FrodoError(NOT_A_PROFILE);
  return copy;
}

/**
 * The profile of a call, ready to use. An unknown or invalid profile is refused
 * here, never skipped: a skipped profile would lower risk silently.
 *
 * @internal
 * @param profile - The id of a bundled profile, a profile document, or nothing for the default.
 * @param context - What the catalogue of the call declares.
 * @returns The resolved profile.
 * @throws FrodoError if the profile cannot be used.
 */
export function resolveSecurityProfile(
  profile: unknown,
  context: SecurityProfileContext
): ResolvedSecurityProfile {
  const data = securityProfileData(profile);
  if (typeof data === 'string') {
    const bundled = bundledProfile(data);
    if (!bundled)
      throw new FrodoError(
        `Unknown security profile ${shown(data)}; the bundled profiles are ${BUILTIN_SECURITY_PROFILES.map((item) => item.profile).join(', ')}`
      );
    return resolved(bundled, 'frodo');
  }
  const document = data as Record<string, unknown>;
  const problems = securityProfileProblems(document, context);
  if (problems.length)
    throw new FrodoError(
      `Invalid security profile ${shown(own(document, 'profile') ?? '(no id)')}: ${problems.slice(0, PROBLEMS_SHOWN).join('; ')}${problems.length > PROBLEMS_SHOWN ? `; and ${problems.length - PROBLEMS_SHOWN} more` : ''}`
    );
  return resolved(document as unknown as SecurityProfile, 'custom');
}
