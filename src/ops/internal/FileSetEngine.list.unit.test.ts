/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/FileSetEngine.list
 *
 * The engine functions of a configuration type that has a LIST of objects, one file for each (`splitList`, `mergeList`,
 * `mergeAndWriteList`, `assertBounded` in `src/ops/internal/FileSetEngine.ts`): the split into a file set and the findings of
 * a pull, the read of the files of a folder with the check of every id, and the push object by object. The functions of the
 * engine that serve a type with one object are in `FileSetEngine.unit.test.ts`.
 *
 * The three ways that a type says what its id looks like (`idPrefix`) have a spec each:
 * - `LOCALES`: a prefix and one name (`uilocale/fr`),
 * - `ROLES`: no prefix and one name (`openidm-admin`),
 * - `FREE`: the id never reaches a request, so any text will do (a name that a type keeps in a list of a larger object).
 * A canary is a value that a test puts into the state or the environment of the process and then looks for in everything that a
 * caller can see: it must not be there.
 *
 * Hermetic: made-up objects and files, a reader over memory, no tenant, no recording.
 */
import { inspect } from 'node:util';
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';
import StateImpl, { type State } from '../../shared/State';
import { importSpecifiersOf } from '../../test/exportFileFormat/importsOf';
import { routedTenant } from '../../test/utils/AgentFamilyKit';
import {
  chainOf,
  countingReader,
  everythingOf,
  FILL_NAMES,
  FILL_SECRET,
  FILL_SECRET_START,
  holdFillValues,
  notOneJsonValue,
  reachableTextOf,
  readerOf,
  restoreAdapter,
  textsThatFailAfterTheFill,
} from '../../test/utils/FileSetTestKit';
import { sourceText } from '../../test/utils/SourceText';
import { encodedName } from '../../utils/FileSetPathUtils';
import { type FileSetReader } from '../../utils/FileSetUtils';
import { FrodoError } from '../FrodoError';
import { type PullFinding, type PullResult } from '../OpsTypes';
import {
  assertBounded,
  fileOfObject,
  mergeAndWriteList,
  mergeList,
  splitList,
  type ListCompanions,
  type ListRead,
  type ListSpec,
} from './FileSetEngine';
import { readReferencedTexts } from './ObjectFolderEngine';

const LOCALES: ListSpec = {
  folder: 'locales',
  idPrefix: 'uilocale/',
  type: { key: 'locales', secrets: 'none' as const },
};
const ROLES: ListSpec = {
  folder: 'roles',
  idPrefix: '',
  type: { key: 'roles', secrets: 'none' as const },
};
const FREE: ListSpec = {
  folder: 'free',
  idPrefix: null,
  type: { key: 'free', secrets: 'none' as const },
};

const stateOf = (): State => {
  const state = StateImpl({ host: 'https://openam-matrix.example.com/am' });
  state.setDeploymentType('cloud');
  return state;
};

/** What one name is, in the words of a message. */
const ONE_NAME =
  'one name (not empty, not "." or "..", not starting with ";", ".;" or "..;", with or without blanks before the ";", no slash, backslash, "?", "#", "%" or control character, and no blank at either end)';

/** The words of the findings, as the engine writes them: each reason has one message, and it never holds an id. */
const MESSAGES = {
  collision: 'another object has the same file name',
  noName: 'its id leaves no file name',
  notOfType:
    'its id does not start with the prefix: not an object of this type',
  unreadable: 'the entry is not an object that holds an id that is a text',
  placeholder: 'its id holds a placeholder opener, which an id never holds',
  notOneNameAfterPrefix: (prefix: string) =>
    `its id is not an id of this type: it is not the prefix ${JSON.stringify(prefix)} followed by ${ONE_NAME}`,
  notOneName: `its id is not an id of this type: it is not ${ONE_NAME}`,
  notText: 'its id holds a control character or a character that is not text',
};

/** What a push says of a file that holds an id that is not an id of the type: the path, and what an id of the type is. */
const notAnIdOfThisType = (path: string, prefix: string | null): string =>
  `The file ${path} does not hold an id of this type: it is not ${prefix ? `the prefix ${JSON.stringify(prefix)} followed by ${ONE_NAME}` : ONE_NAME}.`;

/** A split with the two options that a type has to say, as a caller of a type that keeps neither writes them. */
const split = (
  spec: ListSpec,
  objects: unknown[],
  more: Partial<Parameters<typeof splitList>[0]> = {}
): PullResult =>
  splitList({
    ...spec,
    objects,
    keepRev: false,
    keepModifiedProperties: false,
    ...more,
  });

const paths = (result: PullResult): string[] =>
  result.fileSet.files.map((file) => file.path);

const kindsAndIds = (findings: PullFinding[]): [string, string | undefined][] =>
  findings.map((finding) => [finding.kind, finding.id]);

