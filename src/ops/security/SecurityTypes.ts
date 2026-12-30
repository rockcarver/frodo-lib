export type SecurityDeployment = 'cloud' | 'forgeops' | 'classic';
export type SecurityOrigin = 'frodo' | 'custom';
export type SecurityRisk =
  'critical' | 'high' | 'medium' | 'low' | 'review' | 'info';
/**
 * How a mitigation is carried out: `assisted` is a mitigation whose change the
 * library can make for the person who approves it, and `manual` is one that the
 * person makes by hand. In a check file, `assisted` says that the level has a
 * script and no more: what the library answers (a loaded catalogue, a finding,
 * a plan) says `assisted` only when the change is on the list of writes that
 * the library may make, on the type of the deployment when it is known, and
 * `manual` otherwise, with the script and the manual route still there.
 *
 * @experimental
 */
export type SecurityMitigationStrategy = 'assisted' | 'manual';
export type SecurityPreconditionKind = 'confirm' | 'references' | 'traffic';
export type SecuritySourceName =
  | 'authn-settings'
  | 'session-service'
  | 'oauth2-provider'
  | 'oauth2-clients'
  | 'password-policy'
  | 'journeys'
  | 'idm-access'
  | 'env-certificates'
  | 'oauth2-jwks'
  | 'saml-entities'
  | 'secret-mappings'
  | 'secret-mapping-targets';
/**
 * The part of the platform that a finding is about: `am` (Access Management),
 * `idm` (Identity Management) or `cloud` (Cloud Environment). A check belongs
 * to the component of the source it reads; the component is part of the id of
 * every finding. Only `am` has realms.
 *
 * @experimental
 */
export type SecurityComponent = 'am' | 'idm' | 'cloud';
/**
 * The name of the dates that a check follows: what the cryptography of the check
 * protects. The profile in force holds the dated steps of each name.
 *
 * @experimental
 */
export type SecurityScheduleName = 'transport' | 'signatures' | 'encryption';
/**
 * One step of a schedule of a profile: the risk that applies from a day on. The
 * first step of a schedule has no day: it applies from the start.
 *
 * @experimental
 */
export interface SecurityScheduleStep {
  /** The first day (UTC, `YYYY-MM-DD`) that the risk applies; absent on the first step. */
  from?: string;
  risk: SecurityRisk;
}
/**
 * A risk that rises on a day.
 *
 * @experimental
 */
export interface SecurityRiskStep {
  /** The day (UTC, `YYYY-MM-DD`). */
  on: string;
  risk: SecurityRisk;
}
/**
 * What the dates of a check mean on the evaluation day, as the loader works them
 * out from the profile in force.
 *
 * @experimental
 */
export interface SecurityRiskDates {
  /** The day since which the risk of the check is what it is; absent when no dated step raised it. */
  since?: string;
  /** Each later day on which the risk rises, and what it rises to. */
  rises: SecurityRiskStep[];
}
/**
 * The dates of one finding.
 *
 * @experimental
 */
export interface SecurityFindingSchedule {
  name: SecurityScheduleName;
  /** The day since which the risk is what it is; absent when no dated step raised it. */
  since?: string;
  /** The next day on which the risk rises; absent when it rises no more. */
  next?: SecurityRiskStep;
}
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

/**
 * One way to mitigate a check, without its level: what an entry of the
 * mitigation of a check says besides the level it is for. A check lists its
 * mitigations as {@link SecurityMitigationEntry} entries, one for each level.
 */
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
    need?: string;
    have?: string;
  };
}

/**
 * One level of the mitigation of a check: a mitigation that says which level it
 * is. A check lists one to five of them, from the lowest level, each with its
 * own level and its own write.
 *
 * @experimental
 */
