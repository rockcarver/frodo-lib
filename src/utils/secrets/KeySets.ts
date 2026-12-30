/**
 * What a JSON Web Key Set holds: public keys, private or secret key material, or something that cannot be read and so could
 * hold it (see `index.ts` of this folder for the whole of the rules). Pure: it imports the other rules of this folder only, and reads no
 * file and prints nothing.
 */
import { normalizeName } from './SecretNames';
import { KEY_SET_FIELD_NAMES, KEY_SET_FIELDS } from './SecretPlaces';
import {
  BRACE_IN_TEXT,
  FILE_KEY_TYPE,
  FILE_PRIVATE_KEY_MEMBER,
  JWK_MEMBER_IN_TEXT,
  OCT_KEY_TYPE_IN_TEXT,
  OTHER_PRIME_MEMBER_IN_TEXT,
  OTHER_PRIMES_IN_TEXT,
  RSA_KEY_TYPE_IN_TEXT,
  SYMMETRIC_MEMBER_IN_TEXT,
  WHOLE_REFERENCE,
} from './SecretShapes';

/**
 * The members of a JWK that only a private or a symmetric key has: those of RFC 7517, 7518 and 8037, and `priv`, the
 * private part of a post-quantum key (`kty` `AKP`, RFC 9964).
 */
export const SECRET_JWK_MEMBERS = [
  'd',
  'p',
  'q',
  'dp',
  'dq',
  'qi',
  'oth',
  'k',
  'priv',
];

/**
 * Whether a text holds a JSON Web Key with private or symmetric material: it names the type of a key and has such a member.
 * @param {string} text the text
 * @returns {boolean} true if it does
 */
export const holdsPrivateJwkText = (text: string): boolean =>
  FILE_KEY_TYPE.test(text) && FILE_PRIVATE_KEY_MEMBER.test(text);

/**
 * A text in which `member` is replaced between the braces around each type of a symmetric key, and nowhere else. The text is
 * not split at its braces, which needs a list of as many parts as it has braces; and what stands before a type is read back no
 * further than the end of the braces that were read before, so that the time grows with the length of the text.
 */
function replaceBesideKeyType(
  text: string,
  replace: (part: string) => string
): string {
  let written = '';
  let copied = 0;
  let read = 0;
  for (const { index } of text.matchAll(OCT_KEY_TYPE_IN_TEXT)) {
    if (index < read) continue;
    const before = text.slice(read, index);
    const start =
      read + Math.max(before.lastIndexOf('{'), before.lastIndexOf('}')) + 1;
    BRACE_IN_TEXT.lastIndex = index;
    read = BRACE_IN_TEXT.exec(text)?.index ?? text.length;
    const part = text.slice(start, read);
    const replaced = replace(part);
    if (replaced === part) continue;
    written += text.slice(copied, start) + replaced;
    copied = read;
  }
  return written + text.slice(copied);
}

/**
 * A text with the private members of the JSON Web Keys that it holds replaced, for what a person or a log reads: the members
 * that are private by their name (`d`, `p`, `q`, `dp`, `dq`, `qi`, `priv`); the `k` of a symmetric key that stands between the
 * same braces as its type (`"kty":"oct"`); and, in a text that names an RSA key, the members of its other primes (`oth`). The
 * quotes may have backslashes before them. Any other `k` stays. Every step is linear in the length of the text.
 * @param {string} text the text
 * @param {string} placeholder what is written in the place of a value
 * @param {(value: string) => void} onSecret Optional. Told every value that is replaced
 * @returns {string} the text with these values replaced
 */
export function replaceKeyMembersInText(
  text: string,
  placeholder: string,
  onSecret: (value: string) => void = () => {}
): string {
  const replace = (part: string, member: RegExp) =>
    part.replace(member, (match, start: string) => {
      onSecret(match.slice(start.length));
      return `${start}${placeholder}`;
    });
  let written = replace(text, JWK_MEMBER_IN_TEXT);
  written = replaceBesideKeyType(written, (part) =>
    replace(part, SYMMETRIC_MEMBER_IN_TEXT)
  );
  if (RSA_KEY_TYPE_IN_TEXT.test(written)) {
    written = written.replace(
      OTHER_PRIMES_IN_TEXT,
      (_match, start: string, list: string) =>
        `${start}${replace(list, OTHER_PRIME_MEMBER_IN_TEXT)}`
    );
  }
  return written;
}

