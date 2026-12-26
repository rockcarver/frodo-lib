import { FrodoError } from '../FrodoError';
import { BUILTIN_SECURITY_CHECKS } from './catalogue/checks/index';
import {
  isSecurityComponent,
  resolveSecurityComponents,
  securityComponents,
} from './Components';
import { isSecurityDay, securityDayOf } from './Days';
// a cycle with Identity.ts, safe: both sides use the other only inside functions
import { securityFindingIdentity, securityRecordIdentity } from './Identity';
import { securityOwnMember, securityOwnText } from './Safety';
import type {
  SecurityBaseline,
  SecurityBaselineComparison,
  SecurityBaselineFinding,
  SecurityComparedFinding,
  SecurityComparisonStatus,
  SecurityComponent,
  SecurityFinding,
  SecurityRisk,
  SecurityRiskStep,
  SecuritySubject,
  SecuritySubjectData,
} from './SecurityTypes';

const RISKS: SecurityRisk[] = [
  'critical',
  'high',
  'medium',
  'low',
  'review',
  'info',
];
const STATUSES: SecurityComparisonStatus[] = [
  'new',
  'known',
  'acknowledged',
  'reopened',
  'resolved',
  'withdrawn',
  'superseded',
];

/** The bundled journey checks: each reports a journey for what it is, so that one can take the place of another. */
const JOURNEY_CHECKS: ReadonlySet<string> = new Set(
  BUILTIN_SECURITY_CHECKS.filter((check) => check.read === 'journeys').map(
    (check) => check.id
  )
);

/** The form of a digest and of a wire. */
const DIGEST = /^[0-9a-f]{16}$/;

/** What a record that no finding is about any more can have become. */
const GONE_OUTCOMES = ['resolved', 'withdrawn', 'superseded'] as const;

/**
 * Return the canonical form of a realm path. Surrounding white space is
 * dropped, empty and repeated slashes are removed, and exactly one leading
 * slash is added, so `alpha`, `/alpha`, `alpha/`, `/alpha/` and ` alpha` are
 * the same realm `/alpha`, and an empty text or `/` is the root realm `/`. A
 * realm name is case-sensitive: `Alpha` is not `alpha`.
 *
 * @param realm - A realm as a caller wrote it.
 * @returns The canonical realm path.
 */
export function canonicalSecurityRealm(realm: string): string {
  return `/${String(realm ?? '')
    .trim()
    .split('/')
    .filter(Boolean)
    .join('/')}`;
}

/** The characters of one element of a realm path: letters, digits, underscore, dot and hyphen. */
const REALM_ELEMENT = /^[A-Za-z0-9_.-]+$/;

/**
 * Why a value cannot be the realm of a call or of a journal entry, or null
 * when it can. It must be text whose elements (the parts between slashes, as
 * {@link canonicalSecurityRealm} reads them) are made only of the characters of
 * a realm name, so that caller text can never end a request path early, climb
 * out of it (`..`) or add to it: no query, fragment, escape, space or backslash,
 * no element that is only dots, and no element `realms`, the word that the
 * library puts between the elements of a realm when it builds a request path.
 * The answer is a fixed text and never names the value. The root realm (`/`, or
 * an empty text) is a realm.
 *
 * @internal
 * @param realm - The value to inspect.
 * @returns A fixed reason, or null.
 */
export function securityRealmProblem(realm: unknown): string | null {
  if (typeof realm !== 'string') return 'is not text';
  const elements = canonicalSecurityRealm(realm).split('/').filter(Boolean);
  return elements.every(
    (element) =>
      REALM_ELEMENT.test(element) &&
      !/^\.+$/.test(element) &&
      element !== 'realms'
  )
    ? null
    : 'is not a realm name';
}

/**
 * Refuse a value that is not one of the six risks.
 *
 * @param risk - The value to inspect.
 * @param label - What the value is called in the message.
 * @returns The same value, as a risk.
 * @throws FrodoError if the value is not a risk.
 */
export function assertSecurityRisk(risk: unknown, label: string): SecurityRisk {
  if (typeof risk !== 'string' || !RISKS.includes(risk as SecurityRisk))
    throw new FrodoError(
      `Unknown risk ${JSON.stringify(risk) ?? String(risk)} for ${label}; use one of ${RISKS.join(', ')}`
    );
  return risk as SecurityRisk;
}

