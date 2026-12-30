/**
 * Run tests
 *
 *        npm run test:only Identity.unit
 *
 * The identity of a finding and of a baseline record: the five members that say
 * what a finding is, and the one text that stands for them. The text decides
 * whether a record is about a finding, so it must tell two findings apart
 * whatever their members hold, and must not depend on the id that a scan
 * printed. Pure functions, no tenant.
 */
import { withPollutedPrototypes } from '../../test/utils/SecurityLoopbackKit';
import { securityFindingIdentity, securityRecordIdentity } from './Identity';
import type { SecurityBaselineFinding, SecurityFinding } from './SecurityTypes';

const finding = (over: Record<string, unknown> = {}): SecurityFinding =>
  ({
    component: 'am',
    id: 'SEC-ATH-00000001',
    realm: '/alpha',
    check: 'authn.lockout-disabled',
    subject: { type: 'authn-settings', id: 'alpha' },
    risk: 'high',
    title: 'Lockout is off',
    evidence: {},
    fingerprint: 'fingerprint-1',
    origin: 'frodo',
    ...over,
  }) as unknown as SecurityFinding;

const record = (over: Record<string, unknown> = {}): SecurityBaselineFinding =>
  ({
    component: 'am',
    realm: '/alpha',
    check: 'authn.lockout-disabled',
    subject: { type: 'authn-settings', id: 'alpha' },
    risk: 'high',
    fingerprint: 'fingerprint-1',
    status: 'open',
    firstSeen: '2026-12-08',
    lastSeen: '2026-12-08',
    ...over,
  }) as unknown as SecurityBaselineFinding;

/** The finding of a check of the component idm: it has no realm. */
const idm = (over: Record<string, unknown> = {}): SecurityFinding => {
  const { realm: _realm, ...rest } = finding() as unknown as Record<
    string,
    unknown
  >;
  void _realm;
  return {
    ...rest,
    component: 'idm',
    check: 'idm.access-policy',
    subject: { type: 'idm-access-rule', id: 'rule-1' },
    ...over,
  } as unknown as SecurityFinding;
};

const revoked = () => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  return proxy;
};

/** What one member is turned into, to try every sort of text that a name can hold. */
const HOSTILE_TEXTS = [
  '',
  ' ',
  'a|b',
  'a,b',
  'a","b',
  '"',
  '\\',
  '\\"',
  '["a","b"]',
  'null',
  '/',
  '__proto__',
  'constructor',
  'a\u0000b',
  '\u0000',
  '\ud800',
  'a\nb',
  '\u00e9',
  'e\u0301',
  'x'.repeat(5000),
  // the identity text of an IDM rule, as an id that is itself JSON
  '["idm","idm.access-policy",null,"idm-access-rule","rule-1"]',
];

