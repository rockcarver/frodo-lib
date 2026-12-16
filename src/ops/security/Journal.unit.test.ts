/**
 * Run tests
 *
 *        npm run test:only Journal.unit
 *
 * The journal of the changes that mitigations make: pure data, checked on
 * read, with no secret in it. No tenant and no recording.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { FrodoError } from '../FrodoError';
import {
  buildSecurityJournalEntry,
  findRevertibleSecurityJournalEntries,
  SECURITY_JOURNAL_MAX_CHANGES,
  SECURITY_JOURNAL_MAX_ENTRIES,
  SECURITY_JOURNAL_MAX_TEXT,
  securityJournalEntryProblem,
  securityJournalRevertProblem,
  securityJournalValueProblem,
  selectSecurityJournalEntries,
  validateSecurityJournal,
  type SecurityJournal,
  type SecurityJournalEntry,
  type SecurityJournalEntryStatus,
} from './Journal';
import { planMitigation, scanSecurity } from './SecurityOps';
import type {
  SecurityFinding,
  SecuritySourceName,
  SecurityWritePlan,
} from './SecurityTypes';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
});
const NOW = new Date('2026-12-15T10:20:30.000Z');
const TREE_COOKIE = 'authn.tree-cookie-not-httponly';
const SECRET = 'placeholder-shared-secret-0003';

/** The whole authentication settings of a realm, with members that a journal must never hold. */
const authnObject = () => ({
  trees: { authenticationTreeCookieHttpOnly: false, other: 'kept' },
  security: { sharedSecret: SECRET, keyAlias: 'alias-one' },
  accountlockout: { loginFailureCount: 5 },
});

/** The finding and the ready plan of the bundled tree cookie check, from a source reader. */
async function treeCookiePlan(): Promise<{
  finding: SecurityFinding;
  plan: SecurityWritePlan;
}> {
  const readSource = jest.fn((name: SecuritySourceName) => {
    if (name !== 'authn-settings') throw new Error(`unexpected ${name}`);
    return structuredClone(authnObject());
  });
  const [finding] = (
    await scanSecurity({
      state,
      realm: 'alpha',
      versions,
      checks: [TREE_COOKIE],
      readSource,
    })
  ).findings;
  const [plan] = await planMitigation({
    state,
    findings: [finding],
    versions,
    readSource,
  });
  return { finding, plan };
}

const build = (
  finding: SecurityFinding,
  plan: SecurityWritePlan,
  over: Record<string, unknown> = {}
) =>
  buildSecurityJournalEntry({
    finding,
    plan,
    id: 'entry-1',
    run: 'run-1',
    status: 'pending',
    now: NOW,
    credential: 'service-account-1',
    versions: { lib: '5.0.0-77', catalogue: '1.0.0' },
    origin: 'frodo',
    ...over,
  } as Parameters<typeof buildSecurityJournalEntry>[0]);

/** A valid entry, changed by `over`. */
const entryOf = (
  over: Partial<SecurityJournalEntry> = {}
): SecurityJournalEntry => ({
  id: 'entry-1',
  run: 'run-1',
  findingId: 'SEC-ATH-0123ABCD',
  realm: '/alpha',
  check: TREE_COOKIE,
  subject: { type: 'authn-settings', id: '/alpha' },
  status: 'applied',
  timestamp: NOW.toISOString(),
  credential: 'service-account-1',
  versions: { lib: '5.0.0-77', catalogue: '1.0.0' },
  changes: [
    {
      path: 'trees.authenticationTreeCookieHttpOnly',
      from: false,
      to: true,
    },
  ],
  reversible: true,
  ...over,
});
const journalOf = (...entries: SecurityJournalEntry[]): SecurityJournal => ({
  schema: 1,
  entries,
});
const messageOf = (journal: unknown): string => {
  try {
    validateSecurityJournal(journal);
  } catch (error) {
    expect(error).toBeInstanceOf(FrodoError);
    return (error as FrodoError).message;
  }
  return '';
};

