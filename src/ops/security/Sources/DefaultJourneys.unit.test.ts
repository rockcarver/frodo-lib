/**
 * Run tests
 *
 *        npm run test:only DefaultJourneys.unit
 *
 * `resolveDefaultJourneys`: which settings name a candidate "default journey",
 * how a candidate's already-computed lockout-coverage flags turn into
 * `unprotected`/`doubt`/`diluted`, and that a read that fails never throws.
 * No recording, no tenant.
 */
import { jest } from '@jest/globals';
import type { State } from '../../../shared/State';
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
    ['a number', 7],
    ['an object', {}],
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
      diluted: false,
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

  it('is never unprotected from dilution alone: a Retry Limit node that still reaches Failure is a softer finding', async () => {
    const finding = await resolveOne({
      lockoutRealmDiluted: true,
      lockoutRealmDilutedDoubt: false,
      lockoutRealmDilutedPath: ['Retry[RetryLimitDecisionNode]Reject'],
      lockoutRetryLimit: 3,
    });
    expect(finding).toMatchObject({
      unprotected: false,
      doubt: false,
      diluted: true,
      dilutedRetryLimit: 3,
      path: ['Retry[RetryLimitDecisionNode]Reject'],
    });
  });

  it('stays diluted, never unprotected, even where the journey also locks the account itself (Retry+LOCK, still dilutes the realm counter)', async () => {
    const finding = await resolveOne({
      lockoutRetryWithoutLock: false,
      lockoutRealmDiluted: true,
      lockoutRealmDilutedDoubt: false,
      lockoutRealmDilutedPath: ['Retry[RetryLimitDecisionNode]Reject'],
      lockoutRetryLimit: 5,
    });
    expect(finding).toMatchObject({ unprotected: false, diluted: true });
  });

  it('is clean (not unprotected, not diluted) when every failing path is realm-covered with no dilution', async () => {
    const finding = await resolveOne({});
    expect(finding).toMatchObject({
      unprotected: false,
      doubt: false,
      diluted: false,
      path: [],
    });
  });

  it('prefers the unbounded path over a diluted path when both are present', async () => {
    const finding = await resolveOne({
      lockoutUnbounded: true,
      lockoutUnboundedDoubt: false,
      lockoutUnboundedPath: ['unbounded-path'],
      lockoutRealmDiluted: true,
      lockoutRealmDilutedDoubt: false,
      lockoutRealmDilutedPath: ['diluted-path'],
    });
    expect(finding.path).toEqual(['unbounded-path']);
  });
});

describe('resolveDefaultJourneys: best effort, never throws for its own cross-reads', () => {
  it('reads authn-settings and the OAuth2 provider itself when not given, through the injected readers', async () => {
    const readAuthenticationSettings = jest.fn(async () => ({
      core: { orgConfig: 'Login' },
    }));
    const readProvider = jest.fn(async () => ({
      advancedOAuth2Config: {},
    }));
    const readJourneys = jest.fn(async () => [journeyRecord('Login')]);
    const result = await resolveDefaultJourneys(
      { state },
      { readAuthenticationSettings, readProvider, readJourneys }
    );
    expect(readAuthenticationSettings).toHaveBeenCalledWith({ state });
    expect(readProvider).toHaveBeenCalledWith({ state });
    expect(result.findings).toHaveLength(1);
  });

  it('never reads authn-settings again when it is given, but still reads the OAuth2 provider', async () => {
    const readAuthenticationSettings = jest.fn();
    const readProvider = jest.fn(async () => ({
      advancedOAuth2Config: { passwordGrantAuthService: 'ROPCLogin' },
    }));
    const readJourneys = jest.fn(async () => [journeyRecord('ROPCLogin')]);
    const result = await resolveDefaultJourneys(
      { state, authnSettings: { core: {} } },
      { readAuthenticationSettings, readProvider, readJourneys }
    );
    expect(readAuthenticationSettings).not.toHaveBeenCalled();
    expect(readProvider).toHaveBeenCalledTimes(1);
    expect(result.findings).toHaveLength(1);
  });

  it('answers nothing, never throws, when the authn-settings read fails and nothing was given', async () => {
    const readAuthenticationSettings = jest.fn(async () => {
      throw new Error('down');
    });
    const readProvider = jest.fn(async () => ({
      advancedOAuth2Config: { passwordGrantAuthService: 'ROPCLogin' },
    }));
    const readJourneys = jest.fn(async () => [journeyRecord('ROPCLogin')]);
    const result = await resolveDefaultJourneys(
      { state },
      { readAuthenticationSettings, readProvider, readJourneys }
    );
    // the org/admin candidates are lost with the failed read, but the password-grant one, from the
    // independently-read provider, still resolves
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].source).toBe('passwordGrantAuthService');
  });

  it('answers nothing, never throws, when the OAuth2-provider read fails', async () => {
    const readAuthenticationSettings = jest.fn(async () => ({
      core: { orgConfig: 'Login' },
    }));
    const readProvider = jest.fn(async () => {
      throw new Error('down');
    });
    const readJourneys = jest.fn(async () => [journeyRecord('Login')]);
    const result = await resolveDefaultJourneys(
      { state },
      { readAuthenticationSettings, readProvider, readJourneys }
    );
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].source).toBe('orgConfig');
  });

  it('answers empty, never throws, when the scoped journeys read fails', async () => {
    const readJourneys = jest.fn(async () => {
      throw new Error('down');
    });
    const result = await resolveDefaultJourneys(
      {
        state,
        authnSettings: { core: { orgConfig: 'Login' } },
        oauth2Provider: { advancedOAuth2Config: {} },
      },
      { readJourneys }
    );
    expect(result).toEqual({ findings: [], notAssessed: [] });
  });
});
