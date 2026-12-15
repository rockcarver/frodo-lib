import { createHash } from 'node:crypto';
import Constants from '../../shared/Constants';
import type { State } from '../../shared/State';
import { FrodoError } from '../FrodoError';
import {
  acceptSecurityBaseline,
  assertSecurityRisk,
  canonicalSecurityRealm,
  compareSecurityBaseline,
  type AcceptSecurityBaselineOptions,
  type CompareSecurityBaselineOptions,
} from './Baseline';
import {
  BUILTIN_SECURITY_CATALOGUE,
  declaredSecurityChecks,
  loadSecurityCatalogue,
  resolveSecurityVersions,
  type LoadSecurityCatalogueOptions,
} from './Catalogue';
import policyDefaultsJson from './catalogue/policy.defaults.json' with { type: 'json' };
import {
  deepMergeSecurityPolicy,
  runSecurityChecks,
  securityPolicyProblems,
  simulateSecurityMitigation,
} from './Evaluate';
import type { SecurityJournal, SecurityJournalEntry } from './Journal';
import { resolveSecurityWritePlans } from './Mitigate';
import type {
  SecurityBaseline,
  SecurityCatalogueInput,
  SecurityCatalogueStatus,
  SecurityChecksValidationResult,
  SecurityCheckTestResult,
  SecurityDeployment,
  SecurityFinding,
  SecurityLoadedCatalogue,
  SecurityRisk,
  SecurityScanReport,
  SecuritySourceNotApplicable,
  SecuritySourceReader,
  SecurityVersions,
  SecurityWriteApproval,
  SecurityWritePlan,
  SecurityWriteResultStatus,
} from './SecurityTypes';
import { createSecuritySourceReader } from './Sources';

export type SecurityChecks = {
  /**
   * Load the bundled catalogue and optional customer data layers, applying the version, safety and capability gates. Nothing is read from a tenant or from the file system. A check that cannot be loaded is listed with its reason, never skipped silently, and a customer layer that disables a check or changes its risk is listed in `disabled` and `overridden`.
   * @param {LoadSecurityCatalogueOptions} options Layers, policy, runtime versions (the running library version when left out; `lib` is required when versions are given) and the custom-automatic setting
   * @returns {SecurityLoadedCatalogue} the loaded checks, layer provenance, definitions not loaded, disabled and overridden checks, and problems
   * @throws {FrodoError} if the supplied versions are not usable semantic versions
   */
  load(options?: LoadSecurityCatalogueOptions): SecurityLoadedCatalogue;
  /**
   * Validate catalogue definitions as an author would and run their inline test fixtures, including the simulation of each scripted mitigation. Every problem of every layer is reported; the same layer that makes a scan refuse a check is a problem here.
   * @param {LoadSecurityCatalogueOptions} options Layers, policy and version settings
   * @returns {Promise<SecurityChecksValidationResult>} a promise resolving to the problems, definitions not loaded, inline-test results, layer provenance, and disabled and overridden checks
   * @throws {FrodoError} if the supplied versions are not usable semantic versions
   */
  validate(
    options?: LoadSecurityCatalogueOptions
  ): Promise<SecurityChecksValidationResult>;
  /**
   * Describe the catalogue version, its layers and the definitions not loaded, without reading a tenant.
   * @param {LoadSecurityCatalogueOptions} options Layers, policy and version settings
   * @returns {SecurityCatalogueStatus} the catalogue version, layers, runtime versions, definitions not loaded, and disabled and overridden checks
   * @throws {FrodoError} if the supplied versions are not usable semantic versions
   */
  status(options?: LoadSecurityCatalogueOptions): SecurityCatalogueStatus;
};

