/**
 * Run tests
 *
 *        npm run test:only SecondRow.unit
 *
 * The list of writes that the library may make has one row, so a code path
 * that only a second row reaches would be hidden from every test: the origin of
 * a check that is on the list, the path and the value of a row that is not the
 * first, a check whose row is not the one that the plan is for. These tests
 * give the checks of the list another list, which only tests can do (the
 * writing code never passes one), and show that each decision is made by the
 * code and not by the one row. No tenant and no recording.
 */
import {
  buildSecurityJournalEntry,
  findRevertibleSecurityJournalEntries,
  securityJournalRevertProblem,
  type SecurityJournalEntry,
} from '../Journal';
import type {
  SecurityOrigin,
  SecurityResolvedWrite,
  SecurityWritePlan,
} from '../SecurityTypes';
import {
  ALLOWED_SECURITY_WRITES,
  securityCheckProblem,
  securityRevertProblem,
  securityWritesProblem,
  type SecurityAllowedWrite,
} from './index';

const REAL = ALLOWED_SECURITY_WRITES[0];
/** A row that the library does not have: another check, another path, other values. */
const SECOND: SecurityAllowedWrite = {
  check: 'xx.second',
  path: 'accountlockout.loginFailureCount',
  from: 5,
  to: 10,
};
const OTHER: SecurityAllowedWrite = {
  check: 'xx.third',
  path: 'trees.other',
  from: 'kept',
  to: 'changed',
};
const ROWS: readonly SecurityAllowedWrite[] = [SECOND, OTHER];

const NOT_CUSTOM =
  'A check of a customer layer is never written by the library';
const NOT_CUSTOM_REVERT =
  'A check of a customer layer is never reverted by the library';
const NOT_LISTED =
  'The check is not on the list of checks that the library may write';
const NOT_LISTED_REVERT =
  'The check of this entry is not on the list of checks that the library may write';
const NOT_ALLOWED =
  'A write is not on the list of writes that the library may make';

const set = (path: string, from: unknown, to: unknown) =>
  ({ op: 'set', path, from, to, writes: true }) as SecurityResolvedWrite;
const writesOf = (row: SecurityAllowedWrite) => [
  set(row.path, row.from, row.to),
];

describe('the check of a check alone, with a list that has more than one row', () => {
  const problem = (
    check: string,
    over: {
      origin?: SecurityOrigin | undefined;
      allowed?: readonly SecurityAllowedWrite[] | undefined;
    } = {}
  ) =>
    securityCheckProblem({
      check,
      origin: 'origin' in over ? over.origin : 'frodo',
      allowed: 'allowed' in over ? over.allowed : ROWS,
    });

  it('accepts the check of any row, for the library only', () => {
    expect(problem(SECOND.check)).toBeNull();
    expect(problem(OTHER.check)).toBeNull();
    expect(problem(SECOND.check, { origin: 'custom' })).toBe(NOT_CUSTOM);
    expect(problem(SECOND.check, { origin: undefined })).toBe(NOT_CUSTOM);
  });

  it('refuses a check that has no row in the list it is given, and asks the list of the library when none is given', () => {
    expect(problem('xx.unknown')).toBe(NOT_LISTED);
    expect(problem(REAL.check)).toBe(NOT_LISTED);
    expect(problem(REAL.check, { allowed: undefined })).toBeNull();
    expect(problem(SECOND.check, { allowed: undefined })).toBe(NOT_LISTED);
  });

  it('asks the origin before the list: a check of a layer that is not on the list is a check of a layer', () => {
    expect(problem('xx.unknown', { origin: 'custom' })).toBe(NOT_CUSTOM);
  });
});

