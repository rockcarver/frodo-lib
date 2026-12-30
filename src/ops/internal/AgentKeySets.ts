/**
 * Private and secret key material in the agent files that a pull writes (the rule is the one of
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0055-a-pull-never-writes-private-or-secret-key-material-into-an-agent-file.md,
 * which applies https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0013-secrets-are-never-exported-in-the-clear.md
 * to key sets; a consumer of the library keeps a copy of this module for the applications).
 *
 * A trusted JWT issuer, a software publisher, a remote consent agent and an OAuth2 client have a `jwkSet`: the JSON Web Key Set of
 * the other party, which AM uses to verify what that party signs. It is meant to hold public keys. When it holds a private or a
 * symmetric key (a member `d`, `p`, `q`, `dp`, `dq`, `qi`, `oth`, `k` or `priv`) a pull must not write it into a file that goes into
 * version control: it writes the placeholder `${APP_<REALM>_<ID>_JWKSET}` instead (see `agentVariableName`) and says so, and a
 * push fills the placeholder from the variable of that name. A `jwkSet` is always a key set, so a text in its place that is not strict JSON (cut off, a trailing comma,
 * single quotes, a byte order mark, a PEM key, base64) or is a text after three levels cannot be looked into and could hold a private
 * key: it is not written either, and the finding says that it could not be read. What is deeper than 16 levels, longer than 1 MiB or
 * larger than 100,000 parts is not a key set either, and the reader never throws: what it cannot walk is `unreadable`. The raw
 * text of a key set that looks public is looked at as well, for a private or symmetric member name or the block of a PEM private
 * key, because the parser keeps the last of a member that is written twice and does not read a text in a member that is not a key.
 *
 * A push fills the variable of a key set as it fills every value (`replaceWithValues` of the file-set engine): the key set as
 * JSON text and a key set that was escaped by hand both arrive as the key set, so a key set needs no step of its own.
 *
 * Pure: no file, no output, no state.
 */
import {
  redactKeySets,
  type RedactedKeySet,
} from '../../utils/secrets/KeySets';
import { agentVariableName } from './AgentVariableName';
import { type AfterOverrides } from './FileSetEngine';

// the key set check and the replacement are part of the rules for secrets; the pulls and pushes of the agent types read them here
export {
  holdsSecretKeyMaterial,
  keySetState,
  type KeySetState,
  keySetStructure,
  keySetVariable,
  type RedactedKeySet,
  redactKeySets,
} from '../../utils/secrets/KeySets';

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
 * replaced by its placeholder, `${APP_<REALM>_<ID>_JWKSET}`, and each replacement is a notice. It is the last step before the
 * file is written, so a key set that an override put in is replaced too. The step remembers the variable of every replacement:
 * two ids give one variable when they differ only in case, or when their checksums meet, and a push would then fill the key set
 * of the one into the other (a wrong key into a trust anchor). The second object gets a notice that says the variable is shared.
 * Make one step for each pull and each split.
 * @returns {AfterOverrides} the step
 */
export function redactKeySetsAfterOverrides(): AfterOverrides {
  const owners = new Map<string, string>();
  return ({ id, data, realm = '', group = '' }) =>
    redactKeySets(data, id, agentVariableName(realm, id, 'JWKSET')).flatMap(
      (redacted) => {
        const notices = [redactedKeySetNotice(redacted)];
        // the variable holds the realm, so that two objects share one only within a realm
        const owner = `${group}\u0000${id}`;
        const earlier = owners.get(redacted.variable);
        if (earlier === undefined) owners.set(redacted.variable, owner);
        else if (earlier !== owner) {
          notices.push(
            `the variable ${redacted.variable} is also the variable of another object of this realm: a push fills both from it, so they would get the same key set, and one of them has to be given another id`
          );
        }
        return notices;
      }
    );
}
