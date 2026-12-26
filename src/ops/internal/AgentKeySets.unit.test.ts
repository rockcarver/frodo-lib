/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/AgentKeySets
 *
 * Private and secret key material in agent files (a decision record of the command line applies the core record on secrets to
 * key sets): a pull replaces a key set that holds a private or symmetric key by the placeholder of a variable, and a push fills
 * the variable from the key set as it is. This is the port of the tests of the module that the command line keeps for the
 * applications, with the read of a file replaced by the step that a push runs on the text of a file. Hermetic: made-up key sets
 * and a state with made-up values, no tenant, no file.
 */
import { jest } from '@jest/globals';
import StateImpl, { type State } from '../../shared/State';
import { importSpecifiersOf } from '../../test/exportFileFormat/importsOf';
import { leastCpuMilliseconds } from '../../test/utils/CpuTime';
import { FILL_SECRET } from '../../test/utils/FileSetTestKit';
import { replaceEnvSpecificValues } from '../../utils/ExportImportUtils';
import {
  holdsSecretKeyMaterial,
  keySetFillValues,
  keySetState,
  keySetStructure,
  keySetVariable,
  redactedKeySetNotice,
  redactKeySets,
  redactKeySetsAfterOverrides,
  type KeySetState,
} from './AgentKeySets';

/** A PEM text of a made-up body, built from its parts so that the source holds no block that looks like a key. */
const pem = (label: string, body: string): string =>
  `${['-----BEGIN', label].join(' ')}-----\n${body}\n${['-----END', label].join(' ')}-----`;

const jwks = (...keys: object[]) => JSON.stringify({ keys });
const publicRsa = {
  kty: 'RSA',
  kid: 'k1',
  use: 'sig',
  n: 'modulus',
  e: 'AQAB',
};

describe('holdsSecretKeyMaterial', () => {
  it.each([
    ['an RSA private key (d)', { kty: 'RSA', n: 'x', e: 'AQAB', d: 'priv' }],
    [
      'an RSA private key (p, q, dp, dq, qi)',
      { kty: 'RSA', p: 'a', q: 'b', dp: 'c', dq: 'd', qi: 'e' },
    ],
    ['an RSA multi-prime key (oth)', { kty: 'RSA', oth: [{ r: 'a' }] }],
    [
      'an EC private key (d)',
      { kty: 'EC', crv: 'P-256', x: 'a', y: 'b', d: 'priv' },
    ],
    [
      'an OKP private key (d)',
      { kty: 'OKP', crv: 'Ed25519', x: 'a', d: 'priv' },
    ],
    ['a symmetric key (k)', { kty: 'oct', k: 'secret' }],
  ])('is true for %s', (_what, key) => {
    expect(holdsSecretKeyMaterial(jwks(key))).toBe(true);
  });

  it.each([
    ['an RSA public key', publicRsa],
    ['an EC public key', { kty: 'EC', crv: 'P-256', x: 'a', y: 'b' }],
    ['an OKP public key', { kty: 'OKP', crv: 'Ed25519', x: 'a' }],
    ['a certificate chain', { kty: 'RSA', n: 'x', e: 'AQAB', x5c: ['MIIB'] }],
  ])('is false for %s', (_what, key) => {
    expect(holdsSecretKeyMaterial(jwks(key))).toBe(false);
  });

  it('is true when one key of several is private', () => {
    expect(
      holdsSecretKeyMaterial(jwks(publicRsa, { kty: 'oct', k: 'x' }))
    ).toBe(true);
  });

  it('reads a wrapped value, an object, a single JWK and a string', () => {
    const secret = { kty: 'oct', k: 'x' };
    expect(
      holdsSecretKeyMaterial({ inherited: false, value: jwks(secret) })
    ).toBe(true);
    expect(holdsSecretKeyMaterial({ keys: [secret] })).toBe(true);
    expect(holdsSecretKeyMaterial(JSON.stringify(secret))).toBe(true);
  });

  describe('a key set that is a plain list of keys', () => {
    const secret = { kty: 'RSA', n: 'x', e: 'AQAB', d: 'private-part' };

    it.each([
      ['an array', [secret]],
      ['a string of JSON', JSON.stringify([secret])],
      ['a wrapped array', { inherited: false, value: [secret] }],
      [
        'a wrapped string of JSON',
        { inherited: false, value: JSON.stringify([secret]) },
      ],
      ['an array with a public key first', [publicRsa, secret]],
      ['a symmetric key', [{ kty: 'oct', k: 'x' }]],
    ])('is true for %s with a private key in it', (_what, value) => {
      expect(holdsSecretKeyMaterial(value)).toBe(true);
    });

    it('is false for a list of public keys and for an empty list', () => {
      expect(holdsSecretKeyMaterial([publicRsa])).toBe(false);
      expect(holdsSecretKeyMaterial(JSON.stringify([publicRsa]))).toBe(false);
      expect(holdsSecretKeyMaterial([])).toBe(false);
    });

    it('is replaced by the placeholder, like the key set of the standard', () => {
      const config = { jwkSet: [publicRsa, secret] };

      const redacted = redactKeySets(config, 'zion');

      expect(redacted).toEqual([
        { field: 'jwkSet', variable: 'ZION_JWKSET', reason: 'secret' },
      ]);
      expect(config.jwkSet).toBe('${ZION_JWKSET}');
    });
  });

  describe('a key set that is a text inside a text', () => {
    const secret = { kty: 'RSA', n: 'x', e: 'AQAB', d: 'private-part' };
    const once = JSON.stringify({ keys: [secret] });

    it.each([
      ['the text of the text of a key set', JSON.stringify(once)],
      ['the text of a text of a text', JSON.stringify(JSON.stringify(once))],
      [
        'a wrapped text of a text',
        { inherited: false, value: JSON.stringify(once) },
      ],
      ['a list of texts, one for each key', [JSON.stringify(secret)]],
      ['a list of texts of texts', [JSON.stringify(JSON.stringify(secret))]],
      ['keys that are a text', { keys: JSON.stringify([secret]) }],
      [
        'keys that are a text of a text',
        { keys: JSON.stringify(JSON.stringify([secret])) },
      ],
      ['one key that is a text', JSON.stringify(JSON.stringify(secret))],
    ])('is true for %s', (_what, value) => {
      expect(holdsSecretKeyMaterial(value)).toBe(true);
    });

    it('is false for a text of a text of public keys, and for a text that does not parse, which is left as it is', () => {
      expect(
        holdsSecretKeyMaterial(
          JSON.stringify(JSON.stringify({ keys: [publicRsa] }))
        )
      ).toBe(false);
      expect(holdsSecretKeyMaterial(JSON.stringify('not json at all'))).toBe(
        false
      );
      expect(holdsSecretKeyMaterial('"{ not json }"')).toBe(false);
      expect(holdsSecretKeyMaterial(['not json'])).toBe(false);
      // four levels are not read: a text that is still a text after three levels holds nothing that can be told apart
      expect(
        holdsSecretKeyMaterial(
          JSON.stringify(JSON.stringify(JSON.stringify(JSON.stringify(secret))))
        )
      ).toBe(false);
    });

    it('is replaced by the placeholder', () => {
      const config = { jwkSet: JSON.stringify(once) };

      const redacted = redactKeySets(config, 'zion');

      expect(redacted).toEqual([
        { field: 'jwkSet', variable: 'ZION_JWKSET', reason: 'secret' },
      ]);
      expect(config.jwkSet).toBe('${ZION_JWKSET}');
    });

    it('is replaced when it does not parse, because it could hold a private key: see keySetState', () => {
      const config = { jwkSet: 'a text that is no key set' };

      expect(redactKeySets(config, 'zion')).toEqual([
        { field: 'jwkSet', variable: 'ZION_JWKSET', reason: 'unreadable' },
      ]);
      expect(config.jwkSet).toBe('${ZION_JWKSET}');
    });
  });

  it('is false for what is not a key set that could be read: nothing, and what keySetState says is unset, unreadable or public', () => {
    for (const value of [
      undefined,
      null,
      '',
      'not json',
      '"text"',
      '5',
      {},
      { inherited: false },
      '${ZION_ISSUER_JWKSET}',
    ]) {
      expect(holdsSecretKeyMaterial(value)).toBe(false);
    }
  });
});

