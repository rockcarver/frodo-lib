/**
 * Run tests
 *
 *        npm run test:only MaskResults.unit
 *
 * The secrets of what an MCP tool answers with are shown as `<frodo:masked>`: which members are hidden, which stay, and that
 * nothing that cannot be read is shown. Made-up values only.
 */
import { MASKED_VALUE, maskToolResult } from './MaskResults';

const M = MASKED_VALUE;

/** The result without its secrets. */
const masked = (value: unknown) => maskToolResult(value).data;

const PEM = [
  '-----BEGIN PRIVATE KEY-----',
  'MADEUPMADEUPMADEUPMADEUPMADEUPMADEUP',
  '-----END PRIVATE KEY-----',
].join('\n');

const PRIVATE_JWK = {
  kty: 'RSA',
  n: 'public-modulus',
  e: 'AQAB',
  d: 'made-up-private-exponent-made-up-private',
  p: 'made-up-prime-made-up-prime-made-up-prime',
};

describe('the mask', () => {
  test('1: is <frodo:masked>', () => {
    expect(M).toBe('<frodo:masked>');
  });

  test('2: stands for the value of a member whose name holds a secret, at any depth', () => {
    const value = {
      _id: 'zz-connector',
      configurationProperties: { host: 'ldap.example', password: 'made-up-1' },
      list: [{ clientSecret: 'made-up-2' }, { client_secret: 'made-up-3' }],
      nested: { auth: { apiKey: 'made-up-4' } },
    };
    expect(masked(value)).toEqual({
      _id: 'zz-connector',
      configurationProperties: { host: 'ldap.example', password: M },
      list: [{ clientSecret: M }, { client_secret: M }],
      nested: { auth: { apiKey: M } },
    });
    expect(maskToolResult(value).masked).toBe(4);
  });

  test('3: never changes the value that it was given', () => {
    const value = { a: { password: 'made-up' } };
    masked(value);
    expect(value).toEqual({ a: { password: 'made-up' } });
  });

  test('4: hands back the same value when there is nothing to hide', () => {
    const value = { a: [{ name: 'x' }], b: 'text', c: 1, d: null };
    expect(masked(value)).toBe(value);
    expect(maskToolResult(value).masked).toBe(0);
  });

  test('5: keeps what holds nothing and what is only filled in later', () => {
    const value = {
      a: { password: null },
      b: { password: '' },
      c: { password: '&{esv.name}' },
      d: { password: '${NAME}' },
      e: { token: false },
      f: { password: '<redacted>' },
      g: { password: M },
      h: { rsFilter: { clientSecret: '&{rs.client.secret|password}' } },
    };
    expect(masked(value)).toBe(value);
  });

  test('6: stands for a reference whose default is a value in the clear', () => {
    expect(masked({ password: '&{name|made-up}' })).toEqual({ password: M });
  });

  test('7: stands for a number at a secret name, not for a boolean', () => {
    expect(masked({ password: 1234, token: true })).toEqual({
      password: M,
      token: true,
    });
  });

  test('8: leaves an encrypted value of the tenant as it is', () => {
    const crypto = {
      $crypto: { type: 'x-simple-encryption', value: { data: 'abc' } },
    };
    const value = { password: crypto, other: { clientSecret: crypto } };
    expect(masked(value)).toBe(value);
  });

  test('9: stands for every text below a member that is called like a secret', () => {
    expect(
      masked({ credentials: { user: 'u', list: ['a', 'b'], n: null } })
    ).toEqual({ credentials: { user: M, list: [M, M], n: null } });
  });

  test('10: keeps the definition of a property of a schema that is called like a secret', () => {
    const value = {
      objects: [
        {
          schema: {
            properties: {
              password: {
                type: 'string',
                title: 'Password',
                encryption: { key: 'openidm-sym-default' },
              },
            },
          },
        },
      ],
      objectTypes: {
        account: {
          properties: {
            __PASSWORD__: { type: 'string', nativeName: '__PASSWORD__' },
          },
        },
      },
    };
    expect(masked(value)).toBe(value);
  });

  test('11: stands for a member of properties that holds a value', () => {
    expect(masked({ properties: { password: 'made-up' } })).toEqual({
      properties: { password: M },
    });
    expect(
      masked({ properties: { password: { type: 'basic', value: 'made-up' } } })
    ).toEqual({ properties: { password: { type: M, value: M } } });
  });

  test('12: keeps a connector mapping and hides a default that a definition gives a secret', () => {
    const mapping = {
      properties: {
        password: { type: 'simple', ldapAttribute: 'userPassword' },
      },
      other: { properties: { __PASSWORD__: { displayName: 'Password' } } },
    };
    expect(masked(mapping)).toBe(mapping);
    expect(
      masked({
        properties: { apiKey: { type: 'string', defaultValue: 'made-up' } },
      })
    ).toEqual({ properties: { apiKey: { type: 'string', defaultValue: M } } });
  });

  test('13: masks a PingOne platform connection client secret by the "secret" ending, and leaves its other fields visible', () => {
    const value = {
      tenant: 'https://am.example.com/am',
      pingOneEnvironmentId: 'made-up-environment-id',
      pingOneRegion: 'NA',
      pingOneClientId: 'made-up-client-id',
      pingOneClientSecret: 'made-up-client-secret',
    };
    expect(masked(value)).toEqual({
      ...value,
      pingOneClientSecret: M,
    });
    expect(maskToolResult(value).masked).toBe(1);
  });
});

