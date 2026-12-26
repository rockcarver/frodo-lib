/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/FileSetEngine.realmList
 *
 * The engine functions of a configuration type that has a list of objects in every realm (`splitRealmList`, `readAndSplitRealmList`,
 * `mergeRealmList`, `mergeAndWriteRealmList` in `src/ops/internal/FileSetEngine.ts`), and the two steps that a type can add to
 * the list functions: the step after the overrides of an object are merged in and before its file is written (`afterOverrides`),
 * and the step before the placeholders of a file are filled (`fillValuesOf`). The tests use a type of their own, the toy, whose
 * files are `realms/<realm folder>/toys/<name>.json` and whose ids are one name, so a hostile id would reach a request.
 *
 * Hermetic: made-up objects and files, a reader over memory, a state with a made-up host, no tenant, no recording.
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';
import Constants from '../../shared/Constants';
import StateImpl, { type State } from '../../shared/State';
import { routedTenant } from '../../test/utils/AgentFamilyKit';
import {
  chainOf,
  countingReader,
  everythingOf,
  FILL_SECRET,
  newState,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../../test/utils/FileSetTestKit';
import { withPollutedPrototype } from '../../test/utils/SecurityLoopbackKit';
import { type FileSetReader } from '../../utils/FileSetUtils';
import { FrodoError } from '../FrodoError';
import {
  mergeAndWriteRealmList,
  mergeRealmList,
  readAndSplitRealmList,
  refusalOfListId,
  splitList,
  splitRealmList,
  statusWords,
  withoutRequest,
  type AfterOverrides,
  type FillValuesOf,
  type RealmAnswer,
  type RealmRead,
  type RealmSpecOf,
} from './FileSetEngine';
import { readReferencedTexts } from './ObjectFolderEngine';

/** The toy: one folder of files for each realm, and an id that is one name. */
const toySpecOf: RealmSpecOf = ({ realmFolder }) => ({
  folder: `realms/${realmFolder}/toys`,
  idPrefix: '',
  type: { key: 'toys', secrets: 'none' as const },
});

/** A toy that keeps several groups of objects in a realm, a folder for each. */
const groupedSpecOf: RealmSpecOf = ({ realmFolder, group }) => ({
  folder: `realms/${realmFolder}/toys/${group}`,
  idPrefix: '',
  type: { key: 'toys', secrets: 'none' as const },
});

const lists = (...objects: unknown[]): RealmRead => ({
  lists: [{ objects }],
});

const splitOf = (
  answers: RealmAnswer[],
  more: Partial<Parameters<typeof splitRealmList>[0]> = {}
) =>
  splitRealmList({
    answers,
    specOf: toySpecOf,
    keepRev: false,
    keepModifiedProperties: true,
    ...more,
  });

const pathsOf = (result: { fileSet: { files: { path: string }[] } }) =>
  result.fileSet.files.map((file) => file.path);

describe('splitRealmList: what the tenant answered, realm by realm', () => {
  it('writes one file for each object in the folder of its realm, and owns the folder of every realm that was read, also an empty one', () => {
    const result = splitOf([
      {
        realm: 'alpha',
        read: lists({ _id: 'Zion', a: 1 }, { _id: 'Login', _rev: '3' }),
      },
      { realm: 'bravo', read: lists() },
      { realm: '/', read: lists({ _id: 'Root' }) },
    ]);

    expect(pathsOf(result)).toEqual([
      'realms/alpha/toys/Login.json',
      'realms/alpha/toys/Zion.json',
      'realms/root/toys/Root.json',
    ]);
    expect(result.fileSet.ownedFolders).toEqual([
      'realms/alpha/toys',
      'realms/bravo/toys',
      'realms/root/toys',
    ]);
    expect(result.findings).toEqual([]);
    // the keys are sorted, `_rev` is left out as asked
    expect(result.fileSet.files[0].content).toBe('{\n  "_id": "Login"\n}\n');
  });

  it('keeps one folder for each group of a realm', () => {
    const result = splitRealmList({
      answers: [
        {
          realm: 'alpha',
          read: {
            lists: [
              { group: 'A', objects: [{ _id: 'one' }] },
              { group: 'B', objects: [] },
            ],
          },
        },
      ],
      specOf: groupedSpecOf,
      keepRev: false,
      keepModifiedProperties: true,
    });

    expect(pathsOf(result)).toEqual(['realms/alpha/toys/A/one.json']);
    expect(result.fileSet.ownedFolders).toEqual([
      'realms/alpha/toys/A',
      'realms/alpha/toys/B',
    ]);
  });

  it('says for a realm that failed what the status was, leaves it no file and no owned folder, and still writes the others', () => {
    const forbidden = new FrodoError('Error reading alpha toys', {
      response: { status: 403 },
    } as never);

    const result = splitOf([
      { realm: 'alpha', error: forbidden },
      { realm: 'bravo', read: lists({ _id: 'Login' }) },
      { realm: 'charlie', error: new Error('no status at all') },
    ]);

    expect(pathsOf(result)).toEqual(['realms/bravo/toys/Login.json']);
    expect(result.fileSet.ownedFolders).toEqual(['realms/bravo/toys']);
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha',
        message: 'the realm could not be read (HTTP 403)',
      },
      {
        kind: 'unreadable',
        id: 'charlie',
        message: 'the realm could not be read',
      },
    ]);
    expect(JSON.stringify(result.findings)).not.toContain('Error reading');
  });

  it('says for a realm that does not offer the type that it does not, as a notice, and owns no folder for it', () => {
    const result = splitOf([
      { realm: 'alpha', read: { offered: false } },
      { realm: 'bravo', read: lists({ _id: 'Login' }) },
    ]);

    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha',
        message: 'the realm does not offer this type of object',
      },
    ]);
    expect(result.fileSet.ownedFolders).toEqual(['realms/bravo/toys']);
  });

  it.each([
    '..',
    '../x',
    'a%2fb',
    '%2e',
    ';x',
    '${REALM}',
    '',
    'a\\b',
    'a?b',
    'a#b',
    ' a',
    'a\nb',
  ])(
    'refuses the realm %j, which no request or folder can have, and reads nothing for it',
    (realm) => {
      const result = splitOf([
        { realm, read: lists({ _id: 'Login' }) },
        { realm: 'alpha', read: lists({ _id: 'Login' }) },
      ]);

      expect(pathsOf(result)).toEqual(['realms/alpha/toys/Login.json']);
      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id: realm,
          message:
            'it is not the name of a realm: a request is never sent for it',
        },
      ]);
    }
  );

  it('says for an object that could not be read that it is unreadable, with the realm folder in its id, and splits the others', () => {
    const result = splitOf([
      {
        realm: 'alpha',
        read: {
          lists: [
            {
              objects: [{ _id: 'Login' }],
              failed: [
                { id: 'Gone', message: 'it could not be read (HTTP 404)' },
              ],
            },
          ],
        },
      },
    ]);

    expect(pathsOf(result)).toEqual(['realms/alpha/toys/Login.json']);
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/Gone',
        message: 'it could not be read (HTTP 404)',
      },
    ]);
  });

  it('says for an object that was refused before any request that it is refused, and for an object that was asked for in a realm that does not offer the type that it is unreadable, and not that the realm is a notice', () => {
    const result = splitOf([
      {
        realm: 'alpha',
        read: {
          lists: [
            {
              objects: [],
              failed: [
                { kind: 'refused', id: 'a/b', message: 'its id is refused' },
              ],
            },
          ],
        },
      },
      {
        realm: 'bravo',
        read: {
          offered: false,
          failed: [
            { id: 'Zion', message: 'its realm does not offer this type' },
          ],
        },
      },
    ]);

    expect(result.findings).toEqual([
      { kind: 'refused', id: 'alpha/a/b', message: 'its id is refused' },
      {
        kind: 'unreadable',
        id: 'bravo/Zion',
        message: 'its realm does not offer this type',
      },
    ]);
    expect(result.fileSet.ownedFolders).toEqual(['realms/alpha/toys']);
  });

  it('says for an object that belongs to no list of a realm that offers the type what the read said, after the findings of the lists', () => {
    const result = splitOf([
      {
        realm: 'alpha',
        read: {
          lists: [{ objects: [{ _id: 'a/b' }] }],
          failed: [
            { kind: 'refused', id: 'Odd', message: 'its type is not a name' },
          ],
        },
      },
    ]);

    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', 'alpha/a/b'],
      ['refused', 'alpha/Odd'],
    ]);
  });

  it('puts the realm folder into every id of a finding of the split, firstId included, and into the message of an entry that has no id', () => {
    const result = splitOf([
      {
        realm: 'alpha',
        read: lists(
          { _id: 'a/b' },
          { _id: 'Zion' },
          { _id: 'zion' },
          'not an object',
          { _id: '${X}' }
        ),
      },
    ]);

    expect(
      result.findings.map(({ kind, id, firstId }) => [kind, id, firstId])
    ).toEqual([
      ['unreadable', undefined, undefined],
      ['refused', 'alpha/${X}', undefined],
      ['refused', 'alpha/a/b', undefined],
      ['collision', 'alpha/zion', 'alpha/Zion'],
    ]);
    expect(result.findings[0].message).toBe(
      'the entry is not an object that holds an id that is a text (in the realm alpha)'
    );
    // none of the messages holds an id
    expect(JSON.stringify(result.findings.map((f) => f.message))).not.toMatch(
      /Zion|zion|a\/b/
    );
  });

  it('names a realm by its folder: the root realm is `root`, a sub-realm is a path of names', () => {
    const result = splitOf([
      { realm: '/', error: new Error('x') },
      { realm: '/parent/child', error: new Error('x') },
    ]);

    expect(result.findings.map((finding) => finding.id)).toEqual([
      'root',
      'parent/child',
    ]);
  });

  describe('the overrides', () => {
    const overrides = {
      alpha: [
        { id: 'zion', overrides: { a: 2, nested: { x: '${NAME}' } } },
        { id: 'Ghost', overrides: { a: 1 } },
      ],
      bravo: [{ id: 'Gone' }],
      '/': [{ id: 'Unvisited-root' }],
    };

    it('merge into the object that has the id of the entry, ignoring case, and escape nothing that they hold', () => {
      const result = splitOf(
        [
          {
            realm: 'alpha',
            read: lists({ _id: 'Zion', a: 1, nested: { y: 1 } }),
          },
        ],
        { overrides }
      );

      expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
        _id: 'Zion',
        a: 2,
        nested: { y: 1, x: '${NAME}' },
      });
    });

    it('make a notice for an entry that matched no object of a realm that was looked at, and for no entry of a realm that was not', () => {
      const result = splitOf(
        [
          { realm: 'alpha', read: lists({ _id: 'Zion' }) },
          { realm: 'bravo', read: { offered: false } },
        ],
        { overrides }
      );

      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['notice', 'bravo'],
        ['notice', 'alpha/Ghost'],
        ['notice', 'bravo/Gone'],
      ]);
      expect(result.findings[1].message).toBe(
        'this entry of the overrides matched no object, so its overrides were not applied'
      );
    });

    it('treat a realm named like a member of every object as a realm, and not as a member', () => {
      const result = splitOf(
        [
          {
            realm: 'constructor',
            read: lists({ _id: 'Zion' }),
          },
        ],
        { overrides: { alpha: [{ id: 'Zion', overrides: { a: 1 } }] } }
      );

      expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
        _id: 'Zion',
      });
      expect(result.findings).toEqual([]);
    });

    it('are not changed', () => {
      const before = JSON.stringify(overrides);
      splitOf([{ realm: 'alpha', read: lists({ _id: 'Zion' }) }], {
        overrides,
      });
      expect(JSON.stringify(overrides)).toBe(before);
    });
  });

  describe('the step after the overrides', () => {
    const redact: AfterOverrides = ({ id, data }) => {
      if (data.secret === undefined) return [];
      data.secret = '${REPLACED}';
      return [
        `the secret of the object was replaced (${id.length} characters of id)`,
      ];
    };

    it('runs after the overrides are merged in, so that what an override put in is seen by it, and says what it did as a notice of the object', () => {
      const result = splitOf(
        [
          {
            realm: 'alpha',
            read: lists({ _id: 'Zion' }, { _id: 'Neo', secret: 'x' }),
          },
        ],
        {
          overrides: {
            alpha: [{ id: 'Zion', overrides: { secret: 'from an override' } }],
          },
          afterOverrides: redact,
        }
      );

      expect(
        result.fileSet.files.map((file) => JSON.parse(file.content))
      ).toEqual([
        { _id: 'Neo', secret: '${REPLACED}' },
        { _id: 'Zion', secret: '${REPLACED}' },
      ]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['notice', 'alpha/Neo'],
        ['notice', 'alpha/Zion'],
      ]);
      expect(JSON.stringify(result)).not.toContain('from an override');
    });

    it('is given a copy: what it changes is not the object that the tenant answered', () => {
      const answered = { _id: 'Neo', secret: 'x' };
      splitOf([{ realm: 'alpha', read: lists(answered) }], {
        afterOverrides: redact,
      });

      expect(answered).toEqual({ _id: 'Neo', secret: 'x' });
    });

    it('changes nothing for a list that has no step: the files are the ones of the same split without it', () => {
      const objects = [{ _id: 'Neo', secret: 'x', n: [1, { b: 2, a: 1 }] }];
      const plain = splitList({
        folder: 'realms/alpha/toys',
        idPrefix: '',
        type: { key: 'toys', secrets: 'none' as const },
        objects,
        keepRev: false,
        keepModifiedProperties: true,
      });

      expect(
        splitOf([{ realm: 'alpha', read: lists(...objects) }]).fileSet
      ).toEqual(plain.fileSet);
    });
  });

  describe('two realms whose folders are one folder on a file system that ignores case or Unicode form', () => {
    const twins: RealmAnswer[] = [
      { realm: 'Alpha', read: lists({ _id: 'Login' }) },
      { realm: 'bravo', read: lists({ _id: 'Login' }) },
      { realm: 'alpha', read: lists({ _id: 'Zion' }) },
    ];

    it('refuses the set when the realms are not told to find them: the builder of file sets throws, as it always did', () => {
      expect(() => splitOf(twins)).toThrow(
        /same path on a file system that ignores case/
      );
    });

    it('gives a collision for the later realm when the realms are told to find them, and writes and owns what the earlier realm and the others have', () => {
      const result = splitOf(twins, { findRealmCollisions: true });

      expect(pathsOf(result)).toEqual([
        'realms/Alpha/toys/Login.json',
        'realms/bravo/toys/Login.json',
      ]);
      expect(result.fileSet.ownedFolders).toEqual([
        'realms/Alpha/toys',
        'realms/bravo/toys',
      ]);
      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: 'alpha',
          firstId: 'Alpha',
          message: 'another realm has the same file name',
        },
      ]);
    });

    it('gives every later realm of one folder a collision that names the realm that was written, and not the one before it', () => {
      const result = splitOf(
        [
          { realm: 'ALPHA', read: lists({ _id: 'Login' }) },
          { realm: 'alpha', read: lists({ _id: 'Zion' }) },
          { realm: 'Alpha', read: lists({ _id: 'Neo' }) },
        ],
        { findRealmCollisions: true }
      );

      expect(pathsOf(result)).toEqual(['realms/ALPHA/toys/Login.json']);
      expect(result.fileSet.ownedFolders).toEqual(['realms/ALPHA/toys']);
      expect(
        result.findings.map(({ kind, id, firstId }) => [kind, id, firstId])
      ).toEqual([
        ['collision', 'alpha', 'ALPHA'],
        ['collision', 'Alpha', 'ALPHA'],
      ]);
    });

    it('gives a collision also for the realm that has the same folder written another way, and for a realm that has no object', () => {
      const result = splitOf(
        [
          { realm: 'alpha', read: lists() },
          { realm: '/alpha', read: lists({ _id: 'Login' }) },
        ],
        { findRealmCollisions: true }
      );

      expect(pathsOf(result)).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual(['realms/alpha/toys']);
      expect(
        result.findings.map(({ kind, id, firstId }) => [kind, id, firstId])
      ).toEqual([['collision', 'alpha', 'alpha']]);
    });

    it('does not let a realm that failed, or that does not offer the type, take the folder from the realm that comes after it', () => {
      const result = splitOf(
        [
          { realm: 'Alpha', error: new Error('boom') },
          { realm: 'alpha', read: { offered: false } },
          { realm: 'ALPHA', read: lists({ _id: 'Login' }) },
        ],
        { findRealmCollisions: true }
      );

      expect(pathsOf(result)).toEqual(['realms/ALPHA/toys/Login.json']);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['unreadable', 'Alpha'],
        ['notice', 'alpha'],
      ]);
    });

    it('reaches the split from the pull of the realms: both realms are read, and the later one is the finding', async () => {
      const read = jest.fn(async (realm: string) =>
        lists({ _id: `in-${realm}` })
      );

      const result = await readAndSplitRealmList({
        realmNames: async () => ['Alpha', 'alpha'],
        readRealm: read,
        specOf: toySpecOf,
        keepRev: false,
        keepModifiedProperties: true,
        findRealmCollisions: true,
        state: newState(),
      });

      expect(read.mock.calls.map(([realm]) => realm)).toEqual([
        'Alpha',
        'alpha',
      ]);
      expect(pathsOf(result)).toEqual(['realms/Alpha/toys/in-Alpha.json']);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['collision', 'alpha'],
      ]);
    });

    it('stays the failure of the pull when the realms are not told to find them', async () => {
      await expect(
        readAndSplitRealmList({
          realmNames: async () => ['Alpha', 'alpha'],
          readRealm: async (realm) => lists({ _id: `in-${realm}` }),
          specOf: toySpecOf,
          keepRev: false,
          keepModifiedProperties: true,
          state: newState(),
        })
      ).rejects.toThrow(/same path on a file system that ignores case/);
    });
  });

  it('does not change what it was given', () => {
    const answers: RealmAnswer[] = [
      { realm: 'alpha', read: lists({ _id: 'Zion', nested: { a: 1 } }) },
    ];
    const before = JSON.stringify(answers);
    splitOf(answers);
    expect(JSON.stringify(answers)).toBe(before);
  });
});

