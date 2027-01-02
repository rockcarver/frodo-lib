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
});