export interface SecurityMitigationEntry extends SecurityMitigation {
  /** The level of this entry, a whole number from 1 to 5. The levels of a check rise from entry to entry, and no two are the same. */
  level: number;
  /** True on the entry that is the hard stop of the check, at most one. It need not be the highest level. */
  hardStop?: boolean;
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
  /** The dates that the check follows, if it follows any: the profile in force can raise its risk on a day, never lower it. */
  schedule?: SecurityScheduleName;
  /** Set by the loader: what the dates of the check mean on the evaluation day. Absent for a check without dates and for one whose risk a profile or a layer fixed. */
  riskDates?: SecurityRiskDates;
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
  /** Set by the loader: the component of the source the check reads. A check never states it; the engine takes it from the source, whatever this member says. */
  component?: SecurityComponent;
  evaluate: SecurityEvaluation;
  subject: SecuritySubject;
  evidence: SecurityEvidence[];
  /**
   * What can be done about a finding of the check: a list of one to five
   * entries, one for each level, from the lowest. A check file that holds a
   * single object instead of a list, as every check file did before levels, is
   * refused with the one problem "mitigation must be a list": the check is not
   * loaded when a scan runs and is a problem of the layer when a catalogue is
   * validated. Every bundled check is a list.
   */
  mitigation: SecurityMitigationEntry[];
  tests?: SecurityCheckTest[];
  origin?: SecurityOrigin;
  /** Set by the loader: the name of the customer layer that changed this check's risk. */
  riskOverriddenBy?: string;
}

/**
 * The checks that a profile runs. A check runs when it is of a family of
 * `families` and named by `checks` (each when it is given) and named neither by
 * id nor by family in `exclude`.
 *
 * @experimental
 */
export interface SecurityProfileSelection {
  families?: string[];
  checks?: string[];
  /** Check ids and family codes. */
  exclude?: string[];
}

/**
 * A security profile: which checks run, their risk, policy values and the dates.
 * One profile is always in force: `nist` when none is named. A profile of a
 * customer has an id with a dot, extends one bundled profile (`nist` when it
 * names none) and changes it. It is checked strictly, and one that cannot be
 * used refuses the run.
 *
 * @experimental
 */
export interface SecurityProfile {
  kind: 'profile';
  schema: 1;
  /** The id of the profile; an id of a customer holds a dot and is not a bundled id. */
  profile: string;
  title: string;
  /** What the dates of the profile rest on. */
  basis?: string;
  /** The bundled profile that this one changes. */
  extends?: string;
  requires: SecurityRequirement;
  /** The steps of a schedule, replacing those of the extended profile name by name. */
  schedules?: Partial<Record<SecurityScheduleName, SecurityScheduleStep[]>>;
  /** A fixed risk for a check, which ends its dates. */
  risk?: Record<string, SecurityRisk>;
  select?: SecurityProfileSelection;
  /** Policy values, merged over the defaults and under the policy of the call; a list replaces. */
  policy?: Record<string, unknown>;
}

/**
 * A profile of a call: the id of a bundled profile, or a profile document.
 *
 * @experimental
 */
export type SecurityProfileInput = string | SecurityProfile;

/**
 * A check whose risk is lower under the profile in force than under `nist`, with
 * the first day on which it is.
 *
 * @experimental
 */
export interface SecurityLoweredCheck {
  check: string;
  /** The first day, from the evaluation day on, on which it is lower. */
  on: string;
  risk: SecurityRisk;
  /** The risk that `nist` gives the check on that day. */
  nist: SecurityRisk;
}

/**
 * The profile that a run used.
 *
 * @experimental
 */
export interface SecurityProfileInForce {
  id: string;
  origin: SecurityOrigin;
  /** A digest of what the profile changes: its schedules, fixed risks, selection and policy. */
  sha256: string;
  title: string;
  basis?: string;
  /** The checks whose risk is lower than under `nist`, now or on a later day. */
  lowered: SecurityLoweredCheck[];
  /** The ids of the checks that the profile does not run. */
  notRun: string[];
}

/**
 * How many findings of a run rise to a risk on a day.
 *
 * @experimental
 */
