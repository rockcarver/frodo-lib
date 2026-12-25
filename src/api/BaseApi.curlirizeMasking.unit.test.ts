/**
 * Run tests
 *
 *        npm run test:only BaseApi.curlirizeMasking
 *
 * What the curl output prints besides the headers of a request: its URL and body, the status line and the headers of
 * the answer to a failed request, and an error that is not the error of the request. A credential of the request is in
 * none of them; a request without one is printed byte for byte.
 *
 * No network beyond the loopback and no recordings: a stub adapter, and for the ESV write a local server. All values
 * are made-up sentinels.
 */
import http from 'http';
import type { AddressInfo } from 'net';
import { inspect } from 'util';
import { afterAll, beforeAll } from '@jest/globals';
import { AxiosError, AxiosHeaders } from 'axios';
import { createVersionOfSecret } from '../ops/cloud/SecretsOps';
import { FrodoError, getFailedResponse } from '../ops/FrodoError';
import StateImpl, { State } from '../shared/State';
import { redactBody } from '../utils/SensitiveDataUtils';
import { generateEnvApi, generateReleaseApi } from './BaseApi';

const BASE_URL = 'http://masking.example.test';
const FUTURE = () => Date.now() + 60 * 60 * 1000;
const PLAIN = 'sentinel-plain-value-4f9a2c71d8';
const ENCODED = Buffer.from(PLAIN).toString('base64');
const BEARER = 'made-up-bearer-9b31c6e07a';
const JWT = `eyJ0eXAiOiJKV1QifQ.${Buffer.from('{"sub":"sentinel-subject"}').toString('base64url')}.c2VudGluZWw`;
const PEM =
  '-----BEGIN PRIVATE KEY-----\nc2VudGluZWxrZXltYXRlcmlhbHNlbnRpbmVs\n-----END PRIVATE KEY-----';

type Output = {
  state: State;
  lines: string[];
  printed: { message: any; type: string }[];
  /** everything that was printed, objects in both ways a handler may print them */
  all: () => string;
};

function newOutput(): Output {
  const state = StateImpl({});
  const lines: string[] = [];
  const printed: { message: any; type: string }[] = [];
  state.setCurlirize(true);
  state.setCurlirizeHandler((message) => lines.push(message));
  state.setPrintHandler((message, type) => printed.push({ message, type }));
  state.setUseBearerTokenForAmApis(true);
  state.setBearerTokenMeta({
    access_token: BEARER,
    token_type: 'Bearer',
    expires: FUTURE(),
    scope: 'fr:am:* fr:idm:* fr:idc:esv:*',
  } as any);
  return {
    state,
    lines,
    printed,
    all: () =>
      [
        ...lines,
        ...printed.map(({ message }) =>
          typeof message === 'string'
            ? message
            : // `util.inspect` asks an error how to write itself, `console.dir` does not
              `${inspect(message, { depth: 10 })}\n${inspect(message, { depth: 10, customInspect: false })}`
        ),
      ].join('\n'),
  };
}

/** The values, and every part of 12 characters of them, that the text holds. */
function foundIn(text: string, ...values: string[]): string[] {
  const found: string[] = [];
  for (const value of values) {
    const size = Math.min(12, value.length);
    for (let at = 0; at + size <= value.length; at++) {
      if (text.includes(value.slice(at, at + size))) {
        found.push(value);
        break;
      }
    }
  }
  return found;
}

type Answer = {
  status?: number;
  headers?: Record<string, string | string[]>;
  data?: unknown;
};

/** Answers every request with what `answer` makes of its configuration, as the http adapter does. */
function answering(answer: (config: any) => Answer) {
  return async (config: any) => {
    const { status = 400, headers = {}, data = {} } = answer(config);
    const response = {
      status,
      statusText: 'sample status',
      headers: new AxiosHeaders(headers as any),
      config,
      data,
    };
    if (status >= 400) {
      throw new AxiosError(
        `Request failed with status code ${status}`,
        'ERR_BAD_REQUEST',
        config,
        undefined,
        response
      );
    }
    return response;
  };
}

/** Sends a request through a release API instance (no credential of its own) and waits for its end. */
async function send(
  output: Output,
  method: 'get' | 'post' | 'put' | 'patch',
  url: string,
  body?: unknown,
  answer: (config: any) => Answer = () => ({ status: 200 })
): Promise<any> {
  const request = generateReleaseApi({
    baseUrl: BASE_URL,
    state: output.state,
    requestOverride: { adapter: answering(answer) },
  });
  try {
    return await request.request({ method, url, data: body });
  } catch (error) {
    return error;
  }
}