export type SecurityBaselines = {
  /**
   * Compare current findings with a baseline and produce the next baseline. The input baseline is not changed and nothing is written; the caller persists the result. A realm is read in its canonical form: `alpha`, `/alpha` and `/alpha/` are one realm, and a record without a realm tag is never resolved or pruned by a comparison of one realm unless the baseline file names exactly one realm.
   * @param {SecurityFinding[]} findings Current security findings
   * @param {CompareSecurityBaselineOptions} options Baseline, failure threshold, clock, pruning, evaluated checks, realm and metadata settings
   * @returns {SecurityBaselineComparison} the status of each finding, the resolved records, the summary and the next baseline
   * @throws {FrodoError} if failOn is not one of the six risks, or the baseline is not a usable schema 1 document
   */
  compare(
    findings: SecurityFinding[],
    options?: CompareSecurityBaselineOptions
  ): ReturnType<typeof compareSecurityBaseline>;
  /**
   * Acknowledge one finding, or every finding of one check in one realm, in baseline data. The owner and the reason are mandatory, and the acknowledgement expires after 90 days unless a date is given; a date before today is refused. The input is not changed.
   * @param {SecurityBaseline} baseline Baseline to update
   * @param {AcceptSecurityBaselineOptions} options Finding id or check, realm (required with a check when the baseline holds more than one realm), owner, reason and expiry
   * @returns {SecurityBaseline} a new baseline with the acknowledgement
   * @throws {FrodoError} if the selector, owner, reason, expiry or realm is not usable, or nothing matches
   */
  accept(
    baseline: SecurityBaseline,
    options: AcceptSecurityBaselineOptions
  ): SecurityBaseline;
};

export type SecurityMitigations = {
  /**
   * EXPERIMENTAL: plan the mitigation of findings on the data that is there now. Nothing is written: the library only reads, and only the sources of the findings' checks, each once. For each finding the plan says whether it is ready (the writes it would make, resolved from the live data and proven on a copy of it), a manual task, changed since the caller saw it, gone, unreadable or refused, and why. The finding that is passed in counts for its id, its check, its realm and its fingerprint only. The plan is made under the policy, layers and parameters that it is given, so pass those of the scan: the fingerprint covers what a finding shows and not the policy, so a scan made under another policy can show a different plan from the one that comes back. The `writes` of a plan hold raw configuration values: never print, log, store or send them; the `report` of a plan is the printable form.
   * @experimental
   * @param {SecurityFinding[]} findings Findings of one realm, as a scan returned them
   * @param {PlanSecurityMitigationOptions} options Parameters of the mitigations, realm, policy, layers, runtime versions, the custom-automatic setting and the source reader
   * @returns {Promise<SecurityWritePlan[]>} a promise resolving to one plan for each finding, in the order of the findings
   * @throws {FrodoError} if an entry of the findings is not a finding (it needs a text `id`, `check` and `realm`), if the findings are from more than one realm or from another realm than the one given, or if an option is not usable (an invalid policy value, unusable versions)
   */
  plan(
    findings: SecurityFinding[],
    options?: PlanSecurityMitigationOptions
  ): Promise<SecurityWritePlan[]>;
};

/**
 * Read-only security scanning of a realm. EXPERIMENTAL: the formats of finding ids, fingerprints, baselines and catalogue layers may change before 5.0.0, and a baseline written by one prerelease may not be valid for the next.
 */
export type Security = {
  /**
   * Scan one realm with the bundled checks and optional customer layers. The scan only reads: it never changes a tenant, a file or a profile. Each source is read once, a source that cannot be read is reported, never skipped, and a source that the deployment does not offer in the root realm of a Cloud tenant is reported as not applicable and does not make the scan incomplete.
   * @param {ScanSecurityOptions} options Realm, filters, policy, layers, baseline, strictness, runtime versions and failure threshold
   * @returns {Promise<SecurityScanReport>} a promise resolving to findings, explicit coverage, the comparison with the baseline, the next baseline and the exit code (0 clean, 1 a new or reopened finding at or above failOn, 2 incomplete coverage)
   * @throws {FrodoError} if an option is not usable (an unknown risk in failOn, unusable versions, an invalid policy value, an unknown check or family)
   */
  scan(options?: ScanSecurityOptions): Promise<SecurityScanReport>;
  /**
   * Resolve the complete description of a finding.
   * @param {SecurityFinding} finding A finding returned by a scan
   * @returns {SecurityFinding} an independent copy of the finding, including its mitigation plan
   */
  describe(finding: SecurityFinding): SecurityFinding;
  /** Catalogue loading, validation and status operations. */
  checks: SecurityChecks;
  /** Pure baseline comparison and acknowledgement operations. */
  baseline: SecurityBaselines;
  /** Planning of mitigations on live data. Nothing is written. */
  mitigate: SecurityMitigations;
};

