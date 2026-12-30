/**
 * Run tests
 *
 *        npm run test:only utils/secrets/SecretsHidden
 *
 * Debug output, curl output, error views and recordings hide every kind of secret, each rule asked on its own. All values here
 * are made up.
 */
import { inspect } from 'util';
import { AxiosError } from 'axios';
import { maskSecretText } from '.';
import { FrodoError } from '../../ops/FrodoError';
import { securityReadHash } from '../../ops/security/ReadHash';
import StateImpl from '../../shared/State';
import { leastCpuMilliseconds } from '../../test/utils/CpuTime';
import { debugMessage } from '../Console';
import { describeError, describeErrorText } from '../ErrorSerializationUtils';
import { filterRecording } from '../PollyUtils';
import { redactRecordedSecrets } from '../RecordingSecrets';
import {
  answerWithoutRequestValues,
  maskAnswer,
  maskRequestBody,
  maskRequestUrl,
} from '../RequestOutputUtils';
import { redactByShape, redactCredentials } from '../SensitiveDataUtils';
import { replaceKeyMembersInText } from './KeySets';

const SECRET = 'madeupsecretvalue4f9a2c71';
// put together here, so that no source holds the shape of a session value or of a key
const SESSION = ['made-up-first', '.*AAJT', 'SQmadeUpSecondPart..*'].join('');
const KEY_LINE = (which: 'BEGIN' | 'END') =>
  ['-----', which, ' PRIVATE KEY-----'].join('');
const PEM = `${KEY_LINE('BEGIN')}\n${'madeUpMaterial'.repeat(4)}\n${KEY_LINE('END')}`;
const PEM_BASE64 = Buffer.from(PEM).toString('base64');
const JWK_D = 'madeUpPrivateExponent'.repeat(3);

/** A URL that another URL holds, percent-encoded as often as `times` says. */
const nested = (times: number, inner = `/cb?code=${SECRET}&state=kept`) => {
  let url = inner;
  for (let level = 0; level < times; level++) url = encodeURIComponent(url);
  return `https://am.example.com/login?goto=${url}&realm=alpha`;
};

function handed(message: unknown): string {
  const state = StateImpl({});
  const written: unknown[] = [];
  state.setDebugHandler((value) => written.push(value));
  debugMessage({ message: message as string, state });
  const value = written[0];
  return typeof value === 'string' ? value : JSON.stringify(value);
}

describe('debug output hides every secret', () => {
  test.each([
    ['a session value with no name', `the session is ${SESSION} now`, SESSION],
    ['a device code in an answer', { device_code: SECRET }, SECRET],
    ['a device code in a form', `device_code=${SECRET}&client_id=a`, SECRET],
    ['a device code in a text', `polling with deviceCode: ${SECRET}`, SECRET],
    ['a code in a nested URL', `redirect to ${nested(1)}`, SECRET],
    ['a code encoded twice', `redirect to ${nested(2)}`, SECRET],
    ['a code encoded thrice', `redirect to ${nested(3)}`, SECRET],
    [
      'a code in a nested URL without a scheme',
      `goto=%2Fcb%3Fcode%3D${SECRET}`,
      SECRET,
    ],
    [
      'a token in a nested fragment',
      `goto=%2Fcb%23access_token%3D${SECRET}`,
      SECRET,
    ],
    ['an id token hint', { id_token_hint: SECRET }, SECRET],
    ['a client assertion', `client_assertion=${SECRET}`, SECRET],
    ['an SSO token', { ssoToken: SECRET }, SECRET],
    ['an Amster key', { amsterPrivateKey: SECRET }, SECRET],
    ['a subscription key', { subscriptionKey: SECRET }, SECRET],
    ['a connection string', { connectionString: SECRET }, SECRET],
    ['a numbered password', { password1: SECRET }, SECRET],
    ['a numbered secret in a text', `secret2=${SECRET}`, SECRET],
    [
      'a shared access signature',
      `GET https://a.example.com/x?sig=${SECRET}`,
      SECRET,
    ],
    [
      'a signature named sas',
      { url: `https://a.example.com/x?sas=${SECRET}` },
      SECRET,
    ],
    ['a private key in base64', `packed ${PEM_BASE64}`, PEM_BASE64],
    [
      'a private JWK under any name',
      { jwk: { kty: 'RSA', n: 'kept', d: SECRET } },
      SECRET,
    ],
    [
      'the other primes of a JWK',
      { jwk: { kty: 'RSA', oth: [{ d: SECRET }] } },
      SECRET,
    ],
    ['a JWK written in a text', `key is {"kty":"EC","d":"${JWK_D}"}`, JWK_D],
    ['a header of a setting', { headers: { 'x-team-token': SECRET } }, SECRET],
  ])('%s', (_what, message, secret) => {
    const written = handed(message);

    expect(written).not.toContain(secret);
    expect(written).toContain('<redacted>');
  });

  test('keeps the rest of a nested URL', () => {
    const written = handed(`to ${nested(1)}`);

    expect(written).toContain('state%3Dkept');
    expect(written).toContain('&realm=alpha');
  });

  test.each([
    'a user code to type: user_code=ABCD-EFGH',
    'the goto=%2Fcb%3Fstate%3Dabc of a login',
    'ScriptOps.readScript: start [code=none of a journey]',
  ])('a line without a secret is handed on as it is: %s', (message) => {
    expect(handed(message)).toBe(message);
  });
});