/** The lines that were printed as errors, objects included. */
const errorMessages = (output: Output) =>
  output.printed.filter((entry) => entry.type === 'error');

describe('curl output: the request', () => {
  test.each<[string, unknown, string]>([
    [
      'a patch operation on a password field',
      [{ operation: 'replace', field: '/password', value: PLAIN }],
      '[{"operation":"replace","field":"/password","value":"<redacted>"}]',
    ],
    [
      'a JSON patch operation on a password path',
      [{ op: 'replace', path: '/userpassword', value: PLAIN }],
      '[{"op":"replace","path":"/userpassword","value":"<redacted>"}]',
    ],
    [
      'a value beside the name of a header',
      { headers: [{ name: 'x-api-key', value: PLAIN }] },
      '{"headers":[{"name":"x-api-key","value":"<redacted>"}]}',
    ],
    [
      'a header name followed by its value in a list',
      { raw: ['Cookie', `sid=${PLAIN}`] },
      '{"raw":["Cookie","<redacted>"]}',
    ],
    [
      'a JSON text in a string member',
      { config: JSON.stringify({ clientSecret: PLAIN, id: 'a' }) },
      '{"config":"{\\"clientSecret\\":\\"<redacted>\\",\\"id\\":\\"a\\"}"}',
    ],
    [
      'a pair of a name and a value inside a string member',
      { config: JSON.stringify([{ field: '/password', value: PLAIN }]) },
      '{"config":"[{\\"field\\":\\"/password\\",\\"value\\":\\"<redacted>\\"}]"}',
    ],
    [
      'a wrapped value under a sensitive name',
      { userpassword: { inherited: false, value: PLAIN } },
      '{"userpassword":{"inherited":false,"value":"<redacted>"}}',
    ],
    [
      'an encrypted value under a sensitive name',
      { clientSecret: { $crypto: { value: { data: PLAIN } } } },
      '{"clientSecret":{"$crypto":"<redacted>"}}',
    ],
    [
      'a credentials object, whatever its members are called',
      { credentials: { key: PLAIN } },
      '{"credentials":"<redacted>"}',
    ],
    [
      'the default of a password property of a schema',
      { properties: { password: { type: 'string', default: PLAIN } } },
      '{"properties":{"password":{"type":"string","default":"<redacted>"}}}',
    ],
    [
      'a list of objects under a sensitive name',
      { credentials: [{ key: PLAIN }] },
      '{"credentials":"<redacted>"}',
    ],
    [
      'a token in a member of another name',
      { note: `issued ${JWT} today` },
      '{"note":"issued <redacted> today"}',
    ],
    [
      'a private key in a member of another name',
      { material: PEM },
      '{"material":"<redacted>"}',
    ],
    [
      'a private key after a text that only names the begin line',
      { script: `var head = "-----BEGIN PRIVATE KEY-----";\n${PEM}` },
      '{"script":"var head = \\"-----BEGIN PRIVATE KEY-----\\";\\n<redacted>"}',
    ],
    [
      'the password of a URL in a member of another name',
      { endpoint: `ldap://admin:${PLAIN}@directory.example.test:636` },
      '{"endpoint":"ldap://admin:<redacted>@directory.example.test:636"}',
    ],
    [
      'a Basic login in a member of another name',
      { line: `Basic ${Buffer.from(`id:${PLAIN}`).toString('base64')}` },
      '{"line":"Basic <redacted>"}',
    ],
    [
      'a form in a member of another name',
      { postBody: `grant_type=client_credentials&client_secret=${PLAIN}` },
      '{"postBody":"grant_type=client_credentials&client_secret=<redacted>"}',
    ],
    [
      'a text that names the value, beside a password',
      { password: PLAIN, note: `the password: ${PLAIN}` },
      '{"password":"<redacted>","note":"the password: <redacted>"}',
    ],
  ])('1: %s', async (_name, body, printed) => {
    const output = newOutput();

    await send(output, 'post', '/a', body);

    expect(output.lines[0]).toContain(`--data '${printed}'`);
    expect(foundIn(output.all(), PLAIN, JWT, PEM.split('\n')[1])).toEqual([]);
  });

  test('2: the URL: the sensitive names of the query and the password of the user', async () => {
    const output = newOutput();
    const request = generateReleaseApi({
      baseUrl: `http://user:${PLAIN}@masking.example.test`,
      state: output.state,
      requestOverride: { adapter: answering(() => ({ status: 200 })) },
    });

    await request.get(`a?x=1&access_token=${ENCODED}`);
    await request.get('b', { params: { code: ENCODED } });
    // an absolute URL is written after the base URL
    await request.get(`http://user:${PLAIN}@other.example.test/c`);

    expect(output.lines[0]).toContain(
      'http://user:<redacted>@masking.example.test/a?x=1&access_token=<redacted>"'
    );
    expect(output.lines[1]).toContain(
      'http://user:<redacted>@masking.example.test/b?code=<redacted>"'
    );
    expect(output.lines[2]).toContain(
      'http://user:<redacted>@other.example.test/c"'
    );
    expect(foundIn(output.all(), PLAIN, ENCODED)).toEqual([]);
  });

  test('3: a secret endpoint: a value is masked whatever its member is called', async () => {
    const output = newOutput();

    await send(output, 'put', '/environment/secrets/esv-a', {
      value: PLAIN,
      description: 'kept',
    });
    await send(
      output,
      'post',
      '/environment/secrets/esv-a/versions?_action=create',
      PLAIN
    );

    expect(output.lines[0]).toContain(
      `--data '{"value":"<redacted>","description":"kept"}'`
    );
    expect(output.lines[1]).toContain(`--data '<redacted>'`);
    expect(foundIn(output.all(), PLAIN)).toEqual([]);
  });

  test('4: with the opt-in the URL and the body are printed as they are, and the warning is given', async () => {
    const output = newOutput();
    output.state.setCurlirizeSecrets(true);
    const body = [{ operation: 'replace', field: '/password', value: PLAIN }];

    await send(output, 'patch', `/a?access_token=${ENCODED}`, body, () => ({
      data: { message: `refused ${PLAIN}` },
      headers: { 'x-echo': ENCODED },
    }));

    expect(output.lines[0]).toContain(PLAIN);
    expect(output.lines[0]).toContain(`access_token=${ENCODED}`);
    expect(errorMessages(output)[0].message).toBe(`400 - refused ${PLAIN}`);
    expect(errorMessages(output)[1].message.get('x-echo')).toBe(ENCODED);
  });
});

