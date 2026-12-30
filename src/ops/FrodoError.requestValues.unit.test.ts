/**
 * Run tests
 *
 *        npm run test:only FrodoError.requestValues
 *
 * What the errors of the library say of the answer to a request that failed, with the curl output off: the combined
 * message, the fields that copy the answer, the view that `JSON.stringify` and `util.inspect` write, the copy without
 * the request, and the default error handler. A value of the request that the server repeats is in none of them, and
 * neither is a value of the answer at a member that holds a secret. An answer with neither is said byte for byte, and
 * `error.response.data`, which code decides on, is never changed.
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

  test('2: names that only look like the name of a secret, and members that hold nothing, are said', async () => {
    const state = newState();
    const data = {
      code: 403,
      reason: 'Forbidden',
      message: 'Policy validation failed: the password is too short',
      detail: {
        result: false,
        failedPolicyRequirements: [
          {
            property: 'password',
            policyRequirements: [
              { policyRequirement: 'MIN_LENGTH', params: { minLength: 8 } },
            ],
          },
        ],
        validAttributes: ['userPassword', 'authorization', 'status'],
        keyName: 'sample-key-name',
        privateKeyId: 'sample-key-id',
        tokenEndpoint: 'https://as.example.test/token',
        password: null,
        secret: '',
        apiKey: false,
        jwkSet: { keys: [{ kty: 'RSA', n: 'c2FtcGxl', e: 'AQAB' }] },
      },
    };

    const error = new FrodoError(
      'Error writing',
      await failed(state, { name: 'demo' }, () => data)
    );

    expect(error.httpMessage).toBe(data.message);
    expect(error.httpDetail).toBe(data.detail);
    expect(error.getCombinedMessage()).toContain(
      `Detail: ${JSON.stringify(data.detail)}`
    );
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

/** Made-up values that a tenant holds and a request does not. */
const STORED = {
  password: 'stored-password-41d7a',
  clientSecret: 'stored-clientsecret-92be0',
  jwtPem: 'stored-jwtpem-5c3f8',
  key: 'stored-key-0aa17e',
  token: 'stored-token-77c01b',
  bearer: 'stored-bearer-3e9f42',
  inText: 'stored-intext-d4b605',
  inMessage: 'stored-inmessage-18ac3',
  inForm: 'stored-inform-6f2d91',
  serverKey: 'stored-serverkey-b80c4',
  paired: 'stored-paired-e5a973',
  nested: 'stored-nested-2cb04f',
  d: 'stored-privatepart-9d1e6',
};

/** An answer that holds each of them at a member whose name says that it is a secret. */
const holding = () => ({
  code: 400,
  reason: 'Bad Request',
  message: `refused: {"password":"${STORED.inMessage}"}`,
  detail: {
    password: STORED.password,
    client_secret: STORED.clientSecret,
    jwtPem: STORED.jwtPem,
    Key: STORED.key,
    token: [STORED.token],
    authorization: `Bearer ${STORED.bearer}`,
    note: `password=${STORED.inForm}`,
    remoteConnectorServers: [{ name: 'sample-rcs', key: STORED.serverKey }],
    attributes: [{ name: 'password', value: STORED.paired }],
    configurationProperties: { proxy: { proxy_password: STORED.nested } },
    jwkSet: JSON.stringify({
      keys: [{ kty: 'RSA', n: 'c2FtcGxl', e: 'AQAB', d: STORED.d }],
    }),
  },
  error_description: `{"clientSecret":"${STORED.inText}","id":"sample"}`,
});

