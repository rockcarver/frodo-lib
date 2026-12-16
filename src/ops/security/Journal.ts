import { FrodoError } from '../FrodoError';
import { canonicalSecurityRealm, securityRealmProblem } from './Baseline';
import {
  safeSecurityPlanValue,
  SECURITY_EVIDENCE_MAX_DEPTH,
  securityOwnMember,
  securityPathProblem,
} from './Safety';
import type {
  SecurityFinding,
  SecurityOrigin,
  SecuritySubject,
  SecurityWritePlan,
} from './SecurityTypes';
import {
  securityRevertProblem,
  securityWritesProblem,
  type SecurityAllowedWrite,
} from './Writers';

/**
 * Where a journal entry stands.
 *
 * - `pending`: written to the journal before the request that makes the
 *   change. An entry that is still `pending` when the journal is read later
 *   says that what the write did is not known.
 * - `applied`: the change was written and read back as expected.
 * - `failed`: the platform refused the change, or the request failed, and the
 *   read-back shows no change.
 * - `unexpected`: the read-back differs from what was expected.
 * - `reverted`: the change was written back to the value it replaced.
 *
 * @experimental
 */
export type SecurityJournalEntryStatus =
  'pending' | 'applied' | 'failed' | 'unexpected' | 'reverted';

/**
 * One property that a mitigation changes: where it is, the value it had and
 * the value it was given. Both values are raw (whole and unmasked), because a
 * revert writes `from` back. The journal refuses a value that the limits of a
 * report would change (a URL with user info, a bearer credential, text or a
 * list over the limits). It does not recognise any other secret in plain text:
 * what keeps one out is that a change is the write of a row of the list of
 * writes the library may make, whose property is on the safe list of paths.
 *
 * @experimental
 */
export interface SecurityJournalChange {
  /** The path of the property in the object of the source, with dots between the names. */
  path: string;
  /** The value that the property had. */
  from: unknown;
  /** The value that the property was given. */
  to: unknown;
}

/**
 * One write of one finding. An entry holds the properties that were changed
 * and nothing else: never a whole object.
 *
 * @experimental
 */
export interface SecurityJournalEntry {
  /** The id of the entry, unique in its journal. */
  id: string;
  /** The id that the entries of one call share. */
  run: string;
  /** The id of the finding that the write mitigates. */
  findingId: string;
  /** The realm of the finding, in its canonical form. */
  realm: string;
  /** The id of the check of the finding. */
  check: string;
  /** What the finding is about, as the fresh read showed it. */
  subject: SecuritySubject;
  /** Where the entry stands: one of the words of {@link SecurityJournalEntryStatus}. */
  status: SecurityJournalEntryStatus;
  /** When the entry was made, as an ISO 8601 date and time in UTC. */
  timestamp: string;
  /** Who wrote: the identity of the credential that the library used. */
  credential: string;
  /** The versions of the library and of the catalogue that made the change. */
  versions: { lib: string; catalogue: string };
  /** The properties that were changed, with the values they had and were given. */
  changes: SecurityJournalChange[];
  /** Whether the change can be written back. */
  reversible: boolean;
  /** When the change was reverted; present only when the status is `reverted`. */
  revertedTimestamp?: string;
  /** Who reverted it; present only when the status is `reverted`. */
  revertedCredential?: string;
}

/**
 * The journal of the changes that mitigations make: pure data that a caller
 * stores and hands back, like a baseline. The library never reads or writes a
 * file: the methods that apply and revert a mitigation hand each next journal
 * to the hook of the caller.
 *
 * @experimental
 */
export interface SecurityJournal {
  /** The version of the format; this library reads and writes version 1. */
  schema: 1;
  /** One entry for each write of one finding, oldest first. */
  entries: SecurityJournalEntry[];
}

/** Most entries a journal may hold. */
export const SECURITY_JOURNAL_MAX_ENTRIES = 10000;
/** Most changes an entry may hold. */
export const SECURITY_JOURNAL_MAX_CHANGES = 100;
/** Longest text of an id, a name or a version in a journal. */
export const SECURITY_JOURNAL_MAX_TEXT = 8192;