describe('splitRealmList: what an answer holds itself', () => {
  it.each([
    ['error', new Error('the tenant said no')],
    ['failed', [{ id: 'Ghost', message: 'it could not be read' }]],
    ['offered', false],
  ])(
    'is not changed by a `%s` in Object.prototype: the realm that was read is split as it is',
    async (key, value) => {
      await withPollutedPrototype({ [key]: value }, async () => {
        const result = splitOf([
          { realm: 'alpha', read: lists({ _id: 'Zion' }) },
        ]);

        expect(pathsOf(result)).toEqual(['realms/alpha/toys/Zion.json']);
        expect(result.findings).toEqual([]);
      });
    }
  );

  it('is not changed by a `failed` in Object.prototype for a realm that does not offer the type: it is a notice, and not the failure of an object', async () => {
    await withPollutedPrototype(
      { failed: [{ id: 'Ghost', message: 'it could not be read' }] },
      async () => {
        const result = splitOf([{ realm: 'alpha', read: { offered: false } }]);

        expect(result.findings).toEqual([
          {
            kind: 'notice',
            id: 'alpha',
            message: 'the realm does not offer this type of object',
          },
        ]);
      }
    );
  });

  it('keeps what an answer holds itself: the status of an error, the objects that failed, and a realm that does not offer the type', () => {
    const result = splitOf([
      { realm: 'alpha', error: { httpStatus: 503 } },
      {
        realm: 'bravo',
        read: {
          lists: [{ objects: [], failed: [{ id: 'One', message: 'broken' }] }],
          failed: [{ id: 'Two', message: 'also broken' }],
        },
      },
      {
        realm: 'charlie',
        read: { offered: false, failed: [{ id: 'Three', message: 'asked' }] },
      },
    ]);

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha',
        message: 'the realm could not be read (HTTP 503)',
      },
      { kind: 'unreadable', id: 'bravo/One', message: 'broken' },
      { kind: 'unreadable', id: 'bravo/Two', message: 'also broken' },
      { kind: 'unreadable', id: 'charlie/Three', message: 'asked' },
    ]);
  });
});

