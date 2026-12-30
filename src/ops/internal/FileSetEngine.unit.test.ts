/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/FileSetEngine
 *
 * The engine of a pull to a file set and a push from one (`src/ops/internal/FileSetEngine.ts`): the parts that do not
 * depend on the configuration type. There is one `describe` for each function. A file set is read from memory
 * (`createMemoryFileSetReader`) and a state is made up, so nothing here touches a tenant, a file or the real home.
 *
 * The functions were written for the command line first; the rows that come from there are the cases that command had:
 * the root realm of a Cloud deployment, ids that differ only in case, a name of 300 characters, one object that fails. A name
 * that does not fit in a file name is shortened with a checksum by the name functions (`FileSetPathUtils`), so the rows for a
 * long id say what the engine does with those names.
 */
import { inspect } from 'node:util';
import { jest } from '@jest/globals';
import ts from 'typescript';
import StateImpl, { type State } from '../../shared/State';
import {
  importSpecifiersOf,
  NODE_IO_MODULES,
} from '../../test/exportFileFormat/importsOf';
import {
  chainOf,
  everythingOf,
  FILL_NAMES,
  FILL_SECRET,
  FILL_SECRET_START,
  holdFillValues,
  notOneJsonValue,
  ROUND_TRIP_TEXTS,
  textsThatFailAfterTheFill,
} from '../../test/utils/FileSetTestKit';
import { typeAlias } from '../../test/utils/SourceText';
import { encodedName } from '../../utils/FileSetPathUtils';
import {
  createMemoryFileSetReader,
  type FileSetReader,
} from '../../utils/FileSetUtils';
import { FrodoError } from '../FrodoError';
import { type LeftOutAttributesCallback } from '../OpsTypes';
import {
  applyOverrides,
  assignFileNames,
  fileOfObject,
  inRealm,
  isCloudRootRealm,
  mergeAndWriteSingleton,
  mergeSingleton,
  overridesOf,
  ownedFoldersOf,
  readFileSetJson,
  realmOfDir,
  realmsToVisit,
  runPerObject,
  splitSingleton,
  unmatchedOverrides,
  type RealmOverrides,
} from './FileSetEngine';

const host = 'https://openam-matrix.example.com/am';

/** A type whose files are written as the tenant has its objects. */
const TOYS = { key: 'toys', secrets: 'none' as const };

/** A state of a deployment type. */
const stateOf = (deployment: 'cloud' | 'forgeops' | 'classic'): State => {
  const state = StateImpl({ host });
  state.setDeploymentType(deployment);
  return state;
};

/** A reader over files made up for a test. */
const readerOf = (files: Record<string, string>): FileSetReader =>
  createMemoryFileSetReader({
    files: Object.entries(files).map(([path, content]) => ({ path, content })),
    ownedFolders: [],
  });

describe('isCloudRootRealm', () => {
  it.each([
    ['the root realm of a Cloud deployment', 'cloud', '/', true],
    ['the root realm of a ForgeOps deployment', 'forgeops', '/', false],
    ['the root realm of a classic deployment', 'classic', '/', false],
    ['a realm of a Cloud deployment', 'cloud', 'alpha', false],
    ['a sub-realm path of a Cloud deployment', 'cloud', '/alpha', false],
    ['no realm on a Cloud deployment', 'cloud', undefined, false],
  ] as const)('%s: %s', (_what, deployment, realm, expected) => {
    expect(isCloudRootRealm({ realm, state: stateOf(deployment) })).toBe(
      expected
    );
  });
});

describe('realmsToVisit', () => {
  const names = ['/', 'alpha', 'bravo'];

  it('visits every realm of a Cloud deployment except the root realm, which it leaves out', async () => {
    const realmNames = jest.fn(async () => names);

    await expect(
      realmsToVisit({ realmNames, state: stateOf('cloud') })
    ).resolves.toEqual(['alpha', 'bravo']);
    expect(realmNames).toHaveBeenCalledTimes(1);
  });

  it.each([['forgeops'], ['classic']] as const)(
    'keeps the root realm of a %s deployment',
    async (deployment) => {
      await expect(
        realmsToVisit({
          realmNames: async () => names,
          state: stateOf(deployment),
        })
      ).resolves.toEqual(['/', 'alpha', 'bravo']);
    }
  );

  it('visits only the realm that was named, and does not ask for the names of the realms', async () => {
    const realmNames = jest.fn(async () => names);

    await expect(
      realmsToVisit({ realm: 'bravo', realmNames, state: stateOf('cloud') })
    ).resolves.toEqual(['bravo']);
    await expect(
      realmsToVisit({ realm: '/', realmNames, state: stateOf('forgeops') })
    ).resolves.toEqual(['/']);
    expect(realmNames).not.toHaveBeenCalled();
  });

  it('takes the default key and an empty name for every realm', async () => {
    for (const realm of ['__default__realm__', '', undefined]) {
      await expect(
        realmsToVisit({
          realm,
          realmNames: async () => names,
          state: stateOf('forgeops'),
        })
      ).resolves.toEqual(names);
    }
  });

  it('leaves out the root realm of a Cloud deployment even when it was named', async () => {
    await expect(
      realmsToVisit({
        realm: '/',
        realmNames: async () => names,
        state: stateOf('cloud'),
      })
    ).resolves.toEqual([]);
  });

  it('does not change the list that the tenant answered', async () => {
    const answer = [...names];
    await realmsToVisit({
      realmNames: async () => answer,
      state: stateOf('cloud'),
    });

    expect(answer).toEqual(names);
  });

  it('passes on the failure to read the names of the realms', async () => {
    await expect(
      realmsToVisit({
        realmNames: async () => {
          throw new Error('no realms');
        },
        state: stateOf('cloud'),
      })
    ).rejects.toThrow('no realms');
  });
});

describe('inRealm', () => {
  it('runs the work in the realm and gives what it gives', async () => {
    const state = stateOf('cloud');
    state.setRealm('alpha');

    const seen = await inRealm({
      realm: 'bravo',
      state,
      work: async () => state.getRealm(),
    });

    expect(seen).toBe('bravo');
  });

  it('puts the realm of the caller back after the work', async () => {
    const state = stateOf('cloud');
    state.setRealm('alpha');

    await inRealm({ realm: 'bravo', state, work: async () => undefined });

    expect(state.getRealm()).toBe('alpha');
  });

  it('puts the realm of the caller back when the work throws, and passes the error on', async () => {
    const state = stateOf('cloud');
    state.setRealm('alpha');
    const failure = new Error('request failed');

    await expect(
      inRealm({
        realm: 'bravo',
        state,
        work: async () => {
          throw failure;
        },
      })
    ).rejects.toBe(failure);
    expect(state.getRealm()).toBe('alpha');
  });

  it('puts every realm back in turn when the work goes into a realm itself', async () => {
    const state = stateOf('forgeops');
    state.setRealm('/');
    const seen: string[] = [];

    await inRealm({
      realm: 'alpha',
      state,
      work: async () => {
        seen.push(state.getRealm());
        await inRealm({
          realm: 'bravo',
          state,
          work: async () => {
            seen.push(state.getRealm());
          },
        });
        seen.push(state.getRealm());
      },
    });

    expect(seen).toEqual(['alpha', 'bravo', 'alpha']);
    expect(state.getRealm()).toBe('/');
  });

  it('leaves a loop over realms on the realm it started in, also after the first realm failed', async () => {
    const state = stateOf('forgeops');
    state.setRealm('/');
    const visited: string[] = [];
    for (const realm of ['alpha', 'bravo']) {
      await inRealm({
        realm,
        state,
        work: async () => {
          visited.push(state.getRealm());
          if (realm === 'alpha') throw new Error('first realm failed');
        },
      }).catch(() => undefined);
    }

    expect(visited).toEqual(['alpha', 'bravo']);
    expect(state.getRealm()).toBe('/');
  });
});

