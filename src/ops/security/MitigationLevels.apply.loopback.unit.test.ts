/**
 * Run tests
 *
 *        npm run test:only MitigationLevels.apply.loopback
 *
 * Applying a mitigation at a level, through the facade, against a loopback
 * tenant that logs every request: the level that is asked for and never
 * another, the finding that has no plan at that level (refused, with no write),
 * a level that cannot be read (an error before anything is requested), and what
 * a polluted `Object.prototype` does not change. The one check that the library
 * may write has one level, so level 1 is written and every other level is
 * refused. No recording, no real tenant.
 */
import { CALLER_SECRET, revoked } from '../../test/utils/HostileOptions';
import {
  COOKIE_PATH,
  journalProbe,
  KIT_VERSIONS,
  prepareFinding,
  sinceMark,
  startSecurityLoopback,
  TREE_COOKIE,
  withPollutedPrototypes,
  type SecurityLoopback,
} from '../../test/utils/SecurityLoopbackKit';
import { FrodoError } from '../FrodoError';
import {
  SECURITY_NO_MITIGATION_AT_LEVEL,
  SECURITY_NOT_A_LEVEL,
} from './Levels';

let tenant: SecurityLoopback;
beforeEach(async () => {
  tenant = await startSecurityLoopback();
});
afterEach(async () => tenant.close());

const putsOf = () =>
  tenant.requests.filter((request) => request.method === 'PUT');

/** Everything that a call of apply needs, for the realm alpha; the plan and the approval are made at the level given. */
async function ready(level?: number | 'hard-stop') {
  const frodo = tenant.frodo();
  const prepared = await prepareFinding(
    frodo,
    TREE_COOKIE,
    level === undefined ? {} : { level }
  );
  const probe = journalProbe(tenant);
  const mark = tenant.requests.length;
  const apply = (over: Record<string, unknown> = {}) =>
    frodo.security.mitigate.apply([prepared.finding], {
      versions: KIT_VERSIONS,
      approvals: [prepared.approval],
      saveJournal: probe.saveJournal,
      ...over,
    } as never);
  return { frodo, ...prepared, probe, mark, apply };
}