describe('the error of a request: values at members that hold a secret', () => {
  test.each<[string, unknown, 'get' | 'post']>([
    ['a request with a password', { password: PLAIN }, 'post'],
    ['a request without a credential', { name: 'demo' }, 'post'],
    ['a read', undefined, 'get'],
  ])('1: %s: in no view of the error', async (_name, body, method) => {
    const state = newState();
    const data = holding();

    const caught = await failed(state, body, () => data, method);
    const error = new FrodoError(
      'Error importing',
      new FrodoError('Error writing', caught)
    );
    const views = [
      saidBy(state, error),
      saidBy(state, caught),
      saidBy(state, withoutRequest(error)),
      JSON.stringify(frodo.utils.getPrintableResponseData(caught)),
    ].join('\n');

    expect(foundIn(views, ...Object.values(STORED))).toEqual([]);
    // the answer itself is what the server sent
    expect(caught.response.data).toBe(data);
    expect(data).toEqual(holding());
  });

  test('2: what stands beside them is said', async () => {
    const state = newState();

    const error = new FrodoError(
      'Error writing',
      await failed(state, undefined, holding, 'get')
    );

    expect(error.getCombinedMessage()).toContain('Reason: Bad Request');
    expect(error.getCombinedMessage()).toContain(
      'Message: refused: {"password":"<redacted>"}'
    );
    expect(error.getCombinedMessage()).toContain(
      'Description: {"clientSecret":"<redacted>","id":"sample"}'
    );
    expect(error.httpDetail).toMatchObject({
      password: '<redacted>',
      Key: '<redacted>',
      remoteConnectorServers: [{ name: 'sample-rcs', key: '<redacted>' }],
      attributes: [{ name: 'password', value: '<redacted>' }],
    });
  });

  test('3: a reference at a member that only the pulls take for a secret is said', async () => {
    const state = newState();
    const data = { detail: { key: '&{esv.sample.key}' } };

    const error = new FrodoError(
      'Error reading',
      await failed(state, undefined, () => data, 'get')
    );

    expect(error.httpDetail).toBe(data.detail);
  });

  test('4: a body that is a text of JSON', () => {
    const data = JSON.stringify({ detail: { password: STORED.password } });
    const error = new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, {}, {
      status: 400,
      data,
    } as any);

    expect(frodo.utils.getPrintableResponseData(error)).toBe(
      '{"detail":{"password":"<redacted>"}}'
    );
    expect(error.response.data).toBe(data);
  });

  test('5: an error that the request layer did not make, with and without its request', () => {
    const state = newState();
    const answering = (config: any) =>
      new AxiosError('failed', 'ERR_BAD_REQUEST', config, undefined, {
        status: 400,
        statusText: 'sample status',
        headers: {},
        config,
        data: { detail: { password: STORED.password, id: 'sample' } },
      });

    for (const config of [
      undefined,
      { url: '/a', headers: new AxiosHeaders() },
    ]) {
      const foreign = answering(config);
      const error = new FrodoError('Error reading', foreign);

      expect(
        foundIn(
          [
            error.getCombinedMessage(),
            JSON.stringify(error.httpDetail),
            handled(state, foreign),
            JSON.stringify(frodo.utils.getPrintableResponseData(foreign)),
          ].join('\n'),
          STORED.password
        )
      ).toEqual([]);
      expect(error.httpDetail).toEqual({
        password: '<redacted>',
        id: 'sample',
      });
      expect((foreign.response.data as any).detail.password).toBe(
        STORED.password
      );
    }
  });

  test('6: the status line of the curl output, and the switch that shows secrets', async () => {
    const line = async (showSecrets: boolean) => {
      const state = newState();
      const printed: string[] = [];
      state.setCurlirize(true);
      state.setCurlirizeSecrets(showSecrets);
      state.setCurlirizeHandler(() => undefined);
      state.setPrintHandler((message) => printed.push(String(message)));
      await failed(
        state,
        undefined,
        () => ({
          message: 'refused',
          error_description: `{"key":"${STORED.key}"}`,
        }),
        'get'
      );
      return printed.join('\n');
    };

    expect(await line(false)).toContain('refused - {"key":"<redacted>"}');
    expect(await line(true)).toContain(`refused - {"key":"${STORED.key}"}`);
  });
});

/** An error of a request that the request layer did not make, whose answer is `data`. */
function foreign(data: unknown, config?: unknown): any {
  return new AxiosError(
    'Request failed with status code 400',
    'ERR_BAD_REQUEST',
    config as any,
    undefined,
    {
      status: 400,
      statusText: 'sample status',
      headers: {},
      config: config as any,
      data,
    }
  );
}

/** Puts a member into `target` that counts how often it is read, and stops a walk that does not end. */
function counting(target: Record<string, unknown>): { reads: number } {
  const count = { reads: 0 };
  Object.defineProperty(target, 'probe', {
    enumerable: true,
    get() {
      if (++count.reads > 2_000_000) throw new Error('walked without end');
      return 'x';
    },
  });
  return count;
}