describe('keySetState: what a jwkSet is', () => {
  const secret = { kty: 'RSA', n: 'x', e: 'AQAB', d: 'private-part' };

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['an empty text', ''],
    [
      'an unset wrapper that has a value of null',
      { inherited: false, value: null },
    ],
    ['a whole placeholder', '${ZION_ISSUER_JWKSET}'],
    // the letters of a variable name are not only upper case: it is not a key set of which the text could not be read
    ['a whole placeholder in lower case', '${my_keys}'],
    ['a whole placeholder in mixed case with digits', '${My_Keys_2}'],
    [
      'a wrapped whole placeholder',
      { inherited: false, value: '${ZION_JWKSET}' },
    ],
  ])('is unset for %s', (_what, value) => {
    expect(keySetState(value)).toBe('unset');
    // the structure alone says the same: the safety net adds nothing for a form that the parser shows
    expect(keySetStructure(value)).toBe('unset');
  });

  it.each([
    ['a set as an object', { keys: [publicRsa] }],
    ['a set as a text', jwks(publicRsa)],
    ['a plain list', [publicRsa]],
    ['one key', publicRsa],
    ['a text of a text', JSON.stringify(jwks(publicRsa))],
    ['three levels of text', JSON.stringify(JSON.stringify(jwks(publicRsa)))],
    ['a wrapper that has no value', { inherited: false }],
    ['an empty object', {}],
    [
      'a key with a certificate chain',
      { kty: 'RSA', n: 'x', e: 'AQAB', x5c: ['MIIB'] },
    ],
    ['a text with blanks around it', `  ${jwks(publicRsa)}\n`],
  ])('is public for %s', (_what, value) => {
    expect(keySetState(value)).toBe('public');
    // the structure alone says the same: the safety net adds nothing for a form that the parser shows
    expect(keySetStructure(value)).toBe('public');
  });

  it.each([
    ['a set as an object', { keys: [secret] }],
    ['a text of a text', JSON.stringify(jwks(secret))],
    ['three levels of text', JSON.stringify(JSON.stringify(jwks(secret)))],
    ['a symmetric key', jwks({ kty: 'oct', k: 'x' })],
    // the member is not at the place of a key: a key inside a key, and a set under another name
    ['a key set inside a key', { keys: [{ keys: [secret] }] }],
    ['a set under jwks', { jwks: { keys: [secret] } }],
    [
      'one public key and one private among texts',
      [JSON.stringify(publicRsa), JSON.stringify(secret)],
    ],
  ])('is secret for %s', (_what, value) => {
    expect(keySetState(value)).toBe('secret');
    // the structure alone says the same: the safety net adds nothing for a form that the parser shows
    expect(keySetStructure(value)).toBe('secret');
  });

  // each of the eight names of a private or a symmetric member is enough on its own: a key that holds the one member and no other
  // (the row of the five members of a private RSA key does not tell which of them is looked for)
  describe.each(['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'])(
    'the member %s alone',
    (name) => {
      const key = { kty: 'RSA', n: 'x', e: 'AQAB', [name]: 'CANARY' };

      it.each([
        ['a set as an object', { keys: [key] }],
        ['a set as a text', jwks(key)],
        ['a text of a text', JSON.stringify(jwks(key))],
        ['one key', key],
        ['a plain list', [key]],
      ])('makes the key set secret: %s', (_what, value) => {
        expect(keySetStructure(value)).toBe('secret');
        expect(keySetState(value)).toBe('secret');
      });

      it('makes the key set secret when it is the text of a member that is not a key: the structure does not read it, the net does', () => {
        const note = { keys: [publicRsa], note: JSON.stringify({ [name]: 1 }) };
        expect(keySetStructure(note)).toBe('public');
        expect(keySetState(note)).toBe('secret');
        expect(keySetState(JSON.stringify(note))).toBe('secret');
      });

      it('does not make a key set secret when it is only a part of a name or of a value', () => {
        const other = {
          keys: [{ ...publicRsa, kid: `x${name}`, use: `${name}x` }],
          note: `a ${name}: b and "${name}x": c`,
        };
        expect(keySetState(other)).toBe('public');
      });
    }
  );

  describe('is unreadable for a text that is not a key set that strict JSON gives', () => {
    const complete = jwks(secret);
    it.each([
      ['a text that is cut off', complete.slice(0, complete.length - 12)],
      ['a trailing comma', complete.replace(/}]}$/, '},]}')],
      ['single quotes', complete.replace(/"/g, "'")],
      ['a leading byte order mark', `\uFEFF${complete}`],
      ['a PEM private key', pem('PRIVATE KEY', 'MIIEvQIBADANBg')],
      ['a PEM RSA private key', pem('RSA PRIVATE KEY', 'MIIEowIBAAKCAQEA')],
      ['base64', Buffer.from(complete).toString('base64')],
      [
        'four levels of text',
        JSON.stringify(JSON.stringify(JSON.stringify(complete))),
      ],
      [
        'five levels of text',
        JSON.stringify(
          JSON.stringify(JSON.stringify(JSON.stringify(complete)))
        ),
      ],
      ['a text that is no key set', 'not json'],
      ['a text of a word', '"text"'],
      ['a number as a text', '5'],
      ['a boolean as a text', 'true'],
      ['a number', 5],
      ['a boolean', false],
      [
        'a wrapped text that is cut off',
        { inherited: false, value: complete.slice(0, 20) },
      ],
      ['keys that are a text that is cut off', { keys: complete.slice(0, 20) }],
      [
        'an item of a list that is a text that is cut off',
        [complete.slice(0, 20)],
      ],
      ['a text with a placeholder inside it', `x\${ZION_JWKSET}y`],
    ])('%s', (_what, value) => {
      expect(keySetState(value)).toBe('unreadable');
      // the structure alone says the same: the safety net adds nothing for a form that the parser shows
      expect(keySetStructure(value)).toBe('unreadable');
    });
  });

  it('is secret before it is unreadable: a key that has a private member and a part that cannot be read', () => {
    expect(keySetState({ keys: [secret, '{ cut'] })).toBe('secret');
    // the secret is a text in a list, so that the list has to be read to the end, in either order
    expect(keySetState([JSON.stringify(secret), '{ cut'])).toBe('secret');
    expect(keySetState(['{ cut', JSON.stringify(secret)])).toBe('secret');
  });

  it('is no more than public for a certificate chain and other texts inside a key, which are not read as JSON', () => {
    expect(
      keySetState({
        keys: [{ kty: 'RSA', n: 'x', e: 'AQAB', x5c: ['not json', 'MIIB'] }],
      })
    ).toBe('public');
  });
});

