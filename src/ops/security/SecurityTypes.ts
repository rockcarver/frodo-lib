export type SecurityDeployment = 'cloud' | 'forgeops' | 'classic';
export type SecurityOrigin = 'frodo' | 'custom';
export type SecurityRisk =
  'critical' | 'high' | 'medium' | 'low' | 'review' | 'info';
export type SecurityMitigationStrategy = 'automatic' | 'guarded' | 'manual';
export type SecurityPreconditionKind = 'confirm' | 'references' | 'traffic';
export type SecuritySourceName =
  | 'authn-settings'
  | 'session-service'
  | 'oauth2-provider'
  | 'oauth2-clients'
  | 'password-policy'
  | 'journeys';
export type SecurityEvaluateType = 'property' | 'each' | 'lacks' | 'select';
export type SecurityPredicateOperator =
  | 'eq'
  | 'ne'
  | 'gt'
  | 'lt'
  | 'in'
  | 'absent'
  | 'present'
  | 'containsAny'
  | 'anyMatches';
export type SecurityScriptOperation =
  | 'set'
  | 'remove-values'
  | 'add-element'
  | 'set-in-element'
  | 'foreach'
  | 'assert';

export interface SecurityVersions {
  lib: string;
  cli?: string;
}

export interface SecurityRequirement {
  lib?: string;
  cli?: string;
}

export interface SecurityPredicate {
  path?: string;
  op?: SecurityPredicateOperator;
  value?: unknown;
  all?: SecurityPredicate[];
  any?: SecurityPredicate[];
  not?: SecurityPredicate;
}

export interface SecurityEvaluation extends SecurityPredicate {
  type: SecurityEvaluateType;
  from?: string;
  where?: SecurityPredicate;
  then?: SecurityPredicate;
}

export interface SecuritySubject {
  type: string;
  id: string;
}

export interface SecurityEvidenceList {
  name: string;
  list: string;
  path: string;
}

export interface SecurityEvidenceMatching {
  name: string;
  path: string;
  matching: string;
}

export type SecurityEvidence =
  string | SecurityEvidenceList | SecurityEvidenceMatching;

export interface SecurityParameter {
  type: 'number' | 'string' | 'boolean';
  default?: unknown;
  min?: number;
  max?: number;
  enum?: unknown[];
}

export interface SecurityScriptStep {
  op: SecurityScriptOperation;
  path?: string;
  from?: string;
  to?: unknown;
  value?: unknown;
  values?: unknown;
  matching?: string;
  in?: string;
  as?: string;
  where?: SecurityPredicate;
  when?: SecurityPredicate;
  do?: SecurityScriptStep[];
  that?: SecurityPredicate;
}

export interface SecurityPrecondition {
  kind: SecurityPreconditionKind;
  message: string;
}

export interface SecurityManualMitigation {
  console?: string;
  rest?: string;
  docs?: string[];
}

export interface SecurityMitigation {
  strategy: SecurityMitigationStrategy;
  summary: string;
  requires?: SecurityRequirement;
  params?: Record<string, SecurityParameter>;
  script?: SecurityScriptStep[];
  preconditions?: SecurityPrecondition[];
  reversible: boolean;
  manual?: SecurityManualMitigation;
  degraded?: {
    was: SecurityMitigationStrategy;
    customAutomaticDisabled?: boolean;
    need?: string;
    have?: string;
  };
}

export interface SecurityCheckTest {
  name: string;
  data: unknown;
  expect: 'finding' | 'none';
  expectTo?: unknown;
  params?: Record<string, unknown>;
}

export interface SecurityDocumentation {
  /** Original catalogue key, retained even when no URL is registered. */
  reference: string;
  title?: string;
  url?: string;
}

export interface SecurityCheck {
  /** Human title and URL for a guide key; unresolved references have only the key. */
  documentation?: SecurityDocumentation[];
  id: string;
  family: string;
  /** Human-readable family name followed by its stable code. */
  familyLabel?: string;
  title: string;
  /** Human-readable check name, independent of a finding's subject. */
  name?: string;
  risk: SecurityRisk;
  /** Why the observed configuration matters and what its impact can be. */
  explanation?: string;
  /** Considerations supporting the catalogue's default risk classification. */
  riskRationale?: string;
  requires: SecurityRequirement;
  applies: { deployments: SecurityDeployment[] };
  guide?: string[];
  claims?: string[];
  basis?: string;
  read: SecuritySourceName;
  evaluate: SecurityEvaluation;
  subject: SecuritySubject;
  evidence: SecurityEvidence[];
  mitigation: SecurityMitigation;
  tests?: SecurityCheckTest[];
  origin?: SecurityOrigin;
  /** Set by the loader: the name of the customer layer that changed this check's risk. */
  riskOverriddenBy?: string;
}

