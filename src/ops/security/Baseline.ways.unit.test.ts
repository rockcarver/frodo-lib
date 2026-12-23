/**
 * Run tests
 *
 *        npm run test:only Baseline.ways
 *
 * What a comparison with a baseline makes of the ways of a journey and of what a check read: a new way or a higher risk
 * reopens, fewer ways stay acknowledged, a rename is silent, a change of what was read is marked, and a finding that no
 * check reports any more is resolved, withdrawn or superseded. A unit test over made-up findings and digests.
 */
import {
  acceptSecurityBaseline,
  compareSecurityBaseline,
  validateSecurityBaseline,
  type CompareSecurityBaselineOptions,
} from './Baseline';
import type {
  SecurityBaseline,
  SecurityBaselineFinding,
  SecurityFinding,
  SecuritySubjectData,
} from './SecurityTypes';

const NOW = new Date('2026-12-23T12:00:00.000Z');
const LATER = new Date('2026-12-30T12:00:00.000Z');
const NOT_GATED = 'journey.session-not-gated';
const NO_SUBJECT = 'journey.session-not-gated-no-subject';
const UNBOUND = 'journey.email-link-not-bound';

/** A digest, or a wire: 16 hex digits of a number. */
const D = (value: number): string => value.toString(16).padStart(16, '0');

const finding = (
  name: string = 'login',
  check: string = NOT_GATED,
  overrides: Partial<SecurityFinding> = {}
): SecurityFinding => ({
  component: 'am',
  id: `SEC-JRN-${check}-${name}`,
  realm: 'alpha',
  check,
  subject: { type: 'journey', id: name },
  risk: 'high',
  title: `${check} of ${name}`,
  evidence: {},
  fingerprint: `fingerprint of ${name}`,
  origin: 'frodo',
  mitigation: [],
  ...overrides,
});

/** What was read about the subject of a finding. */
const about = (
  of: SecurityFinding,
  data: Partial<SecuritySubjectData> = {}
): SecuritySubjectData => ({
  component: of.component,
  check: of.check,
  realm: of.realm,
  subject: of.subject,
  ...data,
});

/** A journey with the ways of the wires given, and what was read. */
const ways = (
  of: SecurityFinding,
  wires: number[] = [1, 2],
  read: Record<string, string> = { 'journey:login': D(10) },
  extra: Partial<SecuritySubjectData> = {}
): SecuritySubjectData =>
  about(of, {
    wires: wires.map(D),
    labels: Object.fromEntries(wires.map((wire) => [D(wire), `step ${wire}`])),
    read,
    ...extra,
  });

const compare = (
  current: SecurityFinding[],
  baseline: SecurityBaseline | undefined,
  subjects: SecuritySubjectData[] | undefined,
  options: CompareSecurityBaselineOptions = {}
) =>
  compareSecurityBaseline(current, {
    baseline,
    now: NOW,
    subjects,
    ...options,
  });

/** The baseline of one finding and what was read about it, accepted. */
function accepted(
  of: SecurityFinding = finding(),
  data: SecuritySubjectData = ways(of),
  by: { expires?: string } = {}
): SecurityBaseline {
  return acceptSecurityBaseline(compare([of], undefined, [data]).nextBaseline, {
    id: of.id,
    reason: 'reviewed',
    owner: 'owner',
    now: NOW,
    ...by,
  });
}

const recordOf = (
  baseline: SecurityBaseline,
  of: SecurityFinding = finding()
): SecurityBaselineFinding => baseline.findings[of.id];

/** The status of the one finding of a comparison. */
const only = (result: ReturnType<typeof compare>) => {
  expect(result.findings).toHaveLength(1);
  return result.findings[0];
};