/**
 * The bounds of what is read of a `jwkSet`. A key set is a few keys of a few members: what is deeper, longer or larger is not
 * one, and is `unreadable` (replaced, with the notice that it could not be read), never an error that stops the pull of a realm.
 * The depth counts the levels of objects, lists and texts together; the text is the length of one text that is read as JSON; the
 * nodes are the values that are looked at, in all.
 */
const MAX_DEPTH = 16;
const MAX_TEXT = 1_048_576;
const MAX_NODES = 100_000;

/**
 * A text that holds JSON, read as the value that it holds, strictly: the parser of JSON, no repair of a text that is almost JSON
 * (a trailing comma, single quotes, a byte order mark, a text that was cut off). A text inside a text (JSON that was written as a
 * string into JSON, once or twice more) is read too, up to three levels: a key set that was escaped by mistake is still a key set.
 * A text of more than 1 MiB is not read. A value that is not a text is returned as it is.
 * @param {unknown} value the value
 * @returns {unknown} what the text holds; undefined for a text that is not strict JSON, is too long, or still is a text after three levels
 */
function readJsonText(value: unknown): unknown {
  let current = value;
  for (let level = 0; level < 3 && typeof current === 'string'; level += 1) {
    if (current.length > MAX_TEXT) return undefined;
    try {
      current = JSON.parse(current);
    } catch {
      return undefined;
    }
  }
  return typeof current === 'string' ? undefined : current;
}

/** What a `jwkSet` is: not set, a key set of public keys, a key set with private or secret key material, or not a key set that could be read. */
export type KeySetState = 'unset' | 'public' | 'secret' | 'unreadable';

/** The worse of two states of a part of a key set: secret, then unreadable, then public. */
const worse = (
  a: Exclude<KeySetState, 'unset'>,
  b: Exclude<KeySetState, 'unset'>
): Exclude<KeySetState, 'unset'> =>
  a === 'secret' || b === 'secret'
    ? 'secret'
    : a === 'unreadable' || b === 'unreadable'
      ? 'unreadable'
      : 'public';

/**
 * The state of a part of a key set, in one walk (no part is looked at twice, and no walk is deeper than the bound). Where a key set
 * stands (`atSet`: the value itself, the items of a list that stands there, and `keys`) a text is read as JSON; in a key, and in
 * every other member, a text is not read (the text of the whole value is looked at by {@link keySetState}).
 * @param {unknown} node the part
 * @param {boolean} atSet whether a key set stands where the part is
 * @param {number} depth the depth of the part
 * @param {{ nodes: number }} budget how many values were looked at; the call adds to it
 * @returns {Exclude<KeySetState, 'unset'>} secret when a member that only a private or symmetric key has is in it, anywhere that is walked; else unreadable when a text that has to be a key set could not be read, or a bound is passed, or it is a number or a boolean where a key set stands; else public
 */
function walk(
  node: unknown,
  atSet: boolean,
  depth: number,
  budget: { nodes: number }
): Exclude<KeySetState, 'unset'> {
  budget.nodes += 1;
  if (depth > MAX_DEPTH || budget.nodes > MAX_NODES) return 'unreadable';
  if (typeof node === 'string') {
    if (!atSet) return 'public';
    const read = readJsonText(node);
    return read === undefined
      ? 'unreadable'
      : walk(read, true, depth + 1, budget);
  }
  if (node === null) return 'public';
  let state: Exclude<KeySetState, 'unset'> = 'public';
  if (Array.isArray(node)) {
    for (const item of node) {
      state = worse(state, walk(item, atSet, depth + 1, budget));
      if (state === 'secret') return state;
    }
    return state;
  }
  if (typeof node !== 'object') return atSet ? 'unreadable' : 'public';
  for (const [name, member] of Object.entries(node)) {
    if (SECRET_JWK_MEMBERS.includes(name)) return 'secret';
    state = worse(
      state,
      walk(member, atSet && name === 'keys', depth + 1, budget)
    );
    if (state === 'secret') return state;
  }
  return state;
}

/** A key set in a file that is only a placeholder: `${NAME}` as a whole. */
const WHOLE_PLACEHOLDER = /^\$\{[A-Za-z0-9_]+\}$/;

/** Whether a value is the wrapper that AM puts around a property: only the members `inherited` and `value`. A key has others. */
const isWrapper = (value: unknown): value is { value: unknown } =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  'value' in value &&
  Object.keys(value).every((name) => name === 'inherited' || name === 'value');