export interface SecurityCatalogueDocument {
  schema: number;
  catalogue: string;
  namespace?: string;
  allowAutomatic?: boolean;
  checks: SecurityCheck[];
  disable?: string[];
  override?: Record<string, { risk?: SecurityRisk }>;
}

export type SecurityCatalogueInput = SecurityCatalogueDocument | SecurityCheck;

export interface SecurityCatalogueLayer {
  name: string;
  origin: SecurityOrigin;
  checks: number;
  declared: number;
  sha256: string;
}

export interface SecurityNotLoaded {
  id: string;
  scope: 'check' | 'mitigation';
  layer: string;
  reason: string;
  need?: string;
  have?: string;
}

export interface SecurityResolvedWrite {
  op: SecurityScriptOperation;
  path?: string;
  list?: string;
  index?: number;
  element?: string | null;
  from?: unknown;
  to?: unknown;
  that?: SecurityPredicate;
  writes: boolean;
}

/**
 * What a mitigation would do, as a flat list of writes. The values inside a
 * step are bounded like evidence (text, items, depth, user info of URLs). The
 * number of steps is not: a plan has one step per item of a `foreach`, so it is
 * as long as the list it comes from, while an evidence list stops at 1000
 * items. A plan is never cut, because a cut plan would describe a change that
 * is not the one to make.
 *
 * The plan is a report, not an instruction to a writer: its values are cut,
 * masked, and an object that a template would copy is replaced. A writer of a
 * later release must resolve every value from the live data again and must not
 * read the printed `to`.
 */
export interface SecurityMitigationPlan {
  strategy: SecurityMitigationStrategy;
  summary: string;
  params: Record<string, unknown>;
  steps: SecurityResolvedWrite[];
  preconditions?: SecurityPrecondition[];
  reversible: boolean;
  manual?: SecurityManualMitigation;
  degraded?: SecurityMitigation['degraded'];
  warning?: string;
}

export interface SecurityFinding {
  id: string;
  realm: string;
  check: string;
  /** Human-readable family name followed by its stable code. */
  familyLabel?: string;
  /**
   * What the finding is about. The `id` is cut to about 4096 characters
   * (masking can add a few characters per address) and the user info of any
   * URL in it is masked, like an evidence value, so that an id of any size
   * gives a report of a bounded size. The `id` of the finding itself
   * is derived from the whole subject id, so it is the same for an id that is
   * cut, and tells apart two ids that differ only beyond the cut.
   */
  subject: SecuritySubject;
  risk: SecurityRisk;
  /** The title, with `{element._id}` cut and masked in the same way. */
  title: string;
  /** Name of the customer layer that changed this check's risk; absent when the risk is the catalogue's own. */
  riskOverriddenBy?: string;
  /** Human-readable check name and catalogued security rationale, when supplied. */
  name?: string;
  explanation?: string;
  riskRationale?: string;
  evidence: Record<string, unknown>;
  fingerprint: string;
  origin: SecurityOrigin;
  guide?: string[];
  documentation?: SecurityDocumentation[];
  mitigation: SecurityMitigationPlan;
}

export interface SecurityCapabilities {
  schema: number;
  baseline: string;
  baselineNote?: string;
  sources: Record<string, string>;
  evaluate: Record<string, string>;
  predicates: Record<string, string>;
  script: Record<string, string>;
}

export type SecurityCapabilityKind =
  'sources' | 'evaluate' | 'predicates' | 'script';

export interface SecurityCapability {
  kind: SecurityCapabilityKind;
  name: string;
}

/** A check that a customer layer switched off. */
export interface SecurityDisabledCheck {
  id: string;
  /** Name of the customer layer that disabled it. */
  layer: string;
}

/** A check whose risk a customer layer changed. */
export interface SecurityOverriddenCheck {
  id: string;
  /** Name of the customer layer that changed the risk. */
  layer: string;
  oldRisk: SecurityRisk;
  newRisk: SecurityRisk;
}

/** A check that could not run because its source is not offered by this deployment. */
export interface SecurityNotApplicableCheck {
  check: string;
  source: SecuritySourceName;
  reason: string;
}

/** A source that is not offered by this deployment, with the checks that need it. */
export interface SecuritySourceNotApplicable {
  source: SecuritySourceName;
  reason: string;
  checks: string[];
}

export interface SecurityLoadedCatalogue {
  checks: SecurityCheck[];
  layers: SecurityCatalogueLayer[];
  notLoaded: SecurityNotLoaded[];
  problems: string[];
  /** Checks switched off by a customer layer. */
  disabled: SecurityDisabledCheck[];
  /** Checks whose risk a customer layer changed. */
  overridden: SecurityOverriddenCheck[];
}

