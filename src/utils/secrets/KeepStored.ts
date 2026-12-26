/**
 * A write that carries the mask of a secret keeps the stored value of the same object (see `MaskResults.ts` for the mask and
 * `index.ts` of this folder for the whole of the rules). Pure: it reads no tenant and no file, and prints nothing.
 *
 * Where the stored value cannot be told, nothing may be sent: the object has no value at the same place, the mask stands
 * inside a longer text, or an entry of a list cannot be matched to one entry of the stored list.
 */
import { shownInMessage } from '../FileSetPathUtils';
import { MASKED_VALUE, readJsonContainer, writeJsonLike } from './MaskResults';

const ENCODED = Buffer.from(MASKED_VALUE).toString('base64');
const UNPADDED = ENCODED.replace(/=+$/, '');

/** The forms in which the mask stands for a whole value: as it is, and in base64, as a script or a secret is sent. */
const WHOLE_FORMS: ReadonlySet<string> = new Set([
  MASKED_VALUE,
  ENCODED,
  UNPADDED,
]);

/** The mask as a form or a URL carries it. */
const PERCENT_ENCODED = encodeURIComponent(MASKED_VALUE).toLowerCase();

/** The members that tell an entry of a list from the others, the first that an entry has. */
const IDENTITY_MEMBERS = ['_id', 'id', 'name'] as const;

/** The deepest a value is read; no configuration is deeper. */
const MAX_DEPTH = 256;

/** Why a stored value cannot be told. */
export type NotKeptReason =
  'no stored value' | 'inside a longer text' | 'no matching entry';

/** The place where the mask stands and no stored value can take its place. */
export type NotKept = { path: (string | number)[]; why: NotKeptReason };

class Refusal extends Error {
  constructor(readonly notKept: NotKept) {
    super(notKept.why);
  }
}

function textHoldsMask(text: string): boolean {
  return (
    text.includes(MASKED_VALUE) ||
    text.includes(UNPADDED) ||
    (text.includes('%') && text.toLowerCase().includes(PERCENT_ENCODED))
  );
}

/**
 * A place as a message tells it: the names of the members with a dot between them and the place of an entry of a list in square
 * brackets. The names come from a caller or a tenant, so they are escaped and cut.
 * @param {(string | number)[]} path the place
 * @returns {string} the words, between quotes
 */
export function placeInWords(path: (string | number)[]): string {
  const place = path.reduce<string>(
    (words, step) =>
      typeof step === 'number'
        ? `${words}[${step}]`
        : `${words}${words && '.'}${step}`,
    ''
  );
  return `"${shownInMessage(place)}"`;
}

/**
 * Whether a value carries the mask anywhere: in a text, in the name of a member, in bytes or in the parameters of a form.
 * @param {unknown} value the value, for example the body of a request
 * @returns {boolean} true if it does
 */
