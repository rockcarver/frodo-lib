/**
 * The place that an encrypted secret of an export is bound to (see `ExportSecrets.ts`): the kind of the object, the id that
 * the object stands under, and the path to the secret, with what says which object each object on the way is. An entry is
 * authenticated with it, so that it opens there and nowhere else.
 *
 * The realm, the host and the rest of the export around the object are not part of it, because an export is imported into
 * other realms and environments. An object that exports hold in more than one form (a mapping, a connector, a managed object
 * definition, a node) has one place in all of them. How data is read is decided by the function that writes it, and by
 * nothing that the data says. Pure.
 */
import { frodoSecretState } from './FrodoSecret';
import { ENTRY_IDENTITIES } from './SecretPlaces';

/** Where a value stands, from the top of the data: the names of the members, and the place of an entry of a list. */
export type Path = (string | number)[];

/**
 * How data is read:
 * - `document`: an export document, whose members are sections;
 * - `full`: a full configuration export or an AM configuration export, whose `global` and `realm` members hold documents;
 * - `none`: data that no export writes, such as a raw configuration object: no entry opens in it;
 * - `{ section }`: one object on its own, of a section that the caller knows, and `''` when not.
 */
export type Reading = 'document' | 'full' | 'none' | { section: string };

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
export type SectionShape =
  'none' | 'object' | 'map' | 'exporters' | 'document' | 'documents';

/**
 * What holds a section: the root of a document or of a full export, the global part of a full export, the servers of that
 * part, or a document inside another one.
 */
export type Level = 'document' | 'full' | 'global' | 'server' | 'inner';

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
  ['saml', 'document'],
  ['trees', 'documents'],
]);

/** The sections that hold one kind of object under other names, so that a secret of it opens in each of them. */
const KINDS: ReadonlyMap<string, string> = new Map([
  ['hosted', 'saml/hosted'],
  ['remote', 'saml/remote'],
  ['nodes', 'node'],
  ['innerNodes', 'node'],
  ['innernodes', 'node'],
  ['scripts', 'script'],
  ['socialIdentityProviders', 'idp'],
  ['aiAgent', 'agent'],
]);

const kindOf = (section: string): string => KINDS.get(section) ?? section;

/**
 * Whether an export encrypts nothing of the objects of a section.
 * @param {string} section the section
 * @returns {boolean} true if it does not
 */
export const isNeverSealed = (section: string): boolean =>
  SECTIONS.get(section) === 'none';

/** The names that tell a document that has no metadata from one object. */
const DOCUMENT_SECTIONS: ReadonlySet<string> = new Set([
  ...SECTIONS.keys(),
  ...KINDS.keys(),
  'global',
  'saml2Entities',
  'agent',
  'agentGroup',
  'application',
  'certificationTemplate',
  'cimdProfile',
  'config',
  'connector',
  'event',
  'glossarySchema',
  'idm',
  'idp',
  'managedApplication',
  'mapping',
  'node',
  'nodeTypes',
  'policy',
  'realm',
  'remoteProxy',
  'requestForm',
  'requestType',
  'resourcetype',
  'scope',
  'script',
  'scripttype',
  'secretstore',
  'server',
  'service',
  'site',
  'softwarePublisher',
  'trustedJwtIssuer',
  'user',
  'userGroup',
  'workflow',
]);

/**
 * Whether a value is an object that a file can hold: no list, and nothing that has a class of its own.
 * @param {unknown} value the value
 * @returns {boolean} true if it is
 */
