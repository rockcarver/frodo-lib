/**
 * Run tests
 *
 *        npm run test:only Baseline.identity.unit
 *
 * A baseline matches a finding by its identity (its component, check, realm,
 * subject type and subject id), and the id that a scan prints is a handle: the
 * label that a record is filed under, never read for what it means. What that
 * does to a comparison, to `accept` and to the check of a baseline file, and
 * what it must not do when the file or the findings are hostile. Pure
 * functions, no tenant. The order of the records is the order of the UTF-16
 * code units of their keys: run this file under `LANG=C` and under a German
 * locale, the answers are the same.
 */
import { withPollutedPrototypes } from '../../test/utils/SecurityLoopbackKit';
import { FrodoError } from '../FrodoError';
import {
  acceptSecurityBaseline,
  compareSecurityBaseline,
  validateSecurityBaseline,
} from './Baseline';
import { securityFindingIdentity, securityRecordIdentity } from './Identity';
import type {
  SecurityBaseline,
  SecurityBaselineFinding,
  SecurityFinding,
} from './SecurityTypes';

const NOW = new Date('2026-12-08T12:00:00.000Z');

const FINDING_NOT_FOR_BASELINE =
  'A finding cannot be put in a baseline: it has no component, no check, no id, no subject, or a realm that does not fit its component';
const NO_SUBJECT =
  'A baseline record has no subject: it needs the type and the id of what it is about, both as text';
const ONE_FINDING_TWICE =
  'Two baseline records are about the same finding: they have the same component, check, realm, subject type and subject id';
const WITHOUT_COMPONENT =
  'The baseline was written before findings carried a component, so it cannot be used; create it again, and accept again the findings it had accepted';

/** A finding of Access Management in realm alpha; `n` makes its subject, and so its identity, its own. */
const finding = (
  n: number | string,
  over: Partial<SecurityFinding> = {}
): SecurityFinding => ({
  component: 'am',
  id: `SEC-ATH-${String(n).padStart(8, '0')}`,
  realm: '/alpha',
  check: 'authn.lockout-disabled',
  subject: { type: 'authn-settings', id: `subject-${n}` },
  risk: 'high',
  title: 'Lockout is off',
  evidence: {},
  fingerprint: 'fingerprint-1',
  origin: 'frodo',
  mitigation: [
    {
      level: 1,
      strategy: 'manual',
      summary: 'review it',
      params: {},
      steps: [],
      reversible: true,
    },
  ],
  ...over,
});

/** A finding of Identity Management: it has no realm. */
const idm = (
  n: number | string,
  over: Partial<SecurityFinding> = {}
): SecurityFinding => {
  const { realm: _realm, ...rest } = finding(n);
  void _realm;
  return {
    ...rest,
    component: 'idm',
    id: `SEC-IDM-${String(n).padStart(8, '0')}`,
    check: 'idm.access-policy',
    subject: { type: 'idm-access-rule', id: `rule-${n}` },
    ...over,
  };
};

const baselineOf = (
  findings: SecurityFinding[],
  now: Date = NOW
): SecurityBaseline => compareSecurityBaseline(findings, { now }).nextBaseline;

const accept = (baseline: SecurityBaseline, id: string): SecurityBaseline =>
  acceptSecurityBaseline(baseline, {
    id,
    reason: 'reviewed',
    owner: 'owner',
    now: NOW,
  });

const statuses = (result: { findings: { status: string }[] }): string[] =>
  result.findings.map(({ status }) => status);

/** The error that a function throws, or undefined. */
const errorOf = (run: () => unknown): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
};

const messageOf = (run: () => unknown): string => {
  const error = errorOf(run);
  expect(error).toBeInstanceOf(FrodoError);
  return (error as FrodoError).message;
};

const revoked = () => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  return proxy;
};

/** The same baseline with its records filed under other keys: `rename` maps an old key to a new one. */
const refiled = (
  baseline: SecurityBaseline,
  rename: (key: string) => string
): SecurityBaseline => ({
  ...baseline,
  findings: Object.fromEntries(
    Object.entries(baseline.findings).map(([key, record]) => [
      rename(key),
      record,
    ])
  ),
});

/** A baseline with its records in the order of their keys. */
const sortedBy = (baseline: SecurityBaseline): SecurityBaseline => ({
  ...baseline,
  findings: Object.fromEntries(Object.entries(baseline.findings).sort()),
});

/** Every way into the library that reads a baseline file. */
const readPaths = (baseline: unknown): (() => unknown)[] => [
  () => validateSecurityBaseline(baseline),
  () => compareSecurityBaseline([finding(1)], { baseline: baseline as never }),
  () =>
    compareSecurityBaseline([], {
      baseline: baseline as never,
      realm: '/alpha',
      prune: true,
    }),
  () =>
    acceptSecurityBaseline(baseline as never, {
      id: 'SEC-ATH-00000001',
      reason: 'r',
      owner: 'o',
    }),
  () =>
    acceptSecurityBaseline(baseline as never, {
      check: 'authn.lockout-disabled',
      realm: 'alpha',
      reason: 'r',
      owner: 'o',
    }),
];