// the private member of a key written into a sentence, as a server may answer it: `d` of an RSA, EC or Ed25519 key and
// `priv` of a post-quantum one (an ML-DSA seed is 43 characters of base64url)
describe.each([
  ['EC', 'd'],
  ['AKP', 'priv'],
])('the private key of a %s key written in a text', (kty, member) => {
  const value = 'madeUpPrivateSeed'.repeat(3).slice(0, 43);
  const text = `the key {"kty":"${kty}","${member}":"${value}"} was refused`;

  test('is hidden in every way an error is written', () => {
    const failure = new FrodoError(
      'Error reading it',
      Object.assign(new AxiosError('Request failed with status code 400'), {
        config: { url: 'https://h/am/x', headers: {} },
        response: {
          status: 400,
          data: { code: 400, reason: text, message: text },
          headers: {},
        },
      }) as AxiosError
    );

    for (const written of [
      failure.getCombinedMessage(),
      String(failure),
      JSON.stringify(failure),
      inspect(failure, { depth: 6 }),
    ]) {
      expect(written).not.toContain(value);
    }
    expect(failure.getCombinedMessage()).toContain('<redacted>');
  });

  test('is hidden by the rules for a text', () => {
    for (const written of [redactByShape(text), redactCredentials(text)]) {
      expect(written).not.toContain(value);
      expect(written).toContain('<redacted>');
    }
  });

  test('is hidden in a recorded body that is no JSON', () => {
    const recorded: any = {
      request: {
        method: 'POST',
        url: 'https://h/am/x',
        headers: [],
        postData: { mimeType: 'text/plain', text },
      },
      response: {
        status: 200,
        headers: [],
        content: { mimeType: 'text/plain', text },
      },
    };

    redactRecordedSecrets(recorded);

    expect(JSON.stringify(recorded)).not.toContain(value);
  });
});

