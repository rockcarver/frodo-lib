/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/FileSetEngine.select
 *
 * The selection of one object, or of some, in the engine functions of a type that has a list of objects in every realm
 * (`checkSelector`, `isSelected`, `splitList`, `splitRealmList`, `readAndSplitRealmList`, `mergeList`, `mergeRealmList` and
 * `mergeAndWriteRealmList` in `src/ops/internal/FileSetEngine.ts`): which selections are refused and with what words, what
 * matches, which files and findings a selected pull keeps and what it says about them, what a realm without the object says, and
 * what a selected push reads, checks, writes and says. What the same functions do without a selection is in
 * `FileSetEngine.realmList.unit.test.ts`; the pull and push of the scripts with a selection are in
 * `src/ops/ScriptOps.scriptsSelect.unit.test.ts`. The tests use the toy of `FileSetEngine.realmList.unit.test.ts`: files
 * `realms/<realm folder>/toys/<id>.json`, an id that is one name, and a name.
 *
 * Hermetic: made-up objects and files, a reader over memory, a state with a made-up host, no tenant, no recording.
 */
import { jest } from '@jest/globals';
import { routedTenant } from '../../test/utils/AgentFamilyKit';
import {
  countingReader,
  esvListRoutes,
  everythingOf,
  newState,
  readerOf,
  restoreAdapter,
  SCOPE_WITH_ESV_READ,
} from '../../test/utils/FileSetTestKit';
import {
  CALLER_SECRET,
  HOSTILE_SELECTIONS,
  ODD_BUT_FINE_SELECTIONS,
} from '../../test/utils/HostileSelections';
import { FrodoError } from '../FrodoError';
import {
  checkSelector,
  isFoundRead,
  isSelected,
  isSelectedEntry,
  isUnattributedFailure,
  mergeAndWriteRealmList,
  mergeList,
  mergeRealmList,
  notFoundInRealm,
  readAndSplitRealmList,
  selectionOf,
  selectionOfPull,
  selectorOrThrow,
  settleSelectionOfRealm,
  splitList,
  splitRealmList,
  type RealmAnswer,
  type RealmRead,
  type RealmSpecOf,
} from './FileSetEngine';

afterEach(restoreAdapter);

/** The toy: one folder of files for each realm, and an id that is one name. */
const toySpecOf: RealmSpecOf = ({ realmFolder }) => ({
  folder: `realms/${realmFolder}/toys`,
  idPrefix: '',
  type: { key: 'toys', secrets: 'none' as const },
});

const lists = (...objects: unknown[]): RealmRead => ({ lists: [{ objects }] });

const pathsOf = (result: { fileSet: { files: { path: string }[] } }) =>
  result.fileSet.files.map((file) => file.path);

/** A text that no message may hold, whatever member of a selection it is in. */
const SECRET = 'zx7q-secret-4711';

describe('checkSelector', () => {
  it.each([
    ['an id', { id: 'a' }, { id: 'a' }],
    ['a name', { name: 'A name' }, { name: 'A name' }],
    ['prefixes', { prefixes: ['a', 'b'] }, { prefixes: ['a', 'b'] }],
    [
      'a member that is left out as undefined',
      { id: 'a', name: undefined, prefixes: undefined },
      { id: 'a' },
    ],
  ])('takes %s', (_what, given, expected) => {
    expect(checkSelector(given)).toEqual({ selector: expected });
  });

  it('gives a copy: what the caller changes afterwards does not change the selection', () => {
    const prefixes = ['a'];

    const checked = checkSelector({ prefixes }) as {
      selector: { prefixes: string[] };
    };
    prefixes.push('b');

    expect(checked.selector.prefixes).toEqual(['a']);
    expect(checked.selector.prefixes).not.toBe(prefixes);
  });

  it('takes an id that is called `__proto__` and a name that is called `constructor`, as the texts that they are', () => {
    expect(checkSelector({ id: '__proto__' })).toEqual({
      selector: { id: '__proto__' },
    });
    expect(checkSelector({ name: 'constructor' })).toEqual({
      selector: { name: 'constructor' },
    });
  });

  it.each([
    ['nothing at all', undefined],
    ['null', null],
    ['a text', 'an id'],
    ['a list', ['an id']],
    ['an object with no member', {}],
    ['an object whose members are all undefined', { id: undefined }],
    ['two members', { id: 'a', name: 'b' }],
    ['three members', { id: 'a', name: 'b', prefixes: ['c'] }],
    ['an id that is empty', { id: '' }],
    ['an id that is not a text', { id: 5 }],
    ['a name that is empty', { name: '' }],
    ['a name that is not a text', { name: ['a'] }],
    ['prefixes that are not a list', { prefixes: 'abc' }],
    ['prefixes that are an empty list', { prefixes: [] }],
    ['prefixes with an empty text', { prefixes: ['a', ''] }],
    ['prefixes with a member that is not a text', { prefixes: ['a', 5] }],
    ['a member that no selection has', { ids: ['a'] }],
    [
      'a member that no selection has, left undefined',
      { id: 'a', x: undefined },
    ],
    ['a member `__proto__` of its own', JSON.parse('{"__proto__": "a"}')],
  ])('refuses %s', (_what, given) => {
    const checked = checkSelector(given);

    expect(checked).toEqual({ refusal: expect.any(String) });
  });

  it('says why it refuses, in a fixed sentence for each reason', () => {
    expect(checkSelector(null)).toEqual({
      refusal: 'the selection is not an object',
    });
    expect(checkSelector(undefined)).toEqual({
      refusal: 'the selection is not an object',
    });
    expect(checkSelector(['a'])).toEqual({
      refusal: 'the selection is not an object',
    });
    expect(checkSelector({})).toEqual({
      refusal:
        'the selection has to hold exactly one member: it can hold one of the members id, name and prefixes',
    });
    expect(checkSelector({ id: 'a', name: 'b' })).toEqual({
      refusal:
        'the selection has to hold exactly one member: it can hold one of the members id, name and prefixes',
    });
    expect(checkSelector({ ids: ['a'] })).toEqual({
      refusal:
        'the selection has a member that no selection has: it can hold one of the members id, name and prefixes',
    });
    expect(checkSelector({ id: 5 })).toEqual({
      refusal: 'the id of the selection is not a text that is not empty',
    });
    expect(checkSelector({ name: '' })).toEqual({
      refusal: 'the name of the selection is not a text that is not empty',
    });
    expect(checkSelector({ prefixes: [] })).toEqual({
      refusal:
        'the prefixes of the selection are not a list of at least one text, each a text that is not empty',
    });
  });

  it('says in no refusal what the caller gave: not an id, not a name, not a prefix, not the name of a member', () => {
    const given: unknown[] = [
      { id: SECRET, name: SECRET },
      { id: 5, [SECRET]: SECRET },
      { id: SECRET, ids: [SECRET] },
      { prefixes: [SECRET, ''] },
      { [SECRET]: SECRET },
      { name: SECRET, prefixes: [SECRET] },
    ];

    for (const select of given) {
      const checked = checkSelector(select);
      expect(checked).toHaveProperty('refusal');
      expect(JSON.stringify(checked)).not.toContain(SECRET);
    }
  });
});

/** Every sentence that a refused selection is answered with: the same for every selection that is refused for the same reason. */
const REFUSALS = [
  'the selection is not an object',
  'the selection could not be read',
  'the selection has a member that is not a plain value',
  'the selection has to hold exactly one member: it can hold one of the members id, name and prefixes',
  'the selection has a member that no selection has: it can hold one of the members id, name and prefixes',
  'the id of the selection is not a text that is not empty',
  'the name of the selection is not a text that is not empty',
  'the prefixes of the selection are not a list of at least one text, each a text that is not empty',
];

/** Run something with a member of `Object.prototype` that no object should be read from, and take it away again. */
async function withPolluted<T>(
  member: string,
  value: unknown,
  run: () => T | Promise<T>,
  enumerable = false
): Promise<T> {
  Object.defineProperty(Object.prototype, member, {
    value,
    configurable: true,
    writable: true,
    enumerable,
  });
  try {
    return await run();
  } finally {
    delete (Object.prototype as unknown as Record<string, unknown>)[member];
  }
}

