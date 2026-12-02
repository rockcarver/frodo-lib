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
import {
  holdsSecretKeyMaterial,
  keySetFillValues,
  keySetVariable,
  redactedKeySetNotice,
  redactKeySets,
  redactKeySetsAfterOverrides,
} from './AgentKeySets';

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

  it('is false for what is not a key set', () => {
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
      { field: 'jwkSet', variable: 'ZION_ISSUER_JWKSET' },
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

  it('is what the step after the overrides says for each key set that it replaced, and nothing for an object that has none', () => {
    const secretSet = jwks({ kty: 'oct', k: 'private-part' });
    const data = { jwkSet: secretSet, other: 1 };

    expect(redactKeySetsAfterOverrides({ id: 'zion-issuer', data })).toEqual([
      redactedKeySetNotice({
        field: 'jwkSet',
        variable: 'ZION_ISSUER_JWKSET',
      }),
    ]);
    expect(data.jwkSet).toBe('${ZION_ISSUER_JWKSET}');
    expect(
      redactKeySetsAfterOverrides({ id: 'zion', data: { other: 1 } })
    ).toEqual([]);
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

describe('the module stays pure', () => {
  it('imports nothing but the state and the types of the engine: no file system, no output', () => {
    expect(importSpecifiersOf('src/ops/internal/AgentKeySets.ts')).toEqual([
      '../../shared/State',
      './FileSetEngine',
    ]);
  });
});
