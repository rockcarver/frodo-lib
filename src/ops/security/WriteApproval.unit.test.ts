/**
 * Run tests
 *
 *        npm run test:only WriteApproval.unit
 *
 * The digest of what a plan would write and ask, and the check of an approval
 * against a fresh plan. No tenant and no recording: the sources are answered
 * by `readSource`, as in a scan.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { FrodoError } from '../FrodoError';
import { loadSecurityCatalogue, SECURITY_CAPABILITIES } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import {
  planMitigation,
  scanSecurity,
  type PlanSecurityMitigationOptions,
  type ScanSecurityOptions,
} from './SecurityOps';
import type {
  SecurityCheck,
  SecurityFinding,
  SecurityResolvedWrite,
  SecuritySourceName,
  SecurityWriteApproval,
  SecurityWritePlan,
} from './SecurityTypes';
import {
  checkSecurityWriteApproval,
  securityWritesDigest,
} from './WriteApproval';

const policy = policyJson as Record<string, unknown>;
const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
});
const loaded = loadSecurityCatalogue({ policy, versions, mode: 'author' });
const TREE_COOKIE = 'authn.tree-cookie-not-httponly';

type Answers = Partial<Record<SecuritySourceName, unknown>>;
/** A source reader that answers from the data (a copy each time) and fails on a source that nobody expects. */
const readerOf = (answers: Answers) =>
  jest.fn((name: SecuritySourceName) => {
    if (!(name in answers))
      throw new Error(`the source ${name} was read, and nobody expected it`);
    return structuredClone(answers[name]);
  });
const scan = async (
  checks: string[],
  readSource: ScanSecurityOptions['readSource'],
  extra: Partial<ScanSecurityOptions> = {}
): Promise<SecurityFinding[]> =>
  (
    await scanSecurity({
      state,
      realm: 'alpha',
      versions,
      checks,
      readSource,
      ...extra,
    })
  ).findings;
const plan = (
  findings: SecurityFinding[],
  readSource: ScanSecurityOptions['readSource'],
  extra: PlanSecurityMitigationOptions = {}
): Promise<SecurityWritePlan[]> =>
  planMitigation({ state, findings, versions, readSource, ...extra });

const treeCookie = (httpOnly: boolean) => ({
  trees: { authenticationTreeCookieHttpOnly: httpOnly },
});
const setStep = (path: string, from: unknown, to: unknown) =>
  ({ op: 'set', path, from, to, writes: true }) as SecurityResolvedWrite;
const assertStep = (path: string, value: unknown) =>
  ({
    op: 'assert',
    that: { path, op: 'eq', value },
    writes: false,
  }) as SecurityResolvedWrite;

/** A plan that is ready, with the digest that the library would give it. */
const readyPlan = (
  writes: SecurityResolvedWrite[],
  confirm: string[],
  over: Partial<SecurityWritePlan> = {}
): SecurityWritePlan => {
  const preconditions = confirm.map((message) => ({
    kind: 'confirm' as const,
    message,
  }));
  return {
    findingId: 'SEC-ATH-0123ABCD',
    status: 'ready',
    fingerprint: 'abcdef012345',
    writes,
    report: {
      level: 1,
      strategy: 'assisted',
      summary: 'Fix it.',
      params: {},
      steps: [],
      preconditions,
      reversible: true,
    },
    writesDigest: securityWritesDigest(writes, preconditions),
    ...over,
  };
};

