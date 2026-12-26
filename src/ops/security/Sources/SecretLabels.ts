/*
 * What the label of a secret mapping says of the key that is mapped to it. The
 * table follows the documentation of Ping: the secret labels of Advanced
 * Identity Cloud
 * (https://docs.pingidentity.com/pingoneaic/am-reference/secret-id-mappings.html)
 * and the default mappings of PingAM
 * (https://docs.pingidentity.com/pingam/8.1/security/secret-label-mappings.html).
 */

/** What the key of a label is used for; `other` is a secret or a certificate that neither signs nor encrypts. */
export type SecuritySecretPurpose =
  'signing' | 'encryption' | 'other' | 'unknown';

/**
 * The family of the key of a label: `asymmetric` is a label that only takes a
 * key pair whose algorithm it does not name, `unknown` is a label whose key the
 * documentation does not say.
 */
export type SecuritySecretFamily =
  'rsa' | 'ec' | 'eddsa' | 'asymmetric' | 'hmac' | 'aes' | 'unknown';

export interface SecuritySecretLabel {
  purpose: SecuritySecretPurpose;
  family: SecuritySecretFamily;
}

/** The longest label that the table is asked about; a longer one is unknown. */
const MAX_LABEL = 512;

type Row = [SecuritySecretPurpose, SecuritySecretFamily];

/** The labels whose key their name does not say in a form of the patterns below. */
const LABELS: ReadonlyMap<string, Row> = new Map<string, Row>([
  ['am.services.oauth2.jwt.authenticity.signing', ['signing', 'hmac']],
  ['am.services.iot.jwt.issuer.signing', ['signing', 'hmac']],
  ['am.global.services.oauth2.oidc.agent.idtoken.signing', ['signing', 'rsa']],
  ['am.global.services.session.clientbased.signing', ['signing', 'asymmetric']],
  [
    'am.default.authentication.nodes.persistentcookie.signing',
    ['signing', 'hmac'],
  ],
  [
    'am.default.authentication.modules.persistentcookie.signing',
    ['signing', 'hmac'],
  ],
  [
    'am.default.authentication.modules.persistentcookie.encryption',
    ['encryption', 'rsa'],
  ],
  [
    'am.authentication.nodes.persistentcookie.encryption',
    ['encryption', 'rsa'],
  ],
  ['am.global.services.session.clientbased.encryption', ['encryption', 'rsa']],
  [
    'am.services.oauth2.remote.consent.request.encryption',
    ['encryption', 'rsa'],
  ],
  [
    'am.services.oauth2.remote.consent.response.decryption',
    ['encryption', 'rsa'],
  ],
  ['am.services.oauth2.stateless.token.encryption', ['encryption', 'aes']],
  ['am.authn.trees.transientstate.encryption', ['encryption', 'aes']],
  ['am.services.uma.pct.encryption', ['encryption', 'aes']],
  [
    'am.global.services.saml2.client.storage.jwt.encryption',
    ['encryption', 'aes'],
  ],
  // the device profile services encrypt with RSA key transport (their schemes are `RSAES_…`)
  ['am.services.deviceid.encryption', ['encryption', 'rsa']],
  ['am.services.devicebinding.encryption', ['encryption', 'rsa']],
  ['am.services.deviceprofiles.encryption', ['encryption', 'rsa']],
  ['am.services.authenticatoroath.encryption', ['encryption', 'rsa']],
  ['am.services.authenticatorpush.encryption', ['encryption', 'rsa']],
  ['am.services.authenticatorwebauthn.encryption', ['encryption', 'rsa']],
  ['am.services.pingonerecognizedevice.encryption', ['encryption', 'rsa']],
  // a passphrase of an encoded secret
  ['am.global.services.secrets.pem.decryption', ['other', 'unknown']],
]);