describe('a read that gave an object with something missing', () => {
  it('says so as a notice for the object, which the run does not fail for, and the object is written', () => {
    const result = splitOf([
      {
        realm: 'alpha',
        read: {
          lists: [
            {
              objects: [{ _id: 'zion' }],
              failed: [
                {
                  kind: 'notice',
                  id: 'zion',
                  message: 'a user that it names does not exist',
                },
              ],
            },
          ],
        },
      },
    ]);

    expect(result.fileSet.files.map((file) => file.path)).toEqual([
      'realms/alpha/toys/zion.json',
    ]);
    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha/zion',
        message: 'a user that it names does not exist',
      },
    ]);
  });
});

describe('statusWords', () => {
  it('finds the status of the answer in the error, or in an error below it', () => {
    expect(statusWords({ httpStatus: 404 })).toBe(' (HTTP 404)');
    expect(statusWords({ response: { status: 500 } })).toBe(' (HTTP 500)');
    expect(
      statusWords(new FrodoError('outer', { httpStatus: 403 } as never))
    ).toBe(' (HTTP 403)');
  });

  it('says nothing when there is no status, and never the text of the error', () => {
    expect(statusWords(new Error('Error reading Zion'))).toBe('');
    expect(statusWords(undefined)).toBe('');
    expect(statusWords('text')).toBe('');
  });
});

describe('refusalOfListId: an id that was typed, before it reaches a request', () => {
  it('is the finding that the split gives for the same id', () => {
    for (const id of ['a/b', '${X}', '..', 'a\nb']) {
      const refusal = refusalOfListId(id, '');
      expect(refusal?.kind).toBe('refused');
      expect(refusal?.id).toBe(id);
    }
    // the message holds the shape of an id and never the id
    expect(refusalOfListId('a/b', '')?.message).not.toContain('a/b');
    expect(refusalOfListId('${X}', '')?.message).not.toContain('${X}');
  });

  it('is nothing for an id of the type', () => {
    expect(refusalOfListId('Zion', '')).toBeUndefined();
    expect(refusalOfListId('uilocale/fr', 'uilocale/')).toBeUndefined();
    expect(refusalOfListId('fr', 'uilocale/')?.kind).toBe('not-of-type');
  });

  it('refuses an empty id', () => {
    expect(refusalOfListId('', '')?.kind).toBe('refused');
  });
});