describe('curl output: the answer to a failed request', () => {
  const PATH = '/environment/secrets/esv-a/versions?_action=create';

  test.each(['reason', 'message', 'error', 'error_description'])(
    '1: the %s: the value in no way of writing it, and the status stays',
    async (field) => {
      const ways = [
        ENCODED,
        PLAIN,
        // cut by the server
        ENCODED.slice(4, 24),
        PLAIN.slice(0, 14),
        JSON.stringify({ valueBase64: ENCODED }),
        `{\\"valueBase64\\":\\"${ENCODED}\\"}`,
        encodeURIComponent(ENCODED),
      ];
      for (const way of ways) {
        const output = newOutput();

        await send(output, 'post', PATH, { valueBase64: ENCODED }, () => ({
          data: { [field]: `refused ${way} here` },
        }));

        expect(errorMessages(output)[0].message).toMatch(/^400 /);
        expect(foundIn(output.all(), PLAIN, ENCODED)).toEqual([]);
      }
    }
  );

  test('2: a message without the value stays readable', async () => {
    const output = newOutput();

    await send(output, 'post', PATH, { valueBase64: ENCODED }, () => ({
      data: { reason: 'Bad Request', message: 'the secret is disabled' },
    }));

    expect(errorMessages(output)[0].message).toBe(
      '400 Bad Request - the secret is disabled'
    );
  });

  test('3: the headers: the short list of the view of an error', async () => {
    const output = newOutput();

    await send(output, 'post', PATH, { valueBase64: ENCODED }, () => ({
      headers: {
        'x-echo': ENCODED,
        'x-forgerock-transactionid': `t-1-${PLAIN}`,
        'content-type': 'application/json',
        location: `${BASE_URL}/next?access_token=${ENCODED}`,
      },
    }));

    expect(errorMessages(output)[1].message).toEqual({
      'x-echo': '<omitted>',
      'x-forgerock-transactionid': 't-1-<redacted>',
      'content-type': 'application/json',
      location: `${BASE_URL}/next?access_token=<redacted>`,
    });
  });

  test('4: a password that is echoed as it is and in base64', async () => {
    const output = newOutput();

    await send(output, 'post', '/a', { password: PLAIN }, () => ({
      data: { message: `invalid password ${PLAIN} (${ENCODED})` },
    }));

    expect(errorMessages(output)[0].message).toBe(
      '400 - invalid password <redacted> (<redacted>)'
    );
  });

  test('5: a short value is replaced where it stands alone, and not inside a word', async () => {
    const output = newOutput();

    await send(output, 'post', '/a', { password: 'Zq7#k' }, () => ({
      data: { message: `'Zq7#k' is too short, (Zq7#k) but xxZq7#kyy stays` },
    }));

    expect(errorMessages(output)[0].message).toBe(
      `400 - '<redacted>' is too short, (<redacted>) but xxZq7#kyy stays`
    );
  });

  test('5b: a long answer: a cut part of the value anywhere in it', async () => {
    const output = newOutput();
    const filler = 'lorem ipsum '.repeat(100);

    await send(output, 'post', '/a', { password: PLAIN }, () => ({
      data: { message: `${filler}${PLAIN.slice(9, 25)} ${filler}` },
    }));

    expect(errorMessages(output)[0].message).toBe(
      `400 - ${filler}<redacted> ${filler}`
    );
  });

  test('5c: a short value at the very end of a text', async () => {
    const output = newOutput();

    await send(output, 'post', '/a', { password: 'qa-pw-7' }, () => ({
      data: { message: 'refused qa-pw-7' },
    }));

    expect(errorMessages(output)[0].message).toBe('400 - refused <redacted>');
  });

  test('6: a field that is a list', async () => {
    const output = newOutput();

    await send(output, 'post', '/a', { password: PLAIN }, () => ({
      data: { message: ['refused', PLAIN] },
    }));

    expect(errorMessages(output)[0].message).toBe('400 - refused,<redacted>');
  });

  test('7: a request without a credential: what is one by itself is replaced, the rest stays', async () => {
    const output = newOutput();

    await send(output, 'get', '/a', undefined, () => ({
      data: {
        reason: 'Unauthorized',
        message: `token ${JWT} of time 12:30@room5 expired`,
        error: `bad key ${PEM}`,
      },
    }));

    expect(errorMessages(output)[0].message).toBe(
      '400 Unauthorized - token <redacted> of time 12:30@room5 expired - bad key <redacted>'
    );
  });

  test('8: a request without a credential whose answer holds a sensitive member', async () => {
    const output = newOutput();

    await send(output, 'get', '/a', undefined, () => ({
      data: { message: `stored {"password":"${PLAIN}"}` },
    }));

    expect(foundIn(output.all(), PLAIN)).toEqual([]);
    expect(errorMessages(output)[0].message).toMatch(
      /^400 - <text of \d+ characters not written>$/
    );
  });

  test('9: the credential the request was sent with, and a cookie of the answer', async () => {
    const output = newOutput();
    const request = generateEnvApi({
      resource: {},
      requiredScopes: [],
      state: output.state,
      requestOverride: {
        baseURL: BASE_URL,
        adapter: answering(() => ({
          data: { message: `no access for ${BEARER}` },
          headers: {
            'set-cookie': [`route=${PLAIN}; Path=/`],
            'x-echo': `Bearer ${BEARER}`,
            server: 'sample',
          },
        })),
      },
    });

    await request.get('/a').catch(() => undefined);

    expect(errorMessages(output)[0].message).toBe(
      '400 - no access for <redacted>'
    );
    const headers = errorMessages(output)[1].message;
    expect(headers).toBeInstanceOf(AxiosHeaders);
    expect(headers['set-cookie']).toEqual([
      'route=<redacted>; Path=<redacted>',
    ]);
    expect(headers['x-echo']).toBe('Bearer <redacted>');
    expect(headers['server']).toBe('sample');
    expect(foundIn(output.all(), BEARER, PLAIN)).toEqual([]);
  });

  test.each([
    ['a password header', { 'X-OpenAM-Password': 'Zq7#k' }],
    [
      'the password of a Basic login',
      { Authorization: `Basic ${Buffer.from('id:Zq7#k').toString('base64')}` },
    ],
  ])('9b: %s, however short it is', async (_name, headers) => {
    const output = newOutput();
    const request = generateReleaseApi({
      baseUrl: BASE_URL,
      state: output.state,
      requestOverride: {
        headers,
        adapter: answering(() => ({
          data: { message: `'Zq7#k' is not accepted` },
        })),
      },
    });

    await request.get('/a').catch(() => undefined);

    expect(errorMessages(output)[0].message).toBe(
      `400 - '<redacted>' is not accepted`
    );
  });

  test('10: an answer that cannot be read is not printed, and the request keeps its own error', async () => {
    const output = newOutput();
    let thrown: unknown;

    const error = await send(output, 'post', '/a', { password: PLAIN }, () => ({
      data: {
        message: {
          toString: () => {
            thrown = new Error(PLAIN);
            throw thrown;
          },
        },
      },
    }));

    expect(thrown).toBeDefined();
    expect(error).toBeInstanceOf(AxiosError);
    expect(errorMessages(output)[0].message).toBe('400 - <not printed>');
    expect(foundIn(output.all(), PLAIN)).toEqual([]);
  });

  test('11: a successful answer prints its status only', async () => {
    const output = newOutput();

    await send(output, 'post', '/a', { password: PLAIN }, () => ({
      status: 200,
      data: { password: PLAIN, access_token: JWT },
    }));

    expect(output.printed).toEqual([
      { message: '200 sample status', type: 'info' },
    ]);
  });
});