// the `k` of a symmetric key and the other primes (`oth`) of an RSA key are read beside the type of their key, and every
// private member also where the quotes are those of a JSON text that stands in a string
describe('the private members of a key that stands in a text', () => {
  const made = (start: string) => start.repeat(16).slice(0, 43);
  const [KEY, PRIME, EXPONENT, COEFFICIENT] = ['Kkk', 'Rrr', 'Ddd', 'Ttt'].map(
    made
  );
  const SHORT = KEY.slice(0, 22);

  const KEYS: [string, object, string[]][] = [
    ['an RSA key', { kty: 'RSA', n: 'kept', d: KEY }, [KEY]],
    ['a symmetric key', { kty: 'oct', k: KEY }, [KEY]],
    [
      'a symmetric key of 128 bits, its type written last',
      { k: SHORT, alg: 'A128GCM', kty: 'oct' },
      [SHORT],
    ],
    [
      'a set with a symmetric key',
      { keys: [{ kty: 'oct', kid: 'a', k: KEY }] },
      [KEY],
    ],
    [
      'a set of two symmetric keys, each behind its type',
      {
        keys: [
          { kty: 'oct', k: KEY },
          { kty: 'oct', k: PRIME },
        ],
      },
      [KEY, PRIME],
    ],
    [
      'an RSA key with more than two primes',
      {
        kty: 'RSA',
        n: 'kept',
        oth: [{ r: PRIME, d: EXPONENT, t: COEFFICIENT }],
      },
      [PRIME, EXPONENT, COEFFICIENT],
    ],
  ];

  const SPELLINGS: [string, (key: object) => string][] = [
    ['as it is', (key) => `the key ${JSON.stringify(key)} was refused`],
    ['over more lines', (key) => `the key ${JSON.stringify(key, null, 2)}`],
    [
      'inside a string',
      (key) => `body: ${JSON.stringify(JSON.stringify(key))}`,
    ],
    [
      'inside a string of a string',
      (key) => `body: ${JSON.stringify(JSON.stringify(JSON.stringify(key)))}`,
    ],
  ];

  const recorded = (text: string): string => {
    const entry: any = {
      request: {
        method: 'POST',
        url: 'https://h/am/x',
        headers: [],
        postData: { mimeType: 'text/plain', text },
      },
      response: {
        status: 200,
        headers: [],
        content: { mimeType: 'text/plain', text },
      },
    };
    redactRecordedSecrets(entry);
    expect(entry.request.postData.text).toBe(entry.response.content.text);
    return entry.response.content.text;
  };

  const RULES: [string, (text: string) => string][] = [
    ['by shape', redactByShape],
    ['as the text of an error', redactCredentials],
    ['in a recorded body', recorded],
    [
      'in the body of a curl line',
      (text) => String(maskRequestBody(text).data),
    ],
  ];

  test.each(
    KEYS.flatMap(([key, value, secrets]) =>
      SPELLINGS.map(
        ([spelling, write]) => [key, spelling, write(value), secrets] as const
      )
    )
  )('%s is hidden, %s', (_key, _spelling, text, secrets) => {
    for (const [, rule] of RULES) {
      const written = rule(text);
      for (const secret of secrets) expect(written).not.toContain(secret);
      expect(written).toContain('<redacted>');
    }
  });

  test.each([
    ['a `k` that is in no key', `the body {"k":"${KEY}","t":"x"}`],
    [
      'a `k` of another object than the symmetric key',
      `{"kty":"oct","alg":"HS256"} and {"k":"${KEY}"}`,
    ],
    ['a `k` of a key of another type', `the key {"kty":"EC","k":"${KEY}"}`],
    [
      'a `k` beside a type that only starts like it',
      `the body {"kty":"octopus","k":"${KEY}"}`,
    ],
    [
      'a short `k` beside the type of a symmetric key',
      'the "k":"name" member of a key of "kty":"oct"',
    ],
    [
      'other primes where no RSA key is named',
      `the body {"oth":[{"r":"${PRIME}","t":"${COEFFICIENT}"}]}`,
    ],
    [
      '`r` and `t` of an RSA key outside its other primes',
      `the key {"kty":"RSA","oth":[],"r":"${PRIME}","t":"${COEFFICIENT}"}`,
    ],
    ['a public key', `the key {"kty":"RSA","n":"${KEY}","e":"AQAB"}`],
    [
      'a public key inside a string',
      `body: "{\\"kty\\":\\"EC\\",\\"x\\":\\"${KEY}\\"}"`,
    ],
  ])('a text is handed on as it is: %s', (_what, text) => {
    for (const [, rule] of RULES) expect(rule(text)).toBe(text);
  });

  test.each([
    [
      'braces behind the type of a symmetric key',
      (n: number) => `"kty":"oct"${'{"'.repeat(n / 2)}`,
    ],
    [
      'types of a symmetric key with closing braces only',
      (n: number) => '"kty":"oct"}'.repeat(n / 12),
    ],
    [
      'backslashes behind a member name',
      (n: number) => `{"kty":"oct","k${'\\'.repeat(n)}`,
    ],
    [
      'lists of other primes that never end',
      (n: number) => `"kty":"RSA"${'"oth":['.repeat(n / 7)}`,
    ],
    ['a long key', (n: number) => `{"kty":"oct","k":"${'a'.repeat(n)}`],
    [
      'a long private member',
      (n: number) => `{"kty":"RSA","d":"${'a'.repeat(n)}`,
    ],
    [
      'backslashes behind a private member name',
      (n: number) => `{"d${'\\'.repeat(n)}`,
    ],
    [
      'backslashes behind the name of the type',
      (n: number) => `{"kty${'\\'.repeat(n)}`,
    ],
    [
      'blanks behind a private member name',
      (n: number) => `{"d"${' '.repeat(n)}`,
    ],
    [
      'a long part of a symmetric key',
      (n: number) => `{"kty":"oct"${' '.repeat(n)}}`,
    ],
  ])('the time grows with the length of the text: %s', (_what, make) => {
    const text = make(4 << 20);
    const milliseconds = leastCpuMilliseconds(
      () => replaceKeyMembersInText(text, '<redacted>'),
      1500
    );
    expect(milliseconds).toBeLessThan(1500);
  });

  // more braces than a list can have parts: to split the text at them ends the process, which no catch stops
  test('a text of very many braces beside a symmetric key is read', () => {
    const braces = '{'.repeat(60 << 20);
    const written = replaceKeyMembersInText(
      `{"kty":"oct","k":"${KEY}"}${braces}`,
      '<redacted>'
    );
    // as a yes or no: a text of this size is not to be printed by a failure
    expect(written === `{"kty":"oct","k":"<redacted>"}${braces}`).toBe(true);
  }, 60000);
});