describe('the places that a name says wrong', () => {
  test('1: the key of an attribute map names an attribute', () => {
    const value = {
      attributeMap: [{ key: 'mail', value: 'email' }],
      nameIdValueMap: [{ key: 'uid', value: 'id' }],
    };
    expect(masked(value)).toBe(value);
  });

  test('2: the key of an entry of a SAML entity provider names an entry', () => {
    const value = {
      identityProvider: {
        authnContext: { authContextItems: [{ key: 'password', level: 0 }] },
      },
      serviceProvider: { x: [{ key: 'service' }] },
    };
    expect(masked(value)).toBe(value);
  });

  test('3: the words of a translation, a journey of a tree mapping and headerPassword are labels', () => {
    const value = {
      login: { overrides: { Password: 'Mot de passe' } },
      treeMapping: { resetPassword: 'zz-journey' },
      headerPassword: 'X-Password',
    };
    expect(masked(value)).toBe(value);
  });

  test('4: the key of a remote connector server is a secret', () => {
    expect(
      masked({ remoteConnectorServers: [{ name: 'a', key: 'made-up' }] })
    ).toEqual({ remoteConnectorServers: [{ name: 'a', key: M }] });
  });

  test('5: the shared secret of the authentication settings is one by its place', () => {
    expect(masked({ security: { sharedSecret: 'made-up' } })).toEqual({
      security: { sharedSecret: M },
    });
  });

  test('6: the headers of an exporter hold its credentials', () => {
    expect(
      masked({
        endpoint: 'https://logs.example',
        headers: { 'x-vendor': 'made-up' },
      })
    ).toEqual({
      endpoint: 'https://logs.example',
      headers: { 'x-vendor': M },
    });
    const value = { headers: { accept: 'application/json' } };
    expect(masked(value)).toBe(value);
  });
});