describe('keySetStructure and the safety net of keySetState', () => {
  const secret = { kty: 'RSA', n: 'x', e: 'AQAB', d: 'private-part' };
  const flat = (...parts: unknown[]) => parts.map((p) => JSON.stringify(p));

  describe('a private member that the structure does not see: the text of the value does', () => {
    // each form writes a private member that `JSON.parse` shows no more, or that sits in a text that is not read as a key set
    const forms: [string, unknown][] = [
      [
        'a member name that is written twice, the last `keys` is empty',
        `{"keys":[${JSON.stringify(secret)}],"keys":[]}`,
      ],
      [
        'a member name that is written twice, the last `keys` is null',
        `{"keys":[${JSON.stringify(secret)}],"keys":null}`,
      ],
      [
        'a set under `jwks` written twice',
        `{"jwks":{"keys":[${JSON.stringify(secret)}]},"jwks":{}}`,
      ],
      [
        'a set as the text of the member `jwks`',
        JSON.stringify({ jwks: JSON.stringify({ keys: [secret] }) }),
      ],
      [
        'a key as the text of the member `ext` of a key',
        JSON.stringify({
          keys: [{ ...publicRsa, ext: JSON.stringify({ d: 'private-part' }) }],
        }),
      ],
      [
        'a key as the text of a member `note` of the set',
        JSON.stringify({ keys: [publicRsa], note: JSON.stringify(secret) }),
      ],
      [
        'a key as an item of the list `x5c`',
        JSON.stringify({
          keys: [{ ...publicRsa, x5c: [JSON.stringify(secret)] }],
        }),
      ],
      [
        'an object that has a member `value` and the members of a key',
        { ...secret, value: '' },
      ],
      ['the same with `value` null', { ...secret, value: null }],
      ['the same with `value` a placeholder', { ...secret, value: '${KEYS}' }],
      ['a set that has `value` null', { keys: [secret], value: null }],
    ];

    it.each(forms)('is secret for %s', (_what, value) => {
      expect(keySetState(value)).toBe('secret');
      expect(holdsSecretKeyMaterial(value)).toBe(true);
    });

    it.each(forms.slice(0, 7))(
      'is public to the structure alone, which is why the text is looked at: %s',
      (_what, value) => {
        expect(keySetStructure(value)).toBe('public');
      }
    );

    it('is found in the spellings of the name that the parser reads as the same name: \\u0064, upper case, spaces before the colon, and a text in a text', () => {
      for (const text of [
        '{"keys":[{"kty":"RSA","\\u0064":"x"}],"keys":[]}',
        '{"keys":[{"kty":"RSA","D":"x"}],"keys":[]}',
        '{"keys":[{"kty":"RSA","d" : "x"}],"keys":[]}',
        '{"keys":[{"kty":"RSA","\\\\u0064":"x"}],"keys":[]}',
        JSON.stringify('{"keys":[{"kty":"RSA","d":"x"}],"keys":[]}'),
        JSON.stringify({ jwks: '{"keys":[{"kty":"RSA","oth":[]}]}' }),
      ]) {
        expect(keySetState(text)).toBe('secret');
      }
    });

    it('is found when a PEM block is in the value', () => {
      expect(
        keySetState(
          JSON.stringify({
            keys: [{ kty: 'RSA', ext: pem('PRIVATE KEY', 'MIIEvQ') }],
          })
        )
      ).toBe('secret');
    });

    it('is not found in a key set of public keys, with the names of the members that a public key has', () => {
      for (const value of [
        {
          keys: [
            {
              kty: 'RSA',
              kid: 'dp',
              use: 'sig',
              alg: 'RS256',
              n: 'x',
              e: 'AQAB',
              'x5t#S256': 'q',
              x5c: ['MIIB'],
            },
          ],
        },
        { keys: [{ kty: 'EC', crv: 'P-256', x: 'a', y: 'b', kid: 'd' }] },
        { keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'a', kid: 'k' }] },
        '{"keys":[{"kty":"RSA","kid":"p","n":"d","e":"q"}]}',
      ]) {
        expect(keySetState(value)).toBe('public');
      }
    });
  });

  describe('the safety net reads the escapes of the whitespace that JSON allows between a name and its colon', () => {
    const inner = (white: string) => `{"d"${white}:"private-part"}`;
    const forms: [string, unknown][] = [
      [
        'a newline, as the text of the member `jwks`',
        JSON.stringify({ keys: [publicRsa], jwks: inner('\n') }),
      ],
      [
        'a tab, as the text of the member `note`',
        JSON.stringify({ keys: [publicRsa], note: inner('\t') }),
      ],
      [
        'a carriage return and a newline, in the member `ext` of a key',
        JSON.stringify({ keys: [{ ...publicRsa, ext: inner('\r\n') }] }),
      ],
      [
        'a newline, as an item of `x5c`',
        JSON.stringify({ keys: [{ ...publicRsa, x5c: [inner('\n')] }] }),
      ],
      [
        'a newline, in a wrapper that is itself a text',
        JSON.stringify({ inherited: false, value: inner('\n') }),
      ],
      [
        'a newline, in an object that has `inherited`, `value` and a third member',
        { inherited: false, value: inner('\n'), other: 1 },
      ],
      [
        'single quotes and a newline',
        JSON.stringify({ keys: [publicRsa], note: "{'d'\n:'private-part'}" }),
      ],
      [
        'a newline, in a text of a text',
        JSON.stringify({
          keys: [publicRsa],
          note: JSON.stringify(inner('\n')),
        }),
      ],
      [
        'a newline, in a text of a text of a text',
        JSON.stringify({
          keys: [publicRsa],
          note: JSON.stringify(JSON.stringify(inner('\n'))),
        }),
      ],
      [
        'the escape of the newline written as \\u000a',
        JSON.stringify({ keys: [publicRsa], note: '{"d"\\u000a:"x"}' }),
      ],
    ];

    it.each(forms)(
      'finds a private member with %s before the colon',
      (_what, value) => {
        expect(keySetState(value)).toBe('secret');
      }
    );
  });

  describe('the safety net finds the names that the other spellings and the other levels of text hide', () => {
    const note = (text: string) =>
      JSON.stringify({ keys: [publicRsa], note: text });
    const priv = JSON.stringify(secret);

    it("finds a name in single quotes: `{'d':'x'}` in a member that is not read", () => {
      expect(keySetState(note("{'d':'private-part'}"))).toBe('secret');
      expect(keySetState(note("{ 'p' : 1 }"))).toBe('secret');
    });

    it.each([
      ['a text of a text', note(JSON.stringify(priv))],
      [
        'a text of a text of a text',
        note(JSON.stringify(JSON.stringify(priv))),
      ],
      [
        'four levels of text',
        note(JSON.stringify(JSON.stringify(JSON.stringify(priv)))),
      ],
    ])(
      'finds a key in %s that is the value of a member that is not read',
      (_what, value) => {
        expect(keySetState(value)).toBe('secret');
      }
    );

    it('finds the header of a PEM private key in any case', () => {
      expect(keySetState(note(pem('private key', 'MIIE').toLowerCase()))).toBe(
        'secret'
      );
      expect(keySetState(note(pem('PRIVATE KEY', 'MIIE')))).toBe('secret');
    });

    it('finds a private member in the part of a wrapper that holds the member that is not `value`, when the structure takes the value for unset', () => {
      const cases: unknown[] = [
        { inherited: { d: 'private-part' }, value: '' },
        { inherited: '{"d":"private-part"}', value: null },
        {
          inherited: false,
          value: { inherited: { d: 'private-part' }, value: '' },
        },
      ];
      for (const value of cases) {
        expect(keySetStructure(value)).toBe('unset');
        expect(keySetState(value)).toBe('secret');
      }
    });
  });

  describe('a PEM block of a public thing is no private key; a quoted name and a colon in prose is taken for a member, by design', () => {
    const x5c = (text: string) => ({ keys: [{ ...publicRsa, x5c: [text] }] });

    it.each([
      ['a certificate', pem('CERTIFICATE', 'MIIB')],
      ['a public key', pem('PUBLIC KEY', 'MIIB')],
      ['a certificate request', pem('CERTIFICATE REQUEST', 'MIIB')],
    ])('leaves a key set that holds %s in `x5c` as it is', (_what, text) => {
      expect(keySetState(x5c(text))).toBe('public');
      expect(keySetState(JSON.stringify(x5c(text)))).toBe('public');
    });

    it.each([
      'PRIVATE KEY',
      'RSA PRIVATE KEY',
      'EC PRIVATE KEY',
      'ENCRYPTED PRIVATE KEY',
      'OPENSSH PRIVATE KEY',
      'PGP PRIVATE KEY BLOCK',
    ])('finds the PEM block of a %s', (label) => {
      expect(keySetState(x5c(pem(label, 'MIIE')))).toBe('secret');
    });

    // the header of a private key as the text of a member that is not a key, with the escapes of JSON in it: the structure does not read
    // the member, the net decodes the escapes before it looks for the header (the header is written from parts, as everywhere here)
    describe('the header of a PEM private key written with the escapes of JSON in a `note`', () => {
      const dashes = '-----';
      const inNote = (note: string): string =>
        `{"keys":[${JSON.stringify(publicRsa)}],"note":"${note}"}`;

      it.each([
        [
          'a letter of BEGIN',
          [dashes, 'BEG\\u0049N PRIVATE KEY', dashes, '\\nCANARY'],
        ],
        [
          'a letter of PRIVATE',
          [dashes, 'BEGIN PRIV\\u0041TE KEY', dashes, '\\nCANARY'],
        ],
        [
          'the five dashes',
          ['\\u002d'.repeat(5), 'BEGIN PRIVATE KEY', dashes, '\\nCANARY'],
        ],
        [
          'the blank between BEGIN and PRIVATE',
          [dashes, 'BEGIN\\u0020PRIVATE KEY', dashes, '\\nCANARY'],
        ],
        [
          'a line break between BEGIN and PRIVATE',
          [dashes, 'BEGIN\\nPRIVATE KEY', dashes, '\\nCANARY'],
        ],
        [
          'a lower-case label of RSA, with a letter escaped',
          [dashes, 'begin rsa priv\\u0061te key', dashes, '\\nCANARY'],
        ],
      ])('is found: %s', (_what, parts) => {
        const text = inNote(parts.join(''));
        expect(keySetStructure(text)).toBe('public');
        expect(keySetState(text)).toBe('secret');
        // the same as an object: the escapes are the ones that `JSON.stringify` writes
        expect(keySetStructure(JSON.parse(text))).toBe('public');
        expect(keySetState(JSON.parse(text))).toBe('secret');
      });

      it('leaves the header of a public key alone, with a letter escaped as well', () => {
        const text = inNote(
          [dashes, 'BEGIN P\\u0055BLIC KEY', dashes, '\\nMIIB'].join('')
        );
        expect(keySetState(text)).toBe('public');
        expect(keySetState(JSON.parse(text))).toBe('public');
      });
    });

    it.each([
      [
        'a quoted name and a colon in a `kid`',
        { keys: [{ ...publicRsa, kid: "see 'd': here" }] },
      ],
      [
        'an escaped quoted name and a colon in a `kid`',
        { keys: [{ ...publicRsa, kid: 'the member "d": is private' }] },
      ],
      ['the name p', { keys: [{ ...publicRsa, kid: 'the "p": value' }] }],
    ])(
      'takes %s for a private member and replaces the set: it fails closed, and the notice names a reason that is not quite right',
      (_what, value) => {
        // the structure alone sees a public set; the text is what decides, on purpose
        expect(keySetStructure(value)).toBe('public');
        expect(keySetState(value)).toBe('secret');
      }
    );
  });

  describe('a run of backslashes, quotes and the like costs the length of the run, not its square', () => {
    // a value that the structure takes for public, with the shape in a member that is not read: the safety net reads all of it
    const timed = (shape: string, state: KeySetState = 'public') => {
      let result!: KeySetState;
      const ms = leastCpuMilliseconds(() => {
        result = keySetState({ keys: [], note: shape });
      }, 2000);
      return { result, ms, expected: state };
    };
    const SHAPES: [string, (n: number) => string][] = [
      ['backslashes', (n) => '\\'.repeat(n)],
      ['quotes', (n) => '"'.repeat(n)],
      ['backslashes and quotes', (n) => '\\"'.repeat(n)],
      [
        'backslashes and a u that no four hex digits follow',
        (n) => `${'\\'.repeat(n)}uzzzz`,
      ],
      ['escapes of u', (n) => '\\u0064'.repeat(Math.floor(n / 6))],
      ['escapes of the newline', (n) => '\\n'.repeat(Math.floor(n / 2))],
      ['blanks after a quoted name', (n) => `"d"${' '.repeat(n)}`],
      ['quoted names', (n) => '"d" '.repeat(Math.floor(n / 4))],
      ['quotes and blanks', (n) => '" '.repeat(Math.floor(n / 2))],
      ['colons', (n) => ':'.repeat(n)],
      ['blanks', (n) => ' '.repeat(n)],
      [
        'the start of a PEM header',
        (n) => '-----BEGIN'.repeat(Math.floor(n / 10)),
      ],
      ['a PEM header and a long label', (n) => `-----BEGIN ${'A'.repeat(n)}`],
      [
        'PEM headers and short labels',
        (n) => '-----BEGIN A '.repeat(Math.floor(n / 13)),
      ],
    ];

    /** The largest run of a shape that, written as the value of a member, stays under the 4 MiB that the net reads. */
    const biggest = (shape: (n: number) => string): number => {
      let n = 4_000_000;
      while (JSON.stringify({ keys: [], note: shape(n) }).length > 4_190_000) {
        n = Math.floor(n * 0.7);
      }
      return n;
    };

    it.each(SHAPES)(
      'is quick for %s at 10,000, 80,000 and as many as 4 MiB allows (a run of backslashes is twice as long once written), and the value stays public',
      (_what, shape) => {
        for (const n of [10_000, 80_000, biggest(shape)]) {
          const { result, ms, expected } = timed(shape(n));
          expect(result).toBe(expected);
          expect(ms).toBeLessThan(2000);
        }
      }
    );

    it('reads a run of backslashes in growing sizes, as an object and as a text, and stops at the first that is slow (the next is hours when the cost is the square)', () => {
      const sizes: [number, 'object' | 'text'][] = [
        [10_000, 'object'], // 20,000 backslashes once written
        [80_000, 'object'], // 160,000 once written: eleven seconds when the cost is the square
        [200_000, 'text'], // 400 KB once written: under the 1 MiB that a text may have
        [1_000_000, 'object'], // 2 MB once written
      ];
      for (const [count, form] of sizes) {
        const object = { keys: [], note: '\\'.repeat(count) };
        const value = form === 'text' ? JSON.stringify(object) : object;
        let state!: KeySetState;
        const ms = leastCpuMilliseconds(() => {
          state = keySetState(value);
        }, 2000);
        expect(state).toBe('public');
        expect(ms).toBeLessThan(2000);
      }
    });
  });

  describe('what is read in a member that is not a key set, or that has a member of its own named value', () => {
    it('is not read as a wrapper when it has other members than `inherited` and `value`: the members of a key are looked at', () => {
      expect(keySetStructure({ ...secret, value: '' })).toBe('secret');
      expect(keySetStructure({ keys: [secret], value: null })).toBe('secret');
      expect(keySetStructure({ inherited: false, value: '', note: 'x' })).toBe(
        'public'
      );
    });

    it('is read as a wrapper when it has `inherited` and `value` only, also wrapped more than once', () => {
      const wrapped = {
        inherited: false,
        value: { inherited: false, value: jwks(secret) },
      };
      expect(keySetStructure(wrapped)).toBe('secret');
      expect(keySetStructure({ value: '' })).toBe('unset');
      expect(
        keySetStructure({
          inherited: false,
          value: { inherited: true, value: null },
        })
      ).toBe('unset');
    });

    it('finds a private key among public ones under a member that is not `keys`, in either order', () => {
      expect(keySetStructure({ jwks: { keys: [publicRsa, secret] } })).toBe(
        'secret'
      );
      expect(keySetStructure({ jwks: { keys: [secret, publicRsa] } })).toBe(
        'secret'
      );
      expect(keySetStructure({ jwks: [publicRsa, secret] })).toBe('secret');
      expect(keySetStructure({ jwks: [secret, publicRsa] })).toBe('secret');
      expect(keySetStructure([publicRsa, secret, publicRsa])).toBe('secret');
    });

    it('does not read a text in a member named `keys` that is not where a key set stands', () => {
      expect(keySetStructure({ jwks: { keys: 'garbage' } })).toBe('public');
      expect(keySetStructure({ keys: [{ kty: 'RSA', keys: 'garbage' }] })).toBe(
        'unreadable'
      );
    });

    it('is not unset for `${}`, which is no placeholder: a name has at least one character', () => {
      expect(keySetStructure('${}')).toBe('unreadable');
      expect(keySetState('${}')).toBe('unreadable');
    });

    it('reads a value of exactly 4 MiB written as a text, and not one character more', () => {
      const base = JSON.stringify({ keys: [{ kty: 'RSA', ext: '' }] }).length;
      const made = (length: number) => ({
        keys: [{ kty: 'RSA', ext: 'x'.repeat(length - base) }],
      });
      expect(JSON.stringify(made(4_194_304)).length).toBe(4_194_304);
      expect(keySetState(made(4_194_304))).toBe('public');
      expect(keySetState(made(4_194_305))).toBe('unreadable');
    });

    it('is not unset for a text that holds a placeholder but is not one: only a whole placeholder is', () => {
      expect(keySetStructure(`${jwks(secret)}\${A}`)).toBe('unreadable');
      expect(keySetStructure('garbage${A}')).toBe('unreadable');
      expect(keySetStructure('${A}garbage')).toBe('unreadable');
      expect(keySetStructure('${A}')).toBe('unset');
      expect(keySetState(`${jwks(secret)}\${A}`)).not.toBe('unset');
    });

    it('says unreadable for a list that has a text that cannot be read, wherever it stands in the list', () => {
      const cut = '{ cut';
      expect(keySetStructure([cut, JSON.stringify(publicRsa)])).toBe(
        'unreadable'
      );
      expect(keySetStructure([JSON.stringify(publicRsa), cut])).toBe(
        'unreadable'
      );
      expect(keySetStructure([publicRsa, cut, publicRsa])).toBe('unreadable');
    });

    it('reads a null as nothing: a list or a set that holds one is public', () => {
      expect(keySetStructure([null])).toBe('public');
      expect(keySetStructure({ keys: [null] })).toBe('public');
      expect(keySetStructure({ keys: null })).toBe('public');
      expect(keySetStructure([null, secret])).toBe('secret');
    });
  });

  describe('the bounds: what is deeper, longer or larger than a key set is unreadable, and nothing throws', () => {
    const nested = (levels: number) => '['.repeat(levels) + ']'.repeat(levels);
    const nestedObject = (levels: number): unknown => {
      let node: unknown = [];
      for (let level = 1; level < levels; level += 1) node = [node];
      return node;
    };
    const nestedKeys = (levels: number) =>
      '{"keys":['.repeat(levels) + ']}'.repeat(levels);

    it('reads a structure that is 17 levels deep as an object, and 16 as a text (the text is a level), and not one level more', () => {
      expect(keySetState(nestedObject(17))).toBe('public');
      expect(keySetState(nestedObject(18))).toBe('unreadable');
      expect(keySetState(nested(16))).toBe('public');
      expect(keySetState(nested(17))).toBe('unreadable');
      expect(keySetStructure(nestedObject(17))).toBe('public');
      expect(keySetStructure(nestedObject(18))).toBe('unreadable');
      expect(keySetStructure(nested(16))).toBe('public');
      expect(keySetStructure(nested(17))).toBe('unreadable');
    });

    it('reads 5000 levels of lists, of objects and of text in less than a second and says unreadable, never an error', () => {
      const answers: [string, string][] = [];
      const ms = leastCpuMilliseconds(() => {
        answers.length = 0;
        for (const value of [
          nested(5000),
          nestedKeys(5000),
          nestedObject(5000),
          JSON.parse(nestedKeys(1000)) as unknown,
          '{"jwks":'.repeat(5000) + '{}' + '}'.repeat(5000),
        ])
          answers.push([keySetState(value), keySetStructure(value)]);
      }, 1000);
      expect(answers).toEqual(Array(5).fill(['unreadable', 'unreadable']));
      expect(ms).toBeLessThan(1000);
    });

    it('counts the parts that it looks at: 99,999 in a list and the list are the limit, one more is unreadable', () => {
      expect(keySetState(Array.from({ length: 99_999 }, () => null))).toBe(
        'public'
      );
      expect(keySetState(Array.from({ length: 100_000 }, () => null))).toBe(
        'unreadable'
      );
    });

    it('does not read a text of more than 1 MiB as JSON, and reads one that is that long', () => {
      const inside = 1_048_576 - 2;
      expect(keySetState(`[${' '.repeat(inside)}]`)).toBe('public');
      expect(keySetState(`[${' '.repeat(inside + 1)}]`)).toBe('unreadable');
    });

    it('says unreadable for a text of more than 4 MiB in a member that is not read', () => {
      expect(
        keySetState({ keys: [{ kty: 'RSA', ext: 'x'.repeat(4_194_304 + 1) }] })
      ).toBe('unreadable');
    });

    it('says unreadable for a value that cannot be walked or written as a text, and does not throw', () => {
      const circular: Record<string, unknown> = { kty: 'RSA' };
      circular.self = circular;
      expect(keySetState(circular)).toBe('unreadable');
      expect(keySetState({ kty: 'RSA', n: BigInt(5) })).toBe('unreadable');
      const hostile = {
        get kty(): string {
          throw new Error('no');
        },
      };
      expect(keySetState(hostile)).toBe('unreadable');
      // the structure answers for itself too, and does not leave the answer to the net
      expect(keySetStructure(hostile)).toBe('unreadable');
    });

    it('is quick for a value that is wide: 20,000 keys in a set', () => {
      let state!: KeySetState;
      const ms = leastCpuMilliseconds(() => {
        state = keySetState({
          keys: Array.from({ length: 20_000 }, (_, i) => ({
            kty: 'RSA',
            kid: `k${i}`,
            n: 'x',
            e: 'AQAB',
          })),
        });
      }, 1000);
      expect(state).toBe('unreadable'); // 20,000 keys of five parts are more parts than the limit
      expect(ms).toBeLessThan(1000);
      void flat;
    });
  });
});

