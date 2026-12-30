import { randomUUID } from 'node:crypto';
import { getEnvInfo } from '../../api/cloud/EnvInfoApi';
import type { State } from '../../shared/State';
import { FrodoError } from '../FrodoError';
import {
  checkSecurityDeployment,
  checkSecurityEnvironment,
} from './Environment';
import {
  applySecurityWrites,
  runSecurityChecks,
  securityGet,
} from './Evaluate';
import {
  buildSecurityJournalEntry,
  SECURITY_JOURNAL_MAX_ENTRIES,
  type SecurityJournal,
  type SecurityJournalEntry,
} from './Journal';
import {
  SECURITY_HARD_STOP_WORD,
  SECURITY_LEVEL_REASONS,
  securityLevelChoiceOf,
  securityMitigationEntriesOf,
  securityMitigationEntryAt,
  securityWritingSteps,
  type SecurityLevelChoice,
} from './Levels';
import { resolveSecurityWritePlansDetailed } from './Mitigate';
import {
  securityReadBackDifferences,
  securityStoredObjectDifferences,
} from './ReadBack';
import {
  createSecurityReferenceReader,
  SECURITY_REFERENCES_REASONS,
  SECURITY_REFERENCES_UNREADABLE,
} from './References';
import { securityOwnMember } from './Safety';
import type { SecurityWriteResult } from './SecurityOps';
import type {
  SecurityCheck,
  SecurityDeployment,
  SecurityFinding,
  SecurityLoadedCatalogue,
  SecurityOrigin,
  SecurityWriteApproval,
  SecurityWritePlanStatus,
  SecurityWriteResultStatus,
} from './SecurityTypes';
import { securityWriteFailureCause } from './Sources/Cause';
import { checkSecurityWriteApproval } from './WriteApproval';
import {
  createSecuritySourceWriter,
  isSecurityElementSource,
  securityCheckProblem,
  securityLevelProblem,
  securityWritesProblem,
  type SecurityAllowedWrite,
  type SecurityElementWriter,
  type SecuritySourceWriter,
} from './Writers';

/**
 * Seams of the code that writes, for tests only. The public methods never
 * pass them: what a caller can change is what its options say, and nothing
 * else. Every seam has a default that is the real thing.
 *
 * @internal
 */
export interface SecurityWriteInternals {
  /** A list of writes other than the list of the library, for a test that needs a second row. */
  allowed?: readonly SecurityAllowedWrite[];
  /** What the environment answers about itself. Default: the environment information of the tenant. */
  readEnvInfo?: (state: State) => Promise<unknown>;
  /** The writer of a source. Default: the writer of the library. */
  writerFor?: typeof createSecuritySourceWriter;
  /** The reader of what names a journey. Default: the references of the journey, read from the deployment. */
  referencesFor?: typeof createSecurityReferenceReader;
  /** The clock. Default: the system clock. */
  now?: () => Date;
  /** The ids of runs and entries. Default: random ids. */
  newId?: () => string;
}

/** What a call has when no seams are given: nothing, as an object that inherits nothing. */
const NO_SEAMS: SecurityWriteInternals = Object.freeze(
  Object.create(null) as SecurityWriteInternals
);

/**
 * The seams of a call, each read as a member that the object has itself and
 * never as one that it inherits, so that a polluted `Object.prototype` can
 * reach none of them, with the real thing for every seam that is not given.
 *
 * @internal
 * @param internals - The seams of the tests, or nothing.
 * @returns The six seams.
 */
export function securityWriteSeams(
  internals: SecurityWriteInternals = NO_SEAMS
): Pick<
  SecurityWriteContext,
  'allowed' | 'readEnvInfo' | 'writerFor' | 'referencesFor' | 'now' | 'newId'
> {
  const given = <K extends keyof SecurityWriteInternals>(
    name: K
  ): SecurityWriteInternals[K] =>
    Object.hasOwn(internals, name) ? internals[name] : undefined;
  return {
    allowed: given('allowed'),
    readEnvInfo: given('readEnvInfo') ?? ((state) => getEnvInfo({ state })),
    writerFor: given('writerFor') ?? createSecuritySourceWriter,
    referencesFor: given('referencesFor') ?? createSecurityReferenceReader,
    now: given('now') ?? (() => new Date()),
    newId: given('newId') ?? randomUUID,
  };
}