describe('the ways of an acknowledged finding', () => {
  it('are written with its digest, under the fingerprint that the record has', () => {
    const record = recordOf(
      compare([finding()], undefined, [ways(finding())]).nextBaseline
    );
    expect(record.ways).toEqual({
      fingerprint: 'fingerprint of login',
      wires: [D(1), D(2)],
    });
    expect(record.read).toEqual({ 'journey:login': D(10) });
  });

  it('keep it acknowledged when only the fingerprint changes, as after a rename', () => {
    const renamed = finding('login', NOT_GATED, { fingerprint: 'another' });
    const result = compare([renamed], accepted(), [ways(renamed)]);
    expect(only(result)).toMatchObject({
      status: 'acknowledged',
      fails: false,
    });
    expect(only(result)).not.toHaveProperty('reduced');
    expect(recordOf(result.nextBaseline)).toMatchObject({
      status: 'acknowledged',
      fingerprint: 'another',
      ways: { fingerprint: 'another', wires: [D(1), D(2)] },
    });
  });

  it('reopen it when there is a new one, name its steps, and drop the acknowledgement', () => {
    const result = compare([finding()], accepted(), [
      ways(finding(), [1, 2, 3, 4]),
    ]);
    expect(only(result)).toMatchObject({
      status: 'reopened',
      fails: true,
      newSteps: ['step 3', 'step 4'],
    });
    const record = recordOf(result.nextBaseline);
    expect(record.status).toBe('open');
    expect(record).not.toHaveProperty('acknowledgement');
    expect(record.ways.wires).toEqual([D(1), D(2), D(3), D(4)]);
  });

  it('are reduced when some are gone: it stays acknowledged, and what comes back after an update is new', () => {
    const result = compare([finding()], accepted(), [ways(finding(), [1])]);
    expect(only(result)).toMatchObject({
      status: 'acknowledged',
      reduced: true,
    });
    expect(recordOf(result.nextBaseline).ways.wires).toEqual([D(1)]);
    const back = compare([finding()], result.nextBaseline, [ways(finding())]);
    expect(only(back)).toMatchObject({
      status: 'reopened',
      newSteps: ['step 2'],
    });
  });

  it('reopen one that was never accepted too, and keep it known when nothing is new', () => {
    const open = compare([finding()], undefined, [
      ways(finding()),
    ]).nextBaseline;
    expect(
      only(compare([finding()], open, [ways(finding(), [1, 2, 3])])).status
    ).toBe('reopened');
    expect(
      only(
        compare([finding('login', NOT_GATED, { fingerprint: 'x' })], open, [
          ways(finding()),
        ])
      ).status
    ).toBe('known');
  });

  it('are not compared when a side has none: the fingerprint decides', () => {
    const changed = finding('login', NOT_GATED, { fingerprint: 'another' });
    for (const subjects of [
      [about(changed, { read: { 'journey:login': D(10) } })],
      undefined,
    ])
      expect(only(compare([changed], accepted(), subjects)).status).toBe(
        'reopened'
      );
    // a record without ways, and ways now
    const old = accepted(finding(), about(finding()));
    expect(only(compare([changed], old, [ways(changed)])).status).toBe(
      'reopened'
    );
  });

  it('that an older version left behind, under another fingerprint than the record has, are not compared', () => {
    const baseline = accepted();
    // an older version rewrote the record and kept the members that it did not know
    recordOf(baseline).fingerprint = 'another';
    const changed = finding('login', NOT_GATED, { fingerprint: 'another' });
    const result = compare([changed], baseline, [ways(changed, [1, 2, 3])]);
    expect(only(result).status).toBe('acknowledged');
    expect(only(result)).not.toHaveProperty('newSteps');
  });
});

