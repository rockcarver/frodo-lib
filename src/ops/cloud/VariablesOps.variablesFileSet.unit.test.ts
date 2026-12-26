/**
 * Run tests
 *
 *        npm run test:only -- src/ops/cloud/VariablesOps.variablesFileSet
 *
 * What is true of the ESV variables as a file set, and of nothing else:
 *
 * - The pull gives one file for each variable, `esvs/variables/<name>.json`, with `_id`, `description` and `expressionType` as
 *   the tenant has them and `valueBase64` as the placeholder `${ESV_<ID>}`: a file never holds the value of a variable, however it
 *   is spelled (the base64 of the list, the decoded text). The keys are in order, every `${` of a description is escaped, and the
 *   folder `esvs/variables` is owned, also when there is no variable, unless a variable of the tenant could not be written.
 *   The golden folder is what a pull must write for four sample variables, byte for byte; its files were derived by a script
 *   that does not use the code under test, and equal what the command line writes today.
 * - What the tenant answers is read as the data of its own members only: a changed `Object.prototype`, a getter, a hole in a list
 *   and a revoked `Proxy` give no id and no member. An entry that cannot be written is a finding and never a file name and never
 *   a request: it is not an object, has no id that is a text, an id that is not one name, a placeholder that is not made of
 *   capital letters, digits and underscores or is the one of another variable, a description or an expression type that is not
 *   a text. A variable without a description gives a file.
 * - The pull sends the one request that lists the variables, and an answer that holds no list is an error and never an empty
 *   set. A list that the tenant cuts (it says that more results remain, or carries a cookie) owns no folder and is one finding.
 *   The error of a request that failed holds neither its headers nor its body.
 * - The push reads the files in the order of their paths and writes the variables in the order of their ids: it reads the
 *   variable and writes it only when it differs, one request each (nothing for an unchanged variable, so a second run sends no
 *   update), with the value as text that is encoded on its way out. A file that cannot be used, a variable whose id is not one
 *   name, a placeholder with no value and a description that names a missing ESV are the error of their own outcome, send no
 *   request, and the other variables are written. A failed write keeps no request.
 *
 * Hermetic: made-up data and the golden folder, no tenant, no recording. The sample host is `https://openam-matrix.example.com/am`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { frodo, FrodoLib } from '../../lib/FrodoLib';
import { resolveCapabilityMeta } from '../../mcp/CapabilityMetadata';
import {
  routedTenant,
  type RoutedTenant,
} from '../../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../../test/utils/FileSetGolden';
import {
  chainOf,
  countingReader,
  esvListRoutes,
  everythingOf,
  facadePaths,
  filesBelow,
  FILL_NAMES,
  FILL_SECRET,
  FILL_SECRET_START,
  holdFillValues,
  reachableTextOf,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
  textsThatFailAfterTheFill,
} from '../../test/utils/FileSetTestKit';
import {
  compareOrdinal,
  createMemoryFileSetReader,
  type FileSetReader,
} from '../../utils/FileSetUtils';
import { getHelpMetadata } from '../../utils/HelpUtils';
import { FrodoError } from '../FrodoError';
import { type PullFinding } from '../OpsTypes';
import {
  mergeVariablesConfig,
  pullVariablesConfig,
  pushVariablesConfig,
  splitVariablesConfig,
  variablesConfigType,
} from './VariablesOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../../test/golden/variables', import.meta.url)
);
const FOLDER = 'esvs/variables';
/** The one request of a pull. */
const LIST = 'GET /environment/variables';
const SCOPE = 'fr:idc:esv:read fr:idc:esv:update';

/** The bearer token that `routedTenant` gives the state, which no error and no outcome may hold. */
const TOKEN = 'sample-bearer-token';
/** A value that no file and no finding of a pull may hold. */
const CLEAR = 'sample-clear-value';

const b64 = (text: string): string => Buffer.from(text).toString('base64');

/** The variables as the tenant answers: the entities of the golden folder. */
const entities = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

/** One variable as an entry of the answer of the tenant. */
const variable = (
  id: unknown,
  more: Record<string, unknown> = {}
): Record<string, unknown> => ({
  _id: id,
  description: 'a sample description',
  expressionType: 'string',
  lastChangeDate: '2026-01-02T03:04:05.123456Z',
  lastChangedBy: 'sample-service-account',
  loaded: true,
  valueBase64: b64(CLEAR),
  ...more,
});

/** The answer of the list of the variables, as the tenant gives it. */
const page = (
  result: unknown,
  more: Record<string, unknown> = {}
): { data: unknown } => ({
  data: {
    result,
    resultCount: Array.isArray(result) ? result.length : 0,
    pagedResultsCookie: null,
    totalPagedResultsPolicy: 'NONE',
    totalPagedResults: -1,
    remainingPagedResults: -1,
    ...more,
  },
});

/** The text of a variable file as a pull writes it. */
const fileOf = (members: Record<string, unknown>): string =>
  `${JSON.stringify(members, null, 2)}\n`;

const pathsOf = (fileSet: { files: { path: string }[] }): string[] =>
  fileSet.files.map((file) => file.path);

const kindsOf = (findings: PullFinding[]): [string, string | undefined][] =>
  findings.map(({ kind, id }) => [kind, id]);

/** A list that is a revoked `Proxy`: every read of it throws. */
const revoked = (): unknown[] => {
  const { proxy, revoke } = Proxy.revocable([] as unknown[], {});
  revoke();
  return proxy;
};

/** Set a member of `Object.prototype` for the length of a test, and take it off again. */
async function withPollutedPrototype(
  members: Record<string, unknown>,
  work: () => unknown | Promise<unknown>
): Promise<void> {
  for (const [name, value] of Object.entries(members)) {
    Object.defineProperty(Object.prototype, name, {
      value,
      configurable: true,
      writable: true,
      enumerable: false,
    });
  }
  try {
    await work();
  } finally {
    for (const name of Object.keys(members)) {
      delete (Object.prototype as Record<string, unknown>)[name];
    }
  }
}

