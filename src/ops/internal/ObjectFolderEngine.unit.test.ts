/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/ObjectFolderEngine
 *
 * The engine functions of a configuration type whose objects each have a folder of their own, with companion files next to the
 * JSON (`splitObjectFolders`, `mergeObjectFolders` and `mergeAndWriteObjectFolders` in `src/ops/internal/ObjectFolderEngine.ts`).
 * The tests use a type of their own, the toy: its objects have the id `toy/<name>`, its folder is `toys/<name>/`, its JSON holds
 * a `text` that is taken out into the file `<name>.txt` and replaced by `{ "file": "<name>.txt" }`, and a toy can refuse or leave
 * out an entry, so what is proved is what the engine keeps for every type: the ids, the names, the ownership of the folder, that
 * an object is written whole or not at all, that a reference is the one that a pull wrote, that the companion text is raw, that
 * the order of the writes is the order of the folders, and that no failed request is kept.
 *
 * Hermetic: made-up objects and files, a reader over memory, a state with a made-up host, no tenant, no recording.
 */
import { describe, expect, it } from '@jest/globals';
import { FrodoLib } from '../../lib/FrodoLib';
import {
  everythingOf,
  facadePaths,
  newState,
  readerOf,
} from '../../test/utils/FileSetTestKit';
import { type FileSetReader } from '../../utils/FileSetUtils';
import { FrodoError } from '../FrodoError';
import {
  mergeAndWriteObjectFolders,
  mergeObjectFolders,
  ObjectFolderRefusal,
  splitObjectFolders,
  type ObjectFolderSpec,
} from './ObjectFolderEngine';

/** The toy: a folder for each object, the JSON, and a text next to it. */
const TOY: ObjectFolderSpec = {
  folder: 'toys',
  idPrefix: 'toy/',
  type: { key: 'toys', secrets: 'none' as const },
  keepRev: true,
  missingFileFails: true,
  planOf: (entry, id) => {
    if (entry.leaveOut === true) return { notOfType: 'it is left out' };
    if (entry.refuse === true) throw new ObjectFolderRefusal('it is refused');
    const texts = entry.text === undefined ? [] : [entry.text];
    return {
      name: id.slice('toy/'.length),
      suffix: entry.longEnding === true ? '.json.json.json.json' : '.json',
      extract: (stem) => {
        const object = { ...entry };
        const companions = [];
        if (typeof entry.text === 'string') {
          object.text = { file: `${stem}.txt` };
          companions.push({ name: `${stem}.txt`, text: entry.text });
        } else if (texts.length > 0) {
          throw new ObjectFolderRefusal('its text is not a text');
        }
        if (typeof entry.other === 'string') {
          companions.push({
            name: `${stem}.TXT`,
            text: entry.other,
          });
        }
        return { object, companions };
      },
    };
  },
  referencesOf: (object, folderName) => {
    const references = [];
    const text = object.text as { file?: unknown } | undefined;
    if (text !== undefined && typeof text === 'object' && text !== null) {
      if (typeof text.file !== 'string') {
        throw new ObjectFolderRefusal('its text is not a reference');
      }
      references.push({
        file: text.file,
        at: ['text'],
        label: 'the text',
        put: (value: string) => {
          object.text = value;
        },
      });
    }
    if (object.constant === true) {
      references.push({
        file: `${folderName}.js`,
        label: 'the script',
        put: (value: string) => {
          object.script = value;
        },
      });
    }
    return references;
  },
};
const LENIENT: ObjectFolderSpec = { ...TOY, missingFileFails: false };

const toy = (name: string, more: Record<string, unknown> = {}) => ({
  _id: `toy/${name}`,
  ...more,
});
/** The text of a JSON file as a pull writes it: two blanks of indent and a newline at the end. */
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

