/**
 * Run tests
 *
 *        npm run test:only -- src/utils/secrets/NodeAndServiceSecrets
 *
 * The secrets of journey nodes and of services, by the names that the platform gives them: a read of the schemas and of made-up
 * values set on nodes of a development tenant (2026-12-26) showed which members a schema marks as a password, which of the
 * others come back in the clear, and which only sound like a secret. Both the rule of a pull and the mask of an MCP result
 * take each secret and leave each other name alone. Every value here is made up.
 */
import { MASKED_VALUE, maskToolResult } from './MaskResults';
import { findPulledSecrets } from './PullRule';

const CANARY = 'zion-canary-value';

/** The members that a node returns in the clear. */
const CLEAR_IN_A_NODE = [
  'apiKey',
  'basicAuthnPassword',
  'clientSecret',
  'iProov_API_Secret',
  'iproov_oauth_password',
  'privateKey',
  'provePassword',
  'secretKey',
  'signingkey',
];

/** The members that the schema of a node marks as a password. */
const MARKED_IN_A_NODE = [
  'SocureApiKey',
  'adminPassword',
  'apiPassword',
  'apiSecret',
  'apiToken',
  'appRegistrationClientSecret',
  'authToken',
  'hmacSigningKey',
  'onfidoToken',
  'password',
  'serviceCert',
  'userBindPassword',
  'userPassword',
  'websdkKey',
];

/** The members that the schema of a service or of an agent marks as a password. */
const MARKED_IN_A_SERVICE = [
  'authenticatorOATHDeviceSettingsEncryptionKeystorePassword',
  'authenticatorOATHDeviceSettingsEncryptionKeystorePrivateKeyPassword',
  'authenticatorPushDeviceSettingsEncryptionKeystorePassword',
  'authenticatorPushDeviceSettingsEncryptionKeystorePrivateKeyPassword',
  'authenticatorWebAuthnDeviceSettingsEncryptionKeystorePassword',
  'authenticatorWebAuthnDeviceSettingsEncryptionKeystorePrivateKeyPassword',
  'bindPassword',
  'deviceBindingSettingsEncryptionKeystorePassword',
  'deviceBindingSettingsEncryptionKeystorePrivateKeyPassword',
  'deviceIdSettingsEncryptionKeystorePassword',
  'deviceIdSettingsEncryptionKeystorePrivateKeyPassword',
  'deviceProfilesSettingsEncryptionKeystorePassword',
  'deviceProfilesSettingsEncryptionKeystorePrivateKeyPassword',
  'pingOneRecognizeDeviceSettingsEncryptionKeystorePassword',
  'pingOneRecognizeDeviceSettingsEncryptionKeystorePrivateKeyPassword',
  'secret',
  'userpassword',
];

/** Names of members of nodes and services that sound like a secret and hold none: a label, a purpose, a setting. */
const NOT_SECRETS: Record<string, unknown> = {
  activationTokenExpiry: '3600',
  clientKeySecretLabelIdentifier: 'zion',
  encryptionKeySecretLabelIdentifier: 'zion',
  hmacSigningKeySecretLabelIdentifier: 'zion',
  idTokenIssuer: 'https://zion.example.com',
  issueRestrictedToken: false,
  minSharedSecretLength: '16',
  minimumPasswordLength: '8',
  mixedCaseForPasswordChangeMessages: ['zion'],
  mtlsSecretLabel: 'zion',
  passwordAttribute: 'password',
  passwordExpiryTime: '5',
  passwordHeader: 'X-OpenAM-Password',
  passwordLength: '8',
  secretId: 'esv-zion',
  secretLabelIdentifier: 'zion',
  sharedSecretPurpose: 'zion',
  storeTokens: true,
  tokenUrl: 'https://zion.example.com/token',
  tsAccessToken: true,
};

const placesOf = (value: unknown): string[] => {
  const found = findPulledSecrets(value);
  if ('refused' in found) throw new Error('refused');
  return found.places.map((path) => path.join('.'));
};