describe('a record is about a finding by its identity, never by its key', () => {
  it('keeps the statuses of a baseline whose keys are the ids that a scan printed', () => {
    const kept = [finding(1), finding(2), finding(3), finding(5)];
    const accepted = accept(baselineOf(kept), finding(2).id);
    const result = compareSecurityBaseline(
      [
        finding(1),
        finding(2),
        finding(3, { fingerprint: 'fingerprint-2' }),
        finding(4),
      ],
      { baseline: accepted, now: NOW }
    );
    expect(statuses(result)).toEqual([
      'known',
      'acknowledged',
      'reopened',
      'new',
    ]);
    expect(result.gone.map(({ id }) => id)).toEqual([finding(5).id]);
    expect(result.summary).toEqual({
      new: 1,
      known: 1,
      acknowledged: 1,
      reopened: 1,
      resolved: 1,
      withdrawn: 0,
      superseded: 0,
    });
  });

  it('matches a record that is filed under a key that is not the id of its finding, and files it under the id', () => {
    const baseline = refiled(baselineOf([finding(1)]), () => 'filed-by-hand');
    const result = compareSecurityBaseline([finding(1)], {
      baseline,
      now: NOW,
    });
    expect(statuses(result)).toEqual(['known']);
    expect(result.gone).toEqual([]);
    expect(Object.keys(result.nextBaseline.findings)).toEqual([finding(1).id]);
  });

  it('keeps every status when the ids of the same findings are made in another way, and files the records under the new ids', () => {
    const before = [finding(1), finding(2), finding(3)];
    const baseline = accept(baselineOf(before), finding(2).id);
    // the same findings, as a later version of the recipe would name them
    const renamed = before.map((item, index) => ({
      ...item,
      id: `SEC-ATH-NEW0000${index}`,
    }));
    const result = compareSecurityBaseline(renamed, {
      baseline,
      now: NOW,
      prune: true,
    });
    expect(statuses(result)).toEqual(['known', 'acknowledged', 'known']);
    expect(result.gone).toEqual([]);
    expect(Object.keys(result.nextBaseline.findings)).toEqual([
      'SEC-ATH-NEW00000',
      'SEC-ATH-NEW00001',
      'SEC-ATH-NEW00002',
    ]);
    // nothing but the keys changed
    expect(Object.values(result.nextBaseline.findings)).toEqual(
      Object.values(baseline.findings)
    );
    // and the answer after that is the same as it was before
    const again = compareSecurityBaseline(renamed, {
      baseline: result.nextBaseline,
      now: NOW,
    });
    expect(statuses(again)).toEqual(['known', 'acknowledged', 'known']);
  });

  it('keeps the record of a finding whose id was made longer once and is short later', () => {
    const lengthened = finding(1, { id: 'SEC-ATH-00000001ABCDABCD' });
    const baseline = accept(baselineOf([lengthened]), lengthened.id);
    const result = compareSecurityBaseline([finding(1)], {
      baseline,
      now: NOW,
    });
    expect(statuses(result)).toEqual(['acknowledged']);
    expect(Object.keys(result.nextBaseline.findings)).toEqual([finding(1).id]);
  });

  it('takes a record that is filed under the id of a finding for that finding only when the identity is the same', () => {
    const other = finding(2, { id: finding(1).id });
    const baseline = baselineOf([other]);
    const result = compareSecurityBaseline([finding(1)], {
      baseline,
      now: NOW,
    });
    expect(statuses(result)).toEqual(['new']);
    expect(result.gone.map(({ subject }) => subject.id)).toEqual(['subject-2']);
    // both are in the file, and neither took the place of the other
    const records = Object.entries(result.nextBaseline.findings);
    expect(records.map(([, record]) => record.subject.id).sort()).toEqual([
      'subject-1',
      'subject-2',
    ]);
    expect(result.nextBaseline.findings[finding(1).id].subject.id).toBe(
      'subject-1'
    );
  });

  it.each([
    ['component', (item: SecurityFinding) => ({ ...item, component: 'idm' })],
    ['check', (item: SecurityFinding) => ({ ...item, check: 'authn.other' })],
    ['realm', (item: SecurityFinding) => ({ ...item, realm: '/bravo' })],
    [
      'subject type',
      (item: SecurityFinding) => ({
        ...item,
        subject: { ...item.subject, type: 'other' },
      }),
    ],
    [
      'subject id',
      (item: SecurityFinding) => ({
        ...item,
        subject: { ...item.subject, id: 'other' },
      }),
    ],
  ])(
    'takes a finding that differs in its %s for another finding',
    (_name, change) => {
      const base = finding(1);
      const changed = change(base) as SecurityFinding;
      // an idm finding has no realm
      if (changed.component === 'idm') delete changed.realm;
      const result = compareSecurityBaseline([changed], {
        baseline: baselineOf([base]),
        now: NOW,
      });
      expect(statuses(result)).toEqual(['new']);
      expect(result.gone.map(({ id }) => id)).toEqual([base.id]);
    }
  );

  it('reads the realm of a finding in its canonical form', () => {
    const baseline = baselineOf([finding(1, { realm: '/alpha' })]);
    for (const realm of ['alpha', '/alpha/', ' alpha'])
      expect(
        statuses(
          compareSecurityBaseline([finding(1, { realm })], {
            baseline,
            now: NOW,
          })
        )
      ).toEqual(['known']);
    expect(
      statuses(
        compareSecurityBaseline([finding(1, { realm: '/Alpha' })], {
          baseline,
          now: NOW,
        })
      )
    ).toEqual(['new']);
  });

  it('resolves a record when no current finding has its identity, and never because its key is not among the ids', () => {
    const baseline = refiled(baselineOf([finding(1), finding(2)]), (key) =>
      key.replace('SEC-ATH', 'OLD')
    );
    const result = compareSecurityBaseline([finding(1)], {
      baseline,
      now: NOW,
      prune: true,
    });
    expect(result.gone.map(({ id }) => id)).toEqual([
      finding(2).id.replace('SEC-ATH', 'OLD'),
    ]);
    expect(Object.keys(result.nextBaseline.findings)).toEqual([finding(1).id]);
  });

  it('files a record that the run kept under the text of its identity when a current finding asks for its key', () => {
    const kept = baselineOf([idm(1, { id: finding(1).id })]);
    const result = compareSecurityBaseline([finding(1)], {
      baseline: kept,
      now: NOW,
      components: ['am'],
    });
    expect(statuses(result)).toEqual(['new']);
    const keptRecord = Object.values(kept.findings)[0];
    const identity = securityRecordIdentity(keptRecord) as string;
    expect(Object.keys(result.nextBaseline.findings).sort()).toEqual(
      [finding(1).id, identity].sort()
    );
    // the record of the finding is the finding's, and the kept record is whole
    expect(result.nextBaseline.findings[finding(1).id].component).toBe('am');
    expect(result.nextBaseline.findings[identity]).toEqual(keptRecord);
    // the key that a record is filed under that way is read back by accept, and the file is stable
    const again = compareSecurityBaseline([finding(1)], {
      baseline: result.nextBaseline,
      now: NOW,
      components: ['am'],
    });
    expect(statuses(again)).toEqual(['known']);
    expect(JSON.stringify(again.nextBaseline)).toBe(
      JSON.stringify(result.nextBaseline)
    );
    expect(
      accept(result.nextBaseline, identity).findings[identity].status
    ).toBe('acknowledged');
  });

  it('gives two findings of two identities that have one id two records, and the same two records in the next run', () => {
    const first = finding(1);
    const second = finding(2, { id: first.id });
    const result = compareSecurityBaseline([first, second], { now: NOW });
    expect(statuses(result)).toEqual(['new', 'new']);
    const records = Object.values(result.nextBaseline.findings);
    expect(records.map((record) => record.subject.id).sort()).toEqual([
      'subject-1',
      'subject-2',
    ]);
    expect(new Set(Object.keys(result.nextBaseline.findings)).size).toBe(2);
    for (const order of [
      [first, second],
      [second, first],
    ]) {
      const again = compareSecurityBaseline(order, {
        baseline: result.nextBaseline,
        now: NOW,
      });
      expect(statuses(again)).toEqual(['known', 'known']);
      expect(JSON.stringify(again.nextBaseline)).toBe(
        JSON.stringify(result.nextBaseline)
      );
    }
    // the order of the findings does not change the file that is written
    expect(
      JSON.stringify(
        compareSecurityBaseline([second, first], { now: NOW }).nextBaseline
      )
    ).toBe(JSON.stringify(result.nextBaseline));
  });

  it('leaves the record that holds a key where it is, whichever of two identities comes first', () => {
    const first = finding(1);
    const second = finding(2, { id: first.id });
    const secondRecord = Object.values(
      compareSecurityBaseline([second], { now: NOW }).nextBaseline.findings
    )[0];
    const firstRecord = Object.values(
      compareSecurityBaseline([first], { now: NOW }).nextBaseline.findings
    )[0];
    // the file that a run of the two would write the other way round: the later identity holds the id
    const baseline = {
      schema: 1,
      generatedAt: NOW.toISOString(),
      findings: {
        [first.id]: secondRecord,
        [securityRecordIdentity(firstRecord) as string]: firstRecord,
      },
    } as SecurityBaseline;
    for (const order of [
      [first, second],
      [second, first],
    ]) {
      const result = compareSecurityBaseline(order, { baseline, now: NOW });
      expect(statuses(result)).toEqual(['known', 'known']);
      expect(JSON.stringify(result.nextBaseline)).toBe(
        JSON.stringify(sortedBy(baseline))
      );
    }
  });

  it('never gives a record a key that another record has, even when a file holds a record under the identity text of another', () => {
    const lost = Object.values(baselineOf([idm(1)]).findings)[0];
    const lostIdentity = securityRecordIdentity(lost) as string;
    const other = Object.values(baselineOf([idm(2)]).findings)[0];
    // one kept record asks for a key that a finding takes, and the text of its identity is the key of another kept record
    const baseline = {
      schema: 1,
      findings: { '~handle': lost, [lostIdentity]: other },
    } as SecurityBaseline;
    const result = compareSecurityBaseline([finding(9, { id: '~handle' })], {
      baseline,
      now: NOW,
      components: ['am'],
    });
    const { findings } = result.nextBaseline;
    expect(Object.keys(findings).sort()).toEqual(
      [lostIdentity, `${lostIdentity}#2`, '~handle'].sort()
    );
    expect(findings[lostIdentity]).toEqual(other);
    expect(findings[`${lostIdentity}#2`]).toEqual(lost);
    expect(findings['~handle'].subject.id).toBe('subject-9');
    expect(() => validateSecurityBaseline(result.nextBaseline)).not.toThrow();
  });

  it.each([
    ['a kept record that sits under its counter #2', ['', '#2'], []],
    ['a printed id that looks like its counter #2', [''], ['#2']],
    ['a kept record under #2 and a printed id like #3', ['', '#2'], ['#3']],
    ['printed ids like #2, #3 and #4', [''], ['#2', '#3', '#4']],
  ])(
    'files a displaced record under the next free counter when %s',
    (_name, kept, printed) => {
      const lost = Object.values(baselineOf([idm(1)]).findings)[0];
      const lostIdentity = securityRecordIdentity(lost) as string;
      // the kept records that sit under the text of the identity of `lost`, or a counter of it
      const squatters = kept.map(
        (suffix, index) =>
          [
            `${lostIdentity}${suffix}`,
            Object.values(baselineOf([idm(index + 2)]).findings)[0],
          ] as const
      );
      const baseline = {
        schema: 1,
        findings: { '~handle': lost, ...Object.fromEntries(squatters) },
      } as SecurityBaseline;
      const current = [
        finding(9, { id: '~handle' }),
        ...printed.map((suffix, index) =>
          finding(20 + index, { id: `${lostIdentity}${suffix}` })
        ),
      ];
      const options = { baseline, now: NOW, components: ['am' as const] };
      const { findings } = compareSecurityBaseline(
        current,
        options
      ).nextBaseline;
      const counter = kept.length + printed.length + 1;
      // nothing is replaced: every kept record and every finding is there, and the lost one has the next free counter
      expect(Object.keys(findings)).toHaveLength(
        current.length + kept.length + 1
      );
      expect(findings[`${lostIdentity}#${counter}`]).toEqual(lost);
      for (const [key, record] of squatters)
        expect(findings[key]).toEqual(record);
      for (const item of current)
        expect(
          Object.values(findings).filter(
            (record) => record.subject.id === item.subject.id
          )
        ).toHaveLength(1);
      expect(() =>
        validateSecurityBaseline(
          compareSecurityBaseline(current, options).nextBaseline
        )
      ).not.toThrow();
      // and the file does not change on the next run
      const next = compareSecurityBaseline(current, options).nextBaseline;
      expect(
        JSON.stringify(
          compareSecurityBaseline(current, { ...options, baseline: next })
            .nextBaseline
        )
      ).toBe(JSON.stringify(next));
    }
  );

  it('serves the records that the run kept in the order of the code units of their keys, so that the same file is written in every locale', () => {
    const lost = Object.values(baselineOf([idm(1)]).findings)[0];
    const lostIdentity = securityRecordIdentity(lost) as string;
    const other = Object.values(baselineOf([idm(2)]).findings)[0];
    const otherIdentity = securityRecordIdentity(other) as string;
    // the kept record under `B` loses its key to the finding, and the text of its identity is the key of the other kept record
    const baseline = {
      schema: 1,
      findings: { B: lost, [lostIdentity]: other },
    } as SecurityBaseline;
    const result = compareSecurityBaseline([finding(9, { id: 'B' })], {
      baseline,
      now: NOW,
      components: ['am'],
    });
    const { findings } = result.nextBaseline;
    expect(Object.keys(findings).sort()).toEqual(
      [lostIdentity, otherIdentity, 'B'].sort()
    );
    // `B` comes before `[` by code unit, so the record that lost `B` is served first and takes the text of its identity
    expect(findings[lostIdentity]).toEqual(lost);
    expect(findings[otherIdentity]).toEqual(other);
    expect(findings.B.subject.id).toBe('subject-9');
  });
});