describe('the digest of what a plan would write and ask', () => {
  const writes = [
    setStep('trees.flag', false, true),
    assertStep('trees.flag', true),
  ];
  const messages = ['One thing may stop working.'];
  const confirm = (list: string[]) =>
    list.map((message) => ({ kind: 'confirm' as const, message }));
  const digest = securityWritesDigest(writes, confirm(messages));

  it('is lower case hexadecimal SHA-256 text, the same for the same input every time', () => {
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(
      securityWritesDigest(structuredClone(writes), confirm(messages))
    ).toBe(digest);
  });

  it('does not depend on the order of the members of an object', () => {
    const reordered = [
      {
        writes: true,
        to: true,
        from: false,
        path: 'trees.flag',
        op: 'set',
      } as SecurityResolvedWrite,
      {
        writes: false,
        that: { value: true, op: 'eq', path: 'trees.flag' },
        op: 'assert',
      } as SecurityResolvedWrite,
    ];
    expect(securityWritesDigest(reordered, confirm(messages))).toBe(digest);
  });

  it.each([
    [
      'the value that would be written',
      [setStep('trees.flag', false, 'yes'), writes[1]],
      messages,
    ],
    [
      'the value that it replaces',
      [setStep('trees.flag', null, true), writes[1]],
      messages,
    ],
    [
      'the path that would be written',
      [setStep('trees.other', false, true), writes[1]],
      messages,
    ],
    [
      'an assertion that has to hold afterwards',
      [writes[0], assertStep('trees.flag', false)],
      messages,
    ],
    ['a step that is added', [...writes, setStep('a.b', 1, 2)], messages],
    ['the order of the steps', [writes[1], writes[0]], messages],
    ['a step that is left out', [writes[0]], messages],
    ['the text of a confirm message', writes, ['One thing may stop working!']],
    ['a confirm message that is added', writes, [...messages, 'Another.']],
    ['no confirm message', writes, []],
  ])('changes with %s', (_name, otherWrites, otherMessages) => {
    const other = securityWritesDigest(
      otherWrites as SecurityResolvedWrite[],
      confirm(otherMessages as string[])
    );
    expect(other).toMatch(/^[0-9a-f]{64}$/);
    expect(other).not.toBe(digest);
  });

  it('changes with the order of two confirm messages, which a person is shown in that order', () => {
    const forward = securityWritesDigest(
      writes,
      confirm(['First.', 'Second.'])
    );
    const backward = securityWritesDigest(
      writes,
      confirm(['Second.', 'First.'])
    );
    expect(forward).toMatch(/^[0-9a-f]{64}$/);
    expect(backward).toMatch(/^[0-9a-f]{64}$/);
    expect(forward).not.toBe(backward);
  });

  it('counts the confirm messages and nothing else of the preconditions', () => {
    const preconditions = [
      ...confirm(messages),
      { kind: 'references' as const, message: 'Check who uses it.' },
      { kind: 'traffic' as const, message: 'Look at the traffic.' },
    ];
    expect(securityWritesDigest(writes, preconditions)).toBe(digest);
    expect(securityWritesDigest(writes, undefined)).toBe(
      securityWritesDigest(writes, [])
    );
  });

  it('holds none of the values that it covers', () => {
    const secret = 'placeholder-secret-value-0001';
    const text = securityWritesDigest(
      [setStep('a.b', secret, `${secret}-next`)],
      confirm([secret])
    );
    expect(text).not.toContain(secret);
  });

  describe('for writes that cannot be written out', () => {
    const NOT_WRITTEN_OUT =
      'The raw writes of a plan cannot be written out, so no approval can be bound to them';
    const refusal = (writes: SecurityResolvedWrite[]): unknown => {
      try {
        securityWritesDigest(writes, undefined);
      } catch (error) {
        return error;
      }
      return undefined;
    };
    const hold = () => {
      const list: unknown[] = ['a'];
      list.push(list);
      return list;
    };

    it.each([
      ['a list that holds itself', () => [setStep('a.b', hold(), true)]],
      [
        'an object that holds itself',
        () => {
          const self: Record<string, unknown> = {};
          self.self = self;
          return [setStep('a.b', self, true)];
        },
      ],
      ['a BigInt', () => [setStep('a.b', 1n, true)]],
      [
        'a member that throws when it is read',
        () => [
          setStep(
            'a.b',
            Object.defineProperty({}, 'x', {
              enumerable: true,
              get() {
                throw new Error('placeholder-secret-value-0002');
              },
            }),
            true
          ),
        ],
      ],
    ])('refuses %s with a FrodoError of a fixed text', (_what, make) => {
      const error = refusal(make());
      expect(error).toBeInstanceOf(FrodoError);
      expect((error as FrodoError).message).toBe(NOT_WRITTEN_OUT);
    });

    it('does not carry the cause, which can hold a value', () => {
      const error = refusal([
        setStep(
          'a.b',
          Object.defineProperty({}, 'x', {
            enumerable: true,
            get() {
              throw new Error('placeholder-secret-value-0003');
            },
          }),
          true
        ),
      ]) as FrodoError;
      expect(JSON.stringify(error.message)).not.toContain('placeholder');
      expect(JSON.stringify(error.getCombinedMessage())).not.toContain(
        'placeholder'
      );
      expect(error.originalErrors ?? []).toEqual([]);
    });
  });
});