describe('the split', () => {
  it('writes a folder for each object, with its JSON and its text, the keys in order, `_rev` kept, a newline at the end, and owns the folder', () => {
    const result = splitObjectFolders({
      spec: TOY,
      entries: [
        toy('b', { text: 'two', _rev: '2', z: 1, a: 2 }),
        toy('a', { text: 'one\n' }),
      ],
    });
    expect(result.findings).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual(['toys']);
    expect(result.fileSet.files).toEqual([
      {
        path: 'toys/a/a.json',
        content: json({ _id: 'toy/a', text: { file: 'a.txt' } }),
      },
      { path: 'toys/a/a.txt', content: 'one\n' },
      {
        path: 'toys/b/b.json',
        content: json({
          _id: 'toy/b',
          _rev: '2',
          a: 2,
          text: { file: 'b.txt' },
          z: 1,
        }),
      },
      { path: 'toys/b/b.txt', content: 'two\n' },
    ]);
  });

  it('escapes `${` in the JSON and writes the text of a companion file as it is', () => {
    const { fileSet } = splitObjectFolders({
      spec: TOY,
      entries: [toy('a', { note: 'cost ${X}', text: 'let a = `${y}`;' })],
    });
    const byPath = Object.fromEntries(
      fileSet.files.map((file) => [file.path, file.content])
    );
    expect(byPath['toys/a/a.json']).toContain('cost \\\\${X}');
    expect(byPath['toys/a/a.txt']).toBe('let a = `${y}`;\n');
  });

  it('gives a finding for what is not an object of the type, with no id in the message, and leaves the entry out of the set', () => {
    const { fileSet, findings } = splitObjectFolders({
      spec: TOY,
      entries: [
        toy('good', { text: 't' }),
        { _id: 'other/x' },
        { _id: 'toy/a/b' },
        { _id: 'toy/${X}' },
        { _id: 'toy/left', leaveOut: true },
        { name: 'no id' },
        'not an object',
        { _id: '' },
      ],
    });
    expect(fileSet.files.map((file) => file.path)).toEqual([
      'toys/good/good.json',
      'toys/good/good.txt',
    ]);
    expect(findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', undefined],
      ['unreadable', undefined],
      ['unreadable', undefined],
      ['not-of-type', 'other/x'],
      ['refused', 'toy/${X}'],
      ['refused', 'toy/a/b'],
      ['not-of-type', 'toy/left'],
    ]);
    for (const finding of findings) {
      for (const id of ['toy/left', 'other/x', 'toy/a/b', 'toy/${X}']) {
        expect(finding.message).not.toContain(id);
      }
    }
  });

  it('gives the findings of the unreadable entries first, in the order of the answer, and every other finding by id, whichever stage of the pull found it', () => {
    const { findings } = splitObjectFolders({
      spec: TOY,
      entries: [
        // found while the list is read: left out by the type, and an entry that holds no id
        toy('zz', { leaveOut: true }),
        { name: 'no id' },
        // found after the list is read, when the folders are named and the files are made: a folder name that another has, and a
        // text that is not a text; both ids sort before the one that was found first
        toy('Aa'),
        toy('aa'),
        toy('bb', { text: 7 }),
      ],
    });

    expect(findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', undefined],
      ['collision', 'toy/aa'],
      ['refused', 'toy/bb'],
      ['not-of-type', 'toy/zz'],
    ]);
  });

  it('owns the folder when the only findings are notices and entries that are not of the type, and owns none when an entry could not be written', () => {
    const left = splitObjectFolders({
      spec: TOY,
      entries: [toy('a'), { _id: 'other/x' }, toy('l', { leaveOut: true })],
    });
    expect(left.fileSet.ownedFolders).toEqual(['toys']);
    for (const bad of [
      toy('r', { refuse: true }),
      { _id: 'toy/a/b' },
      { nothing: true },
      toy('t', { text: 3 }),
    ]) {
      const result = splitObjectFolders({
        spec: TOY,
        entries: [toy('a'), bad],
      });
      expect(result.findings).not.toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.fileSet.files.map((file) => file.path)).toContain(
        'toys/a/a.json'
      );
    }
  });

  it('owns the folder, empty, when the tenant answered no object', () => {
    expect(splitObjectFolders({ spec: TOY, entries: [] })).toEqual({
      fileSet: { files: [], ownedFolders: ['toys'] },
      findings: [],
    });
  });

  it('writes an object whole or not at all: a text that is not a text, or two files with one name on a file system that ignores case, refuse the object', () => {
    const { fileSet, findings } = splitObjectFolders({
      spec: TOY,
      entries: [
        toy('a', { text: 'one', other: 'two' }),
        toy('b', { text: 4 }),
        toy('c', { text: 'three' }),
      ],
    });
    expect(fileSet.files.map((file) => file.path)).toEqual([
      'toys/c/c.json',
      'toys/c/c.txt',
    ]);
    expect(
      findings.map(({ kind, id, message }) => [kind, id, message])
    ).toEqual([
      [
        'refused',
        'toy/a',
        'two of its files would have one file name, also on a file system that ignores case or Unicode form',
      ],
      ['refused', 'toy/b', 'its text is not a text'],
    ]);
  });

  it('gives the folder of two objects whose names differ only in case to the id that sorts first, and a collision for the other', () => {
    const { fileSet, findings } = splitObjectFolders({
      spec: TOY,
      entries: [toy('a'), toy('A')],
    });
    expect(fileSet.files.map((file) => file.path)).toEqual(['toys/A/A.json']);
    expect(findings).toEqual([
      {
        kind: 'collision',
        id: 'toy/a',
        firstId: 'toy/A',
        message: 'another object has the same folder name',
      },
    ]);
  });

  it('keeps the first of an id that the answer holds twice and says that the second is a collision with itself', () => {
    const { fileSet, findings } = splitObjectFolders({
      spec: TOY,
      entries: [toy('a', { n: 1 }), toy('a', { n: 2 })],
    });
    expect(fileSet.files).toHaveLength(1);
    expect(fileSet.files[0].content).toContain('"n": 1');
    expect(findings).toEqual([
      expect.objectContaining({
        kind: 'collision',
        id: 'toy/a',
        firstId: 'toy/a',
      }),
    ]);
  });

  it('writes the same files whatever order the tenant answered in', () => {
    const entries = [toy('c'), toy('a'), toy('b')];
    expect(splitObjectFolders({ spec: TOY, entries })).toEqual(
      splitObjectFolders({ spec: TOY, entries: [...entries].reverse() })
    );
  });

  it('names a long id with a cut name and a checksum of the whole name, so that two that start alike have two folders, and every file of the object has that name', () => {
    const long = 'a'.repeat(300);
    const { fileSet, findings } = splitObjectFolders({
      spec: TOY,
      entries: [
        toy(long, { text: 't' }),
        toy(`${long}b`, { text: 'u' }),
        toy('x', { text: 'v' }),
      ],
    });
    expect(findings).toEqual([]);
    const folders = fileSet.files
      .map((file) => file.path.split('/')[1])
      .filter((folder, place, all) => all.indexOf(folder) === place);
    expect(folders).toHaveLength(3);
    for (const file of fileSet.files) {
      for (const part of file.path.split('/')) {
        expect(Buffer.byteLength(part)).toBeLessThanOrEqual(255);
      }
    }
    const long1 = folders.find((folder) => folder.startsWith('aaaa')) as string;
    expect(long1).toMatch(/^a+~[0-9a-f]{8}$/);
    // the JSON and the text of one object have one stem
    const stems = fileSet.files
      .filter((file) => file.path.startsWith(`toys/${long1}/`))
      .map((file) => file.path);
    expect(stems).toEqual([
      `toys/${long1}/${long1}.json`,
      `toys/${long1}/${long1}.txt`,
    ]);
  });

  it('cuts a name once with the longest ending of the files of the object: a longer ending gives a shorter cut name', () => {
    const name = 'n'.repeat(250);
    const short = splitObjectFolders({
      spec: TOY,
      entries: [toy(name, { text: 't' })],
    });
    const longer = splitObjectFolders({
      spec: TOY,
      entries: [toy(name, { text: 't', longEnding: true })],
    });
    expect(short.fileSet.files[0].path.split('/')[1]).toHaveLength(250);
    const cut = longer.fileSet.files[0].path.split('/')[1];
    expect(cut.length).toBeLessThan(250);
    expect(cut).toMatch(/~[0-9a-f]{8}$/);
  });

  it('refuses an object whose name cannot be the name of a folder, and writes the others', () => {
    const { fileSet, findings } = splitObjectFolders({
      spec: {
        ...TOY,
        idPrefix: 'toy/',
        planOf: (entry, id) =>
          ({
            ...(TOY.planOf(entry, id) as object),
            name: entry.called as string,
          }) as never,
      },
      entries: [toy('a', { called: '..' }), toy('b', { called: 'good' })],
    });
    expect(fileSet.files.map((file) => file.path)).toEqual([
      'toys/good/good.json',
    ]);
    expect(findings).toEqual([
      {
        kind: 'refused',
        id: 'toy/a',
        message: 'its name is not a name that a folder can have',
      },
    ]);
    expect(fileSet.ownedFolders).toEqual([]);
  });

  it('does not change the entries it is given', () => {
    const entries = [toy('a', { text: 'one', nested: { k: 'v' } })];
    const before = JSON.stringify(entries);
    splitObjectFolders({ spec: TOY, entries });
    expect(JSON.stringify(entries)).toBe(before);
  });

  it('leaves the modified properties out of the JSON at every depth, and keeps every other key', () => {
    const { fileSet } = splitObjectFolders({
      spec: TOY,
      entries: [
        toy('a', {
          createdBy: 'x',
          creationDate: 'x',
          lastModifiedBy: 'x',
          lastModifiedDate: 'x',
          nested: {
            modifiedDate: 'x',
            kept: 1,
            deeper: [{ lastChanged: 'x', kept: 2 }],
          },
        }),
      ],
    });

    expect(fileSet.files).toEqual([
      {
        path: 'toys/a/a.json',
        content: json({
          _id: 'toy/a',
          nested: { deeper: [{ kept: 2 }], kept: 1 },
        }),
      },
    ]);
  });

  it('throws an error that is not a refusal, from the plan of an entry or from the files of its plan, and does not turn it into a finding', () => {
    const planFails: ObjectFolderSpec = {
      ...TOY,
      planOf: () => {
        throw new TypeError('a bug in the type');
      },
    };
    const extractFails: ObjectFolderSpec = {
      ...TOY,
      planOf: (entry, id) => {
        const plan = TOY.planOf(entry, id);
        if ('notOfType' in plan) return plan;
        return {
          ...plan,
          extract: () => {
            throw new TypeError('a bug in the files of the type');
          },
        };
      },
    };

    expect(() =>
      splitObjectFolders({ spec: planFails, entries: [toy('a')] })
    ).toThrow('a bug in the type');
    expect(() =>
      splitObjectFolders({ spec: extractFails, entries: [toy('a')] })
    ).toThrow('a bug in the files of the type');
  });

  it('refuses an object one of whose files would have a name that a file set cannot hold (a companion file whose ending is longer than the type said), and writes the others', () => {
    const overlong: ObjectFolderSpec = {
      ...TOY,
      planOf: (entry, id) => {
        const plan = TOY.planOf(entry, id);
        if ('notOfType' in plan) return plan;
        return {
          ...plan,
          extract: (stem, folderName) => {
            const made = plan.extract(stem, folderName);
            return {
              object: made.object,
              companions: [
                ...made.companions,
                {
                  name: `${stem}.an-ending-longer-than-the-type-said.txt`,
                  text: 'x',
                },
              ],
            };
          },
        };
      },
    };

    const { fileSet, findings } = splitObjectFolders({
      spec: overlong,
      entries: [toy('short'), toy('n'.repeat(300))],
    });

    expect(findings).toEqual([
      {
        kind: 'refused',
        id: `toy/${'n'.repeat(300)}`,
        message:
          'one of its files would have a name that a file set cannot hold',
      },
    ]);
    expect(fileSet.files.map(({ path }) => path)).toEqual([
      'toys/short/short.an-ending-longer-than-the-type-said.txt',
      'toys/short/short.json',
    ]);
    expect(fileSet.ownedFolders).toEqual([]);
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['an object', {}],
    ['a text', '<html>gateway</html>'],
    ['a number', 5],
  ])(
    'throws for an answer that is %s and not a list, and not for an empty list: nothing is known of the objects, so no folder may be owned',
    (_name, answer) => {
      expect(() =>
        splitObjectFolders({ spec: TOY, entries: answer as unknown[] })
      ).toThrow(FrodoError);
      expect(() =>
        splitObjectFolders({ spec: TOY, entries: answer as unknown[] })
      ).toThrow(
        'Error reading the toys: the answer of the tenant holds no list'
      );
      expect(splitObjectFolders({ spec: TOY, entries: [] }).fileSet).toEqual({
        files: [],
        ownedFolders: ['toys'],
      });
    }
  );

  it('refuses a type that is unbounded, before it looks at an entry', () => {
    expect(() =>
      splitObjectFolders({
        spec: {
          ...TOY,
          type: { key: 'toys', volume: 'unbounded', secrets: 'none' as const },
        },
        entries: [toy('a')],
      })
    ).toThrow(/unbounded/);
  });
});

