/**
 * Run tests
 *
 *        npm run test:only RecordingSecrets
 *
 * A recording never holds a secret: every kind in every place of an entry,
 * through the filter that record mode runs (`filterRecording`). All values here
 * are made up.
 */
import {
  brotliCompressSync,
  brotliDecompressSync,
  gunzipSync,
  gzipSync,
} from 'zlib';
import { filterRecording } from './PollyUtils';
import { redactRecordedSecrets } from './RecordingSecrets';

const part = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');
// a signed token that expires, one without a signature part, and an encrypted one
const JWT = `${part({ alg: 'HS256' })}.${part({ sub: 'x', exp: 1 })}.c2VjcmV0`;
const JWE = `${part({ alg: 'dir', enc: 'A256GCM' })}.a2V5.aXY.dGV4dA.dGFn`;
const SESSION = 'secret-first.*AAJTSQsecretSecondPart..*';
// put together here, so that no source holds the shape of a key
const KEY_LINE = (which: 'BEGIN' | 'END') =>
  ['-----', which, ' PRIVATE KEY-----'].join('');
const MATERIAL = 'secretKeyMaterial'.repeat(4);
const PEM = `${KEY_LINE('BEGIN')}\n${MATERIAL}\n${KEY_LINE('END')}`;
const base64 = (text: string) => Buffer.from(text).toString('base64');
const json = 'application/json';
const form = 'application/x-www-form-urlencoded';

// every value that must not survive holds one of these words or is one of these
const SECRETS = [
  'secret-',
  JWT,
  JWE,
  'AAJTSQ',
  MATERIAL,
  base64('secret-'),
  base64(PEM),
];

const header = (name: string, value: string) => ({ name, value });

function entry(request: any = {}, response: any = {}): any {
  return {
    request: {
      url: 'https://openam-frodo-dev.forgeblocks.com/am/x',
      headers: [],
      ...request,
    },
    response: { headers: [], content: {}, ...response },
  };
}

/** The entry as a text, the compressed response body opened. */
function asText(recorded: any): string {
  const { content, headers } = recorded.response;
  let body = '';
  if (content.encoding === 'base64') {
    const bytes = Buffer.from(JSON.parse(content.text)[0], 'base64');
    const br = headers.some((h: any) => h.value === 'br');
    body = (br ? brotliDecompressSync(bytes) : gunzipSync(bytes)).toString();
  }
  return JSON.stringify(recorded) + body;
}

function expectNothingLeft(recorded: any) {
  filterRecording(recorded);
  const text = asText(recorded);
  for (const secret of SECRETS) expect(text).not.toContain(secret);
  // and the check of the committed recordings agrees
  expect(redactRecordedSecrets(structuredClone(recorded))).toEqual([]);
}

