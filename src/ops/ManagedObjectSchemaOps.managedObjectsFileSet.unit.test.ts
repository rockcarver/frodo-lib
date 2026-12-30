/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ManagedObjectSchemaOps.managedObjectsFileSet
 *
 * What is true of the managed objects as a file set, and of nothing else:
 *
 * - The pull gives one folder for each type of managed object, `managed-objects/<name>/`, with `<name>.json` (`_rev` and the
 *   modified properties left out, the keys in order, every `${` escaped), one file for each script that the type holds as a member
 *   of its top level (`<name>.<member>.js`), of `actions` (`<name>.actions.<action>.js`) or in a hook of a property
 *   (`<name>.<property>.<hook>.js`), and, when it is given the schema of the custom relationships, one file for each
 *   (`schema/<name>.schema.<property>.json`). The folder `managed-objects` is owned unless a type could not be written. The golden
 *   folder is what a pull must write for four sample types, byte for byte; its files were derived by a script that does not use the
 *   code under test, from the layout rules of the command line code that this replaces.
 * - By default the pull sends one request. With `customRelationships` it reads `repo.ds` first, then `managed`, then the schema of
 *   each property that the repository maps as a reference to a custom attribute; a failed read of `repo.ds` is an error, and a
 *   failed read of one property refuses that type and no other.
 * - The push reads the folders in the order of their names, puts each script file back at the three places that a pull writes one,
 *   and refuses a type alone for any other reference to a file, a file that is not there, or a reference that a placeholder made.
 *   It merges (one `GET` and one `PUT` of `config/managed` for each type, nothing deleted, the system types refused) or, with
 *   `replaceAll`, sends one `PUT` of `{ _id: 'managed', objects }`, and no write when a folder cannot be used, a type names an ESV that
 *   the tenant lacks, or the file set holds no type. Then each schema file is written, after the configuration, with one `PUT`.
 *
 * Hermetic: made-up data and the golden folder, no tenant, no recording. The sample host is `https://openam-matrix.example.com/am`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import axios, { type AxiosAdapter } from 'axios';
import { frodo, FrodoLib } from '../lib/FrodoLib';
import {
  routedTenant,
  type Route,
  type RoutedTenant,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  chainOf,
  countingReader,
  esvListRoutes,
  everythingOf,
  facadePaths,
  filesBelow,
  reachableTextOf,
  readerOf,
  restoreAdapter,
  SCOPE_WITH_ESV_READ,
} from '../test/utils/FileSetTestKit';
import { nameInFolder } from '../utils/FileSetPathUtils';
import { type FileSetReader } from '../utils/FileSetUtils';
import { FrodoError } from './FrodoError';
import {
  managedObjectsConfigType,
  mergeManagedObjectsConfig,
  pullManagedObjectsConfig,
  pushManagedObjectsConfig,
  splitManagedObjectsConfig,
} from './ManagedObjectSchemaOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/managed-objects', import.meta.url)
);
const FOLDER = 'managed-objects';
const MANAGED = 'GET /openidm/config/managed';
const PUT_MANAGED = 'PUT /openidm/config/managed';
const REPO = 'GET /openidm/config/repo.ds';
/** The path of the request that reads or writes one property of one type. */
const propertyPath = (type: string, property: string): string =>
  `/openidm/schema/managed/${type}/properties/${encodeURIComponent(property)}`;
const GET_PROPERTY = (type: string, property: string): string =>
  `GET ${propertyPath(type, property)}`;
const PUT_PROPERTY = (type: string, property: string): string =>
  `PUT ${propertyPath(type, property)}?waitForCompletion=true`;

/** The types as the tenant answers (the entities of the golden folder). */
const entities = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
/** The schema of the custom relationships of the golden folder, by type and property, as maps (the names are the tenant's). */
const schemaMaps = (): Map<string, Map<string, unknown>> =>
  new Map(
    Object.entries(
      JSON.parse(
        readFileSync(join(GOLDEN, 'relationship-schemas.json'), 'utf8')
      ) as Record<string, Record<string, unknown>>
    ).map(([type, properties]) => [type, new Map(Object.entries(properties))])
  );
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

/** A type with the members given. */
const type = (
  name: string,
  more: Record<string, unknown> = {}
): Record<string, unknown> => ({
  name,
  schema: { type: 'object', properties: {} },
  ...more,
});

/** A script as the tenant holds it. */
const script = (source: unknown) => ({ type: 'text/javascript', source });

/** The text of a JSON file as a pull writes it. */
const jsonText = (value: unknown): string =>
  `${JSON.stringify(value, null, 2)}\n`;

const pathsOf = (fileSet: { files: { path: string }[] }): string[] =>
  fileSet.files.map((file) => file.path);

/** The text of one file of a pulled set. */
const fileOf = (
  fileSet: { files: { path: string; content: string }[] },
  path: string
): string | undefined => fileSet.files.find((f) => f.path === path)?.content;

/** The JSON of a file of a pulled set. */
const jsonOf = (
  fileSet: { files: { path: string; content: string }[] },
  path: string
): Record<string, unknown> =>
  JSON.parse(fileOf(fileSet, path) as string) as Record<string, unknown>;

/** The message of a name that is not one name that a request can carry, as the library gives it. */
const NOT_ONE_NAME = (what: string): string =>
  `The ${what} is not one name (it is empty, \`.\` or \`..\`, or holds a slash, a backslash, \`?\`, \`#\`, \`%\`, a control character or a lone surrogate, or has no name before a \`;\` (\`;x\`, \`.;x\`, \`..;x\`), or starts or ends with a blank, also before a \`;\`).`;

/** Names of a type that a request cannot carry as one name, with how a message says them. */
const TYPE_NAMES_THAT_ARE_NOT_ONE_NAME: [string, string, string?][] = [
  ['a name with a slash', 'a/b'],
  ['the name `.`', '.'],
  ['the name `..`', '..'],
  ['a name with a backslash', 'a\\b'],
  ['a name with `?`', 'a?b'],
  ['a name with `#`', 'a#b'],
  ['a name with a percent sign (`a%2fb`)', 'a%2fb'],
  ['the name `%2f`, an escape of a slash', '%2f'],
  ['a name that ends with an escape of a slash (`a%2f`)', 'a%2f'],
  ['a name that ends with a percent sign', 'a%'],
  ['the name `?`', '?'],
  ['the name `#`', '#'],
  ['a name with no name before a `;` behind a dot (`.;x`)', '.;x'],
  ['a name that ends with a blank before a `;` (`a ;x`)', 'a ;x'],
  ['a name that has no name before a `;`', ';x'],
  ['a name that starts with a blank', ' x'],
  ['a name that ends with a blank', 'x '],
  // the engine of the folders refuses an id like these two before the module looks at it
  [
    'a name with a control character',
    'x\u0001y',
    `The file ${FOLDER}/zion_x/zion_x.json cannot be used: its id holds a control character or a character that is not text.`,
  ],
  [
    'a name with a lone surrogate',
    'x\ud800y',
    `The file ${FOLDER}/zion_x/zion_x.json cannot be used: its id holds a control character or a character that is not text.`,
  ],
];

/**
 * The finding that a pull gives for a type whose name is not one name that a request can carry. The engine of the folders refuses a
 * control character or a lone surrogate in an id first, with its own message.
 * @param {string} name the name of the type
 * @returns {string} the message of the finding
 */
const PULL_FINDING_OF = (name: string): string =>
  /\p{Cc}/u.test(name) || !name.isWellFormed()
    ? 'its id holds a control character or a character that is not text'
    : 'its name is not one name that a request can carry';

/** Names of a type that a request carries as one name, although they look like a path. */
const TYPE_NAMES_THAT_ARE_ONE_NAME: [string, string][] = [
  ['a blank inside the name', 'zion a'],
  ['a colon', 'a:b'],
  ['a dot inside the name', 'a..b'],
  ['a `;` after a name', 'a;b'],
  // names that a language, a file system or an object could take for something else, and that a request carries as they are
  ['the name of a device of Windows (`CON`)', 'CON'],
  ['the name of the prototype of an object (`__proto__`)', '__proto__'],
  ['the name of a member of every object (`constructor`)', 'constructor'],
  ['the name of a method of every object (`toString`)', 'toString'],
];

