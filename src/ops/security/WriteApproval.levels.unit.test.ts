/**
 * Run tests
 *
 *        npm run test:only WriteApproval.levels
 *
 * The digest that an approval is bound to, and the level that it covers: for
 * level 1 it is the digest that it always was, every other level has a digest of
 * its own, and an approval of one level is never an approval of another. Pure
 * functions; no tenant and no recording.
 */
import { createHash } from 'node:crypto';
import { LEVEL_1_COOKIE_DIGEST } from '../../test/utils/SecurityLevelsKit';
import { withPollutedPrototypes } from '../../test/utils/SecurityLoopbackKit';
import type { SecurityWritePlan } from './SecurityTypes';
import {
  checkSecurityWriteApproval,
  securityWritesDigest,
} from './WriteApproval';

describe('the digest that an approval is bound to', () => {
  const writes = [
    {
      op: 'set',
      path: 'trees.authenticationTreeCookieHttpOnly',
      from: false,
      to: true,
      writes: true,
    },
    {
      op: 'assert',
      that: {
        path: 'trees.authenticationTreeCookieHttpOnly',
        op: 'eq',
        value: true,
      },
      writes: false,
    },
  ] as SecurityWritePlan['writes'];
  const confirm = [
    {
      kind: 'confirm' as const,
      message:
        'Any client script that reads the journey cookie will stop working when HttpOnly is enabled.',
    },
  ];

  it('is, for level 1, the digest that it always was', () => {
    expect(securityWritesDigest(writes, confirm)).toBe(LEVEL_1_COOKIE_DIGEST);
    expect(securityWritesDigest(writes, confirm, 1)).toBe(
      LEVEL_1_COOKIE_DIGEST
    );
  });

  it('is worked out by the same text as before, for level 1: a digest of the version, the writes and the confirmations and nothing else', () => {
    const sorted = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(sorted)
        : value !== null && typeof value === 'object'
          ? Object.fromEntries(
              Object.entries(value)
                .sort(([a], [b]) => (a < b ? -1 : 1))
                .map(([key, item]) => [key, sorted(item)])
            )
          : value;
    const text = JSON.stringify(
      sorted({ v: 1, writes, confirm: confirm.map((item) => item.message) })
    );
    expect(securityWritesDigest(writes, confirm, 1)).toBe(
      createHash('sha256').update(text).digest('hex')
    );
  });

  it('is another for every other level, and for no two levels the same', () => {
    const digests = [1, 2, 3, 4, 5].map((level) =>
      securityWritesDigest(writes, confirm, level)
    );
    expect(new Set(digests).size).toBe(5);
    expect(digests[0]).toBe(LEVEL_1_COOKIE_DIGEST);
  });

  it('holds none of the values, and is lower case hexadecimal', () => {
    const digest = securityWritesDigest(writes, confirm, 2);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
  });

  describe('as the check of an approval reads it', () => {
    const ready = (level?: number): SecurityWritePlan => ({
      findingId: 'SEC-XGR-0123ABCD',
      status: 'ready',
      fingerprint: 'abcdef012345',
      writes,
      ...(level === undefined ? {} : { level }),
      report: {
        level: level ?? 1,
        strategy: 'assisted',
        summary: 'Fix it.',
        params: {},
        steps: [],
        preconditions: confirm,
        reversible: true,
      },
    });
    const approvalOf = (level: number) => ({
      findingId: 'SEC-XGR-0123ABCD',
      writesDigest: securityWritesDigest(writes, confirm, level),
    });
    const check = (plan: SecurityWritePlan, level: number) =>
      checkSecurityWriteApproval({
        plan,
        approval: approvalOf(level),
        fingerprint: 'abcdef012345',
      });

    it('approves a plan at the level that was approved', () => {
      for (const level of [1, 2, 3])
        expect(check(ready(level), level)).toEqual({ approved: true });
    });

    it('approves a plan that names no level as a plan of level 1, as before there were levels', () => {
      expect(check(ready(), 1)).toEqual({ approved: true });
    });

    it('does not approve a plan of another level than the level that was approved', () => {
      for (const [planned, approved] of [
        [2, 1],
        [1, 2],
        [3, 2],
        [2, 3],
        [5, 1],
      ])
        expect(check(ready(planned), approved)).toEqual({
          approved: false,
          reason: 'What would be written is not what was approved',
        });
    });

    it('does not approve a plan of level 2 with the approval that a plan of level 1 gave, though the writes and the confirmations are the same', () => {
      expect(check(ready(2), 1).approved).toBe(false);
    });

    it('works the level out of the plan and never from its digest: a plan that carries the digest of another level is not approved by an approval of that level', () => {
      const lying = { ...ready(2), writesDigest: approvalOf(1).writesDigest };
      expect(check(lying, 1).approved).toBe(false);
    });

    it.each([
      ['a text', '2'],
      ['null', null],
      ['an object', {}],
    ])('does not approve a plan whose level is %s', (_label, level) => {
      const odd = { ...ready(2), level } as unknown as SecurityWritePlan;
      expect(check(odd, 2).approved).toBe(false);
    });

    it('does not read the level of a plan from a polluted Object.prototype', async () => {
      await withPollutedPrototypes({ level: 3 }, async () => {
        expect(check(ready(), 1)).toEqual({ approved: true });
      });
    });
  });
});