describe('splitList', () => {
  describe('the file set', () => {
    it('gives one file for each object, named after what follows the prefix, and owns the folder', () => {
      const result = split(LOCALES, [
        { _id: 'uilocale/fr', greeting: 'bonjour' },
        { _id: 'uilocale/en', greeting: 'hello' },
      ]);

      expect(paths(result)).toEqual(['locales/en.json', 'locales/fr.json']);
      expect(result.fileSet.ownedFolders).toEqual(['locales']);
      expect(result.findings).toEqual([]);
    });

    it('writes the bytes of `fileOfObject`: keys in order, `${` escaped, a newline at the end', () => {
      const object = { _id: 'uilocale/fr', b: 'a ${x}', a: [2, 1] };

      const { fileSet } = split(LOCALES, [object]);

      expect(fileSet.files).toEqual([
        fileOfObject({
          path: 'locales/fr.json',
          object,
          keepRev: false,
          keepModifiedProperties: false,
          type: LOCALES.type,
        }),
      ]);
      expect(fileSet.files[0].content).toBe(
        '{\n  "_id": "uilocale/fr",\n  "a": [\n    2,\n    1\n  ],\n  "b": "a \\\\${x}"\n}\n'
      );
    });

    it('keeps `_rev` and the modified properties when the type says so, and leaves them out when it says not', () => {
      const object = {
        _id: 'uilocale/fr',
        _rev: '4',
        lastModifiedDate: 'yesterday',
        text: 'x',
      };
      const content = (keepRev: boolean, keepModifiedProperties: boolean) =>
        JSON.parse(
          split(LOCALES, [object], { keepRev, keepModifiedProperties }).fileSet
            .files[0].content
        );

      expect(content(true, false)).toEqual({
        _id: 'uilocale/fr',
        _rev: '4',
        text: 'x',
      });
      expect(content(false, true)).toEqual({
        _id: 'uilocale/fr',
        lastModifiedDate: 'yesterday',
        text: 'x',
      });
      expect(content(true, true)).toEqual(object);
      expect(content(false, false)).toEqual({ _id: 'uilocale/fr', text: 'x' });
    });

    it('takes `keepRev` as a function of the id too, so that one list keeps the revision of some of its files and leaves it out of the others', () => {
      const objects = [
        { _id: 'uilocale/en', _rev: '1', text: 'hello' },
        { _id: 'uilocale/fr', _rev: '2', text: 'bonjour' },
      ];
      const asked: string[] = [];

      const result = split(LOCALES, objects, {
        keepRev: (id) => {
          asked.push(id);
          return id === 'uilocale/fr';
        },
      });

      const [en, fr] = result.fileSet.files.map((file) =>
        JSON.parse(file.content)
      );
      expect(en).toEqual({ _id: 'uilocale/en', text: 'hello' });
      expect(fr).toEqual({ _id: 'uilocale/fr', _rev: '2', text: 'bonjour' });
      // the function is asked once for each object that is written, with the whole id (the prefix included)
      expect(asked).toEqual(['uilocale/en', 'uilocale/fr']);
    });

    it('does not ask the function for an object that is not written', () => {
      const asked: string[] = [];

      const result = split(
        LOCALES,
        [{ _id: 'uilocale/en' }, { _id: 'access' }, { _id: 'uilocale/../x' }],
        { keepRev: (id) => asked.push(id) > 0 }
      );

      expect(paths(result)).toEqual(['locales/en.json']);
      expect(asked).toEqual(['uilocale/en']);
    });

    it('takes both options from the caller: there is no default, because the defaults of the two files differ', () => {
      // read by tsc over the test files; a test run does not report a type error
      const probes = (): void => {
        // @ts-expect-error both options are required
        splitList({ ...LOCALES, objects: [] });
        // @ts-expect-error keepModifiedProperties is required
        splitList({ ...LOCALES, objects: [], keepRev: true });
        // @ts-expect-error keepRev is required
        splitList({ ...LOCALES, objects: [], keepModifiedProperties: true });
        // @ts-expect-error the id prefix is required: a list says what its ids look like
        splitList({
          folder: 'x',
          type: { key: 'x', secrets: 'none' as const },
          objects: [],
          keepRev: true,
          keepModifiedProperties: true,
        });
      };
      expect(typeof probes).toBe('function');
    });

    it('gives an empty set that owns the folder for no object, and for objects that all become findings', () => {
      expect(split(LOCALES, [])).toEqual({
        fileSet: { files: [], ownedFolders: ['locales'] },
        findings: [],
      });
      const result = split(LOCALES, [{ _id: 'access' }, null]);
      expect(result.fileSet).toEqual({ files: [], ownedFolders: ['locales'] });
      expect(result.findings).toHaveLength(2);
    });

    it('gives the same set for the same objects, whatever order they are given in, and changes none of them', () => {
      const objects = [
        { _id: 'uilocale/c', n: { z: 1, a: 2 } },
        { _id: 'uilocale/a', n: 1 },
        { _id: 'uilocale/b', n: 2 },
      ];
      const before = JSON.stringify(objects);

      const first = split(LOCALES, objects);
      const reversed = split(LOCALES, [...objects].reverse());
      const again = split(LOCALES, objects);

      expect(JSON.stringify(objects)).toBe(before);
      expect(reversed).toEqual(first);
      expect(JSON.stringify(again)).toBe(JSON.stringify(first));
      expect(paths(first)).toEqual([
        'locales/a.json',
        'locales/b.json',
        'locales/c.json',
      ]);
    });

    it('gives the file of an override the override, merged after the escaping, and tells the callback the full id', () => {
      const asked: string[] = [];

      const { fileSet } = split(
        LOCALES,
        [
          { _id: 'uilocale/fr', size: 1, text: 'a ${kept}' },
          { _id: 'uilocale/en', size: 1 },
        ],
        {
          overridesFor: (id) => {
            asked.push(id);
            return id === 'uilocale/fr'
              ? { size: 9, host: '${HOST_ON_PUSH}' }
              : undefined;
          },
        }
      );

      expect(asked.sort()).toEqual(['uilocale/en', 'uilocale/fr']);
      expect(JSON.parse(fileSet.files[1].content)).toEqual({
        _id: 'uilocale/fr',
        host: '${HOST_ON_PUSH}',
        size: 9,
        text: 'a \\${kept}',
      });
      expect(JSON.parse(fileSet.files[0].content)).toEqual({
        _id: 'uilocale/en',
        size: 1,
      });
    });
  });

  describe('the id of the type: a prefix and one name', () => {
    it('writes `uilocale/fr` to `locales/fr.json`, with the bytes of the object', () => {
      const object = { _id: 'uilocale/fr', hello: 'bonjour' };

      const { fileSet } = split(LOCALES, [object]);

      expect(fileSet.files.map((file) => file.path)).toEqual([
        'locales/fr.json',
      ]);
      expect(JSON.parse(fileSet.files[0].content)).toEqual(object);
    });

    it.each([
      ['access'],
      ['uilocale'],
      ['uilocale2/x'],
      ['UILOCALE/x'],
      ['openidm/uilocale/x'],
      ['managed/alpha_user'],
      // as long as the prefix and more, so that what follows the first nine characters is one name
      ['abcdefghijkl'],
      // an id that holds `${` and does not start with the prefix is not of the type: a notice, whichever test is made first
      ['other/${X}'],
      ['access${x}'],
    ])(
      'takes %j for an entry that is not an object of the type: not-of-type, never written',
      (id) => {
        const result = split(LOCALES, [{ _id: id }, { _id: 'uilocale/fr' }]);

        expect(result.findings).toEqual([
          { kind: 'not-of-type', id, message: MESSAGES.notOfType },
        ]);
        expect(paths(result)).toEqual(['locales/fr.json']);
      }
    );

    it.each([
      ['uilocale/..'],
      ['uilocale/.'],
      ['uilocale/'],
      ['uilocale/a/b'],
      ['uilocale//'],
      ['uilocale/x?y'],
      ['uilocale/x?_action=y'],
      ['uilocale/x#f'],
      ['uilocale/a%2fb'],
      ['uilocale/a\\b'],
      ['uilocale/a\tb'],
      ['uilocale/a\u0085b'],
      ['uilocale/x\ud800'],
      // the URL parser cuts the spaces off the end of a URL: `uilocale/.. ` would be the request for the folder above
      ['uilocale/.. '],
      ['uilocale/. '],
      ['uilocale/fr '],
      ['uilocale/ fr'],
      ['uilocale/fr\u00a0'],
      ['uilocale/fr\u3000'],
      // a server may cut the parameters off a segment before it reads the dots
      ['uilocale/..;'],
      ['uilocale/.;x=y'],
      // and one that trims the blanks as well leaves the dots
      ['uilocale/.. ;x'],
      ['uilocale/. ;..'],
      ['uilocale/..\u00a0;'],
      // a server that cuts the parameters off first leaves no name, or the folder itself
      ['uilocale/;'],
      ['uilocale/;..'],
      ['uilocale/;x'],
      // a blank at the start of a value of any length
      ['uilocale/ en-US'],
      ['uilocale/\u3000My Schedule'],
    ])('refuses %j: it starts with the prefix and is not one name', (id) => {
      const result = split(LOCALES, [{ _id: id }]);

      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id,
          message: MESSAGES.notOneNameAfterPrefix('uilocale/'),
        },
      ]);
      expect(result.fileSet.files).toEqual([]);
    });

    it.each([
      ['uilocale/en-US'],
      ['uilocale/a b'],
      ['uilocale/..foo'],
      ['uilocale/a..b'],
      ['uilocale/My Schedule'],
      ['uilocale/a@b'],
      ['uilocale/a;b'],
      ['uilocale/a;..'],
      ['uilocale/ABC:x'],
      ['uilocale/é'],
    ])('writes %j: the rest of the id is one name', (id) => {
      const result = split(LOCALES, [{ _id: id }]);

      expect(result.findings).toEqual([]);
      expect(result.fileSet.files).toHaveLength(1);
    });

    it('refuses an id that holds `${`, in every mode, so that a push never reads a placeholder into an id', () => {
      const holds = (spec: ListSpec, id: string) =>
        split(spec, [{ _id: id }]).findings;

      expect(holds(LOCALES, 'uilocale/a${b}')).toEqual([
        {
          kind: 'refused',
          id: 'uilocale/a${b}',
          message: MESSAGES.placeholder,
        },
      ]);
      expect(holds(ROLES, 'a${b}')).toEqual([
        { kind: 'refused', id: 'a${b}', message: MESSAGES.placeholder },
      ]);
      expect(holds(FREE, '${b}')).toEqual([
        { kind: 'refused', id: '${b}', message: MESSAGES.placeholder },
      ]);
      // a `$` and a `{` that are not together are text
      expect(holds(FREE, 'a$ {b}')).toEqual([]);
    });
  });

  describe('the id of the type: one name and no prefix', () => {
    it.each([
      ['openidm-admin'],
      ['35ddf95a-42f8-4ba1-8dd4-370d9a4c2c61'],
      ['a b'],
      ['..foo'],
    ])('writes %j as a file of its own name', (id) => {
      const result = split(ROLES, [{ _id: id }]);

      expect(result.findings).toEqual([]);
      expect(paths(result)).toEqual([`roles/${id}.json`]);
    });

    it.each([
      ['a/b'],
      ['..'],
      ['.'],
      ['a?b'],
      ['a#b'],
      ['a%2fb'],
      ['a\\b'],
      ['a\u0000b'],
      ['\ud800'],
    ])(
      'refuses %j, and never takes it for an id of another type: with no prefix every failure is a refusal',
      (id) => {
        expect(split(ROLES, [{ _id: id }]).findings).toEqual([
          { kind: 'refused', id, message: MESSAGES.notOneName },
        ]);
      }
    );
  });

  describe('the id of the type: an id that never reaches a request', () => {
    it('takes any text that is not empty, with no control character and no lone surrogate, a slash and a blank too, and gives it a name that is a file name', () => {
      const result = split(
        FREE,
        [
          { _id: 'a/b' },
          { _id: ' with space ' },
          { _id: '../x' },
          { _id: 'smile \ud83d\ude00' },
        ],
        { nameOf: encodedName }
      );

      expect(result.findings).toEqual([]);
      expect(result.fileSet.files).toHaveLength(4);
      expect(paths(result)).toContain('free/a%2Fb.json');
    });

    it.each([
      ['a control character', 'a\u0000b'],
      ['an escape', 'a\u001bb'],
      ['a tab', 'a\tb'],
      ['DEL', 'a\u007fb'],
      ['a control character of the C1 block', 'a\u0085b'],
      ['a lone high surrogate', '\ud800'],
      ['a lone low surrogate at the end', 'x\udc00'],
    ])(
      'refuses an id with %s although the id never reaches a request: it is the id of an outcome and of an error',
      (_what, id) => {
        const result = split(FREE, [{ _id: id }, { _id: 'ok' }]);

        expect(result.findings).toEqual([
          { kind: 'refused', id, message: MESSAGES.notText },
        ]);
        expect(paths(result)).toEqual(['free/ok.json']);
      }
    );

    it('does not look for a prefix: every entry is of the type', () => {
      expect(
        split(FREE, [{ _id: 'access' }, { _id: 'uilocale/fr' }]).findings
      ).toEqual([]);
    });

    it('still refuses an id that leaves no file name, with one message that does not hold the id', () => {
      const result = split(
        FREE,
        [{ _id: '..' }, { _id: 'con' }, { _id: 'ok' }],
        {
          nameOf: encodedName,
        }
      );

      expect(result.findings).toEqual([
        { kind: 'refused', id: '..', message: MESSAGES.noName },
        { kind: 'refused', id: 'con', message: MESSAGES.noName },
      ]);
      expect(paths(result)).toEqual(['free/ok.json']);
    });
  });

  describe('an entry that is not an object that holds an id', () => {
    const entries: [string, unknown][] = [
      ['null', null],
      ['a number', 7],
      ['a text', 'uilocale/fr'],
      ['an array', [{ _id: 'uilocale/fr' }]],
      ['an object without an id', {}],
      ['an empty id', { _id: '' }],
      ['an id that is a number', { _id: 7 }],
      ['an id that is null', { _id: null }],
      ['an id that is a list', { _id: ['uilocale/fr'] }],
    ];

    it.each(entries)(
      'takes %s for an unreadable entry: no id, one message, and the others are written',
      (_what, entry) => {
        const result = split(LOCALES, [entry, { _id: 'uilocale/fr' }]);

        expect(result.findings).toEqual([
          { kind: 'unreadable', message: MESSAGES.unreadable },
        ]);
        expect(Object.keys(result.findings[0])).toEqual(['kind', 'message']);
        expect(paths(result)).toEqual(['locales/fr.json']);
      }
    );

    it('reports the unreadable entries first, in the order of the answer, and the others after them, by id', () => {
      const result = split(LOCALES, [
        { _id: 'uilocale/zz/zz' },
        7,
        { _id: 'access' },
        null,
        { _id: 'uilocale/..' },
        { _id: 'Access' },
        {},
      ]);

      expect(result.findings.map((finding) => finding.kind)).toEqual([
        'unreadable',
        'unreadable',
        'unreadable',
        'not-of-type',
        'not-of-type',
        'refused',
        'refused',
      ]);
      // by id in ordinal order: `Access` before `access`, `uilocale/..` before `uilocale/zz/zz`
      expect(kindsAndIds(result.findings).slice(3)).toEqual([
        ['not-of-type', 'Access'],
        ['not-of-type', 'access'],
        ['refused', 'uilocale/..'],
        ['refused', 'uilocale/zz/zz'],
      ]);
    });
  });

  describe('two objects that would be one file', () => {
    it('keeps the id that sorts first and reports the other as a collision, whatever order the tenant answered in', () => {
      const login = { _id: 'Login', name: 'first' };
      const lower = { _id: 'login', name: 'second' };

      for (const answer of [
        [login, lower],
        [lower, login],
      ]) {
        const result = split(FREE, answer);

        expect(result.findings).toEqual([
          {
            kind: 'collision',
            id: 'login',
            firstId: 'Login',
            message: MESSAGES.collision,
          },
        ]);
        expect(paths(result)).toEqual(['free/Login.json']);
        expect(JSON.parse(result.fileSet.files[0].content).name).toBe('first');
      }
    });

    it('takes two Unicode forms of one name for one file', () => {
      const composed = 'é';
      const decomposed = 'e\u0301';

      const result = split(FREE, [{ _id: decomposed }, { _id: composed }]);

      expect(result.fileSet.files).toHaveLength(1);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0]).toMatchObject({
        kind: 'collision',
        id: composed < decomposed ? decomposed : composed,
        firstId: composed < decomposed ? composed : decomposed,
      });
    });

    it('takes `a/b` and `a%2Fb` for one name, which is the file name of the first', () => {
      const result = split(FREE, [{ _id: 'a/b' }, { _id: 'a%2Fb' }]);

      // `%` sorts before `/`, so `a%2Fb` keeps `a%2Fb.json` and `a/b`, whose name is the same, is the collision
      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: 'a/b',
          firstId: 'a%2Fb',
          message: MESSAGES.collision,
        },
      ]);
      expect(paths(result)).toEqual(['free/a%2Fb.json']);
    });

    it('reports an id that the answer holds twice as a collision with itself, and writes it once', () => {
      const result = split(FREE, [
        { _id: 'twice', n: 1 },
        { _id: 'twice', n: 2 },
      ]);

      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: 'twice',
          firstId: 'twice',
          message: MESSAGES.collision,
        },
      ]);
      expect(paths(result)).toEqual(['free/twice.json']);
      expect(JSON.parse(result.fileSet.files[0].content).n).toBe(1);
    });

    it('reports the clashes in a prefixed type by the name that the rest of the id gives', () => {
      const result = split(LOCALES, [
        { _id: 'uilocale/FR' },
        { _id: 'uilocale/fr' },
      ]);

      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: 'uilocale/fr',
          firstId: 'uilocale/FR',
          message: MESSAGES.collision,
        },
      ]);
    });
  });

  describe('the name of a file', () => {
    it('is the name of the CLI by default: `Login:SSO` keeps its colon', () => {
      const result = split(FREE, [{ _id: 'Login:SSO' }]);

      expect(paths(result)).toEqual(['free/Login:SSO.json']);
    });

    it('is what the type gives when it passes its own function, which is told the name without the prefix', () => {
      const asked: string[] = [];
      const result = split(LOCALES, [{ _id: 'uilocale/Login:SSO' }], {
        nameOf: (name) => {
          asked.push(name);
          return encodedName(name);
        },
      });

      expect(asked).toEqual(['Login:SSO']);
      expect(paths(result)).toEqual(['locales/Login%3ASSO.json']);
    });

    it('gives a name that does not fit in a file name its shortened form with a checksum, as the name functions do', () => {
      const long = `${'a'.repeat(300)}-1`;

      const result = split(FREE, [{ _id: long }]);

      expect(paths(result)[0]).toMatch(/^free\/a{241}~[0-9a-f]{8}\.json$/);
      expect(JSON.parse(result.fileSet.files[0].content)._id).toBe(long);
    });
  });

  describe('what a finding says', () => {
    // a finding says which object it is about in its `id`: no message holds an id, because the id is text from the tenant
    // (a control character or a bidirectional mark changes what a terminal shows) and the caller shows it in its own safe form
    const MARKER = 'secret-id-4711';
    const scenarios: [
      string,
      ListSpec,
      unknown[],
      Parameters<typeof split>[2],
    ][] = [
      [
        'a collision',
        FREE,
        [{ _id: `A-${MARKER}` }, { _id: `a-${MARKER}` }],
        undefined,
      ],
      [
        'an id that leaves no file name, whose name function throws with the id in its error',
        FREE,
        [{ _id: MARKER }],
        {
          nameOf: (name: string) => {
            throw new Error(`no name for ${name}`);
          },
        },
      ],
      [
        'an id that is not an id of the type',
        LOCALES,
        [{ _id: `uilocale/${MARKER}/x` }],
        undefined,
      ],
      [
        'an id with no prefix that is not one name',
        ROLES,
        [{ _id: `${MARKER}/x` }],
        undefined,
      ],
      [
        'an id that holds a control character or a lone surrogate, where the id never reaches a request',
        FREE,
        [{ _id: `${MARKER}\u001b[2J` }, { _id: `${MARKER}\ud800` }],
        undefined,
      ],
      [
        'an id that ends in a space',
        LOCALES,
        [{ _id: `uilocale/${MARKER} ` }],
        undefined,
      ],
      [
        'an id that holds a placeholder',
        LOCALES,
        [{ _id: `uilocale/${MARKER}\${x}` }],
        undefined,
      ],
      [
        'an entry that is not of the type',
        LOCALES,
        [{ _id: MARKER }],
        undefined,
      ],
      [
        'an entry that holds no usable id, whatever else it holds',
        LOCALES,
        [{ _id: 7, name: MARKER }, { name: MARKER }],
        undefined,
      ],
    ];

    it.each(scenarios)(
      'never holds an id in the message of %s',
      (_what, spec, objects, more) => {
        const result = split(spec, objects, more);

        expect(result.findings.length).toBeGreaterThan(0);
        for (const finding of result.findings) {
          expect(finding.message.toLowerCase()).not.toContain(MARKER);
          expect(finding.message).not.toMatch(/\p{Cc}/u);
        }
        expect(
          result.findings
            .map((finding) => finding.message)
            .join('\n')
            .toLowerCase()
        ).not.toContain(MARKER);
      }
    );

    it('has one message for each reason, the same whatever the id', () => {
      const reasons = (ids: string[]) =>
        new Set(
          split(
            LOCALES,
            ids.map((_id) => ({ _id }))
          ).findings.map((finding) => finding.message)
        );

      expect(reasons(['access', 'other', 'x/y/z', 'uilocale'])).toEqual(
        new Set([MESSAGES.notOfType])
      );
      expect(reasons(['uilocale/a/b', 'uilocale/..', 'uilocale/?x'])).toEqual(
        new Set([MESSAGES.notOneNameAfterPrefix('uilocale/')])
      );
    });

    it('says `firstId` for a collision and for nothing else', () => {
      const result = split(
        LOCALES,
        [
          { _id: 'uilocale/a' },
          { _id: 'uilocale/A' },
          { _id: 'access' },
          { _id: 'uilocale/b/c' },
          null,
        ],
        {}
      );

      expect(
        result.findings.map((finding) => [finding.kind, 'firstId' in finding])
      ).toEqual([
        ['unreadable', false],
        ['not-of-type', false],
        ['collision', true],
        ['refused', false],
      ]);
    });
  });
});

