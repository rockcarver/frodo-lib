/**
 * Selections that a caller controls beyond their data, for the tests of the pull and the push that take `select` (an
 * `ObjectSelector`): an object that does something when it is read, one that holds a member only through its prototype, a list
 * with a hole. Each is refused, with a fixed sentence that holds nothing of what the caller gave, and no read of a tenant or a
 * file set follows it. A table of the members that a caller controls (`id`, `name` and `prefixes`), each in every form that is
 * not a plain value of the object itself, and a table of the selections that look odd and are taken.
 */

/** A text that no message, finding or error may hold: it is what the hostile selections say when they are read. */
export const CALLER_SECRET = 'zz-caller-secret-4711';

/** A selection, or what it holds, that makes the code that reads it throw. */
const throwing = (): never => {
  throw new Error(CALLER_SECRET);
};

/** A `Proxy` that was revoked: every operation on it throws, `Array.isArray` included. */
const revoked = (target: object): object => {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
};

/** A copy of a list with the entry at an index deleted, so that the list has a hole there. */
const withAHole = (list: string[], index: number): string[] => {
  const copy = [...list];
  delete copy[index];
  return copy;
};

/**
 * A list of prefixes (a `Proxy`, as only a `Proxy` can) whose own `length` is what a caller says, whatever the list holds.
 * A read that goes on past the first hole would run for as long as the length says (billions of reads), so a read of the
 * hundredth entry throws: a regression then fails the test and does not hang it.
 */
