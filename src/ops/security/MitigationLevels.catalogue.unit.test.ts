/**
 * Run tests
 *
 *        npm run test:only MitigationLevels.catalogue
 *
 * The mitigation of a check as a list of levels: what the loader of the
 * catalogue accepts and refuses (one test for every rule, and for every hostile
 * form of the input), what it does with the requirements of each level, and the
 * simulation of every level that has a script when a catalogue is validated.
 * No tenant and no recording.
 */
import StateImpl from '../../shared/State';
import { CALLER_SECRET, revoked } from '../../test/utils/HostileOptions';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import {
  checkOf,
  client,
  GRANTS,
  layerOf,
  levelsOf,
} from '../../test/utils/SecurityLevelsKit';
import {
  derivedSecurityMinimum,
  loadSecurityCatalogue,
  SECURITY_CAPABILITIES,
  validateSecurityCheck,
} from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { securityCapabilitiesOf } from './Evaluate';
import {
  SECURITY_MITIGATION_NOT_A_LIST,
  securityMitigationEntriesOf,
} from './Levels';
import { validateChecks } from './SecurityOps';
import type {
  SecurityCatalogueDocument,
  SecurityCheck,
  SecurityMitigationEntry,
  SecurityScriptStep,
} from './SecurityTypes';

const BASELINE = SECURITY_CAPABILITIES.baseline;
const policy = policyJson as Record<string, unknown>;
const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
});
const runtime = (document: SecurityCatalogueDocument, cli?: string) =>
  loadSecurityCatalogue({
    layers: [document],
    policy,
    versions: cli ? { lib: NEWEST_VERSION, cli } : versions,
    allowCustomMitigations: true,
  });
const author = (document: SecurityCatalogueDocument) =>
  loadSecurityCatalogue({
    layers: [document],
    policy,
    versions,
    mode: 'author',
  });
/** The check of this file among the checks that a load returns (the bundled ones come with it). */
const mine = (result: { checks: SecurityCheck[] }): SecurityCheck =>
  result.checks.find((check) => check.id === 'xx.grant') as SecurityCheck;
const problemsOf = (check: SecurityCheck, extra: object = {}) =>
  validateSecurityCheck(check, {
    custom: { allowMitigations: true },
    namespace: 'xx',
    ...extra,
  });

