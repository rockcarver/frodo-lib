/**
 * Run tests
 *
 *        npm run test:only DefaultJourneys.unit
 *
 * `resolveDefaultJourneys`: which settings name a candidate "default journey",
 * how the lockout-coverage flags of a candidate and of its inner journeys turn
 * into `unprotected`/`doubt`, and that what cannot be read is told as unread and
 * never throws. No recording, no tenant.
 */
import { jest } from '@jest/globals';
import type { State } from '../../../shared/State';
import { SecuritySourceNotApplicableError } from '../Evaluate';
import { resolveDefaultJourneys } from './DefaultJourneys';

const state = {} as State;

/** A journeys-source record with the session-gate fields the type expects but no test here reads. */
const journeyRecord = (id: string, lockout: Record<string, unknown> = {}) => ({
  _id: id,
  enabled: true,
  innerTreeOnly: false,
  transactionalOnly: false,
  noSession: false,
  mustRun: false,
  verdict: 'GATED',
  identitySource: false,
  createsAccount: false,
  sessionBound: false,
  denyReachesSuccess: false,
  callers: 0,
  path: [],
  opaqueNodes: 0,
  lockoutUnbounded: false,
  lockoutUnboundedDoubt: false,
  lockoutUnboundedPath: [],
  lockoutRetryWithoutLock: false,
  lockoutRetryWithoutLockDoubt: false,
  lockoutRetryWithoutLockPath: [],
  innerJourneys: [],
  innerJourneysUnread: false,
  nodesUnread: false,
  wiringUnread: false,
  ...lockout,
});

describe('resolveDefaultJourneys: which settings name a candidate', () => {
  it('names nothing, and reads no journey, when none of the three settings names one', async () => {
    const readJourneys = jest.fn();
    const result = await resolveDefaultJourneys(
      {
        state,
        authnSettings: { core: {} },
        oauth2Provider: { advancedOAuth2Config: {} },
      },
      { readJourneys }
    );
    expect(result).toEqual({ findings: [], notAssessed: [] });
    expect(readJourneys).not.toHaveBeenCalled();
  });

  it.each([
    ['absent', undefined],
    ['empty text', ''],
    ['the "no journey" placeholder', '[Empty]'],
  ])('treats %s as naming no journey', async (_name, value) => {
    const readJourneys = jest.fn();
    const result = await resolveDefaultJourneys(
      {
        state,
        authnSettings: { core: { orgConfig: value, adminAuthModule: value } },
        oauth2Provider: {
          advancedOAuth2Config: { passwordGrantAuthService: value },
        },
      },
      { readJourneys }
    );
    expect(result).toEqual({ findings: [], notAssessed: [] });
    expect(readJourneys).not.toHaveBeenCalled();
  });

  it.each([
    ['a number', 7],
    ['an object', {}],
  ])(
    'tells %s as unread, never as a setting that names none',
    async (_n, value) => {
      const result = await resolveDefaultJourneys(
        {
          state,
          authnSettings: { core: { orgConfig: value } },
          oauth2Provider: null,
        },
        { readJourneys: jest.fn() }
      );
      expect(result.unread).toContain('core.orgConfig');
    }
  );

  it.each([
    ['the authentication settings', { authnSettings: {} }, 'core'],
    [
      'the provider',
      { authnSettings: { core: {} }, oauth2Provider: {} },
      'advancedOAuth2Config',
    ],
  ])('tells %s without its section as unread', async (_n, given, section) => {
    const result = await resolveDefaultJourneys(
      { state, oauth2Provider: null, ...given },
      { readJourneys: jest.fn() }
    );
    expect(result.unread).toContain(`no \`${section}\` section`);
  });

  it('asks the journeys source for each distinct name, once, deduplicated', async () => {
    const readJourneys = jest.fn(async () => []);
    await resolveDefaultJourneys(
      {
        state,
        authnSettings: {
          core: { orgConfig: 'Login', adminAuthModule: 'Login' },
        },
        oauth2Provider: {
          advancedOAuth2Config: { passwordGrantAuthService: 'ROPCLogin' },
        },
      },
      { readJourneys }
    );
    expect(readJourneys).toHaveBeenCalledTimes(1);
    expect(readJourneys).toHaveBeenCalledWith({
      state,
      scope: { subjects: ['Login', 'ROPCLogin'] },
      innerJourneys: true,
    });
  });

  it('reports a name the journeys source does not answer for as not assessed, by source, never a finding', async () => {
    const readJourneys = jest.fn(async () => []);
    const result = await resolveDefaultJourneys(
      {
        state,
        authnSettings: {
          core: { orgConfig: 'Login', adminAuthModule: 'ldapService' },
        },
        oauth2Provider: { advancedOAuth2Config: {} },
      },
      { readJourneys }
    );
    expect(result.findings).toEqual([]);
    expect(result.notAssessed).toEqual(
      expect.arrayContaining([
        { source: 'orgConfig', journeyId: 'Login' },
        { source: 'adminAuthModule', journeyId: 'ldapService' },
      ])
    );
    expect(result.notAssessed).toHaveLength(2);
  });
});

