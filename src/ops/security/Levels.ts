/**
 * The levels of a mitigation: what a check lists (one to five entries, each with
 * its own level), the level that a call asks for, and the sentences that the
 * library itself says about a level. The module holds no state and reads
 * nothing but what it is given; it is internal to the security module and is
 * not part of the facade.
 */
import { types } from 'node:util';
import { FrodoError } from '../FrodoError';
import { securityOwnMember } from './Safety';
import type {
  SecurityMitigationEntry,
  SecurityMitigationLevel,
  SecurityMitigationPlan,
  SecurityPrecondition,
  SecurityScriptStep,
} from './SecurityTypes';
import { canonicalJson } from './WriteApproval';

/** The most levels that a check lists. */
export const SECURITY_LEVELS_MAX = 5;

/** The word that asks for the hard stop of a check, whatever its level is. */
export const SECURITY_HARD_STOP_WORD = 'hard-stop';

/**
 * What the library says about every level that is a hard stop, and the only
 * thing it says: a check file cannot leave it out or put other words in its
 * place, because the library puts it in the plan itself, as a confirmation,
 * and the digest that an approval is bound to covers every confirmation.
 */
export const SECURITY_HARD_STOP_SENTENCE =
  'This is a hard stop. It blocks further use of the flaw from now on. It ends no session that exists, revokes no privilege that was already granted, and undoes nothing that already happened.';

/** The answer for a finding that has no plan at the level that was asked for. */
export const SECURITY_NO_MITIGATION_AT_LEVEL =
  'This check has no mitigation at this level';

/**
 * The answer for a number that names the hard stop of a check: the hard stop is
 * asked for by its word, never by its number, since a number moves when a level
 * is added and the word does not.
 */
export const SECURITY_HARD_STOP_BY_WORD =
  'This level is the hard stop: ask for it with the word hard-stop';

/** The reasons that the library fixes for a finding that is refused because of the level that was asked for; apply tells these as they are. */
export const SECURITY_LEVEL_REASONS: readonly string[] = [
  SECURITY_NO_MITIGATION_AT_LEVEL,
  SECURITY_HARD_STOP_BY_WORD,
];

/** The sentence for a level that is not a level. */
export const SECURITY_NOT_A_LEVEL =
  'The level is a whole number from 1 to 5, or the word hard-stop';

/**
 * The sentence for a mitigation that is not a list of one to five entries, each
 * an object: the single object that every check file held before levels, a list
 * with no entry or too many, or anything else. It is the only problem that is
 * raised for such a check, and it names no value of the check.
 */
export const SECURITY_MITIGATION_NOT_A_LIST = 'mitigation must be a list';

/** The level that every call uses unless it asks for another: never the last, never the one that fits best. */
export const SECURITY_DEFAULT_LEVEL = 1;

/** What a call asks for: a level, or the hard stop of the check. */
export type SecurityLevelChoice = number | typeof SECURITY_HARD_STOP_WORD;

/**
 * The level that a call asks for, read from its `level` option. A call that does
 * not give one asks for level 1, and never for another: nothing is chosen for
 * the person, and nothing escalates. The option is a whole number from 1 to 5, or
 * exactly the text `hard-stop`; anything else (the text `"1"`, a fraction, a
 * number out of range, `NaN`, a big integer, an object, a list, `null`) is
 * refused with one fixed sentence that holds nothing of what was given.
 *
 * @internal
 * @param option - The value of the `level` option as the caller gave it, `undefined` when it gave none.
 * @returns The level, or the word `hard-stop`.
 * @throws FrodoError if the value is not a level.
 */
export function securityLevelChoiceOf(option: unknown): SecurityLevelChoice {
  if (option === undefined) return SECURITY_DEFAULT_LEVEL;
  if (option === SECURITY_HARD_STOP_WORD) return SECURITY_HARD_STOP_WORD;
  if (
    typeof option === 'number' &&
    Number.isInteger(option) &&
    option >= 1 &&
    option <= SECURITY_LEVELS_MAX
  )
    return option;
  throw new FrodoError(SECURITY_NOT_A_LEVEL);
}

/**
 * The entries of a mitigation as a list: the list that a check holds, read as
 * the data it must be, and nothing else. A single object is not read as a list
 * of one: it is refused like any other value that is not a list. The answer
 * does not depend on the members of the list: it must be a list that is not a
 * Proxy, of one to five entries (counted before any entry is looked at, so that
 * a list of ten thousand is refused at once), with no hole and no member besides
 * its entries, every entry an object that is neither a list nor a Proxy and is
 * held as data, not by a getter. Anything that throws when it is read is the
 * same answer.
 *
 * Only the shape is looked at here. What the members of an entry may hold is
 * asked of the loader of the catalogue.
 *
 * @internal
 * @param mitigation - The `mitigation` of a check, as the check holds it.
 * @returns The entries, in the order that the check lists them, or `undefined` when the value is not a list of entries.
 */
