/**
 * What counts as a credential in a request, and how a copy of it that is meant
 * to be read by a person is made safe.
 *
 * There is one list of sensitive header names and one of sensitive body fields,
 * and every place that prints or records a request uses them: the curl lines of
 * `curlirize` (`api/BaseApi.ts`) and the recordings of the tests
 * (`utils/PollyUtils.ts`). The names that a file-set pull takes for secrets are a
 * list of their own, shorter, because a name that is wrong there changes a file
 * ({@link SECRET_MEMBER_NAMES}); each of them except `key` is hidden in a request
 * as well, and every one of them, `key` included, in the answer to a failed
 * request. A name that belongs in a list is added here and nowhere else. A key
 * set, and the key of a remote connector server, are credentials that a name
 * alone does not say (see `holdsSecretKeySet` and `hideByPlace`).
 */
import { keySetState } from '../ops/internal/AgentKeySets';

/** The text that takes the place of a value that must not be printed. */
export const REDACTED = '<redacted>';

/**
 * Header names, in lower case, whose values are credentials. Header names are
 * case-insensitive, so every comparison lowers the name first. The names of the
 * header overrides a caller configured are not listed here: they are user-defined
 * and are added at the call site (see `isSensitiveHeaderName`).
 *
 * frodo-cli keeps a deliberate copy of this list, of the names of the fields of an
 * authorization exchange and of the rules for bearer values, JSON web tokens and
 * the user info of URLs in its `src/utils/McpResultScrub.ts` (`SENSITIVE_HEADER_NAMES`,
 * `EXCHANGE_NAMES`): a change to one of them here is made there too.
 */
export const SENSITIVE_HEADER_NAMES: readonly string[] = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-openam-password',
  'x-openidm-password',
  'x-api-key',
  'x-api-secret',
  'api-key',
  'ocp-apim-subscription-key',
  'x-auth-token',
  // AM accepts the session token in a header that is named like the session
  // cookie (logout, session validation); the default name is listed, the name of
  // a deployment is added at the call site with the other user-defined names
  'iplanetdirectorypro',
];

/**
 * Field names, in lower case, whose values are credentials when they appear in a
 * request body: as a JSON property or as a name of a form-encoded body.
 */
export const SENSITIVE_FIELD_NAMES: readonly string[] = [
  'password',
  'userpassword',
  'newpassword',
  'oldpassword',
  'currentpassword',
  'secret',
  'client_secret',
  'clientsecret',
  'assertion',
  'access_token',
  'id_token',
  'refresh_token',
  'subject_token',
  'actor_token',
  'tokenid',
  // the session token, sent as the csrf field of the authorization request
  'csrf',
  'accesskey',
  // the state of an authentication flow, sent back with every answer to it
  'authid',
  'code_verifier',
  'valuebase64',
  // the other spellings of a credential that a body, a configuration or a form may use
  // the same names written with a separator, which a text is read for as it is written
  'user_password',
  'new_password',
  'old_password',
  'current_password',
  'access_key',
  'token_id',
  'auth_id',
  'token',
  'session_token',
  'api_key',
  'private_key',
  'secret_key',
  'password_hash',
  'passphrase',
  'passwd',
  'pwd',
  'pass',
  'jwt',
  'bearer',
  'credential',
  'credentials',
  // compound names of a secret that does not end in one of the words of `SECRET_NAME_ENDINGS`
  // (the names that end in `token` or `key` stay exact: `nextPageToken` and `sortKey` are no secrets)
  'password_confirm',
  'github_token',
  'gitlab_token',
  'auth_token',
  'api_token',
  'slack_token',
  'bearer_token',
  'secret_access_key',
  'aws_secret_access_key',
  // the other spellings of the repeated password and of the short forms of a password
  'password_confirmation',
  'password_repeat',
  'password_retype',
  'db_pass',
  'root_pass',
  'admin_pass',
  'user_pass',
  // a secret that is a value, a token or a key, by its name
  'secret_value',
  'client_secret_value',
  'password_value',
  'secret_token',
  'api_secret_key',
  'client_secret_key',
  'reset_token',
  'invite_token',
  'verification_token',
  'personal_access_token',
  'oauth_token',
  'csrf_token',
  'authorization_token',
  'signing_key',
  'hmac_key',
  'encryption_key',
  'master_key',
  'private_key_pem',
  'license_key',
  'otp',
  'pin',
  // the names of {@link SECRET_MEMBER_NAMES} that no word of `SECRET_NAME_ENDINGS`
  // and no name above covers
  'shared_key',
  'custom_sensitive_configuration',
  'oauth_refresh_token',
  'admin_api_key',
  'aic_client_private_key',
  'jwt_key',
  'jwt_pem',
  'tools_inventory_url',
];

/** The names of {@link SECRET_MEMBER_NAMES} that hold a secret whatever their value is. */
const FIRST_SECRET_MEMBER_NAMES: readonly string[] = [
  'key',
  'secret',
  'password',
  'sharedkey',
  'clientsecret',
  'apikey',
  'accesstoken',
  'bindpassword',
  'keystorepassword',
  'ldappassword',
  'privatekey',
  'token',
];

/**
 * The names of {@link SECRET_MEMBER_NAMES} that were added to the first ones, whose value is a secret only when it is or holds
 * a text or a number. A pull that refuses an object for a secret takes a boolean and a list or an object that holds no text
 * and no number at them, and refuses any value of one of the first names that is not nothing, a reference or an encrypted
 * value.
 */
export const ADDED_SECRET_MEMBER_NAMES: ReadonlySet<string> = new Set([
  // passwords of a proxy, a store, a key and a certificate
  'proxypassword',
  'httpproxypassword',
  'truststorepassword',
  'alternatekeystorepassword',
  'clientcertpassword',
  'domainconnectpassword',
  'keypassword',
  'passphrase',
  // other confidential properties of connectors
  'credentials',
  'customsensitiveconfiguration',
  'secretkey',
  'secretaccesskey',
  'refreshtoken',
  'authtoken',
  'bearertoken',
  'oauthclientsecret',
  'oauthrefreshtoken',
  'adminapikey',
  'aicclientprivatekey',
  'jwtkey',
  'jwtpem',
  'toolsinventoryurl',
]);