describe('resolveDefaultJourneys: reading the lockout-coverage flags of a resolved candidate', () => {
  const resolveOne = async (lockout: Record<string, unknown>) => {
    const readJourneys = jest.fn(async () => [journeyRecord('Login', lockout)]);
    const result = await resolveDefaultJourneys(
      {
        state,
        authnSettings: { core: { orgConfig: 'Login' } },
        oauth2Provider: { advancedOAuth2Config: {} },
      },
      { readJourneys }
    );
    expect(result.findings).toHaveLength(1);
    return result.findings[0];
  };

  it('is unprotected, confident, on an unbounded loop', async () => {
    const finding = await resolveOne({
      lockoutUnbounded: true,
      lockoutUnboundedDoubt: false,
      lockoutUnboundedPath: ['A[Foo]false'],
    });
    expect(finding).toMatchObject({
      source: 'orgConfig',
      journeyId: 'Login',
      unprotected: true,
      doubt: false,
      path: ['A[Foo]false'],
    });
  });

  it('is a doubt, never unprotected, when the unbounded loop rests on an opaque node', async () => {
    const finding = await resolveOne({
      lockoutUnbounded: true,
      lockoutUnboundedDoubt: true,
      lockoutUnboundedPath: ['A[Foo]false'],
    });
    expect(finding).toMatchObject({ unprotected: false, doubt: true });
  });

  it('is unprotected on a Retry Limit node with no Account Lockout node following it', async () => {
    const finding = await resolveOne({
      lockoutRetryWithoutLock: true,
      lockoutRetryWithoutLockDoubt: false,
      lockoutRetryWithoutLockPath: ['Retry[RetryLimitDecisionNode]Reject'],
    });
    expect(finding).toMatchObject({
      unprotected: true,
      doubt: false,
      path: ['Retry[RetryLimitDecisionNode]Reject'],
    });
  });

  it('is clean when every flag was read and none is raised', async () => {
    const finding = await resolveOne({});
    expect(finding).toMatchObject({
      unprotected: false,
      doubt: false,
      path: [],
    });
  });

  it.each([
    ['a walk that was cut short for a loop', { lockoutUnboundedDoubt: true }],
    ['a walk that was cut short', { lockoutRetryWithoutLockDoubt: true }],
    ['a flag that is missing', { lockoutUnbounded: undefined }],
    ['a doubt flag that is missing', { lockoutUnboundedDoubt: undefined }],
    ['a flag that is a text', { lockoutRetryWithoutLock: 'false' }],
    ['inner journeys that are not told', { innerJourneys: undefined }],
    ['an inner journey that cannot be told', { innerJourneysUnread: true }],
  ])('is a doubt, never clean, with %s', async (_n, flags) => {
    const finding = await resolveOne(flags);
    expect(finding).toMatchObject({ unprotected: false, doubt: true });
  });

  it.each([
    ['a doubt flag that is missing', { lockoutUnboundedDoubt: undefined }],
    ['a doubt flag that is a text', { lockoutUnboundedDoubt: 'false' }],
    ['a disabled journey', { enabled: false }],
    ['an inner-tree-only journey', { innerTreeOnly: true }],
    ['a transactional-only journey', { transactionalOnly: true }],
    [
      'a journey that does not say whether it is enabled',
      { enabled: undefined },
    ],
  ])('is no definite finding with a raised flag and %s', async (_n, extra) => {
    const finding = await resolveOne({
      lockoutUnbounded: true,
      ...extra,
    });
    expect(finding).toMatchObject({ unprotected: false, doubt: true });
  });

  it('prefers the unbounded path over the retry-without-lock path when both are definite', async () => {
    const finding = await resolveOne({
      lockoutUnbounded: true,
      lockoutUnboundedDoubt: false,
      lockoutUnboundedPath: ['unbounded-path'],
      lockoutRetryWithoutLock: true,
      lockoutRetryWithoutLockDoubt: false,
      lockoutRetryWithoutLockPath: ['retry-path'],
    });
    expect(finding.path).toEqual(['unbounded-path']);
  });
});

