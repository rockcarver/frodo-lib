/**
 * Run tests
 *
 *        npm run test:only FrodoError.requestValues
 *
 * What the errors of the library say of the answer to a request that failed, with the curl output off: the combined
 * message, the fields that copy the answer, the view that `JSON.stringify` and `util.inspect` write, the copy without
 * the request, and the default error handler. A value of the request that the server repeats is in none of them. An
 * answer that repeats none is said byte for byte, and `error.response.data`, which code decides on, is never changed.
 *
 * No network beyond the loopback and no recordings: a local server for the ESV writes, a stub adapter for the rest.
 * All values are made-up sentinels.
 */
import http from 'http';
import type { AddressInfo } from 'net';
import { inspect } from 'util';
import { afterAll, beforeAll, jest } from '@jest/globals';
import { AxiosError, AxiosHeaders } from 'axios';
import { generateEnvApi, generateReleaseApi } from '../api/BaseApi';
import { frodo } from '../lib/FrodoLib';
import StateImpl, { State } from '../shared/State';
import { readValidAttributesToRepair } from '../utils/InvalidAttributeUtils';
import { createSecret, createVersionOfSecret } from './cloud/SecretsOps';
import { createVariable } from './cloud/VariablesOps';
import { FrodoError, getFailedResponse } from './FrodoError';
import { withoutRequest } from './internal/FileSetEngine';

const BASE_URL = 'http://request-values.example.test';
const PLAIN = 'sentinel-plain-value-7c1e05b9d3';
const ENCODED = Buffer.from(PLAIN).toString('base64');
const BEARER = 'made-up-bearer-2f8a61c4d9';

function newState(): State {
  const state = StateImpl({});
  state.setUseBearerTokenForAmApis(true);
  state.setBearerTokenMeta({
    access_token: BEARER,
    token_type: 'Bearer',
    expires: Date.now() + 60 * 60 * 1000,
    scope: 'fr:am:* fr:idm:* fr:idc:esv:*',
  } as any);
  return state;
}

/** What the default error handler of the library writes for an error. */
function handled(state: State, error: unknown): string {
  const written: string[] = [];
  const write = jest.spyOn(process.stderr, 'write').mockImplementation(((
    chunk: unknown
  ) => {
    written.push(String(chunk));
    return true;
  }) as typeof process.stderr.write);
  try {
    state.getErrorHandler()(error as Error, '');
  } finally {
    write.mockRestore();
  }
  return written.join('');
}

/** Everything that an error says of itself, in every way it is asked. */
function saidBy(state: State, error: any): string {
  const fields = [
    error.httpMessage,
    error.httpDetail,
    error.httpErrorText,
    error.httpErrorReason,
    error.httpDescription,
  ];
  return [
    error.getCombinedMessage?.() ?? '',
    String(error),
    JSON.stringify(fields),
    JSON.stringify(error),
    inspect(error, { depth: 12 }),
    handled(state, error),
  ].join('\n');
}

/** The values, and every part of 12 characters of them, that the text holds. */
function foundIn(text: string, ...values: string[]): string[] {
  return values.filter((value) => {
    const size = Math.min(12, value.length);
    for (let at = 0; at + size <= value.length; at++) {
      if (text.includes(value.slice(at, at + size))) return true;
    }
    return false;
  });
}

/** The error of a request whose answer, a 400, is what `data` makes of the request. */
async function failed(
  state: State,
  body: unknown,
  data: (config: any) => unknown,
  method: 'get' | 'post' = 'post'
): Promise<any> {
  const request = generateReleaseApi({
    baseUrl: BASE_URL,
    state,
    requestOverride: {
      adapter: (async (config: any) => {
        throw new AxiosError(
          'Request failed with status code 400',
          'ERR_BAD_REQUEST',
          config,
          undefined,
          {
            status: 400,
            statusText: 'sample status',
            headers: new AxiosHeaders(),
            config,
            data: data(config),
          }
        );
      }) as any,
    },
  });
  try {
    await request.request({ method, url: '/a', data: body });
  } catch (error) {
    return error;
  }
  throw new Error('the request was expected to fail');
}