const STATUSES: SecurityJournalEntryStatus[] = [
  'pending',
  'applied',
  'failed',
  'unexpected',
  'reverted',
];
const ENTRY_MEMBERS = new Set([
  'id',
  'run',
  'findingId',
  'realm',
  'check',
  'subject',
  'status',
  'timestamp',
  'credential',
  'versions',
  'changes',
  'reversible',
  'revertedTimestamp',
  'revertedCredential',
]);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isText = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim() !== '' &&
  value.length <= SECURITY_JOURNAL_MAX_TEXT;

const isTimestamp = (value: unknown): value is string =>
  typeof value === 'string' &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString() === value;

/**
 * Whether two values are the same data: the same scalars, the same lists, the
 * same members in objects (a member that is `undefined` is a member), whatever
 * the prototype of an object is. `isDeepStrictEqual` also compares prototypes,
 * which differ for objects made in another realm; JSON data has no prototype
 * to compare.
 */
function isSameData(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++)
      if (!isSameData(left[index], right[index])) return false;
    return true;
  }
  const plain = (value: unknown): value is Record<string, unknown> =>
    Object.prototype.toString.call(value) === '[object Object]';
  if (!plain(left) || !plain(right)) return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(right, key) &&
        isSameData(left[key], right[key])
    )
  );
}

const hasOnly = (value: Record<string, unknown>, members: string[]): boolean =>
  Object.keys(value).every((key) => members.includes(key));

/** The value of a member that an object has itself, `undefined` for one that it only inherits. */
const own = (value: Record<string, unknown>, member: string): unknown =>
  Object.prototype.hasOwnProperty.call(value, member)
    ? value[member]
    : undefined;

/** Most objects and lists of one value that are looked at; no report shows more, and a journal holds a few. */
const MAX_NODES = 100000;

/**
 * Whether a value nests deeper than a limit, or holds more objects and lists
 * than a report ever shows. It is worked out with a list of the nodes still to
 * look at and no recursion, and it is the first thing done with a value that
 * a caller hands over: nothing here depends on how deep the stack of the
 * engine is, so the answer is the same on every version of Node. A value that
 * holds itself reaches the depth limit and is answered like a deep one, and so
 * is a value that shares one node many times over.
 */
function exceedsReportShape(value: unknown, depthLimit: number): boolean {
  const todo: [object, number][] = [];
  const push = (node: unknown, depth: number): void => {
    if (node !== null && typeof node === 'object') todo.push([node, depth]);
  };
  push(value, 0);
  let seen = 0;
  for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
    const [node, depth] = next;
    if (depth >= depthLimit || ++seen > MAX_NODES) return true;
    for (const child of Object.values(node)) push(child, depth + 1);
  }
  return false;
}

const TOO_MUCH =
  'would be changed by the limits of a report: it may hold a secret or be too large';

/**
 * Whether a value may be kept in a journal. It must be data that survives a
 * trip through JSON unchanged, and the limits of a report must leave it as it
 * is: text is not cut and holds no URL with user info and no bearer
 * credential, and a list or an object is not cut or nested too deep. A value
 * that fails the second test may hold a secret or be too large, and a journal
 * never holds either. A value that nests deeper than a report shows, that
 * holds itself or that is far larger than a report shows is answered first,
 * without recursion and before anything else is done with it, so that the
 * answer does not depend on the engine. The answer never names the value.
 *
 * @internal
 * @param value - The value of a change.
 * @returns Why the value cannot be journaled, or null when it can.
 */
export function securityJournalValueProblem(value: unknown): string | null {
  try {
    // Such a value is changed by the limits below anyway. Say so first: the
    // native JSON functions and the comparisons recurse, and how deep they can
    // go differs between versions of Node.
    if (exceedsReportShape(value, SECURITY_EVIDENCE_MAX_DEPTH + 1))
      return TOO_MUCH;
    const wire: unknown = JSON.parse(JSON.stringify(value));
    if (!isSameData(wire, value)) return 'is not plain data';
    if (!isSameData(safeSecurityPlanValue(wire), wire)) return TOO_MUCH;
    return null;
  } catch {
    // a function, a BigInt, a getter that throws: no data that a journal can hold
    return 'is not data that a journal can hold';
  }
}