describe('the checks of the writes, with a list that has more than one row', () => {
  /** `over` can say `origin: undefined` and `allowed: undefined`, which a default parameter could not tell from a member that is left out. */
  const problem = (
    check: string,
    writes: SecurityResolvedWrite[],
    over: {
      origin?: SecurityOrigin | undefined;
      allowed?: readonly SecurityAllowedWrite[] | undefined;
    } = {}
  ) =>
    securityWritesProblem({
      check,
      origin: 'origin' in over ? over.origin : 'frodo',
      writes,
      allowed: 'allowed' in over ? over.allowed : ROWS,
    });

  it('accepts the writes of a row that is not the first, for the check of that row', () => {
    expect(problem(SECOND.check, writesOf(SECOND))).toBeNull();
    expect(problem(OTHER.check, writesOf(OTHER))).toBeNull();
  });

  it('refuses the check of a customer layer, also for a check that has a row', () => {
    expect(problem(SECOND.check, writesOf(SECOND), { origin: 'custom' })).toBe(
      NOT_CUSTOM
    );
    expect(problem(SECOND.check, writesOf(SECOND), { origin: undefined })).toBe(
      NOT_CUSTOM
    );
  });

  it('reads a row by the check, not by the path: the path of another check is not the row of this one', () => {
    expect(problem(SECOND.check, writesOf(OTHER))).toBe(NOT_ALLOWED);
    expect(problem(OTHER.check, writesOf(SECOND))).toBe(NOT_ALLOWED);
  });

  it('refuses a path or a value that is not the row of the check, strictly', () => {
    expect(problem(SECOND.check, [set('accountlockout.other', 5, 10)])).toBe(
      NOT_ALLOWED
    );
    expect(problem(SECOND.check, [set(SECOND.path, 5, 11)])).toBe(NOT_ALLOWED);
    expect(problem(SECOND.check, [set(SECOND.path, 6, 10)])).toBe(NOT_ALLOWED);
    expect(problem(SECOND.check, [set(SECOND.path, '5', 10)])).toBe(
      NOT_ALLOWED
    );
    expect(problem(SECOND.check, [set(SECOND.path, 5, '10')])).toBe(
      NOT_ALLOWED
    );
  });

  it('refuses a check that is not in the list it is given, a check of the library list included', () => {
    expect(problem('xx.unknown', writesOf(SECOND))).toBe(NOT_LISTED);
    expect(problem(REAL.check, writesOf(REAL))).toBe(NOT_LISTED);
  });

  it('asks the list of the library when no list is given', () => {
    expect(
      problem(REAL.check, writesOf(REAL), { allowed: undefined })
    ).toBeNull();
    expect(
      problem(SECOND.check, writesOf(SECOND), { allowed: undefined })
    ).toBe(NOT_LISTED);
  });

  it('refuses the writes of two rows together for one check, and a write that is not a set', () => {
    expect(
      problem(SECOND.check, [...writesOf(SECOND), ...writesOf(OTHER)])
    ).toBe(NOT_ALLOWED);
    expect(
      problem(SECOND.check, [
        { op: 'remove-values', path: SECOND.path, writes: true },
      ] as SecurityResolvedWrite[])
    ).toBe(NOT_ALLOWED);
  });
});

describe('the checks of the changes of an entry, with a list that has more than one row', () => {
  const revert = (
    check: string,
    changes: { path: string; from: unknown; to: unknown }[],
    over: {
      origin?: SecurityOrigin | undefined;
      allowed?: readonly SecurityAllowedWrite[] | undefined;
    } = {}
  ) =>
    securityRevertProblem({
      check,
      origin: 'origin' in over ? over.origin : 'frodo',
      changes,
      allowed: 'allowed' in over ? over.allowed : ROWS,
    });
  const changeOf = (row: SecurityAllowedWrite) => ({
    path: row.path,
    from: row.from,
    to: row.to,
  });

  it('accepts the changes of a row that is not the first, for the check of that row', () => {
    expect(revert(SECOND.check, [changeOf(SECOND)])).toBeNull();
    expect(revert(OTHER.check, [changeOf(OTHER)])).toBeNull();
  });

  it('refuses the check of a customer layer, also for a check that has a row', () => {
    expect(revert(SECOND.check, [changeOf(SECOND)], { origin: 'custom' })).toBe(
      NOT_CUSTOM_REVERT
    );
    expect(
      revert(SECOND.check, [changeOf(SECOND)], { origin: undefined })
    ).toBe(NOT_CUSTOM_REVERT);
  });

  it('reads a row by the check, and refuses a path or a value that is not its', () => {
    expect(revert(SECOND.check, [changeOf(OTHER)])).toContain('not a write');
    expect(revert(SECOND.check, [{ ...changeOf(SECOND), from: 6 }])).toContain(
      'not a write'
    );
    expect(revert(SECOND.check, [{ ...changeOf(SECOND), to: 11 }])).toContain(
      'not a write'
    );
  });

  it('refuses a check that is not in the list it is given, and asks the list of the library when none is given', () => {
    expect(revert(REAL.check, [changeOf(REAL)])).toBe(NOT_LISTED_REVERT);
    expect(
      revert(REAL.check, [changeOf(REAL)], { allowed: undefined })
    ).toBeNull();
    expect(
      revert(SECOND.check, [changeOf(SECOND)], { allowed: undefined })
    ).toBe(NOT_LISTED_REVERT);
  });
});