/** Return whether a risk is at or above a configured failure threshold. */
export function securityRiskAtLeast(
  risk: SecurityRisk,
  threshold: SecurityRisk
): boolean {
  return (
    RISKS.indexOf(assertSecurityRisk(risk, 'a finding')) <=
    RISKS.indexOf(assertSecurityRisk(threshold, 'failOn'))
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The statuses a baseline record may have. */
const BASELINE_STATUSES = [
  'open',
  'acknowledged',
  'accepted-risk',
  'mitigated',
  'false-positive',
] as const;

/** The statuses under which a record hides its finding, and so needs an acknowledgement. */
const ACKNOWLEDGING_STATUSES = [
  'acknowledged',
  'accepted-risk',
  'false-positive',
];

function isNonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * The one sentence that refuses a baseline whose records carry no component.
 * It states the fact and what to do, and names no command, option, finding or
 * file: a caller that reads it adds what its own interface needs.
 */
const BASELINE_WITHOUT_COMPONENT =
  'The baseline was written before findings carried a component, so it cannot be used; create it again, and accept again the findings it had accepted';

const NOT_AN_OBJECT = 'The security baseline is not an object';
const UNKNOWN_COMPONENT =
  'A baseline record names a component that does not exist';
const AM_REALM_UNUSABLE =
  'A baseline record of the component am has a realm that is not a realm';
const NON_AM_WITH_REALM =
  'A baseline record of a component other than am has a realm';
/** A record needs the type and the id of its subject: they are two of the five members of its identity. */
const RECORD_WITHOUT_SUBJECT =
  'A baseline record has no subject: it needs the type and the id of what it is about, both as text';
/** Two records of one identity: it names no check, subject or key, so that the sentence cannot echo file data. */
const RECORDS_OF_ONE_FINDING =
  'Two baseline records are about the same finding: they have the same component, check, realm, subject type and subject id';

/**
 * The one sentence that refuses to put findings in a baseline when one of them
 * would make a record that the library itself would refuse to read. It names no
 * finding and no value.
 */
const FINDING_NOT_FOR_BASELINE =
  'A finding cannot be put in a baseline: it has no component, no check, no id, no subject, or a realm that does not fit its component';

/** A list of digests that is read as data: no hole, no getter, nothing else. */
function isDigests(value: unknown): value is string[] {
  if (!Array.isArray(value)) return false;
  for (let index = 0; index < value.length; index++) {
    const item = securityOwnMember(value, String(index));
    if (typeof item !== 'string' || !DIGEST.test(item)) return false;
  }
  return true;
}

/** A map of digests. */
function isDigestMap(value: unknown): value is Record<string, string> {
  return (
    isPlainObject(value) &&
    Object.keys(value).every((key) => {
      const item = securityOwnMember(value, key);
      return typeof item === 'string' && DIGEST.test(item);
    })
  );
}

/** A copy of a risk that rises on a day, or undefined when the value is not one. */
function riskStepOf(value: unknown): SecurityRiskStep | undefined {
  const on = securityOwnMember(value, 'on');
  const risk = securityOwnMember(value, 'risk');
  return isSecurityDay(on) && RISKS.includes(risk as SecurityRisk)
    ? { on, risk: risk as SecurityRisk }
    : undefined;
}

/**
 * The first member of a record, of those that say what its journey and its check
 * were, that is there and cannot be used; undefined when there is none. A
 * member that is damaged is refused, never read as something else.
 */
function damagedMember(entry: object): string | undefined {
  const ways = securityOwnMember(entry, 'ways');
  if (
    ways !== undefined &&
    !(
      isPlainObject(ways) &&
      isNonEmptyText(securityOwnMember(ways, 'fingerprint')) &&
      isDigests(securityOwnMember(ways, 'wires'))
    )
  )
    return 'ways';
  const read = securityOwnMember(entry, 'read');
  if (read !== undefined && !isDigestMap(read)) return 'read';
  const next = securityOwnMember(entry, 'next');
  if (next !== undefined && !riskStepOf(next)) return 'next';
  const changed = securityOwnMember(entry, 'changed');
  if (
    changed !== undefined &&
    !(Array.isArray(changed) && changed.every(isNonEmptyText))
  )
    return 'changed';
  const gone = securityOwnMember(entry, 'gone');
  if (gone !== undefined) {
    const check = securityOwnMember(gone, 'check');
    if (
      !isPlainObject(gone) ||
      !(GONE_OUTCOMES as readonly unknown[]).includes(
        securityOwnMember(gone, 'outcome')
      ) ||
      !isSecurityDay(securityOwnMember(gone, 'date')) ||
      (check !== undefined && !isNonEmptyText(check))
    )
      return 'gone';
  }
  return undefined;
}

/**
 * A copy of a baseline record that is plain data, or undefined when the
 * record is not an object or cannot be copied (a revoked proxy, a getter that
 * throws, a value that is not data). Used to say which record of a baseline
 * cannot be copied.
 */
function copyOfRecord(entry: unknown): Record<string, unknown> | undefined {
  try {
    return isPlainObject(entry)
      ? (structuredClone(entry) as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Why a baseline cannot be copied: the first record that is not plain data, by
 * its id, or else that the baseline is not an object. Looks at the original
 * only through members it has itself, and never lets an error out.
 */
function refusalOfUncopyable(baseline: unknown): FrodoError {
  try {
    const findings = securityOwnMember(baseline, 'findings');
    if (isPlainObject(findings))
      for (const id of Object.keys(findings))
        if (copyOfRecord(securityOwnMember(findings, id)) === undefined)
          return new FrodoError(
            `The baseline record ${id} is not a finding record`
          );
  } catch {
    // The baseline cannot be looked at any further: it is not an object.
  }
  return new FrodoError(NOT_AN_OBJECT);
}

/**
 * The one copy of a baseline that is checked and then used. The baseline is
 * copied once, with `structuredClone`, so that a getter is read once and its
 * value is the one that is checked and used, and a proxy or a value that is not
 * data is refused with a fixed text. Everything after it reads the copy, and
 * only through members that an object has itself.
 */
function checkedCopyOfBaseline(baseline: unknown): SecurityBaseline {
  if (!isPlainObject(baseline)) throw new FrodoError(NOT_AN_OBJECT);
  let copy: Record<string, unknown>;
  try {
    copy = structuredClone(baseline);
  } catch {
    throw refusalOfUncopyable(baseline);
  }
  const schema = securityOwnMember(copy, 'schema');
  if (schema !== 1)
    throw new FrodoError(
      `Unsupported security baseline schema ${JSON.stringify(schema) ?? 'missing'}; this library reads schema 1`
    );
  const findings = securityOwnMember(copy, 'findings');
  if (findings === undefined) return copy as unknown as SecurityBaseline;
  if (!isPlainObject(findings))
    throw new FrodoError(
      'The findings of a security baseline must be an object keyed by finding id'
    );
  const records = Object.keys(findings).map((id) => {
    const record = securityOwnMember(findings, id);
    return [id, isPlainObject(record) ? record : undefined] as const;
  });
  // A record without a component is a record of a baseline that an older
  // version wrote. That is said before any other defect of any record, so that
  // an old file never gets another message.
  if (
    records.some(
      ([, record]) =>
        record !== undefined &&
        securityOwnMember(record, 'component') === undefined
    )
  )
    throw new FrodoError(BASELINE_WITHOUT_COMPONENT);
  for (const [id, entry] of records) {
    if (
      entry === undefined ||
      typeof securityOwnMember(entry, 'check') !== 'string'
    )
      throw new FrodoError(`The baseline record ${id} is not a finding record`);
    const acknowledgement = securityOwnMember(entry, 'acknowledgement');
    const expires = isPlainObject(acknowledgement)
      ? securityOwnMember(acknowledgement, 'expires')
      : undefined;
    if (expires !== undefined && !isSecurityDay(expires))
      throw new FrodoError(
        `The acknowledgement of baseline record ${id} has an invalid expiry ${JSON.stringify(expires)}; use YYYY-MM-DD`
      );
    const status = securityOwnMember(entry, 'status');
    if (
      typeof status !== 'string' ||
      !(BASELINE_STATUSES as readonly string[]).includes(status)
    )
      throw new FrodoError(
        `The baseline record ${id} has the status ${JSON.stringify(status) ?? 'missing'}; use one of ${BASELINE_STATUSES.join(', ')}`
      );
    if (acknowledgement !== undefined && !isPlainObject(acknowledgement))
      throw new FrodoError(
        `The acknowledgement of baseline record ${id} is not an object`
      );
    if (ACKNOWLEDGING_STATUSES.includes(status)) {
      const given = isPlainObject(acknowledgement) ? acknowledgement : {};
      const missing = [
        ['reason', isNonEmptyText(securityOwnMember(given, 'reason'))],
        ['owner', isNonEmptyText(securityOwnMember(given, 'owner'))],
        ['created', isSecurityDay(securityOwnMember(given, 'created'))],
        ['expires', isSecurityDay(securityOwnMember(given, 'expires'))],
        [
          'fingerprint',
          isNonEmptyText(securityOwnMember(given, 'fingerprint')),
        ],
      ]
        .filter(([, valid]) => !valid)
        .map(([name]) => name);
      if (missing.length)
        throw new FrodoError(
          `The baseline record ${id} has the status ${status} but its acknowledgement lacks a valid ${missing.join(', ')}`
        );
    }
    const component = securityOwnMember(entry, 'component');
    if (!isSecurityComponent(component))
      throw new FrodoError(UNKNOWN_COMPONENT);
    const realm = securityOwnMember(entry, 'realm');
    if (component === 'am') {
      // a finding about the whole of Access Management belongs to no realm
      if (
        realm !== undefined &&
        (typeof realm !== 'string' || realm.trim() === '')
      )
        throw new FrodoError(AM_REALM_UNUSABLE);
    } else if (realm !== undefined) throw new FrodoError(NON_AM_WITH_REALM);
    // the identity of a record is made from members that it has itself, so the
    // type and the id of the subject must be there, as text
    const subject = securityOwnMember(entry, 'subject');
    if (
      typeof securityOwnMember(subject, 'type') !== 'string' ||
      typeof securityOwnMember(subject, 'id') !== 'string'
    )
      throw new FrodoError(RECORD_WITHOUT_SUBJECT);
    const damaged = damagedMember(entry);
    if (damaged)
      throw new FrodoError(
        `The member \`${damaged}\` of the baseline record ${id} is not valid`
      );
  }
  // A record is about one finding, and a finding has one record: the key of a
  // record is a label and never decides, so two records of one identity could
  // not be told apart.
  const identities = new Set<string>();
  for (const [, entry] of records) {
    const identity = securityRecordIdentity(entry as never);
    // the loop above refused a record without one: this only narrows the type
    if (identity === undefined) continue;
    if (identities.has(identity)) throw new FrodoError(RECORDS_OF_ONE_FINDING);
    identities.add(identity);
  }
  return copy as unknown as SecurityBaseline;
}

/**
 * Check a baseline document before it is used: the schema must be the number
 * 1, `findings` must be an object keyed by finding id, every record must name
 * its check and have one of the statuses `open`, `acknowledged`,
 * `accepted-risk`, `mitigated` and `false-positive`, and every acknowledgement
 * expiry must be a real `YYYY-MM-DD` day. A record that is acknowledged,
 * accepted as a risk or marked a false positive hides its finding, so it must
 * carry the whole acknowledgement `accept` writes: a reason, an owner, the
 * days it was created and expires, and the fingerprint it was given for.
 * Every record also names its component, one of `am`, `idm` and `cloud`, has a
 * realm only when the component is `am` (a finding about the whole of Access
 * Management has none), and holds the type and the id of its
 * subject as text: with its check they are its identity, and two records of one
 * identity are refused, with a fixed text that names none of them. The key
 * that a record is filed under is a label (the id that a scan printed for the
 * finding) and is never read for what it means. A baseline in which any record
 * carries no component was written before findings did, and is refused with
 * one fixed sentence before anything else is looked at: it is never read as a
 * baseline of new and resolved findings and never converted. A baseline with
 * no records is not refused. A baseline that was damaged or edited by hand is
 * refused here, not read as if the finding were known. The baseline is copied
 * once and the copy is what is checked, so that a getter is read once; only the
 * members that a record has itself and holds as data count, and a baseline that
 * cannot be copied as data (a proxy, a getter that throws, a function) is
 * refused with a fixed text, never with the error of the copy.
 *
 * @param baseline - The document read by the caller.
 * @throws FrodoError if the document is not a usable baseline.
 */
export function validateSecurityBaseline(
  baseline: unknown
): asserts baseline is SecurityBaseline {
  checkSecurityBaseline(baseline);
}

/**
 * The checked copy of a baseline, for a function that goes on to use it: the
 * copy that was checked is the copy that is used, and nothing reads the
 * original again. Any error that is not a FrodoError becomes the text of a
 * baseline that is not an object.
 */
function checkSecurityBaseline(baseline: unknown): SecurityBaseline {
  try {
    return checkedCopyOfBaseline(baseline);
  } catch (error) {
    if (error instanceof FrodoError) throw error;
    throw new FrodoError(NOT_AN_OBJECT);
  }
}

/** The records of a checked baseline: its own member `findings`, or none. */
function recordsOf(
  baseline: SecurityBaseline | null | undefined
): Record<string, SecurityBaselineFinding> {
  return (securityOwnMember(baseline, 'findings') ?? {}) as Record<
    string,
    SecurityBaselineFinding
  >;
}

/**
 * The realm of a baseline record, in its canonical form, or undefined for a
 * record that has none: only a record of the component `am` has a realm. The
 * member is read only when the record has it itself, so a prototype cannot give
 * a record a realm. A record without a realm is never taken for the root realm:
 * the canonical form of nothing is `/`, and that is a realm.
 */
function realmOfRecord(record: SecurityBaselineFinding): string | undefined {
  if (securityOwnMember(record, 'component') !== 'am') return undefined;
  const realm = securityOwnMember(record, 'realm');
  return typeof realm === 'string' ? canonicalSecurityRealm(realm) : undefined;
}

/**
 * The realm of a finding that a caller handed in, or undefined: the finding's
 * own member, so that a prototype never gives a finding that belongs to no
 * realm one, and a value that is not text is no realm.
 */
function realmOfFinding(finding: SecurityFinding): string | undefined {
  const realm = securityOwnMember(finding, 'realm');
  return typeof realm === 'string' ? realm : undefined;
}

/**
 * The options of a call as an object that inherits nothing: an option that the
 * caller did not give is not there, whatever `Object.prototype` holds. What the
 * options hold themselves is copied once, so a getter is read once.
 */
function ownOptions<T extends object>(options: T | null | undefined): T {
  return Object.assign(Object.create(null) as T, options ?? {});
}

/** Order two texts by their UTF-16 code units, so that the same file gives the same bytes on every machine and in every locale. */
function byCodeUnit(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * The records of a checked baseline as pairs of a key and a record, in the
 * order of the keys. A key is only read, through the keys of the object and the
 * members that it has itself: it never becomes the name of a member of anything
 * that is made here, so `__proto__` or a text of any length is a key like any
 * other.
 */
function ownEntries(
  records: Record<string, SecurityBaselineFinding>
): [string, SecurityBaselineFinding][] {
  return Object.keys(records).map((key) => [
    key,
    securityOwnMember(records, key) as SecurityBaselineFinding,
  ]);
}

/** Records by their keys in code-unit order, as an object whose members are all its own. */
function sortedFindings(
  entries: Iterable<[string, SecurityBaselineFinding]>
): Record<string, SecurityBaselineFinding> {
  return Object.fromEntries(
    [...entries].sort(([left], [right]) => byCodeUnit(left, right))
  );
}

function stable(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    isPlainObject(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0
          )
        )
      : item
  );
}

/** The next day on which the risk of a finding rises, as the finding says it. */
function nextStepOf(finding: SecurityFinding): SecurityRiskStep | undefined {
  return riskStepOf(
    securityOwnMember(securityOwnMember(finding, 'schedule'), 'next')
  );
}

/**
 * The day since which the risk of a finding holds, when that day is after the
 * record was last seen: the risk rose by a date and not by a change.
 */
function datedRise(
  finding: SecurityFinding,
  record: SecurityBaselineFinding
): string | undefined {
  const since = securityOwnMember(
    securityOwnMember(finding, 'schedule'),
    'since'
  );
  const seen = securityOwnMember(record, 'lastSeen');
  return riskRose(record, finding.risk) &&
    isSecurityDay(since) &&
    typeof seen === 'string' &&
    since > seen
    ? since
    : undefined;
}

function entryFromFinding(
  finding: SecurityFinding,
  date: string
): SecurityBaselineFinding {
  const realm = realmOfFinding(finding);
  const next = nextStepOf(finding);
  return {
    component: securityOwnMember(finding, 'component') as SecurityComponent,
    // a finding that belongs to no realm makes a record with no realm member at all
    ...(realm === undefined ? {} : { realm }),
    check: finding.check,
    subject: structuredClone(finding.subject),
    risk: finding.risk,
    ...(next ? { next } : {}),
    fingerprint: finding.fingerprint,
    status: 'open',
    firstSeen: date,
    lastSeen: date,
  };
}

/**
 * The options of a comparison of findings with a baseline.
 *
 * @experimental
 */
export interface CompareSecurityBaselineOptions {
  baseline?: SecurityBaseline | null;
  now?: Date;
  failOn?: SecurityRisk;
  prune?: boolean;
  /** Restrict resolution/pruning to checks actually evaluated this scan. */
  evaluatedChecks?: string[];
  /** Restrict comparison, resolution, and pruning of the records of the component `am` to this realm. A record of another component belongs to no realm and is not touched by it. */
  realm?: string;
  /**
   * What was read about the subject of each finding, and about each subject of
   * a record that may be gone, as an evaluation says it. Without it the ways of
   * no journey are compared, nothing is marked changed, and a record that
   * holds a digest of what was read is never said to be gone, as it cannot be
   * told what became of it.
   * @experimental
   */
  subjects?: readonly SecuritySubjectData[];
  /**
   * The components that the run covered, as a scan reports them (`am`, `idm`,
   * `cloud`; all of them when it is left out). A baseline record of a component that is
   * not named is neither compared with the findings, resolved nor pruned: it is
   * kept as it is.
   * @experimental
   */
  components?: SecurityComponent[];
  metadata?: Record<string, unknown>;
}

/**
 * The id that a scan printed for a finding, read as a member that the finding
 * has itself and holds as data, or undefined when it is not text or the finding
 * cannot be asked (a revoked proxy).
 */
function handleOf(finding: SecurityFinding): string | undefined {
  try {
    const handle = securityOwnMember(finding, 'id');
    return typeof handle === 'string' ? handle : undefined;
  } catch {
    return undefined;
  }
}

/** What was read about a subject, as it is used: what is there and well formed. */
interface SubjectRead {
  wires?: string[];
  labels?: unknown;
  multipleWays: boolean;
  read?: Record<string, string>;
}

/** The sentence of the refusal of subject data that is no list. */
const SUBJECTS_NOT_A_LIST = 'The subjects of a comparison are not a list';

/**
 * The subject data of a comparison, by identity; undefined when none is given.
 * Two entries of one identity that say different things tell nothing: the
 * identity has null.
 */
function subjectsByIdentity(
  subjects: unknown
): Map<string, SubjectRead | null> | undefined {
  if (subjects === undefined) return undefined;
  if (!Array.isArray(subjects)) throw new FrodoError(SUBJECTS_NOT_A_LIST);
  const found = new Map<string, SubjectRead | null>();
  for (let index = 0; index < subjects.length; index++) {
    const entry = securityOwnMember(subjects, String(index));
    const identity = securityRecordIdentity(entry as SecurityBaselineFinding);
    if (identity === undefined) continue;
    const wires = securityOwnMember(entry, 'wires');
    const read = securityOwnMember(entry, 'read');
    const data: SubjectRead = {
      ...(isDigests(wires) && wires.length ? { wires: [...wires] } : {}),
      labels: securityOwnMember(entry, 'labels'),
      multipleWays: securityOwnMember(entry, 'multipleWays') === true,
      ...(isDigestMap(read)
        ? { read: Object.fromEntries(Object.entries(read)) }
        : {}),
    };
    const held = found.get(identity);
    found.set(
      identity,
      held === undefined || (held !== null && stable(held) === stable(data))
        ? data
        : null
    );
  }
  return found;
}

/**
 * What a record says became of it. A record that was seen after the day it was
 * marked has been rewritten by a version that does not know the member, and the
 * mark says nothing any more.
 */
function goneOf(
  record: SecurityBaselineFinding
): SecurityBaselineFinding['gone'] | undefined {
  const gone = securityOwnMember(
    record,
    'gone'
  ) as SecurityBaselineFinding['gone'];
  const seen = securityOwnMember(record, 'lastSeen');
  return gone && !(typeof seen === 'string' && seen > gone.date)
    ? gone
    : undefined;
}

/** The wires that a record holds, when they belong to the fingerprint that it has. */
function waysOf(record: SecurityBaselineFinding): string[] | undefined {
  const ways = securityOwnMember(record, 'ways');
  return ways !== undefined &&
    securityOwnMember(ways, 'fingerprint') ===
      securityOwnMember(record, 'fingerprint')
    ? (securityOwnMember(ways, 'wires') as string[])
    : undefined;
}

/** Whether a finding is of a higher risk than its record. A record whose risk is not one of the six says nothing. */
function riskRose(
  record: SecurityBaselineFinding,
  risk: SecurityRisk
): boolean {
  const before = RISKS.indexOf(securityOwnMember(record, 'risk') as never);
  return before >= 0 && RISKS.indexOf(risk) < before;
}

/** What a finding or a record is about, whatever check reports it. */
function aboutOf(item: {
  component?: unknown;
  realm?: unknown;
  subject?: unknown;
}): string | undefined {
  return securityRecordIdentity({
    component: securityOwnMember(item, 'component'),
    realm: securityOwnMember(item, 'realm'),
    subject: securityOwnMember(item, 'subject'),
    check: '',
  } as SecurityBaselineFinding);
}

/** The members of a compared finding that a comparison writes. */
const SAID_BY_A_COMPARISON = [
  'status',
  'fails',
  'reduced',
  'changed',
  'newSteps',
  'supersedes',
  'dated',
] as const;

/** A finding without what an earlier comparison said of it. */
function withoutComparison(finding: SecurityFinding): SecurityFinding {
  const plain = structuredClone(finding) as Partial<SecurityComparedFinding>;
  for (const member of SAID_BY_A_COMPARISON) delete plain[member];
  return plain as SecurityFinding;
}

/** Take into a record what was read now; a way that the record holds under another fingerprint than it has now is dropped. */
function remember(
  record: SecurityBaselineFinding,
  data: SubjectRead | undefined
): SecurityBaselineFinding {
  if (data?.wires)
    record.ways = { fingerprint: record.fingerprint, wires: [...data.wires] };
  else if (waysOf(record) === undefined) delete record.ways;
  if (data?.read) record.read = data.read;
  return record;
}

/** The record that a run writes for one current finding, and where it came from. */
interface PlannedRecord {
  /** The identity of the finding, which is also the identity of the record. */
  identity: string;
  /** The id that the scan printed for the finding: the key that its record asks for. */
  handle: string;
  /** The key that the record was filed under before this run, when the finding had a record. */
  held: string | undefined;
  record: SecurityBaselineFinding;
}

/**
 * File the records of the next baseline under their keys. A record that a run
 * writes is filed under the id that the scan printed for its finding; a record
 * that the run kept keeps the key it had. A key is never given to two records
 * and a record is never replaced: when the key that a record asks for is taken,
 * the record is filed under the text of its identity instead, and, if even that
 * is taken (a file that holds a record under the identity text of another), under
 * that text and a counter. The records that a run writes are served first, in an
 * order that does not depend on the order of the findings (the ones that already
 * held the key first, then by identity), so that the same findings and the same
 * baseline give the same file.
 */
function fileRecords(
  planned: PlannedRecord[],
  kept: [string, SecurityBaselineFinding][]
): [string, SecurityBaselineFinding][] {
  const filed = new Map<string, SecurityBaselineFinding>();
  const file = (
    record: SecurityBaselineFinding,
    identity: string,
    asked: string
  ): void => {
    let key = [asked, identity].find((candidate) => !filed.has(candidate));
    for (let counter = 2; key === undefined; counter++)
      if (!filed.has(`${identity}#${counter}`)) key = `${identity}#${counter}`;
    filed.set(key, record);
  };
  const holdsItsKey = (item: PlannedRecord) => item.held === item.handle;
  [...planned]
    .sort(
      (left, right) =>
        Number(holdsItsKey(right)) - Number(holdsItsKey(left)) ||
        byCodeUnit(left.identity, right.identity)
    )
    .forEach((item) => file(item.record, item.identity, item.handle));
  [...kept]
    .sort(([left], [right]) => byCodeUnit(left, right))
    .forEach(([key, record]) =>
      file(record, securityRecordIdentity(record) ?? key, key)
    );
  return [...filed];
}

/**
 * Compare findings with a baseline and produce the next baseline without I/O.
 * The caller decides whether to persist the returned nextBaseline.
 *
 * A record is about a finding when the two have one identity: the same
 * component, check, realm (in its canonical form), subject type and subject id
 * as the finding shows it. The id that a scan prints for a finding is a handle
 * for people to quote, and the key under which a record is filed is that handle
 * as it was when the record was written: neither decides whether a record is
 * about a finding, so a record is found again whatever id its finding has now
 * (an id that was made longer to tell two findings apart, or an id that a later
 * version makes in another way). The next baseline files every record under
 * the id that its finding has now. Two findings of one identity (a source that
 * lists an object twice, or ids that differ only beyond the cut that a finding
 * shows) cannot be told apart, so each is reported as new, none is written, and
 * a record of that identity is neither changed nor reported as resolved.
 * Records are in the order of their keys by UTF-16 code unit, so that the same
 * file is written in every locale.
 *
 * `environment.realms` of the next baseline is the sorted union of the realms
 * the baseline already named and the realm just scanned, so a narrowed scan
 * never turns a baseline of several realms into a baseline of one; so is
 * `environment.components`, the union of the components that the baseline
 * already named and the ones just covered. A record resolves and is pruned only
 * when the run covered its component, the check of the record was evaluated,
 * and, for a record of the component `am`, the run was not narrowed to another
 * realm. A record that has no realm (every record of another component than
 * `am`) is never resolved or pruned by a realm, and no realm, the root realm
 * included, stands for it. A baseline that
 * carries no component on its records is refused before anything is compared
 * (see {@link validateSecurityBaseline}).
 */
export function compareSecurityBaseline(
  current: SecurityFinding[],
  options: CompareSecurityBaselineOptions = {}
): SecurityBaselineComparison & { nextBaseline: SecurityBaseline } {
  const {
    baseline = null,
    now = new Date(),
    failOn = 'high',
    prune = false,
    evaluatedChecks,
    realm,
    components,
    metadata = {},
    subjects,
  } = ownOptions(options);
  assertSecurityRisk(failOn, 'failOn');
  const covered = resolveSecurityComponents(components);
  // The baseline is checked and copied once, and the copy is what is read from
  // here on: nothing reads the caller's object again.
  const checked =
    baseline === undefined || baseline === null
      ? null
      : checkSecurityBaseline(baseline);
  const narrowed =
    realm === undefined ? undefined : canonicalSecurityRealm(realm);
  const date = securityDayOf(now);
  // The identity and the handle of every finding are read once, from the
  // members that the finding has itself; a finding that has none of them
  // cannot be put in a baseline.
  const named = current.map((finding) => ({
    finding,
    identity: securityFindingIdentity(finding),
    handle: handleOf(finding),
  }));
  const identified = named.flatMap(({ finding, identity, handle }) =>
    identity === undefined || handle === undefined
      ? []
      : [{ finding, identity, handle }]
  );
  if (identified.length !== named.length)
    throw new FrodoError(FINDING_NOT_FOR_BASELINE);
  const found = new Map<string, number>();
  for (const { identity } of identified)
    found.set(identity, (found.get(identity) ?? 0) + 1);
  const summary = Object.fromEntries(
    STATUSES.map((status) => [status, 0])
  ) as Record<SecurityComparisonStatus, number>;
  const stored = ownEntries(recordsOf(checked));
  // the record of each identity; a checked baseline holds one record of each
  const recordOf = new Map<string, [string, SecurityBaselineFinding]>();
  for (const entry of stored) {
    const identity = securityRecordIdentity(entry[1]);
    if (identity !== undefined) recordOf.set(identity, entry);
  }
  const next = checked
    ? structuredClone(checked)
    : ({ schema: 1 } as SecurityBaseline);
  const meta = structuredClone(metadata);

  const environment = securityOwnMember(meta, 'environment') as
    { realms?: unknown; components?: unknown } | undefined;
  const realmsToKeep = securityOwnMember(environment, 'realms');
  if (environment && Array.isArray(realmsToKeep)) {
    const before = securityOwnMember(
      securityOwnMember(checked, 'environment'),
      'realms'
    );
    environment.realms = [
      ...new Set(
        [...(Array.isArray(before) ? before : []), ...realmsToKeep]
          .filter((item): item is string => typeof item === 'string')
          .map(canonicalSecurityRealm)
      ),
    ].sort();
  }
  const componentsToKeep = securityOwnMember(environment, 'components');
  const componentsBefore = securityOwnMember(
    securityOwnMember(checked, 'environment'),
    'components'
  );
  if (
    environment &&
    (Array.isArray(componentsToKeep) || Array.isArray(componentsBefore))
  ) {
    // the union, never the last run alone: a run of one component does not make a baseline of that one
    const named = [
      ...(Array.isArray(componentsBefore) ? componentsBefore : []),
      ...(Array.isArray(componentsToKeep) ? componentsToKeep : []),
    ];
    // defined as an own member, not assigned: an assignment would meet a setter
    // or a read-only member that a polluted prototype has under this name
    Object.defineProperty(environment, 'components', {
      value: securityComponents().filter((component) =>
        named.includes(component)
      ),
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  Object.assign(next, meta, { schema: 1 });

  const given = subjectsByIdentity(subjects);
  const planned: PlannedRecord[] = [];
  const multipleWays: string[] = [];
  /** The journeys that a bundled journey check reports now and did not before, by what they are about. */
  const reporting = new Map<
    string,
    { check: string; result: SecurityComparedFinding }[]
  >();
  const findings = identified.map(({ finding, identity, handle }) => {
    const findingRealm = realmOfFinding(finding);
    // Two findings of one identity are matched to no record: which one a
    // record is about cannot be told.
    const ambiguous = (found.get(identity) ?? 0) > 1;
    const held = ambiguous ? undefined : recordOf.get(identity);
    const previous = held?.[1];
    const data = given?.get(identity) ?? undefined;
    const returned = previous && goneOf(previous);
    // the ways are compared when both sides have them; a finding without that is told apart by its fingerprint
    const recorded = previous && waysOf(previous);
    const compared = recorded !== undefined && data?.wires !== undefined;
    const before = new Set(compared ? recorded : []);
    const now = new Set(compared ? data.wires : []);
    const added = [...now].filter((wire) => !before.has(wire));
    const lost = [...before].some((wire) => !now.has(wire));
    let status: SecurityComparisonStatus;
    if (!previous) status = 'new';
    else {
      const acknowledging = ACKNOWLEDGING_STATUSES.includes(
        securityOwnMember(previous, 'status') as string
      );
      const expiry = securityOwnMember(
        securityOwnMember(previous, 'acknowledgement'),
        'expires'
      );
      status =
        (returned !== undefined && returned.outcome !== 'withdrawn') ||
        (acknowledging && typeof expiry === 'string' && expiry < date) ||
        securityOwnMember(previous, 'status') === 'mitigated' ||
        riskRose(previous, finding.risk) ||
        (compared
          ? added.length > 0
          : securityOwnMember(previous, 'fingerprint') !== finding.fingerprint)
          ? 'reopened'
          : acknowledging
            ? 'acknowledged'
            : 'known';
    }
    // what differs from what was read when the finding was accepted stays marked until it is accepted again
    let changed: string[] = [];
    if (status === 'acknowledged') {
      const marked = (securityOwnMember(previous, 'changed') ?? []) as string[];
      const read = securityOwnMember(previous, 'read') as
        Record<string, string> | undefined;
      const differing =
        read && data?.read
          ? Object.keys(read).filter(
              (key) =>
                securityOwnMember(data.read, key) !==
                securityOwnMember(read, key)
            )
          : [];
      changed = [...new Set([...marked, ...differing])].sort(byCodeUnit);
    }
    summary[status]++;
    const dated =
      status === 'reopened' && previous
        ? datedRise(finding, previous)
        : undefined;
    const result: SecurityComparedFinding = {
      ...withoutComparison(finding),
      status,
      ...(dated ? { dated } : {}),
      fails:
        (status === 'new' || status === 'reopened') &&
        securityRiskAtLeast(finding.risk, failOn),
      ...(status !== 'reopened' && lost ? { reduced: true } : {}),
      ...(changed.length ? { changed } : {}),
      ...(added.length
        ? {
            newSteps: added
              .map((wire) => securityOwnText(data.labels, wire) ?? wire)
              .sort(byCodeUnit),
          }
        : {}),
    };
    if (
      !ambiguous &&
      JOURNEY_CHECKS.has(finding.check) &&
      (status === 'new' ||
        (returned !== undefined && returned.outcome !== 'withdrawn'))
    ) {
      const about = aboutOf(finding);
      if (!reporting.has(about)) reporting.set(about, []);
      reporting.get(about).push({ check: finding.check, result });
    }

    // a record whose digest cannot be made now is left as it is: one request that fails must not drop an acknowledgement
    const untold =
      given !== undefined &&
      previous !== undefined &&
      securityOwnMember(previous, 'read') !== undefined &&
      data?.read === undefined;
    if (ambiguous) {
      // nothing is written for it, but it must be a finding that the library
      // could have written, as for any other finding
      try {
        checkSecurityBaseline({
          schema: 1,
          findings: { finding: entryFromFinding(finding, date) },
        });
      } catch {
        throw new FrodoError(FINDING_NOT_FOR_BASELINE);
      }
    } else if (!held)
      planned.push({
        identity,
        handle,
        held: undefined,
        record: remember(entryFromFinding(finding, date), data),
      });
    else if (untold) {
      const record = structuredClone(held[1]);
      // the finding is there, so the record no longer says that it is gone
      delete record.gone;
      if (returned !== undefined && returned.outcome !== 'withdrawn') {
        record.status = 'open';
        delete record.acknowledgement;
        delete record.changed;
      }
      planned.push({ identity, handle, held: held[0], record });
    } else {
      const updated: SecurityBaselineFinding = {
        ...structuredClone(held[1]),
        component: securityOwnMember(finding, 'component') as SecurityComponent,
        check: finding.check,
        subject: structuredClone(finding.subject),
        risk: finding.risk,
        fingerprint: finding.fingerprint,
        lastSeen: date,
      };
      // a record that matched has the realm of the finding, or none when the finding has none
      if (findingRealm !== undefined) updated.realm = findingRealm;
      // the next step changes only when a step passes or the profile changes
      const nextStep = nextStepOf(finding);
      if (nextStep) updated.next = nextStep;
      else delete updated.next;
      delete updated.gone;
      delete updated.changed;
      if (status === 'reopened') {
        updated.status = 'open';
        delete updated.acknowledgement;
      } else if (changed.length) updated.changed = changed;
      if (
        recorded === undefined &&
        status === 'acknowledged' &&
        data?.wires &&
        data.multipleWays &&
        JOURNEY_CHECKS.has(finding.check)
      )
        multipleWays.push(handle);
      planned.push({
        identity,
        handle,
        held: held[0],
        record: remember(updated, data),
      });
    }
    return result;
  });

  const evaluated = evaluatedChecks ? new Set(evaluatedChecks) : null;
  // What this run may resolve and prune: a record of a component that it
  // covered and, for a record of the component `am`, of the realm that it was
  // narrowed to. A record that has no realm is not in any realm, so a realm
  // never reaches it, and a run that did not cover its component never does.
  const covers = (record: SecurityBaselineFinding): boolean => {
    const component = securityOwnMember(record, 'component');
    if (!covered.includes(component as SecurityComponent)) return false;
    return (
      component !== 'am' ||
      narrowed === undefined ||
      realmOfRecord(record) === narrowed
    );
  };
  // A record may be gone when no current finding has its identity, an
  // ambiguous one included: a record that two findings might be about is
  // neither matched nor gone.
  const gone: [string, SecurityBaselineFinding][] = [];
  for (const [key, record] of stored) {
    const identity = securityRecordIdentity(record);
    const check = securityOwnMember(record, 'check') as string;
    if (
      identity === undefined ||
      found.has(identity) ||
      (evaluated && !evaluated.has(check)) ||
      !covers(record)
    )
      continue;
    // what a record was said to be once is not judged again, so that a later change does not make another of it
    let became = goneOf(record);
    if (!became) {
      const read = securityOwnMember(record, 'read') as
        Record<string, string> | undefined;
      const data = given?.get(identity);
      // A record that holds digests is judged only when it is known what is
      // there now. With no subject data, or with a subject that is there and
      // has no digest (a read failed), another check can report the journey for
      // that very reason: the record waits, and nothing takes its place.
      if (
        read &&
        (!given || data === null || (data !== undefined && !data.read))
      )
        continue;
      const by = JOURNEY_CHECKS.has(check)
        ? (reporting.get(aboutOf(record)) ?? [])
        : [];
      if (by.length) {
        became = {
          outcome: 'superseded',
          date,
          check: by.map((item) => item.check).sort(byCodeUnit)[0],
        };
        for (const { result } of by)
          result.supersedes = [...(result.supersedes ?? []), key].sort(
            byCodeUnit
          );
      } else {
        // withdrawn when all that was read is as it was; resolved when not, or when the subject is not there
        const keys = Object.keys(read ?? {});
        const same =
          data !== undefined &&
          keys.length > 0 &&
          keys.every(
            (member) =>
              securityOwnMember(data.read, member) ===
              securityOwnMember(read, member)
          );
        became = { outcome: same ? 'withdrawn' : 'resolved', date };
      }
    }
    gone.push([key, { ...structuredClone(record), gone: became }]);
  }
  for (const [, record] of gone) summary[record.gone.outcome]++;
  // a withdrawn record is kept: what was accepted is good again when a later version reports it
  const pruned = new Set(
    prune
      ? gone
          .filter(([, record]) => record.gone.outcome !== 'withdrawn')
          .map(([key]) => key)
      : []
  );
  const marked = new Map(gone);
  const written = new Set(planned.map(({ identity }) => identity));
  const kept = stored
    .filter(
      ([key, record]) =>
        !pruned.has(key) && !written.has(securityRecordIdentity(record) ?? '')
    )
    .map(([key, record]): [string, SecurityBaselineFinding] => [
      key,
      structuredClone(marked.get(key) ?? record),
    ]);
  next.findings = sortedFindings(fileRecords(planned, kept));
  // The timestamp says when the content changed, so that two scans of an
  // unchanged tenant write the same baseline file.
  const previousStamp = securityOwnMember(checked, 'generatedAt');
  if (
    checked &&
    typeof previousStamp === 'string' &&
    stable({ ...next, generatedAt: undefined }) ===
      stable({ ...checked, generatedAt: undefined })
  )
    next.generatedAt = previousStamp;
  else next.generatedAt = now.toISOString();
  // What the library writes it reads again: a finding that would make a record
  // that the library refuses (no component, no check, a realm that does not fit
  // its component) is refused here, and no such baseline is handed out.
  try {
    checkSecurityBaseline(next);
  } catch {
    throw new FrodoError(FINDING_NOT_FOR_BASELINE);
  }
  return {
    findings,
    gone: gone.map(([id, record]) => ({ id, ...structuredClone(record) })),
    multipleWays: multipleWays.sort(byCodeUnit),
    summary,
    nextBaseline: next,
  };
}

/**
 * What to acknowledge in a baseline: one record, by the key it is filed under,
 * or every record of a check.
 *
 * @experimental
 */
export interface AcceptSecurityBaselineOptions {
  /**
   * The key of one record: the id that a scan printed for its finding when the
   * record was written or last refreshed, whole (a start of it selects nothing).
   * The key is a label, so a record is found by it only until the next
   * comparison files the record under the id that its finding has then.
   */
  id?: string;
  check?: string;
  /**
   * The realm whose findings are accepted. Required with `check` only when the
   * records of that check are in more than one realm; refused for a check whose
   * records belong to no realm (the findings of a component that has none). The
   * realm is read in its canonical form (see `canonicalSecurityRealm`).
   */
  realm?: string;
  reason: string;
  owner: string;
  expires?: string;
  now?: Date;
}

/**
 * Acknowledge one record or a whole check in a baseline. The record of `id` is
 * the one filed under that key, by equality: the key is the handle that a scan
 * printed, a label that a later comparison may replace, and no other member of
 * a record is looked at to find it. Owner and reason are
 * mandatory; acknowledgements expire after 90 days unless explicitly dated, and
 * an explicit date may not be before the day of acceptance. A record whose
 * `next` step has passed is refused: its risk rose after it was written, so the
 * baseline is compared first. A check is accepted
 * in one realm only: `realm` is required when the records of the check are in
 * more than one realm, and a check whose records belong to no realm is accepted
 * as a whole and refuses a realm.
 */
export function acceptSecurityBaseline(
  original: SecurityBaseline,
  options: AcceptSecurityBaselineOptions
): SecurityBaseline {
  const {
    id,
    check,
    realm,
    reason,
    owner,
    expires,
    now = new Date(),
  } = ownOptions(options);
  // The baseline is checked and copied once; the copy is what is changed and
  // returned, and nothing reads the caller's object again.
  const baseline = checkSecurityBaseline(original);
  if (Boolean(id) === Boolean(check))
    throw new FrodoError('Specify exactly one finding id or check id');
  if (typeof reason !== 'string' || !reason.trim())
    throw new FrodoError('An acknowledgement reason is required');
  if (typeof owner !== 'string' || !owner.trim())
    throw new FrodoError('An acknowledgement owner is required');
  const created = securityDayOf(now);
  let expiry: string;
  if (expires === undefined) {
    const expiryDate = new Date(now);
    expiryDate.setUTCDate(expiryDate.getUTCDate() + 90);
    expiry = securityDayOf(expiryDate);
  } else {
    if (!isSecurityDay(expires))
      throw new FrodoError(`Invalid acknowledgement expiry: ${expires}`);
    if (expires < created)
      throw new FrodoError(
        `The acknowledgement expiry ${expires} is in the past`
      );
    expiry = expires;
  }
  const records = ownEntries(recordsOf(baseline));
  const wanted =
    realm === undefined ? undefined : canonicalSecurityRealm(realm);
  if (check) {
    // the realms of the check itself: a record that has no realm is in none,
    // and the records of other checks do not decide what this one needs
    const ofCheck = records.filter(
      ([, record]) => securityOwnMember(record, 'check') === check
    );
    const realms = new Set(
      ofCheck
        .map(([, record]) => realmOfRecord(record))
        .filter((found): found is string => found !== undefined)
    );
    if (wanted !== undefined && ofCheck.length > 0 && realms.size === 0)
      throw new FrodoError(
        `The findings of check ${check} belong to no realm, so a realm cannot be named to accept them`
      );
    if (wanted === undefined && realms.size > 1)
      throw new FrodoError(
        `The baseline holds findings of more than one realm; name the realm to accept check ${check} in`
      );
  }
  let accepted = 0;
  for (const [findingId, finding] of records) {
    if (
      (id && findingId !== id) ||
      (check && securityOwnMember(finding, 'check') !== check)
    )
      continue;
    if (wanted !== undefined && realmOfRecord(finding) !== wanted) continue;
    // a record whose risk has risen since it was written says the old risk: an
    // acceptance of it would end at the next comparison
    const step = riskStepOf(securityOwnMember(finding, 'next'));
    if (step && step.on <= created && goneOf(finding) === undefined)
      throw new FrodoError(
        `The risk of a record rose on ${step.on}, after the baseline was written; compare the baseline with a scan again, and accept the finding with its new risk`
      );
    finding.status = 'acknowledged';
    // what changed until now is reviewed with this acceptance
    delete finding.changed;
    finding.acknowledgement = {
      reason,
      owner,
      created,
      expires: expiry,
      fingerprint: securityOwnMember(finding, 'fingerprint') as string,
    };
    accepted++;
  }
  if (!accepted)
    throw new FrodoError(
      id
        ? `Unknown finding id${wanted ? ` in realm ${wanted}` : ''}: ${id}`
        : `No findings for check${wanted ? ` in realm ${wanted}` : ''}: ${check}`
    );
  baseline.findings = sortedFindings(records);
  return baseline;
}

/**
 * The check and subject of each record that may turn out gone: one that holds a
 * digest of what was read and is not marked yet, of a component and realm that
 * a run covers. An evaluation says what was read of each of them that is still
 * there.
 *
 * @internal
 * @param baseline - A baseline that was checked.
 * @param covered - The components of the run, and the realm of its component `am`.
 * @returns The records, as their check and subject.
 */
export function securityBaselineGoneSubjects(
  baseline: SecurityBaseline | null | undefined,
  { components, realm }: { components: SecurityComponent[]; realm?: string }
): { check: string; subject: SecuritySubject }[] {
  if (baseline === null || baseline === undefined) return [];
  const narrowed =
    realm === undefined ? undefined : canonicalSecurityRealm(realm);
  return ownEntries(recordsOf(checkSecurityBaseline(baseline)))
    .filter(([, record]) => {
      const component = securityOwnMember(
        record,
        'component'
      ) as SecurityComponent;
      return (
        components.includes(component) &&
        (component !== 'am' || realmOfRecord(record) === narrowed) &&
        securityOwnMember(record, 'read') !== undefined &&
        goneOf(record) === undefined
      );
    })
    .map(([, record]) => ({ check: record.check, subject: record.subject }));
}