describe('a check that lists its levels', () => {
  it('has no problem, and is loaded with its levels in the order that it lists them', () => {
    expect(problemsOf(checkOf())).toEqual([]);
    const loaded = author(layerOf([checkOf()]));
    expect(loaded.problems).toEqual([]);
    expect(loaded.notLoaded).toEqual([]);
    const check = mine(loaded);
    expect(
      securityMitigationEntriesOf(check).map((entry) => entry.level)
    ).toEqual([1, 2, 3]);
    expect(securityMitigationEntriesOf(check)[2].hardStop).toBe(true);
  });

  it('holds from one to five levels', () => {
    for (const count of [1, 2, 3, 4, 5]) {
      const entries = Array.from({ length: count }, (_, index) => ({
        ...levelsOf()[1],
        level: index + 1,
        summary: `Level ${index + 1}.`,
        script: [{ op: 'set', path: GRANTS, to: [`grant-${index + 1}`] }],
      }));
      expect(problemsOf(checkOf({ mitigation: entries as never }))).toEqual([]);
    }
  });

  it('is refused with six levels, and with none', () => {
    const six = Array.from({ length: 6 }, (_, index) => ({
      ...levelsOf()[1],
      level: index + 1,
    }));
    for (const mitigation of [six, []])
      expect(problemsOf(checkOf({ mitigation: mitigation as never }))).toEqual([
        `xx.grant: ${SECURITY_MITIGATION_NOT_A_LIST}`,
      ]);
  });

  it('is read for the capabilities of every level, and its parameters are those of all of them', () => {
    const entries = levelsOf({
      '2': {
        script: [
          {
            op: 'foreach',
            in: GRANTS,
            as: 'grant',
            do: [{ op: 'assert', that: { path: GRANTS, op: 'present' } }],
          },
          { op: 'set', path: GRANTS, to: ['safe'] },
        ] as SecurityScriptStep[],
      },
    });
    const names = securityCapabilitiesOf(
      checkOf({ mitigation: entries })
    ).mitigation.map((capability) => `${capability.kind}:${capability.name}`);
    expect(names).toContain('script:remove-values');
    expect(names).toContain('script:foreach');
    expect(names).toContain('script:assert');
    expect(names).toContain('script:set');
    expect(names).toContain('predicates:containsAny');
    expect(
      derivedSecurityMinimum(checkOf({ mitigation: entries })).unknown
    ).toEqual([]);
  });

  it('reads the capabilities of a mitigation that is not a list as none, and leaves the problem to the loader', () => {
    expect(
      securityCapabilitiesOf(checkOf({ mitigation: 'text' as never }))
        .mitigation
    ).toEqual([]);
    expect(
      securityCapabilitiesOf(checkOf({ mitigation: revoked([]) as never }))
        .mitigation
    ).toEqual([]);
  });

  it('is not loaded when one of its levels uses a capability that the library does not have', () => {
    const entries = levelsOf({
      '2': { script: [{ op: 'explode', path: GRANTS }] as never },
    });
    const loaded = runtime(layerOf([checkOf({ mitigation: entries })]));
    expect(loaded.checks.map((check) => check.id)).not.toContain('xx.grant');
    expect(loaded.notLoaded[0].reason).toBe('uses unsupported script:explode');
  });

  it('keeps the documentation of the manual route of every level', () => {
    const entries = levelsOf({
      '1': { manual: { docs: ['guide-one'] } },
      '2': { manual: { docs: ['guide-two'] } },
    });
    const check = mine(runtime(layerOf([checkOf({ mitigation: entries })])));
    expect(check.documentation?.map((item) => item.reference).sort()).toEqual([
      'guide-one',
      'guide-two',
    ]);
  });
});

describe('a check that lists one level', () => {
  const oneLevel = (over: Record<string, unknown> = {}) => [
    { ...levelsOf()[0], ...over },
  ];

  it('has no problem, and is loaded with its one entry at level 1', () => {
    const check = checkOf({ mitigation: oneLevel() as never });
    expect(problemsOf(check)).toEqual([]);
    const loaded = author(layerOf([check]));
    expect(loaded.problems).toEqual([]);
    expect(securityMitigationEntriesOf(mine(loaded))).toHaveLength(1);
    expect(securityMitigationEntriesOf(mine(loaded))[0].level).toBe(1);
  });

  it('keeps the messages that the problems of a check with one level always had', () => {
    expect(
      problemsOf(
        checkOf({ mitigation: oneLevel({ strategy: 'maybe' }) as never })
      )
    ).toEqual(['xx.grant: mitigation.strategy must be one of assisted,manual']);
  });

  it('keeps the message of a condition of a type that the library does not know', () => {
    const mitigation = oneLevel({
      preconditions: [{ kind: 'nope', message: 'A person looks at it.' }],
    });
    expect(problemsOf(checkOf({ mitigation: mitigation as never }))).toEqual([
      'xx.grant: unknown precondition kind nope',
    ]);
  });
});

