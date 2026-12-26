/**
 * What is written of a request and of the answer to a request that failed: by
 * the curl output of the request layer (`api/BaseApi.ts`), and, for the values
 * that an answer repeats, by the messages of the errors of the library. It is
 * masked by the rules of the view of an error (`ErrorSerializationUtils.ts`),
 * with one difference: what holds no credential is written as it is, byte for
 * byte, so that a command can still be run and an answer can still be read.
 *
 * - Masked in a request are the values whose names say that they are
 *   credentials, in the body and in the URL, what is one by its shape (a private
 *   key, a token, a `Basic` login, the password of a URL), a key set that holds
 *   private or secret key material, and, on the {@link SECRET_ENDPOINTS}, every
 *   member that holds a value.
 * - A request with a value that is a credential by its name or its place holds
 *   a credential. Its answer is written as the view of an error writes it, and
 *   no value of the request is left in it, in any of the ways it may be written
 *   (as it is, in base64 or decoded, escaped), also not a part of it of at least
 *   {@link PART_LENGTH} characters.
 * - In the answer to any other request only what is a credential in itself is
 *   replaced, and the credentials that the request was sent with.
 * - In every answer the values at members that hold a secret are replaced, by
 *   the names and the rules of a request body and by the names that the pulls
 *   take for secrets ({@link SECRET_MEMBER_NAMES}): an answer can hold what the
 *   tenant stores. What is deeper than the walk reads is written as
 *   `[Truncated]`, and an answer that a walk would not end for (one that holds
 *   itself, which no parsed JSON does) is not written.
 *   `error.response.data` stays as the server sent it.
 */
import axios from 'axios';
import {
  answerBodyOf,
  describeError,
  describeErrorText,
  describeResponseHeaders,
  isNameOfSecret,
  MAX_STRUCTURED_TEXT,
  readAnswerWith,
  redactStructure,
  type StructureRules,
} from './ErrorSerializationUtils';
import {
  AUTHORIZATION_HEADERS,
  endsInPassword,
  REQUEST_COOKIE_HEADER,
} from './secrets/SecretNames';
import { SECRET_ENDPOINTS } from './secrets/SecretPlaces';
import { CREDENTIALS_NAME, HEADER_PLACEHOLDER } from './secrets/SecretShapes';
import {
  holdsSecretMember,
  isSensitiveFieldName,
  isSensitiveHeaderName,
  isSensitiveName,
  normalizeName,
  redactByShape,
  redactCredentials,
  REDACTED,
  redactForm,
  redactHeaderValue,
  redactKeysAndTokens,
  redactUrl,
  SECRET_MEMBER_NAMES,
  SENSITIVE_HEADER_NAMES,
} from './SensitiveDataUtils';

export { SECRET_ENDPOINTS };

/** How many characters of a longer value are enough to know it in an answer. */
export const PART_LENGTH = 12;

/** A value of at least this length is known wherever it stands, a shorter one where it stands alone. */
export const WHOLE_LENGTH = 8;

/** What stands for something that could not be read, and is therefore not written. */
const NOT_PRINTED = '<not printed>';

/** How many JSON texts inside texts of a body are read. */
const MAX_TEXTS_IN_TEXTS = 4;

/**
 * The most objects and lists that an answer is walked as, one that stands at several places counted at each, and with
 * them the places of a list that hold nothing.
 */
const MAX_OBJECTS_OF_AN_ANSWER = 1_000_000;

/**
 * A member that a sentence quotes as JSON writes it, `"key":"..."` or `"key":1`, also as a text in a string writes
 * it. The loops are unrolled, so that a long value does not run the stack of the engine out.
 */
