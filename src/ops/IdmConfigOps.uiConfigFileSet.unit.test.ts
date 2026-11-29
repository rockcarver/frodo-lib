/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.uiConfigFileSet
 *
 * What is true of the UI configuration (the config entity `ui/configuration`) as a file set, and of nothing else. What every
 * type of its shape has to do (the golden folder, the bytes against the command line, the refusals of the merge, the
 * requests, the outcomes, a file that names another id, the round trip of the texts that hold `${`) is in the shared suite,
 * `ConfigTypeRegistry.singletons.unit.test.ts`, which has a row for this type. Here:
 *
 * - The id of the entity holds a slash, so it is not one segment of a path: the requests go to `config/ui/configuration`
 *   with the slash as it is (as the command line sent them), and a check of the id as a segment would refuse the id of the
 *   type itself. The id is a constant of the type, so it is compared with the id of the file exactly and not checked as a
 *   segment, and a file that holds `ui`, `ui/other` or `ui/configuration/` sends nothing.
 * - The name of the file is not the id (`ui/ui-configuration.json` holds `ui/configuration`): a push reads that one file, and
 *   whatever another file holds, the id of the type included, is not read.
 * - The pull sends the one request of the recorded runs and of `readConfigEntity`, and reads the entity as it is (an export
 *   would put `${NAME}` back for a value of the state). The push sends the one PUT of the recorded runs and of
 *   `importConfigEntities` after the command line has read the file with `readJsonFile`.
 * - The methods of the facade use the state of their instance, the push takes the reader and nothing else, and the
 *   descriptor says what the type is.
 *
 * Hermetic: made-up data, no tenant, no recording. The sample host is `https://openam-matrix.example.com/am`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type IdObjectSkeletonInterface } from '../api/ApiTypes';
import { FrodoLib } from '../lib/FrodoLib';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  answer,
  chainOf,
  countingReader,
  HOST,
  newState,
  readerOf,
  restoreAdapter,
  seen,
} from '../test/utils/FileSetTestKit';
import { readJsonFile } from '../utils/ExportImportUtils';
import { createMemoryFileSetReader } from '../utils/FileSetUtils';
import { getHelpMetadata } from '../utils/HelpUtils';
import { isRequestSegment } from '../utils/RequestPathUtils';
import { FrodoError } from './FrodoError';
import {
  exportConfigEntity,
  importConfigEntities,
  mergeUiConfig,
  pullUiConfig,
  pushUiConfig,
  readConfigEntity,
  splitUiConfig,
  uiConfigType,
} from './IdmConfigOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/ui-config', import.meta.url)
);
const GOLDEN_FILE = join(GOLDEN, 'files/ui/ui-configuration.json');
const PATH = 'ui/ui-configuration.json';
const ID = 'ui/configuration';
const CONFIG_URL = 'https://openam-matrix.example.com/openidm/config';
/** The url of the entity: the id with its slash as it is, which is what the command line sent. */
const ENTITY_URL = `${CONFIG_URL}/ui/configuration`;

/** The entity as the tenant has it: a revision, a date of the last change, keys out of order. */
const entity = (): IdObjectSkeletonInterface =>
  JSON.parse(readFileSync(join(GOLDEN, 'entity.json'), 'utf8'));

/** The text of the golden file, which the pull of `entity.json` gives. */
const goldenText = (): string => readFileSync(GOLDEN_FILE, 'utf8');

/** The golden file with another id. */
const goldenWithId = (id: string): string =>
  goldenText().replace('"_id": "ui/configuration"', `"_id": "${id}"`);

describe('the id of the type', () => {
  it('is not one segment of a path, so the type must not be checked as one: the id is a constant that is compared as it is', () => {
    expect(isRequestSegment(ID)).toBe(false);
  });
});

describe('splitUiConfig', () => {
  it('writes the id with its slash, in a file whose name is not the id', () => {
    const { files } = splitUiConfig(entity());

    expect(files.map((file) => file.path)).toEqual([PATH]);
    expect(JSON.parse(files[0].content)._id).toBe(ID);
  });
});