describe('splitVariablesConfig', () => {
  it('gives the golden file set, byte for byte: one file for each variable, the placeholder in the place of the value, and the folder `esvs/variables` owned', () => {
    const result = splitVariablesConfig({ variables: entities() });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
    expect(result.findings).toEqual([]);
  });

  it('names the file of a variable after its id, and the placeholder of the value after the id in capital letters with `_` for `-`', () => {
    const { fileSet } = splitVariablesConfig({
      variables: [variable('esv-matrix-url')],
    });

    expect(fileSet.files).toEqual([
      {
        path: `${FOLDER}/esv-matrix-url.json`,
        content: fileOf({
          _id: 'esv-matrix-url',
          description: 'a sample description',
          expressionType: 'string',
          valueBase64: '${ESV_MATRIX_URL}',
        }),
      },
    ]);
  });

  it('never holds the value of a variable: no file and no finding has the base64 of the list or the decoded text', () => {
    const result = splitVariablesConfig({
      variables: [
        ...entities(),
        // the value is also in the members that the pull does not read, and in a member that is not a text
        variable('esv-zion-extra', { value: CLEAR, secret: CLEAR }),
        variable('esv-zion-not-text', { description: { nested: CLEAR } }),
      ],
    });

    const everything = JSON.stringify(result);
    expect(everything).not.toContain(CLEAR);
    expect(everything).not.toContain(b64(CLEAR));
    expect(everything).not.toContain('sample-clear-value');
    // a value of the golden entities, in each spelling
    for (const entity of entities()) {
      const encoded = entity.valueBase64 as string;
      expect(everything).not.toContain(encoded);
      expect(everything).not.toContain(
        Buffer.from(encoded, 'base64').toString()
      );
    }
  });

  it('keeps `_id`, `description` and `expressionType` and drops every other member: the value, `loaded`, the last change, `_rev` and what the tenant may add', () => {
    const { fileSet } = splitVariablesConfig({
      variables: [
        variable('esv-zion-more', {
          _rev: '7',
          value: CLEAR,
          useInPlaceholders: true,
          secret: CLEAR,
          lastChangeDate: '2026-01-02T03:04:05Z',
        }),
      ],
    });

    expect(JSON.parse(fileSet.files[0].content)).toEqual({
      _id: 'esv-zion-more',
      description: 'a sample description',
      expressionType: 'string',
      valueBase64: '${ESV_ZION_MORE}',
    });
  });

  it('escapes every `${` of a description, so that a push reads it as text, and keeps one that is already escaped', () => {
    const { fileSet } = splitVariablesConfig({
      variables: [
        variable('esv-zion-text', {
          description: 'a ${NAME} and an escaped \\${OTHER} and a lone ${',
        }),
      ],
    });

    expect(fileSet.files[0].content).toContain(
      '"description": "a \\\\${NAME} and an escaped \\\\\\\\${OTHER} and a lone \\\\${"'
    );
  });

  it('gives a file for a variable without a description (the command line threw for one), also when the description is null; an empty one stays', () => {
    const { fileSet, findings } = splitVariablesConfig({
      variables: [
        { _id: 'esv-zion-none', expressionType: 'string' },
        { _id: 'esv-zion-null', description: null, expressionType: 'bool' },
        { _id: 'esv-zion-empty', description: '', expressionType: 'int' },
        { _id: 'esv-zion-no-type', description: 'x' },
      ],
    });

    expect(findings).toEqual([]);
    const byPath = Object.fromEntries(
      fileSet.files.map((file) => [file.path, JSON.parse(file.content)])
    );
    expect(byPath[`${FOLDER}/esv-zion-none.json`]).toEqual({
      _id: 'esv-zion-none',
      expressionType: 'string',
      valueBase64: '${ESV_ZION_NONE}',
    });
    expect(byPath[`${FOLDER}/esv-zion-null.json`]).not.toHaveProperty(
      'description'
    );
    expect(byPath[`${FOLDER}/esv-zion-empty.json`]).toHaveProperty(
      'description',
      ''
    );
    expect(byPath[`${FOLDER}/esv-zion-no-type.json`]).not.toHaveProperty(
      'expressionType'
    );
  });

  it('puts the files in the order of their paths, whatever order the tenant answered in, and gives the same set for the same answer', () => {
    const ids = ['esv-b', 'esv-a-2', 'esv-a', 'esv-C', 'esv-a-1'];
    const forwards = splitVariablesConfig({
      variables: ids.map((id) => variable(id)),
    });
    const backwards = splitVariablesConfig({
      variables: [...ids].reverse().map((id) => variable(id)),
    });

    expect(pathsOf(forwards.fileSet)).toEqual(
      ['esv-C', 'esv-a-1', 'esv-a-2', 'esv-a', 'esv-b'].map(
        (id) => `${FOLDER}/${id}.json`
      )
    );
    expect(backwards).toEqual(forwards);
    expect(splitVariablesConfig({ variables: entities() })).toEqual(
      splitVariablesConfig({ variables: entities() })
    );
  });

  it('owns the folder when there is no variable, so that a caller that cleans owned folders removes what the tenant no longer has', () => {
    expect(splitVariablesConfig({ variables: [] })).toEqual({
      fileSet: { files: [], ownedFolders: [FOLDER] },
      findings: [],
    });
  });

  it('does not change what it is given', () => {
    const given = entities();
    const before = JSON.stringify(given);

    splitVariablesConfig({ variables: given });

    expect(JSON.stringify(given)).toBe(before);
  });

  describe('what the tenant answers is read as data of its own members only', () => {
    it.each<[string, () => unknown]>([
      ['an object', () => ({ length: 1, 0: variable('esv-a') })],
      ['null', () => null],
      ['a text', () => 'esv-a'],
      ['a number', () => 7],
      ['nothing', () => undefined],
      ['a revoked Proxy', () => revoked()],
      [
        'a list whose keys cannot be read',
        () =>
          new Proxy([variable('esv-a')], {
            ownKeys() {
              throw new Error('canary: the keys of the list');
            },
          }),
      ],
    ])('is an error and never an empty set when the list is %s', (_, make) => {
      expect(() => splitVariablesConfig({ variables: make() })).toThrow(
        FrodoError
      );
    });

    it.each<[string, () => unknown]>([
      ['null', () => null],
      ['a list', () => [variable('esv-x')]],
      ['a number', () => 5],
      ['a text', () => 'esv-x'],
      ['undefined', () => undefined],
      ['a revoked Proxy', () => revoked()],
      [
        'an object whose own members cannot be read',
        () =>
          new Proxy(variable('esv-x'), {
            getOwnPropertyDescriptor() {
              throw new Error('canary: the member of the entry');
            },
          }),
      ],
      [
        'an object whose id is a getter that throws',
        () =>
          Object.defineProperty({}, '_id', {
            enumerable: true,
            get() {
              throw new Error('canary: the id of the entry');
            },
          }),
      ],
      [
        'an object whose id is a member that does not show',
        () => Object.defineProperty({}, '_id', { value: 'esv-hidden' }),
      ],
      ['an object that holds no id', () => ({ description: 'x' })],
      ['an object whose id is a number', () => variable(5)],
      ['an object whose id is a list', () => variable(['esv-a'])],
      ['an object whose id is an object', () => variable({ _id: 'esv-a' })],
      ['an object whose id is empty', () => variable('')],
      ['an object whose id is null', () => variable(null)],
    ])(
      'is one `unreadable` finding, no file and no owned folder for an entry that is %s, and the others are written',
      (_, make) => {
        const result = splitVariablesConfig({
          variables: [variable('esv-a'), make(), variable('esv-b')],
        });

        expect(pathsOf(result.fileSet)).toEqual([
          `${FOLDER}/esv-a.json`,
          `${FOLDER}/esv-b.json`,
        ]);
        expect(result.fileSet.ownedFolders).toEqual([]);
        expect(kindsOf(result.findings)).toEqual([['unreadable', undefined]]);
        expect(JSON.stringify(result)).not.toContain('canary');
        expect(JSON.stringify(result)).not.toContain('esv-hidden');
      }
    );

    it('counts the places of a list that hold no entry in one `unreadable` finding, and does not walk a list that claims a billion of them', () => {
      const sparse: unknown[] = [variable('esv-a')];
      sparse[3] = variable('esv-b');
      const huge: unknown[] = [variable('esv-a')];
      huge.length = 2 ** 32 - 1;

      const some = splitVariablesConfig({ variables: sparse });
      const many = splitVariablesConfig({ variables: huge });

      expect(pathsOf(some.fileSet)).toEqual([
        `${FOLDER}/esv-a.json`,
        `${FOLDER}/esv-b.json`,
      ]);
      expect(some.findings).toEqual([
        {
          kind: 'unreadable',
          message: '2 places of the list hold no entry that can be read',
        },
      ]);
      expect(some.fileSet.ownedFolders).toEqual([]);
      expect(many.findings).toEqual([
        {
          kind: 'unreadable',
          message: `${2 ** 32 - 2} places of the list hold no entry that can be read`,
        },
      ]);
    });

    it('ignores what a changed `Object.prototype` holds: an entry without an id of its own has none, and a description or an expression type is not taken from it', async () => {
      await withPollutedPrototype(
        {
          _id: 'esv-polluted',
          description: 'a polluted description',
          expressionType: 'a polluted type',
          valueBase64: b64('a polluted value'),
        },
        () => {
          const result = splitVariablesConfig({
            variables: [{}, { _id: 'esv-own' }],
          });

          expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/esv-own.json`]);
          expect(kindsOf(result.findings)).toEqual([['unreadable', undefined]]);
          expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
            _id: 'esv-own',
            valueBase64: '${ESV_OWN}',
          });
          expect(JSON.stringify(result)).not.toContain('polluted');
        }
      );
    });

    it('takes `__proto__`, `constructor` and `toString` for names like any other, and changes nothing that every object inherits', () => {
      const before = Object.getOwnPropertyNames(Object.prototype);

      const { fileSet, findings } = splitVariablesConfig({
        variables: ['__proto__', 'constructor', 'toString'].map((id) =>
          variable(id)
        ),
      });

      expect(findings).toEqual([]);
      expect(pathsOf(fileSet)).toEqual([
        `${FOLDER}/__proto__.json`,
        `${FOLDER}/constructor.json`,
        `${FOLDER}/toString.json`,
      ]);
      expect(Object.getOwnPropertyNames(Object.prototype)).toEqual(before);
      expect(({} as Record<string, unknown>).description).toBeUndefined();
    });
  });

  describe('an id that is not one name, or whose placeholder is not one, is a finding', () => {
    it.each([
      ['a slash', 'esv-a/b'],
      ['a path that leaves the folder', '../esv-a'],
      ['a dot dot', '..'],
      ['a dot', '.'],
      ['a backslash', 'esv-a\\b'],
      ['a question mark', 'esv-a?b'],
      ['a percent sign', 'esv-a%2Fb'],
      ['a placeholder opener', 'esv-${ESV_X}'],
      ['a control character', 'esv-a\u0001b'],
      ['a line end', 'esv-a\nb'],
      ['a blank at the end', 'esv-a '],
    ])(
      'refuses an id with %s: no file, no owned folder, and the others are written',
      (_, id) => {
        const result = splitVariablesConfig({
          variables: [variable('esv-ok'), variable(id)],
        });

        expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/esv-ok.json`]);
        expect(result.fileSet.ownedFolders).toEqual([]);
        expect(kindsOf(result.findings)).toEqual([['refused', id]]);
        // the sentence is the engine's, which says what an id is: the id is refused for that, and not for its placeholder
        expect(result.findings[0].message).toMatch(
          /^its id (is not an id of this type: |holds a placeholder opener, )/
        );
        // no message holds the id (the text that says what an id is names `.` and `..` itself)
        for (const finding of result.findings) {
          if (id.length > 2) expect(finding.message).not.toContain(id);
        }
      }
    );

    it.each([
      ['a dot', 'esv.x'],
      [
        'a colon, which would make a name for the decoding of a value',
        'base64:x',
      ],
      ['a blank', 'esv x'],
      ['a semicolon', 'esv;x'],
      ['a closing brace', 'esv-x}'],
      ['a letter that is not ASCII', 'esv-é'],
      ['a character that changes the direction of the text', 'esv-a\u202eb'],
      ['a zero width space', 'esv-a\u200bb'],
    ])(
      'refuses an id with %s, because its placeholder is not made of capital letters, digits and underscores: no file, no owned folder',
      (_, id) => {
        const result = splitVariablesConfig({
          variables: [variable('esv-ok'), variable(id)],
        });

        expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/esv-ok.json`]);
        expect(result.fileSet.ownedFolders).toEqual([]);
        expect(result.findings).toEqual([
          {
            kind: 'refused',
            id,
            message:
              'its placeholder is not made of capital letters, digits and underscores',
          },
        ]);
      }
    );

    it('refuses the id that sorts later of two ids whose placeholder is one, whatever order the tenant answered in: two ids that differ only in case, and two that differ in `-` and `_`', () => {
      const ids = ['esv-a', 'esv-A', 'esv-b-c', 'esv-b_c'];
      const forwards = splitVariablesConfig({
        variables: ids.map((id) => variable(id)),
      });
      const backwards = splitVariablesConfig({
        variables: [...ids].reverse().map((id) => variable(id)),
      });

      expect(pathsOf(forwards.fileSet)).toEqual([
        `${FOLDER}/esv-A.json`,
        `${FOLDER}/esv-b-c.json`,
      ]);
      expect(forwards.findings).toEqual([
        {
          kind: 'collision',
          id: 'esv-a',
          firstId: 'esv-A',
          message: 'its placeholder is the placeholder of another variable',
        },
        {
          kind: 'collision',
          id: 'esv-b_c',
          firstId: 'esv-b-c',
          message: 'its placeholder is the placeholder of another variable',
        },
      ]);
      expect(forwards.fileSet.ownedFolders).toEqual([]);
      expect(backwards).toEqual(forwards);
    });

    it('takes an id that the answer holds twice for one variable that the engine says is held twice, and writes the first', () => {
      const { fileSet, findings } = splitVariablesConfig({
        variables: [
          variable('esv-a', { description: 'the first' }),
          variable('esv-a', { description: 'the second' }),
        ],
      });

      expect(fileSet.files).toHaveLength(1);
      expect(fileSet.files[0].content).toContain('the first');
      expect(findings).toEqual([
        {
          kind: 'collision',
          id: 'esv-a',
          firstId: 'esv-a',
          message: 'another object has the same file name',
        },
      ]);
      expect(fileSet.ownedFolders).toEqual([]);
    });

    it('writes a variable with an id of 300 characters under a shortened file name that ends with a checksum, and keeps the whole id in the file', () => {
      const id = `esv-${'a'.repeat(296)}`;

      const { fileSet, findings } = splitVariablesConfig({
        variables: [variable(id)],
      });

      expect(findings).toEqual([]);
      expect(fileSet.files).toHaveLength(1);
      const [{ path, content }] = fileSet.files;
      expect(path.length).toBeLessThan(`${FOLDER}/${id}.json`.length);
      expect(path).toMatch(/^esvs\/variables\/esv-a+~[0-9a-f]+\.json$/);
      expect(JSON.parse(content)._id).toBe(id);
      expect(JSON.parse(content).valueBase64).toBe(
        `\${${id.toUpperCase().replaceAll('-', '_')}}`
      );
    });
  });

  describe('a description or an expression type that is not a text', () => {
    it.each([
      ['a number', 5],
      ['a boolean', true],
      ['a list', ['x']],
      ['an object', { text: 'x' }],
    ])(
      'refuses a variable whose description is %s: no file for it, no owned folder, and the others are written',
      (_, description) => {
        const result = splitVariablesConfig({
          variables: [variable('esv-a'), variable('esv-b', { description })],
        });

        expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/esv-a.json`]);
        expect(result.fileSet.ownedFolders).toEqual([]);
        expect(result.findings).toEqual([
          {
            kind: 'refused',
            id: 'esv-b',
            message: 'its description is not a text',
          },
        ]);
      }
    );

    it('refuses a variable whose expression type is not a text, and one whose description is a getter', () => {
      const result = splitVariablesConfig({
        variables: [
          variable('esv-a', { expressionType: 7 }),
          Object.defineProperty({ _id: 'esv-b' }, 'description', {
            enumerable: true,
            get() {
              throw new Error('canary: the description');
            },
          }),
          variable('esv-c'),
        ],
      });

      expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/esv-c.json`]);
      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id: 'esv-a',
          message: 'its expression type is not a text',
        },
        {
          kind: 'refused',
          id: 'esv-b',
          message: 'its description is not a text',
        },
      ]);
      expect(JSON.stringify(result)).not.toContain('canary');
    });

    it('writes no file for an id that is refused, also when the answer holds the id again with a text', () => {
      const result = splitVariablesConfig({
        variables: [
          variable('esv-a', { description: 5 }),
          variable('esv-a', { description: 'a text' }),
        ],
      });

      expect(result.fileSet.files).toEqual([]);
      expect(kindsOf(result.findings)).toEqual([['refused', 'esv-a']]);
    });
  });

  it('puts the finding about the places of a list that hold no entry first, also when it is made after the others', () => {
    const sparse: unknown[] = [
      variable('esv-z', { description: 1 }),
      variable('esv-a'),
    ];
    sparse[3] = variable('esv-b', { expressionType: 1 });

    const { findings } = splitVariablesConfig({ variables: sparse });

    expect(findings).toEqual([
      {
        kind: 'unreadable',
        message: '1 place of the list holds no entry that can be read',
      },
      { kind: 'refused', id: 'esv-b', message: expect.any(String) },
      { kind: 'refused', id: 'esv-z', message: expect.any(String) },
    ]);
  });

  it('puts the findings that name no id first and the others in the order of their ids', () => {
    const { findings } = splitVariablesConfig({
      variables: [
        variable('esv-z', { description: 1 }),
        variable('esv-b/c'),
        null,
        variable('esv-a', { expressionType: 1 }),
      ],
    });

    expect(kindsOf(findings)).toEqual([
      ['unreadable', undefined],
      ['refused', 'esv-a'],
      ['refused', 'esv-b/c'],
      ['refused', 'esv-z'],
    ]);
  });
});

describe('mergeVariablesConfig', () => {
  const tenant = (): RoutedTenant => routedTenant({}, { scope: SCOPE });

  /** The file of a variable, as a pull writes it. */
  const file = (id: string, more: Record<string, unknown> = {}): string =>
    fileOf({
      _id: id,
      description: 'a sample description',
      expressionType: 'string',
      valueBase64: `\${${id.toUpperCase().replaceAll('-', '_')}}`,
      ...more,
    });

  it('reads the `.json` files of the folder in the order of their paths, and fills the placeholder of the value from the state', async () => {
    const { state } = tenant();
    state.setEnv('ESV_MATRIX_URL', 'https://matrix.example.com/a b');
    state.setEnv('ESV_ZION_PORT', '8080');
    const { reader, asked } = countingReader({
      [`${FOLDER}/b.json`]: file('esv-zion-port'),
      [`${FOLDER}/a.json`]: file('esv-matrix-url'),
      [`${FOLDER}/notes.txt`]: 'not a variable',
      'other/c.json': file('esv-other'),
      [`${FOLDER}/sub/d.json`]: file('esv-deeper'),
    });

    const reads = await mergeVariablesConfig({ reader, state });

    expect(reads.map(({ id, path }) => [id, path])).toEqual([
      ['esv-matrix-url', `${FOLDER}/a.json`],
      ['esv-zion-port', `${FOLDER}/b.json`],
    ]);
    expect(reads.map(({ object }) => object?.valueBase64)).toEqual([
      'https://matrix.example.com/a b',
      '8080',
    ]);
    // nothing but the folder is listed, and only its `.json` files are read
    expect(asked.listed).toEqual([FOLDER]);
    expect(asked.read).toEqual([`${FOLDER}/a.json`, `${FOLDER}/b.json`]);
  });

  it('gives the id that the file holds and never the name of the file: a file named for another variable holds its own id', async () => {
    const { state } = tenant();
    state.setEnv('ESV_REAL', 'a value');

    const reads = await mergeVariablesConfig({
      reader: readerOf({ [`${FOLDER}/esv-other.json`]: file('esv-real') }),
      state,
    });

    expect(reads).toHaveLength(1);
    expect(reads[0].id).toBe('esv-real');
    expect(reads[0].path).toBe(`${FOLDER}/esv-other.json`);
  });

  it('gives a folder that does not exist no result, and fails when the reader cannot list the folder', async () => {
    const { state } = tenant();

    expect(await mergeVariablesConfig({ reader: readerOf({}), state })).toEqual(
      []
    );
    await expect(
      mergeVariablesConfig({
        reader: {
          async listDirectory() {
            throw new Error('canary: the listing failed');
          },
          async readFile() {
            return undefined;
          },
        },
        state,
      })
    ).rejects.toThrow(FrodoError);
  });

  it('makes one failed file of a placeholder that has no value, and still reads the others', async () => {
    const { state } = tenant();
    state.setEnv('ESV_B', 'b value');

    const reads = await mergeVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: file('esv-a'),
        [`${FOLDER}/b.json`]: file('esv-b'),
      }),
      state,
    });

    expect(reads.map(({ id }) => id)).toEqual([`${FOLDER}/a.json`, 'esv-b']);
    expect(reads[0].error).toBeInstanceOf(FrodoError);
    expect(reads[0].object).toBeUndefined();
    expect(reads[1].error).toBeUndefined();
  });

  it.each([
    ['a slash', 'esv-a/b'],
    ['a dot dot', '..'],
    ['a path that leaves the folder', '../esv-a'],
    ['a placeholder opener that the fill leaves', 'esv-\\${ESV_X}'],
    ['a control character', 'esv-a\u0001b'],
    ['a backslash', 'esv-a\\b'],
    ['a percent sign', '%2e%2e'],
    ['a blank at the start', ' esv-a'],
  ])(
    'refuses a file that holds an id with %s, and the error names the path and never the id',
    async (_, id) => {
      const { state } = tenant();
      state.setEnv('ESV_X', 'x');

      const reads = await mergeVariablesConfig({
        reader: readerOf({
          [`${FOLDER}/a.json`]: JSON.stringify({ _id: id, valueBase64: 'x' }),
        }),
        state,
      });

      expect(reads).toHaveLength(1);
      expect(reads[0].id).toBe(`${FOLDER}/a.json`);
      expect(reads[0].error).toBeInstanceOf(Error);
      expect(reads[0].error?.message).toContain(`${FOLDER}/a.json`);
      // the text that says what an id is names `.` and `..` itself
      if (id.length > 2) expect(everythingOf(reads[0].error)).not.toContain(id);
    }
  );

  it.each([
    ['no id', { valueBase64: 'x' }],
    ['an id that is null', { _id: null, valueBase64: 'x' }],
    ['an id that is a number', { _id: 5, valueBase64: 'x' }],
    ['an id that is a list', { _id: ['esv-a'], valueBase64: 'x' }],
    ['an id that is empty', { _id: '', valueBase64: 'x' }],
    ['a description that is a number', { _id: 'esv-a', description: 5 }],
    ['a description that is null', { _id: 'esv-a', description: null }],
    ['a description that is a list', { _id: 'esv-a', description: ['x'] }],
    [
      'an expression type that is an object',
      { _id: 'esv-a', expressionType: {} },
    ],
    ['a value that is a number', { _id: 'esv-a', valueBase64: 7 }],
    ['a value that is null', { _id: 'esv-a', valueBase64: null }],
    ['a value that is a list', { _id: 'esv-a', valueBase64: ['x'] }],
  ])('refuses a file with %s', async (_, members) => {
    const { state } = tenant();

    const reads = await mergeVariablesConfig({
      reader: readerOf({ [`${FOLDER}/a.json`]: JSON.stringify(members) }),
      state,
    });

    expect(reads).toHaveLength(1);
    expect(reads[0].id).toBe(`${FOLDER}/a.json`);
    expect(reads[0].error).toBeInstanceOf(Error);
    expect(reads[0].object).toBeUndefined();
  });

  it('refuses a file that is not JSON, one that is a list and one that is empty, and reads the next', async () => {
    const { state } = tenant();

    const reads = await mergeVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: '{ not json',
        [`${FOLDER}/b.json`]: '[]',
        [`${FOLDER}/c.json`]: '',
        [`${FOLDER}/d.json`]: JSON.stringify({ _id: 'esv-d' }),
      }),
      state,
    });

    expect(reads.map(({ id }) => id)).toEqual([
      `${FOLDER}/a.json`,
      `${FOLDER}/b.json`,
      `${FOLDER}/c.json`,
      'esv-d',
    ]);
    expect(reads.filter(({ error }) => error)).toHaveLength(3);
  });

  it('accepts a file without a description, without an expression type and without a value', async () => {
    const { state } = tenant();

    const reads = await mergeVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: JSON.stringify({ _id: 'esv-a' }),
      }),
      state,
    });

    expect(reads).toHaveLength(1);
    expect(reads[0].error).toBeUndefined();
    expect(reads[0].id).toBe('esv-a');
  });

  it('refuses the later of two files that hold one id and names the earlier path, and takes ids that differ only in case for two variables', async () => {
    const { state } = tenant();
    state.setEnv('ESV_A', 'x');

    const reads = await mergeVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: file('esv-a'),
        [`${FOLDER}/b.json`]: file('esv-a'),
        [`${FOLDER}/c.json`]: file('esv-A'),
      }),
      state,
    });

    expect(reads.map(({ id }) => id).sort()).toEqual([
      'esv-A',
      'esv-a',
      `${FOLDER}/b.json`,
    ]);
    expect(
      reads.find(({ id }) => id === `${FOLDER}/b.json`)?.error?.message
    ).toContain(`${FOLDER}/a.json`);
  });

  it('takes no id from `Object.prototype`: a file without an id of its own is a file that cannot be used', async () => {
    const { state } = tenant();

    await withPollutedPrototype({ _id: 'esv-polluted' }, async () => {
      const reads = await mergeVariablesConfig({
        reader: readerOf({
          [`${FOLDER}/a.json`]: JSON.stringify({ valueBase64: 'x' }),
        }),
        state,
      });

      expect(reads).toHaveLength(1);
      expect(reads[0].id).toBe(`${FOLDER}/a.json`);
      expect(reads[0].error?.message).toContain('no _id of its own');
      expect(JSON.stringify(reads)).not.toContain('esv-polluted');
    });
  });

  it('fails a file whose id is not one name once a value of the state is in it, and shows nothing of the value', async () => {
    const { state } = tenant();
    state.setEnv('ESV_A', 'canary/part');

    const reads = await mergeVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: '{ "_id": "esv-${ESV_A}", "valueBase64": "x" }',
      }),
      state,
    });

    expect(reads[0].error).toBeInstanceOf(Error);
    expect(everythingOf(reads[0].error)).not.toContain('canary');
  });
});

describe('pullVariablesConfig', () => {
  it('sends the one request of the list and gives the golden file set, with the folder owned and no finding', async () => {
    const tenant = routedTenant({ [LIST]: page(entities()) }, { scope: SCOPE });

    const result = await pullVariablesConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([LIST]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('reads no variable by itself and never decodes a value: the one request is the list, and the files hold no value', async () => {
    const tenant = routedTenant(
      { [LIST]: page(entities()), 'GET *': { data: {} } },
      { scope: SCOPE }
    );

    const result = await pullVariablesConfig({ state: tenant.state });

    expect(
      tenant
        .seen()
        .filter((line) => line.startsWith('GET /environment/variables/'))
    ).toEqual([]);
    for (const entity of entities()) {
      expect(JSON.stringify(result)).not.toContain(
        entity.valueBase64 as string
      );
    }
  });

  it('gives the same file set when it is pulled twice, and a set for no variable that owns the folder', async () => {
    const tenant = routedTenant({ [LIST]: page(entities()) }, { scope: SCOPE });
    const first = await pullVariablesConfig({ state: tenant.state });
    const second = await pullVariablesConfig({ state: tenant.state });
    tenant.route({ [LIST]: page([]) });
    const none = await pullVariablesConfig({ state: tenant.state });

    expect(second).toEqual(first);
    expect(none).toEqual({
      fileSet: { files: [], ownedFolders: [FOLDER] },
      findings: [],
    });
  });

  it.each<[string, Record<string, unknown> | null]>([
    ['an object', {}],
    ['an answer whose result is a text', { result: 'esv-a' }],
    [
      'an answer whose result is an object',
      { result: { 0: variable('esv-a') } },
    ],
    ['an answer whose result is null', { result: null }],
    ['a list', null],
  ])(
    'is an error and never an empty set when the answer is %s',
    async (_, data) => {
      const tenant = routedTenant(
        { [LIST]: { data: data === null ? [variable('esv-a')] : data } },
        { scope: SCOPE }
      );

      await expect(
        pullVariablesConfig({ state: tenant.state })
      ).rejects.toThrow(/holds no list/);
    }
  );

  it('owns no folder and gives one `unreadable` finding first when the tenant says that more results remain, or gives a cookie', async () => {
    for (const more of [
      // one result that remains is enough, with no cookie
      { remainingPagedResults: 1 },
      { remainingPagedResults: 3 },
      { pagedResultsCookie: 'sample-cookie' },
      { pagedResultsCookie: 'sample-cookie', remainingPagedResults: 1 },
    ]) {
      const tenant = routedTenant(
        { [LIST]: page(entities(), more) },
        { scope: SCOPE }
      );

      const result = await pullVariablesConfig({ state: tenant.state });

      expect(tenant.seen()).toEqual([LIST]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(pathsOf(result.fileSet)).toHaveLength(entities().length);
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          message:
            'the tenant says that more variables remain than the answer holds, so the file set would hold some of them only',
        },
      ]);
    }
  });

  it('takes a list that says that nothing remains (0, -1, an empty cookie) for the whole list', async () => {
    for (const more of [
      { remainingPagedResults: 0 },
      { remainingPagedResults: -1, pagedResultsCookie: null },
      { pagedResultsCookie: '' },
    ]) {
      const tenant = routedTenant(
        { [LIST]: page(entities(), more) },
        { scope: SCOPE }
      );

      const result = await pullVariablesConfig({ state: tenant.state });

      expect(result.findings).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
    }
  });

  it('puts the findings of the entries after the one that says that the list is cut', async () => {
    const tenant = routedTenant(
      {
        [LIST]: page([variable('esv-a'), variable('esv-b/c')], {
          remainingPagedResults: 2,
        }),
      },
      { scope: SCOPE }
    );

    const { findings } = await pullVariablesConfig({ state: tenant.state });

    expect(kindsOf(findings)).toEqual([
      ['unreadable', undefined],
      ['refused', 'esv-b/c'],
    ]);
  });

  it.each([
    ['an answer of the server', { status: 500, data: { message: 'canary' } }],
    [
      'an answer that refuses the token',
      { status: 403, data: { message: 'canary' } },
    ],
  ])(
    'fails with an error that holds neither the headers nor the body of the request when the tenant gives %s',
    async (_, answer) => {
      const tenant = routedTenant({ [LIST]: answer }, { scope: SCOPE });

      const failure = await pullVariablesConfig({ state: tenant.state }).catch(
        (error) => error
      );

      expect(failure).toBeInstanceOf(FrodoError);
      expect(failure.message).toBe('Error reading variables');
      expect(reachableTextOf(failure)).not.toContain(TOKEN);
      expect(reachableTextOf(failure)).not.toContain('Bearer ');
    }
  );

  it('sends nothing with a token that has not the scope that reads the ESVs, and fails', async () => {
    const tenant = routedTenant(
      { [LIST]: page(entities()) },
      { scope: 'fr:idc:esv:update' }
    );

    await expect(pullVariablesConfig({ state: tenant.state })).rejects.toThrow(
      FrodoError
    );
    expect(tenant.seen()).toEqual([]);
  });
});

describe('pushVariablesConfig', () => {
  /** The URL of the one variable. */
  const ONE = (id: string) => `/environment/variables/${id}`;

  /** The variable as the tenant has it. */
  const remote = (
    id: string,
    value: string,
    more: Record<string, unknown> = {}
  ) => ({
    _id: id,
    description: 'a sample description',
    expressionType: 'string',
    loaded: true,
    lastChangeDate: '2026-01-02T03:04:05.123456Z',
    lastChangedBy: 'sample-service-account',
    valueBase64: b64(value),
    ...more,
  });

  /** The file of a variable, as a pull writes it. */
  const file = (id: string, more: Record<string, unknown> = {}): string =>
    fileOf({
      _id: id,
      description: 'a sample description',
      expressionType: 'string',
      valueBase64: `\${${id.toUpperCase().replaceAll('-', '_')}}`,
      ...more,
    });

  /** A tenant that holds the variables given (id to value) and writes any variable. */
  const tenantWith = (held: Record<string, string> = {}, scope = SCOPE) =>
    routedTenant(
      {
        'GET /environment/variables/*': ({ path }) => {
          const id = path.slice('/environment/variables/'.length);
          return id in held
            ? { data: remote(id, held[id]) }
            : { status: 404, data: { code: 404 } };
        },
        'PUT /environment/variables/*': ({ path, body }) => ({
          data: {
            _id: path.slice('/environment/variables/'.length),
            ...(body as object),
          },
        }),
        'POST *': { data: {} },
      },
      { scope }
    );

  it('reads each variable and writes it, one after the other in the order of the ids: the value is text, encoded on its way out', async () => {
    const tenant = tenantWith();
    tenant.state.setEnv('ESV_B', 'a plain text with spaces');
    tenant.state.setEnv('ESV_A', 'another value');

    const outcomes = await pushVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/z.json`]: file('esv-a'),
        [`${FOLDER}/y.json`]: file('esv-b', {
          description: 'the b one',
          expressionType: 'int',
        }),
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'esv-a' }, { id: 'esv-b' }]);
    expect(tenant.seen()).toEqual([
      `GET ${ONE('esv-a')}`,
      `PUT ${ONE('esv-a')}`,
      `GET ${ONE('esv-b')}`,
      `PUT ${ONE('esv-b')}`,
    ]);
    expect(
      tenant
        .requests()
        .filter(({ method }) => method === 'PUT')
        .map(({ body }) => body)
    ).toEqual([
      {
        valueBase64: b64('another value'),
        description: 'a sample description',
        expressionType: 'string',
      },
      {
        valueBase64: b64('a plain text with spaces'),
        description: 'the b one',
        expressionType: 'int',
      },
    ]);
  });

  it('pushes the ids in the order of the ids, not of the names of the files: `esv-a` before `esv-a-2`', async () => {
    const tenant = tenantWith();
    for (const name of ['ESV_A', 'ESV_A_2']) tenant.state.setEnv(name, 'v');

    const outcomes = await pushVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/esv-a-2.json`]: file('esv-a-2'),
        [`${FOLDER}/esv-a.json`]: file('esv-a'),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id }) => id)).toEqual(['esv-a', 'esv-a-2']);
    expect(tenant.seen().filter((line) => line.startsWith('PUT'))).toEqual([
      `PUT ${ONE('esv-a')}`,
      `PUT ${ONE('esv-a-2')}`,
    ]);
  });

  it('sends no update for a variable that the tenant holds as the file says, so that a second run changes nothing', async () => {
    const tenant = tenantWith({ 'esv-a': 'same value' });
    tenant.state.setEnv('ESV_A', 'same value');
    const files = { [`${FOLDER}/a.json`]: file('esv-a') };

    const first = await pushVariablesConfig({
      reader: readerOf(files),
      state: tenant.state,
    });

    expect(first).toEqual([{ id: 'esv-a' }]);
    expect(tenant.seen()).toEqual([`GET ${ONE('esv-a')}`]);
  });

  it('creates a variable that the tenant does not hold, and updates one whose value differs; a second push of the first sends no update', async () => {
    const held: Record<string, string> = { 'esv-b': 'old value' };
    const tenant = routedTenant(
      {
        'GET /environment/variables/*': ({ path }) => {
          const id = path.slice('/environment/variables/'.length);
          return id in held
            ? { data: remote(id, held[id]) }
            : { status: 404, data: { code: 404 } };
        },
        'PUT /environment/variables/*': ({ path, body }) => {
          const id = path.slice('/environment/variables/'.length);
          held[id] = Buffer.from(
            (body as { valueBase64: string }).valueBase64,
            'base64'
          ).toString();
          return { data: remote(id, held[id]) };
        },
      },
      { scope: SCOPE }
    );
    tenant.state.setEnv('ESV_A', 'new value');
    tenant.state.setEnv('ESV_B', 'changed value');
    const files = {
      [`${FOLDER}/a.json`]: file('esv-a'),
      [`${FOLDER}/b.json`]: file('esv-b'),
    };

    await pushVariablesConfig({ reader: readerOf(files), state: tenant.state });
    const afterFirst = tenant.seen().length;
    const second = await pushVariablesConfig({
      reader: readerOf(files),
      state: tenant.state,
    });

    expect(held).toEqual({ 'esv-a': 'new value', 'esv-b': 'changed value' });
    expect(second).toEqual([{ id: 'esv-a' }, { id: 'esv-b' }]);
    expect(tenant.seen().slice(afterFirst)).toEqual([
      `GET ${ONE('esv-a')}`,
      `GET ${ONE('esv-b')}`,
    ]);
  });

  it('sends the update without a read when the state forces it', async () => {
    const tenant = tenantWith({ 'esv-a': 'same value' });
    tenant.state.setEnv('ESV_A', 'same value');
    tenant.state.setForceUpdate(true);

    const outcomes = await pushVariablesConfig({
      reader: readerOf({ [`${FOLDER}/a.json`]: file('esv-a') }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'esv-a' }]);
    expect(tenant.seen()).toEqual([`PUT ${ONE('esv-a')}`]);
  });

  it('writes the description only for a file without a value, and nothing for a file that has neither', async () => {
    const tenant = tenantWith({ 'esv-a': 'kept value' });

    const outcomes = await pushVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: JSON.stringify({
          _id: 'esv-a',
          description: 'a new description',
        }),
        [`${FOLDER}/b.json`]: JSON.stringify({ _id: 'esv-b' }),
        [`${FOLDER}/c.json`]: JSON.stringify({
          _id: 'esv-c',
          description: '',
          valueBase64: '',
        }),
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([
      { id: 'esv-a' },
      { id: 'esv-b' },
      { id: 'esv-c' },
    ]);
    // the description is set through the action of its own, and nothing at all is sent for a variable that has nothing to say
    expect(tenant.seen()).toEqual([
      `GET ${ONE('esv-a')}`,
      `POST ${ONE('esv-a')}?_action=setDescription`,
      `GET ${ONE('esv-a')}`,
    ]);
    expect(
      tenant.requests().find(({ method }) => method === 'POST')?.body
    ).toEqual({
      description: 'a new description',
    });
  });

  it('writes the other variables when one fails, with the error in its own outcome and no request, token or value in it', async () => {
    const tenant = routedTenant(
      {
        'GET /environment/variables/*': { status: 404, data: {} },
        'PUT /environment/variables/esv-a': {
          status: 400,
          data: { message: 'canary: the tenant refused it' },
        },
        'PUT /environment/variables/*': ({ body }) => ({ data: body }),
      },
      { scope: SCOPE }
    );
    tenant.state.setEnv('ESV_A', 'sample-secret-value-a');
    tenant.state.setEnv('ESV_B', 'b value');

    const outcomes = await pushVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: file('esv-a'),
        [`${FOLDER}/b.json`]: file('esv-b'),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['esv-a', true],
      ['esv-b', false],
    ]);
    const text = reachableTextOf(outcomes);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('Bearer ');
    expect(text).not.toContain('sample-secret-value-a');
    expect(text).not.toContain(b64('sample-secret-value-a'));
    // the answer of the tenant stays
    expect(text).toContain('canary: the tenant refused it');
    expect(
      tenant.seen().filter((line) => line === `PUT ${ONE('esv-b')}`)
    ).toHaveLength(1);
  });

  it('fails a file that cannot be used on its own: its outcome has the path, nothing is sent for it, and the others are written', async () => {
    const tenant = tenantWith();
    tenant.state.setEnv('ESV_OK', 'a value');

    const outcomes = await pushVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/a-no-value.json`]: file('esv-no-value'),
        [`${FOLDER}/b-not-json.json`]: '{ nope',
        [`${FOLDER}/c-ok.json`]: file('esv-ok'),
        [`${FOLDER}/d-slash.json`]: JSON.stringify({
          _id: 'esv-a/b',
          valueBase64: 'x',
        }),
        [`${FOLDER}/e-dots.json`]: JSON.stringify({
          _id: '..',
          valueBase64: 'x',
        }),
        [`${FOLDER}/f-opener.json`]: JSON.stringify({
          _id: 'esv-${X}',
          valueBase64: 'x',
        }),
        [`${FOLDER}/g-type.json`]: JSON.stringify({
          _id: 'esv-g',
          expressionType: 3,
        }),
      }),
      state: tenant.state,
    });

    // the outcomes are in the order of their ids, and a file that cannot be used has its path for an id
    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['esv-ok', false],
      [`${FOLDER}/a-no-value.json`, true],
      [`${FOLDER}/b-not-json.json`, true],
      [`${FOLDER}/d-slash.json`, true],
      [`${FOLDER}/e-dots.json`, true],
      [`${FOLDER}/f-opener.json`, true],
      [`${FOLDER}/g-type.json`, true],
    ]);
    // a read, then a write, for the one variable that can be used
    expect(tenant.seen()).toEqual([
      `GET ${ONE('esv-ok')}`,
      `PUT ${ONE('esv-ok')}`,
    ]);
    // each file fails with what is wrong with that file, which is the error that the merge made: the push does not go on with it
    const whyOf = (path: string) =>
      everythingOf(outcomes.find(({ id }) => id === path)?.error);
    expect(whyOf(`${FOLDER}/d-slash.json`)).toContain(
      `The file ${FOLDER}/d-slash.json does not hold an id of this type`
    );
    expect(whyOf(`${FOLDER}/e-dots.json`)).toContain(
      `The file ${FOLDER}/e-dots.json does not hold an id of this type`
    );
    expect(whyOf(`${FOLDER}/g-type.json`)).toContain(
      `The file ${FOLDER}/g-type.json holds a expression type that is not a text`
    );
    expect(whyOf(`${FOLDER}/b-not-json.json`)).toContain(
      `${FOLDER}/b-not-json.json`
    );
  });

  it('sends nothing for an id that is not one name: no read, no write, not even a request that leaves the folder of the variables', async () => {
    const tenant = tenantWith();

    const outcomes = await pushVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: JSON.stringify({
          _id: 'esv-a/../esv-b',
          valueBase64: 'x',
        }),
        [`${FOLDER}/b.json`]: JSON.stringify({
          _id: '../secrets/esv-b',
          valueBase64: 'x',
        }),
        [`${FOLDER}/c.json`]: JSON.stringify({
          _id: 'esv-a?_action=delete',
          valueBase64: 'x',
        }),
        [`${FOLDER}/d.json`]: JSON.stringify({
          _id: 'esv-a%2f..%2fesv-b',
          valueBase64: 'x',
        }),
      }),
      state: tenant.state,
    });

    expect(outcomes.every(({ error }) => error !== undefined)).toBe(true);
    expect(tenant.seen()).toEqual([]);
  });

  it('never says the id that a file holds in an error: it can be the value of a placeholder', async () => {
    const tenant = tenantWith();
    tenant.state.setEnv('ESV_PART', 'canary-part-value');

    const outcomes = await pushVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: JSON.stringify({
          _id: 'esv-a/${ESV_PART}',
          valueBase64: 'x',
        }),
      }),
      state: tenant.state,
    });

    expect(outcomes[0].error).toBeInstanceOf(Error);
    expect(reachableTextOf(outcomes)).not.toContain('canary-part-value');
  });

  it('gives a file that holds an id that only `Object.prototype` holds an outcome with an error and writes nothing', async () => {
    const tenant = tenantWith();

    await withPollutedPrototype(
      { _id: 'esv-polluted', error: new Error('canary: a polluted error') },
      async () => {
        const outcomes = await pushVariablesConfig({
          reader: readerOf({
            [`${FOLDER}/a.json`]: JSON.stringify({ valueBase64: 'x' }),
          }),
          state: tenant.state,
        });

        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].id).toBe(`${FOLDER}/a.json`);
        expect(outcomes[0].error).toBeInstanceOf(Error);
        expect(tenant.seen()).toEqual([]);
      }
    );
  });

  it('is not changed by a member that `Object.prototype` holds: a good file is pushed, whatever the prototype says about its read', async () => {
    const tenant = tenantWith();
    tenant.state.setEnv('ESV_A', 'a value');

    await withPollutedPrototype(
      {
        error: new Error('canary: a polluted error'),
        skipped: 'canary: a polluted skip',
        object: { _id: 'esv-polluted' },
      },
      async () => {
        const outcomes = await pushVariablesConfig({
          reader: readerOf({ [`${FOLDER}/a.json`]: file('esv-a') }),
          state: tenant.state,
        });

        expect(outcomes).toEqual([{ id: 'esv-a' }]);
        expect(tenant.seen()).toEqual([
          `GET ${ONE('esv-a')}`,
          `PUT ${ONE('esv-a')}`,
        ]);
      }
    );
  });

  it('refuses a variable whose description names an ESV that the tenant does not hold, sends no request for it, and writes the others', async () => {
    const tenant = routedTenant(
      {
        ...esvListRoutes(['esv-held']),
        'GET /environment/variables/*': { status: 404, data: {} },
        'PUT /environment/variables/*': ({ body }) => ({ data: body }),
      },
      { scope: `${SCOPE}` }
    );
    tenant.state.setEnv('ESV_A', 'a value');
    tenant.state.setEnv('ESV_B', 'b value');

    const outcomes = await pushVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: file('esv-a', {
          description: 'uses &{esv.missing}',
        }),
        [`${FOLDER}/b.json`]: file('esv-b', {
          description: 'uses &{esv.held}',
        }),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['esv-a', true],
      ['esv-b', false],
    ]);
    expect(
      tenant.seen().filter((line) => line.includes('/environment/variables/'))
    ).toEqual([`GET ${ONE('esv-b')}`, `PUT ${ONE('esv-b')}`]);
  });

  it('takes the variables that the push writes for present ESVs: one variable may name another that the tenant does not hold yet, and a name that is neither is still refused', async () => {
    const tenant = routedTenant(
      {
        ...esvListRoutes(['esv-held']),
        'GET /environment/variables/*': { status: 404, data: {} },
        'PUT /environment/variables/*': ({ body }) => ({ data: body }),
      },
      { scope: SCOPE }
    );
    for (const name of ['ESV_A', 'ESV_B', 'ESV_C']) {
      tenant.state.setEnv(name, 'a value');
    }

    // `esv-a` is written before `esv-b`, which its description names; `esv-c` names an ESV that no file and no tenant holds
    const outcomes = await pushVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: file('esv-a', {
          description: 'uses &{esv.b} and &{esv.held}',
        }),
        [`${FOLDER}/b.json`]: file('esv-b', { description: 'uses &{esv.a}' }),
        [`${FOLDER}/c.json`]: file('esv-c', {
          description: 'uses &{esv.nowhere}',
        }),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['esv-a', false],
      ['esv-b', false],
      ['esv-c', true],
    ]);
    expect(tenant.seen().filter((line) => line.startsWith('PUT'))).toEqual([
      `PUT ${ONE('esv-a')}`,
      `PUT ${ONE('esv-b')}`,
    ]);
  });

  it('takes them for present for that push only: a later push that names one of them, which the tenant does not hold, is refused', async () => {
    const tenant = routedTenant(
      {
        ...esvListRoutes([]),
        'GET /environment/variables/*': { status: 404, data: {} },
        'PUT /environment/variables/*': ({ body }) => ({ data: body }),
      },
      { scope: SCOPE }
    );
    tenant.state.setEnv('ESV_A', 'a value');
    tenant.state.setEnv('ESV_B', 'b value');

    const first = await pushVariablesConfig({
      reader: readerOf({ [`${FOLDER}/b.json`]: file('esv-b') }),
      state: tenant.state,
    });
    const second = await pushVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: file('esv-a', { description: 'uses &{esv.b}' }),
      }),
      state: tenant.state,
    });

    expect(first).toEqual([{ id: 'esv-b' }]);
    expect(second.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['esv-a', true],
    ]);
    expect(tenant.seen()).not.toContain(`PUT ${ONE('esv-a')}`);
  });

  it('sends an id with a `;` after a name, as the command line sends it today and the engine takes it for a path: a pull writes no such file (its placeholder is not made of capital letters, digits and underscores), a file that holds one is pushed', async () => {
    const tenant = tenantWith();

    const outcomes = await pushVariablesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: JSON.stringify({
          _id: 'esv-a;b',
          valueBase64: 'a value',
        }),
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'esv-a;b' }]);
    expect(tenant.seen()).toEqual([
      `GET ${ONE('esv-a;b')}`,
      `PUT ${ONE('esv-a;b')}`,
    ]);
    expect(
      splitVariablesConfig({ variables: [variable('esv-a;b')] }).findings
    ).toHaveLength(1);
  });

  it('sends nothing with a token that has not the scope that writes the ESVs, and the outcomes say so', async () => {
    const tenant = tenantWith({}, 'fr:idc:esv:read');
    tenant.state.setEnv('ESV_A', 'a value');

    const outcomes = await pushVariablesConfig({
      reader: readerOf({ [`${FOLDER}/a.json`]: file('esv-a') }),
      state: tenant.state,
    });

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].error).toBeInstanceOf(Error);
    expect(tenant.seen().filter((line) => line.startsWith('PUT'))).toEqual([]);
  });

  it('has no outcome for a folder that does not exist and sends nothing; and fails when the reader cannot list the folder, without the request of the reader', async () => {
    const tenant = tenantWith();

    expect(
      await pushVariablesConfig({ reader: readerOf({}), state: tenant.state })
    ).toEqual([]);
    expect(tenant.seen()).toEqual([]);
    const failure = await pushVariablesConfig({
      reader: {
        async listDirectory() {
          const error = new Error('canary: the store is down');
          Object.assign(error, {
            request: { headers: { Authorization: `Bearer ${TOKEN}` } },
          });
          throw error;
        },
        async readFile() {
          return undefined;
        },
      },
      state: tenant.state,
    }).catch((error) => error);
    expect(failure).toBeInstanceOf(FrodoError);
    expect(reachableTextOf(failure)).not.toContain(TOKEN);
  });

  it('pushes what a pull wrote: the round trip of the golden files gives the variables that the tenant had', async () => {
    const values = Object.fromEntries(
      entities().map((entity) => [
        entity._id as string,
        Buffer.from(entity.valueBase64 as string, 'base64').toString(),
      ])
    );
    const written: Record<string, unknown> = {};
    const tenant = routedTenant(
      {
        'GET /environment/variables/*': { status: 404, data: {} },
        'PUT /environment/variables/*': ({ path, body }) => {
          written[path.slice('/environment/variables/'.length)] = body;
          return { data: body };
        },
      },
      { scope: SCOPE }
    );
    for (const [id, value] of Object.entries(values)) {
      tenant.state.setEnv(id.toUpperCase().replaceAll('-', '_'), value);
    }

    const outcomes = await pushVariablesConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(outcomes.every(({ error }) => error === undefined)).toBe(true);
    expect(Object.keys(written).sort()).toEqual(Object.keys(values).sort());
    for (const entity of entities()) {
      expect(written[entity._id as string]).toEqual({
        valueBase64: entity.valueBase64,
        description: entity.description,
        expressionType: entity.expressionType,
      });
    }
  });

  describe('a placeholder can stand anywhere in a file', () => {
    const CANARY = 'canary-filled-value';

    /** Push the files with the values in the state; say what was sent. */
    const push = async (
      files: Record<string, string>,
      values: Record<string, string>
    ) => {
      const tenant = tenantWith();
      for (const [name, value] of Object.entries(values)) {
        tenant.state.setEnv(name, value);
      }
      const outcomes = await pushVariablesConfig({
        reader: readerOf(files),
        state: tenant.state,
      });
      const bodies = tenant
        .requests()
        .filter(({ method }) => method === 'PUT')
        .map(({ body }) => body);
      return { outcomes, bodies, seen: tenant.seen() };
    };
    const messageOf = (outcomes: { error?: Error }[]): string =>
      outcomes
        .filter(({ error }) => error)
        .map(({ error }) => everythingOf(error))
        .join('\n');

    it('fills a value that stands without quotes for a whole member', async () => {
      const { outcomes, bodies } = await push(
        {
          [`${FOLDER}/a.json`]:
            '{ "_id": "esv-a", "description": ${DESC}, "valueBase64": ${VALUE} }',
        },
        { DESC: '"a description"', VALUE: '"hello world"' }
      );

      expect(outcomes).toEqual([{ id: 'esv-a' }]);
      expect(bodies).toEqual([
        {
          valueBase64: b64('hello world'),
          description: 'a description',
          expressionType: 'string',
        },
      ]);
    });

    it('fills the `_id`, inside a string or for the whole value, and writes the variable of the filled id', async () => {
      const { outcomes, seen } = await push(
        {
          [`${FOLDER}/a.json`]: JSON.stringify({
            _id: 'esv-${ENV}-url',
            valueBase64: 'one',
          }),
          [`${FOLDER}/b.json`]: '{ "_id": ${ID}, "valueBase64": "two" }',
        },
        { ENV: 'dev', ID: '"esv-b"' }
      );

      expect(outcomes).toEqual([{ id: 'esv-b' }, { id: 'esv-dev-url' }]);
      expect(seen).toEqual([
        `GET ${ONE('esv-b')}`,
        `PUT ${ONE('esv-b')}`,
        `GET ${ONE('esv-dev-url')}`,
        `PUT ${ONE('esv-dev-url')}`,
      ]);
    });

    it('puts a value inside a string as the content of that string and fills it once, in a file whose `_id` is a placeholder too', async () => {
      const value = 'say "${ENV}" \\ twice\nand ${NOT_SET}';

      const { outcomes, bodies } = await push(
        {
          [`${FOLDER}/a.json`]: JSON.stringify({
            _id: 'esv-${ENV}',
            description: '${TEXT}',
            valueBase64: '${TEXT}',
          }),
        },
        { ENV: 'dev', TEXT: value }
      );

      expect(outcomes).toEqual([{ id: 'esv-dev' }]);
      expect(bodies).toEqual([
        {
          valueBase64: b64(value),
          description: value,
          expressionType: 'string',
        },
      ]);
    });

    it.each([
      ['a slash', `${CANARY}/b`, 'does not hold an id of this type'],
      ['a question mark', `${CANARY}?x`, 'does not hold an id of this type'],
      ['a placeholder', `${CANARY}\${ENV}`, 'placeholder opener'],
      [
        'a control character',
        `${CANARY}\u0001`,
        'does not hold an id of this type',
      ],
    ])(
      'sends nothing for an `_id` that a value fills with %s, and shows nothing of the value',
      async (_, value, sentence) => {
        const { outcomes, seen } = await push(
          {
            [`${FOLDER}/a.json`]: JSON.stringify({
              _id: 'esv-${PART}',
              valueBase64: 'x',
            }),
          },
          { PART: value }
        );

        expect(seen).toEqual([]);
        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].id).toBe(`${FOLDER}/a.json`);
        expect(messageOf(outcomes)).toContain(sentence);
        expect(reachableTextOf(outcomes)).not.toContain(CANARY);
      }
    );

    const NOT_ONE = 'whose value is not one JSON value';
    const NO_PLACE = 'does not stand where a value stands';
    const IN_A_NAME = 'holds a placeholder in the name of a member';
    const TWICE = 'writes a member name twice in one object';
    // a file that writes `"_id": "esv-a"` itself (or a form of it) never writes another variable, and a value never adds,
    // replaces or names a member, whatever it holds: each row is one file and its values
    it.each([
      [
        'members after the _id',
        '{ "_id": "esv-a", ${REST} }',
        { REST: '"_id": "esv-evil", "valueBase64": "x"' },
        NOT_ONE,
      ],
      [
        'text after the last value',
        '{ "_id": "esv-a", "valueBase64": "x" ${REST} }',
        { REST: ', "_id": "esv-evil"' },
        NOT_ONE,
      ],
      [
        'a member name without quotes',
        '{ "_id": "esv-a", ${REST}: "esv-evil", "valueBase64": "x" }',
        { REST: '"_id"' },
        NO_PLACE,
      ],
      [
        'a second _id that a placeholder writes',
        '{ "_id": "esv-a", "_id": ${REST}, "valueBase64": "x" }',
        { REST: '"esv-evil"' },
        TWICE,
      ],
      [
        'a second _id written with an escape',
        '{ "_id": "esv-a", "\\u005fid": ${REST}, "valueBase64": "x" }',
        { REST: '"esv-evil"' },
        TWICE,
      ],
      [
        'a member name that a placeholder makes',
        '{ "_id": "esv-a", "${K}": "esv-evil", "valueBase64": "x" }',
        { K: '_id' },
        IN_A_NAME,
      ],
      [
        'a member name that a placeholder makes a part of',
        '{ "_id": "esv-a", "_${K}": "esv-evil", "valueBase64": "x" }',
        { K: 'id' },
        IN_A_NAME,
      ],
      [
        'a member name with an escape before the placeholder',
        '{ "_id": "esv-a", "\\u005f${K}": "esv-evil", "valueBase64": "x" }',
        { K: 'id' },
        IN_A_NAME,
      ],
      [
        'a member name from a placeholder, with a value without quotes',
        '{ "_id": "esv-a", "${K}": ${V}, "valueBase64": "x" }',
        { K: '_id', V: '"esv-evil"' },
        IN_A_NAME,
      ],
      [
        'a member name from a placeholder after a form of the _id',
        '{ "_id": "esv-${ENV}", "${K}": "esv-evil" }',
        { ENV: 'dev', K: '_id' },
        IN_A_NAME,
      ],
      [
        'a member name that would replace a value the file writes',
        '{ "_id": "esv-a", "valueBase64": "literal", "${K}": "esv-evil" }',
        { K: 'valueBase64' },
        IN_A_NAME,
      ],
      [
        'a member name from a Base64 placeholder',
        '{ "_id": "esv-a", "${BASE64:K}": "esv-evil" }',
        { K: b64('_id') },
        IN_A_NAME,
      ],
      [
        'a member name that would take the written _id away',
        '{ "_i${A}": "x", "_${B}": "esv-evil", "_id": "esv-a" }',
        { A: 'dx', B: 'id' },
        IN_A_NAME,
      ],
      [
        'a member name from a placeholder below the first depth',
        '{ "_id": "esv-a", "extra": { "${K}": 1 } }',
        { K: 'esv-evil' },
        IN_A_NAME,
      ],
      [
        'a name written twice below the first depth',
        '{ "_id": "esv-a", "extra": [{ "a": 1, "a": 2 }], "valueBase64": "x" }',
        {},
        TWICE,
      ],
      [
        'a member other than _id written twice',
        '{ "_id": "esv-a", "valueBase64": "literal", "valueBase64": "esv-evil" }',
        {},
        TWICE,
      ],
      [
        'a whole value that holds a name twice',
        '{ "_id": "esv-a", "extra": ${V} }',
        { V: '{ "a": "esv-evil", "a": 2 }' },
        TWICE,
      ],
      [
        'a text that is one placeholder, whose value writes _id twice',
        '${DOC}',
        { DOC: '{ "_id": "esv-a", "_id": "esv-evil", "valueBase64": "x" }' },
        TWICE,
      ],
      [
        'a whole value that adds a member',
        '{ "_id": "esv-a", "valueBase64": ${REST} }',
        { REST: '"x", "_id": "esv-evil"' },
        NOT_ONE,
      ],
      [
        'a whole value in Base64 that adds a member',
        '{ "_id": "esv-a", "valueBase64": ${BASE64:REST} }',
        { REST: b64('"x", "_id": "esv-evil"') },
        NOT_ONE,
      ],
      [
        'two placeholders side by side',
        '{ "_id": "esv-a", "valueBase64": ${A}${B} }',
        { A: '1', B: '2' },
        NO_PLACE,
      ],
      [
        'a placeholder behind a sign',
        '{ "_id": "esv-a", "count": -${A}, "valueBase64": "x" }',
        { A: '1' },
        NO_PLACE,
      ],
      [
        'a placeholder for a member name that adds no _id',
        '{ "_id": "esv-a", ${NAME}: "x" }',
        { NAME: '"valueBase64"' },
        NO_PLACE,
      ],
      [
        'members for a form of the _id',
        '{ "_id": "esv-${ENV}-url", "valueBase64": ${V} }',
        { ENV: 'dev', V: '"x", "_id": "esv-evil"' },
        NOT_ONE,
      ],
      [
        'a later value that replaces an earlier one',
        '{ "_id": "esv-a", "valueBase64": "literal", "description": ${D} }',
        { D: '"x", "valueBase64": "evil"' },
        NOT_ONE,
      ],
      [
        '_id written again after an empty object',
        '{ "_id": "esv-a", "o": {}, "_id": ${ID}, "valueBase64": "x" }',
        { ID: '"esv-evil"' },
        TWICE,
      ],
      [
        '_id written again after an object with members',
        '{ "_id": "esv-a", "o": { "y": 1 }, "_id": ${ID}, "valueBase64": "x" }',
        { ID: '"esv-evil"' },
        TWICE,
      ],
    ])(
      'sends nothing for a file with %s',
      async (_, text, values, sentence) => {
        const { outcomes, seen } = await push(
          { [`${FOLDER}/a.json`]: text },
          values as unknown as Record<string, string>
        );

        expect(seen).toEqual([]);
        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].id).toBe(`${FOLDER}/a.json`);
        expect(messageOf(outcomes)).toContain(sentence);
        expect(reachableTextOf(outcomes)).not.toContain('esv-evil');
      }
    );

    it('takes a name once in each object: the same name in another object, or in a text, is not a second one', async () => {
      const { outcomes } = await push(
        {
          [`${FOLDER}/a.json`]:
            '{ "_id": "esv-a", "extra": [{ "_id": "inner", "text": "\\"_id\\": {" }, { "_id": "inner" }], "valueBase64": "x" }',
          [`${FOLDER}/b.json`]:
            '{ "_id": "esv-b", "o": { "x": 1, "valueBase64": 1 }, "x": 2, "valueBase64": "x" }',
        },
        {}
      );

      expect(outcomes).toEqual([{ id: 'esv-a' }, { id: 'esv-b' }]);
    });

    it('takes an object or a number for a whole value, which the checks of the members then judge', async () => {
      const { outcomes, seen } = await push(
        {
          [`${FOLDER}/a.json`]:
            '{ "_id": "esv-a", "valueBase64": "x", "extra": ${OBJECT} }',
        },
        { OBJECT: ' {"_id": "esv-evil", "_id2": [1, 2]} ' }
      );

      expect(outcomes).toEqual([{ id: 'esv-a' }]);
      expect(seen).toEqual([`GET ${ONE('esv-a')}`, `PUT ${ONE('esv-a')}`]);
    });

    it('fails the file whose `_id` names a placeholder without a value and writes the others', async () => {
      const { outcomes, seen } = await push(
        {
          [`${FOLDER}/a.json`]: JSON.stringify({
            _id: 'esv-${MISSING}',
            valueBase64: 'x',
          }),
          [`${FOLDER}/b.json`]: JSON.stringify({
            _id: 'esv-b',
            valueBase64: 'x',
          }),
        },
        {}
      );

      expect(outcomes.map(({ id }) => id)).toEqual([
        'esv-b',
        `${FOLDER}/a.json`,
      ]);
      expect(messageOf(outcomes)).toContain(
        'No value found for placeholder "MISSING"'
      );
      expect(seen).toEqual([`GET ${ONE('esv-b')}`, `PUT ${ONE('esv-b')}`]);
    });

    it('fails the later of two files that fill to one id', async () => {
      const { outcomes, seen } = await push(
        {
          [`${FOLDER}/a.json`]: JSON.stringify({
            _id: 'esv-a',
            valueBase64: 'one',
          }),
          [`${FOLDER}/b.json`]: JSON.stringify({
            _id: 'esv-${PART}',
            valueBase64: 'two',
          }),
        },
        { PART: 'a' }
      );

      expect(outcomes.map(({ id }) => id)).toEqual([
        'esv-a',
        `${FOLDER}/b.json`,
      ]);
      expect(messageOf(outcomes)).toContain(
        `holds the same _id as the file ${FOLDER}/a.json`
      );
      expect(seen).toEqual([`GET ${ONE('esv-a')}`, `PUT ${ONE('esv-a')}`]);
    });

    it.each([
      [
        'not JSON',
        `${CANARY} is not JSON`,
        'whose value is not one JSON value',
      ],
      ['a number', '7', 'holds a valueBase64 that is not a text'],
    ])(
      'fails a file whose value without quotes is %s, and shows nothing of it',
      async (_, value, sentence) => {
        const { outcomes, seen } = await push(
          {
            [`${FOLDER}/a.json`]: '{ "_id": "esv-a", "valueBase64": ${VALUE} }',
          },
          { VALUE: value }
        );

        expect(seen).toEqual([]);
        expect(messageOf(outcomes)).toContain(sentence);
        expect(reachableTextOf(outcomes)).not.toContain(CANARY);
      }
    );
  });

  describe('the ending `.json` of a name in any letter case', () => {
    /** A reader that lists exactly these names, which a file system that ignores case could not hold together. */
    const listing = (files: Record<string, string>): FileSetReader => ({
      async listDirectory(path) {
        return path === FOLDER
          ? Object.keys(files).map((name) => ({ name, isDirectory: false }))
          : undefined;
      },
      async readFile(path) {
        return files[path.slice(FOLDER.length + 1)];
      },
    });
    const plain = (id: string): string =>
      JSON.stringify({ _id: id, valueBase64: 'x' });

    it('reads every such file, and no file with another ending', async () => {
      const tenant = tenantWith();

      const outcomes = await pushVariablesConfig({
        reader: listing({
          'a.JSON': plain('esv-a'),
          'b.Json': plain('esv-b'),
          'c.json': plain('esv-c'),
          'd.jsonx': plain('esv-d'),
          'e.txt': plain('esv-e'),
        }),
        state: tenant.state,
      });

      expect(outcomes).toEqual([
        { id: 'esv-a' },
        { id: 'esv-b' },
        { id: 'esv-c' },
      ]);
    });

    it('takes exactly two spellings for two errors, with no selection, and each names the other', async () => {
      const tenant = tenantWith();

      const outcomes = await pushVariablesConfig({
        reader: listing({
          'a.json': plain('esv-a'),
          'a.JSON': plain('esv-b'),
        }),
        state: tenant.state,
      });

      expect(outcomes.map(({ id }) => id)).toEqual([
        `${FOLDER}/a.JSON`,
        `${FOLDER}/a.json`,
      ]);
      expect(everythingOf(outcomes[0].error)).toContain(
        `The file ${FOLDER}/a.JSON differs only in the letter case of its ending from ${FOLDER}/a.json,`
      );
      expect(everythingOf(outcomes[1].error)).toContain(
        `The file ${FOLDER}/a.json differs only in the letter case of its ending from ${FOLDER}/a.JSON,`
      );
      expect(tenant.seen()).toEqual([]);
    });

    it('takes two names that differ in the case of the ending only for errors, reads neither, and writes the others', async () => {
      const tenant = tenantWith();

      const outcomes = await pushVariablesConfig({
        reader: listing({
          'a.json': plain('esv-a'),
          'a.JSON': plain('esv-b'),
          'a.Json': plain('esv-c'),
          'A.json': plain('esv-other-name'),
          'd.json': plain('esv-d'),
        }),
        state: tenant.state,
      });

      expect(outcomes.map(({ id }) => id)).toEqual([
        'esv-d',
        'esv-other-name',
        `${FOLDER}/a.JSON`,
        `${FOLDER}/a.Json`,
        `${FOLDER}/a.json`,
      ]);
      expect(everythingOf(outcomes[2].error)).toContain(
        `The file ${FOLDER}/a.JSON differs only in the letter case of its ending from ${FOLDER}/a.Json and ${FOLDER}/a.json, so none of them is read.`
      );
      expect(tenant.seen()).toEqual([
        `GET ${ONE('esv-d')}`,
        `PUT ${ONE('esv-d')}`,
        `GET ${ONE('esv-other-name')}`,
        `PUT ${ONE('esv-other-name')}`,
      ]);
    });

    it('leaves such a pair alone when the selected variable is in another file', async () => {
      const tenant = tenantWith();

      const outcomes = await pushVariablesConfig({
        reader: listing({
          'a.json': plain('esv-a'),
          'a.JSON': plain('esv-b'),
          'd.json': plain('esv-d'),
        }),
        select: { id: 'esv-d' },
        state: tenant.state,
      });

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(tenant.seen()).toEqual([
        `GET ${ONE('esv-d')}`,
        `PUT ${ONE('esv-d')}`,
      ]);
    });
  });
});