describe('a check whose mitigation is not what a list must be', () => {
  const lists: [string, () => unknown][] = [
    ['a text', () => CALLER_SECRET],
    ['a list with a hole', () => new Array(2)],
    [
      'a list with an entry that is a getter',
      () =>
        Object.defineProperty([levelsOf()[0]], 0, {
          get: () => levelsOf()[0],
          enumerable: true,
        }),
    ],
    [
      'a list with an own member',
      () => Object.assign([levelsOf()[0]], { extra: 1 }),
    ],
    ['a revoked Proxy as the list', () => revoked([levelsOf()[0]])],
    [
      'a revoked Proxy as the single object',
      () => revoked({ strategy: 'manual' }),
    ],
    ['an entry that is a text', () => [CALLER_SECRET]],
    ['an entry that is a revoked Proxy', () => [revoked(levelsOf()[0])]],
  ];

  it.each(lists)(
    'is refused with one fixed sentence, and nothing else is said of it, for %s',
    (_label, make) => {
      const problems = problemsOf(checkOf({ mitigation: make() as never }));
      expect(problems).toEqual([`xx.grant: ${SECURITY_MITIGATION_NOT_A_LIST}`]);
      expect(problems.join('')).not.toContain(CALLER_SECRET);
    }
  );

  it('is refused before one of ten thousand entries is looked at', () => {
    const list: unknown[] = new Array(10_000);
    let looked = 0;
    for (const index of [0, 1, 9_999])
      Object.defineProperty(list, index, {
        get: () => {
          looked++;
          return levelsOf()[0];
        },
        enumerable: true,
      });
    expect(problemsOf(checkOf({ mitigation: list as never }))).toEqual([
      `xx.grant: ${SECURITY_MITIGATION_NOT_A_LIST}`,
    ]);
    expect(looked).toBe(0);
  });

  it('is not loaded when it is run, and says why with the same sentence', () => {
    const loaded = runtime(layerOf([checkOf({ mitigation: 'text' as never })]));
    expect(loaded.checks.map((check) => check.id)).not.toContain('xx.grant');
    expect(loaded.notLoaded).toEqual([
      expect.objectContaining({
        id: 'xx.grant',
        reason: `invalid definition: xx.grant: ${SECURITY_MITIGATION_NOT_A_LIST}`,
      }),
    ]);
  });

  it('is no problem of the layer when the mitigation is missing: it says what it always said', () => {
    const value = checkOf() as unknown as Record<string, unknown>;
    delete value.mitigation;
    expect(problemsOf(value as unknown as SecurityCheck)).toEqual([
      'xx.grant: mitigation is required: every finding gets a plan',
    ]);
  });

  it('is not taken from a prototype: a check without a mitigation of its own has none', () => {
    const polluted = Object.prototype as unknown as Record<string, unknown>;
    polluted.mitigation = levelsOf();
    try {
      const value = checkOf() as unknown as Record<string, unknown>;
      delete value.mitigation;
      expect(problemsOf(value as unknown as SecurityCheck)).toEqual([
        'xx.grant: mitigation is required: every finding gets a plan',
      ]);
    } finally {
      delete polluted.mitigation;
    }
  });
});

