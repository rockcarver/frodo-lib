/**
 * The places where a value is a secret although its name does not say so, and the places where a name says so and the value is
 * none, in this one place (see `index.ts` of this folder). Data and pure questions only: it imports the names and nothing else.
 */
import { normalizeName, SECRET_NAME_ENDINGS } from './SecretNames';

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

/**
 * The members that tell the entries of a list apart, in the order they are looked for, each as the names from the entry: the id
 * or the name of an object (also the name of the handler of an audit configuration), the id of a key, the target of a mapping,
 * the name of a header. A variable names an entry by one of these, never by where the entry stands.
 */
export const ENTRY_IDENTITIES: readonly (readonly string[])[] = [
  ['_id'],
  ['id'],
  ['name'],
  ['kid'],
  ['config', 'name'],
  ['target'],
  ['header'],
  ['key'],
];

/** The places of the authentication settings that hold a shared secret, each as the names of its members from the top. */
export const SHARED_SECRET_PLACES: readonly (readonly string[])[] = [
  ['security', 'sharedSecret'],
  ['defaults', 'security', 'sharedSecret'],
];

/**
 * Whether a member holds a shared secret by where it stands: the path ends at a place of {@link SHARED_SECRET_PLACES}, whatever
 * stands around the authentication settings.
 * @param {(string | number)[]} path where the member is, from the top
 * @returns {boolean} true if the member holds a shared secret
 */
export function isSharedSecretPlace(path: (string | number)[]): boolean {
  return SHARED_SECRET_PLACES.some((place) =>
    place.every(
      (name, index) => path[path.length - place.length + index] === name
    )
  );
}

/**
 * Whether a member called `key` names something and holds no secret: in a SAML entity provider it names an entry of a map
 * (attributes, name id values, authentication contexts), and the `key` of the `encryption` of a managed object property names
 * the key that encrypts it.
 * @param {string} name the name of the member
 * @param {string} parent the name of the member that holds the object of the member
 * @param {boolean} provider true if the member stands in a SAML entity provider
 * @returns {boolean} true if the value is a name and no secret
 */
export function isEntryName(
  name: string,
  parent: string,
  provider: boolean
): boolean {
  return name === 'key' && (provider || parent === 'encryption');
}

/**
 * The members of which the definition of a property has at least one. `userSpecific` is one of the settings of a property in the
 * user interface of an application (`uiConfig`), which can hold no more than them and an order.
 */
const DEFINITION_MEMBERS: readonly string[] = [
  'type',
  'title',
  'displayName',
  'userSpecific',
];

/** The members of the definition of a property that give it a value. */
export const SCHEMA_VALUE_MEMBERS: ReadonlySet<string> = new Set([
  'default',
  'defaultValue',
]);

/**
 * What the value that the definition of a property gives it says about whether it is a secret: the name of an ESV, which names a
 * signing key and does not hold it (see `isResultSecretName`), or nothing, which asks about the name of the property alone.
 * @param {unknown} value the default of the definition
 * @returns {string} the name of an ESV, or an empty text
 */
export function esvNameOf(value: unknown): string {
  return typeof value === 'string' && value.startsWith('esv.') ? value : '';
}

/**
 * Whether a member of `properties` is the definition of a property and holds no value of it: an object with a `type`, a
 * `title`, a `displayName` or `userSpecific` and no `value`, as the schema of a managed object, of a connector object type or of
 * a node, a connector mapping and the user interface settings of an application have for `password`.
 * @param {unknown} parent the name of the member that holds the object of the member
 * @param {unknown} value the value of the member
 * @returns {boolean} true if it is a definition
 */
export function isPropertyDefinition(parent: unknown, value: unknown): boolean {
  if (parent !== 'properties') return false;
  if (value === null || typeof value !== 'object') return false;
  return (
    !Object.hasOwn(value, 'value') &&
    DEFINITION_MEMBERS.some((name) => Object.hasOwn(value, name))
  );
}

/** The ends of the names of members that say where an object sends what it holds, with their plurals. */
const DESTINATION_ENDINGS: readonly string[] = [
  'host',
  'hosts',
  'hostname',
  'hostnames',
  'url',
  'urls',
  'uri',
  'uris',
  'endpoint',
  'endpoints',
  'server',
  'servers',
  'address',
  'addresses',
  'port',
  'ports',
  'domain',
  'domains',
  'issuer',
  'issuers',
  'proxy',
  'proxies',
];

