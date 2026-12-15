import { FrodoError } from '../FrodoError';
import type {
  SecurityBaseline,
  SecurityBaselineComparison,
  SecurityBaselineFinding,
  SecurityComparisonStatus,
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
 * Check a baseline document before it is used: the schema must be the number
 * 1, `findings` must be an object keyed by finding id, every record must name
 * its check and have one of the statuses `open`, `acknowledged`,
 * `accepted-risk`, `mitigated` and `false-positive`, and every acknowledgement
 * expiry must be a real `YYYY-MM-DD` day. A record that is acknowledged,
 * accepted as a risk or marked a false positive hides its finding, so it must
 * carry the whole acknowledgement `accept` writes: a reason, an owner, the
 * days it was created and expires, and the fingerprint it was given for.
 * A baseline that was damaged or edited by hand is refused here, not read as
 * if the finding were known.
 *
 * @param baseline - The document read by the caller.
 * @throws FrodoError if the document is not a usable baseline.
 */
export function validateSecurityBaseline(
  baseline: unknown
): asserts baseline is SecurityBaseline {
  if (!isPlainObject(baseline))
    throw new FrodoError('The security baseline is not an object');
  if (baseline.schema !== 1)
    throw new FrodoError(
      `Unsupported security baseline schema ${JSON.stringify(baseline.schema) ?? 'missing'}; this library reads schema 1`
    );
  if (baseline.findings === undefined) return;
  if (!isPlainObject(baseline.findings))
    throw new FrodoError(
      'The findings of a security baseline must be an object keyed by finding id'
    );
  for (const [id, entry] of Object.entries(baseline.findings)) {
    if (!isPlainObject(entry) || typeof entry.check !== 'string')
      throw new FrodoError(`The baseline record ${id} is not a finding record`);
    const acknowledgement = entry.acknowledgement;
    const expires = isPlainObject(acknowledgement)
      ? acknowledgement.expires
      : undefined;
    if (expires !== undefined && !isDay(expires))
      throw new FrodoError(
        `The acknowledgement of baseline record ${id} has an invalid expiry ${JSON.stringify(expires)}; use YYYY-MM-DD`
      );
    if (
      typeof entry.status !== 'string' ||
      !(BASELINE_STATUSES as readonly string[]).includes(entry.status)
    )
      throw new FrodoError(
        `The baseline record ${id} has the status ${JSON.stringify(entry.status) ?? 'missing'}; use one of ${BASELINE_STATUSES.join(', ')}`
      );
    if (acknowledgement !== undefined && !isPlainObject(acknowledgement))
      throw new FrodoError(
        `The acknowledgement of baseline record ${id} is not an object`
      );
    if (ACKNOWLEDGING_STATUSES.includes(entry.status)) {
      const given = isPlainObject(acknowledgement) ? acknowledgement : {};
      const missing = [
        ['reason', isNonEmptyText(given.reason)],
        ['owner', isNonEmptyText(given.owner)],
        ['created', isDay(given.created)],
        ['expires', isDay(given.expires)],
        ['fingerprint', isNonEmptyText(given.fingerprint)],
      ]
        .filter(([, valid]) => !valid)
        .map(([name]) => name);
      if (missing.length)
        throw new FrodoError(
          `The baseline record ${id} has the status ${entry.status} but its acknowledgement lacks a valid ${missing.join(', ')}`
        );
    }
  }
}

/** The realm named by a baseline's environment, when it names exactly one. */
function singleEnvironmentRealm(
  baseline: SecurityBaseline
): string | undefined {
  const realms = (baseline.environment as { realms?: unknown } | undefined)
    ?.realms;
  return Array.isArray(realms) &&
    realms.length === 1 &&
    typeof realms[0] === 'string'
    ? canonicalSecurityRealm(realms[0])
    : undefined;
}

/**
 * The realm a baseline record belongs to: its own tag, or, for a legacy
 * record without a tag, the realm of a baseline file that names exactly one
 * realm. A record whose realm cannot be known has none and is never touched by
 * a scan of one realm.
 */
function realmOfRecord(
  record: SecurityBaselineFinding,
  baseline: SecurityBaseline
): string | undefined {
  return record.realm
    ? canonicalSecurityRealm(record.realm)
    : singleEnvironmentRealm(baseline);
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
  return {
    realm: finding.realm,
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
  /** Restrict comparison, resolution, and pruning to this realm. */
  realm?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Compare findings with a baseline and produce the next baseline without I/O.
 * The caller decides whether to persist the returned nextBaseline.
 *
 * `environment.realms` of the next baseline is the sorted union of the realms
 * the baseline already named and the realm just scanned, so a narrowed scan
 * never turns a baseline of several realms into a baseline of one. A record
 * without a realm tag is never resolved or pruned by a narrowed scan unless
 * the baseline file names exactly one realm.
 */
export function compareSecurityBaseline(
  current: SecurityFinding[],
  {
    baseline = null,
    now = new Date(),
    failOn = 'high',
    prune = false,
    evaluatedChecks,
    realm,
    metadata = {},
  }: CompareSecurityBaselineOptions = {}
): SecurityBaselineComparison & { nextBaseline: SecurityBaseline } {
  assertSecurityRisk(failOn, 'failOn');
  if (baseline !== undefined && baseline !== null)
    validateSecurityBaseline(baseline);
  const narrowed =
    realm === undefined ? undefined : canonicalSecurityRealm(realm);
  const date = isoDay(now);
  const currentIds = new Set(current.map((finding) => finding.id));
  const summary = Object.fromEntries(
    STATUSES.map((status) => [status, 0])
  ) as Record<SecurityComparisonStatus, number>;
  const next = baseline
    ? structuredClone(baseline)
    : ({ schema: 1 } as SecurityBaseline);
  const meta = structuredClone(metadata);
  next.findings = baseline ? structuredClone(baseline.findings ?? {}) : {};

  // Legacy records that the baseline file itself tags with one realm get that
  // tag now, so that a later change of the environment cannot reassign them.
  const legacyRealm = baseline ? singleEnvironmentRealm(baseline) : undefined;
  if (legacyRealm)
    for (const record of Object.values(next.findings))
      if (!record.realm) record.realm = legacyRealm;

  const environment = meta.environment as { realms?: unknown } | undefined;
  if (environment && Array.isArray(environment.realms)) {
    const before = (
      (baseline?.environment as { realms?: unknown } | undefined)?.realms as
        unknown[] | undefined
    )?.filter((item): item is string => typeof item === 'string');
    const merged = [
      ...new Set(
        [...(before ?? []), ...environment.realms]
          .filter((item): item is string => typeof item === 'string')
          .map(canonicalSecurityRealm)
      ),
    ].sort();
    if (
      merged.length < 2 &&
      Object.values(next.findings).some((record) => !record.realm)
    )
      delete environment.realms;
    else environment.realms = merged;
  }
  Object.assign(next, meta, { schema: 1 });

  const findings = current.map((finding) => {
    const candidate = baseline?.findings?.[finding.id];
    // A finding id is derived from the realm, so a record under the id of a
    // finding belongs to that finding's realm, tagged or not; a record that
    // is tagged with another realm is not the same finding.
    const previous =
      candidate &&
      (!candidate.realm ||
        canonicalSecurityRealm(candidate.realm) ===
          canonicalSecurityRealm(finding.realm))
        ? candidate
        : undefined;
    let status: SecurityComparisonStatus;
    if (!previous) status = 'new';
    else if (previous.fingerprint !== finding.fingerprint) status = 'reopened';
    else if (
      ['acknowledged', 'accepted-risk', 'false-positive'].includes(
        previous.status
      )
    ) {
      const expiry = previous.acknowledgement?.expires;
      status = expiry && expiry < date ? 'reopened' : 'acknowledged';
    } else if (previous.status === 'mitigated') status = 'reopened';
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
        realm: finding.realm,
        check: finding.check,
        subject: structuredClone(finding.subject),
        risk: finding.risk,
        fingerprint: finding.fingerprint,
        lastSeen: date,
      };
      if (status === 'reopened') {
        updated.status = 'open';
        delete updated.acknowledgement;
      }
      next.findings[finding.id] = updated;
    }
    return result;
  });

  const evaluated = evaluatedChecks ? new Set(evaluatedChecks) : null;
  const resolved = Object.entries(baseline?.findings ?? {})
    .filter(
      ([id, record]) =>
        !currentIds.has(id) &&
        (!evaluated || evaluated.has(record.check)) &&
        (narrowed === undefined || realmOfRecord(record, baseline) === narrowed)
    )
    .map(([id, record]) => ({ id, ...structuredClone(record) }));
  summary.resolved = resolved.length;
  if (prune) for (const { id } of resolved) delete next.findings[id];
  next.findings = sortedFindings(next.findings);
  // The timestamp says when the content changed, so that two scans of an
  // unchanged tenant write the same baseline file.
  const previousStamp = baseline?.generatedAt;
  if (
    baseline &&
    typeof previousStamp === 'string' &&
    stable({ ...next, generatedAt: undefined }) ===
      stable({ ...baseline, generatedAt: undefined })
  )
    next.generatedAt = previousStamp;
  else next.generatedAt = now.toISOString();
  return { findings, resolved, summary, nextBaseline: next };
}

export interface AcceptSecurityBaselineOptions {
  id?: string;
  check?: string;
  /**
   * The realm whose findings are accepted. Required with `check` when the
   * baseline holds more than one realm; the realm is read in its canonical
   * form (see `canonicalSecurityRealm`).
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
 * in one realm only: `realm` is required when the baseline holds more than one
 * realm.
 */
export function acceptSecurityBaseline(
  original: SecurityBaseline,
  {
    id,
    check,
    realm,
    reason,
    owner,
    expires,
    now = new Date(),
  }: AcceptSecurityBaselineOptions
): SecurityBaseline {
  validateSecurityBaseline(original);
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
  const baseline = structuredClone(original);
  const records = Object.entries(baseline.findings ?? {});
  const wanted =
    realm === undefined ? undefined : canonicalSecurityRealm(realm);
  if (check && wanted === undefined) {
    const realms = new Set(
      records.map(([, record]) => realmOfRecord(record, original) ?? '')
    );
    if (realms.size > 1)
      throw new FrodoError(
        `The baseline holds findings of more than one realm; name the realm to accept check ${check} in`
      );
  }
  let accepted = 0;
  for (const [findingId, finding] of records) {
    if ((id && findingId !== id) || (check && finding.check !== check))
      continue;
    if (wanted !== undefined && realmOfRecord(finding, original) !== wanted)
      continue;
    finding.status = 'acknowledged';
    finding.acknowledgement = {
      reason,
      owner,
      created,
      expires: expiry,
      fingerprint: finding.fingerprint,
    };
    accepted++;
  }
  if (!accepted)
    throw new FrodoError(
      id
        ? `Unknown finding id${wanted ? ` in realm ${wanted}` : ''}: ${id}`
        : `No findings for check${wanted ? ` in realm ${wanted}` : ''}: ${check}`
    );
  baseline.findings = sortedFindings(baseline.findings);
  return baseline;
}