describe('mergeUiConfig', () => {
  it('gives what an import takes: the entity under its id, which holds a slash, with its `${` as text again and no `_rev`', async () => {
    const merged = await mergeUiConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(Object.keys(merged)).toEqual(['idm']);
    expect(Object.keys(merged.idm)).toEqual([ID]);
    expect(merged.idm[ID]._rev).toBeUndefined();
    expect(JSON.stringify(merged.idm[ID])).toContain(
      'keep ${notAPlaceholder} as text'
    );
  });

  it.each(['ui', 'ui/other', 'ui/configuration/', '/ui/configuration'])(
    'refuses a file that holds the id %j, which is not the id of the type',
    async (foreign) => {
      await expect(
        mergeUiConfig({
          reader: readerOf({ [PATH]: goldenWithId(foreign) }),
          state: newState(),
        })
      ).rejects.toThrow(
        `The file ${PATH} does not hold the id of this type, "ui/configuration".`
      );
    }
  );

  it('reads the file at the path of the type and no other: a file that is called after the id is not read, whatever it holds', async () => {
    const { reader, asked } = countingReader({
      [PATH]: goldenText(),
      'ui/configuration.json': goldenWithId('ui/other'),
    });

    const merged = await mergeUiConfig({ reader, state: newState() });

    expect(asked).toEqual({ read: [PATH], listed: [] });
    expect(Object.keys(merged.idm)).toEqual([ID]);
  });

  it('fills a placeholder with the value that the state holds', async () => {
    const state = newState();
    state.setEnv('UI_LANG', 'fr');
    const text = JSON.stringify({
      _id: ID,
      configuration: { lang: '${UI_LANG}' },
    });

    const merged = await mergeUiConfig({
      reader: readerOf({ [PATH]: text }),
      state,
    });

    expect(merged.idm[ID]).toEqual({
      _id: ID,
      configuration: { lang: 'fr' },
    });
  });
});

describe('pullUiConfig', () => {
  it('sends the one request that the recorded run of the command line shows, and the same as `readConfigEntity`', async () => {
    const reference = answer({ data: entity() });
    await readConfigEntity({ entityId: ID, state: newState() });
    const expected = seen(reference);

    const requests = answer({ data: entity() });
    await pullUiConfig({ state: newState() });

    expect(seen(requests)).toEqual(expected);
    // the recording holds a GET of `/openidm/config/ui/configuration`, the slash not encoded, with no query and no body
    expect(
      seen(requests).map(({ method, url, data }) => ({ method, url, data }))
    ).toEqual([{ method: 'GET', url: ENTITY_URL, data: undefined }]);
  });

  it('reads the entity as it is: a value that the state holds is not put back as a placeholder', async () => {
    const state = newState();
    state.setEnv('UI_ADMIN_CLIENT', 'idm-admin-ui');
    // an export would write `${UI_ADMIN_CLIENT}` for `idm-admin-ui`: the reference shows what it does with the same state
    answer({ data: entity() });
    expect(
      JSON.stringify(
        (await exportConfigEntity({ entityId: ID, state })).idm[ID]
      )
    ).toContain('${UI_ADMIN_CLIENT}');

    answer({ data: entity() });
    const { fileSet: set } = await pullUiConfig({ state });

    expect(set.files[0].content).toContain(
      '"adminOauthClient": "idm-admin-ui"'
    );
    expect(set.files[0].content).not.toContain('UI_ADMIN_CLIENT');
  });

  it('gives the golden file set for the entity that the tenant answers with', async () => {
    answer({ data: entity() });

    expect(
      goldenDifferences(
        (await pullUiConfig({ state: newState() })).fileSet,
        GOLDEN
      )
    ).toEqual([]);
  });

  it('rejects with the error of the read as it is, one level: the message names the entity and the cause is the answer of the tenant', async () => {
    answer({
      status: 404,
      data: { code: 404, reason: 'Not Found', message: 'No configuration' },
    });

    const error = await pullUiConfig({ state: newState() }).catch((e) => e);

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error reading config entity ui/configuration');
    expect(error.originalErrors).toHaveLength(1);
    expect(
      (error.originalErrors[0] as { response?: { status?: number } }).response
        ?.status
    ).toBe(404);
  });
});