describe('splitManagedObjectsConfig', () => {
  it('gives the golden file set, byte for byte: a folder for each type with its JSON, its scripts and its relationship schemas, and the folder `managed-objects` owned', () => {
    const result = splitManagedObjectsConfig(entities(), schemaMaps());

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
    expect(result.findings).toEqual([]);
  });

  it('writes no schema file for a property that was not handed in, and none for a type that is not in the answer', () => {
    const result = splitManagedObjectsConfig(
      entities(),
      new Map([
        ['zion_account', new Map([['owner', { type: 'relationship' }]])],
        ['trinity_thing', new Map([['x', { type: 'relationship' }]])],
      ])
    );

    expect(
      pathsOf(result.fileSet).filter((path) => path.includes('/schema/'))
    ).toEqual([`${FOLDER}/zion_account/schema/zion_account.schema.owner.json`]);
  });

  it('writes no schema file when none is handed in', () => {
    const result = splitManagedObjectsConfig(entities());

    expect(
      pathsOf(result.fileSet).filter((path) => path.includes('/schema/'))
    ).toEqual([]);
  });

  describe('a script of the top level', () => {
    it('is taken out into `<name>.<member>.js` as it is, with a newline added when it has none, and the JSON refers to the file in the place of the source', () => {
      const result = splitManagedObjectsConfig([
        type('zion_a', {
          onCreate: script('a();'),
          onUpdate: script('b();\n'),
        }),
      ]);

      expect(
        fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.onCreate.js`)
      ).toBe('a();\n');
      expect(
        fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.onUpdate.js`)
      ).toBe('b();\n');
      const json = jsonOf(result.fileSet, `${FOLDER}/zion_a/zion_a.json`);
      expect(json.onCreate).toEqual({
        type: 'text/javascript',
        file: 'zion_a.onCreate.js',
      });
      expect(json.onUpdate).toEqual({
        type: 'text/javascript',
        file: 'zion_a.onUpdate.js',
      });
    });

    it('is written with one line for each text of a source that is a list', () => {
      const result = splitManagedObjectsConfig([
        type('zion_a', { onCreate: script(['one();', 'two();']) }),
      ]);

      expect(
        fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.onCreate.js`)
      ).toBe('one();\ntwo();\n');
    });

    it('is left where it is when it has no source, when it names a file of the server by a path, and when it is not a script', () => {
      const result = splitManagedObjectsConfig([
        type('zion_a', {
          postCreate: { type: 'text/javascript' },
          onDelete: {
            type: 'text/javascript',
            file: 'roles/onDelete-roles.js',
          },
          onRead: { type: 'groovy', source: 'x' },
          emptySource: { type: 'text/javascript', source: '' },
        }),
      ]);

      expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/zion_a/zion_a.json`]);
      const json = jsonOf(result.fileSet, `${FOLDER}/zion_a/zion_a.json`);
      expect(json.postCreate).toEqual({ type: 'text/javascript' });
      expect(json.onDelete).toEqual({
        type: 'text/javascript',
        file: 'roles/onDelete-roles.js',
      });
      expect(json.onRead).toEqual({ type: 'groovy', source: 'x' });
      expect(json.emptySource).toEqual({ type: 'text/javascript', source: '' });
    });

    it.each([
      ['a number', 5],
      ['an object', { a: 1 }],
      ['a list that holds a number', ['a', 5]],
      ['true', true],
    ])(
      'with a source that is %s refuses the type, which is a finding, and leaves the others',
      (_name, source) => {
        const result = splitManagedObjectsConfig([
          type('zion_a', { onCreate: script(source) }),
          type('zion_b'),
        ]);

        expect(pathsOf(result.fileSet)).toEqual([
          `${FOLDER}/zion_b/zion_b.json`,
        ]);
        expect(result.findings).toEqual([
          {
            kind: 'refused',
            id: 'zion_a',
            message:
              'a script of the managed object has a source that is not a text or a list of texts',
          },
        ]);
        expect(result.fileSet.ownedFolders).toEqual([]);
      }
    );

    it('with a name that a file cannot have refuses the type: a member named `..` or `.`', () => {
      const result = splitManagedObjectsConfig([
        type('zion_a', { '..': script('x') }),
        type('zion_b', { '.': script('x') }),
        type('zion_c'),
      ]);

      expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/zion_c/zion_c.json`]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['refused', 'zion_a'],
        ['refused', 'zion_b'],
      ]);
      expect(result.fileSet.ownedFolders).toEqual([]);
    });

    it('writes a member whose name has path characters with them written as `%XX`', () => {
      const result = splitManagedObjectsConfig([
        type('zion_a', { 'on/Create': script('x') }),
      ]);

      expect(pathsOf(result.fileSet)).toContain(
        `${FOLDER}/zion_a/zion_a.on%2FCreate.js`
      );
      expect(
        jsonOf(result.fileSet, `${FOLDER}/zion_a/zion_a.json`)['on/Create']
      ).toEqual({ type: 'text/javascript', file: 'zion_a.on%2FCreate.js' });
    });
  });

  describe('a script of `actions`', () => {
    it('is taken out into `<name>.actions.<action>.js`, with the rest of the action kept, and a script of an action that names a file of the server stays', () => {
      const result = splitManagedObjectsConfig([
        type('zion_a', {
          actions: {
            lock: { ...script('a();'), apiDescriptor: { parameters: [] } },
            unbind: { type: 'text/javascript', file: 'ui/unBindBehavior.js' },
          },
        }),
      ]);

      expect(
        fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.actions.lock.js`)
      ).toBe('a();\n');
      expect(pathsOf(result.fileSet)).toHaveLength(2);
      expect(
        jsonOf(result.fileSet, `${FOLDER}/zion_a/zion_a.json`).actions
      ).toEqual({
        lock: {
          type: 'text/javascript',
          file: 'zion_a.actions.lock.js',
          apiDescriptor: { parameters: [] },
        },
        unbind: { type: 'text/javascript', file: 'ui/unBindBehavior.js' },
      });
    });

    it('is not looked for when `actions` is not an object', () => {
      const result = splitManagedObjectsConfig([
        type('zion_a', { actions: 'none' }),
        type('zion_b', { actions: [script('x')] }),
      ]);

      expect(result.findings).toEqual([]);
      expect(pathsOf(result.fileSet)).toEqual([
        `${FOLDER}/zion_a/zion_a.json`,
        `${FOLDER}/zion_b/zion_b.json`,
      ]);
    });
  });

  describe('a script in a hook of a property', () => {
    it.each(['onStore', 'onRetrieve', 'onValidate'])(
      'is taken out of `%s` into `<name>.<property>.<hook>.js`',
      (hook) => {
        const result = splitManagedObjectsConfig([
          type('zion_a', {
            schema: {
              properties: { code: { type: 'string', [hook]: script('h();') } },
            },
          }),
        ]);

        expect(
          fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.code.${hook}.js`)
        ).toBe('h();\n');
        expect(
          (
            jsonOf(result.fileSet, `${FOLDER}/zion_a/zion_a.json`).schema as {
              properties: { code: Record<string, unknown> };
            }
          ).properties.code[hook]
        ).toEqual({ type: 'text/javascript', file: `zion_a.code.${hook}.js` });
      }
    );

    it('is not taken out of any other member of a property', () => {
      const result = splitManagedObjectsConfig([
        type('zion_a', {
          schema: {
            properties: {
              code: { type: 'string', onSave: script('x'), items: script('y') },
            },
          },
        }),
      ]);

      expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/zion_a/zion_a.json`]);
    });

    it('does not look at a definition without a `schema`, with `schema.properties` that is not an object, or with a property that is not an object', () => {
      const result = splitManagedObjectsConfig([
        { name: 'zion_a' },
        { name: 'zion_b', schema: { properties: [script('x')] } },
        { name: 'zion_c', schema: { properties: { p: null, q: 'text' } } },
      ]);

      expect(result.findings).toEqual([]);
      expect(pathsOf(result.fileSet)).toHaveLength(3);
    });

    it('keeps every other member of the schema, and changes only the properties that have a script', () => {
      const entry = type('zion_a', {
        schema: {
          title: 'Zion',
          properties: {
            code: { type: 'string', onStore: script('h();') },
            plain: { type: 'string' },
          },
          required: ['code'],
        },
      });

      const result = splitManagedObjectsConfig([entry]);

      expect(
        jsonOf(result.fileSet, `${FOLDER}/zion_a/zion_a.json`).schema
      ).toEqual({
        title: 'Zion',
        properties: {
          code: {
            type: 'string',
            onStore: {
              type: 'text/javascript',
              file: 'zion_a.code.onStore.js',
            },
          },
          plain: { type: 'string' },
        },
        required: ['code'],
      });
    });
  });

  describe('the names that a tenant chooses', () => {
    it('keeps the names that `Object.prototype` has (`toString`, `hasOwnProperty`, `valueOf`) as the names of members, of actions and of properties that hold scripts: each is written to a file and its reference is in the JSON', () => {
      const names = ['toString', 'hasOwnProperty', 'valueOf'];
      const entry = {
        name: 'zion_a',
        ...Object.fromEntries(names.map((n) => [n, script(`${n}Top();`)])),
        actions: Object.fromEntries(
          names.map((n) => [n, script(`${n}Action();`)])
        ),
        schema: {
          properties: Object.fromEntries(
            names.map((n) => [n, { onStore: script(`${n}Hook();`) }])
          ),
        },
      };

      const result = splitManagedObjectsConfig([entry]);

      expect(result.findings).toEqual([]);
      const json = jsonOf(result.fileSet, `${FOLDER}/zion_a/zion_a.json`) as {
        actions: Record<string, unknown>;
        schema: { properties: Record<string, { onStore: unknown }> };
      } & Record<string, unknown>;
      for (const n of names) {
        expect(json[n]).toEqual({
          type: 'text/javascript',
          file: `zion_a.${n}.js`,
        });
        expect(json.actions[n]).toEqual({
          type: 'text/javascript',
          file: `zion_a.actions.${n}.js`,
        });
        expect(json.schema.properties[n].onStore).toEqual({
          type: 'text/javascript',
          file: `zion_a.${n}.onStore.js`,
        });
        expect(fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.${n}.js`)).toBe(
          `${n}Top();\n`
        );
        expect(
          fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.actions.${n}.js`)
        ).toBe(`${n}Action();\n`);
        expect(
          fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.${n}.onStore.js`)
        ).toBe(`${n}Hook();\n`);
      }
    });

    it('keeps `__proto__` and `constructor` as the names of members, of actions and of properties, with their files', () => {
      const entry = JSON.parse(
        '{"name":"zion_a","__proto__":{"type":"text/javascript","source":"p();"},' +
          '"constructor":{"type":"text/javascript","source":"c();"},' +
          '"actions":{"__proto__":{"type":"text/javascript","source":"a();"}},' +
          '"schema":{"properties":{"__proto__":{"type":"string","onStore":{"type":"text/javascript","source":"s();"}},' +
          '"constructor":{"type":"string","onValidate":{"type":"text/javascript","source":"v();"}}}}}'
      );

      const result = splitManagedObjectsConfig([entry]);

      expect(result.findings).toEqual([]);
      expect(pathsOf(result.fileSet).sort()).toEqual([
        `${FOLDER}/zion_a/zion_a.__proto__.js`,
        `${FOLDER}/zion_a/zion_a.__proto__.onStore.js`,
        `${FOLDER}/zion_a/zion_a.actions.__proto__.js`,
        `${FOLDER}/zion_a/zion_a.constructor.js`,
        `${FOLDER}/zion_a/zion_a.constructor.onValidate.js`,
        `${FOLDER}/zion_a/zion_a.json`,
      ]);
      const json = JSON.parse(
        fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.json`) as string
      );
      // `constructor` is a member like any other. A member named `__proto__` is not asserted here: the serializer that every type of
      // a file set shares (`withSortedKeys`) sets it as the prototype of the sorted copy and so leaves it out of the JSON (reported
      // with this change, not changed by it); its script file is written all the same, which is what this type decides
      expect(json.constructor).toEqual({
        type: 'text/javascript',
        file: 'zion_a.constructor.js',
      });
      expect(Object.getPrototypeOf(json)).toBe(Object.prototype);
      expect(json.schema.properties.constructor.onValidate).toEqual({
        type: 'text/javascript',
        file: 'zion_a.constructor.onValidate.js',
      });
      expect(
        fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.__proto__.js`)
      ).toBe('p();\n');
      expect(
        fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.actions.__proto__.js`)
      ).toBe('a();\n');
      expect(
        fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.__proto__.onStore.js`)
      ).toBe('s();\n');
    });

    it('keeps `__proto__` and `constructor` as the names of the properties of a relationship schema, with their files', () => {
      const entry = type('zion_a');
      const schemas = new Map([
        [
          'zion_a',
          new Map<string, unknown>([
            ['__proto__', { type: 'relationship' }],
            ['constructor', { type: 'relationship' }],
          ]),
        ],
      ]);

      const result = splitManagedObjectsConfig([entry], schemas);

      expect(pathsOf(result.fileSet)).toEqual([
        `${FOLDER}/zion_a/schema/zion_a.schema.__proto__.json`,
        `${FOLDER}/zion_a/schema/zion_a.schema.constructor.json`,
        `${FOLDER}/zion_a/zion_a.json`,
      ]);
    });

    it('does not change the entries that it is given, and gives the same files for the same answer twice', () => {
      const answer = entities();
      const before = JSON.stringify(answer);

      const first = splitManagedObjectsConfig(answer, schemaMaps());
      const second = splitManagedObjectsConfig(answer, schemaMaps());

      expect(JSON.stringify(answer)).toBe(before);
      expect(second).toEqual(first);
    });

    it('gives the same files whatever order the tenant answered in', () => {
      const forward = splitManagedObjectsConfig(entities(), schemaMaps());
      const backward = splitManagedObjectsConfig(
        entities().reverse(),
        schemaMaps()
      );

      expect(backward).toEqual(forward);
    });

    it('writes a name with a colon after a letter with the colon as `%3A` in the names of its script files, and as it is in the name of its folder', () => {
      const result = splitManagedObjectsConfig([
        type('a:b', { onCreate: script('x') }),
      ]);

      expect(pathsOf(result.fileSet)).toEqual([
        `${FOLDER}/a:b/a%3Ab.onCreate.js`,
        `${FOLDER}/a:b/a:b.json`,
      ]);
    });

    it('writes the schema files of a name with a colon after the name of the folder, as the command line did', () => {
      const result = splitManagedObjectsConfig(
        [type('a:b')],
        new Map([['a:b', new Map([['owner', { type: 'relationship' }]])]])
      );

      expect(pathsOf(result.fileSet)).toContain(
        `${FOLDER}/a:b/schema/a:b.schema.owner.json`
      );
    });

    it.each(
      // a row of three, so that the third is not taken for the callback of the test
      TYPE_NAMES_THAT_ARE_NOT_ONE_NAME.map(([label, name]) => [label, name])
    )(
      'refuses a type that has %s, with a finding that says its name is not one name, writes no folder for it and writes the other types',
      (_label, name) => {
        const result = splitManagedObjectsConfig([type(name), type('zion_a')]);

        expect(result.findings).toEqual([
          { kind: 'refused', id: name, message: PULL_FINDING_OF(name) },
        ]);
        expect(pathsOf(result.fileSet)).toEqual([
          `${FOLDER}/zion_a/zion_a.json`,
        ]);
        expect(result.fileSet.ownedFolders).toEqual([]);
      }
    );

    it.each(TYPE_NAMES_THAT_ARE_ONE_NAME)(
      'writes a type that has %s, with its folder',
      (_label, name) => {
        const result = splitManagedObjectsConfig([type(name)]);

        expect(result.findings).toEqual([]);
        expect(pathsOf(result.fileSet)).toEqual([
          `${FOLDER}/${name}/${name}.json`,
        ]);
      }
    );

    it.each(['.', '..'])(
      'refuses a type named `%s`: a folder cannot have the name',
      (name) => {
        const result = splitManagedObjectsConfig([type(name), type('zion_a')]);

        expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
          ['refused', name],
        ]);
        expect(pathsOf(result.fileSet)).toEqual([
          `${FOLDER}/zion_a/zion_a.json`,
        ]);
        expect(result.fileSet.ownedFolders).toEqual([]);
      }
    );

    it('refuses a name that holds `${`, which would be a placeholder', () => {
      const result = splitManagedObjectsConfig([type('zion_${a}')]);

      expect(result.findings.map(({ kind }) => kind)).toEqual(['refused']);
      expect(pathsOf(result.fileSet)).toEqual([]);
    });

    it('cuts a name that does not fit, ends it with a checksum, and gives every file of the type the same cut name; two long names that start alike have names of their own', () => {
      const long = (tail: string): string => `zion_${'x'.repeat(280)}${tail}`;
      const result = splitManagedObjectsConfig([
        type(long('1'), { onCreate: script('x') }),
        type(long('2'), { onCreate: script('x') }),
      ]);

      expect(result.findings).toEqual([]);
      const folders = new Set(
        pathsOf(result.fileSet).map((path) => path.split('/')[1])
      );
      expect(folders.size).toBe(2);
      for (const path of pathsOf(result.fileSet)) {
        for (const part of path.split('/')) {
          expect(Buffer.byteLength(part)).toBeLessThanOrEqual(255);
        }
      }
      for (const folder of folders) {
        expect(folder).toMatch(/~[0-9a-f]+$/);
        const files = pathsOf(result.fileSet).filter((path) =>
          path.startsWith(`${FOLDER}/${folder}/`)
        );
        expect(files).toHaveLength(2);
        // the files of one type start with the one cut name
        expect(
          files.every((file) => file.split('/')[2].startsWith(`${folder}.`))
        ).toBe(true);
      }
    });

    it.each([
      [
        'a script of the top level',
        type(`zion_${'x'.repeat(280)}`, { onCreate: script('x') }),
        undefined,
        '.onCreate.js',
      ],
      [
        'a script of an action',
        type(`zion_${'x'.repeat(280)}`, { actions: { lock: script('x') } }),
        undefined,
        '.actions.lock.js',
      ],
      [
        'a hook of a property',
        type(`zion_${'x'.repeat(280)}`, {
          schema: { properties: { code: { onStore: script('x') } } },
        }),
        undefined,
        '.code.onStore.js',
      ],
      [
        'the schema of a custom relationship',
        type(`zion_${'x'.repeat(280)}`),
        new Map([[`zion_${'x'.repeat(280)}`, new Map([['owner', {}]])]]),
        '.schema.owner.json',
      ],
      ['the JSON alone', type(`zion_${'x'.repeat(280)}`), undefined, '.json'],
    ])(
      'cuts the name for the longest ending that a file of the type has: %s',
      (_place, entry, schemas, ending) => {
        const result = splitManagedObjectsConfig([entry], schemas);

        expect(result.findings).toEqual([]);
        const folder = pathsOf(result.fileSet)[0].split('/')[1];
        expect(folder).toBe(nameInFolder(entry.name as string, ending));
      }
    );

    it('collides two types whose folder names are one name on a file system that ignores case: the first is written, the second is a finding, and the set owns no folder', () => {
      const result = splitManagedObjectsConfig([
        type('Zion_A'),
        type('zion_a'),
      ]);

      expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/Zion_A/Zion_A.json`]);
      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: 'zion_a',
          firstId: 'Zion_A',
          message: 'another object has the same folder name',
        },
      ]);
      expect(result.fileSet.ownedFolders).toEqual([]);
    });

    it('collides two types whose folder names are one name on a file system that ignores case: the first by name is written, whatever order the tenant answered in', () => {
      const result = splitManagedObjectsConfig([
        type('zion_a'),
        type('Zion_A'),
      ]);

      expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/Zion_A/Zion_A.json`]);
      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: 'zion_a',
          firstId: 'Zion_A',
          message: 'another object has the same folder name',
        },
      ]);
    });

    it('collides two types whose names differ only in the Unicode normalization: the first by name is written, the other is a finding', () => {
      const composed = 'zion_\u00e9';
      const decomposed = 'zion_e\u0301';

      const result = splitManagedObjectsConfig([
        type(decomposed),
        type(composed),
      ]);

      expect(result.fileSet.files).toHaveLength(1);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0].kind).toBe('collision');
      expect(result.findings[0].message).toBe(
        'another object has the same folder name'
      );
      expect([composed, decomposed]).toContain(result.findings[0].id);
      expect([composed, decomposed]).toContain(result.findings[0].firstId);
      expect(result.findings[0].id).not.toBe(result.findings[0].firstId);
      expect(result.fileSet.ownedFolders).toEqual([]);
    });

    it.each([
      ['a control character', 'x\u0001y'],
      ['a lone surrogate', 'x\ud800y'],
    ])(
      'refuses a type whose name has %s with a finding, writes no file for it, and writes the other types',
      (_label, name) => {
        const result = splitManagedObjectsConfig([type(name), type('zion_a')]);

        expect(pathsOf(result.fileSet)).toEqual([
          `${FOLDER}/zion_a/zion_a.json`,
        ]);
        expect(result.findings).toEqual([
          {
            kind: 'refused',
            id: name,
            message:
              'its id holds a control character or a character that is not text',
          },
        ]);
        expect(result.fileSet.ownedFolders).toEqual([]);
      }
    );

    it('collides two entries that have one name: the first of the answer is written', () => {
      const result = splitManagedObjectsConfig([
        type('zion_a', { description: 'first' }),
        type('zion_a', { description: 'second' }),
      ]);

      expect(
        jsonOf(result.fileSet, `${FOLDER}/zion_a/zion_a.json`).description
      ).toBe('first');
      expect(result.findings.map(({ kind }) => kind)).toEqual(['collision']);
    });

    it('refuses a type whose script files would have one name: the member `a.onStore` and the hook `onStore` of the property `a`', () => {
      const result = splitManagedObjectsConfig([
        type('zion_a', {
          'a.onStore': script('x'),
          schema: { properties: { a: { onStore: script('y') } } },
        }),
      ]);

      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['refused', 'zion_a'],
      ]);
      expect(pathsOf(result.fileSet)).toEqual([]);
    });

    it('refuses a type whose script files would have one name on a file system that ignores case', () => {
      const result = splitManagedObjectsConfig([
        type('zion_a', { onCreate: script('x'), oncreate: script('y') }),
      ]);

      expect(result.findings.map(({ kind }) => kind)).toEqual(['refused']);
    });
  });

  describe('the entries that are not types', () => {
    it.each([
      ['null', null],
      ['a text', 'zion'],
      ['a number', 5],
      ['a list', [type('zion_a')]],
      ['an object without a name', { schema: {} }],
      ['an object with a name that is not text', { name: 5 }],
      ['an object with an empty name', { name: '' }],
    ])(
      'gives a finding of its own for %s, before the others, and no file',
      (_name, entry) => {
        const result = splitManagedObjectsConfig([type('zion_a'), entry]);

        expect(result.findings).toEqual([
          {
            kind: 'unreadable',
            message:
              'the entry is not an object that holds an id that is a text',
          },
        ]);
        expect(pathsOf(result.fileSet)).toEqual([
          `${FOLDER}/zion_a/zion_a.json`,
        ]);
        expect(result.fileSet.ownedFolders).toEqual([]);
      }
    );

    it('gives the unreadable findings first, in the order of the answer, then the others by name', () => {
      const result = splitManagedObjectsConfig([
        type('zion_b', { onCreate: script(5) }),
        null,
        type('zion_a', { onCreate: script(5) }),
        5,
      ]);

      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['unreadable', undefined],
        ['unreadable', undefined],
        ['refused', 'zion_a'],
        ['refused', 'zion_b'],
      ]);
    });

    it('gives the findings that are not unreadable by the name of the type, whichever step of the split made them', () => {
      const result = splitManagedObjectsConfig([
        // refused when the type is planned (a member whose name a file cannot have)
        type('zion_e', { '..': script('x') }),
        // a collision of the folder names
        type('Zion_A'),
        type('zion_a'),
        // refused for its name
        type('.'),
        // refused when its files are made
        type('zion_b', { onCreate: script(5) }),
      ]);

      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['refused', '.'],
        ['collision', 'zion_a'],
        ['refused', 'zion_b'],
        ['refused', 'zion_e'],
      ]);
    });

    it.each([
      ['an object', {}],
      ['null', null],
      ['a text', 'zion'],
    ])('throws for an answer that is %s and not a list', (_name, answer) => {
      expect(() => splitManagedObjectsConfig(answer as never)).toThrow(
        'Error reading the managed-objects: the answer of the tenant holds no list'
      );
    });

    it('gives an empty file set that owns the folder for an empty list, which is a tenant with no type', () => {
      const result = splitManagedObjectsConfig([]);

      expect(result.fileSet.files).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
      expect(result.findings).toEqual([]);
    });
  });

  describe('the JSON of a type', () => {
    it('leaves out `_rev` and the modified properties at every depth, keeps the other members, and writes the keys in order', () => {
      const result = splitManagedObjectsConfig([
        type('zion_a', {
          _rev: '7',
          z: 1,
          a: { _rev: '8', lastChanged: 'x', createdBy: 'y', keep: true },
        }),
      ]);

      expect(fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.json`)).toBe(
        jsonText({
          a: { keep: true },
          name: 'zion_a',
          schema: { properties: {}, type: 'object' },
          z: 1,
        })
      );
    });

    it('writes a type that has no `schema`, or a `schema` with no `properties`, as it is and makes no member that it did not have', () => {
      const result = splitManagedObjectsConfig([
        { name: 'zion_a', onCreate: script('x();') },
        {
          name: 'zion_b',
          schema: { type: 'object' },
          onUpdate: script('y();'),
        },
      ]);

      expect(result.findings).toEqual([]);
      expect(
        JSON.parse(fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.json`))
      ).toEqual({ name: 'zion_a', onCreate: reference('zion_a.onCreate.js') });
      expect(
        JSON.parse(fileOf(result.fileSet, `${FOLDER}/zion_b/zion_b.json`))
      ).toEqual({
        name: 'zion_b',
        onUpdate: reference('zion_b.onUpdate.js'),
        schema: { type: 'object' },
      });
    });

    it('leaves out `_rev` and the modified properties of the schema of a custom relationship at every depth, and keeps the rest', () => {
      const result = splitManagedObjectsConfig(
        [type('zion_a')],
        new Map([
          [
            'zion_a',
            new Map([
              [
                'owner',
                {
                  _rev: '3',
                  title: 'Owner',
                  createdBy: 'x',
                  lastChanged: 'y',
                  nested: { creationDate: 'z', keep: 1 },
                },
              ],
            ]),
          ],
        ])
      );

      expect(
        fileOf(
          result.fileSet,
          `${FOLDER}/zion_a/schema/zion_a.schema.owner.json`
        )
      ).toBe(jsonText({ nested: { keep: 1 }, title: 'Owner' }));
    });

    it('escapes every `${` of the JSON, and writes the text of a script as it is', () => {
      const result = splitManagedObjectsConfig([
        type('zion_a', {
          description: 'US${price}',
          onCreate: script("x = 'US${price}';"),
        }),
      ]);

      expect(fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.json`)).toContain(
        '"description": "US\\\\${price}"'
      );
      expect(
        fileOf(result.fileSet, `${FOLDER}/zion_a/zion_a.onCreate.js`)
      ).toBe("x = 'US${price}';\n");
    });
  });

  describe('the schema of a custom relationship', () => {
    it('is written as a file of its own below `schema`, with the keys in order, `_rev` left out and every `${` escaped', () => {
      const result = splitManagedObjectsConfig(
        [type('zion_a')],
        new Map([
          [
            'zion_a',
            new Map([
              [
                'owner',
                { type: 'relationship', _rev: '3', title: 'US${price}', a: 1 },
              ],
            ]),
          ],
        ])
      );

      expect(
        fileOf(
          result.fileSet,
          `${FOLDER}/zion_a/schema/zion_a.schema.owner.json`
        )
      ).toBe(jsonText({ a: 1, title: 'US\\${price}', type: 'relationship' }));
    });

    it.each([
      ['a list', []],
      ['a text', 'x'],
      ['null', null],
    ])(
      'refuses the type when the schema of a relationship is %s',
      (_name, body) => {
        const result = splitManagedObjectsConfig(
          [type('zion_a'), type('zion_b')],
          new Map([['zion_a', new Map([['owner', body]])]])
        );

        expect(result.findings).toEqual([
          {
            kind: 'refused',
            id: 'zion_a',
            message: 'the schema of a custom relationship is not a JSON object',
          },
        ]);
        expect(pathsOf(result.fileSet)).toEqual([
          `${FOLDER}/zion_b/zion_b.json`,
        ]);
      }
    );

    it('refuses the type for a property whose name leaves no file name', () => {
      const result = splitManagedObjectsConfig(
        [type('zion_a')],
        new Map([['zion_a', new Map([['..', { type: 'relationship' }]])]])
      );

      expect(result.findings.map(({ kind }) => kind)).toEqual(['refused']);
    });

    it('writes a property whose name has path characters with them written as `%XX`', () => {
      const result = splitManagedObjectsConfig(
        [type('zion_a')],
        new Map([['zion_a', new Map([['a/b', { type: 'relationship' }]])]])
      );

      expect(pathsOf(result.fileSet)).toContain(
        `${FOLDER}/zion_a/schema/zion_a.schema.a%2Fb.json`
      );
    });

    it('gives the cut name of the folder to the schema file as well, so that a long name has one name for every file', () => {
      const name = `zion_${'y'.repeat(300)}`;
      const result = splitManagedObjectsConfig(
        [type(name, { onCreate: script('x') })],
        new Map([[name, new Map([['owner', { type: 'relationship' }]])]])
      );

      expect(result.findings).toEqual([]);
      const folder = pathsOf(result.fileSet)[0].split('/')[1];
      expect(folder).toMatch(/~[0-9a-f]+$/);
      expect(
        pathsOf(result.fileSet).filter((path) => path.includes('/schema/'))
      ).toEqual([`${FOLDER}/${folder}/schema/${folder}.schema.owner.json`]);
    });
  });
});