export const isPlainObject = (
  value: unknown
): value is Record<string, unknown> => {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/** A member that an object has itself. */
const own = (value: unknown, step: string | number): unknown =>
  value !== null && typeof value === 'object' && Object.hasOwn(value, step)
    ? (value as Record<string | number, unknown>)[step]
    : undefined;

const valueAt = (data: unknown, path: Path): unknown =>
  path.reduce<unknown>((value, step) => own(value, step), data);

/**
 * How a section holds its objects. Only the level says it, never the data, so that no data can move a section.
 * @param {Level} level what holds the section
 * @param {string} name the name of the section
 * @returns {SectionShape} its shape
 */
export function shapeOfSection(level: Level, name: string): SectionShape {
  // the servers of a full export are a whole export of the servers
  if (level === 'server') {
    if (name === 'server') return 'map';
    return name === 'defaultProperties' ? 'object' : 'none';
  }
  // the realms of a full export hold sections; elsewhere they are the realm objects
  if (level === 'full' && name === 'global') return 'document';
  if (level === 'full' && name === 'realm') return 'documents';
  if (level === 'global' && name === 'server') return 'document';
  return SECTIONS.get(name) ?? 'map';
}

/**
 * What holds the sections of a section that is a document.
 * @param {Level} level what holds the section
 * @param {string} name the name of the section
 * @returns {Level} the level below
 */
export function levelBelow(level: Level, name: string): Level {
  if (level === 'full' && name === 'global') return 'global';
  if (level === 'global' && name === 'server') return 'server';
  return 'inner';
}

/** The members of the metadata of an export. */
const METADATA_MEMBERS: readonly string[] = [
  'origin',
  'originAmVersion',
  'exportedBy',
  'exportDate',
  'exportTool',
  'exportToolVersion',
];

/**
 * Whether data has the metadata of an export. An object can have a member `meta` of its own, as a managed object definition
 * does, so the member has to hold what an export says there, or nothing.
 * @param {unknown} data the data
 * @returns {boolean} true if it has
 */
export function hasExportMetadata(data: unknown): boolean {
  const meta = own(data, 'meta');
  if (!isPlainObject(meta)) return false;
  const members = Object.keys(meta);
  return (
    members.length === 0 ||
    members.some((name) => METADATA_MEMBERS.includes(name))
  );
}

/**
 * Whether data is an export document: it has the metadata of one, or, without it, every member of it is an object and one of
 * them is a section of an export. An object with an entry in the place of a member is no document.
 * @param {unknown} data the data
 * @returns {boolean} true if it is one
 */
export function isExportDocument(data: unknown): boolean {
  if (!isPlainObject(data)) return false;
  if (hasExportMetadata(data)) return true;
  const members = Object.entries(data);
  return (
    members.some(([name]) => DOCUMENT_SECTIONS.has(name)) &&
    members.every(
      ([, value]) =>
        value !== null &&
        typeof value === 'object' &&
        frodoSecretState(value) === 'none'
    )
  );
}

/**
 * The object that a path leads into: its kind, the id that it stands under (`undefined`: the one that the object says, else
 * `fallback`) and how many steps of the path lead to it.
 */
type Located = {
  kind: string;
  key: string | null | undefined;
  fallback?: string;
  length: number;
};

const textOf = (value: unknown): string | undefined =>
  (typeof value === 'string' && value !== '') || typeof value === 'number'
    ? String(value)
    : undefined;

/** The object of a path in a document, or undefined where no export holds a secret. */
function locate(
  document: Record<string, unknown>,
  path: Path,
  from: number,
  level: Level
): Located | undefined {
  const name = path[from];
  if (typeof name !== 'string') return undefined;
  const shape = shapeOfSection(level, name);
  if (shape === 'none') return undefined;
  const section = own(document, name);
  const at = from + 1;
  const below = path[at];
  if (shape === 'document' && isPlainObject(section) && path.length > at) {
    return locate(section, path, at, levelBelow(level, name));
  }
  if (shape === 'documents' && path.length > at + 1) {
    const inner = own(section, below);
    if (isPlainObject(inner) && frodoSecretState(inner) === 'none') {
      return locate(inner, path, at + 1, 'inner');
    }
  }
  if (shape === 'exporters' && typeof path[at + 1] === 'number') {
    return {
      kind: `${name}/${below}`,
      key: undefined,
      fallback: String(path[at + 1]),
      length: at + 2,
    };
  }
  if (shape === 'object' || path.length === at) {
    return { kind: kindOf(name), key: null, length: at };
  }
  // a journey holds its SAML providers together, and each says where it is
  const kind =
    name === 'saml2Entities'
      ? `saml/${textOf(own(own(section, below), 'entityLocation')) ?? ''}`
      : kindOf(name);
  return { kind, key: String(below), length: at + 1 };
}

/** Whether a path leads to a secret, or into one: what stands there names nothing. */
export type IsSecret = (path: Path) => boolean;

/**
 * The members by which a write addresses an object, or by which the platform tells it apart. A write that takes its target
 * from another member adds it here.
 */
const ADDRESS_MEMBERS: readonly string[] = [
  '_id',
  'id',
  'name',
  'uuid',
  'entityId',
  'entityLocation',
  'serviceName',
  'secretId',
  'aiAgentIdentityUid',
];

/** What says which object an object is: its address members and its type, without those that are secrets. */
function identityOf(object: unknown, at: Path, isSecret: IsSecret) {
  const said: [string, string][] = [];
  for (const member of ADDRESS_MEMBERS) {
    const text = textOf(own(object, member));
    if (text !== undefined && !isSecret([...at, member])) {
      said.push([member, text]);
    }
  }
  const type = textOf(own(own(object, '_type'), '_id'));
  if (type !== undefined) said.push(['_type', type]);
  return said;
}

/** The id that an object of a section stands under in an export, for an object that is handed on its own. */
function keyOf(kind: string, object: unknown): string | null {
  const type = textOf(own(own(object, '_type'), '_id'));
  // a service stands under its type
  if (kind === 'service' && type !== undefined) return type;
  for (const member of ['_id', 'id', 'name', 'uuid']) {
    const text = textOf(own(object, member));
    if (text !== undefined) return text;
  }
  return type ?? null;
}

/**
 * The kind of an object on its own of which the caller does not say the section. The definitions of managed objects and of
 * their properties are told by their shape, so that no other object on its own has their place.
 */
function kindOfOneObject(object: unknown): string {
  if (!isPlainObject(object)) return '';
  if (
    typeof own(object, 'name') === 'string' &&
    ['_id', 'id', '_type'].every((member) => !Object.hasOwn(object, member))
  ) {
    return 'managedObject';
  }
  return Object.keys(object).join() === 'properties' &&
    isPlainObject(object.properties)
    ? 'propertyDefinition'
    : '';
}

/**
 * The name of each entry of a list, as the rule of a pull tells entries apart (`ENTRY_IDENTITIES`), when no other entry of the
 * list has it.
 */
function entryNames(
  list: unknown[],
  at: Path,
  isSecret: IsSecret
): (string[] | undefined)[] {
  const names = list.map((entry, index) => {
    for (const members of ENTRY_IDENTITIES) {
      const text = textOf(valueAt(entry, [...members]));
      if (text !== undefined && !isSecret([...at, index, ...members])) {
        return [members.join('.'), text];
      }
    }
    return undefined;
  });
  const counts = new Map<string, number>();
  for (const name of names) {
    if (!name) continue;
    const said = JSON.stringify(name);
    counts.set(said, (counts.get(said) ?? 0) + 1);
  }
  return names.map((name) =>
    name && counts.get(JSON.stringify(name)) === 1 ? name : undefined
  );
}

/** The prefixes of the ids of IDM, which the ids of the sections of the same objects may leave out. */
const PREFIXES: ReadonlyMap<string, RegExp> = new Map([
  ['mapping', /^(mapping|sync)\//],
  ['connector', /^provisioner\.openicf\//],
]);

/** The object of a path in data that is read in one way. */
function located(
  data: unknown,
  path: Path,
  reading: Reading
): Located | undefined {
  if (reading === 'none') return undefined;
  if (reading === 'document' || reading === 'full') {
    return isPlainObject(data) ? locate(data, path, 0, reading) : undefined;
  }
  const { section } = reading;
  if (section === '') {
    return { kind: kindOfOneObject(data), key: null, length: 0 };
  }
  // a managed object definition is told by what it says itself
  return section === 'managedObject'
    ? { kind: section, key: null, length: 0 }
    : { kind: kindOf(section), key: undefined, length: 0 };
}

/**
 * The places of some data: a function that gives, for a path, the text that an entry there is bound to.
 * @param {unknown} data the data, with its secrets or with its entries
 * @param {Reading} reading how it is read
 * @param {IsSecret} isSecret Optional. The paths of the secrets, for data that holds them in the clear; an entry names nothing
 * by itself
 * @returns {(path: Path) => string | undefined} the place of a path, or undefined where no export holds a secret
 */
export function createPlaceBinder(
  data: unknown,
  reading: Reading,
  isSecret: IsSecret = () => false
): (path: Path) => string | undefined {
  const lists = new Map<unknown[], (string[] | undefined)[]>();
  return (path) => {
    const found = located(data, path, reading);
    if (!found) return undefined;
    let { kind, key, length } = found;
    let object = valueAt(data, path.slice(0, length));
    if (key === undefined) {
      key = keyOf(kind, object) ?? found.fallback ?? null;
    }
    // the objects that a configuration entity of IDM holds, or that have a section of their own
    const list =
      typeof path[length + 1] === 'number' ? path[length] : undefined;
    let held: string | undefined;
    if (kind === 'idm' && key === 'managed' && list === 'objects') {
      // a managed object definition has the place that it has on its own, in a file of its own
      held = 'managedObject';
    } else if (
      (kind === 'sync' || (kind === 'idm' && key === 'sync')) &&
      list === 'mappings'
    ) {
      held = 'mapping';
    } else if (kind === 'idm' && key !== null) {
      for (const [name, prefix] of PREFIXES) {
        if (prefix.test(key)) kind = name;
      }
    }
    if (held) {
      kind = held;
      length += 2;
      object = valueAt(data, path.slice(0, length));
      key = held === 'mapping' ? keyOf(held, object) : null;
    }
    const prefix = PREFIXES.get(kind);
    const steps: unknown[] = [];
    let value = object;
    for (let next = length; next < path.length; next += 1) {
      const step = path[next];
      let name: unknown = step;
      if (Array.isArray(value) && typeof step === 'number') {
        let names = lists.get(value);
        if (!names) {
          names = entryNames(value, path.slice(0, next), isSecret);
          lists.set(value, names);
        }
        name = names[step] ?? step;
      }
      value = own(value, step);
      // every object on the way to the secret says which object it is, as a write may address it
      steps.push([
        name,
        next + 1 < path.length
          ? identityOf(value, path.slice(0, next + 1), isSecret)
          : null,
      ]);
    }
    return JSON.stringify([
      kind,
      prefix && key !== null ? key.replace(prefix, '') : key,
      identityOf(object, path.slice(0, length), isSecret),
      ...steps,
    ]);
  };
}