describe('what reopens whatever the ways are', () => {
  it('is a higher risk, and not a lower one', () => {
    for (const [risk, status] of [
      ['critical', 'reopened'],
      ['medium', 'acknowledged'],
    ] as const) {
      const now = finding('login', NOT_GATED, { risk });
      expect(only(compare([now], accepted(), [ways(now)])).status).toBe(status);
    }
  });

  it('is an expired acknowledgement or a finding that was marked mitigated', () => {
    const baseline = accepted(finding(), ways(finding()), {
      expires: '2026-12-25',
    });
    expect(
      only(compare([finding()], baseline, [ways(finding())], { now: LATER }))
        .status
    ).toBe('reopened');
    const mitigated = accepted();
    recordOf(mitigated).status = 'mitigated';
    expect(
      only(compare([finding()], mitigated, [ways(finding())])).status
    ).toBe('reopened');
  });
});

describe('what a check read since the finding was accepted', () => {
  const read = { 'journey:login': D(10), 'node:a': D(11), 'script:s': D(12) };
  const data = (changes: Record<string, string> = {}) =>
    ways(finding(), [1, 2], { ...read, ...changes });
  const base = () => accepted(finding(), data());

  it('marks it changed, by the keys that differ, and keeps the mark until it is accepted again', () => {
    const changed = compare([finding()], base(), [
      data({ 'script:s': D(13), 'node:a': D(14) }),
    ]);
    expect(only(changed)).toMatchObject({
      status: 'acknowledged',
      changed: ['node:a', 'script:s'],
    });
    expect(recordOf(changed.nextBaseline)).toMatchObject({
      changed: ['node:a', 'script:s'],
      read: { ...read, 'script:s': D(13), 'node:a': D(14) },
    });
    // changed back: the mark stays, as something was changed after the review
    const back = compare([finding()], changed.nextBaseline, [data()]);
    expect(only(back).changed).toEqual(['node:a', 'script:s']);
    const again = acceptSecurityBaseline(back.nextBaseline, {
      id: finding().id,
      reason: 'reviewed',
      owner: 'owner',
      now: NOW,
    });
    expect(recordOf(again)).not.toHaveProperty('changed');
    expect(only(compare([finding()], again, [data()]))).not.toHaveProperty(
      'changed'
    );
  });

  it('marks nothing any more on a record that is reopened', () => {
    const marked = compare([finding()], base(), [data({ 'node:a': D(14) })]);
    expect(recordOf(marked.nextBaseline).changed).toEqual(['node:a']);
    const result = compare([finding()], marked.nextBaseline, [
      ways(finding(), [1, 2, 3], { ...read, 'node:a': D(14) }),
    ]);
    expect(only(result).status).toBe('reopened');
    expect(only(result)).not.toHaveProperty('changed');
    expect(recordOf(result.nextBaseline)).not.toHaveProperty('changed');
  });

  it('marks a key that is read no more, and says nothing of one that is read now and was not before', () => {
    const fewer = compare([finding()], base(), [
      ways(finding(), [1, 2], { 'journey:login': D(10), 'node:a': D(11) }),
    ]);
    expect(only(fewer).changed).toEqual(['script:s']);
    const more = compare([finding()], base(), [data({ 'node:b': D(15) })]);
    expect(only(more)).not.toHaveProperty('changed');
  });

  it('marks nothing on a finding that was not accepted', () => {
    const open = compare([finding()], undefined, [data()]).nextBaseline;
    const result = compare([finding()], open, [data({ 'node:a': D(20) })]);
    expect(only(result).status).toBe('known');
    expect(only(result)).not.toHaveProperty('changed');
    expect(recordOf(result.nextBaseline)).not.toHaveProperty('changed');
  });
});