/** What the code that writes needs from a call: what the methods work out first, the same for apply and revert. */
export interface SecurityWriteContext {
  loaded: SecurityLoadedCatalogue;
  deployment: SecurityDeployment;
  versions: { lib: string; catalogue: string };
  state: State;
  /** The working journal: the journal of the caller with the entries of this call, which grows and changes as the call goes on. */
  journal: SecurityJournal;
  saveJournal: (next: SecurityJournal) => void | Promise<void>;
  /** The id that the entries of this call share. */
  run: string;
  allowed: readonly SecurityAllowedWrite[] | undefined;
  readEnvInfo: (state: State) => Promise<unknown>;
  writerFor: typeof createSecuritySourceWriter;
  referencesFor: typeof createSecurityReferenceReader;
  now: () => Date;
  newId: () => string;
}

/** What a step of a call hands back: the result, and whether the run goes on. */
export interface SecurityWriteStep {
  result: SecurityWriteResult;
  /** True when the findings after this one are not tried. */
  stop?: boolean;
}

/** The fixed text of every result that is `skipped`. */
export const SKIPPED_REASON = 'An earlier finding stopped the run';
const NO_WRITER = 'The library has no writer for the source of this check';
const NOT_LOADED = 'The check of the finding is not loaded';
const JOURNAL_FULL = `The journal holds ${SECURITY_JOURNAL_MAX_ENTRIES} entries, the most that a journal may hold`;
const ID_TAKEN = 'The id of the new journal entry is already taken';
const NOT_SAVED_BEFORE =
  'The journal could not be saved, so nothing was written';
const NOT_SAVED_AFTER =
  'The journal could not be saved with how the write went';
const NOT_READ_BACK =
  'The change was sent, but the object could not be read back, so what the write did is not known';
const STILL_THERE = 'The finding is still there after the write';
const REQUEST_FAILED_BUT_WRITTEN =
  'The request failed, but the read-back shows the change';
const REQUEST_FAILED = 'The platform did not take the change';
const NOT_CHECKED_AFTER = 'The finding could not be checked on the read-back';
const PROOF_FAILED =
  'The object to write is not the object that was read with exactly the planned change';
const DATA_NOT_SOURCE =
  'The data of the plan is not the object that the source answered';
const NOT_LOCATED =
  'The object that the finding is about cannot be addressed, so it is changed by a person';
const NOT_READ_OBJECT = 'The object could not be read, so nothing was written';
const NOT_CONFIRMATION =
  'The mitigation has a condition that the library cannot check, so the change is made by a person';
const CANNOT_PLAN = 'The finding could not be planned';
/** The fixed text of a result that an unexpected error made: what was written, if anything, is not known. */
export const UNKNOWN_ERROR =
  'An unexpected error stopped the finding, so what was written, if anything, is not known';

const planResultStatus: Record<
  Exclude<SecurityWritePlanStatus, 'ready'>,
  SecurityWriteResultStatus
> = {
  manual: 'manual',
  changed: 'changed',
  gone: 'gone',
  unreadable: 'unreadable',
  refused: 'refused',
};
const planResultReason: Record<
  Exclude<SecurityWritePlanStatus, 'ready'>,
  string | undefined
> = {
  manual: 'The mitigation of this finding is a manual task',
  // the reasons of these two are fixed texts of the plan
  changed: undefined,
  gone: undefined,
  unreadable: 'The source of the finding could not be read',
  refused: 'The plan of the finding is refused',
};

/**
 * Who writes: the identity of the credential, taken from the state with no
 * request. A service account is named by its id, a user by the name they
 * signed in with. `undefined` when the state names none, and then nothing is
 * written, because a journal entry says who wrote.
 *
 * @internal
 * @param state - The state of the connection.
 * @returns The identity, or `undefined`.
 */
