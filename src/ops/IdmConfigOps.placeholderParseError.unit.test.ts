/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.placeholderParseError
 *
 * The import of IDM configuration objects fills the `${KEY}` placeholders of an object with the values that the state holds.
 * A placeholder of an object stands in a string, so its value is put in as the content of that string: a quote, a backslash or
 * a line break of a value neither breaks the object nor adds a member to it
 * (https://github.com/rockcarver/frodo-lib/issues/1413). A value that holds the characters of the replacement patterns of a
 * string (`$$`, `$&`) is put into the object as it is.
 *
 * Only the api layer is faked. Hermetic: made-up ids and values, no network, no files.
 */
import { jest } from '@jest/globals';
import { IdObjectSkeletonInterface } from '../api/ApiTypes';
import State from '../shared/State';
import { FILL_SECRET, FILL_SECRET_START } from '../test/utils/FileSetTestKit';

const putConfigEntity = jest.fn(
  async ({
    entityId,
    entityData,
  }: {
    entityId: string;
    entityData: IdObjectSkeletonInterface;
  }): Promise<IdObjectSkeletonInterface> => ({
    ...entityData,
    _id: entityId,
  })
);

jest.unstable_mockModule('../api/IdmConfigApi', () => ({
  getConfigEntities: jest.fn(),
  getConfigEntity: jest.fn(),
  getConfigEntitiesByType: jest.fn(),
  getConfigStubs: jest.fn(),
  putConfigEntity,
  deleteConfigEntity: jest.fn(),
}));

const { importConfigEntities } = await import('./IdmConfigOps');

const NAME = 'MADE_UP_SECRET_NAME';

/** The values that break the JSON of the text they are put into, each with the secret in it. */
const BREAKING_VALUES: [string, string][] = [
  ['a quote in front of it', `"${FILL_SECRET}`],
  ['a quote behind it', `${FILL_SECRET}"`],
  ['a backslash and a letter that is not an escape', `${FILL_SECRET}\\q`],
  [
    'a quote in front of it and a long tail',
    `"${FILL_SECRET}${'x'.repeat(200)}`,
  ],
];

let state: ReturnType<typeof State>;
let printed: string[];
let restores: (() => void)[];

beforeEach(() => {
  jest.clearAllMocks();
  state = State({});
  state.setDeploymentType('cloud');
  state.setDebug(true);
  state.setVerbose(true);
  printed = [];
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
  restores = [...spies, out, err].map((spy) => () => spy.mockRestore());
});

afterEach(() => restores.forEach((restore) => restore()));

describe('import: a value that would break the JSON of an object', () => {
  const importData = (): {
    idm: Record<string, IdObjectSkeletonInterface>;
  } => ({
    idm: {
      'sample/broken': { _id: 'sample/broken', note: `a \${${NAME}} b` },
      'sample/fine': { _id: 'sample/fine', note: 'no placeholder' },
    },
  });

  describe.each(BREAKING_VALUES)('with %s', (_what, value) => {
    it('is put into its string as it is, both objects are imported and no part of the value is printed', async () => {
      state.setEnv(NAME, value);

      const imported = await importConfigEntities({
        importData: importData() as never,
        options: { entitiesToImport: undefined, validate: false } as never,
        state,
      });

      expect(imported).toHaveLength(2);
      expect(
        putConfigEntity.mock.calls.map(([args]) => args.entityData)
      ).toContainEqual({ _id: 'sample/broken', note: `a ${value} b` });
      expect(printed.join('\n')).not.toContain(FILL_SECRET_START);
    });
  });

  it.each([
    ['a value that closes the string and adds a member', 'a", "admin": "true'],
    ['a line break, a tab and a backslash at the end', 'a\nb\tc\\'],
    ['a JSON text', '{"keys":[{"kty":"RSA"}]}'],
    ['a placeholder of the same name', `\${${NAME}}`],
  ])(
    'puts %s into the string that it stands in, character for character',
    async (_what, value) => {
      state.setEnv(NAME, value);

      await importConfigEntities({
        importData: importData() as never,
        options: { entitiesToImport: undefined, validate: false } as never,
        state,
      });

      expect(
        putConfigEntity.mock.calls.map(([args]) => args.entityData)
      ).toContainEqual({ _id: 'sample/broken', note: `a ${value} b` });
    }
  );

  // the value is put into the text of the object as it is: the characters of the replacement patterns of a string are characters of
  // a password like any other (`p$$w` was imported as `p$w`)
  it.each([
    ['two dollar signs', 'p$$w'],
    ['an ampersand pattern', 'a$&b'],
    ['a pattern of the text before the match', 'a$`b'],
    ['a pattern of the text after the match', "a$'b"],
    ['a pattern of a group', 'a$1b'],
    ['a dollar sign at the end', 'abc$'],
  ])('imports a value with %s as it is', async (_what, value) => {
    state.setEnv(NAME, value);

    await importConfigEntities({
      importData: importData() as never,
      options: { entitiesToImport: undefined, validate: false } as never,
      state,
    });

    expect(
      putConfigEntity.mock.calls.map(([args]) => args.entityData)
    ).toContainEqual({ _id: 'sample/broken', note: `a ${value} b` });
  });

  it('fills every occurrence of a placeholder that an object holds more than once, in every field', async () => {
    state.setEnv(NAME, FILL_SECRET);

    await importConfigEntities({
      importData: {
        idm: {
          'sample/twice': {
            _id: 'sample/twice',
            note: `a \${${NAME}} b \${${NAME}}`,
            other: `\${${NAME}}`,
          },
        },
      } as never,
      options: { entitiesToImport: undefined, validate: false } as never,
      state,
    });

    expect(
      putConfigEntity.mock.calls.map(([args]) => args.entityData)
    ).toContainEqual({
      _id: 'sample/twice',
      note: `a ${FILL_SECRET} b ${FILL_SECRET}`,
      other: FILL_SECRET,
    });
  });

  it('imports an object whose value needs no escape, as it always did', async () => {
    state.setEnv(NAME, FILL_SECRET);

    const imported = await importConfigEntities({
      importData: importData() as never,
      options: { entitiesToImport: undefined, validate: false } as never,
      state,
    });

    expect(imported).toHaveLength(2);
    expect(
      putConfigEntity.mock.calls.map(([args]) => args.entityData)
    ).toContainEqual({ _id: 'sample/broken', note: `a ${FILL_SECRET} b` });
  });
});
