/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.accessConfigFileSet
 *
 * What is true of the access configuration (the config entity `access`, the rules that say who may do what on which
 * resource) as a file set, and of nothing else. What every type of its shape has to do (the golden folder, the bytes against
 * the command line, the refusals of the merge, the requests, the outcomes, a file that names another id, the round trip of
 * the texts that hold `${`) is in the shared suite, `ConfigTypeRegistry.singletons.unit.test.ts`, which has a row for this
 * type. Here:
 *
 * - The rules are a list, and the order of the list is the order in which they are looked at: a pull and a push keep it, and
 *   the keys of each rule are in order. A push of a wrong list can lock callers out, so what a rule holds comes back byte for
 *   byte: the patterns that hold backslashes (regular expressions, escaped quotes) are not changed by the file or the request.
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
  accessConfigType,
  exportConfigEntity,
  importConfigEntities,
  mergeAccessConfig,
  pullAccessConfig,
  pushAccessConfig,
  readConfigEntity,
  splitAccessConfig,
} from './IdmConfigOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/access-config', import.meta.url)
);
const GOLDEN_FILE = join(GOLDEN, 'files/access-config/access.json');
const PATH = 'access-config/access.json';
const CONFIG_URL = 'https://openam-matrix.example.com/openidm/config';

/** The rules of an entity, as the tenant has them. */
type Rule = Record<string, string>;

/** The entity as the tenant has it: a revision, a date of the last change, rules with their keys out of order. */
const entity = (): IdObjectSkeletonInterface =>
  JSON.parse(readFileSync(join(GOLDEN, 'entity.json'), 'utf8'));

/** The rules of the entity. */
const rulesOf = (given: unknown): Rule[] =>
  (given as { configs: Rule[] }).configs;

/** The text of the golden file, which the pull of `entity.json` gives. */
const goldenText = (): string => readFileSync(GOLDEN_FILE, 'utf8');

/** The rule of the entity that holds a regular expression: backslashes, a dot, a dollar, escaped backslashes. */
const regexRule = (given: unknown): Rule =>
  rulesOf(given).find(
    (rule) => rule.pattern === 'managed/alpha_user/*'
  ) as Rule;

describe('splitAccessConfig', () => {
  it('keeps the order of the rules, which is the order in which they are looked at, and puts the keys of each rule in order', () => {
    const written = JSON.parse(splitAccessConfig(entity()).files[0].content);

    expect(rulesOf(written).map((rule) => rule.pattern)).toEqual(
      rulesOf(entity()).map((rule) => rule.pattern)
    );
    for (const rule of rulesOf(written)) {
      expect(Object.keys(rule)).toEqual(Object.keys(rule).sort());
    }
  });

  it('writes a pattern with backslashes as the tenant has it: the text of the rule is the same, and the file holds each backslash escaped once', () => {
    const { content } = splitAccessConfig(entity()).files[0];
    const written = JSON.parse(content);

    expect(regexRule(written).customAuthz).toBe(
      regexRule(entity()).customAuthz
    );
    expect(regexRule(written).customAuthz).toContain('\\d+');
    expect(regexRule(written).customAuthz).toContain("'a\\\\b'");
    // in the file, a backslash is a pair of them
    expect(content).toContain('\\\\d+');
  });
});

describe('mergeAccessConfig', () => {
  it('gives what an import takes: the entity under its id, the rules in the order of the file and no `_rev`', async () => {
    const merged = await mergeAccessConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(Object.keys(merged)).toEqual(['idm']);
    expect(Object.keys(merged.idm)).toEqual(['access']);
    expect(merged.idm.access._rev).toBeUndefined();
    expect(rulesOf(merged.idm.access).map((rule) => rule.pattern)).toEqual(
      rulesOf(entity()).map((rule) => rule.pattern)
    );
    expect(JSON.stringify(merged.idm.access)).toContain(
      'keep ${notAPlaceholder} as text'
    );
  });

  it('gives a pattern with backslashes as the tenant had it', async () => {
    const merged = await mergeAccessConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(regexRule(merged.idm.access).customAuthz).toBe(
      regexRule(entity()).customAuthz
    );
  });

  it('fills a placeholder with the value that the state holds', async () => {
    const state = newState();
    state.setEnv('ADMIN_ROLE', 'internal/role/openidm-admin');
    const text = JSON.stringify({
      _id: 'access',
      configs: [{ roles: '${ADMIN_ROLE}', pattern: '*' }],
    });

    const merged = await mergeAccessConfig({
      reader: readerOf({ [PATH]: text }),
      state,
    });

    expect(merged.idm.access).toEqual({
      _id: 'access',
      configs: [{ roles: 'internal/role/openidm-admin', pattern: '*' }],
    });
  });
});