describe('the entry that a plan makes', () => {
  it('holds the properties that changed, the raw values, and the ids, the time and the versions: nothing else', async () => {
    const { finding, plan } = await treeCookiePlan();
    expect(plan.status).toBe('ready');
    const built = build(finding, plan);
    expect(built).toEqual({
      entry: {
        id: 'entry-1',
        run: 'run-1',
        findingId: finding.id,
        realm: '/alpha',
        check: TREE_COOKIE,
        subject: { type: 'authn-settings', id: finding.subject.id },
        status: 'pending',
        timestamp: '2026-12-15T10:20:30.000Z',
        credential: 'service-account-1',
        versions: { lib: '5.0.0-77', catalogue: '1.0.0' },
        changes: [
          {
            path: 'trees.authenticationTreeCookieHttpOnly',
            from: false,
            to: true,
          },
        ],
        reversible: true,
      },
    });
    expect(
      Object.keys((built as { entry: SecurityJournalEntry }).entry).sort()
    ).toEqual(
      [
        'changes',
        'check',
        'credential',
        'findingId',
        'id',
        'realm',
        'reversible',
        'run',
        'status',
        'subject',
        'timestamp',
        'versions',
      ].sort()
    );
  });

  it('never holds a whole object or a secret of the object that was read', async () => {
    const { finding, plan } = await treeCookiePlan();
    const { entry } = build(finding, plan) as { entry: SecurityJournalEntry };
    const text = JSON.stringify(entry);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('alias-one');
    expect(text).not.toContain('kept');
    expect(text).not.toContain('sharedSecret');
    // the plan holds nothing more than the one write and its assertion, so a journal of it cannot either
    expect(securityJournalEntryProblem(entry)).toBeNull();
  });

  it('is a valid entry of a valid journal, and survives a trip through JSON', async () => {
    const { finding, plan } = await treeCookiePlan();
    const { entry } = build(finding, plan) as { entry: SecurityJournalEntry };
    const journal = journalOf(entry);
    expect(() => validateSecurityJournal(journal)).not.toThrow();
    const again = JSON.parse(JSON.stringify(journal));
    expect(again).toEqual(journal);
    expect(() => validateSecurityJournal(again)).not.toThrow();
  });

  it('shares nothing with the plan', async () => {
    const { finding, plan } = await treeCookiePlan();
    const own = structuredClone(plan);
    const result = build(finding, own);
    expect(result).toHaveProperty('entry');
    const { entry } = result as { entry: SecurityJournalEntry };
    expect(entry.changes).not.toBe(own.writes);
    expect(entry.changes[0]).not.toBe(own.writes[0]);
    entry.changes[0].to = 'changed';
    entry.changes[0].path = 'changed';
    expect(own.writes[0]).toMatchObject({
      path: 'trees.authenticationTreeCookieHttpOnly',
      to: true,
    });
    entry.subject.id = 'other';
    expect(own.subject?.id).not.toBe('other');
  });

  it('writes the realm in its canonical form and the time in UTC', async () => {
    const { finding, plan } = await treeCookiePlan();
    const { entry } = build({ ...finding, realm: ' alpha/ ' }, plan, {
      now: new Date('2026-01-02T03:04:05.678Z'),
    }) as { entry: SecurityJournalEntry };
    expect(entry.realm).toBe('/alpha');
    expect(entry.timestamp).toBe('2026-01-02T03:04:05.678Z');
  });

  it('says a mitigation is reversible only when its plan says so', async () => {
    const { finding, plan } = await treeCookiePlan();
    const irreversible = structuredClone(plan);
    (irreversible.report as { reversible: boolean }).reversible = false;
    expect(
      (build(finding, irreversible) as { entry: SecurityJournalEntry }).entry
        .reversible
    ).toBe(false);
    const noReport = structuredClone(plan);
    delete noReport.report;
    expect(
      (build(finding, noReport) as { entry: SecurityJournalEntry }).entry
        .reversible
    ).toBe(false);
  });

  it.each(['pending', 'applied', 'failed', 'unexpected'] as const)(
    'makes an entry that is %s',
    async (status) => {
      const { finding, plan } = await treeCookiePlan();
      expect(
        (build(finding, plan, { status }) as { entry: SecurityJournalEntry })
          .entry.status
      ).toBe(status);
    }
  );

  describe('refuses a plan whose writes are not the writes of the list', () => {
    const NOT_CUSTOM =
      'A check of a customer layer is never written by the library';
    const NOT_LISTED =
      'The check is not on the list of checks that the library may write';
    const NOT_ALLOWED =
      'A write is not on the list of writes that the library may make';
    const withWrite = (
      plan: SecurityWritePlan,
      over: Record<string, unknown>
    ): SecurityWritePlan => ({
      ...plan,
      writes: [{ ...plan.writes[0], ...over }, ...plan.writes.slice(1)],
    });

    it.each([
      ['a customer layer', 'custom' as const, NOT_CUSTOM],
      ['an origin that is not known', undefined, NOT_CUSTOM],
    ])('for a check of %s', async (_name, origin, reason) => {
      const { finding, plan } = await treeCookiePlan();
      expect(
        buildSecurityJournalEntry({
          finding,
          plan,
          id: 'entry-1',
          run: 'run-1',
          status: 'pending',
          now: NOW,
          credential: 'service-account-1',
          versions: { lib: '5.0.0-77', catalogue: '1.0.0' },
          origin,
        })
      ).toEqual({ reason });
    });

    it('for another check, with the path and the values of the row', async () => {
      const { finding, plan } = await treeCookiePlan();
      expect(
        build({ ...finding, check: 'authn.demo-key-alias' }, plan)
      ).toEqual({ reason: NOT_LISTED });
    });

    it.each([
      ['another path', { path: 'trees.other' }],
      ['another path of the same source', { path: 'security.keyAlias' }],
      ['another old value', { from: 'x' }],
      ['another new value', { to: 'x' }],
      ['the row turned round', { from: true, to: false }],
      ["values that are only loosely the row's", { from: 0, to: 1 }],
      ['a list', { list: 'trees' }],
    ])('for %s', async (_name, over) => {
      const { finding, plan } = await treeCookiePlan();
      expect(build(finding, withWrite(plan, over))).toEqual({
        reason: NOT_ALLOWED,
      });
    });

    it('for an operation that is not a set, with the path and the values of the row', async () => {
      const { finding, plan } = await treeCookiePlan();
      expect(build(finding, withWrite(plan, { op: 'remove-values' }))).toEqual({
        reason: 'The journal holds only writes that set a property',
      });
    });

    it('for the write of the row and one more', async () => {
      const { finding, plan } = await treeCookiePlan();
      const more = {
        ...plan,
        writes: [
          ...plan.writes,
          { ...plan.writes[0], path: 'security.keyAlias' },
        ],
      };
      expect(build(finding, more)).toEqual({ reason: NOT_ALLOWED });
    });

    it('and so keeps a plain secret out, which the limits of a report would not', async () => {
      const { finding, plan } = await treeCookiePlan();
      const secret = 'placeholder-shared-secret-0013';
      const leaking = withWrite(plan, {
        path: 'security.sharedSecret',
        from: SECRET,
        to: secret,
      });
      // a plain text is no secret to the limits of a report
      expect(securityJournalValueProblem(secret)).toBeNull();
      const built = build(finding, leaking);
      expect(built).toEqual({ reason: NOT_ALLOWED });
      expect(JSON.stringify(built)).not.toContain(secret);
    });
  });

  describe('refuses, with a fixed reason and no throw', () => {
    const planWith = async (
      change: (copy: SecurityWritePlan) => void
    ): Promise<{ finding: SecurityFinding; plan: SecurityWritePlan }> => {
      const { finding, plan } = await treeCookiePlan();
      const copy = structuredClone(plan);
      change(copy);
      return { finding, plan: copy };
    };
    const refusal = (result: object): string =>
      (result as { reason: string }).reason;

    it.each([
      ['manual', 'Only the plan of a finding that is ready can be journaled'],
      ['changed', 'Only the plan of a finding that is ready can be journaled'],
      ['gone', 'Only the plan of a finding that is ready can be journaled'],
      [
        'unreadable',
        'Only the plan of a finding that is ready can be journaled',
      ],
      ['refused', 'Only the plan of a finding that is ready can be journaled'],
    ] as const)('a plan that is %s', async (status, reason) => {
      const { finding, plan } = await planWith((copy) => {
        copy.status = status;
      });
      const result = build(finding, plan);
      expect(result).toEqual({ reason });
    });

    it('a plan of another finding', async () => {
      const { finding, plan } = await treeCookiePlan();
      expect(build({ ...finding, id: 'SEC-ATH-FFFFFFFF' }, plan)).toEqual({
        reason: 'The plan is not the plan of this finding',
      });
    });

    it('a plan without a subject', async () => {
      const { finding, plan } = await planWith((copy) => {
        delete copy.subject;
      });
      expect(build(finding, plan)).toEqual({
        reason: 'The plan has no subject to journal',
      });
    });

    it('a plan whose writes are only assertions, or none', async () => {
      const reason = 'The plan has no write to journal';
      const assertsOnly = await planWith((copy) => {
        copy.writes = copy.writes.filter((write) => !write.writes);
      });
      expect(build(assertsOnly.finding, assertsOnly.plan)).toEqual({ reason });
      const none = await planWith((copy) => {
        copy.writes = [];
      });
      expect(build(none.finding, none.plan)).toEqual({ reason });
    });

    it.each([
      [
        'an operation that is not set',
        { op: 'remove-values' as const, path: 'a.b' },
      ],
      ['a write without a path', { op: 'set' as const, path: undefined }],
    ])('%s', async (_name, change) => {
      const { finding, plan } = await planWith((copy) => {
        copy.writes = [
          { ...copy.writes[0], ...change, from: [1], to: [], writes: true },
        ];
      });
      expect(build(finding, plan)).toEqual({
        reason: 'The journal holds only writes that set a property',
      });
    });

    it.each([
      ['a URL with user info', 'https://user:pass@a/path'],
      ['a bearer credential', 'Bearer abcdefgh12345678'],
      ['a token that starts like a JSON web token', 'eyJhbGciOiJIUzI1NiJ9abc'],
      ['a text that is longer than a report keeps', 'x'.repeat(5000)],
      ['a list that is longer than a report keeps', new Array(1001).fill(1)],
      [
        'a list nested deeper than a report keeps',
        (() => {
          let nested: unknown = 'leaf';
          for (let level = 0; level < 12; level++) nested = [nested];
          return nested;
        })(),
      ],
      ['a value that is not data', () => 1],
      ['a date object', new Date(0)],
      ['an undefined value', undefined],
    ])('a value that is replaced and is %s', async (_name, value) => {
      const { finding, plan } = await planWith((copy) => {
        copy.writes[0] = { ...copy.writes[0], from: value };
      });
      const result = build(finding, plan);
      expect(refusal(result)).toMatch(/^The value that is replaced /);
      expect(JSON.stringify(result)).not.toContain('user:pass');
      expect(JSON.stringify(result)).not.toContain('abcdefgh12345678');
    });

    it('a value that is written and holds a secret, naming neither the value nor the path', async () => {
      const { finding, plan } = await planWith((copy) => {
        copy.writes[0] = {
          ...copy.writes[0],
          to: 'https://user:placeholder-password-0004@a/',
        };
      });
      const result = build(finding, plan);
      expect(result).toEqual({
        reason:
          'The value that is written would be changed by the limits of a report: it may hold a secret or be too large',
      });
      expect(JSON.stringify(result)).not.toContain('placeholder-password');
    });

    it.each([
      ['no credential', { credential: undefined }],
      ['an empty credential', { credential: '' }],
      ['a blank credential', { credential: '  ' }],
    ])('%s', async (_name, over) => {
      const { finding, plan } = await treeCookiePlan();
      expect(build(finding, plan, over)).toEqual({
        reason: 'There is no identity of the credential to record',
      });
    });

    it.each([
      ['an empty id', { id: '' }],
      ['an empty run', { run: '' }],
      ['an id that is not text', { id: 7 }],
    ])('%s', async (_name, over) => {
      const { finding, plan } = await treeCookiePlan();
      expect(build(finding, plan, over)).toEqual({
        reason: 'The entry needs an id and a run',
      });
    });

    it.each([
      ['no versions', { versions: undefined }],
      ['no library version', { versions: { catalogue: '1' } }],
      ['no catalogue version', { versions: { lib: '1' } }],
    ])('%s', async (_name, over) => {
      const { finding, plan } = await treeCookiePlan();
      expect(build(finding, plan, over)).toEqual({
        reason: 'The entry needs the versions of the library and catalogue',
      });
    });

    it('a time that is not a date, and the status reverted', async () => {
      const { finding, plan } = await treeCookiePlan();
      expect(build(finding, plan, { now: new Date('nope') })).toEqual({
        reason: 'The time of the entry is not a date',
      });
      expect(build(finding, plan, { status: 'reverted' })).toEqual({
        reason: 'A new entry is pending, applied, failed or unexpected',
      });
    });
  });
});

