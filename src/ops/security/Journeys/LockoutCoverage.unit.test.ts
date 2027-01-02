/**
 * Run tests
 *
 *        npm run test:only Journeys/LockoutCoverage
 *
 * The structural analysis of `./LockoutCoverage`, over made-up journeys: whether a failing credential-check path loops
 * with nothing that bounds it, whether a Retry Limit Decision node that does bound it is ever paired with an Account
 * Lockout node of the journey's own, and whether such a node's own path still reaches a top-level Failure (the shape
 * that dilutes whatever a realm's own lockout setting counts, confirmed live by program p1264's LOCKOUT research).
 * Shares its graph reading with `analyzeSessionGates`, but asks a different question of it, exactly as
 * `./UngatedAction` does.
 */
import {
  config,
  FAILURE,
  journey,
  journeyFindings,
  ref,
  snapshot,
  SUCCESS,
} from '../../../test/utils/SecurityJourneyKit';
import { analyzeSessionGates } from './Analysis';
import { analyzeLockoutCoverage } from './LockoutCoverage';

const IDENTITY_STORE_OUTCOMES = [
  'TRUE',
  'FALSE',
  'LOCKED',
  'CANCELLED',
  'EXPIRED',
];
const identityStoreGate = (onTrue: string, onFalse: string) =>
  ref('IdentityStoreDecisionNode', {
    TRUE: onTrue,
    FALSE: onFalse,
    LOCKED: FAILURE,
    CANCELLED: FAILURE,
    EXPIRED: FAILURE,
  });