/** An answer that says `text` in every member a message reads. */
const saying = (text: string) => ({
  code: 400,
  reason: text,
  message: text,
  error: text,
  error_description: text,
  detail: { said: text, list: [text] },
});

describe('the error of a write of an ESV against a local server', () => {
  let server: http.Server;
  let host: string;

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        if (request.method === 'GET') {
          // a variable that is created must not exist yet, a secret that gets a version must
          const status = request.url?.includes('/variables/') ? 404 : 200;
          response.writeHead(status, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ _id: 'esv-a', encoding: 'generic' }));
          return;
        }
        const value = JSON.parse(body).valueBase64;
        const text = `refused ${value} ${Buffer.from(value, 'base64')} ${body}`;
        response.writeHead(400, {
          'content-type': 'application/json',
          'x-echo': value,
        });
        response.end(JSON.stringify(saying(text)));
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve)
    );
    host = `http://127.0.0.1:${(server.address() as AddressInfo).port}/am`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  test.each<[string, (state: State) => Promise<unknown>]>([
    [
      'a new version of a secret',
      (state) =>
        createVersionOfSecret({ secretId: 'esv-a', value: PLAIN, state }),
    ],
    [
      'a new secret',
      (state) =>
        createSecret({
          secretId: 'esv-a',
          value: PLAIN,
          description: 'd',
          encoding: 'generic',
          useInPlaceholders: true,
          state,
        }),
    ],
    [
      'a new variable',
      (state) => createVariable({ variableId: 'esv-a', value: PLAIN, state }),
    ],
  ])(
    '1: %s: the value is in nothing that the error says',
    async (_n, write) => {
      const state = newState();
      state.setHost(host);
      state.setDeploymentType('cloud');

      const error: any = await write(state).then(
        () => undefined,
        (caught) => caught
      );

      expect(error).toBeInstanceOf(FrodoError);
      expect(error.getCombinedMessage()).toContain(
        'Message: refused <redacted>'
      );
      expect(foundIn(saidBy(state, error), PLAIN, ENCODED, BEARER)).toEqual([]);
      // the answer itself is as the server sent it
      expect((getFailedResponse(error)?.data as any).message).toContain(
        ENCODED
      );
    }
  );
});

