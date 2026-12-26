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
import { keySetState } from '../../utils/secrets/KeySets';
import { KEY_SET_FIELDS } from '../../utils/secrets/SecretPlaces';
import { type AfterOverrides, type FillValuesOf } from './FileSetEngine';

// the key set check is part of the rules for secrets; the pulls and pushes of the agent types read it here
export {
  holdsSecretKeyMaterial,
  keySetState,
  type KeySetState,
  keySetStructure,
} from '../../utils/secrets/KeySets';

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
