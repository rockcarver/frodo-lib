import { shownInMessage } from '../../utils/FileSetPathUtils';
import {
  createReferenceNamer,
  replaceSecrets,
  type ReplacedSecret,
} from '../../utils/secrets/ReplaceSecrets';
import { type AfterOverrides } from './FileSetEngine';

/**
 * The secrets of an object that a pull turns into references, for the types whose objects are config entities that hold
 * secrets under names of their own (a connector definition, a remote proxy). A secret is never written to a file in the clear
 * (https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0013-secrets-are-never-exported-in-the-clear.md, secrets are
 * never exported in the clear), and the pull does not refuse the object for it: it writes a reference to an ESV in the place of the
 * value, so that a person puts the value into the ESV and a push writes the reference as it is. What the pull did is told, one
 * sentence for each reference that it made, and the sentence never holds a value.
 *
 * The walk that replaces is part of the rules for secrets (`utils/secrets/ReplaceSecrets.ts`); what a pull says of it is here.
 * The functions here are pure: they read no tenant and no file, keep no state outside the namer that the caller makes for one
 * pull, and print nothing. They are internal: none is on the facade.
 */

// the walk and its questions are part of the rules for secrets; the pulls read them here
export {
  checksumOf,
  createReferenceNamer,
  createSecretMemberTest,
  ENCRYPTION_TYPE,
  entryPlacesOf,
  ESV_NAME_LIMIT,
  isEncryptedValue,
  isListIndexName,
  isObject,
  isSecretMemberName,
  LIST_BY_PLACE_BOUND,
  type ReferenceNamer,
  type ReplacedSecret,
  replaceSecrets,
} from '../../utils/secrets/ReplaceSecrets';
export { SECRET_MEMBER_NAMES } from '../../utils/secrets/SecretNames';
export { SECRET_REFERENCE } from '../../utils/secrets/SecretShapes';

/**
 * The characters that a notice writes as an escape, besides the ones that every message escapes (a control character and a lone
 * surrogate): the format characters (a bidirectional override, embedding, isolate or mark, which changes the order in which a
 * line reads; a zero width space, joiner or non-joiner, the word joiner and the byte order mark, which hide text; the soft
 * hyphen) and the line and paragraph separators (which a message that is shown on a line would break). The name of a member comes
 * from the tenant, so it can hold any of them.
 */
const HIDDEN_IN_NOTICE = /[\p{Cf}\p{Zl}\p{Zp}]/gu;

/**
 * A text from a tenant as a notice shows it: as a message shows a name (a control character and a lone surrogate as `\u0001`, a
 * long text cut), and a format character and a line or paragraph separator as an escape too (`\u202e`, `\u200b`, `\u2028`; a
 * character above `\uffff` as `\u{e0001}`).
 * @param {string} text the text
 * @returns {string} the text for a notice
 */
export function shownInNotice(text: string): string {
  return shownInMessage(
    text.replace(HIDDEN_IN_NOTICE, (character) => {
      const code = character.codePointAt(0) as number;
      return code > 0xffff
        ? `\\u{${code.toString(16)}}`
        : `\\u${code.toString(16).padStart(4, '0')}`;
    })
  );
}

/**
 * The place of a secret in the words of a message: the members with a dot between them, the place of an entry of a list in
 * square brackets, written as a notice shows a name that came from a tenant (a control character, a lone surrogate, a format
 * character and a line or paragraph separator as an escape such as `\u0001`, a long place cut).
 * @param {(string | number)[]} path the place
 * @returns {string} the words
 */
export function describePlace(path: (string | number)[]): string {
  let place = '';
  for (const member of path) {
    if (typeof member === 'number') place += `[${member}]`;
    else place += place === '' ? member : `.${member}`;
  }
  return shownInNotice(place);
}

/**
 * The sentence for a secret that was replaced: where it was and what stands in its place. It never holds the value, and never an
 * id.
 * @param {ReplacedSecret} replaced what was replaced
 * @returns {string} the sentence
 */
export function replacedSecretNotice(replaced: ReplacedSecret): string {
  return `The value of ${describePlace(replaced.path)} is not written: the file has the reference ${replaced.reference} in its place. An ESV with that name must hold the value before a push, which writes the reference as it is.`;
}

/**
 * The step of a pull that replaces the secrets of each object by references, as a step after the overrides are merged in, so
 * that a secret that an override put in is replaced too. Each reference is a notice, in the order of the walk of the object. The
 * step keeps the namer of the pull, so that two objects never give one name to two secrets: make one step for each pull and each
 * split.
 * @param {string} typeWord the words of the type in the name of a reference
 * @param {(id: string) => string} nameOf the name of an object, from its id
 * @param {string} namedMembersBelow Optional. See {@link replaceSecrets}
 * @returns {AfterOverrides} the step
 */
export function replaceSecretsAfterOverrides({
  typeWord,
  nameOf,
  namedMembersBelow,
}: {
  typeWord: string;
  nameOf: (id: string) => string;
  namedMembersBelow?: string;
}): AfterOverrides {
  const namer = createReferenceNamer();
  return ({ id, data }) =>
    replaceSecrets({
      data,
      typeWord,
      objectName: nameOf(id),
      namer,
      namedMembersBelow,
    }).map(replacedSecretNotice);
}