describe('the level of an apply', () => {
  it('is level 1 when the call names none: the plan, the approval and the write are those that they were before there were levels', async () => {
    const { apply, plan, finding } = await ready();
    expect(plan.level).toBe(1);
    const [result] = await apply();
    expect(result).toMatchObject({ findingId: finding.id, status: 'applied' });
    expect(putsOf()).toHaveLength(1);
    expect(result.entry?.changes).toEqual([
      { path: COOKIE_PATH, from: false, to: true },
    ]);
  });

  it('is level 1 when the call names level 1, and the same approval holds', async () => {
    const { apply, plan } = await ready(1);
    expect(plan.level).toBe(1);
    const [result] = await apply({ level: 1 });
    expect(result.status).toBe('applied');
    expect(putsOf()).toHaveLength(1);
  });

  it('does not put a level in the journal: an entry is the same as it was', async () => {
    const { apply, probe } = await ready();
    await apply();
    const entry = probe.calls[1].journal.entries[0];
    expect(Object.keys(entry).sort()).not.toContain('level');
    expect(JSON.stringify(entry)).not.toContain('"level"');
  });

  it.each<[string, number | 'hard-stop']>([
    ['level 2', 2],
    ['level 3', 3],
    ['level 5', 5],
    ['the hard stop', 'hard-stop'],
  ])(
    'is refused with a fixed reason and no write when the finding has no plan at %s',
    async (_label, level) => {
      const { apply, probe, mark, finding, plan } = await ready();
      const [result] = await apply({ level });
      expect(result).toMatchObject({
        findingId: finding.id,
        status: 'refused',
        reason: SECURITY_NO_MITIGATION_AT_LEVEL,
      });
      expect(result.reason).toBe('This check has no mitigation at this level');
      // the levels that the finding has, as the plan lists them, and none of their values
      expect(result.levels).toEqual(plan.levels);
      expect(result.levels).toEqual([
        { level: 1, strategy: expect.any(String) },
      ]);
      expect(result.entry).toBeUndefined();
      // nothing was written, and the journal hook was never called
      expect(putsOf()).toHaveLength(0);
      expect(probe.calls).toHaveLength(0);
      expect(sinceMark(tenant, mark)).not.toContain('put');
    }
  );

  it('is never raised to a level that the finding has: a call that asks for another level does not write the plan of level 1', async () => {
    const { apply } = await ready();
    await apply({ level: 2 });
    expect(putsOf()).toHaveLength(0);
    expect(tenant.held.alpha.trees.authenticationTreeCookieHttpOnly).toBe(
      false
    );
  });

  const badLevels: [string, unknown][] = [
    ['six', 6],
    ['NaN', Number.NaN],
    ['the text of a number', '1'],
    ['an object', {}],
    ['a revoked Proxy', revoked({})],
  ];
  it.each(badLevels)(
    'is an error before anything is requested when it is %s, with one fixed sentence',
    async (_label, level) => {
      const { apply, probe, mark } = await ready();
      let caught: unknown;
      try {
        await apply({ level });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(FrodoError);
      expect((caught as FrodoError).message).toBe(SECURITY_NOT_A_LEVEL);
      expect(sinceMark(tenant, mark)).toEqual([]);
      expect(probe.calls).toHaveLength(0);
    }
  );

  it('is read before the journal hook is: a call with a bad level and no hook says the level, and asks nothing', async () => {
    const { frodo, finding, approval, mark } = await ready();
    const said = async (options: Record<string, unknown>) => {
      try {
        await frodo.security.mitigate.apply([finding], {
          versions: KIT_VERSIONS,
          approvals: [approval],
          ...options,
        } as never);
      } catch (error) {
        return (error as Error).message;
      }
      return 'no error';
    };
    expect(await said({ level: 9 })).toBe(SECURITY_NOT_A_LEVEL);
    // and the hook is still asked for, when the level is one
    expect(await said({ level: 2 })).toContain('A journal hook (saveJournal)');
    expect(await said({})).toContain('A journal hook (saveJournal)');
    expect(sinceMark(tenant, mark)).toEqual([]);
  });

  it('is read before the findings are: no finding at all, and a bad level, is refused with the sentence of the level', async () => {
    const { frodo, probe, mark } = await ready();
    let caught: unknown;
    try {
      await frodo.security.mitigate.apply([], {
        versions: KIT_VERSIONS,
        approvals: [],
        saveJournal: probe.saveJournal,
        level: 'x',
      } as never);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(FrodoError);
    expect((caught as FrodoError).message).toBe(SECURITY_NOT_A_LEVEL);
    expect(sinceMark(tenant, mark)).toEqual([]);
    expect(probe.calls).toHaveLength(0);
  });

  it('is a member that the call has itself: a getter that throws is a fixed refusal and not the error of the caller', async () => {
    const { frodo, finding, approval, probe, mark } = await ready();
    const options: Record<string, unknown> = {
      versions: KIT_VERSIONS,
      approvals: [approval],
      saveJournal: probe.saveJournal,
    };
    Object.defineProperty(options, 'level', {
      get: () => {
        throw new Error(CALLER_SECRET);
      },
      enumerable: true,
    });
    let caught: unknown;
    try {
      await frodo.security.mitigate.apply([finding], options as never);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(FrodoError);
    expect(String((caught as FrodoError).message)).not.toContain(CALLER_SECRET);
    expect(sinceMark(tenant, mark)).toEqual([]);
  });

  it('is never taken from a polluted Object.prototype: the plan is level 1 and is written', async () => {
    const { apply } = await ready();
    await withPollutedPrototypes(
      { level: 'hard-stop', hardStop: true },
      async () => {
        const [result] = await apply();
        expect(result.status).toBe('applied');
      }
    );
    expect(putsOf()).toHaveLength(1);
  });

  it('leaves a revert as it was: the journal says what was written, and a revert has no level', async () => {
    const { apply, frodo, probe } = await ready();
    await apply();
    const journal = probe.calls[1].journal;
    const [reverted] = await frodo.security.mitigate.revert({
      journal,
      run: journal.entries[0].run,
      saveJournal: probe.saveJournal,
    } as never);
    expect(reverted.status).toBe('reverted');
    expect(tenant.held.alpha.trees.authenticationTreeCookieHttpOnly).toBe(
      false
    );
  });
});