describe('keySetVariable', () => {
  it('is the id in upper case, a dash as an underscore, and _JWKSET', () => {
    expect(keySetVariable('zion-issuer')).toBe('ZION_ISSUER_JWKSET');
    expect(keySetVariable('Neo')).toBe('NEO_JWKSET');
  });

  it('turns every character that a variable name cannot have into an underscore', () => {
    expect(keySetVariable('zion.issuer:1/a b')).toBe(
      'ZION_ISSUER_1_A_B_JWKSET'
    );
  });
});

describe('redactKeySets', () => {
  const secretSet = jwks({ kty: 'RSA', n: 'x', e: 'AQAB', d: 'private-part' });

  it('replaces a key set with private key material by the placeholder of its variable', () => {
    const config = {
      _id: 'zion-issuer',
      issuer: 'https://zion.example.com',
      jwkSet: secretSet,
    };

    const redacted = redactKeySets(config, 'zion-issuer');

    expect(redacted).toEqual([
      { field: 'jwkSet', variable: 'ZION_ISSUER_JWKSET', reason: 'secret' },
    ]);
    expect(config).toEqual({
      _id: 'zion-issuer',
      issuer: 'https://zion.example.com',
      jwkSet: '${ZION_ISSUER_JWKSET}',
    });
  });

  it('replaces the whole value when one key among public ones is private', () => {
    const config = {
      jwkSet: jwks(publicRsa, { kty: 'oct', k: 'secret-part' }),
    };

    redactKeySets(config, 'zion-issuer');

    expect(config.jwkSet).toBe('${ZION_ISSUER_JWKSET}');
    expect(JSON.stringify(config)).not.toContain('modulus');
  });

  it('finds the key set of an OAuth2 client in its signing and encryption group', () => {
    const config = {
      signEncOAuth2ClientConfig: { jwkSet: secretSet, other: 1 },
    };

    const redacted = redactKeySets(config, 'zion-client');

    expect(redacted).toEqual([
      {
        field: 'signEncOAuth2ClientConfig.jwkSet',
        variable: 'ZION_CLIENT_JWKSET',
        reason: 'secret',
      },
    ]);
    expect(config.signEncOAuth2ClientConfig).toEqual({
      jwkSet: '${ZION_CLIENT_JWKSET}',
      other: 1,
    });
  });

  it('gives a second key set of one object a variable of its own', () => {
    const config = {
      jwkSet: secretSet,
      signEncOAuth2ClientConfig: { jwkSet: secretSet },
    };

    const redacted = redactKeySets(config, 'zion');

    expect(redacted.map(({ variable }) => variable)).toEqual([
      'ZION_JWKSET',
      'ZION_JWKSET_2',
    ]);
  });

  it('uses the variable that a type with its own naming asks for, and numbers a second key set from it', () => {
    const config = {
      jwkSet: secretSet,
      signEncOAuth2ClientConfig: { jwkSet: secretSet },
    };

    const redacted = redactKeySets(config, 'zion', 'APP_ZION_PORTAL_JWKSET');

    expect(redacted.map(({ variable }) => variable)).toEqual([
      'APP_ZION_PORTAL_JWKSET',
      'APP_ZION_PORTAL_JWKSET_2',
    ]);
    expect(config.jwkSet).toBe('${APP_ZION_PORTAL_JWKSET}');
    expect(config.signEncOAuth2ClientConfig.jwkSet).toBe(
      '${APP_ZION_PORTAL_JWKSET_2}'
    );
  });

  it('leaves a key set with public keys, an unset one and a placeholder alone', () => {
    for (const jwkSet of [
      jwks(publicRsa),
      undefined,
      null,
      '${MY_OWN_VARIABLE}',
    ]) {
      const config = { jwkSet };
      expect(redactKeySets(config, 'zion-issuer')).toEqual([]);
      expect(config.jwkSet).toBe(jwkSet);
    }
    expect(redactKeySets({}, 'zion-issuer')).toEqual([]);
    expect(redactKeySets({ signEncOAuth2ClientConfig: null }, 'zion')).toEqual(
      []
    );
  });
});