/**
 * What is wrong with one journal entry, as a text that names the member and
 * never a value, or null when the entry is usable.
 *
 * @internal
 * @param entry - The entry to inspect.
 * @returns The problem, or null.
 */
export function securityJournalEntryProblem(entry: unknown): string | null {
  if (!isPlainObject(entry)) return 'is not an object';
  if (!hasOnly(entry, [...ENTRY_MEMBERS]))
    return 'has a member that a journal entry does not have';
  for (const member of ['id', 'run', 'findingId', 'realm', 'check'])
    if (!isText(own(entry, member))) return `has no usable ${member}`;
  // the realm becomes part of a request path, so it must be a realm name
  if (securityRealmProblem(own(entry, 'realm'))) return 'has no usable realm';
  const subject = own(entry, 'subject');
  if (
    !isPlainObject(subject) ||
    !hasOnly(subject, ['type', 'id']) ||
    !isText(own(subject, 'type')) ||
    !isText(own(subject, 'id'))
  )
    return 'has no usable subject';
  const status = own(entry, 'status');
  if (!STATUSES.includes(status as SecurityJournalEntryStatus))
    return 'has a status that is not known';
  if (!isTimestamp(own(entry, 'timestamp'))) return 'has no usable timestamp';
  if (!isText(own(entry, 'credential'))) return 'has no usable credential';
  const versions = own(entry, 'versions');
  if (
    !isPlainObject(versions) ||
    !hasOnly(versions, ['lib', 'catalogue']) ||
    !isText(own(versions, 'lib')) ||
    !isText(own(versions, 'catalogue'))
  )
    return 'has no usable versions';
  if (typeof own(entry, 'reversible') !== 'boolean')
    return 'has no usable reversible';
  if (status === 'reverted') {
    if (!isTimestamp(own(entry, 'revertedTimestamp')))
      return 'is reverted but has no usable revertedTimestamp';
    if (!isText(own(entry, 'revertedCredential')))
      return 'is reverted but has no usable revertedCredential';
  } else if (
    own(entry, 'revertedTimestamp') !== undefined ||
    own(entry, 'revertedCredential') !== undefined
  )
    return 'is not reverted but says when and by whom it was';
  const changes = own(entry, 'changes');
  if (
    !Array.isArray(changes) ||
    !changes.length ||
    changes.length > SECURITY_JOURNAL_MAX_CHANGES
  )
    return 'has no usable changes';
  for (const change of changes) {
    if (
      !isPlainObject(change) ||
      !hasOnly(change, ['path', 'from', 'to']) ||
      !Object.prototype.hasOwnProperty.call(change, 'from') ||
      !Object.prototype.hasOwnProperty.call(change, 'to') ||
      securityPathProblem(own(change, 'path')) !== null ||
      !isText(own(change, 'path'))
    )
      return 'has a change that is not usable';
    if (
      securityJournalValueProblem(change.from) !== null ||
      securityJournalValueProblem(change.to) !== null
    )
      return 'has a change with a value that a journal may not hold';
  }
  return null;
}

/**
 * Check a journal before it is used: the schema must be the number 1, the
 * entries a list of at most {@link SECURITY_JOURNAL_MAX_ENTRIES}, every entry
 * made of the members of an entry and nothing else, with a known status, a
 * usable timestamp, credential and versions, at most
 * {@link SECURITY_JOURNAL_MAX_CHANGES} changes, and no value that the limits of
 * a report would change (a secret, or too much). The ids of the entries are
 * unique. A journal that was damaged or edited by hand is refused here, not
 * read as if it were sound. The messages name the position of an entry and
 * its member, never a value, and the message about the schema names none: the
 * member is the caller's, of any size and shape. Members are read as the
 * object's own, never through its prototype. Whatever the document is, the
 * only thing thrown is a `FrodoError`.
 *
 * @internal
 * @param journal - The document read by the caller.
 * @throws FrodoError if the document is not a usable journal.
 */