describe('checkSelector with a selection that the caller controls beyond its data', () => {
  it.each(HOSTILE_SELECTIONS)(
    'refuses %s with one of the fixed sentences, and does not throw',
    (_label, make) => {
      const checked = checkSelector(make());

      expect(checked).toEqual({ refusal: expect.any(String) });
      expect(REFUSALS).toContain((checked as { refusal: string }).refusal);
      expect(JSON.stringify(checked)).not.toContain(CALLER_SECRET);
    }
  );

  it.each([
    ['a revoked Proxy as the selection', () => Proxy.revocable({}, {})],
    ['a revoked Proxy of an array', () => Proxy.revocable([], {})],
  ])('says that %s could not be read', (_label, make) => {
    const { proxy, revoke } = make();
    revoke();

    expect(checkSelector(proxy)).toEqual({
      refusal: 'the selection could not be read',
    });
    expect(checkSelector({ prefixes: proxy })).toEqual({
      refusal: 'the selection could not be read',
    });
  });

  it.each(['id', 'name', 'prefixes'])(
    'says that a %s that is a getter, not enumerable or only in the prototype is not a plain value, or is no member at all',
    (member) => {
      const value = member === 'prefixes' ? ['a'] : 'a';

      expect(
        checkSelector(
          Object.defineProperty({}, member, {
            get: () => value,
            enumerable: true,
          })
        )
      ).toEqual({
        refusal: 'the selection has a member that is not a plain value',
      });
      expect(
        checkSelector(
          Object.defineProperty({}, member, { value, enumerable: false })
        )
      ).toEqual({
        refusal: 'the selection has a member that is not a plain value',
      });
      expect(checkSelector(Object.create({ [member]: value }))).toEqual({
        refusal: `the selection has to hold exactly one member: it can hold one of the members id, name and prefixes`,
      });
    }
  );

  it('refuses a list of prefixes with a hole or an entry that is not a plain text, by the sentence for prefixes', () => {
    const holey = ['a', 'x', 'b'];
    delete holey[1];

    for (const prefixes of [new Array(1), holey]) {
      expect(checkSelector({ prefixes })).toEqual({
        refusal:
          'the prefixes of the selection are not a list of at least one text, each a text that is not empty',
      });
    }
  });

  it('refuses a list of prefixes with an entry that is a getter, not enumerable or throws, by the sentence for prefixes and by no other', () => {
    const entries: (() => string[])[] = [
      () =>
        Object.defineProperty(['x'], 0, { get: () => 'a', enumerable: true }),
      () =>
        Object.defineProperty(['x'], 0, {
          get: () => {
            throw new Error(CALLER_SECRET);
          },
          enumerable: true,
        }),
      () => Object.defineProperty(['x'], 0, { value: 'a', enumerable: false }),
    ];

    for (const make of entries) {
      expect(checkSelector({ prefixes: make() })).toEqual({
        refusal:
          'the prefixes of the selection are not a list of at least one text, each a text that is not empty',
      });
    }
  });

  it.each(ODD_BUT_FINE_SELECTIONS)(
    'takes %s as the plain values that it holds, and nothing else',
    (_label, make, taken) => {
      expect(checkSelector(make())).toEqual({ selector: taken });
    }
  );

  it('reads each entry of a list of prefixes once, and the copy is what it holds when it was read', () => {
    const asked: string[] = [];
    let current = 'a';
    const list = new Proxy(['a', 'b'], {
      getOwnPropertyDescriptor(target, key) {
        asked.push(String(key));
        const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
        // an entry that is something else the next time it is read
        if (key === '0' && descriptor && 'value' in descriptor) {
          const given = { ...descriptor, value: current };
          current = 'changed';
          return given;
        }
        return descriptor;
      },
    });

    const checked = checkSelector({ prefixes: list }) as {
      selector: { prefixes: string[] };
    };

    expect(checked.selector.prefixes).toEqual(['a', 'b']);
    expect(asked.filter((key) => key === '0')).toHaveLength(1);
    expect(asked.filter((key) => key === 'length')).toHaveLength(1);
  });

  it.each(
    ['id', 'name', 'prefixes'].flatMap((member) =>
      [false, true].map((enumerable) => [member, enumerable] as const)
    )
  )(
    'is not changed by a `%s` in Object.prototype (enumerable: %p): no selection is made of nothing, and the one that is given is the one that is used',
    async (member, enumerable) => {
      const polluted = member === 'prefixes' ? ['polluted'] : 'polluted';
      const other = member === 'id' ? { name: 'a' } : { id: 'a' };

      await withPolluted(
        member,
        polluted,
        () => {
          expect(checkSelector({})).toEqual({
            refusal:
              'the selection has to hold exactly one member: it can hold one of the members id, name and prefixes',
          });
          expect(checkSelector({ [member]: undefined })).toEqual({
            refusal:
              'the selection has to hold exactly one member: it can hold one of the members id, name and prefixes',
          });
          expect(checkSelector(other)).toEqual({ selector: other });
          expect(checkSelector(Object.create(null))).toEqual({
            refusal:
              'the selection has to hold exactly one member: it can hold one of the members id, name and prefixes',
          });
        },
        enumerable
      );
    }
  );

  it('is not changed by an enumerable member of Object.prototype that is none of the three: it is no member of the selection', async () => {
    await withPolluted(
      'zz-unrelated',
      'x',
      () => {
        expect(checkSelector({ id: 'a' })).toEqual({ selector: { id: 'a' } });
        expect(checkSelector({ prefixes: ['a'] })).toEqual({
          selector: { prefixes: ['a'] },
        });
        expect(checkSelector({})).toEqual({
          refusal:
            'the selection has to hold exactly one member: it can hold one of the members id, name and prefixes',
        });
      },
      true
    );
  });

  it.each([
    ['a text', 'polluted'],
    ['a list', ['pp']],
  ] as const)(
    'still refuses a getter, as the member of the selection and as an entry of its list, with `value` in Object.prototype set to %s: the descriptor of a getter has no `value` of its own',
    async (_kind, polluted) => {
      // made first: `Object.defineProperty` reads `value` of its descriptor, so it could not make them with the name on the prototype
      const getterOf = (member: string, value: unknown) =>
        Object.defineProperty({}, member, {
          get: () => value,
          enumerable: true,
        });
      const getters = [
        getterOf('id', 'a'),
        getterOf('name', 'a'),
        getterOf('prefixes', ['a']),
      ];
      const entry = {
        prefixes: Object.defineProperty(['a'], '0', {
          get: () => 'a',
          enumerable: true,
        }),
      };

      await withPolluted('value', polluted, () => {
        for (const getter of getters) {
          expect(checkSelector(getter)).toEqual({
            refusal: 'the selection has a member that is not a plain value',
          });
        }
        expect(checkSelector(entry)).toEqual({
          refusal:
            'the prefixes of the selection are not a list of at least one text, each a text that is not empty',
        });
        // a plain value is what it was: its descriptor holds `value` itself
        expect(checkSelector({ id: 'a' })).toEqual({ selector: { id: 'a' } });
        expect(checkSelector({ prefixes: ['a', 'b'] })).toEqual({
          selector: { prefixes: ['a', 'b'] },
        });
      });
    }
  );

  it.each([
    ['id', 'a', { name: 'x' }],
    ['name', 'A name', { id: 'x' }],
    ['prefixes', ['a'], { id: 'x' }],
  ] as const)(
    'ignores a %s that only the prototype holds when the selection holds one member itself, and refuses the selection as one that holds none when it holds none itself',
    (member, value, inherited) => {
      const beside = Object.assign(Object.create(inherited), {
        [member]: value,
      });
      const alone = Object.create({ [member]: value });

      expect(checkSelector(beside)).toEqual({
        selector: { [member]: value },
      });
      expect(checkSelector(alone)).toEqual({
        refusal:
          'the selection has to hold exactly one member: it can hold one of the members id, name and prefixes',
      });
    }
  );
});

describe('selectionOf', () => {
  it('gives what the options hold themselves, and nothing from the prototype chain', async () => {
    const select = { id: 'a' };

    expect(selectionOf({ select })).toBe(select);
    expect(selectionOf({ select: undefined })).toBeUndefined();
    expect(selectionOf({})).toBeUndefined();
    expect(selectionOf(Object.create({ select }))).toBeUndefined();
    await withPolluted('select', { id: 'polluted' }, () => {
      expect(selectionOf({})).toBeUndefined();
      expect(selectionOf({ realm: 'alpha' })).toBeUndefined();
      expect(selectionOf({ select })).toBe(select);
    });
  });
});

describe('isSelected', () => {
  it('matches an id exactly: no case is folded, no form of Unicode is changed, and a number is not its text', () => {
    expect(isSelected({ id: 'Zion' }, { id: 'Zion' })).toBe(true);
    expect(isSelected({ id: 'Zion' }, { id: 'zion' })).toBe(false);
    expect(isSelected({ id: 'Zion ' }, { id: 'Zion' })).toBe(false);
    expect(isSelected({ id: 'é' }, { id: 'é' })).toBe(false);
    expect(isSelected({ id: '5' }, { id: 5 })).toBe(false);
    expect(isSelected({ id: '__proto__' }, { id: '__proto__' })).toBe(true);
    expect(isSelected({ id: 'a' }, { name: 'a' })).toBe(false);
  });

  it('matches a name exactly, and never one that is not a text', () => {
    expect(isSelected({ name: 'Zion' }, { name: 'Zion' })).toBe(true);
    expect(isSelected({ name: 'Zion' }, { name: 'zion' })).toBe(false);
    expect(isSelected({ name: 'Zion' }, { name: 'Zion Login' })).toBe(false);
    expect(isSelected({ name: 'é' }, { name: 'é' })).toBe(false);
    expect(isSelected({ name: '5' }, { name: 5 })).toBe(false);
    expect(isSelected({ name: 'a' }, { id: 'a' })).toBe(false);
    expect(isSelected({ name: 'a' }, {})).toBe(false);
  });

  it.each(['id', 'name', 'prefixes'])(
    'reads only what the selection holds itself: a `%s` in Object.prototype selects nothing and changes nothing',
    async (member) => {
      const polluted = member === 'prefixes' ? ['Zion'] : 'zz-polluted';

      await withPolluted(member, polluted, () => {
        // a selection by name is not a selection by the id that the prototype holds, and one by id is not one by a name
        expect(
          isSelected({ name: 'Zion' }, { id: 'zz-polluted', name: 'Other' })
        ).toBe(false);
        expect(
          isSelected({ name: 'Zion' }, { id: 'zz-polluted', name: 'Zion' })
        ).toBe(true);
        expect(isSelected({ id: 'a' }, { id: 'a', name: 'zz-polluted' })).toBe(
          true
        );
        expect(isSelected({ id: 'a' }, { id: 'b', name: 'Zion' })).toBe(false);
        expect(isSelected({ prefixes: ['Ma'] }, { name: 'Zion' })).toBe(false);
        expect(isSelected({ prefixes: ['Ma'] }, { name: 'Matrix' })).toBe(true);
      });
    }
  );

  it.each([
    ['id', 'Zion'],
    ['name', 'Zion'],
    ['prefixes', ['Zion']],
  ] as const)(
    'selects nothing with a %s that only the prototype of the selection holds: a selection that holds no member itself holds no selection',
    (member, value) => {
      const selection = Object.create({ [member]: value });

      expect(isSelected(selection, { id: 'Zion', name: 'Zion' })).toBe(false);
      expect(isSelected(selection, { id: 'a', name: 'Zion Login' })).toBe(
        false
      );
    }
  );

  it('matches prefixes by the start of the name only', () => {
    const selector = { prefixes: ['Zi', 'Ma'] };

    expect(isSelected(selector, { name: 'Zion' })).toBe(true);
    expect(isSelected(selector, { name: 'Matrix' })).toBe(true);
    expect(isSelected(selector, { name: 'Zi' })).toBe(true);
    expect(isSelected(selector, { name: 'zion' })).toBe(false);
    expect(isSelected(selector, { name: 'A Zion' })).toBe(false);
    expect(isSelected(selector, { name: 7 })).toBe(false);
    expect(isSelected(selector, { id: 'Zion' })).toBe(false);
  });
});