describe('the sentence for a key set that was not written', () => {
  it('names the property and the variable, and no part of the key, no id and no option of a command line', () => {
    const sentence = redactedKeySetNotice({
      field: 'jwkSet',
      variable: 'ZION_ISSUER_JWKSET',
    });

    expect(sentence).toBe(
      'jwkSet holds private or secret key material, so it is not written: the file has ${ZION_ISSUER_JWKSET} in its place, and a push fills it from the variable of that name'
    );
  });

  it('says for a key set that could not be read that it is not a key set that could be read as JSON, and that it could hold a key', () => {
    const sentence = redactedKeySetNotice({
      field: 'signEncOAuth2ClientConfig.jwkSet',
      variable: 'ZION_CLIENT_JWKSET',
      reason: 'unreadable',
    });

    expect(sentence).toBe(
      'signEncOAuth2ClientConfig.jwkSet is not a key set that could be read as JSON, and could hold private or secret key material, so it is not written: the file has ${ZION_CLIENT_JWKSET} in its place, and a push fills it from the variable of that name'
    );
  });

  it('is what the step after the overrides says for each key set that it replaced, and nothing for an object that has none', () => {
    const secretSet = jwks({ kty: 'oct', k: 'private-part' });
    const data = { jwkSet: secretSet, other: 1 };
    const step = redactKeySetsAfterOverrides();

    expect(step({ id: 'zion-issuer', data })).toEqual([
      redactedKeySetNotice({
        field: 'jwkSet',
        variable: 'ZION_ISSUER_JWKSET',
      }),
    ]);
    expect(data.jwkSet).toBe('${ZION_ISSUER_JWKSET}');
    expect(step({ id: 'zion', data: { other: 1 } })).toEqual([]);
  });

  describe('two objects of one realm that name one variable', () => {
    const shared = (id: string) => ({
      id,
      data: { jwkSet: jwks({ kty: 'oct', k: 'private-part' }) },
      realm: 'alpha',
      group: 'TrustedJwtIssuer',
    });

    it('get a notice for the second, which says the variable is shared: `zion-issuer`, `zion_issuer` and `zion.issuer` all give one name', () => {
      const step = redactKeySetsAfterOverrides();

      const first = step(shared('zion-issuer'));
      const second = step(shared('zion_issuer'));
      const third = step(shared('zion.issuer'));

      expect(first).toHaveLength(1);
      for (const notices of [second, third]) {
        expect(notices).toHaveLength(2);
        expect(notices[1]).toBe(
          'the variable ZION_ISSUER_JWKSET is also the variable of another object of this realm: a push fills both from it, so they would get the same key set, and one of them has to be given another id'
        );
      }
    });

    it('are not told twice for the same object, and the same id in two realms or in two groups is told only when it is one realm', () => {
      const step = redactKeySetsAfterOverrides();

      expect(step(shared('zion'))).toHaveLength(1);
      // the same object again (a second key set of it is its own variable, and the first one is not shared)
      expect(step(shared('zion'))).toHaveLength(1);
      // another realm: its own variable
      expect(step({ ...shared('zion'), realm: 'bravo' })).toHaveLength(1);
      // another group of the same realm: one variable, so it is told
      expect(step({ ...shared('zion'), group: 'WebAgent' })).toHaveLength(2);
    });

    it('is a step of its own for each pull: nothing is remembered from another', () => {
      expect(redactKeySetsAfterOverrides()(shared('zion'))).toHaveLength(1);
      expect(redactKeySetsAfterOverrides()(shared('zion'))).toHaveLength(1);
    });
  });
});