describe('keys', () => {
  test('1: a key set with private key material is hidden whole, a public one stays', () => {
    expect(masked({ jwkSet: { value: { keys: [PRIVATE_JWK] } } })).toEqual({
      jwkSet: M,
    });
    expect(masked({ jwks: JSON.stringify({ keys: [PRIVATE_JWK] }) })).toEqual({
      jwks: M,
    });
    const value = { jwkSet: { keys: [{ kty: 'RSA', n: 'x', e: 'AQAB' }] } };
    expect(masked(value)).toBe(value);
  });

  test('2: the private members of a JWK under any other name are hidden', () => {
    expect(masked({ jwk: PRIVATE_JWK })).toEqual({
      jwk: { kty: 'RSA', n: 'public-modulus', e: 'AQAB', d: M, p: M },
    });
  });

  test('2a: so is the private part of a post-quantum key (kty AKP), its public part stays', () => {
    const jwk = { kty: 'AKP', alg: 'ML-DSA-65', pub: 'public', priv: 'MADEUP' };
    expect(masked({ jwk })).toEqual({ jwk: { ...jwk, priv: M } });
    expect(masked({ jwks: { keys: [jwk] } })).toEqual({ jwks: M });
  });

  test('2b: a post-quantum private key inside a longer text hides the text, a public one stays', () => {
    const key = { kty: 'AKP', alg: 'ML-DSA-65', pub: 'public' };
    const priv = 'madeUpPrivateSeed'.repeat(3).slice(0, 43);
    expect(
      masked({ note: `key: ${JSON.stringify({ ...key, priv })}` })
    ).toEqual({ note: M });
    const value = { note: `key: ${JSON.stringify(key)}` };
    expect(masked(value)).toBe(value);
  });

  test('3: a PEM private key is hidden in a member of any name, and in a longer text', () => {
    expect(masked({ certificate: PEM })).toEqual({ certificate: M });
    expect(masked({ source: `var k = "${PEM}";` })).toEqual({ source: M });
  });

  test('4: a PEM private key in a list of lines or in base64 is hidden whole', () => {
    expect(masked({ script: PEM.split('\n') })).toEqual({ script: M });
    expect(
      masked({ script: Buffer.from(`x = 1\n${PEM}`).toString('base64') })
    ).toEqual({ script: M });
  });

  test('4a: a JSON Web Key in base64 is hidden whole, a public one stays', () => {
    const made = 'madeUpPrivateSeed'.repeat(3).slice(0, 43);
    const inBase64 = (key: object) =>
      Buffer.from(JSON.stringify(key)).toString('base64');
    expect(masked({ value: inBase64({ kty: 'oct', k: made }) })).toEqual({
      value: M,
    });
    const value = { value: inBase64({ kty: 'RSA', n: made, e: 'AQAB' }) };
    expect(masked(value)).toBe(value);
  });

  test('4b: blanks and line ends around a key in base64 do not keep it from being hidden', () => {
    const jwk = Buffer.from(
      JSON.stringify({ kty: 'oct', k: 'madeUpPrivateSeed'.repeat(3) })
    ).toString('base64');
    const pem = Buffer.from(PEM).toString('base64');
    for (const encoded of [jwk, pem]) {
      for (const value of [`${encoded}\n`, ` ${encoded}`, `\t${encoded}\r\n`]) {
        expect(masked({ value })).toEqual({ value: M });
      }
    }
  });

  test('5: a text that only names the begin line holds no key', () => {
    const value = {
      source: "s.replace('-----BEGIN PRIVATE KEY-----', '')",
      certificate:
        '-----BEGIN CERTIFICATE-----\nMADEUPMADEUPMADEUP\n-----END CERTIFICATE-----',
    };
    expect(masked(value)).toBe(value);
  });

  test('6: a private JWK written into a text that is not JSON is hidden whole', () => {
    expect(
      masked({ source: `var jwk = ${JSON.stringify(PRIVATE_JWK)};` })
    ).toEqual({ source: M });
  });
});

describe('a JSON text', () => {
  test('1: is masked member by member, as the content of a file of a file set is', () => {
    const content = `${JSON.stringify({ auth: { password: 'made-up', user: 'u' } }, null, 2)}\n`;
    expect(masked({ files: [{ path: 'a.json', content }] })).toEqual({
      files: [
        {
          path: 'a.json',
          content: `${JSON.stringify({ auth: { password: M, user: 'u' } }, null, 2)}\n`,
        },
      ],
    });
  });

  test('2: stays as it is written when nothing is hidden', () => {
    const value = { content: '{ "a":1,   "b": "x" }' };
    expect(masked(value)).toBe(value);
  });
});

describe('what cannot be read is not shown', () => {
  test('1: a member that throws when it is read', () => {
    const value = {
      get password(): string {
        throw new Error('no');
      },
    };
    expect(masked(value)).toBe(M);
  });

  test('2: a revoked proxy', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expect(masked({ a: proxy })).toBe(M);
  });

  test('3: a value that holds itself', () => {
    const value: Record<string, unknown> = { password: 'made-up' };
    value.self = value;
    const result = masked(value) as Record<string, unknown>;
    expect(result.password).toBe(M);
    expect(result.self).toBe(M);
  });

  test('4: a value that is nested deeper than any configuration', () => {
    let value: unknown = { password: 'made-up' };
    for (let level = 0; level < 100_000; level += 1) value = { a: value };
    let text = '';
    expect(() => {
      text = JSON.stringify(masked(value));
    }).not.toThrow();
    expect(text).not.toContain('made-up');
  });

  test('5: an object that writes itself with toJSON is masked as it is written', () => {
    const value = { a: { toJSON: () => ({ password: 'made-up' }) } };
    expect(JSON.stringify(masked(value))).toBe(
      JSON.stringify({ a: { password: M } })
    );
  });

  test('6: a member called __proto__ stays a member', () => {
    const value = JSON.parse('{"__proto__": {"password": "made-up"}}');
    expect(JSON.stringify(masked(value))).toBe(
      `{"__proto__":{"password":"${M}"}}`
    );
  });
});