export interface SecuritySourceFailure {
  source: SecuritySourceName;
  /** The check that could not be evaluated on what the source answered; absent when the whole source could not be read. */
  check?: string;
  error: string;
  /**
   * Opaque cookie returned by the last successfully read page. It is present
   * only for resumable paged sources and can be passed to that source's
   * `pageCookie` argument; it is absent for ordinary Promise/raw sources.
   */
  lastGoodCookie?: string;
}

export interface SecurityCoverage {
  checksRun: number;
  checksNotLoaded: number;
  checksSkipped: number;
  sourcesUnreadable: SecuritySourceFailure[];
  advisoryOnly: number;
  /** Number of checks a customer layer switched off. */
  checksDisabled: number;
  /** Number of checks whose risk a customer layer changed. */
  checksOverridden: number;
  /** Number of checks that could not run because their source is not offered by this deployment. */
  checksNotApplicable: number;
  /** Sources this deployment does not offer, with their checks; these do not make the scan incomplete. */
  sourcesNotApplicable: SecuritySourceNotApplicable[];
}

export interface SecurityScanResult {
  findings: SecurityFinding[];
  coverage: SecurityCoverage;
  layers: SecurityCatalogueLayer[];
  notLoaded: SecurityNotLoaded[];
  problems: string[];
}

export type SecurityBaselineStatus =
  'open' | 'acknowledged' | 'accepted-risk' | 'mitigated' | 'false-positive';

export interface SecurityAcknowledgement {
  reason: string;
  owner: string;
  created: string;
  expires: string;
  fingerprint: string;
}

export interface SecurityBaselineFinding {
  /** Realm owning the finding; absent only in pre-realm baseline data. */
  realm?: string;
  check: string;
  subject: SecuritySubject;
  risk: SecurityRisk;
  fingerprint: string;
  status: SecurityBaselineStatus;
  firstSeen: string;
  lastSeen: string;
  acknowledgement?: SecurityAcknowledgement;
}

export interface SecurityBaseline {
  schema: 1;
  findings: Record<string, SecurityBaselineFinding>;
  [key: string]: unknown;
}

export type SecurityComparisonStatus =
  'new' | 'known' | 'acknowledged' | 'reopened' | 'resolved';

export interface SecurityComparedFinding extends SecurityFinding {
  status: SecurityComparisonStatus;
  fails: boolean;
}

export interface SecurityBaselineComparison {
  findings: SecurityComparedFinding[];
  resolved: (SecurityBaselineFinding & { id: string })[];
  summary: Record<SecurityComparisonStatus, number>;
}

export type SecuritySourceReader = (
  name: SecuritySourceName
) => unknown | Promise<unknown>;

export interface SecurityScanReport {
  schema: 1;
  tool: { lib: string; cli?: string };
  environment: {
    host?: string;
    deployment: SecurityDeployment;
    realms: string[];
  };
  catalogue: {
    version: string;
    source: 'bundled+custom' | 'bundled';
    layers: SecurityCatalogueLayer[];
    notLoaded: SecurityNotLoaded[];
    problems: string[];
    disabled: SecurityDisabledCheck[];
    overridden: SecurityOverriddenCheck[];
  };
  coverage: SecurityCoverage;
  /** Checks that could not run because their source is not offered by this deployment. */
  notApplicable: SecurityNotApplicableCheck[];
  summary: {
    total: number;
    byRisk: Partial<Record<SecurityRisk, number>>;
    byStatus: Record<SecurityComparisonStatus, number>;
  };
  findings: SecurityComparedFinding[];
  failOn: SecurityRisk;
  exitCode: 0 | 1 | 2;
  deploymentValidated: boolean;
  nextBaseline: SecurityBaseline;
}

export interface SecurityCheckTestResult {
  check: string;
  name: string;
  ok: boolean;
  detail?: string;
}

export interface SecurityChecksValidationResult {
  problems: string[];
  notLoaded: SecurityNotLoaded[];
  testResults: SecurityCheckTestResult[];
  layers: SecurityCatalogueLayer[];
  disabled: SecurityDisabledCheck[];
  overridden: SecurityOverriddenCheck[];
  ok: boolean;
}

export interface SecurityCatalogueStatus {
  version: string;
  layers: SecurityCatalogueLayer[];
  versions?: SecurityVersions;
  notLoaded: SecurityNotLoaded[];
  disabled: SecurityDisabledCheck[];
  overridden: SecurityOverriddenCheck[];
}
