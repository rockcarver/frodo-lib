/**
 * Run tests
 *
 *        npm run test:only -- src/ops/cloud/EnvCookieDomainsOps.cookieDomainsFileSet
 *
 * What is true of the cookie domains of Cloud (`{ "domains": [...] }`, read and written through the API of the environment) as
 * a file set, and of nothing else. What every type of its shape has to do (the golden folder, the bytes against the command
 * line, the refusals of the merge, the requests, the outcomes, the round trip of the texts that hold `${`) is in the shared
 * suite, `ConfigTypeRegistry.singletons.unit.test.ts`, which has a row for this type. Here:
 *
 * - The type is the first that is not an IDM config entity: its owner is `EnvCookieDomainsOps` (`frodo.cloud.env`), its
 *   object holds no `_id`, and the scope that its API checks is `fr:idc:cookie-domain:*` and not the one of the IDM. A token of
 *   another scope sends nothing.
 * - With no `_id` there is no id to compare: the file is taken as it is when it is a JSON object. A file that is not (a list,
 *   a text, `null`, text that is not JSON) is refused with the path as the id of the outcome and nothing is sent, and an object
 *   with other keys is sent as it is.
 * - The pull sends the one request of `readCookieDomains`, and the push the one PUT of `updateCookieDomains` after the command
 *   line has read the file with `readJsonFile`.
 * - The methods of the facade (`frodo.cloud.env`) use the state of their instance, the push takes the reader and nothing else,
 *   and the descriptor says what the type is: Cloud only, at the fifth place of a pull and the sixth of a push.
 *
 * Hermetic: made-up data, no tenant, no recording. The sample host is `https://openam-matrix.example.com/am`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type CookieDomains } from '../../api/cloud/EnvCookieDomainsApi';
import { FrodoLib } from '../../lib/FrodoLib';
import { goldenDifferences } from '../../test/utils/FileSetGolden';
import {
  answer,
  chainOf,
  countingReader,
  HOST,
  newState,
  readerOf,
  restoreAdapter,
  seen,
} from '../../test/utils/FileSetTestKit';
import { readJsonFile } from '../../utils/ExportImportUtils';
import { createMemoryFileSetReader } from '../../utils/FileSetUtils';
import { getHelpMetadata } from '../../utils/HelpUtils';
import { FrodoError } from '../FrodoError';
import {
  cookieDomainsConfigType,
  mergeCookieDomainsConfig,
  pullCookieDomainsConfig,
  pushCookieDomainsConfig,
  readCookieDomains,
  splitCookieDomainsConfig,
  updateCookieDomains,
} from './EnvCookieDomainsOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../../test/golden/cookie-domains', import.meta.url)
);
const PATH = 'cookie-domains/cookie-domains.json';
const GOLDEN_FILE = join(GOLDEN, 'files', PATH);
const URL_OF_THE_TYPE =
  'https://openam-matrix.example.com/environment/cookie-domains';
const SCOPE = 'fr:idc:cookie-domain:*';

/** The object as the tenant has it, with a revision and a date that the tenant does not answer with today but may. */
const answered = (): CookieDomains =>
  JSON.parse(readFileSync(join(GOLDEN, 'entity.json'), 'utf8'));

/** The text of the golden file, which the pull of `entity.json` gives. */
const goldenText = (): string => readFileSync(GOLDEN_FILE, 'utf8');

/** A state whose token has the scope of the API of the cookie domains. */
const state = () => newState({ scope: SCOPE });

