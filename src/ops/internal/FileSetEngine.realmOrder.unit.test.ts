/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/FileSetEngine.realmOrder
 *
 * The order in which a push visits the realms of a file set (`realmsOfTree` and `realmOrderOf` in
 * `src/ops/internal/FileSetEngine.ts`): the order of the names of the realms, in which the root realm (`/`) comes first, or the
 * order of the names of the folders below `realms`, in which the folder `root` comes where its name puts it. Both are ordinal.
 * What the pushes do with it is in `FileSetSelect.themesServices.unit.test.ts`.
 *
 * Hermetic: a reader over memory, no tenant, no recording.
 */
import { readerOf } from '../../test/utils/FileSetTestKit';
import { type FileSetReader } from '../../utils/FileSetUtils';
import { FrodoError } from '../FrodoError';
import { realmOrderOf, realmsOfTree } from './FileSetEngine';

/** A file set that has these folders below `realms`, and one file there, which is no realm. */
const treeOf = (...folders: string[]): FileSetReader => ({
  readFile: async () => undefined,
  listDirectory: async (path) =>
    path === 'realms'
      ? [
          { name: 'readme.txt', isDirectory: false },
          ...folders.map((name) => ({ name, isDirectory: true })),
        ]
      : undefined,
});

describe('realmsOfTree', () => {
  it('lists the realms in the order of their names by default, the root realm first, and so when asked for it', async () => {
    const reader = treeOf('root', 'bravo', 'alpha');

    expect(await realmsOfTree(reader)).toEqual(['/', 'alpha', 'bravo']);
    expect(await realmsOfTree(reader, 'realm-name')).toEqual([
      '/',
      'alpha',
      'bravo',
    ]);
  });

  it('lists the realms in the order of the names of their folders when asked for, in which the folder `root` comes after `bravo`', async () => {
    const reader = treeOf('root', 'bravo', 'alpha');

    expect(await realmsOfTree(reader, 'folder-name')).toEqual([
      'alpha',
      'bravo',
      '/',
    ]);
  });

  it('compares the names as they are in both orders: no case is folded and no form of Unicode is changed', async () => {
    const reader = treeOf('b', 'B', '_', 'a', 'é', 'é', 'z');

    const expected = ['B', '_', 'a', 'b', 'e\u0301', 'z', 'é'];
    expect(await realmsOfTree(reader, 'realm-name')).toEqual(expected);
    expect(await realmsOfTree(reader, 'folder-name')).toEqual(expected);
  });

  it('has no realm for a file set without the folder, and ignores a file below it', async () => {
    expect(await realmsOfTree(readerOf({}))).toEqual([]);
    expect(await realmsOfTree(readerOf({}), 'folder-name')).toEqual([]);
    expect(await realmsOfTree(treeOf())).toEqual([]);
  });
});

describe('realmOrderOf', () => {
  it.each([
    ['not there', {}, undefined],
    ['undefined', { realmOrder: undefined }, undefined],
    ['realm-name', { realmOrder: 'realm-name' }, 'realm-name'],
    ['folder-name', { realmOrder: 'folder-name' }, 'folder-name'],
  ])('is what the options hold themselves: %s', (_what, options, expected) => {
    expect(realmOrderOf(options)).toBe(expected);
  });

  it.each([
    ['null', null],
    ['an empty text', ''],
    ['another case', 'Folder-Name'],
    ['a text with a blank', 'folder-name '],
    ['a number', 1],
    ['a list', ['folder-name']],
    ['an object', { toString: () => 'folder-name' }],
  ])('refuses %s with a fixed sentence', (_what, value) => {
    let thrown: unknown;
    try {
      realmOrderOf({ realmOrder: value });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(FrodoError);
    expect((thrown as Error).message).toBe(
      'The order of the realms is not one of realm-name and folder-name.'
    );
  });

  it('refuses a getter without calling it, and ignores a member that only the prototype chain holds', () => {
    let called = false;
    const options = Object.defineProperty({}, 'realmOrder', {
      enumerable: true,
      get() {
        called = true;
        return 'folder-name';
      },
    });

    expect(() => realmOrderOf(options)).toThrow(FrodoError);
    expect(called).toBe(false);
    expect(
      realmOrderOf(Object.create({ realmOrder: 'folder-name' }))
    ).toBeUndefined();
  });
});