describe('analyzeLockoutCoverage: journey.lockout-unbounded-guessing', () => {
  it('reports a credential node whose failing outcome loops straight back to itself, live-confirmed by J3', () => {
    const data = snapshot(
      [
        journey('unbounded-self-loop', 'gate', {
          gate: identityStoreGate(SUCCESS, 'gate'),
        }),
      ],
      [config('gate', IDENTITY_STORE_OUTCOMES)]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record._id).toBe('unbounded-self-loop');
    expect(record.lockoutUnbounded).toBe(true);
    expect(record.lockoutUnboundedDoubt).toBe(false);
    expect(record.lockoutUnboundedPath.length).toBeGreaterThan(0);
    expect(record.lockoutRetryWithoutLock).toBe(false);
    expect(record.lockoutRealmDiluted).toBe(false);
  });

  it('reports a loop that closes over an earlier node of the same walk, not only a direct self-loop', () => {
    const data = snapshot(
      [
        journey('unbounded-multi-hop-loop', 'gate', {
          gate: identityStoreGate(SUCCESS, 'message'),
          message: ref('MessageNode', { outcome: 'gate' }),
        }),
      ],
      [config('gate', IDENTITY_STORE_OUTCOMES), config('message', ['outcome'])]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(true);
    expect(record.lockoutUnboundedPath.length).toBeGreaterThan(1);
  });

  it('marks the loop a doubt when it closes only through a node the table does not know', () => {
    const data = snapshot(
      [
        journey('unbounded-loop-via-unknown', 'gate', {
          gate: identityStoreGate(SUCCESS, 'mystery'),
          mystery: ref('SomeVendorDecisionNode', { done: 'gate' }),
        }),
      ],
      [config('gate', IDENTITY_STORE_OUTCOMES), config('mystery', ['done'])]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(true);
    expect(record.lockoutUnboundedDoubt).toBe(true);
  });

  it('does not report a failing edge that reaches Failure with no loop and no Retry Limit Decision node at all', () => {
    const data = snapshot(
      [
        journey('no-lockout-at-all', 'gate', {
          gate: identityStoreGate(SUCCESS, FAILURE),
        }),
      ],
      [config('gate', IDENTITY_STORE_OUTCOMES)]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(false);
    expect(record.lockoutUnboundedPath).toEqual([]);
    expect(record.lockoutRetryWithoutLock).toBe(false);
    expect(record.lockoutRealmDiluted).toBe(false);
  });

  it('does not follow an inner journey: a loop that only closes over a wrapping Inner Tree Evaluator node is out of this analysis, by design', () => {
    const data = snapshot(
      [
        journey('unbounded-inner-tree-loop', 'inner', {
          inner: ref('InnerTreeEvaluatorNode', {
            TRUE: SUCCESS,
            FALSE: 'inner',
          }),
        }),
      ],
      [config('inner', ['TRUE', 'FALSE'], { tree: 'some-other-journey' })]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(false);
  });
});

describe('analyzeLockoutCoverage: journey.lockout-not-enforced', () => {
  it('reports a Retry Limit Decision node whose Reject never reaches an Account Lockout node, live-confirmed by J4/J5', () => {
    const data = snapshot(
      [
        journey('retry-without-lock', 'gate', {
          gate: identityStoreGate(SUCCESS, 'retry'),
          retry: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: FAILURE,
          }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('retry', ['Retry', 'Reject'], { retryLimit: 3 }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(false);
    expect(record.lockoutRetryWithoutLock).toBe(true);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(false);
    expect(record.lockoutRetryWithoutLockPath.length).toBeGreaterThan(0);
    // the same Reject also reaches a top-level Failure with no lock of the journey's own in between: the realm
    // dilution mechanism applies here too, exactly as it does wherever nothing of the journey's own protects it
    expect(record.lockoutRealmDiluted).toBe(true);
    expect(record.lockoutRetryLimit).toBe(3);
  });

  it('does not report a Retry Limit Decision node whose Reject reaches an Account Lockout node configured to LOCK', () => {
    const data = snapshot(
      [
        journey('retry-with-lock', 'gate', {
          gate: identityStoreGate(SUCCESS, 'retry'),
          retry: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: 'lock',
          }),
          lock: ref('AccountLockoutNode', { LOCKED: FAILURE }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('retry', ['Retry', 'Reject'], { retryLimit: 5 }),
        config('lock', ['LOCKED'], { lockAction: 'LOCK' }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLock).toBe(false);
    // the journey's own lock still does not change the realm-dilution shape: Reject still reaches Failure, now
    // through the lock node, which is the J6/J7 shape the fallback-diluted check names separately
    expect(record.lockoutRealmDiluted).toBe(true);
    expect(record.lockoutRetryLimit).toBe(5);
  });

  it('treats an Account Lockout node configured to UNLOCK as not a lock', () => {
    const data = snapshot(
      [
        journey('retry-with-unlock-only', 'gate', {
          gate: identityStoreGate(SUCCESS, 'retry'),
          retry: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: 'unlock',
          }),
          unlock: ref('AccountLockoutNode', { UNLOCKED: FAILURE }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('retry', ['Retry', 'Reject'], { retryLimit: 3 }),
        config('unlock', ['UNLOCKED'], { lockAction: 'UNLOCK' }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLock).toBe(true);
  });

  it('marks the finding a doubt when the Account Lockout node past Reject could not be read', () => {
    const data = snapshot(
      [
        journey('retry-lock-unreadable', 'gate', {
          gate: identityStoreGate(SUCCESS, 'retry'),
          retry: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: 'lock',
          }),
          lock: ref('AccountLockoutNode', { LOCKED: FAILURE }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('retry', ['Retry', 'Reject'], { retryLimit: 3 }),
        // no configuration for `lock`: its lockAction cannot be read
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLock).toBe(true);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(true);
  });

  it('marks the finding a doubt when the node’s own outcomes cannot be told apart from its Retry outcome by name', () => {
    const data = snapshot(
      [
        journey('retry-outcomes-unnamed', 'gate', {
          gate: identityStoreGate(SUCCESS, 'retry'),
          retry: ref('RetryLimitDecisionNode', { A: 'gate', B: FAILURE }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('retry', ['A', 'B'], { retryLimit: 3 }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(true);
    expect(record.lockoutRealmDilutedDoubt).toBe(true);
  });
});

describe('analyzeLockoutCoverage: journey.lockout-realm-fallback-diluted', () => {
  it('does not report dilution once the Retry Limit Decision node’s Reject never reaches a top-level Failure', () => {
    const data = snapshot(
      [
        journey('retry-lock-never-fails', 'gate', {
          gate: identityStoreGate(SUCCESS, 'retry'),
          retry: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: 'lock',
          }),
          lock: ref('AccountLockoutNode', { LOCKED: SUCCESS }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('retry', ['Retry', 'Reject'], { retryLimit: 3 }),
        config('lock', ['LOCKED'], { lockAction: 'LOCK' }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRealmDiluted).toBe(false);
    expect(record.lockoutRetryLimit).toBeUndefined();
  });

  it('the gap this check closes: neither of the two checks built on it is reported by the session-gate analysis on its own', async () => {
    const data = snapshot(
      [
        journey('diluted-gap', 'gate', {
          gate: identityStoreGate(SUCCESS, 'retry'),
          retry: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: FAILURE,
          }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('retry', ['Retry', 'Reject'], { retryLimit: 4 }),
      ]
    );
    const gated = analyzeSessionGates(data);
    // the session-gate analysis alone may still report an unrelated finding of its own (this fixture's gate has no
    // anti-automation signal either), but never the two lockout-coverage checks: those need the field this analysis
    // merges in
    const before = (await journeyFindings(gated))['diluted-gap'] ?? [];
    expect(before).not.toEqual(
      expect.arrayContaining([
        'journey.lockout-not-enforced',
        'journey.lockout-realm-fallback-diluted',
      ])
    );
    const [coverage] = analyzeLockoutCoverage(data);
    const merged = gated.map((record) => ({ ...record, ...coverage }));
    const findings = await journeyFindings(merged);
    expect(findings['diluted-gap']).toEqual(
      expect.arrayContaining([
        'journey.lockout-not-enforced',
        'journey.lockout-realm-fallback-diluted',
      ])
    );
  });
});
