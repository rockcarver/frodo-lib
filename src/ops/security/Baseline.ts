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

/** Return whether a risk is at or above a configured failure threshold. */
export function securityRiskAtLeast(
  risk: SecurityRisk,
  threshold: SecurityRisk
): boolean {
  return RISKS.indexOf(risk) <= RISKS.indexOf(threshold);
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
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
  const date = isoDay(now);
  const currentIds = new Set(current.map((finding) => finding.id));
  const summary = Object.fromEntries(
    STATUSES.map((status) => [status, 0])
  ) as Record<SecurityComparisonStatus, number>;
  const next = baseline
    ? structuredClone(baseline)
    : ({ schema: 1 } as SecurityBaseline);
  Object.assign(next, structuredClone(metadata), { schema: 1 });
  next.generatedAt = now.toISOString();
  next.findings = baseline ? structuredClone(baseline.findings ?? {}) : {};

  const realmOf = (finding: SecurityBaselineFinding): string | undefined => {
    if (finding.realm) return finding.realm;
    const environment = baseline?.environment as
      { realms?: unknown } | undefined;
    const realms = environment?.realms;
    return Array.isArray(realms) &&
      realms.length === 1 &&
      typeof realms[0] === 'string'
      ? realms[0]
      : undefined;
  };

  const findings = current.map((finding) => {
    const candidate = baseline?.findings?.[finding.id];
    const previous =
      candidate && (!realm || realmOf(candidate) === realm)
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
      ([id, finding]) =>
        !currentIds.has(id) &&
        (!evaluated || evaluated.has(finding.check)) &&
        (!realm || realmOf(finding) === realm)
    )
    .map(([id, finding]) => ({ id, ...structuredClone(finding) }));
  summary.resolved = resolved.length;
  if (prune) for (const { id } of resolved) delete next.findings[id];
  next.findings = sortedFindings(next.findings);
  return { findings, resolved, summary, nextBaseline: next };
}

export interface AcceptSecurityBaselineOptions {
  id?: string;
  check?: string;
  reason: string;
  owner: string;
  expires?: string;
  now?: Date;
}

/**
 * Acknowledge one finding or a whole check in a baseline. Owner and reason are
 * mandatory; acknowledgements expire after 90 days unless explicitly dated.
 */
export function acceptSecurityBaseline(
  original: SecurityBaseline,
  {
    id,
    check,
    reason,
    owner,
    expires,
    now = new Date(),
  }: AcceptSecurityBaselineOptions
): SecurityBaseline {
  if (Boolean(id) === Boolean(check))
    throw new Error('Specify exactly one finding id or check id');
  if (!reason.trim()) throw new Error('An acknowledgement reason is required');
  if (!owner.trim()) throw new Error('An acknowledgement owner is required');
  const created = isoDay(now);
  const expiryDate = expires
    ? new Date(`${expires}T00:00:00.000Z`)
    : new Date(now);
  if (!expires) expiryDate.setUTCDate(expiryDate.getUTCDate() + 90);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(expires ?? created) ||
    Number.isNaN(expiryDate.getTime()) ||
    isoDay(expiryDate) !== (expires ?? isoDay(expiryDate))
  )
    throw new Error(`Invalid acknowledgement expiry: ${expires}`);
  const expiry = expires ?? isoDay(expiryDate);
  const baseline = structuredClone(original);
  let accepted = 0;
  for (const [findingId, finding] of Object.entries(baseline.findings ?? {})) {
    if ((id && findingId !== id) || (check && finding.check !== check))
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
      id ? `Unknown finding id: ${id}` : `No findings for check: ${check}`
    );
  baseline.findings = sortedFindings(baseline.findings);
  return baseline;
}
