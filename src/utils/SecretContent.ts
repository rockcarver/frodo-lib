/**
 * Whether a text that is about to be written to a file holds private key material or a secret value, so that the file
 * is to be readable by its owner only. The text is judged by the forms that such a value has in the files of Frodo,
 * not by the names of its properties. A JSON text may hold another JSON text, whose quotes are then escaped: that is
 * why a backslash may stand before the closing quote of a name.
 */

/** A PEM block of a private key, of any kind. */
const PEM_PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY/;

/** A JSON Web Key names its type ... */
const KEY_TYPE = /"kty\\*"\s*:/;

/** ... and one that is private or symmetric has the member `d` or `k`. */
const PRIVATE_KEY_MEMBER = /"[dk]\\*"\s*:\s*\\*"[A-Za-z0-9_+/=-]{16}/;

/** A value that the platform encrypted. */
const ENCRYPTED_VALUE = /"\$crypto\\*"\s*:/;

/** The value of a secret that an export was asked to include. */
const SECRET_VALUE = /"activeValue\\*"\s*:\s*(?:\\*"(?!\\*")|\{)/;

/**
 * @param {string} text the text of the file
 * @returns {boolean} true if the file that holds it is to be readable by its owner only
 */
export function holdsSecretContent(text: string): boolean {
  return (
    PEM_PRIVATE_KEY.test(text) ||
    (KEY_TYPE.test(text) && PRIVATE_KEY_MEMBER.test(text)) ||
    ENCRYPTED_VALUE.test(text) ||
    SECRET_VALUE.test(text)
  );
}