describe('the rules of the levels of a check', () => {
  const problemsFor = (mitigation: unknown) =>
    problemsOf(checkOf({ mitigation: mitigation as never }));

  describe('the level of an entry', () => {
    it.each([
      ['missing', undefined],
      ['text', '2'],
      ['1.5', 1.5],
      ['NaN', Number.NaN],
      ['negative zero', -0],
      ['zero', 0],
      ['six', 6],
      ['__proto__', '__proto__'],
      ['infinite', Infinity],
      ['a big integer', 2n],
    ])('is refused when it is %s', (_label, level) => {
      const entries = levelsOf();
      (entries[1] as unknown as Record<string, unknown>).level = level;
      const problems = problemsFor(entries);
      expect(problems).toEqual([
        'xx.grant: mitigation[1].level must be a whole number from 1 to 5',
      ]);
    });

    it('is refused when it is a getter, or throws when it is read', () => {
      for (const get of [
        () => 2,
        (): never => {
          throw new Error(CALLER_SECRET);
        },
      ]) {
        const entries = levelsOf();
        Object.defineProperty(entries[1], 'level', { get, enumerable: true });
        const problems = problemsFor(entries);
        expect(problems).toEqual([
          'xx.grant: mitigation[1].level must be a whole number from 1 to 5',
        ]);
      }
    });

    it('is not taken from a prototype', () => {
      const polluted = Object.prototype as unknown as Record<string, unknown>;
      polluted.level = 2;
      try {
        const entries = levelsOf();
        delete (entries[1] as unknown as Record<string, unknown>).level;
        expect(problemsFor(entries)).toEqual([
          'xx.grant: mitigation[1].level must be a whole number from 1 to 5',
        ]);
      } finally {
        delete polluted.level;
      }
    });

    it('is refused when two entries have the same level, or the levels fall', () => {
      const same = levelsOf();
      same[2].level = 2;
      expect(problemsFor(same)).toEqual([
        'xx.grant: mitigation[2].level must be higher than the level of the entry before it',
      ]);
      const falling = levelsOf();
      falling[0].level = 3;
      falling[1].level = 2;
      falling[2].level = 1;
      expect(problemsFor(falling)).toHaveLength(2);
    });

    it('is free to skip a number', () => {
      const entries = levelsOf();
      entries[1].level = 4;
      entries[2].level = 5;
      expect(problemsFor(entries)).toEqual([]);
    });
  });

  describe('the hard stop', () => {
    it('is allowed on any one level, the first one included', () => {
      const first = levelsOf();
      delete first[2].hardStop;
      first[0].hardStop = true;
      expect(problemsFor(first)).toEqual([]);
    });

    it.each([
      ['text', 'true'],
      ['a number', 1],
      ['null', null],
      ['an object', {}],
    ])('is refused when it is %s', (_label, hardStop) => {
      const entries = levelsOf();
      (entries[2] as unknown as Record<string, unknown>).hardStop = hardStop;
      expect(problemsFor(entries)).toEqual([
        'xx.grant: mitigation[2].hardStop must be true or false',
      ]);
    });

    it('is refused when it is a getter, and when it throws', () => {
      for (const get of [
        () => true,
        (): never => {
          throw new Error(CALLER_SECRET);
        },
      ]) {
        const entries = levelsOf();
        delete entries[2].hardStop;
        Object.defineProperty(entries[2], 'hardStop', {
          get,
          enumerable: true,
        });
        expect(problemsFor(entries)).toEqual([
          'xx.grant: mitigation[2].hardStop must be true or false',
        ]);
      }
    });

    it('is refused on two levels', () => {
      const entries = levelsOf();
      entries[0].hardStop = true;
      expect(problemsFor(entries)).toEqual([
        'xx.grant: only one mitigation entry may be the hard stop',
      ]);
    });

    it('is not taken from a prototype', () => {
      const polluted = Object.prototype as unknown as Record<string, unknown>;
      polluted.hardStop = 'yes';
      try {
        expect(problemsFor(levelsOf())).toEqual([]);
      } finally {
        delete polluted.hardStop;
      }
    });
  });

  describe('the writes of the levels', () => {
    it('are refused when two levels make the same write', () => {
      const entries = levelsOf({
        '3': { script: [{ op: 'set', path: GRANTS, to: ['safe'] }] as never },
      });
      expect(problemsFor(entries)).toEqual([
        'xx.grant: mitigation[1] and mitigation[2] make the same write',
      ]);
    });
  });

  describe('the summaries of the levels', () => {
    it('are refused when two levels have the same one', () => {
      const entries = levelsOf({
        '2': { summary: 'Remove the grants that are not allowed.' },
      });
      expect(problemsFor(entries)).toEqual([
        'xx.grant: mitigation[0] and mitigation[1] have the same summary',
      ]);
    });

    it('are asked of every level', () => {
      const entries = levelsOf();
      (entries[1] as unknown as Record<string, unknown>).summary = '';
      expect(problemsFor(entries)).toEqual([
        'xx.grant: mitigation[1].summary is required',
      ]);
    });
  });

  describe('the parameters of the levels', () => {
    const days = { type: 'number', default: 5, min: 1, max: 9 };
    const script = (path: string): SecurityScriptStep[] => [
      { op: 'set', path: GRANTS, to: [`\${param.days}-${path}`] },
    ];

    it('are allowed when a name is declared the same by two levels, and used by both', () => {
      const entries = levelsOf({
        '1': { params: { days }, script: script('1') },
        '2': { params: { days: { ...days } }, script: script('2') },
      });
      expect(problemsFor(entries)).toEqual([]);
    });

    it('are refused when two levels declare one name in two ways', () => {
      const entries = levelsOf({
        '1': { params: { days }, script: script('1') },
        '2': { params: { days: { ...days, max: 99 } }, script: script('2') },
      });
      expect(problemsFor(entries)).toEqual([
        'xx.grant: a parameter is declared differently by mitigation[0] and mitigation[1]',
      ]);
    });

    it('are those of the level whose script uses them: another level may not use them', () => {
      const entries = levelsOf({
        '1': { params: { days }, script: script('1') },
        '2': { script: script('2') },
      });
      expect(problemsFor(entries)).toEqual([
        'xx.grant: mitigation[1]: script set.to: script refers to undeclared parameter days',
      ]);
    });

    it('are checked for every level', () => {
      const entries = levelsOf({
        '2': { params: { days: { type: 'date' } } as never },
      });
      expect(problemsFor(entries)).toEqual([
        'xx.grant: mitigation[1]: parameter days: type must be number, string, or boolean',
      ]);
    });
  });

  describe('the other members of a level, which a check always had to get right', () => {
    it('are named by the place of the level in a list of several', () => {
      const entries = levelsOf({
        '2': { strategy: 'maybe' as never, manual: {} as never },
      });
      entries[2].reversible = 'yes' as never;
      expect(problemsFor(entries)).toEqual([
        'xx.grant: mitigation[1].strategy must be one of assisted,manual',
        'xx.grant: mitigation[1].manual needs a console path, REST call, or docs',
        'xx.grant: mitigation[2].reversible must be true or false',
      ]);
    });

    it('say where a script is wrong, in a list of several', () => {
      const entries = levelsOf({
        '2': {
          script: [{ op: 'set', path: 'not.on.the.list', to: 1 }] as never,
        },
      });
      expect(problemsFor(entries)).toEqual([
        'xx.grant: mitigation[1]: script set.path: path is not registered as safe for oauth2-clients: not.on.the.list',
      ]);
    });

    it('ask a script of every level that is not done by hand', () => {
      const entries = levelsOf({ '2': { script: [] } });
      expect(problemsFor(entries)).toEqual([
        'xx.grant: mitigation[1]: assisted mitigations need a script',
      ]);
    });

    it('ask a customer layer for the declaration of every level that is not manual', () => {
      const entries = levelsOf({ '2': { strategy: 'manual', script: [] } });
      expect(
        problemsOf(checkOf({ mitigation: entries }), {
          custom: { allowMitigations: false },
        })
      ).toEqual(
        [0, 2].map(
          (index) =>
            `xx.grant: mitigation[${index}]: custom mitigations that are not manual require allowMitigations on the layer`
        )
      );
    });

    it.each([
      ['guarded', 'the strategy "guarded" is now "assisted"'],
      [
        'automatic',
        'the strategy "automatic" was removed, the strategies are "assisted" and "manual"',
      ],
    ])('name the strategy to write for %s', (former, sentence) => {
      const entries = levelsOf({ '2': { strategy: former as never } });
      expect(problemsFor(entries)).toEqual([
        `xx.grant: mitigation[1].strategy: ${sentence}`,
      ]);
      // at run time the check is not loaded, whatever the layer and the run allow
      const loaded = loadSecurityCatalogue({
        layers: [layerOf([checkOf({ mitigation: entries })])],
        policy,
        versions,
        allowCustomMitigations: true,
      });
      expect(mine(loaded)).toBeUndefined();
      expect(loaded.notLoaded).toEqual([
        expect.objectContaining({
          id: 'xx.grant',
          scope: 'check',
          reason: `invalid definition: xx.grant: mitigation[1].strategy: ${sentence}`,
        }),
      ]);
    });

    it('ask the requirements of every level to be a version', () => {
      const entries = levelsOf({
        '2': { requires: { lib: 'not-a-version' } },
      });
      expect(problemsFor(entries)).toEqual([
        'xx.grant: mitigation[1].requires.lib is not a valid semantic version: not-a-version',
      ]);
    });

    it('ask the requirements of every level not to be lower than the check', () => {
      const entries = levelsOf({ '2': { requires: { lib: '5.0.0-60' } } });
      expect(problemsFor(entries)).toEqual([
        "xx.grant: mitigation[1].requires.lib is lower than the check's own",
      ]);
    });

    it('ask the library version that the script of a level needs, in a list of several', () => {
      const entries = levelsOf();
      const problems = problemsFor(entries).length;
      expect(problems).toBe(0);
      const low = problemsOf(
        checkOf({ mitigation: entries, requires: { lib: '5.0.0-60' } })
      );
      expect(low).toContain(
        `xx.grant: mitigation[0] script needs frodo-lib ${BASELINE}`
      );
      expect(low).toContain(
        `xx.grant: mitigation[2] script needs frodo-lib ${BASELINE}`
      );
      const one = problemsOf(
        checkOf({ mitigation: [entries[0]], requires: { lib: '5.0.0-60' } })
      );
      expect(one).toContain(
        `xx.grant: mitigation script needs frodo-lib ${BASELINE}`
      );
    });

    it('ask of a level the version that its own script needs, and not what the script of another level needs', () => {
      // every capability of today needs the same version, so one is made to need more
      const capabilities = SECURITY_CAPABILITIES as unknown as Record<
        string,
        Record<string, string>
      >;
      const was = capabilities.script.foreach;
      capabilities.script.foreach = '5.0.0-99';
      try {
        const entries = levelsOf({
          '2': {
            script: [
              {
                op: 'foreach',
                in: GRANTS,
                as: 'grant',
                do: [{ op: 'set', path: GRANTS, to: ['safe'] }],
              },
            ] as never,
          },
        });
        const needs = (list: SecurityMitigationEntry[]) =>
          problemsOf(checkOf({ mitigation: list })).filter((problem) =>
            problem.includes('script needs')
          );
        // only the second level uses the capability: only the second level is asked for more
        expect(needs(entries)).toEqual([
          'xx.grant: mitigation[1] script needs frodo-lib 5.0.0-99',
        ]);
        // and it is no problem when that level says so itself
        entries[1].requires = { lib: '5.0.0-99' };
        expect(needs(entries)).toEqual([]);
      } finally {
        capabilities.script.foreach = was;
      }
    });
  });
});

