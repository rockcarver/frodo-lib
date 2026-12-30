/**
 * What counts as a credential in a request, and how a copy of it that is meant
 * to be read by a person is made safe.
 *
 * The names, the shapes and the places that say what is a secret are in
 * `utils/secrets`, and every place that prints or records a request uses them:
 * the curl lines of `curlirize` (`api/BaseApi.ts`) and the recordings of the
 * tests (`utils/PollyUtils.ts`). A key set, and the key of a remote connector
 * server, are credentials that a name alone does not say (see
 * `holdsSecretKeySet` and `hideByPlace`).
 */
import { holdsSecretKeySet } from './secrets/KeySets';
import {
  AUTHORIZATION_HEADERS,
  COOKIE_HEADERS,
  normalizeName,
  NUMBERED_SECRET_NAME,
  SECRET_NAME_ENDINGS,
  SENSITIVE_FIELD_NAMES,
  SENSITIVE_FORM_FIELD_NAMES,
  SENSITIVE_HEADER_NAMES,
} from './secrets/SecretNames';
import { SECRET_ENTRY_MEMBERS } from './secrets/SecretPlaces';
import {
  BASIC_VALUE,
  BEARER_VALUE,
  BEFORE_THE_KEY,
  BRACED_PLACEHOLDER,
  CALLBACK_INPUT,
  CALLBACK_VALUE,
  ENCODED_PARAMETER,
  ENCODED_VALUE_END,
  FLAG_VALUE,
  JWK_MEMBER_IN_TEXT,
  KEY_CONTENT,
  LATER_PARAMETER,
  MIN_TOKEN_HEADER_LENGTH,
  MIN_TOKEN_PART_LENGTH,
  NAMED_VALUE,
  PASSWORD_CALLBACK,
  PASSWORD_CALLBACK_TYPE,
  PEM_IN_BASE64,
  PRINTED_AUTHORIZATION_SCHEME,
  PRIVATE_KEY,
  PRIVATE_KEY_BEGIN,
  PRIVATE_KEY_END,
  SESSION_VALUE,
  TOKEN_RUN,
  UNBROKEN_AFTER_REDACTED,
  URL_PASSWORD,
} from './secrets/SecretShapes';

export { holdsSecretKeySet };
export {
  ADDED_SECRET_MEMBER_NAMES,
  normalizeName,
  SECRET_MEMBER_NAMES,
  SECRET_NAME_ENDINGS,
  SENSITIVE_FIELD_NAMES,
  SENSITIVE_HEADER_NAMES,
} from './secrets/SecretNames';

/** The text that takes the place of a value that must not be printed. */
export const REDACTED = '<redacted>';

/**
 * Whether a normalized name ends in one of the words of a secret.
 * @param {string} key a name, as {@link normalizeName} writes it
 * @returns {boolean} true if the name is the name of a secret
 */