describe('a list for files that a person writes placeholders into', () => {
  const FILES = {
    'locales/a.json': JSON.stringify({ _id: 'uilocale/${PART}' }),
    'locales/b.json': '{ "_id": "uilocale/b", "value": ${WHOLE} }',
    'locales/c.JSON': JSON.stringify({ _id: 'uilocale/c' }),
  };
  const filled = (): State => {
    const state = stateOf();
    state.setEnv('PART', 'a');
    state.setEnv('WHOLE', '"text"');
    return state;
  };

  it('takes a placeholder in the `_id` and one for a whole value, and reads only `.json` unless the type says any case', async () => {
    const reads = await mergeList({
      ...LOCALES,
      reader: readerOf(FILES),
      state: filled(),
    });

    expect(reads.map(({ id }) => id)).toEqual(['uilocale/a', 'uilocale/b']);
    expect(reads[1]).toMatchObject({ object: { value: 'text' } });
  });

  it('takes the ending in any letter case, for a type that says so, in the merge and in the merge that writes', async () => {
    const spec: ListSpec = {
      ...LOCALES,
      anyCaseJsonEnding: true,
    };
    const expected = ['uilocale/a', 'uilocale/b', 'uilocale/c'];

    const reads = await mergeList({
      ...spec,
      reader: readerOf(FILES),
      state: filled(),
    });
    const written: string[] = [];
    await mergeAndWriteList({
      ...spec,
      reader: readerOf(FILES),
      state: filled(),
      write: async (_, id) => {
        written.push(id);
      },
    });

    expect(reads.map(({ id }) => id)).toEqual(expected);
    expect(written).toEqual(expected);
  });

  it('refuse a filled id that does not start with the prefix of the type', async () => {
    const state = stateOf();
    state.setEnv('ID', 'other/x');

    const [read] = await mergeList({
      ...LOCALES,
      reader: readerOf({
        'locales/a.json': JSON.stringify({ _id: '${ID}' }),
      }),
      state,
    });

    expect(read.error?.message).toContain('does not hold an id of this type');
  });
});

