/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ConfigTypeRegistry.lists
 *
 * The shared suite of the configuration types that have a list of objects, one file for each in one folder: the UI locales,
 * and every type of that shape after them. A type is a ROW of the table below, and every row gets the same tests: the split
 * gives its golden folder byte for byte, and the bytes that the function that the command line writes a file with gives; the
 * check of an id (a table of ids and what each of them is), the findings, the names of the files and their order; the merge
 * reads the `.json` files of the folder and refuses what is not the file of an object of the type; the pull makes the
 * requests that the row lists and gives the golden set; the push makes one write for each file, in the order of the ids, and
 * sends nothing for a file that holds an id that is not the type's; a pull and a push give back what the tenant had, whatever
 * `${` the text holds; and the methods of the facade use the state of their instance. A new type adds a row, a golden folder
 * (`src/test/golden/<key>`) and the tests that are about that type alone (its entities, its recorded requests, its bytes
 * against the command line, its descriptor); it does not copy this suite.
 *
 * A row says what the type is:
 * - `key`, `folder`, `keepsRev`, `prefix`: the key of the type, its folder in the file set, whether its files keep `_rev`, and
 *   what an id starts with (the empty text when it starts with nothing); the golden folder has the name of the key.
 * - `fillsAgain`: whether the write of the type fills a `${NAME}` that the state holds once more (the import of a config entity
 *   does; the update of an internal role writes the text as it is).
 * - `modifiedKeys`: the modified properties that the golden entities hold, which no file may have.
 * - `scope`: the scope that the api of the type checks before it sends a request; a token of another scope sends nothing.
 * - `functions`: the split, the merge, the pull and the push of the type; the facade names and where they are on the facade.
 * - `idOf`, `nameOfId`, `entityFor`: the id of an object for a short name, the name that the file of an id has (without the
 *   folder and the extension), and an object of the type for an id, with the content that the type needs to be written.
 * - `ids`: ids, and what each of them is: `ok` (an object of the type, written), `not-of-type` (the entry is not an object
 *   of the type, which a prefix match can answer with) or `refused` (the id is not an id of the type).
 * - `reasons`: how many reasons for not writing an object the `ids` table holds, each with a message of its own.
 * - `foreignIds`: ids that a file must never push to, whatever the type.
 * - `answerWith`, `pullRequests`, `readFailure`: what the tenant answers to the read of a pull, the requests of a pull, and
 *   the first line of the error of a read that fails.
 * - `putUrlOf`, `bodyOf`: the url of the write of an id, and what a push sends for a file that holds the object.
 * - `textEntity`: an object of the type whose values and a key hold a text, for the round trip of the texts that hold `${`.
 *
 * Hermetic: made-up data, no tenant, no recording; the golden folders are read, nothing is written.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { jest } from '@jest/globals';
import { type AxiosRequestConfig } from 'axios';
import { type IdObjectSkeletonInterface } from '../api/ApiTypes';
import { FrodoLib } from '../lib/FrodoLib';
import { resolveCapabilityMeta } from '../mcp/CapabilityMetadata';
import { type State } from '../shared/State';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  answer,
  axiosTenant,
  chainOf,
  countingReader,
  everythingOf,
  FILL_NAMES,
  FILL_SECRET,
  FILL_SECRET_START,
  holdFillValues,
  HOST,
  IDM_SCOPE,
  newState,
  notOneJsonValue,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
  seen,
  textsThatFailAfterTheFill,
} from '../test/utils/FileSetTestKit';
import { saveJsonToFile } from '../utils/ExportImportUtils';
import { nameInFolder } from '../utils/FileSetPathUtils';
import {
  compareOrdinal,
  createMemoryFileSetReader,
  type FileSetReader,
} from '../utils/FileSetUtils';
import { getHelpMetadata } from '../utils/HelpUtils';
import { FrodoError } from './FrodoError';
import {
  mergeLocalesConfig,
  pullLocalesConfig,
  pushLocalesConfig,
  splitLocalesConfig,
} from './IdmConfigOps';
import { type ListRead } from './internal/FileSetEngine';
import {
  mergeInternalRolesConfig,
  pullInternalRolesConfig,
  pushInternalRolesConfig,
  splitInternalRolesConfig,
} from './InternalRoleOps';
import {
  type PullFinding,
  type PullResult,
  type PushOutcome,
} from './OpsTypes';

afterEach(restoreAdapter);

const GOLDEN_ROOT = fileURLToPath(new URL('../test/golden', import.meta.url));
const IDM_URL = 'https://openam-matrix.example.com/openidm';
const CONFIG_URL = `${IDM_URL}/config`;

/** What a check of an id finds, as a row says it. */
type Verdict = 'ok' | PullFinding['kind'];

/** The functions of a type. */
type Functions = {
  split(entities: unknown[]): PullResult;
  merge(arguments_: {
    reader: FileSetReader;
    state: State;
  }): Promise<ListRead[]>;
  pull(arguments_: { state: State }): Promise<PullResult>;
  push(arguments_: {
    reader: FileSetReader;
    state: State;
  }): Promise<PushOutcome[]>;
};

/** The library, as a caller of the facade has it. */
type Library = ReturnType<typeof FrodoLib>;

/** One type of the table. */
type Row = {
  key: string;
  folder: string;
  keepsRev: boolean;
  fillsAgain: boolean;
  prefix: string;
  modifiedKeys: string[];
  scope: string;
  functions: Functions;
  facade: {
    pull: string;
    push: string;
    pullSignature: string;
    pushSignature: string;
    pullId: string;
    pushId: string;
    call: (library: Library) => {
      pull(): Promise<PullResult>;
      push(reader: FileSetReader): Promise<PushOutcome[]>;
    };
  };
  idOf: (name: string) => string;
  nameOfId: (id: string) => string;
  entityFor: (
    id: string,
    more?: Record<string, unknown>
  ) => Record<string, unknown>;
  ids: [string, Verdict][];
  reasons: number;
  foreignIds: string[];
  answerWith: (entities: unknown[]) => AxiosRequestConfig[];
  pullRequests: string[];
  readFailure: string;
  putUrlOf: (id: string) => string;
  bodyOf: (file: Record<string, unknown>) => Record<string, unknown>;
  textEntity: (text: string) => Record<string, unknown>;
};

/** A privilege of a role that is written, which the tests of an internal role put into the objects that they make. */
const PRIVILEGE = {
  accessFlags: [],
  actions: [],
  name: 'Sample privilege',
  path: 'managed/alpha_user',
  permissions: ['VIEW'],
};