export interface ScanSecurityOptions {
  /** The realm to scan; `alpha`, `/alpha` and `/alpha/` are the same realm. Defaults to the deployment's default realm. */
  realm?: string;
  checks?: string[];
  families?: string[];
  findingIds?: string[];
  policy?: Record<string, unknown>;
  layers?: SecurityCatalogueInput[];
  baseline?: SecurityBaseline | null;
  /** The lowest risk that fails a scan; one of the six risks, default `high`. */
  failOn?: SecurityRisk;
  strictCatalogue?: boolean;
  allowCustomAutomatic?: boolean;
  pruneBaseline?: boolean;
  /** Runtime versions; `lib` is required when this is given. Defaults to the running library. */
  versions?: SecurityVersions;
  now?: Date;
  readSource?: SecuritySourceReader;
}

/** The options that plan the mitigation of findings. */
export interface PlanSecurityMitigationOptions {
  /** The value of each parameter of a mitigation, by check id and parameter name; a parameter left out has its default. Pass the values that the scan was made with. */
  params?: Record<string, Record<string, unknown>>;
  /** The realm of the findings. When it is given it must be the realm of every finding, or the call throws; the realm is otherwise taken from the findings. */
  realm?: string;
  /** The policy overrides; pass the policy that the scan was made with. */
  policy?: Record<string, unknown>;
  /** The customer layers; pass the layers that the scan was made with, or the findings of a layer come back `refused`. */
  layers?: SecurityCatalogueInput[];
  /** Runtime versions; `lib` is required when this is given. Defaults to the running library. */
  versions?: SecurityVersions;
  allowCustomAutomatic?: boolean;
  readSource?: SecuritySourceReader;
}

/**
 * The options that apply the mitigation of findings: what a plan is made from,
 * what the caller approved, and where the journal of the changes goes. The
 * source is read by the library itself. No method takes these options yet:
 * they are the options of the method that applies a mitigation, which a later
 * change adds.
 *
 * @experimental
 */
export interface ApplySecurityMitigationOptions extends Omit<
  PlanSecurityMitigationOptions,
  'readSource'
> {
  /** What the caller approved, one entry for each finding it approved: a finding without an approval is refused. */
  approvals?: SecurityWriteApproval[];
  /** The journal that the caller holds, or `null` for a new one. It is checked before anything else. */
  journal?: SecurityJournal | null;
  /**
   * Required: a write is never made without a place for its journal. It is
   * called with the whole next journal, and awaited, before each write (the
   * entry of the write is `pending` in it) and after it (the entry says how it
   * went). When it rejects or throws before a write, that write is not made.
   * The library never reads or writes a file: this is where the caller stores
   * the journal.
   */
  saveJournal: (next: SecurityJournal) => void | Promise<void>;
}

/**
 * The options that revert changes that a journal records. No method takes
 * these options yet: they are the options of the method that reverts a
 * mitigation, which a later change adds.
 *
 * @experimental
 */
export interface RevertSecurityMitigationOptions {
  /** The journal that holds the entries to revert. It is checked before anything else. */
  journal: SecurityJournal;
  /** Revert the entries of this run. */
  run?: string;
  /** Revert the entries of these findings (within the run, when a run is given). At least one of `run` and `findingIds` is required. */
  findingIds?: string[];
  /**
   * Required, as for applying: a write is never made without a place for its
   * journal. It is called with the whole next journal, and awaited, before each
   * write and after it. When it rejects or throws before a write, that write
   * is not made.
   */
  saveJournal: (next: SecurityJournal) => void | Promise<void>;
}