describe('resolveDefaultJourneys: inner journeys', () => {
  const LOOP = {
    lockoutUnbounded: true,
    lockoutUnboundedPath: ['inner-loop'],
  };
  const resolveWith = async (
    root: Record<string, unknown>,
    ...inner: [string, Record<string, unknown>][]
  ) => {
    const readJourneys = jest.fn(async () => [
      journeyRecord('Login', root),
      ...inner.map(([id, flags]) => journeyRecord(id, flags)),
    ]);
    const result = await resolveDefaultJourneys(
      {
        state,
        authnSettings: { core: { orgConfig: 'Login' } },
        oauth2Provider: null,
      },
      { readJourneys }
    );
    return result.findings[0];
  };

  it('reports a loop of an inner journey of an inner journey, and names it', async () => {
    const finding = await resolveWith(
      { innerJourneys: ['A'] },
      ['A', { innerJourneys: ['B', 'Login'], innerTreeOnly: true }],
      ['B', { ...LOOP, innerTreeOnly: true, innerJourneys: ['A'] }]
    );
    expect(finding).toMatchObject({
      unprotected: true,
      doubt: false,
      innerJourneyId: 'B',
      path: ['inner-loop'],
    });
  });

  it('is a doubt, never clean, for a journey that evaluates one with nothing to show', async () => {
    const finding = await resolveWith({ innerJourneys: ['A'] }, ['A', {}]);
    expect(finding).toMatchObject({ unprotected: false, doubt: true });
  });

  it('is a doubt for a Retry Limit without a lock in an inner journey: the journey around it may lock', async () => {
    const finding = await resolveWith({ innerJourneys: ['A'] }, [
      'A',
      { lockoutRetryWithoutLock: true },
    ]);
    expect(finding).toMatchObject({ unprotected: false, doubt: true });
  });

  it.each([
    ['rests on a doubt', { ...LOOP, lockoutUnboundedDoubt: true }],
    ['is in a disabled journey', { ...LOOP, enabled: false }],
  ])('is a doubt for a loop that %s', async (_n, flags) => {
    const finding = await resolveWith({ innerJourneys: ['A'] }, ['A', flags]);
    expect(finding).toMatchObject({ unprotected: false, doubt: true });
  });

  it.each([
    ['a node not read', { nodesUnread: true }, {}],
    ['a node of an inner journey not read', {}, { nodesUnread: true }],
    ['nothing told of its nodes', { nodesUnread: undefined }, {}],
    ['wiring that cannot be read', { wiringUnread: true }, {}],
    ['wiring of an inner journey unread', {}, { wiringUnread: true }],
    ['nothing told of its wiring', { wiringUnread: undefined }, {}],
    ['an inner journey that cannot be told', { innerJourneysUnread: true }, {}],
  ])('is unread, not clean, with %s', async (_n, root, inner) => {
    const result = await resolveDefaultJourneys(
      {
        state,
        authnSettings: { core: { orgConfig: 'Login' } },
        oauth2Provider: null,
      },
      {
        readJourneys: jest.fn(async () => [
          journeyRecord('Login', { innerJourneys: ['A'], ...root }),
          journeyRecord('A', inner),
        ]),
      }
    );
    expect(result.unread).toContain('`Login`');
    expect(result.findings[0].unprotected).toBe(false);
  });

  it('does not let a doubt of the journey itself hide a loop of an inner one', async () => {
    const finding = await resolveWith(
      {
        innerJourneys: ['A', 'B'],
        lockoutUnbounded: true,
        lockoutUnboundedDoubt: true,
      },
      ['A', { ...LOOP, lockoutUnboundedDoubt: true }],
      ['B', LOOP]
    );
    expect(finding).toMatchObject({ unprotected: true, innerJourneyId: 'B' });
  });

  it('follows a long chain of inner journeys once each', async () => {
    const chain = Array.from(
      { length: 20_000 },
      (_, n): [string, Record<string, unknown>] => [
        `j${n}`,
        { innerJourneys: [`j${n + 1}`, 'j0'] },
      ]
    );
    chain.push(['j20000', LOOP]);
    const finding = await resolveWith({ innerJourneys: ['j0'] }, ...chain);
    expect(finding).toMatchObject({ innerJourneyId: 'j20000' });
  });
});