describe('two findings of one identity are matched to nothing', () => {
  /** What a run sees when a source lists one object twice, or ids that differ only beyond the cut: one identity, two handles. */
  const twice = () => [
    finding(1, { id: 'SEC-ATH-AAAAAAAA' }),
    finding(1, { id: 'SEC-ATH-AAAAAAAAAAAA' }),
  ];

  it('reports each as new, fails like new, and writes none of them', () => {
    const result = compareSecurityBaseline(twice(), { now: NOW });
    expect(statuses(result)).toEqual(['new', 'new']);
    expect(result.findings.map(({ fails }) => fails)).toEqual([true, true]);
    expect(result.summary.new).toBe(2);
    expect(result.nextBaseline.findings).toEqual({});
    // the other findings of the run are written as usual
    const mixed = compareSecurityBaseline([...twice(), finding(2)], {
      now: NOW,
    });
    expect(Object.keys(mixed.nextBaseline.findings)).toEqual([finding(2).id]);
  });

  it('does not hide them behind the record that is there: not acknowledged, not resolved, the record untouched and not pruned', () => {
    const accepted = accept(baselineOf([finding(1)]), finding(1).id);
    for (const prune of [false, true]) {
      const result = compareSecurityBaseline(twice(), {
        baseline: accepted,
        now: new Date('2026-12-20T00:00:00.000Z'),
        prune,
      });
      expect(statuses(result)).toEqual(['new', 'new']);
      expect(result.findings.map(({ fails }) => fails)).toEqual([true, true]);
      expect(result.gone).toEqual([]);
      expect(result.summary.resolved).toBe(0);
      expect(result.nextBaseline.findings).toEqual(accepted.findings);
    }
  });

  it('is the same whether the two are the same handle or two, and in either order', () => {
    const same = [finding(1), finding(1)];
    for (const list of [same, twice(), [...twice()].reverse()]) {
      const result = compareSecurityBaseline(list, { now: NOW });
      expect(statuses(result)).toEqual(['new', 'new']);
      expect(result.nextBaseline.findings).toEqual({});
    }
  });

  it('takes a subject that is cut at the same place for one subject', () => {
    const shown = 'x'.repeat(4096);
    const cut = (id: string) =>
      finding(1, { id, subject: { type: 'authn-settings', id: shown } });
    const result = compareSecurityBaseline(
      [cut('SEC-ATH-11111111'), cut('SEC-ATH-22222222')],
      { now: NOW }
    );
    expect(statuses(result)).toEqual(['new', 'new']);
    expect(result.nextBaseline.findings).toEqual({});
  });

  it('refuses one that the library could not write, as it refuses any other finding', () => {
    // a component other than am has no realm
    const misplaced = (id: string) => finding(1, { id, component: 'idm' });
    expect(
      messageOf(() =>
        compareSecurityBaseline([misplaced('a'), misplaced('b')], { now: NOW })
      )
    ).toBe(FINDING_NOT_FOR_BASELINE);
  });

  it('is the same for a finding that is not in any baseline yet and one that is', () => {
    const baseline = baselineOf([finding(2)]);
    const result = compareSecurityBaseline([...twice(), finding(2)], {
      baseline,
      now: NOW,
    });
    expect(statuses(result)).toEqual(['new', 'new', 'known']);
    expect(Object.keys(result.nextBaseline.findings)).toEqual([finding(2).id]);
  });
});

