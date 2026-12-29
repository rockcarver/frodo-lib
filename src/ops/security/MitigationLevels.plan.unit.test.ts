/**
 * Run tests
 *
 *        npm run test:only MitigationLevels.plan
 *
 * The plan of a write for a finding that has levels: the level that a call
 * asks for and never another, the finding that has no plan at that level, the
 * sentence of the library on every hard stop, and the digest that an approval
 * is bound to, which covers the level. The sources are answered by
 * `readSource`, as in a scan; no tenant and no recording.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { CALLER_SECRET, revoked } from '../../test/utils/HostileOptions';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import {
  checkOf,
  client,
  GRANTS,
  layerOf,
  LEVEL_1_COOKIE_DIGEST,
  levelsOf,
} from '../../test/utils/SecurityLevelsKit';
import { withPollutedPrototypes } from '../../test/utils/SecurityLoopbackKit';
import { FrodoError } from '../FrodoError';
import { loadSecurityCatalogue } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import {
  securityMitigationPlansOf,
  simulateSecurityMitigation,
} from './Evaluate';
import {
  SECURITY_HARD_STOP_BY_WORD,
  SECURITY_HARD_STOP_SENTENCE,
  SECURITY_NO_MITIGATION_AT_LEVEL,
  SECURITY_NOT_A_LEVEL,
} from './Levels';
import { resolveSecurityWritePlansDetailed } from './Mitigate';
import Security, {
  planMitigation,
  scanSecurity,
  type PlanSecurityMitigationOptions,
} from './SecurityOps';
import type {
  SecurityCheck,
  SecurityFinding,
  SecurityMitigationEntry,
  SecurityScriptStep,
  SecurityWritePlan,
} from './SecurityTypes';
import { securityWritesDigest } from './WriteApproval';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
});

/** A source reader that answers from the data (a copy each time) and counts what it was asked. */
const readerOf = (answer: unknown) =>
  jest.fn((name: string) => {
    if (name !== 'oauth2-clients')
      throw new Error(`the source ${name} was read, and nobody expected it`);
    return structuredClone(answer);
  });

const scan = async (
  check: SecurityCheck,
  data: unknown
): Promise<SecurityFinding[]> =>
  (
    await scanSecurity({
      state,
      realm: 'alpha',
      versions,
      checks: [check.id],
      readSource: readerOf(data) as never,
      layers: [layerOf([check])],
      allowCustomMitigations: true,
    })
  ).findings;

const plan = (
  check: SecurityCheck,
  findings: SecurityFinding[],
  data: unknown,
  extra: PlanSecurityMitigationOptions = {}
): Promise<SecurityWritePlan[]> =>
  planMitigation({
    state,
    findings,
    versions,
    readSource: readerOf(data) as never,
    layers: [layerOf([check])],
    allowCustomMitigations: true,
    ...extra,
  });

/** A client that every level of the check applies to, and one that only the second and third level apply to. */
const BOTH = [client('c1', ['bad', 'worse'])];
const ONLY_WORSE = [client('c2', ['worse'])];

const SAFE = ['safe'];
const writeOf = (found: SecurityWritePlan) =>
  found.writes.find((step) => step.writes);