describe('mergeList', () => {
  const state = stateOf();
  const read = (
    files: Record<string, string>,
    spec: ListSpec = LOCALES,
    given: State = state
  ): Promise<ListRead[]> =>
    mergeList({ ...spec, reader: readerOf(files), state: given });

  /** What a caller can see of a result: the ids, the paths and whether each file was read or refused. */
  const shown = (reads: ListRead[]) =>
    reads.map(({ id, path, object, error }) => ({
      id,
      path,
      ok: object !== undefined && error === undefined,
    }));

  describe('the files of the folder', () => {
    it('reads every `.json` file of the folder, in the order of its path, and takes the id from the content', async () => {
      const reads = await read({
        'locales/b.json': '{"_id":"uilocale/zz","n":2}',
        'locales/a.json': '{"_id":"uilocale/yy","n":1}',
      });

      expect(reads).toEqual([
        {
          id: 'uilocale/yy',
          path: 'locales/a.json',
          object: { _id: 'uilocale/yy', n: 1 },
        },
        {
          id: 'uilocale/zz',
          path: 'locales/b.json',
          object: { _id: 'uilocale/zz', n: 2 },
        },
      ]);
    });

    it('never reads a file name: the same files under other names give the same ids and objects', async () => {
      const named = await read({
        'locales/fr.json': '{"_id":"uilocale/fr"}',
        'locales/en.json': '{"_id":"uilocale/en"}',
      });
      const renamed = await read({
        'locales/f0.json': '{"_id":"uilocale/en"}',
        'locales/f1.json': '{"_id":"uilocale/fr"}',
      });
      // a file that is called like another id and holds a different one
      const swapped = await read({
        'locales/fr.json': '{"_id":"uilocale/en"}',
        'locales/en.json': '{"_id":"uilocale/fr"}',
      });

      const idsOf = (reads: ListRead[]) => reads.map((r) => r.id).sort();
      expect(idsOf(renamed)).toEqual(idsOf(named));
      expect(idsOf(swapped)).toEqual(idsOf(named));
      expect(swapped.map((r) => [r.path, r.id])).toEqual([
        ['locales/en.json', 'uilocale/fr'],
        ['locales/fr.json', 'uilocale/en'],
      ]);
    });

    it('lists the folder and nothing else, and reads only its `.json` files', async () => {
      const { reader, asked } = countingReader({
        'locales/a.json': '{"_id":"uilocale/a"}',
        'locales/notes.txt': 'not read',
        // the name of a file ends in `.json`, not in `json`
        'locales/xjson': '{"_id":"uilocale/x"}',
        'locales/backupjson': '{"_id":"uilocale/backup"}',
        'locales/a.json.bak': '{"_id":"uilocale/bak"}',
        // the extension is `.json` and nothing else: the comparison is case-sensitive
        'locales/e.JSON': '{"_id":"uilocale/e"}',
        'locales/sub/b.json': '{"_id":"uilocale/b"}',
        // a folder whose name ends in `.json` is a folder, and is not read
        'locales/folder.json/d.json': '{"_id":"uilocale/d"}',
        'other/c.json': '{"_id":"uilocale/c"}',
      });

      const reads = await mergeList({ ...LOCALES, reader, state });

      expect(shown(reads)).toEqual([
        { id: 'uilocale/a', path: 'locales/a.json', ok: true },
      ]);
      expect(asked.listed).toEqual(['locales']);
      expect(asked.read).toEqual(['locales/a.json']);
    });

    it('gives nothing, and reads nothing, for a folder that does not exist and for one that is empty', async () => {
      const missing = countingReader({ 'other/x.json': '{}' });
      const empty = {
        async listDirectory() {
          return [];
        },
        async readFile() {
          throw new Error('never read');
        },
      } as FileSetReader;

      expect(
        await mergeList({ ...LOCALES, reader: missing.reader, state })
      ).toEqual([]);
      expect(missing.asked.read).toEqual([]);
      expect(await mergeList({ ...LOCALES, reader: empty, state })).toEqual([]);
    });

    it('fills the placeholders of the other values from the state, and leaves an escaped one as text', async () => {
      const given = stateOf();
      given.setEnv('HOST_ON_PUSH', 'https://openam-zion.example.com');

      const [one] = await read(
        {
          'locales/a.json':
            '{"_id":"uilocale/a","host":"${HOST_ON_PUSH}","text":"\\\\${kept}"}',
        },
        LOCALES,
        given
      );

      expect(one.object).toEqual({
        _id: 'uilocale/a',
        host: 'https://openam-zion.example.com',
        text: '${kept}',
      });
    });

    it('fails only the file that cannot be used: the others are read', async () => {
      const reads = await read({
        'locales/a.json': '{"_id":"uilocale/a"}',
        'locales/b.json': '{ not json',
        'locales/c.json': '{"_id":"uilocale/c","v":"${NO_VALUE}"}',
        'locales/d.json': '{"_id":"uilocale/d"}',
      });

      expect(shown(reads)).toEqual([
        { id: 'uilocale/a', path: 'locales/a.json', ok: true },
        { id: 'locales/b.json', path: 'locales/b.json', ok: false },
        { id: 'locales/c.json', path: 'locales/c.json', ok: false },
        { id: 'uilocale/d', path: 'locales/d.json', ok: true },
      ]);
      expect(reads[1].error).toBeInstanceOf(FrodoError);
      expect(reads[1].error?.message).toBe(
        'Error parsing JSON from locales/b.json'
      );
      expect(reads[2].error?.message).toBe(
        'No value found for placeholder "NO_VALUE"'
      );
    });

    it('takes a reader that gives something that is not text for a file that cannot be used, and names the file', async () => {
      const inner = readerOf({
        'locales/a.json': '{"_id":"uilocale/a"}',
        'locales/b.json': '{"_id":"uilocale/b"}',
      });
      const reader: FileSetReader = {
        listDirectory: (path) => inner.listDirectory(path),
        readFile: async (path) =>
          path === 'locales/a.json'
            ? (Buffer.from('{"_id":"uilocale/a"}') as unknown as string)
            : inner.readFile(path),
      };

      const reads = await mergeList({ ...LOCALES, reader, state });

      expect(shown(reads)).toEqual([
        { id: 'locales/a.json', path: 'locales/a.json', ok: false },
        { id: 'uilocale/b', path: 'locales/b.json', ok: true },
      ]);
      expect(reads[0].error?.message).toBe(
        'The reader did not return text for locales/a.json.'
      );
    });

    it('rejects when the reader cannot list the folder, which fails every file at once, and says what it was doing, with the cause', async () => {
      const reader: FileSetReader = {
        async listDirectory() {
          throw new Error('disk gone');
        },
        async readFile() {
          throw new Error('never read');
        },
      };

      const error = await mergeList({ ...LOCALES, reader, state }).catch(
        (e) => e
      );

      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe('Error listing the folder locales');
      expect(error.originalErrors[0].message).toBe('disk gone');
    });

    it('fails only the file that the reader cannot read: it is one failed object, the others are read, and the cause is kept', async () => {
      const inner = readerOf({
        'locales/a.json': '{"_id":"uilocale/a"}',
        'locales/b.json': '{"_id":"uilocale/b"}',
        'locales/c.json': '{"_id":"uilocale/c"}',
      });
      const reader: FileSetReader = {
        listDirectory: (path) => inner.listDirectory(path),
        readFile: async (path) => {
          if (path === 'locales/b.json') throw new Error('disk gone');
          return inner.readFile(path);
        },
      };

      const reads = await mergeList({ ...LOCALES, reader, state });

      expect(shown(reads)).toEqual([
        { id: 'uilocale/a', path: 'locales/a.json', ok: true },
        { id: 'locales/b.json', path: 'locales/b.json', ok: false },
        { id: 'uilocale/c', path: 'locales/c.json', ok: true },
      ]);
      expect(reads[1].error).toBeInstanceOf(FrodoError);
      expect(reads[1].error?.message).toBe('Error reading file locales/b.json');
      expect((reads[1].error as FrodoError).originalErrors[0].message).toBe(
        'disk gone'
      );
    });

    it('fails every file, one by one, when the reader cannot read any of them, and does not reject: the push then has one failed object for each', async () => {
      const reader: FileSetReader = {
        async listDirectory() {
          return [
            { name: 'a.json', isDirectory: false },
            { name: 'b.json', isDirectory: false },
          ];
        },
        async readFile() {
          throw new Error('disk gone');
        },
      };
      const write = jest.fn(async () => ({}));

      const outcomes = await mergeAndWriteList({
        ...LOCALES,
        reader,
        state,
        write,
      });

      expect(outcomes.map((o) => [o.id, o.error?.message])).toEqual([
        ['locales/a.json', 'Error processing locales/a.json'],
        ['locales/b.json', 'Error processing locales/b.json'],
      ]);
      expect(write).not.toHaveBeenCalled();
    });

    it('takes a file that is listed and not there for a file that cannot be used', async () => {
      const reader: FileSetReader = {
        async listDirectory() {
          return [{ name: 'gone.json', isDirectory: false }];
        },
        async readFile() {
          return undefined;
        },
      };

      const [one] = await mergeList({ ...LOCALES, reader, state });

      expect(one.id).toBe('locales/gone.json');
      expect(one.error?.message).toBe(
        'The file locales/gone.json does not exist.'
      );
    });
  });

  /** The message of an error and of every error nested in it. */
  const messagesOf = (error: unknown): string[] =>
    chainOf(error).map((e) => (e as Error).message);

  describe('a name that the reader lists and that is not one name of a file', () => {
    // a listing of a real folder cannot hold these names, so only a reader that is hostile or faulty gives them; the contract of
    // the reader is that every path it is asked for passes `assertFileSetPath`, and the engine makes the paths from the listing
    const GOOD: [string, string][] = [
      ['a.json', 'uilocale/a'],
      ['100%.json', 'uilocale/percent'],
      ['a%2Fb.json', 'uilocale/slash'],
      ['Login:SSO.json', 'uilocale/colon'],
      ['a b.json', 'uilocale/blank'],
      [' lead.json', 'uilocale/lead'],
      ['..json', 'uilocale/dots'],
      ['.json', 'uilocale/hidden'],
    ];
    const BAD = [
      '../x.json',
      'sub/../esc.json',
      '/abs.json',
      '//double.json',
      'a/b.json',
      'a\\b.json',
      'a\nb.json',
      'a\u001b[31mb.json',
      'a\u0000b.json',
      'C:x.json',
      'aC:x.json',
      '\ud800.json',
      `${'n'.repeat(251)}.json`,
      // a lone surrogate in a name that is refused for another reason: the message stays well formed text
      'a/b\ud800.json',
    ];

    /** A reader that lists what it is told to and answers a read for the good names only, and keeps every path it is asked for. */
    const hostileReader = (): { reader: FileSetReader; asked: string[] } => {
      const asked: string[] = [];
      const contents = new Map(
        GOOD.map(([name, id]) => [`locales/${name}`, `{"_id":"${id}"}`])
      );
      const reader: FileSetReader = {
        async listDirectory() {
          return [
            ...GOOD.map(([name]) => ({ name, isDirectory: false })),
            ...BAD.map((name) => ({ name, isDirectory: false })),
            // not files, and not `.json`: never read, so never checked
            { name: '../dir.json', isDirectory: true },
            { name: 'notes/../x.txt', isDirectory: false },
          ];
        },
        async readFile(path) {
          asked.push(path);
          // a hostile name is answered as well, so that a read of it would show in the result
          return contents.get(path) ?? '{"_id":"uilocale/never"}';
        },
      };
      return { reader, asked };
    };

    it('is never asked for the path of such a name, and still reads the good names, `100%.json` and `a%2Fb.json` among them', async () => {
      const { reader, asked } = hostileReader();

      const reads = await mergeList({ ...LOCALES, reader, state });

      expect(asked.sort()).toEqual(
        GOOD.map(([name]) => `locales/${name}`).sort()
      );
      const byPath = new Map(reads.map((r) => [r.path, r]));
      for (const [name, id] of GOOD) {
        expect(byPath.get(`locales/${name}`)).toMatchObject({
          id,
          object: { _id: id },
        });
        expect(byPath.get(`locales/${name}`)?.error).toBeUndefined();
      }
      expect(reads.map((r) => r.path)).toEqual(
        [...reads.map((r) => r.path)].sort((a, b) => (a < b ? -1 : 1))
      );
      expect(reads).toHaveLength(GOOD.length + BAD.length);
    });

    it.each(BAD)(
      'is a file that cannot be used, with its path for an id and no object, for %j',
      async (name) => {
        const { reader } = hostileReader();

        const reads = await mergeList({ ...LOCALES, reader, state });

        const one = reads.find((r) => r.path === `locales/${name}`);
        expect(one).toBeDefined();
        expect(one?.id).toBe(`locales/${name}`);
        expect(one?.object).toBeUndefined();
        expect(one?.error).toBeInstanceOf(FrodoError);
        expect(one?.error?.message).toMatch(
          /^The reader listed a file of the folder locales whose (name is not one name of a file: ".*"|path is not a path inside a file set)\.$/
        );
        // the message shows the name with its control characters as escapes, and never as the characters
        expect(one?.error?.message).not.toMatch(/\p{Cc}/u);
        expect(everythingOf(one?.error)).not.toMatch(/\u001b|\u0000/);
        expect(one?.error?.message.isWellFormed()).toBe(true);
        // and so does every message of its chain: the cause of a refused path holds the path as well
        for (const message of messagesOf(one?.error)) {
          expect(message.isWellFormed()).toBe(true);
          expect(message).not.toMatch(/\p{Cc}/u);
        }
      }
    );

    // the top message and the cause of a refused name, exactly: a name that is one segment but whose path is refused has the
    // reason of `assertFileSetPath` as its cause, a name that is not one segment has none
    const LONG_NAME = `${'n'.repeat(300)}.json`;
    const TWO_BYTE_NAME = `${'\u00e9'.repeat(130)}.json`;
    it.each([
      [
        '\ud800.json',
        'The reader listed a file of the folder locales whose path is not a path inside a file set.',
        "The path 'locales/\\ud800.json' is not a path inside a file set: it holds a character that is not text.",
      ],
      [
        LONG_NAME,
        'The reader listed a file of the folder locales whose path is not a path inside a file set.',
        `The path 'locales/${'n'.repeat(92)}...' is not a path inside a file set: it has a part of more than 255 bytes.`,
      ],
      [
        TWO_BYTE_NAME,
        'The reader listed a file of the folder locales whose path is not a path inside a file set.',
        `The path 'locales/${'\u00e9'.repeat(92)}...' is not a path inside a file set: it has a part of more than 255 bytes.`,
      ],
      [
        'a/b\ud800.json',
        'The reader listed a file of the folder locales whose name is not one name of a file: "a/b\\ud800.json".',
        undefined,
      ],
      [
        'a\u001b[2Jb\ud800.json',
        'The reader listed a file of the folder locales whose name is not one name of a file: "a\\u001b[2Jb\\ud800.json".',
        undefined,
      ],
      [
        '../x.json',
        'The reader listed a file of the folder locales whose name is not one name of a file: "../x.json".',
        undefined,
      ],
    ])(
      'says why in its cause when the path is what is refused, and has no cause when the name is, for %j',
      async (name, message, cause) => {
        const reader: FileSetReader = {
          async listDirectory() {
            return [{ name, isDirectory: false }];
          },
          async readFile() {
            throw new Error('must not be asked');
          },
        };

        const [one] = await mergeList({ ...LOCALES, reader, state });

        expect(one.error?.message).toBe(message);
        if (cause === undefined) {
          expect(one.error?.originalErrors).toEqual([]);
        } else {
          expect(one.error?.originalErrors).toHaveLength(1);
          const [reason] = one.error?.originalErrors ?? [];
          // the reason of the gate itself: a plain error, not one of the library, with the text that the gate gives
          expect(reason).not.toBeInstanceOf(FrodoError);
          expect(reason.name).toBe('Error');
          expect(reason.message).toBe(cause);
        }
      }
    );

    it('does not reject the whole set: the other files are read, and the list is the same as for the good names plus one failure for each bad one', async () => {
      const { reader } = hostileReader();

      const reads = await mergeList({ ...LOCALES, reader, state });

      expect(reads.filter((r) => r.error === undefined)).toHaveLength(
        GOOD.length
      );
      expect(reads.filter((r) => r.error !== undefined)).toHaveLength(
        BAD.length
      );
    });

    it('cuts a long name in the message', async () => {
      const long = `${'x'.repeat(400)}/y.json`;
      const reader: FileSetReader = {
        async listDirectory() {
          return [{ name: long, isDirectory: false }];
        },
        async readFile() {
          throw new Error('must not be asked');
        },
      };

      const [one] = await mergeList({ ...LOCALES, reader, state });

      expect(one.error?.message.length).toBeLessThan(220);
      expect(one.error?.message).toContain('...');
    });

    it('is a failed outcome of the push for each such name, with nothing written for it, and the good files are written', async () => {
      const { reader, asked } = hostileReader();
      const write = jest.fn(async () => ({}));

      const outcomes = await mergeAndWriteList({
        ...LOCALES,
        reader,
        state,
        write,
      });

      expect(write).toHaveBeenCalledTimes(GOOD.length);
      expect(asked).toHaveLength(GOOD.length);
      expect(outcomes).toHaveLength(GOOD.length + BAD.length);
      expect(outcomes.filter((o) => o.error !== undefined)).toHaveLength(
        BAD.length
      );
      for (const name of BAD) {
        const outcome = outcomes.find((o) => o.id === `locales/${name}`);
        expect(outcome?.error).toBeInstanceOf(FrodoError);
        // the id of the outcome is the path as it was listed, and the message that a program prints holds no raw control character
        expect(outcome?.id).toBe(`locales/${name}`);
        expect(outcome?.error?.message).toMatch(/^Error processing locales\//);
        expect(outcome?.error?.message).not.toMatch(/\p{Cc}/u);
        // every message of the chain, the cause of a refused path among them, is well-formed text without a control character
        for (const message of messagesOf(outcome?.error)) {
          expect(message.isWellFormed()).toBe(true);
          expect(message).not.toMatch(/\p{Cc}/u);
        }
      }
    });

    it.each([
      ['\ud800.json', 'Error processing locales/\\ud800.json'],
      ['a/b\ud800.json', 'Error processing locales/a/b\\ud800.json'],
      [
        'a\u001b[2Jb\ud800.json',
        'Error processing locales/a\\u001b[2Jb\\ud800.json',
      ],
    ])(
      'writes a control character and a lone surrogate of the path as escapes in the message of its outcome, and keeps the path for the id, for %j',
      async (name, message) => {
        const reader: FileSetReader = {
          async listDirectory() {
            return [{ name, isDirectory: false }];
          },
          async readFile() {
            throw new Error('must not be asked');
          },
        };

        const outcomes = await mergeAndWriteList({
          ...LOCALES,
          reader,
          state,
          write: jest.fn(async () => ({})),
        });

        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].id).toBe(`locales/${name}`);
        expect(outcomes[0].error?.message).toBe(message);
        expect(outcomes[0].error?.message.isWellFormed()).toBe(true);
      }
    );
  });

  describe('a file that does not hold an id that is usable', () => {
    it.each([
      ['no `_id`', '{"a":1}'],
      ['a null `_id`', '{"_id":null}'],
      ['`null`', 'null'],
      ['an array', '["uilocale/a"]'],
      ['a number', '5'],
    ])(
      'refuses a file with %s, with its path for an id',
      async (_what, text) => {
        const [one] = await read({ 'locales/x.json': text });

        expect(one.id).toBe('locales/x.json');
        expect(one.object).toBeUndefined();
        expect(one.error).toBeInstanceOf(FrodoError);
        expect(one.error?.message).toBe(
          'The file locales/x.json holds no _id.'
        );
      }
    );

    it.each([
      ['an empty `_id`', '{"_id":""}'],
      ['a number for an `_id`', '{"_id":7}'],
      ['a list for an `_id`', '{"_id":["uilocale/a"]}'],
      ['an object for an `_id`', '{"_id":{"a":1}}'],
    ])('refuses a file with %s', async (_what, text) => {
      const [one] = await read({ 'locales/x.json': text });

      expect(one.id).toBe('locales/x.json');
      expect(one.error?.message).toBe(
        'The file locales/x.json holds an _id that is empty or not a text.'
      );
    });
  });

  describe('the id of the type', () => {
    it.each([
      ['access'],
      ['uilocale'],
      ['uilocale2/x'],
      ['abcdefghijkl'],
      ['../managed/alpha_user'],
      ['uilocale/..'],
      ['uilocale/.'],
      ['uilocale/'],
      ['uilocale/a/b'],
      ['uilocale/x?_action=y'],
      ['uilocale/x#f'],
      ['uilocale/a%2fb'],
      ['uilocale/a\\b'],
      ['uilocale/x\ud800'],
      // a space at the end is cut off by the URL parser: these would be the requests for `uilocale/..`, `uilocale` and `uilocale/fr`
      ['uilocale/.. '],
      ['uilocale/. '],
      ['uilocale/fr '],
      ['uilocale/ fr'],
      ['uilocale/fr\u00a0'],
      ['uilocale/fr\u2003'],
      // a path parameter on a dot, or on no name
      ['uilocale/..;'],
      ['uilocale/.;x=y'],
      ['uilocale/.. ;x'],
      ['uilocale/. ;..'],
      ['uilocale/.\u2003;'],
      ['uilocale/..\u3000;x'],
      ['uilocale/;..'],
      ['uilocale/;x'],
      // a blank at the start of a value of any length
      ['uilocale/ en-US'],
    ])(
      'refuses a file that holds %j, with its path for an id, and the message does not hold the id',
      async (id) => {
        const reads = await read({
          'locales/a.json': JSON.stringify({ _id: id }),
          'locales/b.json': '{"_id":"uilocale/b"}',
        });

        expect(shown(reads)).toEqual([
          { id: 'locales/a.json', path: 'locales/a.json', ok: false },
          { id: 'uilocale/b', path: 'locales/b.json', ok: true },
        ]);
        expect(reads[0].error?.message).toBe(
          notAnIdOfThisType('locales/a.json', 'uilocale/')
        );
      }
    );

    it('names no id in what it says, whatever the id holds: the message is the same for every id that fails', async () => {
      const messages = new Set<string>();
      for (const id of ['access', '../x', 'uilocale/a/b', 'uilocale/..']) {
        const [one] = await read({
          'locales/a.json': JSON.stringify({ _id: id }),
        });
        messages.add(String(one.error?.message));
      }

      expect(messages.size).toBe(1);
    });

    it('takes one name and no prefix when the type has none, and any text when the id never reaches a request', async () => {
      const roles = await read(
        {
          'roles/a.json': '{"_id":"openidm-admin"}',
          'roles/b.json': '{"_id":"a/b"}',
        },
        ROLES
      );
      const free = await read(
        {
          'free/a.json': '{"_id":"a/b"}',
          'free/b.json': '{"_id":"x\\ud800"}',
          'free/c.json': '{"_id":"a\\u0000b"}',
          'free/d.json': '{"_id":"a\\u001bb"}',
          'free/e.json': '{"_id":" a "}',
        },
        FREE
      );

      expect(shown(roles)).toEqual([
        { id: 'openidm-admin', path: 'roles/a.json', ok: true },
        { id: 'roles/b.json', path: 'roles/b.json', ok: false },
      ]);
      expect(roles[1].error?.message).toBe(
        notAnIdOfThisType('roles/b.json', '')
      );
      expect(shown(free)).toEqual([
        { id: 'a/b', path: 'free/a.json', ok: true },
        { id: 'free/b.json', path: 'free/b.json', ok: false },
        { id: 'free/c.json', path: 'free/c.json', ok: false },
        { id: 'free/d.json', path: 'free/d.json', ok: false },
        { id: ' a ', path: 'free/e.json', ok: true },
      ]);
      // no id reaches a request in this mode, but it is the id of an outcome and of an error: no control character, no lone surrogate
      for (const refused of [free[1], free[2], free[3]]) {
        expect(refused.error?.message).toBe(
          `The file ${refused.path} holds an _id with a control character or a character that is not text.`
        );
      }
    });

    it('takes ids that differ in case for two ids: the comparison is exact', async () => {
      const reads = await read({
        'locales/a.json': '{"_id":"uilocale/FR"}',
        'locales/b.json': '{"_id":"uilocale/fr"}',
      });

      expect(shown(reads).map((r) => r.ok)).toEqual([true, true]);
    });
  });

  describe('an id that two files hold', () => {
    const twice = {
      'locales/a.json': '{"_id":"uilocale/zq-4711","n":1}',
      'locales/b.json': '{"_id":"uilocale/zq-4711","n":2}',
      'locales/c.json': '{"_id":"uilocale/other"}',
    };

    it('refuses the later file in the order of the paths, names the earlier PATH, and never the id', async () => {
      const reads = await read(twice);

      expect(shown(reads)).toEqual([
        { id: 'uilocale/zq-4711', path: 'locales/a.json', ok: true },
        { id: 'locales/b.json', path: 'locales/b.json', ok: false },
        { id: 'uilocale/other', path: 'locales/c.json', ok: true },
      ]);
      expect(reads[0].object).toEqual({ _id: 'uilocale/zq-4711', n: 1 });
      expect(reads[1].error?.message).toBe(
        'The file locales/b.json holds the same _id as the file locales/a.json.'
      );
      expect(everythingOf(reads[1].error)).not.toContain('zq-4711');
    });

    it('refuses the same file whatever order the reader lists them in', async () => {
      const inner = readerOf(twice);
      const reversed: FileSetReader = {
        listDirectory: async (path) =>
          [...((await inner.listDirectory(path)) ?? [])].reverse(),
        readFile: (path) => inner.readFile(path),
      };

      const reads = await mergeList({ ...LOCALES, reader: reversed, state });

      expect(shown(reads)).toEqual(shown(await read(twice)));
      expect(reads[1].error?.message).toBe(
        'The file locales/b.json holds the same _id as the file locales/a.json.'
      );
    });

    it('holds a file that is refused for another reason to no id: a later file with that id is read', async () => {
      const reads = await read({
        'locales/a.json': '{"_id":"uilocale/x","v":"${NO_VALUE}"}',
        'locales/b.json': '{"_id":"uilocale/x"}',
      });

      expect(shown(reads).map((r) => r.ok)).toEqual([false, true]);
    });

    it('refuses a second file whose id has upper-case letters, as it does for one that has none: the comparison is exact in both directions', async () => {
      const reads = await read({
        'locales/a.json': '{"_id":"uilocale/en-US","n":1}',
        'locales/b.json': '{"_id":"uilocale/en-US","n":2}',
        'locales/c.json': '{"_id":"uilocale/en-us","n":3}',
      });

      expect(shown(reads)).toEqual([
        { id: 'uilocale/en-US', path: 'locales/a.json', ok: true },
        { id: 'locales/b.json', path: 'locales/b.json', ok: false },
        { id: 'uilocale/en-us', path: 'locales/c.json', ok: true },
      ]);
      expect(reads[1].error?.message).toBe(
        'The file locales/b.json holds the same _id as the file locales/a.json.'
      );
    });

    it('compares the ids as they are written, not trimmed, in the mode where an id may start or end with a blank: the same id twice is refused, a blank more is another id', async () => {
      const reads = await read(
        {
          'free/a.json': '{"_id":" a "}',
          'free/b.json': '{"_id":" a "}',
          'free/c.json': '{"_id":"a"}',
          'free/d.json': '{"_id":"a "}',
        },
        FREE
      );

      expect(shown(reads)).toEqual([
        { id: ' a ', path: 'free/a.json', ok: true },
        { id: 'free/b.json', path: 'free/b.json', ok: false },
        { id: 'a', path: 'free/c.json', ok: true },
        { id: 'a ', path: 'free/d.json', ok: true },
      ]);
      expect(reads[1].error?.message).toBe(
        'The file free/b.json holds the same _id as the file free/a.json.'
      );
    });

    it('refuses a second file in every mode', async () => {
      const files = {
        'free/a.json': '{"_id":"same"}',
        'free/b.json': '{"_id":"same"}',
      };

      const reads = await read(files, FREE);

      expect(shown(reads).map((r) => r.ok)).toEqual([true, false]);
    });
  });

  describe('an id that a placeholder makes, or that holds `${`', () => {
    // the canary is a value that must be in no message: it is the value of a name
    const CANARY = 'canary-value-that-must-never-be-shown-4711';
    const withName = (value: string): State => {
      const given = stateOf();
      given.setEnv('CANARY_NAME', value);
      return given;
    };
    const merge = (spec: ListSpec, text: string, state: State) =>
      mergeList({
        ...spec,
        reader: readerOf({ [`${spec.folder}/a.json`]: text }),
        state,
      });

    it.each([
      [
        'a prefixed id',
        LOCALES,
        '{"_id":"uilocale/${CANARY_NAME}"}',
        'fr',
        'uilocale/fr',
      ],
      [
        'an id with no prefix',
        ROLES,
        '{"_id":"a-${CANARY_NAME}"}',
        'fr',
        'a-fr',
      ],
      [
        'an id that never reaches a request',
        FREE,
        '{"_id":"${CANARY_NAME}"}',
        'a/b ?',
        'a/b ?',
      ],
      [
        'an id from Base64',
        LOCALES,
        '{"_id":"uilocale/${BASE64:CANARY_NAME}"}',
        'ZnI=',
        'uilocale/fr',
      ],
      [
        'an id that is one placeholder without quotes',
        LOCALES,
        '{"_id":${CANARY_NAME}}',
        '"uilocale/fr"',
        'uilocale/fr',
      ],
    ])('takes %s', async (_what, spec, text, value, id) => {
      const reads = await merge(spec, text, withName(value));

      expect(reads).toEqual([
        { id, path: `${spec.folder}/a.json`, object: { _id: id } },
      ]);
    });

    it.each([
      [
        'a value that is more than one name',
        '{"_id":"uilocale/${CANARY_NAME}"}',
        `${CANARY}/../x`,
        'does not hold an id of this type',
      ],
      [
        'a value that leaves the prefix',
        '{"_id":"${CANARY_NAME}"}',
        `${CANARY}`,
        'does not hold an id of this type',
      ],
      [
        'a value that holds a `${`',
        '{"_id":"uilocale/${CANARY_NAME}"}',
        `${CANARY}\${x}`,
        'holds an _id with a placeholder opener',
      ],
      [
        'a value without quotes that is no text',
        '{"_id":${CANARY_NAME}}',
        '5',
        'holds an _id that is empty or not a text',
      ],
    ])(
      'refuses %s as it refuses the same id written out, and the value is nowhere',
      async (_what, text, value, why) => {
        const reads = await merge(LOCALES, text, withName(value));

        expect(reads).toHaveLength(1);
        expect(reads[0].id).toBe('locales/a.json');
        expect(reads[0].error?.message).toContain(why);
        expect(everythingOf(reads[0].error)).not.toContain(CANARY);
        expect(inspect(reads, { depth: null })).not.toContain(CANARY);
      }
    );

    it('fails for a name that has no value, and names it', async () => {
      const [one] = await merge(
        LOCALES,
        '{"_id":"uilocale/${CANARY_NAME}"}',
        stateOf()
      );

      expect(one.error?.message).toBe(
        'No value found for placeholder "CANARY_NAME"'
      );
    });

    it('does not print the value of a variable of the process that makes no id', async () => {
      process.env.ENG1_CANARY_NAME = `${CANARY}/x`;
      const given = stateOf();
      given.setUseProcessEnvironmentForPlaceholders(true);
      try {
        const [one] = await merge(
          LOCALES,
          '{"_id":"uilocale/${ENG1_CANARY_NAME}"}',
          given
        );

        expect(one.error).toBeInstanceOf(FrodoError);
        expect(everythingOf(one.error)).not.toContain(CANARY);
        expect(inspect(one, { depth: null })).not.toContain(CANARY);
      } finally {
        delete process.env.ENG1_CANARY_NAME;
      }
    });

    it('reads the id as the text of the file holds it: an escaped `${`, and a `$` and a `{` that a JSON escape writes, are `${` too', async () => {
      const reads = await read({
        // the text of the file has two backslashes before `${`, which a push of a pulled file writes for a literal `${`
        'locales/a.json': '{"_id":"uilocale/a\\\\${x}"}',
        // the text of the file does not hold `${`, the id that it parses to does
        'locales/b.json': '{"_id":"uilocale/b\\u0024{X}"}',
        'locales/c.json': '{"_id":"uilocale/c$\\u007bX}"}',
      });

      expect(shown(reads).map((r) => r.ok)).toEqual([false, false, false]);
      for (const one of reads) {
        expect(one.error?.message).toContain(
          'holds an _id with a placeholder opener'
        );
      }
    });

    it('refuses an id that a value of the state would change into another: the id of the file is the id that its text holds', async () => {
      // the value makes the name of a member `_id`, which a parse takes for the id of the file. A value cannot add a member
      // of its own: it is the content of its string
      const given = stateOf();
      given.setEnv('MEMBER', '_id');
      given.setEnv('CANARY_NAME', `uilocale/zz-4711-${CANARY}`);

      const [one] = await mergeList({
        ...LOCALES,
        reader: readerOf({
          'locales/a.json': '{"_id":"uilocale/a","${MEMBER}":"${CANARY_NAME}"}',
        }),
        state: given,
      });

      expect(one.id).toBe('locales/a.json');
      expect(one.error?.message).toBe(
        'The file locales/a.json holds a placeholder in the name of a member.'
      );
      expect(everythingOf(one.error)).not.toContain(CANARY);
      expect(everythingOf(one.error)).not.toContain('zz-4711');
    });

    it('does not take a text that is not JSON for a file that its placeholders could save: the error is the one of the parse', async () => {
      const [one] = await read({ 'locales/a.json': '{ no' });

      expect(one.error?.message).toBe('Error parsing JSON from locales/a.json');
    });
  });

  describe('a file that is not JSON once its placeholders are filled', () => {
    // V8 puts a window of the text that failed into the message of its parse error, and the text is the one after the fill: a
    // value of the state or of the process would reach the error of the file, the chain of its causes and its stack
    let restore: () => void = () => undefined;
    afterEach(() => restore());

    describe.each(['state', 'environment'] as const)(
      'with the values in the %s',
      (mode) => {
        it.each(textsThatFailAfterTheFill('"_id":"uilocale/a",'))(
          'fails only the file that is $name, names it, and shows no part of the value',
          async ({ text }) => {
            const given = stateOf();
            restore = holdFillValues(given, mode);

            const reads = await mergeList({
              ...LOCALES,
              reader: readerOf({
                'locales/a.json': text,
                'locales/b.json': '{"_id":"uilocale/b"}',
              }),
              state: given,
            });

            expect(shown(reads)).toEqual([
              { id: 'locales/a.json', path: 'locales/a.json', ok: false },
              { id: 'uilocale/b', path: 'locales/b.json', ok: true },
            ]);
            const error = reads[0].error;
            expect(error?.message).toBe(notOneJsonValue('locales/a.json'));
            expect(everythingOf(error)).not.toContain(FILL_SECRET_START);
            expect(
              chainOf(error).filter((e) => e instanceof SyntaxError)
            ).toEqual([]);
            expect(inspect(reads, { depth: null })).not.toContain(
              FILL_SECRET_START
            );
          }
        );

        it('refuses a whole file that is one value with an id that is none, with no part of the value in the message', async () => {
          const given = stateOf();
          restore = holdFillValues(given, mode, {
            [FILL_NAMES.document]: `{"_id":"uilocale/${FILL_SECRET}/x"}`,
          });

          const [one] = await mergeList({
            ...LOCALES,
            reader: readerOf({
              'locales/a.json': `\${${FILL_NAMES.document}}`,
            }),
            state: given,
          });

          expect(one.error?.message).toContain(
            'does not hold an id of this type'
          );
          expect(everythingOf(one.error)).not.toContain(FILL_SECRET_START);
        });
      }
    );
  });
});