/**
 * What became of one finding when its mitigation was applied, or of one entry
 * of a journal when it was reverted. One result for each, in the order of the
 * input. No method returns it yet: it is the result of the methods that apply
 * and revert a mitigation, which a later change adds.
 *
 * @experimental
 */
export interface SecurityWriteResult {
  /** The id of the finding. */
  findingId: string;
  /** What became of it: one of the words of {@link SecurityWriteResultStatus}. */
  status: SecurityWriteResultStatus;
  /** Why nothing was written, or what went wrong. A fixed text that names no value of the configuration. */
  reason?: string;
  /** The journal entry of the write, in the state it ended in. */
  entry?: SecurityJournalEntry;
  /** The paths where the read-back differs from what was expected: names only, never values. Present when the status is `unexpected`. */
  differences?: string[];
}

/**
 * What a scan and a plan both start from: the deployment, the realm, the
 * versions, the merged and checked policy, and the loaded catalogue. One
 * function, so that the two cannot drift.
 */
function prepareSecurity({
  realm,
  policy: policyOverride,
  layers = [],
  versions,
  allowCustomAutomatic = false,
  state,
}: Pick<
  ScanSecurityOptions,
  'realm' | 'policy' | 'layers' | 'versions' | 'allowCustomAutomatic'
> & { state: State }) {
  const deployment = (state.getDeploymentType() ||
    'cloud') as SecurityDeployment;
  const requestedRealm =
    realm || Constants.DEPLOYMENT_TYPE_REALM_MAP[deployment] || '/';
  const targetRealm = canonicalSecurityRealm(requestedRealm);
  const runtimeVersions = resolveSecurityVersions(versions);
  const policy = mergePolicy(policyOverride);
  const policyProblems = securityPolicyProblems(
    policy,
    policyDefaultsJson as Record<string, unknown>
  );
  if (policyProblems.length)
    throw new FrodoError(
      `Invalid security policy: ${policyProblems.join('; ')}`
    );
  const loaded = loadSecurityCatalogue({
    layers,
    policy,
    versions: runtimeVersions,
    allowCustomAutomatic,
  });
  return { deployment, targetRealm, runtimeVersions, policy, loaded };
}

