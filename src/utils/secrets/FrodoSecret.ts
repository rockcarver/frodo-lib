/**
 * The entry that stands in an export file in the place of a secret that is encrypted with frodo's key:
 * `{ "$frodoSecret": { "version", "algorithm", "keyId", "value" } }`, with `"list": true` when what is encrypted is a list, such
 * as the lines of a script. It is recognised only as exactly this closed shape; an object that has the member `$frodoSecret` in
 * another shape is refused and never written. The crypto is in `ExportSecrets.ts`. Pure: it reads no tenant and no file.
 */
import { randomUUID } from 'node:crypto';
import { readJsonContainer, writeJsonLike } from './JsonText';

/** The member that makes an object an encrypted entry. */
export const FRODO_SECRET = '$frodoSecret';

/**
 * The version of the entry that this library writes. The value of an entry of version 2 is authenticated with the place where it
 * stands, that of version 1 with the name of its member only.
 */
export const FRODO_SECRET_VERSION = 2;

/** The algorithm of the entries: a key derived with scrypt, then AES-256-GCM. */
export const FRODO_SECRET_ALGORITHM = 'scrypt-aes-256-gcm';

/**
 * What stands, inside the process, in the place of an encrypted value that could not be opened: a write that carries it keeps
 * the value that the tenant has (`api/KeptSecretWrite.ts`). It is new for every process, so that no text of a file or of a
 * tenant is taken for it, and it is never sent.
 */
export const UNOPENED_SECRET = `<frodo:unopened:${randomUUID()}>`;

/** What an encrypted entry holds. A later version may hold other members. */
export type FrodoSecretEntry = {
  version: number;
  algorithm?: string;
  keyId?: string;
  value?: string;
  list?: boolean;
};

/** The members that an entry may hold, of this version and of earlier ones. */
const MEMBERS: readonly string[] = [
  'version',
  'algorithm',
  'keyId',
  'value',
  'list',
];

const KEY_ID = /^[0-9a-f]{8}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** The deepest a value is read; no configuration is deeper. */
const MAX_DEPTH = 256;

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/**
 * What a value is: an encrypted entry, an object that has the member of an entry in another shape, or neither. An entry of a
 * later version is one: it cannot be opened here.
 * @param {unknown} value the value
 * @returns {'entry' | 'malformed' | 'none'} what it is
 */
export function frodoSecretState(
  value: unknown
): 'entry' | 'malformed' | 'none' {
  if (!isPlainObject(value) || !Object.hasOwn(value, FRODO_SECRET)) {
    return 'none';
  }
  const entry = value[FRODO_SECRET];
  if (Object.keys(value).length !== 1 || !isPlainObject(entry)) {
    return 'malformed';
  }
  const { version, algorithm, keyId, value: sealed, list } = entry;
  if (!Number.isInteger(version) || (version as number) < 1) return 'malformed';
  if ((version as number) > FRODO_SECRET_VERSION) return 'entry';
  return Object.keys(entry).every((name) => MEMBERS.includes(name)) &&
    typeof algorithm === 'string' &&
    typeof keyId === 'string' &&
    KEY_ID.test(keyId) &&
    typeof sealed === 'string' &&
    BASE64.test(sealed) &&
    (list === undefined || list === true)
    ? 'entry'
    : 'malformed';
}

/** A JSON text that may hold an entry, read; undefined for any other text. */
const containerOf = (text: string): object | undefined =>
  text.includes(FRODO_SECRET) ? readJsonContainer(text) : undefined;

/**
 * Whether a value holds an encrypted entry anywhere, also inside a JSON text, or an object with the member of an entry in another
 * shape.
 * @param {unknown} value the value
 * @returns {boolean} true if it does
 */
export function holdsFrodoSecret(value: unknown): boolean {
  const seen = new Set<unknown>();
  const left: unknown[] = [value];
  while (left.length > 0) {
    const next = left.pop();
    if (typeof next === 'string') {
      const json = containerOf(next);
      if (json !== undefined) left.push(json);
      continue;
    }
    if (
      next === null ||
      typeof next !== 'object' ||
      ArrayBuffer.isView(next) ||
      seen.has(next)
    ) {
      continue;
    }
    if (frodoSecretState(next) !== 'none') return true;
    seen.add(next);
    for (const member of Object.values(next)) left.push(member);
  }
  return false;
}

/**
 * A copy of a value in which every encrypted entry, also one inside a JSON text, is replaced. The value itself is handed back
 * when it holds none, and it is never changed.
 * @param {unknown} value the value
 * @param {(entry: FrodoSecretEntry) => unknown} replacement what stands in the place of an entry
 * @returns {unknown} the value without entries
 */
export function replaceFrodoSecrets(
  value: unknown,
  replacement: (entry: FrodoSecretEntry) => unknown,
  depth = 0
): unknown {
  if (depth > MAX_DEPTH) return value;
  if (typeof value === 'string') {
    const json = containerOf(value);
    if (json === undefined) return value;
    const replaced = replaceFrodoSecrets(json, replacement, depth + 1);
    return replaced === json ? value : writeJsonLike(replaced, value);
  }
  if (value === null || typeof value !== 'object') return value;
  if (frodoSecretState(value) === 'entry') {
    return replacement(
      (value as Record<string, unknown>)[FRODO_SECRET] as FrodoSecretEntry
    );
  }
  let changed = false;
  const member = (held: unknown) => {
    const replaced = replaceFrodoSecrets(held, replacement, depth + 1);
    changed ||= replaced !== held;
    return replaced;
  };
  if (Array.isArray(value)) {
    const copy = value.map(member);
    return changed ? copy : value;
  }
  if (!isPlainObject(value)) return value;
  const copy = Object.fromEntries(
    Object.entries(value).map(([name, held]) => [name, member(held)])
  );
  return changed ? copy : value;
}

/**
 * What stands for an entry that cannot be opened: {@link UNOPENED_SECRET}, or a list that holds only it for a list, so that code
 * that joins the lines of a script gets one.
 * @param {FrodoSecretEntry} entry the entry
 * @returns {string | string[]} what stands for it
 */
export function unopened(entry: FrodoSecretEntry): string | string[] {
  return entry.list === true ? [UNOPENED_SECRET] : UNOPENED_SECRET;
}

/**
 * Whether a value stands for a secret that could not be opened.
 * @param {unknown} value the value of a member
 * @returns {boolean} true for {@link UNOPENED_SECRET} or a list of only it
 */
export function isUnopened(value: unknown): boolean {
  return (
    value === UNOPENED_SECRET ||
    (Array.isArray(value) && value.length === 1 && value[0] === UNOPENED_SECRET)
  );
}
