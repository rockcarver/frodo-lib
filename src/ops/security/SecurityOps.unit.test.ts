import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import StateImpl from '../../shared/State';
import { getVersionFromPackage } from '../../shared/Version';
import {
  BASELINE_CHECKS,
  BUNDLED_CHECKS,
  neededBy,
  NEWEST_VERSION,
  notLoadedAt,
} from '../../test/utils/SecurityCatalogueKit';
import { FrodoError } from '../FrodoError';
import { BUILTIN_SECURITY_CATALOGUE, SECURITY_CAPABILITIES } from './Catalogue';
import Security, {
  compareBaselines,
  describeSecurityFinding,
  loadChecks,
  planMitigation,
  scanSecurity,
  statusChecks,
  validateChecks,
} from './SecurityOps';

const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
  frodoVersion: `${SECURITY_CAPABILITIES.baseline} (display)`,
});

const findingOptions = {
  state,
  realm: 'alpha',
  versions: { lib: NEWEST_VERSION },
  checks: ['authn.lockout-disabled'],
  readSource: () => ({
    accountlockout: {
      loginFailureLockoutMode: false,
      loginFailureCount: 5,
    },
  }),
};

describe('security facade operations', () => {
  it('returns a high new finding and then a known non-failing finding', async () => {
    const first = await scanSecurity(findingOptions);
    expect(first.schema).toBe(1);
    expect(first.exitCode).toBe(1);
    expect(first.summary).toMatchObject({ total: 1, byRisk: { high: 1 } });
    expect(first.findings[0]).toMatchObject({
      status: 'new',
      fails: true,
      name: 'Account lockout disabled',
      familyLabel: 'Authentication (ATH)',
      explanation: expect.stringContaining('online password guesses'),
      riskRationale: expect.stringContaining('accounts across the realm'),
    });
    expect(first.coverage).toMatchObject({
      checksRun: 1,
      checksNotLoaded: 0,
      sourcesUnreadable: [],
    });
    const second = await scanSecurity({
      ...findingOptions,
      baseline: first.nextBaseline,
    });
    expect(second.exitCode).toBe(0);
    expect(second.findings[0].status).toBe('known');
  });

  it.each([
    [
      'a baseline written before findings carried a component',
      {
        schema: 1,
        findings: {
          'SEC-ATH-00000001': {
            check: 'authn.lockout-disabled',
            status: 'open',
          },
        },
      },
      'The baseline was written before findings carried a component, so it cannot be used; create it again, and accept again the findings it had accepted',
    ],
    [
      'a baseline that is not an object',
      'not a baseline',
      'The security baseline is not an object',
    ],
  ])(
    'refuses %s before it reads the first source',
    async (_name, baseline, text) => {
      let reads = 0;
      const error = await scanSecurity({
        ...findingOptions,
        baseline: baseline as never,
        readSource: () => {
          reads++;
          return findingOptions.readSource();
        },
      }).then(
        () => undefined,
        (caught: unknown) => caught
      );
      expect(error).toBeInstanceOf(FrodoError);
      expect((error as FrodoError).message).toBe(text);
      expect(reads).toBe(0);
    }
  );

  it('gives incomplete coverage precedence over finding failures', async () => {
    const result = await scanSecurity({
      ...findingOptions,
      readSource: () => {
        throw new Error('fake source unavailable');
      },
    });
    expect(result.exitCode).toBe(2);
    expect(result.coverage.checksRun).toBe(0);
    expect(result.coverage.sourcesUnreadable).toHaveLength(1);
  });

  it('uses the package semver rather than the decorated display version', async () => {
    const running = getVersionFromPackage();
    const result = await scanSecurity({
      ...findingOptions,
      checks: ['authn.demo-key-alias'],
      versions: undefined,
      readSource: () => ({ security: { keyAlias: 'production' } }),
    });
    expect(result.tool.lib).toBe(running);
    expect(result.tool.lib).not.toContain(process.version);
    expect(result.tool.lib).not.toContain('display');
    // the checks that the running library is too old for do not load, and the
    // result says why
    const missing = notLoadedAt(running);
    expect(result.catalogue.notLoaded).toHaveLength(missing);
    for (const entry of result.catalogue.notLoaded)
      expect(entry.reason).toBe(`needs frodo-lib >= ${neededBy(entry.id)}`);
    expect(result.coverage.checksNotLoaded).toBe(missing);
  });

  it('loads no check before the catalogue, the baseline checks at the baseline and every check from the version of the newest source', async () => {
    const before = await scanSecurity({
      ...findingOptions,
      versions: { lib: '5.0.0-70' },
    });
    expect(before.catalogue.notLoaded).toHaveLength(BUNDLED_CHECKS);
    expect(before.catalogue.notLoaded[0].reason).toBe(
      `needs frodo-lib >= ${SECURITY_CAPABILITIES.baseline}`
    );
    const at = await scanSecurity({
      ...findingOptions,
      versions: { lib: SECURITY_CAPABILITIES.baseline },
    });
    expect(at.catalogue.notLoaded).toHaveLength(
      BUNDLED_CHECKS - BASELINE_CHECKS
    );
    for (const entry of at.catalogue.notLoaded)
      expect(entry.reason).toBe(`needs frodo-lib >= ${neededBy(entry.id)}`);
    for (const lib of [NEWEST_VERSION, '5.0.1']) {
      const later = await scanSecurity({
        ...findingOptions,
        versions: { lib },
      });
      expect(later.catalogue.notLoaded).toHaveLength(0);
    }
  });

  it('honors strict catalogue coverage', async () => {
    const result = await scanSecurity({
      ...findingOptions,
      strictCatalogue: true,
      versions: { lib: '5.0.0-70' },
    });
    expect(result.coverage.checksNotLoaded).toBe(BUNDLED_CHECKS);
    expect(result.exitCode).toBe(2);
  });

  it('rejects unknown selectors and counts unevaluated checks as advisory', async () => {
    await expect(
      scanSecurity({ ...findingOptions, checks: ['not-a-real-check'] })
    ).rejects.toThrow('Unknown security check or family');
    const result = await scanSecurity({
      ...findingOptions,
      readSource: () => {
        throw new Error('synthetic read failure');
      },
    });
    expect(result.coverage.advisoryOnly).toBe(1);
  });

  it('does not resolve or prune records outside a filtered scan scope', async () => {
    const options = {
      ...findingOptions,
      checks: ['authn.lockout-disabled', 'session.idle-timeout-long'],
      readSource: (source: string) =>
        source === 'authn-settings'
          ? findingOptions.readSource()
          : { maxIdleTime: 120 },
    };
    const baseline = await scanSecurity(options);
    expect(Object.keys(baseline.nextBaseline.findings)).toHaveLength(2);
    const scoped = await scanSecurity({
      ...options,
      checks: ['authn.lockout-disabled'],
      baseline: baseline.nextBaseline,
      pruneBaseline: true,
      readSource: () => ({
        accountlockout: {
          loginFailureLockoutMode: true,
          loginFailureCount: 5,
        },
      }),
    });
    expect(scoped.summary.byStatus.resolved).toBe(1);
    expect(Object.keys(scoped.nextBaseline.findings)).toHaveLength(1);
    expect(
      scoped.nextBaseline.findings[Object.keys(scoped.nextBaseline.findings)[0]]
        .check
    ).toBe('session.idle-timeout-long');
  });

  it('filters finding output only after comparing the complete scan', async () => {
    const scan = await scanSecurity(findingOptions);
    const filtered = await scanSecurity({
      ...findingOptions,
      baseline: scan.nextBaseline,
      findingIds: ['SEC-NOT-PRESENT'],
    });
    expect(filtered.findings).toEqual([]);
    expect(Object.keys(filtered.nextBaseline.findings)).toHaveLength(1);
  });

  it('validates all bundled inline tests locally', async () => {
    const result = await validateChecks({
      state,
      versions: { lib: NEWEST_VERSION },
    });
    expect(result.problems).toEqual([]);
    expect(result.testResults).toHaveLength(
      BUILTIN_SECURITY_CATALOGUE.checks.reduce(
        (total, check) => total + (check.tests?.length ?? 0),
        0
      )
    );
    expect(result.testResults.length).toBeGreaterThanOrEqual(39);
    expect(result.ok).toBe(true);
  });

  it('loads and reports catalogue status locally', () => {
    expect(
      loadChecks({ state, versions: { lib: NEWEST_VERSION } }).checks
    ).toHaveLength(BUNDLED_CHECKS);
    expect(
      loadChecks({ state, versions: { lib: SECURITY_CAPABILITIES.baseline } })
        .checks
    ).toHaveLength(BASELINE_CHECKS);
    expect(statusChecks({ state }).version).toBe('2027-01-01');
  });

  it('reads a baseline that an earlier catalogue version wrote, keeps its findings known and writes the new version back', async () => {
    const first = await scanSecurity(findingOptions);
    const older = structuredClone(first.nextBaseline) as {
      tool: { catalogue: { version: string } };
    };
    older.tool.catalogue.version = '2026-12-08';
    expect(first.nextBaseline.tool).toMatchObject({
      catalogue: { version: '2027-01-01' },
    });
    const again = await scanSecurity({
      ...findingOptions,
      baseline: older as never,
    });
    expect(again.findings.map((finding) => finding.status)).toEqual(['known']);
    expect(again.exitCode).toBe(0);
    expect(again.nextBaseline.tool).toMatchObject({
      catalogue: { version: '2027-01-01' },
    });
  });

  it('describes an independent finding and composes baseline comparison', async () => {
    const scan = await scanSecurity(findingOptions);
    const description = describeSecurityFinding({
      finding: scan.findings[0],
      state,
    });
    expect(description).toEqual(scan.findings[0]);
    expect(description).not.toBe(scan.findings[0]);
    const compared = compareBaselines({
      findings: scan.findings,
      state,
      baseline: scan.nextBaseline,
    });
    expect(compared.findings[0].status).toBe('known');
  });
});