describe('a record whose digest cannot be made now', () => {
  it('is left as it is, while the rules report the finding', () => {
    const baseline = accepted();
    const unreadable = finding('login', NOT_GATED, {
      fingerprint: 'another',
      risk: 'critical',
    });
    for (const subjects of [
      [about(unreadable, { wires: [D(1), D(2), D(3)] })],
      [],
    ]) {
      const result = compare([unreadable], baseline, subjects);
      expect(only(result).status).toBe('reopened');
      expect(Object.values(result.nextBaseline.findings)).toEqual([
        recordOf(baseline),
      ]);
      // and it is acknowledged again when it can be read again
      expect(
        only(compare([finding()], result.nextBaseline, [ways(finding())]))
          .status
      ).toBe('acknowledged');
    }
  });

  it('is written from the finding when no subject data is given at all, and keeps its digest', () => {
    const result = compare([finding()], accepted(), undefined, {
      now: LATER,
    });
    expect(recordOf(result.nextBaseline)).toMatchObject({
      lastSeen: '2026-12-30',
      read: { 'journey:login': D(10) },
      ways: { wires: [D(1), D(2)] },
    });
  });

  it('is so for two entries of one identity that say different things', () => {
    const baseline = accepted();
    const result = compare([finding()], baseline, [
      ways(finding()),
      ways(finding(), [1, 2, 3]),
    ]);
    expect(only(result).status).toBe('acknowledged');
    expect(recordOf(result.nextBaseline)).toEqual(recordOf(baseline));
  });
});

describe('a record that was written before records held ways', () => {
  const old = () => accepted(finding(), about(finding()));

  it('is compared by its fingerprint, then takes in the ways and the digests of now, and is listed once if it has more than one way', () => {
    const result = compare([finding()], old(), [
      ways(
        finding(),
        [1, 2, 3],
        { 'journey:login': D(10) },
        { multipleWays: true }
      ),
    ]);
    expect(only(result).status).toBe('acknowledged');
    expect(result.multipleWays).toEqual([finding().id]);
    expect(recordOf(result.nextBaseline)).toMatchObject({
      status: 'acknowledged',
      ways: { wires: [D(1), D(2), D(3)] },
      read: { 'journey:login': D(10) },
    });
    const next = compare([finding()], result.nextBaseline, [
      ways(
        finding(),
        [1, 2, 3],
        { 'journey:login': D(10) },
        { multipleWays: true }
      ),
    ]);
    expect(next.multipleWays).toEqual([]);
  });

  it('is not listed for one way, when it was not accepted, or when it is reopened', () => {
    expect(compare([finding()], old(), [ways(finding())]).multipleWays).toEqual(
      []
    );
    const open = compare([finding()], undefined, [
      about(finding()),
    ]).nextBaseline;
    const several = ways(finding(), [1, 2, 3], {}, { multipleWays: true });
    expect(compare([finding()], open, [several]).multipleWays).toEqual([]);
    const changed = finding('login', NOT_GATED, { fingerprint: 'another' });
    expect(compare([changed], old(), [{ ...several }]).multipleWays).toEqual(
      []
    );
  });
});

