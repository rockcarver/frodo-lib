import { hash } from 'node:crypto';
import { types } from 'node:util';
import { securityOwnMember } from './Safety';

/*
 * The digests that say what a check read, so that a later scan can tell whether
 * anything changed without a copy of what was read being kept anywhere. A
 * digest is the first 16 hex digits of the SHA-256 of the value written as JSON
 * with the members of every object in the order of their names. It says whether
 * two values are equal, and it holds nothing of them.
 */

/** The number of hex digits of a digest of something read. */
const DIGITS = 16;
/** The deepest value that has a digest; a deeper one (and a value that holds itself) has none. */
const MAX_DEPTH = 64;
/** The longest list that has a digest. */
const MAX_LIST = 1_000_000;
/** The most keys of a map of digests; a map of more is one digest of all of them. */
export const SECURITY_READ_MAX_KEYS = 1_000;
/** The key of the one digest that stands for a map of more keys than that. */
export const SECURITY_READ_COMBINED_KEY = '*';

/** What the writer throws for a value that cannot be read as data. */
const UNREADABLE = Symbol('unreadable');

/** The first hex digits of the SHA-256 of a text. */
const digestOf = (text: string): string =>
  hash('sha256', text, 'hex').slice(0, DIGITS);

/** The value of a member that is held as data; a getter is never called. */
function dataOf(value: object, key: string | number): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (descriptor === undefined) return undefined;
  if (!Object.hasOwn(descriptor, 'value')) throw UNREADABLE;
  return descriptor.value;
}

/** A value as JSON with the names of every object in order; undefined for what JSON leaves out. */
function write(
  value: unknown,
  unordered: boolean,
  depth: number,
  without: readonly string[] = []
): string | undefined {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'number')
    return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'bigint') throw UNREADABLE;
  if (typeof value !== 'object') return undefined;
  if (types.isProxy(value) || depth >= MAX_DEPTH) throw UNREADABLE;
  if (Array.isArray(value)) {
    if (value.length > MAX_LIST) throw UNREADABLE;
    const items: string[] = [];
    let scalars = true;
    for (let index = 0; index < value.length; index++) {
      const item = dataOf(value, index);
      if (item !== null && typeof item === 'object') scalars = false;
      items.push(write(item, unordered, depth + 1) ?? 'null');
    }
    if (unordered && scalars) items.sort();
    return `[${items.join(',')}]`;
  }
  // joined as it is written: this is run for every node of a realm
  const keys = Object.keys(value);
  if (keys.length > 1) keys.sort();
  let members = '';
  for (const key of keys) {
    if (without.includes(key)) continue;
    const text = write(dataOf(value, key), unordered, depth + 1);
    if (text !== undefined)
      members += `${members && ','}${JSON.stringify(key)}:${text}`;
  }
  return `{${members}}`;
}

/**
 * The digest of a value.
 *
 * @internal
 * @param value - The value.
 * @param options - `without`: members of the value itself that are not part of it (a revision, for example); `unordered`: a list of scalar values is taken as a set, as the fingerprint of a finding takes it.
 * @returns 16 hex digits, or undefined when the value is not data: nothing, a function, a getter (never called), a proxy, a value that holds itself or is nested too deep.
 */
export function securityReadHash(
  value: unknown,
  {
    without,
    unordered = false,
  }: { without?: readonly string[]; unordered?: boolean } = {}
): string | undefined {
  try {
    const text = write(value, unordered, 0, without);
    return text === undefined ? undefined : digestOf(text);
  } catch {
    return undefined;
  }
}

/**
 * A map of digests, in the order of its keys; what has no digest is left out. A
 * map of more than {@link SECURITY_READ_MAX_KEYS} keys is one digest of all of
 * it, under {@link SECURITY_READ_COMBINED_KEY}.
 *
 * @internal
 * @param entries - Keys and digests; of two entries of one key the last counts.
 * @returns The map.
 */
export function securityReadMap(
  entries: Iterable<readonly [string, string | undefined]>
): Record<string, string> {
  const held = new Map<string, string>();
  for (const [key, digest] of entries)
    if (digest !== undefined) held.set(key, digest);
  // `fromEntries` defines members, so that no key is taken for the prototype
  const read = Object.fromEntries(
    [...held.keys()].sort().map((key) => [key, held.get(key)])
  );
  return held.size > SECURITY_READ_MAX_KEYS
    ? { [SECURITY_READ_COMBINED_KEY]: securityReadHash(read) }
    : read;
}

/** The `read` that was put off for a record. */
const putOff = new WeakMap<object, () => Record<string, string>>();

/**
 * Give a record the member `read`, worked out when it is first asked for and
 * kept: a scan that does not ask pays nothing for it. For whoever lists, copies
 * or writes the record it is a member like any other.
 *
 * @internal
 * @param record - The record.
 * @param make - What works the map out.
 */
export function securityReadLater(
  record: object,
  make: () => Record<string, string>
): void {
  let made: Record<string, string> | undefined;
  const read = (): Record<string, string> => (made ??= make());
  Object.defineProperty(record, 'read', {
    enumerable: true,
    configurable: true,
    get: read,
  });
  putOff.set(record, read);
}

/**
 * What a record says was read: what was put off for it, or the member `read`
 * that it holds itself as data. A getter of a caller is never called.
 *
 * @internal
 * @param record - The record.
 * @returns The map as the record holds it, or undefined.
 */
export function securityReadOf(record: unknown): unknown {
  const later =
    record !== null && typeof record === 'object'
      ? putOff.get(record)
      : undefined;
  return later ? later() : securityOwnMember(record, 'read');
}

/**
 * The digest of a wire of a journey: a node, one of its outcomes and the node
 * that the outcome leads to.
 *
 * @internal
 * @param from - The id of the node, or an empty text for the way in to the first node.
 * @param outcome - The id of the outcome, or null where outcomes are not told apart.
 * @param to - The id of the node that it leads to.
 * @returns 16 hex digits.
 */
export function securityWireHash(
  from: string,
  outcome: string | null,
  to: string
): string {
  // texts and null: `JSON.stringify` writes them as the writer above does
  return digestOf(JSON.stringify([from, outcome, to]));
}
