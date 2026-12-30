/**
 * The secrets of a classic export: what a tenant answers with in the clear is encrypted in the export with frodo's key and
 * decrypted on import (see `index.ts` of this folder for the whole of the rules, and `FrodoSecret.ts` for the entry that stands
 * in the place of a value). The places are those of the rule of the pull (`PullRule.ts`), which never refuses here: what no
 * variable can stand for is encrypted whole, so that an import gives back exactly what was exported.
 *
 * An export is walked one object at a time, by a table of its sections, so that the id of an object, or the name of a section,
 * is never read as the name of a secret. Each entry is authenticated with the place of its value (`ExportSecretPlace.ts`), and
 * is opened only where an export would write one: at that place, and at a secret by the rule of the pull. Pure: it takes the
 * key from the caller, reads no tenant and no file, and prints nothing.
 */
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from 'node:crypto';
import {
  createPlaceBinder,
  hasExportMetadata,
  isExportDocument,
  isNeverSealed,
  isPlainObject,
  levelBelow,
  shapeOfSection,
  type Level,
  type Path,
  type Reading,
} from './ExportSecretPlace';
import {
  FRODO_SECRET,
  FRODO_SECRET_ALGORITHM,
  FRODO_SECRET_VERSION,
  frodoSecretState,
  unopened,
  type FrodoSecretEntry,
} from './FrodoSecret';
import { readJsonContainer } from './JsonText';
import { findPulledSecrets, holdsNothing } from './PullRule';

const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/** What the id of a key is derived with: one fixed label, and scrypt, so that an id does not make a weak key easy to guess. */
const KEY_ID_LABEL = 'frodo-export-secret key id';

/**
 * The most salts that an opener derives keys for. An export uses one salt for each key in a process, so this is far above what
 * files that were written at different times hold, and it bounds what a file can make an import compute.
 */
export const MAX_SALTS = 1000;

/**
 * The data that is authenticated with a value: it says what the value is, so that the encrypted field of a connection profile
 * cannot stand for one, and the place where it stands (see `ExportSecretPlace.ts`), so that it opens nowhere else.
 */
const authenticatedData = (place: string): Buffer =>
  Buffer.from(
    `frodo-export-secret|${FRODO_SECRET_VERSION}|${FRODO_SECRET_ALGORITHM}|${place}`,
    'utf8'
  );

/** The id of a key: what an entry says it was encrypted with. */
const keyIdOf = (key: string): string =>
  scryptSync(key, KEY_ID_LABEL, 4).toString('hex');

/** Encrypts the values of one key. */
export type ExportSealer = {
  keyId: string;
  seal: (value: unknown, place: string) => Record<string, unknown>;
};

/**
 * The sealer of a key. It derives the key once, with one random salt, and every value gets a random initialization vector.
 * @param {string} key the key
 * @returns {ExportSealer} the sealer
 */
export function createSealer(key: string): ExportSealer {
  const keyId = keyIdOf(key);
  const salt = randomBytes(SALT_LENGTH);
  let derived: Buffer;
  return {
    keyId,
    seal(value: unknown, place: string) {
      derived ??= scryptSync(key, salt, 32);
      const iv = randomBytes(IV_LENGTH);
      const cipher = createCipheriv('aes-256-gcm', derived, iv, {
        authTagLength: TAG_LENGTH,
      });
      cipher.setAAD(authenticatedData(place));
      const encrypted = Buffer.concat([
        cipher.update(JSON.stringify(value), 'utf8'),
        cipher.final(),
      ]);
      return {
        [FRODO_SECRET]: {
          version: FRODO_SECRET_VERSION,
          algorithm: FRODO_SECRET_ALGORITHM,
          keyId,
          value: Buffer.concat([
            salt,
            iv,
            cipher.getAuthTag(),
            encrypted,
          ]).toString('base64'),
          ...(Array.isArray(value) && { list: true }),
        },
      };
    },
  };
}

/** Why an entry cannot be opened. */
export type NotOpened =
  | 'no key'
  | 'other key'
  | 'altered'
  | 'earlier version'
  | 'newer version'
  | 'too many salts';

/** Opens the entries that one of the keys encrypted. */
export type ExportOpener = {
  open: (
    entry: FrodoSecretEntry,
    place: string
  ) => { value: unknown } | { why: NotOpened };
};

/**
 * The opener of some keys, which takes the one that the id of an entry names. It derives a key once for each salt, and for no
 * more salts than {@link MAX_SALTS}.
 * @param {string[]} keys the keys that the caller has
 * @param {number} maxSalts Optional. The most salts that it derives keys for
 * @returns {ExportOpener} the opener
 */