describe('curl output hides what debug output hides', () => {
  test('1: the URL of a request', () => {
    const written = maskRequestUrl(
      `${nested(1)}&sig=${SECRET}&device_code=${SECRET}`
    );

    expect(written.url).not.toContain(SECRET);
    expect(written.values).toContain(SECRET);
  });

  test('2: the body of a request', () => {
    const written = maskRequestBody({
      jwk: { kty: 'RSA', n: 'kept', d: SECRET },
      connectionString: SECRET,
    });

    expect(JSON.stringify(written.data)).not.toContain(SECRET);
    expect(JSON.stringify(written.data)).toContain('kept');
  });
});

// what a shape rule writes in a URL must not cut the URL short for the rules that read its parameters
const TOKEN = `eyJ0eXAiOiJKV1QifQ.${Buffer.from('{"sub":"made-up"}').toString('base64url')}.c2lnbmF0dXJl`;
const APP = 'https://app.example.com/cb';
const URLS_WITH_SHAPES: [string, string][] = [
  [
    'a code after a session value',
    `${APP}?ref=${SESSION}&code=${SECRET}&state=kept`,
  ],
  [
    'a signature after a session value',
    `${APP}?k=${SESSION}&sig=${SECRET}&state=kept`,
  ],
  [
    'dotted names after a session value',
    `${APP}?a=${SESSION}&hmac.key=${SECRET}&value_base64=${SECRET}&state=kept`,
  ],
  [
    'a code after a private key in base64',
    `${APP}?a=${PEM_BASE64}&code=${SECRET}&state=kept`,
  ],
  ['a code after a token', `${APP}?a=${TOKEN}&code=${SECRET}&state=kept`],
  [
    'a code after the password of a URL',
    `https://ann:${SECRET}@app.example.com/cb?code=${SECRET}&state=kept`,
  ],
  [
    'a nested code with a session value in it',
    `${APP}?state=kept&goto=%2Fcb%3Fcode%3D${SECRET}${SESSION}${SECRET}`,
  ],
];