describe('splitList with a selection', () => {
  /** The folder of the toy, and the objects: an id, a name and a number. */
  const objects = [
    { _id: 'c', name: 'Charlie', n: 3 },
    { _id: 'a', name: 'Alpha one', n: 1 },
    { _id: 'b', name: 'Alpha two', n: 2 },
    { _id: 'd', name: 'Delta', n: 4 },
  ];
  const split = (select: Parameters<typeof isSelected>[0] | undefined) =>
    splitList({
      folder: 'realms/alpha/toys',
      idPrefix: '',
      type: { key: 'toys', secrets: 'none' as const },
      objects,
      keepRev: false,
      keepModifiedProperties: true,
      select,
    });

  it('keeps the files of the object with the id, and no other', () => {
    const result = split({ id: 'b' });

    expect(pathsOf(result)).toEqual(['realms/alpha/toys/b.json']);
    expect(result.findings).toEqual([]);
  });

  it('keeps the files of the object with the name, and of the objects whose name starts with a prefix, each byte for byte as the full split has them', () => {
    const full = split(undefined);
    const bytes = (path: string) =>
      full.fileSet.files.find((file) => file.path === path)?.content;

    const byName = split({ name: 'Delta' });
    const byPrefix = split({ prefixes: ['Alpha', 'Char'] });

    expect(pathsOf(byName)).toEqual(['realms/alpha/toys/d.json']);
    expect(pathsOf(byPrefix)).toEqual([
      'realms/alpha/toys/a.json',
      'realms/alpha/toys/b.json',
      'realms/alpha/toys/c.json',
    ]);
    for (const file of [...byName.fileSet.files, ...byPrefix.fileSet.files]) {
      expect(file.content).toBe(bytes(file.path));
    }
  });

  it('gives nothing for a selection that matches nothing, and says nothing: that is for the realm to say', () => {
    for (const select of [
      { id: 'zz' },
      { name: 'Nobody' },
      { prefixes: ['Z'] },
    ]) {
      const result = split(select);

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toEqual([]);
    }
  });

  it('is the split of every object when it is left out or undefined, without a member `name` in any finding', () => {
    const left = splitList({
      folder: 'realms/alpha/toys',
      idPrefix: '',
      type: { key: 'toys', secrets: 'none' as const },
      objects: [...objects, { _id: '../x', name: 'Refused' }],
      keepRev: false,
      keepModifiedProperties: true,
    });

    expect(left.fileSet.files).toHaveLength(4);
    expect(left.findings).toEqual([
      {
        kind: 'refused',
        id: '../x',
        message: expect.stringContaining('not an id of this type'),
      },
    ]);
    expect(Object.hasOwn(left.findings[0], 'name')).toBe(false);
  });

  describe('the findings', () => {
    const odd = [
      { _id: 'ok', name: 'Fine' },
      { _id: '../x', name: 'Refused one' },
      { _id: '../y', name: 'Refused two' },
      { _id: 'Same', name: 'First' },
      { _id: 'same', name: 'Second' },
      { _id: 'dup', name: 'Dup' },
      { _id: 'dup', name: 'Dup again' },
      { name: 'No id', other: 1 },
      { _id: 5, name: 'Numeric id' },
      'not an object',
    ];
    const splitOdd = (select: Parameters<typeof isSelected>[0] | undefined) =>
      splitList({
        folder: 'realms/alpha/toys',
        idPrefix: '',
        type: { key: 'toys', secrets: 'none' as const },
        objects: odd,
        keepRev: false,
        keepModifiedProperties: true,
        select,
      });

    it('has every finding of the full split when nothing is selected, and none is about an object of the answer that has a name in it', () => {
      const full = splitOdd(undefined);

      expect(full.findings.map(({ kind }) => kind).sort()).toEqual(
        [
          'unreadable',
          'unreadable',
          'unreadable',
          'refused',
          'refused',
          'collision',
          'collision',
        ].sort()
      );
      expect(full.findings.some((f) => Object.hasOwn(f, 'name'))).toBe(false);
    });

    it('keeps the finding about the selected object and no other, and gives it the name of the object', () => {
      const result = splitOdd({ id: '../x' });

      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id: '../x',
          name: 'Refused one',
          message: expect.any(String),
        },
      ]);
      expect(result.fileSet.files).toEqual([]);
    });

    it('selects by name the object whose id is refused, and says its id and its name', () => {
      const result = splitOdd({ name: 'Refused two' });

      expect(
        result.findings.map(({ kind, id, name }) => [kind, id, name])
      ).toEqual([['refused', '../y', 'Refused two']]);
    });

    it('keeps the collision of the object that has the file name, for a selected loser (it is the finding about it) and for a selected winner (its file name is shared)', () => {
      const loser = splitOdd({ id: 'same' });
      const winner = splitOdd({ id: 'Same' });
      const bystander = splitOdd({ id: 'ok' });

      expect(
        loser.findings.map(({ kind, id, firstId, name }) => [
          kind,
          id,
          firstId,
          name,
        ])
      ).toEqual([['collision', 'same', 'Same', 'Second']]);
      // the loser has no file
      expect(loser.fileSet.files).toEqual([]);
      expect(
        winner.findings.map(({ kind, id, firstId, name }) => [
          kind,
          id,
          firstId,
          name,
        ])
      ).toEqual([['collision', 'same', 'Same', 'Second']]);
      expect(pathsOf(winner)).toEqual(['realms/alpha/toys/Same.json']);
      expect(bystander.findings).toEqual([]);
    });

    it('decides the file names as the full split does: the selected object that sorts second has no file, although the first is not selected', () => {
      const result = splitOdd({ name: 'Second' });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['collision', 'same'],
      ]);
    });

    it('keeps the collision of an id that the answer holds twice, for the id', () => {
      const result = splitOdd({ id: 'dup' });

      expect(
        result.findings.map(({ kind, id, firstId, name }) => [
          kind,
          id,
          firstId,
          name,
        ])
      ).toEqual([['collision', 'dup', 'dup', 'Dup']]);
      expect(pathsOf(result)).toEqual(['realms/alpha/toys/dup.json']);
    });

    it('lets an id that the answer holds twice stand for the entry that comes first: a selection that names only the later one gives no file, and its finding carries the name of the later entry', () => {
      const later = splitOdd({ name: 'Dup again' });
      const first = splitOdd({ name: 'Dup' });
      const both = splitOdd({ prefixes: ['Dup'] });

      expect(later.fileSet.files).toEqual([]);
      expect(
        later.findings.map(({ kind, id, firstId, name }) => [
          kind,
          id,
          firstId,
          name,
        ])
      ).toEqual([['collision', 'dup', 'dup', 'Dup again']]);
      expect(pathsOf(first)).toEqual(['realms/alpha/toys/dup.json']);
      expect(first.findings.map(({ name }) => name)).toEqual(['Dup']);
      // the file is the one of the first entry whichever entry names it, and the finding has the name of the first one named
      expect(pathsOf(both)).toEqual(['realms/alpha/toys/dup.json']);
      expect(both.findings.map(({ name }) => name)).toEqual(['Dup']);
      expect(JSON.parse(both.fileSet.files[0].content as string).name).toBe(
        'Dup'
      );
    });

    it('has no member `name` of its own on a finding about an object that has no name that is a text, in a pull that was given a selection', () => {
      const result = splitList({
        folder: 'realms/alpha/toys',
        idPrefix: '',
        type: { key: 'toys', secrets: 'none' as const },
        objects: [
          { _id: '../x', name: 5 },
          { _id: '../y' },
          { _id: 'ok', name: 'Fine' },
        ],
        keepRev: false,
        keepModifiedProperties: true,
        select: { id: '../x' },
      });
      const other = splitList({
        folder: 'realms/alpha/toys',
        idPrefix: '',
        type: { key: 'toys', secrets: 'none' as const },
        objects: [{ _id: '../y' }, { _id: 'ok', name: 'Fine' }],
        keepRev: false,
        keepModifiedProperties: true,
        select: { id: '../y' },
      });

      for (const finding of [...result.findings, ...other.findings]) {
        expect(Object.keys(finding).sort()).toEqual(['id', 'kind', 'message']);
        expect(Object.hasOwn(finding, 'name')).toBe(false);
      }
      expect(result.findings).toHaveLength(1);
      expect(other.findings).toHaveLength(1);
    });

    it('does not throw for an entry that is not an object, in the answer to a selected pull, and selects none of them', () => {
      const result = splitList({
        folder: 'realms/alpha/toys',
        idPrefix: '',
        type: { key: 'toys', secrets: 'none' as const },
        objects: [null, undefined, 7, 'text', [], { _id: 'a', name: 'A' }],
        keepRev: false,
        keepModifiedProperties: true,
        select: { name: 'A' },
      });

      expect(pathsOf(result)).toEqual(['realms/alpha/toys/a.json']);
      expect(result.findings).toEqual([]);
    });

    it('keeps an entry that has no usable id only when the selection names it by its name, and gives the finding that name', () => {
      expect(
        splitOdd({ name: 'No id' }).findings.map(({ kind, id, name }) => [
          kind,
          id,
          name,
        ])
      ).toEqual([['unreadable', undefined, 'No id']]);
      expect(
        splitOdd({ prefixes: ['Numeric'] }).findings.map(
          ({ kind, id, name }) => [kind, id, name]
        )
      ).toEqual([['unreadable', undefined, 'Numeric id']]);
      // an id cannot select an entry that has none, and an entry that is not an object has no name to select by
      expect(splitOdd({ id: '5' }).findings).toEqual([]);
      expect(splitOdd({ name: 'not an object' }).findings).toEqual([]);
    });
  });
});