export function createOpener(
  keys: string[],
  maxSalts = MAX_SALTS
): ExportOpener {
  let keyIds: string[];
  const derived = new Map<string, Buffer>();
  return {
    open(entry, place) {
      // version 1 authenticated no more than the name of the member
      if (entry.version < FRODO_SECRET_VERSION) {
        return { why: 'earlier version' };
      }
      if (
        entry.version !== FRODO_SECRET_VERSION ||
        entry.algorithm !== FRODO_SECRET_ALGORITHM
      ) {
        return { why: 'newer version' };
      }
      if (keys.length === 0) return { why: 'no key' };
      keyIds ??= keys.map(keyIdOf);
      const index = keyIds.indexOf(entry.keyId);
      if (index < 0) return { why: 'other key' };
      const data = Buffer.from(entry.value, 'base64');
      const tagEnd = SALT_LENGTH + IV_LENGTH + TAG_LENGTH;
      if (data.length < tagEnd) return { why: 'altered' };
      const salt = data.subarray(0, SALT_LENGTH);
      const slot = `${index}|${salt.toString('base64')}`;
      let key = derived.get(slot);
      if (!key) {
        if (derived.size >= maxSalts) return { why: 'too many salts' };
        key = scryptSync(keys[index], salt, 32);
        derived.set(slot, key);
      }
      try {
        const decipher = createDecipheriv(
          'aes-256-gcm',
          key,
          data.subarray(SALT_LENGTH, SALT_LENGTH + IV_LENGTH),
          { authTagLength: TAG_LENGTH }
        );
        decipher.setAAD(authenticatedData(place));
        decipher.setAuthTag(data.subarray(SALT_LENGTH + IV_LENGTH, tagEnd));
        const value = JSON.parse(
          Buffer.concat([
            decipher.update(data.subarray(tagEnd)),
            decipher.final(),
          ]).toString('utf8')
        );
        return Array.isArray(value) === (entry.list === true)
          ? { value }
          : { why: 'altered' };
      } catch {
        return { why: 'altered' };
      }
    },
  };
}

const isMapOfObjects = (value: unknown): value is Record<string, object> =>
  isPlainObject(value) &&
  Object.values(value).every(
    (entry) => entry === undefined || (entry && typeof entry === 'object')
  );

/** A value at a place that gets an entry, with the section that it counts for. */
type Found = { path: Path; section: string };

/** The places of one object, from the root of the export. */
function placesOfObject(
  object: unknown,
  at: Path,
  section: string,
  found: Found[],
  exporter = false
): void {
  if (object === null || typeof object !== 'object') return;
  const secrets = findPulledSecrets(object, { whole: true });
  // the rule refuses nothing when it may take a whole value; anything else must not be written in the clear
  if ('refused' in secrets) {
    throw new Error(
      `A secret of the export cannot be encrypted: ${secrets.refused.reason}`
    );
  }
  const places = secrets.places;
  if (exporter) {
    const headers = (object as Record<string, unknown>).headers;
    if (isPlainObject(headers)) {
      const taken = new Set(places.map((path) => JSON.stringify(path)));
      for (const [name, value] of Object.entries(headers)) {
        if (
          value === null ||
          value === undefined ||
          typeof value === 'boolean' ||
          (typeof value === 'string' && holdsNothing(value)) ||
          frodoSecretState(value) !== 'none' ||
          taken.has(JSON.stringify(['headers', name]))
        ) {
          continue;
        }
        places.push(['headers', name]);
      }
    }
  }
  for (const path of places) found.push({ path: [...at, ...path], section });
}

/**
 * The places of a value that does not have the shape of its section: its name is judged with it. `at` is where the object that
 * holds the member stands, so a place below the name of the member is a place below `at`.
 */
function placesOfMember(
  name: string,
  value: unknown,
  at: Path,
  found: Found[]
): void {
  const inner: Found[] = [];
  placesOfObject({ [name]: value }, [], name, inner);
  for (const { path, section } of inner) {
    found.push({ path: [...at, ...path], section });
  }
}

/** The places of a document, section by section. */
function placesOfDocument(
  document: Record<string, unknown>,
  at: Path,
  level: Level,
  found: Found[]
): void {
  for (const [name, value] of Object.entries(document)) {
    const path = [...at, name];
    const shape = shapeOfSection(level, name);
    if (shape === 'none' || value === null || value === undefined) continue;
    if (shape === 'object' && typeof value === 'object') {
      placesOfObject(value, path, name, found);
    } else if (shape === 'document' && isPlainObject(value)) {
      placesOfDocument(value, path, levelBelow(level, name), found);
    } else if (shape === 'documents' && isMapOfObjects(value)) {
      for (const [id, entry] of Object.entries(value)) {
        if (isPlainObject(entry)) {
          placesOfDocument(entry, [...path, id], 'inner', found);
        }
      }
    } else if (shape === 'exporters' && isPlainObject(value)) {
      for (const [category, list] of Object.entries(value)) {
        if (!Array.isArray(list)) {
          placesOfMember(category, list, path, found);
          continue;
        }
        list.forEach((entry, index) =>
          placesOfObject(entry, [...path, category, index], name, found, true)
        );
      }
    } else if (shape === 'map' && isMapOfObjects(value)) {
      for (const [id, entry] of Object.entries(value)) {
        placesOfObject(entry, [...path, id], name, found);
      }
    } else {
      placesOfMember(name, value, at, found);
    }
  }
}

