/**
 * Inputs that a caller controls beyond their data, for the tests of the calls that write (`apply` and `revert` of the
 * security mitigations): an object that does something when it is read, a member that only a prototype holds, a list with
 * a hole, a list that is not a list. Each is refused, with a fixed sentence that holds nothing of what the caller gave, and
 * no request and no write follows it. A table of the forms of a list, of an object, and of every member of an object, each
 * in every form that is not a plain value of the object itself, and a table of the values of the wrong type.
 *
 * A case is `[label, make, inherited?]`: `make` builds the input, and `inherited` makes the members that `Object.prototype`
 * must hold while the call runs (a member that the object lacks and the prototype has: what a polluted prototype does).
 */

/** A text that no message, result or error may hold: it is what the hostile inputs say when they are read. */
export const CALLER_SECRET = 'zz-caller-secret-4711';

/** A function that makes whatever reads it throw. */
const throwing = (): never => {
  throw new Error(CALLER_SECRET);
};

/** A `Proxy` that was revoked: every operation on it throws, `Array.isArray` included. */
export const revoked = <T extends object>(target: T): T => {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
};

/** What a member holds: the values of the wrong types that are not wrong for it are left out of its forms. */
export type MemberType = 'text' | 'boolean' | 'function' | 'json' | 'other';
const VALID_FOR: Record<MemberType, readonly string[]> = {
  text: ['a text'],
  boolean: ['true'],
  function: ['a function'],
  json: ['null', 'a number', 'a text', 'true', 'a list', 'an object'],
  other: [],
};

/** An input of a call, how it is made, and what `Object.prototype` holds while the call runs. */
export type HostileCase = readonly [
  label: string,
  make: () => unknown,
  inherited?: () => Record<string, unknown>,
];

/** The traps that every way of reading an object uses. */
const TRAPS = ['get', 'ownKeys', 'getOwnPropertyDescriptor'] as const;

/** Proxies of a target that are not data: one that was revoked, one that has no trap, one for each trap that throws. */
const proxies = (what: string, target: () => object): HostileCase[] => [
  [`a revoked Proxy as ${what}`, () => revoked(target())],
  [`a Proxy with no traps as ${what}`, () => new Proxy(target(), {})],
  ...TRAPS.map((trap): HostileCase => [
    `a Proxy as ${what} whose ${trap} trap throws`,
    () => new Proxy(target(), { [trap]: throwing }),
  ]),
];

/** Values that are not the type that a slot takes, with a word for each. */
export const WRONG_TYPES: readonly (readonly [string, unknown])[] = [
  ['null', null],
  ['a number', 5],
  ['NaN', Number.NaN],
  ['a text', CALLER_SECRET],
  ['true', true],
  ['a list', [CALLER_SECRET]],
  ['an object', { [CALLER_SECRET]: CALLER_SECRET }],
  ['a function', () => CALLER_SECRET],
  ['a symbol', Symbol(CALLER_SECRET)],
  ['a bigint', 5n],
  ['a Date', new Date(0)],
  ['a Map', new Map([[CALLER_SECRET, CALLER_SECRET]])],
  [
    'an object that holds itself',
    (() => {
      const self: Record<string, unknown> = {};
      self.self = self;
      return self;
    })(),
  ],
];

/**
 * The forms of a list that are not a list of the objects that it should hold: a Proxy, a list with a hole or with an entry
 * that is a getter or that is not enumerable, something that looks like a list or is not one, and an entry that is not an
 * object. `element` makes a good entry.
 */
export function hostileLists(element: () => unknown): HostileCase[] {
  const entry = (value: unknown): unknown[] => [value];
  const withGetter = (get: () => unknown): unknown[] =>
    Object.defineProperty([], 0, { get, enumerable: true });
  const withHole = (): unknown[] => {
    const list = [element(), element()];
    delete list[0];
    return list;
  };
  return [
    ...proxies('the list', () => [element()]),
    ['a list with a hole at the start', withHole],
    ['a list with no entry: new Array(1)', () => new Array(1)],
    [
      'a list that is long and has no entry at all',
      () => new Array(2 ** 32 - 1),
    ],
    ['a list whose first entry is a getter', () => withGetter(element)],
    [
      'a list whose first entry is a getter that throws',
      () => withGetter(throwing),
    ],
    [
      'a list whose first entry is not enumerable',
      () =>
        Object.defineProperty([], 0, { value: element(), enumerable: false }),
    ],
    [
      'an object that looks like a list: length 1',
      () => ({ 0: element(), length: 1 }),
    ],
    [
      'an object that looks like a list: length NaN',
      () => ({ 0: element(), length: Number.NaN }),
    ],
    [
      'an object that looks like a list: length Infinity',
      () => ({ 0: element(), length: Number.POSITIVE_INFINITY }),
    ],
    ['a typed array', () => new Uint8Array(1)],
    ['a Set of the entry', () => new Set([element()])],
    [
      'a list that holds itself',
      () => {
        const list: unknown[] = [];
        list.push(list);
        return list;
      },
    ],
    ...WRONG_TYPES.map(([label, value]): HostileCase => [
      `${label} as the list`,
      () => value,
    ]),
    ...WRONG_TYPES.map(([label, value]): HostileCase => [
      `${label} as the only entry of the list`,
      () => entry(value),
    ]),
  ];
}

/** An instance of a class whose members are getters of the class, never members of the instance. */
const classWithGetters = (members: Record<string, unknown>): object => {
  class Holder {}
  for (const [name, value] of Object.entries(members))
    Object.defineProperty(Holder.prototype, name, { get: () => value });
  return new Holder();
};

