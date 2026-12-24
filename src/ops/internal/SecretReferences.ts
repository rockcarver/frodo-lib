import { createHash } from 'crypto';
import { shownInMessage } from '../../utils/FileSetPathUtils';
import { compareOrdinal } from '../../utils/FileSetUtils';
import {
  ADDED_SECRET_MEMBER_NAMES,
  SECRET_MEMBER_NAMES,
} from '../../utils/SensitiveDataUtils';
import { type AfterOverrides } from './FileSetEngine';

/**
 * The secrets of an object that a pull turns into references, for the types whose objects are config entities that hold
 * secrets under names of their own (a connector definition, a remote proxy). A secret is never written to a file in the clear
 * (https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0013-secrets-are-never-exported-in-the-clear.md, secrets are
 * never exported in the clear), and the pull does not refuse the object for it: it writes a reference to an ESV in the place of the
 * value, so that a person puts the value into the ESV and a push writes the reference as it is. What the pull did is told, one
 * sentence for each reference that it made, and the sentence never holds a value.
 *
 * The functions here are pure: they read no tenant and no file, keep no state outside the namer that the caller makes for one
 * pull, and print nothing. They are internal: none is on the facade.
 */

/**
 * The longest name that a reference gets, in characters, from `esv.` to the last segment. The limit that the platform puts on the
 * id of an ESV was not read from a tenant: 100 is a proposal, kept in this one place, and a name that is longer is cut with a
 * checksum (see {@link createReferenceNamer}).
 */
export const ESV_NAME_LIMIT = 100;

/** How many hexadecimal characters of a checksum a cut or a repeated name ends with. */
const CHECKSUM_LENGTH = 8;

/**
 * What a secret may be when it is a text and is left as it is: a reference to an ESV or to a property of the server, `&{`, a name
 * of one or more letters, digits, dots, hyphens and underscores, and `}`, and nothing else. A reference with a default
 * (`&{name|default}`) is not one, because the default is a value in the clear.
 */
export const SECRET_REFERENCE = /^&\{[A-Za-z0-9._-]+\}$/;

export { SECRET_MEMBER_NAMES };

/** The characters of the type of an encrypted value. */
export const ENCRYPTION_TYPE = /^[A-Za-z0-9._-]+$/;

/**
 * Whether a value is an object that is neither `null` nor a list.
 * @param {unknown} value the value
 * @returns {boolean} true for an object
 */
export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Whether a value is an encrypted value in the closed shape that IDM writes: an object with `$crypto` as its only member, which
 * holds exactly a `type` and a `value`; the type is a text of letters, digits, dots, hyphens and underscores, and the value is an
 * object that holds a text `data` that is not empty and nothing but texts and numbers. It is the shape of every encrypted value
 * that was recorded and of a hash. It is a shape and not a proof: what is in `data` is not looked at.
 * @param {unknown} value the value of a member
 * @returns {boolean} true for an encrypted value of that shape
 */
export function isEncryptedValue(value: unknown): boolean {
  if (!isObject(value)) return false;
  const names = Object.keys(value);
  const envelope = value.$crypto;
  if (names.length !== 1 || names[0] !== '$crypto' || !isObject(envelope)) {
    return false;
  }
  const parts = Object.keys(envelope);
  if (
    parts.length !== 2 ||
    !parts.includes('type') ||
    !parts.includes('value')
  ) {
    return false;
  }
  const { type, value: inner } = envelope;
  if (typeof type !== 'string' || !ENCRYPTION_TYPE.test(type)) return false;
  if (!isObject(inner)) return false;
  const { data } = inner;
  return (
    typeof data === 'string' &&
    data !== '' &&
    Object.keys(inner).includes('data') &&
    Object.values(inner).every(
      (member) => typeof member === 'string' || typeof member === 'number'
    )
  );
}

/**
 * Whether the name of a member is one that holds a secret: one of the names of {@link SECRET_MEMBER_NAMES}, in any case and with or
 * without `_` and `-`, the whole name and not a part of it.
 * @param {string} name the name of the member
 * @returns {boolean} true for a name that holds a secret
 */
export function isSecretMemberName(name: string): boolean {
  return SECRET_MEMBER_NAMES.has(comparedName(name));
}

