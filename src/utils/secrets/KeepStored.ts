/**
 * A write that carries the mask of a secret keeps the stored value of the same object at the same destination (see
 * `MaskResults.ts` for the mask and `index.ts` of this folder for the whole of the rules). Pure: it reads no tenant and no
 * file, and prints nothing.
 *
 * Where the stored value cannot be told, or where keeping it would send it somewhere else, nothing may be sent: the object has
 * no value at the same place, the mask stands inside a longer text, an entry of a list cannot be matched to one entry of the
 * stored list, or the write changes or adds a member that says where the object sends what it holds (a host, a URL, a port).
 * A destination that the write leaves out is no change.
 */
import { shownInMessage } from '../FileSetPathUtils';
import { MASKED_VALUE, readJsonContainer, writeJsonLike } from './MaskResults';
import { isSecretMemberName } from './ReplaceSecrets';
import { isResultSecretName } from './SecretNames';
import { isDestinationName } from './SecretPlaces';
import { ABSOLUTE_URL } from './SecretShapes';

const ENCODED = Buffer.from(MASKED_VALUE).toString('base64');
const UNPADDED = ENCODED.replace(/=+$/, '');

/** The forms in which the mask stands for a whole value: as it is, and in base64, as a script or a secret is sent. */
const WHOLE_FORMS: ReadonlySet<string> = new Set([
  MASKED_VALUE,
  ENCODED,
  UNPADDED,
]);

/**
 * What a longer text in base64 holds of the mask, wherever in it the mask stands: the characters that only the mask decides,
 * for each of the three places that it can have in a group of three bytes.
 */
