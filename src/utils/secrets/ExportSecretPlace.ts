/**
 * The place that an encrypted secret of an export is bound to (see `ExportSecrets.ts`): the kind of the object, the id that
 * the object stands under, its own id and type, and the path inside it. An entry is authenticated with it, so that it opens
 * there and nowhere else.
 *
 * The realm, the host and the rest of the export around the object are not part of it, because an export is imported into
 * other realms and environments. An object that exports hold in more than one form (a mapping, a connector, a managed object
 * definition, a node) has one place in all of them. Pure.
 */
import { frodoSecretState } from './FrodoSecret';
import { ENTRY_IDENTITIES } from './SecretPlaces';

/** Where a value stands, from the top of the data: the names of the members, and the place of an entry of a list. */
export type Path = (string | number)[];

/**
 * How data is read: as an export document, or as one object on its own, with the section that it belongs to when the caller
 * knows it, and `''` when not.
 */
export type Reading = 'document' | { section: string };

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

/** The sections that hold one kind of object under other names, so that a secret of it opens in each of them. */
const KINDS: ReadonlyMap<string, string> = new Map([
  ['hosted', 'saml'],
  ['remote', 'saml'],
  ['saml2Entities', 'saml'],
  ['nodes', 'node'],
  ['innerNodes', 'node'],
  ['innernodes', 'node'],
  ['scripts', 'script'],
  ['socialIdentityProviders', 'idp'],
  ['aiAgent', 'agent'],
]);

const kindOf = (section: string): string => KINDS.get(section) ?? section;