describe('the records of a baseline are in the order of the code units of their keys', () => {
  const keys = ['SEC-b', 'SEC-B', 'SEC-_', 'SEC-a', 'SEC-Z', 'SEC-\u00e9'];
  const findings = keys.map((id, index) => finding(index, { id }));
  const expected = ['SEC-B', 'SEC-Z', 'SEC-_', 'SEC-a', 'SEC-b', 'SEC-\u00e9'];

  it('files a new baseline in that order, whatever the order of the findings', () => {
    const forward = baselineOf(findings);
    expect(Object.keys(forward.findings)).toEqual(expected);
    expect(JSON.stringify(baselineOf([...findings].reverse()))).toBe(
      JSON.stringify(forward)
    );
  });

  it('keeps that order when a baseline is refreshed and when a finding is accepted', () => {
    const baseline = baselineOf(findings);
    const refreshed = compareSecurityBaseline([...findings].reverse(), {
      baseline,
      now: NOW,
    }).nextBaseline;
    expect(Object.keys(refreshed.findings)).toEqual(expected);
    const accepted = acceptSecurityBaseline(
      {
        ...baseline,
        findings: Object.fromEntries(
          Object.entries(baseline.findings).reverse()
        ),
      },
      {
        check: 'authn.lockout-disabled',
        realm: 'alpha',
        reason: 'r',
        owner: 'o',
        now: NOW,
      }
    );
    expect(Object.keys(accepted.findings)).toEqual(expected);
  });
});