/** The table. A type of the library adds a row here. */
const ROWS: Row[] = [
  {
    key: 'locales',
    folder: 'locales',
    keepsRev: true,
    fillsAgain: true,
    prefix: 'uilocale/',
    modifiedKeys: [
      'lastChanged',
      'modifiedDate',
      'createdDate',
      'lastModifiedBy',
      'creationDate',
    ],
    scope: IDM_SCOPE,
    functions: {
      split: splitLocalesConfig,
      merge: mergeLocalesConfig,
      pull: pullLocalesConfig,
      push: pushLocalesConfig,
    },
    facade: {
      pull: 'pullLocalesConfig',
      push: 'pushLocalesConfig',
      pullSignature: 'pullLocalesConfig(): Promise<PullResult>',
      pushSignature:
        'pushLocalesConfig(reader: FileSetReader): Promise<PushOutcome[]>',
      pullId: 'idm.config.pullLocalesConfig',
      pushId: 'idm.config.pushLocalesConfig',
      call: (library) => ({
        pull: () => library.idm.config.pullLocalesConfig(),
        push: (reader) => library.idm.config.pushLocalesConfig(reader),
      }),
    },
    idOf: (name) => `uilocale/${name}`,
    nameOfId: (id) => id.slice('uilocale/'.length),
    entityFor: (id, more = {}) => ({ _id: id, ...more }),
    ids: [
      ['uilocale/fr', 'ok'],
      ['uilocale/en-US', 'ok'],
      ['uilocale/a:b', 'ok'],
      ['uilocale/Login:SSO', 'ok'],
      ['uilocale/é', 'ok'],
      ['uilocale/..foo', 'ok'],
      ['uilocale/a b', 'ok'],
      ['uilocale', 'not-of-type'],
      ['uilocalefoo/x', 'not-of-type'],
      ['access', 'not-of-type'],
      ['ui/configuration', 'not-of-type'],
      ['uilocale/a/b', 'refused'],
      ['uilocale/..', 'refused'],
      ['uilocale/.', 'refused'],
      ['uilocale/', 'refused'],
      ['uilocale//', 'refused'],
      ['uilocale/x?y', 'refused'],
      ['uilocale/x#y', 'refused'],
      ['uilocale/a%2f', 'refused'],
      ['uilocale/a\\b', 'refused'],
      ['uilocale/fr ', 'refused'],
      ['uilocale/ fr', 'refused'],
      ['uilocale/a\tb', 'refused'],
      ['uilocale/x${y}', 'refused'],
    ],
    reasons: 3,
    foreignIds: [
      'access',
      'ui/configuration',
      'uilocale/a/b',
      '../managed/alpha_user',
      '../../am/json/realms/root/users/x',
      'uilocale/..',
      'uilocale/.',
      'uilocale',
      'uilocale/',
      'uilocale/x?_action=y',
      'uilocale/a%2fb',
      'uilocale/a\\b',
      'managed/alpha_user',
    ],
    answerWith: (entities) => answer({ data: { result: entities } }),
    pullRequests: [`GET ${CONFIG_URL}?_queryFilter=_id%20sw%20'uilocale'`],
    readFailure: 'Error reading config entities by type',
    putUrlOf: (id) => `${CONFIG_URL}/${id}`,
    bodyOf: (file) => file,
    textEntity: (text) => ({
      _id: 'uilocale/fr',
      _rev: '1-a',
      login: { overrides: { Label: text, [`key ${text}`]: text } },
    }),
  },
  {
    key: 'internal-roles',
    folder: 'internal-roles',
    keepsRev: true,
    fillsAgain: false,
    prefix: '',
    modifiedKeys: [],
    scope: IDM_SCOPE,
    functions: {
      split: splitInternalRolesConfig,
      merge: mergeInternalRolesConfig,
      pull: pullInternalRolesConfig,
      push: pushInternalRolesConfig,
    },
    facade: {
      pull: 'pullInternalRolesConfig',
      push: 'pushInternalRolesConfig',
      pullSignature: 'pullInternalRolesConfig(): Promise<PullResult>',
      pushSignature:
        'pushInternalRolesConfig(reader: FileSetReader): Promise<PushOutcome[]>',
      pullId: 'role.pullInternalRolesConfig',
      pushId: 'role.pushInternalRolesConfig',
      call: (library) => ({
        pull: () => library.role.pullInternalRolesConfig(),
        push: (reader) => library.role.pushInternalRolesConfig(reader),
      }),
    },
    idOf: (name) => name,
    nameOfId: (id) => id,
    // the file of a role is named after its name: a test role has the name of its id
    entityFor: (id, more = {}) => ({
      _id: id,
      name: id,
      privileges: [PRIVILEGE],
      ...more,
    }),
    ids: [
      ['fr', 'ok'],
      ['en-US', 'ok'],
      ['a:b', 'ok'],
      ['Login:SSO', 'ok'],
      ['é', 'ok'],
      ['..foo', 'ok'],
      ['a b', 'ok'],
      ['6b1c2d3e-4f50-4a61-8b72-9c83d0e1f2a3', 'ok'],
      ['openidm-sample-admin', 'ok'],
      ['a/b', 'refused'],
      ['..', 'refused'],
      ['.', 'refused'],
      ['//', 'refused'],
      ['x?y', 'refused'],
      ['x#y', 'refused'],
      ['a%2f', 'refused'],
      ['a\\b', 'refused'],
      ['fr ', 'refused'],
      [' fr', 'refused'],
      ['a\tb', 'refused'],
      ['x${y}', 'refused'],
    ],
    reasons: 2,
    foreignIds: [
      '../managed/alpha_user',
      '../../am/json/realms/root/users/x',
      '..',
      '.',
      'a/b',
      'x?_action=y',
      'a%2fb',
      'a\\b',
      'managed/alpha_user',
      'internal/role/x',
    ],
    answerWith: (entities) =>
      answer({
        data: {
          result: entities,
          resultCount: entities.length,
          pagedResultsCookie: null,
        },
      }),
    pullRequests: [
      `GET ${IDM_URL}/internal/role?_queryFilter=true&_pageSize=1000&_fields=condition,description,name,privileges,temporalConstraints`,
    ],
    readFailure: 'Error reading internal roles',
    putUrlOf: (id) => `${IDM_URL}/internal/role/${id}`,
    // the write leaves out `_rev` and `_provider`, and a list of temporal constraints that is empty
    bodyOf: (file) => {
      const { _rev, _provider, ...body } = file;
      void [_rev, _provider];
      if (
        Array.isArray(body.temporalConstraints) &&
        body.temporalConstraints.length === 0
      ) {
        delete body.temporalConstraints;
      }
      return body;
    },
    textEntity: (text) => ({
      _id: 'sample-role',
      _rev: '1-a',
      name: 'sample-role',
      description: text,
      [`key ${text}`]: text,
      privileges: [{ ...PRIVILEGE, name: text }],
    }),
  },
];

/** The value that no message, outcome or output may ever show. */
const SENTINEL = 'zz-sentinel-9f3a';

/** The text of a file that holds an object with the id, as a push reads it. */
const fileOf = (id: unknown, more: Record<string, unknown> = {}): string =>
  JSON.stringify({ _id: id, ...more });

/** A copy of a JSON value with a function applied to every text in it, the keys of an object included. */
function mapTexts(
  value: unknown,
  change: (text: string) => string
): Record<string, unknown> {
  if (typeof value === 'string') return change(value) as never;
  if (Array.isArray(value))
    return value.map((item) => mapTexts(item, change)) as never;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        change(key),
        mapTexts(item, change),
      ])
    );
  }
  return value as never;
}

/** The messages of an error and of every error in it, one text. */
const messagesOf = (error: unknown): string =>
  chainOf(error)
    .map((e) => (e as Error).message)
    .join(' | ');

/** A reader whose listing is in the reverse of the order of the paths: the listing of a reader is in its own order. */
function reversedReader(files: Record<string, string>): FileSetReader {
  const inner = readerOf(files);
  return {
    async listDirectory(path) {
      return (await inner.listDirectory(path))?.reverse();
    },
    readFile: (path) => inner.readFile(path),
  };
}

/** Whether a text of a message may hold an id because the rule itself holds it: the prefix, or the names `.` and `..`. */
const inTheRule = (row: Row, id: string): boolean =>
  id === '' || /^\.{1,2}$/.test(id) || row.prefix.includes(id);

/** The entities of the golden folder of a row, as a tenant answers with them. */
const entitiesOf = (row: Row): IdObjectSkeletonInterface[] =>
  JSON.parse(readFileSync(join(GOLDEN_ROOT, row.key, 'entities.json'), 'utf8'));

/** The golden files of a row, by path in the file set. */
function goldenFilesOf(row: Row): Record<string, string> {
  const folder = join(GOLDEN_ROOT, row.key, 'files', row.folder);
  return Object.fromEntries(
    readdirSync(folder)
      .sort()
      .map((name) => [
        `${row.folder}/${name}`,
        readFileSync(join(folder, name), 'utf8'),
      ])
  );
}

/** The ids that the golden files hold, in the order of the ids. */
const goldenIdsOf = (row: Row): string[] =>
  Object.values(goldenFilesOf(row))
    .map((text) => JSON.parse(text)._id as string)
    .sort();