/** The places of an export document, or of one object of a section. */
function placesOf(data: unknown, reading: Reading): Found[] {
  const found: Found[] = [];
  if (reading === 'document' || reading === 'full') {
    placesOfDocument(data as Record<string, unknown>, [], reading, found);
  } else if (reading !== 'none' && !isNeverSealed(reading.section)) {
    placesOfObject(data, [], reading.section, found);
  }
  return found;
}

/** Data as one object whose section is not known. */
const ONE_OBJECT: Reading = { section: '' };

/** What a caller says, but that data that is no object is no document. */
const fitting = (data: unknown, reading: Reading): Reading =>
  (reading === 'document' || reading === 'full') && !isPlainObject(data)
    ? ONE_OBJECT
    : reading;

/**
 * The document that data of which the caller says nothing is: a full export has both a global part and realms. A caller that
 * writes what it reads says how it is read instead.
 */
const documentOf = (data: unknown): Reading =>
  isPlainObject(data) && isPlainObject(data.global) && isPlainObject(data.realm)
    ? 'full'
    : 'document';

/**
 * How data is sealed of which the caller says nothing: as a document with the metadata of an export, and without it only when
 * that encrypts all that one object would. A member of an object that is called like a section, such as one of which an export
 * encrypts nothing, must not keep its secrets in the clear.
 */
function sealingReading(data: unknown): Reading {
  const document = documentOf(data);
  if (hasExportMetadata(data)) return document;
  if (!isExportDocument(data)) return ONE_OBJECT;
  const asDocument = new Set(
    placesOf(data, document).map(({ path }) => JSON.stringify(path))
  );
  return placesOf(data, ONE_OBJECT).every(({ path }) =>
    asDocument.has(JSON.stringify(path))
  )
    ? document
    : ONE_OBJECT;
}

/** The ways in which data of which the caller says nothing may have been sealed. */
function openingReadings(data: unknown): Reading[] {
  const document = documentOf(data);
  if (hasExportMetadata(data)) return [document];
  return isExportDocument(data) ? [document, ONE_OBJECT] : [ONE_OBJECT];
}

/** A copy in which no object or list is held twice, so that a value can be replaced at each place that holds it. */
function copyOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copyOf);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, member]) => [name, copyOf(member)])
  );
}

/** An export with its secrets encrypted, and how many were encrypted in each section. */
export type SealedExport<T> = { data: T; counts: Map<string, number> };

/**
 * Encrypt the secrets of an export, or of one object of it. A value that is encrypted already, a reference, an empty value and
 * an encrypted value of the tenant (`$crypto`) stay. What is given is not changed, and is handed back as it is when it holds no
 * secret.
 * @param {unknown} data an export document, or one object
 * @param {() => ExportSealer} sealer the sealer of the key, asked for only when there is something to encrypt
 * @param {Reading} reading Optional. What the data is, when the caller knows it (see `ExportSecretPlace.ts`)
 * @returns {SealedExport} the export and what was encrypted
 */
export function sealExportSecrets<T>(
  data: T,
  sealer: () => ExportSealer,
  reading?: Reading
): SealedExport<T> {
  const counts = new Map<string, number>();
  const read = reading ? fitting(data, reading) : sealingReading(data);
  if (placesOf(data, read).length === 0) return { data, counts };
  const copy = copyOf(data);
  const found = placesOf(copy, read);
  const secrets = new Set(found.map(({ path }) => JSON.stringify(path)));
  const placeOf = createPlaceBinder(copy, read, (path) =>
    path.some((_step, last) =>
      secrets.has(JSON.stringify(path.slice(0, last + 1)))
    )
  );
  // every place is read before a value is replaced, so that the names of the entries of a list are those of the clear data
  const bound = found.map(({ path, section }) => {
    const place = placeOf(path);
    if (place === undefined) {
      throw new Error('A secret of the export stands at no place of one');
    }
    return { path, section, place };
  });
  const seal = sealer();
  for (const { path, section, place } of bound) {
    let holder = copy as Record<string | number, unknown>;
    for (const step of path.slice(0, -1)) {
      holder = holder[step] as Record<string | number, unknown>;
    }
    const last = path[path.length - 1];
    holder[last] = seal.seal(holder[last], place);
    counts.set(section, (counts.get(section) ?? 0) + 1);
  }
  return { data: copy as T, counts };
}

