/**
 * Run tests
 *
 *        npm run test:only -- src/ops/security/Dates.unit
 *
 * Date-bound risk: a risk rises on the day of its step, a baseline reopens once
 * for each step and never daily, an accepted risk ends when a step raises it,
 * and an as-of run previews a day and writes nothing. Hermetic: no tenant, no
 * recording, the clock is the `now` of each call.
 */
import { execFileSync } from 'node:child_process';
import { isolatedChildEnv } from '../../../test/support/runWorkers';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { validateSecurityBaseline } from './Baseline';
import { securityDayOf } from './Days';
import { findSecurityFinding } from './Find';
import {
  acceptBaseline,
  scanSecurity,
  type ScanSecurityOptions,
} from './SecurityOps';
import type {
  SecurityBaseline,
  SecurityCatalogueDocument,
  SecurityProfile,
  SecuritySourceName,
} from './SecurityTypes';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
});
const CHECK = 'oauth2.access-token-signing-quantum-vulnerable';

/** A provider that signs its client-side access tokens with RSA. */
const provider = (algorithm = 'RS256') => ({
  coreOAuth2Config: { statelessTokensEnabled: true },
  advancedOAuth2Config: { tokenSigningAlgorithm: algorithm },
});

const readSource = (name: SecuritySourceName) =>
  name === 'oauth2-provider' ? provider() : [];

const day = (date: string) => new Date(`${date}T12:00:00.000Z`);

const scan = (date: string, more: Partial<ScanSecurityOptions> = {}) =>
  scanSecurity({
    state,
    realm: 'alpha',
    versions,
    checks: [CHECK],
    now: day(date),
    readSource,
    ...more,
  });

const recordsOf = (baseline: SecurityBaseline) =>
  Object.values(baseline.findings);

describe('a dated finding', () => {
  it('says its schedule and the next step, and its record holds the next step and not the day', async () => {
    const report = await scan('2026-12-26');
    expect(report.findings).toEqual([
      expect.objectContaining({
        check: CHECK,
        risk: 'info',
        schedule: {
          name: 'signatures',
          next: { on: '2031-01-01', risk: 'medium' },
        },
      }),
    ]);
    expect(report).toMatchObject({
      evaluatedOn: '2026-12-26',
      preview: false,
      profile: { id: 'nist', origin: 'frodo' },
      upcoming: [
        { on: '2031-01-01', risk: 'medium', findings: 1 },
        { on: '2036-01-01', risk: 'high', findings: 1 },
      ],
      exitCode: 0,
    });
    expect(recordsOf(report.nextBaseline)).toEqual([
      expect.objectContaining({
        risk: 'info',
        next: { on: '2031-01-01', risk: 'medium' },
      }),
    ]);
    expect(report.nextBaseline.profile).toEqual({
      id: 'nist',
      sha256: report.profile.sha256,
    });
    const text = JSON.stringify(report.nextBaseline);
    expect(text).not.toContain('evaluatedOn');
    validateSecurityBaseline(report.nextBaseline);
  });

  it('keeps the same file on every day before a step: no daily change', async () => {
    const first = (await scan('2026-12-26')).nextBaseline;
    const later = await scan('2030-12-31', { baseline: first });
    expect(later.findings[0].status).toBe('known');
    expect(later.nextBaseline.findings).toEqual({
      [Object.keys(first.findings)[0]]: {
        ...recordsOf(first)[0],
        lastSeen: '2030-12-31',
      },
    });
    expect(later.findings[0].fingerprint).toBe(recordsOf(first)[0].fingerprint);
  });

  it('reopens once at each step, and fails a scan only when its risk reaches failOn', async () => {
    let baseline = (await scan('2026-12-26')).nextBaseline;
    const run = async (date: string, failOn = 'high' as const) => {
      const report = await scan(date, { baseline, failOn });
      return {
        report,
        row: [
          report.findings[0].risk,
          report.findings[0].status,
          report.exitCode,
        ],
      };
    };
    const at2031 = await run('2031-01-01');
    expect(at2031.row).toEqual(['medium', 'reopened', 0]);
    expect(at2031.report.findings[0]).toMatchObject({
      dated: '2031-01-01',
      schedule: {
        name: 'signatures',
        since: '2031-01-01',
        next: { on: '2036-01-01', risk: 'high' },
      },
    });
    // the same every day until the baseline is updated
    expect((await run('2031-03-01')).row).toEqual(['medium', 'reopened', 0]);
    expect((await run('2031-01-01', 'medium' as never)).row).toEqual([
      'medium',
      'reopened',
      1,
    ]);
    baseline = at2031.report.nextBaseline;
    expect((await run('2031-01-02')).row).toEqual(['medium', 'known', 0]);
    const at2036 = await run('2036-01-01');
    expect(at2036.row).toEqual(['high', 'reopened', 1]);
    expect(at2036.report.findings[0].dated).toBe('2036-01-01');
    baseline = at2036.report.nextBaseline;
    expect(recordsOf(baseline)[0].next).toBeUndefined();
    const after = await run('2036-01-02');
    expect(after.row).toEqual(['high', 'known', 0]);
    expect(after.report.upcoming).toEqual([]);
    expect(after.report.findings[0].dated).toBeUndefined();
  });

  it('ends an acceptance when a step raises its risk, and does not accept a risk whose step has passed', async () => {
    const first = (await scan('2026-12-26')).nextBaseline;
    const accept = (baseline: SecurityBaseline, date: string) =>
      acceptBaseline({
        state,
        baseline,
        check: CHECK,
        reason: 'planned',
        owner: 'owner',
        expires: '2040-01-01',
        now: day(date),
      });
    const accepted = accept(first, '2026-12-26');
    const before = await scan('2030-12-31', { baseline: accepted });
    expect(before.findings[0].status).toBe('acknowledged');
    const after = await scan('2031-01-01', { baseline: accepted });
    expect(after.findings[0].status).toBe('reopened');
    expect(recordsOf(after.nextBaseline)[0]).toMatchObject({
      status: 'open',
      risk: 'medium',
    });
    expect(recordsOf(after.nextBaseline)[0].acknowledgement).toBeUndefined();
    // the step of the record has passed: the baseline is compared first
    expect(() => accept(first, '2031-01-01')).toThrow(
      'The risk of a record rose on 2031-01-01'
    );
    expect(() => accept(after.nextBaseline, '2031-01-01')).not.toThrow();
  });

  it('refuses a baseline whose next step is damaged', async () => {
    const baseline = (await scan('2026-12-26')).nextBaseline;
    for (const next of [
      { on: 'soon', risk: 'medium' },
      { on: '2031-01-01', risk: 'severe' },
      { on: '2031-01-01' },
      'soon',
    ]) {
      const damaged = structuredClone(baseline);
      (recordsOf(damaged)[0] as unknown as Record<string, unknown>).next = next;
      expect(() => validateSecurityBaseline(damaged)).toThrow(
        'The member `next`'
      );
    }
  });
});