describe('assignFileNames', () => {
  it('gives each id the file name of an id, as the agent types write it', () => {
    const { names, collisions, refused } = assignFileNames([
      'Login',
      'a/b',
      'con',
    ]);

    expect([...names]).toEqual([
      ['Login', 'Login'],
      ['a/b', 'a%2Fb'],
      ['con', ''],
    ]);
    expect(collisions).toEqual([]);
    expect(refused).toEqual([]);
  });

  it('lets the first of two ids that differ only in case keep the name, and reports the second', () => {
    const { names, collisions } = assignFileNames(['Login', 'login', 'LOGIN']);

    expect([...names]).toEqual([['Login', 'Login']]);
    expect(collisions).toEqual([
      { id: 'login', firstId: 'Login' },
      { id: 'LOGIN', firstId: 'Login' },
    ]);
  });

  it('takes the order of the ids as it is given: the other id keeps the name when the order is the other', () => {
    expect(assignFileNames(['Login', 'login']).collisions).toEqual([
      { id: 'login', firstId: 'Login' },
    ]);
    expect(assignFileNames(['login', 'Login']).collisions).toEqual([
      { id: 'Login', firstId: 'login' },
    ]);
  });

  it.each([
    ['a sharp s and two s', '\u00df', 'ss'],
    ['a capital sharp s and a sharp s', '\u1e9e', '\u00df'],
    ['a ligature and its letters', '\ufb01', 'fi'],
    ['a final sigma and a sigma', '\u03c2', '\u03c3'],
    ['a long s and an s', '\u017f', 's'],
    [
      'a name that holds a sharp s and the name with two s',
      'Stra\u00dfe',
      'STRASSE',
    ],
  ])(
    'takes %s for a collision, as a file system that ignores case does: the first keeps its name, the file name of an id is the id as it is',
    (_what, first, second) => {
      const { names, collisions } = assignFileNames([first, second]);

      // the name of the first is the name it has always had, and the second gets none
      expect([...names]).toEqual([[first, first]]);
      expect(collisions).toEqual([{ id: second, firstId: first }]);
    }
  );

  it('keeps two ids that a file system that ignores case does not take for one name, the dotless i and i', () => {
    const { names, collisions } = assignFileNames(['\u0131', 'i', 'I']);

    expect([...names]).toEqual([
      ['\u0131', '\u0131'],
      ['i', 'i'],
    ]);
    expect(collisions).toEqual([{ id: 'I', firstId: 'i' }]);
  });

  it('takes two ids that are one name in two Unicode forms for a collision', () => {
    const { names, collisions } = assignFileNames(['é', 'é']);

    expect([...names.keys()]).toEqual(['é']);
    expect(collisions).toEqual([{ id: 'é', firstId: 'é' }]);
  });

  it('gives two ids of 300 characters that differ late two names, each with the checksum of its own id', () => {
    const first = `${'n'.repeat(250)}one`;
    const second = `${'n'.repeat(250)}two`;
    const { names, collisions, refused } = assignFileNames([
      first,
      second,
      'short',
    ]);

    // the checksums come from an independent implementation (Python 3, hashlib), see FileSetPathUtils.unit.test.ts
    expect(names.get(first)).toBe(`${'n'.repeat(241)}~05702624`);
    expect(names.get(second)).toBe(`${'n'.repeat(241)}~d2337d37`);
    expect(names.get('short')).toBe('short');
    expect(collisions).toEqual([]);
    expect(refused).toEqual([]);
  });

  it('reports the second of two ids that share a cut and a checksum as a collision, and the first keeps the name', () => {
    // a pair that was found by trying: both have the cut of 241 letters and the checksum 5b2c45dc
    const first = `${'a'.repeat(300)}7449`;
    const second = `${'a'.repeat(300)}22501`;
    const { names, collisions } = assignFileNames([first, second, 'short']);

    expect(names.get(first)).toBe(`${'a'.repeat(241)}~5b2c45dc`);
    expect(names.has(second)).toBe(false);
    expect(names.get('short')).toBe('short');
    expect(collisions).toEqual([{ id: second, firstId: first }]);
    // the name of an id never depends on the other ids: the order that the pair comes in is the only thing that decides
    expect(assignFileNames([second, first]).collisions).toEqual([
      { id: first, firstId: second },
    ]);
  });

  it('reports the later of an id and an id of the shape of its shortened name as a collision, and writes nothing for it', () => {
    // an id of 250 bytes that is written like the shortened name of an id of 300 letters keeps its name (it fits), so the two
    // ids have one name: the checksum has 8 characters, and a name of that shape is an id of its own
    const long = 'a'.repeat(300);
    const shaped = `${'a'.repeat(241)}~e8722168`;

    const longFirst = assignFileNames([long, shaped]);
    expect(longFirst.names.get(long)).toBe(shaped);
    expect(longFirst.names.has(shaped)).toBe(false);
    expect(longFirst.collisions).toEqual([{ id: shaped, firstId: long }]);
    expect(longFirst.refused).toEqual([]);

    const shapedFirst = assignFileNames([shaped, long]);
    expect(shapedFirst.names.get(shaped)).toBe(shaped);
    expect(shapedFirst.names.has(long)).toBe(false);
    expect(shapedFirst.collisions).toEqual([{ id: long, firstId: shaped }]);
  });

  it('gives an id that is not text (a lone surrogate, U+007F) a name of its own and does not refuse it', () => {
    for (const nameOf of [undefined, encodedName]) {
      const { names, collisions, refused } = assignFileNames(
        ['x\ud800', 'x\ufffd', 'x\ud801', 'x\u007f'],
        nameOf
      );

      expect([...names]).toEqual([
        ['x\ud800', 'x\ufffd~a7490da1'],
        ['x\ufffd', 'x\ufffd'],
        ['x\ud801', 'x\ufffd~c3e32b2f'],
        ['x\u007f', 'x\ufffd~9775ebe3'],
      ]);
      expect(collisions).toEqual([]);
      expect(refused).toEqual([]);
    }
  });

  it('keeps the names of the ids that do not collide, in the order given', () => {
    const { names } = assignFileNames(['b', 'a', 'B', 'c']);

    expect([...names.keys()]).toEqual(['b', 'a', 'c']);
  });

  it('takes the function of a type for the name of a file', () => {
    const { names, collisions, refused } = assignFileNames(
      ['a:b', 'a/b', 'a%3Ab'],
      encodedName
    );

    expect(names.get('a:b')).toBe('a%3Ab');
    expect(names.get('a/b')).toBe('a%2Fb');
    // `a%3Ab` is the name that `a:b` has, so it collides
    expect(collisions).toEqual([{ id: 'a%3Ab', firstId: 'a:b' }]);
    expect(refused).toEqual([]);
  });

  it('reports an id that has no name as refused, with the error, and goes on with the others', () => {
    const { names, collisions, refused } = assignFileNames(
      ['ok', '..', 'con', 'also ok', ''],
      encodedName
    );

    expect([...names.keys()]).toEqual(['ok', 'also ok']);
    expect(collisions).toEqual([]);
    expect(refused.map((r) => r.id)).toEqual(['..', 'con', '']);
    expect(refused[0].error).toBeInstanceOf(Error);
    expect(refused[0].error.message).toBe(
      "'..' does not name an object: an id or a name is not a path"
    );
  });

  it('never throws for an id, also when the function throws something that is not an error', () => {
    const { names, refused } = assignFileNames(['a', 'b'], (id) => {
      if (id === 'b') throw 'not an error';
      return id;
    });

    expect([...names.keys()]).toEqual(['a']);
    expect(refused).toHaveLength(1);
    expect(refused[0].error).toBeInstanceOf(Error);
    expect(refused[0].error.message).toBe('not an error');
  });

  it('gives nothing for no ids', () => {
    const { names, collisions, refused } = assignFileNames([]);

    expect(names.size).toBe(0);
    expect(collisions).toEqual([]);
    expect(refused).toEqual([]);
  });
});

/** The names that an object inherits: a realm, an id or a path with one of these names is an ordinary name. */
const PROTOTYPE_NAMES = [
  'constructor',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  '__proto__',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
];

describe.each(PROTOTYPE_NAMES)('the name %s', (name) => {
  it('is a realm with no overrides when the entries have none for it', () => {
    const matched = new Set<string>();

    expect(
      overridesOf(
        { alpha: [{ id: 'Login', overrides: { a: 1 } }] },
        name,
        'Login',
        matched
      )
    ).toBeUndefined();
    expect(overridesOf({}, name, 'Login', matched)).toBeUndefined();
    expect(overridesOf(undefined, name, 'Login', matched)).toBeUndefined();
    expect(matched.size).toBe(0);
    expect(
      unmatchedOverrides({ alpha: [{ id: 'Login' }] }, matched, new Set([name]))
    ).toEqual([]);
  });

  it('is a realm whose own entry is found, used and reported like any other', () => {
    // JSON.parse makes an own property, also for `__proto__`: this is how an overrides file arrives
    const entries = JSON.parse(
      `{ ${JSON.stringify(name)}: [ { "id": "Login", "overrides": { "a": 1 } }, { "id": "Other" } ] }`
    ) as RealmOverrides;
    const matched = new Set<string>();

    expect(overridesOf(entries, name, 'LOGIN', matched)).toEqual({ a: 1 });
    expect(unmatchedOverrides(entries, matched, new Set([name]))).toEqual([
      { realm: name, id: 'Other' },
    ]);
    expect(unmatchedOverrides(entries, matched, new Set())).toEqual([]);
  });

  it('is an id that gets a file name, and an id that overrides are found for', () => {
    const { names, collisions, refused } = assignFileNames([name, 'plain']);

    expect([...names]).toEqual([
      [name, name],
      ['plain', 'plain'],
    ]);
    expect(collisions).toEqual([]);
    expect(refused).toEqual([]);
    expect(
      overridesOf(
        { alpha: [{ id: name, overrides: { a: 1 } }] },
        'alpha',
        name,
        new Set()
      )
    ).toEqual({ a: 1 });
  });

  it('is the one realm to visit when it is named', async () => {
    await expect(
      realmsToVisit({
        realm: name,
        realmNames: async () => ['alpha'],
        state: stateOf('forgeops'),
      })
    ).resolves.toEqual([name]);
  });
});

describe('overridesOf and unmatchedOverrides', () => {
  const entries: RealmOverrides = {
    alpha: [
      { id: 'Login', overrides: { a: 1 } },
      { id: 'Other', overrides: { b: 2 } },
      { id: 'NoOverrides' },
    ],
    bravo: [{ id: 'Login', overrides: { c: 3 } }],
    charlie: [{ id: 'Missing', overrides: { d: 4 } }],
  };

  it('finds the overrides of an object by realm and id, and the id matches ignoring case', () => {
    const matched = new Set<string>();

    expect(overridesOf(entries, 'alpha', 'Login', matched)).toEqual({ a: 1 });
    expect(overridesOf(entries, 'alpha', 'LOGIN', matched)).toEqual({ a: 1 });
    expect(overridesOf(entries, 'alpha', 'login', matched)).toEqual({ a: 1 });
    expect(overridesOf(entries, 'bravo', 'login', matched)).toEqual({ c: 3 });
  });

  it('gives nothing for an object that has no entry, in that realm', () => {
    const matched = new Set<string>();

    expect(overridesOf(entries, 'alpha', 'Unknown', matched)).toBeUndefined();
    expect(overridesOf(entries, 'bravo', 'Other', matched)).toBeUndefined();
    expect(overridesOf(entries, 'delta', 'Login', matched)).toBeUndefined();
    expect(overridesOf(undefined, 'alpha', 'Login', matched)).toBeUndefined();
    expect(matched.size).toBe(0);
  });

  it('counts an entry without overrides as used', () => {
    const matched = new Set<string>();

    expect(
      overridesOf(entries, 'alpha', 'NoOverrides', matched)
    ).toBeUndefined();
    expect(matched.size).toBe(1);
  });

  it('reports the entries that matched no object, of the realms that were visited', () => {
    const matched = new Set<string>();
    overridesOf(entries, 'alpha', 'login', matched);
    overridesOf(entries, 'bravo', 'Login', matched);

    expect(
      unmatchedOverrides(
        entries,
        matched,
        new Set(['alpha', 'bravo', 'charlie'])
      )
    ).toEqual([
      { realm: 'alpha', id: 'Other' },
      { realm: 'alpha', id: 'NoOverrides' },
      { realm: 'charlie', id: 'Missing' },
    ]);
  });

  it('does not report an entry of a realm that was not visited', () => {
    expect(unmatchedOverrides(entries, new Set(), new Set(['bravo']))).toEqual([
      { realm: 'bravo', id: 'Login' },
    ]);
    expect(unmatchedOverrides(entries, new Set(), new Set())).toEqual([]);
  });

  it('reports nothing when every entry was used, and when there are no entries', () => {
    const matched = new Set<string>();
    for (const [realm, list] of Object.entries(entries)) {
      for (const entry of list) overridesOf(entries, realm, entry.id, matched);
    }

    expect(
      unmatchedOverrides(entries, matched, new Set(Object.keys(entries)))
    ).toEqual([]);
    expect(
      unmatchedOverrides(undefined, new Set(), new Set(['alpha']))
    ).toEqual([]);
  });

  it('takes two entries of one realm that differ only in case for one entry, as the command line does: the first is applied and both count as used', () => {
    const twins: RealmOverrides = {
      alpha: [
        { id: 'Login', overrides: { a: 1 } },
        { id: 'login', overrides: { b: 2 } },
      ],
    };
    const matched = new Set<string>();

    expect(overridesOf(twins, 'alpha', 'LOGIN', matched)).toEqual({ a: 1 });
    expect(unmatchedOverrides(twins, matched, new Set(['alpha']))).toEqual([]);
    // a realm that has only the second spelling is reported when nothing matched
    expect(unmatchedOverrides(twins, new Set(), new Set(['alpha']))).toEqual([
      { realm: 'alpha', id: 'Login' },
      { realm: 'alpha', id: 'login' },
    ]);
  });

  it('remembers an entry by realm and id, so the same id in another realm is another entry', () => {
    const matched = new Set<string>();
    overridesOf(entries, 'alpha', 'Login', matched);

    expect(unmatchedOverrides(entries, matched, new Set(['bravo']))).toEqual([
      { realm: 'bravo', id: 'Login' },
    ]);
  });
});