describe('splitCookieDomainsConfig', () => {
  it('gives one file, `cookie-domains/cookie-domains.json`, and owns the folder `cookie-domains`', () => {
    const set = splitCookieDomainsConfig(answered());

    expect(set.files.map((file) => file.path)).toEqual([PATH]);
    expect(set.ownedFolders).toEqual(['cookie-domains']);
  });

  it('writes the domains as the tenant has them: the order of the list is kept, the non-ASCII name is not escaped, a `${` is', () => {
    const { content } = splitCookieDomainsConfig(answered()).files[0];

    expect(JSON.parse(content.replaceAll('\\\\${', '${'))).toEqual({
      domains: [
        'mü.example.com',
        'account.example.com',
        '${tenant}.example.com',
      ],
    });
    expect(content).toContain('mü.example.com');
    expect(content).toContain('\\\\${tenant}.example.com');
  });

  it('holds no `_rev` and no modified property', () => {
    const written = JSON.parse(
      splitCookieDomainsConfig(answered()).files[0].content
    );

    expect(written._rev).toBeUndefined();
    expect(written.lastChanged).toBeUndefined();
  });

  it('splits `{ "domains": [] }` into a file that holds it', () => {
    const { content } = splitCookieDomainsConfig({ domains: [] }).files[0];

    expect(JSON.parse(content)).toEqual({ domains: [] });
  });
});

describe('mergeCookieDomainsConfig', () => {
  it('gives the object of the file, which an update takes: no `_id` is added and none is needed', async () => {
    const merged = await mergeCookieDomainsConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: state(),
    });

    expect(merged).toEqual({
      domains: [
        'mü.example.com',
        'account.example.com',
        '${tenant}.example.com',
      ],
    });
  });

  it('asks for the one file and lists nothing', async () => {
    const { reader, asked } = countingReader({
      [PATH]: goldenText(),
      'cookie-domains/other.json': '{"domains":["other.example.com"]}',
    });

    await mergeCookieDomainsConfig({ reader, state: state() });

    expect(asked).toEqual({ read: [PATH], listed: [] });
  });

  it('takes an object that holds an `_id` or other keys as it is: there is no id to compare', async () => {
    const text = JSON.stringify({
      _id: 'whatever',
      domains: ['a.example.com'],
      other: 1,
    });

    const merged = await mergeCookieDomainsConfig({
      reader: readerOf({ [PATH]: text }),
      state: state(),
    });

    expect(merged).toEqual(JSON.parse(text));
  });
});

describe('pullCookieDomainsConfig', () => {
  it('sends the one request that the recorded run of the command line shows, and the same as `readCookieDomains`', async () => {
    const reference = answer({ data: { domains: [] } });
    await readCookieDomains({ state: state() });
    const expected = seen(reference);

    const requests = answer({ data: { domains: [] } });
    await pullCookieDomainsConfig({ state: state() });

    expect(seen(requests)).toEqual(expected);
    // the recording holds a GET of `/environment/cookie-domains`, with no query and no body
    expect(
      seen(requests).map(({ method, url, data }) => ({ method, url, data }))
    ).toEqual([{ method: 'GET', url: URL_OF_THE_TYPE, data: undefined }]);
  });

  it('gives the golden file set, and no findings, for what the tenant answers with', async () => {
    answer({ data: answered() });

    const result = await pullCookieDomainsConfig({ state: state() });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(Object.keys(result).sort()).toEqual(['fileSet', 'findings']);
  });

  it('gives a file set that holds `{ "domains": [] }` for the answer that the recorded run shows', async () => {
    answer({ data: { domains: [] } });

    const { fileSet } = await pullCookieDomainsConfig({ state: state() });

    expect(fileSet.files).toHaveLength(1);
    expect(JSON.parse(fileSet.files[0].content)).toEqual({ domains: [] });
  });

  it('needs the scope of its API: a token of the scope of the IDM sends nothing, and the pull rejects', async () => {
    const requests = answer({ data: { domains: [] } });

    await expect(
      pullCookieDomainsConfig({ state: newState({ scope: 'fr:idm:*' }) })
    ).rejects.toBeInstanceOf(FrodoError);
    expect(requests).toHaveLength(0);
  });

  it.each([403, 500])(
    'rejects with the error of the read as it is, one level, when the tenant answers %i: the message names the type and the cause is the answer',
    async (status) => {
      answer({ status, data: { code: status, message: 'refused' } });

      const error = await pullCookieDomainsConfig({ state: state() }).catch(
        (e) => e
      );

      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe('Error reading cookie domains');
      expect(error.originalErrors).toHaveLength(1);
      expect(
        (error.originalErrors[0] as { response?: { status?: number } }).response
          ?.status
      ).toBe(status);
    }
  );
});