describe('a finding of a check with three levels', () => {
  const check = checkOf();

  it('lists a plan for every level that applies to it, in the order of the levels, and the hard stop is marked', async () => {
    const [finding] = await scan(check, BOTH);
    const listed = securityMitigationPlansOf(finding);
    expect(listed.map((item) => item.level)).toEqual([1, 2, 3]);
    expect(listed.map((item) => item.hardStop)).toEqual([
      undefined,
      undefined,
      true,
    ]);
    expect(Object.hasOwn(listed[0], 'hardStop')).toBe(false);
    expect(listed.map((item) => item.strategy)).toEqual([
      'assisted',
      'assisted',
      'assisted',
    ]);
  });

  it('lists the plan of a level with the preconditions that the file of the check gives it, and for a hard stop the sentence of the library first', async () => {
    const [finding] = await scan(check, BOTH);
    const [first, second, third] = securityMitigationPlansOf(finding);
    expect(first.preconditions).toEqual([]);
    expect(second.preconditions).toEqual([]);
    expect(third.preconditions).toEqual([
      { kind: 'confirm', message: SECURITY_HARD_STOP_SENTENCE },
      { kind: 'confirm', message: 'Clients lose every grant.' },
    ]);
  });

  it('is planned at level 1 when the call names no level, and at no other', async () => {
    const [finding] = await scan(check, BOTH);
    const [found] = await plan(check, [finding], BOTH);
    expect(found).toMatchObject({
      status: 'ready',
      level: 1,
      findingId: finding.id,
    });
    expect(found.report).toEqual(securityMitigationPlansOf(finding)[0]);
    expect(found.report?.level).toBe(1);
    expect(writeOf(found)).toMatchObject({
      op: 'remove-values',
      path: GRANTS,
      to: [],
    });
  });

  it('lists the levels of the finding on the plan, with the level, whether it is the hard stop, the strategy, and no value', async () => {
    const [finding] = await scan(check, BOTH);
    const [found] = await plan(check, [finding], BOTH);
    expect(found.levels).toEqual([
      { level: 1, strategy: 'assisted' },
      { level: 2, strategy: 'assisted' },
      { level: 3, hardStop: true, strategy: 'assisted' },
    ]);
    expect(Object.hasOwn((found.levels as object[])[0], 'hardStop')).toBe(
      false
    );
    expect(JSON.stringify(found.levels)).not.toContain('safe');
  });

  it.each([1, 2])(
    'is planned at level %s when the call asks for it',
    async (level) => {
      const [finding] = await scan(check, BOTH);
      const [found] = await plan(check, [finding], BOTH, { level });
      expect(found).toMatchObject({ status: 'ready', level });
      expect(found.report?.level).toBe(level);
      expect(found.simulation).toEqual({
        clears: true,
        remaining: 0,
        assertsOk: true,
      });
      const writes = writeOf(found);
      expect(writes?.to).toEqual(level === 1 ? [] : SAFE);
      expect(writes?.path).toBe(GRANTS);
    }
  );

  it('is planned for the hard stop when the call asks for its word, whatever number the hard stop has', async () => {
    const [finding] = await scan(check, BOTH);
    const [found] = await plan(check, [finding], BOTH, { level: 'hard-stop' });
    expect(found).toMatchObject({ status: 'ready', level: 3 });
    expect(found.report?.hardStop).toBe(true);
    expect(found.report?.preconditions[0]).toEqual({
      kind: 'confirm',
      message: SECURITY_HARD_STOP_SENTENCE,
    });
    expect(found.writesDigest).toBeDefined();
  });

  it('takes the hard stop that is not the highest level by its word, and never the highest level', async () => {
    const entries = levelsOf();
    entries[1].hardStop = true;
    delete entries[2].hardStop;
    const lower = checkOf({ mitigation: entries });
    const [finding] = await scan(lower, BOTH);
    const [found] = await plan(lower, [finding], BOTH, { level: 'hard-stop' });
    expect(found.level).toBe(2);
    expect(writeOf(found)?.to).toEqual(SAFE);
  });

  it('is refused, with a fixed reason, when it has no plan at the level that was asked for, and the plan says which levels it has', async () => {
    const [finding] = await scan(check, BOTH);
    const [found] = await plan(check, [finding], BOTH, { level: 4 });
    expect(found).toMatchObject({
      status: 'refused',
      level: 4,
      findingId: finding.id,
      reason: SECURITY_NO_MITIGATION_AT_LEVEL,
      writes: [],
    });
    expect(found.reason).toBe('This check has no mitigation at this level');
    expect(found.levels).toEqual([
      { level: 1, strategy: 'assisted' },
      { level: 2, strategy: 'assisted' },
      { level: 3, hardStop: true, strategy: 'assisted' },
    ]);
    expect(found.writesDigest).toBeUndefined();
    expect(found.report).toBeUndefined();
    expect(found.simulation).toBeUndefined();
  });

  it('is refused when the check has no hard stop, and the plan has no level', async () => {
    const entries = levelsOf();
    delete entries[2].hardStop;
    const without = checkOf({ mitigation: entries });
    const [finding] = await scan(without, BOTH);
    const [found] = await plan(without, [finding], BOTH, {
      level: 'hard-stop',
    });
    expect(found).toMatchObject({
      status: 'refused',
      reason: SECURITY_NO_MITIGATION_AT_LEVEL,
    });
    expect(Object.hasOwn(found, 'level')).toBe(false);
    expect(found.levels).toHaveLength(3);
  });

  it('is given a plan for every finding of the call, each at the level that was asked for', async () => {
    const data = [client('c1', ['bad', 'worse']), client('c2', ['worse'])];
    const findings = await scan(check, data);
    expect(findings).toHaveLength(2);
    const found = await plan(check, findings, data, { level: 2 });
    expect(found.map((item) => item.level)).toEqual([2, 2]);
    expect(found.map((item) => item.status)).toEqual(['ready', 'ready']);
  });
});