describe('pushUiConfig', () => {
  it('sends the same requests as `importConfigEntities` after the command line has read the file', async () => {
    const state = newState();
    const fromFile = readJsonFile({
      filePath: GOLDEN_FILE,
      state,
    }) as IdObjectSkeletonInterface;
    const reference = answer({ data: { _id: ID } });
    await importConfigEntities({
      importData: { idm: { [fromFile._id]: fromFile } },
      options: { validate: false },
      state,
    });
    const expected = seen(reference);
    expect(expected).toHaveLength(1);

    const requests = answer({ data: { _id: ID } });
    await pushUiConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(seen(requests)).toEqual(expected);
    // the slash of the id is in the url as it is
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'PUT', url: ENTITY_URL },
    ]);
  });

  it('pushes although the id holds a slash: the id is the constant of the type, not a name that is checked as one segment', async () => {
    const requests = answer({ data: { _id: ID } });

    const outcomes = await pushUiConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(outcomes).toEqual([{ id: ID }]);
    expect(requests).toHaveLength(1);
  });

  it.each(['ui', 'ui/other', 'ui/configuration/', '..', '../managed/x'])(
    'sends nothing for a file that holds the id %j: the outcome is the path of the file',
    async (foreign) => {
      const requests = answer({ data: {} });

      const outcomes = await pushUiConfig({
        reader: readerOf({ [PATH]: goldenWithId(foreign) }),
        state: newState(),
      });

      expect(requests).toHaveLength(0);
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].id).toBe(PATH);
      expect(
        chainOf(outcomes[0].error)
          .map((error) => (error as Error).message)
          .join(' | ')
      ).toContain(
        `The file ${PATH} does not hold the id of this type, "ui/configuration".`
      );
    }
  );

  it('does not rely on the name of the file: a file that is called after the id is not the file, and the request is the same', async () => {
    const requests = answer({ data: { _id: ID } });

    const outcomes = await pushUiConfig({
      reader: readerOf({
        [PATH]: goldenText(),
        'ui/configuration.json': goldenWithId('ui/other'),
      }),
      state: newState(),
    });

    expect(outcomes).toEqual([{ id: ID }]);
    expect(seen(requests).map(({ url }) => url)).toEqual([ENTITY_URL]);
  });

  it('pushes what a pull gave: the entity without the revision and the modified properties', async () => {
    answer({ data: entity() });
    const { fileSet: set } = await pullUiConfig({ state: newState() });
    const requests = answer({ data: {} });

    await pushUiConfig({
      reader: createMemoryFileSetReader(set),
      state: newState(),
    });

    const sent = JSON.parse(String(seen(requests)[0].data));
    expect(sent._rev).toBeUndefined();
    expect(sent.lastChanged).toBeUndefined();
    expect(
      sent.configuration.notificationTypes.info.modifiedDate
    ).toBeUndefined();
    expect(sent.configuration.welcome.ja).toBe('ザイオンへようこそ');
  });
});

describe('the methods of the facade', () => {
  /** An instance of the library, with its own state: what a caller of the facade has. */
  const instance = () => {
    const library = FrodoLib({ host: HOST, deploymentType: 'cloud' });
    library.state.setBearerTokenMeta({
      access_token: 'sample-bearer-token',
      token_type: 'Bearer',
      scope: 'fr:idm:*',
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    return library;
  };
  const helpOf = (name: string) =>
    getHelpMetadata().find((doc) => doc.methodName === name);

  it('pulls with the state of the instance: one GET, and the golden file set with no findings', async () => {
    const requests = answer({ data: entity() });

    const result = await instance().idm.config.pullUiConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'GET', url: ENTITY_URL },
    ]);
  });

  it('pushes with the state of the instance: one PUT, one outcome', async () => {
    const requests = answer({ data: { _id: ID } });

    const outcomes = await instance().idm.config.pushUiConfig(
      readerOf({ [PATH]: goldenText() })
    );

    expect(outcomes).toEqual([{ id: ID }]);
    expect(seen(requests).map(({ method }) => method)).toEqual(['PUT']);
  });

  it('takes the reader and nothing else: the push has no result callback, in the code and in the generated help', () => {
    expect(instance().idm.config.pushUiConfig.length).toBe(1);
    expect(helpOf('pushUiConfig')?.params.map((p) => p.name)).toEqual([
      'reader',
    ]);
    expect(helpOf('pushUiConfig')?.signature).not.toContain('resultCallback');
    expect(helpOf('pullUiConfig')?.params).toEqual([]);
  });
});

describe('the descriptor of the type', () => {
  it('names the pull and the push as they are', () => {
    expect(uiConfigType.pull).toBe(pullUiConfig);
    expect(uiConfigType.push).toBe(pushUiConfig);
  });
});
