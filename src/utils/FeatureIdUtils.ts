/**
 * What may be a feature id before it goes into the path of a request.
 *
 * The request path guard (`RequestPathGuard.ts`) refuses a path that leaves its route (`..`, a backslash, an escaped slash,
 * a control character, a fragment, and the depth of a route that has a row). It does not read what the URL parser takes as
 * the start of the query or what a server may cut off: a `?` in an id starts the query, so the id `x?y` addresses `x` and
 * the id `remote-mcp?_action=uninstall` puts a second action into an install, and a `;` may be cut off by a server. The
 * layer that knows that a value is an id refuses those characters before the request is built; this is that check for the
 * features of both frameworks. An id is never percent-encoded by the library, so a `%` is refused as well.
 *
 * Plain functions, no import: they work on texts, and the answer is a fixed phrase that never holds the id.
 */

/** The longest feature id that is accepted: far above every id of the platform, and low enough to keep a path short. */
export const FEATURE_ID_MAX_LENGTH = 256;

const FORBIDDEN = '?#;%\\';
const BLANK_OR_CONTROL = /[\p{Z}\p{Cc}]/u;

/**
 * Say why a value cannot be used as a feature id.
 * @param {unknown} id the value that a caller gave as the id
 * @param {number} maxNames how many names the id may have: a name is a part between slashes. A cloud feature id is one name. An IDM feature id has as many names as the platform gives it (`audit/activity/watchedFields/wildcard` has four), so a caller passes `Infinity` and the length limit bounds it
 * @returns {string | undefined} a fixed phrase that says what is wrong (it holds no part of the id), or undefined when the id is usable
 */
export function featureIdProblem(
  id: unknown,
  maxNames: number
): string | undefined {
  if (typeof id !== 'string') return 'the feature id is not a text';
  if (id.length === 0) return 'the feature id is empty';
  if (id.length > FEATURE_ID_MAX_LENGTH) return 'the feature id is too long';
  for (let index = 0; index < id.length; index++) {
    if (FORBIDDEN.includes(id[index])) {
      return 'the feature id holds a character that does not belong to a name (one of ? # ; % \\)';
    }
  }
  if (BLANK_OR_CONTROL.test(id)) {
    return 'the feature id holds a blank or a control character';
  }
  const names = id.split('/');
  if (names.some((name) => name === '')) {
    return 'the feature id has an empty name (a slash at the start or the end, or two in a row)';
  }
  if (names.some((name) => name === '.' || name === '..')) {
    return 'the feature id has a name that is a dot or two dots';
  }
  if (names.length > maxNames) {
    return maxNames === 1
      ? 'the feature id holds a slash, and this id is one name'
      : 'the feature id has too many names';
  }
  return undefined;
}