describe('splitRealmList with a selection', () => {
  const toy = (id: string, name: string) => ({ _id: id, name });
  const answers = (): RealmAnswer[] => [
    {
      realm: 'alpha',
      read: lists(
        toy('a1', 'Zion'),
        toy('a2', 'Matrix'),
        toy('a3', 'Zion Two')
      ),
    },
    { realm: 'bravo', read: lists(toy('b1', 'Zion'), toy('b2', 'Other')) },
  ];
  const splitOf = (
    select: Parameters<typeof isSelected>[0] | undefined,
    more: Partial<Parameters<typeof splitRealmList>[0]> = {},
    given: RealmAnswer[] = answers()
  ) =>
    splitRealmList({
      answers: given,
      specOf: toySpecOf,
      keepRev: false,
      keepModifiedProperties: true,
      select,
      ...more,
    });

  it('applies the selection in every realm that was read, and each file is the file of the full split', () => {
    const full = splitOf(undefined);
    const result = splitOf({ name: 'Zion' });

    expect(pathsOf(result)).toEqual([
      'realms/alpha/toys/a1.json',
      'realms/bravo/toys/b1.json',
    ]);
    for (const file of result.fileSet.files) {
      expect(file.content).toBe(
        full.fileSet.files.find(({ path }) => path === file.path)?.content
      );
    }
    expect(result.findings).toEqual([]);
  });

  it('owns no folder: a caller that cleans owned folders removes nothing', () => {
    expect(splitOf(undefined).fileSet.ownedFolders).toEqual([
      'realms/alpha/toys',
      'realms/bravo/toys',
    ]);
    expect(splitOf({ name: 'Zion' }).fileSet.ownedFolders).toEqual([]);
    expect(splitOf({ prefixes: ['Nothing'] }).fileSet.ownedFolders).toEqual([]);
  });

  it('says for a realm that was read and has no object with the id, one unreadable finding with the realm folder and the id, and no name', () => {
    const result = splitOf({ id: 'a1' });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'bravo/a1',
        message: 'the realm has no object with this id',
      },
    ]);
    expect(pathsOf(result)).toEqual(['realms/alpha/toys/a1.json']);
  });

  it('says for a realm that was read and has no object with the name, one unreadable finding that has the name and no id, and names the realm in its message', () => {
    const result = splitOf({ name: 'Matrix' });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        name: 'Matrix',
        message: 'the realm has no object with this name (in the realm bravo)',
      },
    ]);
    expect(Object.hasOwn(result.findings[0], 'id')).toBe(false);
  });

  it('says nothing for a selection by prefix that matches nothing in a realm', () => {
    const result = splitOf({ prefixes: ['Matr'] });

    expect(pathsOf(result)).toEqual(['realms/alpha/toys/a2.json']);
    expect(result.findings).toEqual([]);
  });

  it('says nothing about the object for a realm that failed, does not offer the type or is not a name: the finding of the realm says why, as it does without a selection', () => {
    const result = splitOf({ id: 'a1' }, {}, [
      { realm: 'alpha', error: new Error('boom') },
      { realm: 'bravo', read: { offered: false } },
      { realm: '..', error: undefined },
    ]);

    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', 'alpha'],
      ['notice', 'bravo'],
      ['refused', '..'],
    ]);
    expect(result.findings.some((f) => Object.hasOwn(f, 'name'))).toBe(false);
  });

  it('counts a realm that holds the object in a file that is not written as one that has it: the finding about the object is the answer, and the realm is not said to lack it', () => {
    const result = splitOf({ id: '../x' }, {}, [
      { realm: 'alpha', read: lists(toy('../x', 'Bad one')) },
    ]);

    expect(
      result.findings.map(({ kind, id, name }) => [kind, id, name])
    ).toEqual([['refused', 'alpha/../x', 'Bad one']]);
  });

  it('prefixes the id of a finding with its realm folder, as without a selection, and keeps `firstId` so', () => {
    const result = splitOf({ id: 'Same' }, {}, [
      {
        realm: 'alpha',
        read: lists(toy('Same', 'One'), toy('same', 'Two')),
      },
    ]);

    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'alpha/same',
        firstId: 'alpha/Same',
        name: 'Two',
        message: 'another object has the same file name',
      },
    ]);
  });

  it('does not report the entries of the overrides that matched no object, as the objects that were not selected did not look for them', () => {
    const overrides = { alpha: [{ id: 'a2', overrides: { x: 1 } }] };

    const full = splitOf(undefined, { overrides });
    const selected = splitOf({ id: 'a1' }, { overrides });

    expect(full.findings).toEqual([]);
    expect(selected.findings).toEqual([
      expect.objectContaining({ kind: 'unreadable', id: 'bravo/a1' }),
    ]);
    expect(selected.findings.some(({ kind }) => kind === 'notice')).toBe(false);
  });
});

describe('readAndSplitRealmList with a selection', () => {
  const reads = () => {
    const readRealm = jest.fn(async (realm: string) =>
      lists(
        { _id: `${realm}-1`, name: 'One' },
        { _id: `${realm}-2`, name: 'Two' }
      )
    );
    const realmNames = jest.fn(async () => ['alpha', 'bravo']);
    return { readRealm, realmNames };
  };
  const pull = (
    select: unknown,
    more: Partial<Parameters<typeof readAndSplitRealmList>[0]> = {}
  ) => {
    const { readRealm, realmNames } = reads();
    return {
      readRealm,
      realmNames,
      done: readAndSplitRealmList({
        realmNames,
        readRealm,
        specOf: toySpecOf,
        keepRev: false,
        keepModifiedProperties: true,
        select: select as never,
        state: newState(),
        ...more,
      }),
    };
  };

  it('reads the same realms as the pull of every object does, with the same reads, and keeps the selected objects', async () => {
    const all = pull(undefined);
    await all.done;
    const some = pull({ name: 'Two' });

    const result = await some.done;

    expect(some.realmNames).toHaveBeenCalledTimes(1);
    expect(some.readRealm.mock.calls).toEqual(all.readRealm.mock.calls);
    expect(pathsOf(result)).toEqual([
      'realms/alpha/toys/alpha-2.json',
      'realms/bravo/toys/bravo-2.json',
    ]);
  });

  it.each([
    ['no member', {}],
    ['two members', { id: 'a', name: 'b' }],
    ['an empty id', { id: '' }],
    ['a name that is not a text', { name: 5 }],
    ['prefixes that are an empty list', { prefixes: [] }],
    ['a member that no selection has', { ids: ['a'] }],
    ['a selection that is not an object', 'a1'],
    ['null', null],
  ])(
    'refuses a selection that holds %s with one refused finding, an empty file set and no read at all',
    async (_what, select) => {
      const run = pull(select);

      const result = await run.done;

      expect(result.fileSet.files).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings).toEqual([
        { kind: 'refused', message: expect.stringContaining('selection') },
      ]);
      expect(run.realmNames).not.toHaveBeenCalled();
      expect(run.readRealm).not.toHaveBeenCalled();
    }
  );

  it.each(HOSTILE_SELECTIONS)(
    'answers %s with one refused finding that holds nothing of the caller, an empty file set and no read at all',
    async (_label, make) => {
      const run = pull(make(), { realm: 'alpha' });

      const result = await run.done;

      expect(result.fileSet.files).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings).toEqual([
        { kind: 'refused', message: expect.any(String) },
      ]);
      expect(REFUSALS).toContain(result.findings[0].message);
      expect(JSON.stringify(result)).not.toContain(CALLER_SECRET);
      expect(run.realmNames).not.toHaveBeenCalled();
      expect(run.readRealm).not.toHaveBeenCalled();
    }
  );

  it('works with the copy of the selection that it made: what the caller changes while the realms are read changes nothing', async () => {
    const select = { id: 'alpha-2' };
    const realmNames = jest.fn(async () => ['alpha', 'bravo']);
    const readRealm = jest.fn(async (realm: string) => {
      // the caller's object is changed under the pull while it reads
      select.id = 'bravo-1';
      return lists(
        { _id: `${realm}-1`, name: 'One' },
        { _id: `${realm}-2`, name: 'Two' }
      );
    });

    const result = await readAndSplitRealmList({
      realmNames,
      readRealm,
      specOf: toySpecOf,
      keepRev: false,
      keepModifiedProperties: true,
      select,
      state: newState(),
    });

    expect(pathsOf(result)).toEqual(['realms/alpha/toys/alpha-2.json']);
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'bravo/alpha-2',
        message: 'the realm has no object with this id',
      },
    ]);
  });

  it('refuses a bad selection also for the root realm of a Cloud deployment, which would be answered with a notice', async () => {
    const run = pull({}, { realm: '/' });

    const result = await run.done;

    expect(result.findings.map(({ kind }) => kind)).toEqual(['refused']);
  });

  it('answers the root realm of a Cloud deployment with its notice for a good selection, and reads nothing', async () => {
    const run = pull({ id: 'a' }, { realm: '/' });

    const result = await run.done;

    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['notice', 'root'],
    ]);
    expect(run.readRealm).not.toHaveBeenCalled();
  });
});