export function validateSecurityJournal(
  journal: unknown
): asserts journal is SecurityJournal {
  try {
    checkSecurityJournal(journal);
  } catch (error) {
    if (error instanceof FrodoError) throw error;
    // a getter or a proxy of a journal that did not come from JSON data
    throw new FrodoError('The security journal cannot be read');
  }
}

function checkSecurityJournal(journal: unknown): void {
  if (!isPlainObject(journal))
    throw new FrodoError('The security journal is not an object');
  if (!hasOnly(journal, ['schema', 'entries']))
    throw new FrodoError(
      'The security journal has a member that a journal does not have'
    );
  // The member is not echoed: it is caller data, of any size and shape.
  if (own(journal, 'schema') !== 1)
    throw new FrodoError(
      'Unsupported security journal schema; this library reads schema 1'
    );
  const entries = own(journal, 'entries');
  if (!Array.isArray(entries))
    throw new FrodoError('The entries of a security journal must be a list');
  if (entries.length > SECURITY_JOURNAL_MAX_ENTRIES)
    throw new FrodoError(
      `A security journal holds at most ${SECURITY_JOURNAL_MAX_ENTRIES} entries`
    );
  const ids = new Set<string>();
  for (const [position, entry] of entries.entries()) {
    const problem = securityJournalEntryProblem(entry);
    if (problem)
      throw new FrodoError(`The security journal entry ${position} ${problem}`);
    const { id } = entry as SecurityJournalEntry;
    if (ids.has(id))
      throw new FrodoError(
        `The security journal entry ${position} has an id that an earlier entry has`
      );
    ids.add(id);
  }
}

/** The inputs of {@link buildSecurityJournalEntry}. */
export interface BuildSecurityJournalEntryOptions {
  /** The finding that the plan is for; its id, check and realm are used. */
  finding: Pick<SecurityFinding, 'id' | 'check' | 'realm'>;
  /** The plan of the finding, as it comes from a fresh read: it must be `ready`. */
  plan: SecurityWritePlan;
  /** The id of the new entry. */
  id: string;
  /** The id that the entries of one call share. */
  run: string;
  /** The status of the new entry; an entry is made `reverted` by a revert, never built so. */
  status: Exclude<SecurityJournalEntryStatus, 'reverted'>;
  /** The time of the entry. */
  now: Date;
  /** The identity of the credential that writes; when there is none to name, no entry is made. */
  credential: string | undefined;
  /** The versions of the library and of the catalogue. */
  versions: { lib: string; catalogue: string };
  /** The origin of the check of the finding as the loaded catalogue says it, or `undefined` when the catalogue has no such check: an entry is made only for a check of the library. */
  origin: SecurityOrigin | undefined;
  /** A list of writes other than the list of the library, for a test that needs a second row. Code that writes never passes it. */
  allowed?: readonly SecurityAllowedWrite[];
}

/**
 * Make the journal entry of a plan, from the raw writes of the plan, and
 * nothing else of it. Only a plan that is `ready`, for the finding that it is
 * asked for, and made of writes that set a property, has an entry. None is made
 * for a plan that holds a value that a journal may not hold, or when there is
 * no credential to name. And none is made for a plan whose writes are not the
 * writes of the list of writes the library may make (see
 * {@link securityWritesProblem}) for a check of the library: an entry is never
 * made for what the library would not write. Whatever is wrong is the answer
 * for that finding, with a fixed reason that names no value, and never an
 * error. The entry that is returned is a valid journal entry, and shares
 * nothing with the plan.
 *
 * @internal
 * @param options - The finding, its plan, and what the entry says about the call.
 * @returns The entry, or the reason there is none.
 */
