/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.placeholderParseError
 *
 * The import of IDM configuration objects fills the `${KEY}` placeholders of an object with the values that the state holds
 * and parses the text again. When a value breaks the JSON (a quote, a backslash), the parser's error quotes a window of the
 * text, which holds the value: a secret of the state would reach the message of the failed import, the chain of causes and the
 * stack. These tests prove that the failure of one object says only that the object is not JSON after the fill, and where,
 * and that the other objects are still imported. A value that holds the characters of the replacement patterns of a string
 * (`$$`, `$&`) is put into the object as it is.
 *
 * Only the api layer is faked. Hermetic: made-up ids and values, no network, no files.
 */
import { inspect } from 'node:util';
import { jest } from '@jest/globals';
import { IdObjectSkeletonInterface } from '../api/ApiTypes';
import State from '../shared/State';
import {
  chainOf,
  everythingOf,
  FILL_SECRET,
  FILL_SECRET_START,
} from '../test/utils/FileSetTestKit';
import { FrodoError } from './FrodoError';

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

describe('import: an object that is not JSON once its placeholders are filled', () => {
  const importData = (): {
    idm: Record<string, IdObjectSkeletonInterface>;
  } => ({
    idm: {
      'sample/broken': { _id: 'sample/broken', note: `a \${${NAME}} b` },
      'sample/fine': { _id: 'sample/fine', note: 'no placeholder' },
    },
  });

  describe.each(BREAKING_VALUES)('with %s', (_what, value) => {
    it('fails that object only, says that it is not JSON and shows no part of the value', async () => {
      state.setEnv(NAME, value);
      const failures: unknown[] = [];

      const imported = await importConfigEntities({
        importData: importData() as never,
        options: { entitiesToImport: undefined, validate: false } as never,
        resultCallback: (error) => {
          if (error) failures.push(error);
        },
        state,
      });

      // the object that needs no fill is still imported, and nothing is sent for the broken one
      expect(imported).toHaveLength(1);
      expect(putConfigEntity).toHaveBeenCalledTimes(1);
      expect(putConfigEntity.mock.calls[0][0].entityId).toBe('sample/fine');
      expect(failures).toHaveLength(1);
      const failure = failures[0];
      expect(failure).toBeInstanceOf(FrodoError);
      expect((failure as Error).message).toBe(
        'Error importing idm config entity sample/broken'
      );
      expect(chainOf(failure).map((e) => (e as Error).message)).toEqual([
        'Error importing idm config entity sample/broken',
        'The config object is not JSON once its placeholders are filled',
        expect.stringMatching(/^The text is not valid JSON/),
      ]);
      expect(chainOf(failure).filter((e) => e instanceof SyntaxError)).toEqual(
        []
      );
      expect(everythingOf(failure)).not.toContain(FILL_SECRET_START);
      expect(inspect(failures, { depth: null })).not.toContain(
        FILL_SECRET_START
      );
      expect(printed.join('\n')).not.toContain(FILL_SECRET_START);
    });

    it('is the combined error of the import when no callback is given, and shows no part of the value either', async () => {
      state.setEnv(NAME, value);

      const error = await importConfigEntities({
        importData: importData() as never,
        options: { entitiesToImport: undefined, validate: false } as never,
        state,
      }).catch((e) => e);

      expect(error).toBeInstanceOf(FrodoError);
      expect((error as Error).message).toBe(
        'Error importing idm config entities'
      );
      expect(everythingOf(error)).not.toContain(FILL_SECRET_START);
      expect(printed.join('\n')).not.toContain(FILL_SECRET_START);
    });
  });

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
