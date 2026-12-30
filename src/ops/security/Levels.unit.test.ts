/**
 * Run tests
 *
 *        npm run test:only Levels.unit
 *
 * The levels of a mitigation, as pure functions: the level that a call asks
 * for, the entries of a mitigation read as a list, and the rules of a list. No
 * tenant and no recording. Everything that reads input is run on the hostile
 * forms of it: a member that only a prototype holds, a revoked Proxy, a getter
 * that throws, a list with a hole, a list of ten thousand.
 */
import { jest } from '@jest/globals';
import { CALLER_SECRET, revoked } from '../../test/utils/HostileOptions';
import { FrodoError } from '../FrodoError';
import {
  SECURITY_DEFAULT_LEVEL,
  SECURITY_HARD_STOP_SENTENCE,
  SECURITY_LEVELS_MAX,
  SECURITY_MITIGATION_NOT_A_LIST,
  SECURITY_NOT_A_LEVEL,
  securityHardStopPreconditions,
  securityLevelChoiceOf,
  securityLevelsOf,
  securityMitigationEntries,
  securityMitigationEntriesOf,
  securityMitigationEntryAt,
  securityMitigationListProblems,
  securityPlanAtLevel,
} from './Levels';
import type {
  SecurityMitigationEntry,
  SecurityMitigationPlan,
  SecurityScriptStep,
} from './SecurityTypes';

/** An entry of a mitigation, with the members that a test changes. */
const entry = (
  level: unknown,
  over: Record<string, unknown> = {}
): SecurityMitigationEntry =>
  ({
    level,
    strategy: 'assisted',
    summary: `Level ${String(level)}.`,
    manual: { console: 'Settings' },
    reversible: true,
    script: [{ op: 'set', path: 'a.b', to: level }],
    ...over,
  }) as unknown as SecurityMitigationEntry;

const THROWS = (): never => {
  throw new Error(CALLER_SECRET);
};

