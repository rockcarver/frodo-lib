/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/RealmSingletonEngine
 *
 * The engine functions of a configuration type that has one object in every realm (`splitRealmSingletons`,
 * `readAndSplitRealmSingletons`, `mergeRealmSingletons` and `mergeAndWriteRealmSingletons` in
 * `src/ops/internal/RealmSingletonEngine.ts`). The tests use a type of their own, the toy, whose file is
 * `realms/<realm folder>/toy/one.json` and whose object has the id `toy/<realm>` (`toy/root` for the root realm), so what is
 * proved is what is about the realms: which are visited, that one that fails leaves the others, the root realm of Cloud, the
 * ids of the findings and of the outcomes, the realm of the state, and the check of the id before anything is sent.
 *
 * Hermetic: made-up objects and files, a reader over memory, a state with a made-up host, no tenant, no recording.
 */
import { jest } from '@jest/globals';
import { FrodoLib } from '../../lib/FrodoLib';
import Constants from '../../shared/Constants';
import { type State } from '../../shared/State';
import {
  chainOf,
  countingReader,
  everythingOf,
  facadePaths,
  newState,
  readerOf,
} from '../../test/utils/FileSetTestKit';
import { type FileSetReader } from '../../utils/FileSetUtils';
import { FrodoError } from '../FrodoError';
import {
  mergeAndWriteRealmSingletons,
  mergeRealmSingletons,
  readAndSplitRealmSingletons,
  splitRealmSingletons,
  type RealmSingletonAnswer,
  type RealmSingletonSpec,
} from './RealmSingletonEngine';

const toyIdOf = (realm: string): string =>
  realm === '/' ? 'toy/root' : `toy/${realm}`;

/** The toy: one file for each realm, in a folder of the type, and an id that the realm makes. */
const TOY: RealmSingletonSpec = {
  type: { key: 'toys', secrets: 'none' },
  pathOf: (realmFolder) => `realms/${realmFolder}/toy/one.json`,
  idOf: toyIdOf,
  keepRev: true,
  ownsFolder: true,
};

const toy = (realm: string, more: Record<string, unknown> = {}) => ({
  _id: toyIdOf(realm),
  ...more,
});
const fileOfToy = (realm: string, more: Record<string, unknown> = {}) =>
  `${JSON.stringify(toy(realm, more))}\n`;
const read = (realm: string, object: unknown): RealmSingletonAnswer => ({
  realm,
  read: { object },
});

const forgeops = (): State => {
  const state = newState();
  state.setDeploymentType('forgeops');
  return state;
};

/** An error that carries the request that failed and what the tenant said, as the library's errors do. */
const failedRequest = (status: number, message: string): FrodoError =>
  new FrodoError(
    'Error reading config entity toy/alpha',
    Object.assign(new Error(`Request failed with status code ${status}`), {
      name: 'AxiosError',
      config: { url: 'https://openam-matrix.example.com/openidm/config/toy' },
      response: { status, data: { message } },
    })
  );