export function securityCredentialOf(state: State): string | undefined {
  const identity = state.getUseBearerTokenForAmApis()
    ? state.getServiceAccountId()
    : state.getUsername();
  return typeof identity === 'string' && identity ? identity : undefined;
}

/**
 * Whether an answer of the library says no: it has a `reason` of its own. A
 * `reason` that the answer only inherits (a polluted `Object.prototype`) says
 * nothing, whatever its value is.
 *
 * @internal
 * @param answer - What a check of the library answered.
 * @returns Whether the answer carries a reason of its own.
 */
export function securityAnswerRefuses<T extends object>(
  answer: T
): answer is Extract<T, { reason: string }> {
  return Object.hasOwn(answer, 'reason');
}

/**
 * Why the environment does not take a direct change now, or `undefined` when
 * it does: the deployment is looked at first, with no request, and then the
 * environment information of the deployment is asked, every time, with no
 * memory of an earlier answer. What the answer means depends on the type of the
 * connection: a Cloud tenant has to say that it takes a change, and an
 * information that cannot be read is a tenant that does not; a ForgeOps or
 * Classic deployment answers nothing of that sort, so only an answer that is the
 * one of a Cloud tenant stands against it.
 *
 * @internal
 * @param context - The deployment, the state and the reader of the environment information.
 * @returns A fixed reason, or `undefined`.
 */
export async function securityEnvironmentRefusal({
  deployment,
  state,
  readEnvInfo,
}: Pick<SecurityWriteContext, 'deployment' | 'state' | 'readEnvInfo'>): Promise<
  string | undefined
> {
  const deployed = checkSecurityDeployment(deployment);
  if (securityAnswerRefuses(deployed)) return deployed.reason;
  let info: unknown;
  try {
    info = await readEnvInfo(state);
  } catch {
    info = undefined;
  }
  const answer = checkSecurityEnvironment({ deployment, info });
  return securityAnswerRefuses(answer) ? answer.reason : undefined;
}

/**
 * Give the journal to the hook of the caller and wait for it. The hook gets a
 * copy, so that what it does with the journal cannot change the one that the
 * call works on. Whatever the hook does wrong (it rejects, it throws) is an
 * answer, never an error of the call.
 *
 * @internal
 * @param context - The journal and the hook.
 * @returns Whether the hook took the journal.
 */
export async function saveSecurityJournal({
  journal,
  saveJournal,
}: Pick<SecurityWriteContext, 'journal' | 'saveJournal'>): Promise<boolean> {
  try {
    await saveJournal(structuredClone(journal));
    return true;
  } catch {
    return false;
  }
}

/** A copy of an entry that has another status, and nothing else different. */
export const withEntryStatus = (
  entry: SecurityJournalEntry,
  status: SecurityJournalEntry['status']
): SecurityJournalEntry => ({ ...structuredClone(entry), status });

/** Read the whole object of a source; `undefined` in the first place of the pair when it cannot be read. */
export async function readWhole(
  writer: SecuritySourceWriter
): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try {
    // the stored object, when the source answers more than that
    return {
      ok: true,
      value: writer.readStored
        ? await writer.readStored()
        : await writer.read(),
    };
  } catch {
    return { ok: false };
  }
}

/**
 * Whether two lists of paths are the same set, which is how a proof that an
 * object differs from another in exactly the planned places reads.
 */
export const sameSecurityPaths = (left: string[], right: string[]): boolean => {
  const one = [...new Set(left)].sort();
  const other = [...new Set(right)].sort();
  return (
    one.length === other.length &&
    one.every((path, position) => path === other[position])
  );
};

/**
 * Prove that an object is another object with exactly some properties
 * changed, each to the value it is meant to have: no other path differs, and
 * each changed path holds its value. The proof is made on the two objects
 * themselves, by the same comparison that reads a write back, and never on
 * what the plan says.
 *
 * @internal
 * @param before - The object that was read.
 * @param after - The object that would be written.
 * @param changes - The paths that change and the value each gets.
 * @returns Whether `after` is `before` with exactly these changes.
 */