describe('what a recording never holds', () => {
  test.each([
    ['authorization', 'Bearer secret-opaque-token-value'],
    ['authorization', 'bearer secret-opaque-token-value'],
    ['Authorization', 'Basic secret-basic-login-value'],
    ['authorization', 'DPoP secret-bound-token-value'],
    ['authorization', `${JWT}`],
    ['authorization', 'secret-token.without.a.scheme'],
    ['proxy-authorization', 'Basic secret-proxy-login-value'],
    ['x-openam-password', 'secret-password'],
    ['x-openidm-password', 'secret-password'],
    ['x-auth-token', 'secret-token'],
    ['iplanetdirectorypro', 'secret-session'],
    ['1234567890abcde', SESSION],
    ['cookie', 'a=b; iPlanetDirectoryPro=secret-session'],
    ['cookie', `1234567890abcde=${SESSION}`],
    ['x-other', `Bearer secret-opaque-token-value`],
    ['referer', 'https://am.example.com/x?id_token_hint=secret-token'],
  ])('1: the request header %s with %s', (name, value) => {
    expectNothingLeft(entry({ headers: [header(name, value)] }));
  });

  test('2: the URL and the query of a request', () => {
    expectNothingLeft(
      entry({
        url: 'https://u:secret-password@am.example.com/x?access_token=secret-a&refresh_token=secret-r&password=secret-p&tokenId=secret-t&a=1',
        queryString: [
          { name: 'access_token', value: 'secret-a' },
          { name: 'id_token_hint', value: JWT },
          { name: 'other', value: SESSION },
        ],
      })
    );
  });

  test.each([
    [
      json,
      JSON.stringify({ access_token: 'secret-a', refresh_token: 'secret-r' }),
    ],
    [
      json,
      JSON.stringify({
        a: [{ idToken: 'secret-i', sessionToken: 'secret-s' }],
      }),
    ],
    [
      json,
      JSON.stringify({ password: 'secret-p', 'smtp.password': 'secret-p' }),
    ],
    [
      json,
      JSON.stringify({
        callbacks: [
          {
            type: 'PasswordCallback',
            input: [{ name: 'IDToken2', value: 'secret-p' }],
          },
        ],
      }),
    ],
    [
      json,
      JSON.stringify({
        callbacks: [
          {
            type: 'HiddenValueCallback',
            input: [{ name: 'IDToken1', value: JWT }],
          },
        ],
      }),
    ],
    [
      json,
      JSON.stringify({ config: JSON.stringify({ userPassword: 'secret-p' }) }),
    ],
    [form, 'refresh_token=secret-r&password=secret-p&token=secret-t'],
    [form, `client_assertion=${JWT}&subject_token=secret-s&assertion=${JWE}`],
    [
      'text/javascript',
      `headers.Authorization = 'Bearer secret-opaque-token-value';`,
    ],
    ['text/plain', `see https://u:secret-password@am.example.com/x and ${JWE}`],
  ])('3: a request body of type %s: %s', (mimeType, text) => {
    expectNothingLeft(entry({ postData: { mimeType, text } }));
  });

  test('4: the headers, the cookies and the redirect URL of a response', () => {
    const location = `https://am.example.com/cb#access_token=secret-a&id_token=${JWT}&state=x`;
    expectNothingLeft(
      entry(
        {},
        {
          headers: [
            header('set-cookie', 'iPlanetDirectoryPro=secret-s; Path=/'),
            header('location', location),
            header('x-openidm-password', 'secret-password'),
          ],
          cookies: [{ name: 'iPlanetDirectoryPro', value: 'secret-s' }],
          redirectURL: location,
        }
      )
    );
  });

  test.each([
    [
      json,
      JSON.stringify({
        access_token: 'secret-a',
        id_token: JWT,
        refresh_token: 'secret-r',
        scope: 'openid',
      }),
    ],
    [
      json,
      JSON.stringify({
        result: [
          { password: 'secret-p', userPassword: 'secret-p', other: JWT },
        ],
      }),
    ],
    [form, 'access_token=secret-a&refresh_token=secret-r'],
    ['text/html', `<a href="/cb?code=1&id_token=${JWT}">next</a>`],
  ])('5: a response body of type %s: %s', (mimeType, text) => {
    expectNothingLeft(entry({}, { content: { mimeType, text } }));
  });

  test.each([
    ['br', brotliCompressSync],
    ['gzip', gzipSync],
  ])('6: a compressed (%s) response body', (encoding, compress) => {
    const bytes = compress(
      Buffer.from(
        JSON.stringify({ access_token: 'secret-a', refresh_token: 'secret-r' })
      )
    );
    const recorded = entry(
      {},
      {
        headers: [header('content-encoding', encoding)],
        content: {
          mimeType: json,
          encoding: 'base64',
          text: JSON.stringify([bytes.toString('base64')]),
        },
      }
    );
    expectNothingLeft(recorded);
    expect(asText(recorded)).toContain('"access_token":"<redacted>"');
  });

  test.each([
    { clientSecret: 'secret-c', client_secret: 'secret-c' },
    {
      apiKey: 'secret-k',
      api_key_secret: 'secret-k',
      'api-secret': 'secret-k',
    },
    {
      secret: 'secret-s',
      sharedSecret: 'secret-s',
      secretAccessKey: 'secret-s',
    },
    { privateKey: PEM, note: `the key is\n${PEM}`, packed: base64(PEM) },
    { jwk: { kty: 'RSA', n: 'public', d: 'secret-d', p: 'secret-p' } },
    { jwkSet: JSON.stringify({ keys: [{ kty: 'oct', k: 'secret-k' }] }) },
    { script: `var key = {"kty":"EC","d":"${'secret'.repeat(8)}"};` },
    { valueBase64: base64('secret-esv-value') },
    { result: [{ userPassword: ['secret-p'], password1: 'secret-p' }] },
    { remoteConnectorServers: [{ name: 'rcs', key: 'secret-k' }] },
    { headers: { 'x-api-key': 'secret-k', 'x-team-token': 'secret-t' } },
    {
      endpoint: 'https://otel.example.com',
      headers: { 'x-vendor': 'secret-v' },
    },
    { extensions: [{ name: 'x-api-key', value: 'secret-k' }] },
    { connectionString: 'secret-c', amsterPrivateKey: 'secret-a' },
  ])('7: every other kind of secret in a body: %j', (body) => {
    const data = () => ({ mimeType: json, text: JSON.stringify(body) });
    expectNothingLeft(entry({ postData: data() }, { content: data() }));
  });

  test('8: the value of every request header that the library does not set', () => {
    const recorded = entry({
      headers: [
        header('x-team-token', 'secret-t'),
        header('x-made-up-gateway', 'secret-g'),
        header('accept-api-version', 'resource=1.0'),
        header('if-match', '*'),
      ],
    });
    expectNothingLeft(recorded);
    expect(recorded.request.headers.map((h: any) => h.value)).toEqual([
      '<redacted>',
      '<redacted>',
      'resource=1.0',
      '*',
    ]);
  });

  test('9: keeps the shape that code reads', () => {
    const recorded = entry(
      {},
      {
        content: {
          mimeType: json,
          text: JSON.stringify({
            valueBase64: base64('secret-esv-value'),
            privateKey: PEM,
            jwk: { kty: 'EC', crv: 'P-256', x: 'public', d: 'secret-d' },
          }),
        },
      }
    );
    redactRecordedSecrets(recorded);
    expect(JSON.parse(recorded.response.content.text)).toEqual({
      valueBase64: base64('<redacted>'),
      privateKey: `${KEY_LINE('BEGIN')}\n<redacted>\n${KEY_LINE('END')}`,
      jwk: { kty: 'EC', crv: 'P-256', x: 'public', d: '<redacted>' },
    });
  });

  test.each(['identityServer.getProperty(id)', 'openidm.decrypt(value)'])(
    '13: the answer of a script that reads secrets back: %s',
    (source) => {
      const recorded = entry(
        {
          url: 'https://openam-frodo-dev.forgeblocks.com/openidm/script?_action=eval',
          postData: {
            mimeType: json,
            text: JSON.stringify({ type: 'text/javascript', source }),
          },
        },
        {
          content: {
            mimeType: json,
            text: JSON.stringify({ 'esv-made-up-db': 'secret-read' }),
          },
        }
      );
      expectNothingLeft(recorded);
    }
  );

  test('14: keeps the value of an ESV variable in an answer about variables', () => {
    const text = JSON.stringify({ valueBase64: base64('made-up-setting') });
    const recorded = entry(
      { url: 'https://am.example.com/environment/variables/esv-made-up' },
      { content: { mimeType: json, text } }
    );
    expect(redactRecordedSecrets(recorded)).toEqual([]);
    expect(recorded.response.content.text).toBe(text);
  });

  test('15: the authorization code of a redirect and of a posted form', () => {
    const to = 'https://am.example.com/cb?code=secret-code&iss=x&client_id=cli';
    const recorded = entry(
      {
        url: 'https://am.example.com/callback?code=secret-code',
        queryString: [{ name: 'code', value: 'secret-code' }],
        postData: {
          mimeType: form,
          text: 'code=secret-code&grant_type=authorization_code',
        },
      },
      { headers: [header('location', to)], redirectURL: to }
    );
    expectNothingLeft(recorded);
    // the rest of the redirect stays, so that a replayed sign-in still reads it
    expect(recorded.response.redirectURL).toContain(
      '/cb?code=<redacted>&iss=x&client_id=cli'
    );
  });

  test('10: keeps what is no secret', () => {
    const picture = `https://cdn.example.com/logo.png?token=${part({ alg: 'HS256' })}.${part({ sub: 'x', aud: 'y' })}.c2ln`;
    const body = JSON.stringify({
      favicon: picture,
      treeMapping: { resetPassword: 'ResetPassword' },
      headerPassword: 'password',
      login: { overrides: { Password: 'Mot de passe' } },
      password: null,
      key: 'attributeName',
      secretId: 'am.services.oauth2.signing',
      jwks: { keys: [{ kty: 'RSA', n: 'public', e: 'AQAB' }] },
      headers: { accept: 'application/json' },
      formKey: `${KEY_LINE('BEGIN')}\n...\n${KEY_LINE('END')}`,
      publicKey: '-----BEGIN PUBLIC KEY-----\nabc\n-----END PUBLIC KEY-----',
      forgotPassword: 'true',
      clientSecretExpiry: 'never',
      userPassword: '&{esv.some.password}',
      tokenEndpoint: '/oauth2/access_token',
      script: "headers.put('Authorization', 'Bearer ' + accessToken);",
      url: '/cb?code=abc&grant_type=password',
    });
    const recorded = entry({}, { content: { mimeType: json, text: body } });
    expect(redactRecordedSecrets(recorded)).toEqual([]);
    expect(recorded.response.content.text).toBe(body);
  });

  test('11: says where and what kind, never a value', () => {
    const recorded = entry(
      { headers: [header('Authorization', 'Bearer secret-value')] },
      { content: { mimeType: json, text: '{"refresh_token":"secret-value"}' } }
    );
    expect(redactRecordedSecrets(recorded)).toEqual([
      'request header authorization',
      'response body: member refresh_token',
    ]);
  });

  test('12: a long run of characters is scanned once', () => {
    const run = 'eyJ'.repeat(40_000);
    const text = `${run} ${run}. ${run}.* ${'a.'.repeat(50_000)}`;
    const start = Date.now();
    redactRecordedSecrets(
      entry(
        { url: text, headers: [header('x-long', text)] },
        { content: { mimeType: 'text/plain', text } }
      )
    );
    expect(Date.now() - start).toBeLessThan(5000);
  });
});