/** A name in the form that {@link SECRET_MEMBER_NAMES} holds it in: lower case, with no `_` and no `-`. */
const comparedName = (name: string): string =>
  name.toLowerCase().replace(/[_-]/g, '');

/** The members of an object and the entries of a list, as a walk for secrets reads them (see {@link entryPlacesOf}). */
function membersOf(holder: object): unknown[] {
  const names: (string | number)[] = Array.isArray(holder)
    ? [
        ...entryPlacesOf(holder),
        ...Object.keys(holder).filter((name) => !isListIndexName(name)),
      ]
    : Object.keys(holder);
  return names.map((name) => (holder as Record<string, unknown>)[name]);
}

/**
 * Make the question whether a value is, or holds at any depth, a value in the clear: a number, or a text that `isClear` says
 * is a secret. An encrypted value of the closed shape is not looked into. It remembers the answer for each object that it
 * looked at, so that the questions of one walk about values that lie in each other cost the size of the values once, and it
 * is done with lists of what is left to do and not with calls, so that no depth makes it fail.
 * @param {(text: string) => boolean} isClear whether a text is a secret in the clear
 * @returns {(value: unknown) => boolean} the question
 */
function createClearValueTest(
  isClear: (text: string) => boolean
): (value: unknown) => boolean {
  const known = new WeakMap<object, boolean>();
  const isClearScalar = (value: unknown): boolean =>
    typeof value === 'number' || (typeof value === 'string' && isClear(value));
  return (value) => {
    if (value === null || typeof value !== 'object') {
      return isClearScalar(value);
    }
    const answer = known.get(value);
    if (answer !== undefined) return answer;
    // the objects that are new, each with the new objects that hold it, and the ones that hold a value in the clear
    const holders = new Map<object, object[]>([[value, []]]);
    const holding: object[] = [];
    const left: object[] = [value];
    for (let next = left.pop(); next; next = left.pop()) {
      if (isEncryptedValue(next)) continue;
      for (const member of membersOf(next)) {
        if (member === null || typeof member !== 'object') {
          if (isClearScalar(member)) holding.push(next);
          continue;
        }
        const before = known.get(member);
        if (before === true) holding.push(next);
        if (before !== undefined) continue;
        const above = holders.get(member);
        if (above) {
          above.push(next);
        } else {
          holders.set(member, [next]);
          left.push(member);
        }
      }
    }
    for (const object of holders.keys()) known.set(object, false);
    // what holds a value in the clear passes that on to everything that holds it
    for (let next = holding.pop(); next; next = holding.pop()) {
      if (known.get(next)) continue;
      known.set(next, true);
      for (const holder of holders.get(next)) holding.push(holder);
    }
    return known.get(value);
  };
}

/**
 * Make the question of one walk that refuses a secret in the clear: whether it looks at the value of a member as that of a
 * secret. It does when the name holds one, and, for a name of {@link ADDED_SECRET_MEMBER_NAMES}, the value is or holds a
 * number or a text in the clear. The walk takes any other value as it takes the value of any other member, and looks into
 * it. Make one for each walk: it remembers what it looked at (see {@link createClearValueTest}).
 * @param {(text: string) => boolean} isClear whether a text is a secret in the clear in the entity of the walk
 * @returns {(name: string, value: unknown) => boolean} the question: true if the value has to be one that may be written for a
 * secret
 */
export function createSecretMemberTest(
  isClear: (text: string) => boolean
): (name: string, value: unknown) => boolean {
  const holdsClearValue = createClearValueTest(isClear);
  return (name, value) =>
    isSecretMemberName(name) &&
    (!ADDED_SECRET_MEMBER_NAMES.has(comparedName(name)) ||
      holdsClearValue(value));
}

/**
 * The checksum of a text: the first characters of the SHA-256 of the complete text, read as UTF-16 code units, in lower case
 * hexadecimal. It is the checksum of https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0027-a-name-that-does-not-fit-in-a-file-name-is-shortened-and-ends-with-a-checksum.md
 * (a name that does not fit is shortened and ends with a checksum), with the length that the caller asks for.
 * @param {string} text the complete text
 * @param {number} length how many hexadecimal characters to give
 * @returns {string} the checksum
 */
export function checksumOf(text: string, length: number): string {
  return createHash('sha256')
    .update(text, 'utf16le')
    .digest('hex')
    .slice(0, length);
}