describe('mergeAndWriteList', () => {
  const state = stateOf();
  const written = () => {
    const calls: [Record<string, unknown>, string][] = [];
    const write = jest.fn(
      async (object: Record<string, unknown>, id: string) => {
        calls.push([object, id]);
        return { answered: id };
      }
    );
    return { write, calls };
  };

  it('writes every object in the order of the ids, one outcome for each, with the id of the file and its object', async () => {
    const { write, calls } = written();

    const outcomes = await mergeAndWriteList({
      ...LOCALES,
      reader: readerOf({
        'locales/1.json': '{"_id":"uilocale/c","n":3}',
        'locales/2.json': '{"_id":"uilocale/a","n":1}',
        'locales/3.json': '{"_id":"uilocale/b","n":2}',
      }),
      state,
      write,
    });

    expect(outcomes).toEqual([
      { id: 'uilocale/a' },
      { id: 'uilocale/b' },
      { id: 'uilocale/c' },
    ]);
    expect(calls.map(([object, id]) => [id, object.n])).toEqual([
      ['uilocale/a', 1],
      ['uilocale/b', 2],
      ['uilocale/c', 3],
    ]);
  });

  it('refuses a file that is not an object of the type: its outcome has its path for an id and the error, and nothing is written for it', async () => {
    const { write, calls } = written();

    const outcomes = await mergeAndWriteList({
      ...LOCALES,
      reader: readerOf({
        'locales/a.json': '{"_id":"access"}',
        'locales/b.json': '{"_id":"../managed/alpha_user"}',
        'locales/c.json': '{"_id":"uilocale/x?_action=y"}',
        'locales/d.json': '{"_id":"uilocale/a/b"}',
        'locales/e.json': '{"_id":"uilocale/ok"}',
      }),
      state,
      write,
    });

    expect(outcomes.map((o) => [o.id, o.error === undefined])).toEqual([
      ['locales/a.json', false],
      ['locales/b.json', false],
      ['locales/c.json', false],
      ['locales/d.json', false],
      ['uilocale/ok', true],
    ]);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(outcomes[0].error?.message).toBe('Error processing locales/a.json');
    expect(outcomes[0].error?.originalErrors[0].message).toBe(
      notAnIdOfThisType('locales/a.json', 'uilocale/')
    );
    expect(calls.map(([, id]) => id)).toEqual(['uilocale/ok']);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('writes only ids whose request goes to the object of that id: the URL that is built from each is the folder and the id', async () => {
    // what a write does with the id: it builds the URL of the request as the request layer does (the WHATWG parser)
    const urls: [string, string][] = [];
    const write = jest.fn(
      async (_object: Record<string, unknown>, id: string) => {
        const url = new URL(
          `https://openam-matrix.example.com/openidm/config/${id}`
        );
        urls.push([id, url.pathname]);
        return {};
      }
    );
    const files: Record<string, string> = {};
    [
      'uilocale/.. ',
      'uilocale/. ',
      'uilocale/fr ',
      'uilocale/ fr',
      'uilocale/..;',
      'uilocale/.;x',
      'uilocale/.. ;x',
      'uilocale/. ;..',
      'uilocale/..\u00a0;',
      'uilocale/;..',
      'uilocale/;x',
      'uilocale/ en-US',
      'uilocale/..',
      'uilocale/a/b',
      'uilocale/x?_action=y',
      'uilocale/fr',
      'uilocale/My Schedule',
      'uilocale/en-US',
    ].forEach((id, index) => {
      files[`locales/f${String(index).padStart(2, '0')}.json`] = JSON.stringify(
        { _id: id }
      );
    });

    const outcomes = await mergeAndWriteList({
      ...LOCALES,
      reader: readerOf(files),
      state,
      write,
    });

    expect(urls.map(([id]) => id).sort()).toEqual([
      'uilocale/My Schedule',
      'uilocale/en-US',
      'uilocale/fr',
    ]);
    for (const [id, pathname] of urls) {
      expect(decodeURIComponent(pathname)).toBe(`/openidm/config/${id}`);
    }
    expect(outcomes.filter((o) => o.error === undefined)).toHaveLength(3);
    expect(outcomes.filter((o) => o.error !== undefined)).toHaveLength(15);
  });

  it('sorts a file that was refused among the others by its path, as that is its id', async () => {
    const { write } = written();

    const outcomes = await mergeAndWriteList({
      ...FREE,
      reader: readerOf({
        'free/a.json': '{"_id":"zzz"}',
        'free/b.json': '{ no',
        'free/c.json': '{"_id":"AAA"}',
      }),
      state,
      write,
    });

    // ids in ordinal order: `AAA`, then the path `free/b.json`, then `zzz`
    expect(outcomes.map((o) => o.id)).toEqual(['AAA', 'free/b.json', 'zzz']);
  });

  it('gives the write the object and its id and nothing else', async () => {
    const { write } = written();

    const outcomes = await mergeAndWriteList({
      ...LOCALES,
      reader: readerOf({ 'locales/a.json': '{"_id":"uilocale/a"}' }),
      state,
      write,
    });

    expect(outcomes).toEqual([{ id: 'uilocale/a' }]);
    expect(write.mock.calls).toHaveLength(1);
    expect(write.mock.calls[0]).toHaveLength(2);
    expect(write.mock.calls[0][1]).toBe('uilocale/a');
  });

  describe('a caller that still hands in a result callback or a left-out callback (JavaScript, or a cast)', () => {
    const FILES = {
      'locales/a.json': '{"_id":"uilocale/a"}',
      'locales/b.json': '{"_id":"access"}',
      'locales/c.json': '{ not json',
      'locales/d.json': '{"_id":"uilocale/d"}',
    };

    it('is not told how any file ended, the refused ones and the failed write included, and the outcomes are those of a push without them', async () => {
      const failing = (calls: unknown[][]) =>
        jest.fn(async (...given: unknown[]) => {
          calls.push(given);
          if (given[1] === 'uilocale/d')
            throw new Error('the server refused it');
          return { answered: given[1] };
        });
      const withoutCalls: unknown[][] = [];
      const without = await mergeAndWriteList({
        ...LOCALES,
        reader: readerOf(FILES),
        state,
        write: failing(withoutCalls),
      });
      const resultCallback = jest.fn();
      const leftOutCallback = jest.fn();
      const handedCalls: unknown[][] = [];
      const write = failing(handedCalls);

      const handed = await mergeAndWriteList({
        ...LOCALES,
        reader: readerOf(FILES),
        state,
        write,
        resultCallback,
        leftOutCallback,
      } as never);

      expect(resultCallback).not.toHaveBeenCalled();
      expect(leftOutCallback).not.toHaveBeenCalled();
      // one refused id, one file that is not JSON, one write that fails, one that succeeds
      expect(handed.map((o) => [o.id, o.error?.message])).toEqual([
        ['locales/b.json', 'Error processing locales/b.json'],
        ['locales/c.json', 'Error processing locales/c.json'],
        ['uilocale/a', undefined],
        ['uilocale/d', 'Error processing uilocale/d'],
      ]);
      expect(handed).toEqual(without);
      // the write is asked for the same objects, with the object and the id alone: the callbacks are not handed on
      expect(handedCalls).toEqual(withoutCalls);
      expect(handedCalls.map((given) => given.length)).toEqual([2, 2]);
      expect(handedCalls.flat()).not.toContain(leftOutCallback);
    });

    it('does not end the run with the error of a callback that throws: the objects after it are written', async () => {
      const { write, calls } = written();
      const resultCallback = jest.fn(() => {
        throw new Error('the callback broke');
      });

      const outcomes = await mergeAndWriteList({
        ...LOCALES,
        reader: readerOf({
          'locales/a.json': '{"_id":"uilocale/a"}',
          'locales/b.json': '{"_id":"uilocale/b"}',
        }),
        state,
        write,
        resultCallback,
      } as never);

      expect(outcomes).toEqual([{ id: 'uilocale/a' }, { id: 'uilocale/b' }]);
      expect(calls.map(([, id]) => id)).toEqual(['uilocale/a', 'uilocale/b']);
      expect(resultCallback).not.toHaveBeenCalled();
    });
  });

  it('is an outcome with the error for an object that the write fails on, and the others are written', async () => {
    const write = jest.fn(
      async (_object: Record<string, unknown>, id: string) => {
        if (id === 'uilocale/b') throw new Error('the server refused it');
        return {};
      }
    );

    const outcomes = await mergeAndWriteList({
      ...LOCALES,
      reader: readerOf({
        'locales/a.json': '{"_id":"uilocale/a"}',
        'locales/b.json': '{"_id":"uilocale/b"}',
        'locales/c.json': '{"_id":"uilocale/c"}',
      }),
      state,
      write,
    });

    expect(outcomes.map((o) => [o.id, o.error?.message])).toEqual([
      ['uilocale/a', undefined],
      ['uilocale/b', 'Error processing uilocale/b'],
      ['uilocale/c', undefined],
    ]);
    expect(outcomes[1].error?.originalErrors[0].message).toBe(
      'the server refused it'
    );
  });

  it('gives nothing, and writes nothing, for a folder that is not there', async () => {
    const { write } = written();

    await expect(
      mergeAndWriteList({ ...LOCALES, reader: readerOf({}), state, write })
    ).resolves.toEqual([]);
    expect(write).not.toHaveBeenCalled();
  });

  it('shows no value of the state anywhere when a placeholder fills an id that is refused: not in the outcome, the output', async () => {
    const CANARY = 'canary-value/../that-must-never-be-shown-4711';
    const given = stateOf();
    given.setEnv('CANARY_NAME', CANARY);
    const { write } = written();
    const printed: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
      (name) =>
        jest.spyOn(console, name).mockImplementation((...a: unknown[]) => {
          printed.push(a.map(String).join(' '));
        })
    );
    const out = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk: unknown) => {
        printed.push(String(chunk));
        return true;
      });
    const err = jest
      .spyOn(process.stderr, 'write')
      .mockImplementation((chunk: unknown) => {
        printed.push(String(chunk));
        return true;
      });
    let outcomes;
    try {
      outcomes = await mergeAndWriteList({
        ...LOCALES,
        reader: readerOf({
          'locales/a.json': '{"_id":"uilocale/${CANARY_NAME}"}',
          'locales/b.json': '{"_id":"${CANARY_NAME}"}',
        }),
        state: given,
        write,
      });
    } finally {
      [...spies, out, err].forEach((spy) => spy.mockRestore());
    }

    expect(outcomes).toHaveLength(2);
    expect(outcomes.every((o) => o.error instanceof FrodoError)).toBe(true);
    expect(write).not.toHaveBeenCalled();
    expect(inspect(outcomes, { depth: null })).not.toContain(CANARY);
    expect(everythingOf(outcomes[0].error)).not.toContain(CANARY);
    expect(everythingOf(outcomes[1].error)).not.toContain(CANARY);
    expect(printed.join('\n')).not.toContain(CANARY);
  });
});