describe('the entry of a journal, with a list that has more than one row', () => {
  const plan = (row: SecurityAllowedWrite): SecurityWritePlan => ({
    findingId: 'SEC-XSE-0123ABCD',
    status: 'ready',
    subject: { type: 'authn-settings', id: '/alpha' },
    writes: writesOf(row),
    report: { reversible: true } as SecurityWritePlan['report'],
  });
  const build = (
    row: SecurityAllowedWrite,
    origin: SecurityOrigin | undefined,
    allowed: readonly SecurityAllowedWrite[] | undefined
  ) =>
    buildSecurityJournalEntry({
      finding: { id: 'SEC-XSE-0123ABCD', check: row.check, realm: 'alpha' },
      plan: plan(row),
      id: 'entry-1',
      run: 'run-1',
      status: 'pending',
      now: new Date('2026-12-15T10:20:30.000Z'),
      credential: 'service-account-1',
      versions: { lib: '5.0.0-77', catalogue: '1.0.0' },
      origin,
      allowed,
    });

  it('is built for a row that is not the first, when the origin is the library', () => {
    const built = build(SECOND, 'frodo', ROWS);
    expect(built).toMatchObject({
      entry: {
        check: SECOND.check,
        changes: [{ path: SECOND.path, from: 5, to: 10 }],
      },
    });
  });

  it('is not built for a check of a customer layer, nor for a check that the catalogue does not have', () => {
    expect(build(SECOND, 'custom', ROWS)).toEqual({ reason: NOT_CUSTOM });
    expect(build(SECOND, undefined, ROWS)).toEqual({ reason: NOT_CUSTOM });
  });

  it('is not built for a check that is not in the list it is given, or when no list is given', () => {
    expect(build(SECOND, 'frodo', undefined)).toEqual({ reason: NOT_LISTED });
    expect(build(REAL, 'frodo', ROWS)).toEqual({ reason: NOT_LISTED });
    expect(build(REAL, 'frodo', undefined)).toMatchObject({
      entry: { check: REAL.check },
    });
  });

  describe('and the revert of it', () => {
    const entry = (row: SecurityAllowedWrite): SecurityJournalEntry => ({
      id: `entry-${row.check}`,
      run: 'run-1',
      findingId: 'SEC-XSE-0123ABCD',
      realm: '/alpha',
      check: row.check,
      subject: { type: 'authn-settings', id: '/alpha' },
      status: 'applied',
      timestamp: '2026-12-15T10:20:30.000Z',
      credential: 'service-account-1',
      versions: { lib: '5.0.0-77', catalogue: '1.0.0' },
      changes: [{ path: row.path, from: row.from, to: row.to }],
      reversible: true,
    });

    it('is allowed for the inverse of a row that is not the first, for the library only', () => {
      expect(
        securityJournalRevertProblem(entry(SECOND), 'frodo', ROWS)
      ).toBeNull();
      expect(securityJournalRevertProblem(entry(SECOND), 'custom', ROWS)).toBe(
        NOT_CUSTOM_REVERT
      );
      expect(securityJournalRevertProblem(entry(SECOND), undefined, ROWS)).toBe(
        NOT_CUSTOM_REVERT
      );
    });

    it('asks the list of the library when no list is given', () => {
      expect(securityJournalRevertProblem(entry(SECOND), 'frodo')).toBe(
        NOT_LISTED_REVERT
      );
      expect(securityJournalRevertProblem(entry(REAL), 'frodo')).toBeNull();
    });

    it('selects the entries of a row, with the origin that the catalogue gives to the check of each', () => {
      const journal = {
        schema: 1 as const,
        entries: [entry(SECOND), entry(OTHER), entry(REAL)],
      };
      const origins = new Map<string, SecurityOrigin>([
        [SECOND.check, 'frodo'],
        [OTHER.check, 'custom'],
        [REAL.check, 'frodo'],
      ]);
      const selected = findRevertibleSecurityJournalEntries(
        journal,
        { run: 'run-1' },
        (check) => origins.get(check),
        ROWS
      );
      // OTHER is a customer check, REAL is not in the list that was given
      expect(selected.map((item) => item.check)).toEqual([SECOND.check]);
      expect(
        findRevertibleSecurityJournalEntries(
          journal,
          { run: 'run-1' },
          (check) => origins.get(check)
        ).map((item) => item.check)
      ).toEqual([REAL.check]);
    });
  });
});
