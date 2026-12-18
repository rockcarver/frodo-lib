/**
 * The forms of the `mitigation` of a finding that are not a list of one to five
 * plans, each with its own level, for the tests of everything that reads the
 * plans of a finding: each is refused with one fixed sentence that holds nothing
 * of what the caller gave. The same table is run through every reader, so that a
 * reader that does not go through the validating function shows.
 */
import { CALLER_SECRET, revoked } from './HostileOptions';

/** The sentence that a finding without a list of plans is refused with. */
export const MITIGATION_SENTENCE =
  'The mitigation of a finding must be a list of one to five plans, each with its own level, in the order of the levels';

/** A plan, as the engine makes it, with the members that a test changes. */
export const planAt = (level: unknown, over: Record<string, unknown> = {}) => ({
  level,
  strategy: 'manual',
  summary: 'Do it by hand.',
  params: {},
  steps: [],
  reversible: false,
  ...over,
});

/** A finding that holds nothing but an id and a mitigation. */
export const findingOf = (mitigation: unknown) => ({
  id: 'SEC-XXX-00000001',
  mitigation,
});

const sparse = [planAt(1), planAt(2)];
delete sparse[0];
const holey: unknown[] = new Array(2);
holey[1] = planAt(1);
const withGetter = [planAt(1)];
Object.defineProperty(withGetter, 0, {
  get: () => planAt(1),
  enumerable: true,
});
const throwingPlan = planAt(1);
Object.defineProperty(throwingPlan, 'level', {
  get: () => {
    throw new Error(CALLER_SECRET);
  },
  enumerable: true,
});
const levelGetter = planAt(1);
Object.defineProperty(levelGetter, 'level', {
  get: () => 1,
  enumerable: true,
});
const hardStopGetter = planAt(1);
Object.defineProperty(hardStopGetter, 'hardStop', {
  get: () => true,
  enumerable: true,
});

/** What a finding holds as its `mitigation` that is refused, by a label that says what it is. */
export const refusedMitigations: [string, unknown][] = [
  ['the single plan of an earlier report', planAt(1)],
  ['an object with the members of a list', { 0: planAt(1), length: 1 }],
  ['a text as the mitigation', CALLER_SECRET],
  ['null as the mitigation', null],
  ['no plan', []],
  ['six plans', [1, 2, 3, 4, 5, 6].map((level) => planAt(level))],
  ['a list with a missing first entry', sparse],
  ['a list with a hole', holey],
  ['a list whose entry is a getter', withGetter],
  ['a revoked Proxy as the list', revoked([planAt(1)])],
  ['a Proxy of a list', new Proxy([planAt(1)], {})],
  ['an entry that is a text', [CALLER_SECRET]],
  ['an entry that is null', [null]],
  ['an entry that is a list', [[planAt(1)]]],
  ['an entry that is a revoked Proxy', [revoked(planAt(1))]],
  ['an entry that is a Proxy', [new Proxy(planAt(1), {})]],
  ['an entry with no level', [planAt(undefined)]],
  ['a level that is a text', [planAt('1')]],
  ['a level that is not a whole number', [planAt(1.5)]],
  ['a level that is NaN', [planAt(Number.NaN)]],
  ['a level that is infinite', [planAt(Infinity)]],
  ['a level that is negative zero', [planAt(-0)]],
  ['a level that is zero', [planAt(0)]],
  ['a level that is negative', [planAt(-1)]],
  ['a level that is above five', [planAt(6)]],
  ['a level that is a bigint', [planAt(1n)]],
  ['a level that is a Number object', [planAt(Object(1))]],
  ['a level that is a getter', [levelGetter]],
  ['a level that throws when it is read', [throwingPlan]],
  ['the same level twice', [planAt(1), planAt(1)]],
  ['levels that fall', [planAt(2), planAt(1)]],
  ['a first level that is above a later one', [planAt(3), planAt(2)]],
  ['a hard stop that is a text', [planAt(1, { hardStop: 'true' })]],
  ['a hard stop that is a number', [planAt(1, { hardStop: 1 })]],
  ['a hard stop that is null', [planAt(1, { hardStop: null })]],
  [
    'a hard stop that is undefined, as a member',
    [planAt(1, { hardStop: undefined })],
  ],
  ['a hard stop that is a getter', [hardStopGetter]],
  [
    'two hard stops',
    [planAt(1, { hardStop: true }), planAt(2, { hardStop: true })],
  ],
];

/** What a reader of a whole finding is refused: the forms of the finding itself, and then every form of its `mitigation` in a finding that holds nothing else. */
export const refusedFindings: [string, unknown][] = (() => {
  const throwingList = { mitigation: [planAt(1)] };
  Object.defineProperty(throwingList, 'mitigation', {
    get: () => {
      throw new Error(CALLER_SECRET);
    },
    enumerable: true,
  });
  // a live Proxy that invents a member that the finding behind it does not have
  const inventing = new Proxy(
    {},
    {
      getOwnPropertyDescriptor: (_target, key) =>
        key === 'mitigation'
          ? {
              value: [planAt(1)],
              configurable: true,
              enumerable: true,
              writable: true,
            }
          : undefined,
      get: (_target, key) => (key === 'mitigation' ? [planAt(1)] : undefined),
    }
  );
  return [
    ['a finding that is not an object', 'a text'],
    ['null as the finding', null],
    ['a finding with no mitigation', {}],
    ['a revoked Proxy as the finding', revoked(findingOf([planAt(1)]))],
    ['a Proxy of a finding', new Proxy(findingOf([planAt(1)]), {})],
    ['a Proxy that invents the mitigation of a finding', inventing],
    ['a getter for the mitigation that throws', throwingList],
    ...refusedMitigations.map(([label, mitigation]): [string, unknown] => [
      label,
      findingOf(mitigation),
    ]),
  ];
})();