describe.each(['state', 'environment'] as const)(
  'a file that is not JSON once its placeholders are filled, with the values in the %s',
  (mode) => {
    // V8 puts a window of the text that failed into the message of its parse error, the whole text when it is short, and the text
    // is the one after the fill: a value of the state or of the process would be in the error of the file, its causes and its stack
    let restore: () => void = () => undefined;
    afterEach(() => restore());
    const path = (name: string): string => `${FOLDER}/${name}.json`;
    const members = '"_id":"esv-a",';
    const good = fileOf({ _id: 'esv-fr', valueBase64: 'a plain value' });
    const parserErrors = (error: unknown): unknown[] =>
      chainOf(error).filter((e) => e instanceof SyntaxError);
    const tenant = (): RoutedTenant =>
      routedTenant(
        {
          'GET /environment/variables/*': { status: 404, data: {} },
          'PUT /environment/variables/*': ({ body }) => ({ data: body }),
        },
        { scope: SCOPE }
      );

    it.each(textsThatFailAfterTheFill(members))(
      'fails only the file that is $name, names it, and shows no part of the value in the merge',
      async ({ text }) => {
        const { state } = tenant();
        restore = holdFillValues(state, mode);

        const reads = await mergeVariablesConfig({
          reader: readerOf({ [path('x')]: text, [path('y')]: good }),
          state,
        });

        expect(reads.map(({ id }) => id)).toEqual([path('x'), 'esv-fr']);
        expect(reads[0].error).toBeInstanceOf(FrodoError);
        // a value that is not one JSON value stops the file before its text is parsed
        expect(reads[0].error?.message).toBe(
          `The file ${path('x')} holds a placeholder without quotes whose value is not one JSON value.`
        );
        expect(everythingOf(reads[0].error)).not.toContain(FILL_SECRET_START);
        expect(parserErrors(reads[0].error)).toEqual([]);
        expect(reads[1].error).toBeUndefined();
      }
    );

    it.each(textsThatFailAfterTheFill(members))(
      'sends nothing for the file that is $name, and shows no part of the value in the outcome',
      async ({ text }) => {
        const running = tenant();
        restore = holdFillValues(running.state, mode);

        const outcomes = await pushVariablesConfig({
          reader: readerOf({ [path('x')]: text, [path('y')]: good }),
          state: running.state,
        });

        expect(outcomes.map(({ id }) => id)).toEqual(
          [path('x'), 'esv-fr'].sort(compareOrdinal)
        );
        const failed = outcomes.find(({ id }) => id === path('x'));
        expect(running.seen()).toEqual([
          'GET /environment/variables/esv-fr',
          'PUT /environment/variables/esv-fr',
        ]);
        expect(failed?.error).toBeInstanceOf(FrodoError);
        expect(
          chainOf(failed?.error).map((e) => (e as Error).message)
        ).toContain(
          `The file ${path('x')} holds a placeholder without quotes whose value is not one JSON value.`
        );
        expect(everythingOf(failed?.error)).not.toContain(FILL_SECRET_START);
        expect(parserErrors(failed?.error)).toEqual([]);
        expect(inspect(outcomes, { depth: null })).not.toContain(
          FILL_SECRET_START
        );
      }
    );

    it('shows no part of a value in the error of the parser, for a JSON value that stands in a wrong place', async () => {
      const { state } = tenant();
      restore = holdFillValues(state, mode, {
        [FILL_NAMES.token]: JSON.stringify(FILL_SECRET),
      });

      const [read] = await mergeVariablesConfig({
        reader: readerOf({
          [path('x')]: `{${members}"z" \${${FILL_NAMES.token}}}`,
        }),
        state,
      });

      expect(read.error?.message).toBe(`Error parsing JSON from ${path('x')}`);
      expect(everythingOf(read.error)).not.toContain(FILL_SECRET_START);
      expect(parserErrors(read.error)).toEqual([]);
    });

    it('reads a file that is JSON only after the fill, as the command line always has', async () => {
      const { state } = tenant();
      restore = holdFillValues(state, mode, {
        [FILL_NAMES.document]: JSON.stringify({ _id: 'esv-a' }),
      });

      const [read] = await mergeVariablesConfig({
        reader: readerOf({ [path('x')]: `\${${FILL_NAMES.document}}` }),
        state,
      });

      expect(read.error).toBeUndefined();
      expect(read.id).toBe('esv-a');
    });
  }
);