/**
 * Whether the name of a member says where an object sends what it holds: it ends in one of the words for a host, an address or
 * a port, in any case, with or without hyphens, underscores, dots and blanks.
 * @param {string} name the name of the member
 * @returns {boolean} true if it names a destination
 */
export function isDestinationName(name: string): boolean {
  const compared = name.toLowerCase().replace(/[-_.\s]/g, '');
  return DESTINATION_ENDINGS.some((ending) => compared.endsWith(ending));
}

/** The members of a connection profile that hold a secret in the clear, each with the member that holds it encrypted. */
export const CONNECTION_PROFILE_SECRET_MEMBERS: readonly (readonly [
  string,
  string,
])[] = [
  ['password', 'encodedPassword'],
  ['logApiSecret', 'encodedLogApiSecret'],
  ['svcacctJwk', 'encodedSvcacctJwk'],
  ['amsterPrivateKey', 'encodedAmsterPrivateKey'],
  // the client secret of a PingOne platform connection (experimental, see core 0019)
  ['pingOneClientSecret', 'encodedPingOneClientSecret'],
];

/**
 * A credential that a connection profile stores: the password of a user, the private key of a service account, a log
 * API key with its secret, or an Amster private key.
 */
export type StoredCredential = 'user' | 'svcacct' | 'logApi' | 'amster';

/**
 * The credentials of a connection profile: what each is called in a message, the members that hold it (encrypted, and
 * in the clear as an older version saved it) and the members that a save writes together with it.
 */
export const CONNECTION_PROFILE_CREDENTIALS: Readonly<
  Record<
    StoredCredential,
    {
      name: string;
      holds: readonly string[];
      plain: readonly string[];
      writes: readonly string[];
    }
  >
> = {
  user: {
    name: 'password',
    holds: ['encodedPassword'],
    plain: ['password'],
    writes: ['username', 'encodedPassword'],
  },
  svcacct: {
    name: 'service account private key',
    holds: ['encodedSvcacctJwk'],
    plain: ['svcacctJwk'],
    writes: ['svcacctId', 'encodedSvcacctJwk', 'svcacctName', 'svcacctScope'],
  },
  logApi: {
    name: 'log API key and secret',
    holds: ['logApiKey', 'encodedLogApiSecret'],
    plain: ['logApiSecret'],
    writes: ['logApiKey', 'encodedLogApiSecret'],
  },
  amster: {
    name: 'Amster private key',
    holds: ['encodedAmsterPrivateKey'],
    plain: ['amsterPrivateKey'],
    writes: ['encodedAmsterPrivateKey'],
  },
};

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
 * Whether a member says password or key and holds no secret: `headerPassword` names a property, the members of a `treeMapping`
 * name journeys, a translated user interface has its English words as the members of its `overrides` (`"Password": "Mot de
 * passe"`), the passwords of a key store secret store are the names of the secrets that hold them, and the `key` of the single
 * sign-on of an application (`ssoEntities`) is an id.
 * @param {object} holder the object that has the member
 * @param {string} parent the name of the member that holds that object; the entries of a list have that of the list
 * @param {string} name the name of the member
 * @returns {boolean} true if the value is a label and no secret
 */
export function isLabel(holder: object, parent: string, name: string): boolean {
  if (parent === 'treeMapping' || name === 'headerPassword') return true;
  if (parent === 'ssoEntities' && name === 'key') return true;
  if (name === 'storePassword' || name === 'keyEntryPassword') {
    return Object.hasOwn(holder, 'storetype') || Object.hasOwn(holder, 'file');
  }
  return parent === 'overrides' && /^[A-Z]/.test(name);
}

/**
 * Whether the name of a member says that it holds headers by their names: `headers`, and the `headersMap` of a REST node.
 * @param {string} name the name of the member
 * @returns {boolean} true if it holds headers
 */
export function isHeaderMapName(name: string): boolean {
  return /headers(map)?$/.test(normalizeName(name));
}

/**
 * Whether a member is the value that a mapping gives a password when the source has none: the `default` of an entry whose
 * `target` is called like a secret (`password`, `__PASSWORD__`, `userPassword`, `unicodePwd`).
 * @param {object} holder the object that has the member
 * @param {string} name the name of the member
 * @returns {boolean} true if the value is a secret
 */
export function isSecretMappingDefault(holder: object, name: string): boolean {
  if (name !== 'default' || !Object.hasOwn(holder, 'target')) return false;
  const { target } = holder as { target?: unknown };
  if (typeof target !== 'string') return false;
  const compared = normalizeName(target);
  return SECRET_NAME_ENDINGS.some((ending) => compared.endsWith(ending));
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