describe('the split', () => {
  it('writes one file for each realm at the path that the type gives it, with the id of the object kept and `_rev` kept when the type keeps it', () => {
    const result = splitRealmSingletons({
      answers: [
        read('alpha', toy('alpha', { _rev: '3', value: 1 })),
        read('bravo', toy('bravo', { value: 2 })),
      ],
      spec: TOY,
    });

    expect(result.fileSet.files).toEqual([
      {
        path: 'realms/alpha/toy/one.json',
        content: `${JSON.stringify({ _id: 'toy/alpha', _rev: '3', value: 1 }, null, 2)}\n`,
      },
      {
        path: 'realms/bravo/toy/one.json',
        content: `${JSON.stringify({ _id: 'toy/bravo', value: 2 }, null, 2)}\n`,
      },
    ]);
    expect(result.findings).toEqual([]);
  });

  it('leaves `_rev` out when the type does not keep it, and the modified properties unless the type keeps them', () => {
    const answers = [
      read(
        'alpha',
        toy('alpha', {
          _rev: '3',
          lastModifiedBy: 'a',
          nested: { modified: 1 },
        })
      ),
    ];

    const plain = splitRealmSingletons({
      answers,
      spec: { ...TOY, keepRev: false },
    });
    const keeping = splitRealmSingletons({
      answers,
      spec: { ...TOY, keepRev: true, keepModifiedProperties: true },
    });

    expect(JSON.parse(plain.fileSet.files[0].content)).toEqual({
      _id: 'toy/alpha',
      nested: {},
    });
    expect(JSON.parse(keeping.fileSet.files[0].content)).toEqual({
      _id: 'toy/alpha',
      _rev: '3',
      lastModifiedBy: 'a',
      nested: { modified: 1 },
    });
  });

  it('escapes every `${` so that a push reads it as text', () => {
    const result = splitRealmSingletons({
      answers: [read('alpha', toy('alpha', { text: 'a ${NAME} b' }))],
      spec: TOY,
    });

    expect(result.fileSet.files[0].content).toContain('a \\\\${NAME} b');
  });

  it('owns the folder of the file of each realm that was read, and none for a realm that was not', () => {
    const result = splitRealmSingletons({
      answers: [
        read('alpha', toy('alpha')),
        { realm: 'bravo', error: new Error('no') },
        { realm: 'charlie', read: { offered: false } },
        read('delta', 'not an object'),
      ],
      spec: TOY,
    });

    expect(result.fileSet.ownedFolders).toEqual(['realms/alpha/toy']);
  });

  it('owns no folder when the type shares the folder with other types', () => {
    const result = splitRealmSingletons({
      answers: [read('alpha', toy('alpha'))],
      spec: { ...TOY, ownsFolder: false },
    });

    expect(result.fileSet.files).toHaveLength(1);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('gives a finding that names the realm folder and holds the cause for a realm that failed, writes no file and owns no folder for it, and writes the others', () => {
    const result = splitRealmSingletons({
      answers: [
        read('alpha', toy('alpha')),
        { realm: 'bravo', error: failedRequest(500, 'boom') },
        read('charlie', toy('charlie')),
      ],
      spec: TOY,
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      'realms/alpha/toy/one.json',
      'realms/charlie/toy/one.json',
    ]);
    expect(result.fileSet.ownedFolders).toEqual([
      'realms/alpha/toy',
      'realms/charlie/toy',
    ]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      kind: 'unreadable',
      id: 'bravo',
    });
    expect(result.findings[0].message).toBe(
      'the realm could not be read: Error reading config entity toy/alpha | Network error: | URL: https://openam-matrix.example.com/openidm/config/toy | Status: 500 | Message: boom'
    );
  });

  it('writes the cause on one line with every control character escaped, and cuts a long one', () => {
    const hostile = new FrodoError(
      'bad \u001b[31mred\u001b[0m \u202eevil\u200b \ud800 end\u0007\u2028x',
      new Error('inner\r\nline')
    );
    const long = new Error('x'.repeat(900));

    const result = splitRealmSingletons({
      answers: [
        { realm: 'alpha', error: hostile },
        { realm: 'bravo', error: long },
        { realm: 'charlie', error: 'a plain text' },
      ],
      spec: TOY,
    });

    const [first, second, third] = result.findings.map((f) => f.message);
    expect(first).toBe(
      'the realm could not be read: bad \\u{1b}[31mred\\u{1b}[0m \\u{202e}evil\\u{200b} \\u{d800} end\\u{7}\\u{2028}x | inner'.concat(
        ' | line'
      )
    );
    // eslint-disable-next-line no-control-regex
    expect(first).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
    expect(second).toBe(`the realm could not be read: ${'x'.repeat(500)}...`);
    expect(third).toBe('the realm could not be read: a plain text');
  });

  it('refuses a realm that is not a name or a path of names, writes nothing for it, and names it as it was given', () => {
    const result = splitRealmSingletons({
      answers: ['..', 'a%2fb', ';x', '${REALM}', 'a\u0001b'].map((realm) =>
        read(realm, toy('alpha'))
      ),
      spec: TOY,
    });

    expect(result.fileSet.files).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', '..'],
      ['refused', 'a%2fb'],
      ['refused', ';x'],
      ['refused', '${REALM}'],
      ['refused', 'a\u0001b'],
    ]);
  });

  it('gives a notice for a realm that does not offer the type, and no file', () => {
    const result = splitRealmSingletons({
      answers: [{ realm: 'alpha', read: { offered: false } }],
      spec: TOY,
    });

    expect(result.fileSet.files).toEqual([]);
    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha',
        message: 'the realm does not offer this type of object',
      },
    ]);
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['a text', 'text'],
    ['a number', 7],
    ['nothing', undefined],
  ])('takes an answer that is %s for an unreadable realm', (_name, object) => {
    const result = splitRealmSingletons({
      answers: [read('alpha', object)],
      spec: TOY,
    });

    expect(result.fileSet.files).toEqual([]);
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha',
        message: 'the answer is not an object',
      },
    ]);
  });

  it.each([
    ['another realm', { _id: 'toy/bravo' }],
    ['nothing', {}],
    ['a number', { _id: 7 }],
    ['the id in another case', { _id: 'Toy/alpha' }],
    ['the id with a blank', { _id: 'toy/alpha ' }],
  ])(
    'refuses an object whose `_id` is %s, because a push would refuse its file, and never shows the id',
    (_name, object) => {
      const result = splitRealmSingletons({
        answers: [read('alpha', object)],
        spec: TOY,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0]).toMatchObject({
        kind: 'refused',
        id: 'alpha',
      });
      expect(result.findings[0].message).not.toContain('toy/bravo');
    }
  );

  it('takes the object as it is when the type has no id, whatever it holds', () => {
    const result = splitRealmSingletons({
      answers: [read('alpha', { some: 'thing' })],
      spec: { ...TOY, idOf: null },
    });

    expect(result.findings).toEqual([]);
    expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
      some: 'thing',
    });
  });

  it('refuses a realm for which the type cannot make a path, and one whose path is not a path of a file set', () => {
    const result = splitRealmSingletons({
      answers: [read('alpha', toy('alpha')), read('bravo', toy('bravo'))],
      spec: {
        ...TOY,
        pathOf: (realmFolder) => {
          if (realmFolder === 'alpha') throw new Error('no name for this');
          return `../${realmFolder}.json`;
        },
      },
    });

    expect(result.fileSet.files).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(result.findings).toEqual([
      { kind: 'refused', id: 'alpha', message: 'it leaves no file name' },
      { kind: 'refused', id: 'bravo', message: 'it leaves no file name' },
    ]);
  });

  it('reports the later of two realms whose files have one path on a file system that ignores case, and writes the first', () => {
    const result = splitRealmSingletons({
      answers: [read('alpha', toy('alpha')), read('Alpha', toy('Alpha'))],
      spec: TOY,
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      'realms/alpha/toy/one.json',
    ]);
    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'Alpha',
        firstId: 'alpha',
        message: 'another realm has the same file name',
      },
    ]);
  });

  it('gives the findings in the order of the answers, and does not change the answers', () => {
    const answers: RealmSingletonAnswer[] = [
      { realm: 'zulu', error: new Error('z') },
      read('alpha', toy('alpha')),
      { realm: 'bravo', read: { offered: false } },
      read('..', {}),
    ];
    const before = JSON.stringify(answers, (_key, value) =>
      value instanceof Error ? value.message : value
    );

    const result = splitRealmSingletons({ answers, spec: TOY });

    expect(result.findings.map((f) => f.id)).toEqual(['zulu', 'bravo', '..']);
    expect(
      JSON.stringify(answers, (_key, value) =>
        value instanceof Error ? value.message : value
      )
    ).toBe(before);
  });

  it('gives an empty set that owns nothing for no answers', () => {
    expect(splitRealmSingletons({ answers: [], spec: TOY })).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [],
    });
  });
});