export function holdsMask(value: unknown): boolean {
  const seen = new Set<object>();
  const left: unknown[] = [value];
  while (left.length > 0) {
    const next = left.pop();
    if (typeof next === 'string') {
      if (textHoldsMask(next)) return true;
      continue;
    }
    if (next === null || typeof next !== 'object' || seen.has(next)) continue;
    seen.add(next);
    if (Buffer.isBuffer(next)) {
      if (textHoldsMask(next.toString('utf8'))) return true;
    } else if (next instanceof URLSearchParams) {
      left.push([...next]);
    } else {
      for (const [name, member] of Object.entries(next)) {
        if (textHoldsMask(name)) return true;
        left.push(member);
      }
    }
  }
  return false;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** The value of a member that an object has itself. */
function ownMember(holder: unknown, name: string): unknown {
  return isPlainObject(holder) && Object.hasOwn(holder, name)
    ? holder[name]
    : undefined;
}

/** Whether a stored value can be kept: there is one, and it is not the mask itself. */
function isStoredValue(value: unknown): boolean {
  return (
    value !== undefined && value !== null && value !== '' && !holdsMask(value)
  );
}

/** Whether what is written says the same as what is stored, wherever it does not carry the mask. */
function saysTheSame(
  written: unknown,
  stored: unknown,
  depth: number
): boolean {
  if (depth > MAX_DEPTH) return false;
  if (typeof written === 'string' && WHOLE_FORMS.has(written)) {
    return isStoredValue(stored);
  }
  if (Array.isArray(written)) {
    return (
      Array.isArray(stored) &&
      stored.length === written.length &&
      written.every((entry, i) => saysTheSame(entry, stored[i], depth + 1))
    );
  }
  if (isPlainObject(written)) {
    return (
      isPlainObject(stored) &&
      Object.entries(written).every(([name, member]) =>
        saysTheSame(member, ownMember(stored, name), depth + 1)
      )
    );
  }
  return written === stored;
}

/** The entry of the stored list that an entry of the written list is. */
function storedEntry(
  list: unknown[],
  index: number,
  stored: unknown,
  path: (string | number)[]
): unknown {
  const refuse = (why: NotKeptReason): never => {
    throw new Refusal({ path: [...path, index], why });
  };
  if (!Array.isArray(stored)) return refuse('no stored value');
  const entry = list[index];
  for (const identity of IDENTITY_MEMBERS) {
    const name = ownMember(entry, identity);
    if (
      (typeof name !== 'string' && typeof name !== 'number') ||
      holdsMask(name)
    ) {
      continue;
    }
    const same = (other: unknown) => ownMember(other, identity) === name;
    const held = stored.filter(same);
    // one entry of that name on both sides, so that no value goes to another entry
    return held.length === 1 && list.filter(same).length === 1
      ? held[0]
      : refuse('no matching entry');
  }
  // without a name, the place tells the entry, and only when nothing else of it changed
  return stored.length === list.length && saysTheSame(entry, stored[index], 0)
    ? stored[index]
    : refuse('no matching entry');
}

function keep(
  written: unknown,
  stored: unknown,
  path: (string | number)[]
): unknown {
  const refuse = (why: NotKeptReason): never => {
    throw new Refusal({ path, why });
  };
  if (path.length > MAX_DEPTH) return refuse('no stored value');
  if (typeof written === 'string') {
    if (WHOLE_FORMS.has(written)) {
      return isStoredValue(stored) ? stored : refuse('no stored value');
    }
    if (!textHoldsMask(written)) return written;
    // a JSON text is kept member by member
    const json = readJsonContainer(written);
    if (json === undefined) return refuse('inside a longer text');
    const held =
      typeof stored === 'string' ? readJsonContainer(stored) : undefined;
    if (held === undefined) return refuse('no stored value');
    return writeJsonLike(keep(json, held, path), written);
  }
  if (!holdsMask(written)) return written;
  if (Array.isArray(written)) {
    return written.map((entry, index) =>
      holdsMask(entry)
        ? keep(entry, storedEntry(written, index, stored, path), [
            ...path,
            index,
          ])
        : entry
    );
  }
  if (!isPlainObject(written)) return refuse('inside a longer text');
  return Object.fromEntries(
    Object.entries(written).map(([name, member]) => {
      if (textHoldsMask(name)) {
        throw new Refusal({
          path: [...path, name],
          why: 'inside a longer text',
        });
      }
      return [
        name,
        holdsMask(member)
          ? keep(member, ownMember(stored, name), [...path, name])
          : member,
      ];
    })
  );
}

/**
 * What is to be sent for a body that carries the mask: a copy of it with the stored value of the same object in the place of
 * each mask, or the first place where there is none. Nothing that is given is changed.
 * @param {unknown} body what would be written, as plain JSON data
 * @param {unknown} stored the object as it is stored
 * @returns {{ body: unknown } | { notKept: NotKept }} the body to send, or where no stored value can be told
 */
export function keepStoredValues(
  body: unknown,
  stored: unknown
): { body: unknown } | { notKept: NotKept } {
  try {
    return { body: keep(body, stored, []) };
  } catch (error) {
    if (error instanceof Refusal) return { notKept: error.notKept };
    throw error;
  }
}

/**
 * The first place of the arguments of a call where the mask stands inside a longer text, which no stored value can take the
 * place of. The mask as a whole value is none, also in a JSON text.
 * @param {unknown} value the arguments
 * @returns {(string | number)[] | undefined} the place, or undefined when there is none
 */
export function maskInsideText(
  value: unknown
): (string | number)[] | undefined {
  const find = (
    next: unknown,
    path: (string | number)[]
  ): (string | number)[] | undefined => {
    if (path.length > MAX_DEPTH) return holdsMask(next) ? path : undefined;
    if (typeof next === 'string') {
      if (WHOLE_FORMS.has(next) || !textHoldsMask(next)) return undefined;
      const json = readJsonContainer(next);
      return json === undefined ? path : find(json, path);
    }
    if (next === null || typeof next !== 'object') return undefined;
    for (const [name, member] of Object.entries(next)) {
      const step = Array.isArray(next) ? Number(name) : name;
      if (textHoldsMask(name)) return [...path, step];
      const found = find(member, [...path, step]);
      if (found) return found;
    }
    return undefined;
  };
  return find(value, []);
}
