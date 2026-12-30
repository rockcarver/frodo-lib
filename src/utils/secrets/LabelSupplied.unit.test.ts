/**
 * Run tests
 *
 *        npm run test:only -- src/utils/secrets/LabelSupplied
 *
 * Which values a secret label supplies (`src/utils/secrets/LabelSupplied.ts`): the members of the nodes of a journey and the
 * password of basic authentication of a SAML2 provider that a pull writes no variable for where the realm maps the label. Every
 * value here is made up.
 */
import {
  labelledValuesOfNode,
  labelledValuesOfProvider,
  SECRET_LABEL_IDENTIFIER,
} from './LabelSupplied';

const node = (type: string, members: Record<string, unknown>) => ({
  _id: '0b0b0b0b-0000-4000-8000-000000000001',
  _type: { _id: type, name: type },
  ...members,
});

describe('the values of a node that a secret label replaces', () => {
  it.each([
    [
      'product-CaptchaNode',
      'secretKey',
      'secretLabelIdentifier',
      'am.authentication.nodes.captcha.zion.secret',
    ],
    [
      'OneTimePasswordSmtpSenderNode',
      'password',
      'secretLabelIdentifier',
      'am.authentication.nodes.otp.mail.zion.password',
    ],
    [
      'OneTimePasswordSmsSenderNode',
      'password',
      'secretLabelIdentifier',
      'am.authentication.nodes.otp.sms.zion.password',
    ],
    [
      'SetPersistentCookieNode',
      'hmacSigningKey',
      'hmacSigningKeySecretLabelIdentifier',
      'am.authentication.nodes.persistentcookie.zion.signing',
    ],
    [
      'PersistentCookieDecisionNode',
      'hmacSigningKey',
      'hmacSigningKeySecretLabelIdentifier',
      'am.authentication.nodes.persistentcookie.zion.signing',
    ],
  ])('are those of a %s', (type, value, identifier, label) => {
    expect(
      labelledValuesOfNode(
        node(type, { [value]: 'sample-value', [identifier]: 'zion' })
      )
    ).toEqual([{ path: [value], label }]);
  });

  it.each([
    ['a node without an identifier', { secretKey: 'sample-value' }],
    [
      'an identifier that is null',
      { secretKey: 'sample-value', secretLabelIdentifier: null },
    ],
    [
      'an identifier that the platform does not take',
      { secretKey: 'sample-value', secretLabelIdentifier: 'zion.' },
    ],
    [
      'an identifier that is a reference',
      { secretKey: 'sample-value', secretLabelIdentifier: '&{esv.zion}' },
    ],
    [
      'no value, as the platform answers a password',
      { secretKey: null, secretLabelIdentifier: 'zion' },
    ],
    ['an empty value', { secretKey: '', secretLabelIdentifier: 'zion' }],
    [
      'a value that is a reference, which a pull keeps',
      { secretKey: '&{esv.zion.key}', secretLabelIdentifier: 'zion' },
    ],
  ])('are none for %s', (_, members) => {
    expect(labelledValuesOfNode(node('product-CaptchaNode', members))).toEqual(
      []
    );
  });

  it.each([
    'product-ReCaptchaNode',
    'ldapDecisionNode',
    'constructor',
    '__proto__',
  ])('are none for a node of the type %s', (type) => {
    expect(
      labelledValuesOfNode(
        node(type, {
          secretKey: 'sample-value',
          password: 'sample-value',
          secretLabelIdentifier: 'zion',
        })
      )
    ).toEqual([]);
  });

  it('are none for what is no node', () => {
    for (const value of [undefined, null, 'zion', [], {}]) {
      expect(labelledValuesOfNode(value)).toEqual([]);
    }
  });
});

describe('the passwords of a SAML2 provider that a secret label replaces', () => {
  const label =
    'am.applications.federation.entity.providers.saml2.zion.basicauth';
  const hosted = (password: unknown, identifier: unknown = 'zion') => ({
    assertionContent: {
      basicAuthentication: { enabled: true, userName: 'zion', password },
      signingAndEncryption: {
        secretIdAndAlgorithms: { secretIdIdentifier: identifier },
      },
    },
  });
  const remote = (password: unknown, identifier: unknown = 'zion') => ({
    assertionContent: {
      basicAuthentication: { enabled: true, userName: 'zion', password },
      secrets: { secretIdIdentifier: identifier },
    },
  });
  const passwordOf = (role: string) => [
    role,
    'assertionContent',
    'basicAuthentication',
    'password',
  ];

  it('are those of each role of a remote provider', () => {
    expect(
      labelledValuesOfProvider({
        entityId: 'urn:zion',
        identityProvider: remote('sample-value'),
        serviceProvider: remote('sample-value'),
      })
    ).toEqual([
      { path: passwordOf('identityProvider'), label },
      { path: passwordOf('serviceProvider'), label },
    ]);
  });

  it('are none of a hosted provider, for which AM documents no label in place of the password', () => {
    expect(
      labelledValuesOfProvider({
        entityId: 'urn:zion',
        identityProvider: hosted('sample-value'),
        serviceProvider: hosted('&{esv.zion.password}'),
      })
    ).toEqual([]);
  });

  it('are those that are a reference to an ESV, which a provider does not substitute', () => {
    expect(
      labelledValuesOfProvider({
        identityProvider: remote('&{esv.zion.password}'),
      })
    ).toEqual([{ path: passwordOf('identityProvider'), label }]);
  });

  it.each([
    ['no identifier', remote('sample-value', null)],
    ['an empty identifier', remote('sample-value', '')],
    ['an identifier that the platform does not take', remote('x', '.zion')],
    ['no password, as the platform answers it', remote(undefined)],
    ['a password that is null', remote(null)],
    ['an empty password', remote('')],
    ['a variable in an escaped file', remote('${ZION}')],
  ])('are none with %s', (_, role) => {
    expect(labelledValuesOfProvider({ identityProvider: role }, true)).toEqual(
      []
    );
  });

  it('are none for what is no configuration', () => {
    for (const value of [undefined, null, 'zion', { entityId: 'urn:zion' }]) {
      expect(labelledValuesOfProvider(value)).toEqual([]);
    }
  });
});

describe('a Secret Label Identifier', () => {
  it('is letters, digits and periods, with no period at either end', () => {
    for (const taken of ['zion', 'Zion.2', 'a']) {
      expect(SECRET_LABEL_IDENTIFIER.test(taken)).toBe(true);
    }
    for (const refused of ['', '.zion', 'zion.', 'zion-hr', '${ZION}']) {
      expect(SECRET_LABEL_IDENTIFIER.test(refused)).toBe(false);
    }
  });
});