describe('the pull', () => {
  const ALL = async () => ['/', 'alpha', 'bravo'];
  const readToy =
    (state: State, seenRealms: string[] = []) =>
    async (realm: string) => {
      seenRealms.push(`${realm}@${state.getRealm()}`);
      return { object: toy(realm) };
    };

  it('reads each realm of the deployment with the state set to it, leaves out the root realm of Cloud, and puts the realm of the caller back', async () => {
    const state = newState();
    state.setRealm('caller');
    const seenRealms: string[] = [];

    const result = await readAndSplitRealmSingletons({
      realmNames: ALL,
      readRealm: readToy(state, seenRealms),
      spec: TOY,
      state,
    });

    expect(seenRealms).toEqual(['alpha@alpha', 'bravo@bravo']);
    expect(state.getRealm()).toBe('caller');
    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      'realms/alpha/toy/one.json',
      'realms/bravo/toy/one.json',
    ]);
  });

  it('visits the root realm of a deployment that is not Cloud, with the folder `root`', async () => {
    const state = forgeops();

    const result = await readAndSplitRealmSingletons({
      realmNames: ALL,
      readRealm: readToy(state),
      spec: TOY,
      state,
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      'realms/alpha/toy/one.json',
      'realms/bravo/toy/one.json',
      'realms/root/toy/one.json',
    ]);
    expect(JSON.parse(result.fileSet.files[2].content)._id).toBe('toy/root');
  });

  it('reads the one realm that was asked for, and does not ask for the list of realms', async () => {
    const state = newState();
    const realmNames = jest.fn(ALL);
    const seenRealms: string[] = [];

    const result = await readAndSplitRealmSingletons({
      realm: 'bravo',
      realmNames,
      readRealm: readToy(state, seenRealms),
      spec: TOY,
      state,
    });

    expect(realmNames).not.toHaveBeenCalled();
    expect(seenRealms).toEqual(['bravo@bravo']);
    expect(result.fileSet.ownedFolders).toEqual(['realms/bravo/toy']);
  });

  it('takes the default realm key for every realm', async () => {
    const state = newState();
    const realmNames = jest.fn(ALL);

    const result = await readAndSplitRealmSingletons({
      realm: Constants.DEFAULT_REALM_KEY,
      realmNames,
      readRealm: readToy(state),
      spec: TOY,
      state,
    });

    expect(realmNames).toHaveBeenCalledTimes(1);
    expect(result.fileSet.files).toHaveLength(2);
  });

  it('answers the root realm of Cloud when it was asked for with one notice, an empty set and no request', async () => {
    const state = newState();
    const realmNames = jest.fn(ALL);
    const readRealm = jest.fn(readToy(state));

    const result = await readAndSplitRealmSingletons({
      realm: '/',
      realmNames,
      readRealm,
      spec: TOY,
      state,
    });

    expect(realmNames).not.toHaveBeenCalled();
    expect(readRealm).not.toHaveBeenCalled();
    expect(result).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [
        {
          kind: 'notice',
          id: 'root',
          message:
            'the root realm of a Cloud deployment has no objects of this type',
        },
      ],
    });
  });

  it('reads the root realm of a deployment that is not Cloud when it was asked for', async () => {
    const state = forgeops();
    const seenRealms: string[] = [];

    await readAndSplitRealmSingletons({
      realm: '/',
      realmNames: ALL,
      readRealm: readToy(state, seenRealms),
      spec: TOY,
      state,
    });

    expect(seenRealms).toEqual(['/@/']);
  });

  it('gives the finding of a realm whose read throws, with the cause, reads the others, and puts the realm of the caller back', async () => {
    const state = newState();
    state.setRealm('caller');

    const result = await readAndSplitRealmSingletons({
      realmNames: async () => ['alpha', 'bravo', 'charlie'],
      readRealm: async (realm) => {
        if (realm === 'bravo') throw failedRequest(404, 'not there');
        return { object: toy(realm) };
      },
      spec: TOY,
      state,
    });

    expect(state.getRealm()).toBe('caller');
    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      'realms/alpha/toy/one.json',
      'realms/charlie/toy/one.json',
    ]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      kind: 'unreadable',
      id: 'bravo',
    });
    expect(result.findings[0].message).toContain('Status: 404');
    expect(result.findings[0].message).toContain('Message: not there');
  });

  it('gives one finding that names the list, with the status and not the text of the error, when the list of realms cannot be read, and reads nothing', async () => {
    const state = newState();
    const readRealm = jest.fn(readToy(state));

    const result = await readAndSplitRealmSingletons({
      realmNames: async () => {
        throw failedRequest(403, 'a secret reason');
      },
      readRealm,
      spec: TOY,
      state,
    });

    expect(readRealm).not.toHaveBeenCalled();
    expect(result).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [
        {
          kind: 'unreadable',
          id: 'realms',
          message: 'the list of realms could not be read (HTTP 403)',
        },
      ],
    });
  });

  it('sends no request for a realm that is not a name and says why', async () => {
    const state = newState();
    const readRealm = jest.fn(readToy(state));

    const result = await readAndSplitRealmSingletons({
      realmNames: async () => ['alpha', '..', 'a%2fb', '${REALM}'],
      readRealm,
      spec: TOY,
      state,
    });

    expect(readRealm.mock.calls.map(([realm]) => realm)).toEqual(['alpha']);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', '..'],
      ['refused', 'a%2fb'],
      ['refused', '${REALM}'],
    ]);
    expect(result.fileSet.files).toHaveLength(1);
  });

  it('gives a notice for a realm that says it does not offer the type', async () => {
    const state = newState();

    const result = await readAndSplitRealmSingletons({
      realmNames: async () => ['alpha', 'bravo'],
      readRealm: async (realm) =>
        realm === 'alpha' ? { offered: false } : { object: toy(realm) },
      spec: TOY,
      state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha',
        message: 'the realm does not offer this type of object',
      },
    ]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      'realms/bravo/toy/one.json',
    ]);
  });
});