/** The ways a text reaches a reader. */
const OUTPUTS: [string, (text: string) => string][] = [
  ['a debug message', (text) => handed(`redirect ${text} done`)],
  ['maskSecretText', (text) => maskSecretText(`redirect ${text} done`)],
  ['an error text', (text) => describeErrorText(`redirect ${text} done`)],
  [
    'an error view',
    (text) => JSON.stringify(describeError(new Error(`redirect ${text} done`))),
  ],
  [
    'a curl body',
    (text) =>
      JSON.stringify(
        maskRequestBody({
          password: 'made-up-other',
          note: `go to ${text} now`,
        }).data
      ),
  ],
  [
    'the answer to a failed request',
    (text) =>
      JSON.stringify(
        answerWithoutRequestValues({
          config: {
            url: 'https://h/am/x',
            data: { password: 'made-up-other' },
          },
          response: { data: { note: `no "password":"x" at ${text} here` } },
        })
      ),
  ],
];

describe.each(OUTPUTS)(
  'a URL with a secret by its shape, as %s writes it',
  (_output, written) => {
    test.each(URLS_WITH_SHAPES)('hides %s', (_what, url) => {
      const out = written(url);

      expect(out).not.toContain(SECRET);
      expect(out).toContain('state=kept');
    });
  }
);

// a value of the request that is a part of another secret in the answer must not cut it so that its rest is written
describe('a key in an answer is hidden although a value of the request is a part of it', () => {
  const key = (material: string) =>
    `${KEY_LINE('BEGIN')}\n${material.repeat(4)}\n${KEY_LINE('END')}`;
  const config = {
    url: 'https://h/am/x',
    data: { password: key('madeUpOfRequest') },
  };
  const echoed = `rejected ${key('madeUpOfAnswer')} here`;

  test('1: in the body', () => {
    const written = answerWithoutRequestValues({
      config,
      response: { data: { message: echoed } },
    });

    expect(JSON.stringify(written)).not.toContain('madeUpOfAnswer');
  });

  test('2: in a message and in a header, its line breaks written twice over', () => {
    const escaped = JSON.stringify(JSON.stringify(echoed));

    expect(maskAnswer(config).text(escaped)).not.toContain('madeUpOfAnswer');
  });

  test('3: in a message and in a header', () => {
    const masked = maskAnswer(config);

    expect(masked.text(echoed)).not.toContain('madeUpOfAnswer');
    expect(
      JSON.stringify(masked.headers({ 'x-message': echoed }))
    ).not.toContain('madeUpOfAnswer');
  });
});

/** An entry of a recording with the parts given. */
function entry(request: any = {}, response: any = {}): any {
  return {
    request: { url: 'https://am.example.com/am/x', headers: [], ...request },
    response: { headers: [], content: {}, ...response },
  };
}

const form = 'application/x-www-form-urlencoded';
const header = (name: string, value: unknown) => ({ name, value });