describe('applyOverrides', () => {
  it('replaces a scalar by a scalar, a scalar by an object and an object by null', () => {
    expect(
      applyOverrides(
        { a: 1, b: 'two', c: { d: 1 }, keep: true },
        { a: 2, b: { nested: true }, c: null }
      )
    ).toEqual({ a: 2, b: { nested: true }, c: null, keep: true });
  });

  it('merges objects key by key, at every depth', () => {
    expect(
      applyOverrides(
        { a: { b: { c: 1, d: 2 }, e: 3 } },
        { a: { b: { c: 9 }, f: 4 } }
      )
    ).toEqual({ a: { b: { c: 9, d: 2 }, e: 3, f: 4 } });
  });

  it('merges arrays by position and never shortens them', () => {
    expect(
      applyOverrides(
        { list: [1, 2, 3], objects: [{ a: 1, b: 2 }] },
        { list: [9], objects: [{ a: 7 }, { c: 1 }] }
      )
    ).toEqual({ list: [9, 2, 3], objects: [{ a: 7, b: 2 }, { c: 1 }] });
  });

  it('gives a copy of the object when there are no overrides', () => {
    const object = { a: { b: 1 } };
    const result = applyOverrides(object);

    expect(result).toEqual(object);
    expect(result).not.toBe(object);
    expect(result.a).not.toBe(object.a);
  });

  it('changes neither argument, also not when the result is changed afterwards', () => {
    const object = { a: { b: 1 }, list: [1, 2] };
    const overrides = { a: { c: { deep: [1] } }, list: [5] };
    const objectBefore = JSON.stringify(object);
    const overridesBefore = JSON.stringify(overrides);

    const result = applyOverrides(object, overrides) as {
      a: { c: { deep: number[] } };
      list: number[];
    };
    result.a.c.deep.push(2);
    result.list.push(3);
    (result.a as Record<string, unknown>).added = true;

    expect(JSON.stringify(object)).toBe(objectBefore);
    expect(JSON.stringify(overrides)).toBe(overridesBefore);
  });

  it('works on objects that cannot be changed', () => {
    const object = Object.freeze({ a: Object.freeze({ b: 1 }) });
    const overrides = Object.freeze({ a: Object.freeze({ c: 2 }) });

    expect(applyOverrides(object, overrides)).toEqual({ a: { b: 1, c: 2 } });
  });
});

describe('realmOfDir', () => {
  it.each([
    ['root', '/'],
    ['alpha', 'alpha'],
    ['parent/child', 'parent/child'],
    ['Root', 'Root'],
    ['', ''],
  ])('the folder %j is the realm %j', (dir, expected) => {
    expect(realmOfDir(dir)).toBe(expected);
  });
});

describe('readFileSetJson', () => {
  it('reads the file and parses it', async () => {
    const reader = readerOf({ 'a/x.json': '{"name":"x","list":[1,2]}\n' });

    await expect(
      readFileSetJson({ reader, path: 'a/x.json', state: stateOf('cloud') })
    ).resolves.toEqual({ name: 'x', list: [1, 2] });
  });

  it('gives undefined for a file that does not exist', async () => {
    await expect(
      readFileSetJson({
        reader: readerOf({ 'a/x.json': '{}' }),
        path: 'a/missing.json',
        state: stateOf('cloud'),
      })
    ).resolves.toBeUndefined();
  });

  it('fills a placeholder from the values of the state, and a BASE64 placeholder decoded', async () => {
    const state = stateOf('cloud');
    state.setEnvs({
      MADE_UP_URL: 'https://openam-matrix.example.com',
      MADE_UP_ENCODED: Buffer.from('plain text').toString('base64'),
    });
    const reader = readerOf({
      'x.json':
        '{"url":"${MADE_UP_URL}/path","text":"${BASE64:MADE_UP_ENCODED}"}',
    });

    await expect(
      readFileSetJson({ reader, path: 'x.json', state })
    ).resolves.toEqual({
      url: 'https://openam-matrix.example.com/path',
      text: 'plain text',
    });
  });

  it('writes an escaped placeholder as a placeholder and does not fill it', async () => {
    const reader = readerOf({ 'x.json': '{"literal":"\\\\${NOT_FILLED}"}' });

    await expect(
      readFileSetJson({ reader, path: 'x.json', state: stateOf('cloud') })
    ).resolves.toEqual({ literal: '${NOT_FILLED}' });
  });

  describe('the process environment', () => {
    const name = 'FILE_SET_ENGINE_TEST_VARIABLE';
    const reader = readerOf({ 'x.json': `{"v":"\${${name}}"}` });
    afterEach(() => {
      delete process.env[name];
    });

    it('fills a placeholder from it only when the state says so', async () => {
      process.env[name] = 'from the environment';
      const state = stateOf('cloud');

      await expect(
        readFileSetJson({ reader, path: 'x.json', state })
      ).rejects.toThrow(`No value found for placeholder "${name}"`);

      state.setUseProcessEnvironmentForPlaceholders(true);
      await expect(
        readFileSetJson({ reader, path: 'x.json', state })
      ).resolves.toEqual({ v: 'from the environment' });
    });

    it('prefers the value of the state', async () => {
      process.env[name] = 'from the environment';
      const state = stateOf('cloud');
      state.setUseProcessEnvironmentForPlaceholders(true);
      state.setEnv(name, 'from the state');

      await expect(
        readFileSetJson({ reader, path: 'x.json', state })
      ).resolves.toEqual({ v: 'from the state' });
    });
  });

  it('names a placeholder that has no value and shows no value', async () => {
    process.env.FILE_SET_ENGINE_TEST_SECRET = 'must-not-appear';
    try {
      const state = stateOf('cloud');
      state.setEnv('KNOWN', 'a-value-of-the-state');
      const reader = readerOf({
        'x.json': '{"a":"${KNOWN}","b":"${UNKNOWN_NAME}"}',
      });

      const error = await readFileSetJson({
        reader,
        path: 'x.json',
        state,
      }).catch((e) => e);

      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe(
        'No value found for placeholder "UNKNOWN_NAME"'
      );
      expect(JSON.stringify(error.message)).not.toContain(
        'a-value-of-the-state'
      );
      expect(error.message).not.toContain('must-not-appear');
    } finally {
      delete process.env.FILE_SET_ENGINE_TEST_SECRET;
    }
  });

  it('reads an empty file as a file that is not JSON, never as a missing one', async () => {
    const error = await readFileSetJson({
      reader: readerOf({ 'a/empty.json': '' }),
      path: 'a/empty.json',
      state: stateOf('cloud'),
    }).catch((e) => e);

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error parsing JSON from a/empty.json');
  });

  it('says what it was reading when the reader fails, and keeps the cause', async () => {
    const cause = new Error('disk gone');
    const reader: FileSetReader = {
      listDirectory: async () => undefined,
      readFile: async () => {
        throw cause;
      },
    };

    const error = await readFileSetJson({
      reader,
      path: 'a/x.json',
      state: stateOf('cloud'),
    }).catch((e) => e);

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error reading file a/x.json');
    expect(error.originalErrors).toEqual([cause]);
  });

  it('says what it was parsing when the text is not JSON, and where, and keeps the error of the parser out of the cause', async () => {
    const error = await readFileSetJson({
      reader: readerOf({ 'a/x.json': '{ not json' }),
      path: 'a/x.json',
      state: stateOf('cloud'),
    }).catch((e) => e);

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error parsing JSON from a/x.json');
    expect(error.originalErrors).toHaveLength(1);
    expect(error.originalErrors[0]).not.toBeInstanceOf(SyntaxError);
    expect(error.originalErrors[0].message).toBe(
      'The text is not valid JSON at position 2, counted in the text after its placeholders are filled.'
    );
  });

  it('fails like a read that the reader refuses, for a path that is not a path of a file set', async () => {
    await expect(
      readFileSetJson({
        reader: readerOf({ 'a/x.json': '{}' }),
        path: '../x.json',
        state: stateOf('cloud'),
      })
    ).rejects.toThrow('Error reading file ../x.json');
  });

  const read = (text: string, values: Record<string, string> = {}) => {
    const state = stateOf('cloud');
    state.setEnvs(values);
    return readFileSetJson({
      reader: readerOf({ 'a/x.json': text }),
      path: 'a/x.json',
      state,
    });
  };

  it('reads an escaped `\\${` in the name of a member as text, as a pull writes it', async () => {
    await expect(
      read('{"\\\\${a}": ${B}, "\\\\${": "\\\\${c}"}', { B: '[true]' })
    ).resolves.toEqual({ '${a}': [true], '${': '${c}' });
  });

  it.each([
    ['a placeholder', '{"${K}": 1}'],
    ['a part of the name', '{"a-${K}": 1}'],
    ['an opener written as a JSON escape', '{"\\u0024{K}": 1}'],
    // the fill reads `${K}` behind the letter `c`: the name would be a backslash and the value
    [
      'a placeholder behind a backslash written as a JSON escape',
      '{"\\u005c${K}": 1}',
    ],
    ['the same in a member below the top', '{"a": [{"x\\u005C${K}": 1}]}'],
    ['a member below the top', '{"a": [{"${K}": 1}]}'],
  ])('refuses %s in the name of a member', async (_what, text) => {
    await expect(read(text, { K: 'zq7x9' })).rejects.toThrow(
      'The file a/x.json holds a placeholder in the name of a member.'
    );
  });

  it('refuses a placeholder without quotes that follows a value, though its own value is one JSON value', async () => {
    await expect(read('{"a": 1${N}}', { N: '2' })).rejects.toThrow(
      'The file a/x.json holds a placeholder without quotes that does not stand where a value stands.'
    );
  });
});

