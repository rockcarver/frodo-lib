/**
 * Run tests
 *
 *        npm run test:only -- src/utils/secrets/PullRule
 *
 * The rule of a pull for the secrets of one object (`PullRule.ts`): where a variable goes, and when an object cannot be written.
 * Every value here is made up.
 */
import {
  createVariableNames,
  findPulledSecrets,
  secretVariableName,
  type SecretPath,
} from './PullRule';

const KEY = [
  '-----BEGIN PRIVATE KEY-----',
  'ZnJvZG8tbWFkZS11cC1rZXktbm90LWEtcmVhbC1vbmU',
  '-----END PRIVATE KEY-----',
  '',
].join('\n');

const PRIVATE_JWK = { kty: 'RSA', n: 'bWFkZS11cA', e: 'AQAB', d: 'bWFkZS11cA' };

/** The places of an object that was not refused, written with a dot between the members. */
function placesOf(data: unknown, escaped = false): string[] {
  const found = findPulledSecrets(data, { escaped });
  if ('refused' in found) {
    throw new Error(`refused at ${found.refused.path.join('.')}`);
  }
  return found.places.map((path) => path.join('.'));
}

/** Where an object was refused. */
function refusedAt(data: unknown): string {
  const found = findPulledSecrets(data);
  if (!('refused' in found)) throw new Error('not refused');
  return found.refused.path.join('.');
}

describe('PullRule - at a name of a secret', () => {
  test('a text in the clear gets a variable, whatever its name is spelled like', () => {
    expect(
      placesOf({
        password: 'zion-canary',
        client_secret: 'zion-canary',
        inner: [{ apiKey: 'zion-canary' }],
      })
    ).toEqual(['client_secret', 'inner.0.apiKey', 'password']);
  });

  test('nothing, a boolean, a whole reference and an encrypted value stay', () => {
    expect(
      placesOf({
        password: '',
        secret: null,
        token: true,
        key: '&{esv.zion.password}',
        apiKey: '${ZION_API_KEY}',
        clientSecret: {
          $crypto: {
            type: 'x-simple-encryption',
            value: { cipher: 'c', data: 'ZGF0YQ', iv: 'aXY', key: 'alias' },
          },
        },
        privateKey: '&{rs.client.secret|password}',
        credentials: {},
        passphrase: [],
      })
    ).toEqual([]);
  });

  test('a reference with a default, and a reference with text around it, are values in the clear', () => {
    expect(
      placesOf({
        password: '&{esv.zion|zion-canary}',
        secret: 'x&{esv.zion}',
      })
    ).toEqual(['password', 'secret']);
  });

  test('a placeholder that the file escaped is the reference that the tenant holds', () => {
    expect(placesOf({ password: '\\${ZION}' }, true)).toEqual([]);
    expect(placesOf({ password: '\\${ZION}' }, false)).toEqual(['password']);
  });

  test('every text below such a member gets a variable', () => {
    expect(
      placesOf({ credentials: { user: 'zion', list: ['zion-canary', ''] } })
    ).toEqual(['credentials.list.0', 'credentials.user']);
  });

  test('a number cannot be replaced, also below such a member', () => {
    expect(refusedAt({ password: 1234 })).toBe('password');
    expect(refusedAt({ credentials: { pin: 1234 } })).toBe('credentials.pin');
  });

  test('the shared secret of the authentication settings', () => {
    expect(
      placesOf({
        security: { sharedSecret: 'zion-canary' },
        defaults: { security: { sharedSecret: 'zion-canary' } },
      })
    ).toEqual(['defaults.security.sharedSecret', 'security.sharedSecret']);
  });

  test('a member that says password or key and names something else stays', () => {
    expect(
      placesOf({
        headerPassword: 'x-openidm-password',
        treeMapping: { resetPassword: 'ResetPassword' },
        login: { overrides: { Password: 'Mot de passe' } },
        config: { attributeMap: [{ key: 'mail', value: 'email' }] },
      })
    ).toEqual([]);
    expect(placesOf({ password: 'zion-canary' })).toEqual(['password']);
  });
});