describe('a record that no finding is about any more', () => {
  const evaluatedChecks = [NOT_GATED, NO_SUBJECT, UNBOUND];
  const gone = (
    baseline: SecurityBaseline,
    subjects: SecuritySubjectData[] | undefined,
    options: CompareSecurityBaselineOptions = {},
    current: SecurityFinding[] = []
  ) => compare(current, baseline, subjects, { evaluatedChecks, ...options });
  const outcome = (result: ReturnType<typeof compare>) =>
    result.gone.map((record) => record.gone.outcome);

  it('is withdrawn when every digest that it holds is the same now', () => {
    const result = gone(accepted(), [
      about(finding(), { read: { 'journey:login': D(10), 'node:new': D(1) } }),
    ]);
    expect(outcome(result)).toEqual(['withdrawn']);
    expect(result.summary).toMatchObject({ withdrawn: 1, resolved: 0 });
    expect(recordOf(result.nextBaseline).gone).toEqual({
      outcome: 'withdrawn',
      date: '2026-12-23',
    });
    expect(result.gone[0]).toMatchObject({
      id: finding().id,
      status: 'acknowledged',
    });
  });

  it.each([
    [
      'a digest differs',
      [about(finding(), { read: { 'journey:login': D(9) } })],
    ],
    ['a key is read no more', [about(finding(), { read: {} })]],
    ['the subject is not there', []],
  ])('is resolved when %s', (_why, subjects) => {
    expect(outcome(gone(accepted(), subjects))).toEqual(['resolved']);
  });

  it('is resolved when it holds no digest', () => {
    expect(
      outcome(gone(accepted(finding(), about(finding())), [about(finding())]))
    ).toEqual(['resolved']);
  });

  it('is neither when it cannot be told: the subject is there and has no digest, or no subject data is given', () => {
    for (const subjects of [[about(finding())], undefined]) {
      const result = gone(accepted(), subjects);
      expect(result.gone).toEqual([]);
      expect(result.summary).toMatchObject({ resolved: 0, withdrawn: 0 });
      expect(recordOf(result.nextBaseline)).not.toHaveProperty('gone');
    }
  });

  it('is superseded when another bundled journey check now reports the journey, which points back to it', () => {
    const other = finding('login', UNBOUND);
    const result = gone(accepted(), [ways(other)], {}, [other]);
    expect(outcome(result)).toEqual(['superseded']);
    expect(result.gone[0].gone.check).toBe(UNBOUND);
    expect(only(result)).toMatchObject({
      status: 'new',
      supersedes: [finding().id],
    });
  });

  it('waits, and is not superseded, while the digest of its subject cannot be made', () => {
    const other = finding('login', UNBOUND);
    const baseline = accepted();
    // the subject is there and has no digest, or nothing at all is said of it
    for (const subjects of [[about(finding()), ways(other)], undefined]) {
      const result = gone(baseline, subjects, {}, [other]);
      expect(result.gone).toEqual([]);
      expect(only(result)).not.toHaveProperty('supersedes');
      expect(recordOf(result.nextBaseline)).toEqual(recordOf(baseline));
    }
  });

  it.each([
    ['a custom check', finding('login', 'acme.journey', { origin: 'custom' })],
    ['a check that is no journey check', finding('login', 'oauth2.pkce')],
    ['another journey', finding('other', UNBOUND)],
    ['another realm', finding('login', UNBOUND, { realm: 'bravo' })],
  ])('is not superseded by %s', (_what, other) => {
    const result = gone(accepted(), [], {}, [other]);
    expect(outcome(result)).toEqual(['resolved']);
    expect(only(result)).not.toHaveProperty('supersedes');
  });

  it('is not superseded by a finding that was known before', () => {
    const other = finding('login', NO_SUBJECT);
    const baseline = acceptSecurityBaseline(
      compare([finding(), other], undefined, [ways(finding()), ways(other)])
        .nextBaseline,
      { id: finding().id, reason: 'reviewed', owner: 'owner', now: NOW }
    );
    const result = gone(baseline, [ways(other)], {}, [other]);
    expect(outcome(result)).toEqual(['resolved']);
  });

  it('keeps what it was said to be, also when the journey is changed later', () => {
    const first = gone(accepted(), [
      about(finding(), { read: { 'journey:login': D(10) } }),
    ]);
    const later = gone(
      first.nextBaseline,
      [about(finding(), { read: { 'journey:login': D(99) } })],
      { now: LATER }
    );
    expect(outcome(later)).toEqual(['withdrawn']);
    expect(recordOf(later.nextBaseline).gone.date).toBe('2026-12-23');
  });

  it('is pruned when it is resolved or superseded, and kept when it is withdrawn', () => {
    const names = ['resolved', 'withdrawn', 'superseded'];
    const findings = names.map((name) => finding(name));
    const baseline = compare(
      findings,
      undefined,
      findings.map((one) => ways(one))
    ).nextBaseline;
    const other = finding('superseded', UNBOUND);
    const result = gone(
      baseline,
      [
        about(finding('withdrawn'), { read: { 'journey:login': D(10) } }),
        ways(other),
      ],
      { prune: true },
      [other]
    );
    expect(outcome(result).sort()).toEqual(names.sort());
    expect(
      Object.values(result.nextBaseline.findings)
        .map((record) => `${record.check} ${record.subject.id}`)
        .sort()
    ).toEqual([`${UNBOUND} superseded`, `${NOT_GATED} withdrawn`].sort());
  });

  it('is not marked for a check that was not evaluated', () => {
    const result = gone(accepted(), [], { evaluatedChecks: [UNBOUND] });
    expect(result.gone).toEqual([]);
    expect(recordOf(result.nextBaseline)).not.toHaveProperty('gone');
  });

  describe('and that comes back', () => {
    const marked = (subjects: SecuritySubjectData[]) =>
      gone(accepted(), subjects).nextBaseline;

    it('is reopened after it was resolved', () => {
      const result = gone(marked([]), [ways(finding())], { now: LATER }, [
        finding(),
      ]);
      expect(only(result).status).toBe('reopened');
      expect(recordOf(result.nextBaseline)).not.toHaveProperty('gone');
    });

    it('is as before after it was withdrawn', () => {
      const result = gone(
        marked([about(finding(), { read: { 'journey:login': D(10) } })]),
        [ways(finding())],
        { now: LATER },
        [finding()]
      );
      expect(only(result).status).toBe('acknowledged');
      expect(recordOf(result.nextBaseline)).not.toHaveProperty('gone');
    });

    it.each([
      ['resolved', [], 'open'],
      [
        'withdrawn',
        [about(finding(), { read: { 'journey:login': D(10) } })],
        'acknowledged',
      ],
    ])(
      'while its digest cannot be made, after it was %s, no longer says that it is gone',
      (_outcome, subjects, status) => {
        const result = gone(
          marked(subjects),
          [about(finding())],
          { now: LATER },
          [finding()]
        );
        const record = recordOf(result.nextBaseline);
        expect(record).not.toHaveProperty('gone');
        expect(record.status).toBe(status);
        expect(record.read).toEqual({ 'journey:login': D(10) });
        // what was accepted before it was resolved is not accepted any more
        expect('acknowledgement' in record).toBe(status === 'acknowledged');
        // and it can be accepted while the read fails
        const again = acceptSecurityBaseline(result.nextBaseline, {
          id: finding().id,
          reason: 'reviewed',
          owner: 'owner',
          now: LATER,
        });
        expect(
          only(compare([finding()], again, [ways(finding())])).status
        ).toBe('acknowledged');
      }
    );

    it('is not reopened when an older version has seen it since it was marked', () => {
      const baseline = marked([]);
      recordOf(baseline).lastSeen = '2026-12-24';
      const result = gone(baseline, [ways(finding())], { now: LATER }, [
        finding(),
      ]);
      expect(only(result).status).toBe('acknowledged');
      expect(recordOf(result.nextBaseline)).not.toHaveProperty('gone');
    });
  });
});

describe('a record whose new members are damaged', () => {
  const damaged: [string, unknown][] = [
    ['ways', 'x'],
    ['ways', { wires: [D(1)] }],
    ['ways', { fingerprint: 'f', wires: D(1) }],
    ['ways', { fingerprint: 'f', wires: ['x'] }],
    ['ways', { fingerprint: 'f', wires: new Array(1) }],
    ['read', ['x']],
    ['read', { a: 'x' }],
    ['changed', 'x'],
    ['changed', [1]],
    ['gone', 'resolved'],
    ['gone', { outcome: 'fixed', date: '2026-12-23' }],
    ['gone', { outcome: 'resolved', date: 'yesterday' }],
    ['gone', { outcome: 'superseded', date: '2026-12-23', check: 7 }],
  ];

  it.each(damaged)('is refused: %s %j', (member, value) => {
    const baseline = accepted();
    (recordOf(baseline) as unknown as Record<string, unknown>)[member] = value;
    expect(() => validateSecurityBaseline(baseline)).toThrow(
      `The member \`${member}\` of the baseline record ${finding().id} is not valid`
    );
  });
});
