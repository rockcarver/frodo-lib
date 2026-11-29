/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.auditFileSet
 *
 * What is true of the audit configuration (the config entity `audit`) as a file set, and of nothing else. What every type of
 * its shape has to do (the golden folder, the bytes against the command line, the refusals of the merge, the requests, the
 * outcomes, a file that names another id, the round trip of the texts that hold `${`) is in the shared suite,
 * `ConfigTypeRegistry.singletons.unit.test.ts`, which has a row for this type. Here:
 *
 * - The entity holds references that are not placeholders of the library: `&{name|default}`, which the server of the tenant
 *   reads, and `{ "$bool": "&{...}" }`, which it reads as a boolean. Neither is touched by a pull, a merge or a push, and
 *   neither needs a value in the state.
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
import { FrodoError } from './FrodoError';
import {
  auditConfigType,
  exportConfigEntity,
  importConfigEntities,
  mergeAuditConfig,
  pullAuditConfig,
  pushAuditConfig,
  readConfigEntity,
  splitAuditConfig,
} from './IdmConfigOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(new URL('../test/golden/audit', import.meta.url));
const GOLDEN_FILE = join(GOLDEN, 'files/audit/audit.json');
const PATH = 'audit/audit.json';
const CONFIG_URL = 'https://openam-matrix.example.com/openidm/config';

/** The entity as the tenant has it: a revision, a date of the last change, references, keys out of order. */
const entity = (): IdObjectSkeletonInterface =>
  JSON.parse(readFileSync(join(GOLDEN, 'entity.json'), 'utf8'));

/** The text of the golden file, which the pull of `entity.json` gives. */
const goldenText = (): string => readFileSync(GOLDEN_FILE, 'utf8');

describe('splitAuditConfig', () => {
  it('writes the references of the server as they are: `&{name|default}` and `$bool` are not escaped', () => {
    const { content } = splitAuditConfig(entity()).files[0];

    expect(content).toContain(
      '"$bool": "&{openidm.audit.handler.json.enabled|true}"'
    );
    expect(content).toContain('"logDirectory": "&{idm.data.dir}/audit"');
    expect(content).toContain(
      '"/access/http/request/cookies/&{com.iplanet.am.cookie.name}"'
    );
    expect(content).not.toContain('\\&{');
  });
});

describe('mergeAuditConfig', () => {
  it('gives what an import takes: the entity under its id, with its `${` as text again and no `_rev`', async () => {
    const merged = await mergeAuditConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(Object.keys(merged)).toEqual(['idm']);
    expect(Object.keys(merged.idm)).toEqual(['audit']);
    expect(merged.idm.audit._rev).toBeUndefined();
    expect(JSON.stringify(merged.idm.audit)).toContain(
      'keep ${notAPlaceholder} as text'
    );
  });

  it('takes `&{name|default}` and `$bool` for what they are, text: no value is needed, none is looked up, the entity is the file', async () => {
    const text = JSON.stringify({
      _id: 'audit',
      enabled: { $bool: '&{openidm.audit.handler.json.enabled|true}' },
      directory: '&{idm.data.dir}/audit',
    });
    const state = newState();
    // a state that holds a value for the name inside the reference changes nothing
    state.setEnv('openidm.audit.handler.json.enabled', 'false');

    const merged = await mergeAuditConfig({
      reader: readerOf({ [PATH]: text }),
      state,
    });

    expect(merged.idm.audit).toEqual(JSON.parse(text));
  });

  it('fills a placeholder with the value that the state holds', async () => {
    const state = newState();
    state.setEnv('AUDIT_HANDLER', 'json');
    const text = JSON.stringify({
      _id: 'audit',
      auditServiceConfig: { handlerForQueries: '${AUDIT_HANDLER}' },
    });

    const merged = await mergeAuditConfig({
      reader: readerOf({ [PATH]: text }),
      state,
    });

    expect(
      (merged.idm.audit as { auditServiceConfig: unknown }).auditServiceConfig
    ).toEqual({ handlerForQueries: 'json' });
  });
});