export function securityMitigationEntries(
  mitigation: unknown
): SecurityMitigationEntry[] | undefined {
  try {
    if (types.isProxy(mitigation) || !Array.isArray(mitigation))
      return undefined;
    const length = mitigation.length;
    if (length < 1 || length > SECURITY_LEVELS_MAX) return undefined;
    // the entries and the length are the only members of the list
    if (Reflect.ownKeys(mitigation).length !== length + 1) return undefined;
    for (let index = 0; index < length; index++) {
      const slot = Object.getOwnPropertyDescriptor(mitigation, index);
      if (
        slot === undefined ||
        !Object.hasOwn(slot, 'value') ||
        slot.enumerable !== true
      )
        return undefined;
      const entry: unknown = slot.value;
      if (
        entry === null ||
        typeof entry !== 'object' ||
        Array.isArray(entry) ||
        types.isProxy(entry)
      )
        return undefined;
    }
    return mitigation as SecurityMitigationEntry[];
  } catch {
    return undefined;
  }
}

/**
 * The entries of the mitigation of a check, as the check has them itself: a
 * member that only a prototype holds is a member that is not there.
 *
 * @internal
 * @param check - A check.
 * @returns The entries, in the order of their levels.
 * @throws Error if the mitigation of the check is not a list of entries. The sentence is fixed and holds nothing of the check.
 */
export function securityMitigationEntriesOf(
  check: unknown
): SecurityMitigationEntry[] {
  const entries = securityMitigationEntries(
    securityOwnMember(check, 'mitigation')
  );
  if (!entries) throw new Error(SECURITY_MITIGATION_NOT_A_LIST);
  return entries;
}

/**
 * The entry of the mitigation of a check that has this level.
 *
 * @internal
 * @param check - A check.
 * @param level - The level.
 * @returns The entry, or `undefined` when the check has none at that level.
 * @throws Error if the mitigation of the check is not a list of entries.
 */
export function securityMitigationEntryAt(
  check: unknown,
  level: number
): SecurityMitigationEntry | undefined {
  return securityMitigationEntriesOf(check).find(
    (entry) => securityOwnMember(entry, 'level') === level
  );
}

/**
 * The plan of a finding that a call asked for: the one at the level, or the one
 * that is the hard stop.
 *
 * @internal
 * @param plans - The plans of a finding, in the order of their levels.
 * @param choice - What was asked for.
 * @returns The plan, or `undefined` when the finding has none of that sort.
 */
export function securityPlanAtLevel(
  plans: SecurityMitigationPlan[],
  choice: SecurityLevelChoice
): SecurityMitigationPlan | undefined {
  return choice === SECURITY_HARD_STOP_WORD
    ? plans.find((plan) => securityOwnMember(plan, 'hardStop') === true)
    : plans.find((plan) => plan.level === choice);
}

/**
 * The levels that a finding has a plan for, with no value in them.
 *
 * @internal
 * @param plans - The plans of a finding, in the order of their levels.
 * @returns One member for each plan: its level, whether it is the hard stop, and its strategy.
 */
export function securityLevelsOf(
  plans: SecurityMitigationPlan[]
): SecurityMitigationLevel[] {
  return plans.map((plan) => ({
    level: plan.level,
    ...(securityOwnMember(plan, 'hardStop') === true ? { hardStop: true } : {}),
    strategy: plan.strategy,
  }));
}

/**
 * The preconditions of a plan that is the hard stop: the sentence of the
 * library first, as a confirmation, and then what the check lists, without a
 * second copy of the sentence.
 *
 * @internal
 * @param own - The preconditions that the check lists for the level.
 * @returns The preconditions of the plan.
 */
export function securityHardStopPreconditions(
  own: SecurityPrecondition[] | undefined
): SecurityPrecondition[] {
  return [
    { kind: 'confirm', message: SECURITY_HARD_STOP_SENTENCE },
    ...(Array.isArray(own) ? own : []).filter(
      (precondition) =>
        securityOwnMember(precondition, 'message') !==
        SECURITY_HARD_STOP_SENTENCE
    ),
  ];
}

/**
 * The steps of a script that write, `foreach` one by one; a step that is nested
 * deeper is the loader's problem, not looked at here.
 *
 * @internal
 * @param script - The script of a level.
 * @returns The steps that write.
 */
export function securityWritingSteps(script: unknown): SecurityScriptStep[] {
  if (!Array.isArray(script)) return [];
  const steps: SecurityScriptStep[] = [];
  for (const step of script as SecurityScriptStep[]) {
    if (step === null || typeof step !== 'object') continue;
    if (step.op === 'foreach') {
      for (const inner of Array.isArray(step.do) ? step.do : [])
        if (
          inner !== null &&
          typeof inner === 'object' &&
          inner.op !== 'foreach' &&
          inner.op !== 'assert'
        )
          steps.push(inner);
    } else if (step.op !== 'assert') steps.push(step);
  }
  return steps;
}

