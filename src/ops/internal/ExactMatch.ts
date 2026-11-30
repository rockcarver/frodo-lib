/**
 * The comparison that a `delete*` function runs on the answer of a lookup that it sent with a value that the caller typed. The
 * value goes into a filter of the query (`_id eq '<id>'`, `name eq "<name>"`) and the server reads it as filter text, not as one
 * value: a value that holds a quote, an operator or a pattern character can make the filter match another object than the one
 * that was named, or more than one. The comparison does not depend on what the server reads: of what the lookup answered it keeps
 * only the objects whose key is, character for character, the value that was typed, and the delete acts on those and on nothing
 * else.
 */

/**
 * Keeps the candidates whose key is exactly the wanted value: strictly equal, so the case of the letters counts, blanks count and
 * no character is a pattern. Nothing is changed or copied: the candidates that are kept are the objects of the input, in the order
 * of the input, and the input is not modified.
 * @param {readonly T[]} candidates what the lookup answered
 * @param {string} wanted the value that the caller typed; anything that is not a string keeps nothing
 * @param {Function} keyOf the key of a candidate that is compared with the value (its id, its name); a key that is not a string is never equal
 * @returns {T[]} the candidates whose key is the wanted value
 */
export function keepExactMatches<T>(
  candidates: readonly T[],
  wanted: string,
  keyOf: (candidate: T) => unknown
): T[] {
  if (typeof wanted !== 'string') return [];
  return candidates.filter((candidate) => keyOf(candidate) === wanted);
}