describe('pullAuditConfig', () => {
  it('sends the one request that the recorded run of the command line shows, and the same as `readConfigEntity`', async () => {
    const reference = answer({ data: entity() });
    await readConfigEntity({ entityId: 'audit', state: newState() });
    const expected = seen(reference);

    const requests = answer({ data: entity() });
    await pullAuditConfig({ state: newState() });

    expect(seen(requests)).toEqual(expected);
    // the recording holds a GET of `/openidm/config/audit`, with no query and no body
    expect(
      seen(requests).map(({ method, url, data }) => ({ method, url, data }))
    ).toEqual([{ method: 'GET', url: `${CONFIG_URL}/audit`, data: undefined }]);
  });

  it('reads the entity as it is: a value that the state holds is not put back as a placeholder', async () => {
    const state = newState();
    state.setEnv('AUDIT_QUERY_HANDLER', 'json');
    // an export would write `${AUDIT_QUERY_HANDLER}` for `json`: the reference shows what it does with the same state
    answer({ data: entity() });
    expect(
      JSON.stringify(
        (await exportConfigEntity({ entityId: 'audit', state })).idm.audit
      )
    ).toContain('${AUDIT_QUERY_HANDLER}');

    answer({ data: entity() });
    const { fileSet: set } = await pullAuditConfig({ state });

    expect(set.files[0].content).toContain('"handlerForQueries": "json"');
    expect(set.files[0].content).not.toContain('AUDIT_QUERY_HANDLER');
  });

  it('gives the golden file set for the entity that the tenant answers with', async () => {
    answer({ data: entity() });

    expect(
      goldenDifferences(
        (await pullAuditConfig({ state: newState() })).fileSet,
        GOLDEN
      )
    ).toEqual([]);
  });

  it('rejects with the error of the read as it is, one level: the message names the entity and the cause is the answer of the tenant', async () => {
    answer({
      status: 404,
      data: { code: 404, reason: 'Not Found', message: 'No configuration' },
    });

    const error = await pullAuditConfig({ state: newState() }).catch((e) => e);

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error reading config entity audit');
    expect(error.originalErrors).toHaveLength(1);
    expect(
      (error.originalErrors[0] as { response?: { status?: number } }).response
        ?.status
    ).toBe(404);
  });
});

describe('pushAuditConfig', () => {
  it('sends the same requests as `importConfigEntities` after the command line has read the file', async () => {
    const state = newState();
    const fromFile = readJsonFile({
      filePath: GOLDEN_FILE,
      state,
    }) as IdObjectSkeletonInterface;
    const reference = answer({ data: { _id: 'audit' } });
    await importConfigEntities({
      importData: { idm: { [fromFile._id]: fromFile } },
      options: { validate: false },
      state,
    });
    const expected = seen(reference);
    expect(expected).toHaveLength(1);

    const requests = answer({ data: { _id: 'audit' } });
    await pushAuditConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(seen(requests)).toEqual(expected);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'PUT', url: `${CONFIG_URL}/audit` },
    ]);
  });

  it('sends the references of the server as they are, and needs no value for them', async () => {
    const requests = answer({ data: { _id: 'audit' } });

    const outcomes = await pushAuditConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(outcomes).toEqual([{ id: 'audit' }]);
    const sent = JSON.parse(String(seen(requests)[0].data));
    expect(sent.eventHandlers[0].config.enabled).toEqual({
      $bool: '&{openidm.audit.handler.json.enabled|true}',
    });
    expect(sent.eventHandlers[0].config.logDirectory).toBe(
      '&{idm.data.dir}/audit'
    );
  });

  it('pushes what a pull gave: the entity without the revision and the modified properties', async () => {
    answer({ data: entity() });
    const { fileSet: set } = await pullAuditConfig({ state: newState() });
    const requests = answer({ data: {} });

    await pushAuditConfig({
      reader: createMemoryFileSetReader(set),
      state: newState(),
    });

    const sent = JSON.parse(String(seen(requests)[0].data));
    expect(sent._rev).toBeUndefined();
    expect(sent.lastChanged).toBeUndefined();
    expect(sent.eventHandlers[0].config.buffering.modifiedDate).toBeUndefined();
    expect(sent.eventTopics.activity.watchedFields).toEqual([
      'givenName',
      'sn',
      'prénom',
    ]);
  });

  it('reads one file, lists nothing, and sends one request whatever else the folder holds', async () => {
    const { reader, asked } = countingReader({
      [PATH]: goldenText(),
      'audit/other.json': '{"_id":"access"}',
      'audit/audit.json.bak': '{"_id":"audit.bak"}',
    });
    const requests = answer({ data: {} });

    await pushAuditConfig({ reader, state: newState() });

    expect(asked).toEqual({ read: [PATH], listed: [] });
    expect(requests).toHaveLength(1);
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

    const result = await instance().idm.config.pullAuditConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'GET', url: `${CONFIG_URL}/audit` },
    ]);
  });

  it('pushes with the state of the instance: one PUT, one outcome', async () => {
    const requests = answer({ data: { _id: 'audit' } });

    const outcomes = await instance().idm.config.pushAuditConfig(
      readerOf({ [PATH]: goldenText() })
    );

    expect(outcomes).toEqual([{ id: 'audit' }]);
    expect(seen(requests).map(({ method }) => method)).toEqual(['PUT']);
  });

  it('takes the reader and nothing else: the push has no result callback, in the code and in the generated help', () => {
    expect(instance().idm.config.pushAuditConfig.length).toBe(1);
    expect(helpOf('pushAuditConfig')?.params.map((p) => p.name)).toEqual([
      'reader',
    ]);
    expect(helpOf('pushAuditConfig')?.signature).not.toContain(
      'resultCallback'
    );
    expect(helpOf('pullAuditConfig')?.params).toEqual([]);
  });
});

describe('the descriptor of the type', () => {
  it('names the pull and the push as they are', () => {
    expect(auditConfigType.pull).toBe(pullAuditConfig);
    expect(auditConfigType.push).toBe(pushAuditConfig);
  });
});
