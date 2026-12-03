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
import { FILL_SECRET } from '../../test/utils/FileSetTestKit';
import { replaceEnvSpecificValues } from '../../utils/ExportImportUtils';
import {
  holdsSecretKeyMaterial,
  keySetFillValues,
  keySetState,
  keySetVariable,
  redactedKeySetNotice,
  redactKeySets,
  redactKeySetsAfterOverrides,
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
    [
      'a wrapped whole placeholder',
      { inherited: false, value: '${ZION_JWKSET}' },
    ],
  ])('is unset for %s', (_what, value) => {
    expect(keySetState(value)).toBe('unset');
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
  });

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

  it('gives nothing for a value that is not a JSON object: one that somebody already escaped by hand is filled as it is', () => {
    const state = stateWith({ ZION_ISSUER_JWKSET: '{\\"keys\\":[]}' });

    expect({ ...keySetFillValues({ text: FILE, state }) }).toEqual({});
  });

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
  it('imports nothing but the state and the types of the engine: no file system, no output', () => {
    expect(importSpecifiersOf('src/ops/internal/AgentKeySets.ts')).toEqual([
      '../../shared/State',
      './FileSetEngine',
    ]);
  });
});