/** A type as a push sends it: every script has the text of its file as its source (with the newline that the file ends with). */
const asPushed = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(asPushed);
  if (typeof value !== 'object' || value === null) return value;
  const object = value as Record<string, unknown>;
  if (object.type === 'text/javascript' && object.source) {
    const text = Array.isArray(object.source)
      ? object.source.join('\n')
      : (object.source as string);
    return { ...object, source: text.endsWith('\n') ? text : `${text}\n` };
  }
  return Object.fromEntries(
    Object.entries(object)
      .filter(([key]) => key !== '_rev')
      .map(([key, member]) => [key, asPushed(member)])
  );
};
const pushedEntity = (name: string): unknown =>
  asPushed(entities().find((entity) => entity.name === name));

/** The files of the folder of a type, as a reader holds them. */
const folderFiles = (
  name: string,
  json: unknown,
  more: Record<string, string> = {}
): Record<string, string> => ({
  [`${FOLDER}/${name}/${name}.json`]: jsonText(json),
  ...Object.fromEntries(
    Object.entries(more).map(([file, text]) => [
      `${FOLDER}/${name}/${file}`,
      text,
    ])
  ),
});

/** A reference to a file as a pull writes it. */
const reference = (file: string) => ({ type: 'text/javascript', file });

/** The state of a tenant of the tests, which makes no request of its own. */
const stateOf = () => routedTenant({}).state;

describe('mergeManagedObjectsConfig', () => {
  it('reads the golden folders in the order of their names: the type, with the text of each of its scripts in the place of its reference and its placeholders filled, and the files of its relationship schemas', async () => {
    const reads = await mergeManagedObjectsConfig({
      reader: readerOf(goldenFiles()),
      state: stateOf(),
    });

    expect(reads.map(({ id }) => id)).toEqual([
      'alpha_role',
      'alpha_user',
      'matrix_device',
      'zion_account',
    ]);
    expect(reads.map(({ error }) => error)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    for (const read of reads) {
      expect(read.object).toEqual(pushedEntity(read.id));
      expect(read.path).toBe(`${FOLDER}/${read.id}/${read.id}.json`);
    }
    expect(
      reads[3].schemas.map(({ fileName, property }) => [fileName, property])
    ).toEqual([
      ['zion_account.schema.owner.json', 'owner'],
      ['zion_account.schema.peer.json', 'peer'],
    ]);
    expect(reads[3].schemas.map(({ body }) => body)).toEqual([
      {
        type: 'relationship',
        title: 'Owner',
        reverseRelationship: true,
        reversePropertyName: 'accounts',
        validate: true,
        resourceCollection: [
          {
            path: 'managed/alpha_user',
            label: 'User',
            query: { queryFilter: 'true', fields: ['userName'] },
          },
        ],
      },
      {
        type: 'relationship',
        title: 'Peer ${tier}',
        reverseRelationship: false,
        validate: false,
        resourceCollection: [
          { path: 'managed/zion_account', label: 'Account' },
        ],
      },
    ]);
    expect(reads.slice(0, 3).map(({ schemas }) => schemas)).toEqual([
      [],
      [],
      [],
    ]);
  });

  it('asks the reader for the folder, the JSON of each type, the files that the JSON refers to and the folder `schema` of each type, and for nothing else', async () => {
    const { reader, asked } = countingReader({
      ...goldenFiles(),
      [`${FOLDER}/zion_account/schema/readme.txt`]: 'x',
    });

    await mergeManagedObjectsConfig({ reader, state: stateOf() });

    expect(asked.listed.sort()).toEqual(
      [
        FOLDER,
        ...['alpha_role', 'alpha_user', 'matrix_device', 'zion_account'].map(
          (name) => `${FOLDER}/${name}/schema`
        ),
        // a type without a folder `schema`: its folder is looked at for one that is spelled otherwise
        ...['alpha_role', 'alpha_user', 'matrix_device'].map(
          (name) => `${FOLDER}/${name}`
        ),
      ].sort()
    );
    expect(asked.read.filter((path) => !path.endsWith('.js'))).toEqual(
      expect.not.arrayContaining([`${FOLDER}/zion_account/schema/readme.txt`])
    );
    expect(asked.read).toHaveLength(Object.keys(goldenFiles()).length);
  });

  it('gives no folder and no error for a file set with no folder `managed-objects`', async () => {
    expect(
      await mergeManagedObjectsConfig({
        reader: readerOf({}),
        state: stateOf(),
      })
    ).toEqual([]);
  });

  it('reads the folders in the ordinal order of their names, and names a type by the `name` that its JSON holds', async () => {
    const reads = await mergeManagedObjectsConfig({
      reader: readerOf({
        ...folderFiles('b', type('first')),
        ...folderFiles('a', type('second')),
        ...folderFiles('C', type('third')),
      }),
      state: stateOf(),
    });

    expect(reads.map(({ id, path }) => [id, path])).toEqual([
      ['third', `${FOLDER}/C/C.json`],
      ['second', `${FOLDER}/a/a.json`],
      ['first', `${FOLDER}/b/b.json`],
    ]);
  });

  describe('the references to the files of a type', () => {
    it.each([
      [
        'a member of the top level',
        { onCreate: reference('zion_a.onCreate.js') },
        'zion_a.onCreate.js',
        (object: Record<string, unknown>) => object.onCreate,
      ],
      [
        'a member of `actions`',
        { actions: { lock: reference('zion_a.actions.lock.js') } },
        'zion_a.actions.lock.js',
        (object: Record<string, unknown>) =>
          (object.actions as Record<string, unknown>).lock,
      ],
      [
        'a hook of a property',
        {
          schema: {
            properties: {
              code: { onStore: reference('zion_a.code.onStore.js') },
            },
          },
        },
        'zion_a.code.onStore.js',
        (object: Record<string, unknown>) =>
          (
            (object.schema as { properties: Record<string, unknown> })
              .properties.code as Record<string, unknown>
          ).onStore,
      ],
    ])(
      'puts the text of the file in the place of the reference at %s, and removes the reference',
      async (_place, more, file, pick) => {
        const reads = await mergeManagedObjectsConfig({
          reader: readerOf(
            folderFiles('zion_a', type('zion_a', more), { [file]: 'text();\n' })
          ),
          state: stateOf(),
        });

        expect(reads[0].error).toBeUndefined();
        expect(pick(reads[0].object as Record<string, unknown>)).toEqual({
          type: 'text/javascript',
          source: 'text();\n',
        });
      }
    );

    it('fills a name that the state holds in the text, once; any other `${...}`, an escaped one and a newline at its end stay', async () => {
      const state = stateOf();
      state.setEnv('PRICE', '9');

      const reads = await mergeManagedObjectsConfig({
        reader: readerOf(
          folderFiles(
            'zion_a',
            type('zion_a', { onCreate: reference('zion_a.onCreate.js') }),
            { 'zion_a.onCreate.js': "x = 'US${PRICE} ${own} \\${PRICE}';\n\n" }
          )
        ),
        state,
      });

      expect((reads[0].object as Record<string, unknown>).onCreate).toEqual({
        type: 'text/javascript',
        source: "x = 'US9 ${own} \\${PRICE}';\n\n",
      });
    });

    it.each([
      ['a path with a slash', 'roles/onDelete-roles.js'],
      ['a path with a backslash', 'roles\\onDelete-roles.js'],
    ])(
      'leaves a script that names a file by %s as it is, because it names a file of the server, and never asks the reader for it',
      async (_name, file) => {
        const { reader, asked } = countingReader(
          folderFiles('zion_a', type('zion_a', { onDelete: reference(file) }))
        );

        const reads = await mergeManagedObjectsConfig({
          reader,
          state: stateOf(),
        });

        expect(reads[0].error).toBeUndefined();
        expect((reads[0].object as Record<string, unknown>).onDelete).toEqual({
          type: 'text/javascript',
          file,
        });
        expect(asked.read).toEqual([`${FOLDER}/zion_a/zion_a.json`]);
      }
    );

    it.each([
      ['goes up and out of it', '../zion_b/zion_b.json'],
      ['goes up with a backslash', '..\\zion_b\\zion_b.json'],
      ['is absolute', '/opt/openidm/script/x.js'],
      ['starts with a drive letter', 'C:x.js'],
      ['is no text', 5],
    ])(
      'refuses a type whose script names a file by a path that %s, and never asks the reader for it',
      async (_name, file) => {
        const { reader, asked } = countingReader(
          folderFiles(
            'zion_a',
            type('zion_a', {
              onDelete: { type: 'text/javascript', file },
            })
          )
        );

        const reads = await mergeManagedObjectsConfig({
          reader,
          state: stateOf(),
        });

        expect(reads[0].error?.message).toBe(
          `The file ${FOLDER}/zion_a/zion_a.json cannot be used: a script of the managed object refers to a file outside the folder of the managed object.`
        );
        expect(asked.read).toEqual([`${FOLDER}/zion_a/zion_a.json`]);
      }
    );

    it('leaves a script that has a source and a file as it is', async () => {
      const both = { type: 'text/javascript', source: 'x', file: 'f.js' };

      const reads = await mergeManagedObjectsConfig({
        reader: readerOf(
          folderFiles('zion_a', type('zion_a', { onCreate: both }))
        ),
        state: stateOf(),
      });

      expect((reads[0].object as Record<string, unknown>).onCreate).toEqual(
        both
      );
    });

    it.each([
      ['an empty file name', { type: 'text/javascript', file: '' }],
      [
        'a type that is not a script',
        { type: 'text/plain', file: 'zion_a.note.txt' },
      ],
    ])(
      'leaves a member with %s as it is, which is no reference to a file of the folder, and never asks the reader for a file',
      async (_name, member) => {
        const { reader, asked } = countingReader(
          folderFiles('zion_a', type('zion_a', { note: member }))
        );

        const reads = await mergeManagedObjectsConfig({
          reader,
          state: stateOf(),
        });

        expect(reads[0].error).toBeUndefined();
        expect((reads[0].object as Record<string, unknown>).note).toEqual(
          member
        );
        expect(asked.read).toEqual([`${FOLDER}/zion_a/zion_a.json`]);
      }
    );

    it.each([
      [
        'a member of another member',
        { meta: { hook: reference('zion_a.hook.js') } },
      ],
      ['a member of a list', { list: [reference('zion_a.hook.js')] }],
      [
        'a member of a property that is not a hook',
        {
          schema: {
            properties: { code: { onSave: reference('zion_a.hook.js') } },
          },
        },
      ],
      [
        'a member of a member of a property',
        {
          schema: {
            properties: {
              code: { items: { onStore: reference('zion_a.hook.js') } },
            },
          },
        },
      ],
      [
        'a member of the schema outside its properties',
        { schema: { properties: {}, onStore: reference('zion_a.hook.js') } },
      ],
      [
        'a member of a member of an action',
        { actions: { lock: { inner: reference('zion_a.hook.js') } } },
      ],
    ])(
      'refuses the type, and no other, for a reference to a file of the folder in %s, which a pull never writes, and never asks the reader for the file',
      async (_place, more) => {
        const { reader, asked } = countingReader({
          ...folderFiles('zion_a', type('zion_a', more), {
            'zion_a.hook.js': 'x',
          }),
          ...folderFiles('zion_b', type('zion_b')),
        });

        const reads = await mergeManagedObjectsConfig({
          reader,
          state: stateOf(),
        });

        expect(reads.map(({ error }) => error !== undefined)).toEqual([
          true,
          false,
        ]);
        expect(reads[0].error?.message).toBe(
          `The file ${FOLDER}/zion_a/zion_a.json cannot be used: a script of the managed object refers to a file of the folder at a place where a pull never writes one and a push does not read one.`
        );
        expect(reads[0].id).toBe(`${FOLDER}/zion_a/zion_a.json`);
        expect(asked.read).not.toContain(`${FOLDER}/zion_a/zion_a.hook.js`);
      }
    );

    it('refuses the type, and no other, for a file that is not there, and says which script it is for', async () => {
      const reads = await mergeManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles(
            'zion_a',
            type('zion_a', { onCreate: reference('zion_a.onCreate.js') })
          ),
          ...folderFiles('zion_b', type('zion_b')),
        }),
        state: stateOf(),
      });

      expect(reads[0].error?.message).toBe(
        'The file of the script in "onCreate" does not exist.'
      );
      expect(reads[1].error).toBeUndefined();
    });

    it.each(['..', 'C:x', '.'])(
      'refuses the type for a reference that is the name `%s`, which names no file inside the folder',
      async (file) => {
        const reads = await mergeManagedObjectsConfig({
          reader: readerOf(
            folderFiles('zion_a', type('zion_a', { onCreate: reference(file) }))
          ),
          state: stateOf(),
        });

        expect(reads[0].error).toBeInstanceOf(FrodoError);
        expect(reads[0].object).toBeUndefined();
      }
    );

    it('refuses a reference that a placeholder made, because a reference is never made by one', async () => {
      const state = stateOf();
      state.setEnv('REF', 'zion_a.onCreate.js');

      const reads = await mergeManagedObjectsConfig({
        reader: readerOf(
          folderFiles(
            'zion_a',
            type('zion_a', { onCreate: reference('${REF}') }),
            {
              'zion_a.onCreate.js': 'x',
            }
          )
        ),
        state,
      });

      expect(reads[0].error?.message).toBe(
        'the script in "onCreate" cannot be read: it refers to a file by a name that holds a placeholder, and a reference never does: a pull writes every `${` escaped.'
      );
    });

    it('refuses the type for a file that cannot be read, with an error that holds no request', async () => {
      const token = 'sample-bearer-token-of-the-reader';
      const failing: FileSetReader = {
        listDirectory: readerOf({
          ...folderFiles(
            'zion_a',
            type('zion_a', { onCreate: reference('zion_a.onCreate.js') })
          ),
        }).listDirectory,
        async readFile(path) {
          if (path.endsWith('.js')) {
            throw Object.assign(new Error('reader failed'), {
              isAxiosError: true,
              name: 'AxiosError',
              config: {
                url: 'https://store.example.com/f',
                headers: { Authorization: `Bearer ${token}` },
              },
              request: {
                _header: `GET / HTTP/1.1\r\nAuthorization: Bearer ${token}`,
              },
            });
          }
          return readerOf(
            folderFiles(
              'zion_a',
              type('zion_a', { onCreate: reference('zion_a.onCreate.js') })
            )
          ).readFile(path);
        },
      };

      const reads = await mergeManagedObjectsConfig({
        reader: failing,
        state: stateOf(),
      });

      expect(reads[0].error).toBeInstanceOf(FrodoError);
      expect(reachableTextOf(reads)).not.toContain(token);
      expect(everythingOf(reads[0].error)).toContain('reader failed');
    });
  });

  describe('the JSON of a type', () => {
    it('unescapes a `${` that a pull wrote escaped and fills a placeholder that the state has a value for', async () => {
      const state = stateOf();
      state.setEnv('PRICE', '9');

      const reads = await mergeManagedObjectsConfig({
        reader: readerOf(
          folderFiles('zion_a', {
            name: 'zion_a',
            escaped: 'US\\${price}',
            filled: 'US${PRICE}',
          })
        ),
        state,
      });

      expect(reads[0].object).toEqual({
        name: 'zion_a',
        escaped: 'US${price}',
        filled: 'US9',
      });
    });

    it('refuses a folder whose JSON holds a placeholder without a value, with an error that names the placeholder and not a value', async () => {
      const reads = await mergeManagedObjectsConfig({
        reader: readerOf(
          folderFiles('zion_a', { name: 'zion_a', filled: 'US${NOVALUE}' })
        ),
        state: stateOf(),
      });

      expect(reads[0].error).toBeInstanceOf(FrodoError);
      expect(reads[0].object).toBeUndefined();
    });

    it('refuses the later of two folders that hold the same `name`, and names the earlier file', async () => {
      const reads = await mergeManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('a', type('zion_a')),
          ...folderFiles('b', type('zion_a')),
        }),
        state: stateOf(),
      });

      expect(reads.map(({ error }) => error !== undefined)).toEqual([
        false,
        true,
      ]);
      expect(reads[1].error?.message).toBe(
        `The file ${FOLDER}/b/b.json holds the same name as the file ${FOLDER}/a/a.json.`
      );
    });

    it.each([
      ['no name', { schema: {} }],
      ['a name that is not text', { name: 5 }],
      ['an empty name', { name: '' }],
    ])('refuses a folder whose JSON holds %s', async (_name, json) => {
      const reads = await mergeManagedObjectsConfig({
        reader: readerOf(folderFiles('zion_a', json)),
        state: stateOf(),
      });

      expect(reads[0].error?.message).toBe(
        `The file ${FOLDER}/zion_a/zion_a.json holds no name that is a text.`
      );
    });

    it('refuses a folder without its JSON, and a JSON that is not an object', async () => {
      const reads = await mergeManagedObjectsConfig({
        reader: readerOf({
          [`${FOLDER}/a/other.txt`]: 'x',
          [`${FOLDER}/b/b.json`]: '[]\n',
        }),
        state: stateOf(),
      });

      expect(reads.map(({ error }) => error?.message)).toEqual([
        `The file ${FOLDER}/a/a.json does not exist.`,
        `The file ${FOLDER}/b/b.json does not hold an object.`,
      ]);
    });

    it('does not read a file that lies in the folder of the type as a folder of a type', async () => {
      const reads = await mergeManagedObjectsConfig({
        reader: readerOf({
          [`${FOLDER}/stray.json`]: '{}',
          ...folderFiles('zion_a', type('zion_a')),
        }),
        state: stateOf(),
      });

      expect(reads.map(({ id }) => id)).toEqual(['zion_a']);
    });

    it('refuses a folder whose name is not one name of a file, and never asks the reader for its files', async () => {
      const inner = readerOf(folderFiles('zion_a', type('zion_a')));
      const asked: string[] = [];
      const reader: FileSetReader = {
        async listDirectory(path) {
          if (path === FOLDER) {
            return [
              { name: 'zion_a', isDirectory: true },
              { name: '..', isDirectory: true },
              { name: 'x\\y', isDirectory: true },
            ];
          }
          return inner.listDirectory(path);
        },
        async readFile(path) {
          asked.push(path);
          return inner.readFile(path);
        },
      };

      const reads = await mergeManagedObjectsConfig({
        reader,
        state: stateOf(),
      });

      expect(reads.map(({ error }) => error !== undefined)).toEqual([
        true,
        true,
        false,
      ]);
      expect(asked.every((path) => path.includes('zion_a'))).toBe(true);
    });

    it('throws, with an error that holds no request, when the reader cannot list the folder of the managed objects', async () => {
      const token = 'sample-bearer-token-of-the-lister';
      const reader: FileSetReader = {
        async listDirectory() {
          throw Object.assign(new Error('listing failed'), {
            isAxiosError: true,
            name: 'AxiosError',
            config: { headers: { Authorization: `Bearer ${token}` } },
            request: { _header: `Authorization: Bearer ${token}` },
          });
        },
        readFile: async () => undefined,
      };

      const rejection = await mergeManagedObjectsConfig({
        reader,
        state: stateOf(),
      }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(rejection).toBeInstanceOf(FrodoError);
      expect((rejection as FrodoError).message).toBe(
        `Error listing the folder ${FOLDER}`
      );
      expect(reachableTextOf(rejection)).not.toContain(token);
    });
  });

  describe('the files of the schema of the custom relationships', () => {
    const typeWithOwner = (name = 'zion_a') =>
      type(name, {
        schema: { properties: { owner: { type: 'relationship' } } },
      });
    const schemaFile = (
      file: string,
      body: unknown = { type: 'relationship' }
    ): Record<string, string> => ({
      [`${FOLDER}/zion_a/schema/${file}`]:
        typeof body === 'string' ? body : jsonText(body),
    });
    const readOne = async (
      files: Record<string, string>,
      state = stateOf(),
      json: unknown = typeWithOwner()
    ) =>
      (
        await mergeManagedObjectsConfig({
          reader: readerOf({ ...folderFiles('zion_a', json), ...files }),
          state,
        })
      )[0];

    it('reads only the files that are named `<folder name>.schema.<property>.json`, in the order of their names, and leaves every other file and folder in `schema` alone', async () => {
      const files = {
        ...schemaFile('zion_a.schema.peer.json', { n: 2 }),
        ...schemaFile('zion_a.schema.owner.json', { n: 1 }),
        ...schemaFile('readme.txt', 'x'),
        ...schemaFile('zion_a.json', '{}'),
        ...schemaFile('zion_b.schema.owner.json', '{}'),
        ...schemaFile('zion_a.schema.owner.json.bak', '{}'),
        ...schemaFile('zion_a.schema.json', '{}'),
        ...schemaFile('sub/zion_a.schema.deep.json', '{}'),
      };
      const { reader, asked } = countingReader({
        ...folderFiles('zion_a', typeWithOwner()),
        ...files,
      });

      const [read] = await mergeManagedObjectsConfig({
        reader,
        state: stateOf(),
      });

      expect(
        read.schemas.map(({ fileName, property }) => [fileName, property])
      ).toEqual([
        ['zion_a.schema.owner.json', 'owner'],
        ['zion_a.schema.peer.json', 'peer'],
      ]);
      expect(asked.read.filter((path) => path.includes('/schema/'))).toEqual([
        `${FOLDER}/zion_a/schema/zion_a.schema.owner.json`,
        `${FOLDER}/zion_a/schema/zion_a.schema.peer.json`,
      ]);
    });

    it('gives a file the property of the type whose name in a file name is the name of the file, and a file that no property has the property that its name spells, decoded', async () => {
      // a name that holds `%` is a name in a file as it is, and decoded it would be the name of another property
      expect(nameInFolder('a%41')).toBe('a%41');

      const read = await readOne(
        {
          ...schemaFile('zion_a.schema.a%41.json'),
          ...schemaFile('zion_a.schema.b%2Fc.json'),
        },
        stateOf(),
        type('zion_a', {
          schema: { properties: { 'a%41': { type: 'relationship' } } },
        })
      );

      expect(
        read.schemas.map(({ property, error }) => [
          property,
          error !== undefined,
        ])
      ).toEqual([
        ['a%41', true],
        ['b/c', true],
      ]);
    });

    it('reads the files in the order of their names, whatever the order in which the reader lists them', async () => {
      const inner = readerOf({
        ...folderFiles('zion_a', typeWithOwner()),
        ...schemaFile('zion_a.schema.owner.json'),
        ...schemaFile('zion_a.schema.peer.json'),
      });
      const reader: FileSetReader = {
        listDirectory: async (path) => {
          const entries = await inner.listDirectory(path);
          return path.endsWith('/schema') ? entries?.reverse() : entries;
        },
        readFile: inner.readFile,
      };

      const [read] = await mergeManagedObjectsConfig({
        reader,
        state: stateOf(),
      });

      expect(read.schemas.map(({ fileName }) => fileName)).toEqual([
        'zion_a.schema.owner.json',
        'zion_a.schema.peer.json',
      ]);
    });

    it('gives an error to a listed file that the reader does not have, which says that the file does not exist', async () => {
      const inner = readerOf({
        ...folderFiles('zion_a', typeWithOwner()),
        ...schemaFile('zion_a.schema.owner.json'),
      });
      const reader: FileSetReader = {
        listDirectory: inner.listDirectory,
        readFile: async (path) =>
          path.endsWith('owner.json') ? undefined : inner.readFile(path),
      };

      const [read] = await mergeManagedObjectsConfig({
        reader,
        state: stateOf(),
      });

      expect(read.schemas[0].error?.message).toBe(
        `The file ${FOLDER}/zion_a/schema/zion_a.schema.owner.json does not exist.`
      );
    });

    it('gives an error to a listed name that is no name inside a file set, and never asks the reader for it', async () => {
      const inner = readerOf(folderFiles('zion_a', typeWithOwner()));
      const asked: string[] = [];
      const reader: FileSetReader = {
        listDirectory: async (path) =>
          path.endsWith('/schema')
            ? [{ name: 'zion_a.schema.a\\b.json', isDirectory: false }]
            : inner.listDirectory(path),
        readFile: async (path) => {
          asked.push(path);
          return inner.readFile(path);
        },
      };

      const [read] = await mergeManagedObjectsConfig({
        reader,
        state: stateOf(),
      });

      expect(read.schemas[0].error?.message).toContain(
        'is not a path inside a file set'
      );
      expect(asked).toEqual([`${FOLDER}/zion_a/zion_a.json`]);
    });

    it('does not take a folder for a file', async () => {
      const inner = readerOf(folderFiles('zion_a', typeWithOwner()));
      const reader: FileSetReader = {
        listDirectory: async (path) =>
          path === `${FOLDER}/zion_a/schema`
            ? [{ name: 'zion_a.schema.owner.json', isDirectory: true }]
            : inner.listDirectory(path),
        readFile: inner.readFile,
      };

      const [read] = await mergeManagedObjectsConfig({
        reader,
        state: stateOf(),
      });

      expect(read.schemas).toEqual([]);
    });

    it('gives the property that a property of the type has under that name in a file name, the first of the properties that has it, and the name decoded for a file that names no property', async () => {
      const json = type('zion_a', {
        schema: { properties: { 'a/b': {}, 'a%2Fb': {}, 'c d': {} } },
      });

      const read = await readOne(
        {
          ...schemaFile('zion_a.schema.a%2Fb.json'),
          ...schemaFile('zion_a.schema.c d.json'),
          ...schemaFile('zion_a.schema.owner.json'),
          ...schemaFile('zion_a.schema.some%20thing.json'),
        },
        stateOf(),
        json
      );

      expect(read.schemas.map(({ property }) => property)).toEqual([
        'a/b',
        'c d',
        'owner',
        'some thing',
      ]);
    });

    it.each([
      ['no property at all', 'zion_a.schema..json'],
      ['a property with a slash', 'zion_a.schema.a%2Fb.json'],
      ['the property `..`', 'zion_a.schema.%2E%2E.json'],
      [
        'the property `..` as the name of the file says it',
        'zion_a.schema....json',
      ],
      ['a property with `?`', 'zion_a.schema.a%3Fb.json'],
      ['a property with `#`', 'zion_a.schema.a%23b.json'],
      ['a property with a percent sign', 'zion_a.schema.100%.json'],
      ['a property that starts with a blank', 'zion_a.schema.%20x.json'],
      ['a property with a control character', 'zion_a.schema.a%01b.json'],
      ['a property that has no name before a `;`', 'zion_a.schema.%3Bx.json'],
    ])(
      'gives an error to the file of %s, because a name that a request cannot carry as one name is never sent, and reads the other files',
      async (_name, file) => {
        const read = await readOne({
          ...schemaFile(file),
          ...schemaFile('zion_a.schema.owner.json'),
        });

        expect(read.error).toBeUndefined();
        const refused = read.schemas.find((s) => s.fileName === file);
        expect(refused?.error?.message).toBe(
          'The name of the property is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, a control character or a lone surrogate, or has no name before a `;` (`;x`, `.;x`, `..;x`), or starts or ends with a blank, also before a `;`).'
        );
        expect(refused?.body).toBeUndefined();
        expect(
          read.schemas.find((s) => s.property === 'owner')?.error
        ).toBeUndefined();
      }
    );

    it.each(
      // a row of three, so that the third is the message and not the callback of the test
      TYPE_NAMES_THAT_ARE_NOT_ONE_NAME.map(([label, name, message]) => [
        label,
        name,
        message,
      ])
    )(
      'refuses a folder whose type has %s: the error holds the path of its JSON for an id, and no file of its schema is read',
      async (_name, name, message) => {
        const { reader, asked } = countingReader({
          ...folderFiles('zion_x', typeWithOwner(name)),
          [`${FOLDER}/zion_x/schema/zion_x.schema.owner.json`]: '{}',
        });

        const [read] = await mergeManagedObjectsConfig({
          reader,
          state: stateOf(),
        });

        expect(read.error?.message).toBe(
          message ?? NOT_ONE_NAME('name of the managed object type')
        );
        expect(read.id).toBe(`${FOLDER}/zion_x/zion_x.json`);
        expect(read.schemas).toEqual([]);
        expect(asked.listed).not.toContain(`${FOLDER}/zion_x/schema`);
        expect(asked.read.filter((path) => path.includes('/schema/'))).toEqual(
          []
        );
      }
    );

    it.each(TYPE_NAMES_THAT_ARE_ONE_NAME)(
      'reads a folder whose type has %s, and its schema files',
      async (_name, name) => {
        const read = (
          await mergeManagedObjectsConfig({
            reader: readerOf({
              ...folderFiles('zion_x', typeWithOwner(name)),
              [`${FOLDER}/zion_x/schema/zion_x.schema.owner.json`]: '{}',
            }),
            state: stateOf(),
          })
        )[0];

        expect(read.error).toBeUndefined();
        expect(read.id).toBe(name);
        expect(read.schemas.map(({ error }) => error)).toEqual([undefined]);
      }
    );

    it.each([
      ['a list', '[]\n', 'does not hold a JSON object'],
      ['null', 'null\n', 'does not hold a JSON object'],
      ['a text', '"x"\n', 'does not hold a JSON object'],
      ['a number', '5\n', 'does not hold a JSON object'],
    ])(
      'gives an error to a file that holds %s and no JSON object, and names the file',
      async (_name, text, words) => {
        const read = await readOne(
          schemaFile('zion_a.schema.owner.json', text)
        );

        expect(read.schemas[0].error?.message).toBe(
          `The file ${FOLDER}/zion_a/schema/zion_a.schema.owner.json ${words}.`
        );
      }
    );

    it('gives an error to a file that is not JSON, and the error holds no part of the text of the file', async () => {
      const read = await readOne(
        schemaFile('zion_a.schema.owner.json', '{ "secret": zx7q-not-json')
      );

      expect(read.schemas[0].error).toBeInstanceOf(FrodoError);
      expect(everythingOf(read.schemas[0].error)).not.toContain('zx7q');
    });

    it('fills the placeholders of a file from the state and unescapes the `${` that it holds escaped', async () => {
      const state = stateOf();
      state.setEnv('TIER', 'gold');

      const read = await readOne(
        schemaFile('zion_a.schema.owner.json', {
          title: 'Owner ${TIER}',
          note: 'US\\${price}',
        }),
        state
      );

      expect(read.schemas[0].body).toEqual({
        title: 'Owner gold',
        note: 'US${price}',
      });
    });

    it('gives an error to a file whose placeholder has no value, which holds no value', async () => {
      const read = await readOne(
        schemaFile('zion_a.schema.owner.json', { title: 'Owner ${NOVALUE}' })
      );

      expect(read.schemas[0].error).toBeInstanceOf(FrodoError);
    });

    it('gives an error to a file that the reader cannot read, with an error that holds no request, and reads the other files', async () => {
      const token = 'sample-bearer-token-of-the-file';
      const inner = readerOf({
        ...folderFiles('zion_a', typeWithOwner()),
        ...schemaFile('zion_a.schema.owner.json'),
        ...schemaFile('zion_a.schema.peer.json'),
      });
      const reader: FileSetReader = {
        listDirectory: inner.listDirectory,
        async readFile(path) {
          if (path.endsWith('owner.json')) {
            throw Object.assign(new Error('file failed'), {
              isAxiosError: true,
              name: 'AxiosError',
              config: { headers: { Authorization: `Bearer ${token}` } },
              request: { _header: `Authorization: Bearer ${token}` },
            });
          }
          return inner.readFile(path);
        },
      };

      const [read] = await mergeManagedObjectsConfig({
        reader,
        state: stateOf(),
      });

      expect(read.schemas.map(({ error }) => error !== undefined)).toEqual([
        true,
        false,
      ]);
      expect(reachableTextOf(read)).not.toContain(token);
      expect(everythingOf(read.schemas[0].error)).toContain('file failed');
    });

    it('refuses the type, with an error that holds no request, when the folder `schema` cannot be listed, so that no half of the type is written', async () => {
      const token = 'sample-bearer-token-of-the-folder';
      const inner = readerOf(folderFiles('zion_a', typeWithOwner()));
      const reader: FileSetReader = {
        async listDirectory(path) {
          if (path.endsWith('/schema')) {
            throw Object.assign(new Error('folder failed'), {
              isAxiosError: true,
              name: 'AxiosError',
              config: { headers: { Authorization: `Bearer ${token}` } },
              request: { _header: `Authorization: Bearer ${token}` },
            });
          }
          return inner.listDirectory(path);
        },
        readFile: inner.readFile,
      };

      const [read] = await mergeManagedObjectsConfig({
        reader,
        state: stateOf(),
      });

      expect(read.error?.message).toBe(
        `Error listing the folder ${FOLDER}/zion_a/schema`
      );
      expect(read.id).toBe(`${FOLDER}/zion_a/zion_a.json`);
      expect(read.object).toBeUndefined();
      expect(read.schemas).toEqual([]);
      expect(reachableTextOf(read)).not.toContain(token);
    });

    it('reads no schema file of a folder that cannot be used', async () => {
      const { reader, asked } = countingReader({
        ...folderFiles('zion_a', { schema: {} }),
        ...schemaFile('zion_a.schema.owner.json'),
      });

      const [read] = await mergeManagedObjectsConfig({
        reader,
        state: stateOf(),
      });

      expect(read.error).toBeInstanceOf(FrodoError);
      expect(asked.listed).toEqual([FOLDER]);
    });
  });
});

