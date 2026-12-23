/**
 * Copies of data that a caller or a tenant gave, read by their own members only: nothing is read through a getter, a
 * prototype or a hole of a list, so that nothing that the data holds beyond its own values can reach the code that works on the
 * copy. Internal: none of this is on the facade.
 */
import { ownPlainMember } from './FileSetEngine';

/** How deep a copy goes unless the caller says otherwise. */
const DEFAULT_MAX_DEPTH = 32;

/**
 * The entries of a list that holds a plain value in every place of its own, or undefined: a hole, a getter and what is not a
 * list give none. Only the places are read, never the prototype chain, and the first place without a value ends the reading.
 * @param {unknown} value the list
 * @returns {unknown[] | undefined} the entries, or undefined
 */
export function entriesOfWholeList(value: unknown): unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const entries: unknown[] = [];
  for (let index = 0; index < value.length; index++) {
    const held = ownPlainMember(value, String(index));
    if (!held) return undefined;
    entries.push(held.value);
  }
  return entries;
}

/**
 * A copy of plain data (texts, numbers, booleans, `null`, lists without holes and plain objects) by its own members. A member
 * that is `undefined` is left out, as JSON leaves it out.
 * @param {unknown} value the value
 * @param {number} maxDepth Optional. How deep the data may be. Default: 32
 * @param {number} depth how deep the value is, for the recursion
 * @returns {unknown} the copy
 * @throws {Error} if the value is not such data, or is too deep; a getter or a trap of the data that throws, throws out too
 */
export function copyOfPlainData(
  value: unknown,
  maxDepth: number = DEFAULT_MAX_DEPTH,
  depth = 0
): unknown {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  ) {
    return value;
  }
  if (typeof value !== 'object' || depth > maxDepth) {
    throw new Error('not plain data');
  }
  if (Array.isArray(value)) {
    const entries = entriesOfWholeList(value);
    if (entries === undefined) throw new Error('not plain data');
    return entries.map((entry) => copyOfPlainData(entry, maxDepth, depth + 1));
  }
  // a plain object of any JavaScript realm: its prototype is that realm's `Object.prototype` (which has none), or it has none;
  // an instance of a class has a longer chain
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && Object.getPrototypeOf(prototype) !== null) {
    throw new Error('not plain data');
  }
  return Object.fromEntries(
    Object.keys(value).flatMap((key) => {
      const held = ownPlainMember(value, key);
      if (!held) throw new Error('not plain data');
      return held.value === undefined
        ? []
        : [[key, copyOfPlainData(held.value, maxDepth, depth + 1)]];
    })
  );
}