describe('the merge', () => {
  const state = () => newState();
  const files = (
    more: Record<string, string> = {}
  ): Record<string, string> => ({
    'toys/a/a.json': json({ _id: 'toy/a', text: { file: 'a.txt' } }),
    'toys/a/a.txt': 'one ${KEEP}\n',
    'toys/b/b.json': json({ _id: 'toy/b', plain: 1 }),
    ...more,
  });

  it('reads the folders in the order of their names, puts the text of a companion file in the place of its reference as it is, and fills the placeholders of the JSON only', async () => {
    const s = state();
    s.setEnv('VALUE', 'filled');
    const reads = await mergeObjectFolders({
      spec: TOY,
      reader: readerOf(
        files({
          'toys/b/b.json': json({ _id: 'toy/b', note: '${VALUE}' }),
          'toys/z.txt': 'a loose file',
        })
      ),
      state: s,
    });
    expect(reads).toEqual([
      {
        id: 'toy/a',
        path: 'toys/a/a.json',
        object: { _id: 'toy/a', text: 'one ${KEEP}\n' },
      },
      {
        id: 'toy/b',
        path: 'toys/b/b.json',
        object: { _id: 'toy/b', note: 'filled' },
      },
    ]);
  });

  it('reads the folders in the order of their names whatever order the reader lists them in', async () => {
    const inner = readerOf(files());
    const reversed: FileSetReader = {
      readFile: (path) => inner.readFile(path),
      listDirectory: async (path) =>
        [...((await inner.listDirectory(path)) ?? [])].reverse(),
    };
    const listed = (await reversed.listDirectory('toys'))?.map(
      (entry) => entry.name
    );
    expect(listed).toEqual(['b', 'a']);

    const reads = await mergeObjectFolders({
      spec: TOY,
      reader: reversed,
      state: state(),
    });

    expect(reads.map((read) => read.id)).toEqual(['toy/a', 'toy/b']);
  });

  it('gives nothing for a folder of the type that does not exist, and rejects when the reader cannot list it', async () => {
    expect(
      await mergeObjectFolders({
        spec: TOY,
        reader: readerOf({}),
        state: state(),
      })
    ).toEqual([]);
    const broken: FileSetReader = {
      listDirectory: async () => {
        throw new Error('disk gone');
      },
      readFile: async () => undefined,
    };
    await expect(
      mergeObjectFolders({ spec: TOY, reader: broken, state: state() })
    ).rejects.toThrow('Error listing the folder toys');
  });

  it('reads a folder without its JSON as a failed object, or leaves it alone when the type says so', async () => {
    const reader = readerOf({
      'toys/a/a.txt': 'text only',
      'toys/b/b.json': json(toy('b')),
    });
    const strict = await mergeObjectFolders({
      spec: TOY,
      reader,
      state: state(),
    });
    expect(strict.map(({ id, error }) => [id, error?.message])).toEqual([
      ['toys/a/a.json', 'The file toys/a/a.json does not exist.'],
      ['toy/b', undefined],
    ]);
    const lenient = await mergeObjectFolders({
      spec: LENIENT,
      reader,
      state: state(),
    });
    expect(lenient.map(({ id }) => id)).toEqual(['toy/b']);
  });

  it('refuses a file whose id is not an id of the type, or is a text with a path in it, with the path in the message and no id', async () => {
    const bad = await mergeObjectFolders({
      spec: TOY,
      reader: readerOf({
        'toys/a/a.json': json({ _id: 'managed' }),
        'toys/b/b.json': json({ _id: 'toy/../x' }),
        'toys/c/c.json': json({ _id: 'toy/a/b' }),
        'toys/d/d.json': json({ _id: 7 }),
        'toys/e/e.json': json({ nothing: 1 }),
        'toys/f/f.json': '[1]',
        'toys/g/g.json': '{ not json',
      }),
      state: state(),
    });
    expect(bad.map((read) => read.error !== undefined)).toEqual(
      Array(7).fill(true)
    );
    expect(bad.map((read) => read.id)).toEqual(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(
        (name) => `toys/${name}/${name}.json`
      )
    );
    for (const read of bad) {
      for (const text of ['managed', '../x', 'a/b']) {
        expect(everythingOf(read.error)).not.toContain(`'${text}'`);
      }
    }
  });

  it('fails the later of two folders that hold one id, and names the path of the earlier', async () => {
    const reads = await mergeObjectFolders({
      spec: TOY,
      reader: readerOf({
        'toys/a/a.json': json(toy('same')),
        'toys/b/b.json': json(toy('same')),
      }),
      state: state(),
    });
    expect(reads[0].error).toBeUndefined();
    expect(reads[1].error?.message).toBe(
      'The file toys/b/b.json holds the same _id as the file toys/a/a.json.'
    );
  });

  it('refuses a reference that a placeholder made, however it is written, and reads no file for it', async () => {
    const reader = readerOf({
      'toys/a/a.txt': 'secret text',
      'toys/other.txt': 'outside',
    });
    const s = state();
    s.setEnv('NAME', 'a.txt');
    for (const [title, text] of [
      ['a placeholder', '{ "file": "${NAME}" }'],
      ['a `$` as a JSON escape', '{ "file": "\\u0024{NAME}" }'],
      ['a placeholder inside a name', '{ "file": "a${NAME}" }'],
    ]) {
      const reads = await mergeObjectFolders({
        spec: TOY,
        reader: {
          listDirectory: (path) => reader.listDirectory(path),
          readFile: async (path) =>
            path === 'toys/a/a.json'
              ? `{ "_id": "toy/a", "text": ${text} }\n`
              : reader.readFile(path),
        },
        state: s,
      });
      expect([title, reads[0].object]).toEqual([title, undefined]);
      expect(reads[0].error?.message).toMatch(/placeholder/);
      expect(everythingOf(reads[0].error)).not.toContain('secret text');
    }
  });

  it('reads a reference that a pull wrote with an escaped `${` in its name, as the file with that name', async () => {
    const reads = await mergeObjectFolders({
      spec: TOY,
      reader: readerOf({
        'toys/a/a.json':
          '{ "_id": "toy/a", "text": { "file": "a${x}.txt" } }\n'.replace(
            '${x}',
            '\\\\${x}'
          ),
        'toys/a/a${x}.txt': 'dollar name\n',
      }),
      state: state(),
    });
    expect(reads[0].error).toBeUndefined();
    expect(reads[0].object).toEqual({ _id: 'toy/a', text: 'dollar name\n' });
  });

  it('reads a reference at a key that holds two escaped `${`, as a pull writes it', async () => {
    const KEY = 'k${a}${b}';
    const keyed: ObjectFolderSpec = {
      ...TOY,
      referencesOf: (object) => {
        const holder = object[KEY] as { file: string } | undefined;
        return holder === undefined
          ? []
          : [
              {
                file: holder.file,
                at: [KEY],
                label: 'the text',
                put: (value: string) => {
                  object[KEY] = value;
                },
              },
            ];
      },
    };
    // a pull writes the key with every `${` escaped
    const written = json({
      _id: 'toy/a',
      [KEY.replaceAll('${', '\\${')]: { file: 'a.txt' },
    });
    expect(written).toContain('\\\\${a}');

    const reads = await mergeObjectFolders({
      spec: keyed,
      reader: readerOf({
        'toys/a/a.json': written,
        'toys/a/a.txt': 'two escapes\n',
      }),
      state: state(),
    });

    expect(reads[0].error).toBeUndefined();
    expect(reads[0].object).toEqual({ _id: 'toy/a', [KEY]: 'two escapes\n' });
  });

  it('refuses a name of a key that a placeholder made (a reference is looked for by the keys that were written)', async () => {
    const s = state();
    s.setEnv('K', 'text');
    const reads = await mergeObjectFolders({
      spec: TOY,
      reader: readerOf({
        'toys/a/a.json': '{ "_id": "toy/a", "${K}": { "file": "a.txt" } }\n',
        'toys/a/a.txt': 'x',
      }),
      state: s,
    });
    // a placeholder never names a member, so no reference can be made under a key that one made
    expect(reads[0].error?.message).toContain(
      'holds a placeholder in the name of a member'
    );
  });

  it('refuses a reference that leaves the folder, is empty, absolute or names a drive, and a file that is not there', async () => {
    for (const reference of [
      '../b/b.json',
      '/etc/passwd',
      'C:/x',
      '',
      'a/../../b/b.json',
    ]) {
      const reads = await mergeObjectFolders({
        spec: TOY,
        reader: readerOf({
          'toys/a/a.json': json({ _id: 'toy/a', text: { file: reference } }),
          'toys/b/b.json': json(toy('b')),
        }),
        state: state(),
      });
      expect([reference, reads[0].error !== undefined]).toEqual([
        reference,
        true,
      ]);
      expect(reads[1].error).toBeUndefined();
    }
    const missing = await mergeObjectFolders({
      spec: TOY,
      reader: readerOf({
        'toys/a/a.json': json({ _id: 'toy/a', text: { file: 'gone.txt' } }),
      }),
      state: state(),
    });
    expect(missing[0].error?.message).toBe(
      'The file of the text does not exist.'
    );
  });

  it('does not check a file that the type names itself against the JSON, and reads it from the folder of the object', async () => {
    const reads = await mergeObjectFolders({
      spec: TOY,
      reader: readerOf({
        'toys/a/a.json': json({ _id: 'toy/a', constant: true }),
        'toys/a/a.js': 'script text\n',
      }),
      state: state(),
    });
    expect(reads[0].object).toEqual({
      _id: 'toy/a',
      constant: true,
      script: 'script text\n',
    });
  });

  it('fails a folder that the reader lists with a name that is not one name, and asks for none of its files', async () => {
    const asked: string[] = [];
    const reader: FileSetReader = {
      listDirectory: async (path) =>
        path === 'toys'
          ? [
              { name: '..', isDirectory: true },
              { name: 'a/b', isDirectory: true },
              { name: 'x\u0007y', isDirectory: true },
              { name: 'ok', isDirectory: true },
            ]
          : undefined,
      readFile: async (path) => {
        asked.push(path);
        return path === 'toys/ok/ok.json' ? json(toy('ok')) : undefined;
      },
    };
    const reads = await mergeObjectFolders({
      spec: TOY,
      reader,
      state: state(),
    });
    expect(asked).toEqual(['toys/ok/ok.json']);
    expect(reads.filter((read) => read.error).length).toBe(3);
    expect(reads.find((read) => read.object)?.id).toBe('toy/ok');
  });

  it('fails a folder whose name is one name but is too long to be the name of a file of a file set, and asks for none of its files', async () => {
    const long = 'n'.repeat(300);
    const asked: string[] = [];
    const reader: FileSetReader = {
      listDirectory: async (path) =>
        path === 'toys' ? [{ name: long, isDirectory: true }] : undefined,
      readFile: async (path) => {
        asked.push(path);
        return json(toy(long));
      },
    };

    const reads = await mergeObjectFolders({
      spec: TOY,
      reader,
      state: state(),
    });

    expect(asked).toEqual([]);
    expect(reads).toHaveLength(1);
    expect(reads[0].error?.message).toMatch(
      /is not a path inside a file set: it has a part of more than 255 bytes/
    );
  });

  it('refuses a reference when a key that a placeholder made takes the place of another key of the file, even when both name the same file', async () => {
    const s = state();
    s.setEnv('K', 'text');
    const reads = await mergeObjectFolders({
      spec: TOY,
      reader: readerOf({
        // the two keys are one key once the placeholder is filled, and the last of them wins: the file holds two references, and
        // the one that is read is not the one at the key that a pull wrote
        'toys/a/a.json':
          '{ "_id": "toy/a", "text": { "file": "a.txt" }, "${K}": { "file": "a.txt" } }\n',
        'toys/a/a.txt': 'x\n',
      }),
      state: s,
    });

    expect(reads[0].object).toBeUndefined();
    expect(reads[0].error?.message).toContain(
      'holds a placeholder in the name of a member'
    );
  });

  it('writes the control characters of a folder name that cannot be used as a message does in the id of its outcome, and leaves the id of a folder with an ordinary name as it is, a long one included', async () => {
    // a message cuts a long value, and the id of an ordinary folder is not cut
    const long = 'n'.repeat(120);
    const reader: FileSetReader = {
      listDirectory: async (path) =>
        path === 'toys'
          ? [
              { name: 'a\u001b[31mb', isDirectory: true },
              { name: long, isDirectory: true },
              { name: 'ok', isDirectory: true },
            ]
          : undefined,
      readFile: async (path) =>
        path === 'toys/ok/ok.json' ? json(toy('ok')) : undefined,
    };
    const written: string[] = [];

    const reads = await mergeObjectFolders({
      spec: TOY,
      reader,
      state: state(),
    });
    const outcomes = await mergeAndWriteObjectFolders({
      spec: TOY,
      reader,
      state: state(),
      write: async (_object, id) => {
        written.push(id);
      },
    });

    // the path of the JSON is what the read keeps, and the id is what a caller shows
    expect(reads.map(({ id }) => id)).toEqual([
      'toys/a\\u001b[31mb/a\\u001b[31mb.json',
      `toys/${long}/${long}.json`,
      'toy/ok',
    ]);
    expect(reads[0].path).toBe('toys/a\u001b[31mb/a\u001b[31mb.json');
    expect(outcomes.map(({ id }) => id)).toEqual([
      'toys/a\\u001b[31mb/a\\u001b[31mb.json',
      `toys/${long}/${long}.json`,
      'toy/ok',
    ]);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(outcomes[0].id).not.toMatch(/\p{Cc}/u);
    expect(written).toEqual(['toy/ok']);
  });

  it('writes a lone surrogate in the name of a folder that cannot be used as a message does, so that the id of its outcome is text that can be shown', async () => {
    const lone = 'a\ud800b';
    const reader: FileSetReader = {
      listDirectory: async (path) =>
        path === 'toys'
          ? [
              { name: lone, isDirectory: true },
              { name: 'ok', isDirectory: true },
            ]
          : undefined,
      readFile: async (path) =>
        path === 'toys/ok/ok.json' ? json(toy('ok')) : undefined,
    };
    const written: string[] = [];

    const outcomes = await mergeAndWriteObjectFolders({
      spec: TOY,
      reader,
      state: state(),
      write: async (_object, id) => {
        written.push(id);
      },
    });

    expect(outcomes.map(({ id }) => id)).toEqual([
      'toys/a\\ud800b/a\\ud800b.json',
      'toy/ok',
    ]);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(outcomes[0].id.isWellFormed()).toBe(true);
    expect(outcomes[0].error?.message).not.toMatch(/\p{Cs}/u);
    expect(written).toEqual(['toy/ok']);
  });

  it('fails a folder whose JSON is not an object, and a folder whose companion file the reader answers with something that is not text', async () => {
    const reads = await mergeObjectFolders({
      spec: TOY,
      reader: {
        listDirectory: async (path) =>
          path === 'toys'
            ? ['a', 'b', 'c', 'd'].map((name) => ({ name, isDirectory: true }))
            : undefined,
        readFile: async (path) =>
          ({
            'toys/a/a.json': '[{ "_id": "toy/a" }]\n',
            'toys/b/b.json': 'null\n',
            'toys/c/c.json': json({ _id: 'toy/c', text: { file: 'c.txt' } }),
            'toys/c/c.txt': 7 as unknown as string,
            'toys/d/d.json': json({ _id: 'toy/d', text: { file: 'd.txt' } }),
            'toys/d/d.txt': 'fine\n',
          })[path],
      },
      state: state(),
    });

    expect(reads.map(({ id, error }) => [id, error?.message])).toEqual([
      ['toys/a/a.json', 'The file toys/a/a.json does not hold an object.'],
      ['toys/b/b.json', 'The file toys/b/b.json does not hold an object.'],
      [
        'toys/c/c.json',
        'The reader did not return text for the file of the text.',
      ],
      ['toy/d', undefined],
    ]);
  });

  it('names an object whose `_id` a placeholder filled by the text of the file, and the write is given the id with the value', async () => {
    const VALUE = 'canary-value-q14';
    const s = state();
    s.setEnv('NAME', VALUE);
    s.setEnv('NOTE', 'x');
    const reader = readerOf({
      // the placeholder is in the id
      'toys/a/a.json': json({ _id: 'toy/${NAME}', note: 'plain' }),
      // the placeholder is elsewhere: the id is as it is
      'toys/b/b.json': json({ _id: 'toy/b', note: '${NOTE}' }),
      // no placeholder at all
      'toys/c/c.json': json(toy('c')),
      // an id that a placeholder filled and that cannot be used (a control character): the folder is named by its path
      'toys/d/d.json': json({ _id: 'toy/${NAME}\u0001' }),
    });
    const written: string[] = [];

    const reads = await mergeObjectFolders({ spec: TOY, reader, state: s });
    const outcomes = await mergeAndWriteObjectFolders({
      spec: TOY,
      reader,
      state: s,
      write: async (_object, id) => {
        written.push(id);
        if (id === `toy/${VALUE}`) throw new Error('refused');
      },
    });

    expect(reads.map(({ id, shown }) => ({ id, shown }))).toEqual([
      { id: `toy/${VALUE}`, shown: 'toy/${NAME}' },
      { id: 'toy/b', shown: undefined },
      { id: 'toy/c', shown: undefined },
      // the id of this one is refused when it holds a control character: its folder is named by its path
      { id: 'toys/d/d.json', shown: undefined },
    ]);
    // the write has the value, the outcome and its message have the text of the file
    expect(written).toEqual([`toy/${VALUE}`, 'toy/b', 'toy/c']);
    expect(outcomes.map(({ id }) => id)).toEqual([
      'toy/${NAME}',
      'toy/b',
      'toy/c',
      'toys/d/d.json',
    ]);
    expect(outcomes[0].error?.message).toBe('Error processing toy/${NAME}');
    expect(JSON.stringify(outcomes.map(({ id }) => id))).not.toContain(VALUE);
    expect(outcomes[0].error?.message).not.toContain(VALUE);
  });

  it.each([
    [
      'the text of the file, for an `_id` in quotes',
      '"toy/${NAME}"',
      'toy/${NAME}',
    ],
    [
      'the path of the JSON, for an `_id` that is one placeholder without quotes',
      '${ID}',
      'toys/a/a.json',
    ],
  ])(
    'names an object whose `_id` a placeholder filled, beside a value without quotes, by %s',
    async (_what, id, shown) => {
      const s = state();
      s.setEnv('NAME', 'canary-value-q14');
      s.setEnv('ID', '"toy/canary-value-q14"');
      s.setEnv('COUNT', '3');
      const reader = readerOf({
        'toys/a/a.json': `{ "_id": ${id}, "count": \${COUNT} }\n`,
      });

      const outcomes = await mergeAndWriteObjectFolders({
        spec: TOY,
        reader,
        state: s,
        write: async (object) => {
          expect(object).toEqual({ _id: 'toy/canary-value-q14', count: 3 });
          throw new Error('refused');
        },
      });

      expect(outcomes.map(({ id }) => id)).toEqual([shown]);
      expect(outcomes[0].error?.message).toBe(`Error processing ${shown}`);
    }
  );

  it('refuses a type that is unbounded, before it lists anything', async () => {
    let listed = false;
    await expect(
      mergeObjectFolders({
        spec: {
          ...TOY,
          type: { key: 'toys', volume: 'unbounded', secrets: 'none' as const },
        },
        reader: {
          listDirectory: async () => {
            listed = true;
            return [];
          },
          readFile: async () => undefined,
        },
        state: state(),
      })
    ).rejects.toThrow(/unbounded/);
    expect(listed).toBe(false);
  });
});