describe('curl output: an error that is not the error of the request', () => {
  /** The error of a login that a request needed, with the answer echoing what was sent. */
  function loginError(body: unknown): AxiosError {
    const config = {
      url: `${BASE_URL}/am/oauth2/access_token`,
      headers: new AxiosHeaders(),
      data: JSON.stringify(body),
    } as any;
    return new AxiosError(
      'Request failed with status code 400',
      'ERR_BAD_REQUEST',
      config,
      undefined,
      {
        status: 400,
        statusText: 'sample status',
        headers: new AxiosHeaders(),
        config,
        data: {
          message: `refused ${PLAIN} ${ENCODED}`,
          error_description: ENCODED,
        },
      }
    );
  }

  /** A request whose token is stale, and whose refresh fails with `failure`. */
  async function sendWithFailingRefresh(
    output: Output,
    failure: Error
  ): Promise<unknown> {
    output.state.setBearerTokenMeta({
      access_token: BEARER,
      token_type: 'Bearer',
      expires: Date.now() - 1000,
      scope: 'fr:idc:esv:*',
    } as any);
    output.state.setTokenRefreshHandler(async () => {
      throw failure;
    });
    const request = generateEnvApi({
      resource: {},
      requiredScopes: [],
      state: output.state,
      requestOverride: {
        baseURL: BASE_URL,
        adapter: answering(() => ({ status: 200 })),
      },
    });
    return request.get('/a').then(
      () => undefined,
      (error) => error
    );
  }

  test('1: an error that wraps the error of a request with a password', async () => {
    const output = newOutput();
    const failure = new FrodoError(
      'Error logging in',
      loginError({ password: PLAIN })
    );

    const thrown = await sendWithFailingRefresh(output, failure);

    // the caller gets the error as it is, and its answer as the server sent it; what the
    // error says of the answer leaves out the values of the request
    expect(thrown).toBe(failure);
    expect(JSON.stringify(getFailedResponse(failure)?.data)).toContain(PLAIN);
    expect(foundIn(failure.httpMessage, PLAIN, ENCODED)).toEqual([]);
    expect(errorMessages(output).length).toBeGreaterThan(0);
    expect(output.all()).toContain('Error logging in');
    expect(foundIn(output.all(), PLAIN, ENCODED)).toEqual([]);
  });

  test('2: the error of the request itself', async () => {
    const output = newOutput();

    await sendWithFailingRefresh(output, loginError({ password: PLAIN }));

    expect(errorMessages(output)[0].message).toMatch(/^400 - /);
    expect(foundIn(output.all(), PLAIN, ENCODED)).toEqual([]);
  });

  test('3: an error without a credential is printed as it is', async () => {
    const output = newOutput();
    const failure = new FrodoError(
      'Error reading the tenant',
      loginError({ name: 'demo' })
    );

    await sendWithFailingRefresh(output, failure);

    expect(errorMessages(output)[0].message).toBe(failure);
  });
});

