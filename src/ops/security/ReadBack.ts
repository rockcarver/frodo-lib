import { boundedSecurityText } from './Safety';

/** Most paths that a comparison lists; the number of all differences is always given. */
export const SECURITY_READBACK_MAX_PATHS = 100;
/** Deepest nesting that a comparison walks; below it two values are compared as a whole, without recursion, and a difference is reported at the path where the walk stopped. */
export const SECURITY_READBACK_MAX_DEPTH = 64;

/**
 * Where an object that was read back differs from the object that was
 * expected: the paths, never the values.
 *
 * @internal
 */
export interface SecurityReadBackDifferences {
  /** The paths that differ, in a fixed order (the names of an object in sorted order, then the items of a list), at most {@link SECURITY_READBACK_MAX_PATHS} of them. */
  paths: string[];
  /** How many paths differ, those that `paths` does not list included. */
  total: number;
}

type Shape = 'list' | 'object' | 'other';

const shapeOf = (value: unknown): Shape =>
  Array.isArray(value)
    ? 'list'
    : Object.prototype.toString.call(value) === '[object Object]'
      ? 'object'
      : 'other';

const sameScalar = (left: unknown, right: unknown): boolean =>
  left === right || (left !== left && right !== right);

/**
 * The value of an own member of an object, `undefined` when there is none. A
 * member that an object does not have is never read through its prototype: a
 * member named `__proto__` (which JSON data can have) must not be taken for the
 * prototype of the object that does not have it.
 */
const own = (value: Record<string, unknown>, name: string): unknown =>
  Object.prototype.hasOwnProperty.call(value, name) ? value[name] : undefined;

/** The members of an object that hold a value: a member that is `undefined` is none, as it is none in JSON. */
const membersOf = (value: Record<string, unknown>): string[] =>
  Object.keys(value).filter((key) => own(value, key) !== undefined);

/** Most pairs of objects and lists that the comparison below looks at; no value that a platform answers is larger. */
const MAX_PAIRS = 100000;

/**
 * Whether two values are the same data below the depth that the walk goes to:
 * the same scalars, lists of the same length and objects with the same members
 * (a member that is `undefined` is none). It is worked out with a list of the
 * pairs still to look at and no recursion, so that no depth can overflow the
 * stack and the answer is the same on every version of Node. A value that
 * holds itself, or more pairs than any answer of a platform has, is not the
 * same: the answer fails closed.
 */
function sameBelow(left: unknown, right: unknown): boolean {
  const todo: [unknown, unknown][] = [[left, right]];
  let seen = 0;
  for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
    const [one, other] = next;
    const shape = shapeOf(one);
    if (shape !== shapeOf(other)) return false;
    if (shape === 'other') {
      if (!sameScalar(one, other)) return false;
      continue;
    }
    if (++seen > MAX_PAIRS) return false;
    if (shape === 'list') {
      const before = one as unknown[];
      const after = other as unknown[];
      if (before.length !== after.length) return false;
      for (let index = 0; index < before.length; index++)
        todo.push([before[index], after[index]]);
      continue;
    }
    const before = one as Record<string, unknown>;
    const after = other as Record<string, unknown>;
    const names = membersOf(before);
    if (names.length !== membersOf(after).length) return false;
    for (const name of names) {
      if (own(after, name) === undefined) return false;
      todo.push([own(before, name), own(after, name)]);
    }
  }
  return true;
}

/**
 * Compare the object that was expected with the object that a read after the
 * write returned, and list every path where they differ. Any difference in any
 * path counts, the planned one and every other: a member that the platform
 * added, dropped or changed (a secret that came back as another reference
 * included), a list with another length or order, a value of another type.
 * Only the paths are returned, never a value, and the names in a path are cut
 * and masked like a report's text. A member whose value is `undefined` is no
 * member, as in JSON. The path of the whole object is `.`; the member `c` of
 * the member `b` of `a` is `a.b.c`; the third item of a list `l` is `l[2]`.
 *
 * Pure: it reads both values and changes neither.
 *
 * @internal
 * @param expected - The object that the write should have produced.
 * @param actual - The object that was read back.
 * @returns The paths that differ, and how many there are.
 */
export function securityReadBackDifferences(
  expected: unknown,
  actual: unknown
): SecurityReadBackDifferences {
  const paths: string[] = [];
  let total = 0;
  const differ = (path: string): void => {
    total++;
    if (paths.length < SECURITY_READBACK_MAX_PATHS) paths.push(path);
  };
  const named = (parent: string, name: string): string =>
    parent === '.'
      ? boundedSecurityText(name)
      : `${parent}.${boundedSecurityText(name)}`;
  const walk = (left: unknown, right: unknown, path: string, depth: number) => {
    if (depth > SECURITY_READBACK_MAX_DEPTH) {
      if (!sameBelow(left, right)) differ(path);
      return;
    }
    const shape = shapeOf(left);
    if (shape !== shapeOf(right)) return differ(path);
    if (shape === 'list') {
      const before = left as unknown[];
      const after = right as unknown[];
      for (
        let index = 0;
        index < Math.max(before.length, after.length);
        index++
      ) {
        const item = `${path === '.' ? '' : path}[${index}]`;
        if (index >= before.length || index >= after.length) differ(item);
        else walk(before[index], after[index], item, depth + 1);
      }
      return;
    }
    if (shape === 'object') {
      const before = left as Record<string, unknown>;
      const after = right as Record<string, unknown>;
      const names = [
        ...new Set([...membersOf(before), ...membersOf(after)]),
      ].sort();
      for (const name of names) {
        const item = named(path, name);
        const inBefore = own(before, name) !== undefined;
        const inAfter = own(after, name) !== undefined;
        if (inBefore !== inAfter) differ(item);
        else walk(own(before, name), own(after, name), item, depth + 1);
      }
      return;
    }
    if (!sameScalar(left, right)) differ(path);
  };
  walk(expected, actual, '.', 0);
  return { paths, total };
}

/**
 * The only member that a comparison of a stored object leaves out: the
 * revision of the object, at the top level and nowhere else. A platform that
 * keeps a revision of what it stores may change it by itself whenever it
 * stores the object, so a changed revision is not a change of the
 * configuration; a member of that name anywhere deeper is data, and counts.
 *
 * @internal
 */
export const SECURITY_STORED_OBJECT_REVISION = '_rev';

/** An object without its top-level revision; a value that is not an object is returned as it is. */
const withoutRevision = (value: unknown): unknown => {
  if (shapeOf(value) !== 'object') return value;
  const copy: Record<string, unknown> = {};
  for (const name of Object.keys(value as Record<string, unknown>))
    if (name !== SECURITY_STORED_OBJECT_REVISION)
      // defined, not assigned: a member named `__proto__` is data, never a prototype
      Object.defineProperty(copy, name, {
        value: own(value as Record<string, unknown>, name),
        enumerable: true,
        writable: true,
        configurable: true,
      });
  return copy;
};

/**
 * Compare an object that was stored and read back with the object that was
 * expected, as {@link securityReadBackDifferences} does, except that the
 * top-level revision of both is left out ({@link SECURITY_STORED_OBJECT_REVISION}):
 * every other path counts, a revision that sits deeper included. Only the
 * paths are returned, never a value.
 *
 * @internal
 * @param expected - The object that the write should have produced.
 * @param actual - The object that was read back.
 * @returns The paths that differ, and how many there are.
 */
export function securityStoredObjectDifferences(
  expected: unknown,
  actual: unknown
): SecurityReadBackDifferences {
  return securityReadBackDifferences(
    withoutRevision(expected),
    withoutRevision(actual)
  );
}