describe('the merge', () => {
  it('reads the file of each realm folder, in the order of the folders, lists `realms` once and reads nothing else', async () => {
    const { reader, asked } = countingReader({
      'realms/bravo/toy/one.json': fileOfToy('bravo'),
      'realms/alpha/toy/one.json': fileOfToy('alpha'),
      'realms/alpha/toy/other.json': fileOfToy('alpha'),
      'realms/alpha/other/one.json': fileOfToy('alpha'),
    });

    const merged = await mergeRealmSingletons({
      reader,
      spec: TOY,
      state: newState(),
    });

    expect(merged.map((m) => [m.realm, m.path])).toEqual([
      ['alpha', 'realms/alpha/toy/one.json'],
      ['bravo', 'realms/bravo/toy/one.json'],
    ]);
    expect(asked.listed).toEqual(['realms']);
    expect(asked.read).toEqual([
      'realms/alpha/toy/one.json',
      'realms/bravo/toy/one.json',
    ]);
  });

  it('reads the one realm that was asked for, and lists nothing', async () => {
    const { reader, asked } = countingReader({
      'realms/alpha/toy/one.json': fileOfToy('alpha'),
      'realms/bravo/toy/one.json': fileOfToy('bravo'),
    });

    const merged = await mergeRealmSingletons({
      reader,
      realm: 'bravo',
      spec: TOY,
      state: newState(),
    });

    expect(merged.map((m) => m.realm)).toEqual(['bravo']);
    expect(asked.listed).toEqual([]);
    expect(asked.read).toEqual(['realms/bravo/toy/one.json']);
  });

  it('gives the object with its placeholders filled, and the realm and the path', async () => {
    const state = newState();
    state.setEnv('FILLED', 'the value');

    const [merged] = await mergeRealmSingletons({
      reader: readerOf({
        'realms/alpha/toy/one.json': fileOfToy('alpha', { text: '${FILLED}' }),
      }),
      spec: TOY,
      state,
    });

    expect(merged).toEqual({
      realm: 'alpha',
      realmFolder: 'alpha',
      path: 'realms/alpha/toy/one.json',
      object: { _id: 'toy/alpha', text: 'the value' },
    });
  });

  it('says a realm folder has no file with `missing`, and does not fail for it', async () => {
    const [merged] = await mergeRealmSingletons({
      reader: readerOf({ 'realms/alpha/toy/other.json': '{}' }),
      spec: TOY,
      state: newState(),
    });

    expect(merged).toEqual({
      realm: 'alpha',
      realmFolder: 'alpha',
      path: 'realms/alpha/toy/one.json',
      missing: true,
    });
  });

  it.each([
    ['is not JSON', 'not json', /Error parsing JSON from/],
    ['holds an array', '[]', /does not hold a JSON object/],
    ['holds null', 'null', /does not hold a JSON object/],
    ['holds no id', '{"a":1}', /holds no _id that is a text/],
    ['holds an empty id', '{"_id":""}', /holds no _id that is a text/],
    [
      'holds an id that is not a text',
      '{"_id":3}',
      /holds no _id that is a text/,
    ],
    [
      'holds the id of another realm',
      '{"_id":"toy/bravo"}',
      /does not hold the id of this type in this realm/,
    ],
    [
      'holds the id in another case',
      '{"_id":"TOY/alpha"}',
      /does not hold the id of this type in this realm/,
    ],
    [
      'holds a placeholder for its id',
      '{"_id":"${ID}"}',
      /No value found for placeholder/,
    ],
  ])(
    'gives an error with the path for a file that %s, and the other realms are still read',
    async (_name, text, message) => {
      const merged = await mergeRealmSingletons({
        reader: readerOf({
          'realms/alpha/toy/one.json': text,
          'realms/bravo/toy/one.json': fileOfToy('bravo'),
        }),
        spec: TOY,
        state: newState(),
      });

      expect(merged[0].error).toBeInstanceOf(FrodoError);
      expect(everythingOf(merged[0].error)).toMatch(message);
      expect(merged[0].path).toBe('realms/alpha/toy/one.json');
      expect(merged[0].object).toBeUndefined();
      expect(merged[1].object).toEqual(toy('bravo'));
    }
  );

  it('visits the realm folders in ordinal order whatever order the reader lists them in', async () => {
    const inner = readerOf({
      'realms/alpha/toy/one.json': fileOfToy('alpha'),
      'realms/bravo/toy/one.json': fileOfToy('bravo'),
      'realms/charlie/toy/one.json': fileOfToy('charlie'),
    });
    const reader: FileSetReader = {
      listDirectory: async (path) =>
        ((await inner.listDirectory(path)) ?? []).reverse(),
      readFile: (path) => inner.readFile(path),
    };

    const merged = await mergeRealmSingletons({
      reader,
      spec: TOY,
      state: newState(),
    });

    expect(merged.map((m) => m.realm)).toEqual(['alpha', 'bravo', 'charlie']);
  });

  it('never puts the id that a file holds into the error', async () => {
    const state = newState();
    state.setEnv('SECRET_ID', 'toy/secret-value');
    const [merged] = await mergeRealmSingletons({
      reader: readerOf({
        'realms/alpha/toy/one.json': '{"_id":"${SECRET_ID}"}',
      }),
      spec: TOY,
      state,
    });

    expect(merged.error).toBeInstanceOf(FrodoError);
    expect(everythingOf(merged.error)).not.toContain('secret-value');
  });

  it('takes a file as it is when the type has no id', async () => {
    const [merged] = await mergeRealmSingletons({
      reader: readerOf({ 'realms/alpha/toy/one.json': '{"a":1}' }),
      spec: { ...TOY, idOf: null },
      state: newState(),
    });

    expect(merged.object).toEqual({ a: 1 });
  });

  it('still refuses a file that is not an object when the type has no id', async () => {
    const [merged] = await mergeRealmSingletons({
      reader: readerOf({ 'realms/alpha/toy/one.json': '[1]' }),
      spec: { ...TOY, idOf: null },
      state: newState(),
    });

    expect(merged.error).toBeInstanceOf(FrodoError);
  });

  it('takes the object out of its wrapper with the step of the type, before the id is checked', async () => {
    const unwrap = jest.fn(
      ({ data, id }: { data: Record<string, unknown>; id: string }) =>
        (data.wrapped as Record<string, unknown>)?.[id] === undefined
          ? data
          : ((data.wrapped as Record<string, unknown>)[id] as Record<
              string,
              unknown
            >)
    );

    const merged = await mergeRealmSingletons({
      reader: readerOf({
        'realms/alpha/toy/one.json': JSON.stringify({
          wrapped: { 'toy/alpha': toy('alpha', { a: 1 }) },
        }),
        'realms/bravo/toy/one.json': fileOfToy('bravo'),
        'realms/charlie/toy/one.json': JSON.stringify({
          wrapped: { 'toy/other': toy('other') },
        }),
      }),
      spec: { ...TOY, unwrap },
      state: newState(),
    });

    expect(merged[0].object).toEqual(toy('alpha', { a: 1 }));
    expect(merged[1].object).toEqual(toy('bravo'));
    expect(merged[2].error).toBeInstanceOf(FrodoError);
    expect(unwrap).toHaveBeenCalledWith({
      data: expect.any(Object),
      id: 'toy/alpha',
    });
  });

  it('reads the folder `root` as the root realm on a deployment that is not Cloud, and leaves it on Cloud', async () => {
    const files = { 'realms/root/toy/one.json': fileOfToy('/') };

    const onForgeops = await mergeRealmSingletons({
      reader: readerOf(files),
      spec: TOY,
      state: forgeops(),
    });
    const onCloud = await mergeRealmSingletons({
      reader: readerOf(files),
      spec: TOY,
      state: newState(),
    });

    expect(onForgeops).toHaveLength(1);
    expect(onForgeops[0]).toMatchObject({ realm: '/', realmFolder: 'root' });
    expect(onForgeops[0].object).toEqual(toy('/'));
    expect(onCloud).toEqual([]);
  });

  it('gives an error and reads nothing for a folder that is not the name of a realm', async () => {
    const { reader, asked } = countingReader({
      'realms/a%2fb/toy/one.json': fileOfToy('a%2fb'),
      'realms/;x/toy/one.json': fileOfToy(';x'),
      'realms/alpha/toy/one.json': fileOfToy('alpha'),
    });

    const merged = await mergeRealmSingletons({
      reader,
      spec: TOY,
      state: newState(),
    });

    expect(merged.map((m) => [m.realm, m.error ? 'error' : 'ok'])).toEqual([
      [';x', 'error'],
      ['a%2fb', 'error'],
      ['alpha', 'ok'],
    ]);
    expect(asked.read).toEqual(['realms/alpha/toy/one.json']);
  });

  it('gives an error for a realm whose path the type cannot make, and for one that is not a path of a file set', async () => {
    const merged = await mergeRealmSingletons({
      reader: readerOf({ 'realms/alpha/x': '', 'realms/bravo/x': '' }),
      spec: {
        ...TOY,
        pathOf: (realmFolder) => {
          if (realmFolder === 'alpha') throw new Error('no name');
          return `../${realmFolder}.json`;
        },
      },
      state: newState(),
    });

    expect(merged.map((m) => m.error instanceof FrodoError)).toEqual([
      true,
      true,
    ]);
    expect(merged.every((m) => m.path === undefined)).toBe(true);
  });

  it('gives an error for a file that the reader cannot read, and reads the others', async () => {
    const inner = readerOf({
      'realms/alpha/toy/one.json': fileOfToy('alpha'),
      'realms/bravo/toy/one.json': fileOfToy('bravo'),
    });
    const reader: FileSetReader = {
      listDirectory: (path) => inner.listDirectory(path),
      readFile: async (path) => {
        if (path.includes('alpha')) throw new Error('disk on fire');
        return inner.readFile(path);
      },
    };

    const merged = await mergeRealmSingletons({
      reader,
      spec: TOY,
      state: newState(),
    });

    expect(merged[0].error).toBeInstanceOf(FrodoError);
    expect(
      chainOf(merged[0].error).some((e) => /disk on fire/.test(String(e)))
    ).toBe(true);
    expect(merged[1].object).toEqual(toy('bravo'));
  });

  it('rejects when the reader cannot list `realms`, and does not list it for a realm that was named', async () => {
    const reader: FileSetReader = {
      listDirectory: async () => {
        throw new Error('no listing');
      },
      readFile: async () => fileOfToy('alpha'),
    };

    await expect(
      mergeRealmSingletons({ reader, spec: TOY, state: newState() })
    ).rejects.toThrow();
    await expect(
      mergeRealmSingletons({
        reader,
        realm: 'alpha',
        spec: TOY,
        state: newState(),
      })
    ).resolves.toHaveLength(1);
  });

  it('gives nothing for a file set that has no realms folder', async () => {
    expect(
      await mergeRealmSingletons({
        reader: readerOf({}),
        spec: TOY,
        state: newState(),
      })
    ).toEqual([]);
  });

  it('takes the folders below `realms` for realms and leaves a plain file there alone: it is not a realm and nothing is read for it', async () => {
    const { reader, asked } = countingReader({
      'realms/alpha/toy/one.json': fileOfToy('alpha'),
      'realms/stray.txt': 'not a realm',
      'realms/zeta.json': fileOfToy('zeta'),
    });

    const merged = await mergeRealmSingletons({
      reader,
      spec: TOY,
      state: newState(),
    });

    expect(merged.map(({ realm }) => realm)).toEqual(['alpha']);
    expect(asked.read).toEqual(['realms/alpha/toy/one.json']);
  });
});

