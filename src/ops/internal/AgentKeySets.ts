/**
 * Private and secret key material in the agent files that a pull writes (the rule is the one of
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0055-a-pull-never-writes-private-or-secret-key-material-into-an-agent-file.md,
 * which applies https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0013-secrets-are-never-exported-in-the-clear.md
 * to key sets; a consumer of the library keeps a copy of this module for the applications).
 *
 * A trusted JWT issuer, a software publisher, a remote consent agent and an OAuth2 client have a `jwkSet`: the JSON Web Key Set of
 * the other party, which AM uses to verify what that party signs. It is meant to hold public keys. When it holds a private or a
 * symmetric key (a member `d`, `p`, `q`, `dp`, `dq`, `qi`, `oth` or `k`) a pull must not write it into a file that goes into
 * version control: it writes the placeholder `${<ID>_JWKSET}` instead and says so, and a push fills the placeholder from the
 * variable of that name. A `jwkSet` is always a key set, so a text in its place that is not strict JSON (cut off, a trailing comma,
 * single quotes, a byte order mark, a PEM key, base64) or is a text after three levels cannot be looked into and could hold a private
 * key: it is not written either, and the finding says that it could not be read.
 *
 * Pure: no file, no output. What needs the state (the values of the placeholders) is passed in.
 */
import { type State } from '../../shared/State';
import { type AfterOverrides, type FillValuesOf } from './FileSetEngine';

/** The members of a JWK (RFC 7517 and 7518) that only a private or a symmetric key has. */
const SECRET_JWK_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'];

/**
 * Where an agent file keeps a key set, as the path of the property: the top level (trusted JWT issuers, software publishers, remote
 * consent agents) and the signing and encryption group of an OAuth2 client or a CIMD profile.
 */
const KEY_SET_FIELDS: string[][] = [
  ['jwkSet'],
  ['signEncOAuth2ClientConfig', 'jwkSet'],
];

/**
 * A text that holds JSON, read as the value that it holds, strictly: the parser of JSON, no repair of a text that is almost JSON
 * (a trailing comma, single quotes, a byte order mark, a text that was cut off). A text inside a text (JSON that was written as a
 * string into JSON, once or twice more) is read too, up to three levels: a key set that was escaped by mistake is still a key set.
 * A value that is not a text is returned as it is.
 * @param {unknown} value the value
 * @returns {unknown} what the text holds; undefined for a text that is not strict JSON, or that still is a text after three levels
 */