describe('the hard stop is asked for by its word and never by its number', () => {
  /** Three levels, and the hard stop is the one in the middle. */
  const middle = () => {
    const entries = levelsOf();
    entries[1].hardStop = true;
    delete entries[2].hardStop;
    return checkOf({ mitigation: entries });
  };

  it.each([1, 3])(
    'plans level %s of a check whose hard stop is level 2, as any level that is not the hard stop',
    async (level) => {
      const own = middle();
      const [finding] = await scan(own, BOTH);
      const [found] = await plan(own, [finding], BOTH, { level });
      expect(found).toMatchObject({ status: 'ready', level });
      expect(found.report?.preconditions[0]?.message).not.toBe(
        SECURITY_HARD_STOP_SENTENCE
      );
    }
  );

  it('refuses the number of the hard stop with one fixed sentence that says to use the word, and writes nothing', async () => {
    const own = middle();
    const [finding] = await scan(own, BOTH);
    const [found] = await plan(own, [finding], BOTH, { level: 2 });
    expect(found).toMatchObject({
      status: 'refused',
      level: 2,
      findingId: finding.id,
      reason: SECURITY_HARD_STOP_BY_WORD,
      writes: [],
    });
    expect(found.reason).toBe(
      'This level is the hard stop: ask for it with the word hard-stop'
    );
    expect(found.levels).toEqual([
      { level: 1, strategy: 'assisted' },
      { level: 2, hardStop: true, strategy: 'assisted' },
      { level: 3, strategy: 'assisted' },
    ]);
    expect(found.writesDigest).toBeUndefined();
    expect(found.report).toBeUndefined();
    expect(found.simulation).toBeUndefined();
  });

  it('refuses the number of the hard stop of a check on a finding that the hard stop does not apply to as well, so that the answer does not depend on the data', async () => {
    const entries = levelsOf({
      '2': {
        script: [
          {
            op: 'set',
            path: GRANTS,
            to: ['safe'],
            when: { path: GRANTS, op: 'containsAny', value: ['never'] },
          },
        ] as SecurityScriptStep[],
      },
    });
    entries[1].hardStop = true;
    delete entries[2].hardStop;
    const own = checkOf({ mitigation: entries });
    const [finding] = await scan(own, BOTH);
    const [byNumber] = await plan(own, [finding], BOTH, { level: 2 });
    expect(byNumber).toMatchObject({
      status: 'refused',
      reason: SECURITY_HARD_STOP_BY_WORD,
    });
    // the word finds no plan of the hard stop on that data: it is not the sentence about the number
    const [byWord] = await plan(own, [finding], BOTH, { level: 'hard-stop' });
    expect(byWord).toMatchObject({
      status: 'refused',
      reason: SECURITY_NO_MITIGATION_AT_LEVEL,
    });
  });

  it('refuses the default level too when level 1 is the hard stop: nothing is the hard stop by default', async () => {
    const [only] = levelsOf();
    only.hardStop = true;
    const own = checkOf({ mitigation: [only] });
    const [finding] = await scan(own, BOTH);
    const [byDefault] = await plan(own, [finding], BOTH);
    expect(byDefault).toMatchObject({
      status: 'refused',
      level: 1,
      reason: SECURITY_HARD_STOP_BY_WORD,
    });
    const [byWord] = await plan(own, [finding], BOTH, { level: 'hard-stop' });
    expect(byWord).toMatchObject({ status: 'ready', level: 1 });
  });
});