describe('the check of an approval against a fresh plan', () => {
  const writes = [
    setStep('trees.flag', false, true),
    assertStep('trees.flag', true),
  ];
  const messages = ['One thing may stop working.'];
  const fresh = readyPlan(writes, messages);
  const approved: SecurityWriteApproval = {
    findingId: fresh.findingId,
    writesDigest: fresh.writesDigest as string,
  };
  const check = (
    approval: SecurityWriteApproval | undefined,
    over: Partial<SecurityWritePlan> = {},
    fingerprint = 'abcdef012345'
  ) =>
    checkSecurityWriteApproval({
      plan: { ...fresh, ...over },
      approval,
      fingerprint,
    });

  it('approves the plan whose digest it holds, for the finding that the caller saw', () => {
    expect(check(approved)).toEqual({ approved: true });
  });

  it('does not complete an approval from a polluted Object.prototype: a member that the approval lacks is a member that it does not have', () => {
    const polluted: Record<string, unknown> = { ...approved };
    for (const [name, value] of Object.entries(polluted))
      Object.defineProperty(Object.prototype, name, {
        value,
        configurable: true,
        writable: true,
        enumerable: false,
      });
    try {
      expect(check({} as SecurityWriteApproval)).toEqual({
        approved: false,
        reason: 'The approval is not well formed',
      });
      expect(
        check({ findingId: approved.findingId } as SecurityWriteApproval)
      ).toEqual({
        approved: false,
        reason: 'The approval is not well formed',
      });
      expect(
        check({
          writesDigest: approved.writesDigest,
        } as SecurityWriteApproval)
      ).toEqual({
        approved: false,
        reason: 'The approval is not well formed',
      });
      expect(check(approved)).toEqual({ approved: true });
    } finally {
      for (const name of Object.keys(polluted))
        delete (Object.prototype as unknown as Record<string, unknown>)[name];
    }
  });

  it.each([
    ['no approval', undefined, 'The finding has no approval'],
    [
      'a null approval',
      null as unknown as SecurityWriteApproval,
      'The finding has no approval',
    ],
    [
      'an approval that is not an object',
      'yes' as unknown as SecurityWriteApproval,
      'The approval is not well formed',
    ],
    [
      'an approval without a finding id',
      { writesDigest: approved.writesDigest } as SecurityWriteApproval,
      'The approval is not well formed',
    ],
    [
      'an approval with an empty finding id',
      { ...approved, findingId: '' },
      'The approval is not well formed',
    ],
    [
      'an approval without a digest',
      { findingId: approved.findingId } as SecurityWriteApproval,
      'The approval is not well formed',
    ],
    [
      'an approval with a digest that is not text',
      { ...approved, writesDigest: 42 as unknown as string },
      'The approval is not well formed',
    ],
    [
      'an approval with an empty digest',
      { ...approved, writesDigest: '' },
      'The approval is not well formed',
    ],
    [
      'an approval that only inherits its members',
      Object.create(approved) as SecurityWriteApproval,
      'The approval is not well formed',
    ],
    [
      'an approval whose members are getters of a class',
      new (class {
        get findingId() {
          return approved.findingId;
        }
        get writesDigest() {
          return approved.writesDigest;
        }
      })() as SecurityWriteApproval,
      'The approval is not well formed',
    ],
    [
      'an approval whose members are getters of its own, which are never called',
      Object.defineProperties(
        {},
        {
          findingId: { get: () => approved.findingId, enumerable: true },
          writesDigest: { get: () => approved.writesDigest, enumerable: true },
        }
      ) as SecurityWriteApproval,
      'The approval is not well formed',
    ],
    [
      'an approval for another finding',
      { ...approved, findingId: 'SEC-ATH-FFFFFFFF' },
      'The approval is for another finding',
    ],
    [
      'a digest that is another digest',
      { ...approved, writesDigest: 'a'.repeat(64) },
      'What would be written is not what was approved',
    ],
    [
      'a digest whose last character is another one',
      {
        ...approved,
        writesDigest: `${approved.writesDigest.slice(0, -1)}${approved.writesDigest.endsWith('0') ? '1' : '0'}`,
      },
      'What would be written is not what was approved',
    ],
    [
      'the right digest in upper case',
      { ...approved, writesDigest: approved.writesDigest.toUpperCase() },
      'What would be written is not what was approved',
    ],
    [
      'the right digest with a space around it',
      { ...approved, writesDigest: ` ${approved.writesDigest} ` },
      'What would be written is not what was approved',
    ],
    [
      'the first half of the right digest',
      { ...approved, writesDigest: approved.writesDigest.slice(0, 32) },
      'What would be written is not what was approved',
    ],
  ])('refuses %s', (_name, approval, reason) => {
    expect(check(approval)).toEqual({ approved: false, reason });
  });

  it('refuses when the finding shows something else than the caller saw, with the right digest', () => {
    expect(check(approved, {}, 'ffffffffffff')).toEqual({
      approved: false,
      reason: 'What the finding shows is not what it showed when it was seen',
    });
    expect(check(approved, { fingerprint: undefined })).toEqual({
      approved: false,
      reason: 'What the finding shows is not what it showed when it was seen',
    });
  });

  it.each([
    ['both missing', undefined, undefined],
    ['both empty', '', ''],
  ])(
    'refuses when the plan and the caller have no fingerprint: %s',
    (_name, held, given) => {
      expect(
        checkSecurityWriteApproval({
          plan: { ...fresh, fingerprint: held },
          approval: approved,
          fingerprint: given as unknown as string,
        })
      ).toEqual({
        approved: false,
        reason: 'What the finding shows is not what it showed when it was seen',
      });
    }
  );

  it.each(['manual', 'changed', 'gone', 'unreadable', 'refused'] as const)(
    'refuses a plan that is %s, even with the digest of a plan that was ready',
    (status) => {
      expect(check(approved, { status })).toEqual({
        approved: false,
        reason: 'The plan is not ready, so there is nothing to approve',
      });
    }
  );

  it('refuses when what the plan would write is not what was approved, whatever the plan says its digest is', () => {
    const other = [setStep('trees.flag', false, 'yes'), writes[1]];
    expect(
      check(approved, { writes: other, writesDigest: approved.writesDigest })
    ).toEqual({
      approved: false,
      reason: 'What would be written is not what was approved',
    });
  });

  it('works the digest out again: an approval of the right digest holds even if the plan carries another one', () => {
    expect(check(approved, { writesDigest: 'b'.repeat(64) })).toEqual({
      approved: true,
    });
  });

  it.each([
    [
      'a value that holds itself',
      () => {
        const value: Record<string, unknown> = {};
        value.self = value;
        return value;
      },
    ],
    ['a BigInt', () => 10n],
    [
      'a list nested 200000 levels deep',
      () => {
        let value: unknown = [];
        for (let level = 0; level < 200000; level++) value = [value];
        return value;
      },
    ],
    [
      'a value that throws when it is turned into JSON',
      () => ({
        toJSON() {
          throw new Error('placeholder failure');
        },
      }),
    ],
  ])(
    'refuses, and does not throw, when the plan holds %s that cannot be written out',
    (_name, make) => {
      expect(
        check(approved, { writes: [setStep('trees.flag', false, make())] })
      ).toEqual({
        approved: false,
        reason: 'What would be written is not what was approved',
      });
    }
  );

  it('refuses when a confirm message that the person was shown has changed', () => {
    const report = fresh.report as NonNullable<SecurityWritePlan['report']>;
    expect(
      check(approved, {
        report: {
          ...report,
          preconditions: [{ kind: 'confirm', message: 'Something else.' }],
        },
      })
    ).toEqual({
      approved: false,
      reason: 'What would be written is not what was approved',
    });
  });

  it('never names a value in a refusal', () => {
    const secret = 'placeholder-secret-value-0002';
    const plain = readyPlan([setStep('a.b', secret, `${secret}-x`)], [secret]);
    const result = checkSecurityWriteApproval({
      plan: plain,
      approval: { findingId: plain.findingId, writesDigest: 'c'.repeat(64) },
      fingerprint: 'abcdef012345',
    });
    expect(result.approved).toBe(false);
    expect(JSON.stringify(result)).not.toContain(secret);
  });
});