/**
 * The segments that a name gives to a reference: the name in lower case, cut at every character that is not a letter of the
 * alphabet `a` to `z` or a digit (`-`, `_`, `.`, a blank, any letter with an accent), the empty parts dropped. A reference to an
 * ESV is lower case letters and digits between separators and nothing else.
 * @param {string | number} name a name of an object or of a member, or the place of an entry of a list
 * @returns {string[]} the segments, none for a name that holds no letter and no digit
 */
function segmentsOf(name: string | number): string[] {
  return String(name)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((segment) => segment !== '');
}

/**
 * What a namer remembers of a pull: the names that it has given. Make one for each pull and each split.
 * @property {(base: string, original: string) => string} nameOf gives the name to use for a name that is `esv.` and its segments, and the text that it was made from
 */
export type ReferenceNamer = {
  nameOf: (base: string, original: string) => string;
};

/**
 * Make the namer of one pull: it gives each secret the name of its reference, and gives no name twice, so that two secrets never
 * share an ESV by accident. The name of a reference is `esv.`, the words of the type, the segments of the name of the object and
 * the segments of the place of the member; a name is not repeated and not longer than {@link ESV_NAME_LIMIT}:
 * - A name that another secret of the same pull has (`a-b` and `a.b` both give `a.b`, `Zion` and `zion` both give `zion`) gets a
 *   segment that is the checksum of the text that it was made from, on the later one. The secrets are taken in the order that
 *   the caller walks them, which is the same whatever order the tenant answered in. When the checksum is not enough (two checksums
 *   of 8 characters are the same) the whole SHA-256 follows; a name that is still taken is an error, because two secrets would
 *   share one ESV.
 * - A name that is longer than the limit is cut: the start of it, a dot and the checksum of the complete name, so that two long
 *   names that start alike have their own names, and the cut name is not longer than the limit.
 * @param {(text: string, length: number) => string} checksum Optional. The checksum function. Default: the first characters of the SHA-256 of the text as UTF-16; a test gives another one to make two names meet
 * @returns {ReferenceNamer} the namer
 */
export function createReferenceNamer({
  checksum = checksumOf,
}: {
  checksum?: (text: string, length: number) => string;
} = {}): ReferenceNamer {
  const taken = new Set<string>();
  const fit = (name: string): string => {
    if (name.length <= ESV_NAME_LIMIT) return name;
    // the room for the cut: the dot and the checksum
    const room = ESV_NAME_LIMIT - 1 - CHECKSUM_LENGTH;
    const start = name.slice(0, room).replace(/\.+$/, '');
    return `${start}.${checksum(name, CHECKSUM_LENGTH)}`;
  };
  return {
    nameOf: (base, original) => {
      for (const candidate of [
        base,
        `${base}.${checksum(original, CHECKSUM_LENGTH)}`,
        `${base}.${checksum(original, 64)}`,
      ]) {
        const name = fit(candidate);
        if (!taken.has(name)) {
          taken.add(name);
          return name;
        }
      }
      throw new Error(
        'Two secrets of one pull would share the name of one reference'
      );
    },
  };
}

/**
 * One secret that was replaced by a reference.
 * @property {(string | number)[]} path where the secret was, from the top of the object: the names of the members, and the place of an entry of a list as a number
 * @property {string} reference the reference that stands in its place, `&{esv...}`
 */
export type ReplacedSecret = {
  path: (string | number)[];
  reference: string;
};

/**
 * One value that the walk has still to look at, with the object or list that holds it, and whether it stands below a member that
 * is called like a secret (`secret`): then every text in it is a secret, whatever it is called or wherever it stands in a list.
 */
type Step = {
  holder: Record<string, unknown> | unknown[];
  key: string;
  path: (string | number)[];
  secret: boolean;
};

/** What the name of an index of a list looks like: digits, with no leading zero. */
const LIST_INDEX = /^(0|[1-9]\d*)$/;

/** The length that no list can pass: the largest index of a list is one less. */
const LIST_LENGTH_LIMIT = 4294967295;

/**
 * The longest list that is read place by place (see {@link entryPlacesOf}): one million. A list that is longer is read by the
 * places that it has as properties of its own, so that what the walk costs does not depend on a length that nothing holds.
 */
export const LIST_BY_PLACE_BOUND = 1000000;