describe('the selected push', () => {
  const file = (id: string, name: string, more: object = {}) =>
    `${JSON.stringify({ _id: id, name, ...more })}\n`;
  const tree = {
    'realms/alpha/toys/a1.json': file('a1', 'Zion'),
    'realms/alpha/toys/a2.json': file('a2', 'Matrix'),
    'realms/alpha/toys/a3.json': file('a3', 'Zion Two'),
    'realms/bravo/toys/b1.json': file('b1', 'Zion'),
    'realms/bravo/toys/b2.json': file('b2', 'Other'),
  };
  const push = async (
    select: unknown,
    files: Record<string, string> = tree,
    more: object = {}
  ) => {
    const written: string[] = [];
    const counting = countingReader(files);
    const outcomes = await mergeAndWriteRealmList({
      reader: counting.reader,
      specOf: toySpecOf,
      select: select as never,
      state: newState(),
      write: async ({ realm, id }) => {
        written.push(`${realm}/${id}`);
      },
      ...more,
    });
    return { outcomes, written, asked: counting.asked };
  };
  const summary = (
    outcomes: { id: string; error?: Error; skipped?: string }[]
  ) =>
    outcomes.map(({ id, error, skipped }) => [
      id,
      error === undefined ? undefined : 'error',
      skipped,
    ]);

  it('writes the objects that the selection names in every realm, each as without a selection, and gives no outcome for the others', async () => {
    const { outcomes, written } = await push({ name: 'Zion' });

    expect(written).toEqual(['alpha/a1', 'bravo/b1']);
    expect(summary(outcomes)).toEqual([
      ['alpha/a1', undefined, undefined],
      ['bravo/b1', undefined, undefined],
    ]);
  });

  it('reads every file of the realms, as it does without a selection, and lists nothing else', async () => {
    const full = await push(undefined);
    const some = await push({ id: 'a1' }, tree, { realm: 'alpha' });

    expect(full.asked.read.sort()).toEqual(Object.keys(tree).sort());
    expect(some.asked.read.sort()).toEqual([
      'realms/alpha/toys/a1.json',
      'realms/alpha/toys/a2.json',
      'realms/alpha/toys/a3.json',
    ]);
    expect(some.asked.listed).toEqual(['realms/alpha/toys']);
    expect(some.written).toEqual(['alpha/a1']);
  });

  it('selects by prefixes, and says nothing for a realm in which no name starts with one', async () => {
    const { outcomes, written } = await push({ prefixes: ['Zion', 'Mat'] });

    expect(written).toEqual(['alpha/a1', 'alpha/a2', 'alpha/a3', 'bravo/b1']);
    expect(outcomes).toHaveLength(4);
    const none = await push({ prefixes: ['Nothing'] });
    expect(none.outcomes).toEqual([]);
    expect(none.written).toEqual([]);
  });

  it('matches the object as the file holds it once its placeholders are filled, and not the text of the file', async () => {
    const state = newState();
    state.setEnv('WHO', 'Filled');
    const written: string[] = [];

    const outcomes = await mergeAndWriteRealmList({
      reader: readerOf({
        'realms/alpha/toys/a1.json': file('a1', '${WHO}'),
        'realms/alpha/toys/a2.json': file('a2', 'Other'),
      }),
      specOf: toySpecOf,
      select: { name: 'Filled' },
      state,
      write: async ({ id }) => {
        written.push(id);
      },
    });

    expect(written).toEqual(['a1']);
    expect(summary(outcomes)).toEqual([['alpha/a1', undefined, undefined]]);
  });

  it('says in a realm that has no file with the id or the name, and no file that failed, one error outcome with the realm folder for its id', async () => {
    const byId = await push({ id: 'b1' });
    const byName = await push({ name: 'Other' });

    expect(summary(byId.outcomes)).toEqual([
      ['alpha', 'error', undefined],
      ['bravo/b1', undefined, undefined],
    ]);
    expect(byId.outcomes[0].error?.message).toBe(
      'No file of the realm holds the object that was selected.'
    );
    expect(summary(byName.outcomes)).toEqual([
      ['alpha', 'error', undefined],
      ['bravo/b2', undefined, undefined],
    ]);
    expect(byId.written).toEqual(['bravo/b1']);
  });

  it('says it for a realm that was asked for and has no folder, and for a folder without files', async () => {
    const none = await push({ id: 'x' }, tree, { realm: 'zion' });

    expect(summary(none.outcomes)).toEqual([['zion', 'error', undefined]]);
    expect(none.written).toEqual([]);
  });

  describe('a file that cannot be used', () => {
    const broken = {
      ...tree,
      'realms/alpha/toys/a0-no-id.json': '{ "name": "No id" }\n',
      'realms/alpha/toys/a9-list.json': '[]\n',
    };

    it('keeps its error when no file holds the selected object: whose it is, nobody can tell, and the realm is not said to lack the object', async () => {
      const { outcomes, written } = await push({ id: 'zz' }, broken, {
        realm: 'alpha',
      });

      expect(summary(outcomes)).toEqual([
        ['realms/alpha/toys/a0-no-id.json', 'error', undefined],
        ['realms/alpha/toys/a9-list.json', 'error', undefined],
      ]);
      expect(written).toEqual([]);
    });

    it('is left alone when the selected object is in another file of the realm: its outcome is skipped, has no error, and the id is its path', async () => {
      const { outcomes, written } = await push({ id: 'a2' }, broken, {
        realm: 'alpha',
      });

      expect(summary(outcomes)).toEqual([
        ['alpha/a2', undefined, undefined],
        ['realms/alpha/toys/a0-no-id.json', undefined, expect.any(String)],
        ['realms/alpha/toys/a9-list.json', undefined, expect.any(String)],
      ]);
      expect(outcomes[1].error).toBeUndefined();
      expect(outcomes[1].skipped).toBe(
        'the file cannot be used, and the object that was selected is in another file of its realm, so this one is left alone'
      );
      expect(written).toEqual(['alpha/a2']);
    });

    it('is left alone by a selection by prefix that finds an object in another file, and is not an error either', async () => {
      const { outcomes } = await push({ prefixes: ['Mat'] }, broken, {
        realm: 'alpha',
      });

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(outcomes.filter(({ skipped }) => skipped)).toHaveLength(2);
    });

    it('is an error in a realm in which a selection by prefix found nothing, as it is in every realm that has no selected object', async () => {
      const { outcomes } = await push({ prefixes: ['Nothing'] }, broken, {
        realm: 'alpha',
      });

      expect(summary(outcomes)).toEqual([
        ['realms/alpha/toys/a0-no-id.json', 'error', undefined],
        ['realms/alpha/toys/a9-list.json', 'error', undefined],
      ]);
    });

    it('does not hide the error of the file that holds the selected object: it is the outcome of that object, and the other broken files are left alone', async () => {
      const files = {
        ...broken,
        'realms/alpha/toys/a5.json': file('a5', 'Fails', { x: 1 }),
      };
      const reader = readerOf(files);
      const specWithText: RealmSpecOf = (parameters) => ({
        ...toySpecOf(parameters),
        companions: {
          ownedFolders: [],
          planOf: (entry) => ({ object: entry, files: [] }),
          readTexts: async ({ object }) => {
            if (object.name === 'Fails') {
              throw new FrodoError('the text of the object is not there');
            }
          },
        },
      });

      const outcomes = await mergeAndWriteRealmList({
        reader,
        specOf: specWithText,
        select: { id: 'a5' },
        realm: 'alpha',
        state: newState(),
        write: async () => {
          throw new Error('nothing is written');
        },
      });

      // the outcomes are in the order of the ids, and the id of a file that cannot be used is its path
      expect(summary(outcomes)).toEqual([
        ['realms/alpha/toys/a0-no-id.json', undefined, expect.any(String)],
        ['realms/alpha/toys/a5.json', 'error', undefined],
        ['realms/alpha/toys/a9-list.json', undefined, expect.any(String)],
      ]);
      expect(everythingOf(outcomes[1].error)).toContain(
        'the text of the object is not there'
      );
    });
  });

  describe('files that hold one id', () => {
    const twins = {
      'realms/alpha/toys/a-first.json': file('x', 'One'),
      'realms/alpha/toys/b-second.json': file('x', 'One again'),
      'realms/alpha/toys/c-case.json': file('X', 'One in case'),
      'realms/alpha/toys/d-other.json': file('y', 'Other'),
    };

    it('writes the first of two selected files with one id and gives the later one an error that names the path of the first, and no id', async () => {
      const { outcomes, written } = await push({ id: 'x' }, twins, {
        realm: 'alpha',
      });

      expect(written).toEqual(['alpha/x']);
      expect(summary(outcomes)).toEqual([
        ['realms/alpha/toys/b-second.json', 'error', undefined],
        ['alpha/x', undefined, undefined],
      ]);
      expect(everythingOf(outcomes[0].error)).toContain(
        'holds the same _id as the file realms/alpha/toys/a-first.json'
      );
      expect(everythingOf(outcomes[0].error)).not.toContain('only in case');
    });

    it('does not count a file of an object that was not selected as the holder of an id: only the files of the selected objects are compared', async () => {
      const { outcomes, written } = await push({ name: 'One again' }, twins, {
        realm: 'alpha',
      });

      expect(written).toEqual(['alpha/x']);
      expect(summary(outcomes)).toEqual([['alpha/x', undefined, undefined]]);
    });

    it('refuses the later of two selected files whose ids differ only in case, as it does without a selection', async () => {
      const { outcomes, written } = await push(
        { prefixes: ['One in', 'One a'] },
        twins,
        { realm: 'alpha' }
      );

      expect(written).toEqual(['alpha/x']);
      expect(summary(outcomes).map(([id, error]) => [id, error])).toEqual([
        ['realms/alpha/toys/c-case.json', 'error'],
        ['alpha/x', undefined],
      ]);
      expect(everythingOf(outcomes[0].error)).toContain(
        'differs from the _id of the file realms/alpha/toys/b-second.json only in case'
      );
    });
  });

  describe('a selection that is refused', () => {
    it.each([
      ['no member', {}],
      ['two members', { id: 'a', name: 'b' }],
      ['an empty name', { name: '' }],
      ['an empty list of prefixes', { prefixes: [] }],
      ['a member that no selection has', { ids: ['a'] }],
      ['null', null],
    ])(
      'throws for %s before the reader is asked for anything',
      async (_what, select) => {
        const counting = countingReader(tree);
        const write = jest.fn(async () => undefined);

        await expect(
          mergeAndWriteRealmList({
            reader: counting.reader,
            specOf: toySpecOf,
            select: select as never,
            state: newState(),
            write,
          })
        ).rejects.toThrow(FrodoError);

        expect(counting.asked).toEqual({ read: [], listed: [] });
        expect(write).not.toHaveBeenCalled();
      }
    );

    it('says what is wrong in words that hold nothing of what was given', async () => {
      const error = await mergeAndWriteRealmList({
        reader: readerOf(tree),
        specOf: toySpecOf,
        select: { id: SECRET, name: SECRET } as never,
        state: newState(),
        write: async () => undefined,
      }).catch((caught: unknown) => caught);

      expect((error as Error).message).toBe(
        'The selection has to hold exactly one member: it can hold one of the members id, name and prefixes.'
      );
      expect(everythingOf(error)).not.toContain(SECRET);
    });

    it.each(HOSTILE_SELECTIONS)(
      'throws a FrodoError with a fixed sentence for %s, before the reader is asked for anything',
      async (_label, make) => {
        const counting = countingReader(tree);
        const write = jest.fn(async () => undefined);

        const error = await mergeAndWriteRealmList({
          reader: counting.reader,
          specOf: toySpecOf,
          select: make() as never,
          state: newState(),
          write,
        }).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(FrodoError);
        expect(REFUSALS).toContain(
          (error as Error).message
            .replace(/\.$/, '')
            .replace(/^./, (first) => first.toLowerCase())
        );
        expect(everythingOf(error)).not.toContain(CALLER_SECRET);
        expect(counting.asked).toEqual({ read: [], listed: [] });
        expect(write).not.toHaveBeenCalled();
      }
    );

    it('works with the copy of the selection that it made: what the caller changes while the files are listed changes nothing', async () => {
      const select = { id: 'a1' };
      const counting = countingReader(tree);
      const reader = {
        ...counting.reader,
        listDirectory: async (path: string) => {
          // the caller's object is changed under the push while it lists
          select.id = 'b1';
          return counting.reader.listDirectory(path);
        },
      };
      const written: string[] = [];

      await mergeAndWriteRealmList({
        reader,
        specOf: toySpecOf,
        select,
        state: newState(),
        write: async ({ realm, id }) => {
          written.push(`${realm}/${id}`);
        },
      });

      expect(written).toEqual(['alpha/a1']);
    });

    it('is checked by mergeRealmList too, which reads the files for a caller that does not write', async () => {
      const counting = countingReader(tree);

      await expect(
        mergeRealmList({
          reader: counting.reader,
          specOf: toySpecOf,
          select: {} as never,
          state: newState(),
        })
      ).rejects.toThrow(FrodoError);

      expect(counting.asked).toEqual({ read: [], listed: [] });
    });
  });
});