describe('assertBounded and the volume of a type', () => {
  const UNBOUNDED = {
    key: 'oauth2-clients',
    volume: 'unbounded',
    secrets: 'none',
  } as const;

  it('throws a FrodoError that names the type, for a type that is unbounded', () => {
    let error: unknown;
    try {
      assertBounded(UNBOUNDED);
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(FrodoError);
    expect((error as Error).message).toMatch(
      /^The configuration type 'oauth2-clients' is unbounded: /
    );
  });

  it.each([
    ['bounded', { key: 'x', volume: 'bounded' } as const],
    ['not given', { key: 'x' }],
  ])('lets a type pass whose volume is %s', (_what, type) => {
    expect(() => assertBounded(type)).not.toThrow();
  });

  it('names no option of a command line and no environment variable', () => {
    let message = '';
    try {
      assertBounded(UNBOUNDED);
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).not.toBe('');
    expect(message).not.toMatch(/--|FRODO_/);
  });

  it('is the first thing that splitList does: it reads none of the objects', () => {
    const touched: unknown[] = [];
    const objects = new Proxy([] as unknown[], {
      get(target, property, receiver) {
        touched.push(property);
        return Reflect.get(target, property, receiver);
      },
    });

    expect(() =>
      splitList({
        ...LOCALES,
        type: UNBOUNDED,
        objects,
        keepRev: false,
        keepModifiedProperties: false,
      })
    ).toThrow('is unbounded');
    expect(touched).toEqual([]);
  });

  it('is the first thing that mergeList does: it lists nothing and reads nothing', async () => {
    const { reader, asked } = countingReader({
      'locales/a.json': '{"_id":"uilocale/a"}',
    });

    await expect(
      mergeList({ ...LOCALES, type: UNBOUNDED, reader, state: stateOf() })
    ).rejects.toThrow('is unbounded');
    expect(asked).toEqual({ read: [], listed: [] });
  });

  it('is the first thing that mergeAndWriteList does: it lists nothing, reads nothing and writes nothing', async () => {
    const { reader, asked } = countingReader({
      'locales/a.json': '{"_id":"uilocale/a"}',
    });
    const write = jest.fn(async () => ({}));

    await expect(
      mergeAndWriteList({
        ...LOCALES,
        type: UNBOUNDED,
        reader,
        state: stateOf(),
        write,
      })
    ).rejects.toThrow('is unbounded');
    expect(asked).toEqual({ read: [], listed: [] });
    expect(write).not.toHaveBeenCalled();
  });

  it('passes a bounded type through all three, and the descriptor of a type is a spec of its own: the flag has one source', async () => {
    const descriptor = { key: 'locales', volume: 'bounded', scope: 'global' };
    const spec: ListSpec = { ...LOCALES, type: descriptor as never };

    expect(split(spec, [{ _id: 'uilocale/fr' }]).fileSet.files).toHaveLength(1);
    expect(
      await mergeList({
        ...spec,
        reader: readerOf({ 'locales/a.json': '{"_id":"uilocale/a"}' }),
        state: stateOf(),
      })
    ).toHaveLength(1);
  });
});

describe('the list functions stay in the engine', () => {
  const engine = sourceText('ops/internal/FileSetEngine.ts');

  it('know no type: no word of the IDM, of a config path or of a locale', () => {
    expect(engine).not.toMatch(/uilocale|openidm|config\//i);
  });

  it('import the segment test from a module of the utilities, and no file system', () => {
    const imports = importSpecifiersOf('src/ops/internal/FileSetEngine.ts');

    expect(imports).toContain('../../utils/RequestPathUtils');
    expect(imports.filter((s) => /^(node:)?fs/.test(s))).toEqual([]);
  });

  it('print nothing, whatever they find', async () => {
    const printed: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
      (name) =>
        jest.spyOn(console, name).mockImplementation((...a: unknown[]) => {
          printed.push(a.map(String).join(' '));
        })
    );
    const out = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk: unknown) => {
        printed.push(String(chunk));
        return true;
      });
    try {
      split(LOCALES, [{ _id: 'access' }, null, { _id: 'uilocale/a/b' }]);
      await mergeAndWriteList({
        ...LOCALES,
        reader: readerOf({ 'locales/a.json': '{"_id":"access"}' }),
        state: stateOf(),
        write: async () => ({}),
      });
    } finally {
      [...spies, out].forEach((spy) => spy.mockRestore());
    }

    expect(printed).toEqual([]);
  });
});