/**
 * Whether the name of a property of a list is the name of an index, a place where the list can hold an entry: digits with no
 * leading zero, below 4294967295. `01`, `-1`, `1.5`, `1e3` and `4294967295` are properties of the list and no entries.
 * @param {string} name the name of the property
 * @returns {boolean} true if the name is the name of an index
 */
export function isListIndexName(name: string): boolean {
  return LIST_INDEX.test(name) && Number(name) < LIST_LENGTH_LIMIT;
}

/**
 * The places of the entries of a list that a walk looks at, in ascending order, for both walks (the one that replaces a secret
 * and the one that refuses it). The rule is the one of the file: what a file holds of a list is what `JSON.stringify` reads from
 * it, every place from `0` to the length less one through the ordinary read of a property. So
 * - the entries are never read through the iterator of the list, which a list can replace with one that yields nothing, and a
 *   walk does not depend on the order or the number of what the list says its keys are;
 * - a list of at most {@link LIST_BY_PLACE_BOUND} places is asked place by place, and a place is an entry when the list says it
 *   has one (`place in list`) or when reading the place gives a value (`list[place] !== undefined`, the read that
 *   `JSON.stringify` does, and a proxy can say that it has no entry and serve one all the same). So an entry that is an own
 *   property, one that is not enumerable, one that is a getter, one that the list inherits from its prototype and one that a
 *   proxy serves, whatever its `has` trap says, are all places, and a hole is none (no step is made for it). A trap of a proxy
 *   that throws, on either question, throws out of the walk, as a getter that throws does, and no file is written;
 * - a list that is longer (it can be `4294967295` long and hold one entry) is not asked place by place, because no memory or
 *   time is meant to go to a length: its places are the names of its own properties that are the name of an index (see
 *   {@link isListIndexName}), as numbers, in ascending numeric order and not in the order of the names. An entry that such a
 *   list only inherits, or that a proxy serves and does not name, is not a place.
 * @param {unknown[]} list the list
 * @returns {number[]} the places that the list has an entry at, in ascending order
 */
export function entryPlacesOf(list: unknown[]): number[] {
  const length = Math.trunc(Number(list.length));
  const places: number[] = [];
  if (length > LIST_BY_PLACE_BOUND) {
    for (const name of Object.getOwnPropertyNames(list)) {
      if (isListIndexName(name)) places.push(Number(name));
    }
    return places.sort((place, other) => place - other);
  }
  for (let place = 0; place < length; place += 1) {
    if (place in list || list[place] !== undefined) places.push(place);
  }
  return places;
}

/**
 * The members of an object or the entries of a list, as steps for the walk, in the order that the walk takes them: the members of
 * an object in ordinal order of their names (whatever order the tenant gave them in) and the entries of a list by place, the
 * places that {@link entryPlacesOf} gives. A list with holes costs what it holds and not what its length says, and a hole is no
 * step.
 * @param {Record<string, unknown> | unknown[]} holder the object or list
 * @param {(string | number)[]} path where the holder is
 * @param {boolean} secret whether the holder stands below a member that is called like a secret
 * @returns {Step[]} the steps
 */
function stepsOf(
  holder: Record<string, unknown> | unknown[],
  path: (string | number)[],
  secret: boolean
): Step[] {
  if (Array.isArray(holder)) {
    return entryPlacesOf(holder).map((place) => ({
      holder,
      key: String(place),
      path: [...path, place],
      secret,
    }));
  }
  return Object.keys(holder)
    .sort(compareOrdinal)
    .map((key) => ({ holder, key, path: [...path, key], secret }));
}