describe('the requirements of each level when a catalogue is loaded', () => {
  it('make the level that needs more a manual one, and leave the others as they are', () => {
    const entries = levelsOf({
      '2': { requires: { lib: BASELINE, cli: '9.0.0' } },
    });
    const loaded = runtime(
      layerOf([checkOf({ mitigation: entries })]),
      '5.0.0'
    );
    const check = mine(loaded);
    const [one, two, three] = securityMitigationEntriesOf(check);
    expect(one).toEqual(entries[0]);
    expect(three).toEqual(entries[2]);
    expect(two).toMatchObject({
      level: 2,
      strategy: 'manual',
      script: [],
      degraded: { was: 'assisted', need: 'frodo-cli >= 9.0.0' },
    });
    expect(loaded.notLoaded).toEqual([
      expect.objectContaining({
        id: 'xx.grant',
        scope: 'mitigation',
        reason:
          'level 2: the mitigation needs frodo-cli >= 9.0.0; findings retain a manual plan',
        need: 'frodo-cli >= 9.0.0',
      }),
    ]);
  });

  it('leave the check as it is when every level meets its own', () => {
    const entries = levelsOf();
    const loaded = runtime(
      layerOf([checkOf({ mitigation: entries })]),
      '5.0.0'
    );
    expect(loaded.notLoaded).toEqual([]);
    expect(mine(loaded).mitigation).toEqual(entries);
  });

  it('say nothing of a level for a list of one, as before there were levels', () => {
    const entries = [
      levelsOf({ '1': { requires: { lib: BASELINE, cli: '9.0.0' } } })[0],
    ];
    const loaded = runtime(
      layerOf([checkOf({ mitigation: entries })]),
      '5.0.0'
    );
    expect(loaded.notLoaded[0].reason).toBe(
      'the mitigation needs frodo-cli >= 9.0.0; findings retain a manual plan'
    );
  });

  it.each([
    ['neither the layer nor the run', false, false],
    ['the layer alone', true, false],
    ['the run alone', false, true],
  ])(
    'make every level of a customer layer that is not manual a manual one when %s allows it',
    (_name, layerAllows, runAllows) => {
      const entries = levelsOf({ '2': { strategy: 'manual', script: [] } });
      const loaded = loadSecurityCatalogue({
        layers: [
          layerOf([checkOf({ mitigation: entries })], {
            allowMitigations: layerAllows,
          }),
        ],
        policy,
        versions,
        allowCustomMitigations: runAllows,
      });
      expect(loaded.problems).toEqual([]);
      expect(loaded.notLoaded).toEqual(
        [1, 3].map((level) =>
          expect.objectContaining({
            scope: 'mitigation',
            reason: `level ${level}: custom mitigation is disabled: it needs allowMitigations on the layer and allowCustomMitigations on the run; findings retain a manual plan`,
          })
        )
      );
      const [one, two, three] = securityMitigationEntriesOf(mine(loaded));
      for (const level of [one, three])
        expect(level).toMatchObject({
          strategy: 'manual',
          script: [],
          degraded: { was: 'assisted', customMitigationDisabled: true },
        });
      // a level that is manual already is as the check holds it
      expect(two).toEqual(entries[1]);
    }
  );

  it('keep every level of a customer layer when the layer and the run both allow them', () => {
    const entries = levelsOf();
    const allowed = loadSecurityCatalogue({
      layers: [layerOf([checkOf({ mitigation: entries })])],
      policy,
      versions,
      allowCustomMitigations: true,
    });
    expect(allowed.notLoaded).toEqual([]);
    expect(mine(allowed).mitigation).toEqual(entries);
  });

  it('do not change a level that is done by hand already', () => {
    const entries = levelsOf({
      '2': {
        strategy: 'manual',
        script: [],
        requires: { lib: BASELINE, cli: '9.0.0' },
      },
    });
    const loaded = runtime(
      layerOf([checkOf({ mitigation: entries })]),
      '5.0.0'
    );
    expect(loaded.notLoaded).toEqual([]);
    expect(securityMitigationEntriesOf(mine(loaded))[1]).toEqual(entries[1]);
  });
});