describe('resolveDefaultJourneys: the journey of the password grant', () => {
  const grant = async (
    options: Record<string, unknown>,
    readers: Record<string, unknown> = {}
  ) => {
    const readJourneys = jest.fn(async () => [
      journeyRecord('Org'),
      journeyRecord('ROPC'),
    ]);
    return resolveDefaultJourneys(
      { state, passwordGrantOnly: true, ...options },
      { readJourneys, ...readers }
    );
  };

  it("is the provider's, and the authentication settings are not read for it", async () => {
    const readAuthenticationSettings = jest.fn();
    const result = await grant(
      {
        oauth2Provider: {
          advancedOAuth2Config: { passwordGrantAuthService: 'ROPC' },
        },
      },
      { readAuthenticationSettings }
    );
    expect(result.passwordGrant).toEqual({
      source: 'passwordGrantAuthService',
      journeyId: 'ROPC',
    });
    expect(result.findings).toHaveLength(1);
    expect(readAuthenticationSettings).not.toHaveBeenCalled();
  });

  it.each([[undefined], [''], ['[Empty]']])(
    "is the realm's orgConfig where the provider names %p",
    async (passwordGrantAuthService) => {
      const result = await grant({
        oauth2Provider: {
          advancedOAuth2Config: { passwordGrantAuthService },
        },
        authnSettings: {
          core: { orgConfig: 'Org', adminAuthModule: 'ROPC' },
        },
      });
      expect(result.passwordGrant).toEqual({
        source: 'orgConfig',
        journeyId: 'Org',
      });
      expect(result.findings.map((finding) => finding.journeyId)).toEqual([
        'Org',
      ]);
      expect(result.unread).toBeUndefined();
    }
  );

  it('is unread where neither names one', async () => {
    const result = await grant({
      oauth2Provider: { advancedOAuth2Config: {} },
      authnSettings: { core: {} },
    });
    expect(result.passwordGrant).toBeUndefined();
    expect(result.unread).toContain('password grant');
  });

  it('is none, and read, for a realm without an OAuth2 provider', async () => {
    const result = await grant({}, { readProvider: async () => null });
    expect(result).toEqual({ findings: [], notAssessed: [] });
  });
});

describe('resolveDefaultJourneys: what cannot be read is told, and never thrown', () => {
  const down = async () => {
    throw new Error('down (HTTP 500)');
  };
  const settings = async () => ({ core: { orgConfig: 'Login' } });
  const provider = async () => ({
    advancedOAuth2Config: { passwordGrantAuthService: 'Login' },
  });
  const journeys = async () => [journeyRecord('Login')];

  it('reads authn-settings and the OAuth2 provider itself when not given, through the injected readers', async () => {
    const readAuthenticationSettings = jest.fn(settings);
    const readProvider = jest.fn(provider);
    const result = await resolveDefaultJourneys(
      { state },
      { readAuthenticationSettings, readProvider, readJourneys: journeys }
    );
    expect(readAuthenticationSettings).toHaveBeenCalledWith({ state });
    expect(readProvider).toHaveBeenCalledWith({ state });
    expect(result.findings).toHaveLength(2);
    expect(result.unread).toBeUndefined();
  });

  it.each([
    [
      'the authentication settings',
      { readAuthenticationSettings: down },
      ['passwordGrantAuthService'],
    ],
    ['the OAuth2 provider', { readProvider: down }, ['orgConfig']],
    ['the journeys', { readJourneys: down }, []],
  ])(
    'tells a failed read of %s and keeps what it can',
    async (_n, failing, found) => {
      const result = await resolveDefaultJourneys(
        { state },
        {
          readAuthenticationSettings: settings,
          readProvider: provider,
          readJourneys: journeys,
          ...failing,
        }
      );
      expect(result.unread).toBe('down (HTTP 500)');
      expect(result.findings.map((finding) => finding.source)).toEqual(found);
    }
  );

  it('does not tell a source that the deployment does not offer as unread', async () => {
    const result = await resolveDefaultJourneys(
      { state },
      {
        readAuthenticationSettings: async () => {
          throw new SecuritySourceNotApplicableError('not offered');
        },
        readProvider: async () => null,
      }
    );
    expect(result).toEqual({ findings: [], notAssessed: [] });
  });
});