/** What the command line writes for an object: the call that its pull makes, `_rev` as the type keeps it, no envelope. */
function writtenByTheCommandLine(row: Row, data: object): string {
  const folder = mkdtempSync(join(tmpdir(), 'file-set-list-'));
  try {
    const file = join(folder, `${row.folder}/x.json`);
    saveJsonToFile({
      data,
      filename: file,
      includeMeta: false,
      keepRev: row.keepsRev,
      state: newState(),
    });
    return readFileSync(file, 'utf8');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The names of the files that a split of these entities gives, in the order of the set. */
const pathsOf = (result: PullResult): string[] =>
  result.fileSet.files.map((file) => file.path);

describe.each(ROWS)('the type with a list of objects $key', (row) => {
  const golden = join(GOLDEN_ROOT, row.key);
  const { functions: fns } = row;
  const pathOfId = (id: string): string =>
    `${row.folder}/${nameInFolder(row.nameOfId(id))}.json`;
  /** The split of one entry, plus a good object that must come out whatever the entry is. */
  const splitOne = (entry: unknown) =>
    fns.split([entry, row.entityFor(row.idOf('zz'), { text: 'kept' })]);
  const goodPath = `${row.folder}/zz.json`;

  describe('the split', () => {
    it('gives the golden file set, byte for byte: the files at their paths and the folder owned', () => {
      const result = fns.split(entitiesOf(row));

      expect(goldenDifferences(result.fileSet, golden)).toEqual([]);
      expect(result.findings).toEqual([]);
      expect(Object.keys(result).sort()).toEqual(['fileSet', 'findings']);
      expect(result.fileSet.ownedFolders).toEqual([row.folder]);
    });

    it('keeps `_rev` where the type keeps it, and has none for an object that has none', () => {
      const files = fns.split(entitiesOf(row)).fileSet.files;
      const written = files.map((file) => JSON.parse(file.content));
      const given = entitiesOf(row);

      expect(written.length).toBeGreaterThan(0);
      for (const object of written) {
        const entity = given.find((e) => e._id === object._id);
        expect(Object.keys(object).includes('_rev')).toBe(
          row.keepsRev && entity?._rev !== undefined
        );
        if (row.keepsRev) expect(object._rev).toBe(entity?._rev);
      }
    });

    it('leaves the modified properties out at every depth', () => {
      const text = JSON.stringify(entitiesOf(row));
      for (const key of row.modifiedKeys) {
        expect(text).toContain(`"${key}"`);
      }

      for (const file of fns.split(entitiesOf(row)).fileSet.files) {
        for (const key of row.modifiedKeys) {
          expect(file.content).not.toContain(`"${key}"`);
        }
      }
    });

    it('writes the keys in order at every depth, a list keeps its order, two spaces of indentation and one newline at the end', () => {
      const sorted = (value: unknown): unknown =>
        Array.isArray(value)
          ? value.map(sorted)
          : value !== null && typeof value === 'object'
            ? Object.fromEntries(
                Object.keys(value)
                  .sort()
                  .map((key) => [
                    key,
                    sorted((value as Record<string, unknown>)[key]),
                  ])
              )
            : value;

      for (const { content } of fns.split(entitiesOf(row)).fileSet.files) {
        const parsed = JSON.parse(content);

        expect(content).toBe(`${JSON.stringify(sorted(parsed), null, 2)}\n`);
        expect(content.endsWith('}\n')).toBe(true);
        expect(content.endsWith('\n\n')).toBe(false);
      }
    });

    it('escapes the `${` of a text, so that a push does not take it for a placeholder', () => {
      const text = JSON.stringify(entitiesOf(row));
      expect(text).toContain('${');

      for (const { content } of fns.split(entitiesOf(row)).fileSet.files) {
        expect(content).not.toMatch(/[^\\]\$\{/);
      }
      expect(
        fns
          .split(entitiesOf(row))
          .fileSet.files.map((file) => file.content)
          .join('')
      ).toContain('\\\\${');
    });

    it('writes the text that is not ASCII as it is, with no escape for it', () => {
      const text = JSON.stringify(entitiesOf(row));
      const letters = [...new Set(text.match(/[^\x00-\x7f]/g) ?? [])];
      const content = fns
        .split(entitiesOf(row))
        .fileSet.files.map((file) => file.content)
        .join('');

      expect(letters.length).toBeGreaterThan(0);
      for (const letter of letters) expect(content).toContain(letter);
      expect(content).not.toMatch(
        /(?<!\\)(?:\\\\)*\\u(?!00[01][0-9a-fA-F])[0-9a-fA-F]{4}/
      );
    });

    describe('against the file that the command line writes', () => {
      it('gives the bytes of `saveJsonToFile` with `_rev` as the type keeps it, for an object without a `${`', () => {
        let compared = 0;
        for (const entity of entitiesOf(row)) {
          const given = JSON.parse(
            JSON.stringify(entity).replace(/\$\{([^}]*)\}/g, '$1')
          );

          const [file] = fns.split([given]).fileSet.files;

          if (file === undefined) continue;
          compared += 1;
          expect(file.content).toBe(writtenByTheCommandLine(row, given));
        }
        expect(compared).toBeGreaterThan(0);
      });

      it('gives a file that is a fixed point of the command line: the file, read and split again, is the file', () => {
        for (const [path, text] of Object.entries(goldenFilesOf(row))) {
          // the file holds `\${` for a `${`, and the pull of the tenant's answer escapes the `${` of that text again
          const read = JSON.parse(text.replaceAll('\\\\${', '${'));

          expect(fns.split([read]).fileSet.files).toEqual([
            { path, content: text },
          ]);
        }
      });
    });

    describe('the id of an object', () => {
      it.each(row.ids)(
        'sorts %j as %s: a file for an id of the type, a finding for any other, and the good object next to it is written',
        (id, verdict) => {
          const result = splitOne(row.entityFor(id, { text: 'x' }));
          const paths = pathsOf(result);

          expect(paths).toContain(goodPath);
          if (verdict === 'ok') {
            expect(paths).toEqual([pathOfId(id), goodPath].sort());
            expect(result.findings).toEqual([]);
          } else {
            expect(paths).toEqual([goodPath]);
            expect(result.findings).toEqual([
              { kind: verdict, id, message: expect.any(String) },
            ]);
          }
        }
      );

      it('says why in one message for each reason, and never with the id in it', () => {
        const messages = new Set<string>();
        for (const [id, verdict] of row.ids) {
          if (verdict === 'ok') continue;
          const [finding] = splitOne(row.entityFor(id, { text: 'x' })).findings;
          messages.add(finding.message);
        }

        // the table has the reasons that the row says (the id does not start with the prefix, it is not the prefix and one
        // name, it holds `${`); an id in a message would make a message for each id
        expect(messages.size).toBe(row.reasons);
        for (const message of messages) {
          for (const [id] of row.ids) {
            if (id.length > 12) expect(message).not.toContain(id);
          }
        }
      });
    });

    describe('an entry that is not an object that holds an id that is a text', () => {
      it.each([
        ['an object with no `_id`', {}],
        ['null', null],
        ['a text', 'some text'],
        ['a number', 5],
        ['a list', [{ _id: 'x' }]],
        ['an `_id` that is a number', { _id: 5 }],
        ['an `_id` that is empty', { _id: '' }],
      ])(
        'is an `unreadable` finding with no id, and the good object is written: %s',
        (_name, entry) => {
          const result = splitOne(entry);

          expect(result.findings).toEqual([
            { kind: 'unreadable', message: expect.any(String) },
          ]);
          expect(pathsOf(result)).toEqual([goodPath]);
        }
      );
    });

    describe('two objects that would be one file', () => {
      it('keeps the id that sorts first, and says so for the other, whatever order the tenant answers in', () => {
        const upper = row.entityFor(row.idOf('FR'));
        const lower = row.entityFor(row.idOf('fr'));
        for (const answered of [
          [lower, upper],
          [upper, lower],
        ]) {
          const result = fns.split(answered);

          expect(pathsOf(result)).toEqual([`${row.folder}/FR.json`]);
          expect(result.findings).toEqual([
            {
              kind: 'collision',
              id: row.idOf('fr'),
              firstId: row.idOf('FR'),
              message: expect.any(String),
            },
          ]);
        }
      });

      it('treats a name that is the same on a file system that ignores the form of Unicode as one name', () => {
        const composed = row.idOf('é');
        const decomposed = row.idOf('é');

        const result = fns.split([
          row.entityFor(decomposed),
          row.entityFor(composed),
        ]);

        // the composed form sorts after the decomposed one (`e` is before `é`), so the decomposed id keeps the name
        expect(result.fileSet.files).toHaveLength(1);
        expect(result.findings).toHaveLength(1);
        expect(result.findings[0]).toMatchObject({
          kind: 'collision',
          id: composed,
          firstId: decomposed,
        });
      });

      it('keeps the first of two entries that hold one id, and says so', () => {
        const result = fns.split([
          row.entityFor(row.idOf('fr'), { n: 1 }),
          row.entityFor(row.idOf('fr'), { n: 2 }),
        ]);

        expect(JSON.parse(result.fileSet.files[0].content).n).toBe(1);
        expect(result.findings).toEqual([
          {
            kind: 'collision',
            id: row.idOf('fr'),
            firstId: row.idOf('fr'),
            message: expect.any(String),
          },
        ]);
      });
    });

    it('gives the findings in one order: the entries that have no id as they came, then the others by id', () => {
      const refused = row.ids.find(([, verdict]) => verdict === 'refused');
      const notOfType = row.ids.find(
        ([, verdict]) => verdict === 'not-of-type'
      );
      const others: [PullFinding['kind'], string][] = [
        ['collision', row.idOf('fr')],
        ['refused', (refused as [string, Verdict])[0]],
        ...(notOfType
          ? [['not-of-type', notOfType[0]] as [PullFinding['kind'], string]]
          : []),
      ];

      const result = fns.split([
        {},
        row.entityFor((refused as [string, Verdict])[0]),
        ...(notOfType ? [row.entityFor(notOfType[0])] : []),
        row.entityFor(row.idOf('fr')),
        row.entityFor(row.idOf('FR')),
        5,
      ]);

      expect(
        result.findings.map((finding) => [finding.kind, finding.id])
      ).toEqual([
        ['unreadable', undefined],
        ['unreadable', undefined],
        ...others.sort((a, b) => compareOrdinal(a[1], b[1])),
      ]);
    });

    describe('the names of the files', () => {
      it.each([
        ['a:b', 'a:b'],
        ['Login:SSO', 'Login:SSO'],
        ['en-US', 'en-US'],
        ['a b', 'a b'],
        ['..foo', '..foo'],
        ['ABC:x', 'ABC%3Ax'],
      ])('names the file of %s %s, as the command line does', (name, file) => {
        expect(pathsOf(fns.split([row.entityFor(row.idOf(name))]))).toEqual([
          `${row.folder}/${file}.json`,
        ]);
      });

      it.each([
        ['a'.repeat(300), `${'a'.repeat(241)}~e8722168`],
        ['a'.repeat(250), 'a'.repeat(250)],
        ['é'.repeat(200), `${'é'.repeat(120)}~bf52c47b`],
        ['😀'.repeat(70), `${'😀'.repeat(60)}~4a62e2af`],
      ])(
        'gives a name that does not fit the shortened name of the table of the rule (%#), and a name that fits stays as it is',
        (name, expected) => {
          const result = fns.split([row.entityFor(row.idOf(name))]);

          expect(result.findings).toEqual([]);
          expect(pathsOf(result)).toEqual([`${row.folder}/${expected}.json`]);
        }
      );

      it('keeps the id of an object in its file, which is the only place that a push reads it from', () => {
        const id = row.idOf('a'.repeat(300));

        const { files } = fns.split([row.entityFor(id, { text: 'x' })]).fileSet;

        expect(JSON.parse(files[0].content)._id).toBe(id);
      });
    });

    it('gives the same files and findings whatever order the tenant answers in', () => {
      const forward = fns.split(entitiesOf(row));
      const reversed = fns.split([...entitiesOf(row)].reverse());

      expect(reversed).toEqual(forward);
      expect(pathsOf(forward)).toEqual([...pathsOf(forward)].sort());
      expect(pathsOf(forward).length).toBeGreaterThan(1);
    });

    it('owns the folder when the tenant has no object, and when it has none that can be written', () => {
      expect(fns.split([])).toEqual({
        fileSet: { files: [], ownedFolders: [row.folder] },
        findings: [],
      });
      const none = fns.split([{}, null]);
      expect(none.fileSet).toEqual({ files: [], ownedFolders: [row.folder] });
      expect(none.findings).toHaveLength(2);
    });

    it('does not change what it is given, and shares nothing with it', () => {
      const given = entitiesOf(row);
      const before = JSON.stringify(given);

      const result = fns.split(given);

      expect(JSON.stringify(given)).toBe(before);
      given[0]._id = 'changed';
      expect(JSON.parse(result.fileSet.files[0].content)._id).not.toBe(
        'changed'
      );
    });
  });

  describe('the merge', () => {
    const merge = (files: Record<string, string>, state = newState()) =>
      fns.merge({ reader: readerOf(files), state });
    const path = (name: string): string => `${row.folder}/${name}.json`;

    it('reads the `.json` files of the folder, in the order of their paths, and nothing else', async () => {
      const golden = goldenFilesOf(row);
      const { reader, asked } = countingReader({
        ...golden,
        [path('notes').replace('.json', '.md')]: 'notes',
        [`${row.folder}/.DS_Store`]: 'junk',
        [`${row.folder}/zz.json.bak`]: fileOf(row.idOf('bak')),
        [`${row.folder}/old.json/ko.json`]: fileOf(row.idOf('old')),
        [`${row.folder}/archive/en.json`]: fileOf(row.idOf('archive')),
        'other/x.json': fileOf(row.idOf('other')),
      });

      const reads = await fns.merge({ reader, state: newState() });

      expect(asked.listed).toEqual([row.folder]);
      expect(asked.read).toEqual(Object.keys(golden));
      expect(reads.map((read) => read.path)).toEqual(Object.keys(golden));
      expect(reads.map((read) => read.id)).toEqual(
        Object.keys(golden).map((p) => JSON.parse(golden[p])._id)
      );
      expect(reads.every((read) => read.error === undefined)).toBe(true);
    });

    it('puts the escaped `${` back as text, and fills a placeholder that the state has a value for', async () => {
      const state = newState();
      state.setEnv('SAMPLE_USER', 'Ada');
      const text = JSON.stringify({
        _id: row.idOf('en'),
        escaped: 'Hi \\${KEPT_AS_TEXT}',
        filled: 'Hi ${SAMPLE_USER}',
      });

      const [read] = await merge({ [path('en')]: text }, state);

      expect(read.error).toBeUndefined();
      expect(read.object).toMatchObject({
        escaped: 'Hi ${KEPT_AS_TEXT}',
        filled: 'Hi Ada',
      });
    });

    it('takes the id from the content of the file, never from its name', async () => {
      const reads = await merge({
        [path('whatever-at-all')]: fileOf(row.idOf('fr'), { a: 1 }),
        [path('uilocale-ko')]: fileOf(row.idOf('en')),
      });

      expect(reads.map((read) => [read.id, read.path])).toEqual([
        [row.idOf('en'), path('uilocale-ko')],
        [row.idOf('fr'), path('whatever-at-all')],
      ]);
    });

    describe('an id that is not one of the type', () => {
      it.each(row.foreignIds)(
        'is refused for the file that holds %j, with the path of the file and not the id',
        async (id) => {
          const reads = await merge({ [path('x')]: fileOf(id) });

          expect(reads).toHaveLength(1);
          expect(reads[0].id).toBe(path('x'));
          expect(reads[0].object).toBeUndefined();
          const message = messagesOf(reads[0].error);
          expect(message).toContain(path('x'));
          if (!inTheRule(row, id)) expect(message).not.toContain(id);
        }
      );

      it.each([
        ['has no `_id`', '{}'],
        ['holds an `_id` that is a number', '{"_id":5}'],
        ['holds an `_id` that is empty', '{"_id":""}'],
        ['holds `null`', 'null'],
        ['holds a list', '[{"_id":"x"}]'],
        ['is not JSON', '{"_id":'],
      ])('is refused for a file that %s', async (_name, text) => {
        const reads = await merge({ [path('x')]: text });

        expect(reads).toHaveLength(1);
        expect(reads[0].id).toBe(path('x'));
        expect(reads[0].error).toBeInstanceOf(Error);
      });
    });

    it('refuses an `_id` that holds `${`, whether or not the state has a value for the name, and never shows a value', async () => {
      const withValue = newState();
      withValue.setEnv('OBJECT_NAME', SENTINEL);
      const text = fileOf(row.idOf('${OBJECT_NAME}'));

      for (const state of [newState(), withValue]) {
        const [read] = await merge({ [path('x')]: text }, state);

        expect(read.id).toBe(path('x'));
        expect(read.error).toBeInstanceOf(Error);
        expect(everythingOf(read.error)).not.toContain(SENTINEL);
        expect(messagesOf(read.error)).toContain('placeholder opener');
      }
    });

    it('refuses the later file of two that hold one id, in the order of the paths, whatever order the reader lists them in', async () => {
      const files = {
        [path('b')]: fileOf(row.idOf('fr'), { from: 'b' }),
        [path('a')]: fileOf(row.idOf('fr'), { from: 'a' }),
        [path('c')]: fileOf(row.idOf('ko')),
      };

      for (const reader of [readerOf(files), reversedReader(files)]) {
        const reads = await fns.merge({ reader, state: newState() });

        expect(reads.map((read) => read.id)).toEqual([
          row.idOf('fr'),
          path('b'),
          row.idOf('ko'),
        ]);
        expect(reads[0].object).toMatchObject({ from: 'a' });
        expect(messagesOf(reads[1].error)).toContain(path('a'));
        expect(messagesOf(reads[1].error)).not.toContain(row.idOf('fr'));
      }
    });

    it('takes two ids that differ in case for two ids: the comparison is exact', async () => {
      const reads = await merge({
        [path('a')]: fileOf(row.idOf('FR')),
        [path('b')]: fileOf(row.idOf('fr')),
      });

      expect(reads.map((read) => read.id)).toEqual([
        row.idOf('FR'),
        row.idOf('fr'),
      ]);
      expect(reads.every((read) => read.error === undefined)).toBe(true);
    });

    it('refuses a file whose id a placeholder changes: a member name that is filled with `_id` does not retarget the push', async () => {
      const state = newState();
      state.setEnv('MEMBER', '_id');
      state.setEnv('INJECTED', row.idOf('other'));

      const reads = await merge(
        {
          [path('x')]:
            `{"_id":${JSON.stringify(row.idOf('a'))},"\${MEMBER}":"\${INJECTED}"}`,
        },
        state
      );

      expect(reads).toHaveLength(1);
      expect(reads[0].id).toBe(path('x'));
      expect(messagesOf(reads[0].error)).toContain(
        'holds a placeholder in the name of a member'
      );
      expect(everythingOf(reads[0].error)).not.toContain(row.idOf('other'));
    });

    it('takes a placeholder without quotes for a value, and refuses one that makes the `_id`', async () => {
      const state = newState();
      state.setEnv('COUNT', '1');
      state.setEnv('WHOLE_ID', JSON.stringify(row.idOf('ko')));

      const reads = await merge(
        {
          [path('x')]: `{"_id":${JSON.stringify(row.idOf('a'))},"x":\${COUNT}}`,
          [path('y')]: '{"_id":${WHOLE_ID}}',
        },
        state
      );

      expect(reads.map((read) => read.id)).toEqual([row.idOf('a'), path('y')]);
      expect(reads[0]).toMatchObject({ object: { x: 1 } });
      expect(messagesOf(reads[1].error)).toContain('its placeholders changed');
    });

    it('does not stop at a file that the reader cannot read: it is the result of its own, with the cause, and the others are read', async () => {
      const inner = readerOf({
        [path('a')]: fileOf(row.idOf('fr')),
        [path('b')]: fileOf(row.idOf('ko')),
      });
      const reader: FileSetReader = {
        listDirectory: (p) => inner.listDirectory(p),
        async readFile(p) {
          if (p === path('a')) throw new Error('sample read failure');
          return inner.readFile(p);
        },
      };

      const reads = await fns.merge({ reader, state: newState() });

      expect(reads.map((read) => read.id)).toEqual([path('a'), row.idOf('ko')]);
      expect(messagesOf(reads[0].error)).toContain('Error reading file');
      expect(messagesOf(reads[0].error)).toContain('sample read failure');
    });

    it('does not stop at a file that cannot be used: the others are read', async () => {
      const reads = await merge({
        [path('a')]: '{"_id":',
        [path('b')]: fileOf(row.foreignIds[0]),
        [path('c')]: fileOf(row.idOf('fr')),
        [path('d')]:
          `{"_id":${JSON.stringify(row.idOf('ko'))},"text":"\${NOT_SET}"}`,
        [path('e')]: fileOf(row.idOf('en')),
      });

      expect(reads.map((read) => read.id)).toEqual([
        path('a'),
        path('b'),
        row.idOf('fr'),
        path('d'),
        row.idOf('en'),
      ]);
      // a placeholder that has no value fails the one file, and names the placeholder
      expect(messagesOf(reads[3].error)).toContain('NOT_SET');
    });

    it('gives no file for a folder that is not there, and none for an empty one', async () => {
      expect(await merge({ 'other/x.json': fileOf(row.idOf('fr')) })).toEqual(
        []
      );
      const empty = createMemoryFileSetReader({
        files: [],
        ownedFolders: [row.folder],
      });
      expect(await fns.merge({ reader: empty, state: newState() })).toEqual([]);
    });

    it('rejects when the reader cannot list the folder: nothing can be read then', async () => {
      const reader: FileSetReader = {
        async listDirectory() {
          throw new Error('no access');
        },
        readFile: async () => undefined,
      };

      const error = await fns
        .merge({ reader, state: newState() })
        .catch((e) => e);

      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe(`Error listing the folder ${row.folder}`);
    });
  });

  describe.each(['state', 'environment'] as const)(
    'a file that is not JSON once its placeholders are filled, with the values in the %s',
    (mode) => {
      // V8 puts a window of the text that failed into the message of its parse error, the whole text when it is short, and the text
      // is the one after the fill: a value of the state or of the process would be in the error of the file, its causes and its stack
      let restore: () => void = () => undefined;
      afterEach(() => restore());
      const path = (name: string): string => `${row.folder}/${name}.json`;
      const members = `"_id":${JSON.stringify(row.idOf('a'))},`;
      const parserErrors = (error: unknown): unknown[] =>
        chainOf(error).filter((e) => e instanceof SyntaxError);

      it.each(textsThatFailAfterTheFill(members))(
        'fails only the file that is $name, names it, and shows no part of the value in the merge',
        async ({ text }) => {
          const state = newState();
          restore = holdFillValues(state, mode);

          const reads = await fns.merge({
            reader: readerOf({
              [path('x')]: text,
              [path('y')]: fileOf(row.idOf('fr')),
            }),
            state,
          });

          expect(reads.map((read) => read.id)).toEqual([
            path('x'),
            row.idOf('fr'),
          ]);
          expect(reads[0].error).toBeInstanceOf(FrodoError);
          expect(reads[0].error?.message).toBe(notOneJsonValue(path('x')));
          expect(everythingOf(reads[0].error)).not.toContain(FILL_SECRET_START);
          expect(parserErrors(reads[0].error)).toEqual([]);
          expect(reads[1].error).toBeUndefined();
        }
      );

      it.each(textsThatFailAfterTheFill(members))(
        'sends nothing for the file that is $name, and shows no part of the value in the outcome',
        async ({ text }) => {
          const state = newState();
          restore = holdFillValues(state, mode);
          const requests = answer({ data: {} });

          const outcomes = await fns.push({
            reader: readerOf({
              [path('x')]: text,
              [path('y')]: fileOf(row.idOf('fr')),
            }),
            state,
          });

          const failed = outcomes.find(
            (outcome) => outcome.id === path('x')
          ) as PushOutcome;
          expect(outcomes.map((outcome) => outcome.id).sort()).toEqual(
            [path('x'), row.idOf('fr')].sort(compareOrdinal)
          );
          expect(
            seen(requests).map(({ method, url }) => `${method} ${url}`)
          ).toEqual([`PUT ${row.putUrlOf(row.idOf('fr'))}`]);
          expect(failed.error).toBeInstanceOf(FrodoError);
          expect(messagesOf(failed.error)).toContain(
            notOneJsonValue(path('x'))
          );
          expect(everythingOf(failed.error)).not.toContain(FILL_SECRET_START);
          expect(parserErrors(failed.error)).toEqual([]);
          expect(inspect(outcomes, { depth: null })).not.toContain(
            FILL_SECRET_START
          );
        }
      );

      it('refuses a file that is JSON only after the fill, with no part of the value in the message', async () => {
        const state = newState();
        restore = holdFillValues(state, mode, {
          [FILL_NAMES.document]: JSON.stringify({
            _id: row.idOf('a'),
            z: FILL_SECRET,
          }),
        });

        const [read] = await fns.merge({
          reader: readerOf({ [path('x')]: `\${${FILL_NAMES.document}}` }),
          state,
        });

        expect(messagesOf(read.error)).toContain('its placeholders changed');
        expect(everythingOf(read.error)).not.toContain(FILL_SECRET_START);
      });
    }
  );

  describe('the pull', () => {
    it('sends the requests that the row lists, in that order, with no body', async () => {
      const requests = row.answerWith(entitiesOf(row));

      await fns.pull({ state: newState() });

      expect(
        seen(requests).map(({ method, url }) => `${method} ${url}`)
      ).toEqual(row.pullRequests);
      expect(seen(requests).every(({ data }) => data === undefined)).toBe(true);
    });

    it('gives the golden file set for what the tenant answers, and no finding', async () => {
      row.answerWith(entitiesOf(row));

      const result = await fns.pull({ state: newState() });

      expect(goldenDifferences(result.fileSet, golden)).toEqual([]);
      expect(result.findings).toEqual([]);
      expect(Object.keys(result).sort()).toEqual(['fileSet', 'findings']);
    });

    it('gives a finding for an entry that is not an object of the type, and the files of the others: a finding is returned, not thrown', async () => {
      const bad = row.ids.find(([, verdict]) => verdict === 'refused');
      row.answerWith([
        row.entityFor(row.idOf('fr')),
        row.entityFor((bad as [string, Verdict])[0]),
        row.entityFor(row.idOf('FR')),
        {},
      ]);

      const result = await fns.pull({ state: newState() });

      expect(pathsOf(result)).toEqual([`${row.folder}/FR.json`]);
      expect(
        result.findings.map((finding) => [finding.kind, finding.id])
      ).toEqual([
        ['unreadable', undefined],
        ...(
          [
            ['collision', row.idOf('fr')],
            ['refused', (bad as [string, Verdict])[0]],
          ] as [string, string][]
        ).sort((a, b) => compareOrdinal(a[1], b[1])),
      ]);
    });

    it('gives a file set that owns the folder when the tenant has no object', async () => {
      row.answerWith([]);

      expect(await fns.pull({ state: newState() })).toEqual({
        fileSet: { files: [], ownedFolders: [row.folder] },
        findings: [],
      });
    });

    it('gives an `unreadable` finding for each element of the answer that is not an object that holds a text id, and the file of the others', async () => {
      row.answerWith([
        row.entityFor(row.idOf('fr'), { text: 'kept' }),
        'a text',
        null,
        5,
        [{ _id: 'x' }],
        { _id: 7 },
        { text: 'no id' },
      ]);

      const result = await fns.pull({ state: newState() });

      expect(pathsOf(result)).toEqual([`${row.folder}/fr.json`]);
      expect(result.findings).toHaveLength(6);
      for (const finding of result.findings) {
        expect(finding).toEqual({
          kind: 'unreadable',
          message: expect.any(String),
        });
      }
    });

    it.each([1500, 3000])(
      'has no cap: an answer of %i objects is split completely, one file for each, sorted, with no finding',
      async (count) => {
        const named = (index: number) => `l${String(index).padStart(4, '0')}`;
        // the tenant answers in the reverse of the order of the ids
        const requests = row.answerWith(
          Array.from({ length: count }, (_, index) =>
            row.entityFor(row.idOf(named(count - 1 - index)), {
              text: `text ${count - 1 - index}`,
            })
          )
        );

        const result = await fns.pull({ state: newState() });

        expect(seen(requests)).toHaveLength(row.pullRequests.length);
        expect(result.findings).toEqual([]);
        expect(result.fileSet.ownedFolders).toEqual([row.folder]);
        expect(result.fileSet.files).toHaveLength(count);
        expect(result.fileSet.files[0].path).toBe(
          `${row.folder}/${named(0)}.json`
        );
        expect(result.fileSet.files[count - 1].path).toBe(
          `${row.folder}/${named(count - 1)}.json`
        );
        expect(JSON.parse(result.fileSet.files[count - 1].content).text).toBe(
          `text ${count - 1}`
        );
      }
    );

    it('reads the entities as they are: a value that the state holds is not put back as a placeholder', async () => {
      const state = newState();
      state.setEnv('SAMPLE_WORD', 'Intitulé');
      row.answerWith(entitiesOf(row));

      const { fileSet: set } = await fns.pull({ state });

      expect(set.files.map((file) => file.content).join('')).not.toContain(
        'SAMPLE_WORD'
      );
    });

    it('rejects with the error of the read as it is, and gives no partial file set', async () => {
      answer({ status: 500, data: { code: 500, message: 'sample failure' } });

      const error = await fns.pull({ state: newState() }).catch((e) => e);

      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe(row.readFailure);
      expect(
        chainOf(error).some(
          (cause) =>
            (cause as { response?: { status?: number } }).response?.status ===
            500
        )
      ).toBe(true);
    });

    it('needs the scope of its api: a token of another scope sends nothing, and the pull rejects', async () => {
      const tenant = axiosTenant({ scope: row.scope });
      tenant.answer({ data: { result: entitiesOf(row) } });

      await expect(
        fns.pull({ state: newState({ scope: 'fr:unrelated:*' }) })
      ).rejects.toBeInstanceOf(FrodoError);

      expect(tenant.seen()).toEqual([]);
    });
  });

  describe('the push', () => {
    const golden = () => readerOf(goldenFilesOf(row));
    const putLines = (ids: string[]): string[] =>
      ids.map((id) => `PUT ${row.putUrlOf(id)}`);
    const lines = (requests: AxiosRequestConfig[]): string[] =>
      seen(requests).map(({ method, url }) => `${method} ${url}`);
    const path = (name: string): string => `${row.folder}/${name}.json`;
    /** Outcomes are in the order of their ids, and the id of a file that cannot be used is its path: a path sorts where it sorts. */
    const inOrder = (ids: string[]): string[] => [...ids].sort(compareOrdinal);
    const outcomeOf = (outcomes: PushOutcome[], id: string): PushOutcome =>
      outcomes.find((outcome) => outcome.id === id) as PushOutcome;

    it('sends one PUT for each file, the slash of the id as it is, in the order of the ids, and gives one outcome for each', async () => {
      const requests = answer({ data: {} });

      const outcomes = await fns.push({ reader: golden(), state: newState() });

      expect(outcomes).toEqual(goldenIdsOf(row).map((id) => ({ id })));
      expect(lines(requests)).toEqual(putLines(goldenIdsOf(row)));
      // no query: the push does not wait for the service to confirm
      expect(seen(requests).every(({ url }) => !url.includes('?'))).toBe(true);
    });

    it('sends what the row says for the file as the body: the parsed golden file with its escaped `${` as text', async () => {
      const requests = answer({ data: {} });

      await fns.push({ reader: golden(), state: newState() });

      const bodies = seen(requests).map(({ data }) => JSON.parse(String(data)));
      const expected = goldenIdsOf(row).map((id) =>
        row.bodyOf(
          JSON.parse(
            (
              Object.values(goldenFilesOf(row)).find(
                (text) => JSON.parse(text)._id === id
              ) as string
            ).replaceAll('\\\\${', '${')
          )
        )
      );
      expect(bodies).toEqual(expected);
      expect(JSON.stringify(bodies)).toContain('${');
      expect(JSON.stringify(bodies)).not.toContain('\\\\${');
    });

    it('sends in the order of the ids and not in the order of the files, and a file is for the id it holds, whatever its name', async () => {
      const requests = answer({ data: {} });

      const outcomes = await fns.push({
        reader: readerOf({
          [path('a')]: fileOf(row.idOf('zz')),
          [path('b')]: fileOf(row.idOf('aa')),
          [path('c')]: fileOf(row.idOf('mm')),
        }),
        state: newState(),
      });

      const ids = ['aa', 'mm', 'zz'].map(row.idOf);
      expect(outcomes.map((outcome) => outcome.id)).toEqual(ids);
      expect(lines(requests)).toEqual(putLines(ids));
    });

    it('pushes what a pull gave, and the files of the pull of a hostile answer: only the objects of the type are sent', async () => {
      const bad = row.ids.filter(([, verdict]) => verdict !== 'ok');
      row.answerWith([
        ...entitiesOf(row),
        ...bad.slice(0, 3).map(([id]) => row.entityFor(id)),
      ]);
      const { fileSet: set, findings } = await fns.pull({ state: newState() });
      const requests = answer({ data: {} });

      const outcomes = await fns.push({
        reader: createMemoryFileSetReader(set),
        state: newState(),
      });

      expect(findings).toHaveLength(3);
      expect(outcomes.map((outcome) => outcome.id)).toEqual(goldenIdsOf(row));
      expect(seen(requests).map(({ method }) => method)).toEqual(
        goldenIdsOf(row).map(() => 'PUT')
      );
    });

    describe('a file that does not hold an id of the type', () => {
      it.each(row.foreignIds)(
        'sends nothing for the file that holds %j: the outcome is the path of the file, and the error does not show the id',
        async (id) => {
          const requests = answer({ data: {} });

          const outcomes = await fns.push({
            reader: readerOf({
              [path('bad')]: fileOf(id),
              [path('good')]: fileOf(row.idOf('fr')),
            }),
            state: newState(),
          });

          // one request, for the good file: the library does not send a request to another path
          expect(lines(requests)).toEqual(putLines([row.idOf('fr')]));
          expect(outcomes.map((outcome) => outcome.id)).toEqual(
            inOrder([path('bad'), row.idOf('fr')])
          );
          expect(outcomeOf(outcomes, path('bad')).error).toBeInstanceOf(
            FrodoError
          );
          expect(outcomeOf(outcomes, row.idOf('fr')).error).toBeUndefined();
          const message = messagesOf(outcomeOf(outcomes, path('bad')).error);
          expect(message).toContain(path('bad'));
          if (!inTheRule(row, id)) expect(message).not.toContain(id);
        }
      );

      it('shows nothing of an id that is the value of a placeholder, and never sends it', async () => {
        const state = newState();
        state.setEnv('OBJECT_ID', SENTINEL);
        const requests = answer({ data: {} });
        const files: Record<string, string> = {
          [path('placeholder')]: fileOf('${OBJECT_ID}'),
          [path('prefixed')]: fileOf(row.idOf('${OBJECT_ID}')),
        };
        // the value itself, without the prefix, is not an id of a type that has one
        if (row.prefix !== '') files[path('plain')] = fileOf(SENTINEL);

        const outcomes = await fns.push({ reader: readerOf(files), state });

        expect(requests).toHaveLength(0);
        expect(outcomes.map((outcome) => outcome.id)).toEqual(
          Object.keys(files).sort()
        );
        for (const outcome of outcomes) {
          expect(outcome.error).toBeInstanceOf(FrodoError);
          expect(everythingOf(outcome.error)).not.toContain(SENTINEL);
        }
      });

      it('refuses the later of two files that hold one id: one request for the id, and an outcome for each file', async () => {
        const requests = answer({ data: {} });

        const outcomes = await fns.push({
          reader: readerOf({
            [path('a')]: fileOf(row.idOf('fr'), { from: 'a' }),
            [path('b')]: fileOf(row.idOf('fr'), { from: 'b' }),
          }),
          state: newState(),
        });

        expect(outcomes.map((outcome) => outcome.id)).toEqual(
          inOrder([path('b'), row.idOf('fr')])
        );
        expect(outcomeOf(outcomes, path('b')).error).toBeInstanceOf(FrodoError);
        expect(seen(requests)).toHaveLength(1);
        expect(JSON.parse(String(seen(requests)[0].data)).from).toBe('a');
      });

      it('sends nothing for a file whose id a placeholder changes to the id of another object, and the others are sent', async () => {
        const state = newState();
        state.setEnv('MEMBER', '_id');
        state.setEnv('INJECTED', row.idOf('other'));
        const requests = answer({ data: {} });

        const outcomes = await fns.push({
          reader: readerOf({
            [path('a')]:
              `{"_id":${JSON.stringify(row.idOf('a'))},"\${MEMBER}":"\${INJECTED}"}`,
            [path('b')]: fileOf(row.idOf('ko')),
          }),
          state,
        });

        expect(outcomes.map((outcome) => outcome.id)).toEqual(
          inOrder([path('a'), row.idOf('ko')])
        );
        expect(outcomeOf(outcomes, path('a')).error).toBeInstanceOf(FrodoError);
        expect(lines(requests)).toEqual(putLines([row.idOf('ko')]));
      });

      it('is the outcome of a file that the reader cannot read, and the other files are sent', async () => {
        const inner = readerOf(goldenFilesOf(row));
        const failing = Object.keys(goldenFilesOf(row))[1];
        const reader: FileSetReader = {
          listDirectory: (p) => inner.listDirectory(p),
          async readFile(p) {
            if (p === failing) throw new Error('sample failure');
            return inner.readFile(p);
          },
        };
        const requests = answer({ data: {} });

        const outcomes = await fns.push({ reader, state: newState() });

        expect(outcomes.filter((outcome) => outcome.error)).toHaveLength(1);
        expect(outcomes.find((outcome) => outcome.error)?.id).toBe(failing);
        expect(outcomes.find((outcome) => outcome.error)?.error).toBeInstanceOf(
          FrodoError
        );
        expect(seen(requests)).toHaveLength(goldenIdsOf(row).length - 1);
      });

      it('is the outcome of a file with a placeholder that has no value, and the other files are sent', async () => {
        const requests = answer({ data: {} });

        const outcomes = await fns.push({
          reader: readerOf({
            [path('a')]: fileOf(row.idOf('fr'), { text: '${NOT_SET}' }),
            [path('b')]: fileOf(row.idOf('ko')),
          }),
          state: newState(),
        });

        expect(outcomes.map((outcome) => outcome.id)).toEqual(
          inOrder([path('a'), row.idOf('ko')])
        );
        expect(messagesOf(outcomeOf(outcomes, path('a')).error)).toContain(
          'NOT_SET'
        );
        expect(seen(requests)).toHaveLength(1);
      });
    });

    it('reads only the `.json` files of the folder, and sends nothing for the others', async () => {
      const files = goldenFilesOf(row);
      const { reader, asked } = countingReader({
        ...files,
        [`${row.folder}/notes.md`]: '# notes',
        [`${row.folder}/.DS_Store`]: 'junk',
        [`${row.folder}/old.json/fr.json`]: fileOf(row.idOf('old')),
      });
      const requests = answer({ data: {} });

      const outcomes = await fns.push({ reader, state: newState() });

      expect(outcomes).toHaveLength(Object.keys(files).length);
      expect(asked.listed).toEqual([row.folder]);
      expect(asked.read).toEqual(Object.keys(files));
      expect(seen(requests)).toHaveLength(Object.keys(files).length);
    });

    it('is the error of the outcome of the one object that the tenant refuses, with the status in its causes, and the others are written', async () => {
      const ids = goldenIdsOf(row);
      const requests = answer(
        { data: {} },
        { status: 400, data: { code: 400, message: 'sample refusal' } },
        { data: {} }
      );

      const outcomes = await fns.push({ reader: golden(), state: newState() });

      expect(seen(requests)).toHaveLength(ids.length);
      expect(outcomes.map((outcome) => outcome.id)).toEqual(ids);
      expect(outcomes[0].error).toBeUndefined();
      expect(outcomes[2].error).toBeUndefined();
      expect(outcomes[1].error).toBeInstanceOf(FrodoError);
      expect(
        chainOf(outcomes[1].error).some(
          (cause) =>
            (cause as { response?: { status?: number } }).response?.status ===
            400
        )
      ).toBe(true);
      // the message names the object that failed
      expect(messagesOf(outcomes[1].error)).toContain(ids[1]);
    });

    it.each([1500, 3000])(
      'has no cap: %i files are read, and one PUT for each is sent, in the order of the ids, with one outcome for each',
      async (count) => {
        const named = (index: number) => `l${String(index).padStart(4, '0')}`;
        row.answerWith(
          Array.from({ length: count }, (_, index) =>
            row.entityFor(row.idOf(named(index)), { text: `text ${index}` })
          )
        );
        const { fileSet: set } = await fns.pull({ state: newState() });
        expect(set.files).toHaveLength(count);
        const requests = answer({ data: {} });

        const outcomes = await fns.push({
          reader: createMemoryFileSetReader(set),
          state: newState(),
        });

        expect(outcomes).toHaveLength(count);
        expect(outcomes.every((outcome) => outcome.error === undefined)).toBe(
          true
        );
        expect(outcomes[0].id).toBe(row.idOf(named(0)));
        expect(outcomes[count - 1].id).toBe(row.idOf(named(count - 1)));
        const urls = seen(requests).map(({ url }) => url);
        expect(urls).toHaveLength(count);
        expect(new Set(urls).size).toBe(count);
        expect(urls[0]).toBe(row.putUrlOf(row.idOf(named(0))));
        expect(urls[count - 1]).toBe(row.putUrlOf(row.idOf(named(count - 1))));
        expect(JSON.parse(String(seen(requests)[count - 1].data)).text).toBe(
          `text ${count - 1}`
        );
      }
    );

    it('gives no outcome and sends nothing for a folder that is not there, or one that is empty', async () => {
      const requests = answer({ data: {} });

      expect(
        await fns.push({ reader: readerOf({}), state: newState() })
      ).toEqual([]);
      expect(
        await fns.push({
          reader: createMemoryFileSetReader({
            files: [],
            ownedFolders: [row.folder],
          }),
          state: newState(),
        })
      ).toEqual([]);
      expect(requests).toHaveLength(0);
    });

    it('takes the reader and nothing else: a callback that is handed to it is never called', async () => {
      const callback = jest.fn();
      answer({ data: {} });

      const outcomes = await fns.push({
        reader: golden(),
        resultCallback: callback,
        state: newState(),
      } as never);

      expect(outcomes).toHaveLength(goldenIdsOf(row).length);
      expect(callback).not.toHaveBeenCalled();
    });

    it('needs the scope of its api: a token of another scope sends nothing, and every object fails', async () => {
      const tenant = axiosTenant({ scope: row.scope });
      tenant.answer({ data: {} });

      const outcomes = await fns.push({
        reader: golden(),
        state: newState({ scope: 'fr:unrelated:*' }),
      });

      expect(tenant.seen()).toEqual([]);
      expect(outcomes.map((outcome) => outcome.id)).toEqual(goldenIdsOf(row));
      expect(
        outcomes.every((outcome) => outcome.error instanceof FrodoError)
      ).toBe(true);
    });
  });

  describe('a pull then a push of the texts that hold `${`', () => {
    // the entities of the tenant go through the pull, the files and the push: what the tenant is sent is what it had, whether
    // or not a complete `${NAME}` is in the text, in the line or anywhere in the file
    it.each(ROUND_TRIP_TEXTS)(
      'sends the text back as it was: $name',
      async ({ text, state: values, afterImport }) => {
        const state = newState();
        for (const [name, value] of Object.entries(values ?? {})) {
          state.setEnv(name, value);
        }
        const given = row.textEntity(text);
        row.answerWith([JSON.parse(JSON.stringify(given))]);
        const { fileSet: set } = await fns.pull({ state });
        const requests = answer({ data: {} });

        const outcomes = await fns.push({
          reader: createMemoryFileSetReader(set),
          state,
        });

        expect(outcomes).toEqual([{ id: given._id as string }]);
        const sent = JSON.parse(String(seen(requests)[0].data));
        // the import fills `${NAME}` again for a name that the state holds, which is all that may differ
        const after = (value: string): string =>
          !row.fillsAgain || afterImport === undefined
            ? value
            : value.replaceAll(text, afterImport);
        const filled = mapTexts(given, after);
        expect(sent).toEqual(row.bodyOf(filled));
      }
    );
  });
});

describe.each(ROWS)('the methods of the facade of $key', (row) => {
  /** An instance of the library, with its own state: what a caller of the facade has. */
  const instance = (host = HOST) => {
    const library = FrodoLib({ host, deploymentType: 'cloud' });
    library.state.setBearerTokenMeta({
      access_token: 'sample-bearer-token',
      token_type: 'Bearer',
      scope: row.scope,
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    return library;
  };
  const helpOf = (name: string) =>
    getHelpMetadata().find((doc) => doc.methodName === name);
  const namespace = row.facade.pullId.split('.').slice(0, -1);
  const methods = (library: Library): Record<string, unknown> =>
    namespace.reduce(
      (node, step) => (node as Record<string, unknown>)[step],
      library as unknown
    ) as Record<string, unknown>;
  const lines = (requests: AxiosRequestConfig[]): string[] =>
    seen(requests).map(({ method, url }) => `${method} ${url}`);

  it('pulls with the state of the instance: the requests of the row, the golden file set, no findings', async () => {
    const requests = row.answerWith(entitiesOf(row));

    const result = await row.facade.call(instance()).pull();

    expect(
      goldenDifferences(result.fileSet, join(GOLDEN_ROOT, row.key))
    ).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(lines(requests)).toEqual(row.pullRequests);
  });

  it('pushes with the state of the instance: one PUT for each file, in the order of the ids', async () => {
    const requests = answer({ data: {} });

    const outcomes = await row.facade
      .call(instance())
      .push(readerOf(goldenFilesOf(row)));

    expect(outcomes.map((outcome) => outcome.id)).toEqual(goldenIdsOf(row));
    expect(lines(requests)).toEqual(
      goldenIdsOf(row).map((id) => `PUT ${row.putUrlOf(id)}`)
    );
  });

  it('keeps the state of each instance: two instances with two hosts send to their own', async () => {
    const requests = row.answerWith(entitiesOf(row));
    const first = instance();
    const second = instance('https://openam-zion.example.com/am');
    const file = {
      [`${row.folder}/x.json`]: fileOf(row.idOf('x')),
    };

    await row.facade.call(first).pull();
    await row.facade.call(second).pull();
    await row.facade.call(first).push(readerOf(file));
    await row.facade.call(second).push(readerOf(file));

    const zion = (url: string): string =>
      url.replace('openam-matrix', 'openam-zion');
    expect(lines(requests)).toEqual([
      ...row.pullRequests,
      ...row.pullRequests.map(zion),
      `PUT ${row.putUrlOf(row.idOf('x'))}`,
      `PUT ${zion(row.putUrlOf(row.idOf('x')))}`,
    ]);
  });

  it('takes the reader and nothing else: the push has no result callback, in the code and in the generated help', () => {
    const { facade } = row;

    expect(
      (methods(instance())[facade.push] as (...a: unknown[]) => unknown).length
    ).toBe(1);
    expect(helpOf(facade.push)?.params.map((p) => p.name)).toEqual(['reader']);
    expect(helpOf(facade.push)?.signature).not.toContain('resultCallback');
    expect(helpOf(facade.push)?.signature).toBe(facade.pushSignature);
    expect(helpOf(facade.pull)?.params).toEqual([]);
    expect(helpOf(facade.pull)?.signature).toBe(facade.pullSignature);
  });

  it('has each of the two methods once on the facade and once in the generated help', () => {
    const names = Object.keys(methods(instance())).filter(
      (name) => name === row.facade.pull || name === row.facade.push
    );

    expect(names.sort()).toEqual([row.facade.pull, row.facade.push].sort());
    expect(
      getHelpMetadata().filter(
        (doc) =>
          doc.methodName === row.facade.pull ||
          doc.methodName === row.facade.push
      )
    ).toHaveLength(2);
  });

  it('has no word of the command line in its help: no option, no command', () => {
    for (const name of [row.facade.pull, row.facade.push]) {
      const doc = JSON.stringify(helpOf(name));

      expect(doc).not.toMatch(
        /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/
      );
    }
  });

  it.each([row.facade.pullId, row.facade.pushId])(
    'is left out of MCP for now: %s has an entry that excludes it',
    (id) => {
      expect(resolveCapabilityMeta(id)?.excluded).toBe(true);
    }
  );
});