export interface SecurityUpcomingStep extends SecurityRiskStep {
  findings: number;
}

/**
 * The entries of a list of the default policy that the policy of a run does not
 * hold.
 *
 * @experimental
 */
export interface SecurityPolicyChange {
  /** The path of the list, such as `crypto.jws.quantumVulnerable`. */
  path: string;
  removed: string[];
}

export interface SecurityCatalogueDocument {
  schema: number;
  catalogue: string;
  namespace?: string;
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

/**
 * One step of a resolved mitigation. In a finding's plan the values `from` and
 * `to` are bounded and masked for a report. In the `writes` of a
 * {@link SecurityWritePlan} they are exactly what would be written and what it
 * replaces: whole and unmasked.
 */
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
 * One level that a finding has a plan for, as a {@link SecurityWritePlan} lists
 * them: what the person can choose from, and none of the values.
 *
 * @experimental
 */
export interface SecurityMitigationLevel {
  /** The level, a whole number from 1 to 5. */
  level: number;
  /** True only on the level that is the hard stop of the check. */
  hardStop?: boolean;
  strategy: SecurityMitigationStrategy;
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
 * read the printed `to`: the library does that for it, see
 * {@link SecurityWritePlan}.
 *
 * A finding lists its plans in `mitigation`, one for each level that applies to
 * it, in the order of the levels. Every plan says which level it is for.
 */
export interface SecurityMitigationPlan {
  /** The level of this plan, a whole number from 1. The plans of a finding have each their own level, and are listed from the lowest. */
  level: number;
  /** True only on the plan that is the hard stop of the check; absent on every other plan. */
  hardStop?: boolean;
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

/**
 * How far the mitigation of one finding can go on the data that is there now.
 *
 * - `ready`: the finding is still there as it was, its mitigation is a script,
 *   and applying the resolved writes to a copy of the live data makes the
 *   finding go away and keeps every assertion true.
 * - `manual`: the finding is still there as it was and its mitigation is done
 *   by hand (the check says so, or a script was not allowed to run); there are
 *   no writes.
 * - `changed`: the finding is there, but what it shows is not what the caller
 *   saw (its fingerprint differs); there are no writes.
 * - `gone`: the finding is not there any more; there are no writes.
 * - `unreadable`: the source of the check could not be read, or its answer
 *   could not be evaluated, or, for a change to a journey, what names the
 *   journey could not be read in full; there are no writes.
 * - `refused`: the library will not plan writes, and says why in `reason`: the
 *   check is not loaded, a parameter is not valid, the deployment does not
 *   offer the source or the check, the id of the finding does not belong to its
 *   check or matches more than one finding of it now, the mitigation resolves
 *   to no write, the writes do not make the finding go away, an assertion of
 *   the mitigation does not hold on the copy, the copy cannot be evaluated with
 *   the writes applied, or, for a change to a journey, something that names the
 *   journey forbids it (the default or administrator journey of the realm is not
 *   disabled or made a journey without a session, and a journey that something
 *   other than a journey needs is not made an inner journey only).
 *
 * @experimental
 */
export type SecurityWritePlanStatus =
  'ready' | 'manual' | 'changed' | 'gone' | 'unreadable' | 'refused';

/**
 * The writes that mitigate one finding, resolved from the data that is there
 * now, and proven on a copy of it. Nothing has been written to anywhere.
 *
 * Only the `id`, the check, the realm and the fingerprint of the finding that a
 * caller passes in are used: everything else here comes from a fresh read.
 *
 * `writes` holds raw configuration values (the whole value that would be
 * written and the whole value it replaces, unmasked), which can include
 * secrets that the report limits keep out of a finding. Never print, log,
 * store or send `writes`; show `report` instead, which is cut and masked like
 * a finding's plan. `writes` is empty unless the status is `ready`.
 *
 * @experimental
 */
export interface SecurityWritePlan {
  /** The id of the finding that was asked for. */
  findingId: string;
  status: SecurityWritePlanStatus;
  /** The source the check reads; absent when the check is not loaded. */
  source?: SecuritySourceName;
  /** What the finding is about, from the fresh read; present when the finding was found. */
  subject?: SecuritySubject;
  /** The fingerprint of the finding on the fresh read; present when the finding was found. */
  fingerprint?: string;
  /** The raw writes in the order they would be made, assertions included (`writes: false`). Never print, log, store or send them. */
  writes: SecurityResolvedWrite[];
  /** The level that the plan is for: the level that was asked for, or the level of the hard stop when that was asked for. Absent when the hard stop was asked for and the finding has none, and when the plan stopped before there was a level to speak of. The default is level 1, and never another. */
  level?: number;
  /** The levels that the finding has a plan for on the fresh read, from the lowest, with no value in them: what a caller can ask for when the level it asked for is not there. Present once the finding was found again. */
  levels?: SecurityMitigationLevel[];
  /** The printable plan of the finding on the fresh read (the plan of the level that was asked for), cut and masked like the plans of a finding; present when the status is `ready`, `manual`, or `refused` after a plan was resolved, and `unreadable` when what names a journey could not be read. Its confirmations include what the library adds: what names a journey, and the sentence for a deployment that does not report whether it accepts direct changes. */
  report?: SecurityMitigationPlan;
  /** What the simulation of the writes on a copy of the live data answered; present when the writes were simulated. */
  simulation?: {
    /** Whether the finding is gone from the copy, every assertion holds, and the changed copy could still be evaluated. */
    clears: boolean;
    /** How many findings of the check are left on the copy. */
    remaining: number;
    assertsOk: boolean;
  };
  /** Why the status is `refused`, `unreadable`, `gone` or `changed`. */
  reason?: string;
  /**
   * A digest of what a person is asked to approve: the raw `writes`, the
   * `confirm` messages of the `report` and, for a change to a journey,
   * everything that names the journey (also what the messages do not list), as
   * they are now. Present only when the status is `ready`. It is lower case
   * hexadecimal text (SHA-256) and holds none of the values it covers. A caller
   * that approves the plan passes it back in a {@link SecurityWriteApproval}; a
   * plan whose writes, `confirm` messages or names differ has another digest,
   * and the approval no longer matches.
   */
  writesDigest?: string;
}

/**
 * What a caller approved for one finding: the digest of the plan that it was
 * shown. An approval is for one finding and for exactly what its plan said at
 * the time, and nothing else. It is the input of the method that applies a
 * mitigation.
 *
 * @experimental
 */
export interface SecurityWriteApproval {
  /** The id of the finding that is approved. */
  findingId: string;
  /** The `writesDigest` of the plan that was shown. */
  writesDigest: string;
}

/**
 * What became of one finding (when its mitigation was applied) or one journal
 * entry (when it was reverted).
 *
 * - `applied`: the change was written, read back as expected, and the finding
 *   is gone on the read-back.
 * - `reverted`: the revert was written and read back as expected.
 * - `refused`: nothing was written; the `reason` names the cause (the
 *   environment, the list of writes the library may make, the approval, a
 *   precondition, a customer layer).
 * - `changed`: nothing was written; the finding (apply) or the property
 *   (revert) is not what was seen or journaled.
 * - `gone` and `manual`: as in {@link SecurityWritePlanStatus}; nothing was
 *   written.
 * - `unreadable`: nothing was written because the source could not be read, as
 *   in {@link SecurityWritePlanStatus}; or a request was sent and the object
 *   could not be read back afterwards, so that what the write did is not
 *   known: the entry stays `pending`, and the run stops.
 * - `failed`: the platform refused the write, or the request failed, and the
 *   read-back shows no change.
 * - `unexpected`: the read-back differs from what was expected in any path,
 *   the planned one included; `differences` lists the paths, and the run
 *   stops.
 * - `skipped`: not tried, because an earlier finding of the run stopped it (an
 *   `unexpected` read-back, or a read-back that could not be made).
 *
 * They are the words of the results of the methods that apply and revert a
 * mitigation.
 *
 * @experimental
 */
export type SecurityWriteResultStatus =
  | 'applied'
  | 'reverted'
  | 'refused'
  | 'changed'
  | 'gone'
  | 'unreadable'
  | 'manual'
  | 'failed'
  | 'unexpected'
  | 'skipped';

/**
 * One security finding of a scan.
 *
 * @experimental
 */
export interface SecurityFinding {
  /** Part of the platform the finding is about, from the source of its check. The id of the finding is derived from it. */
  component: SecurityComponent;
  /** The handle of the finding, `SEC-<family>-<8 hex>`: a label that a person can quote, made from the whole subject id. A baseline never reads it to decide whether a record is about the finding, and a later version may make it in another way. */
  id: string;
  /** The realm of the finding: only a finding of the component `am` has one (a finding about the whole of Access Management has none). A finding of another component belongs to no realm, and no realm stands for it. */
  realm?: string;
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
  /** The dates of the finding, when the risk of its check follows a schedule. */
  schedule?: SecurityFindingSchedule;
  /** The title, with `{element._id}` cut and masked in the same way. */
  title: string;
  /** Name of the customer layer that changed this check's risk; absent when the risk is the catalogue's own. */
  riskOverriddenBy?: string;
  /** Human-readable check name and catalogued security rationale, when supplied. */
  name?: string;
  explanation?: string;
  riskRationale?: string;
  /** What the check shows of what it found. A finding of a journey with more than one way as serious as its `path` also has `otherPaths`, up to four further ways shaped like `path`, `morePaths`, how many more were found, and `morePathsIsMinimum` (true) when there may be still more; they are no part of the `fingerprint`. */
  evidence: Record<string, unknown>;
  fingerprint: string;
  origin: SecurityOrigin;
  guide?: string[];
  documentation?: SecurityDocumentation[];
  /** What can be done about the finding, as a list of plans in the order of their levels: one for each level that applies to the finding, and always at least one. Three journey checks of the library have up to three levels, every other check of the library has one, and a check of a customer layer may have up to five. */
  mitigation: SecurityMitigationPlan[];
}

export interface SecurityCapabilities {
  schema: number;
  features: Record<string, string>;
  baseline: string;
  baselineNote?: string;
  sources: Record<string, string>;
  evaluate: Record<string, string>;
  predicates: Record<string, string>;
  script: Record<string, string>;
}

export type SecurityCapabilityKind =
  'sources' | 'evaluate' | 'predicates' | 'script' | 'features';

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
  /** The schedule whose dates the override ended, for a check that had dates. */
  endsSchedule?: SecurityScheduleName;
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
  /** The day that the dated risks of the checks are read at. */
  evaluatedOn: string;
  /** The profile in force. */
  profile: SecurityProfileInForce;
  /** The bundled profiles. */
  profiles: SecurityProfile[];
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
  /**
   * The secret mappings of the realm whose label the library cannot judge (the
   * key that it takes is not known from the label), which no check reported.
   * Present when the scan read the secret mappings of the realm itself.
   */
  secretLabelsUnknown?: number;
}

export interface SecurityScanResult {
  findings: SecurityFinding[];
  coverage: SecurityCoverage;
  layers: SecurityCatalogueLayer[];
  notLoaded: SecurityNotLoaded[];
  problems: string[];
}

/**
 * What a check read about one subject, as digests only: what a comparison with a
 * baseline needs to tell whether anything changed, and nothing of the
 * configuration itself. It names its check and subject as a finding does, also
 * when the check reports nothing about the subject. Of a journey it is what the
 * journeys source says in its record; of anything else it is a digest of each
 * path of the data that the check names. A member that is absent means that it
 * cannot be told.
 *
 * @experimental
 */
export interface SecuritySubjectData {
  /** The component, check, realm and subject, as a finding has them. */
  component: SecurityComponent;
  check: string;
  realm?: string;
  subject: SecuritySubject;
  /** The wires of the ways of a journey to Success that no gate stops, each as a digest. */
  wires?: string[];
  /** What each of the wires is called, by its digest. */
  labels?: Record<string, string>;
  /** True when there is more than one of these ways. */
  multipleWays?: boolean;
  /** A digest of each thing that was read, by what it is. */
  read?: Record<string, string>;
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

/**
 * The record of one finding in a baseline file. A record is about the finding
 * that has its identity: the same component, check, realm, subject type and
 * subject id. The key that a record is filed under is the id that a scan
 * printed for the finding, a label that is never read to decide that.
 *
 * @experimental
 */
export interface SecurityBaselineFinding {
  /** Part of the platform the finding is about. A baseline record always has one. */
  component: SecurityComponent;
  /** Realm owning the finding: only a record of the component `am` has one, and one of a finding of the whole of Access Management has none. */
  realm?: string;
  check: string;
  subject: SecuritySubject;
  risk: SecurityRisk;
  /** The next day on which the risk of the finding rises, when the record was written. */
  next?: SecurityRiskStep;
  fingerprint: string;
  status: SecurityBaselineStatus;
  firstSeen: string;
  lastSeen: string;
  acknowledgement?: SecurityAcknowledgement;
  /** The wires of the ways of the finding's journey when the record was last written, with the fingerprint that the record had then: they are not compared when the record has another one now. */
  ways?: { fingerprint: string; wires: string[] };
  /** A digest of each thing that the check read, as it was when the record was last written. */
  read?: Record<string, string>;
  /** Of an acknowledged finding, the keys of `read` that have differed since it was accepted. */
  changed?: string[];
  /** Set when no scan reports the finding any more: what became of it, since when, and for a superseded one the check that reports the subject now. */
  gone?: {
    outcome: 'resolved' | 'withdrawn' | 'superseded';
    date: string;
    check?: string;
  };
}

/**
 * A baseline file: the findings that were known when it was written, each under
 * the id that a scan printed for it, which is a label and not what decides
 * whether a record is about a finding (see {@link SecurityBaselineFinding}). A
 * baseline whose findings carry no component, or in which two records are about
 * one finding, is refused.
 *
 * @experimental
 */
export interface SecurityBaseline {
  schema: 1;
  findings: Record<string, SecurityBaselineFinding>;
  [key: string]: unknown;
}

export type SecurityComparisonStatus =
  | 'new'
  | 'known'
  | 'acknowledged'
  | 'reopened'
  | 'resolved'
  | 'withdrawn'
  | 'superseded';

export interface SecurityComparedFinding extends SecurityFinding {
  status: SecurityComparisonStatus;
  fails: boolean;
  /** True when some of the ways that the baseline holds are gone and none is new. */
  reduced?: boolean;
  /** Of an acknowledged finding, what has changed since it was accepted, by the keys of what was read. */
  changed?: string[];
  /** The steps of the ways that the baseline does not hold. */
  newSteps?: string[];
  /** The keys of the records that this finding, a new one, takes the place of: another check reported its subject before. */
  supersedes?: string[];
  /** Of a reopened finding whose risk rose on a day after its record was last seen, that day. */
  dated?: string;
}

/**
 * The result of comparing findings with a baseline: the status of each finding,
 * the records that no finding is about any more, and the count of each status.
 *
 * @experimental
 */
export interface SecurityBaselineComparison {
  findings: SecurityComparedFinding[];
  /** The records that no finding is about any more, each with what became of it in `gone`: resolved, withdrawn or superseded. */
  gone: (SecurityBaselineFinding & { id: string })[];
  /** The ids of the acknowledged journey findings whose record took in its ways in this comparison and has more than one: they were accepted as they are now. */
  multipleWays: string[];
  summary: Record<SecurityComparisonStatus, number>;
}

/**
 * A narrowing of one read of a source to what a caller asks about. Only the
 * `journeys` source honours it, and only `subjects`: it answers with the records
 * of those journeys. It reads the pages and inner evaluators of every journey,
 * and the gates of the journeys that the subjects evaluate; the gates of the
 * others are left unread, unless the read is widened to them (the coverage of
 * the read says so). Every other source ignores the scope and answers as it
 * always does, and so does a reader that was written before the scope existed.
 * A scope without `subjects` narrows nothing, also when the member is
 * misspelled: a caller that meant to narrow looks at `coverage.scoped`.
 *
 * @experimental
 */
export interface SecurityScope {
  /**
   * The subject ids to read: for the `journeys` source the names of journeys.
   * Absent or undefined, nothing is narrowed; an empty list asks about no
   * subject, and a subject that the realm does not list is not an error. The id
   * of a finding is made from all findings of a run (a short id that two
   * findings share is lengthened), so a caller that must show the ids of a
   * full scan names every journey that could share one in the same list.
   */
  subjects?: readonly string[];
  /**
   * The ids of the checks that the caller evaluates. No source narrows by it
   * today: the `journeys` source gives the ten checks of its family one
   * analysis, and every check needs all of it.
   */
  checks?: readonly string[];
}

export type SecuritySourceReader = (
  name: SecuritySourceName,
  scope?: SecurityScope
) => unknown | Promise<unknown>;

export interface SecurityScanReport {
  schema: 1;
  tool: { lib: string; cli?: string };
  /** The day that the dated risks and the acceptances are read at: today, or the as-of day. */
  evaluatedOn: string;
  /** True for an as-of run: it has no `nextBaseline`, so nothing is written from it. */
  preview: boolean;
  /** The profile in force. */
  profile: SecurityProfileInForce;
  /** For each later day on which findings of this run rise, how many rise to what. */
  upcoming: SecurityUpcomingStep[];
  environment: {
    /** The host of the connection without its user info, as it is written into a report that is made to be passed on. */
    host?: string;
    deployment: SecurityDeployment;
    /** The realms that this run covered: none for a run of components that have no realm. */
    realms: string[];
    /**
     * The components that this run covered, in the order `am`, `idm`, `cloud`.
     * @experimental
     */
    components: SecurityComponent[];
  };
  catalogue: {
    version: string;
    source: 'bundled+custom' | 'bundled';
    layers: SecurityCatalogueLayer[];
    notLoaded: SecurityNotLoaded[];
    problems: string[];
    disabled: SecurityDisabledCheck[];
    overridden: SecurityOverriddenCheck[];
    /** The entries of the default lists of the policy that the policy of the run does not hold. */
    policyChanged: SecurityPolicyChange[];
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
  /** The records of the baseline that no finding is about any more, as the comparison lists them; empty when the findings are filtered by id. */
  gone: SecurityBaselineComparison['gone'];
  /** As the comparison lists them: the acknowledged journey findings that have more than one way and whose record took in its ways now. */
  multipleWays: string[];
  failOn: SecurityRisk;
  exitCode: 0 | 1 | 2;
  deploymentValidated: boolean;
  /** The baseline that a caller may write; absent for an as-of run (`preview`). */
  nextBaseline?: SecurityBaseline;
}

export interface SecurityCheckTestResult {
  check: string;
  name: string;
  ok: boolean;
  detail?: string;
}

export interface SecurityChecksValidationResult {
  problems: string[];
  /** What the author of a check should know and is no problem: which checks of a customer layer have a script and read `manual`. */
  notes: string[];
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
  /** The day that the dated risks of the checks are read at. */
  evaluatedOn: string;
  /** The profile in force. */
  profile: SecurityProfileInForce;
}