describe('keySetFillValues: the values for the names that stand for a whole key set', () => {
  const FILE =
    '{ "_id": "zion-issuer", "jwkSet": "${ZION_ISSUER_JWKSET}", "other": "${OTHER}" }';
  const stateWith = (env: Record<string, string>): State => {
    const state = StateImpl({ host: 'https://openam-matrix.example.com/am' });
    state.setEnvs(env);
    return state;
  };

  it('gives the key set as the text of a JSON string: the quotes and the backslashes are escaped', () => {
    const keySet = jwks({
      kty: 'RSA',
      n: 'x',
      e: 'AQAB',
      d: 'private-"part"\\n',
    });
    const state = stateWith({ ZION_ISSUER_JWKSET: keySet, OTHER: 'plain' });

    const values = keySetFillValues({ text: FILE, state });

    expect({ ...values }).toEqual({
      ZION_ISSUER_JWKSET: JSON.stringify(keySet).slice(1, -1),
    });
    // put into the string of the file, it is the key set again
    expect(JSON.parse(`"${values.ZION_ISSUER_JWKSET}"`)).toBe(keySet);
  });

  it('gives a key set that somebody already escaped by hand as it is, so that it is not escaped a second time', () => {
    const state = stateWith({ ZION_ISSUER_JWKSET: '{\\"keys\\":[]}' });

    expect({ ...keySetFillValues({ text: FILE, state }) }).toEqual({
      ZION_ISSUER_JWKSET: '{\\"keys\\":[]}',
    });
  });

  it.each([
    ['text that is no JSON', 'not a key set'],
    ['a key set with a member added after it', '{"keys":[]}", "x": "y'],
    ['an escaped text that is no object', 'a\\"b'],
    ['an escaped key set with a line break of its own', '{\\"keys\\":[]}\n'],
  ])(
    'gives nothing for %s, which is put into the string like any other value',
    (_what, value) => {
      const state = stateWith({ ZION_ISSUER_JWKSET: value });

      expect({ ...keySetFillValues({ text: FILE, state }) }).toEqual({});
    }
  );

  it('gives nothing for a name that has no value, so that the fill fails and names the variable', () => {
    const state = stateWith({ OTHER: 'plain' });

    expect({ ...keySetFillValues({ text: FILE, state }) }).toEqual({});
  });

  it('takes the value from the environment of the process only when the state says so', () => {
    process.env.ZION_ISSUER_JWKSET = jwks(publicRsa);
    try {
      const state = stateWith({ OTHER: 'plain' });
      expect({ ...keySetFillValues({ text: FILE, state }) }).toEqual({});

      state.setUseProcessEnvironmentForPlaceholders(true);
      expect(Object.keys(keySetFillValues({ text: FILE, state }))).toEqual([
        'ZION_ISSUER_JWKSET',
      ]);
    } finally {
      delete process.env.ZION_ISSUER_JWKSET;
    }
  });

  it('is asked about a placeholder that stands for the whole key set only: a placeholder inside a longer text, an unset key set and no key set give nothing, and the state is not asked', () => {
    const state = stateWith({ ZION_ISSUER_JWKSET: jwks(publicRsa) });
    const asked = jest.spyOn(state, 'getEnv');

    for (const text of [
      '{ "jwkSet": "keys-${ZION_ISSUER_JWKSET}" }',
      '{ "jwkSet": null, "other": "${ZION_ISSUER_JWKSET}" }',
      '{ "other": "${ZION_ISSUER_JWKSET}" }',
    ]) {
      expect({ ...keySetFillValues({ text, state }) }).toEqual({});
    }
    expect(asked).not.toHaveBeenCalled();
  });

  it('finds the key set of the signing and encryption group too', () => {
    const state = stateWith({ ZION_CLIENT_JWKSET: jwks(publicRsa) });
    const text =
      '{ "signEncOAuth2ClientConfig": { "jwkSet": "${ZION_CLIENT_JWKSET}" } }';

    expect(Object.keys(keySetFillValues({ text, state }))).toEqual([
      'ZION_CLIENT_JWKSET',
    ]);
  });

  it('does not show a value of the state in anything it gives for another name', () => {
    const state = stateWith({
      ZION_ISSUER_JWKSET: jwks(publicRsa),
      OTHER: FILL_SECRET,
    });

    expect(
      JSON.stringify(keySetFillValues({ text: FILE, state }))
    ).not.toContain(FILL_SECRET);
  });
});

