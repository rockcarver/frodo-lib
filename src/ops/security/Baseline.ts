import { FrodoError } from '../FrodoError';
import {
  isSecurityComponent,
  resolveSecurityComponents,
  securityComponents,
} from './Components';
import { securityOwnMember } from './Safety';
import type {
  SecurityBaseline,
  SecurityBaselineComparison,
  SecurityBaselineFinding,
  SecurityComparisonStatus,
  SecurityComponent,
  SecurityFinding,
  SecurityRisk,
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
];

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

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && isoDay(date) === value;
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
const AM_WITHOUT_REALM = 'A baseline record of the component am has no realm';
const NON_AM_WITH_REALM =
  'A baseline record of a component other than am has a realm';

/**
 * The one sentence that refuses to put findings in a baseline when one of them
 * would make a record that the library itself would refuse to read. It names no
 * finding and no value.
 */
const FINDING_NOT_FOR_BASELINE =
  'A finding cannot be put in a baseline: it has no component, no check, or a realm that does not fit its component';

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
    if (expires !== undefined && !isDay(expires))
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
        ['created', isDay(securityOwnMember(given, 'created'))],
        ['expires', isDay(securityOwnMember(given, 'expires'))],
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
      if (typeof realm !== 'string' || realm.trim() === '')
        throw new FrodoError(AM_WITHOUT_REALM);
    } else if (realm !== undefined) throw new FrodoError(NON_AM_WITH_REALM);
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
 * Every record also names its component, one of `am` and `idm`, and has a
 * realm exactly when the component is `am`. A baseline in which any record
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

function sortedFindings(
  findings: Record<string, SecurityBaselineFinding>
): Record<string, SecurityBaselineFinding> {
  return Object.fromEntries(
    Object.entries(findings).sort(([left], [right]) =>
      left.localeCompare(right)
    )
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

function entryFromFinding(
  finding: SecurityFinding,
  date: string
): SecurityBaselineFinding {
  const realm = realmOfFinding(finding);
  return {
    component: securityOwnMember(finding, 'component') as SecurityComponent,
    // a finding that belongs to no realm makes a record with no realm member at all
    ...(realm === undefined ? {} : { realm }),
    check: finding.check,
    subject: structuredClone(finding.subject),
    risk: finding.risk,
    fingerprint: finding.fingerprint,
    status: 'open',
    firstSeen: date,
    lastSeen: date,
  };
}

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
   * The components that the run covered, as a scan reports them (`am`, `idm`;
   * all of them when it is left out). A baseline record of a component that is
   * not named is neither compared with the findings, resolved nor pruned: it is
   * kept as it is.
   * @experimental
   */
  components?: SecurityComponent[];
  metadata?: Record<string, unknown>;
}

/**
 * Compare findings with a baseline and produce the next baseline without I/O.
 * The caller decides whether to persist the returned nextBaseline.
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
  const date = isoDay(now);
  const currentIds = new Set(current.map((finding) => finding.id));
  const summary = Object.fromEntries(
    STATUSES.map((status) => [status, 0])
  ) as Record<SecurityComparisonStatus, number>;
  const stored = recordsOf(checked);
  const next = checked
    ? structuredClone(checked)
    : ({ schema: 1 } as SecurityBaseline);
  const meta = structuredClone(metadata);
  next.findings = structuredClone(stored);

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

  const findings = current.map((finding) => {
    const findingRealm = realmOfFinding(finding);
    const candidate = securityOwnMember(stored, finding.id) as
      SecurityBaselineFinding | undefined;
    // A finding id is derived from the component and the realm, so a record
    // under the id of a finding is that finding's own; a record of another
    // realm, or one that has no realm while the finding has one (only a hand
    // edit makes either), is not the same finding.
    const previous =
      candidate &&
      realmOfRecord(candidate) ===
        (findingRealm === undefined
          ? undefined
          : canonicalSecurityRealm(findingRealm))
        ? candidate
        : undefined;
    let status: SecurityComparisonStatus;
    if (!previous) status = 'new';
    else if (securityOwnMember(previous, 'fingerprint') !== finding.fingerprint)
      status = 'reopened';
    else if (
      ['acknowledged', 'accepted-risk', 'false-positive'].includes(
        securityOwnMember(previous, 'status') as string
      )
    ) {
      const expiry = securityOwnMember(
        securityOwnMember(previous, 'acknowledgement'),
        'expires'
      );
      status =
        typeof expiry === 'string' && expiry < date
          ? 'reopened'
          : 'acknowledged';
    } else if (securityOwnMember(previous, 'status') === 'mitigated')
      status = 'reopened';
    else status = 'known';
    summary[status]++;
    const result = {
      ...structuredClone(finding),
      status,
      fails:
        (status === 'new' || status === 'reopened') &&
        securityRiskAtLeast(finding.risk, failOn),
    };

    if (!previous) next.findings[finding.id] = entryFromFinding(finding, date);
    else {
      const updated: SecurityBaselineFinding = {
        ...structuredClone(previous),
        component: securityOwnMember(finding, 'component') as SecurityComponent,
        check: finding.check,
        subject: structuredClone(finding.subject),
        risk: finding.risk,
        fingerprint: finding.fingerprint,
        lastSeen: date,
      };
      // a record that matched has the realm of the finding, or none when the finding has none
      if (findingRealm !== undefined) updated.realm = findingRealm;
      if (status === 'reopened') {
        updated.status = 'open';
        delete updated.acknowledgement;
      }
      next.findings[finding.id] = updated;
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
  const resolved = Object.entries(stored)
    .filter(
      ([id, record]) =>
        !currentIds.has(id) &&
        (!evaluated ||
          evaluated.has(securityOwnMember(record, 'check') as string)) &&
        covers(record)
    )
    .map(([id, record]) => ({ id, ...structuredClone(record) }));
  summary.resolved = resolved.length;
  if (prune) for (const { id } of resolved) delete next.findings[id];
  next.findings = sortedFindings(next.findings);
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
  return { findings, resolved, summary, nextBaseline: next };
}

export interface AcceptSecurityBaselineOptions {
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
 * Acknowledge one finding or a whole check in a baseline. Owner and reason are
 * mandatory; acknowledgements expire after 90 days unless explicitly dated, and
 * an explicit date may not be before the day of acceptance. A check is accepted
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
  const created = isoDay(now);
  let expiry: string;
  if (expires === undefined) {
    const expiryDate = new Date(now);
    expiryDate.setUTCDate(expiryDate.getUTCDate() + 90);
    expiry = isoDay(expiryDate);
  } else {
    if (!isDay(expires))
      throw new FrodoError(`Invalid acknowledgement expiry: ${expires}`);
    if (expires < created)
      throw new FrodoError(
        `The acknowledgement expiry ${expires} is in the past`
      );
    expiry = expires;
  }
  const records = Object.entries(recordsOf(baseline));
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
    finding.status = 'acknowledged';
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
  baseline.findings = sortedFindings(recordsOf(baseline));
  return baseline;
}