/**
 * The names of the members that hold a secret, in the form that a name is compared in: lower case, with no `_` and no `-`. So
 * `key`, `Key` and `k_e_y` are one name, and so are `sharedKey`, `shared_key` and `shared-key`. The names are `key`, `secret`,
 * `password`, `sharedKey`, `clientSecret`, `apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`,
 * `privateKey` and `token`; `proxyPassword`, `httpProxyPassword`, `trustStorePassword`, `alternateKeyStorePassword`,
 * `clientCertPassword`, `domainConnectPassword`, `keyPassword`, `passphrase`, `credentials`, `customSensitiveConfiguration`,
 * `secretKey`, `secretAccessKey`, `refreshToken`, `authToken`, `bearerToken`, `oauthClientSecret`, `oauthRefreshToken`,
 * `adminApiKey`, `aicClientPrivateKey`, `jwtKey`, `jwtPem` and `toolsInventoryUrl`. The second group are the names of the
 * confidential properties (guarded strings) of the connectors in the connector reference of the platform, and `keyPassword` and
 * `trustStorePassword`, which hold a secret by what they are called. A certificate is public and is not in the list, although
 * the reference types two of them as confidential (`jwtCert`, `x509certificate`). A name that only holds one of these names
 * (`headerPassword`, `tokenEndpoint`, `privateKeyId`) is not in the list: a member is looked at by its whole name, and never by
 * a part of it.
 */
export const SECRET_MEMBER_NAMES: ReadonlySet<string> = new Set([
  ...FIRST_SECRET_MEMBER_NAMES,
  ...ADDED_SECRET_MEMBER_NAMES,
]);

/**
 * The words that a name of a secret may end in, in the form that {@link normalizeName} writes:
 * `dbPassword`, `DB_PASSWORD`, `PGPASSWORD`, `webhookSecret`, `apiPassphrase`, `bindCredentials`
 * and `smtp.password` are names of a secret. The other names are compared exactly (with the
 * compound names that are listed above), so that `nextPageToken` and `sortKey` stay visible. The
 * names are matched by a list and an ending rule: they are not exhaustive.
 */
export const SECRET_NAME_ENDINGS: readonly string[] = [
  'password',
  'passwd',
  'pwd',
  'secret',
  'passphrase',
  'credentials',
];

/**
 * Whether a normalized name ends in one of the words of a secret.
 * @param {string} key a name, as {@link normalizeName} writes it
 * @returns {boolean} true if the name is the name of a secret
 */
function endsInSecretWord(key: string): boolean {
  return SECRET_NAME_ENDINGS.some((ending) => key.endsWith(ending));
}

/**
 * Names that are sensitive only in a form-encoded body (and in the query of a
 * URL): the authorization code of the code grant. As a JSON property it is too
 * common a name (a country code, a status code) to hide.
 */
const SENSITIVE_FORM_FIELD_NAMES: readonly string[] = ['code'];

/** Schemes of the `Authorization` header that are not secret and stay visible. */
const AUTHORIZATION_SCHEME =
  /^(bearer|basic|digest|negotiate|ntlm|dpop|token)\s+\S/i;

/**
 * A name as it is compared: in lower case, without hyphens, underscores, dots
 * and blanks, so that `accessToken`, `access-token`, `access_token` and
 * `ACCESS_TOKEN` are one name. This is the one function that the headers, the
 * fields of a body and the view of an error compare names with.
 * @param {string} name a header name, a field name or a key
 * @returns {string} the name to compare
 */
export function normalizeName(name: string): string {
  return String(name)
    .toLowerCase()
    .replace(/[-_.\s]/g, '');
}

const normalizedLists = new WeakMap<
  readonly string[],
  { size: number; last: string | undefined; names: Set<string> }
>();

/** The names of a list, normalized; read again when the list changed. */
function normalizedNames(list: readonly string[]): Set<string> {
  const known = normalizedLists.get(list);
  if (known && known.size === list.length && known.last === list.at(-1)) {
    return known.names;
  }
  const names = new Set(list.map(normalizeName));
  normalizedLists.set(list, { size: list.length, last: list.at(-1), names });
  return names;
}

/**
 * Whether the value of a header is a credential.
 * @param {string} name header name, in any case
 * @param {readonly string[]} extraNames more header names to treat as sensitive,
 * for example the names of the header overrides in the state
 * @returns {boolean} true if the value must not be printed
 */
export function isSensitiveHeaderName(
  name: string,
  extraNames: readonly string[] = []
): boolean {
  const key = normalizeName(name);
  return (
    normalizedNames(SENSITIVE_HEADER_NAMES).has(key) ||
    endsInSecretWord(key) ||
    extraNames.some((extra) => normalizeName(extra) === key)
  );
}

/**
 * Whether the value of a body field is a credential.
 * @param {string} name field name, in any case, with or without hyphens and underscores
 * @returns {boolean} true if the value must not be printed
 */
export function isSensitiveFieldName(name: string): boolean {
  const key = normalizeName(name);
  return (
    normalizedNames(SENSITIVE_FIELD_NAMES).has(key) || endsInSecretWord(key)
  );
}

/**
 * Whether a name is that of a sensitive field or of a sensitive header.
 * @param {string} name a key of a body or a header name
 * @returns {boolean} true if the value under it must not be printed
 */
export function isSensitiveName(name: string): boolean {
  const key = normalizeName(name);
  return (
    normalizedNames(SENSITIVE_FIELD_NAMES).has(key) ||
    normalizedNames(SENSITIVE_HEADER_NAMES).has(key) ||
    endsInSecretWord(key)
  );
}

/** The names, as {@link normalizeName} writes them, of the members that hold a JSON Web Key Set. */
const KEY_SET_FIELD_NAMES: ReadonlySet<string> = new Set(['jwkset', 'jwks']);

/** A value that is only the name of a value that is filled in later, `&{esv.name}` or `${NAME}`. */
const WHOLE_REFERENCE = /^[&$]\{[A-Za-z0-9._-]+\}$/;

/**
 * Whether a member holds a key set that must not be printed: it is called `jwkSet` or `jwks`, and its value holds private or
 * secret key material, or is no key set that could be read and so could hold it (see `keySetState`, which also reads a set that
 * is written as a text, in a wrapper or with a PEM block). A set of public keys, an empty one and a reference in its place are
 * printed as they are.
 * @param {string} name the name of the member, in any case, with or without hyphens and underscores
 * @param {unknown} value the value of the member
 * @returns {boolean} true if the whole value must not be printed
 */