describe('readAndSplitRealmList: the reads of the realms', () => {
  const pull = (
    state: State,
    readRealm: (realm: string) => Promise<RealmRead>,
    more: Partial<Parameters<typeof readAndSplitRealmList>[0]> = {}
  ) =>
    readAndSplitRealmList({
      realmNames: async () => ['/', 'alpha', 'bravo'],
      readRealm,
      specOf: toySpecOf,
      keepRev: false,
      keepModifiedProperties: true,
      state,
      ...more,
    });

  it('reads every realm of the deployment when none is asked for, and leaves the root realm of a Cloud deployment out without a word', async () => {
    const state = newState();
    const read = jest.fn(async (realm: string) =>
      lists({ _id: `in-${realm}` })
    );

    const result = await pull(state, read);

    expect(read.mock.calls.map(([realm]) => realm)).toEqual(['alpha', 'bravo']);
    expect(result.findings).toEqual([]);
    expect(pathsOf(result)).toEqual([
      'realms/alpha/toys/in-alpha.json',
      'realms/bravo/toys/in-bravo.json',
    ]);
  });

  it('visits the root realm of a deployment that is not Cloud', async () => {
    const state = StateImpl({ host: 'https://openam-matrix.example.com/am' });
    state.setDeploymentType('classic');
    const read = jest.fn(async (_realm: string) => lists());

    await pull(state, read);

    expect(read.mock.calls.map(([realm]) => realm)).toEqual([
      '/',
      'alpha',
      'bravo',
    ]);
  });

  it('answers the root realm of a Cloud deployment, when it was asked for, with one notice, an empty set and no read', async () => {
    const read = jest.fn(async (_realm: string) => lists({ _id: 'x' }));
    const names = jest.fn(async () => ['alpha']);

    const result = await pull(newState(), read, {
      realm: '/',
      realmNames: names,
    });

    expect(read).not.toHaveBeenCalled();
    expect(names).not.toHaveBeenCalled();
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'root',
        message:
          'the root realm of a Cloud deployment has no objects of this type',
      },
    ]);
  });

  it('visits the one realm that was asked for and never asks for the names of the realms', async () => {
    const names = jest.fn(async () => ['alpha', 'bravo']);
    const read = jest.fn(async (_realm: string) => lists());

    await pull(newState(), read, { realm: 'bravo', realmNames: names });

    expect(names).not.toHaveBeenCalled();
    expect(read.mock.calls.map(([realm]) => realm)).toEqual(['bravo']);
  });

  it('visits the realms of a selection instead of every realm, and the realm that was asked for instead of the selection', async () => {
    const names = jest.fn(async () => ['alpha', 'bravo']);
    const read = jest.fn(async (_realm: string) => lists());

    await pull(newState(), read, {
      selectedRealms: ['charlie', '/'],
      realmNames: names,
    });
    await pull(newState(), read, {
      realm: 'bravo',
      selectedRealms: ['charlie'],
      realmNames: names,
    });

    expect(names).not.toHaveBeenCalled();
    expect(read.mock.calls.map(([realm]) => realm)).toEqual([
      'charlie',
      'bravo',
    ]);
  });

  it('treats the default key as no realm', async () => {
    const read = jest.fn(async (_realm: string) => lists());

    await pull(newState(), read, { realm: Constants.DEFAULT_REALM_KEY });

    expect(read.mock.calls.map(([realm]) => realm)).toEqual(['alpha', 'bravo']);
  });

  it('sets the state to the realm for its read and puts the realm of the caller back, also after a read that throws', async () => {
    const state = newState();
    state.setRealm('callers-realm');
    const during: string[] = [];

    const result = await pull(state, async (realm) => {
      during.push(state.getRealm());
      if (realm === 'alpha') throw new Error('boom');
      return lists({ _id: 'x' });
    });

    expect(during).toEqual(['alpha', 'bravo']);
    expect(state.getRealm()).toBe('callers-realm');
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', 'alpha'],
    ]);
    // the other realm is pulled
    expect(pathsOf(result)).toEqual(['realms/bravo/toys/x.json']);
  });

  it('sends no read for a realm that is not a name', async () => {
    const read = jest.fn(async (_realm: string) => lists());

    const result = await pull(newState(), read, {
      realmNames: async () => ['..', '${X}', 'alpha'],
    });

    expect(read.mock.calls.map(([realm]) => realm)).toEqual(['alpha']);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', '..'],
      ['refused', '${X}'],
    ]);
  });

  it('gives the findings of every realm, in the order of the realms, and the unmatched entries of the overrides last', async () => {
    const result = await pull(
      newState(),
      async (realm) =>
        realm === 'alpha' ? { offered: false } : lists({ _id: 'a/b' }),
      { overrides: { bravo: [{ id: 'nobody' }] } }
    );

    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['notice', 'alpha'],
      ['refused', 'bravo/a/b'],
      ['notice', 'bravo/nobody'],
    ]);
  });

  it('reads nothing that it was not given: no field of the state is changed but the realm, and that is put back', async () => {
    const state = newState();
    const before = JSON.stringify({ ...state, getRealm: state.getRealm() });

    await pull(state, async () => lists({ _id: 'x' }));

    expect(JSON.stringify({ ...state, getRealm: state.getRealm() })).toBe(
      before
    );
  });
});