describe('the value that a journal may hold', () => {
  it.each([
    ['a boolean', false],
    ['null', null],
    ['a number', 12.5],
    ['a short text', 'plain text'],
    ['an address without user info', 'https://host.example/path?x=1'],
    ['a list', [1, 'two', null]],
    ['an object', { a: { b: [1, 2] } }],
    ['an empty list', []],
  ])('keeps %s', (_name, value) => {
    expect(securityJournalValueProblem(value)).toBeNull();
  });

  it.each([
    ['undefined', undefined, 'is not data that a journal can hold'],
    ['a function', () => 1, 'is not data that a journal can hold'],
    ['a date', new Date(0), 'is not plain data'],
    [
      'an object with an undefined member',
      { a: undefined },
      'is not plain data',
    ],
    ['a list with a hole', [1, undefined], 'is not plain data'],
    [
      'user info in an address',
      'ldap://admin:placeholder-password-0005@a',
      'would be changed by the limits of a report: it may hold a secret or be too large',
    ],
    [
      'a bearer credential',
      'Bearer placeholder0token',
      'would be changed by the limits of a report: it may hold a secret or be too large',
    ],
    [
      'a text over the limit of a report',
      'y'.repeat(4097),
      'would be changed by the limits of a report: it may hold a secret or be too large',
    ],
    [
      'a secret in a member of an object',
      { deep: { url: 'https://u:placeholder-password-0006@a' } },
      'would be changed by the limits of a report: it may hold a secret or be too large',
    ],
    [
      'a list over the limit of a report',
      new Array(1001).fill('a'),
      'would be changed by the limits of a report: it may hold a secret or be too large',
    ],
  ])('refuses %s, and says nothing of its value', (_name, value, problem) => {
    const answer = securityJournalValueProblem(value);
    expect(answer).toBe(problem);
    expect(answer).not.toContain('placeholder');
  });
});