describe('a text that is not JSON once its placeholders are filled', () => {
  // V8 puts a window of the text that failed into the message of its parse error, the whole text when it is short, and the text
  // is the one after the fill: a value of the state or of the process would reach the message, the chain of causes and the stack.
  // The error names the file and, when the parser says where, the position, and holds nothing else of what the parser said.
  const EXPLAINED = 'The text is not valid JSON';
  let restore: () => void = () => undefined;
  afterEach(() => restore());
  const stateHolding = (mode: 'state' | 'environment'): State => {
    const state = stateOf('cloud');
    restore = holdFillValues(state, mode);
    return state;
  };
  const messagesOf = (error: unknown): string[] =>
    chainOf(error).map((e) => (e as Error).message);
  /** The errors of the parser in a chain: none may be there, for what the parser says holds a window of the text. */
  const parserErrors = (error: unknown): unknown[] =>
    chainOf(error).filter((e) => e instanceof SyntaxError);

  describe.each(['state', 'environment'] as const)(
    'with the values in the %s',
    (mode) => {
      describe.each(textsThatFailAfterTheFill('"_id":"the-id",'))(
        'a file that is $name',
        ({ text }) => {
          it('is refused by `readFileSetJson`, which names the file and shows no part of the value', async () => {
            const error = await readFileSetJson({
              reader: readerOf({ 'a/x.json': text }),
              path: 'a/x.json',
              state: stateHolding(mode),
            }).catch((e) => e);

            expect(error).toBeInstanceOf(FrodoError);
            expect(error.message).toBe(notOneJsonValue('a/x.json'));
            expect(everythingOf(error)).not.toContain(FILL_SECRET_START);
            expect(parserErrors(error)).toEqual([]);
          });

          it('is refused by `mergeSingleton`, for a type with an id and for one without', async () => {
            for (const idKey of ['_id', null]) {
              const error = await mergeSingleton({
                reader: readerOf({ 'dir/x.json': text }),
                path: 'dir/x.json',
                id: 'the-id',
                idKey,
                state: stateHolding(mode),
              }).catch((e) => e);

              expect(error).toBeInstanceOf(FrodoError);
              expect(error.message).toBe(notOneJsonValue('dir/x.json'));
              expect(everythingOf(error)).not.toContain(FILL_SECRET_START);
              expect(parserErrors(error)).toEqual([]);
            }
          });

          it('is the failed outcome of `mergeAndWriteSingleton`, with the path of the file, nothing written, and no part of the value in the outcome', async () => {
            const write = jest.fn(async () => ({}));
            const state = stateHolding(mode);

            const outcomes = await mergeAndWriteSingleton({
              id: 'the-id',
              path: 'dir/x.json',
              merge: () =>
                mergeSingleton({
                  reader: readerOf({ 'dir/x.json': text }),
                  path: 'dir/x.json',
                  id: 'the-id',
                  state,
                }),
              write,
              state,
            });

            expect(write).not.toHaveBeenCalled();
            expect(outcomes).toHaveLength(1);
            expect(outcomes[0].id).toBe('dir/x.json');
            expect(everythingOf(outcomes[0].error)).not.toContain(
              FILL_SECRET_START
            );
            expect(parserErrors(outcomes[0].error)).toEqual([]);
          });
        }
      );

      it('reads a text that is JSON only after the fill, as it always did, and holds nothing of the fill against it', async () => {
        const state = stateOf('cloud');
        restore = holdFillValues(state, mode, {
          [FILL_NAMES.document]: `{"_id":"the-id","z":${JSON.stringify(FILL_SECRET)}}`,
        });

        await expect(
          mergeSingleton({
            reader: readerOf({ 'dir/x.json': `\${${FILL_NAMES.document}}` }),
            path: 'dir/x.json',
            id: 'the-id',
            state,
          })
        ).resolves.toEqual({ _id: 'the-id', z: FILL_SECRET });
      });
    }
  );

  describe('what the error says of where', () => {
    const read = (text: string) =>
      readFileSetJson({
        reader: readerOf({ 'a/x.json': text }),
        path: 'a/x.json',
        state: stateOf('cloud'),
      }).catch((e) => e);
    /** The position that the parser itself gives for a text, which the error has to give too. */
    const positionOf = (text: string): string | undefined => {
      try {
        JSON.parse(text);
      } catch (error) {
        return /position (\d+)/.exec((error as Error).message)?.[1];
      }
      return undefined;
    };

    it.each([
      ['a second member with no comma before it', '{"a": 1 "b": 2}'],
      ['an escape that is not one', '{"a": "\\q"}'],
      ['a text that ends in a string', '{"a": "abc'],
      ['a number that starts with a zero', '{"a": 01}'],
      ['a member that follows a text that is complete', '{"a":1}x'],
      ['a name that is not in quotes', '{ no'],
    ])(
      'gives the position of the parser, and the position only, for %s',
      async (_what, text) => {
        const position = positionOf(text);
        expect(position).toBeDefined();

        const error = await read(text);

        expect(error.message).toBe('Error parsing JSON from a/x.json');
        expect(messagesOf(error)).toEqual([
          'Error parsing JSON from a/x.json',
          `${EXPLAINED} at position ${position}, counted in the text after its placeholders are filled.`,
        ]);
      }
    );

    it.each([
      ['an empty text', ''],
      ['a text that ends too soon', '{"a":'],
      ['a token that the parser shows in a window of the text', '[1,]'],
      ['a word that is not JSON', '{"a": tru}'],
    ])(
      'says only that the text is not JSON for %s, when the parser gives no position',
      async (_what, text) => {
        expect(positionOf(text)).toBeUndefined();

        const error = await read(text);

        expect(messagesOf(error)).toEqual([
          'Error parsing JSON from a/x.json',
          `${EXPLAINED}.`,
        ]);
      }
    );

    it.each([
      [
        'a position and its line and column',
        'Bad thing in JSON at position 5 (line 1 column 6)',
        '5',
      ],
      [
        'a position and nothing after it',
        'Bad thing after JSON at position 12',
        '12',
      ],
      [
        'a position and a window of the text after it',
        `Bad thing at position 5, "${FILL_SECRET}"`,
        undefined,
      ],
      [
        'a window of the text in front of the position',
        `Bad "${FILL_SECRET}" thing at position 5`,
        undefined,
      ],
      [
        'a position and words after it',
        'Bad thing at position 5 and more',
        undefined,
      ],
      ['no position', `Bad thing in "${FILL_SECRET}"`, undefined],
    ])(
      'reads the position out of a message of the parser that has one in the form that V8 gives, and nothing else of any message: %s',
      async (_what, said, position) => {
        // the parser of another version or another engine may word its messages as it likes: what it says is read only if it is
        // a message of the shape of the position messages, and never copied
        const spy = jest.spyOn(JSON, 'parse').mockImplementation(() => {
          throw new SyntaxError(said);
        });
        let error;
        try {
          error = await read('{}');
        } finally {
          spy.mockRestore();
        }

        expect(messagesOf(error)).toEqual([
          'Error parsing JSON from a/x.json',
          position === undefined
            ? `${EXPLAINED}.`
            : `${EXPLAINED} at position ${position}, counted in the text after its placeholders are filled.`,
        ]);
        expect(everythingOf(error)).not.toContain(FILL_SECRET_START);
      }
    );

    it('copies no digits of the text itself: a text that says `position 7` is not a position', async () => {
      const state = stateOf('cloud');
      state.setEnv(FILL_NAMES.token, 'at position 7');

      const error = await readFileSetJson({
        // the value is in a string, and the parser fails behind it: its message quotes the text and gives no position
        reader: readerOf({
          'a/x.json': `{"z": "\${${FILL_NAMES.token}}", "y": x}`,
        }),
        path: 'a/x.json',
        state,
      }).catch((e) => e);

      expect(messagesOf(error)).toEqual([
        'Error parsing JSON from a/x.json',
        `${EXPLAINED}.`,
      ]);
      expect(everythingOf(error)).not.toContain('position 7');
    });
  });
});