/**
 * Replace every secret of an object by a reference, in place, and say what was replaced. The whole object is walked, to any
 * depth (with a list of what is left to look at and not with calls, so that no depth makes it fail, and each object once, so that
 * a value that holds itself ends it), and nothing else is touched. A value is a secret when
 * - it is an object that has a `$crypto` member, wherever it stands and whatever its member is called, whatever other members it
 *   has: it is the envelope of IDM (the closed shape of an encrypted value, see {@link isEncryptedValue}, is the one that IDM
 *   writes). IDM makes ciphertext of a secret property when it writes it, so a property that came back as ciphertext is a
 *   secret, the ciphertext belongs to the tenant that made it, and what else such an object holds cannot be told from a secret,
 *   so the object is replaced as a whole by one reference and nothing keeps it, or
 * - it is a text that is not empty and is not a reference, at a member whose name holds a secret (see `SECRET_MEMBER_NAMES`) or
 *   anywhere below such a member: a text in the clear, and a reference with a default (`&{name|value}`), whose default is a value
 *   in the clear. A member called like a secret that holds a list or an object is a secret as a whole, so every text in it is
 *   replaced, whatever it is called and wherever it stands in a list, and the place of the reference goes on with the name of
 *   the member or the number of the entry.
 * Everything else stays as it is: a reference without a default, `null`, an empty text, an absent member, a number, a boolean,
 * and, when no member that is called like a secret holds it, a list and an object that has no `$crypto` member (it is walked into,
 * and the secrets in it are replaced). An object that is reached twice, once below a member that is called like a secret and once
 * not, is walked into again when it is reached below such a member, so that the way it was first reached does not decide.
 * @param {Record<string, unknown>} data the object, which is changed
 * @param {string} typeWord the words of the type in the name of a reference, as they stand between dots (`connector`, `remote.proxy`)
 * @param {string} objectName the name of the object, as the tenant has it
 * @param {ReferenceNamer} namer the namer of the pull
 * @param {string} namedMembersBelow Optional. The member of the object below which the names of the members that hold a secret count (a connector keeps its own properties below `configurationProperties`, and its schema has members called like a secret that hold objects); the place of a secret below it is told from there, and a secret elsewhere is told by its whole place. Default: every member counts, and the place is the whole place
 * @param {(name: string) => boolean} isSecretName Optional. Whether the name of a member is one that holds a secret, for a type in which a name of {@link SECRET_MEMBER_NAMES} means something else. Default: {@link isSecretMemberName}
 * @returns {ReplacedSecret[]} what was replaced, in the order of the walk
 */
export function replaceSecrets({
  data,
  typeWord,
  objectName,
  namer,
  namedMembersBelow,
  isSecretName = isSecretMemberName,
}: {
  data: Record<string, unknown>;
  typeWord: string;
  objectName: string;
  namer: ReferenceNamer;
  namedMembersBelow?: string;
  isSecretName?: (name: string) => boolean;
}): ReplacedSecret[] {
  const replaced: ReplacedSecret[] = [];
  if (!isObject(data)) return replaced;
  // each object that was walked, and whether it was walked as a secret: it is walked again, once, when it is reached as a secret
  // after it was reached as one that is not (the way it is reached decides what is replaced in it), and a value that holds itself
  // ends the walk, because each object is walked at most once as a secret and once as one that is not
  const seen = new Map<object, boolean>([[data, false]]);
  // the first step is taken first: the steps are put on the stack in reverse
  const stack: Step[] = stepsOf(data, [], false).reverse();
  for (let step = stack.pop(); step; step = stack.pop()) {
    const { holder, key, path } = step;
    const value = (holder as Record<string, unknown>)[key];
    const below =
      namedMembersBelow === undefined || path[0] === namedMembersBelow;
    // a secret by the name of the member, or by standing below one
    const secret = step.secret || (below && isSecretName(key));
    const isClearSecret =
      secret &&
      typeof value === 'string' &&
      value !== '' &&
      !SECRET_REFERENCE.test(value);
    // the envelope of IDM, wherever it stands: no ciphertext of the tenant is kept
    const isEnvelope = isObject(value) && Object.hasOwn(value, '$crypto');
    if (isEnvelope || isClearSecret) {
      // the place of the secret below the member that holds the properties of the object, or its whole place
      const named =
        namedMembersBelow !== undefined && path[0] === namedMembersBelow
          ? path.slice(1)
          : path;
      const reference = referenceOf({
        typeWord,
        objectName,
        named,
        original: JSON.stringify([typeWord, objectName, ...path]),
        namer,
      });
      (holder as Record<string, unknown>)[key] = reference;
      replaced.push({ path, reference });
      continue;
    }
    if (
      value !== null &&
      typeof value === 'object' &&
      (!seen.has(value) || (secret && seen.get(value) === false))
    ) {
      seen.set(value, secret);
      stack.push(
        ...stepsOf(
          value as Record<string, unknown> | unknown[],
          path,
          secret
        ).reverse()
      );
    }
  }
  return replaced;
}