describe('pullAccessConfig', () => {
  it('sends the one request that the recorded run of the command line shows, and the same as `readConfigEntity`', async () => {
    const reference = answer({ data: entity() });
    await readConfigEntity({ entityId: 'access', state: newState() });
    const expected = seen(reference);

    const requests = answer({ data: entity() });
    await pullAccessConfig({ state: newState() });

    expect(seen(requests)).toEqual(expected);
    // the recording holds a GET of `/openidm/config/access`, with no query and no body
    expect(
      seen(requests).map(({ method, url, data }) => ({ method, url, data }))
    ).toEqual([
      { method: 'GET', url: `${CONFIG_URL}/access`, data: undefined },
    ]);
  });

  it('reads the entity as it is: a value that the state holds is not put back as a placeholder', async () => {
    const state = newState();
    state.setEnv('HEALTH_PATTERN', 'health');
    // an export would write `${HEALTH_PATTERN}` for `health`: the reference shows what it does with the same state
    answer({ data: entity() });
    expect(
      JSON.stringify(
        (await exportConfigEntity({ entityId: 'access', state })).idm.access
      )
    ).toContain('${HEALTH_PATTERN}');

    answer({ data: entity() });
    const { fileSet: set } = await pullAccessConfig({ state });

    expect(set.files[0].content).toContain('"pattern": "health"');
    expect(set.files[0].content).not.toContain('HEALTH_PATTERN');
  });

  it('gives the golden file set for the entity that the tenant answers with', async () => {
    answer({ data: entity() });

    expect(
      goldenDifferences(
        (await pullAccessConfig({ state: newState() })).fileSet,
        GOLDEN
      )
    ).toEqual([]);
  });

  it('rejects with the error of the read as it is, one level: the message names the entity and the cause is the answer of the tenant', async () => {
    answer({
      status: 404,
      data: { code: 404, reason: 'Not Found', message: 'No configuration' },
    });

    const error = await pullAccessConfig({ state: newState() }).catch((e) => e);

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error reading config entity access');
    expect(error.originalErrors).toHaveLength(1);
    expect(
      (error.originalErrors[0] as { response?: { status?: number } }).response
        ?.status
    ).toBe(404);
  });
});

describe('pushAccessConfig', () => {
  it('sends the same requests as `importConfigEntities` after the command line has read the file', async () => {
    const state = newState();
    const fromFile = readJsonFile({
      filePath: GOLDEN_FILE,
      state,
    }) as IdObjectSkeletonInterface;
    const reference = answer({ data: { _id: 'access' } });
    await importConfigEntities({
      importData: { idm: { [fromFile._id]: fromFile } },
      options: { validate: false },
      state,
    });
    const expected = seen(reference);
    expect(expected).toHaveLength(1);

    const requests = answer({ data: { _id: 'access' } });
    await pushAccessConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(seen(requests)).toEqual(expected);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'PUT', url: `${CONFIG_URL}/access` },
    ]);
  });

  it('sends the rules in the order of the file, and a pattern with backslashes as the tenant had it', async () => {
    const requests = answer({ data: { _id: 'access' } });

    const outcomes = await pushAccessConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(outcomes).toEqual([{ id: 'access' }]);
    const sent = JSON.parse(String(seen(requests)[0].data));
    expect(rulesOf(sent).map((rule) => rule.pattern)).toEqual(
      rulesOf(entity()).map((rule) => rule.pattern)
    );
    expect(regexRule(sent).customAuthz).toBe(regexRule(entity()).customAuthz);
  });

  it('pushes what a pull gave, byte for byte in the rules: the entity without the revision and the modified properties', async () => {
    answer({ data: entity() });
    const { fileSet: set } = await pullAccessConfig({ state: newState() });
    const requests = answer({ data: {} });

    await pushAccessConfig({
      reader: createMemoryFileSetReader(set),
      state: newState(),
    });

    const sent = JSON.parse(String(seen(requests)[0].data));
    expect(sent._rev).toBeUndefined();
    expect(sent.lastChanged).toBeUndefined();
    expect(regexRule(sent).modifiedDate).toBeUndefined();
    // every rule is what the tenant had, but for the modified property that a file does not hold
    const { modifiedDate, ...regexOfEntity } = regexRule(entity());
    expect(modifiedDate).toBeDefined();
    expect(rulesOf(sent)).toEqual(
      rulesOf(entity()).map((rule) =>
        rule.pattern === 'managed/alpha_user/*' ? regexOfEntity : rule
      )
    );
  });

  it('reads one file, lists nothing, and sends one request whatever else the folder holds', async () => {
    const { reader, asked } = countingReader({
      [PATH]: goldenText(),
      'access-config/other.json': '{"_id":"audit"}',
      'access-config/access.json.bak': '{"_id":"access.bak"}',
    });
    const requests = answer({ data: {} });

    await pushAccessConfig({ reader, state: newState() });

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

    const result = await instance().idm.config.pullAccessConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'GET', url: `${CONFIG_URL}/access` },
    ]);
  });

  it('pushes with the state of the instance: one PUT, one outcome', async () => {
    const requests = answer({ data: { _id: 'access' } });

    const outcomes = await instance().idm.config.pushAccessConfig(
      readerOf({ [PATH]: goldenText() })
    );

    expect(outcomes).toEqual([{ id: 'access' }]);
    expect(seen(requests).map(({ method }) => method)).toEqual(['PUT']);
  });

  it('takes the reader and nothing else: the push has no result callback, in the code and in the generated help', () => {
    expect(instance().idm.config.pushAccessConfig.length).toBe(1);
    expect(helpOf('pushAccessConfig')?.params.map((p) => p.name)).toEqual([
      'reader',
    ]);
    expect(helpOf('pushAccessConfig')?.signature).not.toContain(
      'resultCallback'
    );
    expect(helpOf('pullAccessConfig')?.params).toEqual([]);
  });
});

describe('the descriptor of the type', () => {
  it('names the pull and the push as they are', () => {
    expect(accessConfigType.pull).toBe(pullAccessConfig);
    expect(accessConfigType.push).toBe(pushAccessConfig);
  });
});