describe('curl output: a write of an ESV secret version against a local server', () => {
  let server: http.Server;
  let host: string;

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        if (request.method === 'GET') {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ _id: 'esv-a', encoding: 'generic' }));
          return;
        }
        const value = JSON.parse(body).valueBase64;
        const said = `refused ${value} ${Buffer.from(value, 'base64')} ${body}`;
        response.writeHead(400, {
          'content-type': 'application/json',
          'x-echo': value,
          'set-cookie': `route=${value}`,
        });
        response.end(
          JSON.stringify({
            code: 400,
            reason: said,
            message: said,
            error: said,
            error_description: said,
          })
        );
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

  test('1: nothing that is printed holds the value', async () => {
    const output = newOutput();
    output.state.setHost(host);
    output.state.setDeploymentType('cloud');

    await expect(
      createVersionOfSecret({
        secretId: 'esv-a',
        value: PLAIN,
        state: output.state,
      })
    ).rejects.toThrow();

    expect(output.lines).toHaveLength(2);
    expect(output.lines[1]).toContain(`--data '{"valueBase64":"<redacted>"}'`);
    expect(errorMessages(output)[0].message).toMatch(/^400 /);
    expect(foundIn(output.all(), PLAIN, ENCODED, BEARER)).toEqual([]);
  });
});