describe('the value of a name, as the fill of a file takes it', () => {
  // the fill of a key set takes its value by the rule of the fill of the import (`replaceEnvSpecificValues`): the same value for the
  // same state, so a push never fills a key set from a variable that the other fill does not see, and the other way round. Not a
  // case: a name such as `constructor`, for which `state.getEnv` answers the inherited function in both fills; a function is no key set
  const KEY_SET = JSON.stringify({ keys: [{ kty: 'oct', k: 'x' }] });
  const cases: [string, string, Record<string, string>, boolean][] = [
    ['a value of the state', 'KEYS', { KEYS: KEY_SET }, false],
    ['no value anywhere', 'KEYS', {}, false],
    [
      'a name that the process environment holds, the switch off',
      'ZZ_AGT_ENV',
      {},
      false,
    ],
    [
      'a name that the process environment holds, the switch on',
      'ZZ_AGT_ENV',
      {},
      true,
    ],
    [
      'a name that the state and the process both hold',
      'ZZ_AGT_ENV',
      { ZZ_AGT_ENV: KEY_SET },
      true,
    ],
  ];

  beforeEach(() => {
    process.env.ZZ_AGT_ENV = KEY_SET;
  });
  afterEach(() => {
    delete process.env.ZZ_AGT_ENV;
  });

  it.each(cases)('is the same for %s', (_what, name, env, useProcess) => {
    const state = StateImpl({ host: 'https://openam-matrix.example.com/am' });
    state.setEnvs(env);
    state.setUseProcessEnvironmentForPlaceholders(useProcess);
    const text = `{ "jwkSet": "\${${name}}" }`;

    let filled: string | undefined;
    try {
      filled = replaceEnvSpecificValues({ content: `\${${name}}`, state });
    } catch {
      filled = undefined;
    }
    const values = keySetFillValues({ text, state });

    expect(name in values).toBe(filled !== undefined);
    if (filled !== undefined) {
      expect(values[name]).toBe(JSON.stringify(filled).slice(1, -1));
    }
  });
});

describe('the module stays pure', () => {
  it('imports nothing but the state, the credential variables, the rules for secrets and the types of the engine: no file system, no output', () => {
    expect(importSpecifiersOf('src/ops/internal/AgentKeySets.ts')).toEqual([
      '../../shared/State',
      '../../utils/CredentialVariables',
      '../../utils/secrets/KeySets',
      '../../utils/secrets/SecretPlaces',
      './FileSetEngine',
      '../../utils/secrets/KeySets',
    ]);
  });
});