export function securityDiffersExactlyBy(
  before: unknown,
  after: unknown,
  changes: { path: string; to: unknown }[]
): boolean {
  const differences = securityReadBackDifferences(before, after);
  if (
    differences.total !== differences.paths.length ||
    !sameSecurityPaths(
      differences.paths,
      changes.map((change) => change.path)
    )
  )
    return false;
  return changes.every(
    (change) =>
      securityReadBackDifferences(securityGet(after, change.path), change.to)
        .total === 0
  );
}

/** The options of {@link applySecurityMitigations}. */
export interface ApplySecurityMitigationsOptions {
  /** The findings, of one realm, as a scan returned them. */
  findings: SecurityFinding[];
  /** The catalogue the checks of the findings come from. */
  loaded: SecurityLoadedCatalogue;
  policy: Record<string, unknown>;
  deployment: SecurityDeployment;
  /** The canonical realm of the findings. */
  realm: string;
  versions: { lib: string; catalogue: string };
  params?: Record<string, Record<string, unknown>>;
  /** The level to apply, for every finding of the call: a level from 1 to 5, or `hard-stop`. Level 1 when it is left out, and never another. The hard stop is asked for by its word and never by its number: a number that names it is refused, with the levels that the finding has. */
  level?: SecurityLevelChoice;
  approvals: SecurityWriteApproval[];
  /** The journal of the caller, already checked. It is copied, never changed. */
  journal: SecurityJournal;
  saveJournal: (next: SecurityJournal) => void | Promise<void>;
  state: State;
}

/**
 * Apply the mitigation of findings, one at a time, in the order that they
 * were given. For each finding: the checks that need no request (the check
 * is a check of the library and is on the list of writes, the finding has
 * one approval, the journal has room), then the environment, then a fresh
 * read and a fresh plan made by the same code that makes the plan the caller
 * saw, the checks of that plan against the list, the approval and the
 * preconditions, the object to write (the object that was read, with exactly
 * the planned change, proven), the entry that is `pending` in the journal
 * before the request, the request, the read-back, and the entry as the
 * read-back says. The first read-back that is not as expected, or that
 * cannot be made, stops the run: the findings after it are `skipped`, and
 * nothing is ever written to put things back.
 *
 * Whatever is wrong with one finding is the answer for it, with a fixed text
 * that names no value of the configuration. Only what the caller got wrong
 * (see the method) is an error, and it is raised before the first request.
 *
 * @internal
 * @param options - What the call works from.
 * @param internals - The seams of the tests.
 * @returns One result for each finding, in the order of the findings.
 */
export async function applySecurityMitigations(
  options: ApplySecurityMitigationsOptions,
  internals?: SecurityWriteInternals
): Promise<SecurityWriteResult[]> {
  const seams = securityWriteSeams(internals);
  const context: SecurityWriteContext = {
    loaded: options.loaded,
    deployment: options.deployment,
    versions: options.versions,
    state: options.state,
    journal: structuredClone(options.journal),
    saveJournal: options.saveJournal,
    run: seams.newId(),
    ...seams,
  };
  const results: SecurityWriteResult[] = [];
  let stopped = false;
  for (const finding of options.findings) {
    if (stopped) {
      results.push({
        findingId: finding.id,
        status: 'skipped',
        reason: SKIPPED_REASON,
      });
      continue;
    }
    const step = await applyOne(context, options, finding).catch(
      (): SecurityWriteStep => {
        // Nothing here is meant to throw. If something does, what was written
        // is not known, so this is said, the entry (if one was made) stays as
        // it is, and the run stops.
        const entry = context.journal.entries.find(
          (item) => item.run === context.run && item.findingId === finding.id
        );
        return {
          result: {
            findingId: finding.id,
            status: 'unexpected',
            reason: UNKNOWN_ERROR,
            differences: [],
            ...(entry ? { entry: structuredClone(entry) } : {}),
          },
          stop: true,
        };
      }
    );
    results.push(step.result);
    stopped = step.stop === true;
  }
  return results;
}