describe('accept names a record by its key, and only by its key', () => {
  it('takes the id that a scan printed, and not the start of it', () => {
    const baseline = baselineOf([finding(1), finding(2)]);
    expect(accept(baseline, finding(1).id).findings[finding(1).id].status).toBe(
      'acknowledged'
    );
    expect(accept(baseline, finding(1).id).findings[finding(2).id].status).toBe(
      'open'
    );
    for (const prefix of ['SEC-ATH-0000000', 'SEC-ATH', 'SEC-ATH-00000001 '])
      expect(messageOf(() => accept(baseline, prefix))).toBe(
        `Unknown finding id: ${prefix}`
      );
  });

  it('takes the key as it is: a key that differs by its case or by a blank is another key', () => {
    const records = baselineOf([finding(1), finding(2), finding(3)]).findings;
    const baseline = {
      schema: 1,
      findings: {
        'Key-A': records[finding(1).id],
        'key-a': records[finding(2).id],
        ' key-a': records[finding(3).id],
      },
    } as SecurityBaseline;
    const accepted = accept(baseline, 'key-a').findings;
    expect(
      Object.fromEntries(
        Object.entries(accepted).map(([key, { status }]) => [key, status])
      )
    ).toEqual({ 'Key-A': 'open', 'key-a': 'acknowledged', ' key-a': 'open' });
    for (const other of ['KEY-A', 'key-a ', 'Key-a', 'key-'])
      expect(messageOf(() => accept(baseline, other))).toBe(
        `Unknown finding id: ${other}`
      );
  });

  it('knows an id of an older recipe until the next write, and the new id after it', () => {
    const baseline = refiled(
      baselineOf([finding(1)]),
      () => 'SEC-ATH-OLD00001'
    );
    expect(
      accept(baseline, 'SEC-ATH-OLD00001').findings['SEC-ATH-OLD00001'].status
    ).toBe('acknowledged');
    const refreshed = compareSecurityBaseline([finding(1)], {
      baseline,
      now: NOW,
    }).nextBaseline;
    expect(messageOf(() => accept(refreshed, 'SEC-ATH-OLD00001'))).toBe(
      'Unknown finding id: SEC-ATH-OLD00001'
    );
    expect(
      accept(refreshed, finding(1).id).findings[finding(1).id].status
    ).toBe('acknowledged');
  });

  it('does not read an option from Object.prototype', async () => {
    const baseline = baselineOf([finding(1)]);
    await withPollutedPrototypes(
      { id: finding(1).id, check: 'authn.lockout-disabled', realm: '/alpha' },
      async () => {
        expect(
          messageOf(() =>
            acceptSecurityBaseline(baseline, { reason: 'r', owner: 'o' })
          )
        ).toBe('Specify exactly one finding id or check id');
      }
    );
  });

  it('reads each option once', () => {
    const baseline = baselineOf([finding(1)]);
    const reads: string[] = [];
    const options = {} as Record<string, unknown>;
    for (const [name, value] of Object.entries({
      id: finding(1).id,
      reason: 'r',
      owner: 'o',
      now: NOW,
    }))
      Object.defineProperty(options, name, {
        enumerable: true,
        get: () => {
          reads.push(name);
          return value;
        },
      });
    acceptSecurityBaseline(baseline, options as never);
    expect(reads.sort()).toEqual(['id', 'now', 'owner', 'reason']);
  });
});

describe('every record names the subject that it is about', () => {
  const good = () => baselineOf([finding(1)]);
  const recordWith = (
    subject: unknown,
    drop = false,
    made: SecurityFinding = finding(1)
  ) => {
    const baseline = baselineOf([made]);
    const [key] = Object.keys(baseline.findings);
    const record = { ...baseline.findings[key] } as Record<string, unknown>;
    if (drop) delete record.subject;
    else record.subject = subject;
    return { ...baseline, findings: { [key]: record } };
  };

  // the rule is the same for a record of every component, not only for a record of Access Management
  const withoutSubject: [string, unknown, boolean][] = [
    ['no subject', undefined, true],
    ['a subject that is undefined', undefined, false],
    ['a subject that is null', null, false],
    ['a subject that is a text', 'authn-settings', false],
    ['a subject that is a list', ['authn-settings', 'subject-1'], false],
    ['a subject without a type', { id: 'subject-1' }, false],
    ['a subject without an id', { type: 'authn-settings' }, false],
    ['a subject type that is not text', { type: 1, id: 'i' }, false],
    ['a subject id that is not text', { type: 't', id: {} }, false],
    ['a subject id that is null', { type: 't', id: null }, false],
  ];

  describe.each<[string, SecurityFinding]>([
    ['am', finding(1)],
    ['idm', idm(1)],
  ])('a record of the component %s', (_component, made) => {
    it.each(withoutSubject)(
      'is refused with %s, with one fixed text, on every path',
      (_name, subject, drop) => {
        const baseline = recordWith(subject, drop, made);
        for (const run of readPaths(baseline))
          expect(messageOf(run)).toBe(NO_SUBJECT);
      }
    );
  });

  it('reads the type and the id of the subject from the subject only, whatever Object.prototype holds', async () => {
    const baselines = [finding(1), idm(1)].flatMap((made) => [
      recordWith({}, false, made),
      recordWith(undefined, true, made),
    ]);
    await withPollutedPrototypes(
      {
        subject: { type: 'authn-settings', id: 'subject-1' },
        type: 'authn-settings',
        id: 'subject-1',
      },
      async () => {
        for (const baseline of baselines)
          for (const run of readPaths(baseline))
            expect(messageOf(run)).toBe(NO_SUBJECT);
      }
    );
  });

  it('holds the subject of a record that is a revoked proxy, or a getter that throws, to be a record that cannot be copied', () => {
    const throwing = Object.defineProperty({}, 'subject', {
      enumerable: true,
      get: () => {
        throw new Error('canary-getter');
      },
    });
    for (const subject of [revoked(), throwing]) {
      const baseline = recordWith(subject);
      const [key] = Object.keys(baseline.findings);
      for (const run of readPaths(baseline))
        expect(messageOf(run)).toBe(
          `The baseline record ${key} is not a finding record`
        );
    }
  });

  it('says the other things that are wrong with a record first, and the subject last', () => {
    const baseline = good();
    const [key] = Object.keys(baseline.findings);
    const bad = (over: Record<string, unknown>) => ({
      ...baseline,
      findings: {
        [key]: { ...baseline.findings[key], subject: undefined, ...over },
      },
    });
    expect(
      messageOf(() => validateSecurityBaseline(bad({ status: 'bogus' })))
    ).toContain('has the status "bogus"');
    expect(messageOf(() => validateSecurityBaseline(bad({ realm: '' })))).toBe(
      'A baseline record of the component am has a realm that is not a realm'
    );
    expect(
      messageOf(() => validateSecurityBaseline(bad({ component: 'zz' })))
    ).toBe('A baseline record names a component that does not exist');
  });
});