describe('fileOfObject', () => {
  const read = async (
    file: { path: string; content: string },
    state: State = stateOf('cloud')
  ) =>
    readFileSetJson({
      reader: createMemoryFileSetReader({ files: [file], ownedFolders: [] }),
      path: file.path,
      state,
    });

  it('gives the path as it was given and the text of the object, keys sorted, two spaces, a newline at the end', () => {
    expect(
      fileOfObject({
        type: TOYS,
        path: 'a/x.json',
        object: { b: 1, a: { d: 1, c: 2 } },
      })
    ).toEqual({
      path: 'a/x.json',
      content: '{\n  "a": {\n    "c": 2,\n    "d": 1\n  },\n  "b": 1\n}\n',
    });
  });

  it('leaves `_rev` out at every depth and keeps the modified properties', () => {
    const { content } = fileOfObject({
      type: TOYS,
      path: 'x.json',
      object: {
        _id: 'x',
        _rev: '1',
        modifiedDate: 'yesterday',
        creationDate: 'before',
        nested: { _rev: '2', lastModifiedBy: 'someone', value: 1 },
      },
    });

    expect(JSON.parse(content)).toEqual({
      _id: 'x',
      modifiedDate: 'yesterday',
      creationDate: 'before',
      nested: { lastModifiedBy: 'someone', value: 1 },
    });
  });

  it('writes no metadata of an export', () => {
    const { content } = fileOfObject({
      type: TOYS,
      path: 'x.json',
      object: {
        meta: {
          exportTool: 'frodo',
          origin: 'https://openam-matrix.example.com',
        },
        a: 1,
      },
    });

    expect(JSON.parse(content)).toEqual({ a: 1 });
  });

  it('keeps a `meta` that is data of the object', () => {
    const { content } = fileOfObject({
      type: TOYS,
      path: 'x.json',
      object: { meta: { owner: 'someone' }, a: 1 },
    });

    expect(JSON.parse(content)).toEqual({ meta: { owner: 'someone' }, a: 1 });
  });

  it('escapes every `${`, so that a push reads it as text and not as a placeholder', async () => {
    const file = fileOfObject({
      type: TOYS,
      path: 'x.json',
      object: { script: 'return "${notAPlaceholder}";', list: ['${a}'] },
    });

    expect(file.content).toContain('\\\\${notAPlaceholder}');
    expect(file.content).not.toMatch(/[^\\]\$\{/);
    // a push gives back what the pull was given
    await expect(read(file)).resolves.toEqual({
      script: 'return "${notAPlaceholder}";',
      list: ['${a}'],
    });
  });

  it('never puts a value of the state into a file', () => {
    const state = stateOf('cloud');
    state.setEnv('MADE_UP', 'a-value-of-the-state');
    const { content } = fileOfObject({
      type: TOYS,
      path: 'x.json',
      object: { a: '${MADE_UP}' },
    });

    expect(content).not.toContain('a-value-of-the-state');
    expect(content).toContain('MADE_UP');
  });

  it('merges the overrides after the escaping, and writes them as they are', async () => {
    const file = fileOfObject({
      type: TOYS,
      path: 'x.json',
      object: { a: '${literal}', b: 1, nested: { c: 1, d: 2 } },
      overrides: { b: '${FILLED_ON_PUSH}', nested: { c: 9 } },
    });
    const state = stateOf('cloud');
    state.setEnv('FILLED_ON_PUSH', 'filled');

    // the object's own `${literal}` is escaped, the override's placeholder is a placeholder
    expect(file.content).toContain('\\\\${literal}');
    expect(file.content).toContain('"${FILLED_ON_PUSH}"');
    await expect(read(file, state)).resolves.toEqual({
      a: '${literal}',
      b: 'filled',
      nested: { c: 9, d: 2 },
    });
  });

  it('changes neither the object nor the overrides', () => {
    const object = { a: { b: 1 }, _rev: '1' };
    const overrides = { a: { c: 2 } };
    const before = JSON.stringify([object, overrides]);

    fileOfObject({ type: TOYS, path: 'x.json', object, overrides });

    expect(JSON.stringify([object, overrides])).toBe(before);
  });

  it('gives the same file for the same object, whatever the order of its keys', () => {
    expect(
      fileOfObject({
        type: TOYS,
        path: 'x.json',
        object: { a: 1, b: { c: 1, d: 2 } },
      })
    ).toEqual(
      fileOfObject({
        type: TOYS,
        path: 'x.json',
        object: { b: { d: 2, c: 1 }, a: 1 },
      })
    );
  });

  describe('the two options of the serializer', () => {
    // a type whose files are not agent files chooses: its entity has a revision, and the tenant keeps the dates
    const object = {
      _id: 'x',
      _rev: '7',
      lastChanged: { date: 'yesterday', _rev: '8' },
      createdBy: 'someone',
      modifiedDate: 'today',
      createDate: 'before',
      text: 'a ${b}',
    };

    it('keeps `_rev` at every depth with `keepRev`, and leaves it out by default', () => {
      const keep = JSON.parse(
        fileOfObject({ type: TOYS, path: 'x.json', object, keepRev: true })
          .content
      );
      const leave = JSON.parse(
        fileOfObject({ type: TOYS, path: 'x.json', object }).content
      );

      expect(keep._rev).toBe('7');
      expect(keep.lastChanged._rev).toBe('8');
      expect(leave._rev).toBeUndefined();
      expect(leave.lastChanged._rev).toBeUndefined();
    });

    it('leaves the modified properties out with `keepModifiedProperties: false`, and keeps them by default', () => {
      const leave = JSON.parse(
        fileOfObject({
          type: TOYS,
          path: 'x.json',
          object,
          keepModifiedProperties: false,
        }).content
      );
      const keep = JSON.parse(
        fileOfObject({ type: TOYS, path: 'x.json', object }).content
      );

      // `lastChanged` (with what is nested in it), `createdBy` and `modifiedDate` are modified properties; `createDate` is not
      expect(Object.keys(leave).sort()).toEqual(['_id', 'createDate', 'text']);
      expect(Object.keys(keep).sort()).toEqual([
        '_id',
        'createDate',
        'createdBy',
        'lastChanged',
        'modifiedDate',
        'text',
      ]);
    });

    it('gives the same file with the defaults written out as with no options', () => {
      expect(
        fileOfObject({
          type: TOYS,
          path: 'x.json',
          object,
          keepRev: false,
          keepModifiedProperties: true,
        })
      ).toEqual(fileOfObject({ type: TOYS, path: 'x.json', object }));
    });

    it('does not take away what the file always has: the escaping, the order of the keys and the newline', () => {
      const { content } = fileOfObject({
        type: TOYS,
        path: 'x.json',
        object,
        keepRev: true,
        keepModifiedProperties: false,
      });

      expect(content).toBe(
        '{\n  "_id": "x",\n  "_rev": "7",\n  "createDate": "before",\n  "text": "a \\\\${b}"\n}\n'
      );
    });

    it('applies to the overrides that are merged in as well', () => {
      const { content } = fileOfObject({
        type: TOYS,
        path: 'x.json',
        object: { _id: 'x' },
        overrides: { modifiedDate: 'today', _rev: '9', kept: 1 },
        keepModifiedProperties: false,
      });

      expect(JSON.parse(content)).toEqual({ _id: 'x', kept: 1 });
    });
  });
});

describe('runPerObject', () => {
  const objects = [{ id: 'one' }, { id: 'two' }, { id: 'three' }];

  it('runs every object, in order, and gives one outcome for each in that order', async () => {
    const order: string[] = [];

    const outcomes = await runPerObject({
      objects,
      work: async ({ object }) => {
        order.push(object.id);
        return object.id.length;
      },
    });

    expect(order).toEqual(['one', 'two', 'three']);
    expect(outcomes).toEqual([{ id: 'one' }, { id: 'two' }, { id: 'three' }]);
  });

  it('shows an id as it is in the message of a failure, however long it is, and keeps the id for the outcome', async () => {
    const long = `${'n'.repeat(300)}-id`;

    const outcomes = await runPerObject({
      objects: [{ id: long }, { id: 'a b%2Fc:d' }],
      work: async () => {
        throw new Error('refused');
      },
    });

    expect(outcomes.map((o) => o.id)).toEqual([long, 'a b%2Fc:d']);
    expect(outcomes.map((o) => o.error?.message)).toEqual([
      `Error processing ${long}`,
      'Error processing a b%2Fc:d',
    ]);
  });

  it('writes the control characters of an id as escapes in the message of a failure, and keeps the id for the outcome', async () => {
    const id = 'roles/a\u001b[2Jb\nc.json';
    const told: unknown[] = [];

    const outcomes = await runPerObject({
      objects: [{ id }],
      work: async () => {
        throw new Error('refused');
      },
      resultCallback: (error) => {
        told.push(error);
      },
    });

    expect(outcomes[0].id).toBe(id);
    expect(outcomes[0].error?.message).toBe(
      'Error processing roles/a\\u001b[2Jb\\u000ac.json'
    );
    expect((told[0] as Error).message).toBe(outcomes[0].error?.message);
  });

  it('writes a lone surrogate of an id as an escape in the message of a failure, which stays well-formed text, and keeps the id for the outcome', async () => {
    const id = 'roles/a\ud800b.json';
    const emoji = '\u{1f600}';
    // the second id is long: shown, it is 7 characters and 92 more, and the pair of surrogates starts at the 100th, where the cut falls
    const long = `x\udc00${'n'.repeat(92)}${emoji}${'m'.repeat(20)}`;

    const outcomes = await runPerObject({
      objects: [{ id }, { id: long }],
      work: async () => {
        throw new Error('refused');
      },
    });

    expect(outcomes.map((o) => o.id)).toEqual([id, long]);
    expect(outcomes[0].error?.message).toBe(
      'Error processing roles/a\\ud800b.json'
    );
    expect(outcomes[1].error?.message).toBe(
      `Error processing x\\udc00${'n'.repeat(92)}...`
    );
    for (const outcome of outcomes) {
      expect(outcome.error?.message.isWellFormed()).toBe(true);
    }
  });

  it('runs the objects one after the other, never two at once', async () => {
    const events: string[] = [];

    await runPerObject({
      objects,
      work: async ({ object }) => {
        events.push(`start ${object.id}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        events.push(`end ${object.id}`);
      },
    });

    expect(events).toEqual([
      'start one',
      'end one',
      'start two',
      'end two',
      'start three',
      'end three',
    ]);
  });

  it('does not stop at a failure: the others run, and the outcome of the failed one holds the error', async () => {
    const cause = new Error('refused by the server');
    const ran: string[] = [];

    const outcomes = await runPerObject({
      objects,
      work: async ({ object }) => {
        ran.push(object.id);
        if (object.id === 'two') throw cause;
      },
    });

    expect(ran).toEqual(['one', 'two', 'three']);
    expect(outcomes.map((o) => o.id)).toEqual(['one', 'two', 'three']);
    expect(outcomes[0].error).toBeUndefined();
    expect(outcomes[2].error).toBeUndefined();
    expect(outcomes[1].error).toBeInstanceOf(FrodoError);
    expect(outcomes[1].error.message).toBe('Error processing two');
    expect(outcomes[1].error.originalErrors).toEqual([cause]);
  });

  it('wraps a value that is not an error, and keeps what it said', async () => {
    const outcomes = await runPerObject({
      objects: [{ id: 'one' }],
      work: async () => {
        throw 'plain text';
      },
    });

    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(outcomes[0].error.originalErrors[0].message).toBe('plain text');
  });

  it('tells the callback once for every object: the error of a failure, the result of a success', async () => {
    const calls: [unknown, unknown][] = [];
    const failure = new Error('failed');

    const outcomes = await runPerObject({
      objects,
      work: async ({ object }) => {
        if (object.id === 'two') throw failure;
        return `result of ${object.id}`;
      },
      resultCallback: (error, result) => {
        calls.push([error, result]);
      },
    });

    expect(calls).toHaveLength(3);
    expect(calls[0]).toEqual([undefined, 'result of one']);
    expect(calls[1][0]).toBe(outcomes[1].error);
    expect(calls[1][1]).toBeUndefined();
    expect(calls[2]).toEqual([undefined, 'result of three']);
  });

  it('gives the work the errorCallback for the failures that it handles itself: it tells the callback and the work goes on', async () => {
    const errors: unknown[] = [];

    const outcomes = await runPerObject({
      objects: [{ id: 'one' }],
      work: async ({ errorCallback }) => {
        errorCallback(new FrodoError('a part failed'));
        return 'went on';
      },
      resultCallback: (error) => {
        if (error) errors.push(error.message);
      },
    });

    expect(errors).toEqual(['a part failed']);
    // the work finished: the object is a success, and the callback was told of the part
    expect(outcomes).toEqual([{ id: 'one' }]);
  });

  it('tells the callback twice for an object whose work reports a part and goes on, and the outcome of that object has no error', async () => {
    const calls: [string | undefined, unknown][] = [];

    const outcomes = await runPerObject({
      objects: [{ id: 'one' }, { id: 'two' }],
      work: async ({ object, errorCallback }) => {
        if (object.id === 'one') errorCallback(new FrodoError('a part failed'));
        return `result of ${object.id}`;
      },
      resultCallback: (error, result) => {
        calls.push([error?.message, result]);
      },
    });

    // one: the part (told when it happened), then how the work ended; two: how the work ended
    expect(calls).toEqual([
      ['a part failed', undefined],
      [undefined, 'result of one'],
      [undefined, 'result of two'],
    ]);
    // the outcome holds the failure of the whole object only
    expect(outcomes).toEqual([{ id: 'one' }, { id: 'two' }]);
  });

  it('ends the run when the callback throws: the objects after it do not run and the outcomes are not returned', async () => {
    const ran: string[] = [];
    const broken = new Error('the callback broke');

    await expect(
      runPerObject({
        objects,
        work: async ({ object }) => {
          ran.push(object.id);
        },
        resultCallback: (error, result) => {
          void error;
          void result;
          throw broken;
        },
      })
    ).rejects.toBe(broken);
    expect(ran).toEqual(['one']);
  });

  it('ends the run when the callback throws for a failure too', async () => {
    const ran: string[] = [];
    const broken = new Error('the callback broke');

    await expect(
      runPerObject({
        objects,
        work: async ({ object }) => {
          ran.push(object.id);
          throw new Error('failed');
        },
        resultCallback: () => {
          throw broken;
        },
      })
    ).rejects.toBe(broken);
    expect(ran).toEqual(['one']);
  });

  it('makes the errorCallback throw when there is no callback, so the object fails', async () => {
    const part = new FrodoError('a part failed');

    const outcomes = await runPerObject({
      objects: [{ id: 'one' }, { id: 'two' }],
      work: async ({ object, errorCallback }) => {
        if (object.id === 'one') errorCallback(part);
        return 'fine';
      },
    });

    expect(outcomes[0].error?.originalErrors).toEqual([part]);
    expect(outcomes[1]).toEqual({ id: 'two' });
  });

  it('makes a throw of the callback, when the work reported a part through the errorCallback, the failure of that object: wrapped, the callback told, the run goes on', async () => {
    const broken = new Error('the callback broke');
    const ran: string[] = [];
    const told: string[] = [];
    let calls = 0;

    const outcomes = await runPerObject({
      objects: [{ id: 'one' }, { id: 'two' }, { id: 'three' }],
      work: async ({ object, errorCallback }) => {
        ran.push(object.id);
        if (object.id === 'one') errorCallback(new FrodoError('a part failed'));
        return `result of ${object.id}`;
      },
      resultCallback: (error, result) => {
        calls++;
        told.push(error ? error.message : `ok ${result}`);
        // the first call is the one that the errorCallback makes for the part: it throws
        if (calls === 1) throw broken;
      },
    });

    // the run goes on: every object ran and every object has its outcome
    expect(ran).toEqual(['one', 'two', 'three']);
    expect(outcomes.map((outcome) => outcome.id)).toEqual([
      'one',
      'two',
      'three',
    ]);
    // the throw is a throw of the work: it fails that object, wrapped once, with the callback's error as its cause
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(outcomes[0].error.message).toBe('Error processing one');
    expect(outcomes[0].error.originalErrors).toEqual([broken]);
    expect(outcomes[1]).toEqual({ id: 'two' });
    expect(outcomes[2]).toEqual({ id: 'three' });
    // the callback was told of the part, then of the failure of the object, then of the others
    expect(told).toEqual([
      'a part failed',
      'Error processing one',
      'ok result of two',
      'ok result of three',
    ]);
  });

  it('passes the leftOutCallback on as it is, and counts nothing itself', async () => {
    const leftOutCallback: LeftOutAttributesCallback = jest.fn();
    const seen: unknown[] = [];

    await runPerObject({
      objects,
      leftOutCallback,
      work: async (parameters) => {
        seen.push(parameters.leftOutCallback);
      },
    });

    expect(seen).toEqual([leftOutCallback, leftOutCallback, leftOutCallback]);
    expect(leftOutCallback).not.toHaveBeenCalled();
  });

  it('gives the work no leftOutCallback when it was given none', async () => {
    const seen: unknown[] = [];

    await runPerObject({
      objects: [{ id: 'one' }],
      work: async (parameters) => {
        seen.push(parameters.leftOutCallback);
      },
    });

    expect(seen).toEqual([undefined]);
  });

  it('gives the work the object itself, and the objects can have more than an id', async () => {
    const withBody = [{ id: 'one', body: { a: 1 } }];
    const bodies: unknown[] = [];

    await runPerObject({
      objects: withBody,
      work: async ({ object }) => {
        bodies.push(object);
      },
    });

    expect(bodies).toEqual(withBody);
    expect(bodies[0]).toBe(withBody[0]);
  });

  it('runs an object that has the id of an earlier one, and gives its own outcome', async () => {
    const outcomes = await runPerObject({
      objects: [{ id: 'same' }, { id: 'same' }],
      work: async () => undefined,
    });

    expect(outcomes).toEqual([{ id: 'same' }, { id: 'same' }]);
  });

  it('gives nothing for no objects', async () => {
    const resultCallback = jest.fn();

    await expect(
      runPerObject({ objects: [], work: async () => 1, resultCallback })
    ).resolves.toEqual([]);
    expect(resultCallback).not.toHaveBeenCalled();
  });

  it('prints nothing, for a success or a failure', async () => {
    const written: unknown[] = [];
    const spies = [
      jest.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
        written.push(chunk);
        return true;
      }),
      jest.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
        written.push(chunk);
        return true;
      }),
      ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
        jest.spyOn(console, method).mockImplementation((...args) => {
          written.push(args);
        })
      ),
    ];
    try {
      await runPerObject({
        objects,
        work: async ({ object }) => {
          if (object.id === 'two') throw new Error('failed');
        },
      });
    } finally {
      for (const spy of spies) spy.mockRestore();
    }

    expect(written).toEqual([]);
  });
});

describe('the owned folders of a single file', () => {
  it.each([
    ['kba/selfservice.kba.json', ['kba']],
    ['ui/ui-configuration.json', ['ui']],
    ['a/b/c.json', ['a/b']],
    ['sync/connectors/c.json', ['sync/connectors']],
  ])('is the folder that %s lies in', (path, folders) => {
    expect(ownedFoldersOf(path)).toEqual(folders);
  });

  it.each([['raw.json'], ['x'], ['.hidden.json']])(
    'is none for a file at the root of the set: %s (the file is the whole of what the type owns)',
    (path) => {
      expect(ownedFoldersOf(path)).toEqual([]);
    }
  );
});

describe('splitSingleton', () => {
  const object = {
    _id: 'x',
    _rev: '7',
    lastChanged: { date: 'yesterday' },
    createDate: 'before',
    text: 'a ${b}',
  };

  it('gives one file at the path, with the keys in order, the modified properties and `_rev` left out, and `${` escaped', () => {
    expect(splitSingleton({ type: TOYS, object, path: 'dir/x.json' })).toEqual({
      files: [
        {
          path: 'dir/x.json',
          content:
            '{\n  "_id": "x",\n  "createDate": "before",\n  "text": "a \\\\${b}"\n}\n',
        },
      ],
      ownedFolders: ['dir'],
    });
  });

  it('keeps `_rev` when the type keeps it, and the modified properties when it keeps them', () => {
    const file = splitSingleton({
      type: TOYS,
      object,
      path: 'dir/x.json',
      keepRev: true,
      keepModifiedProperties: true,
    }).files[0];

    expect(JSON.parse(file.content)).toMatchObject({
      _rev: '7',
      lastChanged: { date: 'yesterday' },
    });
  });

  it('owns no folder for a file at the root of the set, and gives the file its whole name', () => {
    expect(
      splitSingleton({ type: TOYS, object, path: 'x.json' })
    ).toMatchObject({
      files: [{ path: 'x.json' }],
      ownedFolders: [],
    });
  });

  it('refuses a path that is not a path of a file set, and does not change the object', () => {
    const before = JSON.stringify(object);

    expect(() =>
      splitSingleton({ type: TOYS, object, path: '../x.json' })
    ).toThrow();
    expect(JSON.stringify(object)).toBe(before);
  });
});

describe('mergeSingleton', () => {
  const state = stateOf('cloud');
  const merge = (
    files: Record<string, string>,
    more: { id?: string; idKey?: string | null } = {}
  ) =>
    mergeSingleton({
      reader: readerOf(files),
      path: 'dir/x.json',
      id: 'the-id',
      ...more,
      state,
    });

  it('gives the object that the file holds, with the placeholders filled', async () => {
    const given = stateOf('cloud');
    given.setEnv('NAME', 'filled');

    await expect(
      mergeSingleton({
        reader: readerOf({
          'dir/x.json': '{"_id":"the-id","a":"${NAME}","b":"\\\\${LITERAL}"}',
        }),
        path: 'dir/x.json',
        id: 'the-id',
        state: given,
      })
    ).resolves.toEqual({ _id: 'the-id', a: 'filled', b: '${LITERAL}' });
  });

  it('refuses a file whose id is not the id of the type, names the path and the id of the type, and never shows the id that the file holds', async () => {
    const failure = merge({ 'dir/x.json': '{"_id":"another-id"}' });

    await expect(failure).rejects.toBeInstanceOf(FrodoError);
    await expect(failure).rejects.toThrow(
      'The file dir/x.json does not hold the id of this type, "the-id".'
    );
    expect(((await failure.catch((e) => e)) as Error).message).not.toContain(
      'another-id'
    );
  });

  it('does not repeat an id of any length that the file holds', async () => {
    const failure = await merge({
      'dir/x.json': JSON.stringify({ _id: 'z'.repeat(5000) }),
    }).catch((error) => error);

    expect((failure as Error).message.length).toBeLessThan(120);
    expect((failure as Error).message).not.toContain('zzz');
  });

  it('compares the id in the content and never the name of the file', async () => {
    // the name of the file says `x`, the id of the type is `the-id`: the content decides, in both directions
    await expect(merge({ 'dir/x.json': '{"_id":"x"}' })).rejects.toThrow(
      'does not hold the id of this type, "the-id"'
    );
    await expect(
      mergeSingleton({
        reader: readerOf({ 'dir/x.json': '{"_id":"x"}' }),
        path: 'dir/x.json',
        id: 'x',
        state,
      })
    ).resolves.toEqual({ _id: 'x' });
  });

  it.each([
    ['..'],
    ['../managed/alpha_user'],
    ['../../am/json/realms/root/users/x'],
    ['the-id/../the-id'],
    ['The-Id'],
    ['the-id '],
    ['the-id\n'],
    ['​the-id'],
  ])('refuses the id %j, which is not the id of the type', async (foreign) => {
    await expect(
      merge({ 'dir/x.json': JSON.stringify({ _id: foreign }) })
    ).rejects.toThrow('does not hold the id of this type, "the-id"');
  });

  it.each([
    // the same letters to the eye, and to a comparison that normalises, but not the same id
    ['the full-width letters', 'ｔｈｅ-ｉｄ', 'the-id'],
    ['the Cyrillic letters', 'thе-іd', 'the-id'],
    ['a decomposed accent', 'café', 'café'],
    ['a composed accent', 'café', 'café'],
    ['a ligature', 'ﬁle', 'file'],
  ])(
    'compares the id as it is, with no normalisation: %s is not the id of the type',
    async (_what, held, id) => {
      await expect(
        mergeSingleton({
          reader: readerOf({ 'dir/x.json': JSON.stringify({ _id: held }) }),
          path: 'dir/x.json',
          id,
          state,
        })
      ).rejects.toThrow('does not hold the id of this type');
      // the id of the type itself is accepted, in the same form
      await expect(
        mergeSingleton({
          reader: readerOf({ 'dir/x.json': JSON.stringify({ _id: id }) }),
          path: 'dir/x.json',
          id,
          state,
        })
      ).resolves.toEqual({ _id: id });
    }
  );

  describe('a value of the state or of the process environment never reaches a message', () => {
    // the placeholders of a file are filled before the id is compared, so `${NAME}` can resolve to anything: a hostile file
    // set must not be able to print the value of a name that it picked
    const CANARY = 'canary-value-that-must-never-be-shown-4711';

    it('does not print the value that a placeholder in the id resolves to', async () => {
      const given = stateOf('cloud');
      given.setEnv('CANARY_NAME', CANARY);

      const error = await mergeSingleton({
        reader: readerOf({ 'dir/x.json': '{"_id":"${CANARY_NAME}"}' }),
        path: 'dir/x.json',
        id: 'the-id',
        state: given,
      }).catch((e) => e);

      expect(error).toBeInstanceOf(FrodoError);
      expect((error as Error).message).toBe(
        'The file dir/x.json does not hold the id of this type, "the-id".'
      );
      expect(everythingOf(error)).not.toContain(CANARY);
    });

    it('does not print the value of a variable of the process, when the state is told to read the environment', async () => {
      process.env.M1A_CANARY_NAME = CANARY;
      const given = stateOf('cloud');
      given.setUseProcessEnvironmentForPlaceholders(true);
      try {
        const error = await mergeSingleton({
          reader: readerOf({ 'dir/x.json': '{"_id":"${M1A_CANARY_NAME}"}' }),
          path: 'dir/x.json',
          id: 'the-id',
          state: given,
        }).catch((e) => e);

        expect(error).toBeInstanceOf(FrodoError);
        expect(everythingOf(error)).not.toContain(CANARY);
      } finally {
        delete process.env.M1A_CANARY_NAME;
      }
    });

    it('does not print it from a push either: not in the outcome, not in the output', async () => {
      const given = stateOf('cloud');
      given.setEnv('CANARY_NAME', CANARY);
      const written: string[] = [];
      const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
        (name) =>
          jest.spyOn(console, name).mockImplementation((...a: unknown[]) => {
            written.push(a.map(String).join(' '));
          })
      );
      const out = jest
        .spyOn(process.stdout, 'write')
        .mockImplementation((chunk: unknown) => {
          written.push(String(chunk));
          return true;
        });
      const err = jest
        .spyOn(process.stderr, 'write')
        .mockImplementation((chunk: unknown) => {
          written.push(String(chunk));
          return true;
        });
      let outcomes;
      try {
        outcomes = await mergeAndWriteSingleton({
          id: 'the-id',
          path: 'dir/x.json',
          merge: () =>
            mergeSingleton({
              reader: readerOf({ 'dir/x.json': '{"_id":"${CANARY_NAME}"}' }),
              path: 'dir/x.json',
              id: 'the-id',
              state: given,
            }),
          write: async () => ({}),
          state: given,
        });
      } finally {
        [...spies, out, err].forEach((spy) => spy.mockRestore());
      }

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
      expect(everythingOf(outcomes[0].error)).not.toContain(CANARY);
      expect(inspect(outcomes, { depth: null })).not.toContain(CANARY);
      expect(written.join('\n')).not.toContain(CANARY);
    });
  });

  it.each([
    ['holds no `_id`', '{"a":1}'],
    ['holds an empty `_id`', '{"_id":""}'],
    ['holds an `_id` that is not text', '{"_id":3}'],
    ['holds an array', '["the-id"]'],
    ['holds `null`', 'null'],
    ['holds a number', '5'],
  ])('refuses a file that %s, and names the file', async (_what, text) => {
    await expect(merge({ 'dir/x.json': text })).rejects.toThrow(
      'The file dir/x.json holds no _id that is a text.'
    );
  });

  it('refuses a file that is not there, and text that is not JSON, and names the file', async () => {
    await expect(merge({})).rejects.toThrow(
      'The file dir/x.json does not exist.'
    );
    await expect(merge({ 'dir/x.json': '{ no' })).rejects.toThrow(
      'Error parsing JSON from dir/x.json'
    );
  });

  it('reads one file and lists nothing', async () => {
    const asked: string[] = [];
    const inner = readerOf({
      'dir/x.json': '{"_id":"the-id"}',
      'dir/y.json': '{"_id":"y"}',
    });

    await mergeSingleton({
      reader: {
        listDirectory: async (path) => {
          asked.push(`list ${path}`);
          return inner.listDirectory(path);
        },
        readFile: async (path) => {
          asked.push(`read ${path}`);
          return inner.readFile(path);
        },
      },
      path: 'dir/x.json',
      id: 'the-id',
      state,
    });

    expect(asked).toEqual(['read dir/x.json']);
  });

  describe('for a type whose object holds no id (`idKey: null`)', () => {
    const noId = (files: Record<string, string>) =>
      merge(files, { idKey: null, id: 'domains' });

    it('takes the object as it is, and does not compare an `_id` that it happens to hold', async () => {
      await expect(
        noId({ 'dir/x.json': '{"domains":["a.example.com"]}' })
      ).resolves.toEqual({ domains: ['a.example.com'] });
      await expect(
        noId({ 'dir/x.json': '{"_id":"anything","domains":[]}' })
      ).resolves.toEqual({ _id: 'anything', domains: [] });
    });

    it.each([
      ['an array', '[1]'],
      ['`null`', 'null'],
      ['a number', '5'],
      ['a text', '"x"'],
    ])('refuses %s: an object is what the type has', async (_what, text) => {
      await expect(noId({ 'dir/x.json': text })).rejects.toThrow(
        'The file dir/x.json does not hold a JSON object.'
      );
    });

    it('refuses a file that is not there', async () => {
      await expect(noId({})).rejects.toThrow('does not exist');
    });
  });

  describe('for a type whose object keeps its id under another key', () => {
    it('compares that key', async () => {
      await expect(
        merge(
          { 'dir/x.json': '{"name":"the-id","_id":"ignored"}' },
          { idKey: 'name' }
        )
      ).resolves.toEqual({ name: 'the-id', _id: 'ignored' });
      await expect(
        merge({ 'dir/x.json': '{"name":"other"}' }, { idKey: 'name' })
      ).rejects.toThrow('does not hold the id of this type, "the-id"');
      await expect(
        merge({ 'dir/x.json': '{"_id":"the-id"}' }, { idKey: 'name' })
      ).rejects.toThrow('holds no name that is a text.');
    });
  });
});

describe('a pull then a push of a text that holds `${`', () => {
  // the split escapes every `${` and the merge reads it back as text: the text that goes in is the text that comes out,
  // whether or not a complete `${NAME}` is in the text, in the line or anywhere in the file
  it.each(ROUND_TRIP_TEXTS)(
    'gives back the text with $name',
    async ({ text, state: values }) => {
      const given = stateOf('cloud');
      for (const [name, value] of Object.entries(values ?? {})) {
        given.setEnv(name, value);
      }
      const object = { _id: 'the-id', text, list: [text], [`k ${text}`]: 1 };

      const set = splitSingleton({ type: TOYS, object, path: 'dir/x.json' });
      const merged = await mergeSingleton({
        reader: createMemoryFileSetReader(set),
        path: 'dir/x.json',
        id: 'the-id',
        state: given,
      });

      expect(merged).toEqual(object);
    }
  );

  it('gives back the text of a file that holds no complete placeholder anywhere, which a resolver that stops at once would give with the backslashes', async () => {
    const set = splitSingleton({
      type: TOYS,
      object: { _id: 'the-id', text: 'open ${ never closed' },
      path: 'dir/x.json',
    });

    // every line of the file is `"key": "value"`, and none of them holds a `}` after the `${`
    expect(set.files[0].content).toContain('open \\\\${ never closed');
    await expect(
      mergeSingleton({
        reader: createMemoryFileSetReader(set),
        path: 'dir/x.json',
        id: 'the-id',
        state: stateOf('cloud'),
      })
    ).resolves.toEqual({ _id: 'the-id', text: 'open ${ never closed' });
  });
});

describe('a reader that does not give text', () => {
  const CANARY = 'canary-content-that-must-never-be-shown-2468';
  const readerGiving = (answer: unknown): FileSetReader => ({
    listDirectory: async () => undefined,
    readFile: async () => answer as string,
  });

  it.each([
    ['a Buffer', Buffer.from(CANARY)],
    ['null', null],
    ['a number', 42],
    ['an object', { text: CANARY }],
    ['a function', () => CANARY],
  ])(
    'names the file and the fault for %s, and does not show what it gave',
    async (_what, answer) => {
      const failure = await readFileSetJson({
        reader: readerGiving(answer),
        path: 'dir/x.json',
        state: stateOf('cloud'),
      }).catch((error) => error);

      expect(failure).toBeInstanceOf(FrodoError);
      expect((failure as Error).message).toBe(
        'The reader did not return text for dir/x.json.'
      );
      expect(everythingOf(failure)).not.toContain(CANARY);
    }
  );

  it('is still no file when the reader gives undefined, and a file that is empty when it gives an empty text', async () => {
    await expect(
      readFileSetJson({
        reader: readerGiving(undefined),
        path: 'dir/x.json',
        state: stateOf('cloud'),
      })
    ).resolves.toBeUndefined();
    await expect(
      readFileSetJson({
        reader: readerGiving(''),
        path: 'dir/x.json',
        state: stateOf('cloud'),
      })
    ).rejects.toThrow('Error parsing JSON from dir/x.json');
  });
});

describe('mergeAndWriteSingleton', () => {
  const run = async (
    own: {
      merge?: () => Promise<unknown>;
      write?: (merged: unknown) => Promise<unknown>;
    } = {}
  ) => {
    const write = jest.fn(own.write ?? (async () => ({ answered: true })));
    const merge = jest.fn(own.merge ?? (async () => ({ merged: true })));
    const outcomes = await mergeAndWriteSingleton({
      id: 'the-id',
      path: 'dir/x.json',
      merge,
      write,
      state: stateOf('cloud'),
    });
    return { outcomes, write, merge };
  };

  it('merges once, writes what the merge gave, and gives one outcome with the id of the type and nothing of the answer of the write', async () => {
    const { outcomes, write, merge } = await run();

    expect(outcomes).toEqual([{ id: 'the-id' }]);
    expect(merge).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith({ merged: true });
  });

  it('is an outcome with the error and the path of the file when the merge fails; nothing is written', async () => {
    const { outcomes, write } = await run({
      merge: async () => {
        throw new FrodoError('The file dir/x.json does not exist.');
      },
    });

    expect(write).not.toHaveBeenCalled();
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].id).toBe('dir/x.json');
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(outcomes[0].error?.message).toBe('Error processing dir/x.json');
    expect(outcomes[0].error?.originalErrors[0].message).toBe(
      'The file dir/x.json does not exist.'
    );
  });

  it('is an outcome with the error and the id of the type when the write fails', async () => {
    const { outcomes } = await run({
      write: async () => {
        throw new FrodoError('The tenant refuses.');
      },
    });

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].id).toBe('the-id');
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(outcomes[0].error?.message).toBe('Error processing the-id');
    expect(outcomes[0].error?.originalErrors[0].message).toBe(
      'The tenant refuses.'
    );
  });

  it('takes a merge that throws something that is not an error for an error', async () => {
    const { outcomes } = await run({
      merge: async () => {
        throw 'not an error object';
      },
    });

    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(outcomes[0].error?.originalErrors[0].message).toBe(
      'not an error object'
    );
  });

  it('takes the id, the path, the merge, the write and the state, and gives the outcomes alone', async () => {
    await expect(
      mergeAndWriteSingleton({
        id: 'the-id',
        path: 'dir/x.json',
        merge: async () => 1,
        write: async () => 2,
        state: stateOf('cloud'),
      })
    ).resolves.toEqual([{ id: 'the-id' }]);
  });

  describe('a caller that still hands in a result callback (JavaScript, or a cast)', () => {
    const ENDINGS: {
      name: string;
      merge: () => Promise<unknown>;
      write: () => Promise<unknown>;
    }[] = [
      {
        name: 'a write that succeeds',
        merge: async () => ({ merged: true }),
        write: async () => ({ answered: true }),
      },
      {
        name: 'a write that fails',
        merge: async () => ({ merged: true }),
        write: async () => {
          throw new FrodoError('The tenant refuses.');
        },
      },
      {
        name: 'a merge that fails',
        merge: async () => {
          throw new FrodoError('The file dir/x.json does not exist.');
        },
        write: async () => ({ answered: true }),
      },
    ];

    it.each(ENDINGS)(
      'is not told how the push ended, for $name, and the outcomes are those of a push without it',
      async ({ merge, write }) => {
        const resultCallback = jest.fn();
        const without = await mergeAndWriteSingleton({
          id: 'the-id',
          path: 'dir/x.json',
          merge,
          write,
          state: stateOf('cloud'),
        });

        const handed = await mergeAndWriteSingleton({
          id: 'the-id',
          path: 'dir/x.json',
          merge,
          write,
          resultCallback,
          state: stateOf('cloud'),
        } as never);

        expect(resultCallback).not.toHaveBeenCalled();
        expect(handed).toHaveLength(1);
        expect(handed).toEqual(without);
        expect(handed[0].error?.message).toBe(without[0].error?.message);
      }
    );

    it('does not end a push with the error of a callback that throws: it is never called', async () => {
      const resultCallback = jest.fn(() => {
        throw new Error('the callback broke');
      });

      const outcomes = await mergeAndWriteSingleton({
        id: 'the-id',
        path: 'dir/x.json',
        merge: async () => ({ merged: true }),
        write: async () => ({ answered: true }),
        resultCallback,
        state: stateOf('cloud'),
      } as never);

      expect(outcomes).toEqual([{ id: 'the-id' }]);
      expect(resultCallback).not.toHaveBeenCalled();
    });
  });
});

describe('the callback types of OpsTypes', () => {
  it('LeftOutAttributesCallback takes the id and the names of the attributes and gives nothing', () => {
    const type = typeAlias('ops/OpsTypes.ts', 'LeftOutAttributesCallback').type;

    expect(ts.isFunctionTypeNode(type)).toBe(true);
    const signature = type as ts.FunctionTypeNode;
    expect(signature.parameters.map((p) => p.name.getText())).toEqual([
      'id',
      'attributes',
    ]);
    expect(signature.parameters.map((p) => p.type?.getText())).toEqual([
      'string',
      'string[]',
    ]);
    expect(signature.type.kind).toBe(ts.SyntaxKind.VoidKeyword);
  });

  it('the callback of the trusted jwt issuer is an alias of it, so its name and shape stay', () => {
    const type = typeAlias(
      'ops/OAuth2TrustedJwtIssuerOps.ts',
      'OAuth2TrustedJwtIssuerLeftOutAttributesCallback'
    ).type;

    expect(ts.isTypeReferenceNode(type)).toBe(true);
    expect((type as ts.TypeReferenceNode).typeName.getText()).toBe(
      'LeftOutAttributesCallback'
    );
  });

  it('PushOutcome is an id, an optional error, an optional skipped notice and what else a type has to tell', () => {
    const type = typeAlias('ops/OpsTypes.ts', 'PushOutcome').type;

    expect(ts.isTypeLiteralNode(type)).toBe(true);
    expect(
      (type as ts.TypeLiteralNode).members.map((m) => m.getText())
    ).toEqual([
      'id: string;',
      'error?: FrodoError;',
      'skipped?: string;',
      'notices?: string[];',
    ]);
  });
});

describe('the module stays pure', () => {
  const imports = importSpecifiersOf('src/ops/internal/FileSetEngine.ts');

  it('imports no module of the file system, the machine or other processes', () => {
    expect(imports.filter((s) => NODE_IO_MODULES.includes(s))).toEqual([]);
  });

  it('imports no layer above the ops, and not the facade or the package root', () => {
    expect(
      imports.filter((s) =>
        /^\.\.\/\.\.\/(api|lib|mcp|index)(\/|$)|^\.\.\/\.\.\/ext/.test(s)
      )
    ).toEqual([]);
  });

  it('imports exactly what it needs: the shared state and constants, the format and path rules, the file set types, the helpers of the ops layer and the check of the ESVs that an object names', () => {
    // `ExportImportUtils` holds the filling of placeholders and `getErrorCallback`; it is the one module of the list that
    // reaches the file system, for the functions that the engine does not call. `EsvPlaceholderPrecondition` is the one that
    // reaches the tenant (the lists of the ESVs), for the check before a write, and it reaches it only for an object that
    // names an ESV; it imports no module of the file system. `ErrorSerializationUtils` gives the copy of an error without its
    // request the answer as a message may say it. `SecretRuleStep` and the two modules of the rules for secrets are the step of
    // a pull for the secrets of an object, which is pure and imports no module of the file system
    expect([...imports].sort()).toEqual([
      '../../shared/Constants',
      '../../shared/State',
      '../../utils/ErrorSerializationUtils',
      '../../utils/ExportFileFormatUtils',
      '../../utils/ExportImportUtils',
      '../../utils/FileSetPathUtils',
      '../../utils/FileSetUtils',
      '../../utils/JsonUtils',
      '../../utils/RequestPathUtils',
      '../../utils/secrets/PullRule',
      '../../utils/secrets/ReplaceSecrets',
      '../FrodoError',
      '../OpsTypes',
      './EsvPlaceholderPrecondition',
      './SecretRuleStep',
    ]);
  });
});