describe('the identity of a finding', () => {
  it('is the JSON list of its component, check, realm, subject type and subject id', () => {
    expect(securityFindingIdentity(finding())).toBe(
      '["am","authn.lockout-disabled","/alpha","authn-settings","alpha"]'
    );
    expect(securityFindingIdentity(idm())).toBe(
      '["idm","idm.access-policy",null,"idm-access-rule","rule-1"]'
    );
  });

  it('is the identity of the record that is about the finding, and no other member decides', () => {
    const base = securityFindingIdentity(finding());
    expect(securityRecordIdentity(record())).toBe(base);
    for (const over of [
      { id: 'SEC-ATH-FFFFFFFF' },
      { id: 'SEC-ATH-00000001ABCD' },
      { risk: 'low', fingerprint: 'other', title: 'other', evidence: { a: 1 } },
      { origin: 'custom', status: 'acknowledged' },
    ])
      expect(securityFindingIdentity(finding(over))).toBe(base);
    expect(
      securityRecordIdentity(
        record({ id: 'SEC-ATH-FFFFFFFF', status: 'mitigated', risk: 'low' })
      )
    ).toBe(base);
  });

  it.each([
    ['the component', { component: 'idm' }],
    ['the check', { check: 'authn.other' }],
    ['the realm', { realm: '/bravo' }],
    ['the type of the subject', { subject: { type: 'other', id: 'alpha' } }],
    [
      'the id of the subject',
      { subject: { type: 'authn-settings', id: 'bravo' } },
    ],
  ])('changes with %s', (_name, over) => {
    expect(securityFindingIdentity(finding(over))).not.toBe(
      securityFindingIdentity(finding())
    );
    expect(securityRecordIdentity(record(over))).not.toBe(
      securityRecordIdentity(record())
    );
  });

  it('tells a finding of am from one of idm that has the same check, subject and no other difference', () => {
    const am = finding({ realm: undefined });
    delete (am as unknown as Record<string, unknown>).realm;
    expect(securityFindingIdentity(am)).not.toBe(
      securityFindingIdentity({ ...am, component: 'idm' })
    );
  });

  it('reads the realm in its canonical form and keeps its case', () => {
    const alpha = securityFindingIdentity(finding({ realm: '/alpha' }));
    for (const spelling of ['alpha', '/alpha/', ' alpha', '//alpha', 'alpha/'])
      expect(securityFindingIdentity(finding({ realm: spelling }))).toBe(alpha);
    expect(securityFindingIdentity(finding({ realm: '/Alpha' }))).not.toBe(
      alpha
    );
  });

  it('never takes a finding that has no realm for the finding of the root realm', () => {
    const none = idm();
    const root = idm({ realm: '/' });
    expect(securityFindingIdentity(none)).toContain(',null,');
    expect(securityFindingIdentity(root)).toContain(',"/",');
    expect(securityFindingIdentity(none)).not.toBe(
      securityFindingIdentity(root)
    );
    // the empty text is the root realm too, and a realm that is not text is no realm
    expect(securityFindingIdentity(idm({ realm: '' }))).toBe(
      securityFindingIdentity(root)
    );
    expect(securityFindingIdentity(idm({ realm: 5 }))).toBe(
      securityFindingIdentity(none)
    );
  });

  it('is a different text for every different list of five texts, whatever the texts hold', () => {
    const make = (check: string, type: string, id: string) =>
      finding({ check, subject: { type, id } });
    const seen = new Map<string, string>();
    const add = (check: string, type: string, id: string) => {
      const identity = securityFindingIdentity(make(check, type, id));
      expect(identity).toBeDefined();
      const key = JSON.stringify([check, type, id]);
      const before = seen.get(identity as string);
      // one identity belongs to one list of members only
      expect(before === undefined || before === key).toBe(true);
      seen.set(identity as string, key);
    };
    for (const text of HOSTILE_TEXTS) {
      add(text, 't', 'i');
      add('c', text, 'i');
      add('c', 't', text);
      // the same text moved from one member to the next, which a separator would not tell apart
      for (const other of HOSTILE_TEXTS) {
        add(`${text}|${other}`, 't', 'i');
        add(text, other, 'i');
        add('c', text, other);
      }
    }
    add('a|b', 'c', 'i');
    add('a', 'b|c', 'i');
    add('a,b', 'c', 'i');
    add('a', 'b,c', 'i');
    add('a","b', 'c', 'i');
    add('a', 'b","c', 'i');
    // three members times the texts, and the pairs: no two lists of members share an identity
    expect(seen.size).toBeGreaterThan(HOSTILE_TEXTS.length * 3);
  });

  it('never refuses a text: a NUL character, a lone surrogate or a text that looks like JSON is part of the identity', () => {
    for (const text of HOSTILE_TEXTS)
      for (const over of [
        { check: text },
        { realm: text },
        { subject: { type: text, id: 'i' } },
        { subject: { type: 't', id: text } },
      ])
        expect(typeof securityFindingIdentity(finding(over))).toBe('string');
  });

  it('does not normalise a text: two spellings of one letter are two identities', () => {
    expect(
      securityFindingIdentity(finding({ subject: { type: 't', id: '\u00e9' } }))
    ).not.toBe(
      securityFindingIdentity(
        finding({ subject: { type: 't', id: 'e\u0301' } })
      )
    );
  });

  it('holds the subject id as the finding shows it, cut and masked: a longer id with the same beginning is another finding', () => {
    const shown = 'x'.repeat(4096);
    expect(
      securityFindingIdentity(finding({ subject: { type: 't', id: shown } }))
    ).toBe(
      securityFindingIdentity(finding({ subject: { type: 't', id: shown } }))
    );
    expect(
      securityFindingIdentity(
        finding({ subject: { type: 't', id: `${shown}y` } })
      )
    ).not.toBe(
      securityFindingIdentity(finding({ subject: { type: 't', id: shown } }))
    );
  });
});