describe('the push', () => {
  const files = {
    'realms/bravo/toy/one.json': fileOfToy('bravo', { v: 2 }),
    'realms/alpha/toy/one.json': fileOfToy('alpha', { v: 1 }),
  };

  it('writes the object of each realm folder with the state set to the realm, in the order of the folders, and puts the realm of the caller back', async () => {
    const state = newState();
    state.setRealm('caller');
    const writes: unknown[] = [];

    const outcomes = await mergeAndWriteRealmSingletons({
      reader: readerOf(files),
      spec: TOY,
      write: async ({ realm, id, object }) => {
        writes.push([realm, id, object, state.getRealm()]);
      },
      state,
    });

    expect(writes).toEqual([
      ['alpha', 'toy/alpha', toy('alpha', { v: 1 }), 'alpha'],
      ['bravo', 'toy/bravo', toy('bravo', { v: 2 }), 'bravo'],
    ]);
    expect(outcomes).toEqual([{ id: 'alpha' }, { id: 'bravo' }]);
    expect(state.getRealm()).toBe('caller');
  });

  it('gives no outcome for a plain file below `realms`: it is not a realm folder', async () => {
    const write = jest.fn(async (_parameters: unknown) => undefined);

    const outcomes = await mergeAndWriteRealmSingletons({
      reader: readerOf({
        ...files,
        'realms/stray.txt': 'not a realm',
      }),
      spec: TOY,
      write,
      state: newState(),
    });

    expect(outcomes).toEqual([{ id: 'alpha' }, { id: 'bravo' }]);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('writes the one realm that was asked for', async () => {
    const write = jest.fn(async () => undefined);

    const outcomes = await mergeAndWriteRealmSingletons({
      reader: readerOf(files),
      realm: 'bravo',
      spec: TOY,
      write,
      state: newState(),
    });

    expect(write).toHaveBeenCalledTimes(1);
    expect(outcomes).toEqual([{ id: 'bravo' }]);
  });

  it('gives no id to the write for a type that has none', async () => {
    const write = jest.fn(async (_parameters: unknown) => undefined);

    await mergeAndWriteRealmSingletons({
      reader: readerOf({ 'realms/alpha/toy/one.json': '{"a":1}' }),
      spec: { ...TOY, idOf: null },
      write,
      state: newState(),
    });

    expect(write).toHaveBeenCalledWith({
      realm: 'alpha',
      id: undefined,
      object: { a: 1 },
    });
  });

  it('gives the error of a write as the error of its outcome, without the request that failed, and writes the other realms', async () => {
    const request = Object.assign(new Error('Request failed'), {
      name: 'AxiosError',
      isAxiosError: true,
      config: {
        url: 'https://openam-matrix.example.com/openidm/config/toy/alpha',
        method: 'put',
        data: '{"key":"a-secret-from-a-variable"}',
        headers: { Authorization: 'Bearer sample-bearer-token' },
      },
      response: { status: 500, statusText: 'x', data: { message: 'boom' } },
    });
    const written: string[] = [];

    const outcomes = await mergeAndWriteRealmSingletons({
      reader: readerOf(files),
      spec: TOY,
      write: async ({ realm }) => {
        written.push(realm);
        if (realm === 'alpha') throw new FrodoError('Error importing', request);
      },
      state: newState(),
    });

    expect(written).toEqual(['alpha', 'bravo']);
    expect(outcomes[0].id).toBe('alpha');
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[0].error)).not.toContain('a-secret-from');
    expect(everythingOf(outcomes[0].error)).not.toContain('sample-bearer');
    expect(outcomes[1]).toEqual({ id: 'bravo' });
  });

  it('puts the realm of the caller back when a write throws', async () => {
    const state = newState();
    state.setRealm('caller');

    await mergeAndWriteRealmSingletons({
      reader: readerOf(files),
      spec: TOY,
      write: async () => {
        throw new Error('no');
      },
      state,
    });

    expect(state.getRealm()).toBe('caller');
  });

  it('skips a realm folder that has no file, with no request and no error, and keeps the order', async () => {
    const write = jest.fn(async (_parameters: unknown) => undefined);

    const outcomes = await mergeAndWriteRealmSingletons({
      reader: readerOf({
        ...files,
        'realms/alpha2/toy/other.json': '{}',
      }),
      spec: TOY,
      write,
      state: newState(),
    });

    expect(outcomes.map(({ id }) => id)).toEqual(['alpha', 'alpha2', 'bravo']);
    expect(outcomes[1].error).toBeUndefined();
    expect(outcomes[1].skipped).toBe(
      'the file set has no file realms/alpha2/toy/one.json for this realm'
    );
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('fails a realm that was asked for and has no file', async () => {
    const write = jest.fn(async (_parameters: unknown) => undefined);

    const outcomes = await mergeAndWriteRealmSingletons({
      reader: readerOf(files),
      realm: 'charlie',
      spec: TOY,
      write,
      state: newState(),
    });

    expect(write).not.toHaveBeenCalled();
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].id).toBe('charlie');
    expect(outcomes[0].skipped).toBeUndefined();
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
  });

  it('treats the default realm key as no realm: a folder without a file is skipped and not a failure', async () => {
    const outcomes = await mergeAndWriteRealmSingletons({
      reader: readerOf({ 'realms/alpha/toy/other.json': '{}' }),
      realm: Constants.DEFAULT_REALM_KEY,
      spec: TOY,
      write: async () => undefined,
      state: newState(),
    });

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].skipped).toBeDefined();
    expect(outcomes[0].error).toBeUndefined();
  });

  it('gives the path of the file as the id of an outcome for a file that cannot be used, writes no request for it, and writes the others', async () => {
    const write = jest.fn(async (_parameters: unknown) => undefined);

    const outcomes = await mergeAndWriteRealmSingletons({
      reader: readerOf({
        'realms/alpha/toy/one.json': '{"_id":"toy/bravo"}',
        'realms/bravo/toy/one.json': fileOfToy('bravo'),
        'realms/charlie/toy/one.json': 'not json',
      }),
      spec: TOY,
      write,
      state: newState(),
    });

    expect(write).toHaveBeenCalledTimes(1);
    expect(
      outcomes.map(({ id, error }) => [id, error ? 'error' : 'ok'])
    ).toEqual([
      ['realms/alpha/toy/one.json', 'error'],
      ['bravo', 'ok'],
      ['realms/charlie/toy/one.json', 'error'],
    ]);
  });

  it('gives the realm as the id of an outcome for a folder that is not the name of a realm, and writes nothing for it', async () => {
    const write = jest.fn(async (_parameters: unknown) => undefined);

    const outcomes = await mergeAndWriteRealmSingletons({
      reader: readerOf({
        'realms/a%2fb/toy/one.json': fileOfToy('a%2fb'),
        'realms/alpha/toy/one.json': fileOfToy('alpha'),
      }),
      spec: TOY,
      write,
      state: newState(),
    });

    expect(write).toHaveBeenCalledTimes(1);
    expect(outcomes[0].id).toBe('a%2fb');
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
  });

  it('never writes the root realm of Cloud, and writes the root realm of a deployment that is not Cloud', async () => {
    const root = { 'realms/root/toy/one.json': fileOfToy('/') };
    const write = jest.fn(async (_parameters: unknown) => undefined);

    const onCloud = await mergeAndWriteRealmSingletons({
      reader: readerOf(root),
      spec: TOY,
      write,
      state: newState(),
    });
    const namedOnCloud = await mergeAndWriteRealmSingletons({
      reader: readerOf(root),
      realm: '/',
      spec: TOY,
      write,
      state: newState(),
    });
    const onForgeops = await mergeAndWriteRealmSingletons({
      reader: readerOf(root),
      spec: TOY,
      write,
      state: forgeops(),
    });

    expect(onCloud).toEqual([]);
    expect(namedOnCloud).toEqual([]);
    expect(onForgeops).toEqual([{ id: 'root' }]);
    expect(write).toHaveBeenCalledTimes(1);
  });
});