const BASE64_FRAGMENTS: readonly string[] = [0, 1, 2].flatMap((offset) => {
  const fragment = Buffer.concat([
    Buffer.alloc(offset),
    Buffer.from(MASKED_VALUE),
  ])
    .toString('base64')
    .slice(
      Math.ceil((8 * offset) / 6),
      Math.floor((8 * (offset + MASKED_VALUE.length)) / 6)
    );
  return [fragment, fragment.replace(/\+/g, '-').replace(/\//g, '_')];
});

/** A character that a JSON text writes as an escape; a run of backslashes is read once. */
const JSON_ESCAPE = /(?<!\\)\\+u([0-9a-fA-F]{4})/g;

/** A character that a form or a URL writes percent-encoded. */
const PERCENT_ESCAPE = /%([0-9a-fA-F]{2})/g;

const fromHex = (_match: string, hex: string) =>
  String.fromCharCode(parseInt(hex, 16));

/** The members that name an entry of a list. */
const IDENTITY_MEMBERS = ['_id', 'id', 'name'] as const;

/** The deepest a value is read; no configuration is deeper. */
const MAX_DEPTH = 256;

/** Why a stored value cannot be kept. */
export type NotKeptReason =
  | 'no stored value'
  | 'inside a longer text'
  | 'no matching entry'
  | 'changes where it is sent';

/** The place where the mask stands, or the destination that changes, and why nothing is sent. */
export type NotKept = { path: (string | number)[]; why: NotKeptReason };

class Refusal extends Error {
  constructor(readonly notKept: NotKept) {
    super(notKept.why);
  }
}

/** What one write is read with. Each list is indexed once, so that a long list costs no more than its length. */
type Run = {
  /** the objects and lists of the body that carry the mask */
  holders: Set<object>;
  /** the stored entry of each entry of a list that keeps a value */
  matched: Map<unknown, unknown>;
  indexes: Map<unknown[], Map<string, Map<unknown, unknown[]>>>;
  texts: Map<unknown[], Set<string>>;
};

/**
 * Whether a text holds the mask: as it is, inside a longer text that is written in base64, or with characters that a JSON text
 * or a form writes as escapes (`\u003cfrodo:masked>`), also escaped again.
 */
function textHoldsMask(text: string): boolean {
  if (text.includes(MASKED_VALUE)) return true;
  if (BASE64_FRAGMENTS.some((fragment) => text.includes(fragment))) return true;
  let read = text;
  for (let level = 0; level < 3; level += 1) {
    if (!read.includes('\\u') && !read.includes('%')) return false;
    const next = read
      .replace(JSON_ESCAPE, fromHex)
      .replace(PERCENT_ESCAPE, fromHex);
    if (next === read) return false;
    if (next.includes(MASKED_VALUE)) return true;
    read = next;
  }
  return false;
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
 * Add, to a set, every object and list of a value that carries the mask. It is done with a list of what is left to look at and
 * not with calls, so that no depth makes it fail, and looks at each object once.
 */
function addHolders(value: unknown, holders: Set<object>): void {
  if (value === null || typeof value !== 'object') return;
  const above = new Map<object, object[]>([[value, []]]);
  const carrying: object[] = [];
  const left: object[] = [value];
  for (let next = left.pop(); next; next = left.pop()) {
    if (Buffer.isBuffer(next)) {
      if (textHoldsMask(next.toString('utf8'))) carrying.push(next);
      continue;
    }
    const members: [string, unknown][] =
      next instanceof URLSearchParams
        ? [...next].map(([name, member]) => [name, member])
        : Object.entries(next);
    for (const [name, member] of members) {
      if (
        textHoldsMask(name) ||
        (typeof member === 'string' && textHoldsMask(member))
      ) {
        carrying.push(next);
      }
      if (member === null || typeof member !== 'object') continue;
      const holding = above.get(member);
      if (holding) {
        holding.push(next);
      } else {
        above.set(member, [next]);
        left.push(member);
      }
    }
  }
  // what carries the mask passes that on to everything that holds it
  for (let next = carrying.pop(); next; next = carrying.pop()) {
    if (holders.has(next)) continue;
    holders.add(next);
    for (const holder of above.get(next) ?? []) carrying.push(holder);
  }
}

/**
 * Whether a value carries the mask anywhere: in a text, in the name of a member, in bytes or in the parameters of a form.
 * @param {unknown} value the value, for example the body of a request
 * @returns {boolean} true if it does
 */
export function holdsMask(value: unknown): boolean {
  if (typeof value === 'string') return textHoldsMask(value);
  const holders = new Set<object>();
  addHolders(value, holders);
  return holders.has(value as object);
}

/** Whether a part of the body that is being read carries the mask. */
function carries(value: unknown, run: Run): boolean {
  if (typeof value === 'string') return textHoldsMask(value);
  return value !== null && typeof value === 'object' && run.holders.has(value);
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

/** The names that an entry of a list has, each with the member that holds it. A name that carries the mask names nothing. */
function namesOf(entry: unknown, run: Run): [string, string | number][] {
  return IDENTITY_MEMBERS.flatMap((member): [string, string | number][] => {
    const name = ownMember(entry, member);
    return (typeof name === 'string' || typeof name === 'number') &&
      !carries(name, run)
      ? [[member, name]]
      : [];
  });
}

/** The entries of a list by one of the members that name them. */
function entriesBy(
  list: unknown[],
  member: string,
  run: Run
): Map<unknown, unknown[]> {
  const members = run.indexes.get(list) ?? new Map();
  run.indexes.set(list, members);
  let entries = members.get(member);
  if (!entries) {
    entries = new Map<unknown, unknown[]>();
    for (const entry of list) {
      const name = ownMember(entry, member);
      const same = entries.get(name);
      if (same) same.push(entry);
      else entries.set(name, [entry]);
    }
    members.set(member, entries);
  }
  return entries;
}

/**
 * The entry of the stored list that an entry of the written list is. Every member that names it has to point to the same stored
 * entry, and to one entry on each side, so that no value goes to another entry. Without a name, the place tells the entry, and
 * only when nothing else of it changed.
 */
function storedEntry(
  list: unknown[],
  index: number,
  stored: unknown,
  path: (string | number)[],
  run: Run
): unknown {
  const refuse = (why: NotKeptReason): never => {
    throw new Refusal({ path: [...path, index], why });
  };
  if (!Array.isArray(stored)) return refuse('no stored value');
  const entry = list[index];
  const names = namesOf(entry, run);
  if (names.length === 0) {
    return stored.length === list.length && saysTheSame(entry, stored[index], 0)
      ? stored[index]
      : refuse('no matching entry');
  }
  let found: unknown;
  for (const [member, name] of names) {
    const held = entriesBy(stored, member, run).get(name);
    const written = entriesBy(list, member, run).get(name);
    if (
      held?.length !== 1 ||
      written?.length !== 1 ||
      (found !== undefined && held[0] !== found)
    ) {
      return refuse('no matching entry');
    }
    found = held[0];
  }
  return found;
}

function keep(
  written: unknown,
  stored: unknown,
  path: (string | number)[],
  run: Run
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
    addHolders(json, run.holders);
    return writeJsonLike(keep(json, held, path, run), written);
  }
  if (!carries(written, run)) return written;
  if (Array.isArray(written)) {
    return written.map((entry, index) => {
      if (!carries(entry, run)) return entry;
      const held = storedEntry(written, index, stored, path, run);
      run.matched.set(entry, held);
      return keep(entry, held, [...path, index], run);
    });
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
        carries(member, run)
          ? keep(member, ownMember(stored, name), [...path, name], run)
          : member,
      ];
    })
  );
}