/** Scan one realm with declarative checks and explicit source coverage. */
export async function scanSecurity({
  realm,
  checks: checkIds,
  families,
  findingIds,
  policy: policyOverride,
  layers = [],
  baseline = null,
  failOn = 'high',
  strictCatalogue = false,
  allowCustomAutomatic = false,
  pruneBaseline = false,
  versions,
  now = new Date(),
  readSource,
  state,
}: ScanSecurityOptions & { state: State }): Promise<SecurityScanReport> {
  assertSecurityRisk(failOn, 'failOn');
  const { deployment, targetRealm, runtimeVersions, policy, loaded } =
    prepareSecurity({
      realm,
      policy: policyOverride,
      layers,
      versions,
      allowCustomAutomatic,
      state,
    });
  const selectedChecks = loaded.checks.filter(
    (check) =>
      (!checkIds || checkIds.includes(check.id)) &&
      (!families ||
        families.some(
          (family) => family.toUpperCase() === check.family.toUpperCase()
        ))
  );
  const declaredChecks = declaredSecurityChecks(layers);
  const knownIds = new Set(loaded.checks.map((check) => check.id));
  for (const entry of loaded.notLoaded) knownIds.add(entry.id);
  for (const entry of loaded.disabled) knownIds.add(entry.id);
  const knownFamilies = new Set(
    declaredChecks
      .filter((check) => typeof check?.family === 'string')
      .map((check) => check.family.toUpperCase())
  );
  const unknown = [
    ...(checkIds ?? []).filter((id) => !knownIds.has(id)),
    ...(families ?? []).filter(
      (family) => !knownFamilies.has(family.toUpperCase())
    ),
  ];
  if (unknown.length)
    throw new FrodoError(
      `Unknown security check or family: ${unknown.join(', ')}`
    );
  const sourceReader =
    readSource ?? createSecuritySourceReader({ realm: targetRealm, state });
  try {
    const evaluated = await runSecurityChecks({
      checks: selectedChecks,
      policy,
      deployment,
      realm: targetRealm,
      readSource: sourceReader,
      only: checkIds ?? null,
    });
    const compared = compareSecurityBaseline(evaluated.findings, {
      evaluatedChecks: evaluated.evaluatedChecks,
      realm: targetRealm,
      baseline,
      now,
      failOn,
      prune: pruneBaseline,
      metadata: {
        environment: {
          alias: state.getAlias(),
          host: state.getHost(),
          deployment,
          realms: [targetRealm],
        },
        tool: {
          frodoLib: runtimeVersions.lib,
          frodoCli: runtimeVersions.cli,
          catalogue: {
            version: BUILTIN_SECURITY_CATALOGUE.catalogue,
            layers: loaded.layers,
          },
        },
        policySha256: createHash('sha256')
          .update(JSON.stringify(policy))
          .digest('hex'),
      },
    });
    const comparedFindings = findingIds?.length
      ? compared.findings.filter((finding) => findingIds.includes(finding.id))
      : compared.findings;
    const byStatus = Object.fromEntries(
      Object.keys(compared.summary).map((status) => [status, 0])
    ) as SecurityScanReport['summary']['byStatus'];
    if (!findingIds?.length) byStatus.resolved = compared.summary.resolved;
    for (const finding of comparedFindings) byStatus[finding.status]++;
    const byRisk: SecurityScanReport['summary']['byRisk'] = {};
    for (const finding of comparedFindings)
      byRisk[finding.risk] = (byRisk[finding.risk] ?? 0) + 1;
    const sourcesNotApplicable: SecuritySourceNotApplicable[] = [];
    for (const entry of evaluated.notApplicable) {
      const existing = sourcesNotApplicable.find(
        (source) => source.source === entry.source
      );
      if (existing) existing.checks.push(entry.check);
      else
        sourcesNotApplicable.push({
          source: entry.source,
          reason: entry.reason,
          checks: [entry.check],
        });
    }
    const incomplete =
      evaluated.unreadable.length > 0 ||
      (strictCatalogue &&
        (loaded.notLoaded.length > 0 || loaded.problems.length > 0));
    const exitCode = incomplete
      ? 2
      : comparedFindings.some((finding) => finding.fails)
        ? 1
        : 0;
    return {
      schema: 1,
      tool: runtimeVersions,
      environment: {
        host: state.getHost(),
        deployment,
        realms: [targetRealm],
      },
      catalogue: {
        version: BUILTIN_SECURITY_CATALOGUE.catalogue,
        source: layers.length ? 'bundled+custom' : 'bundled',
        layers: loaded.layers,
        notLoaded: loaded.notLoaded,
        problems: loaded.problems,
        disabled: loaded.disabled,
        overridden: loaded.overridden,
      },
      notApplicable: evaluated.notApplicable,
      coverage: {
        checksRun: evaluated.checksRun,
        checksNotLoaded: loaded.notLoaded.filter(
          (entry) => entry.scope === 'check'
        ).length,
        checksSkipped: evaluated.skipped,
        sourcesUnreadable: evaluated.unreadable,
        advisoryOnly:
          selectedChecks.length -
          evaluated.checksRun -
          evaluated.notApplicable.length,
        checksDisabled: loaded.disabled.length,
        checksOverridden: loaded.overridden.length,
        checksNotApplicable: evaluated.notApplicable.length,
        sourcesNotApplicable,
      },
      summary: {
        total: comparedFindings.length,
        byRisk,
        byStatus,
      },
      findings: comparedFindings,
      failOn,
      exitCode,
      deploymentValidated: deployment === 'cloud',
      nextBaseline: compared.nextBaseline,
    };
  } catch (error) {
    if (error instanceof FrodoError) throw error;
    throw new FrodoError(
      `Error scanning security configuration in ${targetRealm}`,
      error
    );
  }
}