/**
 * The forms of an object that is not the object that it should be, whatever its members are: a Proxy, an object that
 * inherits every member, an instance of a class that has them as getters, and every wrong type. `good` makes a good
 * object.
 */
export function hostileObjects(
  good: () => Record<string, unknown>
): HostileCase[] {
  return [
    ...proxies('the object', good),
    [
      'an object that only inherits its members',
      () => Object.create(good()) as object,
    ],
    [
      'an instance of a class that has the members as getters',
      () => classWithGetters(good()),
    ],
    ...WRONG_TYPES.map(([label, value]): HostileCase => [
      `${label} as the object`,
      () => value,
    ]),
  ];
}

/**
 * The forms of one member of an object that is not a plain value that the object has itself: a getter that gives the good
 * value, a getter that throws, a member that is not enumerable, a member that only the prototype of the object holds, a
 * member that `Object.prototype` holds while the object lacks it, a member of a class, and the member made every wrong
 * type. `good` makes the good object, `member` is the name.
 */
export function hostileMember(
  good: () => Record<string, unknown>,
  member: string,
  type: MemberType = 'other'
): HostileCase[] {
  const value = (): unknown => good()[member];
  const lacking = (): Record<string, unknown> => {
    const object = good();
    delete object[member];
    return object;
  };
  return [
    [
      `${member} as a getter that gives the good value`,
      () =>
        Object.defineProperty(lacking(), member, {
          get: value,
          enumerable: true,
        }),
    ],
    [
      `${member} as a getter that throws`,
      () =>
        Object.defineProperty(lacking(), member, {
          get: throwing,
          enumerable: true,
        }),
    ],
    [
      `${member} that is the good value and not enumerable`,
      () =>
        Object.defineProperty(lacking(), member, {
          value: value(),
          enumerable: false,
        }),
    ],
    [
      `${member} that only the prototype of the object holds`,
      () =>
        Object.assign(
          Object.create({ [member]: value() }) as object,
          lacking()
        ),
    ],
    [
      `${member} that a getter of the class of the object holds`,
      () => {
        class Holder {}
        Object.defineProperty(Holder.prototype, member, { get: value });
        return Object.assign(new Holder(), lacking());
      },
    ],
    [
      `${member} that Object.prototype holds and the object lacks`,
      lacking,
      () => ({ [member]: value() }),
    ],
    [`${member} that is missing`, lacking],
    ...WRONG_TYPES.filter(([label]) => !VALID_FOR[type].includes(label)).map(
      ([label, wrong]): HostileCase => [
        `${member} that is ${label}`,
        () => ({ ...good(), [member]: wrong }),
      ]
    ),
  ];
}

/** A step into a call: the name of a member, or the position in a list. */
export type PathStep = string | number;

/** Where an input sits in a call, and what it is: a list of entries, or an object with the members that are made hostile one at a time. */
export interface HostileSlot {
  path: readonly PathStep[];
  kind: 'list' | 'object';
  /** The members of an object, each of which is made hostile in every form, with what each holds when that is not `other`. */
  members?: readonly (string | readonly [name: string, type: MemberType])[];
}

const getAt = (root: unknown, path: readonly PathStep[]): unknown =>
  path.reduce<unknown>(
    (value, step) => (value as Record<PathStep, unknown>)[step],
    root
  );

const putAt = (
  root: unknown,
  path: readonly PathStep[],
  value: unknown
): void => {
  (getAt(root, path.slice(0, -1)) as Record<PathStep, unknown>)[
    path[path.length - 1]
  ] = value;
};

/** A whole call with one input made hostile, how it is made, and what `Object.prototype` must hold while it runs. */
export type HostileCall = HostileCase;

/**
 * Every call that is the good call with one input made hostile, in every form: each slot is a list of entries (the list
 * itself, in every form) or an object (the object itself, and each of its members, in every form). `goodCall` makes a
 * fresh good call every time it is asked, since a case changes it.
 */
export function hostileCalls(
  goodCall: () => unknown,
  slots: readonly HostileSlot[]
): HostileCall[] {
  return slots.flatMap((slot) => {
    const where = slot.path.join('.');
    const at = (): Record<string, unknown> =>
      getAt(goodCall(), slot.path) as Record<string, unknown>;
    const cases =
      slot.kind === 'list'
        ? hostileLists(() => getAt(goodCall(), [...slot.path, 0]))
        : [
            ...hostileObjects(at),
            ...(slot.members ?? []).flatMap((member) =>
              typeof member === 'string'
                ? hostileMember(at, member)
                : hostileMember(at, member[0], member[1])
            ),
          ];
    return cases.map(([form, make, inherited]): HostileCall => [
      `${where}: ${form}`,
      () => {
        const call = goodCall();
        putAt(call, slot.path, make());
        return call;
      },
      inherited,
    ]);
  });
}

/** What a call that fails shows: every text that it holds, so that a test can look for what the caller wrote. */
export function textsOfFailure(failure: unknown): string {
  const seen = new Set<unknown>();
  const texts: string[] = [];
  const walk = (value: unknown): void => {
    if (value === null || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    const error = value as {
      message?: unknown;
      stack?: unknown;
      originalErrors?: unknown;
      cause?: unknown;
    };
    texts.push(String(error.message), String(error.stack));
    for (const inner of Array.isArray(error.originalErrors)
      ? error.originalErrors
      : [])
      walk(inner);
    walk(error.cause);
  };
  walk(failure);
  return texts.join('\n');
}