describe('mergeRealmList and mergeAndWriteRealmList: the files of the realms', () => {
  const file = (id: string, more: Record<string, unknown> = {}) =>
    JSON.stringify({ _id: id, ...more });
  const tree = {
    'realms/alpha/toys/zion.json': file('Zion', { a: 1 }),
    'realms/alpha/toys/login.json': file('Login'),
    'realms/bravo/toys/other.json': file('Other'),
    'realms/root/toys/root.json': file('Root'),
    'realms/alpha/other-folder/x.json': file('NotAToy'),
  };
  const folders = (reader: FileSetReader, state: State, more = {}) => ({
    reader,
    specOf: toySpecOf,
    state,
    ...more,
  });

  it('merges the realms that the file set has folders for, in ordinal order, with the files of each in the order of their paths', async () => {
    const result = await mergeRealmList(
      folders(
        readerOf(tree),
        StateImpl({ host: 'https://openam-matrix.example.com/am' })
      )
    );

    expect(
      result.map(({ realm, realmFolder, lists: l }) => [
        realm,
        realmFolder,
        l.flatMap((list) => list.reads.map((read) => read.id)),
      ])
    ).toEqual([
      ['/', 'root', ['Root']],
      ['alpha', 'alpha', ['Login', 'Zion']],
      ['bravo', 'bravo', ['Other']],
    ]);
  });

  it('leaves the root realm of a Cloud deployment out of the folders, and gives nothing for it when it was asked for', async () => {
    const counting = countingReader(tree);

    expect(
      (await mergeRealmList(folders(counting.reader, newState()))).map(
        ({ realm }) => realm
      )
    ).toEqual(['alpha', 'bravo']);
    counting.asked.read.length = 0;
    expect(
      await mergeRealmList(folders(counting.reader, newState(), { realm: '/' }))
    ).toEqual([]);
    expect(counting.asked.read).toEqual([]);
  });

  it('reads only the realm that was asked for, and lists and reads nothing else', async () => {
    const counting = countingReader(tree);

    await mergeRealmList(
      folders(counting.reader, newState(), { realm: 'bravo' })
    );

    expect(counting.asked.listed).toEqual(['realms/bravo/toys']);
    expect(counting.asked.read).toEqual(['realms/bravo/toys/other.json']);
  });

  it('puts the file of a realm that is not a name in a result of its own and reads nothing for it', async () => {
    const counting = countingReader(tree);

    const result = await mergeRealmList(
      folders(counting.reader, newState(), { realm: '..' })
    );

    expect(result).toHaveLength(1);
    expect(result[0].error?.message).toBe(
      'It is not the name of a realm: a request is never sent for it.'
    );
    expect(counting.asked.listed).toEqual([]);
  });

  it('gives a folder that the reader cannot list a failed result of its own with the cause and its path, and reads the other folders and realms', async () => {
    const inner = readerOf(tree);
    const reader: FileSetReader = {
      readFile: (path) => inner.readFile(path),
      listDirectory: async (path) => {
        if (path === 'realms/alpha/toys') throw new Error('disk on fire');
        return inner.listDirectory(path);
      },
    };

    const result = await mergeRealmList(folders(reader, newState()));

    expect(result.map(({ realm, error }) => [realm, Boolean(error)])).toEqual([
      ['alpha', false],
      ['bravo', false],
    ]);
    const [failed] = result[0].lists[0].reads;
    expect(failed.id).toBe('realms/alpha/toys');
    expect(failed.path).toBe('realms/alpha/toys');
    expect(
      chainOf(failed.error).map((error) => (error as Error).message)
    ).toContain('disk on fire');
    expect(result[1].lists[0].reads.map((read) => read.id)).toEqual(['Other']);
  });

  it('keeps the other folders of a realm when one of its groups cannot be listed, and pushes them', async () => {
    const inner = readerOf({
      'realms/alpha/toys/A/a1.json': file('a1'),
      'realms/alpha/toys/B/b1.json': file('b1'),
      'realms/alpha/toys/C/c1.json': file('c1'),
    });
    const reader: FileSetReader = {
      readFile: (path) => inner.readFile(path),
      listDirectory: async (path) => {
        if (path === 'realms/alpha/toys/B') throw new Error('refused');
        return inner.listDirectory(path);
      },
    };
    const written: string[] = [];

    const outcomes = await mergeAndWriteRealmList({
      reader,
      specOf: groupedSpecOf,
      groupsOf: async () => ['A', 'B', 'C'],
      state: newState(),
      write: async ({ group, id }) => {
        written.push(`${group}/${id}`);
      },
    });

    expect(written).toEqual(['A/a1', 'C/c1']);
    expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
      ['alpha/a1', false],
      ['realms/alpha/toys/B', true],
      ['alpha/c1', false],
    ]);
  });

  describe('two files whose ids differ only in case', () => {
    const twins = {
      'realms/alpha/toys/a.json': file('Zion'),
      'realms/alpha/toys/b.json': file('zion'),
      'realms/alpha/toys/c.json': file('Other'),
    };

    it('are not both read as objects of the type: the later file, in the order of the paths, is a failed result that names the earlier path and no id', async () => {
      const [alpha] = await mergeRealmList(
        folders(readerOf(twins), newState(), { realm: 'alpha' })
      );

      const reads = alpha.lists[0].reads;
      expect(reads.map((read) => [read.path, Boolean(read.error)])).toEqual([
        ['realms/alpha/toys/a.json', false],
        ['realms/alpha/toys/b.json', true],
        ['realms/alpha/toys/c.json', false],
      ]);
      expect(reads[1].error?.message).toBe(
        'The file realms/alpha/toys/b.json holds an _id that differs from the _id of the file realms/alpha/toys/a.json only in case, which the server takes for one object: the file is not pushed.'
      );
    });

    it('are written once: the second is a failed outcome and nothing is written for it', async () => {
      const written: string[] = [];

      const outcomes = await mergeAndWriteRealmList({
        ...folders(readerOf(twins), newState(), { realm: 'alpha' }),
        write: async ({ id }) => {
          written.push(id);
        },
      });

      expect(written).toEqual(['Other', 'Zion']);
      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['alpha/Other', false],
        ['alpha/Zion', false],
        ['realms/alpha/toys/b.json', true],
      ]);
    });

    it('are not taken for one when they are in different folders of a realm', async () => {
      const written: string[] = [];

      await mergeAndWriteRealmList({
        reader: readerOf({
          'realms/alpha/toys/A/a.json': file('Zion'),
          'realms/alpha/toys/B/b.json': file('zion'),
        }),
        specOf: groupedSpecOf,
        groupsOf: async () => ['A', 'B'],
        state: newState(),
        write: async ({ group, id }) => {
          written.push(`${group}/${id}`);
        },
      });

      expect(written).toEqual(['A/Zion', 'B/zion']);
    });
  });

  it('merges the groups that the realm has folders for, one list for each', async () => {
    const grouped = {
      'realms/alpha/toys/A/a1.json': file('a1'),
      'realms/alpha/toys/B/b1.json': file('b1'),
    };

    const result = await mergeRealmList({
      reader: readerOf(grouped),
      specOf: groupedSpecOf,
      groupsOf: async ({ realmFolder, reader }) =>
        ((await reader.listDirectory(`realms/${realmFolder}/toys`)) ?? [])
          .filter((entry) => entry.isDirectory)
          .map((entry) => entry.name),
      state: newState(),
    });

    expect(
      result[0].lists.map(({ group, reads }) => [group, reads.map((r) => r.id)])
    ).toEqual([
      ['A', ['a1']],
      ['B', ['b1']],
    ]);
  });

  describe('the push', () => {
    const run = async (
      files: Record<string, string>,
      more: Record<string, unknown> = {},
      state: State = newState()
    ) => {
      const written: { realm: string; id: string; during: string }[] = [];
      const outcomes = await mergeAndWriteRealmList({
        ...folders(readerOf(files), state, more),
        write: async ({ realm, id }) => {
          written.push({ realm, id, during: state.getRealm() });
        },
      });
      return { outcomes, written };
    };

    it('writes the objects realm by realm and, in a realm, in the order of their ids, whatever the files are called, with the state set to the realm', async () => {
      const state = newState();
      state.setRealm('callers-realm');

      const { outcomes, written } = await run(tree, {}, state);

      expect(written).toEqual([
        { realm: 'alpha', id: 'Login', during: 'alpha' },
        { realm: 'alpha', id: 'Zion', during: 'alpha' },
        { realm: 'bravo', id: 'Other', during: 'bravo' },
      ]);
      // the id of an outcome names the realm folder
      expect(outcomes).toEqual([
        { id: 'alpha/Login' },
        { id: 'alpha/Zion' },
        { id: 'bravo/Other' },
      ]);
      expect(state.getRealm()).toBe('callers-realm');
    });

    it('gives nothing for the root realm of a Cloud deployment when it was asked for', async () => {
      const { outcomes, written } = await run(tree, { realm: '/' });

      expect(outcomes).toEqual([]);
      expect(written).toEqual([]);
    });

    it('fails the object whose write throws and goes on with the others, and puts the realm back', async () => {
      const state = newState();
      state.setRealm('callers-realm');

      const outcomes = await mergeAndWriteRealmList({
        ...folders(readerOf(tree), state),
        write: async ({ id }) => {
          if (id === 'Login') throw new Error('refused');
        },
      });

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['alpha/Login', true],
        ['alpha/Zion', false],
        ['bravo/Other', false],
      ]);
      expect(state.getRealm()).toBe('callers-realm');
    });

    it('names the path of a file that cannot be used, writes nothing for it, and writes the other files', async () => {
      const { outcomes, written } = await run({
        'realms/alpha/toys/bad.json': '{ not json',
        'realms/alpha/toys/good.json': file('Good'),
        'realms/alpha/toys/slash.json': file('a/b'),
        'realms/alpha/toys/holder.json': file('${NAME}'),
      });

      expect(written.map(({ id }) => id)).toEqual(['Good']);
      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['alpha/Good', false],
        ['realms/alpha/toys/bad.json', true],
        ['realms/alpha/toys/holder.json', true],
        ['realms/alpha/toys/slash.json', true],
      ]);
    });

    it('sends nothing for a realm folder that is not a name: its outcome has the realm and the error', async () => {
      const { outcomes, written } = await run(tree, { realm: '%2e' });

      expect(written).toEqual([]);
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].id).toBe('%2e');
      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    });

    it('asks whether a realm offers the type, with the state set to the realm, only when it has a file that can be used, and writes nothing to a realm that does not', async () => {
      const state = newState();
      const asked: string[] = [];
      const written: string[] = [];

      const outcomes = await mergeAndWriteRealmList({
        ...folders(
          readerOf({ ...tree, 'realms/charlie/toys/bad.json': '{ not json' }),
          state
        ),
        isOffered: async () => {
          asked.push(state.getRealm());
          return state.getRealm() !== 'alpha';
        },
        write: async ({ realm, id }) => {
          written.push(`${realm}/${id}`);
        },
      });

      // alpha does not offer the type and receives nothing; the file of charlie that cannot be used is still an outcome, and
      // charlie is not asked about because it has no file that can be used
      expect(asked).toEqual(['alpha', 'bravo']);
      expect(written).toEqual(['bravo/Other']);
      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['alpha', false],
        ['bravo/Other', false],
        ['realms/charlie/toys/bad.json', true],
      ]);
      // the realm that was skipped says so, in one outcome that is no failure
      expect(outcomes[0]).toEqual({
        id: 'alpha',
        skipped: 'the realm does not offer this type of object',
      });
    });

    it('fails the realm when the question fails, keeps the failures of its files, and goes on with the other realms', async () => {
      const state = newState();

      const outcomes = await mergeAndWriteRealmList({
        ...folders(
          readerOf({
            ...tree,
            'realms/alpha/toys/bad.json': '{ not json',
          }),
          state
        ),
        isOffered: async () => {
          if (state.getRealm() === 'alpha') throw new Error('no answer');
          return true;
        },
        write: async () => undefined,
      });

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        ['realms/alpha/toys/bad.json', true],
        ['alpha', true],
        ['bravo/Other', false],
      ]);
    });

    it('writes the lists of a realm one after the other, in the order that the groups were given', async () => {
      const written: string[] = [];

      await mergeAndWriteRealmList({
        reader: readerOf({
          'realms/alpha/toys/A/a1.json': file('a1'),
          'realms/alpha/toys/B/b1.json': file('b1'),
          'realms/alpha/toys/B/a0.json': file('a0'),
        }),
        specOf: groupedSpecOf,
        groupsOf: async () => ['B', 'A'],
        state: newState(),
        write: async ({ group, id }) => {
          written.push(`${group}/${id}`);
        },
      });

      expect(written).toEqual(['B/a0', 'B/b1', 'A/a1']);
    });
  });

  describe('the step before the writes of a realm', () => {
    it('is asked once for each realm that offers the type, with the state set to the realm, after the question about the type and before the first write, with the objects that can be used in the order of the writes', async () => {
      const state = newState();
      const seen: string[] = [];

      await mergeAndWriteRealmList({
        ...folders(
          readerOf({
            ...tree,
            'realms/alpha/toys/bad.json': '{ not json',
          }),
          state
        ),
        isOffered: async () => {
          seen.push(`offered ${state.getRealm()}`);
          return true;
        },
        beforeWrites: async ({ realm, objects }) => {
          seen.push(
            `before ${realm} (${state.getRealm()}): ${objects.map(({ id }) => id).join(',')}`
          );
        },
        write: async ({ realm, id }) => {
          seen.push(`write ${realm}/${id}`);
        },
      });

      expect(seen).toEqual([
        'offered alpha',
        'before alpha (alpha): Login,Zion',
        'write alpha/Login',
        'write alpha/Zion',
        'offered bravo',
        'before bravo (bravo): Other',
        'write bravo/Other',
      ]);
    });

    it('is not asked for a realm that does not offer the type, or one that has no file that can be used', async () => {
      const asked: string[] = [];

      await mergeAndWriteRealmList({
        ...folders(
          readerOf({
            'realms/alpha/toys/z.json': file('Zion'),
            'realms/bravo/toys/bad.json': '{ not json',
          }),
          newState()
        ),
        isOffered: async () => false,
        beforeWrites: async ({ realm }) => {
          asked.push(realm);
        },
        write: async () => undefined,
      });
      await mergeAndWriteRealmList({
        ...folders(
          readerOf({ 'realms/bravo/toys/bad.json': '{ not json' }),
          newState()
        ),
        beforeWrites: async ({ realm }) => {
          asked.push(realm);
        },
        write: async () => undefined,
      });

      expect(asked).toEqual([]);
    });

    it('is asked for the realms of a type that asks no question about the type', async () => {
      const asked: string[] = [];

      await mergeAndWriteRealmList({
        ...folders(readerOf(tree), newState()),
        beforeWrites: async ({ realm }) => {
          asked.push(realm);
        },
        write: async () => undefined,
      });

      expect(asked).toEqual(['alpha', 'bravo']);
    });

    it('does not decide the outcomes: what it throws is not an outcome, and every file is written', async () => {
      const written: string[] = [];

      const outcomes = await mergeAndWriteRealmList({
        ...folders(readerOf(tree), newState()),
        beforeWrites: async () => {
          throw new Error('could not prepare');
        },
        write: async ({ realm, id }) => {
          written.push(`${realm}/${id}`);
        },
      });

      expect(written).toEqual(['alpha/Login', 'alpha/Zion', 'bravo/Other']);
      expect(outcomes.every(({ error }) => error === undefined)).toBe(true);
    });
  });

  describe('the step before the placeholders are filled', () => {
    const fillKey: FillValuesOf = ({ text }) =>
      /\$\{WHOLE\}/.test(text) ? { WHOLE: 'a \\"quoted\\" value' } : {};
    const files = {
      'realms/alpha/toys/x.json':
        '{ "_id": "x", "text": "${WHOLE}", "n": "${OTHER}" }',
    };

    it('gives the values for the names that it names, for the fill of that one text, and the state holds its own values again afterwards', async () => {
      const state = newState();
      state.setEnvs({ OTHER: 'plain', WHOLE: 'the value of the state' });
      const before = { ...state.getEnvs() };

      const result = await mergeRealmList({
        reader: readerOf(files),
        specOf: toySpecOf,
        fillValuesOf: fillKey,
        state,
      });

      expect(result[0].lists[0].reads[0].object).toEqual({
        _id: 'x',
        text: 'a "quoted" value',
        n: 'plain',
      });
      expect(state.getEnvs()).toEqual(before);
    });

    it('puts the values of the state back after a failure, and never shows the value in the failure', async () => {
      const state = newState();
      state.setEnvs({ WHOLE: 'the value of the state' });

      const result = await mergeRealmList({
        reader: readerOf({
          'realms/alpha/toys/x.json': `{ "_id": "x", "text": "\${WHOLE}", "n": "\${MISSING}" }`,
        }),
        specOf: toySpecOf,
        fillValuesOf: () => ({ WHOLE: FILL_SECRET }),
        state,
      });

      expect(result[0].lists[0].reads[0].error?.message).toContain('MISSING');
      expect(everythingOf(result[0].lists[0].reads[0].error)).not.toContain(
        FILL_SECRET
      );
      expect(state.getEnvs()).toEqual({ WHOLE: 'the value of the state' });
    });

    it('is not asked, and the state is not touched, when the type gives no step', async () => {
      const state = newState();
      state.setEnvs({ WHOLE: 'x', OTHER: 'y' });
      const setEnv = jest.spyOn(state, 'setEnv');
      const setEnvs = jest.spyOn(state, 'setEnvs');

      await mergeRealmList({
        reader: readerOf(files),
        specOf: toySpecOf,
        state,
      });

      expect(setEnv).not.toHaveBeenCalled();
      expect(setEnvs).not.toHaveBeenCalled();
    });

    it('does not touch the state when the step gives no value', async () => {
      const state = newState();
      state.setEnvs({ OTHER: 'y', WHOLE: 'x' });
      const setEnv = jest.spyOn(state, 'setEnv');

      await mergeRealmList({
        reader: readerOf(files),
        specOf: toySpecOf,
        fillValuesOf: () => ({}),
        state,
      });

      expect(setEnv).not.toHaveBeenCalled();
    });
  });
});