describe('the failure threshold of a baseline comparison', () => {
  it.each(['banana', 'HIGH', 'High ', '', null, 7])(
    'is refused as %j by the facade even when there is no finding to compare',
    (failOn) => {
      expect(() =>
        Security(state).baseline.compare([], { failOn: failOn as never })
      ).toThrow(FrodoError);
      expect(() =>
        compareBaselines({ state, findings: [], failOn: failOn as never })
      ).toThrow(FrodoError);
    }
  );

  it('accepts every risk and no threshold', () => {
    for (const failOn of [
      undefined,
      'critical',
      'high',
      'medium',
      'low',
      'review',
      'info',
    ] as const)
      expect(Security(state).baseline.compare([], { failOn }).findings).toEqual(
        []
      );
  });
});

describe('the planning of mitigations on the facade', () => {
  const lockoutSource = () => ({
    accountlockout: {
      loginFailureLockoutMode: false,
      loginFailureCount: 5,
      lockoutDuration: 0,
      storeInvalidAttemptsInDataStore: true,
      loginFailureDuration: 300,
    },
  });

  it('is the function that the module exports, and the facade has plan, apply and revert', async () => {
    const security = Security(state);
    expect(Object.keys(security.mitigate)).toEqual(['plan', 'apply', 'revert']);
    const { findings } = await security.scan({
      realm: 'alpha',
      versions: { lib: NEWEST_VERSION },
      checks: ['authn.lockout-disabled'],
      readSource: lockoutSource,
    });
    const options = {
      versions: { lib: NEWEST_VERSION },
      readSource: lockoutSource,
    };
    const viaFacade = await security.mitigate.plan(findings, options);
    const direct = await planMitigation({ state, findings, ...options });
    expect(viaFacade).toEqual(direct);
    expect(viaFacade).toHaveLength(1);
  });

  it('plans what a scan found, as the scan described it', async () => {
    const security = Security(state);
    const scanned = await security.scan({
      realm: 'alpha',
      versions: { lib: NEWEST_VERSION },
      checks: ['authn.lockout-disabled'],
      readSource: lockoutSource,
    });
    const [plan] = await security.mitigate.plan(scanned.findings, {
      versions: { lib: NEWEST_VERSION },
      readSource: lockoutSource,
    });
    expect(plan).toMatchObject({
      findingId: scanned.findings[0].id,
      status: 'ready',
      source: 'authn-settings',
      fingerprint: scanned.findings[0].fingerprint,
      simulation: { clears: true, remaining: 0, assertsOk: true },
    });
    expect(plan.writes[0]).toMatchObject({
      op: 'set',
      path: 'accountlockout.loginFailureLockoutMode',
      from: false,
      to: true,
      writes: true,
    });
    expect(plan.report).toEqual(scanned.findings[0].mitigation[0]);
  });

  it('refuses the options that a scan refuses', async () => {
    const security = Security(state);
    const { findings } = await security.scan({
      realm: 'alpha',
      versions: { lib: NEWEST_VERSION },
      checks: ['authn.lockout-disabled'],
      readSource: lockoutSource,
    });
    const bad = [
      { policy: { session: { maxIdleMinutes: 'long' } } },
      { versions: { lib: 'not a version' } },
    ];
    for (const option of bad) {
      await expect(
        security.scan({ realm: 'alpha', readSource: lockoutSource, ...option })
      ).rejects.toThrow(FrodoError);
      await expect(
        security.mitigate.plan(findings, {
          readSource: lockoutSource,
          ...option,
        })
      ).rejects.toThrow(FrodoError);
    }
  });

  it('plans the findings that it is given, whatever else the options hold', async () => {
    const security = Security(state);
    const scanned = await security.scan({
      realm: 'alpha',
      versions: { lib: NEWEST_VERSION },
      checks: ['authn.lockout-disabled'],
      readSource: lockoutSource,
    });
    const [finding] = scanned.findings;
    const other = { ...finding, id: 'SEC-ATH-00000000' };
    const plans = await security.mitigate.plan([finding], {
      versions: { lib: NEWEST_VERSION },
      readSource: lockoutSource,
      findings: [other],
      state: {},
    } as never);
    expect(plans.map((plan) => plan.findingId)).toEqual([finding.id]);
    expect(plans[0].status).toBe('ready');
  });

  it('refuses a list that holds something that is not a finding with a FrodoError, not a TypeError', async () => {
    const security = Security(state);
    for (const [entries, message] of [
      [[null], 'The entry 0 of the findings to plan is not a finding'],
      [[{}], 'The entry 0 of the findings to plan is not a finding'],
      [['x', 'y'], 'The entry 0 of the findings to plan is not a finding'],
      ['a text', 'The findings to plan are not a list'],
      [undefined, 'The findings to plan are not a list'],
    ] as [unknown, string][])
      await expect(
        security.mitigate.plan(entries as never, {
          readSource: lockoutSource,
        })
      ).rejects.toThrow(message);
    await expect(
      security.mitigate.plan([null] as never, { readSource: lockoutSource })
    ).rejects.toThrow(FrodoError);
  });

  it('wraps what its source reader throws, and plans nothing for no finding', async () => {
    const security = Security(state);
    expect(await security.mitigate.plan([])).toEqual([]);
    const { findings } = await security.scan({
      realm: 'alpha',
      versions: { lib: NEWEST_VERSION },
      checks: ['authn.lockout-disabled'],
      readSource: lockoutSource,
    });
    const [plan] = await security.mitigate.plan(findings, {
      versions: { lib: NEWEST_VERSION },
      readSource: () => {
        throw new Error('socket closed');
      },
    });
    expect(plan.status).toBe('unreadable');
    expect(plan.reason).toContain('socket closed');
  });
});