const QUOTED_PAIR =
  /(\\?["']([A-Za-z0-9_.-]{1,64})\\?["']\s*:\s*)("[^"\\]*(?:\\[\s\S][^"\\]*)*"?|'[^'\\]*(?:\\[\s\S][^'\\]*)*'?|\\"[^"\\]*(?:\\(?!")[^"\\]*)*(?:\\")?|-?\d[\d.eE+-]*)/g;

/**
 * The members that hold the value in an object that stands under a sensitive name:
 * the wrappers of configuration (`{"inherited":false,"value":"..."}`,
 * `{"$crypto":{...}}`, `{"$string":"..."}`) and the values of a property of a schema.
 * The other members of such an object describe something (an attribute mapping, a
 * section of settings) and are read by their own names.
 */
const VALUE_MEMBERS = [
  'value',
  'values',
  '$crypto',
  '$string',
  '$base64',
  'default',
  'enum',
  'const',
  'example',
  'examples',
];

/** A form of a few short names: `a=1&b=2`. */
const FORM = /^[\w.[\]%-]{1,64}=(?!=)[^\s&]+(?:&[\w.[\]%-]{1,64}=[^\s&]*)*$/;

/** A text that is one URL. */
const URL_TEXT = /^[a-z][a-z0-9+.-]*:\/\/\S+$/i;

/** A URL whose password is filled in later. */
const URL_WITH_PLACEHOLDER = /:[&$]?\{[^{}]*\}@/;

const HEADER_NAMES = new Set(SENSITIVE_HEADER_NAMES.map(normalizeName));

type Walk = {
  /** whether anything was replaced */
  found: boolean;
  /** whether a value was replaced because of its name or its place */
  named: boolean;
  /** the values that were replaced */
  values: Set<string>;
  secretEndpoint: boolean;
  /** every text is read for the names of credentials too: the request holds one */
  thorough: boolean;
  /** the body is an answer: the names that the pulls take for secrets are sensitive too */
  answer?: boolean;
};

/** A request body as it may be written. */
export type MaskedBody = {
  /** the body to write, the value that was passed in when nothing in it is a credential */
  data: unknown;
  /** whether anything was replaced */
  found: boolean;
  /** whether a value was replaced because of its name or its place: the request holds a credential */
  named: boolean;
  /** the values that were replaced */
  values: string[];
};

/** What a request holds that no output may show. */
export type RequestSecrets = { secretBearing: boolean; values: string[] };

/** How the answer to a failed request is written. */
export type AnswerMasking = {
  /** a `reason`, `message`, `error` or `error_description` of the answer */
  text: (value: unknown) => string;
  /** the headers of the answer; the same object when nothing in them is a credential */
  headers: (headers: unknown) => unknown;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

/** Whether there is a text or a number anywhere in a value: `null`, booleans and empty lists hold nothing. */
function holdsValue(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return value !== '';
  if (typeof value === 'number') return true;
  if (!isObject(value)) return false;
  return (
    depth > 64 ||
    Object.values(value).some((item) => holdsValue(item, depth + 1))
  );
}

/** The members of a key that are no secret: the type of the key, what it is for, and its public parts. */
const PUBLIC_KEY_MEMBERS: ReadonlySet<string> = new Set(
  'kty use key_ops alg kid crv n e x y pub x5c x5t x5t#S256 x5u'.split(' ')
);

/** Adds every text and number of a value that is replaced, without what stands at a name of `skip`. */
function collect(
  value: unknown,
  into: Set<string>,
  depth = 0,
  skip?: ReadonlySet<string>
): void {
  if (typeof value === 'string' || typeof value === 'number') {
    if (value !== '' && value !== REDACTED) into.add(String(value));
  } else if (isObject(value) && depth <= 64) {
    for (const [name, item] of Object.entries(value)) {
      if (!skip?.has(name)) collect(item, into, depth + 1, skip);
    }
  }
}

/**
 * Whether a URL is one of the {@link SECRET_ENDPOINTS}.
 * @param {string} url the URL, with or without host and query
 * @returns {boolean} true if it is
 */
export function isSecretEndpoint(url: string): boolean {
  return SECRET_ENDPOINTS.some((endpoint) => endpoint.test(url));
}

/** Whether an object is a patch operation on a sensitive field: `{"op":"replace","path":"/password",...}`. */
function isPatchOfSecret(value: Record<string, unknown>): boolean {
  return (
    (typeof value.op === 'string' || typeof value.operation === 'string') &&
    (isNameOfSecret(value.path) || isNameOfSecret(value.field))
  );
}

/** Whether a value is only the name of a value that is filled in later. */
function isPlaceholder(value: unknown): boolean {
  return typeof value === 'string' && HEADER_PLACEHOLDER.test(value);
}

/**
 * What stands for the value of the sensitive name `name`, or, without a name, for
 * a value that a name beside it says is a secret, which is replaced whole.
 */
function replaceValue(
  walk: Walk,
  rules: StructureRules,
  value: unknown,
  name?: string
): unknown {
  if (!holdsValue(value)) return value;
  if (name === undefined) return hide(walk, value);
  if (!isObject(value)) {
    // a header of a request template names the value it is filled with
    return !isSensitiveFieldName(name) && isPlaceholder(value)
      ? value
      : hide(walk, value);
  }
  if (Array.isArray(value)) {
    return value.every((item) => !isObject(item))
      ? value.map((item) => (holdsValue(item) ? hide(walk, item) : item))
      : hide(walk, value);
  }
  // what `credentials` holds is one, whatever its members are called
  if (CREDENTIALS_NAME.test(normalizeName(name))) return hide(walk, value);
  const written = redactStructure(value, rules, 1) as Record<string, unknown>;
  for (const member of VALUE_MEMBERS) {
    if (
      Object.hasOwn(value, member) &&
      holdsValue(value[member]) &&
      !isPlaceholder(value[member])
    ) {
      written[member] = hide(walk, value[member]);
    }
  }
  return written;
}

/** Records that a value is replaced because of its name or its place. */
function record(walk: Walk, value: unknown): void {
  collect(value, walk.values);
  walk.found = true;
  walk.named = true;
}

function hide(walk: Walk, value: unknown): string {
  if (value !== REDACTED) record(walk, value);
  return REDACTED;
}

/** The rules of {@link redactStructure} for the body of a request. */
function rulesOf(walk: Walk, nesting: number): StructureRules {
  const rules: StructureRules = {
    prepare: (value) => value,
    replace: (value, name) => replaceValue(walk, rules, value, name),
    // a header and its value as a list of two: a list of names of headers is none
    namesNext: (previous, list) =>
      list.length === 2 &&
      typeof previous === 'string' &&
      HEADER_NAMES.has(normalizeName(previous)) &&
      !/^[A-Za-z-]*$/.test(String(list[1])),
    alsoNamed: (value) => walk.secretEndpoint || isPatchOfSecret(value),
    alsoSensitive: (name) =>
      !!walk.answer && SECRET_MEMBER_NAMES.has(normalizeName(name)),
    text: (value) => maskText(value, walk, nesting),
    // in an answer, what is too deep to be read is not written
    truncated: () => {
      if (walk.answer) walk.found = true;
    },
    // of a set that is an object, what is public is no value of the request: an answer that
    // names the algorithm or the type of the key stays readable
    replaceKeySet: (value) => {
      collect(value, walk.values, 0, PUBLIC_KEY_MEMBERS);
      walk.found = true;
      walk.named = true;
      return REDACTED;
    },
  };
  return rules;
}

/** A JSON text read, `undefined` when it is none. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** A string member of a body as it may be written. */
function maskText(text: string, walk: Walk, nesting: number): string {
  if (
    nesting < MAX_TEXTS_IN_TEXTS &&
    text.length <= MAX_STRUCTURED_TEXT &&
    /^\s*[{[]/.test(text)
  ) {
    const inner = parseJson(text);
    if (isObject(inner)) {
      const own: Walk = { ...walk, found: false };
      const written = redactStructure(inner, rulesOf(own, nesting + 1));
      if (!own.found) return text;
      walk.found = true;
      walk.named ||= own.named;
      return JSON.stringify(written);
    }
  }
  let written = redactByShape(text, (value) => walk.values.add(value));
  if (FORM.test(written)) {
    written = redactForm(written, (value) => record(walk, value))
      .data as string;
  } else if (URL_TEXT.test(written) && !URL_WITH_PLACEHOLDER.test(written)) {
    written = redactUrl(written);
  }
  if (walk.thorough || holdsSecretMember(written)) {
    written = redactCredentials(written);
  }
  if (walk.answer) written = hideQuotedMembers(written);
  if (written !== text) walk.found = true;
  return written;
}

/**
 * The quoted members of a sentence whose names say that they hold a secret, with their values replaced: the names of
 * the walk, the ones that the pulls take for secrets included, of which the rules for a text do not know all. A
 * reference stays.
 */
function hideQuotedMembers(text: string): string {
  return text.replace(
    QUOTED_PAIR,
    (match: string, start: string, name: string, value: string) => {
      if (
        !isSensitiveName(name) &&
        !SECRET_MEMBER_NAMES.has(normalizeName(name))
      ) {
        return match;
      }
      const quote = /^(?:\\?["'])?/.exec(value)[0];
      const end =
        quote && value.length > quote.length && value.endsWith(quote)
          ? value.length - quote.length
          : value.length;
      const inner = value.slice(quote.length, end);
      if (
        inner === '' ||
        inner === REDACTED ||
        HEADER_PLACEHOLDER.test(inner)
      ) {
        return match;
      }
      return `${start}${quote || '"'}${REDACTED}${quote || '"'}`;
    }
  );
}

function readBody(data: unknown, walk: Walk): MaskedBody {
  const done = (written: unknown): MaskedBody => ({
    // a body without a credential is the very body that was passed in
    data: walk.found ? written : data,
    found: walk.found,
    named: walk.named,
    values: [...walk.values],
  });
  if (typeof data === 'string') {
    const start = data.trimStart()[0];
    if (start === '{' || start === '[') {
      const parsed = parseJson(data);
      if (parsed !== undefined) {
        const written = redactStructure(parsed, rulesOf(walk, 0));
        return done(walk.found ? JSON.stringify(written) : data);
      }
    }
    // a form, or some other text
    const form = redactForm(data, (value) => record(walk, value));
    // a secret endpoint takes objects: a text for one that is no form is not read
    if (walk.secretEndpoint && !FORM.test(data) && data !== '') {
      return done(hide(walk, data));
    }
    const written = redactByShape(form.data as string, (value) =>
      walk.values.add(value)
    );
    if (written !== data) walk.found = true;
    return done(written);
  }
  if (
    !isObject(data) ||
    ArrayBuffer.isView(data) ||
    data instanceof ArrayBuffer ||
    typeof (data as { pipe?: unknown }).pipe === 'function'
  ) {
    return done(data);
  }
  // what the command writes of an object is its JSON text
  let plain: unknown;
  try {
    plain = JSON.parse(JSON.stringify(data));
  } catch {
    // the command cannot be written from it either
    return done(data);
  }
  return done(redactStructure(plain, rulesOf(walk, 0)));
}

/**
 * The body of a request as the curl command may write it.
 * @param {unknown} data the body, as the client holds it
 * @param {string} url the URL of the request
 * @returns {MaskedBody} the body to write and what was replaced in it
 */
export function maskRequestBody(data: unknown, url: string = ''): MaskedBody {
  const secretEndpoint = isSecretEndpoint(url);
  const walk = (thorough: boolean): Walk => ({
    found: false,
    named: false,
    values: new Set(),
    secretEndpoint,
    thorough,
  });
  try {
    const first = readBody(data, walk(secretEndpoint));
    // a request that holds a credential has every text read for names as well
    return first.named && !secretEndpoint ? readBody(data, walk(true)) : first;
  } catch {
    return { data: NOT_PRINTED, found: true, named: true, values: [] };
  }
}

/**
 * A URL as it may be written, see {@link redactUrl} and {@link redactByShape}.
 * @param {string} url the URL
 * @returns {{ url: string, values: string[], named: boolean }} the URL to write, the values that were replaced, and
 * whether one of them was replaced because of its name or its place
 */
export function maskRequestUrl(url: string): {
  url: string;
  values: string[];
  named: boolean;
} {
  const values = new Set<string>();
  // the command writes a base URL and the URL as one text, so the user info may stand inside it
  const userInfo = /\/\/([^/?#]*)@/.exec(url)?.[1];
  if (userInfo) {
    collect(userInfo.slice(userInfo.indexOf(':') + 1), values);
  }
  const [beforeFragment, ...fragment] = url.split('#');
  const question = beforeFragment.indexOf('?');
  const query = question === -1 ? '' : beforeFragment.slice(question + 1);
  for (const part of [query, fragment.join('#')]) {
    redactForm(part, (value) => collect(value, values));
  }
  const named = values.size > 0;
  const written = redactByShape(redactUrl(url), (value) => values.add(value));
  return { url: written, values: [...values], named };
}

/**
 * The values of the credential headers that a request was sent with. A password
 * counts whatever its length; a short value of any other header (an affinity
 * cookie, a header override) is none of its own.
 */
function headerCredentials(
  headers: unknown,
  extraNames: readonly string[],
  into: Set<string>
): void {
  if (!isObject(headers)) return;
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value !== 'string' || !isSensitiveHeaderName(name, extraNames)) {
      continue;
    }
    const lower = name.toLowerCase();
    if (endsInPassword(name)) into.add(value);
    let parts = [value];
    if (lower === REQUEST_COOKIE_HEADER) {
      parts = value
        .split(';')
        .map((part) => part.slice(part.indexOf('=') + 1).trim());
    } else if (AUTHORIZATION_HEADERS.has(lower)) {
      const [scheme, ...rest] = value.split(' ');
      const credential = rest.length ? rest.join(' ').trim() : scheme;
      parts = [credential];
      if (/^basic$/i.test(scheme)) {
        const login = Buffer.from(credential, 'base64').toString('utf8');
        const password = login.slice(login.indexOf(':') + 1);
        if (password) into.add(password);
      }
    }
    for (const part of parts) {
      if (part.length >= WHOLE_LENGTH) into.add(part);
    }
  }
}

/**
 * What a request holds that its output must not show.
 * @param {unknown} config the configuration of the request
 * @param {readonly string[]} headerNames the names of the headers that are sensitive besides the shared list
 * @returns {RequestSecrets} whether its body or URL holds a credential, and the values of its credentials
 */
export function requestSecrets(
  config: unknown,
  headerNames: readonly string[] = []
): RequestSecrets {
  if (!isObject(config)) return { secretBearing: false, values: [] };
  let url: string;
  try {
    url = axios.getUri(config);
  } catch {
    url = String(config.url ?? '');
  }
  const address = maskRequestUrl(url);
  const body = maskRequestBody(config.data, url);
  const values = new Set([...address.values, ...body.values]);
  headerCredentials(config.headers, headerNames, values);
  return {
    secretBearing: body.named || address.named,
    values: [...values],
  };
}

/** The ways a value may be written in an answer. */
function formsOf(values: readonly string[]): Set<string> {
  const forms = new Set<string>();
  for (const value of values) {
    forms.add(value);
    forms.add(JSON.stringify(value).slice(1, -1));
    try {
      const encoded = encodeURIComponent(value);
      forms.add(encoded);
      forms.add(encoded.replace(/%20/g, '+'));
    } catch {
      // a lone surrogate has no encoded form
    }
    forms.add(Buffer.from(value).toString('base64'));
    // a value that is the base64 of a text is known decoded as well
    if (/^[A-Za-z0-9+/]{2,}={0,2}$/.test(value)) {
      const decoded = Buffer.from(value, 'base64').toString('utf8');
      const again = Buffer.from(decoded).toString('base64');
      if (again.replace(/=+$/, '') === value.replace(/=+$/, '')) {
        forms.add(decoded);
      }
    }
  }
  forms.delete('');
  return forms;
}

/** Every part of {@link PART_LENGTH} characters of a text, the one at each place. */
function partsOf(text: string): string[] {
  return Array.from(
    { length: Math.max(0, text.length - PART_LENGTH + 1) },
    (_item, at) => text.slice(at, at + PART_LENGTH)
  );
}

/** What is looked for at each place of a text: the short values by their length, and the parts of the longer ones. */
type Search = { short: Map<number, Set<string>>; parts: Set<string> };

function searchFor(values: readonly string[]): Search {
  const search: Search = { short: new Map(), parts: new Set() };
  for (const form of formsOf(values)) {
    if (form.length <= PART_LENGTH) {
      const known = search.short.get(form.length);
      if (known) known.add(form);
      else search.short.set(form.length, new Set([form]));
      continue;
    }
    for (const part of partsOf(form)) search.parts.add(part);
  }
  return search;
}

/**
 * Makes the function that replaces the values of a request wherever a text holds
 * them, as they are, in base64 or decoded, and escaped: a value of at least
 * {@link WHOLE_LENGTH} characters wherever it stands, a shorter one where it
 * stands alone, and of a longer value also a part of at least
 * {@link PART_LENGTH} characters (an answer may cut a value). What is looked for
 * is made once, when the first text is read, so make one for all the texts of an
 * answer: each text then costs its own length, whatever the values are. Without
 * a value there is nothing to make and every text is returned as it is.
 * @param {readonly string[]} values the values
 * @returns {(text: string) => string} the text without them; the same text when it holds none
 */
export function scrubberOf(
  values: readonly string[]
): (text: string) => string {
  if (values.length === 0) return (text) => text;
  let search: Search | undefined;
  return (text) => {
    if (text === '') return text;
    const { short, parts } = (search ??= searchFor(values));
    let hidden: Uint8Array | undefined;
    const mark = (from: number, length: number) =>
      (hidden ??= new Uint8Array(text.length)).fill(1, from, from + length);
    for (const [length, known] of short) {
      for (let at = 0; at + length <= text.length; at++) {
        if (!known.has(text.slice(at, at + length))) continue;
        const alone =
          !/[A-Za-z0-9]/.test(text[at - 1] ?? '') &&
          !/[A-Za-z0-9]/.test(text[at + length] ?? '');
        if (alone || length >= WHOLE_LENGTH) mark(at, length);
      }
    }
    if (parts.size) {
      for (let at = 0; at + PART_LENGTH <= text.length; at++) {
        if (parts.has(text.slice(at, at + PART_LENGTH))) mark(at, PART_LENGTH);
      }
    }
    if (!hidden) return text;
    let result = '';
    for (let at = 0; at < text.length;) {
      if (!hidden[at]) {
        result += text[at++];
        continue;
      }
      result += REDACTED;
      while (at < text.length && hidden[at]) at++;
    }
    return result;
  };
}

/**
 * A text without the values of a request and without what is a credential by its shape. A value of the request can be a part
 * of a longer credential that the text holds (the first line of a key), and replacing it first would leave a rest that no
 * shape rule knows: so a text that holds a value of the request has its private keys and tokens replaced whole before.
 * @param {string} text the text
 * @param {(text: string) => string} scrub replaces the values of the request (see {@link scrubberOf})
 * @returns {string} the text to write
 */
function withoutValuesAndShapes(
  text: string,
  scrub: (text: string) => string
): string {
  const written = scrub(text);
  return redactByShape(
    written === text ? text : scrub(redactKeysAndTokens(text))
  );
}

/**
 * A value with `write` applied to every text and number in its lists and plain
 * objects; the same value when none changed.
 */
function mapLeaves(
  value: unknown,
  write: (leaf: string | number) => string | number,
  depth = 0
): unknown {
  if (typeof value === 'string' || typeof value === 'number') {
    return write(value);
  }
  const prototype = isObject(value) ? Object.getPrototypeOf(value) : undefined;
  if (
    depth > 64 ||
    !(
      Array.isArray(value) ||
      prototype === Object.prototype ||
      prototype === null
    )
  ) {
    return value;
  }
  let changed = false;
  const entries = Object.entries(value).map(([name, item]) => {
    const written = mapLeaves(item, write, depth + 1);
    if (written !== item) changed = true;
    return [name, written] as const;
  });
  if (!changed) return value;
  return Array.isArray(value)
    ? entries.map(([, item]) => item)
    : Object.fromEntries(entries);
}

/** The values of a request replaced in every string of a value; the same value when none changed. */
function scrubDeep(value: unknown, values: readonly string[]): unknown {
  const scrub = scrubberOf(values);
  return mapLeaves(value, (leaf) =>
    typeof leaf === 'string' ? scrub(leaf) : leaf
  );
}

/** Whether an answer is a body of members, which is walked: no text, binary data or stream. */
function isBodyOfMembers(body: unknown): body is Record<string, unknown> {
  return (
    isObject(body) &&
    !ArrayBuffer.isView(body) &&
    !(body instanceof ArrayBuffer) &&
    typeof body.pipe !== 'function'
  );
}

/**
 * Whether a walk of a value ends in a reasonable time: no object in it holds itself, and there is not more in it
 * than a walk takes (see {@link MAX_OBJECTS_OF_AN_ANSWER}). A body that is parsed from JSON holds no object twice
 * and no list with a hole; one that code built can, and each walk of the levels of such a value can double its work,
 * or go through a billion places of an empty list.
 */
function walkEnds(value: unknown): boolean {
  // the objects on the way to the one that is looked at
  const open = new Set<object>();
  const left: [object: unknown, done: boolean][] = [[value, false]];
  let count = 0;
  while (left.length) {
    const [next, done] = left.pop();
    if (!isObject(next) || ArrayBuffer.isView(next)) continue;
    if (done) {
      open.delete(next);
      continue;
    }
    if (open.has(next)) return false;
    const items = Object.values(next);
    count += 1;
    if (Array.isArray(next)) count += Math.max(0, next.length - items.length);
    if (count > MAX_OBJECTS_OF_AN_ANSWER) return false;
    open.add(next);
    left.push([next, true]);
    for (const item of items) {
      if (isObject(item)) left.push([item, false]);
    }
  }
  return true;
}

/**
 * The body of an answer with the values at members that hold a secret replaced,
 * by the walk that masks a request body, also in a JSON text inside a string,
 * and without what is too deep to be read; the body itself when there is no such
 * value.
 */
function answerWithoutSecretMembers(body: unknown, url: string): unknown {
  const walk: Walk = {
    found: false,
    named: false,
    values: new Set(),
    secretEndpoint: isSecretEndpoint(url),
    thorough: false,
    answer: true,
  };
  let written = body;
  if (typeof body === 'string') {
    written = maskText(body, walk, 0);
  } else if (isBodyOfMembers(body)) {
    written = redactStructure(body, rulesOf(walk, 0));
  }
  return walk.found ? written : body;
}

/**
 * The body of the answer to a failed request as a message of the library may say
 * it: every value of the request that the server repeats in it is replaced, in
 * any of the ways {@link scrubberOf} knows it, what is a credential by its
 * shape, for a request that holds a credential a sensitive member of a JSON text
 * in it, and in every answer the values at members that hold a secret (see
 * {@link SECRET_MEMBER_NAMES}). Nothing else changes.
 * @param {unknown} error the error of the request
 * @param {readonly string[]} headerNames the names of the headers that are sensitive besides the shared list
 * @returns {unknown} the body, the same value when nothing in it is replaced
 */
export function answerWithoutRequestValues(
  error: unknown,
  headerNames: readonly string[] = []
): unknown {
  try {
    const { config, response } = error as {
      config?: unknown;
      response?: { data?: unknown };
    };
    const request = requestSecrets(config, headerNames);
    const numbers = new Set(request.secretBearing ? request.values : []);
    const scrub = scrubberOf(request.values);
    if (isBodyOfMembers(response?.data) && !walkEnds(response.data)) {
      return { message: NOT_PRINTED };
    }
    const unrepeated = mapLeaves(response?.data, (leaf) => {
      if (typeof leaf === 'number') {
        return numbers.has(String(leaf)) ? REDACTED : leaf;
      }
      const written = withoutValuesAndShapes(leaf, scrub);
      return request.secretBearing && holdsSecretMember(written)
        ? redactCredentials(written)
        : written;
    });
    return answerWithoutSecretMembers(
      unrepeated,
      String((config as { url?: unknown } | undefined)?.url ?? '')
    );
  } catch {
    return { message: NOT_PRINTED };
  }
}

/**
 * What was made of the answer of an error that the request layer did not make,
 * with the body it was made from: an error is asked several times for its text,
 * and an answer can be long.
 */
const madeOfAnswers = new WeakMap<object, { data: unknown; body: unknown }>();

/** What may be said of the answer `data` of an error that the request layer did not make. */
function madeOfAnswer(error: object, data: unknown): unknown {
  let made = madeOfAnswers.get(error);
  if (!made || made.data !== data) {
    made = { data, body: answerWithoutRequestValues(error) };
    madeOfAnswers.set(error, made);
  }
  return made.body;
}

/**
 * The body of the answer to a failed request as any output of the library may
 * say it, whether the request layer made the error or not.
 * @param {unknown} error the error of a request
 * @returns {unknown} the body, the same value when nothing in it is replaced
 */
export function printableAnswerOf(error: unknown): unknown {
  // asked only for an error that has an answer, so `error` is an object
  return answerBodyOf(error, (data) => madeOfAnswer(error as object, data));
}

/**
 * Has every view of the error of a request say its answer as
 * {@link printableAnswerOf} does, also the view that another error writes of an
 * error that the request layer did not make. The error is not changed; one that
 * is not the error of a request is left alone.
 * @param {unknown} error the error that another error wraps
 */
export function readAnswerPrintably(error: unknown): void {
  try {
    const { name, isAxiosError } = error as {
      name?: unknown;
      isAxiosError?: unknown;
    };
    if (name !== 'AxiosError' && isAxiosError !== true) return;
  } catch {
    return;
  }
  readAnswerWith(error, () => {
    try {
      const data = (error as { response?: { data?: unknown } }).response?.data;
      return data === undefined ? data : madeOfAnswer(error as object, data);
    } catch {
      return { message: NOT_PRINTED };
    }
  });
}

/** A header that holds URLs with the sensitive values of the URLs replaced, any other as it is. */
function redactHeaderUrls(name: string, value: string): string {
  if (name === 'location' || name === 'content-location') {
    return redactUrl(value);
  }
  if (name === 'link') {
    return value.replace(
      /<([^<>]*)>/g,
      (_match, url: string) => `<${redactUrl(url)}>`
    );
  }
  if (name === 'refresh') {
    return value.replace(
      /(url\s*=\s*)([\s\S]*)$/i,
      (_match, prefix: string, url: string) => `${prefix}${redactUrl(url)}`
    );
  }
  return value;
}

/** The headers of the answer to a failed request as they may be written. */
function maskAnswerHeaders(
  headers: unknown,
  request: RequestSecrets,
  scrub: (text: string) => string,
  headerNames: readonly string[]
): unknown {
  if (!isObject(headers)) return headers;
  // the answer to a request with a credential: the short list of the view of an error
  if (request.secretBearing) {
    return mapLeaves(describeResponseHeaders(headers, headerNames), (leaf) =>
      typeof leaf === 'string' ? scrub(leaf) : leaf
    );
  }
  let changed = false;
  const entries = Object.entries(headers).map(([name, value]) => {
    const lower = name.toLowerCase();
    const mask = (item: unknown): unknown => {
      if (isSensitiveHeaderName(name, headerNames)) {
        return redactHeaderValue(name, item);
      }
      if (typeof item !== 'string') return item;
      return withoutValuesAndShapes(redactHeaderUrls(lower, item), scrub);
    };
    let written: unknown;
    if (Array.isArray(value)) {
      const items = value.map(mask);
      written = items.some((item, index) => item !== value[index])
        ? items
        : value;
    } else {
      written = mask(value);
    }
    if (written !== value) changed = true;
    return [name, written] as const;
  });
  if (!changed) return headers;
  // with the prototype of the headers that came, so that they are printed the same way
  return Object.assign(
    Object.create(Object.getPrototypeOf(headers)),
    Object.fromEntries(entries)
  );
}

/**
 * How the answer to a failed request may be written.
 * @param {unknown} config the configuration of the request
 * @param {readonly string[]} headerNames the names of the headers that are sensitive besides the shared list
 * @returns {AnswerMasking} the functions that write the answer
 */
export function maskAnswer(
  config: unknown,
  headerNames: readonly string[] = []
): AnswerMasking {
  let request: RequestSecrets | undefined;
  try {
    request = requestSecrets(config, headerNames);
  } catch {
    request = undefined;
  }
  const scrub = scrubberOf(request?.values ?? []);
  return {
    text: (value) => {
      try {
        const text = withoutValuesAndShapes(String(value), scrub);
        return request.secretBearing || holdsSecretMember(text)
          ? describeErrorText(text)
          : text;
      } catch {
        return NOT_PRINTED;
      }
    },
    headers: (headers) => {
      try {
        return maskAnswerHeaders(headers, request, scrub, headerNames);
      } catch {
        return NOT_PRINTED;
      }
    },
  };
}

/** The configurations of the requests that an error holds, itself or through its causes. */
function requestsOf(error: unknown): unknown[] {
  const configs: unknown[] = [];
  const seen = new Set<unknown>();
  const queue: unknown[] = [error];
  while (queue.length && seen.size < 50) {
    const link = queue.shift();
    if (!isObject(link) || seen.has(link)) continue;
    seen.add(link);
    if (isObject(link.config)) configs.push(link.config);
    for (const nested of [link.originalErrors, link.errors]) {
      if (Array.isArray(nested)) queue.push(...nested);
    }
    queue.push(link.cause);
  }
  return configs;
}

/**
 * An error that is not the error of the request itself, as the curl output may
 * write it: the error of a login that a request needed, for example.
 * @param {unknown} error the error
 * @param {readonly string[]} headerNames the names of the headers that are sensitive besides the shared list
 * @returns {unknown} the error as it is, or its view without the values of the
 * requests it holds when one of them has a credential to hide
 */
export function maskPrintedError(
  error: unknown,
  headerNames: readonly string[] = []
): unknown {
  try {
    if (!isObject(error)) {
      return typeof error === 'string' ? redactByShape(error) : error;
    }
    const requests = requestsOf(error).map((config) =>
      requestSecrets(config, headerNames)
    );
    if (requests.length === 0) return error;
    const view = describeError(error);
    const written = scrubDeep(view, [
      ...new Set(requests.flatMap((request) => request.values)),
    ]);
    return requests.some((request) => request.secretBearing) || written !== view
      ? written
      : error;
  } catch {
    return NOT_PRINTED;
  }
}