describe('a finding or a record that has no identity', () => {
  const missing = (member: string) => {
    const copy = { ...(finding() as unknown as Record<string, unknown>) };
    delete copy[member];
    return copy;
  };

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a text', 'finding'],
    ['a number', 5],
    ['a list', [finding()]],
    ['a function', () => finding()],
    ['an empty object', {}],
    ['a finding without a component', missing('component')],
    ['a finding without a check', missing('check')],
    ['a finding without a subject', missing('subject')],
    ['a component that is not text', finding({ component: 5 })],
    ['a check that is not text', finding({ check: ['c'] })],
    ['a subject that is null', finding({ subject: null })],
    ['a subject that is a list', finding({ subject: ['t', 'i'] })],
    ['a subject that is a function', finding({ subject: () => 'x' })],
    [
      'a subject type that is not text',
      finding({ subject: { type: 1, id: 'i' } }),
    ],
    [
      'a subject id that is not text',
      finding({ subject: { type: 't', id: {} } }),
    ],
    ['a subject without an id', finding({ subject: { type: 't' } })],
  ])('has none: %s', (_name, value) => {
    expect(securityFindingIdentity(value as never)).toBeUndefined();
    expect(securityRecordIdentity(value as never)).toBeUndefined();
  });

  it('has none, and does not throw, when anything that it is asked throws', () => {
    let calls = 0;
    const canary = () => {
      calls++;
      return 'x';
    };
    const getter = (member: string) =>
      Object.defineProperty(
        { ...(finding() as unknown as Record<string, unknown>) },
        member,
        { enumerable: true, get: canary }
      );
    for (const value of [
      revoked(),
      finding({ subject: revoked() }),
      new Proxy(
        {},
        {
          getOwnPropertyDescriptor: () => {
            throw new Error('canary-trap');
          },
        }
      ),
      getter('component'),
      getter('check'),
      getter('realm'),
      getter('subject'),
      finding({
        subject: Object.defineProperty({ type: 't' }, 'id', { get: canary }),
      }),
    ]) {
      expect(() => securityFindingIdentity(value as never)).not.toThrow();
      expect(() => securityRecordIdentity(value as never)).not.toThrow();
    }
    // an accessor counts as absent and is never called
    expect(securityFindingIdentity(getter('subject') as never)).toBeUndefined();
    expect(securityFindingIdentity(getter('realm') as never)).toBe(
      '["am","authn.lockout-disabled",null,"authn-settings","alpha"]'
    );
    expect(calls).toBe(0);
  });

  it('reads its members from the object only, whatever Object.prototype holds', async () => {
    const polluted = {
      component: 'am',
      check: 'authn.lockout-disabled',
      realm: '/alpha',
      subject: { type: 'authn-settings', id: 'alpha' },
      type: 'authn-settings',
      id: 'alpha',
    };
    const bare = (...names: string[]) => {
      const copy = { ...(finding() as unknown as Record<string, unknown>) };
      for (const name of names) delete copy[name];
      return copy;
    };
    await withPollutedPrototypes(polluted, async () => {
      // nothing is given by a prototype, to a finding or a record, or to its subject
      for (const name of ['component', 'check', 'subject'])
        expect(
          securityFindingIdentity(bare(name) as never) ??
            securityRecordIdentity(bare(name) as never)
        ).toBeUndefined();
      expect(securityFindingIdentity(finding({ subject: {} }))).toBeUndefined();
      expect(
        securityRecordIdentity(record({ subject: { type: 't' } }))
      ).toBeUndefined();
      // and a finding that has no realm of its own has none
      expect(securityFindingIdentity(bare('realm') as never)).toBe(
        '["am","authn.lockout-disabled",null,"authn-settings","alpha"]'
      );
      expect(securityFindingIdentity(finding())).toBe(
        '["am","authn.lockout-disabled","/alpha","authn-settings","alpha"]'
      );
    });
  });
});