const listOfLength = (length: number): { prefixes: string[] } => ({
  prefixes: new Proxy(['a'], {
    getOwnPropertyDescriptor: (target, key) => {
      if (key === 'length') {
        return {
          value: length,
          writable: true,
          enumerable: false,
          configurable: false,
        };
      }
      if (typeof key === 'string' && /^\d+$/.test(key) && Number(key) >= 100) {
        throw new Error('the list was read on past its first hole');
      }
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  }),
});

/** The members of a selection, and a value that each of them may take. */
const MEMBERS: [string, unknown][] = [
  ['id', 'a'],
  ['name', 'A name'],
  ['prefixes', ['a']],
];

/** A selection and how it was made: the label says what is wrong with it. */
export type HostileSelection = readonly [label: string, make: () => unknown];

const hostile: HostileSelection[] = [
  ['a revoked Proxy as the selection', () => revoked({})],
  ['a revoked Proxy of an array as the selection', () => revoked([])],
  [
    'a revoked Proxy as the list of prefixes',
    () => ({ prefixes: revoked([]) }),
  ],
  [
    'a Proxy as the selection whose ownKeys trap throws',
    () => new Proxy({ id: 'a' }, { ownKeys: throwing }),
  ],
  [
    'a Proxy as the selection whose getOwnPropertyDescriptor trap throws',
    () => new Proxy({ id: 'a' }, { getOwnPropertyDescriptor: throwing }),
  ],
  [
    'a Proxy as the list of prefixes whose getOwnPropertyDescriptor trap throws',
    () => ({
      prefixes: new Proxy(['a'], { getOwnPropertyDescriptor: throwing }),
    }),
  ],
  [
    'a list of prefixes with no entry: new Array(1)',
    () => ({ prefixes: new Array(1) }),
  ],
  [
    'a list of prefixes with a hole in the middle',
    () => ({ prefixes: withAHole(['a', 'x', 'b'], 1) }),
  ],
  [
    'a list of prefixes whose first entry is a getter',
    () => ({
      prefixes: Object.defineProperty([], 0, {
        get: () => 'a',
        enumerable: true,
      }),
    }),
  ],
  [
    'a list of prefixes whose second entry is a getter that throws',
    () => ({
      prefixes: Object.defineProperty(['a'], 1, {
        get: throwing,
        enumerable: true,
      }),
    }),
  ],
  [
    'a list of prefixes whose entry is not enumerable',
    () => ({
      prefixes: Object.defineProperty([], 0, {
        value: 'a',
        enumerable: false,
      }),
    }),
  ],
  ['prefixes that are a typed array', () => ({ prefixes: new Uint8Array(1) })],
  [
    'prefixes that are an object that looks like a list',
    () => ({ prefixes: { 0: 'a', length: 1 } }),
  ],
  ['prefixes that are a Set', () => ({ prefixes: new Set(['a']) })],
  ...([NaN, Infinity, -1, 1.5, 2 ** 32] as number[]).map(
    (length): HostileSelection => [
      `a list of prefixes whose own length is ${String(length)}`,
      () => listOfLength(length),
    ]
  ),
];

// every member that a caller controls, in every form that is not a plain value of the object itself
for (const [member, value] of MEMBERS) {
  hostile.push(
    [
      `${member} as a getter that gives a good value`,
      () =>
        Object.defineProperty({}, member, {
          get: () => value,
          enumerable: true,
        }),
    ],
    [
      `${member} as a getter that throws`,
      () =>
        Object.defineProperty({}, member, { get: throwing, enumerable: true }),
    ],
    [
      `${member} that is a good value but not enumerable`,
      () => Object.defineProperty({}, member, { value, enumerable: false }),
    ],
    [
      `${member} that only the prototype holds`,
      () => Object.create({ [member]: value }),
    ],
    [
      `${member} that a getter of the class holds`,
      () => {
        class Holder {}
        Object.defineProperty(Holder.prototype, member, { get: () => value });
        return new Holder();
      },
    ],
    [
      `${member} that a getter of the class holds, and throws`,
      () => {
        class Holder {}
        Object.defineProperty(Holder.prototype, member, { get: throwing });
        return new Holder();
      },
    ]
  );
}

/** Every selection that is refused, by what is wrong with it. */
export const HOSTILE_SELECTIONS: readonly HostileSelection[] = hostile;

/** Selections that look odd and are plain values, so they are taken, with the copy that is made of them. */
export const ODD_BUT_FINE_SELECTIONS: readonly (readonly [
  label: string,
  make: () => unknown,
  taken: unknown,
])[] = [
  ['a frozen object', () => Object.freeze({ id: 'a' }), { id: 'a' }],
  [
    'a sealed object',
    () => Object.seal({ name: 'A name' }),
    { name: 'A name' },
  ],
  [
    'an object with no prototype',
    () => Object.assign(Object.create(null), { id: 'a' }),
    { id: 'a' },
  ],
  [
    'an instance of a class that holds the member as a field',
    () =>
      new (class Holder {
        id = 'a';
      })(),
    { id: 'a' },
  ],
  [
    'a Proxy with no traps as the selection',
    () => new Proxy({ id: 'a' }, {}),
    { id: 'a' },
  ],
  [
    'a Proxy with no traps as the list of prefixes',
    () => ({ prefixes: new Proxy(['a', 'b'], {}) }),
    { prefixes: ['a', 'b'] },
  ],
  [
    'a Proxy as the list of prefixes whose get trap throws (it is never asked)',
    () => ({ prefixes: new Proxy(['a'], { get: throwing }) }),
    { prefixes: ['a'] },
  ],
  [
    'a member that only the prototype holds, next to the one member that the selection holds itself (it is not read)',
    () => Object.assign(Object.create({ name: 'x' }), { id: 'a' }),
    { id: 'a' },
  ],
  [
    'a getter of the class for another member, next to the one member that the selection holds itself',
    () => {
      class Holder {
        id = 'a';
        get name(): string {
          return throwing();
        }
      }
      return new Holder();
    },
    { id: 'a' },
  ],
  [
    'a list of prefixes that only the prototype holds, next to an id of its own',
    () => Object.assign(Object.create({ prefixes: ['x'] }), { id: 'a' }),
    { id: 'a' },
  ],
  [
    'a frozen list of prefixes',
    () => ({ prefixes: Object.freeze(['a', 'b']) }),
    { prefixes: ['a', 'b'] },
  ],
  [
    'a member that is left out as undefined next to the one that is given',
    () => ({ id: undefined, name: 'A name', prefixes: undefined }),
    { name: 'A name' },
  ],
  [
    'an object with a key that no selection has and that is not enumerable (it shows nowhere, and nothing reads it)',
    () => Object.defineProperty({ id: 'a' }, 'hidden', { value: 1 }),
    { id: 'a' },
  ],
  [
    'an id and a name that look like members of Object.prototype',
    () => ({ id: '__proto__' }),
    { id: '__proto__' },
  ],
];