/**
 * What one writing step writes, as text: the operation, the path it changes
 * (`path`; `to` of `add-element`; `from` and `path` of `set-in-element`) and the
 * value it gives (`to`, `value`, `values`, `matching`). What the step is
 * conditioned on (`when`, `where`) is not part of it.
 */
function writeSignature(step: SecurityScriptStep): string {
  return canonicalJson([
    step.op,
    step.op === 'add-element'
      ? [step.to]
      : step.op === 'set-in-element'
        ? [step.from, step.path]
        : [step.path],
    [
      step.op === 'add-element' ? undefined : step.to,
      step.value,
      step.values,
      step.op === 'remove-values'
        ? securityOwnMember(step, 'matching')
        : undefined,
    ],
  ]);
}

/**
 * What a list of entries must be, beyond the shape that
 * {@link securityMitigationEntries} reads. Each problem names the places of the
 * entries and never a value that the check holds. The rules of a list:
 *
 * - `level` is a whole number from 1 to 5 that the entry has itself, as data,
 *   and the levels rise from entry to entry: none repeats, none falls;
 * - `hardStop` is true or false, on one entry at most, never on an `automatic`
 *   entry (it need not be the highest level);
 * - no two entries make the same write, where a write is the operation, the path
 *   and the value of a step (the conditions of a step are not compared);
 * - no two entries have the same `summary`;
 * - a parameter name is declared by one entry only, or the same by every entry
 *   that declares it.
 *
 * @internal
 * @param entries - The entries, as {@link securityMitigationEntries} returned them.
 * @returns The problems, none when the list is as it must be.
 */
export function securityMitigationListProblems(
  entries: SecurityMitigationEntry[]
): string[] {
  const problems: string[] = [];
  let previous = 0;
  let hardStops = 0;
  const here = (index: number) => `mitigation[${index}]`;
  entries.forEach((entry, index) => {
    const level = securityOwnMember(entry, 'level');
    if (
      typeof level !== 'number' ||
      !Number.isInteger(level) ||
      level < 1 ||
      level > SECURITY_LEVELS_MAX
    )
      problems.push(
        `${here(index)}.level must be a whole number from 1 to ${SECURITY_LEVELS_MAX}`
      );
    else if (level <= previous)
      problems.push(
        `${here(index)}.level must be higher than the level of the entry before it`
      );
    else previous = level;
    if (Object.hasOwn(entry, 'hardStop')) {
      const hardStop = securityOwnMember(entry, 'hardStop');
      if (typeof hardStop !== 'boolean')
        problems.push(`${here(index)}.hardStop must be true or false`);
      else if (hardStop) {
        hardStops++;
        if (securityOwnMember(entry, 'strategy') === 'automatic')
          problems.push(
            `${here(index)}.hardStop cannot be on an automatic mitigation`
          );
      }
    }
  });
  if (hardStops > 1)
    problems.push('only one mitigation entry may be the hard stop');
  if (entries.length < 2) return problems;

  const written = new Map<string, number>();
  const sameWrite = new Set<string>();
  const summaries = new Map<string, number>();
  const parameters = new Map<string, { index: number; declared: string }>();
  entries.forEach((entry, index) => {
    const seen = new Set<string>();
    try {
      for (const step of securityWritingSteps(
        securityOwnMember(entry, 'script')
      )) {
        const signature = writeSignature(step);
        if (seen.has(signature)) continue;
        seen.add(signature);
        const earlier = written.get(signature);
        if (earlier === undefined) written.set(signature, index);
        else if (earlier !== index)
          sameWrite.add(`${here(earlier)} and ${here(index)}`);
      }
    } catch {
      problems.push(
        `${here(index)}: the writes of the script cannot be compared`
      );
    }
    const summary = securityOwnMember(entry, 'summary');
    if (typeof summary === 'string' && summary) {
      const earlier = summaries.get(summary);
      if (earlier === undefined) summaries.set(summary, index);
      else
        problems.push(
          `${here(earlier)} and ${here(index)} have the same summary`
        );
    }
    const declared = securityOwnMember(entry, 'params');
    if (declared !== null && typeof declared === 'object') {
      for (const [name, specification] of Object.entries(declared)) {
        let text: string;
        try {
          text = canonicalJson(specification);
        } catch {
          text = '';
          problems.push(`${here(index)}: a parameter cannot be compared`);
        }
        const earlier = parameters.get(name);
        if (earlier === undefined)
          parameters.set(name, { index, declared: text });
        else if (earlier.declared !== text)
          problems.push(
            `a parameter is declared differently by ${here(earlier.index)} and ${here(index)}`
          );
      }
    }
  });
  for (const pair of sameWrite) problems.push(`${pair} make the same write`);
  return problems;
}