describe('the push', () => {
  const state = () => newState();
  const reader = readerOf({
    'toys/b/b.json': json(toy('b')),
    'toys/a/a.json': json(toy('a', { text: { file: 'a.txt' } })),
    'toys/a/a.txt': 'text a\n',
    'toys/c/c.json': json({ _id: 'managed' }),
  });

  it('writes the objects in the order of the folder names, gives one outcome for each folder, and writes nothing for a folder that cannot be used', async () => {
    const written: string[] = [];
    const outcomes = await mergeAndWriteObjectFolders({
      spec: TOY,
      reader,
      state: state(),
      write: async (object, id) => {
        written.push(`${id}:${JSON.stringify(object)}`);
      },
    });
    expect(written).toEqual([
      'toy/a:{"_id":"toy/a","text":"text a\\n"}',
      'toy/b:{"_id":"toy/b"}',
    ]);
    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['toy/a', false],
      ['toy/b', false],
      ['toys/c/c.json', true],
    ]);
  });

  it('gives a failed write as the error of its outcome with the cause kept, and goes on with the others', async () => {
    const outcomes = await mergeAndWriteObjectFolders({
      spec: TOY,
      reader,
      state: state(),
      write: async (_object, id) => {
        if (id === 'toy/a')
          throw new FrodoError('write failed', new Error('cause'));
      },
    });
    expect(outcomes[0].error?.message).toBe('Error processing toy/a');
    expect(everythingOf(outcomes[0].error)).toContain('cause');
    expect(outcomes[1]).toEqual({ id: 'toy/b' });
  });

  it('keeps no request in the error of a failed write: no bearer token, no body, no headers, in any depth of the chain', async () => {
    const TOKEN = 'canary-bearer-9137';
    const BODY = 'canary-script-4471';
    const request = Object.assign(
      new Error('Request failed with status code 500'),
      {
        name: 'AxiosError',
        isAxiosError: true,
        code: 'ERR_BAD_RESPONSE',
        config: {
          url: 'https://openam-matrix.example.com/openidm/config/x',
          method: 'put',
          headers: { Authorization: `Bearer ${TOKEN}` },
          data: BODY,
        },
        request: { _header: `Authorization: Bearer ${TOKEN}` },
        response: { status: 500, data: { message: 'boom' }, headers: {} },
      }
    );
    const outcomes = await mergeAndWriteObjectFolders({
      spec: TOY,
      reader,
      state: state(),
      write: async () => {
        throw new FrodoError('Error writing', request);
      },
    });
    for (const outcome of outcomes.filter((o) => o.error)) {
      const text = everythingOf(outcome.error);
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain(BODY);
      expect(JSON.stringify(outcome.error)).not.toContain(TOKEN);
    }
    expect(everythingOf(outcomes[0].error)).toContain('500');
  });

  it('gives an object that the write skips an outcome with the reason and no error, and one that it does not skip none', async () => {
    const outcomes = await mergeAndWriteObjectFolders({
      spec: TOY,
      reader,
      state: state(),
      write: async (_object, id) =>
        id === 'toy/b' ? { skipped: 'the tenant protects it' } : undefined,
    });
    expect(outcomes).toEqual([
      { id: 'toy/a' },
      { id: 'toy/b', skipped: 'the tenant protects it' },
      expect.objectContaining({ id: 'toys/c/c.json' }),
    ]);
  });

  it('is not changed by a failure of the reader for one file: that folder fails and the others are written', async () => {
    const flaky: FileSetReader = {
      listDirectory: (path) => reader.listDirectory(path),
      readFile: async (path) => {
        if (path === 'toys/a/a.txt') throw new Error('unreadable');
        return reader.readFile(path);
      },
    };
    const outcomes = await mergeAndWriteObjectFolders({
      spec: TOY,
      reader: flaky,
      state: state(),
      write: async () => undefined,
    });
    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['toys/a/a.json', true],
      ['toy/b', false],
      ['toys/c/c.json', true],
    ]);
  });
});

