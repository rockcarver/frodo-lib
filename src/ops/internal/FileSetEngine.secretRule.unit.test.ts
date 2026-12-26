/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/FileSetEngine.secretRule
 *
 * The step of a pull for the secrets of an object, in the engines of the file sets, with a toy type whose rule is `replace` (no
 * type of the library has it yet). Every value here is made up, and `CANARY` is the value that must reach no file, no finding and
 * no error.
 */
import StateImpl, { type State } from '../../shared/State';
import {
  createMemoryFileSetReader,
  type VirtualFileSet,
} from '../../utils/FileSetUtils';
import {
  type PullFinding,
  type PullResult,
  type SecretRule,
} from '../OpsTypes';
import {
  fileOfObject,
  readFileSetJson,
  splitList,
  splitRealmList,
  splitSingleton,
  splitSingletonWithFindings,
  type ListSpec,
} from './FileSetEngine';
import { splitObjectFolders } from './ObjectFolderEngine';
import { splitRealmSingletons } from './RealmSingletonEngine';

const CANARY = 'zion-canary-value';

const KEY = [
  '-----BEGIN PRIVATE KEY-----',
  'ZnJvZG8tbWFkZS11cC1rZXktbm90LWEtcmVhbC1vbmU',
  '-----END PRIVATE KEY-----',
].join('\n');

const toys = (secrets: SecretRule = 'replace') => ({ key: 'toys', secrets });

const spec = (secrets?: SecretRule): ListSpec => ({
  folder: 'toys',
  idPrefix: '',
  type: toys(secrets),
});

const split = (
  objects: unknown[],
  options: Partial<Parameters<typeof splitList>[0]> = {}
): PullResult =>
  splitList({
    ...spec(),
    objects,
    keepRev: false,
    keepModifiedProperties: false,
    ...options,
  });

const fileAt = (fileSet: VirtualFileSet, path: string): string => {
  const file = fileSet.files.find((entry) => entry.path === path);
  if (!file) {
    throw new Error(
      `no file ${path}: ${fileSet.files.map((entry) => entry.path).join(', ')}`
    );
  }
  return file.content;
};

/** Everything that a pull gives, as one text, to look for a value in. */
const everything = (result: PullResult): string =>
  JSON.stringify([result.fileSet, result.findings]);

const kinds = (findings: PullFinding[]) =>
  findings.map(({ kind, id }) => `${kind} ${id}`);

const stateWith = (env: Record<string, string> = {}): State => {
  const state = StateImpl({});
  state.setUseRealmPrefixOnManagedObjects(true);
  for (const [name, value] of Object.entries(env)) state.setEnv(name, value);
  return state;
};