function endsInSecretWord(key: string): boolean {
  return (
    SECRET_NAME_ENDINGS.some((ending) => key.endsWith(ending)) ||
    NUMBERED_SECRET_NAME.test(key)
  );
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
  if (COOKIE_HEADERS.has(lower)) {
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
  if (AUTHORIZATION_HEADERS.has(lower)) {
    const scheme = PRINTED_AUTHORIZATION_SCHEME.exec(text);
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
 * A parameter of a URL that the URL holds percent-encoded is read as well (see
 * {@link redactEncodedParameters}). Everything else is kept as it is, also a URL
 * that cannot be parsed.
 * @param {string} url the URL, absolute or relative
 * @param {ParameterRules} rules Optional. Which parameters are credentials
 * @returns {string} the URL to print
 */
export function redactUrl(
  url: string,
  rules: ParameterRules = PARAMETER_RULES
): string {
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
  const redactPart = (part: string) =>
    redactForm(part, undefined, rules).data as string;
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
    typeof value.type === 'string' && PASSWORD_CALLBACK_TYPE.test(value.type)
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
 * Whether the value of a parameter of a URL or a form is a credential.
 * @param {string} field the name of the parameter, decoded and in lower case
 * @returns {boolean} true if its value must not be printed
 */
export function isSecretParameterName(field: string): boolean {
  return (
    isSensitiveFieldName(field) || SENSITIVE_FORM_FIELD_NAMES.includes(field)
  );
}

/** Which parameters of a URL or a form are credentials. */
export type ParameterRules = {
  /** whether the value of a parameter of that name, decoded and in lower case, is one */
  isSecretName: (field: string) => boolean;
  /** whether a parameter that stands percent-encoded inside a value is read too */
  encoded: boolean;
};

const PARAMETER_RULES: ParameterRules = {
  isSecretName: isSecretParameterName,
  encoded: true,
};

/**
 * Replaces the values of the sensitive parameters that a text holds percent-encoded, as the URL of a redirect does that another
 * URL carries (`goto=%2Fcb%3Fcode%3Dabc`), also encoded again. Each value is replaced up to the next `&` or `#` that is encoded
 * as often or less often. The time grows with the length of the text: a value that was read is not read again.
 * @param {string} text the text
 * @param {(field: string) => boolean} isSecretName Optional. Whether the value of a parameter of that name, in lower case, is a credential. Default: {@link isSecretParameterName}
 * @param {(value: string, name: string) => void} onSecret told every value that is replaced, as it is written and decoded once, with the name of its parameter
 * @returns {string} the text with these values replaced
 */
export function redactEncodedParameters(
  text: string,
  isSecretName: (field: string) => boolean = isSecretParameterName,
  onSecret?: (value: string, name: string) => void
): string {
  if (!text.includes('%')) return text;
  let written = '';
  let kept = 0;
  const start = new RegExp(ENCODED_PARAMETER);
  for (let found = start.exec(text); found; found = start.exec(text)) {
    const [, repeated, name] = found;
    if (!isSecretName(name.toLowerCase())) continue;
    const from = start.lastIndex;
    const stop = new RegExp(ENCODED_VALUE_END[repeated.length / 2]);
    stop.lastIndex = from;
    const to = stop.exec(text)?.index ?? text.length;
    if (to === from) continue;
    const value = text.slice(from, to);
    onSecret?.(value, name);
    onSecret?.(decode(value), name);
    written += text.slice(kept, from) + REDACTED;
    kept = to;
    start.lastIndex = to;
  }
  return written + text.slice(kept);
}

/** `<redacted>` for a PEM file in base64 that holds a private key, the text itself for one that holds none. */
function replacePemInBase64(
  encoded: string,
  onSecret?: (value: string) => void
): string {
  if (
    !Buffer.from(encoded, 'base64').toString('latin1').includes('PRIVATE KEY')
  ) {
    return encoded;
  }
  onSecret?.(encoded);
  return REDACTED;
}

/**
 * Replaces the values of the sensitive names of a form-encoded text (a body, the
 * query of a URL).
 * @param {string} data the text
 * @param {(value: string) => void} onSecret told every value that is replaced, as it is written and decoded
 * @param {ParameterRules} rules Optional. Which parameters are credentials
 * @returns {RedactedBody} the text and whether it held a credential
 */
export function redactForm(
  data: string,
  onSecret?: (value: string) => void,
  { isSecretName, encoded }: ParameterRules = PARAMETER_RULES
): RedactedBody {
  let found = false;
  let redacted = data.replace(
    /(^|&)([^=&]+)=([^&]*)/g,
    (match, separator: string, name: string, value: string) => {
      const field = decode(name).toLowerCase();
      if (
        value !== '' &&
        // the name of a field of a form has no blank in it (a text that holds a sentence before
        // the equals sign is no form, and a name that ends in a word of a secret would match it)
        !/\s/.test(name) &&
        isSecretName(field)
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
  if (encoded) {
    redacted = redactEncodedParameters(redacted, isSecretName, (value) => {
      found = true;
      onSecret?.(value);
    });
  }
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

/**
 * Replaces the PEM private keys of a text: from a begin line that the key follows
 * to the end line, or to the end of the text when there is none. A text that only
 * names the begin line (a script that takes it off) holds none.
 * @param {string} text the text
 * @param {(value: string) => void} onSecret told the content of every key that is replaced
 * @param {string} mask Optional. What stands in the place of a key. Default: `<redacted>`
 * @returns {string} the text with the keys replaced
 */
export function redactPrivateKeys(
  text: string,
  onSecret: (value: string) => void = () => {},
  mask: string = REDACTED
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
    written += text.slice(kept, begin.index) + mask;
    kept = stop;
    PRIVATE_KEY_BEGIN.lastIndex = stop;
  }
  return written + text.slice(kept);
}

/**
 * Whether a text holds a PEM private key: a begin line that the key follows. A
 * text that only names the begin line holds none.
 * @param {string} text the text
 * @returns {boolean} true if it does
 */
export function holdsPemPrivateKey(text: string): boolean {
  let found = false;
  redactPrivateKeys(text, () => {
    found = true;
  });
  return found;
}

/**
 * Replaces every private key, from its begin line to its end line or the end of
 * the text, and every JSON web token. For a text from which single values are
 * replaced next, which could cut such a credential so that no rule knows the rest
 * of it.
 * @param {string} text the text
 * @returns {string} the text with the keys and tokens replaced
 */
export function redactKeysAndTokens(text: string): string {
  return redactJsonWebTokens(text.replace(PRIVATE_KEY, REDACTED));
}

/**
 * Replaces the password of every URL that stands in a text
 * (`https://user:<redacted>@host`).
 * @param {string} text the text
 * @param {(value: string) => void} onSecret told every password that is replaced
 * @returns {string} the text with these passwords replaced
 */
export function redactUrlPasswords(
  text: string,
  onSecret: (value: string) => void = () => {}
): string {
  return text.replace(
    URL_PASSWORD,
    (match, start: string, password: string) => {
      if (BRACED_PLACEHOLDER.test(password)) return match;
      onSecret(password);
      return `${start}${REDACTED}@`;
    }
  );
}

/**
 * Replaces what is a credential by its shape alone, whatever it is called and
 * wherever it stands: a PEM private key (also in base64), a private member of a
 * JSON Web Key, a session value, a JSON web token, a `Basic` login, the password
 * of a URL, and the value of a sensitive parameter that stands percent-encoded in
 * a URL. A text that holds none of these is returned as it is, which
 * {@link redactCredentials}, that also reads names, does not promise.
 * @param {string} text the text
 * @param {(value: string) => void} onSecret told every value that is replaced
 * @returns {string} the text with these values replaced
 */
export function redactByShape(
  text: string,
  onSecret: (value: string) => void = () => {}
): string {
  // a parameter is replaced by its name before anything inside it is replaced by its shape
  const shaped = redactEncodedParameters(
    redactPrivateKeys(text, onSecret),
    isSecretParameterName,
    onSecret
  )
    .replace(SESSION_VALUE, (value) => {
      onSecret(value);
      return REDACTED;
    })
    .replace(JWK_MEMBER_IN_TEXT, (match, start: string) => {
      onSecret(match.slice(start.length));
      return `${start}${REDACTED}`;
    })
    .replace(PEM_IN_BASE64, (value) => replacePemInBase64(value, onSecret));
  return redactJsonWebTokens(
    redactUrlPasswords(
      shaped.replace(BASIC_VALUE, (match, scheme: string, encoded: string) => {
        const written = replaceBasicValue(match, scheme, encoded);
        if (written !== match) {
          const login = Buffer.from(encoded, 'base64').toString('utf8');
          onSecret(encoded);
          onSecret(login.slice(login.indexOf(':') + 1));
        }
        return written;
      }),
      onSecret
    ),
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
  // the rules that read the parameters of a URL come first: a value that a shape rule replaces inside a URL or inside one of
  // its parameters must not keep them from reading the rest
  const read = redactEncodedParameters(
    scrubUrls(text.replace(PRIVATE_KEY, REDACTED))
  );
  const redacted = redactJsonWebTokens(
    read
      .replace(SESSION_VALUE, REDACTED)
      .replace(JWK_MEMBER_IN_TEXT, `$1${REDACTED}`)
      .replace(PEM_IN_BASE64, (value) => replacePemInBase64(value))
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
  return redactParametersAfterRedacted(
    PASSWORD_CALLBACK.test(redacted)
      ? redacted.replace(CALLBACK_VALUE, replaceQuotedValue)
      : redacted
  );
}

/**
 * Replaces the sensitive parameters that follow, in one unbroken text, a
 * {@link REDACTED} that a rule wrote, in this call or an earlier one: a URL is read up to
 * an angle bracket only, so the parameters after a replaced value of a URL would
 * be read by no rule that knows the names of parameters. It only replaces more.
 * @param {string} text the text
 * @returns {string} the text with these values replaced
 */
function redactParametersAfterRedacted(text: string): string {
  if (!text.includes(REDACTED)) return text;
  return text.replace(
    UNBROKEN_AFTER_REDACTED,
    (_match, placeholder: string, rest: string) =>
      placeholder +
      rest.replace(LATER_PARAMETER, (match, start: string, name: string) =>
        isSecretParameterName(decode(name).toLowerCase())
          ? `${start}${REDACTED}`
          : match
      )
  );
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