describe('the error of a request: what is said of the answer', () => {
  test('1: the raw error of the request: its view and the default handler', async () => {
    const state = newState();

    const error = await failed(state, { password: PLAIN }, () =>
      saying(`refused ${PLAIN} (${ENCODED})`)
    );

    expect(
      foundIn(
        [
          JSON.stringify(error),
          inspect(error, { depth: 12 }),
          handled(state, error),
        ].join('\n'),
        PLAIN,
        ENCODED
      )
    ).toEqual([]);
    expect(handled(state, error)).toContain(
      'Message: refused <redacted> (<redacted>)'
    );
    expect(error.response.data.message).toBe(`refused ${PLAIN} (${ENCODED})`);
  });

  test('2: wrapped twice, and copied without the request', async () => {
    const state = newState();
    const error = await failed(state, { password: PLAIN }, () =>
      saying(`refused ${PLAIN}`)
    );
    const wrapped = new FrodoError(
      'Error importing',
      new FrodoError('Error writing', error)
    );
    const copy = withoutRequest(wrapped);

    expect(foundIn(saidBy(state, wrapped), PLAIN)).toEqual([]);
    expect(foundIn(saidBy(state, copy), PLAIN)).toEqual([]);
    expect((copy as FrodoError).getCombinedMessage()).toContain(
      'Message: refused <redacted>'
    );
    expect(
      foundIn(JSON.stringify(getFailedResponse(copy)?.data), PLAIN)
    ).toEqual([]);
  });

  test('3: a number of the request that the answer repeats as a number', async () => {
    const state = newState();

    const error = new FrodoError(
      'Error writing',
      await failed(state, { pin: 918273645 }, () => ({
        detail: { given: 918273645, minimum: 4 },
      }))
    );

    expect(error.getCombinedMessage()).toContain(
      'Detail: {"given":"<redacted>","minimum":4}'
    );
    expect(error.httpDetail).toEqual({ given: '<redacted>', minimum: 4 });
  });

  test('4: a sensitive member of a JSON text in the answer to a request with a credential', async () => {
    const state = newState();

    const error = new FrodoError(
      'Error writing',
      await failed(state, { password: PLAIN }, () => ({
        message: 'stored {"password":"made-up-hash-of-it","id":"a"}',
      }))
    );

    expect(error.httpMessage).toBe('stored {"password":"<redacted>","id":"a"}');
  });

  test('5: the token the request was sent with, in the answer to a read', async () => {
    const state = newState();
    const request = generateEnvApi({
      resource: {},
      requiredScopes: [],
      state,
      requestOverride: {
        baseURL: BASE_URL,
        adapter: (async (config: any) => {
          throw new AxiosError('failed', 'ERR_BAD_REQUEST', config, undefined, {
            status: 401,
            statusText: 'sample status',
            headers: {},
            config,
            data: { message: `not accepted: ${BEARER}` },
          });
        }) as any,
      },
    });
    const caught = await request.get('/a').then(
      () => undefined,
      (error) => error
    );

    const error = new FrodoError('Error reading', caught);

    expect(error.httpMessage).toBe('not accepted: <redacted>');
    expect(foundIn(saidBy(state, error), BEARER)).toEqual([]);
  });

  test('6: an answer that cannot be read is not said, and the error is made as ever', async () => {
    const state = newState();
    const error = await failed(state, { password: PLAIN }, () => ({
      message: `refused ${PLAIN}`,
      get detail(): unknown {
        throw new Error(PLAIN);
      },
    }));

    const wrapped = new FrodoError('Error writing', error);

    expect(wrapped.httpMessage).toBe('<not printed>');
    expect(wrapped.getCombinedMessage()).toContain('Message: <not printed>');
    expect(foundIn(wrapped.getCombinedMessage(), PLAIN)).toEqual([]);
  });

  test('7: code that decides on the answer reads it as the server sent it', async () => {
    const state = newState();
    // a weak password that is a part of the name of its own member
    const answer = {
      message: 'Invalid attribute specified.',
      detail: { validAttributes: ['userpassword', 'status'] },
    };

    const error = await failed(
      state,
      { userpassword: 'password' },
      () => answer
    );
    new FrodoError('Error writing', error).getCombinedMessage();

    expect(error.response.data).toBe(answer);
    expect(readValidAttributesToRepair(error.response)).toEqual([
      'userpassword',
      'status',
    ]);
  });
});

const JWT = `eyJ0eXAiOiJKV1QifQ.${Buffer.from('{"sub":"sentinel-subject"}').toString('base64url')}.c2VudGluZWwtc2lnbmF0dXJl`;
const KEY = 'c2VudGluZWxrZXltYXRlcmlhbHNlbnRpbmVsa2V5';
const PEM = `-----BEGIN PRIVATE KEY-----\n${KEY}\n-----END PRIVATE KEY-----`;
const LOGIN = Buffer.from(`id:${PLAIN}`).toString('base64');