describe('the step of a pull for secrets - a list of objects', () => {
  test('a secret gets a variable, the pull says so, and no value is in what it gives', () => {
    const result = split([
      { _id: 'ball', password: CANARY, note: 'a ball', enabled: true },
    ]);

    expect(JSON.parse(fileAt(result.fileSet, 'toys/ball.json'))).toEqual({
      _id: 'ball',
      enabled: true,
      note: 'a ball',
      password: '${TOYS_BALL_PASSWORD}',
    });
    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'ball',
        message:
          'The value of password is not written: the file has ${TOYS_BALL_PASSWORD} in its place, and a push fills it from the variable of that name.',
      },
    ]);
    expect(everything(result)).not.toContain(CANARY);
  });

  test.each(['none', 'pending'] as const)(
    'a type whose rule is %s is written as the tenant has it, with no finding',
    (secrets) => {
      const result = split([{ _id: 'ball', password: CANARY }], {
        type: toys(secrets),
      });

      expect(fileAt(result.fileSet, 'toys/ball.json')).toContain(CANARY);
      expect(result.findings).toEqual([]);
    }
  );

  test('what cannot be replaced gives the object no file, and the others are written', () => {
    const result = split([
      { _id: 'ball', password: 12345 },
      { _id: 'kite', password: CANARY },
      { _id: 'top', script: `var key = \`${KEY}\`;` },
    ]);

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'toys/kite.json',
    ]);
    expect(kinds(result.findings)).toEqual([
      'refused ball',
      'notice kite',
      'refused top',
    ]);
    expect(result.findings[0].message).toBe(
      'No file is written for it: the value of password is a number, and a variable cannot stand for a secret that is a number.'
    );
    expect(result.findings[2].message).toContain('a private key');
    expect(everything(result)).not.toContain('12345');
    expect(everything(result)).not.toContain('ZnJvZG8');
  });

  test('a secret that an override puts in is replaced, and a placeholder of an override stays', () => {
    const result = split([{ _id: 'ball' }, { _id: 'kite' }], {
      overridesFor: (id) =>
        id === 'ball' ? { password: CANARY } : { password: '${KITE}' },
    });

    expect(fileAt(result.fileSet, 'toys/ball.json')).toContain(
      '"${TOYS_BALL_PASSWORD}"'
    );
    expect(fileAt(result.fileSet, 'toys/kite.json')).toContain('"${KITE}"');
    expect(kinds(result.findings)).toEqual(['notice ball']);
  });

  test('two secrets never share a variable, and a name does not depend on the other objects of the pull', () => {
    const objects = [
      { _id: 'a', b: { password: CANARY } },
      { _id: 'a-b', password: CANARY },
    ];
    const whole = split(objects);
    const selected = split(objects, { select: { id: 'a-b' } });
    const alone = split([objects[1]]);

    expect(fileAt(whole.fileSet, 'toys/a.json')).toContain(
      '"${TOYS_A_B_PASSWORD}"'
    );
    expect(fileAt(whole.fileSet, 'toys/a-b.json')).toMatch(
      /"\$\{TOYS_A_B_PASSWORD_[0-9A-F]{8}\}"/
    );
    expect(fileAt(selected.fileSet, 'toys/a-b.json')).toBe(
      fileAt(whole.fileSet, 'toys/a-b.json')
    );
    expect(fileAt(alone.fileSet, 'toys/a-b.json')).toBe(
      fileAt(whole.fileSet, 'toys/a-b.json')
    );
    expect(kinds(selected.findings)).toEqual(['notice a-b']);
  });

  test('a push fills the variable with the value, and fails for the object when it is not set', async () => {
    const value = 'line "one"\\\nline two ${not} a placeholder';
    const { fileSet } = split([{ _id: 'ball', password: value }]);
    const reader = createMemoryFileSetReader(fileSet);

    await expect(
      readFileSetJson({
        reader,
        path: 'toys/ball.json',
        state: stateWith({ TOYS_BALL_PASSWORD: value }),
      })
    ).resolves.toEqual({ _id: 'ball', password: value });
    await expect(
      readFileSetJson({ reader, path: 'toys/ball.json', state: stateWith() })
    ).rejects.toThrow('TOYS_BALL_PASSWORD');
  });
});

describe('the step of a pull for secrets - texts in files of their own', () => {
  /** A list whose objects keep their `script` in a file of its own, and, when asked, their `password` too. */
  const companions = (members: string[]) => ({
    ownedFolders: ['scripts'],
    planOf: (entry: Record<string, unknown>, id: string) => {
      const object = { ...entry };
      const files = members
        .filter((member) => typeof entry[member] === 'string')
        .map((member) => {
          object[member] = { file: `${id}.${member}.js` };
          return {
            path: `scripts/${id}.${member}.js`,
            text: entry[member] as string,
          };
        });
      return { object, files };
    },
    readTexts: async () => undefined,
  });

  test.each([
    ['a text that holds a private key', `var key = \`${KEY}\`;`],
    ['a text that is a private key', KEY],
  ])('%s refuses the whole object', (_, script) => {
    const result = split(
      [
        { _id: 'ball', script, note: 'x' },
        { _id: 'kite', script: 'var a = 1;', password: CANARY },
      ],
      { companions: companions(['script']) }
    );

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'scripts/kite.script.js',
      'toys/kite.json',
    ]);
    expect(kinds(result.findings)).toEqual(['refused ball', 'notice kite']);
    expect(everything(result)).not.toContain('ZnJvZG8');
    expect(everything(result)).not.toContain(CANARY);
  });

  test('a secret that would go into a text refuses the whole object: a text holds no variable', () => {
    const result = split([{ _id: 'ball', password: CANARY }], {
      companions: companions(['password']),
    });

    expect(result.fileSet.files).toEqual([]);
    expect(kinds(result.findings)).toEqual(['refused ball']);
    expect(everything(result)).not.toContain(CANARY);
  });

  test('a folder for each object: the same, before the texts are cut out', () => {
    const result = splitObjectFolders({
      spec: {
        folder: 'toys',
        idPrefix: 'toy/',
        type: toys(),
        keepRev: false,
        missingFileFails: true,
        referencesOf: () => [],
        planOf: (entry, id) => ({
          name: id.slice('toy/'.length),
          suffix: '.json',
          extract: (stem) => {
            const { script, ...object } = entry;
            return {
              object: { ...object, file: `${stem}.js` },
              companions: [{ name: `${stem}.js`, text: script as string }],
            };
          },
        }),
      },
      entries: [
        { _id: 'toy/ball', script: `var key = \`${KEY}\`;` },
        { _id: 'toy/kite', script: 'var a = 1;', password: CANARY },
      ],
    });

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'toys/kite/kite.js',
      'toys/kite/kite.json',
    ]);
    expect(fileAt(result.fileSet, 'toys/kite/kite.json')).toContain(
      '"${TOYS_KITE_PASSWORD}"'
    );
    expect(kinds(result.findings)).toEqual([
      'refused toy/ball',
      'notice toy/kite',
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(everything(result)).not.toContain('ZnJvZG8');
    expect(everything(result)).not.toContain(CANARY);
  });
});