/** The forms of a label that name their key, in the order in which they are asked. */
const FORMS: readonly [RegExp, Row][] = [
  [/\.signing\.(?:RSA|RS\d{3}|PS\d{3})$/, ['signing', 'rsa']],
  [/\.signing\.ES\d{3}$/, ['signing', 'ec']],
  [/\.signing\.EDDSA$/, ['signing', 'eddsa']],
  [/\.signing\.(?:HMAC|HS\d{3})$/, ['signing', 'hmac']],
  [
    /\.(?:encryption|decryption)\.RSA[A-Za-z0-9.]{0,32}$/,
    ['encryption', 'rsa'],
  ],
  [/\.encryption\.AES$/, ['encryption', 'aes']],
  // SAML signs with RSA, ECDSA or DSA; the default entities encrypt with RSA
  [
    /^am\.default\.applications\.federation\.entity\.providers\.saml2\.(?:idp|sp)\.signing$/,
    ['signing', 'asymmetric'],
  ],
  [
    /^am\.default\.applications\.federation\.entity\.providers\.saml2\.(?:idp|sp)\.encryption$/,
    ['encryption', 'rsa'],
  ],
  [
    /^am\.applications\.federation\.entity\.providers\.saml2\..+\.signing$/,
    ['signing', 'asymmetric'],
  ],
  [
    /^am\.applications\.federation\.entity\.providers\.saml2\..+\.encryption$/,
    ['encryption', 'asymmetric'],
  ],
  [
    /^am\.authentication\.nodes\.persistentcookie\..+\.signing$/,
    ['signing', 'hmac'],
  ],
  // the public keys that a client registers
  [
    /^am\.applications\.oauth2\.client\..+\.id\.token\.enc\.public\.key$/,
    ['encryption', 'asymmetric'],
  ],
  [
    /^am\.applications\.oauth2\.client\..+\.jwt\.public\.key$/,
    ['signing', 'asymmetric'],
  ],
  // secrets, passwords and certificates
  [
    /\.(?:secret|clientsecret|password|credential|secretapikey|mobileapikey|client\.key)$/,
    ['other', 'unknown'],
  ],
  [
    /(?:\.(?:cert|rootcertificate|public\.key|basicauth|mtls|cert\.authentication|cert\.verification)|\.truststore\.[^.]+)$/,
    ['other', 'unknown'],
  ],
];

/**
 * The types that the key pair of a label can be of, as the policy names the
 * types of keys (`crypto.keys.quantumVulnerableTypes`). A label that takes a key
 * pair and does not name its algorithm (`asymmetric`) takes any of those that
 * serve its purpose. A secret key (`hmac`, `aes`) and a key that the label does
 * not say (`unknown`) have no type that the policy judges.
 *
 * @internal
 * @param label - What the label says of the key.
 * @returns The types of key.
 */
export function secretKeyTypes({
  purpose,
  family,
}: SecuritySecretLabel): string[] {
  if (family === 'rsa') return ['RSA'];
  if (family === 'ec') return ['EC'];
  if (family === 'eddsa') return ['OKP'];
  if (family !== 'asymmetric') return [];
  return ['RSA', 'EC', 'OKP', purpose === 'encryption' ? 'DH' : 'DSA'];
}

/**
 * What a label says of the key that is mapped to it.
 *
 * @internal
 * @param label - The label of a secret mapping.
 * @returns The purpose and the family of the key; `unknown` for what the label does not say.
 */
export function classifySecretLabel(label: string): SecuritySecretLabel {
  const known =
    label.length > MAX_LABEL
      ? undefined
      : (LABELS.get(label) ?? FORMS.find(([form]) => form.test(label))?.[1]);
  if (known) return { purpose: known[0], family: known[1] };
  const tail = label.slice(-64);
  return {
    purpose: /\.signing(?:\.|$)/.test(tail)
      ? 'signing'
      : /\.(?:encryption|decryption)(?:\.|$)/.test(tail)
        ? 'encryption'
        : 'unknown',
    family: 'unknown',
  };
}
