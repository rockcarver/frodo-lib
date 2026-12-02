/**
 * The shape of the agent files that a pull writes (a consumer of the library keeps a copy of this module for the applications; the rules are the
 * ones of its decision record
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0054-a-config-manager-object-has-one-writer-and-agent-files-are-written-in-the-plain-shape.md,
 * rule 6): files under `realms/<realm>/realm-config/agents/**` hold the plain value of every property that is set on the object,
 * and nothing else.
 *
 * AM answers a read of one object with every property in its "writable" shape: `{ inherited: false, value }` for a property that
 * is set on the object, `{ inherited: false }` for one that is not set, and `{ inherited: true, value }` for one whose value comes
 * from elsewhere (for an agent, its agent group or a default). AM's list read answers plain values and `null` for a property that
 * is not set. {@link toPlainShape} turns either answer into the same object: a property that is set becomes its value; an unset
 * property, an inherited one and a `null` are left out. Left out is the state AM keeps for such a property, so a push of the file
 * (a replace-style write) puts the object back as it was, and a diff of the file shows what is set on the object and nothing that
 * a group or a default changes.
 *
 * Pure: no file, no state, no output.
 */
import { FrodoError } from '../FrodoError';
import { type RealmOverrides } from './FileSetEngine';

/** What {@link toPlainShape} answers. */
export interface PlainShape {
  /** A new object in the plain shape; the input is not changed. */
  value: Record<string, unknown>;
  /** How many properties were left out (unset, inherited or `null`). */
  leftOut: number;
}

/** How {@link toPlainShape} reads its input. */
export interface PlainShapeOptions {
  /**
   * Also read `{ value }` without an `inherited` member as a wrapper. Only for an overrides entry: the help of the first 5.0.0
   * prereleases showed overrides in the form `{ "value": ... }`, and those files must keep working. A pulled object is read
   * strictly (a wrapper has a boolean `inherited`), because an object with only a `value` member can be configuration.
   * Default: false.
   */
  lenientWrapper?: boolean;
  /**
   * Treat a `null` property as not set and leave it out. Default: true. An overrides entry sets false: a `null` that a person
   * wrote is not a reading from AM and is not second-guessed.
   */
  nullIsUnset?: boolean;
}

/** What is left out of a result: not a value, and not `undefined`, which a value never is. */
const LEFT_OUT = Symbol('left out');

interface Walk {
  lenient: boolean;
  nullIsUnset: boolean;
  leftOut: number;
}

const isObject = (item: unknown): item is Record<string, unknown> =>
  typeof item === 'object' && item !== null && !Array.isArray(item);

/**
 * Whether an object is AM's writable wrapper: it has only the members `inherited` and `value`, and `inherited` is a boolean. An
 * object that merely has a member called `inherited` among others is not a wrapper.
 * @param {Record<string, unknown>} item the object
 * @param {boolean} lenient also accept `{ value }` without `inherited` (an overrides entry)
 * @returns {boolean} true for a wrapper
 */
function isWrapper(item: Record<string, unknown>, lenient: boolean): boolean {
  const keys = Object.keys(item);
  if (keys.length === 0) return false;
  if (!keys.every((key) => key === 'inherited' || key === 'value')) {
    return false;
  }
  if (typeof item.inherited === 'boolean') return true;
  return lenient && !('inherited' in item) && 'value' in item;
}

function walk(item: unknown, context: Walk): unknown {
  if (item === undefined) return LEFT_OUT;
  if (item === null) {
    if (!context.nullIsUnset) return null;
    context.leftOut++;
    return LEFT_OUT;
  }
  if (Array.isArray(item)) {
    const result: unknown[] = [];
    for (const element of item) {
      // a position in an array means something: a null element stays, only a wrapper goes
      if (element === null) {
        result.push(null);
        continue;
      }
      const kept = walk(element, context);
      if (kept !== LEFT_OUT) result.push(kept);
    }
    return result;
  }
  if (!isObject(item)) return item;
  if (isWrapper(item, context.lenient)) {
    // inherited (the value is not this object's), unset (no value) or a null value: not written
    if (
      item.inherited === true ||
      item.value === null ||
      item.value === undefined
    ) {
      context.leftOut++;
      return LEFT_OUT;
    }
    // what is set on the object may itself hold more wrappers
    return walk(item.value, context);
  }
  const result: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(item)) {
    const kept = walk(member, context);
    // a group whose members were all left out stays as `{}`: whether AM's replace-style write needs the group is not proven
    // without a tenant
    if (kept !== LEFT_OUT) result[key] = kept;
  }
  return result;
}

/**
 * The object as it is written to a file: every property that is set on it as its plain value, and no property that is unset,
 * inherited or `null`. One function for every writer of agent files.
 * @param {Record<string, unknown>} object an agent object as AM answers a single read (the writable shape) or the list read (plain values and `null`), or an overrides entry
 * @param {PlainShapeOptions} options how to read the input; the default is for a pulled object
 * @returns {PlainShape} a new object and the number of properties left out; the input is not changed
 */