describe('two records of one identity are refused, and the refusal names nothing of the file', () => {
  const record = (over: Record<string, unknown> = {}) => ({
    ...Object.values(baselineOf([finding(1)]).findings)[0],
    check: 'canary-check',
    subject: { type: 'canary-type', id: 'canary-subject' },
    ...over,
  });
  const twoRecords = (second: Record<string, unknown> = {}) => ({
    schema: 1,
    findings: { 'canary-key-one': record(), 'canary-key-two': record(second) },
  });

  it('refuses them with a fixed text on every path, and the text holds no key, check or subject', () => {
    for (const run of readPaths(twoRecords())) {
      const message = messageOf(run);
      expect(message).toBe(ONE_FINDING_TWICE);
      expect(message).not.toMatch(/canary|alpha|lockout/);
    }
  });

  it('takes a realm in another spelling, and a record with other members that do not count, for the same identity', () => {
    for (const second of [
      { realm: 'alpha' },
      { realm: '/alpha/' },
      { risk: 'low', status: 'mitigated', fingerprint: 'other' },
      { lastSeen: '2030-01-01', firstSeen: '2030-01-01' },
    ])
      expect(
        messageOf(() => validateSecurityBaseline(twoRecords(second)))
      ).toBe(ONE_FINDING_TWICE);
  });

  it.each([
    ['component', { component: 'idm', realm: undefined }],
    ['check', { check: 'canary-other' }],
    ['realm', { realm: '/bravo' }],
    ['subject type', { subject: { type: 'other', id: 'canary-subject' } }],
    ['subject id', { subject: { type: 'canary-type', id: 'other' } }],
  ])('does not refuse two records that differ in their %s', (_name, second) => {
    expect(() => validateSecurityBaseline(twoRecords(second))).not.toThrow();
  });

  it('says the other things that are wrong first, and the old file sentence before anything', () => {
    const withStatus = twoRecords({ status: 'bogus' });
    expect(messageOf(() => validateSecurityBaseline(withStatus))).toContain(
      'has the status "bogus"'
    );
    const legacy = twoRecords();
    const [, second] = Object.entries(legacy.findings);
    delete (second[1] as Record<string, unknown>).component;
    for (const run of readPaths(legacy))
      expect(messageOf(run)).toBe(WITHOUT_COMPONENT);
  });

  it('is never made by the library: what it writes is read again', () => {
    for (const findings of [
      [finding(1), finding(2)],
      [finding(1), finding(1), finding(2)],
      [finding(1, { id: 'same' }), finding(2, { id: 'same' })],
    ]) {
      const { nextBaseline } = compareSecurityBaseline(findings, { now: NOW });
      expect(() => validateSecurityBaseline(nextBaseline)).not.toThrow();
    }
  });
});

describe('a file that 5.0.0-77 wrote is read without loss', () => {
  /** The shape of a baseline file as that version writes it: keys are ids, records hold the five members. */
  const file = JSON.stringify({
    schema: 1,
    generatedAt: '2026-12-08T12:00:00.000Z',
    environment: {
      alias: 'example',
      host: 'https://openam-matrix.example.com/am',
      deployment: 'cloud',
      realms: ['/alpha'],
      components: ['am', 'idm'],
    },
    findings: {
      'SEC-ATH-11111111': {
        component: 'am',
        realm: '/alpha',
        check: 'authn.lockout-disabled',
        subject: { type: 'authn-settings', id: 'subject-1' },
        risk: 'high',
        fingerprint: 'fingerprint-1',
        status: 'open',
        firstSeen: '2026-12-08',
        lastSeen: '2026-12-08',
      },
      'SEC-ATH-22222222': {
        component: 'am',
        realm: '/alpha',
        check: 'authn.lockout-disabled',
        subject: { type: 'authn-settings', id: 'subject-2' },
        risk: 'high',
        fingerprint: 'fingerprint-1',
        status: 'acknowledged',
        firstSeen: '2026-12-08',
        lastSeen: '2026-12-08',
        acknowledgement: {
          reason: 'called by an app',
          owner: 'owner',
          created: '2026-12-08',
          expires: '2027-06-08',
          fingerprint: 'fingerprint-1',
        },
      },
      'SEC-IDM-33333333': {
        component: 'idm',
        check: 'idm.access-policy',
        subject: { type: 'idm-access-rule', id: 'rule-3' },
        risk: 'high',
        fingerprint: 'fingerprint-1',
        status: 'open',
        firstSeen: '2026-12-08',
        lastSeen: '2026-12-08',
      },
    },
  });

  it('reads it, compares it by identity, and writes the same file back for the same findings', () => {
    const baseline = JSON.parse(file) as SecurityBaseline;
    expect(() => validateSecurityBaseline(baseline)).not.toThrow();
    const current = [
      finding(1, { id: 'SEC-ATH-11111111' }),
      finding(2, { id: 'SEC-ATH-22222222' }),
      idm(3, { id: 'SEC-IDM-33333333' }),
    ];
    const result = compareSecurityBaseline(current, { baseline, now: NOW });
    expect(statuses(result)).toEqual(['known', 'acknowledged', 'known']);
    expect(result.gone).toEqual([]);
    expect(JSON.stringify(result.nextBaseline)).toBe(
      JSON.stringify(JSON.parse(file))
    );
  });

  it('reads it just as well when the ids of its findings are not the ones that it has them under', () => {
    const baseline = JSON.parse(file) as SecurityBaseline;
    const current = [finding(1), finding(2), idm(3)];
    const result = compareSecurityBaseline(current, { baseline, now: NOW });
    expect(statuses(result)).toEqual(['known', 'acknowledged', 'known']);
    expect(Object.keys(result.nextBaseline.findings)).toEqual(
      current.map(({ id }) => id).sort()
    );
  });
});

