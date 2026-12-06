/**
 * A reader for the quoted string of a CREST `_queryFilter`, for tests that check what a filter says. It reads a string literal the
 * way the filter parser of the open source ForgeRock commons does (`QueryFilterParser` in https://github.com/OpenIdentityPlatform/commons,
 * whose grammar the documentation of the platform describes at https://docs.pingidentity.com/pingidm/8/crest/crest-query.html):
 * after the opening quote it reads up to the first quote of the same type that is not escaped. A backslash is dropped and the
 * character after it is kept as it is, so `\\` is a backslash, `\"` is a double quote and `\'` is an apostrophe. A filter whose
 * string ends in a backslash is refused. The other quote type, an operator and a pattern character are plain text inside a string.
 */

/** The value of a string literal and the index of the first character after its closing quote. */
export type FilterLiteral = { value: string; end: number };

/**
 * Read the string literal that starts at `start` (the index of its opening quote).
 * @param {string} filter the text of the filter
 * @param {number} start the index of the opening quote, a double quote or an apostrophe
 * @returns {FilterLiteral} the value and the index after the closing quote
 * @throws {Error} if there is no opening quote at `start`, the string is not closed, or the filter ends in a backslash
 */
export function readFilterLiteral(
  filter: string,
  start: number
): FilterLiteral {
  const delimiter = filter[start];
  if (delimiter !== '"' && delimiter !== "'") {
    throw new Error(`no string literal at ${start}`);
  }
  let value = '';
  for (let at = start + 1; at < filter.length; at++) {
    const character = filter[at];
    if (character === '\\') {
      if (at + 1 === filter.length) {
        throw new Error('the filter cannot end with an escape character');
      }
      value += filter[++at];
    } else if (character === delimiter) {
      return { value, end: at + 1 };
    } else {
      value += character;
    }
  }
  throw new Error('the string literal is not closed');
}

/**
 * Read the string literal that follows `prefix` in a filter, which is how a test finds the value of `name eq "..."`.
 * @param {string} filter the text of the filter
 * @param {string} prefix the text before the opening quote of the literal (`name eq `), found by its first occurrence
 * @returns {FilterLiteral & { rest: string }} the value of the literal and the text of the filter after its closing quote
 */
export function readLiteralAfter(
  filter: string,
  prefix: string
): FilterLiteral & { rest: string } {
  const at = filter.indexOf(prefix);
  if (at < 0) throw new Error(`the filter has no '${prefix}'`);
  const literal = readFilterLiteral(filter, at + prefix.length);
  return { ...literal, rest: filter.slice(literal.end) };
}