/** The value inside the wrapper that AM puts around a property, `{ inherited, value }`, or the value itself. */
function unwrapped(value: unknown): unknown {
  return isPlainObject(value) &&
    Object.hasOwn(value, 'value') &&
    Object.keys(value).every((name) => name === 'inherited' || name === 'value')
    ? value.value
    : value;
}

/** Whether a value is a text, a number, a switch, nothing, or a list of those. */
function isScalar(value: unknown): boolean {
  const single = (entry: unknown) =>
    entry === null || typeof entry !== 'object';
  return single(value) || (Array.isArray(value) && value.every(single));
}

/** Whether a value is an absolute URL, or a list that holds one. */
function isUrl(value: unknown): boolean {
  return [value]
    .flat()
    .some((entry) => typeof entry === 'string' && ABSOLUTE_URL.test(entry));
}

/** Whether two values of a destination say the same place; all that say nothing are the same. */
function samePlace(first: unknown, second: unknown): boolean {
  const nothing = (value: unknown) =>
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0);
  return nothing(first) || nothing(second)
    ? nothing(first) && nothing(second)
    : JSON.stringify(first) === JSON.stringify(second);
}

/** Whether a member of an object says where the object sends what it holds, also as the value of a name and value pair. */
function isDestination(holder: Record<string, unknown>, name: string): boolean {
  return (
    isDestinationName(name) ||
    (name === 'value' &&
      ['name', 'key'].some((member) => {
        const of = holder[member];
        return typeof of === 'string' && isDestinationName(of);
      }))
  );
}

/** Whether a new entry of a list holds, at any depth, a secret of its own, so that it takes no stored value along. */
function bringsSecret(entry: unknown): boolean {
  const left: unknown[] = [entry];
  while (left.length > 0) {
    const next = left.pop();
    if (next === null || typeof next !== 'object') continue;
    for (const [name, member] of Object.entries(next)) {
      if (
        (isSecretMemberName(name) || isResultSecretName(name, member)) &&
        ((typeof member === 'string' && member !== '') ||
          typeof member === 'number' ||
          ownMember(member, '$crypto') !== undefined)
      ) {
        return true;
      }
      left.push(member);
    }
  }
  return false;
}