/**
 * What the structure of a `jwkSet` says, without the look at its text that {@link keySetState} adds. The value may be wrapped
 * (`{ inherited, value }`, only those two members, at most as deep as the bound), a text of JSON, the way AM stores it, or already
 * an object. Where the key set stands a text is read as JSON (a text inside a text up to three levels, as are the items of a list
 * and `keys`). The key set is `{ "keys": [...] }`, a plain list of keys, or one key; a member `d`, `p`, `q`, `dp`, `dq`, `qi`, `oth`,
 * `k` or `priv` in an object that is walked makes it `secret` (the names are matched exactly, as RFC 7517 writes them: `D` is not one here,
 * while {@link keySetState} also looks at the raw text for the names in any case). A `jwkSet` is always a key set: a text that is not strict JSON, is longer
 * than 1 MiB, or is a text after three levels, a number or a boolean, a part that is deeper than 16 levels, and a value of more than
 * 100,000 parts, is `unreadable`. Nothing is thrown: what cannot be walked is `unreadable`. An empty text, a value that is not set
 * and a whole placeholder (`${NAME}`) are `unset`.
 * @param {unknown} jwkSet the `jwkSet` property of the object
 * @returns {KeySetState} what its structure says
 */
export function keySetStructure(jwkSet: unknown): KeySetState {
  try {
    let value: unknown = jwkSet;
    for (let level = 0; level < MAX_DEPTH && isWrapper(value); level += 1) {
      value = value.value;
    }
    if (value === undefined || value === null || value === '') return 'unset';
    if (typeof value === 'string' && WHOLE_PLACEHOLDER.test(value)) {
      return 'unset';
    }
    return walk(value, true, 0, { nodes: 0 });
  } catch {
    return 'unreadable';
  }
}

/** The members that only a private or a symmetric key has, as the name of a member of a JSON text: quoted, and followed by a colon. */
const SECRET_MEMBER_NAME = new RegExp(
  `["']\\s*(?:${SECRET_JWK_MEMBERS.join('|')})\\s*["']\\s*:`,
  'i'
);

/** A PEM block of a private key, with any label that ends in `PRIVATE KEY` (`RSA`, `EC`, `ENCRYPTED`, `OPENSSH`, `PGP`): a certificate or a public key is not one. */
const PEM_PRIVATE_KEY = /-----BEGIN[A-Z0-9 ]*PRIVATE KEY/i;

/**
 * Whether the raw text of a value names a private or a symmetric member, or holds the PEM block of a private key: the safety net
 * under the structure. The structure sees what the parser keeps: a member name that is written twice keeps the last, a text in a
 * member that is not read is no key, and a wrapper hides what it wraps. The text still holds all of it, so it is looked at as
 * text: with the spellings `\uXXXX` decoded, the escapes `\n`, `\r` and `\t` (the whitespace that JSON allows between a name and
 * its colon, written as an escape in a text inside a text) read as a blank, and the backslashes before the quotes of a text inside a
 * text taken out; then a quoted name of the nine (`d p q dp dq qi oth k priv`), in any case, followed by a colon, or a PEM block of a
 * private key, is found. The net is deliberately wide: a value that only holds a quoted name and a colon in prose (`"see 'd': here"`)
 * is taken for a private member, and the key set is replaced (it fails closed and the notice names a wrong reason). The names are
 * matched in any case here (`D`, `K`, `P`, `OTH`), while {@link keySetStructure} matches them as RFC 7517 writes them. Each
 * replacement starts at the beginning of a run of backslashes (a negative lookbehind), not at every backslash of it, so that a run
 * of n backslashes costs n and not n squared; no other expression of the reader has a quantifier that can start where another
 * one is already running.
 * @param {string} text the text of the value (the value itself when it is a text, its serialization when it is an object)
 * @returns {boolean} true if it names a private or symmetric member, or holds a PEM block of a private key
 */