describe('a read that was narrowed to the objects that were named', () => {
  it('owns no folder, for the realms that were read and for the others, so that a caller that cleans owned folders removes nothing', () => {
    const answers: RealmAnswer[] = [
      { realm: 'alpha', read: lists({ _id: 'Zion' }) },
      { realm: 'bravo', read: lists() },
    ];

    const whole = splitOf(answers);
    const narrowed = splitOf(answers, { partial: true });

    expect(whole.fileSet.ownedFolders).toEqual([
      'realms/alpha/toys',
      'realms/bravo/toys',
    ]);
    expect(narrowed.fileSet.ownedFolders).toEqual([]);
    expect(narrowed.fileSet.files).toEqual(whole.fileSet.files);
  });

  it('is what the read of the realms hands on', async () => {
    const result = await readAndSplitRealmList({
      realm: 'bravo',
      realmNames: async () => [],
      readRealm: async () => lists({ _id: 'x' }),
      specOf: toySpecOf,
      keepRev: false,
      keepModifiedProperties: true,
      partial: true,
      state: newState(),
    });

    expect(result.fileSet.files).toHaveLength(1);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });
});

describe('withoutRequest: the error of a failed write without the request', () => {
  const failed = () =>
    Object.assign(new Error('Request failed with status code 400'), {
      name: 'AxiosError',
      isAxiosError: true,
      code: 'ERR_BAD_REQUEST',
      config: {
        url: 'https://openam-matrix.example.com/am/json/x',
        method: 'put',
        data: JSON.stringify({ jwkSet: FILL_SECRET }),
        headers: { Authorization: `Bearer ${FILL_SECRET}` },
      },
      response: {
        status: 400,
        statusText: 'Bad Request',
        data: { message: 'Invalid attribute specified.' },
        headers: {},
        config: { data: JSON.stringify({ jwkSet: FILL_SECRET }) },
      },
    });

  it('keeps the status, the answer of the server, the method and the url, and nothing of the request body or the headers, at any depth', () => {
    const outer = new FrodoError('outer', [
      new FrodoError('inner', failed(), 'AIR_GAPPED' as never),
    ]);

    const copy = withoutRequest(outer) as FrodoError;

    expect(everythingOf(copy)).not.toContain(FILL_SECRET);
    expect(JSON.stringify(copy)).not.toContain(FILL_SECRET);
    expect(copy.message).toBe('outer');
    expect(copy.originalErrors[0].message).toBe('inner');
    const request = (copy.originalErrors[0] as FrodoError)
      .originalErrors[0] as unknown as {
      config: { url: string; method: string };
      response: { status: number; data: { message: string } };
    };
    expect(request.config.url).toBe(
      'https://openam-matrix.example.com/am/json/x'
    );
    expect(request.config.method).toBe('put');
    expect(request.response.status).toBe(400);
    expect(request.response.data.message).toBe('Invalid attribute specified.');
    // the first error of the chain gives its status to the wrapper, as it did
    expect(copy.originalErrors[0]).toBeInstanceOf(FrodoError);
    expect((copy.originalErrors[0] as FrodoError).httpStatus).toBe(400);
    // what was passed in is not changed
    expect(JSON.stringify(failed().config)).toContain(FILL_SECRET);
  });

  describe('a failure with no answer: axios names the error after the error of the system that it wrapped', () => {
    const noAnswer = () => {
      const system = Object.assign(
        new Error('connect ECONNREFUSED 127.0.0.1:1'),
        {
          code: 'ECONNREFUSED',
          syscall: 'connect',
        }
      );
      const error = AxiosError.from(
        system,
        null as never,
        {
          url: 'https://openam-matrix.example.com/am/json/x',
          method: 'put',
          data: JSON.stringify({ jwkSet: FILL_SECRET }),
          headers: { Authorization: `Bearer ${FILL_SECRET}` },
        } as never,
        { _header: `PUT /x HTTP/1.1\r\nAuthorization: Bearer ${FILL_SECRET}` }
      );
      Object.assign(error, {
        nameResolutionDiagnosis: { message: 'the name does not exist' },
        proxyFailure: {
          code: 'PROXY_UNREACHABLE',
          message: 'the proxy is down',
        },
      });
      return error;
    };

    it('is told by isAxiosError, not by the name: the name is the one of the error of the system', () => {
      const error = noAnswer();
      expect(error.name).toBe('Error');
      expect(error.isAxiosError).toBe(true);
      expect(JSON.stringify(Object.getOwnPropertyNames(error))).toContain(
        'config'
      );
    });

    it('is copied without the config, the headers, the body, the request and the cause, and keeps the name, the message, the code, the method and the url', () => {
      const original = noAnswer();

      const copy = withoutRequest(original) as AxiosError;

      expect(reachableTextOf(copy)).not.toContain(FILL_SECRET);
      expect(reachableTextOf(copy)).not.toContain('Bearer');
      expect(copy).not.toBe(original);
      expect(copy.name).toBe('Error');
      expect(copy.isAxiosError).toBe(true);
      expect(copy.message).toBe('connect ECONNREFUSED 127.0.0.1:1');
      expect(copy.code).toBe('ECONNREFUSED');
      expect(copy.config?.url).toBe(
        'https://openam-matrix.example.com/am/json/x'
      );
      expect(copy.config?.method).toBe('put');
      expect(copy.config?.data).toBeUndefined();
      expect(Object.keys(copy.config?.headers ?? {})).toEqual([]);
      expect(copy).not.toHaveProperty('request');
      expect(copy.cause).toBeUndefined();
      // what the message of a failed request prints stays: the two facts that the library attached
      expect(copy).toMatchObject({
        nameResolutionDiagnosis: { message: 'the name does not exist' },
        proxyFailure: { code: 'PROXY_UNREACHABLE' },
      });
      // what was passed in is not changed
      expect(reachableTextOf(original)).toContain(FILL_SECRET);
    });

    it('gives the wrapper of the failure the same combined message, code and http fields as before the copy', () => {
      const original = new FrodoError('Error writing', noAnswer());

      const copy = withoutRequest(original) as FrodoError;

      expect(copy.getCombinedMessage()).toBe(original.getCombinedMessage());
      expect(copy.httpCode).toBe('ECONNREFUSED');
      expect(copy.isHttpError).toBe(original.isHttpError);
      expect(reachableTextOf(copy)).not.toContain(FILL_SECRET);
    });

    it('still copies an error that is named AxiosError and has no flag', () => {
      const named = Object.assign(new Error('named only'), {
        name: 'AxiosError',
        config: {
          url: 'https://openam-matrix.example.com/am/json/x',
          headers: { Authorization: `Bearer ${FILL_SECRET}` },
        },
      });

      const copy = withoutRequest(named);

      expect(copy).not.toBe(named);
      expect(reachableTextOf(copy)).not.toContain(FILL_SECRET);
      expect(copy.name).toBe('AxiosError');
    });

    it('keeps the status of an error that has an answer under the name of the error of the system, and copies a plain error that is not an error of axios without its config', () => {
      const answered = Object.assign(noAnswer(), {
        status: 502,
        response: {
          status: 502,
          statusText: 'Bad Gateway',
          data: { message: 'gw' },
        },
      });
      const plain = Object.assign(new Error('plain'), {
        config: { secret: 1 },
      });

      expect((withoutRequest(answered) as AxiosError).status).toBe(502);
      // an error that is not an error of axios is a plain copy too (it was handed on as it was, with its config)
      const copy = withoutRequest(plain);
      expect(copy).not.toBe(plain);
      expect(copy.message).toBe('plain');
      expect(copy).not.toHaveProperty('config');
    });

    it('takes the status of the copy from the answer when the error has none of its own', () => {
      const original = Object.assign(noAnswer(), {
        status: undefined,
        response: { status: 503, statusText: 'Service Unavailable' },
      });

      const copy = withoutRequest(original) as AxiosError;

      expect(original.status).toBeUndefined();
      expect(copy.status).toBe(503);
      expect(copy.response?.status).toBe(503);
    });

    it('keeps the stack of the error, of an error of axios and of a FrodoError, and the text and the headers of the answer of the server', () => {
      const original = Object.assign(noAnswer(), {
        status: 502,
        response: {
          status: 502,
          statusText: 'Bad Gateway',
          data: { message: 'gw' },
          headers: { 'x-served-by': 'gateway-1' },
          config: { headers: { Authorization: `Bearer ${FILL_SECRET}` } },
        },
      });
      const wrapper = new FrodoError('Error writing', original);

      const copy = withoutRequest(original) as AxiosError;
      const wrapped = withoutRequest(wrapper) as FrodoError;

      expect(copy.stack).toBe(original.stack);
      expect(wrapped.stack).toBe(wrapper.stack);
      expect(copy.response?.statusText).toBe('Bad Gateway');
      expect(copy.response?.data).toEqual({ message: 'gw' });
      expect(copy.response?.headers).toEqual({ 'x-served-by': 'gateway-1' });
      expect(reachableTextOf(copy)).not.toContain(FILL_SECRET);
    });

    it('gives the config of the copy and the one of its answer an empty set of headers, not none', () => {
      const original = Object.assign(noAnswer(), {
        response: { status: 502, statusText: 'Bad Gateway' },
      });

      const copy = withoutRequest(original) as AxiosError;

      expect(copy.config?.headers).toEqual({});
      expect(copy.response?.config?.headers).toEqual({});
    });
  });

  it('keeps the transaction id and the code of a FrodoError, and holds a plain copy of an error that holds no request', () => {
    const plain = new Error('plain');
    const error = new FrodoError('wrapper', plain, 'AIR_GAPPED');
    error.httpTransactionId = 'transaction-1';

    const copy = withoutRequest(error) as FrodoError;

    expect(copy.code).toBe('AIR_GAPPED');
    expect(copy.httpTransactionId).toBe('transaction-1');
    // the error that it wraps was kept as it was; it is a copy now, with the same name and message
    expect(copy.originalErrors[0]).not.toBe(plain);
    expect(copy.originalErrors[0].name).toBe('Error');
    expect(copy.originalErrors[0].message).toBe('plain');
    expect(withoutRequest('text').message).toBe('text');
  });

  it('is what a failed write of a push gives: the outcome holds no body of the request', async () => {
    const state = newState();
    state.setEnvs({ KEY: FILL_SECRET });

    const outcomes = await mergeAndWriteRealmList({
      reader: readerOf({
        'realms/alpha/toys/z.json': JSON.stringify({ _id: 'Zion' }),
      }),
      realm: 'alpha',
      specOf: toySpecOf,
      state,
      write: async () => {
        throw new FrodoError('Error writing', failed());
      },
    });

    expect(outcomes).toHaveLength(1);
    expect(everythingOf(outcomes[0].error)).not.toContain(FILL_SECRET);
    expect(JSON.stringify(outcomes)).not.toContain(FILL_SECRET);
    expect((outcomes[0].error as FrodoError).getCombinedMessage()).toContain(
      'Status: 400'
    );
  });
});