describe('data that no stack can walk', () => {
  const TOO_MUCH =
    'would be changed by the limits of a report: it may hold a secret or be too large';
  const deepObject = (depth: number): unknown => {
    let value: unknown = {};
    for (let level = 0; level < depth; level++) value = { n: value };
    return value;
  };
  const deepList = (depth: number): unknown => {
    let value: unknown = [];
    for (let level = 0; level < depth; level++) value = [value];
    return value;
  };
  const cyclicObject = (): unknown => {
    const value: Record<string, unknown> = { a: 1 };
    value.self = value;
    return value;
  };
  const cyclicList = (): unknown => {
    const value: unknown[] = [1];
    value.push(value);
    return value;
  };
  /** Eight levels, each holding the level below six times: shallow, and 1.7 million nodes. */
  const sharedNodes = (): unknown => {
    let value: unknown = {};
    for (let level = 0; level < 8; level++) {
      const next: Record<string, unknown> = {};
      for (let member = 0; member < 6; member++) next[`m${member}`] = value;
      value = next;
    }
    return value;
  };
  const hostile: [string, () => unknown, string][] = [
    ['an object nested 3000 levels deep', () => deepObject(3000), TOO_MUCH],
    ['a list nested 20000 levels deep', () => deepList(20000), TOO_MUCH],
    ['a list nested 200000 levels deep', () => deepList(200000), TOO_MUCH],
    ['an object that holds itself', cyclicObject, TOO_MUCH],
    ['a list that holds itself', cyclicList, TOO_MUCH],
    ['a value that shares one node over and over', sharedNodes, TOO_MUCH],
  ];

  it('keeps a value that nests as deep as a report shows, and refuses one level more', () => {
    expect(securityJournalValueProblem(deepObject(6))).toBeNull();
    expect(securityJournalValueProblem(deepList(6))).toBeNull();
    expect(securityJournalValueProblem(deepObject(8))).toBe(TOO_MUCH);
    expect(securityJournalValueProblem(deepList(8))).toBe(TOO_MUCH);
    expect(securityJournalValueProblem(deepObject(12))).toBe(TOO_MUCH);
  });

  it.each(hostile)('refuses %s, and does not throw', (_name, make, problem) => {
    expect(securityJournalValueProblem(make())).toBe(problem);
  });

  it.each(hostile)(
    'refuses a journal whose change holds %s with an error that names the entry, and never a RangeError',
    (_name, make) => {
      for (const member of ['from', 'to']) {
        const entry = entryOf({
          changes: [{ path: 'a.b', from: 1, to: 2, [member]: make() }],
        });
        let thrown: unknown;
        try {
          validateSecurityJournal(journalOf(entryOf(), entry));
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(FrodoError);
        expect(thrown).not.toBeInstanceOf(RangeError);
        expect((thrown as FrodoError).message).toBe(
          'The security journal entry 1 has a change with a value that a journal may not hold'
        );
        expect(securityJournalEntryProblem(entry)).toBe(
          'has a change with a value that a journal may not hold'
        );
      }
    }
  );

  it.each(hostile)(
    'makes no entry for a plan that would write %s, and gives a reason',
    async (_name, make) => {
      const { finding, plan } = await treeCookiePlan();
      const hostilePlan = {
        ...plan,
        writes: [{ ...plan.writes[0], to: make() }],
      };
      const built = build(finding, hostilePlan);
      expect(built).toEqual({
        reason: expect.stringMatching(/^The value that is written /),
      });
    }
  );
});

describe('a value that is no data, and a journal that cannot be read', () => {
  const NO_DATA = 'is not data that a journal can hold';
  const TOO_MUCH =
    'would be changed by the limits of a report: it may hold a secret or be too large';
  const deepList = (depth: number): unknown => {
    let value: unknown = [];
    for (let level = 0; level < depth; level++) value = [value];
    return value;
  };
  const cyclicObject = (): unknown => {
    const value: Record<string, unknown> = { a: 1 };
    value.self = value;
    return value;
  };
  const cyclicList = (): unknown => {
    const value: unknown[] = [1];
    value.push(value);
    return value;
  };
  const throwing = (): unknown =>
    Object.defineProperty({}, 'a', {
      enumerable: true,
      get() {
        throw new Error('placeholder failure');
      },
    });
  const catchOf = (call: () => unknown): unknown => {
    try {
      call();
    } catch (error) {
      return error;
    }
    return undefined;
  };

  it.each([
    ['a BigInt', () => 10n],
    ['a function', () => () => 1],
    ['a symbol', () => Symbol('x')],
    ['an object whose member throws when it is read', throwing],
    ['a list that holds one', () => [throwing()]],
  ])('says that %s is no data, and does not throw', (_name, make) => {
    expect(securityJournalValueProblem(make())).toBe(NO_DATA);
  });

  it('looks at a bounded number of nodes of a value that shares one node over and over', () => {
    let visits = 0;
    const leaf = new Proxy(
      {},
      {
        ownKeys(target) {
          visits++;
          return Reflect.ownKeys(target);
        },
      }
    );
    // eight levels of six members each: 1.7 million visits of the leaf, if
    // nothing stopped the measure; it is no deeper than a report shows
    let value: unknown = leaf;
    for (let level = 0; level < 8; level++) {
      const next: Record<string, unknown> = {};
      for (let member = 0; member < 6; member++) next[`m${member}`] = value;
      value = next;
    }
    expect(securityJournalValueProblem(value)).toBe(TOO_MUCH);
    expect(visits).toBeLessThan(200000);
  });

  describe('a schema that is hostile', () => {
    const FIXED =
      'Unsupported security journal schema; this library reads schema 1';
    const schemas: [string, () => unknown][] = [
      ['a cyclic object', cyclicObject],
      ['a cyclic list', cyclicList],
      ['a BigInt', () => 10n],
      [
        'an object whose toJSON throws',
        () => ({
          toJSON() {
            throw new Error('placeholder failure');
          },
        }),
      ],
      ['an object whose member throws when it is read', throwing],
      ['a list nested 5000 levels deep', () => deepList(5000)],
      ['a list nested 200000 levels deep', () => deepList(200000)],
      ['a text of a million characters', () => 'x'.repeat(1000000)],
      [
        'a text that looks like a bearer credential',
        () => 'Bearer placeholder0token',
      ],
      ['the number 2', () => 2],
      ['nothing', () => undefined],
    ];

    it.each(schemas)(
      'is refused with a FrodoError that says nothing of it, for %s',
      (_name, make) => {
        const thrown = catchOf(() =>
          validateSecurityJournal({ schema: make(), entries: [] })
        );
        expect(thrown).toBeInstanceOf(FrodoError);
        expect(thrown).not.toBeInstanceOf(RangeError);
        expect(thrown).not.toBeInstanceOf(TypeError);
        expect((thrown as FrodoError).message).toBe(FIXED);
      }
    );

    it('is refused in the same way by the selection and by the search for what a revert may take', () => {
      for (const call of [
        () =>
          selectSecurityJournalEntries(
            { schema: cyclicObject(), entries: [] },
            { run: 'r' }
          ),
        () =>
          findRevertibleSecurityJournalEntries(
            { schema: deepList(200000), entries: [] },
            { run: 'r' },
            () => 'frodo'
          ),
      ])
        expect(catchOf(call)).toEqual(new FrodoError(FIXED));
    });
  });

  describe('a journal whose members cannot be read', () => {
    const CANNOT = 'The security journal cannot be read';
    const getter = (target: object, member: string) =>
      Object.defineProperty(target, member, {
        enumerable: true,
        get() {
          throw new Error('placeholder failure');
        },
      });

    it.each([
      [
        'a schema that throws when it is read',
        () => getter({ entries: [] }, 'schema'),
      ],
      [
        'entries that throw when they are read',
        () => getter({ schema: 1 }, 'entries'),
      ],
      [
        'an entry whose member throws when it is read',
        () => ({ schema: 1, entries: [getter({ ...entryOf() }, 'id')] }),
      ],
      [
        'a change whose value throws when it is read',
        () => ({
          schema: 1,
          entries: [
            entryOf({
              changes: [getter({ path: 'a.b', from: 1 }, 'to') as never],
            }),
          ],
        }),
      ],
      [
        'a proxy that throws when its members are listed',
        () =>
          new Proxy(
            {},
            {
              ownKeys() {
                throw new Error('placeholder failure');
              },
            }
          ),
      ],
    ])('is refused with a FrodoError, for %s', (_name, make) => {
      const thrown = catchOf(() => validateSecurityJournal(make()));
      expect(thrown).toBeInstanceOf(FrodoError);
      expect((thrown as FrodoError).message).toBe(CANNOT);
    });
  });

  describe('members that an object only inherits', () => {
    const inheriting = (own: object, inherited: object) =>
      Object.assign(Object.create(inherited), own);
    const { reversible, subject, versions, changes, ...rest } = entryOf();

    it.each([
      [
        'a change that inherits its path, from and to',
        { changes: [Object.create({ path: 'a.b', from: 1, to: 2 })] },
        'has a change that is not usable',
      ],
      [
        'a change that inherits its from',
        { changes: [inheriting({ path: 'a.b', to: 2 }, { from: 1 })] },
        'has a change that is not usable',
      ],
      [
        'a change that inherits its to',
        { changes: [inheriting({ path: 'a.b', from: 1 }, { to: 2 })] },
        'has a change that is not usable',
      ],
      [
        'a change that inherits its path',
        { changes: [inheriting({ from: 1, to: 2 }, { path: 'a.b' })] },
        'has a change that is not usable',
      ],
      [
        'a subject that inherits its type',
        { subject: inheriting({ id: '/alpha' }, { type: 'authn-settings' }) },
        'has no usable subject',
      ],
      [
        'versions that inherit the library version',
        {
          versions: inheriting({ catalogue: '1.0.0' }, { lib: '5.0.0-77' }),
        },
        'has no usable versions',
      ],
    ])('refuses an entry with %s', (_name, over, problem) => {
      expect(securityJournalEntryProblem({ ...entryOf(), ...over })).toBe(
        problem
      );
    });

    it('refuses an entry that inherits a member, and one that inherits everything', () => {
      expect(
        securityJournalEntryProblem(
          inheriting({ ...rest, subject, versions, changes }, { reversible })
        )
      ).toBe('has no usable reversible');
      expect(securityJournalEntryProblem(Object.create(entryOf()))).toBe(
        'has no usable id'
      );
    });

    describe('every member of an entry, inherited and not its own', () => {
      const reverted = {
        status: 'reverted' as const,
        revertedTimestamp: '2026-12-16T00:00:00.000Z',
        revertedCredential: 'service-account-2',
      };
      const whole = entryOf(reverted) as Record<string, unknown>;
      /** The entry with every member its own, but one that it only inherits. */
      const inheritingOnly = (member: string) => {
        const { [member]: value, ...own } = whole;
        return inheriting(own, { [member]: value });
      };
      it.each([
        ['id', 'has no usable id'],
        ['run', 'has no usable run'],
        ['findingId', 'has no usable findingId'],
        ['realm', 'has no usable realm'],
        ['check', 'has no usable check'],
        ['subject', 'has no usable subject'],
        ['status', 'has a status that is not known'],
        ['timestamp', 'has no usable timestamp'],
        ['credential', 'has no usable credential'],
        ['versions', 'has no usable versions'],
        ['changes', 'has no usable changes'],
        ['reversible', 'has no usable reversible'],
        [
          'revertedTimestamp',
          'is reverted but has no usable revertedTimestamp',
        ],
        [
          'revertedCredential',
          'is reverted but has no usable revertedCredential',
        ],
      ])('refuses an entry that inherits only its %s', (member, problem) => {
        expect(securityJournalEntryProblem(inheritingOnly(member))).toBe(
          problem
        );
        // the control: the same entry with the member its own is usable
        expect(securityJournalEntryProblem(whole)).toBeNull();
      });

      it.each([
        ['type', 'subject', 'has no usable subject'],
        ['id', 'subject', 'has no usable subject'],
        ['lib', 'versions', 'has no usable versions'],
        ['catalogue', 'versions', 'has no usable versions'],
      ])(
        'refuses an entry whose %s of its %s is only inherited',
        (member, holder, problem) => {
          const inner = whole[holder] as Record<string, unknown>;
          const { [member]: value, ...own } = inner;
          const entry = {
            ...whole,
            [holder]: inheriting(own, { [member]: value }),
          };
          expect(securityJournalEntryProblem(entry)).toBe(problem);
        }
      );

      it('does not see a reverted member that an entry which was not reverted only inherits, and does not copy it into a selection', () => {
        const { revertedTimestamp, revertedCredential, ...own } = whole;
        const entry = inheriting(
          { ...own, status: 'applied' },
          { revertedTimestamp, revertedCredential }
        );
        const selected = selectSecurityJournalEntries(
          { schema: 1, entries: [entry] },
          { run: 'run-1' }
        );
        expect(selected).toHaveLength(1);
        expect(Object.keys(selected[0])).not.toContain('revertedTimestamp');
        expect(
          (selected[0] as { revertedTimestamp?: string }).revertedTimestamp
        ).toBeUndefined();
      });
    });

    it('refuses a journal that inherits its schema or its entries', () => {
      expect(
        catchOf(() =>
          validateSecurityJournal(Object.create({ schema: 1, entries: [] }))
        )
      ).toEqual(
        new FrodoError(
          'Unsupported security journal schema; this library reads schema 1'
        )
      );
      expect(
        catchOf(() =>
          validateSecurityJournal(inheriting({ schema: 1 }, { entries: [] }))
        )
      ).toEqual(
        new FrodoError('The entries of a security journal must be a list')
      );
    });
  });
});

describe('the journal as it is checked on read', () => {
  it('accepts a text and a list of changes of exactly the limit', () => {
    const full = entryOf({
      run: 'r'.repeat(SECURITY_JOURNAL_MAX_TEXT),
      credential: 'c'.repeat(SECURITY_JOURNAL_MAX_TEXT),
      changes: new Array(SECURITY_JOURNAL_MAX_CHANGES).fill({
        path: 'a.b',
        from: 1,
        to: 2,
      }),
    });
    expect(securityJournalEntryProblem(full)).toBeNull();
    expect(() => validateSecurityJournal(journalOf(full))).not.toThrow();
  });

  it('accepts an empty journal, a journal of every status, and one with a reverted entry', () => {
    expect(() => validateSecurityJournal(journalOf())).not.toThrow();
    const statuses: SecurityJournalEntryStatus[] = [
      'pending',
      'applied',
      'failed',
      'unexpected',
    ];
    const entries = statuses.map((status, index) =>
      entryOf({ id: `e${index}`, status })
    );
    entries.push(
      entryOf({
        id: 'e-reverted',
        status: 'reverted',
        revertedTimestamp: '2026-12-16T00:00:00.000Z',
        revertedCredential: 'user-1',
      })
    );
    expect(() => validateSecurityJournal(journalOf(...entries))).not.toThrow();
  });

  it.each([
    ['null', null],
    ['a list', []],
    ['a text', 'journal'],
  ])('refuses %s', (_name, journal) => {
    expect(messageOf(journal)).toBe('The security journal is not an object');
  });

  it.each([
    [
      '2',
      2,
      'Unsupported security journal schema; this library reads schema 1',
    ],
    [
      'the text 1',
      '1',
      'Unsupported security journal schema; this library reads schema 1',
    ],
    [
      'no schema',
      undefined,
      'Unsupported security journal schema; this library reads schema 1',
    ],
  ])('refuses the schema %s', (_name, schema, message) => {
    expect(messageOf({ schema, entries: [] })).toBe(message);
  });

  it('refuses a member that is not part of a journal', () => {
    expect(messageOf({ schema: 1, entries: [], environment: {} })).toBe(
      'The security journal has a member that a journal does not have'
    );
  });

  it('refuses entries that are not a list', () => {
    expect(messageOf({ schema: 1 })).toBe(
      'The entries of a security journal must be a list'
    );
    expect(messageOf({ schema: 1, entries: {} })).toBe(
      'The entries of a security journal must be a list'
    );
  });

  it('refuses a journal that is larger than the limit, before it looks at the entries', () => {
    const entries = new Array(SECURITY_JOURNAL_MAX_ENTRIES + 1).fill(entryOf());
    expect(messageOf({ schema: 1, entries })).toBe(
      `A security journal holds at most ${SECURITY_JOURNAL_MAX_ENTRIES} entries`
    );
  });

  it('accepts the most entries that it allows', () => {
    const entries = Array.from(
      { length: SECURITY_JOURNAL_MAX_ENTRIES },
      (_, i) => entryOf({ id: `e${i}` })
    );
    expect(() => validateSecurityJournal(journalOf(...entries))).not.toThrow();
  });

  it('refuses a duplicate id, and names the position of the later entry', () => {
    const journal = journalOf(
      entryOf({ id: 'a' }),
      entryOf({ id: 'b' }),
      entryOf({ id: 'a' })
    );
    expect(messageOf(journal)).toBe(
      'The security journal entry 2 has an id that an earlier entry has'
    );
  });

  it('names the position of an entry that is not usable, and never a value', () => {
    const journal = journalOf(entryOf({ id: 'a' }), {
      ...entryOf({ id: 'b' }),
      credential: undefined as unknown as string,
    });
    expect(messageOf(journal)).toBe(
      'The security journal entry 1 has no usable credential'
    );
  });

  it('refuses an entry that is not an object', () => {
    expect(messageOf({ schema: 1, entries: ['x'] })).toBe(
      'The security journal entry 0 is not an object'
    );
    expect(messageOf({ schema: 1, entries: [null] })).toBe(
      'The security journal entry 0 is not an object'
    );
  });

  it.each([
    ['id', 'has no usable id'],
    ['run', 'has no usable run'],
    ['findingId', 'has no usable findingId'],
    ['realm', 'has no usable realm'],
    ['check', 'has no usable check'],
    ['subject', 'has no usable subject'],
    ['status', 'has a status that is not known'],
    ['timestamp', 'has no usable timestamp'],
    ['credential', 'has no usable credential'],
    ['versions', 'has no usable versions'],
    ['changes', 'has no usable changes'],
    ['reversible', 'has no usable reversible'],
  ])('refuses an entry that lacks %s', (member, problem) => {
    const entry = { ...entryOf() } as Record<string, unknown>;
    delete entry[member];
    expect(securityJournalEntryProblem(entry)).toBe(problem);
    expect(messageOf({ schema: 1, entries: [entry] })).toBe(
      `The security journal entry 0 ${problem}`
    );
  });

  it.each([
    ['a whole object of the source', { whole: { security: { a: 1 } } }],
    ['a plain extra member', { note: 'x' }],
  ])('refuses an entry that holds %s', (_name, extra) => {
    expect(securityJournalEntryProblem({ ...entryOf(), ...extra })).toBe(
      'has a member that a journal entry does not have'
    );
  });

  it.each([
    ['an unknown status', { status: 'done' }, 'has a status that is not known'],
    [
      'a timestamp that is not in the form that the library writes',
      { timestamp: '2026-12-15 10:20:30' },
      'has no usable timestamp',
    ],
    [
      'a timestamp that is not a real time',
      { timestamp: '2026-13-45T00:00:00.000Z' },
      'has no usable timestamp',
    ],
    [
      'a credential that is blank',
      { credential: ' ' },
      'has no usable credential',
    ],
    [
      'a text over the limit',
      { run: 'r'.repeat(SECURITY_JOURNAL_MAX_TEXT + 1) },
      'has no usable run',
    ],
    [
      'a subject with another member',
      { subject: { type: 'a', id: 'b', extra: 1 } },
      'has no usable subject',
    ],
    [
      'no library version',
      { versions: { catalogue: '1' } },
      'has no usable versions',
    ],
    [
      'a version member that is not known',
      { versions: { lib: '1', catalogue: '1', cli: '1' } },
      'has no usable versions',
    ],
    [
      'a reversible that is a text',
      { reversible: 'yes' },
      'has no usable reversible',
    ],
    ['no changes', { changes: [] }, 'has no usable changes'],
    ['changes that are not a list', { changes: {} }, 'has no usable changes'],
    [
      'more changes than the limit',
      {
        changes: new Array(SECURITY_JOURNAL_MAX_CHANGES + 1).fill({
          path: 'a.b',
          from: 1,
          to: 2,
        }),
      },
      'has no usable changes',
    ],
    [
      'a status reverted without the time and the credential of the revert',
      { status: 'reverted' as const },
      'is reverted but has no usable revertedTimestamp',
    ],
    [
      'a status reverted without the credential of the revert',
      {
        status: 'reverted' as const,
        revertedTimestamp: '2026-12-16T00:00:00.000Z',
      },
      'is reverted but has no usable revertedCredential',
    ],
    [
      'a time of a revert on an entry that is not reverted',
      { revertedTimestamp: '2026-12-16T00:00:00.000Z' },
      'is not reverted but says when and by whom it was',
    ],
    [
      'a credential of a revert on an entry that is not reverted',
      { revertedCredential: 'user-1' },
      'is not reverted but says when and by whom it was',
    ],
  ])('refuses an entry with %s', (_name, over, problem) => {
    expect(securityJournalEntryProblem({ ...entryOf(), ...over })).toBe(
      problem
    );
  });

  it.each([
    ['a change without from', { path: 'a.b', to: 2 }],
    ['a change without to', { path: 'a.b', from: 1 }],
    ['a change with another member', { path: 'a.b', from: 1, to: 2, x: 3 }],
    ['a change with no path', { from: 1, to: 2 }],
    ['a change with an empty path', { path: '', from: 1, to: 2 }],
    ['a change of the whole object', { path: '.', from: 1, to: 2 }],
    [
      'a change at a forbidden segment',
      { path: 'a.__proto__.b', from: 1, to: 2 },
    ],
    ['a change at constructor', { path: 'constructor.x', from: 1, to: 2 }],
    ['a change with a path that is not text', { path: 5, from: 1, to: 2 }],
    ['a change that is not an object', 'a.b'],
  ])('refuses %s', (_name, change) => {
    expect(
      securityJournalEntryProblem({ ...entryOf(), changes: [change] })
    ).toBe('has a change that is not usable');
  });

  it('accepts a change whose value is null', () => {
    expect(
      securityJournalEntryProblem(
        entryOf({ changes: [{ path: 'a.b', from: null, to: null }] })
      )
    ).toBeNull();
  });

  it.each([
    ['from', 'ldap://u:placeholder-password-0007@a'],
    ['to', 'Bearer placeholder0token'],
  ])(
    'refuses a secret in the %s of a change, on read as well as on build',
    (member, value) => {
      const change = { path: 'a.b', from: 1, to: 2, [member]: value };
      const entry = entryOf({ changes: [change] });
      expect(securityJournalEntryProblem(entry)).toBe(
        'has a change with a value that a journal may not hold'
      );
      const text = messageOf(journalOf(entry));
      expect(text).toBe(
        'The security journal entry 0 has a change with a value that a journal may not hold'
      );
      expect(text).not.toContain('placeholder');
    }
  );

  it('refuses a value that is too large for a report, as a journal never holds more', () => {
    expect(
      securityJournalEntryProblem(
        entryOf({
          changes: [{ path: 'a.b', from: 'z'.repeat(5000), to: 'ok' }],
        })
      )
    ).toBe('has a change with a value that a journal may not hold');
  });
});

describe('the entries that a revert may take', () => {
  const applied = entryOf({ id: 'a1', run: 'run-1', findingId: 'F1' });
  const second = entryOf({ id: 'a2', run: 'run-1', findingId: 'F2' });
  const other = entryOf({ id: 'a3', run: 'run-2', findingId: 'F1' });
  const journal = journalOf(applied, second, other);

  it.each([
    ['applied', {}, null],
    [
      'applied',
      { reversible: false },
      'The mitigation of this entry cannot be reverted',
    ],
    ['pending', {}, 'What the write did is not known'],
    ['failed', {}, 'The write did not change anything'],
    ['unexpected', {}, 'The write was not read back as expected'],
    [
      'reverted',
      {
        revertedTimestamp: '2026-12-16T00:00:00.000Z',
        revertedCredential: 'u',
      },
      'The change was reverted already',
    ],
  ])('says for a status %s %j: %s', (status, over, problem) => {
    expect(
      securityJournalRevertProblem(
        entryOf({ status: status as SecurityJournalEntryStatus, ...over }),
        'frodo'
      )
    ).toBe(problem);
  });

  it('selects by run, in the order of the journal', () => {
    expect(
      selectSecurityJournalEntries(journal, { run: 'run-1' }).map(
        (entry) => entry.id
      )
    ).toEqual(['a1', 'a2']);
  });

  it('selects by finding ids, in every run', () => {
    expect(
      selectSecurityJournalEntries(journal, { findingIds: ['F1'] }).map(
        (entry) => entry.id
      )
    ).toEqual(['a1', 'a3']);
    expect(
      selectSecurityJournalEntries(journal, { findingIds: ['F2', 'F1'] }).map(
        (entry) => entry.id
      )
    ).toEqual(['a1', 'a2', 'a3']);
  });

  it('selects the findings within the run when both are given', () => {
    expect(
      selectSecurityJournalEntries(journal, {
        run: 'run-2',
        findingIds: ['F1', 'F2'],
      }).map((entry) => entry.id)
    ).toEqual(['a3']);
  });

  it('selects nothing for a run or a finding that the journal does not hold', () => {
    expect(selectSecurityJournalEntries(journal, { run: 'run-9' })).toEqual([]);
    expect(
      selectSecurityJournalEntries(journal, { findingIds: ['F9'] })
    ).toEqual([]);
  });

  it.each([
    ['nothing', {}],
    ['an empty run', { run: '' }],
    ['an empty list of findings', { findingIds: [] }],
  ])('refuses a selector that names %s', (_name, selector) => {
    expect(() => selectSecurityJournalEntries(journal, selector)).toThrow(
      new FrodoError('Name the run or the findings whose entries to select')
    );
  });

  it.each([
    ['a run that is not text', { run: 7 }, 'The run to select is not text'],
    [
      'finding ids that are not a list',
      { findingIds: 'F1' },
      'The finding ids to select are not a list of text',
    ],
    [
      'finding ids that are not text',
      { findingIds: [1] },
      'The finding ids to select are not a list of text',
    ],
  ])('refuses %s', (_name, selector, message) => {
    expect(() =>
      selectSecurityJournalEntries(
        journal,
        selector as unknown as Parameters<
          typeof selectSecurityJournalEntries
        >[1]
      )
    ).toThrow(new FrodoError(message));
  });

  it('checks the journal before it selects', () => {
    expect(() =>
      selectSecurityJournalEntries({ schema: 2, entries: [] }, { run: 'r' })
    ).toThrow(
      new FrodoError(
        'Unsupported security journal schema; this library reads schema 1'
      )
    );
    expect(() =>
      findRevertibleSecurityJournalEntries(
        { schema: 1, entries: [{ id: 'x' }] },
        { run: 'r' },
        () => 'frodo'
      )
    ).toThrow(FrodoError);
  });

  describe('a selector or a journal that is not data', () => {
    const selectors: [string, () => unknown][] = [
      ['nothing', () => undefined],
      ['null', () => null],
      ['a text', () => 'run-1'],
      ['a number', () => 7],
    ];
    it.each(selectors)(
      'refuses a selector that is %s, with an error of the library',
      (_name, make) => {
        const selector = make() as never;
        const message = new FrodoError('The selector is not an object');
        expect(() => selectSecurityJournalEntries(journal, selector)).toThrow(
          message
        );
        expect(() =>
          findRevertibleSecurityJournalEntries(journal, selector, () => 'frodo')
        ).toThrow(message);
      }
    );

    it.each([
      [
        'a run that is a getter that throws',
        () => ({
          get run(): string {
            throw new Error(SECRET);
          },
        }),
      ],
      [
        'finding ids that are a proxy that throws',
        () => ({
          findingIds: new Proxy([], {
            get() {
              throw new Error(SECRET);
            },
          }),
        }),
      ],
    ])(
      'refuses a selector with %s, and does not repeat its message',
      (_n, make) => {
        const thrown = (() => {
          try {
            selectSecurityJournalEntries(journal, make() as never);
          } catch (error) {
            return error;
          }
          return undefined;
        })();
        expect(thrown).toEqual(new FrodoError('The selector cannot be read'));
        expect(JSON.stringify(thrown)).not.toContain(SECRET);
      }
    );

    it('never calls a getter of the selector, which is refused: nothing that answers differently the second time can choose the entries after the check', () => {
      let reads = 0;
      const selector = {
        get run(): string {
          return ++reads === 1 ? 'run-1' : 'run-2';
        },
      };
      expect(() => selectSecurityJournalEntries(journal, selector)).toThrow(
        new FrodoError('The selector cannot be read')
      );
      expect(reads).toBe(0);
    });

    it.each([
      ['a run', { run: 'run-1' }],
      ['finding ids', { findingIds: ['F1'] }],
    ])(
      'does not take %s from a prototype: a member that the selector only inherits is not there',
      (_what, members) => {
        for (const selector of [
          Object.create(members),
          Object.create(null, {
            run: { value: undefined },
          }),
          {},
        ]) {
          expect(() =>
            selectSecurityJournalEntries(journal, selector as never)
          ).toThrow(
            new FrodoError(
              'Name the run or the findings whose entries to select'
            )
          );
        }
        for (const name of Object.keys(members)) {
          Object.defineProperty(Object.prototype, name, {
            value: (members as Record<string, unknown>)[name],
            configurable: true,
            writable: true,
            enumerable: false,
          });
        }
        try {
          expect(() => selectSecurityJournalEntries(journal, {})).toThrow(
            new FrodoError(
              'Name the run or the findings whose entries to select'
            )
          );
          expect(() =>
            selectSecurityJournalEntries(journal, { run: undefined })
          ).toThrow(
            new FrodoError(
              'Name the run or the findings whose entries to select'
            )
          );
        } finally {
          for (const name of Object.keys(members))
            delete (Object.prototype as unknown as Record<string, unknown>)[
              name
            ];
        }
      }
    );

    it('refuses finding ids that are a list of the length of the largest list, without making the list: the first entry that is not text ends it', () => {
      const started = Date.now();
      for (const findingIds of [
        new Array(2 ** 32 - 1),
        Object.assign(new Array(2 ** 32 - 1), { 0: 'F1' }),
        Array.from({ length: 5 }, () => 'F1').concat([5 as never]),
      ])
        expect(() =>
          selectSecurityJournalEntries(journal, { findingIds })
        ).toThrow(
          new FrodoError('The finding ids to select are not a list of text')
        );
      expect(Date.now() - started).toBeLessThan(5000);
    });

    it('refuses a journal whose change is a proxy, which validation passes and a copy cannot take, with an error of the library', () => {
      const proxied = journalOf(
        entryOf({
          changes: [
            new Proxy(
              {
                path: 'trees.authenticationTreeCookieHttpOnly',
                from: false,
                to: true,
              },
              {}
            ),
          ],
        })
      );
      const message = new FrodoError('The security journal cannot be read');
      expect(() =>
        selectSecurityJournalEntries(proxied, { run: 'run-1' })
      ).toThrow(message);
      expect(() =>
        findRevertibleSecurityJournalEntries(
          proxied,
          { run: 'run-1' },
          () => 'frodo'
        )
      ).toThrow(message);
    });
  });

  it('returns copies, so that a caller cannot change the journal through them', () => {
    const [copy] = selectSecurityJournalEntries(journal, { run: 'run-1' });
    copy.changes[0].to = 'changed';
    copy.subject.id = 'changed';
    expect(journal.entries[0].changes[0].to).toBe(true);
    expect(journal.entries[0].subject.id).toBe('/alpha');
  });

  it('finds the entries that were applied and are reversible, and no other', () => {
    const entries = [
      entryOf({ id: 'ok-1', findingId: 'F1' }),
      entryOf({ id: 'pending', findingId: 'F1', status: 'pending' }),
      entryOf({ id: 'failed', findingId: 'F1', status: 'failed' }),
      entryOf({ id: 'unexpected', findingId: 'F1', status: 'unexpected' }),
      entryOf({
        id: 'reverted',
        findingId: 'F1',
        status: 'reverted',
        revertedTimestamp: '2026-12-16T00:00:00.000Z',
        revertedCredential: 'u',
      }),
      entryOf({ id: 'one-way', findingId: 'F1', reversible: false }),
      entryOf({ id: 'ok-2', findingId: 'F1' }),
      entryOf({ id: 'other', findingId: 'F2' }),
    ];
    expect(
      findRevertibleSecurityJournalEntries(
        journalOf(...entries),
        { findingIds: ['F1'] },
        () => 'frodo'
      ).map((entry) => entry.id)
    ).toEqual(['ok-1', 'ok-2']);
    // the entries that it leaves out are still there to be told why
    expect(
      selectSecurityJournalEntries(journalOf(...entries), {
        findingIds: ['F1'],
      })
    ).toHaveLength(7);
  });

  describe('an entry that the caller forged or edited', () => {
    const NOT_A_ROW =
      'A change of this entry is not a write that is on the list of writes that the library may make';
    const forged: [string, Partial<SecurityJournalEntry>, string][] = [
      [
        'another check',
        { check: 'authn.demo-key-alias' },
        'The check of this entry is not on the list of checks that the library may write',
      ],
      [
        'a check that does not exist',
        { check: 'xx.nothing' },
        'The check of this entry is not on the list of checks that the library may write',
      ],
      [
        'another path',
        {
          changes: [{ path: 'security.keyAlias', from: false, to: true }],
        },
        NOT_A_ROW,
      ],
      [
        'another old value, which a revert would write',
        {
          changes: [
            {
              path: 'trees.authenticationTreeCookieHttpOnly',
              from: 'x',
              to: true,
            },
          ],
        },
        NOT_A_ROW,
      ],
      [
        'another new value, which a revert would expect to find',
        {
          changes: [
            {
              path: 'trees.authenticationTreeCookieHttpOnly',
              from: false,
              to: 'x',
            },
          ],
        },
        NOT_A_ROW,
      ],
      [
        'the right change and one more',
        {
          changes: [
            {
              path: 'trees.authenticationTreeCookieHttpOnly',
              from: false,
              to: true,
            },
            { path: 'security.keyAlias', from: 'a', to: 'b' },
          ],
        },
        NOT_A_ROW,
      ],
    ];

    it.each(forged)(
      'is not reverted when it names %s, whatever its status and reversible say',
      (_name, over, problem) => {
        expect(securityJournalRevertProblem(entryOf(over), 'frodo')).toBe(
          problem
        );
        expect(
          findRevertibleSecurityJournalEntries(
            journalOf(entryOf({ ...over, id: 'forged', findingId: 'F1' })),
            { findingIds: ['F1'] },
            () => 'frodo'
          )
        ).toEqual([]);
      }
    );

    it.each([
      ['a customer layer', 'custom' as const],
      ['no origin', undefined],
    ])(
      'is not reverted when the catalogue says the check belongs to %s',
      (_name, origin) => {
        expect(securityJournalRevertProblem(entryOf(), origin)).toBe(
          'A check of a customer layer is never reverted by the library'
        );
        expect(
          findRevertibleSecurityJournalEntries(
            journalOf(entryOf({ findingId: 'F1' })),
            { findingIds: ['F1'] },
            () => origin
          )
        ).toEqual([]);
      }
    );

    it('asks the catalogue about the check of each selected entry, its own, and about no other', () => {
      const asked: string[] = [];
      const found = findRevertibleSecurityJournalEntries(
        journalOf(
          entryOf({ id: 'ok', findingId: 'F1' }),
          entryOf({
            id: 'second',
            findingId: 'F1',
            check: 'authn.demo-key-alias',
          }),
          entryOf({
            id: 'was',
            findingId: 'F1',
            status: 'failed',
            check: 'xx.failed-one',
          }),
          entryOf({ id: 'other', findingId: 'F2', check: 'xx.another' })
        ),
        { findingIds: ['F1'] },
        (check) => {
          asked.push(check);
          return 'frodo';
        }
      );
      // the second is a check that is not on the list: asked, and not reverted
      expect(found.map((entry) => entry.id)).toEqual(['ok']);
      expect(asked).toEqual([
        TREE_COOKIE,
        'authn.demo-key-alias',
        'xx.failed-one',
      ]);
    });

    it('reverts nothing when the catalogue is missing or cannot answer', () => {
      const journal = journalOf(entryOf({ findingId: 'F1' }));
      const call = findRevertibleSecurityJournalEntries as unknown as (
        journal: unknown,
        selector: unknown,
        originOf?: unknown
      ) => unknown;
      expect(call(journal, { findingIds: ['F1'] })).toEqual([]);
      expect(call(journal, { findingIds: ['F1'] }, 'frodo')).toEqual([]);
      expect(
        call(journal, { findingIds: ['F1'] }, () => {
          throw new Error('placeholder failure');
        })
      ).toEqual([]);
      // the same entry, with a catalogue that answers, is the one that is reverted
      expect(call(journal, { findingIds: ['F1'] }, () => 'frodo')).toHaveLength(
        1
      );
    });

    it('refuses an entry when no origin is given', () => {
      const call = securityJournalRevertProblem as unknown as (
        entry: unknown
      ) => string | null;
      expect(call(entryOf())).toBe(
        'A check of a customer layer is never reverted by the library'
      );
    });

    it('does not let the status or reversible of a forged entry decide first', () => {
      expect(
        securityJournalRevertProblem(
          entryOf({
            check: 'xx.nothing',
            status: 'reverted',
            revertedTimestamp: '2026-12-16T00:00:00.000Z',
            revertedCredential: 'u',
          }),
          'frodo'
        )
      ).toBe('The change was reverted already');
      expect(
        securityJournalRevertProblem(
          entryOf({ check: 'xx.nothing', reversible: false }),
          'frodo'
        )
      ).toBe('The mitigation of this entry cannot be reverted');
    });
  });
});

describe('the realm of an entry', () => {
  it.each([
    '/alpha',
    'alpha',
    ' alpha ',
    'alpha\n',
    '/alpha/',
    '/',
    '/parent/child',
    '/Team_1.a-b',
  ])('is usable as %j', (realm) => {
    expect(securityJournalEntryProblem(entryOf({ realm }))).toBeNull();
  });

  it.each([
    'bravo?x=1',
    'bravo#',
    '%2e%2e/bravo',
    'alpha/../bravo',
    'bravo/realms/x',
    'a b',
    '..',
    '.',
    'a\\b',
    'bravo\u202e',
    'ünïcode',
  ])(
    'is not usable as %j, because it would be part of a request path',
    (realm) => {
      expect(securityJournalEntryProblem(entryOf({ realm }))).toBe(
        'has no usable realm'
      );
      expect(() =>
        validateSecurityJournal(journalOf(entryOf({ realm })))
      ).toThrow('The security journal entry 0 has no usable realm');
    }
  );
});