describe('the step of a pull for secrets - types by realm and types with one object', () => {
  test('a list in every realm: the realm and the group are in the name of the variable', () => {
    const answer = (realm: string) => ({
      realm,
      read: {
        lists: ['java', 'web'].map((group) => ({
          group,
          objects: [{ _id: 'ball', password: CANARY }],
        })),
      },
    });
    const result = splitRealmList({
      answers: [answer('alpha'), answer('bravo')],
      specOf: ({ realmFolder, group }) => ({
        ...spec(),
        folder: `realms/${realmFolder}/toys/${group}`,
      }),
      keepRev: false,
      keepModifiedProperties: false,
    });

    expect(fileAt(result.fileSet, 'realms/bravo/toys/web/ball.json')).toMatch(
      /"\$\{TOYS_BRAVO_WEB_BALL_PASSWORD_[0-9A-F]{8}\}"/
    );
    expect(result.findings).toHaveLength(4);
    expect(everything(result)).not.toContain(CANARY);
  });

  test('one object in every realm', () => {
    const result = splitRealmSingletons({
      answers: [
        { realm: 'alpha', read: { object: { password: CANARY } } },
        { realm: 'bravo', read: { object: { password: 7 } } },
      ],
      spec: {
        type: toys(),
        pathOf: (realm) => `realms/${realm}/toys.json`,
        idOf: null,
        keepRev: false,
        ownsFolder: true,
      },
    });

    expect(fileAt(result.fileSet, 'realms/alpha/toys.json')).toContain(
      '"${TOYS_ALPHA_PASSWORD}"'
    );
    expect(result.fileSet.files).toHaveLength(1);
    expect(result.fileSet.ownedFolders).toEqual(['realms/alpha']);
    expect(kinds(result.findings)).toEqual(['notice alpha', 'refused bravo']);
    expect(everything(result)).not.toContain(CANARY);
  });

  test('one object: the split writes the variable, the pull also says so', () => {
    const object = { auth: { password: CANARY } };
    const parameters = { object, path: 'toys/toys.json', type: toys() };

    const fileSet = splitSingleton(parameters);
    const result = splitSingletonWithFindings({ ...parameters, id: 'toys' });

    expect(result.fileSet).toEqual(fileSet);
    expect(fileAt(fileSet, 'toys/toys.json')).toContain(
      '"${TOYS_AUTH_PASSWORD}"'
    );
    expect(kinds(result.findings)).toEqual(['notice toys']);
    expect(object.auth.password).toBe(CANARY);
  });

  test('one object that cannot be written: the split throws, the pull has no file and no owned folder', () => {
    const parameters = {
      object: { password: 7 },
      path: 'toys/toys.json',
      type: toys(),
    };

    expect(() => splitSingleton(parameters)).toThrow(
      'No file is written for it'
    );
    const result = splitSingletonWithFindings({ ...parameters, id: 'toys' });
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(kinds(result.findings)).toEqual(['refused toys']);
  });

  test('a file of a type that has nobody to tell is not written with a variable', () => {
    expect(() =>
      fileOfObject({
        path: 'toys/ball.json',
        object: { password: CANARY },
        type: toys(),
      })
    ).toThrow('No file is written for it');
    expect(
      fileOfObject({
        path: 'toys/ball.json',
        object: { note: 'a ball' },
        type: toys(),
      }).content
    ).toContain('a ball');
  });
});
