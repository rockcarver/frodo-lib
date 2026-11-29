/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.emailProviderFileSet
 *
 * What is true of the e-mail provider configuration (the config entity `external.email`) as a file set, and of nothing else.
 * What every type of its shape has to do (the golden folder, the bytes against the command line, the refusals of the merge,
 * the requests, the outcomes, a file that names another id, the round trip of the texts that hold `${`) is in the shared
 * suite, `ConfigTypeRegistry.singletons.unit.test.ts`, which has a row for this type. Here:
 *
 * - The file keeps `_rev`, as the command line always wrote it for this type (the one type of its shape that does), and the
 *   push sends it back in the body, as the command line did.
 * - The password of the provider is an object, `{ "$crypto": ... }`, that the tenant encrypted. A pull writes it as the tenant
 *   has it, a push sends it as the file has it, and nothing clear is added or taken away; the other values are references,
 *   `&{name}`, which are text.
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
  emailProviderConfigType,
  exportConfigEntity,
  importConfigEntities,
  mergeEmailProviderConfig,
  pullEmailProviderConfig,
  pushEmailProviderConfig,
  readConfigEntity,
  splitEmailProviderConfig,
} from './IdmConfigOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/email-provider', import.meta.url)
);
const GOLDEN_FILE = join(GOLDEN, 'files/email-provider/external.email.json');
const PATH = 'email-provider/external.email.json';
const CONFIG_URL = 'https://openam-matrix.example.com/openidm/config';
const REV = '8b21c0aa-3f6e-4d57-b1c9-70a4e9d2c5f1-96';

/** The entity as the tenant has it: a revision, a date of the last change, references, an encrypted password. */
const entity = (): IdObjectSkeletonInterface =>
  JSON.parse(readFileSync(join(GOLDEN, 'entity.json'), 'utf8'));

/** The password of the entity: the object that the tenant encrypted. */
const encryptedPassword = (): unknown =>
  (entity().auth as { password: unknown }).password;

/** The text of the golden file, which the pull of `entity.json` gives. */
const goldenText = (): string => readFileSync(GOLDEN_FILE, 'utf8');

describe('splitEmailProviderConfig', () => {
  it('keeps `_rev`, which the command line wrote for this type, and leaves the modified properties out', () => {
    const written = JSON.parse(
      splitEmailProviderConfig(entity()).files[0].content
    );

    expect(written._rev).toBe(REV);
    expect(written.lastChanged).toBeUndefined();
    expect(written.starttls.modifiedDate).toBeUndefined();
  });

  it('writes the encrypted password as the tenant has it, and the references as they are', () => {
    const written = JSON.parse(
      splitEmailProviderConfig(entity()).files[0].content
    );

    expect(written.auth.password).toEqual(encryptedPassword());
    expect(Object.keys(written.auth.password)).toEqual(['$crypto']);
    expect(written.host).toBe('&{email.host}');
    expect(written.from).toBe('&{email.from}');
    expect(splitEmailProviderConfig(entity()).files[0].content).not.toContain(
      '\\&{'
    );
  });
});

describe('mergeEmailProviderConfig', () => {
  it('gives what an import takes: the entity under its id, with its `_rev` and its `${` as text again', async () => {
    const merged = await mergeEmailProviderConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(Object.keys(merged)).toEqual(['idm']);
    expect(Object.keys(merged.idm)).toEqual(['external.email']);
    expect(merged.idm['external.email']._rev).toBe(REV);
    expect(JSON.stringify(merged.idm['external.email'])).toContain(
      'keep ${notAPlaceholder} as text'
    );
  });

  it('takes the `$crypto` object and the `&{name}` references for what they are: no value is needed, and nothing clear is added', async () => {
    const state = newState();
    state.setEnv('email.host', 'smtp.example.com');

    const merged = await mergeEmailProviderConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state,
    });

    const provider = merged.idm['external.email'] as unknown as {
      host: string;
      auth: { password: unknown };
    };
    expect(provider.host).toBe('&{email.host}');
    expect(provider.auth.password).toEqual(encryptedPassword());
    expect(JSON.stringify(merged)).not.toContain('smtp.example.com');
  });

  it('fills a placeholder with the value that the state holds', async () => {
    const state = newState();
    state.setEnv('SMTP_USER', 'mailer-from-state');
    const text = JSON.stringify({
      _id: 'external.email',
      auth: { username: '${SMTP_USER}' },
    });

    const merged = await mergeEmailProviderConfig({
      reader: readerOf({ [PATH]: text }),
      state,
    });

    expect(merged.idm['external.email']).toEqual({
      _id: 'external.email',
      auth: { username: 'mailer-from-state' },
    });
  });
});