/** The mapping of the repository of the sample tenant: two custom relationships of `zion_account`, and the properties that look like them but are not. */
const repoDs = (): unknown => ({
  _id: 'repo.ds',
  resourceMapping: {
    genericMapping: {
      'managed/zion_account': {
        properties: {
          owner: { type: 'reference', ldapAttribute: 'fr-idm-reference-owner' },
          peer: { type: 'reference', ldapAttribute: 'fr-idm-reference-peer' },
          serial: { type: 'string', ldapAttribute: 'fr-idm-serial' },
          label: { type: 'reference', ldapAttribute: 'fr-idm-label' },
          code: { type: 'string', ldapAttribute: 'fr-idm-reference-code' },
        },
      },
      'managed/alpha_user': {
        properties: {
          roles: { type: 'reference', ldapAttribute: 'fr-idm-other-roles' },
        },
      },
    },
  },
});

const relationshipBody = (type: string, property: string): unknown =>
  JSON.parse(readFileSync(join(GOLDEN, 'relationship-schemas.json'), 'utf8'))[
    type
  ][property];

/**
 * A tenant for a pull with the custom relationships: the mapping of the repository, the managed objects, and the schema of the
 * two relationships.
 * @param {unknown[]} objects the types, the golden ones by default
 * @param {unknown} mapping the answer for `repo.ds`
 * @returns {RoutedTenant} the tenant
 */
const pullTenant = (
  objects: unknown[] = entities(),
  mapping: unknown = repoDs()
) =>
  routedTenant({
    [MANAGED]: { data: { _id: 'managed', objects } },
    [REPO]: { data: mapping },
    [GET_PROPERTY('zion_account', 'owner')]: {
      data: relationshipBody('zion_account', 'owner'),
    },
    [GET_PROPERTY('zion_account', 'peer')]: {
      data: relationshipBody('zion_account', 'peer'),
    },
  });

