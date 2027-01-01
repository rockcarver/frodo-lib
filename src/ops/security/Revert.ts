import type { State } from '../../shared/State';
import {
  readWhole,
  saveSecurityJournal,
  securityAnswerRefuses,
  securityCredentialOf,
  securityDiffersExactlyBy,
  securityEnvironmentRefusal,
  securityOriginOf,
  securityWriteSeams,
  SKIPPED_REASON,
  UNKNOWN_ERROR,
  withEntryStatus,
  type SecurityWriteContext,
  type SecurityWriteInternals,
  type SecurityWriteStep,
} from './Apply';
import { canonicalSecurityRealm } from './Baseline';
import { securityComponentOfSource } from './Components';
import { checkSecurityDeployment } from './Environment';
import {
  securityCheckSubject,
  securityFindingDigest,
  securityFindingIdMatches,
  securityGet,
  securitySetPath,
} from './Evaluate';
import {
  findRevertibleSecurityJournalEntries,
  securityJournalRevertProblem,
  selectSecurityJournalEntries,
  type SecurityJournal,
  type SecurityJournalEntry,
  type SecurityJournalSelector,
} from './Journal';
import { securityMitigationEntries } from './Levels';
import {
  securityReadBackDifferences,
  securityStoredObjectDifferences,
} from './ReadBack';
import { securityOwnMember } from './Safety';
import type { SecurityWriteResult } from './SecurityOps';
import type {
  SecurityCheck,
  SecurityDeployment,
  SecurityLoadedCatalogue,
  SecurityOrigin,
  SecurityScriptStep,
  SecurityWriteResultStatus,
} from './SecurityTypes';
import { securityWriteFailureCause } from './Sources/Cause';
import {
  isSecurityElementSource,
  securityRevertProblem,
  type SecurityElementWriter,
  type SecuritySourceWriter,
} from './Writers';

const NOT_LOADED = 'The check of the entry is not loaded';
const NO_WRITER = 'The library has no writer for the source of this check';
const OTHER_REALM = 'The entry is of another realm than the one asked for';
const NOT_READ = 'The object could not be read, so nothing was written';
const NOT_LOCATED =
  'The object that the entry is about cannot be told apart, or is not there, so it is changed back by a person';
const NOT_THE_FINDING =
  'The finding id of the entry is not the id of a finding of the object that it names, so it is left as it is';
const NOT_ONE_LEVEL =
  'The changes of the entry are not what one level of the mitigation of its check writes, so it is left as it is';
const NOT_AFTER_THE_WRITE =
  'The property is not what it was after the write, so it is left as it is';
const PROOF_FAILED =
  'The object to write is not the object that was read with exactly the journaled change';
const NOT_SAVED_BEFORE =
  'The journal could not be saved, so nothing was written';
const NOT_SAVED_AFTER =
  'The journal could not be saved with how the write went';
const NOT_READ_BACK =
  'The change was sent, but the object could not be read back, so what the write did is not known';
const REQUEST_FAILED_BUT_WRITTEN =
  'The request failed, but the read-back shows the change';
const REQUEST_FAILED = 'The platform did not take the change';
const NO_IDENTITY = 'There is no identity of the credential to record';

/** The options of {@link revertSecurityMitigations}. */
export interface RevertSecurityMitigationsOptions {
  /** The journal of the caller, already checked. It is copied, never changed. */
  journal: SecurityJournal;
  /** Which entries: the run, the findings, or both. */
  selector: SecurityJournalSelector;
  /** The realm that the call is for: an entry of another realm is refused, with nothing requested for it. */
  realm: string;
  /** The catalogue of the library: where the origin of the check of an entry comes from. */
  loaded: SecurityLoadedCatalogue;
  deployment: SecurityDeployment;
  versions: { lib: string; catalogue: string };
  saveJournal: (next: SecurityJournal) => void | Promise<void>;
  state: State;
}

/**
 * Revert the changes that a journal records, one entry at a time, in the order
 * of the journal. Only an entry that {@link findRevertibleSecurityJournalEntries}
 * returns is reverted, with the origin of its check taken from the loaded
 * catalogue; any other entry of the selection is `refused` with the reason,
 * and nothing is requested for it. For an entry that can be reverted: the
 * environment, a fresh read of the object of the realm of the entry, and the
 * test that every property it names is still what the entry says it was given
 * (else `changed`, nothing is written), then the object to write (the object
 * that was read, with only those properties set to what they had, proven), the
 * entry that is `pending` in the journal before the request, the request, the
 * read-back, and the entry as the read-back says. A change that someone made
 * to another property since is kept. The first read-back that is not as
 * expected, or that cannot be made, stops the run: the entries after it are
 * `skipped`, and nothing is ever written to put things back.
 *
 * @internal
 * @param options - What the call works from.
 * @param internals - The seams of the tests.
 * @returns One result for each selected entry, in the order of the journal.
 */