export function holdsSecretKeySet(name: string, value: unknown): boolean {
  if (!KEY_SET_FIELD_NAMES.has(normalizeName(name))) return false;
  if (value === null || value === undefined || typeof value === 'boolean') {
    return false;
  }
  if (typeof value === 'string' && WHOLE_REFERENCE.test(value)) return false;
  const state = keySetState(value);
  return state === 'secret' || state === 'unreadable';
}

/**
 * The members of the entries of a list that are credentials by their place and not by their name, by the normalized name of
 * the list: the key of a remote connector server. `key` alone is too common (a map of attributes, a list of settings) to be in
 * the list of names.
 */
const SECRET_ENTRY_MEMBERS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['remoteconnectorservers', new Set(['key'])],
]);

/**
 * Replace, in the entries of a list that is written, the members that are credentials by their place (see
 * {@link SECRET_ENTRY_MEMBERS}). A member that holds nothing (`null`, a boolean, an empty text) stays.
 * @param {string} listName the name of the member that holds the list, in any case, with or without hyphens and underscores
 * @param {unknown} list the list as it is
 * @param {unknown} written the list as it is written so far; it is not changed
 * @param {(value: unknown) => unknown} replace what stands for a value that is a credential
 * @returns {unknown} `written` for a list that holds no such member by its place, else a copy of it with each one replaced
 */
export function hideByPlace(
  listName: string,
  list: unknown,
  written: unknown,
  replace: (value: unknown) => unknown
): unknown {
  const members = SECRET_ENTRY_MEMBERS.get(normalizeName(listName));
  if (!members || !Array.isArray(list) || !Array.isArray(written)) {
    return written;
  }
  return written.map((entry, place) => {
    const original: unknown = list[place];
    if (!isPlainObject(original) || !isPlainObject(entry)) return entry;
    const result = { ...entry };
    for (const [name, value] of Object.entries(original)) {
      if (
        members.has(normalizeName(name)) &&
        value !== null &&
        typeof value !== 'boolean' &&
        value !== ''
      ) {
        result[name] = replace(value);
      }
    }
    return result;
  });
}

/**
 * Replaces the value of a sensitive header by a placeholder and keeps what is
 * not secret: the scheme of an `Authorization` value (`Bearer <redacted>`) and
 * the names of the cookies (`iPlanetDirectoryPro=<redacted>`). An empty value is
 * returned as it is.
 * @param {string} name header name, in any case
 * @param {unknown} value header value
 * @returns {string} the value to print
 */
export function redactHeaderValue(name: string, value: unknown): string {
  const text = Array.isArray(value) ? value.join(', ') : String(value ?? '');
  if (text === '') return text;
  const lower = String(name).toLowerCase();
  if (lower === 'cookie' || lower === 'set-cookie') {
    return text
      .split(';')
      .map((part) => {
        const equals = part.indexOf('=');
        return equals === -1
          ? REDACTED
          : `${part.slice(0, equals).trim()}=${REDACTED}`;
      })
      .join('; ');
  }
  if (lower === 'authorization' || lower === 'proxy-authorization') {
    const scheme = AUTHORIZATION_SCHEME.exec(text);
    if (scheme) return `${scheme[1]} ${REDACTED}`;
  }
  return REDACTED;
}

/**
 * Replaces the sensitive values in a URL as it is printed: the password of the
 * user info (`https://user:<redacted>@host`, `//user:<redacted>@host` without a
 * scheme, and the whole user info when it has no colon, because then it is the
 * value itself) and the value of every
 * sensitive name in the query and in the fragment (`?access_token=<redacted>`).
 * The user info ends at the last `@` of the authority, as a URL parser reads it.
 * Everything else is kept as it is, also a URL that cannot be parsed.
 * @param {string} url the URL, absolute or relative
 * @returns {string} the URL to print
 */