describe('the level that a call asks for', () => {
  it('is level 1 when the call names none, and never another', () => {
    expect(SECURITY_DEFAULT_LEVEL).toBe(1);
    expect(securityLevelChoiceOf(undefined)).toBe(1);
  });

  it.each([1, 2, 3, 4, 5])('is level %s when the call names it', (level) => {
    expect(securityLevelChoiceOf(level)).toBe(level);
  });

  it('is the hard stop when the call names exactly that word', () => {
    expect(securityLevelChoiceOf('hard-stop')).toBe('hard-stop');
  });

  const refused: [string, unknown][] = [
    ['zero', 0],
    ['six', 6],
    ['a negative number', -1],
    ['negative zero', -0],
    ['a fraction', 1.5],
    ['NaN', Number.NaN],
    ['infinity', Infinity],
    ['minus infinity', -Infinity],
    ['the text of a level', '1'],
    ['a text other than the word', 'hard stop'],
    ['the word in capitals', 'HARD-STOP'],
    ['the word with a space', 'hard-stop '],
    ['the word of the ladder', 'highest'],
    ['the text __proto__', '__proto__'],
    ['the empty text', ''],
    ['null', null],
    ['true', true],
    ['a big integer', 1n],
    ['an object', { level: 1 }],
    ['a list', [1]],
    ['a Number object', Object(1)],
    ['a function', () => 1],
    ['a symbol', Symbol('level')],
  ];
  it.each(refused)(
    'refuses %s with one fixed sentence that holds nothing of the value',
    (_label, value) => {
      let caught: unknown;
      try {
        securityLevelChoiceOf(value);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(FrodoError);
      expect((caught as FrodoError).message).toBe(SECURITY_NOT_A_LEVEL);
    }
  );

  it('refuses an object whose conversion to a number is hostile, without calling it', () => {
    const hostile = { valueOf: THROWS, toString: THROWS };
    expect(() => securityLevelChoiceOf(hostile)).toThrow(SECURITY_NOT_A_LEVEL);
  });
});

describe('the entries of a mitigation, read as a list', () => {
  it('is the list that a check holds, as it is', () => {
    const list = [entry(1), entry(2)];
    expect(securityMitigationEntries(list)).toBe(list);
  });

  it('is not read as a list of one for a single object, whatever the object says', () => {
    const block = {
      strategy: 'manual',
      summary: 'by hand',
      manual: { console: 'Settings' },
      reversible: false,
    };
    for (const single of [
      block,
      { ...block, level: 1 },
      { ...block, level: 4, hardStop: true },
      Object.assign(Object.create(null), block),
      Object.create(block),
      { 0: entry(1), length: 1 },
      { entries: [entry(1)] },
    ]) {
      const before = JSON.stringify(single);
      expect(securityMitigationEntries(single)).toBeUndefined();
      // the object is read, never changed
      expect(JSON.stringify(single)).toBe(before);
    }
  });

  it('says one fixed sentence, and the sentence is exactly this', () => {
    expect(SECURITY_MITIGATION_NOT_A_LIST).toBe('mitigation must be a list');
  });

  it(`holds one to ${SECURITY_LEVELS_MAX} entries`, () => {
    expect(securityMitigationEntries([])).toBeUndefined();
    for (const count of [1, 2, 3, 4, 5])
      expect(
        securityMitigationEntries(
          Array.from({ length: count }, (_, index) => entry(index + 1))
        )
      ).toHaveLength(count);
    expect(
      securityMitigationEntries(
        Array.from({ length: 6 }, (_, index) => entry(index + 1))
      )
    ).toBeUndefined();
  });

  it('refuses a list of ten thousand before it looks at one entry of it', () => {
    const list: unknown[] = new Array(10_000);
    let looked = 0;
    for (const index of [0, 1, 5_000, 9_999])
      Object.defineProperty(list, index, {
        get: () => {
          looked++;
          return entry(1);
        },
        enumerable: true,
      });
    const keys = jest.spyOn(Reflect, 'ownKeys');
    try {
      expect(securityMitigationEntries(list)).toBeUndefined();
      // the length is asked first: the members of the list are never listed
      expect(keys).not.toHaveBeenCalled();
    } finally {
      keys.mockRestore();
    }
    expect(looked).toBe(0);
  });

  const sparse = [entry(1), entry(2)];
  delete sparse[0];
  const holey: unknown[] = new Array(2);
  holey[1] = entry(1);
  const withGetter = [entry(1)];
  Object.defineProperty(withGetter, 0, {
    get: () => entry(1),
    enumerable: true,
  });
  const hidden = [entry(1)];
  Object.defineProperty(hidden, 0, { value: entry(1), enumerable: false });
  const withExtra = Object.assign([entry(1)], { extra: 'a member' });
  const withHiddenExtra = [entry(1)];
  Object.defineProperty(withHiddenExtra, 'extra', {
    value: 'a member',
    enumerable: false,
  });
  const withSymbol = Object.assign([entry(1)], { [Symbol('s')]: 1 });
  const refusedLists: [string, unknown][] = [
    ['null', null],
    ['undefined', undefined],
    ['a text', CALLER_SECRET],
    ['a number', 7],
    ['a sparse list', sparse],
    ['a list with a hole', holey],
    ['a list whose entry is a getter', withGetter],
    ['a list whose entry is not enumerable', hidden],
    ['a list with an own member that is not an entry', withExtra],
    ['a list with a hidden own member', withHiddenExtra],
    ['a list with a symbol member', withSymbol],
    ['a revoked Proxy as the list', revoked([entry(1)])],
    ['a Proxy of a list', new Proxy([entry(1)], {})],
    [
      'a Proxy of a list whose traps throw',
      new Proxy([entry(1)], {
        get: THROWS,
        ownKeys: THROWS,
        getOwnPropertyDescriptor: THROWS,
      }),
    ],
    ['a revoked Proxy as the single object', revoked({ strategy: 'manual' })],
    [
      'a single object that throws when it is read',
      Object.defineProperty({}, 'strategy', { get: THROWS, enumerable: true }),
    ],
    ['an entry that is a text', [CALLER_SECRET]],
    ['an entry that is null', [null]],
    ['an entry that is a list', [[entry(1)]]],
    ['an entry that is a revoked Proxy', [revoked(entry(1))]],
    ['an entry that is a Proxy', [new Proxy(entry(1), {})]],
  ];
  it.each(refusedLists)('refuses %s', (_label, value) => {
    expect(securityMitigationEntries(value)).toBeUndefined();
  });

  it('reads the mitigation of a check as the check has it itself, never from a prototype', () => {
    const polluted = Object.prototype as unknown as Record<string, unknown>;
    polluted.mitigation = [entry(1)];
    try {
      expect(() => securityMitigationEntriesOf({})).toThrow(
        SECURITY_MITIGATION_NOT_A_LIST
      );
      expect(securityMitigationEntries(undefined)).toBeUndefined();
    } finally {
      delete polluted.mitigation;
    }
  });

  it('is refused with one fixed sentence for a check that has no list', () => {
    for (const check of [{}, { mitigation: null }, { mitigation: 'text' }])
      expect(() => securityMitigationEntriesOf(check)).toThrow(
        SECURITY_MITIGATION_NOT_A_LIST
      );
    expect(() => securityMitigationEntriesOf(undefined)).toThrow(
      SECURITY_MITIGATION_NOT_A_LIST
    );
  });

  it('finds the entry of a level, and none for a level that the check lacks', () => {
    const check = { mitigation: [entry(1), entry(3)] };
    expect(securityMitigationEntryAt(check, 3)).toBe(check.mitigation[1]);
    expect(securityMitigationEntryAt(check, 2)).toBeUndefined();
    expect(securityMitigationEntryAt(check, 1)).toBe(check.mitigation[0]);
  });

  it('finds no entry in a single object, at no level: it is refused with the sentence', () => {
    const check = { mitigation: entry(1) };
    for (const level of [1, 9])
      expect(() => securityMitigationEntryAt(check, level)).toThrow(
        SECURITY_MITIGATION_NOT_A_LIST
      );
    expect(() => securityMitigationEntriesOf(check)).toThrow(
      SECURITY_MITIGATION_NOT_A_LIST
    );
  });
});

describe('the rules of a list of entries', () => {
  const problems = (...entries: unknown[]) =>
    securityMitigationListProblems(entries as SecurityMitigationEntry[]);

  it('has no problem for one entry at level 1, and for levels that rise', () => {
    expect(problems(entry(1))).toEqual([]);
    expect(problems(entry(1), entry(2), entry(3))).toEqual([]);
    expect(problems(entry(2), entry(5))).toEqual([]);
    expect(problems(entry(1), entry(2), entry(3), entry(4), entry(5))).toEqual(
      []
    );
  });

  describe('of the writes (rule 4)', () => {
    const set = (path: string, to: unknown, over = {}): SecurityScriptStep =>
      ({ op: 'set', path, to, ...over }) as SecurityScriptStep;
    const at = (
      level: number,
      script: SecurityScriptStep[],
      summary?: string
    ) => entry(level, { script, summary: summary ?? `Level ${level}.` });

    it('refuses two levels that make the same write', () => {
      expect(
        problems(at(1, [set('a.b', true)]), at(2, [set('a.b', true)]))
      ).toEqual(['mitigation[0] and mitigation[1] make the same write']);
    });

    it('refuses the same write among the others of a level', () => {
      expect(
        problems(
          at(1, [set('a.b', true), set('c.d', 1)]),
          at(2, [set('x.y', 2), set('c.d', 1)])
        )
      ).toEqual(['mitigation[0] and mitigation[1] make the same write']);
    });

    it('does not compare what a step is conditioned on', () => {
      const when = { path: 'a.c', op: 'eq', value: 1 };
      expect(
        problems(at(1, [set('a.b', true)]), at(2, [set('a.b', true, { when })]))
      ).toEqual(['mitigation[0] and mitigation[1] make the same write']);
      expect(
        problems(
          at(1, [
            {
              op: 'set-in-element',
              from: 'list',
              path: 'p',
              to: 1,
              where: { path: 'id', op: 'eq', value: 'a' },
            },
          ]),
          at(2, [
            {
              op: 'set-in-element',
              from: 'list',
              path: 'p',
              to: 1,
              where: { path: 'id', op: 'eq', value: 'b' },
            },
          ])
        )
      ).toEqual(['mitigation[0] and mitigation[1] make the same write']);
    });

    it('compares the path and the value, not the path alone', () => {
      expect(problems(at(1, [set('a.b', 1)]), at(2, [set('a.b', 2)]))).toEqual(
        []
      );
      expect(problems(at(1, [set('a.b', 1)]), at(2, [set('a.c', 1)]))).toEqual(
        []
      );
    });

    it('does not depend on the order of the members of a value', () => {
      expect(
        problems(
          at(1, [set('a.b', { x: 1, y: 2 })]),
          at(2, [set('a.b', { y: 2, x: 1 })])
        )
      ).toEqual(['mitigation[0] and mitigation[1] make the same write']);
    });

    it('compares add-element by its target and its value', () => {
      const add = (to: string, value: unknown): SecurityScriptStep =>
        ({ op: 'add-element', to, value }) as SecurityScriptStep;
      expect(
        problems(at(1, [add('list', 'a')]), at(2, [add('list', 'a')]))
      ).toHaveLength(1);
      expect(
        problems(at(1, [add('list', 'a')]), at(2, [add('list', 'b')]))
      ).toEqual([]);
      expect(
        problems(at(1, [add('list', 'a')]), at(2, [add('other', 'a')]))
      ).toEqual([]);
    });

    it('compares set-in-element by its list, its path and its value', () => {
      const change = (
        from: string,
        path: string,
        to: unknown
      ): SecurityScriptStep =>
        ({ op: 'set-in-element', from, path, to }) as SecurityScriptStep;
      expect(
        problems(at(1, [change('l', 'p', 1)]), at(2, [change('l', 'p', 1)]))
      ).toHaveLength(1);
      expect(
        problems(at(1, [change('l', 'p', 1)]), at(2, [change('m', 'p', 1)]))
      ).toEqual([]);
      expect(
        problems(at(1, [change('l', 'p', 1)]), at(2, [change('l', 'q', 1)]))
      ).toEqual([]);
    });

    it('compares remove-values by its path, its values and its pattern', () => {
      const remove = (values: unknown, matching?: string): SecurityScriptStep =>
        ({
          op: 'remove-values',
          path: 'l',
          ...(values === undefined ? {} : { values }),
          ...(matching === undefined ? {} : { matching }),
        }) as SecurityScriptStep;
      expect(
        problems(at(1, [remove(['a'])]), at(2, [remove(['a'])]))
      ).toHaveLength(1);
      expect(problems(at(1, [remove(['a'])]), at(2, [remove(['b'])]))).toEqual(
        []
      );
      expect(
        problems(
          at(1, [remove(undefined, '^a')]),
          at(2, [remove(undefined, '^b')])
        )
      ).toEqual([]);
      expect(
        problems(
          at(1, [remove(undefined, '^a')]),
          at(2, [remove(undefined, '^a')])
        )
      ).toHaveLength(1);
    });

    it('takes the steps of a foreach one by one', () => {
      const each = (...inner: SecurityScriptStep[]): SecurityScriptStep =>
        ({
          op: 'foreach',
          in: 'l',
          as: 'item',
          do: inner,
        }) as SecurityScriptStep;
      expect(
        problems(at(1, [each(set('a', 1), set('b', 2))]), at(2, [set('b', 2)]))
      ).toEqual(['mitigation[0] and mitigation[1] make the same write']);
      expect(
        problems(at(1, [each(set('a', 1))]), at(2, [each(set('a', 2))]))
      ).toEqual([]);
    });

    it('does not count an assertion as a write', () => {
      const assertion: SecurityScriptStep = {
        op: 'assert',
        that: { path: 'a.b', op: 'eq', value: true },
      };
      expect(
        problems(
          at(1, [set('a.b', 1), assertion]),
          at(2, [set('a.b', 2), assertion])
        )
      ).toEqual([]);
    });

    it('does not read a script that is not a list, or a step that is not an object', () => {
      expect(
        problems(
          entry(1, { script: 7 }),
          entry(2, { script: [null, 'text', 7] })
        )
      ).toEqual([]);
    });

    it('does not fail on a script that cannot be written out', () => {
      const cyclic: Record<string, unknown> = {};
      cyclic.self = cyclic;
      expect(
        problems(at(1, [set('a.b', cyclic)]), at(2, [set('a.c', 1)]))
      ).toEqual(['mitigation[0]: the writes of the script cannot be compared']);
    });
  });

  describe('of the parameters (rule 6)', () => {
    const days = { type: 'number', default: 5, min: 1, max: 9 };
    const withParams = (level: number, params: Record<string, unknown>) =>
      entry(level, { params });

    it('does not depend on the order of the members of a declaration', () => {
      expect(
        problems(
          withParams(1, { days: { type: 'number', default: 5 } }),
          withParams(2, { days: { default: 5, type: 'number' } })
        )
      ).toEqual([]);
    });

    it('does not name the parameter in the problem', () => {
      const [problem] = problems(
        withParams(1, { [CALLER_SECRET]: days }),
        withParams(2, { [CALLER_SECRET]: { type: 'string' } })
      );
      expect(problem).not.toContain(CALLER_SECRET);
    });
  });
});

describe('the plans of a finding, and the levels that they list', () => {
  const plan = (
    level: number,
    over: Partial<SecurityMitigationPlan> = {}
  ): SecurityMitigationPlan => ({
    level,
    strategy: 'assisted',
    summary: `Level ${level}.`,
    params: {},
    steps: [],
    reversible: true,
    ...over,
  });
  const plans = [
    plan(1),
    plan(2, { hardStop: true }),
    plan(4, { strategy: 'manual' }),
  ];

  it('picks the plan of a level, and none for a level that the finding lacks', () => {
    expect(securityPlanAtLevel(plans, 1)).toBe(plans[0]);
    expect(securityPlanAtLevel(plans, 4)).toBe(plans[2]);
    expect(securityPlanAtLevel(plans, 3)).toBeUndefined();
    expect(securityPlanAtLevel(plans, 5)).toBeUndefined();
  });

  it('picks the hard stop by its word, whatever its level, and never the highest level', () => {
    expect(securityPlanAtLevel(plans, 'hard-stop')).toBe(plans[1]);
    expect(
      securityPlanAtLevel([plan(1), plan(2)], 'hard-stop')
    ).toBeUndefined();
  });

  it('does not take a hard stop from a prototype', () => {
    const polluted = Object.prototype as unknown as Record<string, unknown>;
    polluted.hardStop = true;
    try {
      expect(
        securityPlanAtLevel([plan(1), plan(2)], 'hard-stop')
      ).toBeUndefined();
      expect(securityLevelsOf([plan(1)])).toEqual([
        { level: 1, strategy: 'assisted' },
      ]);
    } finally {
      delete polluted.hardStop;
    }
  });

  it('lists the level, whether it is the hard stop, and the strategy, and no value', () => {
    expect(securityLevelsOf(plans)).toEqual([
      { level: 1, strategy: 'assisted' },
      { level: 2, hardStop: true, strategy: 'assisted' },
      { level: 4, strategy: 'manual' },
    ]);
    for (const listed of securityLevelsOf(plans))
      expect(Object.keys(listed).sort()).not.toContain('steps');
  });
});

describe('the sentence of the library for a hard stop', () => {
  it('is exactly the words that the maintainers agreed', () => {
    expect(SECURITY_HARD_STOP_SENTENCE).toBe(
      'This is a hard stop. It blocks further use of the flaw from now on. It ends no session that exists, revokes no privilege that was already granted, and undoes nothing that already happened.'
    );
  });

  it('comes first, as a confirmation, whatever the check lists', () => {
    expect(securityHardStopPreconditions(undefined)).toEqual([
      { kind: 'confirm', message: SECURITY_HARD_STOP_SENTENCE },
    ]);
    expect(
      securityHardStopPreconditions([
        { kind: 'confirm', message: 'People are signed out of the console.' },
      ])
    ).toEqual([
      { kind: 'confirm', message: SECURITY_HARD_STOP_SENTENCE },
      { kind: 'confirm', message: 'People are signed out of the console.' },
    ]);
  });

  it('is there when the preconditions of the check are not a list', () => {
    expect(securityHardStopPreconditions('text' as never)).toEqual([
      { kind: 'confirm', message: SECURITY_HARD_STOP_SENTENCE },
    ]);
  });
});