describe('an object that is known by another member than `_id`', () => {
  // the mapping of the `sync` configuration: its name is its id, and it has no `_id` of its own
  const BY_NAME: ObjectFolderSpec = {
    folder: 'named',
    idPrefix: null,
    idProperty: 'name',
    type: { key: 'named', secrets: 'none' as const },
    keepRev: false,
    missingFileFails: true,
    planOf: (entry, id) => ({
      name: id,
      suffix: '.json',
      extract: () => ({ object: { ...entry }, companions: [] }),
    }),
    referencesOf: () => [],
  };
  const state = () => newState();
  const json = (value: unknown): string =>
    `${JSON.stringify(value, null, 2)}\n`;

  it('splits by the member that the spec names: an entry with a `name` is an object, an `_id` is not looked at, and an entry without a `name` is unreadable', () => {
    const { fileSet, findings } = splitObjectFolders({
      spec: BY_NAME,
      entries: [
        { name: 'b', _id: 'other/x', source: 'one' },
        { name: 'a' },
        // the member of the default is not the id of this type
        { _id: 'only-an-id' },
        { name: '' },
        { name: 7 },
        null,
      ],
    });

    expect(fileSet.files.map(({ path }) => path)).toEqual([
      'named/a/a.json',
      'named/b/b.json',
    ]);
    expect(JSON.parse(fileSet.files[1].content)).toEqual({
      _id: 'other/x',
      name: 'b',
      source: 'one',
    });
    expect(findings.map(({ kind }) => kind)).toEqual([
      'unreadable',
      'unreadable',
      'unreadable',
      'unreadable',
    ]);
    // an entry that is unreadable leaves no folder owned: the pull is not whole
    expect(fileSet.ownedFolders).toEqual([]);
  });

  it('reads the id of a folder from the member that the spec names, and names that member in its messages', async () => {
    const reads = await mergeObjectFolders({
      spec: BY_NAME,
      reader: readerOf({
        'named/a/a.json': json({ name: 'a', _id: 'sync/ignored' }),
        'named/b/b.json': json({ _id: 'sync/b' }),
        'named/c/c.json': json({ name: 'a' }),
      }),
      state: state(),
    });

    // the id is the `name`, not the `_id`
    expect(reads[0]).toMatchObject({ id: 'a', path: 'named/a/a.json' });
    expect(reads[1].error?.message).toBe(
      'The file named/b/b.json holds no name that is a text.'
    );
    expect(reads[2].error?.message).toBe(
      'The file named/c/c.json holds the same name as the file named/a/a.json.'
    );
  });

  it('names an object whose name a placeholder filled by the text of the file, as it does for an `_id`', async () => {
    const VALUE = 'canary-name-b3';
    const s = state();
    s.setEnv('NAME', VALUE);
    const reads = await mergeObjectFolders({
      spec: BY_NAME,
      reader: readerOf({
        'named/a/a.json': json({ name: '${NAME}' }),
        'named/b/b.json': json({ name: 'b' }),
      }),
      state: s,
    });

    expect(reads.map(({ id, shown }) => ({ id, shown }))).toEqual([
      { id: VALUE, shown: '${NAME}' },
      { id: 'b', shown: undefined },
    ]);
  });
});

describe('the facade', () => {
  it('has none of the functions of the engine: they are internal', () => {
    const paths = facadePaths(FrodoLib()).join('\n');

    for (const name of [
      'splitObjectFolders',
      'mergeObjectFolders',
      'mergeAndWriteObjectFolders',
      'ObjectFolderRefusal',
    ]) {
      expect(paths).not.toContain(name);
    }
  });
});