// each rule of the check is asked on its own: the filter of record mode runs other rules first, which hide the same value
describe('the check of a recording finds a secret on its own', () => {
  test.each([
    [
      'a code in a posted form',
      entry({
        postData: { mimeType: form, text: `grant_type=a&code=${SECRET}` },
      }),
      'request body: parameter code',
    ],
    [
      'a code in a form with a charset',
      entry({
        postData: {
          mimeType: `${form}; charset=UTF-8`,
          text: `code=${SECRET}`,
        },
      }),
      'request body: parameter code',
    ],
    [
      'a code in the URL',
      entry({ url: `https://am.example.com/cb?code=${SECRET}` }),
      'request url: parameter code',
    ],
    [
      'a code in the query list',
      entry({ queryString: [{ name: 'Code', value: SECRET }] }),
      'request query: parameter Code',
    ],
    [
      'a code in a Location header',
      entry({}, { headers: [header('Location', `/cb?code=${SECRET}`)] }),
      'response header location: parameter code',
    ],
    [
      'a code in the second Location header',
      entry(
        {},
        { headers: [header('location', ['/a', `/cb?code=${SECRET}`])] }
      ),
      'response header location: parameter code',
    ],
    [
      'a code in a referer',
      entry({
        headers: [
          header('referer', `https://am.example.com/cb?code=${SECRET}`),
        ],
      }),
      'request header referer: parameter code',
    ],
    [
      'a code in the redirect URL',
      entry({}, { redirectURL: `/cb#code=${SECRET}` }),
      'response redirect URL: parameter code',
    ],
    [
      'a code in a nested URL',
      entry({ url: nested(1) }),
      'request url: parameter code',
    ],
    [
      'a code encoded twice',
      entry({}, { redirectURL: nested(2) }),
      'response redirect URL: parameter code',
    ],
    [
      'a code in a URL of the query list',
      entry({ queryString: [{ name: 'goto', value: `/cb?code=${SECRET}` }] }),
      'request query: parameter code',
    ],
    [
      'a code in a nested URL of a JSON body',
      entry(
        {},
        {
          content: {
            mimeType: 'application/json',
            text: JSON.stringify({ successUrl: nested(1) }),
          },
        }
      ),
      'response body: parameter code',
    ],
    [
      'a device code in a form',
      entry({ postData: { mimeType: form, text: `device_code=${SECRET}` } }),
      'request body: parameter device_code',
    ],
    [
      'a device code in an answer',
      entry(
        {},
        {
          content: {
            mimeType: 'application/json',
            text: JSON.stringify({ device_code: SECRET }),
          },
        }
      ),
      'response body: member device_code',
    ],
    [
      'a session cookie',
      entry({
        headers: [header('cookie', `a=b; iPlanetDirectoryPro=${SECRET}`)],
      }),
      'request header cookie',
    ],
    [
      'a private member of a JWK that is a list',
      entry(
        {},
        {
          content: {
            mimeType: 'application/json',
            text: JSON.stringify({ kty: 'RSA', oth: [{ d: SECRET }] }),
          },
        }
      ),
      'response body: private member of a JSON web key',
    ],
  ])('%s', (_what, recorded, kind) => {
    expect(redactRecordedSecrets(recorded)).toEqual([kind]);
    expect(JSON.stringify(recorded)).not.toContain(SECRET);
    expect(redactRecordedSecrets(recorded)).toEqual([]);
  });

  test('the filter of record mode leaves none of them', () => {
    const recorded = entry(
      {
        url: nested(1),
        postData: { mimeType: form, text: `device_code=${SECRET}` },
      },
      { headers: [header('location', nested(2))], redirectURL: nested(2) }
    );

    filterRecording(recorded);

    expect(JSON.stringify(recorded)).not.toContain(SECRET);
    expect(recorded.response.redirectURL).toContain('state%253Dkept');
  });
});

describe('the digests of a security baseline do not change', () => {
  test('1: a name that is hidden since is still part of a digest', () => {
    const configuration = {
      connectionString: 'a',
      password1: 'b',
      device_code: 'c',
      subscriptionKey: 'd',
      redirect: 'https://a.example.com/x?sig=e&sas=f&device_code=g',
      goto: 'https://a.example.com/x?goto=%2Fcb%3Fcode%3Dh',
      jwk: { kty: 'RSA', d: 'i' },
      headers: { 'x-team-token': 'j' },
    };

    expect(securityReadHash(configuration, { configuration: true })).toBe(
      '36e0f30e362cadfe'
    );
  });
});