export function toPlainShape(
  object: Record<string, unknown>,
  options: PlainShapeOptions = {}
): PlainShape {
  const context: Walk = {
    lenient: options.lenientWrapper === true,
    nullIsUnset: options.nullIsUnset !== false,
    leftOut: 0,
  };
  const kept = walk(object, context);
  return {
    value: kept === LEFT_OUT || !isObject(kept) ? {} : kept,
    leftOut: context.leftOut,
  };
}

/**
 * The overrides of an entry of the overrides, read for a file in the plain shape: an override written for the wrapped files of the
 * first 5.0.0 prereleases (`{ "value": ... }` or `{ "inherited": false, "value": ... }`) is the value, so such overrides keep
 * working.
 * @param {Record<string, unknown>} overrides the `overrides` of one entry
 * @returns {Record<string, unknown>} the overrides to merge into the plain object
 */
export function plainOverrides(
  overrides: Record<string, unknown>
): Record<string, unknown> {
  return toPlainShape(overrides, { lenientWrapper: true, nullIsUnset: false })
    .value;
}

/**
 * The overrides of every realm, read for files in the plain shape (see {@link plainOverrides}). An entry that has no overrides
 * stays as it is, so that it still names the object. The overrides that were passed in are not changed.
 * @param {RealmOverrides | undefined} overrides the overrides of each realm, if there are any
 * @returns {RealmOverrides | undefined} a new object with the same entries
 */
export function plainRealmOverrides(
  overrides: RealmOverrides | undefined
): RealmOverrides | undefined {
  if (overrides === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(overrides).map(([realm, entries]) => [
      realm,
      entries.map((entry) =>
        entry.overrides === undefined
          ? { ...entry }
          : { ...entry, overrides: plainOverrides(entry.overrides) }
      ),
    ])
  );
}

/**
 * The folder of the files of one agent type in one realm of a file set, `realms/<realm folder>/realm-config/agents/<agent
 * type>`, which is where the files of the agent types lie (the layout of the tools that keep a tenant's configuration in files:
 * the root realm is the folder `root`).
 * @param {string} realmFolder the folder of the realm below `realms`
 * @param {string} agentType the agent type, one name
 * @returns {string} the folder
 */
export function agentFolderOf(realmFolder: string, agentType: string): string {
  return `realms/${realmFolder}/realm-config/agents/${agentType}`;
}

/**
 * The ids that a selection names for one realm: the selection is the ids to read for each realm, and a realm that it does not
 * name has none, so nothing is read for it. No selection at all means that every object is read.
 * @param {Record<string, string[]> | undefined} select the ids for each realm, if a selection was given
 * @param {string} realm the realm, as the state names it
 * @returns {string[] | undefined} the ids without repeats, none for a realm that the selection does not name, and undefined when there is no selection
 */
export function selectedIds(
  select: Record<string, string[]> | undefined,
  realm: string
): string[] | undefined {
  if (select === undefined) return undefined;
  const ids = Object.hasOwn(select, realm) ? select[realm] : [];
  return [...new Set(Array.isArray(ids) ? ids : [])];
}

/**
 * The objects that a tenant answered, each in the plain shape (see {@link toPlainShape}); an entry that is not an object stays as
 * it is, so that the split can report it.
 * @param {unknown[]} objects what the tenant answered
 * @returns {unknown[]} the entries, new objects where they were objects
 */
export function plainObjects(objects: unknown[]): unknown[] {
  return objects.map((object) =>
    isObject(object) ? toPlainShape(object).value : object
  );
}

/** The members that the tenant keeps for an object and that a write never sends. */
const OPERATIONAL_ATTRIBUTES = [
  '_id',
  '_rev',
  '_pushApiVersion',
  'createdBy',
  'creationDate',
  'lastModifiedBy',
  'lastModifiedDate',
];

/**
 * The object of a file as a write sends it: a copy without the members that the tenant keeps for an object (its id, which is
 * named by the url, its revision and the creation and modification data).
 * @param {Record<string, unknown>} object the object of a file, as a push read it
 * @returns {Record<string, unknown>} a new object
 */
export function withoutOperationalAttributes(
  object: Record<string, unknown>
): Record<string, unknown> {
  const copy = structuredClone(object);
  for (const attribute of OPERATIONAL_ATTRIBUTES) delete copy[attribute];
  return copy;
}

/**
 * The agent type that a file of an agent declares in its `_type`, for a push that refuses a file of another type. The `_type` of
 * an object is an object with the agent type as its `_id`. A file without a `_type`, and one whose `_type` has no `_id`, declares
 * none (a hand-written file: the push fills the type of its folder). A `_type` that is not an object (a text, a number, `null`, a
 * list) is not read as no `_type`: it is a declaration that is not one of this type, and the file is refused.
 * @param {Record<string, unknown>} object the object of a file, as a push read it
 * @returns {string | undefined} the declared agent type; undefined when the file declares none
 * @throws {FrodoError} if the `_type` of the file is there and is not an object
 */
export function declaredAgentType(
  object: Record<string, unknown>
): string | undefined {
  const type = object._type;
  if (type === undefined) return undefined;
  if (!isObject(type)) {
    throw new FrodoError(
      'The _type of the file is not an object that names an agent type.'
    );
  }
  return type._id === undefined ? undefined : String(type._id);
}
