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
 * key: it is not written either, and the finding says that it could not be read. What is deeper than 16 levels, longer than 1 MiB or
 * larger than 100,000 parts is not a key set either, and the reader never throws: what it cannot walk is `unreadable`. The raw
 * text of a key set that looks public is looked at as well, for a private or symmetric member name or the block of a PEM private
 * key, because the parser keeps the last of a member that is written twice and does not read a text in a member that is not a key.
 *
 * Pure: no file, no output. What needs the state (the values of the placeholders) is passed in.
 */
import { type State } from '../../shared/State';
import { readProcessEnvironment } from '../../utils/CredentialVariables';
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
 * and `keys`). The key set is `{ "keys": [...] }`, a plain list of keys, or one key; a member `d`, `p`, `q`, `dp`, `dq`, `qi`, `oth`
 * or `k` in an object that is walked makes it `secret` (the names are matched exactly, as RFC 7517 writes them: `D` is not one here,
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
 * text taken out; then a quoted name of the eight (`d p q dp dq qi oth k`), in any case, followed by a colon, or a PEM block of a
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
 * variable of the process of that name (`readProcessEnvironment`: an own variable, and never a credential variable of Frodo).
 * @param {string} name the name of the placeholder
 * @param {State} state the state
 * @returns {string | undefined} the value, if there is one
 */
function valueOfName(name: string, state: State): string | undefined {
  const fromState = state.getEnv(name);
  if (fromState !== undefined) return fromState;
  if (!state.getUseProcessEnvironmentForPlaceholders?.()) return undefined;
  return readProcessEnvironment(name);
}

/**
 * Whether a value is a key set that a person escaped by hand: the content of a JSON string that reads as a JSON object. Such a
 * value cannot close the string that it is put into.
 */
function isEscapedJsonObject(value: string): boolean {
  try {
    const read: unknown = JSON.parse(`"${value}"`);
    return typeof read === 'string' && isJsonObject(read);
  } catch {
    return false;
  }
}

/**
 * The step of a push before the placeholders of a file are filled. A value is put into a string of the file as the content of
 * that string, so a key set (JSON text, with quotes) in a variable is held as it is, as the pull asks. For the names that stand
 * for a whole `jwkSet`, and only for them, the value to fill is given here, in the form that the text needs: the content of a
 * string for a key set, and a key set that was already escaped by hand as it is, so that it is not escaped a second time. A value
 * that is neither, or a name that has no value, is left to the fill: it is put in as the content of the string like any other, or
 * the fill fails and names the variable.
 * @param {string} text the text of the file, as it is written
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Record<string, string>} the value to put into the file for each name that stands for a whole key set and whose value is one
 */
export const keySetFillValues: FillValuesOf = ({ text, state }) => {
  // a name such as `__proto__` is a key like any other
  const values: Record<string, string> = Object.create(null);
  for (const [, name] of text.matchAll(KEY_SET_PLACEHOLDER)) {
    const value = valueOfName(name, state);
    if (value === undefined) continue;
    if (isJsonObject(value)) values[name] = JSON.stringify(value).slice(1, -1);
    else if (isEscapedJsonObject(value)) values[name] = value;
  }
  return values;
};