describe('the documentation says that the security feature is experimental', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const textOf = (file: string) => readFileSync(join(here, file), 'utf8');
  /** The documentation comment that stands directly in front of a declaration. */
  const docOf = (text: string, declaration: string): string => {
    const at = text.indexOf(declaration);
    expect(at).toBeGreaterThan(0);
    const before = text.slice(0, at);
    const start = before.lastIndexOf('/**');
    const end = before.lastIndexOf('*/');
    expect(end).toBeGreaterThan(start);
    // nothing but the comment and white space between the comment and the declaration
    expect(before.slice(end + 2).trim()).toBe('');
    return before.slice(start, end + 2);
  };

  it.each([
    ['SecurityOps.ts', 'export type Security = {'],
    ['SecurityOps.ts', '  scan(options?: ScanSecurityOptions)'],
    ['SecurityOps.ts', '  compare(\n'],
    ['SecurityOps.ts', '  accept(\n    baseline: SecurityBaseline'],
    ['SecurityTypes.ts', 'export interface SecurityFinding {'],
    ['SecurityTypes.ts', 'export interface SecurityBaselineFinding {'],
    ['SecurityTypes.ts', 'export interface SecurityBaseline {'],
    ['SecurityTypes.ts', 'export interface SecurityBaselineComparison {'],
    ['Baseline.ts', 'export interface AcceptSecurityBaselineOptions {'],
    ['Baseline.ts', 'export interface CompareSecurityBaselineOptions {'],
    ['SecurityTypes.ts', 'export type SecurityComponent ='],
  ])('carries the tag in the comment of %s before %j', (file, declaration) => {
    expect(docOf(textOf(file), declaration)).toContain('@experimental');
  });
});