export async function revertSecurityMitigations(
  options: RevertSecurityMitigationsOptions,
  internals?: SecurityWriteInternals
): Promise<SecurityWriteResult[]> {
  const seams = securityWriteSeams(internals);
  const journal = structuredClone(options.journal);
  const originOf = (check: string): SecurityOrigin | undefined =>
    securityOriginOf(options.loaded.checks.find((item) => item.id === check));
  const selected = selectSecurityJournalEntries(journal, options.selector);
  const revertible = new Set(
    findRevertibleSecurityJournalEntries(
      journal,
      options.selector,
      originOf,
      seams.allowed
    ).map((entry) => entry.id)
  );
  const context: SecurityWriteContext = {
    loaded: options.loaded,
    deployment: options.deployment,
    versions: options.versions,
    state: options.state,
    journal,
    saveJournal: options.saveJournal,
    run: '',
    ...seams,
  };
  const realm = canonicalSecurityRealm(options.realm);
  const results: SecurityWriteResult[] = [];
  let stopped = false;
  for (const entry of selected) {
    if (stopped) {
      results.push({
        findingId: entry.findingId,
        status: 'skipped',
        reason: SKIPPED_REASON,
        entry,
      });
      continue;
    }
    const refused = (reason: string): SecurityWriteResult => ({
      findingId: entry.findingId,
      status: 'refused',
      reason,
      entry,
    });
    if (!revertible.has(entry.id)) {
      results.push(
        refused(
          securityJournalRevertProblem(
            entry,
            originOf(entry.check),
            seams.allowed
          ) ?? 'The entry cannot be reverted'
        )
      );
      continue;
    }
    if (canonicalSecurityRealm(entry.realm) !== realm) {
      results.push(refused(OTHER_REALM));
      continue;
    }
    const step = await revertOne(context, entry).catch(
      (): SecurityWriteStep => ({
        // Nothing here is meant to throw. If something does, what was written
        // is not known, so this is said, and the run stops.
        result: {
          findingId: entry.findingId,
          status: 'unexpected',
          reason: UNKNOWN_ERROR,
          differences: [],
          entry: structuredClone(
            context.journal.entries.find((item) => item.id === entry.id) ??
              entry
          ),
        },
        stop: true,
      })
    );
    results.push(step.result);
    stopped = step.stop === true;
  }
  return results;
}

/**
 * Whether the finding id of an entry is the id of a finding of its check about
 * this object, in the realm of the entry: an entry whose subject was changed to
 * another object does not hold its id.
 */
function isFindingOf(
  check: SecurityCheck,
  entry: SecurityJournalEntry,
  subjectId: string
): boolean {
  return securityFindingIdMatches(
    entry.findingId,
    check.family,
    securityFindingDigest({
      component: securityComponentOfSource(check.read),
      check: check.id,
      realm: canonicalSecurityRealm(entry.realm),
      subjectType: check.subject.type,
      subjectId,
    })
  );
}

/**
 * Whether an entry is about what its check makes a finding about, for a check
 * whose object is the source itself, such as the settings of a realm: the
 * subject of the entry is the subject of the check in the realm of the entry,
 * and the finding id is the id of that finding.
 */
function isFindingOfSource(
  check: SecurityCheck,
  entry: SecurityJournalEntry
): boolean {
  const subject = securityCheckSubject({
    check,
    realm: canonicalSecurityRealm(entry.realm),
    policy: {},
  });
  return (
    entry.subject.type === subject.type &&
    entry.subject.id === subject.id &&
    isFindingOf(check, entry, subject.id)
  );
}

/**
 * Whether the changes of an entry are what one run writes: one level of the
 * mitigation of the check, and each property once.
 */
function isOneLevel(
  check: SecurityCheck,
  entry: SecurityJournalEntry
): boolean {
  const paths = entry.changes.map((change) => change.path);
  if (new Set(paths).size !== paths.length) return false;
  const levels =
    securityMitigationEntries(securityOwnMember(check, 'mitigation')) ?? [];
  return levels.some((level) => {
    const script =
      (securityOwnMember(level, 'script') as
        SecurityScriptStep[] | undefined) ?? [];
    const set = new Set(
      script.filter((step) => step.op === 'set').map((step) => step.path)
    );
    return paths.every((path) => set.has(path));
  });
}

