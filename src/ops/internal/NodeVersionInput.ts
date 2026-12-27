import { FrodoError } from '../FrodoError';

/**
 * The word that stands for "the newest version". In this release it is accepted and means the same as leaving the version
 * out, which is `'1.0'` for now.
 */
export const NODE_TYPE_VERSION_LATEST = 'latest';

/** What a node type version looks like: two or three numbers of one to four digits, joined by dots. */
const NODE_TYPE_VERSION_PATTERN = /^[0-9]{1,4}(\.[0-9]{1,4}){1,2}$/;

/** The longest text that is a node type version (the pattern alone would allow 14 characters). */
const NODE_TYPE_VERSION_MAX_LENGTH = 12;

/** What the error of a version that is not valid says. It never holds the version that was given. */
const INVALID_TEXT =
  "The node type version is not valid: pass the version as text of two or three numbers joined by dots, for example '2.0' (at most 12 characters), or leave it out.";

/** What the error of a missing version says: the deployment puts the version into the path of the request. */
const MISSING_TEXT =
  "This deployment (AM 8.1.0 or later) needs the node type version in the request: pass the version as text, for example '2.0'.";

/**
 * Say whether a value is a node type version: a text of at most 12 characters that matches the pattern. Nothing else is
 * read from a value that is not a text, so an object whose members throw, a revoked proxy or a string object cannot raise
 * an error here. The length is checked before the pattern, so a text of a million characters costs one comparison.
 * @param {unknown} value the value to check
 * @returns {boolean} true if the value is a node type version
 */
export function isNodeTypeVersion(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= NODE_TYPE_VERSION_MAX_LENGTH &&
    NODE_TYPE_VERSION_PATTERN.test(value)
  );
}

/**
 * The input check of every node type version that a caller gives, made before any request is sent: `undefined` and
 * `'latest'` mean that no version was given, a text that is a node type version is kept, and anything else (an empty text,
 * blanks, a number, an object, another word, `'LATEST'`, a path) is refused. The error never holds the value.
 * @param {unknown} value the node type version as the caller gave it
 * @returns {string | undefined} the version, or undefined if none was given
 * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if the value is neither of the two words nor a node type version
 */
export function normaliseNodeTypeVersion(value: unknown): string | undefined {
  if (value === undefined || value === NODE_TYPE_VERSION_LATEST) {
    return undefined;
  }
  if (isNodeTypeVersion(value)) {
    return value;
  }
  throw new FrodoError(INVALID_TEXT, null, 'NODE_VERSION_INVALID');
}

/**
 * The version that a request of AM 8.1.0 or later needs in its path. The api layer has no default of its own: a caller that
 * gives none, or the word `'latest'`, is refused before a request is sent.
 * @param {unknown} value the node type version as the caller gave it
 * @returns {string} the version
 * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if there is no version or it is not a node type version
 */
export function requireNodeTypeVersion(value: unknown): string {
  const version = normaliseNodeTypeVersion(value);
  if (version === undefined) {
    throw new FrodoError(MISSING_TEXT, null, 'NODE_VERSION_INVALID');
  }
  return version;
}