describe('an object that the type refuses', () => {
  const SENTENCE = 'the member `secret` holds a text, not a reference';
  /** The toy, which refuses an object whose member `secret` is a text, and says where and never what. */
  const REFUSING: RealmSingletonSpec = {
    ...TOY,
    refuse: (object) =>
      typeof object.secret === 'string' ? SENTENCE : undefined,
  };
  const CLEAR = 'sample-clear-value-7f3a';

  it('writes no file for it on a pull: a finding of the kind `refused` that holds the sentence of the type, names the realm folder and never shows the value, and the other realms are written', () => {
    const result = splitRealmSingletons({
      answers: [
        read('alpha', toy('alpha', { secret: CLEAR })),
        read('bravo', toy('bravo', { secret: null })),
      ],
      spec: REFUSING,
    });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      'realms/bravo/toy/one.json',
    ]);
    expect(result.fileSet.ownedFolders).toEqual(['realms/bravo/toy']);
    expect(result.findings).toEqual([
      { kind: 'refused', id: 'alpha', message: SENTENCE },
    ]);
    expect(JSON.stringify(result)).not.toContain(CLEAR);
  });

  it('is given the object as the tenant answered it, and an answer that is not an object is `unreadable` before the type is asked', () => {
    const asked = jest.fn((_object: Record<string, unknown>) => undefined);

    const result = splitRealmSingletons({
      answers: [
        read('alpha', toy('alpha', { secret: null })),
        read('bravo', null),
        read('charlie', { _id: 'toy/other', secret: CLEAR }),
      ],
      spec: { ...TOY, refuse: asked },
    });

    expect(asked.mock.calls).toEqual([[toy('alpha', { secret: null })]]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', 'bravo'],
      ['refused', 'charlie'],
    ]);
  });

  it('keeps an object that the type does not refuse, and a type that has no sentence for it refuses nothing', () => {
    const answers = [read('alpha', toy('alpha', { secret: CLEAR }))];

    const plain = splitRealmSingletons({ answers, spec: TOY });
    const fit = splitRealmSingletons({
      answers: [read('alpha', toy('alpha', { secret: 7 }))],
      spec: REFUSING,
    });

    expect(plain.findings).toEqual([]);
    expect(plain.fileSet.files).toHaveLength(1);
    expect(fit.findings).toEqual([]);
    expect(fit.fileSet.files).toHaveLength(1);
  });

  it('is applied to the object that a pull reads, so that no file is written that a push would refuse', async () => {
    const result = await readAndSplitRealmSingletons({
      realm: 'alpha',
      realmNames: async () => [],
      readRealm: async () => ({ object: toy('alpha', { secret: CLEAR }) }),
      spec: REFUSING,
      state: newState(),
    });

    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(result.findings).toEqual([
      { kind: 'refused', id: 'alpha', message: SENTENCE },
    ]);
  });

  it('refuses the file of a realm on a merge with an error that names the file and holds the sentence, never the value, and merges the other realms', async () => {
    const merged = await mergeRealmSingletons({
      reader: readerOf({
        'realms/alpha/toy/one.json': fileOfToy('alpha', { secret: CLEAR }),
        'realms/bravo/toy/one.json': fileOfToy('bravo', { secret: null }),
      }),
      spec: REFUSING,
      state: newState(),
    });

    expect(merged[0].object).toBeUndefined();
    expect(merged[0].path).toBe('realms/alpha/toy/one.json');
    expect(merged[0].error).toBeInstanceOf(FrodoError);
    expect(merged[0].error?.message).toBe(
      `The file realms/alpha/toy/one.json is refused: ${SENTENCE}`
    );
    expect(everythingOf(merged[0].error)).not.toContain(CLEAR);
    expect(merged[1].object).toEqual(toy('bravo', { secret: null }));
  });

  it('is given the object with its placeholders filled, so that a placeholder cannot carry a value past it, and the error shows neither the placeholder nor the value', async () => {
    const state = newState();
    state.setEnv('SAMPLE_VALUE', CLEAR);

    const merged = await mergeRealmSingletons({
      reader: readerOf({
        'realms/alpha/toy/one.json': fileOfToy('alpha', {
          secret: '${SAMPLE_VALUE}',
        }),
      }),
      spec: REFUSING,
      state,
    });

    expect(merged[0].error?.message).toContain(SENTENCE);
    expect(everythingOf(merged[0].error)).not.toContain(CLEAR);
    expect(everythingOf(merged[0].error)).not.toContain('SAMPLE_VALUE');
  });

  it('is given the object that a file holds inside its wrapper, after the id was checked', async () => {
    const asked = jest.fn((_object: Record<string, unknown>) => undefined);

    await mergeRealmSingletons({
      reader: readerOf({
        'realms/alpha/toy/one.json': JSON.stringify({
          wrapper: toy('alpha', { v: 1 }),
        }),
        'realms/bravo/toy/one.json': fileOfToy('bravo', { v: 2 }),
        'realms/charlie/toy/one.json': fileOfToy('delta'),
      }),
      spec: {
        ...TOY,
        unwrap: ({ data }) => (data.wrapper ?? data) as Record<string, unknown>,
        refuse: asked,
      },
      state: newState(),
    });

    expect(asked.mock.calls).toEqual([
      [toy('alpha', { v: 1 })],
      [toy('bravo', { v: 2 })],
    ]);
  });

  it('is applied to the file of a type that has no id, which is given to it as it is', async () => {
    const merged = await mergeRealmSingletons({
      reader: readerOf({
        'realms/alpha/toy/one.json': '{"secret":"x"}',
        'realms/bravo/toy/one.json': '{"secret":null}',
      }),
      spec: { ...REFUSING, idOf: null },
      state: newState(),
    });

    expect(merged[0].error?.message).toContain(SENTENCE);
    expect(merged[1].object).toEqual({ secret: null });
  });

  it('sends no request for it on a push, gives the path of the file as the id of the outcome and writes the other realms', async () => {
    const write = jest.fn(async (_parameters: unknown) => undefined);

    const outcomes = await mergeAndWriteRealmSingletons({
      reader: readerOf({
        'realms/alpha/toy/one.json': fileOfToy('alpha', { secret: CLEAR }),
        'realms/bravo/toy/one.json': fileOfToy('bravo', { secret: null }),
      }),
      spec: REFUSING,
      write,
      state: newState(),
    });

    expect(write).toHaveBeenCalledTimes(1);
    expect(outcomes[0].id).toBe('realms/alpha/toy/one.json');
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[0].error)).not.toContain(CLEAR);
    expect(outcomes[1]).toEqual({ id: 'bravo' });
  });
});

describe('the facade', () => {
  it('has none of the functions of the engine: they are internal', () => {
    const paths = facadePaths(FrodoLib()).join('\n');

    for (const name of [
      'splitRealmSingletons',
      'readAndSplitRealmSingletons',
      'mergeRealmSingletons',
      'mergeAndWriteRealmSingletons',
    ]) {
      expect(paths).not.toContain(name);
    }
  });
});