describe('PullRule - by the shape of a value', () => {
  test('a private key that is the whole value gets a variable', () => {
    expect(
      placesOf({
        pem: KEY,
        chain: `-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n${KEY}`,
        encoded: Buffer.from(KEY).toString('base64'),
        list: [KEY],
      })
    ).toEqual(['chain', 'encoded', 'list.0', 'pem']);
  });

  test('a private key inside a text cannot be replaced', () => {
    expect(refusedAt({ script: `var key = \`${KEY}\`;` })).toBe('script');
    expect(refusedAt({ lines: ['var key =', ...KEY.split('\n')] })).toBe(
      'lines'
    );
    expect(
      refusedAt({
        note: `key: ${Buffer.from(KEY).toString('base64')}`,
      })
    ).toBe('note');
    expect(
      refusedAt({
        source: Buffer.from(`var key = \`${KEY}\`;`).toString('base64'),
      })
    ).toBe('source');
  });

  test('a text that only names the first line of a key holds none', () => {
    expect(
      placesOf({ script: "pem.replace('-----BEGIN PRIVATE KEY-----', '')" })
    ).toEqual([]);
  });

  test('the private members of a key stay a key: each gets a variable', () => {
    expect(placesOf({ jwk: PRIVATE_JWK })).toEqual(['jwk.d']);
    expect(placesOf({ jwk: { kty: 'oct', k: 'bWFkZS11cA' } })).toEqual([
      'jwk.k',
    ]);
    expect(placesOf({ jwk: { kty: 'RSA', n: 'bWFkZS11cA' } })).toEqual([]);
  });

  test('a private key written as JSON text gets a variable as a whole, inside a text it cannot', () => {
    const text = JSON.stringify({ ...PRIVATE_JWK, d: 'A'.repeat(43) });

    expect(placesOf({ signing: text })).toEqual(['signing']);
    expect(refusedAt({ script: `var jwk = ${text};` })).toBe('script');
  });

  test('a key set with private material, or that cannot be read, gets a variable', () => {
    expect(
      placesOf({ jwkSet: JSON.stringify({ keys: [PRIVATE_JWK] }) })
    ).toEqual(['jwkSet']);
    expect(placesOf({ jwks: 'not a key set' })).toEqual(['jwks']);
    expect(
      placesOf({ jwkSet: JSON.stringify({ keys: [{ kty: 'RSA' }] }) })
    ).toEqual([]);
    expect(placesOf({ jwks: { keys: [PRIVATE_JWK] } })).toEqual([
      'jwks.keys.0.d',
    ]);
  });

  test('a key set that is an object with a private member that is spelled another way cannot be written', () => {
    expect(
      refusedAt({ jwks: { keys: [{ kty: 'RSA', D: 'bWFkZS11cA' }] } })
    ).toBe('jwks');
  });

  test('the password of an address: a variable for the whole address, none inside a text', () => {
    expect(placesOf({ url: 'https://zion:canary@example.com/x' })).toEqual([
      'url',
    ]);
    expect(
      refusedAt({ script: "var u = 'mongodb://zion:canary@example.com';" })
    ).toBe('script');
    expect(
      placesOf({ url: 'https://zion:&{esv.zion.password}@example.com' })
    ).toEqual([]);
    expect(placesOf({ url: 'https://zion@example.com:8443/x' })).toEqual([]);
  });

  test('a deep object is read without running out of the stack, at a cost of its size', () => {
    let data: Record<string, unknown> = { password: 'zion-canary' };
    for (let level = 0; level < 100000; level += 1) data = { inner: data };

    expect(placesOf(data)).toHaveLength(1);
  });

  test('a value that holds itself ends the walk', () => {
    const data: Record<string, unknown> = { password: 'zion-canary' };
    data.self = data;

    expect(placesOf(data)).toEqual(['password']);
  });
});

describe('PullRule - the names of the variables', () => {
  const name = (
    parts: {
      type: string;
      realm?: string;
      name?: string;
      path: SecretPath;
    },
    names = createVariableNames()
  ) => secretVariableName(parts, names);

  test('the type, the realm, the object and the place of the member', () => {
    expect(
      name({
        type: 'email-provider',
        path: ['auth', 'password'],
      })
    ).toBe('EMAIL_PROVIDER_AUTH_PASSWORD');
    expect(
      name({
        type: 'scripts',
        realm: 'alpha',
        name: 'Zion-HR',
        path: ['list', 0, 'client_secret'],
      })
    ).toBe('SCRIPTS_ALPHA_ZION_HR_LIST_0_CLIENT_SECRET');
  });

  test('a name that a variable cannot say as it is ends with a checksum of the exact name', () => {
    const spaced = name({
      type: 'agents',
      realm: 'alpha',
      name: 'Zion HR',
      path: ['userpassword'],
    });
    const dotted = name({
      type: 'agents',
      realm: 'alpha',
      name: 'Zion.HR',
      path: ['userpassword'],
    });

    expect(spaced).toMatch(/^AGENTS_ALPHA_ZION_HR_USERPASSWORD_[0-9A-F]{8}$/);
    expect(dotted).toMatch(/^AGENTS_ALPHA_ZION_HR_USERPASSWORD_[0-9A-F]{8}$/);
    expect(spaced).not.toBe(dotted);
  });

  test('two secrets of one pull never share a variable', () => {
    const names = createVariableNames();
    const parts = { type: 'scripts', realm: 'alpha', path: ['password'] };

    expect(name({ ...parts, name: 'a-b' }, names)).toBe(
      'SCRIPTS_ALPHA_A_B_PASSWORD'
    );
    expect(name({ ...parts, name: 'A-B' }, names)).toMatch(
      /^SCRIPTS_ALPHA_A_B_PASSWORD_[0-9A-F]{8}$/
    );
  });

  test('a long name is cut and ends with a checksum', () => {
    const long = name({
      type: 'scripts',
      realm: 'alpha',
      name: 'z'.repeat(200),
      path: ['password'],
    });

    expect(long).toMatch(/^[A-Z0-9_]{1,91}_[0-9A-F]{8}$/);
    expect(long.length).toBeLessThanOrEqual(100);
  });
});