describe('the validation of a catalogue, level by level', () => {
  const validate = (check: SecurityCheck) =>
    validateChecks({ state, versions, layers: [layerOf([check])] });

  it('simulates every level that has a script, on the fixtures that the level applies to', async () => {
    const result = await validate(checkOf());
    expect(result.problems).toEqual([]);
    expect(
      result.testResults.filter((row) => row.check === 'xx.grant')
    ).toEqual([
      expect.objectContaining({ name: 'a client with both grants', ok: true }),
      expect.objectContaining({
        name: 'a client with the grant that only the second level fixes',
        ok: true,
      }),
    ]);
    expect(result.ok).toBe(true);
  });

  it('says which level leaves the finding, and is not fooled by a first level that is fine', async () => {
    const entries = levelsOf({
      '2': { script: [{ op: 'set', path: GRANTS, to: ['bad'] }] as never },
    });
    const result = await validate(checkOf({ mitigation: entries }));
    expect(result.ok).toBe(false);
    const rows = result.testResults.filter((row) => !row.ok);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows)
      expect(row.detail).toBe(
        'Level 2: Mitigation left 1 findings; assertions passed'
      );
  });

  it('simulates the hard stop, and a level that is last', async () => {
    const entries = levelsOf({
      '3': { script: [{ op: 'set', path: GRANTS, to: ['worse'] }] as never },
    });
    const result = await validate(checkOf({ mitigation: entries }));
    expect(result.ok).toBe(false);
    expect(result.testResults.find((row) => !row.ok)?.detail).toBe(
      'Level 3: Mitigation left 1 findings; assertions passed'
    );
  });

  it('does not simulate a level that is done by hand', async () => {
    const entries = levelsOf({
      '2': { strategy: 'manual', script: [] },
    });
    const result = await validate(checkOf({ mitigation: entries }));
    expect(result.ok).toBe(true);
  });

  describe('a level with a script that no fixture applies to', () => {
    /** A script that would leave the finding, if it applied: the data of the fixtures never holds the grant that its `when` asks for. */
    const never = (to: string[]): SecurityScriptStep[] =>
      [
        {
          op: 'set',
          path: GRANTS,
          to,
          when: { path: GRANTS, op: 'containsAny', value: ['never'] },
        },
      ] as SecurityScriptStep[];
    const sentence = (level: number) =>
      `xx.grant: level ${level} has a script that no test of the check applies to, so it was not simulated`;

    it('is a problem of the check, and the check is not ok, though every fixture is', async () => {
      const entries = levelsOf({ '2': { script: never(['bad']) } });
      const result = await validate(checkOf({ mitigation: entries }));
      expect(result.problems).toEqual([sentence(2)]);
      expect(
        result.testResults
          .filter((row) => row.check === 'xx.grant')
          .every((row) => row.ok)
      ).toBe(true);
      expect(result.ok).toBe(false);
    });

    it('is a problem for the hard stop too: the hard stop does not pass unsimulated', async () => {
      const entries = levelsOf({ '3': { script: never(['bad']) } });
      const result = await validate(checkOf({ mitigation: entries }));
      expect(result.problems).toEqual([sentence(3)]);
      expect(result.ok).toBe(false);
    });

    it('is a problem for each such level, in the order of the levels', async () => {
      const entries = levelsOf({
        '2': { script: never(['bad']) },
        '3': { script: never(['worse']) },
      });
      // one fixture only: on the other one of the check the first level applies to nothing, and that is a failure of its own
      const own = checkOf({ mitigation: entries });
      own.tests = [(own.tests as NonNullable<SecurityCheck['tests']>)[0]];
      const result = await validate(own);
      expect(result.problems).toEqual([sentence(2), sentence(3)]);
    });

    it('is left to the failed fixture when a fixture failed: the check is not said to have more problems than it has', async () => {
      const entries = levelsOf({ '2': { script: never(['bad']) } });
      const own = checkOf({ mitigation: entries });
      own.tests = [
        ...(own.tests ?? []),
        {
          name: 'a client that has no finding',
          data: [client('c9', ['safe'])],
          expect: 'finding',
        },
      ];
      const result = await validate(own);
      expect(result.ok).toBe(false);
      expect(result.problems).toEqual([]);
      expect(result.testResults.find((row) => !row.ok)?.detail).toBe(
        'Expected a finding, got none'
      );
    });
  });

  it('keeps the message of a check of one level as it was', async () => {
    const entries = [
      levelsOf({
        '1': { script: [{ op: 'set', path: GRANTS, to: ['bad'] }] as never },
      })[0],
    ];
    const result = await validate(checkOf({ mitigation: entries }));
    expect(result.testResults.find((row) => !row.ok)?.detail).toBe(
      'Mitigation left 1 findings; assertions passed'
    );
  });

  it('reports every problem of the levels of a layer, and runs no fixture of a check that is not valid', async () => {
    const entries = levelsOf();
    entries[0].level = 5;
    const result = await validate(checkOf({ mitigation: entries }));
    expect(result.problems.join('\n')).toContain(
      'mitigation[1].level must be higher than the level of the entry before it'
    );
    expect(result.ok).toBe(false);
  });

  it('is a call that is not affected by a polluted prototype', async () => {
    const polluted = Object.prototype as unknown as Record<string, unknown>;
    polluted.hardStop = true;
    polluted.level = 1;
    try {
      const result = await validate(checkOf());
      expect(result.problems).toEqual([]);
      expect(result.ok).toBe(true);
    } finally {
      delete polluted.hardStop;
      delete polluted.level;
    }
  });
});