/**
 * The origin of a loaded check, as the check has it itself. A check that has
 * none is not a check of the library, and nothing is written for it.
 *
 * @internal
 * @param check - A check of the loaded catalogue.
 * @returns The origin, or `undefined`.
 */
export const securityOriginOf = (check: unknown): SecurityOrigin | undefined =>
  securityOwnMember(check, 'origin') as SecurityOrigin | undefined;

/** The preconditions of a mitigation or of its plan: the list that it has itself, and none when it has none. */
function preconditionsOf(holder: unknown): unknown[] {
  const list = securityOwnMember(holder, 'preconditions');
  return Array.isArray(list) ? list : [];
}

/** The entry of the mitigation of a check for the level that a call asks for, or `undefined` when the check has none. */
function levelAsked(
  check: SecurityCheck,
  option: SecurityLevelChoice | undefined
): unknown {
  const choice = securityLevelChoiceOf(option);
  return choice === SECURITY_HARD_STOP_WORD
    ? securityMitigationEntriesOf(check).find(
        (entry) => securityOwnMember(entry, 'hardStop') === true
      )
    : securityMitigationEntryAt(check, choice);
}

/** Apply the mitigation of one finding. */
async function applyOne(
  context: SecurityWriteContext,
  options: ApplySecurityMitigationsOptions,
  finding: SecurityFinding
): Promise<SecurityWriteStep> {
  const refuse = (reason: string): SecurityWriteStep => ({
    result: { findingId: finding.id, status: 'refused', reason },
  });
  const check = context.loaded.checks.find((item) => item.id === finding.check);
  if (!check) return refuse(NOT_LOADED);
  // what needs no request comes first: the type of the deployment, and the list
  // of writes for that type, so that nothing is asked about a type that no row names
  const deployed = checkSecurityDeployment(context.deployment);
  if (securityAnswerRefuses(deployed)) return refuse(deployed.reason);
  const listed = securityCheckProblem({
    check: finding.check,
    origin: securityOriginOf(check),
    deployment: context.deployment,
    allowed: context.allowed,
  });
  if (listed) return refuse(listed);
  // a level of a listed check can write a property that no live test has put on the list
  const level = levelAsked(check, options.level);
  const notShown = level
    ? securityLevelProblem({
        check: finding.check,
        paths: securityWritingSteps(securityOwnMember(level, 'script')).map(
          (step) => step.path
        ),
        allowed: context.allowed,
      })
    : null;
  if (notShown) return refuse(notShown);
  const approvals = options.approvals.filter(
    (approval) => securityOwnMember(approval, 'findingId') === finding.id
  );
  if (approvals.length > 1)
    return refuse('The finding has more than one approval');
  if (!approvals.length) return refuse('The finding has no approval');
  if (context.journal.entries.length >= SECURITY_JOURNAL_MAX_ENTRIES)
    return refuse(JOURNAL_FULL);
  const writer = context.writerFor({
    source: check.read,
    realm: options.realm,
    state: context.state,
  });
  if (!writer) return refuse(NO_WRITER);
  const elements = isSecurityElementSource(writer) ? writer : undefined;

  const environment = await securityEnvironmentRefusal(context);
  if (environment) return refuse(environment);

  // a fresh read and a fresh plan, by the code that makes the plan
  let whole: unknown;
  let resolved;
  try {
    [resolved] = await resolveSecurityWritePlansDetailed({
      findings: [finding],
      loaded: context.loaded,
      policy: options.policy,
      deployment: context.deployment,
      realm: options.realm,
      readSource: async () => {
        whole = await (elements
          ? elements.view()
          : (writer as SecuritySourceWriter).read());
        return whole;
      },
      params: options.params,
      level: options.level,
      readReferences: context.referencesFor({
        state: context.state,
        realm: options.realm,
      }),
    });
  } catch (error) {
    return refuse(error instanceof FrodoError ? error.message : CANNOT_PLAN);
  }
  const { plan } = resolved;
  if (plan.status !== 'ready') {
    // the refusals because of the level that was asked for, and those because of what names a journey, have a fixed text of the library that the person needs; the first also give the levels that the finding has
    const fixed = securityOwnMember(plan, 'reason') as string;
    const ofTheLevel =
      plan.status === 'refused' && SECURITY_LEVEL_REASONS.includes(fixed);
    const ofTheReferences =
      (plan.status === 'refused' &&
        SECURITY_REFERENCES_REASONS.includes(fixed)) ||
      (plan.status === 'unreadable' &&
        fixed === SECURITY_REFERENCES_UNREADABLE);
    const levels = ofTheLevel ? securityOwnMember(plan, 'levels') : undefined;
    return {
      result: {
        findingId: finding.id,
        status: planResultStatus[plan.status],
        ...(plan.status === 'changed' ||
        plan.status === 'gone' ||
        ofTheLevel ||
        ofTheReferences
          ? { reason: securityOwnMember(plan, 'reason') as string | undefined }
          : { reason: planResultReason[plan.status] }),
        ...(Array.isArray(levels) ? { levels: structuredClone(levels) } : {}),
      },
    };
  }
  const live = securityOwnMember(resolved, 'check') as
    SecurityCheck | undefined;
  const resolvedData = securityOwnMember(resolved, 'data');
  // the data is what was read, or, for a source of elements, one element of what was read
  const ofWhatWasRead = elements
    ? Array.isArray(whole) && whole.includes(resolvedData)
    : resolvedData === whole;
  if (!live || resolvedData === undefined || !ofWhatWasRead)
    return refuse(DATA_NOT_SOURCE);

  // the origin is the one of the loaded catalogue, never what a caller says
  const writes = securityWritesProblem({
    check: finding.check,
    origin: securityOriginOf(live),
    writes: plan.writes,
    deployment: context.deployment,
    allowed: context.allowed,
  });
  if (writes) return refuse(writes);
  const preconditions = [
    ...preconditionsOf(plan.report),
    ...preconditionsOf(
      securityMitigationEntryAt(
        live,
        securityOwnMember(plan, 'level') as number
      )
    ),
  ];
  if (
    preconditions.some(
      (precondition) => securityOwnMember(precondition, 'kind') !== 'confirm'
    )
  )
    return refuse(NOT_CONFIRMATION);
  const approved = checkSecurityWriteApproval({
    plan,
    approval: approvals[0],
    fingerprint: finding.fingerprint,
    references: securityOwnMember(resolved, 'references') as
      string[] | undefined,
  });
  if (securityAnswerRefuses(approved)) return refuse(approved.reason);

  // the object that is written: the data that was read, or the one object that its element names, read now
  let target: SecuritySourceWriter;
  let element: SecurityElementWriter | undefined;
  let current: unknown;
  if (elements) {
    element = elements.locate(resolvedData);
    if (!element) return refuse(NOT_LOCATED);
    target = element;
    const stored = await readWhole(target);
    if (!stored.ok)
      return {
        result: {
          findingId: finding.id,
          status: 'unreadable',
          reason: NOT_READ_OBJECT,
        },
      };
    current = stored.value;
    const unfitRead = target.refuse(current);
    if (unfitRead) return refuse(unfitRead);
  } else {
    target = writer as SecuritySourceWriter;
    current = target.storedOf?.(whole) ?? whole;
  }

  // the object to write: the object that was read, with exactly the planned change
  const changing = plan.writes.filter((write) => write.writes);
  let body: unknown;
  try {
    body = structuredClone(current);
    applySecurityWrites(body, structuredClone(plan.writes));
  } catch {
    return refuse(PROOF_FAILED);
  }
  if (
    !securityDiffersExactlyBy(
      current,
      body,
      changing.map((write) => ({
        path: write.path as string,
        to: write.to,
      }))
    )
  )
    return refuse(PROOF_FAILED);
  const unfit = target.refuse(body);
  if (unfit) return refuse(unfit);
  const unmet = await target.requirement?.(
    changing.map((write) => ({ path: write.path as string, to: write.to }))
  );
  if (unmet) return refuse(unmet);

  // the entry is written to the journal before the request
  const built = buildSecurityJournalEntry({
    // the finding that the plan found again, never the one that the caller built
    finding: { id: plan.findingId, check: live.id, realm: options.realm },
    plan,
    id: context.newId(),
    run: context.run,
    status: 'pending',
    now: context.now(),
    credential: securityCredentialOf(context.state),
    versions: context.versions,
    origin: securityOriginOf(live),
    allowed: context.allowed,
  });
  if (securityAnswerRefuses(built)) return refuse(built.reason);
  const pending = built.entry;
  if (context.journal.entries.some((entry) => entry.id === pending.id))
    return refuse(ID_TAKEN);
  context.journal.entries.push(pending);
  if (!(await saveSecurityJournal(context))) {
    context.journal.entries.pop();
    return refuse(NOT_SAVED_BEFORE);
  }

  // the request, and then a read whatever it answered
  let requestFailed = false;
  let cause = '';
  try {
    await target.write(body);
  } catch (error) {
    requestFailed = true;
    cause = securityWriteFailureCause(error);
  }
  const back = await readWhole(target);
  if (!back.ok)
    return {
      result: {
        findingId: finding.id,
        status: 'unreadable',
        reason: NOT_READ_BACK,
        entry: structuredClone(pending),
      },
      stop: true,
    };
  const actual = back.value;

  let status: SecurityWriteResultStatus;
  let reason: string | undefined;
  let differences: string[] | undefined;
  const fromBody = securityStoredObjectDifferences(body, actual);
  if (fromBody.total === 0) {
    const remains = await findingRemains({
      options,
      check: live,
      finding,
      subject: plan.subject,
      actual: element ? [element.element(actual)] : actual,
    });
    if (remains === 'no') {
      status = 'applied';
      if (requestFailed) reason = REQUEST_FAILED_BUT_WRITTEN;
    } else {
      status = 'unexpected';
      differences = [];
      reason = remains === 'yes' ? STILL_THERE : NOT_CHECKED_AFTER;
    }
  } else if (
    requestFailed &&
    securityStoredObjectDifferences(current, actual).total === 0
  ) {
    status = 'failed';
    reason = `${REQUEST_FAILED}${cause}`;
  } else {
    status = 'unexpected';
    differences = fromBody.paths;
  }

  const journaled = withEntryStatus(
    pending,
    status === 'applied'
      ? 'applied'
      : status === 'failed'
        ? 'failed'
        : 'unexpected'
  );
  context.journal.entries[context.journal.entries.length - 1] = journaled;
  const saved = await saveSecurityJournal(context);
  const reasons = [reason, saved ? undefined : NOT_SAVED_AFTER].filter(Boolean);
  return {
    result: {
      findingId: finding.id,
      status,
      ...(reasons.length ? { reason: reasons.join('. ') } : {}),
      entry: structuredClone(journaled),
      ...(differences ? { differences } : {}),
    },
    stop: status === 'unexpected',
  };
}

/**
 * Whether the finding is still there on what was read back: the check is run
 * again on that object, and nothing else is read.
 */
async function findingRemains({
  options,
  check,
  finding,
  subject,
  actual,
}: {
  options: ApplySecurityMitigationsOptions;
  check: SecurityCheck;
  finding: SecurityFinding;
  subject: { type: string; id: string } | undefined;
  actual: unknown;
}): Promise<'yes' | 'no' | 'unknown'> {
  try {
    const after = await runSecurityChecks({
      checks: [check],
      policy: options.policy,
      deployment: options.deployment,
      realm: options.realm,
      params: options.params ?? {},
      readSource: () => structuredClone(actual),
    });
    if (!after.evaluatedChecks.includes(check.id)) return 'unknown';
    return after.findings.some(
      (item) =>
        item.id === finding.id ||
        (subject !== undefined &&
          item.subject.type === subject.type &&
          item.subject.id === subject.id)
    )
      ? 'yes'
      : 'no';
  } catch {
    return 'unknown';
  }
}