describe('the error of a request: an answer that code built', () => {
  const config = { url: '/a', headers: new AxiosHeaders() };

  test.each<[string, boolean, unknown]>([
    ['the body holds itself, with a request', false, config],
    ['the body holds itself, without a request', false, undefined],
    ['the detail holds itself', true, config],
  ])('1: %s: it is not walked, and not said', (_name, inDetail, request) => {
    const state = newState();
    const detail: Record<string, unknown> = { password: STORED.password };
    const data: Record<string, unknown> = { message: 'sample', detail };
    const holder = inDetail ? detail : data;
    const count = counting(holder);
    holder.first = holder;
    holder.second = holder;
    const alone = foreign(data, request);

    expect(frodo.utils.getPrintableResponseData(alone)).toEqual({
      message: '<not printed>',
    });
    const error = new FrodoError('Error reading', foreign(data, request));
    const views = [
      error.getCombinedMessage(),
      JSON.stringify(error),
      inspect(error, { depth: 12 }),
      handled(state, alone),
    ].join('\n');

    expect(error.httpMessage).toBe('<not printed>');
    expect(foundIn(views, STORED.password)).toEqual([]);
    expect(count.reads).toBeLessThan(10);
  });

  test('2: levels that hold the level below twice, so that each level doubles a walk', () => {
    const bottom: Record<string, unknown> = { password: STORED.password };
    const count = counting(bottom);
    let detail: Record<string, unknown> = bottom;
    for (let level = 0; level < 40; level++) {
      detail = { first: detail, second: detail };
    }

    const error = new FrodoError(
      'Error reading',
      foreign({ message: 'sample', detail })
    );

    expect(error.getCombinedMessage()).toContain('Message: <not printed>');
    expect(count.reads).toBeLessThan(1_100_000);
  });

  test('3: an object that stands at two places is said at both, without its secret', () => {
    const item = { id: 'sample', password: STORED.password };

    const error = new FrodoError(
      'Error reading',
      foreign({ detail: [item, item] })
    );

    expect(error.httpDetail).toEqual([
      { id: 'sample', password: '<redacted>' },
      { id: 'sample', password: '<redacted>' },
    ]);
  });
  test('4: a list that is nearly all holes is not walked place by place, and not said', () => {
    const list: unknown[] = [];
    list[5_000_000] = { password: STORED.password };

    const error = new FrodoError('Error reading', foreign({ detail: list }));

    expect(error.getCombinedMessage()).toContain('Message: <not printed>');
    expect(error.httpDetail).toBeUndefined();
  });
});

describe('the error of a request: members that are deep, quoted, or in another view', () => {
  /** `levels` objects, one in the other, around `value`. */
  const nested = (levels: number, value: unknown) => {
    let detail = value;
    for (let level = 0; level < levels; level++) detail = { n: detail };
    return detail;
  };

  test.each<[string, (body: unknown) => unknown]>([
    ['members', (body) => body],
    ['a JSON text', (body) => JSON.stringify(body)],
    ['a JSON text in a member', (body) => ({ note: JSON.stringify(body) })],
  ])(
    '1: a secret deeper than the walk reads, in %s, is not written',
    (_name, written) => {
      const state = newState();
      const data = written(nested(70, { password: STORED.password }));
      const caught = foreign(data);
      const error = new FrodoError('Error reading', caught);
      const views = [
        saidBy(state, error),
        handled(state, caught),
        JSON.stringify(frodo.utils.getPrintableResponseData(caught)),
      ].join('\n');

      expect(foundIn(views, STORED.password)).toEqual([]);
      expect(
        JSON.stringify(frodo.utils.getPrintableResponseData(caught))
      ).toContain('[Truncated]');
    }
  );

  test('2: a quoted `key` in a sentence, also as a text in a string writes it, and as a number', async () => {
    const state = newState();
    const data = {
      message: `refused {"Key":"${STORED.key}","keyName":"kept-name"}`,
      reason: `refused \\"key\\":\\"${STORED.inText}\\" here`,
      error_description: `"k_e_y": 918273645, "pin": 918273646 and "key":"&{esv.sample.key}"`,
    };

    const error = new FrodoError(
      'Error reading',
      await failed(state, undefined, () => data, 'get')
    );

    expect(error.httpMessage).toBe(
      'refused {"Key":"<redacted>","keyName":"kept-name"}'
    );
    expect(error.httpErrorReason).toBe(
      'refused \\"key\\":\\"<redacted>\\" here'
    );
    expect(error.httpDescription).toBe(
      '"k_e_y": "<redacted>", "pin": "<redacted>" and "key":"&{esv.sample.key}"'
    );
    expect(
      foundIn(saidBy(state, error), STORED.key, STORED.inText, '91827364')
    ).toEqual([]);
  });

  test('3: the views of the original errors of a request that the library did not make', () => {
    const request = {
      url: '/a',
      data: JSON.stringify({ password: PLAIN }),
      headers: new AxiosHeaders(),
    };
    const answer = () => ({
      message: `refused ${PLAIN}`,
      detail: { key: STORED.key, id: 'kept-id' },
    });
    const first = foreign(answer(), request);
    const second = foreign({ detail: { key: STORED.serverKey } }, request);

    const error = new FrodoError(
      'Error reading',
      new FrodoError('Error reading one', [first, second])
    );
    const views = [JSON.stringify(error), inspect(error, { depth: 12 })].join(
      '\n'
    );

    expect(foundIn(views, PLAIN, STORED.key, STORED.serverKey)).toEqual([]);
    expect(views).toContain('kept-id');
    expect(first.response.data).toEqual(answer());
  });

  test('4: an answer that is put in the place of another one is read anew', () => {
    const caught = foreign({ message: 'first' });
    expect(frodo.utils.getPrintableResponseData(caught)).toEqual({
      message: 'first',
    });

    caught.response.data = { detail: { password: STORED.password } };

    expect(frodo.utils.getPrintableResponseData(caught)).toEqual({
      detail: { password: '<redacted>' },
    });
  });
});