function mergePolicy(
  override: Record<string, unknown> | undefined
): Record<string, unknown> {
  try {
    return deepMergeSecurityPolicy(
      policyDefaultsJson as Record<string, unknown>,
      override ?? {}
    );
  } catch (error) {
    throw new FrodoError('Invalid security policy', error);
  }
}

/** Plan the mitigation of findings of one realm on live data; nothing is written. */
export async function planMitigation({
  findings,
  params,
  realm,
  policy: policyOverride,
  layers,
  versions,
  allowCustomAutomatic,
  readSource,
  state,
}: PlanSecurityMitigationOptions & {
  findings: SecurityFinding[];
  state: State;
}): Promise<SecurityWritePlan[]> {
  if (!Array.isArray(findings))
    throw new FrodoError('The findings to plan are not a list');
  for (const [position, finding] of findings.entries())
    if (
      !finding ||
      typeof finding !== 'object' ||
      typeof finding.id !== 'string' ||
      typeof finding.check !== 'string' ||
      typeof finding.realm !== 'string'
    )
      throw new FrodoError(
        `The entry ${position} of the findings to plan is not a finding`
      );
  if (!findings.length) return [];
  const realms = new Set(
    findings.map((finding) => canonicalSecurityRealm(finding.realm))
  );
  if (realms.size > 1)
    throw new FrodoError(
      `The findings are from more than one realm: ${[...realms].join(', ')}`
    );
  const [findingsRealm] = realms;
  if (realm && canonicalSecurityRealm(realm) !== findingsRealm)
    throw new FrodoError(
      `The realm ${canonicalSecurityRealm(realm)} is not the realm of the findings (${findingsRealm})`
    );
  const { deployment, targetRealm, policy, loaded } = prepareSecurity({
    realm: findingsRealm,
    policy: policyOverride,
    layers,
    versions,
    allowCustomAutomatic,
    state,
  });
  const sourceReader =
    readSource ?? createSecuritySourceReader({ realm: targetRealm, state });
  try {
    return await resolveSecurityWritePlans({
      findings,
      loaded,
      policy,
      deployment,
      realm: targetRealm,
      readSource: sourceReader,
      params,
    });
  } catch (error) {
    if (error instanceof FrodoError) throw error;
    throw new FrodoError(
      `Error planning security mitigations in ${targetRealm}`,
      error
    );
  }
}

/** Return an independent, complete finding description. */
export function describeSecurityFinding({
  finding,
}: {
  finding: SecurityFinding;
  state: State;
}): SecurityFinding {
  return structuredClone(finding);
}

/** Load bundled and custom catalogue data without filesystem access. */
export function loadChecks(
  options: LoadSecurityCatalogueOptions & { state: State }
): SecurityLoadedCatalogue {
  return loadSecurityCatalogue(options);
}