// ── A list whose objects keep a text in a file of their own ─────────────────────────────────────────────────────────

/** The folder of the texts of the notes, which the type owns besides the folder of the notes. */
const NOTES_TEXT = 'notes-text';

/**
 * A type whose objects have a text that is taken out into `notes-text/<group>/<name>.txt`: the JSON holds `{ "file": "<group>/<name>.txt" }`
 * in its place. An entry whose `role` is `other` is not a note, an entry whose text is not a text cannot be written.
 * @param {Partial<ListCompanions>} more what differs from the plain type
 * @returns {ListCompanions} what the engine is told
 */
const notesCompanions = (
  more: Partial<ListCompanions> = {}
): ListCompanions => ({
  ownedFolders: [NOTES_TEXT],
  planOf: (entry, id) => {
    if (entry.role === 'other') return { notOfType: 'it is not a note' };
    if (typeof entry.text !== 'string') {
      return { refused: 'its text is not a text' };
    }
    const file = `${String(entry.group ?? 'g')}/${String(entry.name ?? id)}.txt`;
    return {
      object: { ...entry, text: { file } },
      files: [{ path: `${NOTES_TEXT}/${file}`, text: entry.text }],
    };
  },
  readTexts: async ({ object, text, path, reader, state }) => {
    const reference = object.text as { file?: unknown } | undefined;
    await readReferencedTexts({
      references: [
        {
          file: reference?.file as string,
          at: ['text'],
          label: 'the text',
          put: (value) => {
            object.text = value;
          },
        },
      ],
      folder: NOTES_TEXT,
      folderWords: 'the folder of the notes',
      path,
      data: object,
      given: text,
      reader,
      state,
    });
  },
  ...more,
});

const NOTES: ListSpec = {
  folder: 'notes',
  idPrefix: '',
  type: { key: 'notes', secrets: 'none' as const },
  companions: notesCompanions(),
};

