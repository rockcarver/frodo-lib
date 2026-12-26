/**
 * The secrets of a classic export: what a tenant answers with in the clear is encrypted in the export with frodo's key and
 * decrypted on import (see `index.ts` of this folder for the whole of the rules, and `FrodoSecret.ts` for the entry that stands
 * in the place of a value). The places are those of the rule of the pull (`PullRule.ts`), which never refuses here: what no
 * variable can stand for is encrypted whole, so that an import gives back exactly what was exported.
 *
 * An export is walked one object at a time, by a table of its sections, so that the id of an object, or the name of a section,
 * is never read as the name of a secret. Pure: it takes the key from the caller, reads no tenant and no file, and prints nothing.
 */
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from 'node:crypto';
import {
  FRODO_SECRET,
  FRODO_SECRET_ALGORITHM,
  FRODO_SECRET_VERSION,
  frodoSecretState,
  unopened,
  type FrodoSecretEntry,
} from './FrodoSecret';
import { readJsonContainer, writeJsonLike } from './JsonText';
import { findPulledSecrets, holdsNothing } from './PullRule';

type Path = (string | number)[];

const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/** What the id of a key is derived with: one fixed label, and scrypt, so that an id does not make a weak key easy to guess. */
const KEY_ID_LABEL = 'frodo-export-secret key id';

/**
 * The data that is authenticated with a value: it says what the value is, so that the encrypted field of a connection profile
 * cannot stand for one, and at which member it stands, so that a value cannot be moved to another one.
 */
const authenticatedData = (member: string): Buffer =>
  Buffer.from(
    `frodo-export-secret|${FRODO_SECRET_VERSION}|${FRODO_SECRET_ALGORITHM}|${member}`,
    'utf8'
  );

/** The id of a key: what an entry says it was encrypted with. */
const keyIdOf = (key: string): string =>
  scryptSync(key, KEY_ID_LABEL, 4).toString('hex');