describe('file keys and finding ids are never the names of members of a result', () => {
  const hostile = [
    '__proto__',
    'constructor',
    'toString',
    'hasOwnProperty',
    'a\u0000b',
    'k'.repeat(5000),
    '',
  ];
  /** A file as JSON.parse reads it, which makes `__proto__` a member of its own. */
  const fileOf = (entries: [string, unknown][]): SecurityBaseline =>
    JSON.parse(
      `{"schema":1,"findings":{${entries
        .map(
          ([key, record]) => `${JSON.stringify(key)}:${JSON.stringify(record)}`
        )
        .join(',')}}}`
    ) as SecurityBaseline;
  /** The record that the library writes for a finding. */
  const recordOf = (item: SecurityFinding): SecurityBaselineFinding =>
    Object.values(baselineOf([item]).findings)[0];

  it('keeps a record that the run did not cover under its own key, as a member of its own', () => {
    const baseline = fileOf(hostile.map((key, n) => [key, recordOf(idm(n))]));
    expect(Object.keys(baseline.findings).sort()).toEqual([...hostile].sort());
    const result = compareSecurityBaseline([finding(1)], {
      baseline,
      now: NOW,
      components: ['am'],
    });
    expect(Object.keys(result.nextBaseline.findings)).toEqual(
      [...hostile, finding(1).id].sort()
    );
    expect(Object.getPrototypeOf(result.nextBaseline.findings)).toBe(
      Object.prototype
    );
    expect(Object.hasOwn(result.nextBaseline.findings, '__proto__')).toBe(true);
    expect(
      Object.keys(
        JSON.parse(JSON.stringify(result.nextBaseline)).findings
      ).sort()
    ).toEqual([...hostile, finding(1).id].sort());
    // nothing was added to what every object inherits
    expect(({} as Record<string, unknown>).component).toBeUndefined();
    expect(({} as Record<string, unknown>).subject).toBeUndefined();
  });

  it('moves a record that a finding is about from such a key to the id of the finding, and resolves and prunes the others', () => {
    const keys = ['__proto__', 'constructor', 'k'.repeat(5000)];
    const baseline = fileOf(keys.map((key, n) => [key, recordOf(finding(n))]));
    const result = compareSecurityBaseline([finding(0)], {
      baseline,
      now: NOW,
      prune: true,
    });
    expect(statuses(result)).toEqual(['known']);
    expect(result.gone.map(({ id }) => id)).toEqual([
      'constructor',
      'k'.repeat(5000),
    ]);
    expect(Object.keys(result.nextBaseline.findings)).toEqual([finding(0).id]);
    expect(Object.getPrototypeOf(result.nextBaseline.findings)).toBe(
      Object.prototype
    );
  });

  it('accepts a record by such a key, and no other', () => {
    const named = hostile.filter((key) => key !== '');
    const baseline = fileOf(hostile.map((key, n) => [key, recordOf(idm(n))]));
    for (const key of named) {
      const accepted = acceptSecurityBaseline(baseline, {
        id: key,
        reason: 'r',
        owner: 'o',
        now: NOW,
      });
      expect(Object.keys(accepted.findings).sort()).toEqual(
        [...hostile].sort()
      );
      expect(Object.getPrototypeOf(accepted.findings)).toBe(Object.prototype);
      const status = (name: string) =>
        (
          Object.getOwnPropertyDescriptor(accepted.findings, name)
            ?.value as SecurityBaselineFinding
        ).status;
      expect(hostile.filter((name) => status(name) === 'acknowledged')).toEqual(
        [key]
      );
    }
  });

  it('files a finding whose id is such a text under it, as a member of its own', () => {
    const findings = hostile.map((id, index) => finding(index, { id }));
    const result = compareSecurityBaseline(findings, { now: NOW });
    expect(Object.keys(result.nextBaseline.findings).sort()).toEqual(
      [...hostile].sort()
    );
    expect(Object.getPrototypeOf(result.nextBaseline.findings)).toBe(
      Object.prototype
    );
    expect(Object.hasOwn(result.nextBaseline.findings, '__proto__')).toBe(true);
    const again = compareSecurityBaseline(findings, {
      baseline: result.nextBaseline,
      now: NOW,
    });
    expect(statuses(again)).toEqual(hostile.map(() => 'known'));
  });
});