describe('a finding that a level does not apply to', () => {
  const check = checkOf();

  it('lists no plan for a level whose script makes no write on its data', async () => {
    const [finding] = await scan(check, ONLY_WORSE);
    expect(
      securityMitigationPlansOf(finding).map((item) => item.level)
    ).toEqual([2, 3]);
  });

  it('is never planned at another level than level 1 when no level is asked for: it is refused, and the levels it has are listed', async () => {
    const [finding] = await scan(check, ONLY_WORSE);
    const [found] = await plan(check, [finding], ONLY_WORSE);
    expect(found).toMatchObject({
      status: 'refused',
      level: 1,
      reason: SECURITY_NO_MITIGATION_AT_LEVEL,
      writes: [],
    });
    expect(found.levels?.map((item) => item.level)).toEqual([2, 3]);
    expect(found.writesDigest).toBeUndefined();
  });

  it('is planned at the level that is asked for, when it has one', async () => {
    const [finding] = await scan(check, ONLY_WORSE);
    const [found] = await plan(check, [finding], ONLY_WORSE, { level: 2 });
    expect(found).toMatchObject({ status: 'ready', level: 2 });
    expect(writeOf(found)?.to).toEqual(SAFE);
  });

  it('keeps the first level when none applies, so that a finding always has a plan', async () => {
    const never = (level: number): Partial<SecurityMitigationEntry> => ({
      script: [
        {
          op: 'set',
          path: GRANTS,
          to: [`level-${level}`],
          when: { path: GRANTS, op: 'containsAny', value: ['never'] },
        },
      ] as SecurityScriptStep[],
    });
    const entries = levelsOf({ '1': never(1), '2': never(2), '3': never(3) });
    const none = checkOf({ mitigation: entries });
    const [finding] = await scan(none, ONLY_WORSE);
    expect(
      securityMitigationPlansOf(finding).map((item) => item.level)
    ).toEqual([1]);
  });

  it('lists a level that is done by hand whatever the data', async () => {
    const entries = levelsOf({
      '2': { strategy: 'manual', script: [] },
    });
    const mixed = checkOf({ mitigation: entries });
    const [finding] = await scan(mixed, ONLY_WORSE);
    expect(
      securityMitigationPlansOf(finding).map((item) => item.level)
    ).toEqual([2, 3]);
    const [found] = await plan(mixed, [finding], ONLY_WORSE, { level: 2 });
    expect(found).toMatchObject({ status: 'manual', level: 2, writes: [] });
  });
});