/** Validate catalogue definitions and run all loaded inline tests. */
export async function validateChecks({
  state,
  ...options
}: LoadSecurityCatalogueOptions & {
  state: State;
}): Promise<SecurityChecksValidationResult> {
  void state;
  const versions = resolveSecurityVersions(options.versions);
  const policy = mergePolicy(options.policy);
  const loaded = loadSecurityCatalogue({
    ...options,
    policy,
    versions,
    mode: 'author',
  });
  const problems = [
    ...loaded.problems,
    ...securityPolicyProblems(
      policy,
      policyDefaultsJson as Record<string, unknown>
    ),
  ];
  const testResults: SecurityCheckTestResult[] = [];
  for (const check of loaded.checks) {
    for (const fixture of check.tests ?? []) {
      const result: SecurityCheckTestResult = {
        check: check.id,
        name: fixture.name,
        ok: false,
      };
      try {
        const { findings, unreadable } = await runSecurityChecks({
          checks: [check],
          policy,
          deployment: check.applies.deployments[0],
          readSource: () => structuredClone(fixture.data),
          params: { [check.id]: fixture.params ?? {} },
        });
        if (unreadable.length) {
          result.detail = unreadable[0].error;
        } else if (fixture.expect === 'none' && findings.length) {
          result.detail = `Expected no finding, got ${findings.length}`;
        } else if (fixture.expect === 'finding' && !findings.length) {
          result.detail = 'Expected a finding, got none';
        } else if (fixture.expectTo !== undefined) {
          const actual = findings[0].mitigation.steps.find(
            (step) => step.writes
          )?.to;
          if (JSON.stringify(actual) !== JSON.stringify(fixture.expectTo))
            result.detail = `Unexpected first mitigation result: ${JSON.stringify(actual)}`;
        }
        if (!result.detail && fixture.expect === 'finding') {
          for (const finding of findings) {
            if (finding.origin !== check.origin)
              throw new Error('Finding origin does not match its check');
            if (check.origin === 'custom' && !finding.mitigation.warning)
              throw new Error('Custom mitigation plan has no warning');
            if (check.mitigation.strategy !== 'manual') {
              const simulated = await simulateSecurityMitigation({
                check,
                finding,
                data: fixture.data,
                policy,
                deployment: check.applies.deployments[0],
                params: { [check.id]: fixture.params ?? {} },
              });
              if (!simulated.ok)
                throw new Error(
                  `Mitigation left ${simulated.remaining} findings; assertions ${simulated.assertsOk ? 'passed' : 'failed'}`
                );
            }
          }
        }
        result.ok = !result.detail;
      } catch (error) {
        result.ok = false;
        result.detail = error instanceof Error ? error.message : String(error);
      }
      testResults.push(result);
    }
  }
  return {
    problems,
    notLoaded: loaded.notLoaded,
    testResults,
    layers: loaded.layers,
    disabled: loaded.disabled,
    overridden: loaded.overridden,
    ok: problems.length === 0 && testResults.every((result) => result.ok),
  };
}

/** Read catalogue status without accessing a tenant. */
export function statusChecks({
  state,
  ...options
}: LoadSecurityCatalogueOptions & { state: State }): SecurityCatalogueStatus {
  void state;
  const versions = resolveSecurityVersions(options.versions);
  const loaded = loadSecurityCatalogue({ ...options, versions });
  return {
    version: BUILTIN_SECURITY_CATALOGUE.catalogue,
    layers: loaded.layers,
    versions,
    notLoaded: loaded.notLoaded,
    disabled: loaded.disabled,
    overridden: loaded.overridden,
  };
}

/** Compare findings with a baseline without file I/O. */
export function compareBaselines({
  findings,

  ...options
}: CompareSecurityBaselineOptions & {
  findings: SecurityFinding[];
  state: State;
}): ReturnType<typeof compareSecurityBaseline> {
  return compareSecurityBaseline(findings, options);
}

/** Accept one finding or a whole check in baseline data. */
export function acceptBaseline({
  baseline,

  ...options
}: AcceptSecurityBaselineOptions & {
  baseline: SecurityBaseline;
  state: State;
}): SecurityBaseline {
  return acceptSecurityBaseline(baseline, options);
}

export default (state: State): Security => ({
  scan(options: ScanSecurityOptions = {}) {
    return scanSecurity({ ...options, state });
  },
  describe(finding: SecurityFinding) {
    return describeSecurityFinding({ finding, state });
  },
  checks: {
    load(options: LoadSecurityCatalogueOptions = {}) {
      return loadChecks({ ...options, state });
    },
    validate(options: LoadSecurityCatalogueOptions = {}) {
      return validateChecks({ ...options, state });
    },
    status(options: LoadSecurityCatalogueOptions = {}) {
      return statusChecks({ ...options, state });
    },
  },
  baseline: {
    compare(
      findings: SecurityFinding[],
      options: CompareSecurityBaselineOptions = {}
    ) {
      return compareBaselines({ findings, ...options, state });
    },
    accept(baseline: SecurityBaseline, options: AcceptSecurityBaselineOptions) {
      return acceptBaseline({ baseline, ...options, state });
    },
  },
  mitigate: {
    plan(
      findings: SecurityFinding[],
      options: PlanSecurityMitigationOptions = {}
    ) {
      return planMitigation({ ...options, findings, state });
    },
  },
});
