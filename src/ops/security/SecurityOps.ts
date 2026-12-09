import { createHash } from 'node:crypto';
import Constants from '../../shared/Constants';
import type { State } from '../../shared/State';
import { getVersionFromPackage } from '../../shared/Version';
import { FrodoError } from '../FrodoError';
import {
  acceptSecurityBaseline,
  compareSecurityBaseline,
  type AcceptSecurityBaselineOptions,
  type CompareSecurityBaselineOptions,
} from './Baseline';
import {
  BUILTIN_SECURITY_CATALOGUE,
  loadSecurityCatalogue,
  type LoadSecurityCatalogueOptions,
} from './Catalogue';
import policyDefaultsJson from './catalogue/policy.defaults.json' with { type: 'json' };
import {
  deepMergeSecurityPolicy,
  runSecurityChecks,
  simulateSecurityMitigation,
} from './Evaluate';
import type {
  SecurityBaseline,
  SecurityCatalogueDocument,
  SecurityCatalogueInput,
  SecurityCatalogueStatus,
  SecurityCheck,
  SecurityChecksValidationResult,
  SecurityCheckTestResult,
  SecurityDeployment,
  SecurityFinding,
  SecurityLoadedCatalogue,
  SecurityRisk,
  SecurityScanReport,
  SecuritySourceReader,
  SecurityVersions,
} from './SecurityTypes';
import { createSecuritySourceReader } from './Sources';

export type SecurityChecks = {
  /** Load bundled and optional custom data layers. @param options Layer, policy, version, and custom-automatic settings. @returns The loaded checks, layer provenance, warnings, and problems. */
  load(options?: LoadSecurityCatalogueOptions): SecurityLoadedCatalogue;
  /** Validate definitions and run their inline mitigation tests. @param options Layers and version settings. @returns A promise resolving to validation and inline-test results. */
  validate(
    options?: LoadSecurityCatalogueOptions
  ): Promise<SecurityChecksValidationResult>;
  /** Describe catalogue versions and definitions not loaded. @param options Version and custom-layer settings. @returns Catalogue status without reading a tenant. */
  status(options?: LoadSecurityCatalogueOptions): SecurityCatalogueStatus;
};

export type SecurityBaselines = {
  /** Compare current findings with a baseline. @param findings Current security findings. @param options Baseline, failure threshold, clock, pruning, and metadata settings. @returns Comparison statuses, failures, resolved records, and the next baseline. */
  compare(
    findings: SecurityFinding[],
    options?: CompareSecurityBaselineOptions
  ): ReturnType<typeof compareSecurityBaseline>;
  /** Acknowledge baseline findings. @param baseline Baseline to update. @param options Finding/check selector, mandatory owner and reason, and expiry settings. @returns A new baseline; the input is unchanged. */
  accept(
    baseline: SecurityBaseline,
    options: AcceptSecurityBaselineOptions
  ): SecurityBaseline;
};

export type Security = {
  /** Scan one realm with the bundled and optional custom checks. @param options Realm, filters, policy, layers, baseline, strictness, and failure-threshold settings. @returns A promise resolving to findings, explicit coverage, comparison, next baseline, and scan exit code. */
  scan(options?: ScanSecurityOptions): Promise<SecurityScanReport>;
  /** Resolve the complete description of a finding. @param finding A finding returned by a scan. @returns An independent copy of the finding, including its mitigation plan. */
  describe(finding: SecurityFinding): SecurityFinding;
  /** Catalogue loading, validation, and status operations. */
  checks: SecurityChecks;
  /** Pure baseline comparison and acknowledgement operations. */
  baseline: SecurityBaselines;
};

export interface ScanSecurityOptions {
  realm?: string;
  checks?: string[];
  families?: string[];
  findingIds?: string[];
  policy?: Record<string, unknown>;
  layers?: SecurityCatalogueInput[];
  baseline?: SecurityBaseline | null;
  failOn?: SecurityRisk;
  strictCatalogue?: boolean;
  allowCustomAutomatic?: boolean;
  pruneBaseline?: boolean;
  versions?: SecurityVersions;
  now?: Date;
  readSource?: SecuritySourceReader;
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
  const deployment = (state.getDeploymentType() ||
    'cloud') as SecurityDeployment;
  const requestedRealm =
    realm || Constants.DEPLOYMENT_TYPE_REALM_MAP[deployment] || '/';
  const targetRealm = requestedRealm.startsWith('/')
    ? requestedRealm
    : `/${requestedRealm}`;
  const runtimeVersions = versions ?? { lib: getVersionFromPackage() };
  const policy = deepMergeSecurityPolicy(
    policyDefaultsJson as Record<string, unknown>,
    policyOverride ?? {}
  );
  const loaded = loadSecurityCatalogue({
    layers,
    policy,
    versions: runtimeVersions,
    allowCustomAutomatic,
  });
  const selectedChecks = loaded.checks.filter(
    (check) =>
      (!checkIds || checkIds.includes(check.id)) &&
      (!families ||
        families.some(
          (family) => family.toUpperCase() === check.family.toUpperCase()
        ))
  );
  const declaredChecks = [BUILTIN_SECURITY_CATALOGUE, ...layers].flatMap(
    (layer) =>
      Array.isArray((layer as SecurityCatalogueDocument)?.checks)
        ? (layer as SecurityCatalogueDocument).checks
        : [layer as SecurityCheck]
  );
  const knownIds = new Set(loaded.checks.map((check) => check.id));
  for (const entry of loaded.notLoaded) knownIds.add(entry.id);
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
      },
      coverage: {
        checksRun: evaluated.checksRun,
        checksNotLoaded: loaded.notLoaded.filter(
          (entry) => entry.scope === 'check'
        ).length,
        checksSkipped: evaluated.skipped,
        sourcesUnreadable: evaluated.unreadable,
        advisoryOnly: selectedChecks.length - evaluated.checksRun,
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
  const versions = options.versions ?? { lib: getVersionFromPackage() };
  const policy = deepMergeSecurityPolicy(
    policyDefaultsJson as Record<string, unknown>,
    options.policy ?? {}
  );
  const loaded = loadSecurityCatalogue({
    ...options,
    policy,
    versions,
    mode: 'author',
  });
  const problems = [...loaded.problems];
  const testResults: SecurityCheckTestResult[] = [];
  for (const check of loaded.checks) {
    for (const fixture of check.tests ?? []) {
      const result: SecurityCheckTestResult = {
        check: check.id,
        name: fixture.name,
        ok: false,
      };
      try {
        const { findings } = await runSecurityChecks({
          checks: [check],
          policy,
          deployment: check.applies.deployments[0],
          readSource: () => structuredClone(fixture.data),
          params: { [check.id]: fixture.params ?? {} },
        });
        if (fixture.expect === 'none' && findings.length) {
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
    ok: problems.length === 0 && testResults.every((result) => result.ok),
  };
}

/** Read catalogue status without accessing a tenant. */
export function statusChecks({
  state,
  ...options
}: LoadSecurityCatalogueOptions & { state: State }): SecurityCatalogueStatus {
  void state;
  const versions = options.versions ?? { lib: getVersionFromPackage() };
  const loaded = loadSecurityCatalogue({ ...options, versions });
  return {
    version: BUILTIN_SECURITY_CATALOGUE.catalogue,
    layers: loaded.layers,
    versions,
    notLoaded: loaded.notLoaded,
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
});