describe('the names that only a result hides', () => {
  test.each([
    'webhookSecret',
    'smtpPassword',
    'basicAuthPassword',
    'privateKeyPassword',
    'hmacSecret',
    'hmacSigningKey',
    'apiSecret',
    'sharedSecret',
    'userpassword',
    'authzToken',
    'idToken',
    'sessionToken',
    'subscriptionKey',
    'connectionString',
    'amsterPrivateKey',
    'api_key_secret',
    'activeValue',
  ])('1: %s', (name) => {
    expect(masked({ [name]: 'made-up' })).toEqual({ [name]: M });
  });

  test('2: a claims request called id_token is no token, and a wrapped value is one', () => {
    const claims = { id_token: { acr: { essential: true, values: ['loa1'] } } };
    expect(masked(claims)).toBe(claims);
    expect(
      masked({ userpassword: { inherited: false, value: 'made-up' } })
    ).toEqual({ userpassword: { inherited: false, value: M } });
    const unset = { userpassword: { inherited: false, value: null } };
    expect(masked(unset)).toBe(unset);
  });

  test('3: names that only hold such a word stay', () => {
    const value = {
      resetPasswordUrl: 'x',
      passwordPolicy: 'strict',
      signingKey: 'esv.signing.key',
      signingKeyAlias: 'alias',
      idTokenLifetime: 3600,
    };
    expect(masked(value)).toBe(value);
  });
});

describe('a secret that is told by its shape or its pair', () => {
  // put together here, so that no source holds an address with a password
  const url = (scheme: string, userInfo: string) =>
    [`${scheme}//${userInfo}`, '@h.example/x'].join('');

  test.each([
    url('https:', 'u:made-up'),
    url('https:', 'made-up'),
    url('', 'u:made-up'),
    url('jdbc:postgresql:', 'u:made-up'),
  ])('1: a URL with user information is hidden whole (%#)', (value) => {
    expect(masked({ target: value })).toEqual({ target: M });
  });

  test('2: an address of mail, a query with an at sign and a reference stay', () => {
    const value = {
      from: ['a', 'b.example'].join('@'),
      link: ['https://h.example/x?mail=a', 'b.example'].join('@'),
      target: url('https:', '${USER}:${PASSWORD}'),
      mail: `mailto:${['a', 'b.example'].join('@')}`,
    };
    expect(masked(value)).toBe(value);
  });

  test('3: the value of a name and value pair of a header', () => {
    expect(
      masked({
        list: [
          { name: 'x-api-key', value: 'made-up' },
          { key: 'Authorization', value: 'Bearer made-up' },
          { name: 'accept', value: 'application/json' },
        ],
      })
    ).toEqual({
      list: [
        { name: 'x-api-key', value: M },
        { key: 'Authorization', value: M },
        { name: 'accept', value: 'application/json' },
      ],
    });
  });

  test('4: a header of a map of headers', () => {
    expect(
      masked({ headers: { Authorization: 'Bearer made-up', accept: 'x' } })
    ).toEqual({ headers: { Authorization: M, accept: 'x' } });
  });
});

describe('a result that is a secret as a whole', () => {
  const whole = (value: unknown) =>
    maskToolResult(value, { secret: true }).data;

  test('1: a text, a map of values and a list show the mask', () => {
    expect(whole('made-up')).toBe(M);
    expect(whole({ 'esv-a': 'made-up', 'esv-b': 'made-up' })).toEqual({
      'esv-a': M,
      'esv-b': M,
    });
    expect(whole(['made-up', 7])).toEqual([M, M]);
  });

  test('2: what holds nothing, a reference and an encrypted value stay', () => {
    const value = {
      a: null,
      b: true,
      c: '&{esv.x}',
      d: { $crypto: { type: 'x', value: { data: 'abc' } } },
    };
    expect(whole(value)).toBe(value);
  });
});