export function buildSecurityJournalEntry({
  finding,
  plan,
  id,
  run,
  status,
  now,
  credential,
  versions,
  origin,
  allowed,
}: BuildSecurityJournalEntryOptions):
  { entry: SecurityJournalEntry } | { reason: string } {
  const refuse = (reason: string) => ({ reason });
  if (!isText(id) || !isText(run))
    return refuse('The entry needs an id and a run');
  if (!STATUSES.includes(status) || (status as string) === 'reverted')
    return refuse('A new entry is pending, applied, failed or unexpected');
  if (!(now instanceof Date) || Number.isNaN(now.getTime()))
    return refuse('The time of the entry is not a date');
  if (!isText(credential))
    return refuse('There is no identity of the credential to record');
  if (
    !isPlainObject(versions) ||
    !isText(versions.lib) ||
    !isText(versions.catalogue)
  )
    return refuse('The entry needs the versions of the library and catalogue');
  if (plan.findingId !== finding.id)
    return refuse('The plan is not the plan of this finding');
  if (plan.status !== 'ready')
    return refuse('Only the plan of a finding that is ready can be journaled');
  if (!plan.subject) return refuse('The plan has no subject to journal');
  const writes = plan.writes.filter((write) => write.writes);
  if (!writes.length) return refuse('The plan has no write to journal');
  const changes: SecurityJournalChange[] = [];
  for (const write of writes) {
    if (write.op !== 'set' || typeof write.path !== 'string')
      return refuse('The journal holds only writes that set a property');
    const replaced = securityJournalValueProblem(write.from);
    if (replaced) return refuse(`The value that is replaced ${replaced}`);
    const given = securityJournalValueProblem(write.to);
    if (given) return refuse(`The value that is written ${given}`);
    changes.push({
      path: write.path,
      from: structuredClone(write.from),
      to: structuredClone(write.to),
    });
  }
  const unlisted = securityWritesProblem({
    check: finding.check,
    origin,
    writes: plan.writes,
    allowed,
  });
  if (unlisted) return refuse(unlisted);
  const entry: SecurityJournalEntry = {
    id,
    run,
    findingId: finding.id,
    realm: canonicalSecurityRealm(finding.realm),
    check: finding.check,
    subject: { type: plan.subject.type, id: plan.subject.id },
    status,
    timestamp: now.toISOString(),
    credential,
    versions: { lib: versions.lib, catalogue: versions.catalogue },
    changes,
    reversible: securityOwnMember(plan.report, 'reversible') === true,
  };
  const problem = securityJournalEntryProblem(entry);
  if (problem) return refuse(`The entry ${problem}`);
  return { entry };
}

/**
 * Why an entry cannot be reverted, or null when it can. Only an entry that was
 * applied, as read back, and whose mitigation is reversible, can; an entry
 * that was reverted already, or whose result is not certain, cannot. And only
 * an entry whose changes are a row of the list of writes the library may make,
 * for a check of the library: the journal is data that the caller hands back,
 * so that what an entry says is not enough to write it back.
 *
 * @internal
 * @param entry - A journal entry.
 * @param origin - The origin of the check of the entry as the loaded catalogue says it, or `undefined` when the catalogue has no such check.
 * @param allowed - A list of writes other than the list of the library, for a test that needs a second row. Code that writes never passes it.
 * @returns A fixed text, or null.
 */
export function securityJournalRevertProblem(
  entry: SecurityJournalEntry,
  origin: SecurityOrigin | undefined,
  allowed?: readonly SecurityAllowedWrite[]
): string | null {
  switch (entry.status) {
    case 'reverted':
      return 'The change was reverted already';
    case 'pending':
      return 'What the write did is not known';
    case 'failed':
      return 'The write did not change anything';
    case 'unexpected':
      return 'The write was not read back as expected';
    default:
      return entry.reversible
        ? securityRevertProblem({
            check: entry.check,
            origin,
            changes: entry.changes,
            allowed,
          })
        : 'The mitigation of this entry cannot be reverted';
  }
}

/** What selects entries of a journal. */
export interface SecurityJournalSelector {
  /** The entries of this run. */
  run?: string;
  /** The entries of these findings. */
  findingIds?: string[];
}

/**
 * The entries of a journal that a selector names, in the order of the journal
 * and as copies: the entries of the run, of the findings, or (both given) of
 * the findings within the run. A selector that names neither is refused, so
 * that no call reverts a whole journal by leaving something out. The journal is
 * checked first.
 *
 * @internal
 * @param journal - The journal read by the caller.
 * @param selector - The run and the finding ids.
 * @returns The selected entries, whatever their status.
 * @throws FrodoError if the journal is not usable, or the selector cannot be read or names nothing.
 */