describe('a pull then a push of the texts that hold `${` in a description', () => {
  // the pull escapes every `${` and the push gives the text back to the tenant as it was, also a `${NAME}` that the state holds:
  // the update of a variable writes the text as it is
  it.each(ROUND_TRIP_TEXTS)(
    'sends the description back as it was: $name',
    async ({ text, state: values }) => {
      const tenant = routedTenant(
        {
          [LIST]: page([variable('esv-a', { description: text })]),
          'GET /environment/variables/*': { status: 404, data: {} },
          'PUT /environment/variables/*': ({ body }) => ({ data: body }),
        },
        { scope: SCOPE }
      );
      for (const [name, value] of Object.entries(values ?? {})) {
        tenant.state.setEnv(name, value);
      }
      tenant.state.setEnv('ESV_A', 'a value');

      const { fileSet } = await pullVariablesConfig({ state: tenant.state });
      const outcomes = await pushVariablesConfig({
        reader: createMemoryFileSetReader(fileSet),
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'esv-a' }]);
      expect(
        tenant.requests().find(({ method }) => method === 'PUT')?.body
      ).toEqual({
        valueBase64: b64('a value'),
        description: text,
        expressionType: 'string',
      });
    }
  );
});

describe('the methods of the facade', () => {
  const instance = () => {
    const tenant = routedTenant(
      {
        [LIST]: page(entities()),
        'GET /environment/variables/*': { status: 404, data: {} },
        'PUT /environment/variables/*': ({ body }) => ({ data: body }),
      },
      { scope: SCOPE }
    );
    const library = FrodoLib({
      host: tenant.state.getHost(),
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta(
      tenant.state.getBearerTokenMeta() as never
    );
    return { library, tenant };
  };
  const helpOf = (name: string) =>
    getHelpMetadata().find((doc) => doc.methodName === name);

  it('pulls with the state of the instance: one GET, the golden file set', async () => {
    const { library, tenant } = instance();

    const result = await library.cloud.variable.pullVariablesConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(tenant.seen()).toEqual([LIST]);
  });

  it('pushes with the state of the instance: a read and an update of each variable', async () => {
    const { library, tenant } = instance();
    for (const entity of entities()) {
      library.state.setEnv(
        (entity._id as string).toUpperCase().replaceAll('-', '_'),
        'a value'
      );
    }

    const outcomes = await library.cloud.variable.pushVariablesConfig(
      readerOf(goldenFiles())
    );

    expect(outcomes.map(({ error }) => error)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(tenant.seen().filter((line) => line.startsWith('PUT'))).toEqual(
      [...entities()]
        .map((entity) => `PUT /environment/variables/${entity._id}`)
        .sort()
    );
  });

  it('takes the reader and the selection and nothing else: the push has no result callback, in the code and in the generated help', () => {
    expect(helpOf('pushVariablesConfig')?.params.map((p) => p.name)).toEqual([
      'reader',
      'select',
    ]);
    expect(helpOf('pullVariablesConfig')?.params.map((p) => p.name)).toEqual([
      'select',
    ]);
    expect(helpOf('pullVariablesConfig')?.signature).toBe(
      'pullVariablesConfig(select?: ObjectSelector): Promise<PullResult>'
    );
    expect(helpOf('pushVariablesConfig')?.signature).toMatch(
      /Promise<PushOutcome\[\]>$/
    );
  });

  it('has each of the two methods once on the facade and once in the generated help, no split or merge on the facade, and no word of the command line in the help', () => {
    const names = facadePaths(frodo).filter((path) =>
      /VariablesConfig$/.test(path)
    );

    expect(names.sort()).toEqual([
      'cloud.variable.pullVariablesConfig',
      'cloud.variable.pushVariablesConfig',
    ]);
    expect(
      getHelpMetadata().filter((doc) =>
        /^(pull|push)VariablesConfig$/.test(doc.methodName)
      )
    ).toHaveLength(2);
    for (const name of ['pullVariablesConfig', 'pushVariablesConfig']) {
      expect(JSON.stringify(helpOf(name))).not.toMatch(
        /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/
      );
    }
  });

  it.each([
    'cloud.variable.pullVariablesConfig',
    'cloud.variable.pushVariablesConfig',
  ])('is left out of MCP for now: %s has an entry that excludes it', (id) => {
    expect(resolveCapabilityMeta(id)?.excluded).toBe(true);
  });
});

describe('the descriptor of the type', () => {
  it('says what the type is: the places in the lists of the full pull and push, Cloud only, and bounded', () => {
    expect(variablesConfigType).toEqual({
      key: 'variables',
      scope: 'global',
      isStatic: false,
      deployments: ['cloud'],
      exportOrder: 310,
      importOrder: 1310,
      volume: 'bounded',
      pull: pullVariablesConfig,
      push: pushVariablesConfig,
      secrets: 'pending',
    });
  });
});
