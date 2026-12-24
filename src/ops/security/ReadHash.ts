import { hash } from 'node:crypto';
import { types } from 'node:util';
import {
  isSensitiveName,
  normalizeName,
  redactUrl,
} from '../../utils/SensitiveDataUtils';
import { isSecretMemberName } from '../internal/SecretReferences';
import { boundedSecurityText, securityOwnMember } from './Safety';

/*
 * The digests that say what a check read, so that a later scan can tell whether
 * anything changed without a copy of what was read being kept anywhere. A
 * digest is the first 16 hex digits of the SHA-256 of the value written as JSON
 * with the members of every object in the order of their names. It says whether
 * two values are equal, and it holds nothing of them. No secret of a
 * configuration is part of one: a digest is short, and whoever knows the rest of
 * what it was made of could try guesses against it.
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

/** What is digested in the place of a secret, so that a digest says that there is one and nothing of what it is. */
const SECRET = '"<secret>"';
/** The members of a node that hold a secret and that the rules for names do not cover: the signing key of the persistent cookie nodes. */
const NODE_SECRET_MEMBERS: ReadonlySet<string> = new Set(['hmacsigningkey']);

/** Whether the name of a member of a configuration is that of a secret, by every rule that the library has for one. */
const namesSecret = (name: string): boolean =>
  // the encrypted attributes, which a write of a node leaves out
  name.includes('-encrypted') ||
  isSensitiveName(name) ||
  isSecretMemberName(name) ||
  NODE_SECRET_MEMBERS.has(normalizeName(name));

/** Whether a member holds a secret: a text, a number, a list or an object under the name of one. A switch, nothing and an empty text are none. */
const holdsSecret = (name: string, value: unknown): boolean =>
  (typeof value === 'number' ||
    typeof value === 'object' ||
    (typeof value === 'string' && value !== '')) &&
  value !== null &&
  namesSecret(name);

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

/** How a value is written: whether a list of scalar values is a set, and whether it is configuration, whose secrets are left out. */
interface Writing {
  unordered: boolean;
  configuration: boolean;
}

/** A value as JSON with the names of every object in order; undefined for what JSON leaves out. */
function write(
  value: unknown,
  writing: Writing,
  depth: number,
  without: readonly string[] = []
): string | undefined {
  if (value === null) return 'null';
  if (typeof value === 'string')
    // a password or a token inside an address is a secret too
    return JSON.stringify(
      writing.configuration && value.includes('://') ? redactUrl(value) : value
    );
  if (typeof value === 'number') return JSON.stringify(value);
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
      items.push(write(item, writing, depth + 1) ?? 'null');
    }
    if (writing.unordered && scalars) items.sort();
    return `[${items.join(',')}]`;
  }
  // an encrypted value, under any name
  if (writing.configuration && Object.hasOwn(value, '$crypto')) return SECRET;
  // joined as it is written: this is run for every node of a realm
  const keys = Object.keys(value);
  if (keys.length > 1) keys.sort();
  let members = '';
  for (const key of keys) {
    if (without.includes(key)) continue;
    const item = dataOf(value, key);
    const text =
      writing.configuration && holdsSecret(key, item)
        ? SECRET
        : write(item, writing, depth + 1);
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
 * @param options - `without`: members of the value itself that are not part of it (a revision, for example); `unordered`: a list of scalar values is taken as a set, as the fingerprint of a finding takes it; `configuration`: the value is configuration, so that no secret in it is part of the digest (a member whose name is that of a secret, an encrypted value, the password of an address).
 * @returns 16 hex digits, or undefined when the value is not data: nothing, a function, a getter (never called), a proxy, a value that holds itself or is nested too deep.
 */
export function securityReadHash(
  value: unknown,
  {
    without,
    unordered = false,
    configuration = false,
  }: {
    without?: readonly string[];
    unordered?: boolean;
    configuration?: boolean;
  } = {}
): string | undefined {
  try {
    const text = write(value, { unordered, configuration }, 0, without);
    return text === undefined ? undefined : digestOf(text);
  } catch {
    return undefined;
  }
}

/**
 * A map of digests, in the order of its keys, each key masked as a report
 * masks a name; what has no digest is left out. A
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
  // a key can hold a name that a person typed: it is written as every such name is, masked
  const shown = new Map<string, string[]>();
  for (const [key, digest] of held) {
    const name = boundedSecurityText(key);
    const digests = shown.get(name);
    if (digests) digests.push(digest);
    else shown.set(name, [digest]);
  }
  // `fromEntries` defines members, so that no key is taken for the prototype
  const read = Object.fromEntries(
    [...shown.keys()].sort().map((name) => {
      const digests = shown.get(name);
      // names that are written alike are one entry, which changes when one of them does
      return [
        name,
        digests.length === 1
          ? digests[0]
          : securityReadHash(digests, { unordered: true }),
      ];
    })
  );
  return shown.size > SECURITY_READ_MAX_KEYS
    ? { [SECURITY_READ_COMBINED_KEY]: securityReadHash(read) }
    : read;
}

/** The `read` that was put off for a record. */
const putOff = new WeakMap<object, () => Record<string, string> | undefined>();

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
  make: () => Record<string, string> | undefined
): void {
  let made: { read: Record<string, string> | undefined } | undefined;
  const read = (): Record<string, string> | undefined =>
    (made ??= { read: make() }).read;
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