describe('a day', () => {
  // the machines of the pipeline run in UTC, so a far zone is set for a process of its own
  it.each([
    ['Pacific/Kiritimati', '2030-12-31T12:00:00Z', '2030-12-31', 1],
    ['Pacific/Pago_Pago', '2031-01-01T05:00:00Z', '2031-01-01', 31],
  ])(
    'is the UTC day in %s, where the local date is another',
    (zone, instant, expected, localDate) => {
      const script = `const day = ${securityDayOf.toString()};
        const at = new Date(${JSON.stringify(instant)});
        process.stdout.write(day(at) + ' ' + at.getDate());`;
      const output = execFileSync(process.execPath, ['-e', script], {
        env: { ...isolatedChildEnv(), TZ: zone },
        encoding: 'utf8',
      });
      expect(output).toBe(`${expected} ${localDate}`);
    }
  );
});

describe('an as-of run', () => {
  it('reports the risks of that day and its exit code, and makes no next baseline', async () => {
    const report = await scan('2026-12-26', { asOf: '2036-01-01' });
    expect(report).toMatchObject({
      evaluatedOn: '2036-01-01',
      preview: true,
      exitCode: 1,
      upcoming: [],
    });
    expect(report.findings[0]).toMatchObject({ risk: 'high' });
    expect(Object.hasOwn(report, 'nextBaseline')).toBe(false);
  });

  it('reads the expiry of an acceptance at that day, and changes no baseline that it is given', async () => {
    const first = (await scan('2026-12-26')).nextBaseline;
    const accepted = acceptBaseline({
      state,
      baseline: first,
      check: CHECK,
      reason: 'planned',
      owner: 'owner',
      now: day('2026-12-26'),
    });
    const copy = structuredClone(accepted);
    const today = await scan('2026-12-26', { baseline: accepted });
    expect(today.findings[0].status).toBe('acknowledged');
    const ahead = await scan('2026-12-26', {
      baseline: accepted,
      asOf: '2027-06-01',
    });
    expect(ahead.findings[0].status).toBe('reopened');
    expect(accepted).toEqual(copy);
  });

  it('refuses a day before today before any source is read', async () => {
    let reads = 0;
    await expect(
      scan('2026-12-26', {
        asOf: '2026-12-25',
        readSource: () => {
          reads++;
          return {};
        },
      })
    ).rejects.toThrow('is before today');
    expect(reads).toBe(0);
  });
});