describe('every function of the engine that takes a selection, given none, with a `select` in Object.prototype', () => {
  const objects = [
    { _id: 'a', name: 'Zion' },
    { _id: 'b', name: 'Matrix' },
  ];
  const file = (id: string, name: string) =>
    `${JSON.stringify({ _id: id, name })}\n`;
  const tree = {
    'realms/alpha/toys/a.json': file('a', 'Zion'),
    'realms/alpha/toys/b.json': file('b', 'Matrix'),
  };
  /** Each call has no `select` of its own, as the code of every type that does not narrow calls it. */
  const calls: [string, () => Promise<unknown> | unknown][] = [
    [
      'splitList',
      () =>
        splitList({
          folder: 'realms/alpha/toys',
          idPrefix: '',
          type: { key: 'toys', secrets: 'none' as const },
          objects,
          keepRev: false,
          keepModifiedProperties: true,
        }),
    ],
    [
      'splitRealmList',
      () =>
        splitRealmList({
          answers: [{ realm: 'alpha', read: lists(...objects) }],
          specOf: toySpecOf,
          keepRev: false,
          keepModifiedProperties: true,
        }),
    ],
    [
      'readAndSplitRealmList',
      () =>
        readAndSplitRealmList({
          realmNames: async () => ['alpha'],
          readRealm: async () => lists(...objects),
          specOf: toySpecOf,
          keepRev: false,
          keepModifiedProperties: true,
          state: newState(),
        }),
    ],
    [
      'mergeList',
      () =>
        mergeList({
          folder: 'realms/alpha/toys',
          idPrefix: '',
          type: { key: 'toys', secrets: 'none' as const },
          reader: readerOf(tree),
          state: newState(),
        }),
    ],
    [
      'mergeRealmList',
      () =>
        mergeRealmList({
          reader: readerOf(tree),
          specOf: toySpecOf,
          state: newState(),
        }),
    ],
    [
      'mergeAndWriteRealmList',
      async () => {
        const written: string[] = [];
        const outcomes = await mergeAndWriteRealmList({
          reader: readerOf(tree),
          specOf: toySpecOf,
          state: newState(),
          write: async ({ realm, id }) => {
            written.push(`${realm}/${id}`);
          },
        });
        return { outcomes, written };
      },
    ],
  ];

  it.each(calls)(
    '%s does what it does without the member, and a selection that the prototype holds selects nothing',
    async (_name, call) => {
      const expected = await call();

      const polluted = await withPolluted(
        'select',
        { id: 'zz-polluted' },
        async () => call()
      );
      const emptied = await withPolluted('select', {}, async () => call());

      expect(polluted).toEqual(expected);
      expect(emptied).toEqual(expected);
      // the answer is the whole list, the later object included
      expect(JSON.stringify(expected)).toMatch(/Matrix|alpha\/b/);
    }
  );
});