describe('the level that a call asks for', () => {
  const check = checkOf();
  const bad: [string, unknown][] = [
    ['zero', 0],
    ['a fraction', 1.5],
    ['the text of a number', '1'],
    ['a revoked Proxy', revoked({})],
  ];

  it.each(bad)(
    'is refused before anything is read when it is %s, with one fixed sentence',
    async (_label, level) => {
      const [finding] = await scan(check, BOTH);
      const reader = readerOf(BOTH);
      let caught: unknown;
      try {
        await planMitigation({
          state,
          findings: [finding],
          versions,
          readSource: reader as never,
          layers: [layerOf([check])],
          level: level as never,
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(FrodoError);
      expect((caught as FrodoError).message).toBe(SECURITY_NOT_A_LEVEL);
      expect(reader).not.toHaveBeenCalled();
    }
  );

  it('is never taken from a polluted Object.prototype: the facade reads the options that the call has itself', async () => {
    const [finding] = await scan(check, BOTH);
    await withPollutedPrototypes({ level: 3, hardStop: true }, async () => {
      const [found] = await Security(state).mitigate.plan([finding], {
        versions,
        readSource: readerOf(BOTH) as never,
        layers: [layerOf([check])],
        allowCustomMitigations: true,
      });
      expect(found.status).toBe('ready');
      expect(Object.hasOwn(found, 'level')).toBe(true);
      expect(Object.getOwnPropertyDescriptor(found, 'level')?.value).toBe(1);
    });
  });

  it('does not make a plan out of a polluted Object.prototype: the levels and the hard stop are those of the finding', async () => {
    const [finding] = await scan(check, BOTH);
    await withPollutedPrototypes(
      { hardStop: true, level: 9, levels: [{ level: 9 }] },
      async () => {
        const [found] = await plan(check, [finding], BOTH, { level: 2 });
        expect(Object.getOwnPropertyDescriptor(found, 'level')?.value).toBe(2);
        expect(found.levels).toEqual([
          { level: 1, strategy: 'assisted' },
          { level: 2, strategy: 'assisted' },
          { level: 3, hardStop: true, strategy: 'assisted' },
        ]);
        const report = found.report as object;
        expect(Object.hasOwn(report, 'hardStop')).toBe(false);
        expect(
          Object.getOwnPropertyDescriptor(report, 'preconditions')?.value
        ).toEqual([]);
        for (const listed of found.levels as object[])
          expect(Object.hasOwn(listed, 'hardStop')).toBe(
            (listed as { level: number }).level === 3
          );
      }
    );
  });

  it('is read before the findings are: no finding, and findings of two realms, are refused with the sentence of the level, and nothing is read', async () => {
    const [finding] = await scan(check, BOTH);
    const reader = readerOf(BOTH);
    const said = async (call: () => Promise<unknown>): Promise<string> => {
      try {
        await call();
      } catch (error) {
        return (error as Error).message;
      }
      return 'no error';
    };
    const asked = (findings: SecurityFinding[]) =>
      planMitigation({
        state,
        findings,
        versions,
        readSource: reader as never,
        layers: [layerOf([check])],
        level: 'x' as never,
      });
    expect(await said(() => asked([]))).toBe(SECURITY_NOT_A_LEVEL);
    expect(
      await said(() => asked([finding, { ...finding, realm: '/bravo' }]))
    ).toBe(SECURITY_NOT_A_LEVEL);
    expect(await said(() => asked([{ ...finding, realm: '/bravo' }]))).toBe(
      SECURITY_NOT_A_LEVEL
    );
    expect(
      await said(() =>
        Security(state).mitigate.plan([], { level: 'x' as never })
      )
    ).toBe(SECURITY_NOT_A_LEVEL);
    expect(reader).not.toHaveBeenCalled();
  });

  it('is a rejection and never a throw of the call when the options cannot be read, as for every other call of the group', async () => {
    const promise = Security(state).mitigate.plan([], revoked({}) as never);
    expect(promise).toBeInstanceOf(Promise);
    await expect(promise).rejects.toThrow('The options cannot be read');
  });

  it('is read once, as a member of the options that the call has itself: one that cannot be read is a fixed refusal', async () => {
    const [finding] = await scan(check, BOTH);
    const options = {} as PlanSecurityMitigationOptions;
    Object.defineProperty(options, 'level', {
      get: () => {
        throw new Error(CALLER_SECRET);
      },
      enumerable: true,
    });
    let caught: unknown;
    try {
      await Security(state).mitigate.plan([finding], options);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(FrodoError);
    expect((caught as FrodoError).message).toBe('The options cannot be read');
  });
});

describe('the parameters of the levels', () => {
  const days = { type: 'number', default: 5, min: 1, max: 9 };
  const entries = levelsOf({
    '2': {
      params: { days },
      script: [{ op: 'set', path: GRANTS, to: '${param.days}' }],
    } as Partial<SecurityMitigationEntry>,
  });
  const own = checkOf({ mitigation: entries });

  it('are those of every level: a parameter that only the second level declares is resolved for the plan of the second level', async () => {
    const [finding] = await scan(own, BOTH);
    const [byDefault] = await plan(own, [finding], BOTH, { level: 2 });
    expect(writeOf(byDefault)?.to).toBe(5);
    const [given] = await plan(own, [finding], BOTH, {
      level: 2,
      params: { 'xx.grant': { days: 7 } },
    });
    expect(writeOf(given)?.to).toBe(7);
    expect(given.writesDigest).not.toBe(byDefault.writesDigest);
  });

  it('are checked whatever the level of the plan: a value out of bounds is not planned at level 1 either', async () => {
    const [finding] = await scan(own, BOTH);
    const [first] = await plan(own, [finding], BOTH, {
      params: { 'xx.grant': { days: 12 } },
    });
    expect(first).toMatchObject({ status: 'refused', writes: [] });
  });
});

describe('the resolver of the plans, called without the facade', () => {
  it.each([6, '1', {}])(
    'refuses the level %p before it reads a source, as the facade does',
    async (level) => {
      const check = checkOf();
      const findings = await scan(check, BOTH);
      const reader = readerOf(BOTH);
      await expect(
        resolveSecurityWritePlansDetailed({
          findings,
          loaded: loadSecurityCatalogue({
            layers: [layerOf([check])],
            policy: policyJson as Record<string, unknown>,
            versions,
          }),
          policy: policyJson as Record<string, unknown>,
          deployment: 'cloud',
          realm: '/alpha',
          readSource: reader as never,
          level: level as never,
        })
      ).rejects.toThrow(SECURITY_NOT_A_LEVEL);
      expect(reader).not.toHaveBeenCalled();
    }
  );
});

describe('the hard stop sentence', () => {
  it('is the first confirmation of the plan of every hard stop, and the digest covers it', async () => {
    const check = checkOf();
    const [finding] = await scan(check, BOTH);
    const [found] = await plan(check, [finding], BOTH, { level: 'hard-stop' });
    const confirmations = (found.report?.preconditions ?? []).map(
      (item) => item.message
    );
    expect(confirmations).toEqual([
      SECURITY_HARD_STOP_SENTENCE,
      'Clients lose every grant.',
    ]);
    expect(found.writesDigest).toBe(
      securityWritesDigest(found.writes, found.report?.preconditions, 3)
    );
    // the same plan without the sentence has another digest
    expect(found.writesDigest).not.toBe(
      securityWritesDigest(
        found.writes,
        (found.report?.preconditions ?? []).slice(1),
        3
      )
    );
  });

  it('is there once when the file of the check holds the same words, and the plan is the same', async () => {
    const entries = levelsOf({
      '3': {
        preconditions: [
          { kind: 'confirm', message: SECURITY_HARD_STOP_SENTENCE },
          { kind: 'confirm', message: 'Clients lose every grant.' },
        ],
      },
    });
    const own = checkOf({ mitigation: entries });
    const [finding] = await scan(own, BOTH);
    const [found] = await plan(own, [finding], BOTH, { level: 'hard-stop' });
    expect(found.report?.preconditions.map((item) => item.message)).toEqual([
      SECURITY_HARD_STOP_SENTENCE,
      'Clients lose every grant.',
    ]);
    const [plain] = await plan(checkOf(), [finding], BOTH, {
      level: 'hard-stop',
    });
    expect(found.writesDigest).toBe(plain.writesDigest);
  });

  it('is not replaced by words of the check file: a file that words its own is given the sentence first, and its words stay as another confirmation', async () => {
    const entries = levelsOf({
      '3': {
        preconditions: [
          {
            kind: 'confirm',
            message: 'This ends every session and undoes the flaw.',
          },
        ],
      },
    });
    const own = checkOf({ mitigation: entries });
    const [finding] = await scan(own, BOTH);
    const [found] = await plan(own, [finding], BOTH, { level: 'hard-stop' });
    expect(found.report?.preconditions.map((item) => item.message)).toEqual([
      SECURITY_HARD_STOP_SENTENCE,
      'This ends every session and undoes the flaw.',
    ]);
  });

  it('is on no plan of a level that is not the hard stop', async () => {
    const check = checkOf();
    const [finding] = await scan(check, BOTH);
    for (const level of [1, 2]) {
      const [found] = await plan(check, [finding], BOTH, { level });
      expect(JSON.stringify(found.report)).not.toContain('hard stop');
    }
  });
});

describe('the digest of a plan of the library', () => {
  it('is the digest that a plan of the library carries, for the level that it is for', async () => {
    const check = checkOf();
    const [finding] = await scan(check, BOTH);
    const digests = new Set<string>();
    for (const level of [1, 2, 'hard-stop'] as const) {
      const [found] = await plan(check, [finding], BOTH, { level });
      expect(found.writesDigest).toBe(
        securityWritesDigest(
          found.writes,
          found.report?.preconditions,
          found.level as number
        )
      );
      digests.add(found.writesDigest as string);
    }
    expect(digests.size).toBe(3);
  });

  it('is the digest that today is for the one bundled row that may be written', async () => {
    const reader = jest.fn((name: string) =>
      name === 'authn-settings'
        ? { trees: { authenticationTreeCookieHttpOnly: false } }
        : undefined
    );
    const findings = (
      await scanSecurity({
        state,
        realm: 'alpha',
        versions,
        checks: ['authn.tree-cookie-not-httponly'],
        readSource: reader as never,
      })
    ).findings;
    const [found] = await planMitigation({
      state,
      findings,
      versions,
      readSource: reader as never,
    });
    expect(found).toMatchObject({ status: 'ready', level: 1 });
    expect(found.writesDigest).toBe(LEVEL_1_COOKIE_DIGEST);
  });
});

describe('the simulation of a level', () => {
  const sim = async (level: number, mitigation: SecurityMitigationEntry[]) => {
    const raw = checkOf({ mitigation });
    const [finding] = await scan(raw, BOTH);
    const own = loadSecurityCatalogue({
      layers: [layerOf([raw])],
      policy: policyJson as Record<string, unknown>,
      versions,
      allowCustomMitigations: true,
    }).checks.find((check) => check.id === 'xx.grant') as SecurityCheck;
    return simulateSecurityMitigation({
      check: own,
      finding,
      level,
      data: BOTH,
      policy: policyJson as Record<string, unknown>,
      deployment: 'cloud',
      realm: '/alpha',
      params: {},
    });
  };

  it('is made for the level that is asked for: a level that clears is not hidden by one that does not, and the other way round', async () => {
    const stays = levelsOf({
      '2': { script: [{ op: 'set', path: GRANTS, to: ['bad'] }] as never },
    });
    expect(await sim(1, stays)).toMatchObject({ ok: true, remaining: 0 });
    expect(await sim(2, stays)).toMatchObject({ ok: false, remaining: 1 });
    expect(await sim(3, stays)).toMatchObject({ ok: true, remaining: 0 });
  });

  it('throws the fixed sentence for a level that the finding does not have', async () => {
    const check = checkOf();
    const [finding] = await scan(check, ONLY_WORSE);
    await expect(
      simulateSecurityMitigation({
        check,
        finding,
        level: 1,
        data: ONLY_WORSE,
        policy: {},
        deployment: 'cloud',
        params: {},
      })
    ).rejects.toThrow(SECURITY_NO_MITIGATION_AT_LEVEL);
  });

  describe('without a level', () => {
    const KEEP = [client('c3', ['bad', 'worse', 'keep'])];
    const simulate = async (data: unknown) => {
      const raw = checkOf();
      const [finding] = await scan(raw, data);
      return simulateSecurityMitigation({
        check: raw,
        finding,
        data,
        policy: {},
        deployment: 'cloud',
        params: {},
      });
    };

    it('is level 1, and never another: the plans of the other levels are not simulated in its place', async () => {
      const result = await simulate(KEEP);
      expect(result).toMatchObject({ ok: true, remaining: 0 });
      // level 1 takes out `bad` and `worse` and leaves the rest; level 2 would set the safe grant and level 3 none
      expect(
        (
          result.after as {
            advancedOAuth2ClientConfig: { grantTypes: string[] };
          }[]
        )[0].advancedOAuth2ClientConfig.grantTypes
      ).toEqual(['keep']);
    });

    it('throws the fixed sentence when the finding has no plan at level 1, and does not simulate the first plan that it has', async () => {
      await expect(simulate(ONLY_WORSE)).rejects.toThrow(
        SECURITY_NO_MITIGATION_AT_LEVEL
      );
    });
  });
});