describe('pushCookieDomainsConfig', () => {
  it('sends the same request as `updateCookieDomains` after the command line has read the file: one PUT, the same url and body', async () => {
    const fromFile = readJsonFile({
      filePath: GOLDEN_FILE,
      state: state(),
    }) as CookieDomains;
    const reference = answer({ data: { domains: [] } });
    await updateCookieDomains({ domains: fromFile, state: state() });
    const expected = seen(reference);
    expect(expected).toHaveLength(1);

    const requests = answer({ data: { domains: [] } });
    await pushCookieDomainsConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: state(),
    });

    expect(seen(requests)).toEqual(expected);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'PUT', url: URL_OF_THE_TYPE },
    ]);
  });

  it('sends the object of the file with its escaped `${` read as text, and gives one outcome with the id of the type', async () => {
    const requests = answer({ data: { domains: [] } });

    const outcomes = await pushCookieDomainsConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: state(),
    });

    expect(outcomes).toEqual([{ id: 'cookie-domains' }]);
    expect(JSON.parse(String(seen(requests)[0].data))).toEqual({
      domains: [
        'mü.example.com',
        'account.example.com',
        '${tenant}.example.com',
      ],
    });
  });

  it('does not fill a `${NAME}` that the state holds once more: the update writes the text as it is', async () => {
    const withValue = state();
    withValue.setEnv('tenant', 'filled-by-the-state');
    const requests = answer({ data: { domains: [] } });

    await pushCookieDomainsConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: withValue,
    });

    expect(JSON.parse(String(seen(requests)[0].data)).domains[2]).toBe(
      '${tenant}.example.com'
    );
  });

  it('pushes `{ "domains": [] }` back as it is: the pull and the push of an empty list are a round trip', async () => {
    answer({ data: { domains: [] } });
    const { fileSet } = await pullCookieDomainsConfig({ state: state() });
    const requests = answer({ data: { domains: [] } });

    const outcomes = await pushCookieDomainsConfig({
      reader: createMemoryFileSetReader(fileSet),
      state: state(),
    });

    expect(outcomes).toEqual([{ id: 'cookie-domains' }]);
    expect(String(seen(requests)[0].data)).toBe('{"domains":[]}');
  });

  it.each([
    ['a list', '[]'],
    ['a list that holds the domains', '["a.example.com"]'],
    ['a text', '"x"'],
    ['a number', '5'],
    ['`null`', 'null'],
    ['text that is not JSON', '{ not json'],
  ])(
    'refuses a file that holds %s: the outcome is the path of the file and nothing is sent',
    async (_what, text) => {
      const requests = answer({ data: {} });

      const outcomes = await pushCookieDomainsConfig({
        reader: readerOf({ [PATH]: text }),
        state: state(),
      });

      expect(requests).toHaveLength(0);
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].id).toBe(PATH);
      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    }
  );

  it('refuses a file that is not there: the outcome is the path of the file and nothing is sent', async () => {
    const requests = answer({ data: {} });

    const outcomes = await pushCookieDomainsConfig({
      reader: readerOf({}),
      state: state(),
    });

    expect(requests).toHaveLength(0);
    expect(outcomes[0].id).toBe(PATH);
    expect(
      chainOf(outcomes[0].error)
        .map((error) => (error as Error).message)
        .join(' | ')
    ).toContain(`The file ${PATH} does not exist.`);
  });

  it('sends an object that holds an `_id` or other keys as it is: the type has no id to compare', async () => {
    const requests = answer({ data: {} });
    const text = JSON.stringify({
      _id: 'whatever',
      domains: ['a.example.com'],
      other: 1,
    });

    const outcomes = await pushCookieDomainsConfig({
      reader: readerOf({ [PATH]: text }),
      state: state(),
    });

    expect(outcomes).toEqual([{ id: 'cookie-domains' }]);
    expect(JSON.parse(String(seen(requests)[0].data))).toEqual(
      JSON.parse(text)
    );
  });

  it.each([403, 500])(
    'is an outcome with the error and its cause when the tenant answers %i, and the push does not throw',
    async (status) => {
      answer({ status, data: { code: status, message: 'refused' } });

      const outcomes = await pushCookieDomainsConfig({
        reader: readerOf({ [PATH]: goldenText() }),
        state: state(),
      });

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].id).toBe('cookie-domains');
      const chain = chainOf(outcomes[0].error);
      expect(chain.map((error) => (error as Error).message)).toContain(
        'Error updating cookie domains'
      );
      expect(
        chain.some(
          (cause) =>
            (cause as { response?: { status?: number } }).response?.status ===
            status
        )
      ).toBe(true);
    }
  );

  it('needs the scope of its API: with a token of the scope of the IDM nothing is sent, and the outcome holds the error', async () => {
    const requests = answer({ data: {} });

    const outcomes = await pushCookieDomainsConfig({
      reader: readerOf({ [PATH]: goldenText() }),
      state: newState({ scope: 'fr:idm:*' }),
    });

    expect(requests).toHaveLength(0);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
  });

  it('reads one file, lists nothing, and sends one request whatever else the folder holds', async () => {
    const { reader, asked } = countingReader({
      [PATH]: goldenText(),
      'cookie-domains/other.json': '{"domains":[]}',
    });
    const requests = answer({ data: {} });

    await pushCookieDomainsConfig({ reader, state: state() });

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
      scope: SCOPE,
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    return library;
  };
  const helpOf = (name: string) =>
    getHelpMetadata().filter((doc) => doc.methodName === name);

  it('pulls with the state of the instance: one GET, and the golden file set with no findings', async () => {
    const requests = answer({ data: answered() });

    const result = await instance().cloud.env.pullCookieDomainsConfig();

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(seen(requests).map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'GET', url: URL_OF_THE_TYPE },
    ]);
  });

  it('pushes with the state of the instance: one PUT, one outcome', async () => {
    const requests = answer({ data: { domains: [] } });

    const outcomes = await instance().cloud.env.pushCookieDomainsConfig(
      readerOf({ [PATH]: goldenText() })
    );

    expect(outcomes).toEqual([{ id: 'cookie-domains' }]);
    expect(seen(requests).map(({ method }) => method)).toEqual(['PUT']);
  });

  it('is on the facade once and in the generated help once, and the push takes the reader and nothing else', () => {
    expect(instance().cloud.env.pushCookieDomainsConfig.length).toBe(1);
    expect(helpOf('pullCookieDomainsConfig')).toHaveLength(1);
    expect(helpOf('pushCookieDomainsConfig')).toHaveLength(1);
    expect(
      helpOf('pushCookieDomainsConfig')[0].params.map((p) => p.name)
    ).toEqual(['reader']);
    expect(helpOf('pushCookieDomainsConfig')[0].signature).not.toContain(
      'resultCallback'
    );
    expect(helpOf('pullCookieDomainsConfig')[0].params).toEqual([]);
  });

  it('keeps the two functions that the type had: reading and updating the cookie domains', async () => {
    const requests = answer({ data: { domains: ['a.example.com'] } });

    const read = await instance().cloud.env.readCookieDomains();
    const updated = await instance().cloud.env.updateCookieDomains({
      domains: ['a.example.com'],
    });

    expect(read).toEqual({ domains: ['a.example.com'] });
    expect(updated).toEqual({ domains: ['a.example.com'] });
    expect(seen(requests).map(({ method }) => method)).toEqual(['GET', 'PUT']);
  });
});

describe('the descriptor of the type', () => {
  it('names the pull and the push as they are', () => {
    expect(cookieDomainsConfigType.pull).toBe(pullCookieDomainsConfig);
    expect(cookieDomainsConfigType.push).toBe(pushCookieDomainsConfig);
  });
});