describe('a member that the engine sets on its own results, in Object.prototype', () => {
  const file = (id: string, name: string) =>
    `${JSON.stringify({ _id: id, name })}\n`;
  // two realms; alpha has a file that cannot be used (no id) next to the good ones
  const tree = {
    'realms/alpha/toys/a0-no-id.json': '{ "name": "No id" }\n',
    'realms/alpha/toys/a1.json': file('a1', 'Zion'),
    'realms/alpha/toys/a2.json': file('a2', 'Matrix'),
    'realms/bravo/toys/b1.json': file('b1', 'Zion'),
  };
  // made before any name is put on the prototype: `Object.defineProperty` reads `value` of its descriptor, so it could not make them then
  const getterAsId = Object.defineProperty({}, 'id', {
    get: () => 'a1',
    enumerable: true,
  });
  const getterInList = {
    prefixes: Object.defineProperty(['Zion'], '0', {
      get: () => 'Zion',
      enumerable: true,
    }),
  };
  const push = async (select: unknown, realm?: string) => {
    const written: string[] = [];
    const outcomes = await mergeAndWriteRealmList({
      reader: readerOf(tree),
      realm,
      specOf: toySpecOf,
      select: select as never,
      state: newState(),
      write: async ({ realm: r, id }) => {
        written.push(`${r}/${id}`);
      },
    }).catch((caught: unknown) => (caught as Error).message);
    return { outcomes, written };
  };
  const pull = async (select: unknown) =>
    readAndSplitRealmList({
      realmNames: async () => ['alpha', 'bravo'],
      readRealm: async (realm) =>
        lists(
          ...(realm === 'alpha'
            ? [
                { _id: 'a1', name: 'Zion' },
                { _id: 'a2', name: 'Matrix' },
              ]
            : [{ _id: 'b1', name: 'Zion' }])
        ),
      specOf: toySpecOf,
      keepRev: false,
      keepModifiedProperties: true,
      select: select as never,
      state: newState(),
    });
  const merge = async (select: unknown) =>
    mergeRealmList({
      reader: readerOf(tree),
      specOf: toySpecOf,
      select: select as never,
      state: newState(),
    }).catch((caught: unknown) => (caught as Error).message);
  const scenarios: [string, () => Promise<unknown>][] = [
    ['a push of every object', () => push(undefined)],
    ['a push of every object of one realm', () => push(undefined, 'alpha')],
    [
      'a push of an id, with a file that cannot be used next to it',
      () => push({ id: 'a2' }, 'alpha'),
    ],
    [
      'a push of a name, with a file that cannot be used next to it',
      () => push({ name: 'Zion' }),
    ],
    [
      'a push of prefixes, with a file that cannot be used next to it',
      () => push({ prefixes: ['Mat'] }),
    ],
    [
      'a push of an id that no file holds, in a realm with a file that cannot be used',
      () => push({ id: 'zz' }, 'alpha'),
    ],
    [
      'a push of an id that no file holds, in realms without one',
      () => push({ id: 'zz' }, 'bravo'),
    ],
    ['a push of a name that no file holds', () => push({ name: 'Nobody' })],
    ['a push with a selection that is refused', () => push({})],
    ['a push with a selection that is not an object', () => push('a1')],
    ['a push with a getter as the id', () => push(getterAsId)],
    ['a push with a list that holds a getter', () => push(getterInList)],
    ['the files of a selection of an id', () => merge({ id: 'a2' })],
    [
      'the files of a selection of an id that no file holds',
      () => merge({ id: 'zz' }),
    ],
    ['the files of a selection that is refused', () => merge({ ids: ['a1'] })],
    ['a pull of an id', () => pull({ id: 'a2' })],
    ['a pull of a name that no object has', () => pull({ name: 'Nobody' })],
    ['a pull of prefixes', () => pull({ prefixes: ['Zi'] })],
    ['a pull with a selection that is refused', () => pull({})],
    ['a pull with a selection that is not an object', () => pull(null)],
    ['a pull with a getter as the id', () => pull(getterAsId)],
    ['a pull with a list that holds a getter', () => pull(getterInList)],
  ];

  const kinds: [string, () => unknown][] = [
    ['a text', () => 'POLLUTED-TEXT'],
    ['true', () => true],
    ['a list', () => ['Zion']],
    [
      'an object that looks like a selection',
      () => ({ id: 'a1', name: 'Zion', prefixes: ['Zion'] }),
    ],
  ];
  const polluters = [
    'value',
    'skipped',
    'selected',
    'refusal',
    'id',
    'name',
    'prefixes',
    'select',
    'selector',
  ].flatMap((name) =>
    kinds.flatMap(([kind, make]) =>
      [false, true].map((enumerable) => [name, kind, make, enumerable] as const)
    )
  );

  it.each(polluters)(
    'with `%s` set to %s (enumerable: %p), every push, pull and read of the files gives what it gives without it',
    async (name, _kind, make, enumerable) => {
      for (const [label, run] of scenarios) {
        const clean = await run();
        const polluted = await withPolluted(name, make(), run, enumerable);

        expect([label, polluted]).toEqual([label, clean]);
      }
    }
  );

  // `object` and `error` are read by the engine at other places too, as on main (a read that holds an object and a read that holds an error are told apart by them): the decisions that the selection adds are pinned on the reads themselves
  it.each(
    ['object', 'error', 'selected'].flatMap((name) =>
      [false, true].map((enumerable) => [name, enumerable] as const)
    )
  )(
    'decides for a read of a file from what the read holds itself, with `%s` in Object.prototype (enumerable: %p)',
    async (name, enumerable) => {
      const read = (own: Record<string, unknown>) =>
        ({ path: 'realms/alpha/toys/a.json', ...own }) as never;
      const decisions = () => ({
        failed: [
          isFoundRead(read({ error: new Error('no') })),
          isUnattributedFailure(read({ error: new Error('no') })),
        ],
        failedAndSelected: [
          isFoundRead(read({ error: new Error('no'), selected: true })),
          isUnattributedFailure(
            read({ error: new Error('no'), selected: true })
          ),
        ],
        good: [
          isFoundRead(read({ object: { _id: 'a' } })),
          isUnattributedFailure(read({ object: { _id: 'a' } })),
        ],
        nothing: [isFoundRead(read({})), isUnattributedFailure(read({}))],
      });
      const clean = decisions();
      const polluted = await withPolluted(
        name,
        name === 'selected' ? true : 'POLLUTED-TEXT',
        decisions,
        enumerable
      );

      expect(clean).toEqual({
        failed: [false, true],
        failedAndSelected: [true, false],
        good: [true, false],
        nothing: [false, false],
      });
      expect(polluted).toEqual(clean);
    }
  );

  it('has a file that was left alone, and the error of one that was not, as the engine set them: the scenarios do show both', async () => {
    const left = (await push({ id: 'a2' }, 'alpha')).outcomes as {
      id: string;
      skipped?: string;
      error?: Error;
    }[];
    const kept = (await push({ id: 'zz' }, 'alpha')).outcomes as {
      id: string;
      skipped?: string;
      error?: Error;
    }[];

    expect(left.filter((o) => Object.hasOwn(o, 'skipped'))).toHaveLength(1);
    expect(kept.filter((o) => Object.hasOwn(o, 'error'))).toHaveLength(1);
    expect(kept.filter((o) => Object.hasOwn(o, 'skipped'))).toHaveLength(0);
  });
});

describe('an object that has no name, with a `name` in Object.prototype', () => {
  const entries = [{ _id: 'nameless' }, { _id: 'named', name: 'Other' }];
  const files = {
    'realms/alpha/toys/nameless.json': `${JSON.stringify({ _id: 'nameless' })}\n`,
    'realms/alpha/toys/named.json': `${JSON.stringify({ _id: 'named', name: 'Other' })}\n`,
  };
  const selections = [
    ['by name', { name: 'polluted-name' }],
    ['by prefixes', { prefixes: ['polluted'] }],
  ] as const;

  it.each(selections)(
    'is not selected %s by the name that the prototype holds: a pull gives no file, an object without a name is no object that a name selects',
    async (_how, select) => {
      const result = await withPolluted('name', 'polluted-name', async () =>
        splitList({
          folder: 'realms/alpha/toys',
          idPrefix: '',
          type: { key: 'toys', secrets: 'none' as const },
          objects: entries,
          keepRev: false,
          keepModifiedProperties: true,
          select,
        })
      );

      expect(pathsOf(result)).toEqual([]);
      expect(result.findings).toEqual([]);
    }
  );

  it('gives the finding about an entry that has no name no name, whatever Object.prototype holds', async () => {
    const result = await withPolluted('name', 'polluted-name', async () =>
      splitList({
        folder: 'realms/alpha/toys',
        idPrefix: '',
        type: { key: 'toys', secrets: 'none' as const },
        objects: [{ _id: '../nameless' }, { _id: 'named', name: 'Other' }],
        keepRev: false,
        keepModifiedProperties: true,
        select: { id: '../nameless' },
      })
    );

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      kind: 'refused',
      id: '../nameless',
    });
    expect(Object.hasOwn(result.findings[0], 'name')).toBe(false);
  });

  it.each(selections)(
    'is not selected %s by the name that the prototype holds: a push finds no file for it',
    async (how, select) => {
      const written: string[] = [];

      const outcomes = await withPolluted('name', 'polluted-name', async () =>
        mergeAndWriteRealmList({
          reader: readerOf(files),
          specOf: toySpecOf,
          select,
          state: newState(),
          write: async ({ realm, id }) => {
            written.push(`${realm}/${id}`);
          },
        })
      );

      expect(written).toEqual([]);
      // a name that no file holds is an error of the realm, as it is for an object that is not there; a prefix that matches nothing is not
      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual(how === 'by name' ? [['alpha', true]] : []);
    }
  );
});

describe('mergeList with a selection', () => {
  const file = (id: string, name: string) =>
    `${JSON.stringify({ _id: id, name })}\n`;
  const files = {
    'realms/alpha/toys/a.json': file('a', 'Zion'),
    'realms/alpha/toys/b.json': file('b', 'Matrix'),
    'realms/alpha/toys/c.json': '{ "name": "No id" }\n',
  };
  const merge = (select: Parameters<typeof isSelected>[0] | undefined) => {
    const readTexts = jest.fn(async () => undefined);
    return {
      readTexts,
      done: mergeList({
        folder: 'realms/alpha/toys',
        idPrefix: '',
        type: { key: 'toys', secrets: 'none' as const },
        reader: readerOf(files),
        state: newState(),
        companions: {
          ownedFolders: [],
          planOf: () => ({ refused: '' }),
          readTexts,
        },
        select,
      }),
    };
  };

  it('has a result for every file without a selection, and reads the texts of every object', async () => {
    const run = merge(undefined);

    const reads = await run.done;

    expect(reads.map((read) => [read.id, read.error === undefined])).toEqual([
      ['a', true],
      ['b', true],
      ['realms/alpha/toys/c.json', false],
    ]);
    expect(run.readTexts).toHaveBeenCalledTimes(2);
    expect(reads.some((read) => 'selected' in read)).toBe(false);
  });

  it('has a result for the files of the selected objects and for the files that cannot be used, and reads the texts of the selected objects only', async () => {
    const run = merge({ name: 'Matrix' });

    const reads = await run.done;

    expect(reads.map((read) => [read.id, read.error === undefined])).toEqual([
      ['b', true],
      ['realms/alpha/toys/c.json', false],
    ]);
    expect(run.readTexts).toHaveBeenCalledTimes(1);
    // a file that cannot be used is not about the selected object, as far as anybody can tell
    expect(reads[1].selected).toBeUndefined();
  });

  it('marks the error of a selected object that failed after it was matched', async () => {
    const readTexts = jest.fn(async () => {
      throw new FrodoError('no text');
    });

    const reads = await mergeList({
      folder: 'realms/alpha/toys',
      idPrefix: '',
      type: { key: 'toys', secrets: 'none' as const },
      reader: readerOf(files),
      state: newState(),
      companions: {
        ownedFolders: [],
        planOf: () => ({ refused: '' }),
        readTexts,
      },
      select: { id: 'a' },
    });

    expect(reads.map((read) => [read.id, read.selected])).toEqual([
      ['realms/alpha/toys/a.json', true],
      ['realms/alpha/toys/c.json', undefined],
    ]);
  });
});