describe('pullManagedObjectsConfig', () => {
  it('reads the configuration `managed` with one request, writes nothing, and gives the golden file set but for the schema files', async () => {
    const tenant = pullTenant();

    const result = await pullManagedObjectsConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([MANAGED]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([
      'missing: managed-objects/zion_account/schema/zion_account.schema.owner.json',
      'missing: managed-objects/zion_account/schema/zion_account.schema.peer.json',
    ]);
    expect(result.findings).toEqual([]);
  });

  it('with `customRelationships` reads `repo.ds` first, then `managed`, then the schema of each custom relationship, in the order of the properties of the type, and gives the golden file set', async () => {
    const tenant = pullTenant();

    const result = await pullManagedObjectsConfig({
      customRelationships: true,
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      REPO,
      MANAGED,
      GET_PROPERTY('zion_account', 'owner'),
      GET_PROPERTY('zion_account', 'peer'),
    ]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('sends no request that is not a read', async () => {
    const tenant = pullTenant();

    await pullManagedObjectsConfig({
      customRelationships: true,
      state: tenant.state,
    });

    expect(tenant.requests().every(({ method }) => method === 'GET')).toBe(
      true
    );
  });

  it('gives the same file set for the same tenant twice', async () => {
    const first = await pullManagedObjectsConfig({
      customRelationships: true,
      state: pullTenant().state,
    });
    const second = await pullManagedObjectsConfig({
      customRelationships: true,
      state: pullTenant().state,
    });

    expect(second).toEqual(first);
  });

  describe('which properties are custom relationships', () => {
    const typeWith = (name: string, properties: string[]) =>
      type(name, {
        schema: {
          properties: Object.fromEntries(properties.map((p) => [p, {}])),
        },
      });
    const mappingOf = (
      mapped: Record<string, unknown>,
      name = 'zion_a'
    ): unknown => ({
      resourceMapping: {
        genericMapping: { [`managed/${name}`]: { properties: mapped } },
      },
    });
    const read = async (
      properties: string[],
      mapping: unknown,
      name = 'zion_a'
    ): Promise<string[]> => {
      const tenant = routedTenant({
        [MANAGED]: {
          data: { _id: 'managed', objects: [typeWith(name, properties)] },
        },
        [REPO]: { data: mapping },
        'GET /openidm/schema/*': { data: { type: 'relationship' } },
      });
      await pullManagedObjectsConfig({
        customRelationships: true,
        state: tenant.state,
      });
      return tenant
        .seen()
        .filter((line) => line.startsWith('GET /openidm/schema/'))
        .map((line) => line.split('/properties/')[1]);
    };

    it('are the properties of the type that the mapping maps as a `reference` to an attribute that starts with `fr-idm-reference-`', async () => {
      expect(
        await read(
          ['a', 'b'],
          mappingOf({
            a: { type: 'reference', ldapAttribute: 'fr-idm-reference-a' },
            b: { type: 'reference', ldapAttribute: 'fr-idm-reference-' },
          })
        )
      ).toEqual(['a', 'b']);
    });

    it.each([
      [
        'a reference to another attribute',
        { type: 'reference', ldapAttribute: 'fr-idm-other-a' },
      ],
      [
        'a reference to an attribute that starts with `fr-idm-` only',
        { type: 'reference', ldapAttribute: 'fr-idm-a' },
      ],
      [
        'an attribute of the right name that is not a reference',
        { type: 'string', ldapAttribute: 'fr-idm-reference-a' },
      ],
      ['a reference with no attribute', { type: 'reference' }],
      [
        'a reference with an attribute that is not text',
        { type: 'reference', ldapAttribute: 5 },
      ],
      ['a mapping with no type', { ldapAttribute: 'fr-idm-reference-a' }],
      ['a mapping that is not an object', 'fr-idm-reference-a'],
    ])(
      'are not properties that the mapping maps as %s',
      async (_name, mapped) => {
        expect(await read(['a'], mappingOf({ a: mapped }))).toEqual([]);
      }
    );

    it('are not properties that the mapping does not map, or that the type does not have', async () => {
      expect(
        await read(
          ['a'],
          mappingOf({
            a: { type: 'string' },
            b: { type: 'reference', ldapAttribute: 'fr-idm-reference-b' },
          })
        )
      ).toEqual([]);
    });

    it.each([
      ['no `resourceMapping`', {}],
      ['no `genericMapping`', { resourceMapping: {} }],
      ['no mapping of this type', mappingOf({ a: {} }, 'zion_b')],
      [
        'no `properties` for this type',
        { resourceMapping: { genericMapping: { 'managed/zion_a': {} } } },
      ],
      ['an answer that is not an object', 'text'],
      ['an answer that is null', null],
    ])(
      'are none when the mapping has %s, and that is no failure',
      async (_name, mapping) => {
        expect(await read(['a'], mapping)).toEqual([]);
      }
    );

    it('are none for a type that has no `properties`, whatever the mapping holds for it, and that is no failure', async () => {
      const tenant = routedTenant({
        [MANAGED]: {
          data: { _id: 'managed', objects: [{ name: 'zion_a' }] },
        },
        [REPO]: {
          data: mappingOf({
            a: { type: 'reference', ldapAttribute: 'fr-idm-reference-a' },
          }),
        },
        'GET /openidm/schema/*': { data: { type: 'relationship' } },
      });

      const result = await pullManagedObjectsConfig({
        customRelationships: true,
        state: tenant.state,
      });

      expect(result.findings).toEqual([]);
      expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/zion_a/zion_a.json`]);
      expect(
        tenant.seen().filter((line) => line.startsWith('GET /openidm/schema/'))
      ).toEqual([]);
    });

    it('are found for the names `constructor` and `__proto__` only when the mapping has them itself', async () => {
      const own = JSON.parse(
        '{"resourceMapping":{"genericMapping":{"managed/zion_a":{"properties":{' +
          '"constructor":{"type":"reference","ldapAttribute":"fr-idm-reference-c"},' +
          '"__proto__":{"type":"reference","ldapAttribute":"fr-idm-reference-p"}}}}}}'
      );

      expect(await read(['constructor', '__proto__', 'toString'], own)).toEqual(
        ['constructor', '__proto__']
      );
      expect(
        await read(
          ['constructor', '__proto__', 'toString'],
          mappingOf({
            other: { type: 'reference', ldapAttribute: 'fr-idm-reference-o' },
          })
        )
      ).toEqual([]);
    });

    it('are looked for by the name of the type, with `managed/` before it', async () => {
      expect(
        await read(['a'], {
          resourceMapping: {
            genericMapping: {
              zion_a: {
                properties: {
                  a: { type: 'reference', ldapAttribute: 'fr-idm-reference-a' },
                },
              },
            },
          },
        })
      ).toEqual([]);
    });

    it('are not read when a property of the type has a name that a request cannot carry as one name: the type is refused and no request is sent for it', async () => {
      const tenant = routedTenant({
        [MANAGED]: {
          data: {
            _id: 'managed',
            objects: [typeWith('zion_a', ['a/b']), type('zion_b')],
          },
        },
        [REPO]: {
          data: mappingOf({
            'a/b': { type: 'reference', ldapAttribute: 'fr-idm-reference-ab' },
          }),
        },
      });

      const result = await pullManagedObjectsConfig({
        customRelationships: true,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([REPO, MANAGED]);
      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id: 'zion_a',
          message: 'the schema of a custom relationship could not be read',
        },
      ]);
    });
  });

  describe('a custom relationship whose schema cannot be read', () => {
    it.each([500, 404, 403])(
      'refuses the type, and only the type: a finding with the status, no file for the type, the other types written, and no folder owned (answer %s)',
      async (status) => {
        const tenant = pullTenant();
        tenant.route({
          [GET_PROPERTY('zion_account', 'owner')]: {
            status,
            data: { message: 'answered' },
          },
        });

        const result = await pullManagedObjectsConfig({
          customRelationships: true,
          state: tenant.state,
        });

        expect(result.findings).toEqual([
          {
            kind: 'refused',
            id: 'zion_account',
            message: `the schema of a custom relationship could not be read (HTTP ${status})`,
          },
        ]);
        expect(
          pathsOf(result.fileSet).filter((path) =>
            path.includes('zion_account')
          )
        ).toEqual([]);
        expect(
          pathsOf(result.fileSet).map((path) => path.split('/')[1])
        ).toEqual([
          'alpha_role',
          'alpha_role',
          'alpha_role',
          'alpha_role',
          'alpha_user',
          'alpha_user',
          'alpha_user',
          'alpha_user',
          'matrix_device',
        ]);
        expect(result.fileSet.ownedFolders).toEqual([]);
      }
    );

    it('does not read the other relationships of a type that failed, and still reads the types after it', async () => {
      const tenant = pullTenant();
      tenant.route({
        [GET_PROPERTY('zion_account', 'owner')]: { status: 500 },
      });

      await pullManagedObjectsConfig({
        customRelationships: true,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([
        REPO,
        MANAGED,
        GET_PROPERTY('zion_account', 'owner'),
      ]);
    });

    it('refuses the type for an answer that is not a JSON object, which is a finding of the split', async () => {
      const tenant = pullTenant();
      tenant.route({
        [GET_PROPERTY('zion_account', 'peer')]: {
          data: ['not', 'an', 'object'],
        },
      });

      const result = await pullManagedObjectsConfig({
        customRelationships: true,
        state: tenant.state,
      });

      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id: 'zion_account',
          message: 'the schema of a custom relationship is not a JSON object',
        },
      ]);
      expect(result.fileSet.ownedFolders).toEqual([]);
    });

    it('refuses a managed system type that has a custom relationship, because the schema of such a type is not read, and sends no request for it', async () => {
      const tenant = routedTenant({
        [MANAGED]: {
          data: {
            _id: 'managed',
            objects: [
              type('teammember', {
                schema: { properties: { link: { type: 'relationship' } } },
              }),
              type('zion_a'),
            ],
          },
        },
        [REPO]: {
          data: {
            resourceMapping: {
              genericMapping: {
                'managed/teammember': {
                  properties: {
                    link: {
                      type: 'reference',
                      ldapAttribute: 'fr-idm-reference-link',
                    },
                  },
                },
              },
            },
          },
        },
      });

      const result = await pullManagedObjectsConfig({
        customRelationships: true,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([REPO, MANAGED]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['refused', 'teammember'],
      ]);
      expect(pathsOf(result.fileSet)).toEqual([`${FOLDER}/zion_a/zion_a.json`]);
    });

    it('puts the findings in order: the unreadable entries first, then every other by name', async () => {
      const tenant = pullTenant();
      tenant.route({
        [GET_PROPERTY('zion_account', 'owner')]: { status: 500 },
      });
      tenant.route({
        [MANAGED]: {
          data: {
            _id: 'managed',
            objects: [
              type('zzz_x', { onCreate: script(5) }),
              null,
              ...entities(),
              7,
            ],
          },
        },
      });

      const result = await pullManagedObjectsConfig({
        customRelationships: true,
        state: tenant.state,
      });

      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['unreadable', undefined],
        ['unreadable', undefined],
        ['refused', 'zion_account'],
        ['refused', 'zzz_x'],
      ]);
    });
  });

  describe('a type whose name is not one name that a request can carry', () => {
    const NAMES = TYPE_NAMES_THAT_ARE_NOT_ONE_NAME.map(([label, name]) => [
      label,
      name,
    ]);
    /** The type with a custom relationship `owner` under a name, and the mapping of the repository that says so. */
    const withRelationship = (name: string) =>
      type(name, {
        schema: { properties: { owner: { type: 'relationship' } } },
      });
    const mappingFor = (names: string[]): unknown => ({
      resourceMapping: {
        genericMapping: Object.fromEntries(
          names.map((name) => [
            `managed/${name}`,
            {
              properties: {
                owner: {
                  type: 'reference',
                  ldapAttribute: 'fr-idm-reference-owner',
                },
              },
            },
          ])
        ),
      },
    });

    it.each(NAMES)(
      'is left out of a pull without the option when it has %s, with a finding that says its name is not one name, and the other types are pulled',
      async (_label, name) => {
        const tenant = pullTenant([withRelationship(name), type('zion_a')]);

        const result = await pullManagedObjectsConfig({ state: tenant.state });

        expect(tenant.seen()).toEqual([MANAGED]);
        expect(result.findings).toEqual([
          { kind: 'refused', id: name, message: PULL_FINDING_OF(name) },
        ]);
        expect(pathsOf(result.fileSet)).toEqual([
          `${FOLDER}/zion_a/zion_a.json`,
        ]);
        expect(result.fileSet.ownedFolders).toEqual([]);
      }
    );

    it.each(NAMES)(
      'is left out of a pull with the option when it has %s: no schema is read for it, and the finding is the one of its name and not of a schema that could not be read',
      async (_label, name) => {
        const tenant = pullTenant(
          [withRelationship(name), type('zion_a')],
          mappingFor([name, 'zion_a'])
        );

        const result = await pullManagedObjectsConfig({
          customRelationships: true,
          state: tenant.state,
        });

        // the two reads of the configurations, and not one request for a schema, not even the one of `zion_a`'s own relationship
        expect(
          tenant.seen().filter((line) => line.includes('/openidm/schema/'))
        ).toEqual([]);
        expect(result.findings).toEqual([
          { kind: 'refused', id: name, message: PULL_FINDING_OF(name) },
        ]);
        expect(pathsOf(result.fileSet)).toEqual([
          `${FOLDER}/zion_a/zion_a.json`,
        ]);
        expect(JSON.stringify(result.findings)).not.toContain(
          'could not be read'
        );
      }
    );

    it('reads the schema of the types that are fine, and leaves out the types that are not, in one pull', async () => {
      const tenant = pullTenant(
        [withRelationship('a/b'), withRelationship('zion_a')],
        mappingFor(['a/b', 'zion_a'])
      );
      tenant.route({
        [GET_PROPERTY('zion_a', 'owner')]: { data: { type: 'relationship' } },
      });

      const result = await pullManagedObjectsConfig({
        customRelationships: true,
        state: tenant.state,
      });

      expect(
        tenant.seen().filter((line) => line.includes('/openidm/schema/'))
      ).toEqual([GET_PROPERTY('zion_a', 'owner')]);
      expect(pathsOf(result.fileSet)).toEqual([
        `${FOLDER}/zion_a/schema/zion_a.schema.owner.json`,
        `${FOLDER}/zion_a/zion_a.json`,
      ]);
      expect(result.findings).toEqual([
        { kind: 'refused', id: 'a/b', message: PULL_FINDING_OF('a/b') },
      ]);
    });
  });

  describe('what it refuses to give', () => {
    it('rejects, and reads nothing else, when `repo.ds` cannot be read: the file set would lack the schema of the custom relationships without a word', async () => {
      const tenant = pullTenant();
      tenant.route({
        [REPO]: { status: 404, data: { message: 'no repo.ds' } },
      });

      const rejection = await pullManagedObjectsConfig({
        customRelationships: true,
        state: tenant.state,
      }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(rejection).toBeInstanceOf(FrodoError);
      expect((rejection as FrodoError).message).toBe(
        'Error reading the mapping of the repository (repo.ds) of the managed objects'
      );
      expect(tenant.seen()).toEqual([REPO]);
    });

    it.each([
      ['the mapping of the repository (repo.ds)', REPO, true],
      ['the configuration `managed`', MANAGED, false],
    ])(
      'rejects with an error that holds no request when %s cannot be read, and the cause is in it',
      async (_what, route, customRelationships) => {
        const tenant = pullTenant();
        tenant.route({
          [route]: { status: 503, data: { message: 'answered-503' } },
        });
        const thrown: unknown[] = [];
        const inner = axios.defaults.adapter as AxiosAdapter;
        axios.defaults.adapter = async (config) => {
          try {
            return await inner(config);
          } catch (error) {
            thrown.push(error);
            throw error;
          }
        };

        const rejection = await pullManagedObjectsConfig({
          customRelationships,
          state: tenant.state,
        }).then(
          () => undefined,
          (error: unknown) => error
        );

        expect(rejection).toBeInstanceOf(FrodoError);
        // what the adapter threw holds the token, so the walk finds it where it is; what the caller gets does not
        expect(reachableTextOf(thrown[0])).toContain(TOKEN);
        expect(reachableTextOf(rejection)).not.toContain(TOKEN);
        expect(reachableTextOf(rejection)).not.toContain('Bearer ');
        expect(everythingOf(rejection)).toContain('503');
        expect(everythingOf(rejection)).toContain('answered-503');
      }
    );

    it('does not read `repo.ds` without the option', async () => {
      const tenant = pullTenant();
      tenant.route({ [REPO]: { status: 500 } });

      await pullManagedObjectsConfig({ state: tenant.state });

      expect(tenant.seen()).toEqual([MANAGED]);
    });

    it('rejects when the configuration `managed` cannot be read', async () => {
      const tenant = pullTenant();
      tenant.route({ [MANAGED]: { status: 500 } });

      await expect(
        pullManagedObjectsConfig({ state: tenant.state })
      ).rejects.toThrow('Error reading the managed objects');
    });

    it.each([
      ['no list `objects`', { _id: 'managed' }],
      ['`objects` that is an object', { _id: 'managed', objects: {} }],
      ['an answer that is a list', []],
      ['an answer that is null', null],
    ])(
      'rejects for an answer with %s, which is not an empty list',
      async (_name, data) => {
        const tenant = pullTenant();
        tenant.route({ [MANAGED]: { data } });

        await expect(
          pullManagedObjectsConfig({ state: tenant.state })
        ).rejects.toThrow(
          'Error reading the managed objects: the managed configuration holds no list of objects'
        );
      }
    );

    it('gives an empty file set that owns the folder for a tenant with no type', async () => {
      const tenant = pullTenant([]);

      const result = await pullManagedObjectsConfig({
        customRelationships: true,
        state: tenant.state,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
    });

    it('reads the relationships of two entries with one name once, for the first', async () => {
      const first = entities().find(({ name }) => name === 'zion_account');
      const tenant = pullTenant([first, { ...first, description: 'second' }]);

      const result = await pullManagedObjectsConfig({
        customRelationships: true,
        state: tenant.state,
      });

      expect(
        tenant.seen().filter((line) => line.includes('/schema/managed/'))
      ).toHaveLength(2);
      expect(result.findings.map(({ kind }) => kind)).toEqual(['collision']);
    });

    it('skips the entries that are not types and still reads the others', async () => {
      const tenant = pullTenant([null, 'text', ...entities()]);

      const result = await pullManagedObjectsConfig({
        customRelationships: true,
        state: tenant.state,
      });

      expect(result.findings.map(({ kind }) => kind)).toEqual([
        'unreadable',
        'unreadable',
      ]);
      expect(pathsOf(result.fileSet)).toContain(
        `${FOLDER}/zion_account/schema/zion_account.schema.owner.json`
      );
    });
  });
});

/** The token that the requests of a routed tenant carry, which no outcome may hold. */
const TOKEN = 'sample-bearer-token';

/**
 * A tenant whose configuration `managed` holds the types given and keeps what is written to it, and that answers the writes of the
 * schema of a property. The errors that its adapter throws are kept, so that a test can look at what an error holds before the
 * library gives it to a caller.
 * @param {unknown[]} objects the types that the tenant holds
 * @param {Record<string, Route | undefined>} more more routes, which take the place of the ones of the tenant
 * @param {{ scope?: string }} options the options of the routed tenant
 * @returns {{ tenant: RoutedTenant; stored: () => { _id: string; objects: unknown[] }; thrown: unknown[] }} the tenant, what it holds, and the errors
 */
function managedTenant(
  objects: unknown[] = [],
  more: Record<string, Route | undefined> = {},
  options: { scope?: string } = {}
) {
  let stored = { _id: 'managed', objects };
  const tenant = routedTenant(
    {
      [MANAGED]: () => ({ data: JSON.parse(JSON.stringify(stored)) }),
      [PUT_MANAGED]: ({ body }) => {
        stored = body as typeof stored;
        return { data: body };
      },
      'PUT /openidm/schema/*': { data: {} },
      ...more,
    },
    options
  );
  const thrown: unknown[] = [];
  const inner = axios.defaults.adapter as AxiosAdapter;
  axios.defaults.adapter = async (config) => {
    try {
      return await inner(config);
    } catch (error) {
      thrown.push(error);
      throw error;
    }
  };
  return { tenant, stored: () => stored, thrown };
}

/** The names of the types of a list. */
const namesOf = (objects: unknown[]): unknown[] =>
  objects.map((object) => (object as { name: unknown }).name);

/** Answer the Nth write to `config/managed` (from 1) with a failure. */
const failingWrite = (nth: number): Route => {
  let writes = 0;
  return ({ body }) => {
    writes += 1;
    return writes === nth
      ? { status: 500, data: { message: 'answered-500' } }
      : { data: body };
  };
};

const golden = () => readerOf(goldenFiles());

describe('pushManagedObjectsConfig', () => {
  describe('without replaceAll, which merges', () => {
    it('writes each type with one `GET` and one `PUT` of the configuration, in the order of the folder names, and then each schema file with one `PUT`, and sends nothing else', async () => {
      const { tenant } = managedTenant();

      const outcomes = await pushManagedObjectsConfig({
        reader: golden(),
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([
        MANAGED,
        PUT_MANAGED,
        MANAGED,
        PUT_MANAGED,
        MANAGED,
        PUT_MANAGED,
        MANAGED,
        PUT_MANAGED,
        PUT_PROPERTY('zion_account', 'owner'),
        PUT_PROPERTY('zion_account', 'peer'),
      ]);
      expect(outcomes).toEqual([
        { id: 'alpha_role' },
        { id: 'alpha_user' },
        { id: 'matrix_device' },
        { id: 'zion_account' },
        { id: 'zion_account/schema/zion_account.schema.owner.json' },
        { id: 'zion_account/schema/zion_account.schema.peer.json' },
      ]);
    });

    it('is the default: a push without the option merges, and so does one with `replaceAll` false', async () => {
      // one routed tenant answers at a time: the second is made when the first has been read
      const first = managedTenant();
      await pushManagedObjectsConfig({
        reader: golden(),
        state: first.tenant.state,
      });
      const withoutOption = first.tenant.seen();
      const second = managedTenant();
      await pushManagedObjectsConfig({
        reader: golden(),
        replaceAll: false,
        state: second.tenant.state,
      });

      expect(second.tenant.seen()).toEqual(withoutOption);
      expect(withoutOption.filter((line) => line === PUT_MANAGED)).toHaveLength(
        4
      );
    });

    it('replaces the type that has the name and keeps every other type and every other member of the configuration, deleting nothing, and adds the types that it lacks at the end', async () => {
      const keeper = type('trinity_other', { keep: true });
      const { tenant, stored } = managedTenant([
        keeper,
        type('alpha_role', { description: 'old' }),
      ]);

      await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles(
            'alpha_role',
            type('alpha_role', { description: 'new' })
          ),
          ...folderFiles('zion_b', type('zion_b')),
        }),
        state: tenant.state,
      });

      expect(tenant.requests()[1].body).toEqual({
        _id: 'managed',
        objects: [keeper, type('alpha_role', { description: 'new' })],
      });
      expect(namesOf(stored().objects)).toEqual([
        'trinity_other',
        'alpha_role',
        'zion_b',
      ]);
    });

    it('writes each type as its files hold it: the text of every script in the place of its reference, the `${` that a pull escaped as it was, and the server paths untouched', async () => {
      const { tenant, stored } = managedTenant();

      await pushManagedObjectsConfig({ reader: golden(), state: tenant.state });

      expect(stored().objects).toEqual(
        ['alpha_role', 'alpha_user', 'matrix_device', 'zion_account'].map(
          pushedEntity
        )
      );
    });

    it('writes each schema file as it holds it, with the placeholders filled, after the configuration of every type', async () => {
      const { tenant } = managedTenant();

      await pushManagedObjectsConfig({ reader: golden(), state: tenant.state });

      const requests = tenant.requests();
      const properties = requests.filter(({ path }) =>
        path.includes('/schema/')
      );
      expect(properties.map(({ method }) => method)).toEqual(['PUT', 'PUT']);
      expect(properties.map(({ body }) => body)).toEqual([
        (({ _rev, ...rest }) => (void _rev, rest))(
          relationshipBody('zion_account', 'owner') as Record<string, unknown>
        ),
        relationshipBody('zion_account', 'peer'),
      ]);
      // no request that writes a type comes after the first one that writes a property
      const firstProperty = requests.findIndex(({ path }) =>
        path.includes('/schema/')
      );
      expect(
        requests
          .slice(firstProperty)
          .some(({ path }) => path.endsWith('/config/managed'))
      ).toBe(false);
    });

    it('fills the placeholders of the files from the state, in the JSON of a type and in a schema file, and not in the text of a script', async () => {
      const { tenant, stored } = managedTenant();
      tenant.state.setEnv('TIER', 'gold');

      await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles(
            'zion_a',
            type('zion_a', {
              tier: '${TIER}',
              onCreate: reference('zion_a.onCreate.js'),
              schema: { properties: { owner: {} } },
            }),
            {
              'zion_a.onCreate.js': "t = '${TIER}';\n",
              'schema/zion_a.schema.owner.json': jsonText({ title: '${TIER}' }),
            }
          ),
        }),
        state: tenant.state,
      });

      expect(stored().objects).toEqual([
        {
          name: 'zion_a',
          tier: 'gold',
          onCreate: { type: 'text/javascript', source: "t = 'gold';\n" },
          schema: { properties: { owner: {} } },
        },
      ]);
      expect(tenant.requests().at(-1)?.body).toEqual({ title: 'gold' });
    });

    it('lets a failed type not stop the others, and gives it the error in its outcome, which holds no request, no token and no file', async () => {
      const { tenant, thrown } = managedTenant([], {
        [PUT_MANAGED]: failingWrite(2),
      });

      const outcomes = await pushManagedObjectsConfig({
        reader: golden(),
        state: tenant.state,
      });

      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual([
        ['alpha_role', false],
        ['alpha_user', true],
        ['matrix_device', false],
        ['zion_account', false],
        ['zion_account/schema/zion_account.schema.owner.json', false],
        ['zion_account/schema/zion_account.schema.peer.json', false],
      ]);
      const error = outcomes[1].error as FrodoError;
      expect(error.message).toBe('Error processing alpha_user');
      expect(everythingOf(error)).toContain('500');
      // the control: the error as the adapter threw it holds what no outcome may
      expect(reachableTextOf(thrown[0])).toContain(TOKEN);
      expect(reachableTextOf(outcomes)).not.toContain(TOKEN);
      expect(reachableTextOf(outcomes)).not.toContain('Bearer ');
    });

    it('does not attempt the schema files of a type that was not written: each is an error that says so, and no request is sent for it, while the files of a type that was written are', async () => {
      const { tenant } = managedTenant([], { [PUT_MANAGED]: failingWrite(4) });

      const outcomes = await pushManagedObjectsConfig({
        reader: golden(),
        state: tenant.state,
      });

      expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
        false,
        false,
        false,
        true,
        true,
        true,
      ]);
      expect(outcomes[4].error?.message).toBe(
        'Error processing zion_account/schema/zion_account.schema.owner.json'
      );
      expect(everythingOf(outcomes[4].error)).toContain(
        'Not attempted: the managed object that the file belongs to was not written'
      );
      expect(tenant.seen().some((line) => line.includes('/schema/'))).toBe(
        false
      );
    });

    it('writes the schema files of the types that were written when another type failed', async () => {
      const { tenant } = managedTenant([], { [PUT_MANAGED]: failingWrite(1) });
      const files = {
        ...folderFiles('zion_a', type('zion_a')),
        ...folderFiles('zion_b', type('zion_b')),
        [`${FOLDER}/zion_a/schema/zion_a.schema.owner.json`]: '{}',
        [`${FOLDER}/zion_b/schema/zion_b.schema.owner.json`]: '{}',
      };

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf(files),
        state: tenant.state,
      });

      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual([
        ['zion_a', true],
        ['zion_b', false],
        ['zion_a/schema/zion_a.schema.owner.json', true],
        ['zion_b/schema/zion_b.schema.owner.json', false],
      ]);
      expect(tenant.seen().filter((line) => line.includes('/schema/'))).toEqual(
        [PUT_PROPERTY('zion_b', 'owner')]
      );
    });

    it('lets a failed schema file not stop the others, with an error that holds no request', async () => {
      const { tenant, thrown } = managedTenant([], {
        [PUT_PROPERTY('zion_account', 'owner')]: {
          status: 500,
          data: { message: 'answered-500' },
        },
      });

      const outcomes = await pushManagedObjectsConfig({
        reader: golden(),
        state: tenant.state,
      });

      expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
        false,
        false,
        false,
        false,
        true,
        false,
      ]);
      expect(tenant.seen().filter((line) => line.includes('/schema/'))).toEqual(
        [
          PUT_PROPERTY('zion_account', 'owner'),
          PUT_PROPERTY('zion_account', 'peer'),
        ]
      );
      expect(everythingOf(outcomes[4].error)).toContain('500');
      expect(reachableTextOf(thrown.at(-1))).toContain(TOKEN);
      expect(reachableTextOf(outcomes)).not.toContain(TOKEN);
      expect(reachableTextOf(outcomes)).not.toContain('Bearer ');
    });

    it.each(['svcacct', 'teammember'])(
      'refuses the managed system type `%s`: its outcome is an error and nothing is sent for it, not even its schema files, and the other types are written',
      async (name) => {
        const { tenant } = managedTenant();

        const outcomes = await pushManagedObjectsConfig({
          reader: readerOf({
            ...folderFiles(name, type(name)),
            [`${FOLDER}/${name}/schema/${name}.schema.owner.json`]: '{}',
            ...folderFiles('zion_a', type('zion_a')),
          }),
          state: tenant.state,
        });

        expect(
          outcomes.map(({ id, error }) => [id, error !== undefined])
        ).toEqual([
          [name, true],
          ['zion_a', false],
          [`${name}/schema/${name}.schema.owner.json`, true],
        ]);
        expect(everythingOf(outcomes[0].error)).toContain(
          `${name} is a managed system object type`
        );
        expect(tenant.seen()).toEqual([MANAGED, PUT_MANAGED]);
      }
    );

    it('gives an error to a file whose property or type is not one name, sends nothing for it, and writes the others', async () => {
      const { tenant } = managedTenant();

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles(
            'zion_a',
            type('zion_a', {
              schema: { properties: { owner: {} } },
            })
          ),
          [`${FOLDER}/zion_a/schema/zion_a.schema.owner.json`]: '{}',
          [`${FOLDER}/zion_a/schema/zion_a.schema.%2E%2E.json`]: '{}',
          [`${FOLDER}/zion_a/schema/zion_a.schema.a%2Fb.json`]: '{}',
        }),
        state: tenant.state,
      });

      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual([
        ['zion_a', false],
        ['zion_a/schema/zion_a.schema.%2E%2E.json', true],
        ['zion_a/schema/zion_a.schema.a%2Fb.json', true],
        ['zion_a/schema/zion_a.schema.owner.json', false],
      ]);
      expect(tenant.seen().filter((line) => line.includes('/schema/'))).toEqual(
        [PUT_PROPERTY('zion_a', 'owner')]
      );
    });

    it('sends a property named `__proto__` or `constructor` to the property of that name', async () => {
      const { tenant } = managedTenant();

      await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('zion_a', type('zion_a')),
          [`${FOLDER}/zion_a/schema/zion_a.schema.__proto__.json`]: '{"n":1}',
          [`${FOLDER}/zion_a/schema/zion_a.schema.constructor.json`]: '{"n":2}',
        }),
        state: tenant.state,
      });

      expect(tenant.seen().filter((line) => line.includes('/schema/'))).toEqual(
        [
          PUT_PROPERTY('zion_a', '__proto__'),
          PUT_PROPERTY('zion_a', 'constructor'),
        ]
      );
    });

    it('gives the outcome of a folder that cannot be used the path of its JSON for an id, and writes the others', async () => {
      const { tenant } = managedTenant();

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('zion_a', {
            name: 'zion_a',
            onCreate: reference('x.js'),
          }),
          ...folderFiles('zion_b', type('zion_b')),
        }),
        state: tenant.state,
      });

      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual([
        [`${FOLDER}/zion_a/zion_a.json`, true],
        ['zion_b', false],
      ]);
      expect(everythingOf(outcomes[0].error)).toContain(
        'The file of the script in "onCreate" does not exist.'
      );
      expect(tenant.seen()).toEqual([MANAGED, PUT_MANAGED]);
    });

    it('names the outcome of a type whose name a placeholder filled by the text of the file, and writes it under the value', async () => {
      const { tenant, stored } = managedTenant();
      tenant.state.setEnv('REALM', 'zion');

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('zion_a', type('${REALM}_user')),
          [`${FOLDER}/zion_a/schema/zion_a.schema.owner.json`]: '{}',
        }),
        state: tenant.state,
      });

      expect(outcomes.map(({ id }) => id)).toEqual([
        '${REALM}_user',
        '${REALM}_user/schema/zion_a.schema.owner.json',
      ]);
      expect(namesOf(stored().objects)).toEqual(['zion_user']);
      expect(tenant.seen()).toContain(PUT_PROPERTY('zion_user', 'owner'));
    });

    it('sends nothing, and gives no outcome, for a file set with no type', async () => {
      const { tenant } = managedTenant();

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf({}),
        state: tenant.state,
      });

      expect(outcomes).toEqual([]);
      expect(tenant.seen()).toEqual([]);
    });

    it('rejects, with an error that holds no request, when the reader cannot list the folder', async () => {
      const { tenant } = managedTenant();
      const reader: FileSetReader = {
        async listDirectory() {
          throw Object.assign(new Error('listing failed'), {
            isAxiosError: true,
            name: 'AxiosError',
            config: { headers: { Authorization: `Bearer ${TOKEN}` } },
            request: { _header: `Authorization: Bearer ${TOKEN}` },
          });
        },
        readFile: async () => undefined,
      };

      const rejection = await pushManagedObjectsConfig({
        reader,
        state: tenant.state,
      }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(rejection).toBeInstanceOf(FrodoError);
      expect(reachableTextOf(rejection)).not.toContain(TOKEN);
      expect(tenant.seen()).toEqual([]);
    });

    /**
     * A library instance on the routed tenant, whose answer for the schema of the type is given by `answer`.
     * @param {() => unknown} answer what the tenant answers for the schema
     * @param {string} name the name of the type whose schema is read
     * @returns {{ library: ReturnType<typeof FrodoLib>; tenant: RoutedTenant }} the instance and its tenant
     */
    const libraryWithSchema = (answer: () => unknown, name: string) => {
      const { tenant } = managedTenant([], {
        [`GET /openidm/schema/managed/${name}`]: () => ({ data: answer() }),
      });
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
    const first = { type: 'object', properties: { a: { type: 'string' } } };
    const second = { type: 'object', properties: { b: { type: 'string' } } };

    it.each([
      ['a merge', false],
      ['a replacement', true],
    ])(
      'invalidates the schema that a read kept for a type that %s wrote, so that the next read sees the type',
      async (_name, replaceAll) => {
        let answer: unknown = first;
        const { library } = libraryWithSchema(() => answer, 'zion_a');
        const before =
          await library.idm.managed.schema.readManagedObjectSchema('zion_a');
        answer = second;

        await library.idm.managed.schema.pushManagedObjectsConfig(
          readerOf(folderFiles('zion_a', type('zion_a'))),
          replaceAll
        );
        const after =
          await library.idm.managed.schema.readManagedObjectSchema('zion_a');

        expect(Object.keys(before.properties ?? {})).toContain('a');
        expect(Object.keys(after.properties ?? {})).toContain('b');
      }
    );

    it('invalidates the schema under the name that a placeholder of the file filled, which is the name of the type that was written', async () => {
      let answer: unknown = first;
      const { library } = libraryWithSchema(() => answer, 'zion_user');
      library.state.setEnv('REALM', 'zion');
      const before =
        await library.idm.managed.schema.readManagedObjectSchema('zion_user');
      answer = second;

      await library.idm.managed.schema.pushManagedObjectsConfig(
        readerOf(folderFiles('zion_user', type('${REALM}_user')))
      );
      const after =
        await library.idm.managed.schema.readManagedObjectSchema('zion_user');

      expect(Object.keys(before.properties ?? {})).toContain('a');
      expect(Object.keys(after.properties ?? {})).toContain('b');
    });

    it.each([
      ['a merge', false],
      ['a replacement', true],
    ])(
      'does not validate the scripts of the types: a script that is not JavaScript is written by %s, as the import of the command line does not',
      async (_name, replaceAll) => {
        const { tenant, stored } = managedTenant();

        const outcomes = await pushManagedObjectsConfig({
          reader: readerOf(
            folderFiles(
              'zion_a',
              type('zion_a', { onCreate: reference('zion_a.onCreate.js') }),
              { 'zion_a.onCreate.js': 'this is ( not javascript\n' }
            )
          ),
          replaceAll,
          state: tenant.state,
        });

        expect(outcomes).toEqual([{ id: 'zion_a' }]);
        expect(stored().objects).toEqual([
          type('zion_a', {
            onCreate: {
              type: 'text/javascript',
              source: 'this is ( not javascript\n',
            },
          }),
        ]);
      }
    );
  });

  describe('a type whose name is not one name that a request can carry', () => {
    const rows = TYPE_NAMES_THAT_ARE_NOT_ONE_NAME.map(([label, name]) => [
      label,
      name,
    ]);
    const files = (name: string) => ({
      ...folderFiles('zion_x', type(name)),
      [`${FOLDER}/zion_x/schema/zion_x.schema.owner.json`]: '{}',
      ...folderFiles('zion_y', type('zion_y')),
    });

    it.each(rows)(
      'is refused by a merge when it has %s: the error is the outcome of its folder, nothing is sent for it or for its schema files, and the other type is written',
      async (_label, name) => {
        const { tenant, stored } = managedTenant();

        const outcomes = await pushManagedObjectsConfig({
          reader: readerOf(files(name)),
          state: tenant.state,
        });

        expect(
          outcomes.map(({ id, error }) => [id, error !== undefined])
        ).toEqual([
          [`${FOLDER}/zion_x/zion_x.json`, true],
          ['zion_y', false],
        ]);
        expect(tenant.seen()).toEqual([MANAGED, PUT_MANAGED]);
        expect(namesOf(stored().objects)).toEqual(['zion_y']);
      }
    );

    it.each(rows)(
      'is refused by a replacement when it has %s: nothing is sent, nothing is deleted, its folder has the error and the other folder the outcome that nothing was sent',
      async (_label, name) => {
        const { tenant, stored } = managedTenant([type('zion_keep')]);

        const outcomes = await pushManagedObjectsConfig({
          reader: readerOf(files(name)),
          replaceAll: true,
          state: tenant.state,
        });

        expect(tenant.seen()).toEqual([]);
        expect(namesOf(stored().objects)).toEqual(['zion_keep']);
        expect(
          outcomes.map(({ id, error }) => [id, error !== undefined])
        ).toEqual([
          [`${FOLDER}/zion_x/zion_x.json`, true],
          ['zion_y', true],
        ]);
        expect(everythingOf(outcomes[1].error)).toContain(
          'Nothing was sent: the managed configuration is replaced only when every folder of the file set can be used, and another one cannot.'
        );
      }
    );

    it.each(TYPE_NAMES_THAT_ARE_ONE_NAME)(
      'is written by a merge and by a replacement when it has %s',
      async (_label, name) => {
        for (const replaceAll of [false, true]) {
          const { tenant, stored } = managedTenant();

          const outcomes = await pushManagedObjectsConfig({
            reader: readerOf(folderFiles('zion_x', type(name))),
            replaceAll,
            state: tenant.state,
          });

          expect(outcomes).toEqual([{ id: name }]);
          expect(namesOf(stored().objects)).toEqual([name]);
        }
      }
    );

    describe('a name that a placeholder fills', () => {
      // the JSON of the folder holds a placeholder for the name, which looks fine; the state holds the value, which is not one name
      const HOSTILE = [
        ['a slash and a `?`', 'a/b?SECRET-ENV-VALUE'],
        ['an escape of a slash', 'a%2fSECRET-ENV-VALUE'],
        ['a blank at the start', ' SECRET-ENV-VALUE'],
        ['no name before a `;`', ';SECRET-ENV-VALUE'],
      ];
      const MODES: [string, boolean][] = [
        ['a merge', false],
        ['a replacement', true],
      ];
      const placeholderFiles = () =>
        folderFiles('zion_x', type('${HOSTILE}'), {
          'schema/zion_x.schema.owner.json': '{}',
        });

      it.each(
        MODES.flatMap(([mode, replaceAll]) =>
          HOSTILE.map(([label, value]): [string, string, boolean, string] => [
            mode,
            label,
            replaceAll,
            value,
          ])
        )
      )(
        'is refused by %s after the placeholder is filled, when the value has %s: nothing is sent, the value is in no outcome and the stored configuration is as it was',
        async (_mode, _label, replaceAll, value) => {
          const { tenant, stored } = managedTenant([type('zion_keep')]);
          tenant.state.setEnv('HOSTILE', value);

          const outcomes = await pushManagedObjectsConfig({
            reader: readerOf(placeholderFiles()),
            replaceAll,
            state: tenant.state,
          });

          expect(tenant.seen()).toEqual([]);
          expect(outcomes.map(({ id }) => id)).toEqual([
            `${FOLDER}/zion_x/zion_x.json`,
          ]);
          expect(outcomes[0].error).toBeDefined();
          expect(reachableTextOf(outcomes)).not.toContain('SECRET-ENV-VALUE');
          expect(everythingOf(outcomes[0].error)).toContain('is not one name');
          expect(namesOf(stored().objects)).toEqual(['zion_keep']);
        }
      );

      it.each(MODES)(
        'writes a type under the name that a placeholder filled, when the value is one name: %s (the control of the rows above)',
        async (_mode, replaceAll) => {
          const { tenant, stored } = managedTenant();
          tenant.state.setEnv('HOSTILE', 'zion_filled');

          const outcomes = await pushManagedObjectsConfig({
            reader: readerOf(placeholderFiles()),
            replaceAll,
            state: tenant.state,
          });

          expect(outcomes.map(({ error }) => error)).toEqual([
            undefined,
            undefined,
          ]);
          expect(namesOf(stored().objects)).toEqual(['zion_filled']);
        }
      );
    });
  });

  describe('a folder whose JSON the push cannot use as a type', () => {
    const bad = [
      ['a JSON that holds no name', { description: 'x' }],
      ['a JSON that is a list', [1]],
      ['a JSON whose name is not text', { name: 5 }],
    ];

    it.each(bad)(
      'refuses %s in a merge, with no request for it, and writes the other type',
      async (_label, json) => {
        const { tenant, stored } = managedTenant();

        const outcomes = await pushManagedObjectsConfig({
          reader: readerOf({
            ...folderFiles('zion_x', json),
            ...folderFiles('zion_y', type('zion_y')),
          }),
          state: tenant.state,
        });

        expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
          true,
          false,
        ]);
        expect(tenant.seen()).toEqual([MANAGED, PUT_MANAGED]);
        expect(namesOf(stored().objects)).toEqual(['zion_y']);
      }
    );

    it.each(bad)(
      'refuses %s in a replacement, and sends nothing',
      async (_label, json) => {
        const { tenant, stored } = managedTenant([type('zion_keep')]);

        const outcomes = await pushManagedObjectsConfig({
          reader: readerOf({
            ...folderFiles('zion_x', json),
            ...folderFiles('zion_y', type('zion_y')),
          }),
          replaceAll: true,
          state: tenant.state,
        });

        expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
          true,
          true,
        ]);
        expect(tenant.seen()).toEqual([]);
        expect(namesOf(stored().objects)).toEqual(['zion_keep']);
      }
    );

    it('refuses the later of two folders that hold one name in a merge: the first is written, the later has the error and no request', async () => {
      const { tenant, stored } = managedTenant();

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('a', type('zion_a', { description: 'first' })),
          ...folderFiles('b', type('zion_a', { description: 'second' })),
        }),
        state: tenant.state,
      });

      expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
        false,
        true,
      ]);
      expect(tenant.seen()).toEqual([MANAGED, PUT_MANAGED]);
      expect(stored().objects).toEqual([
        type('zion_a', { description: 'first' }),
      ]);
    });

    it('refuses two folders that hold one name in a replacement, and sends nothing', async () => {
      const { tenant } = managedTenant([type('zion_keep')]);

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('a', type('zion_a')),
          ...folderFiles('b', type('zion_a')),
        }),
        replaceAll: true,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(outcomes.every(({ error }) => error !== undefined)).toBe(true);
    });
  });

  describe('the check of the ESVs that a type names', () => {
    const MISSING = '&{esv.example.name}';
    const withEsv = (ids: string[] = [], more: Record<string, Route> = {}) =>
      managedTenant(
        [],
        { ...esvListRoutes(ids), ...more },
        { scope: SCOPE_WITH_ESV_READ }
      );

    it('refuses a type that names an ESV the tenant does not hold, before it is written, and writes the other types', async () => {
      const { tenant } = withEsv();

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('zion_a', type('zion_a', { note: MISSING })),
          ...folderFiles('zion_b', type('zion_b')),
        }),
        state: tenant.state,
      });

      expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
        true,
        false,
      ]);
      expect(
        chainOf(outcomes[0].error).some(
          (error) => (error as FrodoError).code === 'ESV_PLACEHOLDER_UNRESOLVED'
        )
      ).toBe(true);
      expect(tenant.seen().filter((line) => line === PUT_MANAGED)).toHaveLength(
        1
      );
    });

    it('checks the text of a script, with the text of its file put in', async () => {
      const { tenant } = withEsv();

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf(
          folderFiles(
            'zion_a',
            type('zion_a', { onCreate: reference('zion_a.onCreate.js') }),
            { 'zion_a.onCreate.js': `x = '${MISSING}';\n` }
          )
        ),
        state: tenant.state,
      });

      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
      expect(tenant.seen().filter((line) => line === PUT_MANAGED)).toEqual([]);
    });

    it('writes a type when the tenant holds the ESV', async () => {
      const { tenant } = withEsv(['esv-example-name']);

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf(
          folderFiles('zion_a', type('zion_a', { note: MISSING }))
        ),
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'zion_a' }]);
    });

    it('reads the ESVs with two requests (the variables and the secrets) in a merge too, once for the whole push, the first time a type names one and before the write of that type', async () => {
      const { tenant } = withEsv(['esv-example-name']);

      await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('zion_a', type('zion_a', { note: MISSING })),
          ...folderFiles('zion_b', type('zion_b', { note: MISSING })),
        }),
        state: tenant.state,
      });

      const requests = tenant.seen();
      expect(requests.filter((line) => line.includes('/environment/'))).toEqual(
        expect.arrayContaining([
          'GET /environment/variables',
          'GET /environment/secrets',
        ])
      );
      expect(
        requests.filter((line) => line.includes('/environment/'))
      ).toHaveLength(2);
      expect(
        requests.findIndex((line) => line === PUT_MANAGED)
      ).toBeGreaterThan(
        Math.max(
          ...requests.map((line, index) =>
            line.includes('/environment/') ? index : -1
          )
        )
      );
    });

    it('reads the ESVs the first time a type names one and not before it: a type that names none and comes first is written before the two reads, and stays written when a later type names an ESV that the tenant lacks', async () => {
      const { tenant, stored } = withEsv(['esv-example-name']);

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('zion_a', type('zion_a')),
          ...folderFiles('zion_b', type('zion_b', { note: MISSING })),
          ...folderFiles('zion_c', type('zion_c', { note: MISSING })),
        }),
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([
        MANAGED,
        PUT_MANAGED,
        'GET /environment/variables',
        'GET /environment/secrets',
        MANAGED,
        PUT_MANAGED,
        MANAGED,
        PUT_MANAGED,
      ]);
      expect(outcomes.every(({ error }) => error === undefined)).toBe(true);
      expect(namesOf(stored().objects)).toEqual(['zion_a', 'zion_b', 'zion_c']);
    });

    it('refuses only the later type that names an ESV that the tenant lacks, after it has written the types before it', async () => {
      const { tenant, stored } = withEsv([]);

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('zion_a', type('zion_a')),
          ...folderFiles('zion_b', type('zion_b', { note: MISSING })),
          ...folderFiles('zion_c', type('zion_c')),
        }),
        state: tenant.state,
      });

      expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
        false,
        true,
        false,
      ]);
      expect(namesOf(stored().objects)).toEqual(['zion_a', 'zion_c']);
      expect(
        tenant.seen().filter((line) => line.includes('/environment/'))
      ).toHaveLength(2);
    });

    it('checks a schema file as well: one that names an ESV the tenant does not hold is the error of its outcome, and no request writes it', async () => {
      const { tenant } = withEsv();

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('zion_a', type('zion_a')),
          [`${FOLDER}/zion_a/schema/zion_a.schema.owner.json`]: jsonText({
            title: MISSING,
          }),
          [`${FOLDER}/zion_a/schema/zion_a.schema.peer.json`]: '{}',
        }),
        state: tenant.state,
      });

      expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
        false,
        true,
        false,
      ]);
      expect(
        chainOf(outcomes[1].error).some(
          (error) => (error as FrodoError).code === 'ESV_PLACEHOLDER_UNRESOLVED'
        )
      ).toBe(true);
      expect(tenant.seen().filter((line) => line.includes('/schema/'))).toEqual(
        [PUT_PROPERTY('zion_a', 'peer')]
      );
    });

    it.each([
      ['a merge', false],
      ['a replacement', true],
    ])(
      'gives an error that holds no request when the ESVs cannot be read, and writes nothing (%s)',
      async (_name, replaceAll) => {
        const { tenant, thrown } = withEsv([], {
          'GET /environment/variables': {
            status: 500,
            data: { message: 'answered-500' },
          },
        });

        const outcomes = await pushManagedObjectsConfig({
          reader: readerOf(
            folderFiles('zion_a', type('zion_a', { note: MISSING }))
          ),
          replaceAll,
          state: tenant.state,
        });

        expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
          true,
        ]);
        expect(tenant.seen().filter((line) => line.startsWith('PUT'))).toEqual(
          []
        );
        // the control: the error as the adapter threw it holds what no outcome may
        expect(reachableTextOf(thrown[0])).toContain(TOKEN);
        expect(reachableTextOf(outcomes)).not.toContain(TOKEN);
        expect(reachableTextOf(outcomes)).not.toContain('Bearer ');
      }
    );

    it('sends no request for the ESVs when no file names one', async () => {
      const { tenant } = withEsv();

      await pushManagedObjectsConfig({ reader: golden(), state: tenant.state });

      expect(
        tenant.seen().filter((line) => line.includes('/environment/'))
      ).toEqual([]);
    });

    it('empties the names that the files of an earlier push wrote at the start of a push', async () => {
      const { tenant } = withEsv();
      const built = type('zion_a', { note: '&{esv.${PART}}' });
      tenant.state.setEnv('PART', 'example.name');

      // the first push reads a file that writes `example.name` in plain text, so that a name that is built from it is told as it is
      await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('zion_a', type('zion_a', { note: MISSING })),
        }),
        state: tenant.state,
      });
      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf(folderFiles('zion_a', built)),
        state: tenant.state,
      });

      const message = everythingOf(outcomes[0].error);
      expect(message).not.toContain('example.name');
    });
  });

  describe('a name that a placeholder built, in the message of the ESV check', () => {
    const SCHEMA_FILE = `${FOLDER}/zion_a/schema/zion_a.schema.owner.json`;
    const files = (value: string, where: string): Record<string, string> =>
      where === 'a schema file'
        ? {
            ...folderFiles('zion_a', type('zion_a')),
            [SCHEMA_FILE]: jsonText({ title: value }),
          }
        : folderFiles('zion_a', type('zion_a', { note: value }));

    it.each([
      ['a merge', false, 'a type'],
      ['a replacement', true, 'a type'],
      ['a merge', false, 'a schema file'],
      ['a replacement', true, 'a schema file'],
    ])(
      'names an ESV that a file wrote in plain text, and never one that a placeholder built: %s, in %s',
      async (_mode, replaceAll, where) => {
        const run = async (value: string): Promise<string> => {
          const { tenant } = managedTenant([], esvListRoutes([]), {
            scope: SCOPE_WITH_ESV_READ,
          });
          tenant.state.setEnv('PART', 'example.name');
          const outcomes = await pushManagedObjectsConfig({
            reader: readerOf(files(value, where)),
            replaceAll,
            state: tenant.state,
          });
          expect(outcomes.some(({ error }) => error !== undefined)).toBe(true);
          return reachableTextOf(outcomes);
        };

        // the control: the name that the file wrote is told as it is
        expect(await run('&{esv.example.name}')).toContain('example.name');
        expect(await run('&{esv.${PART}}')).not.toContain('example.name');
      }
    );
  });

  describe('with replaceAll', () => {
    it('sends one `PUT` of `{ _id: managed, objects }` with the types in the order of the folder names and every script in the place of its reference, and then each schema file; it reads nothing', async () => {
      const { tenant, stored } = managedTenant([type('trinity_other')]);

      const outcomes = await pushManagedObjectsConfig({
        reader: golden(),
        replaceAll: true,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([
        PUT_MANAGED,
        PUT_PROPERTY('zion_account', 'owner'),
        PUT_PROPERTY('zion_account', 'peer'),
      ]);
      expect(Object.keys(tenant.requests()[0].body as object)).toEqual([
        '_id',
        'objects',
      ]);
      expect(tenant.requests()[0].body).toEqual({
        _id: 'managed',
        objects: [
          'alpha_role',
          'alpha_user',
          'matrix_device',
          'zion_account',
        ].map(pushedEntity),
      });
      expect(outcomes.every(({ error }) => error === undefined)).toBe(true);
      expect(outcomes.map(({ id }) => id)).toEqual([
        'alpha_role',
        'alpha_user',
        'matrix_device',
        'zion_account',
        'zion_account/schema/zion_account.schema.owner.json',
        'zion_account/schema/zion_account.schema.peer.json',
      ]);
      // the type that the tenant held and the file set lacks is gone: that is what the replacement is
      expect(namesOf(stored().objects)).not.toContain('trinity_other');
    });

    it('rejects a file set with no type, and sends nothing, because an empty list would delete every type', async () => {
      const { tenant } = managedTenant([type('zion_a')]);

      const rejection = await pushManagedObjectsConfig({
        reader: readerOf({}),
        replaceAll: true,
        state: tenant.state,
      }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(rejection).toBeInstanceOf(FrodoError);
      expect((rejection as FrodoError).message).toBe(
        'Nothing was sent: the file set holds no managed object, and replacing the managed configuration with an empty list would delete every managed object type.'
      );
      expect(tenant.seen()).toEqual([]);
    });

    it('sends nothing when a folder cannot be used: it has its own error and every other has an outcome that says that nothing was sent, and no schema file is attempted', async () => {
      const { tenant } = managedTenant();

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('zion_a', type('zion_a')),
          ...folderFiles('zion_b', {
            name: 'zion_b',
            onCreate: reference('x.js'),
          }),
          [`${FOLDER}/zion_a/schema/zion_a.schema.owner.json`]: '{}',
        }),
        replaceAll: true,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual([
        ['zion_a', true],
        [`${FOLDER}/zion_b/zion_b.json`, true],
        ['zion_a/schema/zion_a.schema.owner.json', true],
      ]);
      expect(everythingOf(outcomes[0].error)).toContain(
        'Nothing was sent: the managed configuration is replaced only when every folder of the file set can be used, and another one cannot.'
      );
      expect(everythingOf(outcomes[1].error)).toContain(
        'The file of the script in "onCreate" does not exist.'
      );
      expect(everythingOf(outcomes[2].error)).toContain('Not attempted');
    });

    it('sends nothing when a type names an ESV that the tenant does not hold: the type has the error and every other the outcome that nothing was sent', async () => {
      const { tenant } = managedTenant([], esvListRoutes([]), {
        scope: SCOPE_WITH_ESV_READ,
      });

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('zion_a', type('zion_a')),
          ...folderFiles(
            'zion_b',
            type('zion_b', { note: '&{esv.example.name}' })
          ),
        }),
        replaceAll: true,
        state: tenant.state,
      });

      expect(tenant.seen().filter((line) => line.startsWith('PUT'))).toEqual(
        []
      );
      expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
        true,
        true,
      ]);
      expect(
        chainOf(outcomes[1].error).some(
          (error) => (error as FrodoError).code === 'ESV_PLACEHOLDER_UNRESOLVED'
        )
      ).toBe(true);
      expect(everythingOf(outcomes[0].error)).toContain('Nothing was sent');
    });

    it('may write the managed system types `svcacct` and `teammember`, as the replacement did', async () => {
      const { tenant } = managedTenant();

      const outcomes = await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('svcacct', type('svcacct')),
          ...folderFiles('teammember', type('teammember')),
        }),
        replaceAll: true,
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'svcacct' }, { id: 'teammember' }]);
      expect(
        namesOf((tenant.requests()[0].body as { objects: unknown[] }).objects)
      ).toEqual(['svcacct', 'teammember']);
    });

    it('gives every folder the error of the one request when the tenant refuses it, with no request in the error, and does not attempt a schema file', async () => {
      const { tenant, thrown } = managedTenant([], {
        [PUT_MANAGED]: { status: 500, data: { message: 'answered-500' } },
      });

      const outcomes = await pushManagedObjectsConfig({
        reader: golden(),
        replaceAll: true,
        state: tenant.state,
      });

      expect(outcomes.every(({ error }) => error !== undefined)).toBe(true);
      expect(tenant.seen()).toEqual([PUT_MANAGED]);
      expect(everythingOf(outcomes[0].error)).toContain(
        'Error replacing the managed objects'
      );
      // the cause is in the chain, so that the person who runs the one destructive write can see why it failed: the status
      // and the answer of the tenant, and only that of the request
      expect(
        chainOf(outcomes[0].error).some((error) =>
          (error as Error).message.includes('500')
        )
      ).toBe(true);
      expect(everythingOf(outcomes[0].error)).toContain('answered-500');
      expect(reachableTextOf(thrown[0])).toContain(TOKEN);
      expect(reachableTextOf(outcomes)).not.toContain(TOKEN);
      expect(reachableTextOf(outcomes)).not.toContain('Bearer ');
      expect(everythingOf(outcomes[4].error)).toContain('Not attempted');
    });

    it('sends the body as the files hold it, and nothing of the folders that the file set does not have', async () => {
      const { tenant } = managedTenant();

      await pushManagedObjectsConfig({
        reader: readerOf({
          ...folderFiles('zion_b', type('zion_b')),
          ...folderFiles('zion_a', type('zion_a')),
        }),
        replaceAll: true,
        state: tenant.state,
      });

      expect(tenant.requests()[0].body).toEqual({
        _id: 'managed',
        objects: [type('zion_a'), type('zion_b')],
      });
    });

    describe('the files of the schema, which are decided on before the one request', () => {
      const ownerFile = `${FOLDER}/zion_a/schema/zion_a.schema.owner.json`;
      const withSchemaFiles = (more: Record<string, string>) =>
        readerOf({
          ...folderFiles('zion_a', type('zion_a')),
          [ownerFile]: '{}',
          ...more,
        });

      it.each([
        [
          'a file that is not JSON',
          `${FOLDER}/zion_a/schema/zion_a.schema.peer.json`,
          '{not json',
        ],
        [
          'a file that holds a list',
          `${FOLDER}/zion_a/schema/zion_a.schema.peer.json`,
          '[]\n',
        ],
        [
          'a file of the property `..`',
          `${FOLDER}/zion_a/schema/zion_a.schema.%2E%2E.json`,
          '{}',
        ],
        [
          'a file of a property with a slash',
          `${FOLDER}/zion_a/schema/zion_a.schema.a%2Fb.json`,
          '{}',
        ],
      ])(
        'sends nothing when there is %s: it is the error of its own outcome, and every folder and every other file has the outcome that nothing was sent',
        async (_name, path, text) => {
          const { tenant, stored } = managedTenant([type('zion_keep')]);

          const outcomes = await pushManagedObjectsConfig({
            reader: withSchemaFiles({ [path]: text }),
            replaceAll: true,
            state: tenant.state,
          });

          expect(tenant.seen()).toEqual([]);
          expect(namesOf(stored().objects)).toEqual(['zion_keep']);
          expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
            true,
            true,
            true,
          ]);
          expect(everythingOf(outcomes[0].error)).toContain(
            'Nothing was sent: the managed configuration is replaced only when every file of the schema of a custom relationship can be used too, and one cannot.'
          );
          // the files come in the order of their names; the one that cannot be used says why, and the other says it was not tried
          const [first, second] = outcomes.slice(1);
          const bad = first.id.endsWith('owner.json') ? second : first;
          const good = first.id.endsWith('owner.json') ? first : second;
          expect(everythingOf(good.error)).toContain('Not attempted');
          expect(everythingOf(bad.error)).not.toContain('Not attempted');
        }
      );

      it('sends nothing when the reader cannot read a file of the schema, and the error of that file holds no request', async () => {
        const { tenant, stored } = managedTenant([type('zion_keep')]);
        const inner = withSchemaFiles({});
        const reader: FileSetReader = {
          listDirectory: (path) => inner.listDirectory(path),
          async readFile(path) {
            if (path === ownerFile) {
              throw Object.assign(new Error('reader failed'), {
                isAxiosError: true,
                name: 'AxiosError',
                config: { headers: { Authorization: `Bearer ${TOKEN}` } },
                request: { _header: `Authorization: Bearer ${TOKEN}` },
              });
            }
            return inner.readFile(path);
          },
        };

        const outcomes = await pushManagedObjectsConfig({
          reader,
          replaceAll: true,
          state: tenant.state,
        });

        expect(tenant.seen()).toEqual([]);
        expect(namesOf(stored().objects)).toEqual(['zion_keep']);
        expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
          true,
          true,
        ]);
        expect(everythingOf(outcomes[1].error)).toContain('reader failed');
        expect(reachableTextOf(outcomes)).not.toContain(TOKEN);
      });

      it('sends nothing when a file of the schema names an ESV that the tenant does not hold: the file has the error with its code, and nothing is deleted', async () => {
        const { tenant, stored } = managedTenant(
          [type('zion_keep')],
          esvListRoutes([]),
          { scope: SCOPE_WITH_ESV_READ }
        );

        const outcomes = await pushManagedObjectsConfig({
          reader: withSchemaFiles({
            [ownerFile]: jsonText({ title: '&{esv.example.name}' }),
          }),
          replaceAll: true,
          state: tenant.state,
        });

        expect(tenant.seen().filter((line) => line.startsWith('PUT'))).toEqual(
          []
        );
        expect(namesOf(stored().objects)).toEqual(['zion_keep']);
        expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
          true,
          true,
        ]);
        expect(
          chainOf(outcomes[1].error).some(
            (error) =>
              (error as FrodoError).code === 'ESV_PLACEHOLDER_UNRESOLVED'
          )
        ).toBe(true);
        expect(everythingOf(outcomes[0].error)).toContain(
          'every file of the schema of a custom relationship can be used too'
        );
      });

      it('sends nothing when the ESVs cannot be read for a file of the schema, and no outcome holds the request that failed', async () => {
        const { tenant, stored, thrown } = managedTenant(
          [type('zion_keep')],
          {
            ...esvListRoutes([]),
            'GET /environment/variables': {
              status: 500,
              data: { message: 'answered-500' },
            },
          },
          { scope: SCOPE_WITH_ESV_READ }
        );

        const outcomes = await pushManagedObjectsConfig({
          reader: withSchemaFiles({
            [ownerFile]: jsonText({ title: '&{esv.example.name}' }),
          }),
          replaceAll: true,
          state: tenant.state,
        });

        expect(tenant.seen().filter((line) => line.startsWith('PUT'))).toEqual(
          []
        );
        expect(namesOf(stored().objects)).toEqual(['zion_keep']);
        expect(outcomes.every(({ error }) => error !== undefined)).toBe(true);
        // the control: the error as the adapter threw it holds what no outcome may
        expect(reachableTextOf(thrown[0])).toContain(TOKEN);
        expect(reachableTextOf(outcomes)).not.toContain(TOKEN);
        expect(reachableTextOf(outcomes)).not.toContain('Bearer ');
      });

      it('replaces the types and writes the files when the tenant holds the ESVs that a type and a file name, and reads the ESVs once', async () => {
        const { tenant, stored } = managedTenant(
          [type('zion_keep')],
          esvListRoutes(['esv-example-name']),
          { scope: SCOPE_WITH_ESV_READ }
        );

        const outcomes = await pushManagedObjectsConfig({
          reader: readerOf({
            ...folderFiles(
              'zion_a',
              type('zion_a', { note: '&{esv.example.name}' })
            ),
            [ownerFile]: jsonText({ title: '&{esv.example.name}' }),
          }),
          replaceAll: true,
          state: tenant.state,
        });

        expect(outcomes.every(({ error }) => error === undefined)).toBe(true);
        expect(namesOf(stored().objects)).toEqual(['zion_a']);
        expect(tenant.seen().filter((line) => line.startsWith('PUT'))).toEqual([
          PUT_MANAGED,
          PUT_PROPERTY('zion_a', 'owner'),
        ]);
        expect(
          tenant.seen().filter((line) => line.includes('/environment/'))
        ).toHaveLength(2);
      });

      it('does not undo the replacement when the tenant refuses the write of a file of the schema afterwards: the types stay replaced and the file has the error', async () => {
        const { tenant, stored, thrown } = managedTenant([type('zion_keep')], {
          [PUT_PROPERTY('zion_a', 'owner')]: {
            status: 500,
            data: { message: 'answered-500' },
          },
        });

        const outcomes = await pushManagedObjectsConfig({
          reader: withSchemaFiles({}),
          replaceAll: true,
          state: tenant.state,
        });

        expect(namesOf(stored().objects)).toEqual(['zion_a']);
        expect(outcomes.map(({ error }) => error !== undefined)).toEqual([
          false,
          true,
        ]);
        expect(everythingOf(outcomes[1].error)).toContain('500');
        expect(reachableTextOf(thrown.at(-1))).toContain(TOKEN);
        expect(reachableTextOf(outcomes)).not.toContain(TOKEN);
      });

      it('does not look at the files of the schema when a folder is refused: a file of a folder that is fine names an ESV, another folder is refused, and nothing is sent, not even the reads of the ESVs', async () => {
        const { tenant, stored } = managedTenant(
          [type('zion_keep')],
          esvListRoutes([]),
          { scope: SCOPE_WITH_ESV_READ }
        );

        const outcomes = await pushManagedObjectsConfig({
          reader: readerOf({
            ...folderFiles('zion_a', type('zion_a')),
            [ownerFile]: jsonText({ title: '&{esv.example.name}' }),
            ...folderFiles('zion_b', {
              name: 'zion_b',
              onCreate: reference('missing.js'),
            }),
          }),
          replaceAll: true,
          state: tenant.state,
        });

        expect(tenant.seen()).toEqual([]);
        expect(namesOf(stored().objects)).toEqual(['zion_keep']);
        // the folder that is fine and its file have the outcome that nothing was sent, and the other folder has its own error
        expect(outcomes.every(({ error }) => error !== undefined)).toBe(true);
      });
    });
  });

  describe('a pull then a push, with the names that a request cannot carry', () => {
    const NAMES = TYPE_NAMES_THAT_ARE_NOT_ONE_NAME.map(([, name]) => name);
    // every name that is one name although it looks like something else, and one that is plain
    const FINE = [
      'zion_a',
      ...TYPE_NAMES_THAT_ARE_ONE_NAME.map(([, name]) => name),
    ];
    const objects = [
      ...NAMES.map((name) =>
        type(name, {
          schema: { properties: { owner: { type: 'relationship' } } },
        })
      ),
      ...FINE.map((name) =>
        type(name, {
          schema: { properties: { owner: { type: 'relationship' } } },
        })
      ),
    ];
    const mapping = {
      resourceMapping: {
        genericMapping: Object.fromEntries(
          [...NAMES, ...FINE].map((name) => [
            `managed/${name}`,
            {
              properties: {
                owner: {
                  type: 'reference',
                  ldapAttribute: 'fr-idm-reference-owner',
                },
              },
            },
          ])
        ),
      },
    };

    it.each([
      ['without the option', false, false],
      ['with the option', true, false],
      ['without the option, in a replacement', false, true],
      ['with the option, in a replacement', true, true],
    ])(
      'a pull %s leaves out every such type, and every folder that it wrote is pushed back with no refusal',
      async (_label, customRelationships, replaceAll) => {
        const pulling = pullTenant(objects, mapping);
        for (const name of FINE) {
          pulling.route({
            [GET_PROPERTY(name, 'owner')]: { data: { type: 'relationship' } },
          });
        }
        const pulled = await pullManagedObjectsConfig({
          customRelationships,
          state: pulling.state,
        });
        const files = Object.fromEntries(
          pulled.fileSet.files.map(({ path, content }) => [path, content])
        );
        // one routed tenant answers at a time: the second is made when the first has been read
        const pushing = managedTenant([type('zion_keep')]);

        const outcomes = await pushManagedObjectsConfig({
          reader: readerOf(files),
          replaceAll,
          state: pushing.tenant.state,
        });

        expect(pulled.findings.map(({ id }) => id).sort()).toEqual(
          [...NAMES].sort()
        );
        expect(pulled.findings.every(({ kind }) => kind === 'refused')).toBe(
          true
        );
        expect(outcomes.filter(({ error }) => error !== undefined)).toEqual([]);
        expect(
          outcomes
            .filter(({ id }) => !id.includes('/schema/'))
            .map(({ id }) => id)
            .sort()
        ).toEqual([...FINE].sort());
        expect(namesOf(pushing.stored().objects).sort()).toEqual(
          (replaceAll ? [...FINE] : ['zion_keep', ...FINE]).sort()
        );
        expect(Object.keys(files).some((path) => path.includes('%'))).toBe(
          false
        );
        // with the option, the loop that reads the schema of each type reads it for every name that is one name: the file is there,
        // under the name as it is, and no finding is the finding of such a type
        if (customRelationships) {
          for (const name of FINE) {
            expect(Object.keys(files)).toContain(
              `${FOLDER}/${name}/schema/${name}.schema.owner.json`
            );
          }
        }
      }
    );
  });

  describe('a pull then a push', () => {
    it('writes back what was pulled: every type of the golden entities, with its scripts and its relationship schemas, in a merge and in a replacement', async () => {
      const pulled = splitManagedObjectsConfig(entities(), schemaMaps());
      const files = Object.fromEntries(
        pulled.fileSet.files.map(({ path, content }) => [path, content])
      );
      const merged = managedTenant();
      const mergeOutcomes = await pushManagedObjectsConfig({
        reader: readerOf(files),
        state: merged.tenant.state,
      });
      const mergedObjects = merged.stored().objects;
      // one routed tenant answers at a time: the second is made when the first has been read
      const replaced = managedTenant();
      const replaceOutcomes = await pushManagedObjectsConfig({
        reader: readerOf(files),
        replaceAll: true,
        state: replaced.tenant.state,
      });

      expect(mergeOutcomes.every(({ error }) => error === undefined)).toBe(
        true
      );
      expect(replaceOutcomes.every(({ error }) => error === undefined)).toBe(
        true
      );
      expect(mergedObjects).toEqual(replaced.stored().objects);
      // the pull of what was pushed is the file set that was pulled: nothing is added to the files but the newline of each script
      const again = splitManagedObjectsConfig(mergedObjects, schemaMaps());
      expect(again.fileSet).toEqual(pulled.fileSet);
    });
  });
});

describe('the methods of the facade', () => {
  const instance = () => {
    const { tenant, stored } = managedTenant(entities());
    tenant.route({
      [REPO]: { data: repoDs() },
      [GET_PROPERTY('zion_account', 'owner')]: {
        data: relationshipBody('zion_account', 'owner'),
      },
      [GET_PROPERTY('zion_account', 'peer')]: {
        data: relationshipBody('zion_account', 'peer'),
      },
    });
    const library = FrodoLib({
      host: tenant.state.getHost(),
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta(
      tenant.state.getBearerTokenMeta() as never
    );
    return { library, tenant, stored };
  };

  it('pulls with the state of the instance: the one request, and the golden file set but for the schema files', async () => {
    const { library, tenant } = instance();

    const result = await library.idm.managed.schema.pullManagedObjectsConfig();

    expect(tenant.seen()).toEqual([MANAGED]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toHaveLength(2);
  });

  it('passes `customRelationships`: the four requests, and the golden file set', async () => {
    const { library, tenant } = instance();

    const result =
      await library.idm.managed.schema.pullManagedObjectsConfig(true);

    expect(tenant.seen()).toEqual([
      REPO,
      MANAGED,
      GET_PROPERTY('zion_account', 'owner'),
      GET_PROPERTY('zion_account', 'peer'),
    ]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
  });

  it('pushes with the state of the instance, and passes `replaceAll`', async () => {
    const { library, tenant } = instance();
    const files = Object.fromEntries(
      Object.entries(goldenFiles()).filter(
        ([path]) => !path.includes('zion_account')
      )
    );

    await library.idm.managed.schema.pushManagedObjectsConfig(
      readerOf(files),
      true
    );
    expect(tenant.seen()).toEqual([PUT_MANAGED]);
    await library.idm.managed.schema.pushManagedObjectsConfig(readerOf(files));
    expect(tenant.seen().slice(1)).toEqual([
      MANAGED,
      PUT_MANAGED,
      MANAGED,
      PUT_MANAGED,
      MANAGED,
      PUT_MANAGED,
    ]);
  });

  it('takes the reader, the option and a selection and nothing else', () => {
    const { library } = instance();

    expect(library.idm.managed.schema.pushManagedObjectsConfig.length).toBe(3);
    expect(library.idm.managed.schema.pullManagedObjectsConfig.length).toBe(2);
  });

  it('has each of the two methods once on the facade, and no split or merge', () => {
    const names = facadePaths(frodo).filter((path) =>
      /ManagedObjectsConfig$/.test(path)
    );

    expect(names.sort()).toEqual([
      'idm.managed.schema.pullManagedObjectsConfig',
      'idm.managed.schema.pushManagedObjectsConfig',
    ]);
    expect(
      facadePaths(frodo).filter((path) =>
        /(split|merge)ManagedObjectsConfig/.test(path)
      )
    ).toEqual([]);
  });
});

describe('the descriptor of the type', () => {
  it('says what the type is: the places in the lists of the full pull and push, the deployments that have an IDM, and bounded', () => {
    expect(managedObjectsConfigType).toEqual({
      key: 'managed-objects',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 160,
      importOrder: 150,
      volume: 'bounded',
      pull: pullManagedObjectsConfig,
      push: pushManagedObjectsConfig,
      secrets: 'replace',
    });
  });
});