export function selectSecurityJournalEntries(
  journal: unknown,
  selector: SecurityJournalSelector
): SecurityJournalEntry[] {
  validateSecurityJournal(journal);
  const { run, findingIds } = readSecurityJournalSelector(selector);
  if (!run && !findingIds?.length)
    throw new FrodoError(
      'Name the run or the findings whose entries to select'
    );
  try {
    return journal.entries
      .filter(
        (entry) =>
          (!run || entry.run === run) &&
          (!findingIds?.length || findingIds.includes(entry.findingId))
      )
      .map((entry) => structuredClone(entry));
  } catch {
    // a journal that validation passed but that is not data to copy, such as a proxy as a change
    throw new FrodoError('The security journal cannot be read');
  }
}

/**
 * A member that the object has itself, as data: one that it only inherits is
 * not there, and a getter of the selector is not called (it is a selector that
 * cannot be read), so that what is asked of a selector is what it holds. The
 * entries of a list of finding ids are read one at a time by the caller of this
 * function, and are not read through a descriptor.
 */
function ownDatum(object: object, member: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(object, member);
  if (descriptor === undefined) return undefined;
  if (!Object.hasOwn(descriptor, 'value')) throw new Error('a getter');
  return descriptor.value;
}

/**
 * The run and the finding ids of a selector, as plain values: the selector is
 * the caller's, so reading it may throw, and only a `FrodoError` leaves.
 */
function readSecurityJournalSelector(selector: unknown): {
  run?: string;
  findingIds?: string[];
} {
  if (typeof selector !== 'object' || selector === null)
    throw new FrodoError('The selector is not an object');
  let run: unknown;
  let findingIds: unknown;
  let ids: string[] | undefined;
  try {
    // members that the selector has itself, as data: one that it only inherits is not there
    run = ownDatum(selector, 'run');
    findingIds = ownDatum(selector, 'findingIds');
    if (Array.isArray(findingIds)) {
      // one entry at a time, and the first that is not text ends it, so that a list of the length of
      // a sparse list that holds nothing is refused at once and never expanded
      ids = [];
      for (let position = 0; position < findingIds.length; position++) {
        const findingId: unknown = findingIds[position];
        if (typeof findingId !== 'string') {
          ids = undefined;
          break;
        }
        ids.push(findingId);
      }
    }
  } catch {
    throw new FrodoError('The selector cannot be read');
  }
  if (run !== undefined && typeof run !== 'string')
    throw new FrodoError('The run to select is not text');
  if (
    findingIds !== undefined &&
    (!ids || ids.some((findingId) => typeof findingId !== 'string'))
  )
    throw new FrodoError('The finding ids to select are not a list of text');
  return { run: run as string | undefined, findingIds: ids };
}

/**
 * The entries that a selector names and that can be reverted: those that were
 * applied, as read back, whose mitigation is reversible, and whose changes are
 * a row of the list of writes the library may make (see
 * {@link securityJournalRevertProblem}).
 *
 * @internal
 * @param journal - The journal read by the caller.
 * @param selector - The run and the finding ids.
 * @param originOf - The origin of a check as the loaded catalogue says it, `undefined` for a check that it does not have. Required, and never a constant: a catalogue that cannot answer reverts nothing.
 * @param allowed - A list of writes other than the list of the library, for a test that needs a second row. Code that writes never passes it.
 * @returns The entries to revert, as copies, in the order of the journal.
 * @throws FrodoError if the journal is not usable, or the selector cannot be read or names nothing.
 */
export function findRevertibleSecurityJournalEntries(
  journal: unknown,
  selector: SecurityJournalSelector,
  originOf: (check: string) => SecurityOrigin | undefined,
  allowed?: readonly SecurityAllowedWrite[]
): SecurityJournalEntry[] {
  // A catalogue that cannot answer (no function, or one that throws) knows no
  // check of the library: nothing is reverted.
  const originOfEntry = (entry: SecurityJournalEntry) => {
    try {
      return originOf(entry.check);
    } catch {
      return undefined;
    }
  };
  return selectSecurityJournalEntries(journal, selector).filter(
    (entry) =>
      securityJournalRevertProblem(entry, originOfEntry(entry), allowed) ===
      null
  );
}
