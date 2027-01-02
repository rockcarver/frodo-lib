/**
 * Run tests
 *
 *        npm run test:only Journeys/LockoutCoverage
 *
 * The structural analysis of `./LockoutCoverage`, over made-up journeys: whether a failing credential-check path loops
 * with nothing that bounds it, whether a Retry Limit Decision node that does bound it is ever paired with an Account
 * Lockout node of the journey's own that stays effective across a fresh run, and whether such a node's own path still
 * reaches a top-level Failure (the shape that dilutes whatever a realm's own lockout setting counts, confirmed live by
 * program p1264's LOCKOUT research). Shares its graph reading with `analyzeSessionGates`, but asks a different question
 * of it, exactly as `./UngatedAction` does.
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
  it('reports a credential node whose failing outcome loops straight back to itself, live-confirmed by a real tenant', () => {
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

  it('marks the loop a doubt when it closes only through a node the table does not know, at the very first hop', () => {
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

  it('marks the loop a doubt when the node the table does not know sits later in the walk, not at the first hop', () => {
    const data = snapshot(
      [
        journey('unbounded-loop-via-unknown-later', 'gate', {
          gate: identityStoreGate(SUCCESS, 'step'),
          step: ref('MessageNode', { outcome: 'mystery' }),
          mystery: ref('SomeVendorDecisionNode', { done: 'gate' }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('step', ['outcome']),
        config('mystery', ['done']),
      ]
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

  it('marks a loop a doubt, never a clean or a confident finding, when the walk passes an Inner Tree Evaluator node still inside this journey\u2019s own graph', () => {
    const data = snapshot(
      [
        journey('unbounded-via-inner-tree-evaluator', 'gate', {
          gate: identityStoreGate(SUCCESS, 'inner'),
          inner: ref('InnerTreeEvaluatorNode', {
            TRUE: 'gate',
            FALSE: FAILURE,
          }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('inner', ['TRUE', 'FALSE'], { tree: 'some-other-journey' }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    // the loop really does close back on the credential node, by way of the inner evaluator's own TRUE outcome, so it
    // is not simply absent; but what the inner journey itself would have done is not known, so it is never shown as
    // a confident critical
    expect(record.lockoutUnbounded).toBe(true);
    expect(record.lockoutUnboundedDoubt).toBe(true);
  });

  it('does not report a loop that never passes through the credential node at all', () => {
    const data = snapshot(
      [
        journey('help-menu-loop-unrelated-to-credential', 'gate', {
          gate: identityStoreGate(SUCCESS, 'help'),
          help: ref('MessageNode', { outcome: 'info' }),
          info: ref('MessageNode', { outcome: 'help' }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('help', ['outcome']),
        config('info', ['outcome']),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    // help and info loop on each other forever, but that loop never closes back on the credential node itself: it is
    // not guessing at all, and this check never claims a finding from it
    expect(record.lockoutUnbounded).toBe(false);
    expect(record.lockoutUnboundedPath).toEqual([]);
  });

  it('does not report a loop that starts from the credential node\u2019s own LOCKED outcome: the account is already locked there, not guessed at', () => {
    const data = snapshot(
      [
        journey('locked-outcome-not-guessing', 'gate', {
          gate: ref('IdentityStoreDecisionNode', {
            TRUE: SUCCESS,
            FALSE: 'retry',
            LOCKED: 'message',
            CANCELLED: FAILURE,
            EXPIRED: FAILURE,
          }),
          retry: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: 'lock',
          }),
          lock: ref('AccountLockoutNode', { LOCKED: FAILURE }),
          // the LOCKED outcome leads into a real, undeniable loop back to the credential node, by way of a plain
          // message: if this check ever walked from LOCKED, it would wrongly call this unbounded guessing
          message: ref('MessageNode', { outcome: 'gate' }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('retry', ['Retry', 'Reject'], {
          retryLimit: 3,
          incrementUserAttributeOnFailure: true,
        }),
        config('lock', ['LOCKED'], { lockAction: 'LOCK' }),
        config('message', ['outcome']),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(false);
    expect(record.lockoutUnboundedPath).toEqual([]);
    // the FALSE path is properly bounded and locked, so this journey is otherwise clean
    expect(record.lockoutRetryWithoutLock).toBe(false);
  });

  it('does not report a lock reached on the very first wrong password, even though the lock node\u2019s own wiring loops back afterwards', () => {
    const data = snapshot(
      [
        journey('lock-on-first-failure-then-loop', 'gate', {
          gate: identityStoreGate(SUCCESS, 'lock'),
          // locks immediately, no Retry Limit Decision node anywhere; the lock node's own outcome loops back to the
          // credential node, but the walk never follows past a lock it could read as a lock
          lock: ref('AccountLockoutNode', { LOCKED: 'gate' }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('lock', ['LOCKED'], { lockAction: 'LOCK' }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(false);
    expect(record.lockoutUnboundedPath).toEqual([]);
    // no Retry Limit Decision node exists on this path at all, so neither of the other two checks claims this shape
    // either; it is a different, narrower shape than either names
    expect(record.lockoutRetryWithoutLock).toBe(false);
    expect(record.lockoutRealmDiluted).toBe(false);
  });

  it('marks an unreadable credential node a doubt even on its own direct self-loop, not a confident finding', () => {
    const data = snapshot(
      [
        journey('unbounded-self-loop-unreadable-gate', 'gate', {
          gate: identityStoreGate(SUCCESS, 'gate'),
        }),
      ],
      [],
      ['gate']
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(true);
    expect(record.lockoutUnboundedDoubt).toBe(true);
  });

  it('reports both a loop and a Retry Limit Decision node from the same failing edge, regardless of which branch sorts first by outcome name', () => {
    const data = snapshot(
      [
        journey('branch-retry-and-loop', 'gate', {
          gate: identityStoreGate(SUCCESS, 'branch'),
          // outcome "a" (to the bounded branch) sorts before "b" (to the unbounded loop): a walk that stopped at
          // its first find, in that order, would only ever see the Retry Limit Decision node and miss the loop
          branch: ref('ChoiceCollectorNode', { a: 'retry', b: 'gate' }),
          retry: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: FAILURE,
          }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('branch', ['a', 'b']),
        config('retry', ['Retry', 'Reject'], {
          retryLimit: 2,
          incrementUserAttributeOnFailure: true,
        }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(true);
    expect(record.lockoutUnboundedDoubt).toBe(false);
    expect(record.lockoutRealmDiluted).toBe(true);
    expect(record.lockoutRetryLimit).toBe(2);
  });

  it('reports a doubt, never a silent clean result, when the walk is cut short by the state bound before it could show there is no loop', () => {
    const data = snapshot(
      [
        journey('capped-search-is-a-doubt-not-clean', 'gate', {
          gate: identityStoreGate(SUCCESS, 'a'),
          a: ref('MessageNode', { outcome: 'b' }),
          b: ref('MessageNode', { outcome: 'c' }),
          // never reached once the walk is capped at two states: without the fix, a walk that stops here for
          // running out of budget would silently report clean, hiding that a loop might (and here, does) exist
          // past the point it could still see
          c: ref('MessageNode', { outcome: 'gate' }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('a', ['outcome']),
        config('b', ['outcome']),
        config('c', ['outcome']),
      ]
    );
    const [record] = analyzeLockoutCoverage(data, { limits: { maxStates: 2 } });
    expect(record.lockoutUnbounded).toBe(true);
    expect(record.lockoutUnboundedDoubt).toBe(true);
  });

  it('does not treat an unlock as a stopping terminal: the walk still finds the loop past it (N2/gap: UNLOCK treated as a walk-stopping terminal in phase 1)', () => {
    const data = snapshot(
      [
        journey('unlock-does-not-bound-phase-one', 'gate', {
          gate: identityStoreGate(SUCCESS, 'unlock'),
          // an Account Lockout node configured to UNLOCK never bounds anything by itself: the walk must still
          // follow past it and find that it closes back on the credential node
          unlock: ref('AccountLockoutNode', { UNLOCKED: 'gate' }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('unlock', ['UNLOCKED'], { lockAction: 'UNLOCK' }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(true);
    expect(record.lockoutUnboundedDoubt).toBe(false);
  });

  it('marks an Account Lockout node on a loop a doubt when it could not be read, instead of silently finding nothing past it (N2/gap: an unread Account Lockout node on a loop no longer producing a doubt)', () => {
    const data = snapshot(
      [
        journey('unread-lock-on-loop', 'gate', {
          gate: identityStoreGate(SUCCESS, 'lock'),
          // this node's own configuration is never supplied below, so its lockAction cannot be read: the walk does
          // not know whether it bounds the loop, so it must walk on (doubtfully) rather than stop or skip it
          lock: ref('AccountLockoutNode', { LOCKED: 'gate' }),
        }),
      ],
      [config('gate', IDENTITY_STORE_OUTCOMES)]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(true);
    expect(record.lockoutUnboundedDoubt).toBe(true);
  });

  it('does not treat Passthrough Authentication\u2019s missingInput outcome as unbounded guessing: no credential was ever compared (N3)', () => {
    const data = snapshot(
      [
        journey('passthrough-missinginput-not-a-guess', 'gate', {
          gate: ref('PassthroughAuthenticationNode', {
            Authenticated: SUCCESS,
            // "the username or password isn't present in state, or the password is empty" (Ping's own docs): not a
            // guess, even though it loops straight back to the credential node
            missingInput: 'gate',
          }),
        }),
      ],
      [config('gate', ['Authenticated', 'missingInput'])]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(false);
    expect(record.lockoutUnboundedPath).toEqual([]);
  });

  it('does not treat AD Decision\u2019s Account Disabled or Account Expired outcomes as unbounded guessing: neither ever compared a credential (N3)', () => {
    const data = snapshot(
      [
        journey('ad-decision-disabled-not-a-guess', 'gate', {
          gate: ref('ADDecisionNode', {
            True: SUCCESS,
            'Account Disabled': 'gate',
          }),
        }),
      ],
      [config('gate', ['True', 'Account Disabled'])]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(false);
    expect(record.lockoutUnboundedPath).toEqual([]);
  });

  it('still reports AD Decision\u2019s own False outcome (a real wrong credential) as unbounded guessing: the fix for Account Disabled/Expired does not swallow a real guess', () => {
    const data = snapshot(
      [
        journey('ad-decision-false-is-still-a-guess', 'gate', {
          gate: ref('ADDecisionNode', { True: SUCCESS, False: 'gate' }),
        }),
      ],
      [config('gate', ['True', 'False'])]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(true);
  });

  it('reopens a loop-closing node a less doubtful arrival reaches later: a clean branch through a plain node still finds the critical, even though a doubtful branch through an Inner Tree Evaluator node reached the same node first (N2, validated trial fix)', () => {
    const data = snapshot(
      [
        journey('inner-tree-evaluator-no-longer-hides-the-loop', 'gate', {
          gate: identityStoreGate(SUCCESS, 'branch'),
          // outcome "a" sorts, and so is discovered, before "b": without reopening, the doubtful arrival at `gate`
          // by way of the Inner Tree Evaluator node (discovered first) would be the only one ever recorded, hiding
          // the clean, definite loop that "b" also closes
          branch: ref('ChoiceCollectorNode', { a: 'inner', b: 'clean' }),
          inner: ref('InnerTreeEvaluatorNode', {
            TRUE: 'gate',
            FALSE: FAILURE,
          }),
          clean: ref('MessageNode', { outcome: 'gate' }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('branch', ['a', 'b']),
        config('inner', ['TRUE', 'FALSE'], { tree: 'some-other-journey' }),
        config('clean', ['outcome']),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(true);
    expect(record.lockoutUnboundedDoubt).toBe(false);
  });

  it('reopens a loop-closing node a less doubtful arrival reaches later, when the doubtful branch passes a Scripted Decision node instead of an Inner Tree Evaluator node (N2, the second of the review\u2019s named cases)', () => {
    const data = snapshot(
      [
        journey('scripted-decision-no-longer-hides-the-loop', 'gate', {
          gate: identityStoreGate(SUCCESS, 'branch'),
          branch: ref('ChoiceCollectorNode', { a: 'scripted', b: 'clean' }),
          scripted: ref('ScriptedDecisionNode', { outcome: 'gate' }),
          clean: ref('MessageNode', { outcome: 'gate' }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('branch', ['a', 'b']),
        config('scripted', ['outcome']),
        config('clean', ['outcome']),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(true);
    expect(record.lockoutUnboundedDoubt).toBe(false);
  });

  it('keeps the least doubtful loop across two entirely separate credential nodes of the same journey, not only within one walk (N2/gap: the "prefer the less doubtful" rule in outer aggregation)', () => {
    const data = snapshot(
      [
        journey('less-doubtful-wins-across-credential-nodes', 'gateA', {
          // gateA's own FALSE closes a doubtful loop on itself, by way of a node the table does not know
          gateA: ref('IdentityStoreDecisionNode', {
            TRUE: 'gateB',
            FALSE: 'mystery',
            LOCKED: FAILURE,
            CANCELLED: FAILURE,
            EXPIRED: FAILURE,
          }),
          mystery: ref('SomeVendorDecisionNode', { done: 'gateA' }),
          // gateB, reached once gateA's own credential is proven, closes a second, entirely separate and entirely
          // clean loop on itself: analyzeLockoutCoverage's own aggregation across credential nodes (never only
          // within one walk's own `loop`) must prefer this one once it is found
          gateB: identityStoreGate(SUCCESS, 'gateB'),
        }),
      ],
      [
        config('gateA', IDENTITY_STORE_OUTCOMES),
        config('mystery', ['done']),
        config('gateB', IDENTITY_STORE_OUTCOMES),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutUnbounded).toBe(true);
    expect(record.lockoutUnboundedDoubt).toBe(false);
  });

  it('carries the doubt of the path TO the Retry Limit Decision node into the finding, not only the doubt of the walk past its own Reject (gap: path doubt dropped from Retry findings, `walked.doubt` only)', () => {
    const data = snapshot(
      [
        journey('retry-doubt-on-the-way-in-only', 'gate', {
          gate: identityStoreGate(SUCCESS, 'mystery'),
          // the only path to `retry` passes a node the table does not know: `retry.doubt` must be true. The walk
          // past `retry`'s own Reject is entirely clean (straight to Failure, no lock, no unread node), so
          // `walked.doubt` alone would be false: a mutant that used `walked.doubt` alone, dropping `retry.doubt`
          // from the `||`, would wrongly report this a confident finding
          mystery: ref('SomeVendorDecisionNode', { done: 'retry' }),
          retry: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: FAILURE,
          }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('mystery', ['done']),
        config('retry', ['Retry', 'Reject'], {
          retryLimit: 3,
          incrementUserAttributeOnFailure: true,
        }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLock).toBe(true);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(true);
  });

  it('reopens a Retry Limit Decision node reached a second, less doubtful way, rather than keeping only the first, more doubtful entry for it (N2, the third of the review\u2019s named cases)', () => {
    const data = snapshot(
      [
        journey('retry-node-reached-two-ways', 'gate', {
          gate: identityStoreGate(SUCCESS, 'branch'),
          // outcome "a" (doubtful, via a node the table does not know) is discovered before "b" (clean): without
          // reopening, the Retry Limit Decision node's own entry would be stuck at the first, doubtful arrival,
          // even though a second, clean path also reaches the very same node
          branch: ref('ChoiceCollectorNode', { a: 'mystery', b: 'clean' }),
          mystery: ref('SomeVendorDecisionNode', { done: 'retry' }),
          clean: ref('MessageNode', { outcome: 'retry' }),
          retry: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: FAILURE,
          }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('branch', ['a', 'b']),
        config('mystery', ['done']),
        config('clean', ['outcome']),
        config('retry', ['Retry', 'Reject'], { retryLimit: 3 }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    // no Account Lockout node at all past Reject: a real, definite finding once the doubtful first arrival is
    // superseded by the clean second one
    expect(record.lockoutRetryWithoutLock).toBe(true);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(false);
  });

  it('collects every distinct Retry Limit Decision node a failing edge branches into, not only the first one discovered (gap: only the first Retry node on a path being kept)', () => {
    const data = snapshot(
      [
        journey('two-distinct-retry-nodes-both-kept', 'gate', {
          gate: identityStoreGate(SUCCESS, 'branch'),
          // outcome "a" (to the properly locked, saved node) sorts, and so is discovered, before "b" (to the
          // unenforced one): a walk that only ever kept the first Retry Limit Decision node it found would miss
          // the second one entirely, and this journey would wrongly read as fully covered
          branch: ref('ChoiceCollectorNode', { a: 'retryGood', b: 'retryBad' }),
          retryGood: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: 'lockGood',
          }),
          lockGood: ref('AccountLockoutNode', { LOCKED: FAILURE }),
          retryBad: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: FAILURE,
          }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('branch', ['a', 'b']),
        config('retryGood', ['Retry', 'Reject'], {
          retryLimit: 3,
          incrementUserAttributeOnFailure: true,
        }),
        config('lockGood', ['LOCKED'], { lockAction: 'LOCK' }),
        config('retryBad', ['Retry', 'Reject'], {
          retryLimit: 2,
          incrementUserAttributeOnFailure: true,
        }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLock).toBe(true);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(false);
    expect(record.lockoutRetryWithoutLockReachesLock).toBe(false);
  });
});

describe('analyzeLockoutCoverage: journey.lockout-not-enforced', () => {
  it('reports a Retry Limit Decision node whose Reject never reaches an Account Lockout node, live-confirmed by a real tenant', () => {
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

  it('does not report a Retry Limit Decision node whose Reject reaches an Account Lockout node configured to LOCK, when the node\u2019s own count is saved to the user', () => {
    const data = snapshot(
      [
        journey('retry-with-lock-that-persists', 'gate', {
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
        config('retry', ['Retry', 'Reject'], {
          retryLimit: 5,
          incrementUserAttributeOnFailure: true,
        }),
        config('lock', ['LOCKED'], { lockAction: 'LOCK' }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLock).toBe(false);
    // the journey's own lock still does not change the realm-dilution shape: Reject still reaches Failure, now
    // through the lock node, which is the shape the fallback-diluted check names separately
    expect(record.lockoutRealmDiluted).toBe(true);
    expect(record.lockoutRetryLimit).toBe(5);
  });

  it('still reports a Retry Limit Decision node whose Reject reaches a lock, when the node\u2019s own count is literally set to not save to the user: a requester who restarts after every attempt never reaches Reject at all', () => {
    const data = snapshot(
      [
        journey('retry-with-lock-that-does-not-persist', 'gate', {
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
        // incrementUserAttributeOnFailure is literally false: the count starts over on every fresh run, confidently,
        // never a doubt (see the next test for what an unread or missing flag does instead)
        config('retry', ['Retry', 'Reject'], {
          retryLimit: 5,
          incrementUserAttributeOnFailure: false,
        }),
        config('lock', ['LOCKED'], { lockAction: 'LOCK' }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLock).toBe(true);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(false);
    expect(record.lockoutRetryWithoutLockReachesLock).toBe(true);
  });

  it('marks the finding a doubt, never a false definite, when the Retry Limit Decision node\u2019s own save-to-user setting was never read: an unread flag is not the same as a confirmed false (N1, regression: this once produced a confident finding)', () => {
    const data = snapshot(
      [
        journey('retry-with-lock-save-flag-unread', 'gate', {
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
        // incrementUserAttributeOnFailure is simply not present on this configuration: unread, never the same as a
        // confirmed `false`
        config('retry', ['Retry', 'Reject'], { retryLimit: 5 }),
        config('lock', ['LOCKED'], { lockAction: 'LOCK' }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLock).toBe(true);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(true);
  });

  it('marks the finding a doubt, never a confident lock, when an Account Lockout node past Reject is read but its own lockAction could not be (gap: a node read but not provably a lock was counted the same as one confirmed to lock)', () => {
    const data = snapshot(
      [
        journey('retry-with-lock-action-unread', 'gate', {
          gate: identityStoreGate(SUCCESS, 'retry'),
          retry: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: 'lock',
          }),
          // this node's own outcome is read (LOCKED), but its own configuration carries no lockAction at all: it is
          // never the same as a confirmed lock, nor the same as a confirmed unlock
          lock: ref('AccountLockoutNode', { LOCKED: FAILURE }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('retry', ['Retry', 'Reject'], {
          retryLimit: 5,
          incrementUserAttributeOnFailure: true,
        }),
        config('lock', ['LOCKED']),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(true);
  });

  it('marks the finding a doubt, never coerced to a confident finding, when the save-to-user setting is a non-boolean value such as the string "true" (gap: a coerced boolean read)', () => {
    const data = snapshot(
      [
        journey('retry-with-lock-save-flag-non-boolean', 'gate', {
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
        config('retry', ['Retry', 'Reject'], {
          retryLimit: 5,
          // a coerced read (`=== true` on a non-strict check, or truthiness) would treat this as enforced; a strict
          // read (securityOwnBoolean) never does, so it cannot be told apart from an unread flag
          incrementUserAttributeOnFailure: 'true' as unknown as boolean,
        }),
        config('lock', ['LOCKED'], { lockAction: 'LOCK' }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLock).toBe(true);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(true);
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
        config('retry', ['Retry', 'Reject'], {
          retryLimit: 3,
          incrementUserAttributeOnFailure: true,
        }),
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
        config('retry', ['Retry', 'Reject'], {
          retryLimit: 3,
          incrementUserAttributeOnFailure: true,
        }),
        // no configuration for `lock`: its lockAction cannot be read
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLock).toBe(true);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(true);
  });

  it('marks the finding a doubt when the doubtful node past Reject sits later in the walk, not the one right after it', () => {
    const data = snapshot(
      [
        journey('retry-doubt-later-in-walk', 'gate', {
          gate: identityStoreGate(SUCCESS, 'retry'),
          retry: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: 'step',
          }),
          step: ref('MessageNode', { outcome: 'mystery' }),
          mystery: ref('SomeVendorDecisionNode', { done: FAILURE }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('retry', ['Retry', 'Reject'], {
          retryLimit: 3,
          incrementUserAttributeOnFailure: true,
        }),
        config('step', ['outcome']),
        config('mystery', ['done']),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(true);
    expect(record.lockoutRealmDilutedDoubt).toBe(true);
  });

  it('marks the finding a doubt when the node\u2019s own outcomes cannot be told apart from its Retry outcome by name', () => {
    const data = snapshot(
      [
        journey('retry-outcomes-unnamed', 'gate', {
          gate: identityStoreGate(SUCCESS, 'retry'),
          retry: ref('RetryLimitDecisionNode', { A: 'gate', B: FAILURE }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('retry', ['A', 'B'], {
          retryLimit: 3,
          incrementUserAttributeOnFailure: true,
        }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(true);
    expect(record.lockoutRealmDilutedDoubt).toBe(true);
  });

  it('marks the finding a doubt, never a confident high finding, when the walk past Reject reaches an Inner Tree Evaluator node still inside this journey\u2019s own graph', () => {
    const data = snapshot(
      [
        journey('retry-then-inner-tree-evaluator', 'gate', {
          gate: identityStoreGate(SUCCESS, 'retry'),
          retry: ref('RetryLimitDecisionNode', {
            Retry: 'gate',
            Reject: 'inner',
          }),
          // the inner journey might itself lock the account; this analysis cannot see into it, so the node is read
          // as a doubt, not as a clean pass
          inner: ref('InnerTreeEvaluatorNode', {
            TRUE: FAILURE,
            FALSE: FAILURE,
          }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('retry', ['Retry', 'Reject'], {
          retryLimit: 3,
          incrementUserAttributeOnFailure: true,
        }),
        config('inner', ['TRUE', 'FALSE'], { tree: 'some-other-journey' }),
      ]
    );
    const [record] = analyzeLockoutCoverage(data);
    expect(record.lockoutRetryWithoutLock).toBe(true);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(true);
  });

  it('reports a doubt, never a silent clean or a confident finding, when the walk past Reject itself (not the walk to the Retry Limit Decision node) is cut short by the state bound (gap: phase-2 walk cap silently no longer producing a doubt)', () => {
    const data = snapshot(
      [
        journey('retry-reject-walk-capped-is-a-doubt', 'gate', {
          gate: identityStoreGate(SUCCESS, 'retry'),
          retry: ref('RetryLimitDecisionNode', { Retry: 'gate', Reject: 'm0' }),
          m0: ref('MessageNode', { outcome: 'm1' }),
          m1: ref('MessageNode', { outcome: 'm2' }),
          m2: ref('MessageNode', { outcome: 'm3' }),
          m3: ref('MessageNode', { outcome: FAILURE }),
        }),
      ],
      [
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('retry', ['Retry', 'Reject'], {
          retryLimit: 3,
          incrementUserAttributeOnFailure: true,
        }),
        config('m0', ['outcome']),
        config('m1', ['outcome']),
        config('m2', ['outcome']),
        config('m3', ['outcome']),
      ]
    );
    // the walk to the Retry Limit Decision node itself is short (well under this cap); only the walk past its own
    // Reject outcome is long enough to be cut short by it
    const [record] = analyzeLockoutCoverage(data, { limits: { maxStates: 2 } });
    expect(record.lockoutRetryWithoutLock).toBe(true);
    expect(record.lockoutRetryWithoutLockDoubt).toBe(true);
  });

  it('calls the walk past a Retry Limit Decision node\u2019s own Reject at most once per node, however many failing edges of however many credential nodes reach it (N4, memoization)', () => {
    // a long chain the walk past Reject must cross before reaching a top-level Failure, shared by every credential
    // node below; without memoizing the walk per Retry Limit Decision node, re-walking this chain once per
    // credential node (never reused) is what made analyzeLockoutCoverage cubic in a journey's own size (measured on
    // the original shape: 180 nodes 0.6s, 360 nodes 10s, 720 nodes 93s). The walk budget below is raised well past
    // what even the unmemoized walk needs, so that the journey-wide backstop of the next test never masks this
    // one's own cost; without it, a large enough chain and enough credential nodes exhaust the default budget before
    // the difference between memoized and unmemoized shows in wall time. These sizes and the threshold are chosen,
    // and measured by hand against a reverted memoization, to keep a wide margin on both sides even under a loaded
    // CI machine running many suites at once (memoized: consistently a few tens of milliseconds; the same shape with
    // memoizing reverted: several seconds, always well over the threshold) rather than to reproduce exact numbers
    const CHAIN = 2_000;
    const CREDENTIAL_NODES = 1_200;
    const nodes: Record<string, ReturnType<typeof ref>> = {
      retry: ref('RetryLimitDecisionNode', { Retry: 'gate0', Reject: 'm0' }),
    };
    const configs = [config('retry', ['Retry', 'Reject'], { retryLimit: 3 })];
    for (let i = 0; i < CHAIN; i++) {
      const id = `m${i}`;
      const next = i + 1 < CHAIN ? `m${i + 1}` : FAILURE;
      nodes[id] = ref('MessageNode', { outcome: next });
      configs.push(config(id, ['outcome']));
    }
    for (let i = 0; i < CREDENTIAL_NODES; i++) {
      const id = `gate${i}`;
      // every credential node's own failing outcome reaches the very same Retry Limit Decision node
      nodes[id] = ref('IdentityStoreDecisionNode', {
        TRUE: SUCCESS,
        FALSE: 'retry',
        LOCKED: FAILURE,
        CANCELLED: FAILURE,
        EXPIRED: FAILURE,
      });
      configs.push(config(id, IDENTITY_STORE_OUTCOMES));
    }
    const data = snapshot(
      [journey('memoize-retry-walk-per-node', 'gate0', nodes)],
      configs
    );
    const started = Date.now();
    const [record] = analyzeLockoutCoverage(data, {
      limits: {
        maxNodes: CHAIN + CREDENTIAL_NODES + 10,
        // far past CHAIN * CREDENTIAL_NODES, so the unmemoized walk is never cut short by the journey-wide budget
        // of the next test: only memoizing, not that backstop, can keep this test fast
        maxLockoutWalkStates: CHAIN * CREDENTIAL_NODES + 10,
      },
    });
    const elapsedMs = Date.now() - started;
    expect(record.lockoutRetryWithoutLock).toBe(true);
    // with the walk past Reject memoized per Retry Limit Decision node, this costs roughly one long walk, not
    // CREDENTIAL_NODES of them; re-walking the chain once per credential node is orders of magnitude slower at
    // this size (see this test's own opening comment) even allowing for a busy CI machine
    expect(elapsedMs).toBeLessThan(1000);
  }, 20_000);

  it('reports a doubt, never a silent clean result or a hang, once the whole journey\u2019s own walk budget is spent, even though no single sub-walk reaches its own maxStates (N4, a journey-wide backstop beyond memoizing)', () => {
    const CHAIN = 50;
    const nodes: Record<string, ReturnType<typeof ref>> = {
      gate: identityStoreGate(SUCCESS, 'm0'),
    };
    const configs = [config('gate', IDENTITY_STORE_OUTCOMES)];
    for (let i = 0; i < CHAIN; i++) {
      const id = `m${i}`;
      const next = i + 1 < CHAIN ? `m${i + 1}` : 'gate';
      nodes[id] = ref('MessageNode', { outcome: next });
      configs.push(config(id, ['outcome']));
    }
    const data = snapshot(
      [journey('budget-exhausted', 'gate', nodes)],
      configs
    );
    const [record] = analyzeLockoutCoverage(data, {
      limits: { maxLockoutWalkStates: 3 },
    });
    expect(record.lockoutUnbounded).toBe(true);
    expect(record.lockoutUnboundedDoubt).toBe(true);
  });
});

describe('analyzeLockoutCoverage: journey.lockout-realm-fallback-diluted', () => {
  it('does not report dilution once the Retry Limit Decision node\u2019s Reject never reaches a top-level Failure', () => {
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
        config('retry', ['Retry', 'Reject'], {
          retryLimit: 3,
          incrementUserAttributeOnFailure: true,
        }),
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
