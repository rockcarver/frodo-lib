import StateImpl from '../../shared/State';
import {
  compareBaselines,
  describeSecurityFinding,
  loadChecks,
  scanSecurity,
  statusChecks,
  validateChecks,
} from './SecurityOps';

const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
  frodoVersion: '5.0.0-71',
});

const findingOptions = {
  state,
  realm: 'alpha',
  versions: { lib: '5.0.0-71' },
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
    const result = await scanSecurity({
      ...findingOptions,
      checks: ['authn.demo-key-alias'],
      versions: undefined,
      readSource: () => ({ security: { keyAlias: 'production' } }),
    });
    expect(result.tool.lib).toBe('5.0.0-70');
    expect(result.tool.lib).not.toContain(process.version);
    expect(result.catalogue.notLoaded).toHaveLength(13);
    expect(result.catalogue.notLoaded[0].reason).toBe(
      'needs frodo-lib >= 5.0.0-71'
    );
  });

  it('honors strict catalogue coverage', async () => {
    const result = await scanSecurity({
      ...findingOptions,
      strictCatalogue: true,
      versions: { lib: '5.0.0-70' },
    });
    expect(result.coverage.checksNotLoaded).toBe(13);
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
      versions: { lib: '5.0.0-71' },
    });
    expect(result.problems).toEqual([]);
    expect(result.testResults).toHaveLength(23);
    expect(result.ok).toBe(true);
  });

  it('loads and reports catalogue status locally', () => {
    expect(
      loadChecks({ state, versions: { lib: '5.0.0-71' } }).checks
    ).toHaveLength(13);
    expect(statusChecks({ state }).version).toBe('2026-12-08');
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