/** The names that tell a document that has no metadata from one object. */
const DOCUMENT_SECTIONS: ReadonlySet<string> = new Set([
  ...SECTIONS.keys(),
  ...KINDS.keys(),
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

/** Whether each member of a value is a realm, as the realm export holds them, and no document of one. */
const holdsRealms = (value: unknown): boolean =>
  isPlainObject(value) &&
  Object.values(value).every(
    (realm) =>
      isPlainObject(realm) &&
      (typeof own(realm, '_id') === 'string' ||
        own(realm, 'parentPath') !== undefined)
  );

/**
 * How a member of an export document holds its objects.
 * @param {Record<string, unknown>} document the document
 * @param {string} name the name of the member
 * @returns {SectionShape} its shape
 */
export function shapeOfSection(
  document: Record<string, unknown>,
  name: string
): SectionShape {
  const value = own(document, name);
  // the realms of a full export hold sections; those of an export of realms are the realm objects
  if (name === 'realm') {
    return Object.hasOwn(document, 'global') || !holdsRealms(value)
      ? 'documents'
      : 'map';
  }
  // the servers of a full export are a whole export of the servers
  if (
    name === 'server' &&
    isPlainObject(value) &&
    (Object.hasOwn(value, 'server') ||
      Object.hasOwn(value, 'defaultProperties'))
  ) {
    return 'document';
  }
  return SECTIONS.get(name) ?? 'map';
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

/** The object of a path in a document, or undefined where no export holds a secret. */
function locate(
  document: Record<string, unknown>,
  path: Path,
  from: number
): Located | undefined {
  const name = path[from];
  if (typeof name !== 'string') return undefined;
  const shape = shapeOfSection(document, name);
  if (shape === 'none') return undefined;
  const section = own(document, name);
  const at = from + 1;
  const below = path[at];
  if (shape === 'document' && isPlainObject(section) && path.length > at) {
    return locate(section, path, at);
  }
  if (shape === 'documents' && path.length > at + 1) {
    const inner = own(section, below);
    if (isPlainObject(inner) && frodoSecretState(inner) === 'none') {
      return locate(inner, path, at + 1);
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
  // an entry of a section that is a list is told by its names, as an entry of any list
  if (Array.isArray(section)) {
    return {
      kind: kindOf(name),
      key: undefined,
      fallback: String(below),
      length: at + 1,
    };
  }
  return { kind: kindOf(name), key: String(below), length: at + 1 };
}

/** Whether a path leads to a secret, or into one: what stands there names nothing. */
export type IsSecret = (path: Path) => boolean;

const textOf = (value: unknown): string | undefined =>
  (typeof value === 'string' && value !== '') || typeof value === 'number'
    ? String(value)
    : undefined;

/** The members that say which object an object is, in the order they are looked for. */
const IDENTITY_MEMBERS: readonly string[] = ['_id', 'id', 'name', 'uuid'];

/** The kinds that the platform tells apart by their name, whatever other id the object says. */
const NAMED_KINDS: ReadonlySet<string> = new Set(['mapping', 'policy']);

/**
 * The id that an object says itself, unless that is a secret. Without a kind (an object on its own, or a managed object
 * definition) it is not known which member counts, so every one that the object has does.
 */
function identityOf(
  kind: string,
  object: unknown,
  at: Path,
  isSecret: IsSecret
): string | null {
  const members = NAMED_KINDS.has(kind)
    ? ['name', ...IDENTITY_MEMBERS]
    : IDENTITY_MEMBERS;
  const said: [string, string][] = [];
  for (const member of members) {
    const text = textOf(own(object, member));
    if (text === undefined || isSecret([...at, member])) continue;
    if (kind !== '') return text;
    said.push([member, text]);
  }
  return said.length > 0 ? JSON.stringify(said) : null;
}

/** The type that an object says, such as that of an agent or a node. */
const typeOf = (object: unknown): string | null =>
  textOf(own(own(object, '_type'), '_id')) ?? null;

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

/** The prefixes of the ids of IDM that the sections of the kind leave out, or not. */
const PREFIXES: ReadonlyMap<string, RegExp> = new Map([
  ['mapping', /^(mapping|sync)\//],
  ['connector', /^provisioner\.openicf\//],
]);

const unprefixed = (kind: string, id: string | null): string | null => {
  const prefix = PREFIXES.get(kind);
  return id === null || !prefix ? id : id.replace(prefix, '');
};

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
    const located: Located | undefined =
      reading === 'document'
        ? locate(data as Record<string, unknown>, path, 0)
        : { kind: kindOf(reading.section), key: undefined, length: 0 };
    if (!located) return undefined;
    let { kind, key, length } = located;
    let object = valueAt(data, path.slice(0, length));
    const identity = () =>
      identityOf(kind, object, path.slice(0, length), isSecret);
    if (key === undefined) {
      // a service stands under its type
      key =
        (kind === 'service' ? typeOf(object) : null) ??
        identity() ??
        typeOf(object) ??
        located.fallback ??
        null;
    }
    // the objects that a configuration entity of IDM holds, or that have a section of their own
    const list =
      typeof path[length + 1] === 'number' ? path[length] : undefined;
    let held = false;
    if (kind === 'idm' && key === 'managed' && list === 'objects') {
      // a managed object definition has the place that it has on its own, in a file of its own
      kind = '';
      held = true;
    } else if (
      (kind === 'sync' || (kind === 'idm' && key === 'sync')) &&
      list === 'mappings'
    ) {
      kind = 'mapping';
      held = true;
    } else if (kind === 'idm' && key !== null) {
      for (const [name, prefix] of PREFIXES) {
        if (prefix.test(key)) kind = name;
      }
    }
    if (held) {
      length += 2;
      object = valueAt(data, path.slice(0, length));
    }
    const id = identity();
    if (held) key = id;
    const steps: unknown[] = [];
    let value = object;
    for (let next = length; next < path.length; next += 1) {
      const step = path[next];
      if (Array.isArray(value) && typeof step === 'number') {
        let names = lists.get(value);
        if (!names) {
          names = entryNames(value, path.slice(0, next), isSecret);
          lists.set(value, names);
        }
        steps.push(names[step] ?? step);
      } else {
        steps.push(step);
      }
      value = own(value, step);
    }
    return JSON.stringify([
      kind,
      unprefixed(kind, key),
      unprefixed(kind, id),
      typeOf(object),
      ...steps,
    ]);
  };
}