describe('a finding that is found by its id', () => {
  const find = async (more: Record<string, unknown> = {}) => {
    const scanned = await scan('2026-12-26');
    return findSecurityFinding({
      id: scanned.findings[0].id,
      realm: 'alpha',
      versions,
      now: day('2026-12-26'),
      readSource,
      state,
      ...more,
    });
  };

  it('says the profile, the day and the next step', async () => {
    const result = await find();
    expect(result).toMatchObject({
      status: 'found',
      evaluatedOn: '2026-12-26',
      preview: false,
      profile: { id: 'nist' },
    });
    expect(result.findings[0].schedule).toEqual({
      name: 'signatures',
      next: { on: '2031-01-01', risk: 'medium' },
    });
  });

  it('reads the expiry of an acceptance at the day that it previews', async () => {
    const accepted = acceptBaseline({
      state,
      baseline: (await scan('2026-12-26')).nextBaseline,
      check: CHECK,
      reason: 'planned',
      owner: 'owner',
      now: day('2026-12-26'),
    });
    const today = await find({ baseline: accepted });
    expect(today.findings[0].status).toBe('acknowledged');
    const later = await find({ baseline: accepted, asOf: '2027-06-01' });
    expect(later.findings[0].status).toBe('reopened');
  });

  it('can be previewed and read under another profile', async () => {
    const preview = await find({ asOf: '2031-01-01' });
    expect(preview).toMatchObject({
      preview: true,
      evaluatedOn: '2031-01-01',
    });
    expect(preview.findings[0].risk).toBe('medium');
    const strict = await find({ profile: 'pqc-strict' });
    expect(strict.profile.id).toBe('pqc-strict');
    expect(strict.findings[0].risk).toBe('medium');
  });
});

describe('dates of a customer layer and of a profile', () => {
  const layer = (
    more: Partial<SecurityCatalogueDocument> = {}
  ): SecurityCatalogueDocument => ({
    schema: 1,
    catalogue: 'cust',
    namespace: 'xx',
    checks: [],
    ...more,
  });

  it('ends the dates of a check that a layer overrides, and says so', async () => {
    const report = await scan('2036-01-01', {
      layers: [layer({ override: { [CHECK]: { risk: 'high' } } })],
    });
    expect(report.findings[0]).toMatchObject({ risk: 'high' });
    expect(report.findings[0].schedule).toBeUndefined();
    expect(report.upcoming).toEqual([]);
    expect(report.catalogue.overridden).toEqual([
      {
        id: CHECK,
        layer: 'cust',
        oldRisk: 'high',
        newRisk: 'high',
        endsSchedule: 'signatures',
      },
    ]);
  });

  it('applies the dates of a profile, and compares a record of another profile by its risk', async () => {
    const strict: SecurityProfile = {
      kind: 'profile',
      schema: 1,
      profile: 'acme.early',
      title: 'Earlier',
      requires: { lib: NEWEST_VERSION },
      schedules: {
        signatures: [
          { risk: 'info' },
          { from: '2029-01-01', risk: 'critical' },
        ],
      },
    };
    const first = (await scan('2026-12-26')).nextBaseline;
    const report = await scan('2029-01-01', {
      baseline: first,
      profile: strict,
    });
    expect(report.findings[0]).toMatchObject({
      risk: 'critical',
      status: 'reopened',
      dated: '2029-01-01',
    });
    expect(report.profile).toMatchObject({ id: 'acme.early', notRun: [] });
    expect(report.nextBaseline.profile).toEqual({
      id: 'acme.early',
      sha256: report.profile.sha256,
    });
  });

  it('judges no journey record when a profile leaves out one of the journey checks', async () => {
    const baseline: SecurityBaseline = {
      schema: 1,
      findings: {
        old: {
          component: 'am',
          realm: '/alpha',
          check: 'journey.session-not-gated',
          subject: { type: 'journey', id: 'login' },
          risk: 'critical',
          fingerprint: '0123456789ab',
          status: 'open',
          firstSeen: '2026-12-01',
          lastSeen: '2026-12-01',
        },
      },
    };
    const run = (profile?: SecurityProfile) =>
      scanSecurity({
        state,
        realm: 'alpha',
        versions,
        now: day('2026-12-26'),
        families: ['JRN'],
        baseline,
        profile,
        // the realm has no journey any more
        readSource: () => [],
      });
    // every journey check ran, so the record of the journey that is gone is resolved
    expect((await run()).gone.map((record) => record.gone.outcome)).toEqual([
      'resolved',
    ]);
    // the check that is left out could be the one that reports the journey now
    const narrowed = await run({
      kind: 'profile',
      schema: 1,
      profile: 'acme.journeys',
      title: 'Without the email link check',
      requires: { lib: NEWEST_VERSION },
      select: { exclude: ['journey.email-link-not-bound'] },
    });
    expect(narrowed.profile.notRun).toEqual(['journey.email-link-not-bound']);
    expect(narrowed.gone).toEqual([]);
    expect(narrowed.nextBaseline.findings.old).toEqual(baseline.findings.old);
  });

  it('keeps the records of checks that a profile leaves out, and judges no journey record without them all', async () => {
    const first = (await scan('2026-12-26')).nextBaseline;
    const report = await scanSecurity({
      state,
      realm: 'alpha',
      versions,
      now: day('2026-12-26'),
      profile: {
        kind: 'profile',
        schema: 1,
        profile: 'acme.sessions',
        title: 'Sessions only',
        requires: { lib: NEWEST_VERSION },
        select: { families: ['SES'] },
      },
      baseline: first,
      pruneBaseline: true,
      readSource: () => ({ dynamic: { maxIdleTime: 15 } }),
    });
    expect(report.profile.notRun).toContain(CHECK);
    expect(Object.keys(report.nextBaseline.findings)).toEqual(
      Object.keys(first.findings)
    );
  });
});