/** Sends a request and returns its error, with the curl output on or off; `printed` holds what was printed. */
async function sent(
  url: string,
  body: unknown,
  message: string,
  baseUrl: string = BASE_URL
): Promise<{ state: State; error: any; printed: string[] }> {
  const state = newState();
  const printed: string[] = [];
  state.setCurlirize(true);
  state.setCurlirizeHandler((line) => printed.push(line));
  state.setPrintHandler((line) => printed.push(String(line)));
  const request = generateReleaseApi({
    baseUrl,
    state,
    requestOverride: {
      adapter: (async (config: any) => {
        throw new AxiosError('failed', 'ERR_BAD_REQUEST', config, undefined, {
          status: 400,
          statusText: 'sample status',
          headers: new AxiosHeaders(),
          config,
          data: { message },
        });
      }) as any,
    },
  });
  const error = await request.post(url, body).then(
    () => undefined,
    (caught) => caught
  );
  return { state, error, printed };
}

describe('the error of a request: values that are known by their shape, their URL or their encoding', () => {
  test.each<[string, unknown, string, string]>([
    ['a token, repeated whole', { note: JWT }, JWT, JWT],
    [
      'a token, of which only the signature is repeated',
      { note: JWT },
      JWT.split('.')[2],
      JWT.split('.')[2],
    ],
    ['a private key, repeated without its lines', { material: PEM }, KEY, KEY],
    [
      'a Basic login, repeated without the word',
      { line: `Basic ${LOGIN}` },
      LOGIN,
      LOGIN,
    ],
    [
      'the password of a Basic login, repeated decoded',
      { line: `Basic ${LOGIN}` },
      PLAIN,
      PLAIN,
    ],
    [
      'the password of a URL in a member',
      { endpoint: `ldap://admin:${PLAIN}@directory.example.test` },
      PLAIN,
      PLAIN,
    ],
  ])(
    '1: %s: in neither the curl output nor the thrown message',
    async (_name, body, repeated, value) => {
      const { state, error, printed } = await sent(
        '/a',
        body,
        `refused ${repeated} here`
      );
      const wrapped = new FrodoError('Error writing', error);

      expect(wrapped.httpMessage).toBe('refused <redacted> here');
      expect(
        foundIn([saidBy(state, wrapped), ...printed].join('\n'), value)
      ).toEqual([]);
    }
  );

  test('2: a credential by its shape that only the answer holds', async () => {
    const { error, printed } = await sent(
      '/a',
      { name: 'demo' },
      `expired: ${JWT}`
    );

    expect(new FrodoError('Error writing', error).httpMessage).toBe(
      'expired: <redacted>'
    );
    expect(foundIn(printed.join('\n'), JWT)).toEqual([]);
  });

  test('3: the URL of the request: its credentials are not in the combined message', async () => {
    const { state, error, printed } = await sent(
      `a?access_token=${ENCODED}&x=1`,
      {},
      `refused ${PLAIN} and ${ENCODED}`,
      `http://user:${PLAIN}@request-values.example.test`
    );
    const wrapped = new FrodoError('Error writing', error);

    expect(wrapped.getCombinedMessage()).toContain(
      'a?access_token=<redacted>&x=1'
    );
    expect(wrapped.httpMessage).toBe('refused <redacted> and <redacted>');
    expect(
      foundIn([saidBy(state, wrapped), ...printed].join('\n'), PLAIN, ENCODED)
    ).toEqual([]);
  });

  test('4: the password of the user of a URL that the answer repeats', async () => {
    const { state, error, printed } = await sent(
      `http://user:${PLAIN}@other.example.test/a`,
      {},
      `refused ${PLAIN}`
    );
    const wrapped = new FrodoError('Error writing', error);

    expect(wrapped.httpMessage).toBe('refused <redacted>');
    expect(
      foundIn([saidBy(state, wrapped), ...printed].join('\n'), PLAIN)
    ).toEqual([]);
  });

  // no part of 12 characters of these values stands in their encoded forms
  test.each<[string, (value: string) => string]>([
    ['percent encoded', (value) => encodeURIComponent(value)],
    ['as a form writes it', (value) => value.replace(/ /g, '+')],
  ])('5: a value that is repeated %s', async (_name, encoded) => {
    const value = 'q r s t u v w x y z 0 1 2 3';
    const { error, printed } = await sent(
      '/a',
      { password: value },
      `refused enc=${encoded(value)}`
    );

    expect(new FrodoError('Error writing', error).httpMessage).toBe(
      'refused enc=<redacted>'
    );
    expect(foundIn(printed.join('\n'), encoded(value))).toEqual([]);
  });

  test('7: the same for an error of a request that the library did not make', () => {
    const config = {
      url: '/a',
      data: JSON.stringify({ password: PLAIN }),
      headers: new AxiosHeaders(),
    } as any;
    const answering = (data: unknown) =>
      new AxiosError('failed', 'ERR_BAD_REQUEST', config, undefined, {
        status: 400,
        statusText: 'sample status',
        headers: {},
        config,
        data,
      });
    const repeating = answering({ message: `refused ${PLAIN}` });
    const quiet = answering({ message: 'refused' });

    expect(frodo.utils.getPrintableResponseData(repeating)).toEqual({
      message: 'refused <redacted>',
    });
    expect(repeating.response.data).toEqual({ message: `refused ${PLAIN}` });
    expect(frodo.utils.getPrintableResponseData(quiet)).toBe(
      quiet.response.data
    );
    expect(
      frodo.utils.getPrintableResponseData(
        new AxiosError('failed', 'ECONNRESET', config)
      )
    ).toBeUndefined();
  });

  test('6: the answer of a request error for a caller that writes it itself', async () => {
    const { error } = await sent('/a', { password: PLAIN }, `refused ${PLAIN}`);
    const quiet = await sent('/a', { name: 'demo' }, 'refused');

    expect(frodo.utils.getPrintableResponseData(error)).toEqual({
      message: 'refused <redacted>',
    });
    expect(error.response.data).toEqual({ message: `refused ${PLAIN}` });
    expect(frodo.utils.getPrintableResponseData(quiet.error)).toBe(
      quiet.error.response.data
    );
    expect(
      frodo.utils.getPrintableResponseData(new Error('x'))
    ).toBeUndefined();
  });
});