describe('curl output: a request without a credential is printed byte for byte', () => {
  const BODY = {
    name: 'demo',
    secretCount: 3,
    code: 'DE',
    scope: 'fr:am:* fr:idm:*',
    note: 'Bearer authentication, Basic configuration, time 12:30@room5',
    order: ['_id', 'userName', 'password', 'givenName'],
    required: ['userName', 'password'],
    empty: { password: null, secret: '', credentials: [], token: {} },
    flags: { password: { inherited: true } },
    forgottenPassword: { enabled: true, emailSubject: 'Reset it' },
    testReversedPassword: { ldapAttribute: 'ds-cfg-test', type: 'simple' },
    sharedSecret: { $string: '&{am.authentication.shared.secret}' },
    headersMap: { Authorization: 'Bearer ${token}' },
    acceptedHeaders: ['authorization', 'x-b3-traceid', 'if-match'],
    apiCredentials: {},
    pair: ['authorization', 'content-type'],
    schema: {
      properties: {
        password: {
          type: 'string',
          title: 'Password',
          encryption: { purpose: 'idm.password.encryption' },
        },
      },
    },
    script:
      'var key = pem.replace("-----BEGIN PRIVATE KEY-----", ""); var password = request.password;',
    nested: '{ "a" : 1 }',
    url: 'https://host.example.test/cb?x=1&y=%20#part',
    xml: '<a href="https://host.example.test/@scope/pkg:1.0.0@next"/>',
    ldap: 'ldap://admin:&{esv.ldap.pwd}@directory.example.test:636',
  };

  test('1: the command', async () => {
    const output = newOutput();
    const url =
      '/openidm/managed/x?_queryFilter=password+pr&_fields=_id,secret';

    await send(output, 'put', url, BODY);

    expect(output.lines[0]).toContain(`--data '${JSON.stringify(BODY)}'`);
    expect(output.lines[0]).toMatch(
      new RegExp(`${url.replace(/[?+.]/g, '\\$&')}"$`)
    );
  });

  test('2: a text body', async () => {
    const output = newOutput();
    const text = '{ "name" :  "demo",\n "description": "a password policy" }';

    await send(output, 'post', '/a', text);

    expect(output.lines[0]).toContain(
      `--data '${text.replace(/\s{2,}/g, ' ')}'`
    );
  });

  test('3: the answer: the same line, and the very headers', async () => {
    const output = newOutput();
    const data = {
      reason: 'Bad Request',
      message: 'Invalid password: must have a secret: {0} token=abc',
      error: { code: 'x' },
      error_description: 'see https://host.example.test/doc?x=1',
    };

    const error = await send(output, 'put', '/a', { name: 'demo' }, () => ({
      data,
      headers: {
        'x-frame-options': 'DENY',
        location: `${BASE_URL}/a?x=1`,
        link: `<${BASE_URL}/a?x=1>; rel=next`,
      },
    }));

    expect(errorMessages(output)[0].message).toBe(
      `400 Bad Request - ${data.message} - [object Object] - ${data.error_description}`
    );
    expect(errorMessages(output)[1].message).toBe(error.response.headers);
  });

  test('5: the answer to a request without a credential, with a URL in a header that has one', async () => {
    const output = newOutput();

    await send(output, 'get', '/a', undefined, () => ({
      headers: {
        location: `${BASE_URL}/a?access_token=${ENCODED}`,
        link: `<${BASE_URL}/b?code=${ENCODED}>; rel=next, <${BASE_URL}/c?x=1>; rel=last`,
        refresh: `0; url=${BASE_URL}/d?password=${PLAIN}`,
        server: 'sample',
      },
    }));

    const headers = errorMessages(output)[1].message;
    expect(headers.location).toBe(`${BASE_URL}/a?access_token=<redacted>`);
    expect(headers.link).toBe(
      `<${BASE_URL}/b?code=<redacted>>; rel=next, <${BASE_URL}/c?x=1>; rel=last`
    );
    expect(headers.refresh).toBe(`0; url=${BASE_URL}/d?password=<redacted>`);
    expect(headers.server).toBe('sample');
    expect(foundIn(output.all(), PLAIN, ENCODED)).toEqual([]);
  });

  test('4: the status patch of a secret, on a secret endpoint', async () => {
    const output = newOutput();
    const path = '/environment/secrets/esv-a/versions/2?_action=changestatus';

    const error = await send(
      output,
      'post',
      path,
      { status: 'DISABLED' },
      () => ({
        data: { message: 'Cannot disable the latest version of a secret' },
        headers: { via: '1.1 sample' },
      })
    );

    expect(output.lines[0]).toContain(`--data '{"status":"DISABLED"}'`);
    expect(errorMessages(output)[0].message).toBe(
      '400 - Cannot disable the latest version of a secret'
    );
    expect(errorMessages(output)[1].message).toBe(error.response.headers);
  });
});