describe('the digest on the plans of the library', () => {
  const tree = () => ({ 'authn-settings': treeCookie(false) }) as Answers;

  it('is on a plan that is ready, and is the digest of its writes and confirm messages', async () => {
    const readSource = readerOf(tree());
    const [found] = await plan(
      await scan([TREE_COOKIE], readSource),
      readSource
    );
    expect(found.status).toBe('ready');
    expect(found.writesDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(found.writesDigest).toBe(
      securityWritesDigest(found.writes, found.report?.preconditions)
    );
    expect(found.report?.preconditions?.map((item) => item.kind)).toEqual([
      'confirm',
    ]);
  });

  it('is on every plan that is ready and on no other, for every bundled check on its own fixtures', async () => {
    const seen = { ready: 0, notReady: 0 };
    for (const check of loaded.checks)
      for (const fixture of check.tests ?? []) {
        // the mitigation of a finding that belongs to no realm is not offered
        if (fixture.expect !== 'finding' || check.component !== 'am') continue;
        const readSource = readerOf({ [check.read]: fixture.data });
        const findings = await scan([check.id], readSource);
        const plans = await plan(findings, readSource, {
          params: { [check.id]: fixture.params ?? {} },
        });
        for (const found of plans) {
          if (found.status === 'ready') {
            seen.ready++;
            expect(found.writesDigest).toBe(
              securityWritesDigest(found.writes, found.report?.preconditions)
            );
          } else {
            seen.notReady++;
            expect('writesDigest' in found).toBe(false);
          }
        }
      }
    expect(seen.ready).toBeGreaterThan(0);
    expect(seen.notReady).toBeGreaterThan(0);
  });

  it.each([
    ['gone', treeCookie(true), 'gone'],
    ['changed', treeCookie(false), 'changed'],
  ])('is not on a plan that is %s', async (_name, now, status) => {
    const before = readerOf(tree());
    const findings = await scan([TREE_COOKIE], before);
    const readSource = readerOf({ 'authn-settings': now });
    const [found] = await plan(
      status === 'changed'
        ? findings.map((finding) => ({ ...finding, fingerprint: 'stale' }))
        : findings,
      status === 'gone' ? readSource : before
    );
    expect(found.status).toBe(status);
    expect('writesDigest' in found).toBe(false);
  });

  it('is not on a plan that is refused or manual', async () => {
    const readSource = readerOf(tree());
    const [finding] = await scan([TREE_COOKIE], readSource);
    const [refused] = await plan(
      [{ ...finding, id: 'SEC-JRN-0123ABCD' }],
      readSource
    );
    expect(refused.status).toBe('refused');
    expect('writesDigest' in refused).toBe(false);
    const manualSource = readerOf({
      'authn-settings': { security: { keyAlias: 'test' } },
    });
    const [found] = await plan(
      await scan(['authn.demo-key-alias'], manualSource),
      manualSource
    );
    expect(found.status).toBe('manual');
    expect('writesDigest' in found).toBe(false);
  });

  describe('on a plan of a customer check, with the same script', () => {
    /** A customer check on the settings of the realm; `to` is what its script sets the flag to. */
    const layerWith = (to: unknown) => ({
      schema: 1,
      catalogue: 'cust',
      namespace: 'xx',
      allowMitigations: true,
      checks: [
        {
          id: 'xx.cookie',
          family: 'XCK',
          title: 'The journey cookie of {realm} is readable',
          name: 'A cookie',
          risk: 'medium',
          explanation: 'The cookie is readable.',
          riskRationale: 'A made-up check for a unit test.',
          applies: { deployments: ['cloud'] },
          read: 'authn-settings',
          evaluate: {
            type: 'property',
            path: 'trees.authenticationTreeCookieHttpOnly',
            op: 'eq',
            value: false,
          },
          subject: { type: 'authn-settings', id: '{realm}' },
          evidence: ['trees.authenticationTreeCookieHttpOnly'],
          mitigation: [
            {
              level: 1,
              strategy: 'assisted',
              summary: 'Set the flag.',
              manual: { console: 'Settings' },
              reversible: true,
              preconditions: [
                { kind: 'confirm', message: 'Scripts may break.' },
              ],
              script: [
                {
                  op: 'set',
                  path: 'trees.authenticationTreeCookieHttpOnly',
                  to,
                },
              ],
            },
          ],
          requires: { lib: SECURITY_CAPABILITIES.baseline },
          tests: [
            { name: 'readable', data: treeCookie(false), expect: 'finding' },
          ],
        },
      ],
    });
    const planOf = async (to: unknown) => {
      const layers = [layerWith(to)] as ScanSecurityOptions['layers'];
      const readSource = readerOf(tree());
      const findings = await scan(['xx.cookie'], readSource, {
        layers,
        allowCustomMitigations: true,
      });
      expect(findings).toHaveLength(1);
      return (
        await plan(findings, readSource, {
          layers,
          allowCustomMitigations: true,
        })
      )[0];
    };

    it('has the digest when the writes make the finding go away', async () => {
      const found = await planOf(true);
      expect(found.status).toBe('ready');
      expect(found.writesDigest).toBe(
        securityWritesDigest(found.writes, found.report?.preconditions)
      );
    });

    describe('is the digest of the raw writes and not of what is printed', () => {
      const urlWith = (password: string) => `https://user:${password}@a/cb`;
      const wrong = {
        approved: false,
        reason: 'What would be written is not what was approved',
      };

      /** The grant check of the bundled catalogue, planned for a client that also has one more grant type, which is where a long text comes from: the data. */
      const grantPlanWith = async (extra: string) => {
        const grantCheck = loaded.checks.find(
          (item) => item.id === 'oauth2.client.password-grant'
        ) as SecurityCheck;
        const fixture = grantCheck.tests?.find(
          (item) => item.expect === 'finding'
        );
        const data = structuredClone(fixture?.data) as Record<string, any>;
        const client = (Array.isArray(data) ? data : [data]).find((item) =>
          JSON.stringify(item).includes('password')
        );
        client.advancedOAuth2ClientConfig.grantTypes.push(extra);
        const readSource = readerOf({ [grantCheck.read]: data });
        const findings = await scan([grantCheck.id], readSource);
        expect(findings).toHaveLength(1);
        return (await plan(findings, readSource))[0];
      };

      /** Two plans that print the same and write something else: their digests, and the approval of the one for the other. */
      const expectApart = (a: SecurityWritePlan, b: SecurityWritePlan) => {
        expect([a.status, b.status]).toEqual(['ready', 'ready']);
        // what a person is shown is the same, what would be written is not
        expect(JSON.stringify(a.report?.steps)).toBe(
          JSON.stringify(b.report?.steps)
        );
        expect(JSON.stringify(a.writes)).not.toBe(JSON.stringify(b.writes));
        expect(a.writesDigest).not.toBe(b.writesDigest);
        expect(a.writesDigest).toBe(
          securityWritesDigest(a.writes, a.report?.preconditions)
        );
        // so the approval of the one is refused for the other
        expect(
          checkSecurityWriteApproval({
            plan: b,
            approval: {
              findingId: a.findingId,
              writesDigest: a.writesDigest as string,
            },
            fingerprint: a.fingerprint as string,
          })
        ).toEqual(wrong);
      };

      it('tells two plans apart that print the same because a report cuts a long text', async () => {
        const long = (tail: string) => `${'g'.repeat(5000)}${tail}`;
        expectApart(
          await grantPlanWith(long('AAAA')),
          await grantPlanWith(long('BBBB'))
        );
      });

      it('tells two plans apart that print the same because a report masks the user info of a URL', async () => {
        expectApart(
          await planOf(urlWith('placeholder-one')),
          await planOf(urlWith('placeholder-two'))
        );
      });

      it('refuses an approval that was made from the printed steps', async () => {
        const found = await planOf(urlWith('placeholder-one'));
        const printed = securityWritesDigest(
          found.report?.steps as unknown as SecurityResolvedWrite[],
          found.report?.preconditions
        );
        expect(printed).not.toBe(found.writesDigest);
        expect(
          checkSecurityWriteApproval({
            plan: found,
            approval: { findingId: found.findingId, writesDigest: printed },
            fingerprint: found.fingerprint as string,
          })
        ).toEqual(wrong);
      });
    });

    it('has none when the simulation says that the finding stays, and the plan is refused', async () => {
      const found = await planOf(false);
      expect(found).toMatchObject({
        status: 'refused',
        writes: [],
        simulation: { clears: false, remaining: 1 },
      });
      expect('writesDigest' in found).toBe(false);
    });
  });

  it('gives an approval that holds against a fresh plan, and that stops holding when a parameter changes what would be written', async () => {
    const data = {
      validator: [
        { type: 'length-based', minPasswordLength: 8, enabled: true },
      ],
    };
    const readSource = readerOf({ 'password-policy': data });
    const findings = await scan(['password.min-length'], readSource);
    const [first] = await plan(findings, readSource);
    expect(first.status).toBe('ready');
    const approval = {
      findingId: first.findingId,
      writesDigest: first.writesDigest as string,
    };
    const again = (await plan(findings, readSource))[0];
    expect(
      checkSecurityWriteApproval({
        plan: again,
        approval,
        fingerprint: findings[0].fingerprint,
      })
    ).toEqual({ approved: true });
    const stricter = (
      await plan(findings, readSource, {
        params: { 'password.min-length': { minLength: 14 } },
      })
    )[0];
    expect(stricter.status).toBe('ready');
    expect(stricter.writesDigest).not.toBe(first.writesDigest);
    expect(
      checkSecurityWriteApproval({
        plan: stricter,
        approval,
        fingerprint: findings[0].fingerprint,
      })
    ).toEqual({
      approved: false,
      reason: 'What would be written is not what was approved',
    });
  });

  it('stops an approval when the policy changes what would be written', async () => {
    const data = { validator: [] };
    const readSource = readerOf({ 'password-policy': data });
    const findings = await scan(['password.min-length'], readSource);
    const [first] = await plan(findings, readSource);
    const [other] = await plan(findings, readSource, {
      policy: { password: { minLength: 20 } },
    });
    expect(first.status).toBe('ready');
    expect(other.status).toBe('ready');
    expect(other.writesDigest).not.toBe(first.writesDigest);
  });
});