describe('a finding or a baseline that is hostile is refused with a fixed text', () => {
  const unusable = (): [string, unknown][] => {
    const withGetter = (member: string) =>
      Object.defineProperty(
        { ...finding(1) } as Record<string, unknown>,
        member,
        {
          enumerable: true,
          get: () => (finding(1) as unknown as Record<string, unknown>)[member],
        }
      );
    const cases: [string, unknown][] = [
      ['null', null],
      ['a text', 'finding'],
      ['a list', [finding(1)]],
      ['a function', () => finding(1)],
      ['a revoked proxy', revoked()],
      [
        'a finding with a revoked proxy as its subject',
        { ...finding(1), subject: revoked() },
      ],
      [
        'a finding with a subject that is a list',
        { ...finding(1), subject: [] },
      ],
      ['a finding with an id that is not text', { ...finding(1), id: 5 }],
      ['a finding with a getter for its component', withGetter('component')],
      ['a finding with a getter for its check', withGetter('check')],
      ['a finding with a getter for its subject', withGetter('subject')],
      ['a finding with a getter for its id', withGetter('id')],
      [
        'a finding with a subject that has a getter for its id',
        {
          ...finding(1),
          subject: Object.defineProperty({ type: 'authn-settings' }, 'id', {
            enumerable: true,
            get: () => 'subject-1',
          }),
        },
      ],
    ];
    return cases;
  };

  it.each(unusable())(
    'refuses %s as a finding, before it is written or compared',
    (_name, value) => {
      for (const baseline of [undefined, baselineOf([finding(2)])])
        expect(
          messageOf(() =>
            compareSecurityBaseline([value as SecurityFinding], {
              baseline,
              now: NOW,
            })
          )
        ).toBe(FINDING_NOT_FOR_BASELINE);
    }
  );

  it.each(unusable())(
    'refuses %s among findings that are fine, wherever it stands in the list, and returns nothing',
    (_name, value) => {
      const lists = [
        [finding(1), value],
        [value, finding(1)],
        [finding(1), value, finding(3)],
      ] as SecurityFinding[][];
      for (const baseline of [undefined, baselineOf([finding(2)])])
        for (const list of lists)
          expect(
            messageOf(() =>
              compareSecurityBaseline(list, { baseline, now: NOW })
            )
          ).toBe(FINDING_NOT_FOR_BASELINE);
    }
  );

  it('does not drop a finding of the highest risk that cannot be put in a baseline: the whole call is refused, with no count of failures', () => {
    const lost = {
      ...finding(2, { risk: 'critical' }),
      subject: undefined,
    } as unknown as SecurityFinding;
    const list = [finding(1), lost, finding(3)];
    expect(
      messageOf(() =>
        compareSecurityBaseline(list, { failOn: 'critical', now: NOW })
      )
    ).toBe(FINDING_NOT_FOR_BASELINE);
    // without the unusable finding the same call is fine, and the other two are in it
    expect(
      compareSecurityBaseline([list[0], list[2]], { now: NOW }).findings
    ).toHaveLength(2);
  });

  it.each([
    ['a hole first', () => [, finding(1), finding(2)]],
    ['a hole in the middle', () => [finding(1), , finding(2)]],
    [
      'a hole last',
      () => {
        const list = [finding(1), finding(2)];
        list.length = 3;
        return list;
      },
    ],
    [
      'only a finding at the end of a long list',
      () => {
        const list: SecurityFinding[] = [];
        list[3] = finding(2);
        return list;
      },
    ],
    ['nothing but holes', () => new Array(3)],
  ])(
    'refuses a list with %s, as a finding that cannot be put in a baseline, and returns nothing',
    (_name, make) => {
      for (const baseline of [undefined, baselineOf([finding(2)])])
        expect(
          messageOf(() =>
            compareSecurityBaseline(make() as SecurityFinding[], {
              baseline,
              now: NOW,
            })
          )
        ).toBe(FINDING_NOT_FOR_BASELINE);
    }
  );

  it('never calls a getter of a finding', () => {
    let calls = 0;
    const getter = () => {
      calls++;
      return 'x';
    };
    for (const member of ['component', 'check', 'subject', 'id']) {
      const item = Object.defineProperty(
        { ...finding(1) } as Record<string, unknown>,
        member,
        { enumerable: true, get: getter }
      );
      errorOf(() =>
        compareSecurityBaseline([item as unknown as SecurityFinding], {
          now: NOW,
        })
      );
    }
    expect(calls).toBe(0);
  });

  it('reads the identity of a finding from the finding only, whatever Object.prototype holds', async () => {
    const bare = (name: string) => {
      const item = { ...finding(1) } as Record<string, unknown>;
      delete item[name];
      return item as unknown as SecurityFinding;
    };
    const polluted = {
      component: 'am',
      check: 'authn.lockout-disabled',
      realm: '/alpha',
      subject: { type: 'authn-settings', id: 'subject-1' },
      type: 'authn-settings',
      id: 'SEC-ATH-00000001',
    };
    const plain = JSON.stringify(
      compareSecurityBaseline([finding(1)], { now: NOW })
    );
    let answer = '';
    await withPollutedPrototypes(polluted, async () => {
      answer = JSON.stringify(
        compareSecurityBaseline([finding(1)], { now: NOW })
      );
      for (const name of ['component', 'check', 'subject', 'id'])
        expect(
          messageOf(() => compareSecurityBaseline([bare(name)], { now: NOW }))
        ).toBe(FINDING_NOT_FOR_BASELINE);
    });
    expect(answer).toBe(plain);
  });

  it('reads a baseline from its own members only, whatever Object.prototype holds', async () => {
    const baseline = accept(baselineOf([finding(1)]), finding(1).id);
    const run = () =>
      JSON.stringify([
        compareSecurityBaseline([finding(1), finding(2)], {
          baseline,
          now: NOW,
        }),
        compareSecurityBaseline([], {
          baseline,
          now: NOW,
          prune: true,
          realm: '/alpha',
        }),
        accept(baselineOf([finding(1)]), finding(1).id),
      ]);
    const plain = run();
    let answer = '';
    await withPollutedPrototypes(
      {
        component: 'idm',
        realm: '/bravo',
        check: 'other',
        subject: { type: 'x', id: 'y' },
        type: 'x',
        id: 'y',
        status: 'acknowledged',
        fingerprint: 'other',
        acknowledgement: {},
      },
      async () => {
        answer = run();
      }
    );
    expect(answer).toBe(plain);
  });

  it('reads a baseline whose environment holds a sparse list', () => {
    const baseline = baselineOf([finding(1)]);
    const realms: unknown[] = [];
    realms[2] = '/alpha';
    const result = compareSecurityBaseline([finding(1)], {
      baseline: { ...baseline, environment: { realms, components: [, 'am'] } },
      now: NOW,
      metadata: { environment: { realms: [, '/bravo'], components: ['am'] } },
    });
    expect(result.nextBaseline.environment).toMatchObject({
      realms: ['/alpha', '/bravo'],
      components: ['am'],
    });
  });

  it('does not let a findings member of the metadata replace the records or add one: the records are the ones that the run computes', () => {
    const stored = baselineOf([finding(1), finding(2)]);
    const planted = { 'SEC-PLANTED-00000000': { status: 'accepted-risk' } };
    for (const baseline of [undefined, stored]) {
      const plain = compareSecurityBaseline([finding(1)], {
        baseline,
        now: NOW,
      });
      const result = compareSecurityBaseline([finding(1)], {
        baseline,
        now: NOW,
        metadata: { findings: planted, note: 'kept' },
      });
      expect(JSON.stringify(result.nextBaseline.findings)).toBe(
        JSON.stringify(plain.nextBaseline.findings)
      );
      expect(result.nextBaseline.findings).not.toHaveProperty(
        'SEC-PLANTED-00000000'
      );
      expect(statuses(result)).toEqual(statuses(plain));
      // the other members of the metadata still go into the baseline
      expect(result.nextBaseline).toMatchObject({ note: 'kept' });
    }
    // the record of a finding that this run did not see is still there
    expect(
      Object.keys(
        compareSecurityBaseline([finding(1)], {
          baseline: stored,
          now: NOW,
          metadata: { findings: planted },
        }).nextBaseline.findings
      ).sort()
    ).toEqual([finding(1).id, finding(2).id].sort());
  });

  it('refuses a baseline that holds a record that is a list, a function, or a revoked proxy, whatever the subject', () => {
    const [[key, record]] = Object.entries(baselineOf([finding(1)]).findings);
    for (const bad of [[record], () => record, revoked(), 5, null, 'record'])
      for (const run of readPaths({ schema: 1, findings: { [key]: bad } }))
        expect(messageOf(run)).toBe(
          `The baseline record ${key} is not a finding record`
        );
  });
});

describe('the identity of a record is the identity of its finding', () => {
  it('is the same text for the finding and for the record that the library writes for it', () => {
    for (const item of [finding(1), idm(2), finding(3, { realm: 'alpha' })]) {
      const [record] = Object.values(baselineOf([item]).findings);
      expect(securityRecordIdentity(record)).toBe(
        securityFindingIdentity(item)
      );
    }
  });
});