describe('the error of a request: an answer that repeats no value is said byte for byte', () => {
  const answer = () => ({
    code: 400,
    reason: 'Bad Request',
    message: 'Invalid password: must have at least 8 characters, secret=abc',
    detail: { validAttributes: ['userpassword'], stored: '{"password":""}' },
  });
  const COMBINED = [
    'Error writing',
    '  Network error:',
    '    URL: /a',
    '    Status: 400',
    '    Code: ERR_BAD_REQUEST',
    '    Reason: Bad Request',
    '    Message: Invalid password: must have at least 8 characters, secret=abc',
    '    Detail: {"validAttributes":["userpassword"],"stored":"{\\"password\\":\\"\\"}"}',
  ].join('\n');

  test.each<[string, unknown, 'get' | 'post']>([
    ['a request with a password', { password: PLAIN }, 'post'],
    ['a request without a credential', { name: 'demo' }, 'post'],
    ['a read', undefined, 'get'],
  ])('1: %s', async (_name, body, method) => {
    const state = newState();
    const data = answer();

    const error = new FrodoError(
      'Error writing',
      await failed(state, body, () => data, method)
    );

    expect(error.getCombinedMessage()).toBe(COMBINED);
    expect(error.httpMessage).toBe(data.message);
    // the very object, not a copy of it
    expect(error.httpDetail).toBe(data.detail);
  });

  test('2: a sensitive member in the answer to a request without a credential stays', async () => {
    const state = newState();
    const data = { message: 'stored {"password":"of-somebody-else"}' };

    const error = new FrodoError(
      'Error writing',
      await failed(state, { name: 'demo' }, () => data)
    );

    expect(error.httpMessage).toBe(data.message);
  });

  test('3: an error that the request layer did not make is said as it is', () => {
    const error = new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, {}, {
      status: 400,
      data: { message: 'sample failure' },
    } as any);

    expect(new FrodoError('Error reading', error).httpMessage).toBe(
      'sample failure'
    );
  });
});