export function redactUrl(url: string): string {
  let text = String(url);
  text = text.replace(
    /^((?:[a-z][a-z0-9+.-]*:)?\/\/)([^/?#]*)@/i,
    (_match, scheme: string, userInfo: string) => {
      const colon = userInfo.indexOf(':');
      return colon === -1
        ? `${scheme}${REDACTED}@`
        : `${scheme}${userInfo.slice(0, colon)}:${REDACTED}@`;
    }
  );
  const redactPart = (part: string) => redactForm(part).data as string;
  const hash = text.indexOf('#');
  const fragment = hash === -1 ? undefined : text.slice(hash + 1);
  if (hash !== -1) text = text.slice(0, hash);
  const question = text.indexOf('?');
  const query = question === -1 ? undefined : text.slice(question + 1);
  if (question !== -1) text = text.slice(0, question);
  return (
    text +
    (query === undefined ? '' : `?${redactPart(query)}`) +
    (fragment === undefined ? '' : `#${redactPart(fragment)}`)
  );
}

/**
 * The start of a URL of a special scheme (`http`, `https`, `ws`, `wss`, `ftp`)
 * up to the last at sign of its authority. A URL parser reads these schemes with
 * any number of slashes and backslashes after the colon (`https:user@host`,
 * `https:/user@host`, `http:///user@host`, `https:\\user@host`) and ends the
 * authority at the first `/`, `\`, `?` or `#`. The first group keeps what stands
 * in front of the user info: blanks that the parser skips, the scheme and its
 * separators.
 */
const USER_INFO_OF_SPECIAL_URL =
  /^([\0-\x20]*(?:https?|wss?|ftp):[/\\]*)[^/\\?#]*@/i;

/**
 * The start of a host or a URL of any other scheme up to the last at sign of its
 * authority: an optional scheme with its two slashes (or only the two slashes),
 * then the user info. The authority ends at the first `/`, `?` or `#`, so an at
 * sign in the path, the query or the fragment is no user info, and a backslash is
 * a character of the user info, as a parser reads it for these schemes. A
 * special scheme is left to {@link USER_INFO_OF_SPECIAL_URL}: it is skipped here,
 * so that a URL of such a scheme without user info (`https://host\a@b`, where the
 * backslash ends the host) is not read a second time with other rules. The first
 * group keeps what stands in front of the user info.
 */
const USER_INFO_OF_URL =
  /^((?![\0-\x20]*(?:https?|wss?|ftp):)[\0-\x20]*(?![\0-\x20])(?:[a-z][a-z0-9+.-]*:\/\/|\/\/)?)[^/?#]*@/i;

/** Tab, line feed and carriage return: a URL parser drops them wherever they stand. */
const SKIPPED_BY_A_URL_PARSER = /[\t\n\r]/;
const SKIPPED_BY_A_URL_PARSER_EVERYWHERE = /[\t\n\r]+/g;

/**
 * Removes the user info of a host or a URL whole, user name and password:
 * `https://user:password@host:8443/am` becomes `https://host:8443/am`. For a
 * text that goes into a file or a result that is meant to be passed on (a report,
 * the metadata of an export), where a user name can be as sensitive as the
 * password, which is why this removes what {@link redactUrl} only replaces in
 * part. The user info ends at the last at sign of the authority, as a URL parser
 * reads it, so a password that holds an at sign (`user:p@ss@host`) is removed
 * whole, and it is removed also when the scheme is in upper case, when there is
 * none (`//user:password@host`, `user:password@host`) and when the password is
 * percent-encoded. It is removed in every form that a URL parser reads as a URL
 * with user info: after one slash, none, three or more slashes or backslashes
 * (`https:/user:password@host`, `http:///user:password@host`,
 * `https:\\user:password@host`), behind blanks that the parser skips (they are
 * kept) and with tabs and line breaks inside the text (the parser drops them).
 * A host without user info is returned as the same text, byte for byte: the
 * scheme, the case, the port, the path, a trailing slash and an IPv6 address are
 * kept, and so is an at sign in the path, the query or the fragment, and a
 * backslash. The one change that is no user info is an empty one (`https://@host`
 * becomes `https://host`): nothing was typed there. A backslash ends the
 * authority of a special scheme, as the parser reads it, so a backslash in a
 * password of such a URL (`https://user:\pw@host`) is read as the start of a
 * path: write it percent-encoded (`%5C`) and it is removed with the rest. A value
 * that is not text (the state holds text only) is returned as it is. The text is
 * scanned from its start, never once for each character: the time grows with
 * its length and not with its shape.
 * @param {string} url the host or URL, for example the host of a connection
 * @returns {string} the same text without its user info
 */
export function removeUserInfo(url: string): string {
  // no at sign, no user info
  if (typeof url !== 'string' || !url.includes('@')) return url;
  const skipped = SKIPPED_BY_A_URL_PARSER.test(url);
  const text = skipped
    ? url.replace(SKIPPED_BY_A_URL_PARSER_EVERYWHERE, '')
    : url;
  const match =
    USER_INFO_OF_SPECIAL_URL.exec(text) ?? USER_INFO_OF_URL.exec(text);
  if (match === null) return url;
  // the characters to keep in front of the user info, and up to its at sign
  const keep = match[1].length;
  const end = match[0].length;
  if (!skipped) return url.slice(0, keep) + url.slice(end);
  // the same two counts in the text with its tabs and line breaks
  let seen = 0;
  let from = keep === 0 ? 0 : -1;
  for (let i = 0; i < url.length; i++) {
    const code = url.charCodeAt(i);
    if (code === 9 || code === 10 || code === 13) continue;
    seen++;
    if (seen === keep) from = i + 1;
    if (seen === end) return url.slice(0, from) + url.slice(i + 1);
  }
  return url;
}

/**
 * What was given as a host, as a message may say it. It can be a URL, an alias
 * or a part of the URL of a connection profile, so the user info is removed (see
 * {@link removeUserInfo}) only from what reads as a URL or as
 * `user:password@host`: an alias such as `admin@prod` stays as it is.
 * @param {string} host what was given as a host
 * @returns {string} the text to write
 */
export function printableHost(host: string): string {
  return typeof host === 'string' &&
    (host.includes('//') || /:[^/?#]*@/.test(host))
    ? removeUserInfo(host)
    : host;
}

/** The characters that end a URL in a text: white space, a quote, an angle bracket or a closing bracket. */
const URL_BODY_END = /[\s'"<>)\]]/;

/** The longest scheme that {@link scrubUrls} reads before `://`. */
const MAX_SCHEME_LENGTH = 32;

/**
 * Replaces the sensitive values of every URL in a text (see {@link redactUrl}),
 * and the password of the user info that stands without a scheme
 * (`user:password@host`, `//user:password@host`, see {@link scrubUserInfo}).
 * A single scan: it looks for `://`, reads the scheme before it and the URL after
 * it up to a character that ends a URL, and never goes back over text that it
 * has read, so the time grows with the length of the text and not with its
 * shape (a text of dotted words, of `://` or of `@` is no slower than any other).
 * @param {string} text the text, for example the message of an error
 * @returns {string} the text with the URLs redacted
 */
export function scrubUrls(text: string): string {
  let result = '';
  let from = 0;
  for (;;) {
    const separator = text.indexOf('://', from);
    if (separator === -1) break;
    let start = separator;
    while (
      start > from &&
      separator - start < MAX_SCHEME_LENGTH &&
      /[a-z0-9+.-]/i.test(text[start - 1])
    ) {
      start--;
    }
    // a scheme starts with a letter
    while (start < separator && !/[a-z]/i.test(text[start])) start++;
    if (start === separator) {
      result += text.slice(from, separator + 3);
      from = separator + 3;
      continue;
    }
    const end = endOfUrl(text, separator + 3);
    result += text.slice(from, start) + redactUrl(text.slice(start, end));
    from = end;
  }
  return scrubUserInfo(result + text.slice(from));
}

/** The characters of the user info of a URL that has no scheme in front of it. */
const USER_INFO_CHARACTER = /[^\s/@'"<>()[\]{},;=?#&`\\]/;

/** The start of what follows the at sign of the digest of an image (`image:tag@sha256:...`), which is no host. */
const DIGEST = /^(?:sha(?:1|224|256|384|512)|md5):/i;

/** The characters that end the authority of a URL in a text: white space, a quote, an angle bracket, `/`, `?`, `#` and a backslash. */
const AUTHORITY_END = /[\s/?#'"<>`\\]/;

/**
 * Where the URL that starts at `begin` (after its `://`) ends in a text. The
 * user info goes up to the last at sign of the authority, which ends at a
 * character of {@link AUTHORITY_END} or in front of the scheme of a second URL
 * that is joined to it, so a password may hold the characters that end a URL in
 * running text (a parenthesis, a bracket, a comma): when the authority holds an
 * at sign, the URL is read to the end of the authority at least. A second URL
 * that is joined to the first one is no part of it: it is read as its own.
 * @param {string} text the text
 * @param {number} begin where the authority starts (after the `://`)
 * @returns {number} where the URL ends
 */
function endOfUrl(text: string, begin: number): number {
  let end = begin;
  let lastAt = -1;
  let second = -1;
  while (end < text.length && !AUTHORITY_END.test(text[end])) {
    if (text[end] === ':' && text.startsWith('//', end + 1) && end > begin) {
      // a second URL begins here (`a@h1http://b:c@h2`): this authority ends in front of its scheme
      second = end;
      while (
        second > begin &&
        end - second < MAX_SCHEME_LENGTH &&
        /[a-z0-9+.-]/i.test(text[second - 1])
      ) {
        second--;
      }
      while (second < end && !/[a-z]/i.test(text[second])) second++;
      break;
    }
    if (text[end] === '@') lastAt = end;
    end++;
  }
  // what is read of the URL is read once: a text of many URLs costs what its length costs
  if (second !== -1) {
    return lastAt === -1 ? endOfUrlBody(text, begin, second) : second;
  }
  const bodyEnd = endOfUrlBody(text, begin, text.length);
  return lastAt === -1 || end <= bodyEnd
    ? bodyEnd
    : endOfUrlBody(text, end, text.length);
}

/**
 * Where the characters of a URL in a text end, from `from` on and not past
 * `limit`: at white space, a quote, an angle bracket or a closing bracket.
 * @param {string} text the text
 * @param {number} from where to start reading
 * @param {number} limit where to stop reading
 * @returns {number} the end
 */
function endOfUrlBody(text: string, from: number, limit: number): number {
  let end = from;
  while (end < limit && !URL_BODY_END.test(text[end])) end++;
  return end;
}

/** The longest user info that {@link scrubUserInfo} reads in front of an at sign. */
const MAX_USER_INFO_LENGTH = 256;

/**
 * Replaces the password of the user info that a text holds without a scheme in
 * front of it: `user:password@host` and `//user:password@host`. It looks at each
 * at sign once and reads at most {@link MAX_USER_INFO_LENGTH} characters back from
 * it, so the time grows with the length of the text and not with its shape. What
 * stands in front of the at sign has to hold a colon with something after it,
 * and a host has to follow (`user:password@ ` is not a user info; nor is the
 * address of a mail, which has no colon; nor is the digest of an image,
 * `image:tag@sha256:...`).
 *
 * A token of that shape in a harmless text is replaced as well: `time 12:30@room5`
 * becomes `12:<redacted>@room5`, and `host:8080@x`, `<john:smith@corp.com>` and
 * `@scope/pkg:1.0.0@next` the same. This is a limit that is taken on purpose:
 * the text is the text of an error, and a value that looks like a password is
 * better replaced than shown. A user info that is longer than
 * {@link MAX_USER_INFO_LENGTH} characters, or farther from its at sign, is not read.
 * @param {string} text the text, for example the message of an error
 * @returns {string} the text with the passwords of such user info replaced
 */
function scrubUserInfo(text: string): string {
  let result = '';
  let from = 0;
  let at = text.indexOf('@');
  // the authority that the last scan read: where it ended and where its last at sign is
  let regionEnd = -1;
  let regionLastAt = -1;
  while (at !== -1) {
    let start = at;
    while (
      start > from &&
      at - start < MAX_USER_INFO_LENGTH &&
      USER_INFO_CHARACTER.test(text[start - 1])
    ) {
      start--;
    }
    const userInfo = text.slice(start, at);
    const colon = userInfo.indexOf(':');
    if (
      colon !== -1 &&
      colon < userInfo.length - 1 &&
      userInfo.slice(0, colon).toLowerCase() !== 'mailto' &&
      !DIGEST.test(text.slice(at + 1, at + 12))
    ) {
      // the user info ends at the last at sign of the authority, as a URL is read: a password may hold one
      if (at >= regionEnd) {
        regionLastAt = at;
        regionEnd = at + 1;
        while (
          regionEnd < text.length &&
          !AUTHORITY_END.test(text[regionEnd])
        ) {
          if (text[regionEnd] === '@') regionLastAt = regionEnd;
          regionEnd++;
        }
      }
      if (/[a-z0-9[]/i.test(text[regionLastAt + 1] ?? '')) {
        result += `${text.slice(from, start + colon + 1)}${REDACTED}`;
        from = regionLastAt;
        at = regionLastAt;
      }
    }
    at = text.indexOf('@', at + 1);
  }
  return result + text.slice(from);
}

/** A body with its credentials replaced, and whether there were any. */
export type RedactedBody = { data: unknown; found: boolean };

type Context = { found: boolean; seen: WeakSet<object> };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isSecretValue(value: unknown): boolean {
  return (
    (typeof value === 'string' && value !== '') || typeof value === 'number'
  );
}

function isPasswordCallback(value: Record<string, unknown>): boolean {
  return (
    typeof value.type === 'string' && /passwordcallback$/i.test(value.type)
  );
}

/**
 * The answer to a password callback of a journey is a list of `{ name, value }`
 * pairs in `input`, and the value is the password: no field name says so.
 */
function redactCallbackInput(value: unknown, context: Context): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((entry) => {
    if (!isPlainObject(entry) || !isSecretValue(entry.value)) return entry;
    context.found = true;
    return { ...entry, value: REDACTED };
  });
}

function redactJson(
  value: unknown,
  context: Context,
  underSensitiveName = false
): unknown {
  if (Array.isArray(value)) {
    if (context.seen.has(value)) return value;
    context.seen.add(value);
    return value.map((item) => redactJson(item, context, underSensitiveName));
  }
  if (isPlainObject(value)) {
    if (context.seen.has(value)) return value;
    context.seen.add(value);
    const callback = isPasswordCallback(value);
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (holdsSecretKeySet(key, item)) {
        context.found = true;
        result[key] = REDACTED;
        continue;
      }
      result[key] =
        callback && key === 'input'
          ? redactCallbackInput(item, context)
          : hideByPlace(
              key,
              item,
              redactJson(item, context, isSensitiveFieldName(key)),
              () => {
                context.found = true;
                return REDACTED;
              }
            );
    }
    return result;
  }
  if (underSensitiveName && isSecretValue(value)) {
    context.found = true;
    return REDACTED;
  }
  return value;
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    return text;
  }
}

/**
 * Replaces the values of the sensitive names of a form-encoded text (a body, the
 * query of a URL).
 * @param {string} data the text
 * @param {(value: string) => void} onSecret told every value that is replaced, as it is written and decoded
 * @returns {RedactedBody} the text and whether it held a credential
 */
export function redactForm(
  data: string,
  onSecret?: (value: string) => void
): RedactedBody {
  let found = false;
  const redacted = data.replace(
    /(^|&)([^=&]+)=([^&]*)/g,
    (match, separator: string, name: string, value: string) => {
      const field = decode(name).toLowerCase();
      if (
        value !== '' &&
        // the name of a field of a form has no blank in it (a text that holds a sentence before
        // the equals sign is no form, and a name that ends in a word of a secret would match it)
        !/\s/.test(name) &&
        (isSensitiveFieldName(field) ||
          SENSITIVE_FORM_FIELD_NAMES.includes(field))
      ) {
        found = true;
        if (onSecret) {
          onSecret(value);
          onSecret(decode(value.replace(/\+/g, ' ')));
        }
        return `${separator}${name}=${REDACTED}`;
      }
      return match;
    }
  );
  return { data: found ? redacted : data, found };
}

/**
 * Replaces the credentials in a request body: JSON properties (also in a body
 * that is a JSON string), the answer to a password callback, and the sensitive
 * names of a form-encoded string (`assertion=...&client_id=...`). Anything else is
 * returned as it is, and the input is never changed.
 * @param {unknown} data request body as the caller passed it to the client
 * @returns {RedactedBody} the body to print and whether it held a credential
 */
export function redactBody(data: unknown): RedactedBody {
  if (typeof data === 'string') {
    const start = data.trimStart()[0];
    if (start === '{' || start === '[') {
      try {
        const context: Context = { found: false, seen: new WeakSet() };
        const redacted = redactJson(JSON.parse(data), context);
        return context.found
          ? { data: JSON.stringify(redacted), found: true }
          : { data, found: false };
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
      } catch (error) {
        // not JSON after all: read it as form data
      }
    }
    return redactForm(data);
  }
  const context: Context = { found: false, seen: new WeakSet() };
  const redacted = redactJson(data, context);
  return { data: context.found ? redacted : data, found: context.found };
}

/** Escapes a name for use in a regular expression. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The names whose value is sensitive when it follows `name: ` or `name=`: the
 * sensitive body fields and header names of this module, the one place that
 * lists them.
 */
const NAMES_IN_TEXT = [
  ...new Set(
    [...SENSITIVE_FIELD_NAMES, ...SENSITIVE_HEADER_NAMES].flatMap((name) => [
      name,
      // the spellings that `normalizeName` reads as the same name: `access_token`, `access-token`, `accessToken`
      name.replace(/[-_.]/g, ''),
      name.replace(/[-.]/g, '_'),
      name.replace(/[_.]/g, '-'),
    ])
  ),
]
  .sort((left, right) => right.length - left.length)
  .map(escapeRegExp)
  .join('|');

/**
 * Where a name of a text may start: not in a word or after a hyphen, or after the escape
 * of a line break or a tab (`\n`, `\r`, `\t`) that a text holds when it was written as a
 * string (`line one\npassword=...`).
 */
const NAME_START = '(?:(?<![\\w-])|(?<=\\\\[nrt]))';

/**
 * A name of a secret as a text writes it: a word that ends in one of the words of
 * {@link SECRET_NAME_ENDINGS} (`DB_PASSWORD`, `PGPASSWORD`, `webhookSecret`, `--password`),
 * or one of the names of the lists (with the hyphens of a flag in front). The part in front of the ending is one word (letters,
 * digits, `_` and `-`, so that a dot ends it), which keeps the expression linear.
 */
const NAME_IN_TEXT = `(?:[A-Za-z0-9_-]*?(?:${SECRET_NAME_ENDINGS.map(escapeRegExp).join('|')})|-{0,2}(?:${NAMES_IN_TEXT}))`;

/**
 * `name: value`, `name=value` and `"name":"value"` for a sensitive name, also as
 * a JSON text inside a string writes it (`\"name\":\"value\"`), `user[name]=value`, `user[name][confirm]=value` and `name[0]=value`. A value in quotes
 * may hold an escaped quote, and may not be closed: a text that was cut ends in
 * the middle of it. The loops are unrolled (`a*(?:b a*)*`), so that a value of
 * many megabytes does not run the stack of the engine out.
 */
const NAMED_VALUE = new RegExp(
  `${NAME_START}(${NAME_IN_TEXT})(\\\\?["']?(?:\\]|\\[[\\w-]{0,16}\\])*\\s*(?:=>|[:=])\\s*)(?:(?:bearer|basic|digest|negotiate|ntlm|dpop|token)\\s+)?("[^"\\\\]*(?:\\\\[\\s\\S][^"\\\\]*)*"?|'[^'\\\\]*(?:\\\\[\\s\\S][^'\\\\]*)*'?|\\\\"[^"\\\\]*(?:\\\\(?!")[^"\\\\]*)*(?:\\\\")?|[^\\s"'&,;}\\])]+)`,
  'gi'
);

/**
 * A command line flag that names a secret and is followed by its value after blanks
 * (`--password S`, `--client-secret "a b"`). The value does not start with a hyphen (it is no
 * flag). `-p S` and `-pS` are not read: a single letter after one hyphen is too common to be
 * the name of a secret.
 */
const FLAG_VALUE = new RegExp(
  `${NAME_START}(--${NAME_IN_TEXT})([ \\t]+)(?!-)("[^"]*"?|'[^']*'?|[^\\s"']+)`,
  'gi'
);

/**
 * A string in quotes as a text writes it, as a JSON text inside a string writes it
 * (`\"..\"`), and one that is not closed (the text was cut): the quote, what is in it
 * (an escape is one unit), the quote if there is one. The loops are unrolled, so that
 * a string of many megabytes does not run the stack of the engine out.
 */
const QUOTED_VALUE =
  '"[^"\\\\]*(?:\\\\[\\s\\S][^"\\\\]*)*"?|\'[^\'\\\\]*(?:\\\\[\\s\\S][^\'\\\\]*)*\'?|\\\\"[^"\\\\]*(?:\\\\(?!")[^"\\\\]*)*(?:\\\\")?';

/**
 * The input of a callback of an authentication journey: `"name":"IDToken2","value":"..."`,
 * also as a JSON text inside a string writes it. A text that holds one and is too long
 * to be read as structure (see `MAX_STRUCTURED_TEXT` of the view) is still written with
 * the value replaced. A user name that is the answer to a name callback is replaced as well.
 */
const CALLBACK_INPUT = new RegExp(
  `(IDToken\\d+(?:\\\\?["'])?\\s*,\\s*\\\\?["']?value(?:\\\\?["'])?\\s*:\\s*)(${QUOTED_VALUE})`,
  'gi'
);

/** A text that has a password callback in it, of any journey (`PasswordCallback`, `ValidatedCreatePasswordCallback`). */
const PASSWORD_CALLBACK = /passwordcallback/i;

/**
 * Every `"value"` of a text that has a password callback in it. The answer to the
 * callback is the `value` of an input, whatever the input is called, whichever comes
 * first, and whatever stands between: the structure of a text that is read as
 * structure says so, a text that is only written (too long, or the head of one) has
 * no structure to read, so every `"value"` that it holds is replaced (the prompt of
 * the callback too, which is no secret and does no harm).
 */
const CALLBACK_VALUE = new RegExp(
  `(\\\\?["']value\\\\?["']\\s*:\\s*)(${QUOTED_VALUE})`,
  'gi'
);

/** A bearer value wherever it appears. */
const BEARER_VALUE =
  /\b(bearer)\s+[A-Za-z0-9\-._~+/]{8}[A-Za-z0-9\-._~+/]*=*/gi;

/** `Basic` and a base64 text: replaced when the text decodes to a user name and a password (see {@link replaceBasicValue}). */
const BASIC_VALUE = /\b(basic)\s+([A-Za-z0-9+/]{8,}={0,2})/gi;

/**
 * The value that follows `Basic`, when it is the base64 of `user:password`: a
 * word that follows the word `Basic` (`Basic authentication`) decodes to bytes
 * that are no login.
 * @param {string} match what was found
 * @param {string} scheme `Basic`, as it was written
 * @param {string} encoded the base64 text
 * @returns {string} the text to put in its place
 */
function replaceBasicValue(
  match: string,
  scheme: string,
  encoded: string
): string {
  const login = Buffer.from(encoded, 'base64').toString('latin1');
  return login.includes(':') && !hasControlCharacter(login)
    ? `${scheme} ${REDACTED}`
    : match;
}

/** Whether a text holds a control character (a login does not). */
function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

/** A PEM private key, up to its end line or the end of the text. */
const PRIVATE_KEY =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;

/** The shortest part, from `eyJ` on, that is the header of a JSON web token. */
const MIN_TOKEN_HEADER_LENGTH = 'eyJ'.length + 4;

/** The shortest part that can be the payload of a JSON web token. */
const MIN_TOKEN_PART_LENGTH = 4;

/** A run of the characters that a JSON web token is made of, dots included. */
const TOKEN_RUN = /[A-Za-z0-9_.-]+/g;

/**
 * Whether the text decodes (base64url) as a JSON object, as the header of a
 * token does. It decides about a token that something sticks to (`kid-eyJ...`):
 * a word that merely holds `eyJ` (`surveyJobsList`) does not decode as JSON.
 * @param {string} text the part that starts with `eyJ`
 * @returns {boolean} whether it is the header of a token
 */
function decodesAsJson(text: string): boolean {
  try {
    const decoded = Buffer.from(
      text.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    ).toString('utf8');
    // an object ends with a brace: most words that hold eyJ fail here, without the cost of a failed parse
    if (!decoded.trimEnd().endsWith('}')) return false;
    const value: unknown = JSON.parse(decoded);
    return value !== null && typeof value === 'object';
  } catch {
    return false;
  }
}

/**
 * Replaces the JSON web tokens in a text: three parts (or two) of base64url
 * characters, the first starting with `eyJ`; something may be stuck to it
 * (`kid-eyJ...`), which stays when the header decodes as JSON. It reads the text
 * as maximal runs of token characters and looks at each run once, so that a run
 * of `eyJ` or of dots costs no more than any other text.
 * @param {string} text the text
 * @param {(value: string) => void} onSecret told every token that is replaced
 * @returns {string} the text with the tokens replaced
 */
function redactJsonWebTokens(
  text: string,
  onSecret?: (value: string) => void
): string {
  return text.replace(TOKEN_RUN, (run) => {
    if (run.length < 12 || !run.includes('eyJ')) return run;
    const parts = run.split('.');
    const written: string[] = [];
    let changed = false;
    for (let index = 0; index < parts.length;) {
      const part = parts[index];
      const at = part.indexOf('eyJ');
      if (
        at !== -1 &&
        index + 1 < parts.length &&
        // the parts of a run hold letters, digits, `_` and `-` only (see TOKEN_RUN): their length is all that is asked
        part.length - at >= MIN_TOKEN_HEADER_LENGTH &&
        parts[index + 1].length >= MIN_TOKEN_PART_LENGTH &&
        (at === 0 || decodesAsJson(part.slice(at)))
      ) {
        // a third part follows, empty or not, as in `header.payload.` of an unsecured token
        written.push(`${part.slice(0, at)}${REDACTED}`);
        const length = index + 2 < parts.length ? 3 : 2;
        onSecret?.(
          parts
            .slice(index, index + length)
            .join('.')
            .slice(at)
        );
        index += length;
        changed = true;
      } else {
        written.push(part);
        index++;
      }
    }
    return changed ? written.join('.') : run;
  });
}

/** The begin line and the end line of a PEM private key. */
const PRIVATE_KEY_BEGIN = /-----BEGIN [A-Z ]{0,32}PRIVATE KEY-----/g;
const PRIVATE_KEY_END = /-----END [A-Z ]{0,32}PRIVATE KEY-----/g;

/**
 * One thing that may stand between the begin line and the key: blanks, a line
 * break written as `\n`, or a header of an encrypted key with its value. They are
 * read one after the other and none is read again, so that no text takes more
 * than its length.
 */
const BEFORE_THE_KEY =
  /\s+|\\[rn]|(?:Proc-Type|DEK-Info):[ \t]*[A-Za-z0-9,-]*/y;

/** The start of the key itself. */
const KEY_CONTENT = /[A-Za-z0-9+/]{16}/y;

/**
 * Replaces the PEM private keys of a text: from a begin line that the key follows
 * to the end line, or to the end of the text when there is none. A text that only
 * names the begin line (a script that takes it off) holds none.
 * @param {string} text the text
 * @param {(value: string) => void} onSecret told the content of every key that is replaced
 * @returns {string} the text with the keys replaced
 */
function redactPrivateKeys(
  text: string,
  onSecret: (value: string) => void
): string {
  let written = '';
  let kept = 0;
  PRIVATE_KEY_BEGIN.lastIndex = 0;
  for (
    let begin = PRIVATE_KEY_BEGIN.exec(text);
    begin;
    begin = PRIVATE_KEY_BEGIN.exec(text)
  ) {
    let at = PRIVATE_KEY_BEGIN.lastIndex;
    BEFORE_THE_KEY.lastIndex = at;
    while (BEFORE_THE_KEY.test(text)) at = BEFORE_THE_KEY.lastIndex;
    KEY_CONTENT.lastIndex = at;
    if (!KEY_CONTENT.test(text)) continue;
    PRIVATE_KEY_END.lastIndex = at;
    const end = PRIVATE_KEY_END.exec(text);
    const stop = end ? PRIVATE_KEY_END.lastIndex : text.length;
    onSecret(text.slice(at, end ? end.index : stop).trim());
    written += text.slice(kept, begin.index) + REDACTED;
    kept = stop;
    PRIVATE_KEY_BEGIN.lastIndex = stop;
  }
  return written + text.slice(kept);
}

/** The password of the user info of a URL, wherever the URL stands in a text. */
const URL_PASSWORD =
  /\b([a-z][a-z0-9+.-]{0,31}:\/\/[^\s/?#:@'"<>]{0,256}:)([^\s/?#@'"<>]{1,256})@/gi;

/** What stands for a value that is filled in later (`&{esv.name}`, `${NAME}`, `{password}`): no value. */
const PLACEHOLDER = /^[&$]?\{[^{}]*\}$/;

/**
 * Replaces what is a credential by its shape alone, whatever it is called and
 * wherever it stands: a PEM private key, a JSON web token, a `Basic` login and
 * the password of a URL. A text that holds none of these is returned as it is,
 * which {@link redactCredentials}, that also reads names, does not promise.
 * @param {string} text the text
 * @param {(value: string) => void} onSecret told every value that is replaced
 * @returns {string} the text with these values replaced
 */
export function redactByShape(
  text: string,
  onSecret: (value: string) => void = () => {}
): string {
  return redactJsonWebTokens(
    redactPrivateKeys(text, onSecret)
      .replace(BASIC_VALUE, (match, scheme: string, encoded: string) => {
        const written = replaceBasicValue(match, scheme, encoded);
        if (written !== match) {
          const login = Buffer.from(encoded, 'base64').toString('utf8');
          onSecret(encoded);
          onSecret(login.slice(login.indexOf(':') + 1));
        }
        return written;
      })
      .replace(URL_PASSWORD, (match, start: string, password: string) => {
        if (PLACEHOLDER.test(password)) return match;
        onSecret(password);
        return `${start}${REDACTED}@`;
      }),
    onSecret
  );
}

/** A quoted member of a JSON text and the start of its value, also as a text in a string writes it. */
const QUOTED_MEMBER =
  /\\?["']([A-Za-z0-9_.-]{1,64})\\?["']\s*:\s*\\?["'](?!\\?["'])/g;

/**
 * Whether a text holds a member of a JSON text whose name is sensitive and whose
 * value is a text: `"password":"..."`. A sentence that names a password is none.
 * @param {string} text the text
 * @returns {boolean} true if it does
 */
export function holdsSecretMember(text: string): boolean {
  for (const match of text.matchAll(QUOTED_MEMBER)) {
    if (isSensitiveName(match[1])) return true;
  }
  return false;
}

/**
 * Replaces the sensitive values that the text of an error may contain: values of
 * sensitive names (`password=...`, `"access_token":"..."`, `Authorization:
 * Bearer ...`), bearer values, JSON web tokens, the sensitive values of a URL
 * (see {@link scrubUrls}) and private keys. The messages of the library state
 * facts, but an error nested in them may echo a request or a response.
 *
 * Every step is linear in the length of the text.
 * @param {string} text the text of an error
 * @returns {string} the text with the values replaced by a placeholder
 */
export function redactCredentials(text: string): string {
  try {
    return redactAll(text);
  } catch {
    // a step that fails (an expression runs out of the stack of the engine on a text of many
    // megabytes) never passes the text on as it is
    return REDACTED;
  }
}

function redactAll(text: string): string {
  const redacted = redactJsonWebTokens(
    scrubUrls(text.replace(PRIVATE_KEY, REDACTED))
      .replace(BEARER_VALUE, `$1 ${REDACTED}`)
      .replace(BASIC_VALUE, replaceBasicValue)
  )
    .replace(
      NAMED_VALUE,
      (_match, name: string, separator: string, value: string) => {
        // a value in quotes keeps them (also the quotes that a JSON text inside a string writes
        // as a backslash and a quote), so that a JSON text stays JSON
        const quote = value.startsWith('\\"')
          ? '\\"'
          : value[0] === '"' || value[0] === "'"
            ? value[0]
            : '';
        return `${name}${separator}${quote}${REDACTED}${quote}`;
      }
    )
    .replace(
      FLAG_VALUE,
      (_match, flag: string, gap: string) => `${flag}${gap}${REDACTED}`
    )
    .replace(CALLBACK_INPUT, replaceQuotedValue);
  // asked once for the whole text: a text with a password callback has every `value` replaced
  return PASSWORD_CALLBACK.test(redacted)
    ? redacted.replace(CALLBACK_VALUE, replaceQuotedValue)
    : redacted;
}

/** A value in quotes replaced, with the quotes it had. */
function replaceQuotedValue(
  _match: string,
  prefix: string,
  value: string
): string {
  const quote = value.startsWith('\\"')
    ? '\\"'
    : value[0] === '"' || value[0] === "'"
      ? value[0]
      : '';
  return `${prefix}${quote}${REDACTED}${quote}`;
}