function readJsonText(value: unknown): unknown {
  let current = value;
  for (let level = 0; level < 3 && typeof current === 'string'; level += 1) {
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

/** Whether a value or anything in it, at any depth, has a member that only a private or a symmetric key has. Texts are not read. */
function hasSecretMember(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasSecretMember);
  if (typeof value !== 'object' || value === null) return false;
  return Object.entries(value).some(
    ([name, member]) =>
      SECRET_JWK_MEMBERS.includes(name) || hasSecretMember(member)
  );
}

/**
 * The state of a part of a key set that stands where a key set stands: a text (read as JSON, or not readable), a list of keys or of
 * texts, one key, or `{ "keys": [...] }` (also `keys` as a text). A number or a boolean is no key set.
 * @param {unknown} node the part
 * @returns {Exclude<KeySetState, 'unset'>} secret when a key in it has a private or symmetric member, anywhere; else unreadable when a text in it that has to be a key set could not be read; else public
 */
function stateOfSet(node: unknown): Exclude<KeySetState, 'unset'> {
  if (typeof node === 'string') {
    const read = readJsonText(node);
    return read === undefined ? 'unreadable' : stateOfSet(read);
  }
  if (node === null) return 'public';
  if (Array.isArray(node)) {
    return node.reduce<Exclude<KeySetState, 'unset'>>(
      (state, item) => worse(state, stateOfSet(item)),
      'public'
    );
  }
  if (typeof node !== 'object') return 'unreadable';
  if (hasSecretMember(node)) return 'secret';
  return 'keys' in node
    ? stateOfSet((node as { keys: unknown }).keys)
    : 'public';
}

/** A key set in a file that is only a placeholder: `${NAME}` as a whole. */
const WHOLE_PLACEHOLDER = /^\$\{[A-Za-z0-9_]+\}$/;

/**
 * What the `jwkSet` of an object is. The value may be wrapped (`{ inherited, value }`), a text of JSON, the way AM stores it, or
 * already an object; a text inside a text is read as the text it holds (up to three levels), as are the keys of a list and `keys`
 * when they are texts. The key set is `{ "keys": [...] }`, a plain list of keys, or one key; a private or symmetric member (`d`,
 * `p`, `q`, `dp`, `dq`, `qi`, `oth`, `k`) anywhere in it makes it `secret`. A `jwkSet` is always a key set: a text that is not strict
 * JSON (cut off, a trailing comma, single quotes, a byte order mark, a PEM key, base64), or is a text after three levels, or holds a
 * number or a boolean, is `unreadable`, because it could hold a private key and nothing can be told about it. An empty text, a value
 * that is not set and a whole placeholder (`${NAME}`) are `unset`: there is nothing to write or to hide. Nothing of the value is
 * returned or printed.
 * @param {unknown} jwkSet the `jwkSet` property of the object
 * @returns {KeySetState} what it is
 */
export function keySetState(jwkSet: unknown): KeySetState {
  let value: unknown = jwkSet;
  if (value && typeof value === 'object' && 'value' in value) {
    value = (value as { value: unknown }).value;
  }
  if (value === undefined || value === null || value === '') return 'unset';
  if (typeof value === 'string' && WHOLE_PLACEHOLDER.test(value))
    return 'unset';
  return stateOfSet(value);
}

/**
 * Whether the `jwkSet` of an object holds private or secret key material that could be read: a JWK with a private or a symmetric
 * member, in a key set that is read as described for {@link keySetState}. A key set that cannot be read is not this (it is
 * `unreadable`, and is not written either).
 * @param {unknown} jwkSet the `jwkSet` property of the object
 * @returns {boolean} true if a key in it is private or symmetric
 */
export function holdsSecretKeyMaterial(jwkSet: unknown): boolean {
  return keySetState(jwkSet) === 'secret';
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

/**
 * The sentence for an object whose key set was not written. It names the property and the variable, and never a part of the key
 * or the id.
 * @param {RedactedKeySet} redacted what was replaced
 * @returns {string} the sentence
 */
export function redactedKeySetNotice(redacted: RedactedKeySet): string {
  const why =
    redacted.reason === 'unreadable'
      ? 'is not a key set that could be read as JSON, and could hold private or secret key material'
      : 'holds private or secret key material';
  return `${redacted.field} ${why}, so it is not written: the file has \${${redacted.variable}} in its place, and a push fills it from the variable of that name`;
}

/**
 * The step of a pull after the overrides are merged in: every key set of the object that holds private or secret key material is
 * replaced by its placeholder, and each replacement is a notice. It is the last step before the file is written, so a key set that
 * an override put in is replaced too. The step remembers the variable of every replacement: the name of a variable is made of the
 * id (`zion-issuer`, `zion_issuer` and `zion.issuer` all give `ZION_ISSUER_JWKSET`), so two objects of one pull can name one
 * variable, and a push would then fill the key set of the one into the other (a wrong key into a trust anchor). The second object
 * gets a notice that says the variable is shared. The variable is the one of a realm: the same id in two realms is no collision.
 * Make one step for each pull and each split.
 * @returns {AfterOverrides} the step
 */
export function redactKeySetsAfterOverrides(): AfterOverrides {
  const owners = new Map<string, string>();
  return ({ id, data, realm = '', group = '' }) =>
    redactKeySets(data, id).flatMap((redacted) => {
      const notices = [redactedKeySetNotice(redacted)];
      // a variable is the variable of a realm: the same id in two realms is the same variable of two tenants' realms, which a
      // push fills one realm at a time, with the values that the state holds for it
      const variable = `${realm}\u0000${redacted.variable}`;
      const owner = `${group}\u0000${id}`;
      const earlier = owners.get(variable);
      if (earlier === undefined) owners.set(variable, owner);
      else if (earlier !== owner) {
        notices.push(
          `the variable ${redacted.variable} is also the variable of another object of this realm: a push fills both from it, so they would get the same key set, and one of them has to be given another id`
        );
      }
      return notices;
    });
}

/** A key set in a file that is only a placeholder: `"jwkSet": "${NAME}"`. */
const KEY_SET_PLACEHOLDER = /"jwkSet"\s*:\s*"\$\{([A-Za-z0-9_]+)\}"/g;

/** Whether a variable holds a key set as JSON text: an object, not text that merely parses. */
function isJsonObject(value: string): boolean {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'object' && parsed !== null;
  } catch {
    return false;
  }
}

/**
 * The value of a placeholder as a fill takes it: the value that the state holds and, only when the state's switch is on, the
 * variable of the process of that name (an own variable, never one that every object has).
 * @param {string} name the name of the placeholder
 * @param {State} state the state
 * @returns {string | undefined} the value, if there is one
 */
function valueOfName(name: string, state: State): string | undefined {
  const fromState = state.getEnv(name);
  if (fromState !== undefined) return fromState;
  if (!state.getUseProcessEnvironmentForPlaceholders?.()) return undefined;
  return Object.prototype.hasOwnProperty.call(process.env, name)
    ? process.env[name]
    : undefined;
}

/**
 * The step of a push before the placeholders of a file are filled. A placeholder is filled into the text of the file before it is
 * parsed, so a key set (JSON text, with quotes) in a variable would break the string it is put into. For the names that stand
 * for a whole `jwkSet`, and only for them, the value to fill is the JSON-escaped form of the key set, so that the variable holds the
 * key set as it is, as the pull asks. A value that is not a JSON object (one that was already escaped by hand, or a name that has no
 * value) is left to the fill: it is filled as it is, or the fill fails and names the variable.
 * @param {string} text the text of the file, as it is written
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Record<string, string>} the escaped key set for each name that stands for a whole key set and whose value is one
 */
export const keySetFillValues: FillValuesOf = ({ text, state }) => {
  // a name such as `__proto__` is a key like any other
  const values: Record<string, string> = Object.create(null);
  for (const [, name] of text.matchAll(KEY_SET_PLACEHOLDER)) {
    const value = valueOfName(name, state);
    if (value !== undefined && isJsonObject(value)) {
      values[name] = JSON.stringify(value).slice(1, -1);
    }
  }
  return values;
};
