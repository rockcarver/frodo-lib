import { boundedSecurityText } from './Safety';

/** Most paths that a comparison lists; the number of all differences is always given. */
export const SECURITY_READBACK_MAX_PATHS = 100;
/** Deepest nesting that a comparison walks; below it two values are compared as JSON text. */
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

function sameJson(left: unknown, right: unknown): boolean {
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return false;
  }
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
      if (!sameJson(left, right)) differ(path);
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