/**
 * Why an entry refuses the whole data: it was changed, or does not stand where it was written; it stands where an export does
 * not write one; or the data holds entries of too many salts.
 */
export type Refusal = 'altered' | 'misplaced' | 'too many salts';

/**
 * An export with its entries opened, and what could not be opened; or the place of an entry that is in no shape it can be, or
 * of one that refuses the data.
 */
export type OpenedExport<T> =
  | { data: T; opened: number; unopened: { path: Path; why: NotOpened }[] }
  | { malformed: Path }
  | { refused: Path; why: Refusal };

class Malformed extends Error {
  constructor(readonly path: Path) {
    super('malformed');
  }
}

class Refused extends Error {
  constructor(
    readonly path: Path,
    readonly why: Refusal
  ) {
    super('refused');
  }
}

/**
 * Open every encrypted entry of a value. An entry is opened only where an export would have written it: at the place that it is
 * authenticated with, and at a secret by the rule of the pull. An entry that stands elsewhere, or was changed, refuses the data.
 * What cannot be opened for want of a key, or of the version of the entry, is replaced by what keeps the value of the tenant
 * (see `FrodoSecret.ts`). What is given is not changed, and is handed back as it is when it holds no entry.
 * @param {unknown} data the value, for example the data of an import
 * @param {() => ExportOpener} opener the opener of the keys that the caller has, asked for only when there is an entry
 * @param {Reading} reading Optional. What the data is, when the caller knows it (see `ExportSecretPlace.ts`)
 * @returns {OpenedExport} the value with what was opened, or the place of an entry that cannot be read or is refused
 */
export function openExportSecrets<T>(
  data: T,
  opener: () => ExportOpener,
  reading?: Reading
): OpenedExport<T> {
  let made: ExportOpener;
  const once = () => (made ??= opener());
  if (reading) return openRead(data, once, fitting(data, reading));
  let refused: OpenedExport<T>;
  for (const read of openingReadings(data)) {
    const result = openRead(data, once, read);
    if (!('refused' in result)) return result;
    refused ??= result;
  }
  return refused;
}

/** Open the entries of data that is read in one way. */
function openRead<T>(
  data: T,
  opener: () => ExportOpener,
  read: Reading
): OpenedExport<T> {
  let open: ExportOpener;
  let placeOf: (path: Path) => string | undefined;
  const opened: Path[] = [];
  const notOpened: { path: Path; why: NotOpened }[] = [];
  const above = new Set<object>();
  // an export writes no entry inside a text, so one that stands there is refused
  const walk = (value: unknown, path: Path, inText = false): unknown => {
    if (typeof value === 'string') {
      const json = value.includes(FRODO_SECRET)
        ? readJsonContainer(value)
        : undefined;
      if (json !== undefined) walk(json, path, true);
      return value;
    }
    if (value === null || typeof value !== 'object' || above.has(value)) {
      return value;
    }
    const state = frodoSecretState(value);
    if (state === 'malformed') throw new Malformed(path);
    if (state === 'entry') {
      const entry = (value as Record<string, unknown>)[
        FRODO_SECRET
      ] as FrodoSecretEntry;
      placeOf ??= createPlaceBinder(data, read);
      const place = inText ? undefined : placeOf(path);
      if (place === undefined) throw new Refused(path, 'misplaced');
      open ??= opener();
      const result = open.open(entry, place);
      if ('value' in result) {
        opened.push(path);
        return result.value;
      }
      if (result.why === 'altered' || result.why === 'too many salts') {
        throw new Refused(path, result.why);
      }
      notOpened.push({ path, why: result.why });
      return unopened(entry);
    }
    if (!Array.isArray(value) && !isPlainObject(value)) return value;
    above.add(value);
    let changed = false;
    const member = (held: unknown, step: string | number) => {
      const next = walk(held, [...path, step], inText);
      changed ||= next !== held;
      return next;
    };
    const copy = Array.isArray(value)
      ? value.map(member)
      : Object.fromEntries(
          Object.entries(value).map(([name, held]) => [
            name,
            member(held, name),
          ])
        );
    above.delete(value);
    return changed ? copy : value;
  };
  try {
    const result = walk(data, []) as T;
    if (opened.length > 0) {
      // the rule of the pull, over the data with its secrets, says where an export writes an entry
      const secrets = new Set(
        placesOf(result, read).map(({ path }) => JSON.stringify(path))
      );
      const elsewhere = opened.find(
        (path) => !secrets.has(JSON.stringify(path))
      );
      if (elsewhere) return { refused: elsewhere, why: 'misplaced' };
    }
    return { data: result, opened: opened.length, unopened: notOpened };
  } catch (error) {
    if (error instanceof Malformed) return { malformed: error.path };
    if (error instanceof Refused) {
      return { refused: error.path, why: error.why };
    }
    throw error;
  }
}