// ── A list in every realm whose objects keep a text in a file of their own ──────────────────────────────────────────

describe('a list in every realm whose objects keep a text in a file of their own', () => {
  afterEach(restoreAdapter);

  /**
   * The toy of the scripts: `realms/<realm folder>/notes/notes-config/<id>.json` with the text in
   * `realms/<realm folder>/notes/notes-text/<name>.txt`, which the JSON refers to relative to `realms/<realm folder>/notes`.
   * @param {string[]} esvCheckedByWrite the members whose text the write checks itself
   * @param {boolean} esvCheckedByWriteOnly whether the engine checks no member
   * @returns {RealmSpecOf} what the engine is told for a realm
   */
  const notesSpecOf =
    (
      esvCheckedByWrite: string[] = [],
      esvCheckedByWriteOnly = false
    ): RealmSpecOf =>
    ({ realmFolder }) => {
      const base = `realms/${realmFolder}/notes`;
      return {
        folder: `${base}/notes-config`,
        idPrefix: '',
        type: { key: 'notes', secrets: 'none' as const },
        companions: {
          ownedFolders: [`${base}/notes-text`],
          planOf: (entry, id) => {
            if (typeof entry.text !== 'string') {
              return { refused: 'its text is not a text' };
            }
            const file = `notes-text/${String(entry.name ?? id)}.txt`;
            return {
              object: { ...entry, text: { file } },
              files: [{ path: `${base}/${file}`, text: entry.text }],
            };
          },
          readTexts: async ({ object, text, path, reader, state }) => {
            await readReferencedTexts({
              references: [
                {
                  file: (object.text as { file: string }).file,
                  at: ['text'],
                  label: 'the text',
                  put: (value) => {
                    object.text = value;
                  },
                },
              ],
              folder: base,
              folderWords: 'the folder of the notes',
              path,
              data: object,
              given: text,
              reader,
              state,
            });
          },
          esvCheckedByWrite,
          esvCheckedByWriteOnly,
        },
      };
    };

  describe('the pull', () => {
    const answers: RealmAnswer[] = [
      {
        realm: 'alpha',
        read: lists({ _id: 'one', name: 'First', text: 'a\n' }),
      },
      { realm: 'bravo', read: lists() },
      { realm: '/', read: lists({ _id: 'two', name: 'Second', text: 'b' }) },
    ];

    it('writes the JSON and the text of each object in its realm, and owns both folders of every realm that was read, also a realm that has no object', () => {
      const result = splitRealmList({
        answers,
        specOf: notesSpecOf(),
        keepRev: false,
        keepModifiedProperties: true,
      });

      expect(pathsOf(result)).toEqual([
        'realms/alpha/notes/notes-config/one.json',
        'realms/alpha/notes/notes-text/First.txt',
        'realms/root/notes/notes-config/two.json',
        'realms/root/notes/notes-text/Second.txt',
      ]);
      expect(result.fileSet.ownedFolders).toEqual([
        'realms/alpha/notes/notes-config',
        'realms/alpha/notes/notes-text',
        'realms/bravo/notes/notes-config',
        'realms/bravo/notes/notes-text',
        'realms/root/notes/notes-config',
        'realms/root/notes/notes-text',
      ]);
      expect(result.findings).toEqual([]);
    });

    it('owns no folder when the read was narrowed to the objects that were named', () => {
      const result = splitRealmList({
        answers,
        specOf: notesSpecOf(),
        keepRev: false,
        keepModifiedProperties: true,
        partial: true,
      });

      expect(result.fileSet.ownedFolders).toEqual([]);
    });

    it('names the realm in the id of the finding of an object that cannot be written', () => {
      const result = splitRealmList({
        answers: [{ realm: 'alpha', read: lists({ _id: 'x', text: 1 }) }],
        specOf: notesSpecOf(),
        keepRev: false,
        keepModifiedProperties: true,
      });

      expect(result.findings).toEqual([
        { kind: 'refused', id: 'alpha/x', message: 'its text is not a text' },
      ]);
    });

    it('treats two objects of one realm whose text files are one file on a file system that ignores case as a collision, and two objects of different realms as no clash', () => {
      const result = splitRealmList({
        answers: [
          {
            realm: 'alpha',
            read: lists(
              { _id: 'one', name: 'Same', text: 'a' },
              { _id: 'two', name: 'same', text: 'b' }
            ),
          },
          {
            realm: 'bravo',
            read: lists({ _id: 'two', name: 'same', text: 'c' }),
          },
        ],
        specOf: notesSpecOf(),
        keepRev: false,
        keepModifiedProperties: true,
      });

      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['collision', 'alpha/two'],
      ]);
      expect(result.findings[0].firstId).toBe('alpha/one');
      expect(pathsOf(result)).toEqual([
        'realms/alpha/notes/notes-config/one.json',
        'realms/alpha/notes/notes-text/Same.txt',
        'realms/bravo/notes/notes-config/two.json',
        'realms/bravo/notes/notes-text/same.txt',
      ]);
    });
  });

  describe('the push', () => {
    const page = (ids: string[]) => ({
      result: ids.map((id) => ({
        _id: id,
        loaded: true,
        useInPlaceholders: true,
      })),
      resultCount: ids.length,
      pagedResultsCookie: null,
      totalPagedResultsPolicy: 'NONE',
      totalPagedResults: -1,
      remainingPagedResults: -1,
    });
    const tenant = () =>
      routedTenant(
        {
          'GET /environment/variables': { data: page([]) },
          'GET /environment/secrets': { data: page([]) },
        },
        { scope: 'fr:idc:esv:read' }
      );
    const esvReads = (seenByTenant: ReturnType<typeof tenant>) =>
      seenByTenant
        .requests()
        .filter(({ path }) => /^\/environment\/(variables|secrets)/.test(path));
    const files = (text: string, name = 'n') => ({
      'realms/alpha/notes/notes-config/one.json': `{"_id":"one","name":"${name}","text":{"file":"notes-text/First.txt"}}`,
      'realms/alpha/notes/notes-text/First.txt': text,
      'realms/bravo/notes/notes-config/two.json':
        '{"_id":"two","name":"n","text":{"file":"notes-text/Second.txt"}}',
      'realms/bravo/notes/notes-text/Second.txt': 'second',
    });
    const MISSING = '&{esv.example.name}';

    it('gives each write the object with the text of its file, with the state set to the realm, and an outcome that names the realm', async () => {
      const written: [string, string, unknown][] = [];
      const state = newState();

      const outcomes = await mergeAndWriteRealmList({
        reader: readerOf(files('first text')),
        specOf: notesSpecOf(),
        state,
        write: async ({ realm, id, object }) => {
          written.push([realm, id, object.text]);
        },
      });

      expect(outcomes).toEqual([{ id: 'alpha/one' }, { id: 'bravo/two' }]);
      expect(written).toEqual([
        ['alpha', 'one', 'first text'],
        ['bravo', 'two', 'second'],
      ]);
    });

    it('reads a text only in the folder of its own realm: a reference to the text of another realm leaves the folder', async () => {
      const outcomes = await mergeAndWriteRealmList({
        reader: readerOf({
          ...files('x'),
          'realms/alpha/notes/notes-config/one.json':
            '{"_id":"one","name":"n","text":{"file":"../../bravo/notes/notes-text/Second.txt"}}',
        }),
        specOf: notesSpecOf(),
        state: newState(),
        write: async () => undefined,
      });

      expect(
        outcomes.map(({ id, error }) => [id, error === undefined])
      ).toEqual([
        ['realms/alpha/notes/notes-config/one.json', false],
        ['bravo/two', true],
      ]);
    });

    it('does not check the text that the type says its write checks: no request for the ESVs, and the write is made', async () => {
      const seenByTenant = tenant();
      const write = jest.fn(async () => undefined);

      const outcomes = await mergeAndWriteRealmList({
        reader: readerOf(files(`// ${MISSING}`)),
        specOf: notesSpecOf(['text']),
        state: seenByTenant.state,
        write,
      });

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(write).toHaveBeenCalledTimes(2);
      expect(esvReads(seenByTenant)).toEqual([]);
    });

    it('checks the text with the rest of the object when the type does not say that: the object is refused, no request writes it, and the other realm is written', async () => {
      const seenByTenant = tenant();
      const write = jest.fn(async () => undefined);

      const outcomes = await mergeAndWriteRealmList({
        reader: readerOf(files(`// ${MISSING}`)),
        specOf: notesSpecOf(),
        state: seenByTenant.state,
        write,
      });

      expect(
        outcomes.map(({ id, error }) => [id, error === undefined])
      ).toEqual([
        ['alpha/one', false],
        ['bravo/two', true],
      ]);
      expect(write).toHaveBeenCalledTimes(1);
    });

    it('checks no member when the type says that its write is the only check: no request for the ESVs, and both realms are written', async () => {
      const seenByTenant = tenant();
      const write = jest.fn(async () => undefined);

      const outcomes = await mergeAndWriteRealmList({
        reader: readerOf(files('plain', MISSING)),
        specOf: notesSpecOf(['text'], true),
        state: seenByTenant.state,
        write,
      });

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(write).toHaveBeenCalledTimes(2);
      expect(esvReads(seenByTenant)).toEqual([]);
    });

    it('checks every other member whatever the type says of its text', async () => {
      const seenByTenant = tenant();
      const write = jest.fn(async () => undefined);

      const outcomes = await mergeAndWriteRealmList({
        reader: readerOf(files('plain', MISSING)),
        specOf: notesSpecOf(['text']),
        state: seenByTenant.state,
        write,
      });

      expect(
        outcomes.map(({ id, error }) => [id, error === undefined])
      ).toEqual([
        ['alpha/one', false],
        ['bravo/two', true],
      ]);
      expect(write).toHaveBeenCalledTimes(1);
    });
  });
});