/**
 * The reference for one secret: `&{` and the name that the namer gives, and `}`.
 * @param {string} typeWord the words of the type
 * @param {string} objectName the name of the object
 * @param {(string | number)[]} named the place of the secret that the name is made from
 * @param {string} original the text that tells this secret from every other one of the pull, which the checksum of a repeated name is taken of
 * @param {ReferenceNamer} namer the namer of the pull
 * @returns {string} the reference
 */
function referenceOf({
  typeWord,
  objectName,
  named,
  original,
  namer,
}: {
  typeWord: string;
  objectName: string;
  named: (string | number)[];
  original: string;
  namer: ReferenceNamer;
}): string {
  const base = [
    'esv',
    ...typeWord.split('.'),
    ...segmentsOf(objectName),
    ...named.flatMap((member) => segmentsOf(member)),
  ].join('.');
  return `&{${namer.nameOf(base, original)}}`;
}

/**
 * The characters that a notice writes as an escape, besides the ones that every message escapes (a control character and a lone
 * surrogate): the format characters (a bidirectional override, embedding, isolate or mark, which changes the order in which a
 * line reads; a zero width space, joiner or non-joiner, the word joiner and the byte order mark, which hide text; the soft
 * hyphen) and the line and paragraph separators (which a message that is shown on a line would break). The name of a member comes
 * from the tenant, so it can hold any of them.
 */
const HIDDEN_IN_NOTICE = /[\p{Cf}\p{Zl}\p{Zp}]/gu;

/**
 * A text from a tenant as a notice shows it: as a message shows a name (a control character and a lone surrogate as `\u0001`, a
 * long text cut), and a format character and a line or paragraph separator as an escape too (`\u202e`, `\u200b`, `\u2028`; a
 * character above `\uffff` as `\u{e0001}`).
 * @param {string} text the text
 * @returns {string} the text for a notice
 */
export function shownInNotice(text: string): string {
  return shownInMessage(
    text.replace(HIDDEN_IN_NOTICE, (character) => {
      const code = character.codePointAt(0) as number;
      return code > 0xffff
        ? `\\u{${code.toString(16)}}`
        : `\\u${code.toString(16).padStart(4, '0')}`;
    })
  );
}

/**
 * The place of a secret in the words of a message: the members with a dot between them, the place of an entry of a list in
 * square brackets, written as a notice shows a name that came from a tenant (a control character, a lone surrogate, a format
 * character and a line or paragraph separator as an escape such as `\u0001`, a long place cut).
 * @param {(string | number)[]} path the place
 * @returns {string} the words
 */
export function describePlace(path: (string | number)[]): string {
  let place = '';
  for (const member of path) {
    if (typeof member === 'number') place += `[${member}]`;
    else place += place === '' ? member : `.${member}`;
  }
  return shownInNotice(place);
}

/**
 * The sentence for a secret that was replaced: where it was and what stands in its place. It never holds the value, and never an
 * id.
 * @param {ReplacedSecret} replaced what was replaced
 * @returns {string} the sentence
 */
export function replacedSecretNotice(replaced: ReplacedSecret): string {
  return `The value of ${describePlace(replaced.path)} is not written: the file has the reference ${replaced.reference} in its place. An ESV with that name must hold the value before a push, which writes the reference as it is.`;
}

/**
 * The step of a pull that replaces the secrets of each object by references, as a step after the overrides are merged in, so
 * that a secret that an override put in is replaced too. Each reference is a notice, in the order of the walk of the object. The
 * step keeps the namer of the pull, so that two objects never give one name to two secrets: make one step for each pull and each
 * split.
 * @param {string} typeWord the words of the type in the name of a reference
 * @param {(id: string) => string} nameOf the name of an object, from its id
 * @param {string} namedMembersBelow Optional. See {@link replaceSecrets}
 * @returns {AfterOverrides} the step
 */
export function replaceSecretsAfterOverrides({
  typeWord,
  nameOf,
  namedMembersBelow,
}: {
  typeWord: string;
  nameOf: (id: string) => string;
  namedMembersBelow?: string;
}): AfterOverrides {
  const namer = createReferenceNamer();
  return ({ id, data }) =>
    replaceSecrets({
      data,
      typeWord,
      objectName: nameOf(id),
      namer,
      namedMembersBelow,
    }).map(replacedSecretNotice);
}