/** The stored entry that an entry without a mask stands for, if one can be told: by its first name, else by its place. */
function counterpart(
  list: unknown[],
  index: number,
  stored: unknown,
  run: Run
): unknown {
  if (!Array.isArray(stored)) return undefined;
  const name = namesOf(list[index], run)[0];
  return name
    ? entriesBy(stored, name[0], run).get(name[1])?.[0]
    : stored[index];
}

/** Whether the stored list has an entry that is written as this one is. */
function isStoredAsItIs(entry: unknown, stored: unknown, run: Run): boolean {
  if (!Array.isArray(stored)) return false;
  let texts = run.texts.get(stored);
  if (!texts) {
    texts = new Set(stored.map((held) => JSON.stringify(held)));
    run.texts.set(stored, texts);
  }
  return texts.has(JSON.stringify(entry));
}

/**
 * Refuse a write that keeps a stored value and changes or adds a destination anywhere: a member whose name says where the
 * object sends what it holds, or a value that is or was an absolute URL. `kept` is what would be sent, so that a destination
 * that is kept as a whole is no change. In a list whose entries keep values, a new or unchanged entry that brings a secret of
 * its own is not looked at: nothing that is kept goes with it.
 */
function refuseMoved(
  written: unknown,
  kept: unknown,
  stored: unknown,
  path: (string | number)[],
  run: Run
): void {
  const refuse = (at: (string | number)[]): never => {
    throw new Refusal({ path: at, why: 'changes where it is sent' });
  };
  if (path.length > MAX_DEPTH) return refuse(path);
  const json =
    typeof written === 'string' ? readJsonContainer(written) : undefined;
  if (json !== undefined) {
    addHolders(json, run.holders);
    return refuseMoved(
      json,
      readJsonContainer(String(kept)),
      typeof stored === 'string' ? readJsonContainer(stored) : undefined,
      path,
      run
    );
  }
  if (Array.isArray(written)) {
    const listKeeps = written.some((entry) => carries(entry, run));
    written.forEach((entry, index) => {
      const keeps = carries(entry, run);
      if (!keeps && listKeeps && bringsSecret(entry)) return;
      if (!keeps && isStoredAsItIs(entry, stored, run)) return;
      refuseMoved(
        entry,
        (kept as unknown[])?.[index],
        run.matched.get(entry) ?? counterpart(written, index, stored, run),
        [...path, index],
        run
      );
    });
    return;
  }
  if (!isPlainObject(written)) return;
  for (const [name, member] of Object.entries(written)) {
    const now = ownMember(kept, name);
    const before = ownMember(stored, name);
    const value = unwrapped(member);
    const isText =
      typeof value === 'string' && readJsonContainer(value) !== undefined;
    if (!isScalar(value) || isText) {
      refuseMoved(member, now, before, [...path, name], run);
      continue;
    }
    const sent = unwrapped(now);
    const was = unwrapped(before);
    if (
      (isDestination(written, name) || isUrl(sent) || isUrl(was)) &&
      !samePlace(sent, was)
    ) {
      refuse([...path, name]);
    }
  }
}

/**
 * What is to be sent for a body that carries the mask: a copy of it with the stored value of the same object in the place of
 * each mask, or the first reason why nothing is sent. A stored value is kept only for the same object at the same
 * destination: a write that keeps one and changes or adds a host, a URL, a port or the like, anywhere in the body, is not
 * sent; a destination that it leaves out is no change. Nothing that is given is changed.
 * @param {unknown} body what would be written, as plain JSON data
 * @param {unknown} stored the object as it is stored
 * @returns {{ body: unknown } | { notKept: NotKept }} the body to send, or where and why nothing is sent
 */
export function keepStoredValues(
  body: unknown,
  stored: unknown
): { body: unknown } | { notKept: NotKept } {
  const run: Run = {
    holders: new Set(),
    matched: new Map(),
    indexes: new Map(),
    texts: new Map(),
  };
  addHolders(body, run.holders);
  try {
    const kept = keep(body, stored, [], run);
    refuseMoved(body, kept, stored, [], run);
    return { body: kept };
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