function textHoldsSecret(text: string): boolean {
  const plain = text
    .replace(/(?<!\\)\\+u([0-9a-fA-F]{4})/g, (_match, hex: string) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .replace(/(?<!\\)\\+[nrt]/g, ' ')
    .replace(/(?<!\\)\\+(["'])/g, '$1');
  return PEM_PRIVATE_KEY.test(plain) || SECRET_MEMBER_NAME.test(plain);
}

/**
 * What the `jwkSet` of an object is: what its structure says ({@link keySetStructure}), and, for a value that the structure
 * takes for `public` or `unset`, the safety net under it: the raw text of the value (the text itself, or the serialization of an
 * object) must name no private or symmetric member and hold no PEM block of a private key, in any spelling that {@link textHoldsSecret} reads; if
 * it does, the value is `secret`. A value that cannot be serialized, or whose text is longer than 4 MiB, is `unreadable`. It never
 * throws. Nothing of the value is returned or printed.
 * @param {unknown} jwkSet the `jwkSet` property of the object
 * @returns {KeySetState} what it is
 */
export function keySetState(jwkSet: unknown): KeySetState {
  try {
    const state = keySetStructure(jwkSet);
    if (state !== 'public' && state !== 'unset') return state;
    const text =
      typeof jwkSet === 'string' ? jwkSet : JSON.stringify(jwkSet ?? null);
    if (text === undefined) return 'unreadable';
    if (text.length > 4 * MAX_TEXT) return 'unreadable';
    return textHoldsSecret(text) ? 'secret' : state;
  } catch {
    return 'unreadable';
  }
}

/**
 * Whether the `jwkSet` of an object holds private or secret key material that could be found: a JWK with a private or a symmetric
 * member, as {@link keySetState} reads it. A key set that cannot be read is not this (it is `unreadable`, and is not written
 * either).
 * @param {unknown} jwkSet the `jwkSet` property of the object
 * @returns {boolean} true if a key in it is private or symmetric
 */
export function holdsSecretKeyMaterial(jwkSet: unknown): boolean {
  return keySetState(jwkSet) === 'secret';
}

/**
 * Whether a member holds a key set that must not be printed: it is called `jwkSet` or `jwks`, and its value holds private or
 * secret key material, or is no key set that could be read and so could hold it (see {@link keySetState}, which also reads a set
 * that is written as a text, in a wrapper or with a PEM block). A set of public keys, an empty one and a reference in its place
 * are printed as they are.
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
 * The name of the variable that holds the key set of an object: the id in upper case with `-` as `_`, every other character that a
 * variable name cannot have as `_`, and `_JWKSET`.
 * @param {string} id the id of the object
 * @returns {string} the name of the variable, for example `ZION_ISSUER_JWKSET`
 */
export function keySetVariable(id: string): string {
  return `${id
    .toUpperCase()
    .replace(/-/g, '_')
    .replace(/[^A-Z0-9_]/g, '_')}_JWKSET`;
}

/** A key set that was not written, and the variable that stands for it. */
export interface RedactedKeySet {
  /** The property that held the key set, for example `jwkSet`. */
  field: string;
  /** The name of the variable the file refers to, for example `ZION_ISSUER_JWKSET`. */
  variable: string;
  /** Why it was not written: it holds private or secret key material, or it is not a key set that could be read. Default: secret. */
  reason?: 'secret' | 'unreadable';
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Replace every key set of an object that holds private or secret key material, or that is a text that is not a key set that could be
 * read (see {@link keySetState}), with the placeholder of its variable, in place. A key set with public keys only, one that is unset,
 * and one that already is a placeholder (an override may have put one there) are not touched. A key set with one private key among
 * public ones is replaced as a whole: half of a secret is not written either.
 * @param {Record<string, unknown>} config the object in the plain shape, after the overrides were merged; it is changed
 * @param {string} id the id of the object, which names the variable
 * @param {string} variable Optional. The variable of the first key set, for a type that has its own convention for the names of its variables. Default: the one that the id names
 * @returns {RedactedKeySet[]} what was replaced, none if the object holds no private key material
 */
export function redactKeySets(
  config: Record<string, unknown>,
  id: string,
  variable: string = keySetVariable(id)
): RedactedKeySet[] {
  const redacted: RedactedKeySet[] = [];
  for (const path of KEY_SET_FIELDS) {
    let holder: unknown = config;
    for (const step of path.slice(0, -1)) {
      holder = isRecord(holder) ? holder[step] : undefined;
    }
    const field = path[path.length - 1];
    if (!isRecord(holder)) continue;
    const state = keySetState(holder[field]);
    if (state !== 'secret' && state !== 'unreadable') continue;
    // an object has its key set in one place; a second one gets a variable of its own, never the same
    const name =
      redacted.length === 0 ? variable : `${variable}_${redacted.length + 1}`;
    holder[field] = `\${${name}}`;
    redacted.push({ field: path.join('.'), variable: name, reason: state });
  }
  return redacted;
}