describe('a list whose objects keep a text in a file of their own', () => {
  afterEach(restoreAdapter);

  describe('splitList', () => {
    it('writes the JSON of each object with a reference in the place of the text, and the text in its own file, as it is given', () => {
      const text = '\tconst a = `${x}`;\r\n// &{esv.a}\n';
      const result = split(NOTES, [
        { _id: 'a', name: 'a', group: 'g', text, extra: '${NAME}' },
      ]);

      expect(paths(result)).toEqual(['notes-text/g/a.txt', 'notes/a.json']);
      // the text of the file is the text of the object: not escaped, no line end changed, no newline added
      expect(result.fileSet.files[0].content).toBe(text);
      // the JSON escapes `${` and holds the reference
      expect(result.fileSet.files[1].content).toBe(
        '{\n  "_id": "a",\n  "extra": "\\\\${NAME}",\n  "group": "g",\n  "name": "a",\n  "text": {\n    "file": "g/a.txt"\n  }\n}\n'
      );
      expect(result.findings).toEqual([]);
    });

    it('writes a text without a newline at its end without one', () => {
      const result = split(NOTES, [
        { _id: 'a', name: 'a', group: 'g', text: 'no newline' },
      ]);

      expect(result.fileSet.files[0].content).toBe('no newline');
    });

    it('owns the folder of the objects and the folder of the texts, also when the list is empty', () => {
      expect(split(NOTES, []).fileSet.ownedFolders).toEqual([
        'notes',
        NOTES_TEXT,
      ]);
      expect(
        split(NOTES, [{ _id: 'a', name: 'a', text: '' }]).fileSet.ownedFolders
      ).toEqual(['notes', NOTES_TEXT]);
    });

    it('does not change the object that it was given', () => {
      const entry = { _id: 'a', name: 'a', text: 'text' };
      const before = JSON.stringify(entry);

      split(NOTES, [entry]);

      expect(JSON.stringify(entry)).toBe(before);
    });

    it('leaves an entry that the type says is not one of its objects out, with a `not-of-type` finding, and gives it no name', () => {
      // the entry that is not a note sorts first and has the name that the second one has on a file system that ignores case
      const result = split(NOTES, [
        { _id: 'A', role: 'other', text: 'x' },
        { _id: 'a', name: 'a', text: 'y' },
      ]);

      expect(paths(result)).toEqual(['notes-text/g/a.txt', 'notes/a.json']);
      expect(result.findings).toEqual([
        { kind: 'not-of-type', id: 'A', message: 'it is not a note' },
      ]);
    });

    it('refuses an entry that the type cannot write, writes nothing for it and goes on with the others', () => {
      const result = split(NOTES, [
        { _id: 'a', name: 'a', text: 5 },
        { _id: 'b', name: 'b', text: 'y' },
      ]);

      expect(paths(result)).toEqual(['notes-text/g/b.txt', 'notes/b.json']);
      expect(result.findings).toEqual([
        { kind: 'refused', id: 'a', message: 'its text is not a text' },
      ]);
    });

    it('refuses an object one of whose files has a path that a file set cannot hold, with a sentence that holds no path', () => {
      const result = split(NOTES, [
        { _id: 'a', name: 'a', group: '..', text: 'x' },
        { _id: 'b', name: 'b', group: 'g', text: 'y' },
      ]);

      expect(paths(result)).toEqual(['notes-text/g/b.txt', 'notes/b.json']);
      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id: 'a',
          message:
            'one of its files would have a name that a file set cannot hold',
        },
      ]);
    });

    it('writes nothing for an object whose text file would be the file of another object on a file system that ignores case, not even its JSON, and names the other object', () => {
      const result = split(NOTES, [
        { _id: 'one', name: 'Same', group: 'g', text: 'first' },
        { _id: 'two', name: 'same', group: 'g', text: 'second' },
        { _id: 'three', name: 'other', group: 'g', text: 'third' },
      ]);

      expect(paths(result)).toEqual([
        'notes-text/g/Same.txt',
        'notes-text/g/other.txt',
        'notes/one.json',
        'notes/three.json',
      ]);
      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: 'two',
          firstId: 'one',
          message:
            'one of its files has the same name as a file of another object',
        },
      ]);
    });

    it('also takes two folders of the texts that differ only in case for one: the later object is the collision', () => {
      const result = split(NOTES, [
        { _id: 'one', name: 'x', group: 'Dir', text: 'first' },
        { _id: 'two', name: 'y', group: 'dir', text: 'second' },
      ]);

      expect(paths(result)).toEqual(['notes-text/Dir/x.txt', 'notes/one.json']);
      expect(kindsAndIds(result.findings)).toEqual([['collision', 'two']]);
      expect(result.findings[0].firstId).toBe('one');
    });

    it('lets two objects write to the same folder of the texts, and the same text in two files', () => {
      const result = split(NOTES, [
        { _id: 'one', name: 'x', group: 'Dir', text: 'same' },
        { _id: 'two', name: 'y', group: 'Dir', text: 'same' },
      ]);

      expect(paths(result)).toEqual([
        'notes-text/Dir/x.txt',
        'notes-text/Dir/y.txt',
        'notes/one.json',
        'notes/two.json',
      ]);
      expect(result.findings).toEqual([]);
    });

    it('refuses an object whose own files are one path', () => {
      const result = split(
        {
          ...NOTES,
          companions: notesCompanions({
            planOf: (entry) => ({
              object: { ...entry, text: { file: 'g/a.txt' } },
              files: [
                { path: `${NOTES_TEXT}/g/a.txt`, text: 'x' },
                { path: `${NOTES_TEXT}/g/A.txt`, text: 'y' },
              ],
            }),
          }),
        },
        [{ _id: 'a' }]
      );

      expect(result.fileSet.files).toEqual([]);
      expect(kindsAndIds(result.findings)).toEqual([['collision', 'a']]);
    });

    it('is unchanged for a type that names no companions: one file for each object and one owned folder', () => {
      const result = split(ROLES, [{ _id: 'a', text: 'x' }]);

      expect(paths(result)).toEqual(['roles/a.json']);
      expect(result.fileSet.ownedFolders).toEqual(['roles']);
    });
  });

  describe('mergeList', () => {
    const state = stateOf();
    const files = (more: Record<string, string> = {}) => ({
      'notes/a.json': '{"_id":"a","name":"a","text":{"file":"g/a.txt"}}\n',
      [`${NOTES_TEXT}/g/a.txt`]: '\tconst a = `${x}`;\r\n// &{esv.a}',
      ...more,
    });
    const read = (given: Record<string, string>, spec: ListSpec = NOTES) =>
      mergeList({ ...spec, reader: readerOf(given), state });

    it('puts the text of the file that the reference names into the object, as it is: no placeholder is filled and no `${` is changed', async () => {
      const [read1] = await read(files());

      expect(read1.error).toBeUndefined();
      expect(read1.object).toEqual({
        _id: 'a',
        name: 'a',
        text: '\tconst a = `${x}`;\r\n// &{esv.a}',
      });
    });

    it('reads a reference that a pull wrote with an escaped `${` in the name of the file', async () => {
      const [read1] = await read({
        'notes/a.json':
          '{"_id":"a","name":"a","text":{"file":"g/a\\\\${x}.txt"}}\n',
        [`${NOTES_TEXT}/g/a\${x}.txt`]: 'text',
      });

      expect(read1.error).toBeUndefined();
      expect(read1.object?.text).toBe('text');
    });

    it('refuses a reference that a placeholder made, and reads no file for it', async () => {
      const counted = countingReader(
        files({
          'notes/a.json': '{"_id":"a","name":"a","text":{"file":"${WHICH}"}}',
          [`${NOTES_TEXT}/${FILL_SECRET}`]: 'must not be read',
        })
      );
      const filled = stateOf();
      filled.setEnvs({ WHICH: FILL_SECRET });

      const [read1] = await mergeList({
        ...NOTES,
        reader: counted.reader,
        state: filled,
      });

      expect(read1.object).toBeUndefined();
      expect(read1.error?.message).toContain(
        'the text cannot be read: it refers to a file by a name that holds a placeholder'
      );
      expect(everythingOf(read1.error)).not.toContain(FILL_SECRET);
      expect(counted.asked.read).toEqual(['notes/a.json']);
    });

    it.each([
      ['a reference that leaves the folder', '../escape.txt'],
      ['an absolute path', '/etc/x'],
      ['a drive letter', 'C:/x'],
      ['a backslash that leaves the folder', '..\\\\x'],
    ])(
      'refuses %s, and the message holds no reference',
      async (_name, file) => {
        const [read1] = await read(
          files({
            'notes/a.json': `{"_id":"a","name":"a","text":{"file":${JSON.stringify(file)}}}`,
          })
        );

        expect(read1.object).toBeUndefined();
        expect(read1.id).toBe('notes/a.json');
        expect(read1.error?.message).toBe(
          'the text refers to a file that is not inside the folder of the notes.'
        );
        expect(everythingOf(read1.error)).not.toContain('escape');
      }
    );

    it('refuses a file that is not there, with a message that names the text and not the file', async () => {
      const [read1] = await read({
        'notes/a.json': '{"_id":"a","name":"a","text":{"file":"g/gone.txt"}}',
      });

      expect(read1.error?.message).toBe('The file of the text does not exist.');
      expect(read1.id).toBe('notes/a.json');
    });

    it('fails only the file that holds the bad reference, and reads the others', async () => {
      const reads = await read(
        files({
          'notes/b.json': '{"_id":"b","name":"b","text":{"file":"../x.txt"}}',
          'notes/c.json': '{"_id":"c","name":"c","text":{"file":"g/c.txt"}}',
          [`${NOTES_TEXT}/g/c.txt`]: 'c text',
        })
      );

      expect(
        reads.map(({ path, error }) => [path, error === undefined])
      ).toEqual([
        ['notes/a.json', true],
        ['notes/b.json', false],
        ['notes/c.json', true],
      ]);
    });

    it('is told by the type that it cannot use an object: the file is a file that cannot be used, and nothing is read for it', async () => {
      const counted = countingReader(files());
      const spec: ListSpec = {
        ...NOTES,
        companions: notesCompanions({
          readTexts: async ({ path }) => {
            throw new FrodoError(`The file ${path} cannot be used: no name.`);
          },
        }),
      };

      const [read1] = await mergeList({
        ...spec,
        reader: counted.reader,
        state,
      });

      expect(read1.id).toBe('notes/a.json');
      expect(read1.error?.message).toBe(
        'The file notes/a.json cannot be used: no name.'
      );
      expect(counted.asked.read).toEqual(['notes/a.json']);
    });

    it('keeps the request of a reader that fails out of the error: no bearer token, in any depth of the chain', async () => {
      const raw = new AxiosError(
        'Request failed with status code 500',
        'ERR_BAD_RESPONSE',
        {
          url: 'https://openam-matrix.example.com/x',
          method: 'get',
          headers: { Authorization: 'Bearer sample-token-123' },
        } as never,
        undefined,
        { status: 500, data: {}, headers: {} } as never
      );
      const failing: FileSetReader = {
        listDirectory: async (path) =>
          path === 'notes' ? [{ name: 'a.json', isDirectory: false }] : [],
        readFile: async (path) => {
          if (path === 'notes/a.json') {
            return '{"_id":"a","name":"a","text":{"file":"g/a.txt"}}';
          }
          throw raw;
        },
      };

      const [read1] = await mergeList({ ...NOTES, reader: failing, state });

      expect(read1.error).toBeInstanceOf(FrodoError);
      // the control: the error of the reader does hold the token
      expect(reachableTextOf(raw)).toContain('sample-token-123');
      expect(reachableTextOf(read1.error)).not.toContain('sample-token-123');
      expect(everythingOf(read1.error)).toContain('500');
    });

    it('reads no text for a type that names no companions: the file is the object', async () => {
      const [read1] = await mergeList({
        ...ROLES,
        reader: readerOf({ 'roles/a.json': '{"_id":"a","text":{"file":"x"}}' }),
        state,
      });

      expect(read1.object).toEqual({ _id: 'a', text: { file: 'x' } });
    });

    it('reads the placeholders of the JSON as it always did', async () => {
      holdFillValues(state, 'state', { TITLE: 'filled' });

      const [read1] = await read(
        files({
          'notes/a.json':
            '{"_id":"a","name":"${TITLE}","text":{"file":"g/a.txt"}}',
        })
      );

      expect(read1.object?.name).toBe('filled');
    });
  });

  describe('mergeAndWriteList', () => {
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
    const MISSING = '&{esv.example.name}';
    const given = (text: string, name = '') => ({
      'notes/a.json': `{"_id":"a","name":"${name}","text":{"file":"g/a.txt"}}`,
      [`${NOTES_TEXT}/g/a.txt`]: text,
    });

    it('gives the write the object with its text, and an outcome for each file', async () => {
      const written: [string, unknown][] = [];

      const outcomes = await mergeAndWriteList({
        ...NOTES,
        reader: readerOf(given('some text')),
        state: stateOf(),
        write: async (object, id) => {
          written.push([id, object.text]);
        },
      });

      expect(outcomes).toEqual([{ id: 'a' }]);
      expect(written).toEqual([['a', 'some text']]);
    });

    it('does not check the text that the write checks itself: no request for the ESVs, and the write is made', async () => {
      const seenByTenant = tenant();
      const write = jest.fn(async () => undefined);

      const outcomes = await mergeAndWriteList({
        ...NOTES,
        companions: notesCompanions({ esvCheckedByWrite: ['text'] }),
        reader: readerOf(given(`// ${MISSING}`)),
        state: seenByTenant.state,
        write,
      });

      expect(outcomes).toEqual([{ id: 'a' }]);
      expect(write).toHaveBeenCalledTimes(1);
      expect(esvReads(seenByTenant)).toEqual([]);
    });

    it('checks the text as a member of the object when the type does not say that its write checks it: the object is refused and nothing is written', async () => {
      const seenByTenant = tenant();
      const write = jest.fn(async () => undefined);

      const outcomes = await mergeAndWriteList({
        ...NOTES,
        reader: readerOf(given(`// ${MISSING}`)),
        state: seenByTenant.state,
        write,
      });

      expect(outcomes[0].error).toBeDefined();
      expect(write).not.toHaveBeenCalled();
      expect(esvReads(seenByTenant)).toHaveLength(2);
    });

    it('checks every other member of the object, whatever the type says of its text', async () => {
      const seenByTenant = tenant();
      const write = jest.fn(async () => undefined);

      const outcomes = await mergeAndWriteList({
        ...NOTES,
        companions: notesCompanions({ esvCheckedByWrite: ['text'] }),
        reader: readerOf(given('plain text', MISSING)),
        state: seenByTenant.state,
        write,
      });

      expect(outcomes[0].error).toBeDefined();
      expect(write).not.toHaveBeenCalled();
      expect(esvReads(seenByTenant)).toHaveLength(2);
    });

    it('checks no member when the type says that its write is the only check: no request for the ESVs, and the write is made with the member as it stands', async () => {
      const seenByTenant = tenant();
      const written: unknown[] = [];

      const outcomes = await mergeAndWriteList({
        ...NOTES,
        companions: notesCompanions({
          esvCheckedByWrite: ['text'],
          esvCheckedByWriteOnly: true,
        }),
        reader: readerOf(given('plain text', MISSING)),
        state: seenByTenant.state,
        write: async (object) => {
          written.push(object.name);
        },
      });

      expect(outcomes).toEqual([{ id: 'a' }]);
      expect(written).toEqual([MISSING]);
      expect(esvReads(seenByTenant)).toEqual([]);
    });

    it('pushes the next file when the text of one cannot be read', async () => {
      const written: string[] = [];

      const outcomes = await mergeAndWriteList({
        ...NOTES,
        reader: readerOf({
          ...given('text'),
          'notes/b.json': '{"_id":"b","name":"b","text":{"file":"../x"}}',
        }),
        state: stateOf(),
        write: async (_object, id) => {
          written.push(id);
        },
      });

      expect(
        outcomes.map(({ id, error }) => [id, error === undefined])
      ).toEqual([
        ['a', true],
        ['notes/b.json', false],
      ]);
      expect(written).toEqual(['a']);
    });
  });
});