describe('the check of the ESVs of a selected push', () => {
  const NAMING = (id: string, name: string, esv: string) =>
    `${JSON.stringify({ _id: id, name, note: `&{esv.${esv}}` })}\n`;
  const tree = {
    'realms/alpha/toys/a1.json': NAMING('a1', 'Zion', 'zion.known'),
    'realms/alpha/toys/a2.json': NAMING('a2', 'Matrix', 'matrix.missing'),
  };
  const tenant = () =>
    routedTenant(
      { ...(esvListRoutes(['esv-zion-known']) as never) },
      { scope: SCOPE_WITH_ESV_READ }
    );
  const esvReads = (t: ReturnType<typeof tenant>) =>
    t.requests().filter(({ path }) => path.startsWith('/environment/'));

  it('checks the object that is selected before it is written: an object that names an ESV that the tenant does not have is refused, and nothing is written', async () => {
    const t = tenant();
    const write = jest.fn(async () => undefined);

    const outcomes = await mergeAndWriteRealmList({
      reader: readerOf(tree),
      specOf: toySpecOf,
      select: { id: 'a2' },
      state: t.state,
      write,
    });

    expect(write).not.toHaveBeenCalled();
    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/a2', true],
    ]);
    expect(everythingOf(outcomes[0].error)).toContain(
      'ESV_PLACEHOLDER_UNRESOLVED'
    );
    expect(esvReads(t).length).toBeGreaterThan(0);
  });

  it('writes the selected object whose ESV exists, and does not check or write the object that names one that does not, because it was not selected', async () => {
    const t = tenant();
    const written: string[] = [];

    const outcomes = await mergeAndWriteRealmList({
      reader: readerOf(tree),
      specOf: toySpecOf,
      select: { id: 'a1' },
      state: t.state,
      write: async ({ id }) => {
        written.push(id);
      },
    });

    expect(written).toEqual(['a1']);
    expect(outcomes).toEqual([{ id: 'alpha/a1' }]);
  });

  it('sends no request for the ESVs when the only object that names one is not selected', async () => {
    const t = tenant();

    await mergeAndWriteRealmList({
      reader: readerOf({
        ...tree,
        'realms/alpha/toys/a3.json': `${JSON.stringify({ _id: 'a3', name: 'Plain' })}\n`,
      }),
      specOf: toySpecOf,
      select: { id: 'a3' },
      state: t.state,
      write: async () => undefined,
    });

    expect(esvReads(t)).toEqual([]);
  });

  it('refuses a selected object when the ESVs of the tenant cannot be read, as it does without a selection', async () => {
    const t = routedTenant(
      { 'GET /environment/*': { status: 500, data: {} } },
      { scope: SCOPE_WITH_ESV_READ }
    );
    const write = jest.fn(async () => undefined);

    const outcomes = await mergeAndWriteRealmList({
      reader: readerOf(tree),
      specOf: toySpecOf,
      select: { id: 'a1' },
      state: t.state,
      write,
    });

    expect(write).not.toHaveBeenCalled();
    expect(everythingOf(outcomes[0].error)).toContain(
      'ESV_PLACEHOLDER_UNVERIFIED'
    );
  });
});

describe('a type that takes the id only (the services)', () => {
  const ID_ONLY = ['id'] as const;

  it('takes an id, and refuses a name and prefixes with a fixed sentence that says what it takes', () => {
    expect(checkSelector({ id: 'a' }, ID_ONLY)).toEqual({
      selector: { id: 'a' },
    });
    for (const select of [{ name: 'a' }, { prefixes: ['a'] }]) {
      expect(checkSelector(select, ID_ONLY)).toEqual({
        refusal:
          'the selection has a member that this type does not take: it can hold the member id',
      });
    }
    expect(checkSelector({ ids: ['a'] }, ID_ONLY)).toEqual({
      refusal:
        'the selection has a member that no selection has: it can hold the member id',
    });
    expect(checkSelector({}, ID_ONLY)).toEqual({
      refusal:
        'the selection has to hold exactly one member: it can hold the member id',
    });
    expect(checkSelector({ id: '' }, ID_ONLY)).toEqual({
      refusal: 'the id of the selection is not a text that is not empty',
    });
  });

  it('says it in the same words in the answer of a pull and in the error of a push, which has a capital letter and a full stop', () => {
    const { selector, refused } = selectionOfPull(
      { select: { name: 'a' } },
      ID_ONLY
    );

    expect(selector).toBeUndefined();
    expect(refused?.findings).toEqual([
      {
        kind: 'refused',
        message:
          'the selection has a member that this type does not take: it can hold the member id',
      },
    ]);
    expect(() => selectorOrThrow({ name: 'a' }, ID_ONLY)).toThrow(
      'The selection has a member that this type does not take: it can hold the member id.'
    );
  });
});

describe('the entries of an answer that a selection names', () => {
  it('names an entry by its own `_id` and its own `name`, and none by a member of Object.prototype', async () => {
    expect(isSelectedEntry({ id: 'a' }, { _id: 'a' })).toBe(true);
    expect(isSelectedEntry({ name: 'N' }, { _id: 'b', name: 'N' })).toBe(true);
    expect(isSelectedEntry({ id: 'a' }, { _id: 'b' })).toBe(false);
    for (const entry of [null, 7, 'a', ['a']]) {
      expect(isSelectedEntry({ id: 'a' }, entry)).toBe(false);
    }
    await withPolluted('_id', 'a', () => {
      expect(isSelectedEntry({ id: 'a' }, {})).toBe(false);
      expect(isSelectedEntry({ id: 'a' }, { _id: 'a' })).toBe(true);
    });
    await withPolluted('name', 'N', () => {
      expect(isSelectedEntry({ name: 'N' }, { _id: 'b' })).toBe(false);
    });
  });

  it('is told by a realm that was read and has none that it has none, by id and by name and not by prefix', () => {
    const entries = [{ _id: 'a', name: 'A' }];

    expect(notFoundInRealm({ id: 'a' }, 'alpha', entries)).toBeUndefined();
    expect(notFoundInRealm({ name: 'A' }, 'alpha', entries)).toBeUndefined();
    expect(notFoundInRealm({ id: 'x' }, 'alpha', entries)).toEqual({
      kind: 'unreadable',
      id: 'alpha/x',
      message: 'the realm has no object with this id',
    });
    expect(notFoundInRealm({ name: 'X' }, 'alpha', entries)).toEqual({
      kind: 'unreadable',
      name: 'X',
      message: 'the realm has no object with this name (in the realm alpha)',
    });
    expect(
      notFoundInRealm({ prefixes: ['x'] }, 'alpha', entries)
    ).toBeUndefined();
  });
});

describe('settleSelectionOfRealm for a type whose reads hold a `service`', () => {
  const failed = { id: 'p/b.json', path: 'p/b.json', error: new Error('no') };
  const good = { id: 'a', path: 'p/a.json', service: {} };

  it('finds the selected service by the `service` that a read holds itself, and leaves a file that cannot be used alone', () => {
    const lists = [{ reads: [failed, good] }];

    expect(
      settleSelectionOfRealm(lists, { id: 'a' }, 'service')
    ).toBeUndefined();
    expect(lists[0].reads.map((read: any) => read.skipped)).toEqual([
      expect.stringContaining('left alone'),
      undefined,
    ]);
  });

  it('has an error for a realm in which no read holds the service, and none when a file cannot be used or the selection is by prefix', () => {
    expect(
      settleSelectionOfRealm([{ reads: [] }], { id: 'a' }, 'service')?.message
    ).toBe('No file of the realm holds the object that was selected.');
    expect(
      settleSelectionOfRealm([{ reads: [failed] }], { id: 'a' }, 'service')
    ).toBeUndefined();
    expect(
      settleSelectionOfRealm([{ reads: [] }], { prefixes: ['a'] }, 'service')
    ).toBeUndefined();
  });

  it('is not made to find a service by a `service` in Object.prototype, nor by an `object`', async () => {
    for (const name of ['service', 'object', 'selected']) {
      await withPolluted(name, {}, () => {
        const lists = [{ reads: [failed] }];

        expect(
          settleSelectionOfRealm(lists, { id: 'a' }, 'service')
        ).toBeUndefined();
        expect(lists[0].reads).toEqual([failed]);
        expect(
          settleSelectionOfRealm([{ reads: [] }], { id: 'a' }, 'service')
        ).toBeInstanceOf(FrodoError);
      });
    }
  });
});