/** Encrypts the values of one key. */
export type ExportSealer = {
  keyId: string;
  seal: (value: unknown, member: string) => Record<string, unknown>;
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
    seal(value: unknown, member: string) {
      derived ??= scryptSync(key, salt, 32);
      const iv = randomBytes(IV_LENGTH);
      const cipher = createCipheriv('aes-256-gcm', derived, iv, {
        authTagLength: TAG_LENGTH,
      });
      cipher.setAAD(authenticatedData(member));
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
export type NotOpened = 'no key' | 'other key' | 'altered' | 'newer version';

/** Opens the entries that one of the keys encrypted. */
export type ExportOpener = {
  open: (
    entry: FrodoSecretEntry,
    member: string
  ) => { value: unknown } | { why: NotOpened };
};

/**
 * The opener of some keys, which takes the one that the id of an entry names. It derives a key once for each salt.
 * @param {string[]} keys the keys that the caller has
 * @returns {ExportOpener} the opener
 */
export function createOpener(keys: string[]): ExportOpener {
  let keyIds: string[];
  const derived = new Map<string, Buffer>();
  return {
    open(entry, member) {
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
        decipher.setAAD(authenticatedData(member));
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

/**
 * How a section of an export holds its objects:
 * - `none`: nothing of it is encrypted: the values of ESV secrets are encrypted by the tenant, ESV variables are configuration,
 *   and themes, e-mail templates, policy sets, internal roles, circles of trust and SAML metadata are declared to hold none;
 * - `object`: it is one object;
 * - `map`: its members are objects, by their ids;
 * - `exporters`: the telemetry exporters, listed by category, whose header values are all secrets;
 * - `document`: its members are sections;
 * - `documents`: its members are documents, by their ids.
 */
type SectionShape =
  'none' | 'object' | 'map' | 'exporters' | 'document' | 'documents';

/** The sections that are no map of objects by id. */
const SECTIONS: ReadonlyMap<string, SectionShape> = new Map<
  string,
  SectionShape
>([
  ['meta', 'none'],
  ['secret', 'none'],
  ['variable', 'none'],
  ['theme', 'none'],
  ['themes', 'none'],
  ['emailTemplate', 'none'],
  ['emailTemplates', 'none'],
  ['policyset', 'none'],
  ['internalRole', 'none'],
  ['cot', 'none'],
  ['circlesOfTrust', 'none'],
  ['metadata', 'none'],
  ['authentication', 'object'],
  ['sync', 'object'],
  ['tree', 'object'],
  ['defaultProperties', 'object'],
  ['telemetry', 'exporters'],
  ['global', 'document'],
  ['saml', 'document'],
  ['trees', 'documents'],
]);

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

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
  found: Found[]
): void {
  for (const [name, value] of Object.entries(document)) {
    const path = [...at, name];
    let shape = SECTIONS.get(name) ?? 'map';
    // the realms of a full export hold sections; those of an export of realms are the realm objects
    if (name === 'realm') {
      shape = Object.hasOwn(document, 'global') ? 'documents' : 'map';
    } else if (
      // the servers of a full export are a whole export of the servers
      name === 'server' &&
      isPlainObject(value) &&
      (Object.hasOwn(value, 'server') ||
        Object.hasOwn(value, 'defaultProperties'))
    ) {
      shape = 'document';
    }
    if (shape === 'none' || value === null || value === undefined) continue;
    if (shape === 'object' && typeof value === 'object') {
      placesOfObject(value, path, name, found);
    } else if (shape === 'document' && isPlainObject(value)) {
      placesOfDocument(value, path, found);
    } else if (shape === 'documents' && isMapOfObjects(value)) {
      for (const [id, entry] of Object.entries(value)) {
        if (isPlainObject(entry)) {
          placesOfDocument(entry, [...path, id], found);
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

/**
 * The places of an export document or of one object. A caller that knows that it has a document says so; else an object with the
 * metadata of an export is one.
 */
function placesOf(data: unknown, document: boolean): Found[] {
  const found: Found[] = [];
  if (isPlainObject(data) && (document || isPlainObject(data.meta))) {
    placesOfDocument(data, [], found);
  } else {
    placesOfObject(data, [], '', found);
  }
  return found;
}

/** A copy in which no object or list is held twice, so that a value can be replaced at each place that holds it. */
function copyOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copyOf);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, member]) => [name, copyOf(member)])
  );
}

/** The name of the member at a place; an entry of a list has that of the list. */
const memberOf = (path: Path): string =>
  String(path.findLast((step) => typeof step === 'string') ?? '');

/** An export with its secrets encrypted, and how many were encrypted in each section. */
export type SealedExport<T> = { data: T; counts: Map<string, number> };

/**
 * Encrypt the secrets of an export, or of one object of it. A value that is encrypted already, a reference, an empty value and
 * an encrypted value of the tenant (`$crypto`) stay. What is given is not changed, and is handed back as it is when it holds no
 * secret.
 * @param {unknown} data an export document (with its `meta`), or one object
 * @param {() => ExportSealer} sealer the sealer of the key, asked for only when there is something to encrypt
 * @param {boolean} document Optional. True when the data is an export document, also without its `meta`. Default: false
 * @returns {SealedExport} the export and what was encrypted
 */
export function sealExportSecrets<T>(
  data: T,
  sealer: () => ExportSealer,
  document = false
): SealedExport<T> {
  const counts = new Map<string, number>();
  if (placesOf(data, document).length === 0) return { data, counts };
  const copy = copyOf(data);
  const seal = sealer();
  for (const { path, section } of placesOf(copy, document)) {
    let holder = copy as Record<string | number, unknown>;
    for (const step of path.slice(0, -1)) {
      holder = holder[step] as Record<string | number, unknown>;
    }
    const last = path[path.length - 1];
    holder[last] = seal.seal(holder[last], memberOf(path));
    counts.set(section, (counts.get(section) ?? 0) + 1);
  }
  return { data: copy as T, counts };
}

/** An export with its entries opened, and what could not be opened; or the place of an entry that is in no shape it can be. */
export type OpenedExport<T> =
  | { data: T; opened: number; unopened: { path: Path; why: NotOpened }[] }
  | { malformed: Path };

class Malformed extends Error {
  constructor(readonly path: Path) {
    super('malformed');
  }
}

/**
 * Open every encrypted entry of a value. What cannot be opened is replaced by what keeps the value of the tenant (see
 * `FrodoSecret.ts`). What is given is not changed, and is handed back as it is when it holds no entry.
 * @param {unknown} data the value, for example the data of an import
 * @param {() => ExportOpener} opener the opener of the keys that the caller has, asked for only when there is an entry
 * @returns {OpenedExport} the value with what was opened, or the place of an entry that cannot be read
 */
export function openExportSecrets<T>(
  data: T,
  opener: () => ExportOpener
): OpenedExport<T> {
  let open: ExportOpener;
  let opened = 0;
  const notOpened: { path: Path; why: NotOpened }[] = [];
  const above = new Set<object>();
  const walk = (value: unknown, path: Path): unknown => {
    if (typeof value === 'string') {
      const json = value.includes(FRODO_SECRET)
        ? readJsonContainer(value)
        : undefined;
      if (json === undefined) return value;
      const read = walk(json, path);
      return read === json ? value : writeJsonLike(read, value);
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
      open ??= opener();
      const result = open.open(entry, memberOf(path));
      if ('value' in result) {
        opened += 1;
        return result.value;
      }
      notOpened.push({ path, why: result.why });
      return unopened(entry);
    }
    if (!Array.isArray(value) && !isPlainObject(value)) return value;
    above.add(value);
    let changed = false;
    const member = (held: unknown, step: string | number) => {
      const read = walk(held, [...path, step]);
      changed ||= read !== held;
      return read;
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
    return { data: walk(data, []) as T, opened, unopened: notOpened };
  } catch (error) {
    if (error instanceof Malformed) return { malformed: error.path };
    throw error;
  }
}