describe('curl output and error output: the key set of a request', () => {
  const K = 'sentinel-oct-key-material-3b7d1e95a2';
  const D = 'sentinel-private-exponent-8c04a6f12e';
  const P = 'sentinel-first-prime-factor-51aa0e7c';
  const OCT = JSON.stringify({ keys: [{ kty: 'oct', k: K }] });
  const RSA = JSON.stringify({
    keys: [
      { kty: 'RSA', kid: 'made-up', n: 'bW9kdWx1cw', e: 'AQAB', d: D, p: P },
    ],
  });
  const CUT = `{"keys":[{"kty":"oct","k":"${K}`;
  const client = (jwkSet: unknown) => ({
    signEncOAuth2ClientConfig: { publicKeyLocation: 'jwks', jwkSet },
  });

  const BODIES: [string, unknown][] = [
    ['a symmetric key as the JSON text of the set', client(OCT)],
    ['a private RSA key as the JSON text of the set', client(RSA)],
    ['a set as an object', client(JSON.parse(RSA))],
    ['a set in a wrapper', client({ inherited: false, value: OCT })],
    ['a set written into the text twice', client(JSON.stringify(OCT))],
    ['a text that is cut and holds a private member', client(CUT)],
    ['a member called jwks', { jwks: JSON.parse(OCT) }],
    ['a member called JWK_SET', { JWK_SET: OCT }],
    ['a member called jwk-set', { 'jwk-set': OCT }],
    ['the set of an agent at the top', { jwkSet: RSA }],
    ['a body that is a JSON text already', JSON.stringify(client(OCT))],
  ];

  test.each(BODIES)(
    'does not show %s, and sends it unchanged',
    async (_what, body) => {
      const output = newOutput();
      let sent: unknown;

      const error = await send(
        output,
        'put',
        '/a',
        structuredClone(body),
        (config) => {
          sent = config.data;
          return { data: { message: 'refused' } };
        }
      );

      expect(sent).toBe(typeof body === 'string' ? body : JSON.stringify(body));
      expect(output.lines[0]).toContain('<redacted>');
      const shown = [
        output.all(),
        inspect(error, { depth: null }),
        JSON.stringify(error),
        String((error as Error).message),
        new FrodoError('Error writing', error as Error).getCombinedMessage(),
      ].join('\n');
      expect(foundIn(shown, K, D, P)).toEqual([]);
    }
  );

  test('does not show a key that the answer repeats', async () => {
    const output = newOutput();

    const error = await send(output, 'put', '/a', client(RSA), () => ({
      data: {
        message: `Invalid key ${D} of ${RSA}`,
        detail: { echoed: JSON.parse(RSA), text: P },
      },
    }));

    const shown = [
      output.all(),
      inspect(error, { depth: null }),
      JSON.stringify(error),
      new FrodoError('Error writing', error as Error).getCombinedMessage(),
    ].join('\n');
    expect(foundIn(shown, D, P)).toEqual([]);
  });

  test.each<[string, unknown]>([
    [
      'a set of public keys',
      client(
        JSON.stringify({
          keys: [{ kty: 'RSA', kid: 'made-up', n: 'bW9kdWx1cw', e: 'AQAB' }],
        })
      ),
    ],
    ['an empty set', client('{"keys":[]}')],
    ['a set that is not set', client('')],
    [
      'a set that holds nothing but what it inherits',
      client({ inherited: true }),
    ],
    ['a reference to a secret in the place of a set', client('&{esv.made.up}')],
    ['a placeholder in the place of a set', client('${MADE_UP_JWKSET}')],
  ])('prints %s byte for byte', async (_what, body) => {
    const output = newOutput();

    await send(output, 'put', '/a', structuredClone(body));

    expect(output.lines[0]).toContain(`--data '${JSON.stringify(body)}'`);
  });

  test('prints the set as it is, with a warning, when curlirize is asked to show secrets', async () => {
    const output = newOutput();
    output.state.setCurlirizeSecrets(true);

    await send(output, 'put', '/a', client(OCT));

    expect(output.lines[0]).toContain(K);
  });
});