describe('the secrets of nodes and services', () => {
  test.each([...CLEAR_IN_A_NODE, ...MARKED_IN_A_NODE, ...MARKED_IN_A_SERVICE])(
    '%s: a pull writes a variable for it and an MCP result masks it',
    (name) => {
      expect(placesOf({ [name]: CANARY })).toEqual([name]);
      expect(maskToolResult({ [name]: CANARY }).data).toEqual({
        [name]: MASKED_VALUE,
      });
    }
  );

  test.each(Object.entries(NOT_SECRETS))(
    '%s is no secret, for a pull and for an MCP result',
    (name, value) => {
      const node = { [name]: value };

      expect(placesOf(node)).toEqual([]);
      expect(maskToolResult(node).data).toBe(node);
    }
  );

  test('a signing key that is the name of an ESV names a key', () => {
    const value = { signingKey: 'esv.signing.key' };

    expect(placesOf(value)).toEqual([]);
    expect(maskToolResult(value).data).toBe(value);
    expect(placesOf({ signingKey: CANARY })).toEqual(['signingKey']);
  });

  test('a header of a REST node with a credential is a secret, and one that is filled in later is none', () => {
    const clear = { headersMap: { Authorization: `Bearer ${CANARY}` } };
    const later = {
      headersMap: {
        Authorization: 'Bearer ${token}',
        'x-api-key': '&{esv.zion.key}',
        'x-auth-token': 'Token ${nodeState.token}',
      },
    };

    expect(placesOf(clear)).toEqual(['headersMap.Authorization']);
    expect(maskToolResult(clear).data).toEqual({
      headersMap: { Authorization: MASKED_VALUE },
    });
    expect(placesOf(later)).toEqual([]);
    expect(maskToolResult(later).data).toBe(later);
    expect(
      placesOf({ headersMap: { Authorization: 'Bearer ${token|zion}' } })
    ).toEqual(['headersMap.Authorization']);
  });

  test.each([
    'X-Access-Token',
    'X-Auth-Key',
    'Private-Token',
    'x-team-token',
    'Cookie',
  ])(
    'the header %s is a credential in a map and in a list of headers',
    (header) => {
      const map = { headers: { [header]: CANARY } };
      const list = { headers: [{ name: header, value: CANARY }] };

      expect(placesOf(map)).toEqual([`headers.${header}`]);
      expect(placesOf(list)).toEqual(['headers.0.value']);
      expect(maskToolResult(map).data).toEqual({
        headers: { [header]: MASKED_VALUE },
      });
      expect(maskToolResult(list).data).toEqual({
        headers: [{ name: header, value: MASKED_VALUE }],
      });
    }
  );

  test('a header that the library sets itself is none, and outside headers a word of a key says nothing', () => {
    const value = {
      headers: {
        'x-forgerock-transactionid': 'zion',
        'x-xsrf-header': 'zion',
        'content-type': 'application/json',
      },
      settings: [{ name: 'primaryKey', value: 'zion' }],
    };

    expect(placesOf(value)).toEqual([]);
    expect(maskToolResult(value).data).toBe(value);
  });

  test.each([
    'dbPassword',
    'ssl.keystore.password',
    'java.naming.security.credentials',
    'signingSecret',
    'smtp_passwd',
    'unicodePwd',
    'keyPassphrase',
    'password2',
    'hmacKey',
    'clientIdWorkerSecret',
    'p1APISecret',
    'dvAPIKey',
    'signingPrivateKey',
    'awsSecretKey',
    'aws_secret_access_key',
  ])('the compound name %s is a secret', (name) => {
    expect(placesOf({ [name]: CANARY })).toEqual([name]);
    expect(maskToolResult({ [name]: CANARY }).data).toEqual({
      [name]: MASKED_VALUE,
    });
  });

  test('a setting under a compound name is no secret, and refuses nothing', () => {
    const value = {
      enableResetPassword: true,
      maximumCharactersOfPassword: 64,
      bindCredentials: { length: 3 },
      resetPasswordUrl: 'https://zion.example.com',
      passwordPolicy: 'zion',
      forgotPassword: 'false',
      apiKeyId: 'zion',
      sortKey: 'zion',
    };

    expect(placesOf(value)).toEqual([]);
    expect(maskToolResult(value).data).toBe(value);
  });

  test('the default of a property with a compound name is a secret', () => {
    const value = {
      properties: {
        dbPassword: { type: 'string', title: 'Password', default: CANARY },
      },
    };

    expect(placesOf(value)).toEqual(['properties.dbPassword.default']);
  });

  test('the definition of a property of a custom node is no secret, and its default is one', () => {
    const definition = {
      properties: {
        signingkey: {
          type: 'string',
          title: 'Signing key',
          defaultValue: CANARY,
        },
      },
    };

    expect(placesOf(definition)).toEqual([
      'properties.signingkey.defaultValue',
    ]);
    expect(maskToolResult(definition).data).toEqual({
      properties: {
        signingkey: {
          type: 'string',
          title: 'Signing key',
          defaultValue: MASKED_VALUE,
        },
      },
    });
  });

  test('a default of a signing key that is the name of an ESV names a key, in the definition of a property too', () => {
    const definition = {
      properties: {
        signingkey: {
          type: 'string',
          title: 'Signing key',
          defaultValue: 'esv.signing.key',
        },
      },
    };

    expect(placesOf(definition)).toEqual([]);
    expect(maskToolResult(definition).data).toBe(definition);
    // the name of an ESV is no exception at another name
    expect(
      placesOf({
        properties: {
          dbPassword: { type: 'string', defaultValue: 'esv.not.a.label' },
        },
      })
    ).toEqual(['properties.dbPassword.defaultValue']);
  });
});
