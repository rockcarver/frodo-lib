/**
 * Run tests
 *
 *        npm run test:only Journeys/UngatedAction
 *
 * The two structural analyses of `./UngatedAction`, over made-up journeys: whether an Account Lockout node configured to
 * `UNLOCK`, or a Patch Object node that can write a password collected on the same path, is reachable with nothing before
 * it that proves a credential. Both share their graph reading with `analyzeSessionGates` (the session-gate family), but
 * ask a different question of it, so this file also proves the gap that `journey.account-change-ungated` closes: a
 * `noSession` journey that the existing ten checks never report at all, because every one of them asks only whether a
 * session is issued.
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
import {
  analyzeAccountChangeUngated,
  analyzeLockoutUnlock,
} from './UngatedAction';

const IDENTITY_STORE_GATE = (onTrue: string) =>
  ref('IdentityStoreDecisionNode', {
    TRUE: onTrue,
    FALSE: FAILURE,
    LOCKED: FAILURE,
    CANCELLED: FAILURE,
    EXPIRED: FAILURE,
  });
const IDENTITY_STORE_OUTCOMES = [
  'TRUE',
  'FALSE',
  'LOCKED',
  'CANCELLED',
  'EXPIRED',
];

describe('analyzeLockoutUnlock', () => {
  it('reports a journey whose Account Lockout node unlocks before any credential is proven', () => {
    const data = snapshot(
      [
        journey('unlock-before-check', 'user', {
          user: ref('ValidatedUsernameNode', { outcome: 'password' }),
          password: ref('ValidatedPasswordNode', { outcome: 'unlock' }),
          unlock: ref('AccountLockoutNode', { UNLOCKED: 'gate' }),
          gate: IDENTITY_STORE_GATE(SUCCESS),
        }),
      ],
      [
        config('user', ['outcome']),
        config('password', ['outcome']),
        config('unlock', ['UNLOCKED'], { lockAction: 'UNLOCK' }),
        config('gate', IDENTITY_STORE_OUTCOMES),
      ]
    );
    const [record] = analyzeLockoutUnlock(data);
    expect(record._id).toBe('unlock-before-check');
    expect(record.lockoutUnlockReachable).toBe(true);
    expect(record.lockoutUnlockDoubt).toBe(false);
    expect(record.lockoutUnlockPath.length).toBeGreaterThan(0);
  });

  it('does not report the same shape once the unlock only runs after the credential gate', () => {
    const data = snapshot(
      [
        journey('unlock-after-check', 'user', {
          user: ref('ValidatedUsernameNode', { outcome: 'password' }),
          password: ref('ValidatedPasswordNode', { outcome: 'gate' }),
          gate: IDENTITY_STORE_GATE('unlock'),
          unlock: ref('AccountLockoutNode', { UNLOCKED: SUCCESS }),
        }),
      ],
      [
        config('user', ['outcome']),
        config('password', ['outcome']),
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('unlock', ['UNLOCKED'], { lockAction: 'UNLOCK' }),
      ]
    );
    const [record] = analyzeLockoutUnlock(data);
    expect(record.lockoutUnlockReachable).toBe(false);
    expect(record.lockoutUnlockPath).toEqual([]);
  });

  it('never treats a LOCK action as the target, whatever its position', () => {
    const data = snapshot(
      [
        journey('lock-before-check', 'lock', {
          lock: ref('AccountLockoutNode', { LOCKED: 'gate' }),
          gate: IDENTITY_STORE_GATE(SUCCESS),
        }),
      ],
      [
        config('lock', ['LOCKED'], { lockAction: 'LOCK' }),
        config('gate', IDENTITY_STORE_OUTCOMES),
      ]
    );
    const [record] = analyzeLockoutUnlock(data);
    expect(record.lockoutUnlockReachable).toBe(false);
  });

  it('marks a reachable unlock a doubt when the path rests on a node the table does not know', () => {
    const data = snapshot(
      [
        journey('unlock-behind-unknown', 'mystery', {
          mystery: ref('SomeVendorDecisionNode', { done: 'unlock' }),
          unlock: ref('AccountLockoutNode', { UNLOCKED: SUCCESS }),
        }),
      ],
      [
        config('mystery', ['done']),
        config('unlock', ['UNLOCKED'], { lockAction: 'UNLOCK' }),
      ]
    );
    const [record] = analyzeLockoutUnlock(data);
    expect(record.lockoutUnlockReachable).toBe(true);
    expect(record.lockoutUnlockDoubt).toBe(true);
  });
});

describe('analyzeAccountChangeUngated', () => {
  it('reports a noSession journey that patches a password collected earlier, with nothing before it that proves a credential', () => {
    const data = snapshot(
      [
        journey(
          'change-password-no-session',
          'password',
          {
            password: ref('ValidatedPasswordNode', { outcome: 'patch' }),
            patch: ref('PatchObjectNode', {
              PATCHED: SUCCESS,
              FAILURE,
            }),
          },
          { noSession: true }
        ),
      ],
      [
        config('password', ['outcome']),
        config('patch', ['PATCHED', 'FAILURE'], { ignoredFields: [] }),
      ]
    );
    const [record] = analyzeAccountChangeUngated(data);
    expect(record.accountChangeUngated).toBe(true);
    expect(record.accountChangeDoubt).toBe(false);
    expect(record.accountChangePath.length).toBeGreaterThan(0);
  });

  it('the gap this check closes: the existing session-gate checks report nothing for that journey, by its noSession flag alone', async () => {
    const data = snapshot(
      [
        journey(
          'change-password-no-session-gap',
          'password',
          {
            password: ref('ValidatedPasswordNode', { outcome: 'patch' }),
            patch: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
          },
          { noSession: true }
        ),
      ],
      [
        config('password', ['outcome']),
        config('patch', ['PATCHED', 'FAILURE'], { ignoredFields: [] }),
      ]
    );
    const gated = analyzeSessionGates(data);
    // none of the session-gate checks reports it: they all ask about a journey that issues a session
    expect(await journeyFindings(gated)).toEqual({});
    // merging in the derived field this analysis adds is what makes journey.account-change-ungated report it
    const [accountChange] = analyzeAccountChangeUngated(data);
    const merged = gated.map((record) => ({ ...record, ...accountChange }));
    expect(await journeyFindings(merged)).toEqual({
      'change-password-no-session-gap': ['journey.account-change-ungated'],
    });
  });

  it('does not report a Patch Object node of an account the same path just created', () => {
    const data = snapshot(
      [
        journey('change-password-registration', 'create', {
          create: ref('CreateObjectNode', { CREATED: 'password', FAILURE }),
          password: ref('ValidatedPasswordNode', { outcome: 'patch' }),
          patch: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
        }),
      ],
      [
        config('create', ['CREATED', 'FAILURE']),
        config('password', ['outcome']),
        config('patch', ['PATCHED', 'FAILURE'], { ignoredFields: [] }),
      ]
    );
    const [record] = analyzeAccountChangeUngated(data);
    expect(record.accountChangeUngated).toBe(false);
  });

  it('does not report a Patch Object node whose ignoredFields excludes the attribute that was collected', () => {
    const data = snapshot(
      [
        journey('change-password-ignored', 'password', {
          password: ref('ValidatedPasswordNode', { outcome: 'patch' }),
          patch: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
        }),
      ],
      [
        config('password', ['outcome']),
        config('patch', ['PATCHED', 'FAILURE'], {
          ignoredFields: ['password'],
        }),
      ]
    );
    const [record] = analyzeAccountChangeUngated(data);
    expect(record.accountChangeUngated).toBe(false);
  });

  it('does not report a Patch Object node once a credential is proven first', () => {
    const data = snapshot(
      [
        journey('change-password-gated', 'user', {
          user: ref('ValidatedUsernameNode', { outcome: 'password' }),
          password: ref('ValidatedPasswordNode', { outcome: 'gate' }),
          gate: IDENTITY_STORE_GATE('patch'),
          patch: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
        }),
      ],
      [
        config('user', ['outcome']),
        config('password', ['outcome']),
        config('gate', IDENTITY_STORE_OUTCOMES),
        config('patch', ['PATCHED', 'FAILURE'], { ignoredFields: [] }),
      ]
    );
    const [record] = analyzeAccountChangeUngated(data);
    expect(record.accountChangeUngated).toBe(false);
  });

  it('does not report a Patch Object node that patches nothing a password-writing node put there', () => {
    const data = snapshot(
      [
        journey('change-nothing-collected', 'patch', {
          patch: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
        }),
      ],
      [config('patch', ['PATCHED', 'FAILURE'], { ignoredFields: [] })]
    );
    const [record] = analyzeAccountChangeUngated(data);
    expect(record.accountChangeUngated).toBe(false);
  });

  it('does not assume a Patch Object node writes the password when its own configuration failed to read', () => {
    // no config for 'patch' at all: the same shape a failed read of its own configuration leaves (see
    // Sources/Journeys.ts, whose extra-read pass never adds such a node to `unreadable`)
    const data = snapshot(
      [
        journey('change-patch-unread-failed', 'password', {
          password: ref('ValidatedPasswordNode', { outcome: 'patch' }),
          patch: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
        }),
      ],
      [config('password', ['outcome'])]
    );
    const [record] = analyzeAccountChangeUngated(data);
    expect(record.accountChangeUngated).toBe(false);
  });

  it('does not assume a Patch Object node writes the password when its own configuration was not read because the read-limit was reached', () => {
    // the read-limit pass leaves the same gap as a failed read: no config for 'patch', and it is not in `unreadable`
    // either, since the nodes this analysis reads its own configuration for never turn unread into opaque (see
    // Sources/Journeys.ts)
    const data = snapshot(
      [
        journey('change-patch-unread-capped', 'password', {
          password: ref('ValidatedPasswordNode', { outcome: 'patch' }),
          patch: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
        }),
      ],
      [config('password', ['outcome'])]
    );
    const [record] = analyzeAccountChangeUngated(data);
    expect(record.accountChangeUngated).toBe(false);
  });

  it('does not assume a Validated Password node wrote the default attribute when its own configuration failed to read', () => {
    // no config for 'password': the attribute it would have named cannot be confirmed, so nothing is added to the
    // passwords collected on the path, and the patch that follows has nothing of that shape to write
    const data = snapshot(
      [
        journey('change-password-unread-failed', 'password', {
          password: ref('ValidatedPasswordNode', { outcome: 'patch' }),
          patch: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
        }),
      ],
      [config('patch', ['PATCHED', 'FAILURE'], { ignoredFields: [] })]
    );
    const [record] = analyzeAccountChangeUngated(data);
    expect(record.accountChangeUngated).toBe(false);
  });

  it('does not assume a Validated Password node wrote the default attribute when its own configuration was not read because the read-limit was reached', () => {
    const data = snapshot(
      [
        journey('change-password-unread-capped', 'password', {
          password: ref('ValidatedPasswordNode', { outcome: 'patch' }),
          patch: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
        }),
      ],
      [config('patch', ['PATCHED', 'FAILURE'], { ignoredFields: [] })]
    );
    const [record] = analyzeAccountChangeUngated(data);
    expect(record.accountChangeUngated).toBe(false);
  });

  it('marks the session-bound path of a patch of a password collected after a Session Data node, for the lower-severity check to report instead', () => {
    const data = snapshot(
      [
        journey('change-password-session-bound', 'session', {
          session: ref('SessionDataNode', { outcome: 'password' }),
          password: ref('ValidatedPasswordNode', { outcome: 'patch' }),
          patch: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
        }),
      ],
      [
        config('session', ['outcome']),
        config('password', ['outcome']),
        config('patch', ['PATCHED', 'FAILURE'], { ignoredFields: [] }),
      ]
    );
    const [record] = analyzeAccountChangeUngated(data);
    expect(record.accountChangeUngated).toBe(true);
    expect(record.accountChangeSessionBound).toBe(true);
  });

  it('does not mark a fully-unauthenticated patch session-bound', () => {
    const data = snapshot(
      [
        journey('change-password-not-session-bound', 'password', {
          password: ref('ValidatedPasswordNode', { outcome: 'patch' }),
          patch: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
        }),
      ],
      [
        config('password', ['outcome']),
        config('patch', ['PATCHED', 'FAILURE'], { ignoredFields: [] }),
      ]
    );
    const [record] = analyzeAccountChangeUngated(data);
    expect(record.accountChangeUngated).toBe(true);
    expect(record.accountChangeSessionBound).toBe(false);
  });
});

describe('findUngatedTarget and inner journeys', () => {
  it('does not report an unconditional unlock reachable only behind a gated inner journey: the common shape of an outer journey whose inner Login (username, password, Identity Store Decision) is followed by Validated Password, Patch Object and an Account Lockout UNLOCK', () => {
    const data = snapshot(
      [
        journey('outer-unlock-after-inner-login', 'inner', {
          inner: ref('InnerTreeEvaluatorNode', { true: 'vp', false: FAILURE }),
          vp: ref('ValidatedPasswordNode', { outcome: 'patch' }),
          patch: ref('PatchObjectNode', { PATCHED: 'unlock', FAILURE }),
          unlock: ref('AccountLockoutNode', { UNLOCKED: SUCCESS }),
        }),
        journey('inner-login', 'user', {
          user: ref('ValidatedUsernameNode', { outcome: 'password' }),
          password: ref('ValidatedPasswordNode', { outcome: 'gate' }),
          gate: IDENTITY_STORE_GATE(SUCCESS),
        }),
      ],
      [
        config('inner', ['true', 'false'], { tree: 'inner-login' }),
        config('vp', ['outcome']),
        config('patch', ['PATCHED', 'FAILURE'], { ignoredFields: [] }),
        config('unlock', ['UNLOCKED'], { lockAction: 'UNLOCK' }),
        config('user', ['outcome']),
        config('password', ['outcome']),
        config('gate', IDENTITY_STORE_OUTCOMES),
      ]
    );
    // records are sorted by _id, and 'inner-login' sorts before 'outer-unlock-after-inner-login': pick the outer
    // journey's own record rather than destructure positionally
    const lockout = analyzeLockoutUnlock(data).find(
      (record) => record._id === 'outer-unlock-after-inner-login'
    );
    expect(lockout?.lockoutUnlockReachable).toBe(false);
    const accountChange = analyzeAccountChangeUngated(data).find(
      (record) => record._id === 'outer-unlock-after-inner-login'
    );
    expect(accountChange?.accountChangeUngated).toBe(false);
  });

  it('still reports the target reachable behind an inner journey that is itself ungated, with no doubt', () => {
    const data = snapshot(
      [
        journey('outer-patch-after-ungated-inner', 'inner', {
          inner: ref('InnerTreeEvaluatorNode', { true: 'vp', false: FAILURE }),
          vp: ref('ValidatedPasswordNode', { outcome: 'patch' }),
          patch: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
        }),
        // a journey with no gate at all: a session-issuing incident in its own right, UNGATED_DEFINITE
        journey('inner-no-gate', 'set', {
          set: ref('SetStateNode', { outcome: SUCCESS }),
        }),
      ],
      [
        config('inner', ['true', 'false'], { tree: 'inner-no-gate' }),
        config('vp', ['outcome']),
        config('patch', ['PATCHED', 'FAILURE'], { ignoredFields: [] }),
        config('set', ['outcome']),
      ]
    );
    // 'inner-no-gate' sorts before 'outer-patch-after-ungated-inner': pick the outer journey's own record
    const record = analyzeAccountChangeUngated(data).find(
      (item) => item._id === 'outer-patch-after-ungated-inner'
    );
    expect(record?.accountChangeUngated).toBe(true);
    expect(record?.accountChangeDoubt).toBe(false);
  });

  it('marks a doubt, never a clean pass-through or a definite finding, when the inner journey cannot be resolved', () => {
    const data = snapshot(
      [
        journey('outer-patch-after-unresolvable-inner', 'inner', {
          inner: ref('InnerTreeEvaluatorNode', { true: 'vp', false: FAILURE }),
          vp: ref('ValidatedPasswordNode', { outcome: 'patch' }),
          patch: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
        }),
      ],
      [
        // 'tree' names no journey of this snapshot: unresolvable
        config('inner', ['true', 'false'], { tree: 'no-such-journey' }),
        config('vp', ['outcome']),
        config('patch', ['PATCHED', 'FAILURE'], { ignoredFields: [] }),
      ]
    );
    const [record] = analyzeAccountChangeUngated(data);
    expect(record.accountChangeUngated).toBe(true);
    expect(record.accountChangeDoubt).toBe(true);
  });

  it('marks a doubt, not a clean pass-through, when the inner journey could not be read at all', () => {
    const data = snapshot(
      [
        journey('outer-patch-after-unreadable-inner', 'inner', {
          inner: ref('InnerTreeEvaluatorNode', { true: 'vp', false: FAILURE }),
          vp: ref('ValidatedPasswordNode', { outcome: 'patch' }),
          patch: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
        }),
      ],
      [
        config('vp', ['outcome']),
        config('patch', ['PATCHED', 'FAILURE'], { ignoredFields: [] }),
      ],
      // 'inner' itself could not be read: no configuration at all
      ['inner']
    );
    const [record] = analyzeAccountChangeUngated(data);
    expect(record.accountChangeUngated).toBe(true);
    expect(record.accountChangeDoubt).toBe(true);
  });

  it('does not stop at a doubtful path when a different, definite path to the same target exists further in the journey', () => {
    // the Scripted Decision branch sorts before the clean one ('a' < 'b'), so the old code returned on meeting it,
    // before ever reaching the clean path: adding this branch to a journey that was previously correctly reported
    // made its finding disappear entirely
    const data = snapshot(
      [
        journey('branch-doubt-then-definite', 'password', {
          password: ref('ValidatedPasswordNode', { outcome: 'branch' }),
          branch: ref('ChoiceCollectorNode', {
            a: 'doubtStep',
            b: 'cleanStep',
          }),
          doubtStep: ref('ScriptedDecisionNode', { done: 'patchDoubt' }),
          patchDoubt: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
          cleanStep: ref('SetStateNode', { outcome: 'patchClean' }),
          patchClean: ref('PatchObjectNode', { PATCHED: SUCCESS, FAILURE }),
        }),
      ],
      [
        config('password', ['outcome']),
        config('branch', ['a', 'b']),
        config('doubtStep', ['done']),
        config('patchDoubt', ['PATCHED', 'FAILURE'], { ignoredFields: [] }),
        config('cleanStep', ['outcome']),
        config('patchClean', ['PATCHED', 'FAILURE'], { ignoredFields: [] }),
      ]
    );
    const [record] = analyzeAccountChangeUngated(data);
    expect(record.accountChangeUngated).toBe(true);
    expect(record.accountChangeDoubt).toBe(false);
  });
});
