/**
 * The places where a value is a secret although its name does not say so, and the places where a name says so and the value is
 * none, in this one place (see `index.ts` of this folder). Data and pure questions only: nothing is imported.
 */

/** The members, as `normalizeName` writes their names, that hold a JSON Web Key Set. */
export const KEY_SET_FIELD_NAMES: ReadonlySet<string> = new Set([
  'jwkset',
  'jwks',
]);

/**
 * Where an agent file keeps a key set, as the path of the property: the top level (trusted JWT issuers, software publishers,
 * remote consent agents) and the signing and encryption group of an OAuth2 client or a CIMD profile.
 */
export const KEY_SET_FIELDS: string[][] = [
  ['jwkSet'],
  ['signEncOAuth2ClientConfig', 'jwkSet'],
];

/**
 * The members of the entries of a list that are credentials by their place and not by their name, by the normalized name of
 * the list: the key of a remote connector server. `key` alone is too common (a map of attributes, a list of settings) to be in
 * the list of names.
 */
export const SECRET_ENTRY_MEMBERS: ReadonlyMap<
  string,
  ReadonlySet<string>
> = new Map([['remoteconnectorservers', new Set(['key'])]]);

/** The places of the authentication settings that hold a shared secret, each as the names of its members from the top. */
export const SHARED_SECRET_PLACES: readonly (readonly string[])[] = [
  ['security', 'sharedSecret'],
  ['defaults', 'security', 'sharedSecret'],
];

/** The members of a connection profile that hold a secret in the clear, each with the member that holds it encrypted. */
export const CONNECTION_PROFILE_SECRET_MEMBERS: readonly (readonly [
  string,
  string,
])[] = [
  ['password', 'encodedPassword'],
  ['logApiSecret', 'encodedLogApiSecret'],
  ['svcacctJwk', 'encodedSvcacctJwk'],
  ['amsterPrivateKey', 'encodedAmsterPrivateKey'],
];

/**
 * The reference with a default that a stock deployment of ForgeOps has for the secret of the resource server of the IDM
 * (`rsFilter.clientSecret` of the IDM authentication configuration). The default is the word `password`, which every
 * installation of the product has and which is not a secret of anyone, so the configuration that holds it is not a secret in
 * the clear; any other default is. Only the text as it stands is one: another default, another name, another case and any
 * text around it are not.
 */
export const STOCK_REFERENCES: readonly string[] = [
  '&{rs.client.secret|password}',
];

/** The endpoints whose requests and answers are read as holding secret values, whatever their members are called. */
export const SECRET_ENDPOINTS: readonly RegExp[] = [
  /\/environment\/secrets(?=[/?#]|$)/,
];

/**
 * The value of an ESV variable is configuration and no secret: a recorded answer about variables keeps it, as a replayed push
 * compares it with what it is given.
 */
export const VARIABLE_MEMBERS: ReadonlySet<string> = new Set(['valuebase64']);
export const VARIABLES_PATH = /\/environment\/variables(\/|\?|$)/;

/** A script that reads the values of secrets back, or that decrypts them, answers with the values, whatever their members are named. */
export const SECRET_READ_SCRIPT =
  /identityServer\.getProperty|openidm\.decrypt/;

/**
 * Whether a member says password and holds none: `headerPassword` names a property, the members of a `treeMapping` name
 * journeys, a translated user interface has its English words as the members of its `overrides` (`"Password": "Mot de passe"`),
 * and the passwords of a key store secret store are the names of the secrets that hold them.
 * @param {object} holder the object that has the member
 * @param {string} parent the name of the member that holds that object; the entries of a list have that of the list
 * @param {string} name the name of the member
 * @returns {boolean} true if the value is a label and no secret
 */
export function isLabel(holder: object, parent: string, name: string): boolean {
  if (parent === 'treeMapping' || name === 'headerPassword') return true;
  if (name === 'storePassword' || name === 'keyEntryPassword') {
    return 'storetype' in holder || 'file' in holder;
  }
  return parent === 'overrides' && /^[A-Z]/.test(name);
}

/** The lists whose entries name an attribute with their `key`: the attribute maps of a SAML entity. */
const ATTRIBUTE_MAPS: ReadonlySet<string> = new Set([
  'attributeMap',
  'nameIdValueMap',
]);

/**
 * Whether the `key` of a member is the name of an attribute and no secret: `attributeMap[].key` and `nameIdValueMap[].key` of a
 * SAML entity.
 * @param {(string | number)[]} path where the member is, from the top: the names of the members and the places of entries
 * @returns {boolean} true if the member names an attribute
 */
export function isAttributeMapKey(path: (string | number)[]): boolean {
  const [list, place, name] = path.slice(-3);
  return (
    name === 'key' &&
    typeof place === 'number' &&
    typeof list === 'string' &&
    ATTRIBUTE_MAPS.has(list)
  );
}
