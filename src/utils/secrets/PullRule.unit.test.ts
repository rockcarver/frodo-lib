/**
 * Run tests
 *
 *        npm run test:only -- src/utils/secrets/PullRule
 *
 * The rule of a pull for the secrets of one object (`PullRule.ts`): where a variable goes, and when an object cannot be written.
 * Every value here is made up.
 */
import { maskToolResult } from './MaskResults';
import {
  createVariableNames,
  findEsvReferencesAtSecrets,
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

  test('in the data of a file, a placeholder that the pull or an override put there stays, whatever its name', () => {
    const data = {
      password: '${ZION PASSWORD}',
      secret: '${BASE64:ZION}',
      headers: { 'x!api-key': '${TELEMETRY_HEADER_OTLP_ZION_X!API_KEY}' },
    };

    expect(placesOf(data, true)).toEqual([]);
    // the same text as a tenant holds it, which a file escapes, is a value in the clear
    expect(placesOf({ password: '\\${ZION PASSWORD}' }, true)).toEqual([
      'password',
    ]);
    expect(placesOf({ password: '${ZION PASSWORD}' })).toEqual(['password']);
    // more than one placeholder, or text beside one, is not a placeholder
    expect(
      placesOf(
        { password: '${ZION}${ZION}', secret: 'x${ZION PASSWORD}' },
        true
      )
    ).toEqual(['password', 'secret']);
  });

  test('the key of the single sign-on of an application is an id and no secret, and a `key` anywhere else is one', () => {
    const record = {
      ssoEntities: { key: 'zion-made-up-id', idpLocation: 'x' },
    };

    expect(placesOf(record)).toEqual([]);
    expect(maskToolResult(record).data).toBe(record);
    expect(placesOf({ key: 'zion-made-up-id' })).toEqual(['key']);
    expect(placesOf({ other: { key: 'zion-made-up-id' } })).toEqual([
      'other.key',
    ]);
    // a value that is a secret by its shape is one there too
    expect(
      placesOf({ ssoEntities: { key: 'https://zion:canary@example.com' } })
    ).toEqual(['ssoEntities.key']);
  });

  test('the settings of a property in the user interface of an application are its definition', () => {
    expect(
      placesOf({
        uiConfig: {
          objectTypes: {
            User: {
              properties: {
                __PASSWORD__: { order: 3, userSpecific: false },
              },
            },
          },
        },
      })
    ).toEqual([]);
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

  // the private part of a post-quantum key (`kty` `AKP`, RFC 9964) is `priv`; an ML-DSA seed is 43 characters of base64url
  const AKP_PUBLIC = { kty: 'AKP', alg: 'ML-DSA-65', pub: 'bWFkZS11cA' };
  const AKP_SEED = 'madeUpPrivateSeed'.repeat(3).slice(0, 43);
  const AKP_PRIVATE = { ...AKP_PUBLIC, priv: AKP_SEED };

  test.each([
    ['one key', JSON.stringify(AKP_PRIVATE)],
    ['one key over more lines', JSON.stringify(AKP_PRIVATE, null, 2)],
    ['a list of keys', JSON.stringify({ keys: [AKP_PRIVATE] })],
    [
      'a key inside a JSON text',
      JSON.stringify({ config: JSON.stringify(AKP_PRIVATE) }),
    ],
  ])(
    'a post-quantum private key written as JSON text gets a variable as a whole, inside a text it cannot: %s',
    (_, text) => {
      expect(placesOf({ signing: text })).toEqual(['signing']);
      expect(refusedAt({ script: `var jwk = ${text};` })).toBe('script');
    }
  );

  test('a post-quantum public key, and a `priv` that is in no key, stay', () => {
    expect(
      placesOf({
        signing: JSON.stringify(AKP_PUBLIC),
        script: `var jwk = ${JSON.stringify(AKP_PUBLIC)};`,
        settings: JSON.stringify({ priv: AKP_SEED }),
        note: `the member "priv": "${AKP_SEED}" of a settings file`,
        other: JSON.stringify({
          ...AKP_PUBLIC,
          privacy: AKP_SEED,
          priv_url: AKP_SEED,
        }),
      })
    ).toEqual([]);
  });

  // a JSON Web Key in base64 as a whole value is the key that it is
  const inBase64 = (value: unknown) =>
    Buffer.from(
      typeof value === 'string' ? value : JSON.stringify(value)
    ).toString('base64');
  const RSA_PRIVATE = { ...PRIVATE_JWK, d: AKP_SEED };

  test.each([
    ['an RSA key', RSA_PRIVATE],
    ['a symmetric key', { kty: 'oct', k: AKP_SEED }],
    ['a post-quantum key', AKP_PRIVATE],
    ['a key set', { keys: [RSA_PRIVATE] }],
  ])('%s in base64 as the whole value gets a variable', (_, key) => {
    const encoded = inBase64(key);
    expect(placesOf({ signing: encoded })).toEqual(['signing']);
    // wrapped into lines, as a tool writes base64
    expect(placesOf({ signing: encoded.replace(/.{64}/g, '$&\n') })).toEqual([
      'signing',
    ]);
  });

  test('a script in base64 that holds a private key cannot be replaced', () => {
    expect(
      refusedAt({
        source: inBase64(`var jwk = ${JSON.stringify(RSA_PRIVATE)};`),
      })
    ).toBe('source');
  });

  test('base64 of a public key, of other JSON and of a text stays', () => {
    expect(
      placesOf({
        verification: inBase64({ ...AKP_PUBLIC, pub: AKP_SEED }),
        settings: inBase64({ d: AKP_SEED, k: AKP_SEED }),
        description: inBase64({ kty: 'oct', name: 'a key without material' }),
        help: inBase64('the type of a key is "kty", its private part "d"'),
      })
    ).toEqual([]);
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

  test.each([
    [
      'a private member below a member of a key',
      { keys: [{ kty: 'RSA', jwk: { d: 'bWFkZS11cA' } }] },
    ],
    [
      'a key whose type is a list',
      { keys: [{ kty: ['RSA'], d: 'bWFkZS11cA' }] },
    ],
    [
      'a private member beside the keys',
      { keys: [{ kty: 'RSA', n: 'bWFkZS11cA' }], d: 'bWFkZS11cA' },
    ],
    [
      'one private member spelled well and one not',
      { keys: [{ kty: 'RSA', d: 'bWFkZS11cA', D: 'bWFkZS11cA' }] },
    ],
    [
      'a key that is a text beside a key that is an object',
      {
        keys: [PRIVATE_JWK, '{"kty":"oct","k":"short"}', { jwk: PRIVATE_JWK }],
      },
    ],
    [
      'a list of keys with a private member that no key holds',
      [{ d: 'bWFkZS11cA' }],
    ],
    [
      'a wrapped key set of objects with a member below a member',
      {
        inherited: false,
        value: { keys: [{ kty: 'RSA', x: { d: 'bWFkZS11cA' } }] },
      },
    ],
    [
      'a key with its private member and another below a member of it',
      { keys: [{ kty: 'RSA', d: 'bWFkZS11cA', jwk: { d: 'bWFkZS11cA' } }] },
    ],
    [
      'a private member beside the keys of a private key',
      { keys: [{ kty: 'RSA', d: 'bWFkZS11cA' }], d: 'bWFkZS11cA' },
    ],
    [
      'a private key with a key in a text of one of its members',
      { keys: [{ kty: 'RSA', d: 'bWFkZS11cA', note: '{"d":"bWFkZS11cA"}' }] },
    ],
    [
      'a set of keys with a key in a text and no private member',
      { keys: [{ kty: 'RSA', note: '{"d":"bWFkZS11cA"}' }] },
    ],
  ])(
    'a key set object with private material that cannot be told apart cannot be written: %s',
    (_, jwks) => {
      expect(refusedAt({ jwks })).toMatch(/^jwks/);
    }
  );

  test('the private members of a key set of objects get a variable, one by one', () => {
    expect(
      placesOf({
        jwkSet: {
          keys: [PRIVATE_JWK, { kty: 'oct', k: 'x', key_ops: ['sign'] }],
        },
      })
    ).toEqual(['jwkSet.keys.0.d', 'jwkSet.keys.1.k']);
    expect(placesOf({ jwks: [PRIVATE_JWK] })).toEqual(['jwks.0.d']);
    expect(placesOf({ jwkSet: PRIVATE_JWK })).toEqual(['jwkSet.d']);
  });

  test('a key set that AM holds as a text in a wrapper gets a variable for the text', () => {
    expect(
      placesOf({
        jwkSet: {
          inherited: false,
          value: JSON.stringify({ keys: [PRIVATE_JWK] }),
        },
      })
    ).toEqual(['jwkSet.value']);
    expect(
      placesOf({ jwks: { inherited: false, value: 'cut off {' } })
    ).toEqual(['jwks.value']);
    expect(
      placesOf({
        jwkSet: {
          inherited: false,
          value: JSON.stringify({ keys: [{ kty: 'RSA' }] }),
        },
      })
    ).toEqual([]);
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

  test('a very wide object and a very large base64 text are read without running out of the stack', () => {
    const wide = Object.fromEntries(
      Array.from({ length: 200_000 }, (_, at) => [`member${at}`, 'zion'])
    );
    const large = 'A'.repeat(16 * 1024 * 1024);

    expect(placesOf({ wide, password: 'zion-canary' })).toEqual(['password']);
    expect(placesOf({ note: large })).toEqual([]);
    expect(placesOf({ note: `LS0tLS1CRUdJTi${large}` })).toEqual([]);
  });

  test.each([
    'above',
    'escaped',
    'file',
    'header',
    'keys',
    'kty',
    'name',
    'provider',
    'secret',
    'storetype',
    'target',
    'value',
  ])(
    'a changed Object.prototype that holds `%s` changes nothing that is found',
    (name) => {
      const data = () => ({
        password: 'zion-canary',
        storePassword: 'zion-canary',
        d: 'zion',
        list: [{ default: 'zion' }],
        note: '\\${ZION}',
      });
      const expected = findPulledSecrets(data());
      Object.defineProperty(Object.prototype, name, {
        value: 'Authorization',
        configurable: true,
        enumerable: false,
        writable: true,
      });
      try {
        expect(findPulledSecrets(data())).toEqual(expected);
      } finally {
        delete (Object.prototype as unknown as Record<string, unknown>)[name];
      }
    }
  );

  test('a value that holds itself ends the walk', () => {
    const data: Record<string, unknown> = { password: 'zion-canary' };
    data.self = data;

    expect(placesOf(data)).toEqual(['password']);
  });
});

describe('PullRule - by the place of a value', () => {
  test('the names that are secrets in a result of an AI tool are secrets in a file too', () => {
    expect(
      placesOf({
        userpassword: { inherited: false, value: 'zion-canary' },
        smtpPassword: 'zion-canary',
        sharedSecret: 'zion-canary',
        authzToken: 'zion-canary',
        hmacSigningKey: 'zion-canary',
      })
    ).toEqual([
      'authzToken',
      'hmacSigningKey',
      'sharedSecret',
      'smtpPassword',
      'userpassword.value',
    ]);
  });

  test('a header that carries a credential, in a map of headers or beside its name', () => {
    expect(
      placesOf({
        headers: {
          Authorization: 'Bearer zion-canary',
          'x-api-key': 'zion-canary',
          'x-zion-token': '&{esv.zion}',
          'content-type': 'application/json',
        },
        headersMap: { Authorization: 'Bearer zion-canary', accept: 'x' },
        list: [
          { name: 'Authorization', value: 'Basic zion-canary' },
          { key: 'x-api-key', value: 'zion-canary' },
          { header: 'accept', value: 'application/json' },
        ],
      })
    ).toEqual([
      'headers.Authorization',
      'headers.x-api-key',
      'headersMap.Authorization',
      'list.0.value',
      'list.1.value',
    ]);
  });

  test('the key of the encryption of a property and the key of a SAML map name something', () => {
    expect(
      placesOf({
        properties: {
          userName: { encryption: { key: 'openidm-sym-default' } },
        },
        identityProvider: { authnContexts: [{ key: 'zion', value: 'x' }] },
      })
    ).toEqual([]);
    expect(placesOf({ settings: { key: 'zion-canary' } })).toEqual([
      'settings.key',
    ]);
  });

  test('the definition of a property is no secret, and the value that it gives a secret is one', () => {
    expect(
      placesOf({
        properties: {
          password: { type: 'string', title: 'Password' },
          userPassword: { type: 'string', title: 'Password', viewable: false },
          clientSecret: {
            type: 'STRING',
            title: 'Secret',
            defaultValue: 'zion-canary',
          },
          apiKey: { type: 'string', default: 'zion-canary' },
          userName: { type: 'string', default: 'zion' },
        },
      })
    ).toEqual([
      'properties.apiKey.default',
      'properties.clientSecret.defaultValue',
    ]);
  });

  test('the value that a mapping gives a password when the source has none', () => {
    expect(
      placesOf({
        properties: [
          {
            target: '__PASSWORD__',
            source: 'password',
            default: 'zion-canary',
          },
          { target: 'userPassword', default: 'zion-canary' },
          { target: 'unicodePwd', default: 'zion-canary' },
          { target: 'mail', default: 'zion@example.com' },
          { target: 'password', default: '&{esv.zion}' },
        ],
      })
    ).toEqual([
      'properties.0.default',
      'properties.1.default',
      'properties.2.default',
    ]);
  });
});

describe('PullRule - a type in which no reference to an ESV is substituted', () => {
  it.each([
    '&{esv.zion}',
    '&{esv.zion|sample}',
    'Basic &{esv.zion}',
    'sample&{ ESV.zion}',
  ])('takes %s at a name of a secret for a value', (value) => {
    expect(
      findPulledSecrets({ password: value }, { esvNotSubstituted: true })
    ).toEqual({ places: [['password']] });
  });

  it('leaves a reference of an ESV alone at every other type', () => {
    expect(findPulledSecrets({ password: '&{esv.zion}' })).toEqual({
      places: [],
    });
  });

  it('gives the places of the secrets that name an ESV, in lists too', () => {
    const data = {
      a: { password: '&{esv.zion}' },
      b: { secret: ['x', '&{esv.zion}'] },
      c: { password: '&{zion}', secret: '${ZION}' },
      d: { note: '&{esv.zion}', password: null },
    };

    expect(findEsvReferencesAtSecrets(data)).toEqual([
      ['a', 'password'],
      ['b', 'secret', 1],
    ]);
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
        name: 'zionhr',
        path: ['list', 0, 'client_secret'],
      })
    ).toBe('SCRIPTS_ALPHA_ZIONHR_LIST_0_CLIENT_SECRET');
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

    const given = ['job', 'Job', 'a-b', 'a.b', 'a_b'].map((object) =>
      name({ ...parts, name: object }, names)
    );

    expect(new Set(given).size).toBe(given.length);
    expect(given[0]).toBe('SCRIPTS_ALPHA_JOB_PASSWORD');
    expect(given[1]).toMatch(/^SCRIPTS_ALPHA_JOB_PASSWORD_[0-9A-F]{8}$/);
  });

  test.each([
    [
      { name: 'a', path: ['b', 'password'] },
      { name: 'a-b', path: ['password'] },
    ],
    [
      { name: 'job', path: ['password'] },
      { name: 'Job', path: ['password'] },
    ],
    [
      { name: 'a', path: ['b-password'] },
      { name: 'a_b', path: ['password'] },
    ],
  ])(
    'the name depends on its own object alone, never on what else is pulled: %j and %j',
    (first, second) => {
      // a value that a person keeps for a variable must never go to another object
      const parts = { type: 'schedules', realm: 'alpha' };
      const together = createVariableNames();
      const both = [first, second].map((object) =>
        name({ ...parts, ...object }, together)
      );
      const alone = [first, second].map((object) =>
        name({ ...parts, ...object })
      );

      expect(both).toEqual(alone);
      expect(both[0]).not.toBe(both[1]);
    }
  );

  test('the same place of the same object is the same variable, when two files hold the object', () => {
    const names = createVariableNames();
    const parts = {
      type: 'journeys',
      realm: 'alpha',
      name: 'node-1',
      path: ['password'],
    };

    expect(name(parts, names)).toBe(name(parts, names));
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