/** Revert one entry that may be reverted. */
async function revertOne(
  context: SecurityWriteContext,
  entry: SecurityJournalEntry
): Promise<SecurityWriteStep> {
  const result = (
    status: SecurityWriteResultStatus,
    reason?: string,
    shown: SecurityJournalEntry = entry
  ): SecurityWriteResult => ({
    findingId: entry.findingId,
    status,
    ...(reason ? { reason } : {}),
    entry: structuredClone(shown),
  });
  const refuse = (reason: string): SecurityWriteStep => ({
    result: result('refused', reason),
  });
  // the source is the one of the check of the loaded catalogue, never what the entry says
  const check = context.loaded.checks.find((item) => item.id === entry.check);
  if (!check) return refuse(NOT_LOADED);
  // the type of the deployment and the list of writes for that type, before anything is asked
  const deployed = checkSecurityDeployment(context.deployment);
  if (securityAnswerRefuses(deployed)) return refuse(deployed.reason);
  const unlisted = securityRevertProblem({
    check: entry.check,
    origin: securityOriginOf(check),
    changes: entry.changes,
    deployment: context.deployment,
    allowed: context.allowed,
  });
  if (unlisted) return refuse(unlisted);
  if (!isOneLevel(check, entry)) return refuse(NOT_ONE_LEVEL);
  const credential = securityCredentialOf(context.state);
  if (!credential) return refuse(NO_IDENTITY);
  const source = context.writerFor({
    source: check.read,
    realm: canonicalSecurityRealm(entry.realm),
    state: context.state,
  });
  if (!source) return refuse(NO_WRITER);
  // an object that is the source itself is named by the check, so the entry is judged before anything is asked
  if (!isSecurityElementSource(source) && !isFindingOfSource(check, entry))
    return refuse(NOT_THE_FINDING);
  const environment = await securityEnvironmentRefusal(context);
  if (environment) return refuse(environment);

  // the object that is written: the object of the source, or the one that the subject of the entry names
  let writer: SecuritySourceWriter;
  if (isSecurityElementSource(source)) {
    let found: SecurityElementWriter | undefined;
    try {
      found = await source.find(entry.subject);
    } catch {
      return { result: result('unreadable', NOT_READ) };
    }
    if (!found) return refuse(NOT_LOCATED);
    if (!isFindingOf(check, entry, found.subjectId))
      return refuse(NOT_THE_FINDING);
    writer = found;
  } else writer = source;

  const read = await readWhole(writer);
  if (!read.ok) return { result: result('unreadable', NOT_READ) };
  const current = read.value;
  // the object that was read may hold what the writer refuses to send back
  if (isSecurityElementSource(source)) {
    const unfitRead = writer.refuse(current);
    if (unfitRead) return refuse(unfitRead);
  }
  // every property must still be what the entry says it was given
  if (
    entry.changes.some(
      (change) =>
        securityReadBackDifferences(
          securityGet(current, change.path),
          change.to
        ).total !== 0
    )
  )
    return { result: result('changed', NOT_AFTER_THE_WRITE) };

  let body: unknown;
  try {
    body = structuredClone(current);
    for (const change of entry.changes)
      securitySetPath(body, change.path, structuredClone(change.from));
  } catch {
    return refuse(PROOF_FAILED);
  }
  if (
    !securityDiffersExactlyBy(
      current,
      body,
      entry.changes.map((change) => ({ path: change.path, to: change.from }))
    )
  )
    return refuse(PROOF_FAILED);
  const unfit = writer.refuse(body);
  if (unfit) return refuse(unfit);

  // the entry is `pending` in the journal before the request: a revert that
  // is interrupted leaves an entry that says that what it did is not known
  const position = context.journal.entries.findIndex(
    (item) => item.id === entry.id
  );
  const before = context.journal.entries[position];
  context.journal.entries[position] = withEntryStatus(entry, 'pending');
  if (!(await saveSecurityJournal(context))) {
    context.journal.entries[position] = before;
    return refuse(NOT_SAVED_BEFORE);
  }

  let requestFailed = false;
  let cause = '';
  try {
    await writer.write(body);
  } catch (error) {
    requestFailed = true;
    cause = securityWriteFailureCause(error);
  }
  const back = await readWhole(writer);
  if (!back.ok)
    return {
      result: result(
        'unreadable',
        NOT_READ_BACK,
        context.journal.entries[position]
      ),
      stop: true,
    };
  const fromBody = securityStoredObjectDifferences(body, back.value);

  let status: SecurityWriteResultStatus;
  let reason: string | undefined;
  let differences: string[] | undefined;
  let journaled: SecurityJournalEntry;
  if (fromBody.total === 0) {
    status = 'reverted';
    if (requestFailed) reason = REQUEST_FAILED_BUT_WRITTEN;
    journaled = {
      ...withEntryStatus(entry, 'reverted'),
      revertedTimestamp: context.now().toISOString(),
      revertedCredential: credential,
    };
  } else if (
    requestFailed &&
    securityStoredObjectDifferences(current, back.value).total === 0
  ) {
    // nothing changed: the entry is what it was before the revert
    status = 'failed';
    reason = `${REQUEST_FAILED}${cause}`;
    journaled = structuredClone(before);
  } else {
    status = 'unexpected';
    differences = fromBody.paths;
    journaled = withEntryStatus(entry, 'unexpected');
  }
  context.journal.entries[position] = journaled;
  const saved = await saveSecurityJournal(context);
  const reasons = [reason, saved ? undefined : NOT_SAVED_AFTER].filter(Boolean);
  return {
    result: {
      ...result(
        status,
        reasons.length ? reasons.join('. ') : undefined,
        journaled
      ),
      ...(differences ? { differences } : {}),
    },
    stop: status === 'unexpected',
  };
}