describe('curl output and error output: the secret names of the pulls, and the key of a connector server', () => {
  const VALUE = 'sentinel-clear-value-6f20d9a4c1b7';
  const NAMES = [
    'sharedKey',
    'shared_key',
    'customSensitiveConfiguration',
    'oauthRefreshToken',
    'OAuthRefreshToken',
    'adminApiKey',
    'aicClientPrivateKey',
    'jwtKey',
    'jwtPem',
    'toolsInventoryUrl',
  ];
  const ENCRYPTED = { $crypto: { type: 'x', value: { data: VALUE } } };

  /** Sends a body and has the request refused, and gives the command and everything that was shown of the failure. */
  async function sent(body: unknown) {
    const output = newOutput();
    let data: unknown;
    const error = await send(
      output,
      'put',
      '/openidm/config/a',
      structuredClone(body),
      (config) => {
        data = config.data;
        return { data: { message: 'refused' } };
      }
    );
    const shown = [
      output.all(),
      inspect(error, { depth: null }),
      JSON.stringify(error),
      new FrodoError('Error writing', error as Error).getCombinedMessage(),
    ].join('\n');
    return { command: output.lines[0], data, shown };
  }

  test.each(NAMES)('does not show the value of `%s`', async (name) => {
    for (const value of [VALUE, `https://matrix.example.com/i?sig=${VALUE}`]) {
      const body = { configurationProperties: { [name]: value } };

      const { command, data, shown } = await sent(body);

      expect(data).toBe(JSON.stringify(body));
      expect(command).toContain('<redacted>');
      expect(foundIn(shown, VALUE)).toEqual([]);
    }
  });

  test.each<[string, unknown]>([
    ['as a text', VALUE],
    ['as an encrypted value', ENCRYPTED],
  ])(
    'does not show the key of a connector server, held %s',
    async (_words, key) => {
      const entity = { remoteConnectorServers: [{ name: 'rcs-one', key }] };
      for (const body of [
        entity,
        { result: [entity] },
        JSON.stringify(entity),
        { note: JSON.stringify(entity) },
      ]) {
        const { command, data, shown } = await sent(body);

        expect(data).toBe(
          typeof body === 'string' ? body : JSON.stringify(body)
        );
        expect(command).toContain('rcs-one');
        expect(command).toContain('<redacted>');
        expect(foundIn(shown, VALUE)).toEqual([]);
      }
    }
  );

  test.each<[string, unknown]>([
    ['the key of an attribute map', { items: [{ key: VALUE, value: 'mail' }] }],
    ['a key at the top', { key: VALUE }],
    [
      'the key of a connector client, which is not a server',
      { remoteConnectorClients: [{ name: 'c', key: VALUE }] },
    ],
    [
      'an empty key of a server',
      { remoteConnectorServers: [{ name: 'a', key: '' }, { key: null }] },
    ],
  ])('prints %s byte for byte', async (_words, body) => {
    const { command } = await sent(body);

    expect(command).toContain(`--data '${JSON.stringify(body)}'`);
  });

  test('replaces the key of a connector server in a body that `redactBody` reads', () => {
    const { data, found } = redactBody({
      remoteConnectorServers: [{ name: 'rcs-one', key: VALUE }],
      items: [{ key: 'mail' }],
    });

    expect(found).toBe(true);
    expect(data).toEqual({
      remoteConnectorServers: [{ name: 'rcs-one', key: '<redacted>' }],
      items: [{ key: 'mail' }],
    });
  });

  test('leaves a key of a connector server that holds nothing as it is, in a body that `redactBody` reads', () => {
    const body = {
      remoteConnectorServers: [{ key: '' }, { key: null }, { key: false }],
    };

    const { data, found } = redactBody(structuredClone(body));

    expect(found).toBe(false);
    expect(data).toEqual(body);
  });

  test('leaves what is public in a key set that is an object readable in the answer, and no private part', async () => {
    const output = newOutput();
    const d = 'sentinel-private-exponent-44be1c90';
    const set = {
      keys: [
        {
          kty: 'RSA',
          use: 'sig',
          alg: 'RS256',
          kid: 'made-up-kid',
          e: 'AQAB',
          n: 'bW9kdWx1cw',
          d,
        },
      ],
    };
    const message =
      'Signing algorithm RS256 with key type RSA: use sig (kid made-up-kid, AQAB)';

    const error = await send(
      output,
      'put',
      '/a',
      { signEncOAuth2ClientConfig: { jwkSet: set } },
      () => ({ data: { message: `${message}, not ${d}` } })
    );

    const shown = [
      output.all(),
      new FrodoError('Error writing', error as Error).getCombinedMessage(),
    ].join('\n');
    expect(shown).toContain(message);
    expect(foundIn(shown, d)).toEqual([]);
  });
});