describe('pullEmailProviderConfig', () => {
  it('sends the one request that the recorded run of the command line shows, and the same as `readConfigEntity`', async () => {
    const reference = answer({ data: entity() });
    await readConfigEntity({ entityId: 'external.email', state: newState() });
    const expected = seen(reference);

    const requests = answer({ data: entity() });
    await pullEmailProviderConfig({ state: newState() });

    expect(seen(requests)).toEqual(expected);
    // the recording holds a GET of `/openidm/config/external.email`, with no query and no body
    expect(
      seen(requests).map(({ method, url, data }) => ({ method, url, data }))
    ).toEqual([
      { method: 'GET', url: `${CONFIG_URL}/external.email`, data: undefined },
    ]);
  });

  it('reads the entity as it is: a value that the state holds is not put back as a placeholder', async () => {
    const state = newState();
    state.setEnv('SMTP_USER', 'mailer-matrix');
    // an export would write `${SMTP_USER}` for `mailer-matrix`: the reference shows what it does with the same state
    answer({ data: entity() });
    expect(
      JSON.stringify(
        (await exportConfigEntity({ entityId: 'external.email', state })).idm[
          'external.email'
        ]
      )
    ).toContain('${SMTP_USER}');

    answer({ data: entity() });
    const { fileSet: set } = await pullEmailProviderConfig({ state });

    expect(set.files[0].content).toContain('"username": "mailer-matrix"');
    expect(set.files[0].content).not.toContain('SMTP_USER');
  });

  it('gives the golden file set for the entity that the tenant answers with', async () => {
    answer({ data: entity() });

    expect(
      goldenDifferences(
        (await pullEmailProviderConfig({ state: newState() })).fileSet,
        GOLDEN
      )
    ).toEqual([]);
  });

  it('rejects with the error of the read as it is, one level: the message names the entity and the cause is the answer of the tenant', async () => {
    answer({
      status: 404,
      data: { code: 404, reason: 'Not Found', message: 'No configuration' },
    });

    const error = await pullEmailProviderConfig({ state: newState() }).catch(
      (e) => e
    );

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error reading config entity external.email');
    expect(error.originalErrors).toHaveLength(1);
    expect(
      (error.originalErrors[0] as { response?: { status?: number } }).response
        ?.status
    ).toBe(404);
  });
});

describe('pushEmailProviderConfig', () => {
  it('sends the same requests as `importConfigEntities` after the command line has read the file', async () => {
    const state = newState();
    const fromFile = readJsonFile({
      filePath: GOLDEN_FILE,
      state,
    }) as IdObjectSkeletonInterface;
    const reference = answer({ data: { _id: 'external.email' } });
    await importConfigEntities({
      importData: { idm: { [fromFile._id]: fromFile } },
      options: { validate: false },
      state,
    });
    const expected = seen(reference);
    expect(expected).toHaveLength(1);

    const requests = answer({ data: { _id: 'external.email' } });
    await pushEmailProviderConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(seen(requests)).toEqual(expected);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'PUT', url: `${CONFIG_URL}/external.email` },
    ]);
  });

  it('sends the `_rev` of the file, the `$crypto` object as it is, and the references as they are; nothing clear is added', async () => {
    const requests = answer({ data: { _id: 'external.email' } });

    const outcomes = await pushEmailProviderConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState(),
    });

    expect(outcomes).toEqual([{ id: 'external.email' }]);
    const body = String(seen(requests)[0].data);
    const sent = JSON.parse(body);
    expect(sent._rev).toBe(REV);
    expect(sent.auth.password).toEqual(encryptedPassword());
    expect(sent.host).toBe('&{email.host}');
    // the password is the object that the tenant encrypted: no text stands for it
    expect(body).not.toMatch(/"password":"/);
  });

  it('pushes what a pull gave: the entity with its revision and without the modified properties', async () => {
    answer({ data: entity() });
    const { fileSet: set } = await pullEmailProviderConfig({
      state: newState(),
    });
    const requests = answer({ data: {} });

    await pushEmailProviderConfig({
      reader: createMemoryFileSetReader(set),
      state: newState(),
    });

    const sent = JSON.parse(String(seen(requests)[0].data));
    expect(sent._rev).toBe(REV);
    expect(sent.lastChanged).toBeUndefined();
    expect(sent.starttls).toEqual({ enable: true });
    expect(sent.subjectPrefix).toBe(
      '[Matrix] Réinitialisation, パスワード, keep ${notAPlaceholder} as text'
    );
  });

  it('reads one file, lists nothing, and sends one request whatever else the folder holds', async () => {
    const { reader, asked } = countingReader({
      [PATH]: goldenText(),
      'email-provider/other.json': '{"_id":"external.other"}',
      'email-provider/external.email.json.bak': '{"_id":"external.bak"}',
    });
    const requests = answer({ data: {} });

    await pushEmailProviderConfig({ reader, state: newState() });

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

    const result = await instance().idm.config.pullEmailProviderConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'GET', url: `${CONFIG_URL}/external.email` },
    ]);
  });

  it('pushes with the state of the instance: one PUT, one outcome', async () => {
    const requests = answer({ data: { _id: 'external.email' } });

    const outcomes = await instance().idm.config.pushEmailProviderConfig(
      readerOf({ [PATH]: goldenText() })
    );

    expect(outcomes).toEqual([{ id: 'external.email' }]);
    expect(seen(requests).map(({ method }) => method)).toEqual(['PUT']);
  });

  it('takes the reader and nothing else: the push has no result callback, in the code and in the generated help', () => {
    expect(instance().idm.config.pushEmailProviderConfig.length).toBe(1);
    expect(
      helpOf('pushEmailProviderConfig')?.params.map((p) => p.name)
    ).toEqual(['reader']);
    expect(helpOf('pushEmailProviderConfig')?.signature).not.toContain(
      'resultCallback'
    );
    expect(helpOf('pullEmailProviderConfig')?.params).toEqual([]);
  });
});

describe('the descriptor of the type', () => {
  it('names the pull and the push as they are', () => {
    expect(emailProviderConfigType.pull).toBe(pullEmailProviderConfig);
    expect(emailProviderConfigType.push).toBe(pushEmailProviderConfig);
  });
});
