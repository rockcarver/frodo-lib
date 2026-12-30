/**
 * Whether a text that is about to be written to a file holds private key material or a secret value, so that the file
 * is to be readable by its owner only. The text is judged by the forms that such a value has in the files of Frodo,
 * not by the names of its properties. A JSON text may hold another JSON text, whose quotes are then escaped: that is
 * why a backslash may stand before the closing quote of a name.
 */
import {
  FILE_ENCRYPTED_VALUE,
  FILE_KEY_TYPE,
  FILE_PEM_PRIVATE_KEY,
  FILE_PRIVATE_KEY_MEMBER,
  FILE_SECRET_VALUE,
} from './secrets/SecretShapes';

/**
 * @param {string} text the text of the file
 * @returns {boolean} true if the file that holds it is to be readable by its owner only
 */
export function holdsSecretContent(text: string): boolean {
  return (
    FILE_PEM_PRIVATE_KEY.test(text) ||
    (FILE_KEY_TYPE.test(text) && FILE_PRIVATE_KEY_MEMBER.test(text)) ||
    FILE_ENCRYPTED_VALUE.test(text) ||
    FILE_SECRET_VALUE.test(text)
  );
}
