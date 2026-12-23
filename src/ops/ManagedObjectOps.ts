import {
  IdObjectSkeletonInterface,
  PagedResult,
  PatchOperationInterface,
} from '../api/ApiTypes';
import {
  countManagedObjects as _countManagedObjects,
  createManagedObject as _createManagedObject,
  deleteManagedObject as _deleteManagedObject,
  getManagedObject as _getManagedObject,
  patchManagedObject as _patchManagedObject,
  putManagedObject as _putManagedObject,
  queryManagedObjects as _queryManagedObjects,
  queryRelatedManagedObjects as _queryRelatedManagedObjects,
  DEFAULT_PAGE_SIZE,
  queryAllManagedObjectsByType,
} from '../api/ManagedObjectApi';
import {
  getManagedSystemObject as _getManagedSystemObject,
  MANAGED_SYSTEM_OBJECT_TYPES,
} from '../api/ManagedSystemObjectApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import {
  assertFileSetPath,
  nameInFolder,
  sameOnAnyFileSystem,
  shownInMessage,
} from '../utils/FileSetPathUtils';
import {
  buildFileSet,
  compareOrdinal,
  type FileSetReader,
  type VirtualFile,
} from '../utils/FileSetUtils';
import { escapeFilterValue } from '../utils/QueryFilterUtils';
import { isPlainId } from '../utils/RequestPathUtils';
import { FrodoError } from './FrodoError';
import {
  fileOfObject,
  mergeAndWriteList,
  mergeList,
  ownMemberOf,
  ownPlainMember,
  refusalOfListId,
  selectionOf,
  statusWords,
  withoutMembers,
  withoutRequest,
  type ListRead,
  type ListSpec,
} from './internal/FileSetEngine';
import { deleteEveryId, readEveryId } from './internal/PagedResults';
import {
  addRelationshipImpl,
  readRelationshipImpl,
  removeRelationshipImpl,
  replaceRelationshipImpl,
  type RelationshipTarget,
} from './internal/RelationshipHelpers';
import { describePlace, isSecretMemberName } from './internal/SecretReferences';
import {
  type ConfigTypeDescriptor,
  type PullFinding,
  type PullResult,
  type PushOutcome,
  type ServiceObjectsSelection,
} from './OpsTypes';

export type { RelationshipTarget } from './internal/RelationshipHelpers';

/**
 * `ManagedObject` covers two distinct things that are easy to conflate:
 * - **Records**: actual data instances of a managed type (e.g. a specific
 *   `alpha_user`), created/read/updated/deleted via the `createManagedObject`
 *   / `readManagedObject` / `updateManagedObjectProperties` /
 *   `deleteManagedObject` family below.
 * - **Configuration**: the `managed.json` config entity that defines every
 *   managed type for the tenant (properties, relationships, etc.), read and
 *   written as a whole document via `IdmConfigOps.ts`'s
 *   `readSubConfigEntity('managed', type)` / `importSubConfigEntity('managed', ...)`.
 *
 * A type's **schema** — its resolved property/relationship definitions, and
 * the ways to mutate them — is a third, related thing, covered by
 * `ManagedObjectSchemaOps.ts` instead (exposed as `frodo.idm.managed.schema`).
 */
export type ManagedObject = {
  /**
   * Create managed object
   * @param {string} type managed object type, e.g. teammember or alpha_user
   * @param {IdObjectSkeletonInterface} moData managed object data
   * @param {string} id managed object _id
   */
  createManagedObject(
    type: string,
    moData: IdObjectSkeletonInterface,
    id?: string
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Find a managed object by a CREST query filter, creating one with a
   * server-generated _id if no match exists. Intended for JIT-provisioning
   * flows where an external identity (e.g. a JWT subject from a foreign IDP)
   * must not become the managed object's own _id/userName: query by a
   * metadata field pair that captures the external identity instead (e.g.
   * `custom_merchantCustomerId eq "..." and custom_merchantId eq "..."`),
   * and let IDM generate the local _id on first use.
   * @param {string} type managed object type, e.g. alpha_user
   * @param {string} filter CREST search filter uniquely identifying the object by its external identity metadata
   * @param {IdObjectSkeletonInterface} moData object data to create with if no match is found; ignored if a match is found
   * @param {string[]} fields array of fields to return in either case
   * @returns {Promise<FindOrCreateManagedObjectResult>} the found or newly created object, and whether it was newly created
   */
  findOrCreateManagedObject(
    type: string,
    filter: string,
    moData: IdObjectSkeletonInterface,
    fields?: string[]
  ): Promise<FindOrCreateManagedObjectResult>;
  /**
   * Read managed object
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} id managed object id
   * @param {string[]} fields array of fields to include
   * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an IdObjectSkeletonInterface
   */
  readManagedObject(
    type: string,
    id: string,
    fields?: string[]
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Read all managed object of the specified type
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string[]} fields array of fields to return
   * @returns {Promise<IdObjectSkeletonInterface[]>} a promise that resolves to an array of IdObjectSkeletonInterfaces
   */
  readManagedObjects(
    type: string,
    fields?: string[]
  ): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Count managed objects of the specified type.
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} filter CREST search filter
   * @returns {Promise<number>} a promise that resolves to the object count
   */
  countManagedObjects(type: string, filter?: string): Promise<number>;
  /**
   * Update managed object
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} id managed object id
   * @param {IdObjectSkeletonInterface} moData managed object data
   * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an IdObjectSkeletonInterface
   */
  updateManagedObject(
    type: string,
    id: string,
    moData: IdObjectSkeletonInterface
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Partially update managed object through a collection of patch operations.
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} id managed object id
   * @param {PatchOperationInterface[]} operations collection of patch operations to perform on the object
   * @param {string} rev managed object revision
   * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an IdObjectSkeletonInterface
   */
  updateManagedObjectProperties(
    type: string,
    id: string,
    operations: PatchOperationInterface[],
    rev?: string
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Partially update multiple managed object through a collection of patch operations.
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} filter CREST search filter
   * @param {PatchOperationInterface[]} operations collection of patch operations to perform on the object
   * @param {string} rev managed object revision
   * @param {number} pageSize page size
   * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an IdObjectSkeletonInterface
   */
  updateManagedObjectsProperties(
    type: string,
    filter: string,
    operations: PatchOperationInterface[],
    rev?: string,
    pageSize?: number
  ): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Delete managed object
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} id managed object id
   * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an IdObjectSkeletonInterface
   * @throws {FrodoError} If the managed object type is not one name or is a managed system object type, or if the id leaves the route of the request. The request is refused, and nothing is sent.
   */
  deleteManagedObject(
    type: string,
    id: string
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Delete managed objects by filter. The ids of every matching object are read first (the ids only, one page after the other until the list ends, at most 1,000 pages of 1,000 ids: one million ids), and only then are the objects deleted, one request each, so that a delete never changes the list between two pages, whatever the paged results cookie of the tenant is. The filter is evaluated on that read. An object that cannot be deleted does not stop the others: every object is tried.
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} filter filter
   * @returns {Promise<number>} a promise that resolves the number of deleted objects
   * @throws {FrodoError} If the type is not one name or is a managed system object type, or if the ids cannot all be read (a request that fails, an answer that is not a page of objects with an id each, a last page that says that more results remain, a paged results cookie that does not move on, or a list of more than 1,000 pages of 1,000 ids, which is one million ids; a tenant that caps the page size below 1,000 reaches the bound with fewer objects). The query that reads the objects is refused or failed, nothing is deleted, and the error says that 0 objects were deleted. If an object cannot be deleted, the others are deleted all the same, the first 100 failures are listed, one last error counts the failures that are not listed, and the error says how many objects were deleted. An object that is already gone when its turn comes (deleted by someone else, or as a side effect of an earlier delete) counts as one that failed. An id that the tenant lists and that the request path guard refuses (for example one with a `..` segment, a backslash, a `#` or a control character) is not deleted and counts as one that failed, as a delete that fails does.
   */
  deleteManagedObjects(type: string, filter: string): Promise<number>;
  /**
   * Query managed objects
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} filter CREST search filter
   * @param {string[]} fields array of fields to return
   * @param {number} pageSize page size
   * @return {Promise<IdObjectSkeletonInterface[]>} a promise resolving to an array of managed objects
   */
  queryManagedObjects(
    type: string,
    filter?: string,
    fields?: string[],
    pageSize?: number
  ): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Query related managed objects
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} id managed object id
   * @param {string} relationship name of the relationship to query, e.g. "members" for team membership relationships
   * @param {string[]} fields array of fields to return
   * @param {number} pageSize page size: the number of objects that one request reads. Every page is read, so the result is not limited to it.
   * @return {Promise<IdObjectSkeletonInterface[]>} a promise resolving to an array of managed objects
   */
  queryRelatedManagedObjects(
    type: string,
    id: string,
    relationship: string,
    fields?: string[],
    pageSize?: number
  ): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Read the current value of a relationship field directly off a managed
   * object (the forward direction, e.g. an alpha_user's own `manager` or
   * `roles` field). For the reverse direction use queryRelatedManagedObjects.
   * @param {string} type managed object type, e.g. alpha_user
   * @param {string} id managed object id
   * @param {string} field relationship field name, e.g. 'manager' or 'roles'
   * @returns {Promise<unknown>} the field's current value: a single ref object, an array of them, or null/undefined if unset
   */
  readRelationship(type: string, id: string, field: string): Promise<unknown>;
  /**
   * Add one target to a many-valued relationship field without disturbing
   * any existing members.
   * @param {string} type managed object type, e.g. alpha_user
   * @param {string} id managed object id
   * @param {string} field relationship field name, e.g. 'roles'
   * @param {RelationshipTarget} target the object to add, as plain { type, id }
   * @param {string} rev optional optimistic concurrency revision token
   * @returns {Promise<IdObjectSkeletonInterface>} the patched object
   */
  addRelationship(
    type: string,
    id: string,
    field: string,
    target: RelationshipTarget,
    rev?: string
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Remove one target from a many-valued relationship field without
   * disturbing any other members.
   * @param {string} type managed object type, e.g. alpha_user
   * @param {string} id managed object id
   * @param {string} field relationship field name, e.g. 'roles'
   * @param {RelationshipTarget} target the object to remove, as plain { type, id }
   * @param {string} rev optional optimistic concurrency revision token
   * @returns {Promise<IdObjectSkeletonInterface>} the patched object
   */
  removeRelationship(
    type: string,
    id: string,
    field: string,
    target: RelationshipTarget,
    rev?: string
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Replace the entire value of a relationship field: a single target (or
   * null to clear it) for a single-valued field like 'manager', or an array
   * of targets for a many-valued field like 'roles'. Replaces the whole
   * field — use addRelationship/removeRelationship to change one member of
   * a many-valued field without disturbing the rest.
   * @param {string} type managed object type, e.g. alpha_user
   * @param {string} id managed object id
   * @param {string} field relationship field name, e.g. 'manager' or 'roles'
   * @param {RelationshipTarget | RelationshipTarget[] | null} target the new value
   * @param {string} rev optional optimistic concurrency revision token
   * @returns {Promise<IdObjectSkeletonInterface>} the patched object
   */
  replaceRelationship(
    type: string,
    id: string,
    field: string,
    target: RelationshipTarget | RelationshipTarget[] | null,
    rev?: string
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Resolve a managed object's uuid to a human readable username
   * @param {string} type managed object type, e.g. teammember or alpha_user
   * @param {string} id managed object _id
   * @returns {Promise<string>} resolved username or uuid if any error occurs during reslution
   */
  resolveUserName(type: string, id: string): Promise<string>;
  /**
   * Resolve a managed object's uuid to a human readable full name
   * @param {string} type managed object type, e.g. teammember or alpha_user
   * @param {string} id managed object _id
   * @returns {Promise<string>} resolved full name or uuid if any error occurs during reslution
   */
  resolveFullName(type: string, id: string): Promise<string>;
  /**
   * Resolve a DN or bare uuid to a structured identity: what kind of principal it is
   * (managed user, service account, tenant admin, or unknown/unconfirmed) and its
   * display name, without the caller needing to already know its managed object type.
   * @param {string} idOrDn a managed/system object uuid, or a full userId DN (e.g. from an audit log event)
   * @param {string} realm optional realm override; only consulted when idOrDn is a bare uuid (a DN's own realm segment, if present, always wins)
   * @returns {Promise<ResolvedIdentity>} the resolved identity
   */
  resolveIdentity(idOrDn: string, realm?: string): Promise<ResolvedIdentity>;
  /**
   * Pull service objects as a file set. A service object is a managed object that a search finds (a user, a role, a group): it is data and not configuration, and not the "service object" of the Access Management services. The selection says, for each managed object type (`alpha_user`), which objects: a `searchField`, the `searchValue` it has, the `fields` to ask for (every field, `*`, when left out) and `overrides` to merge into the object (see `ServiceObjectsSelection`). Each search is one query of the type (`queryManagedObjects`, one page), in the order of the selection, and has to find exactly one object: none, or more than one (also when the answer says that more results remain), is an `unreadable` finding and no file. The value is escaped in the query filter, so a quote or a backslash in it is text of the value and cannot change the filter. A file is `service-objects/<managed object type>/<searchValue>.json` (a value that is not one name of a file is written with `%XX` for the characters of a path, and a name that does not fit is shortened and ends with a checksum of the whole value) and holds the object as the tenant answered it: `_id` and `_rev` are kept, the modified properties are left out, every `${` is escaped and the overrides are merged in after that, so that a `${NAME}` in them stays a placeholder for a push to fill. Apart from that, a property that was asked for is written as the tenant answered it. The keys are in order and the text ends with a newline. A secret is never written in the clear: after the overrides are merged in, a property whose name holds a secret (`password`, `secret`, `clientSecret`, `apiKey`, `token` and the other names of the shared rule, in any case and with or without `_` and `-`), at any depth, has to be absent, `null`, empty or exactly one placeholder `${NAME}` (which an override gives), and no property can hold an encrypted value (`$crypto`); an object for which this does not hold is a `refused` finding that names the place and never the value, and has no file. An object whose `_id`, as the file holds it, a push would refuse (it is not one name, or holds `${`) is `refused` too. What cannot be done is a finding and not an error, so that one bad search does not stop the others: `refused`, with no request sent, is a selection that is not an object of lists of searches, a managed object type that is not one name of a folder (a `;` is no part of one) or is a managed system object type, a `searchField` or a field that is not a name of a property, a `searchValue` that is empty or leaves no file name, fields or overrides that are not what they should be; `collision` is a second search of a type that has the same file name (a file system that ignores case takes `User` and `user` for one), or a later search that found an object that an earlier search of its type found; `unreadable` is a search that failed, with the status of the answer. The id of a finding is `<managed object type>/<searchValue>`, or the type, and no message holds it. The file set owns no folder, because it holds the objects that were asked for and not all that the tenant has. Nothing is written: the caller writes the file set where it wants it.
   * @param {ServiceObjectsSelection} select the searches for each managed object type. A selection that is not given is one `refused` finding and no request
   * @returns {Promise<PullResult>} the file set, and what was found that is not in it
   */
  pullServiceObjectsConfig(
    select: ServiceObjectsSelection
  ): Promise<PullResult>;
  /**
   * Push service objects from a file set: read the `.json` files of each folder `service-objects/<managed object type>` through the reader, fill their placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write each object to the managed object type that its folder names with `putManagedObject` (`PUT`, which creates the object with the `_id` of the file or replaces the object that has it, with no `If-Match`), without `_rev` and without the `_refProperties` of the object itself. The id of an object is the `_id` that its file holds, never the name of the file: it has to be one name that a request path can hold. The objects of a type are written one after the other in the order of their ids, and the types in ordinal order. Nothing is compared first and nothing is deleted. A value whose placeholder stands inside a string of the file is put in as the content of that string. Before an object is written, every string and member name of it is read for the ESV placeholders that it names (`&{esv.<name>}` with no default): an object that names an ESV that the tenant does not hold is the error of its outcome and no request writes it, unless the state allows unresolved ESV placeholders. A file that cannot be used (not JSON once its placeholders are filled, no `_id` of its own that is a text, an id that is not one name, a placeholder without a value, the `_id` of an earlier file of the folder), a file of the folder `service-objects` that lies in no folder of a type, a folder whose name is not the name of a managed object type (it holds a `;`, for example), and a write that the tenant refuses are the error of their outcome, and the others are written; a managed system object type is refused and nothing is sent for it. A failed write is kept as a copy of its error without the request. When the folder `service-objects` does not exist there is one outcome with an error. The push takes no result callback: the outcomes say how it ended.
   * @param {FileSetReader} reader the reader of the file set
   * @returns {Promise<PushOutcome[]>} one outcome for each file, type by type: `<managed object type>/<_id>`, or the path of the file when it could not be used, and the error
   * @throws {FrodoError} if the reader cannot list the folder `service-objects`
   */
  pushServiceObjectsConfig(reader: FileSetReader): Promise<PushOutcome[]>;
};

export default (state: State): ManagedObject => {
  return {
    async createManagedObject(
      type: string,
      moData: IdObjectSkeletonInterface,
      id: string = undefined
    ): Promise<IdObjectSkeletonInterface> {
      return createManagedObject({ type, id, moData, state });
    },
    async findOrCreateManagedObject(
      type: string,
      filter: string,
      moData: IdObjectSkeletonInterface,
      fields: string[] = ['*']
    ): Promise<FindOrCreateManagedObjectResult> {
      return findOrCreateManagedObject({ type, filter, moData, fields, state });
    },
    async readManagedObject(
      type: string,
      id: string,
      fields: string[]
    ): Promise<IdObjectSkeletonInterface> {
      return readManagedObject({ type, id, fields, state });
    },
    async readManagedObjects(
      type: string,
      fields: string[]
    ): Promise<IdObjectSkeletonInterface[]> {
      return readManagedObjects({ type, fields, state });
    },
    async countManagedObjects(
      type: string,
      filter: string = 'true'
    ): Promise<number> {
      return countManagedObjects({ type, filter, state });
    },
    async updateManagedObject(
      type: string,
      id: string,
      moData: IdObjectSkeletonInterface
    ): Promise<IdObjectSkeletonInterface> {
      return updateManagedObject({ type, id, moData, state });
    },
    async updateManagedObjectProperties(
      type: string,
      id: string,
      operations: PatchOperationInterface[],
      rev?: string
    ): Promise<IdObjectSkeletonInterface> {
      return updateManagedObjectProperties({
        type,
        id,
        operations,
        rev,
        state,
      });
    },
    async updateManagedObjectsProperties(
      type: string,
      filter: string,
      operations: PatchOperationInterface[],
      rev?: string,
      pageSize: number = DEFAULT_PAGE_SIZE
    ): Promise<IdObjectSkeletonInterface[]> {
      return updateManagedObjectsProperties({
        type,
        filter,
        operations,
        rev,
        pageSize,
        state,
      });
    },
    async deleteManagedObject(
      type: string,
      id: string
    ): Promise<IdObjectSkeletonInterface> {
      return deleteManagedObject({ type, id, state });
    },
    async deleteManagedObjects(type: string, filter: string): Promise<number> {
      return deleteManagedObjects({ type, filter, state });
    },
    async queryManagedObjects(
      type: string,
      filter: string = undefined,
      fields: string[] = [],
      pageSize: number = DEFAULT_PAGE_SIZE
    ): Promise<IdObjectSkeletonInterface[]> {
      return queryManagedObjects({ type, filter, fields, pageSize, state });
    },
    async queryRelatedManagedObjects(
      type: string,
      id: string,
      relationship: string,
      fields: string[] = [],
      pageSize: number = DEFAULT_PAGE_SIZE
    ): Promise<IdObjectSkeletonInterface[]> {
      return queryRelatedManagedObjects({
        type,
        id,
        relationship,
        fields,
        pageSize,
        state,
      });
    },
    async readRelationship(
      type: string,
      id: string,
      field: string
    ): Promise<unknown> {
      return readRelationship({ type, id, field, state });
    },
    async addRelationship(
      type: string,
      id: string,
      field: string,
      target: RelationshipTarget,
      rev?: string
    ): Promise<IdObjectSkeletonInterface> {
      return addRelationship({ type, id, field, target, rev, state });
    },
    async removeRelationship(
      type: string,
      id: string,
      field: string,
      target: RelationshipTarget,
      rev?: string
    ): Promise<IdObjectSkeletonInterface> {
      return removeRelationship({ type, id, field, target, rev, state });
    },
    async replaceRelationship(
      type: string,
      id: string,
      field: string,
      target: RelationshipTarget | RelationshipTarget[] | null,
      rev?: string
    ): Promise<IdObjectSkeletonInterface> {
      return replaceRelationship({ type, id, field, target, rev, state });
    },
    async resolveUserName(type: string, id: string) {
      return resolveUserName({ type, id, state });
    },
    async resolveFullName(type: string, id: string) {
      return resolveFullName({ type, id, state });
    },
    async resolveIdentity(
      idOrDn: string,
      realm?: string
    ): Promise<ResolvedIdentity> {
      return resolveIdentity({ idOrDn, realm, state });
    },
    async pullServiceObjectsConfig(
      select: ServiceObjectsSelection
    ): Promise<PullResult> {
      return pullServiceObjectsConfig({ select, state });
    },
    async pushServiceObjectsConfig(
      reader: FileSetReader
    ): Promise<PushOutcome[]> {
      return pushServiceObjectsConfig({ reader, state });
    },
  };
};

export async function createManagedObject({
  type,
  id,
  moData,
  state,
}: {
  type: string;
  id?: string;
  moData: IdObjectSkeletonInterface;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  try {
    if (id)
      return await _putManagedObject({
        type,
        id,
        moData,
        failIfExists: true,
        state,
      });
    return await _createManagedObject({ type, moData, state });
  } catch (error) {
    throw new FrodoError(
      `Error creating managed ${type} object${id ? ' (' + id + ')' : ''}`,
      error
    );
  }
}

/** Result of {@link findOrCreateManagedObject}. */
export type FindOrCreateManagedObjectResult = {
  /** The found or newly created managed object. */
  object: IdObjectSkeletonInterface;
  /** True if no existing object matched the filter and a new one was created. */
  created: boolean;
};

/**
 * Find a managed object by a CREST query filter, creating one with a
 * server-generated _id if no match exists. Intended for JIT-provisioning
 * flows where an external identity (e.g. a JWT subject from a foreign IDP)
 * must not become the managed object's own _id/userName: query by a
 * metadata field pair that captures the external identity instead (e.g.
 * `custom_merchantCustomerId eq "..." and custom_merchantId eq "..."`),
 * and let IDM generate the local _id on first use.
 */
export async function findOrCreateManagedObject({
  type,
  filter,
  moData,
  fields = ['*'],
  state,
}: {
  type: string;
  filter: string;
  moData: IdObjectSkeletonInterface;
  fields?: string[];
  state: State;
}): Promise<FindOrCreateManagedObjectResult> {
  try {
    const matches = await queryManagedObjects({
      type,
      filter,
      fields,
      state,
    });
    if (matches.length > 1) {
      throw new FrodoError(
        `Filter "${filter}" matched ${matches.length} ${type} objects, expected at most 1.`
      );
    }
    if (matches.length === 1) {
      return { object: matches[0], created: false };
    }
    const created = await createManagedObject({ type, moData, state });
    return { object: created, created: true };
  } catch (error) {
    throw new FrodoError(
      `Error finding or creating managed ${type} object`,
      error
    );
  }
}

export async function readManagedObject({
  type,
  id,
  fields,
  state,
}: {
  type: string;
  id: string;
  fields: string[];
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  try {
    return await _getManagedObject({ type, id, fields, state });
  } catch (error) {
    throw new FrodoError(`Error reading managed ${type} object`, error);
  }
}

export async function readManagedObjects({
  type,
  fields,
  state,
}: {
  type: string;
  fields: string[];
  state: State;
}): Promise<IdObjectSkeletonInterface[]> {
  try {
    let managedObjects: IdObjectSkeletonInterface[] = [];
    let result = {
      result: [],
      resultCount: 0,
      pagedResultsCookie: null,
      totalPagedResultsPolicy: 'NONE',
      totalPagedResults: -1,
      remainingPagedResults: -1,
    };
    do {
      result = await queryAllManagedObjectsByType({
        type,
        fields,
        pageCookie: result.pagedResultsCookie,
        state,
      });
      managedObjects = managedObjects.concat(result.result);
    } while (result.pagedResultsCookie);
    return managedObjects;
  } catch (error) {
    throw new FrodoError(`Error reading managed ${type} objects`, error);
  }
}

export async function countManagedObjects({
  type,
  filter = 'true',
  state,
}: {
  type: string;
  filter?: string;
  state: State;
}): Promise<number> {
  try {
    return await _countManagedObjects({ type, filter, state });
  } catch (error) {
    throw new FrodoError(
      `Error counting managed ${type} objects matching filter "${filter}"`,
      error
    );
  }
}

export async function updateManagedObject({
  type,
  id,
  moData,
  state,
}: {
  type: string;
  id: string;
  moData: IdObjectSkeletonInterface;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  try {
    return await _putManagedObject({ type, id, moData, state });
  } catch (error) {
    throw new FrodoError(
      `Error updating managed ${type} object (${id})`,
      error
    );
  }
}

export async function updateManagedObjectProperties({
  type,
  id,
  operations,
  rev = null,
  state,
}: {
  type: string;
  id: string;
  operations: PatchOperationInterface[];
  rev?: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  try {
    return await _patchManagedObject({ type, id, operations, rev, state });
  } catch (error) {
    throw new FrodoError(
      `Error updating managed ${type} object properties (${id})`,
      error
    );
  }
}

export async function updateManagedObjectsProperties({
  type,
  filter,
  operations,
  rev = null,
  pageSize = DEFAULT_PAGE_SIZE,
  state,
}: {
  type: string;
  filter: string;
  operations: PatchOperationInterface[];
  rev?: string;
  pageSize?: number;
  state: State;
}): Promise<IdObjectSkeletonInterface[]> {
  const result: IdObjectSkeletonInterface[] = [];
  const errors = [];
  let page: PagedResult<IdObjectSkeletonInterface> = {
    result: [],
    resultCount: 0,
    pagedResultsCookie: null,
    totalPagedResultsPolicy: 'NONE',
    totalPagedResults: -1,
    remainingPagedResults: -1,
  };
  do {
    try {
      page = await _queryManagedObjects({
        type,
        filter,
        fields: [],
        pageSize,
        pageCookie: page.pagedResultsCookie,
        state,
      });
      for (const obj of page.result) {
        try {
          result.push(
            await _patchManagedObject({
              type,
              id: obj._id,
              operations,
              rev,
              state,
            })
          );
        } catch (error) {
          errors.push(error);
        }
      }
    } catch (error) {
      errors.push(error);
      break;
    }
  } while (page.pagedResultsCookie);
  if (errors.length > 0) {
    throw new FrodoError(
      `Error patching "${type}" objects matching filter "${filter}"`,
      errors
    );
  }
  return result;
}

export async function deleteManagedObject({
  type,
  id,
  state,
}: {
  type: string;
  id: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  try {
    return await _deleteManagedObject({ type, id, state });
  } catch (error) {
    throw new FrodoError(
      `Error deleting managed ${type} object (${id})`,
      error
    );
  }
}

export async function deleteManagedObjects({
  type,
  filter,
  state,
}: {
  type: string;
  filter: string;
  state: State;
}): Promise<number> {
  const message = (count: number) =>
    `Error deleting "${type}" objects matching filter "${filter}". Successfully deleted ${count} objects.`;
  // every id is read before the first object is deleted: a delete between two pages would move a list that is
  // read with a cookie that is a position, and the next page would skip as many objects as were deleted
  let ids: string[];
  try {
    ids = await readEveryId({
      readPage: (pageCookie) =>
        _queryManagedObjects({
          type,
          filter,
          fields: ['_id'],
          pageSize: DEFAULT_PAGE_SIZE,
          pageCookie,
          state,
        }),
      pageSize: DEFAULT_PAGE_SIZE,
    });
  } catch (error) {
    throw new FrodoError(message(0), error);
  }
  const { deleted, failed, causes } = await deleteEveryId({
    ids,
    deleteOne: (id) => deleteManagedObject({ type, id, state }),
  });
  if (failed > 0) {
    throw new FrodoError(message(deleted), causes);
  }
  return deleted;
}

export async function queryManagedObjects({
  type,
  filter = 'true',
  fields = ['*'],
  pageSize = DEFAULT_PAGE_SIZE,
  state,
}: {
  type: string;
  filter?: string;
  fields?: string[];
  pageSize?: number;
  state: State;
}): Promise<IdObjectSkeletonInterface[]> {
  const result: IdObjectSkeletonInterface[] = [];
  const errors = [];
  let page: PagedResult<IdObjectSkeletonInterface> = {
    result: [],
    resultCount: 0,
    pagedResultsCookie: null,
    totalPagedResultsPolicy: 'NONE',
    totalPagedResults: -1,
    remainingPagedResults: -1,
  };
  do {
    try {
      page = await _queryManagedObjects({
        type,
        filter,
        fields,
        pageSize,
        pageCookie: page.pagedResultsCookie,
        state,
      });
      result.push(...page.result);
    } catch (error) {
      errors.push(error);
      break;
    }
  } while (page.pagedResultsCookie);
  if (errors.length > 0) {
    throw new FrodoError(
      `Error querying "${type}" objects matching filter "${filter}"`,
      errors
    );
  }
  return result;
}

/**
 * Query related managed object
 * @param {object} params structured and named parameters
 * @param {string} params.type managed system object type, e.g. svcacct or teammember
 * @param {string} params.id managed system object id
 * @param {string} params.relationship relationship name
 * @param {string[]} params.fields array of fields to include
 * @param {string} params.pageCookie paged results cookie
 * @param {State} params.state library state
 * @returns {Promise<IdObjectSkeletonInterface[]>} a promise that resolves to an array of managed system objects
 */
export async function queryRelatedManagedObjects({
  type,
  id,
  relationship,
  fields = ['*'],
  pageSize = DEFAULT_PAGE_SIZE,
  state,
}: {
  type: string;
  id: string;
  relationship: string;
  fields?: string[];
  pageSize?: number;
  state: State;
}): Promise<IdObjectSkeletonInterface[]> {
  const result: IdObjectSkeletonInterface[] = [];
  const errors = [];
  let page: PagedResult<IdObjectSkeletonInterface> = {
    result: [],
    resultCount: 0,
    pagedResultsCookie: null,
    totalPagedResultsPolicy: 'NONE',
    totalPagedResults: -1,
    remainingPagedResults: -1,
  };
  do {
    try {
      page = await _queryRelatedManagedObjects({
        type,
        id,
        relationship,
        fields,
        pageSize,
        pageCookie: page.pagedResultsCookie,
        state,
      });
      result.push(...page.result);
    } catch (error) {
      errors.push(error);
      break;
    }
  } while (page.pagedResultsCookie);
  if (errors.length > 0) {
    throw new FrodoError(
      `Error querying relationship "${relationship}" for "${type}" with id "${id}"`,
      errors
    );
  }
  return result;
}

/**
 * Reads the current value of a relationship field directly off a managed
 * object — the forward direction (e.g. an alpha_user's own `manager` or
 * `roles` field). For the reverse direction (e.g. an alpha_role's members),
 * use queryRelatedManagedObjects instead; reverse relationships aren't
 * stored as a field on the object at all, so there's nothing here to read.
 */
export async function readRelationship({
  type,
  id,
  field,
  state,
}: {
  type: string;
  id: string;
  field: string;
  state: State;
}): Promise<unknown> {
  return readRelationshipImpl({
    type,
    id,
    field,
    state,
    readObject: readManagedObject,
  });
}

/**
 * Adds one target to a many-valued relationship field without disturbing
 * any existing members — the safe way to "add a member" (use
 * replaceRelationship instead only when you actually mean to overwrite the
 * whole field).
 */
export async function addRelationship({
  type,
  id,
  field,
  target,
  rev,
  state,
}: {
  type: string;
  id: string;
  field: string;
  target: RelationshipTarget;
  rev?: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  return addRelationshipImpl({
    type,
    id,
    field,
    target,
    rev,
    state,
    updateProperties: updateManagedObjectProperties,
  });
}

/**
 * Removes one target from a many-valued relationship field without
 * disturbing any other members. Throws if the target isn't currently a
 * member, rather than silently doing nothing the way a raw PATCH with a
 * non-matching value would.
 */
export async function removeRelationship({
  type,
  id,
  field,
  target,
  rev,
  state,
}: {
  type: string;
  id: string;
  field: string;
  target: RelationshipTarget;
  rev?: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  return removeRelationshipImpl({
    type,
    id,
    field,
    target,
    rev,
    state,
    readObject: readManagedObject,
    updateProperties: updateManagedObjectProperties,
  });
}

/**
 * Replaces the entire value of a relationship field: a single target (or
 * null to clear it) for a single-valued field like 'manager', or an array
 * of targets for a many-valued field like 'roles' — replacing the whole
 * array, not adding to it. Use addRelationship/removeRelationship instead
 * when you only want to change one member of a many-valued field.
 */
export async function replaceRelationship({
  type,
  id,
  field,
  target,
  rev,
  state,
}: {
  type: string;
  id: string;
  field: string;
  target: RelationshipTarget | RelationshipTarget[] | null;
  rev?: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  return replaceRelationshipImpl({
    type,
    id,
    field,
    target,
    rev,
    state,
    updateProperties: updateManagedObjectProperties,
  });
}

export async function resolveUserName({
  type,
  id,
  state,
}: {
  type: string;
  id: string;
  state: State;
}): Promise<string> {
  try {
    return (
      await _getManagedObject({
        type,
        id,
        fields: ['userName'],
        state,
      })
    ).userName as string;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // ignore
  }
  return id;
}

export async function resolveFullName({
  type,
  id,
  state,
}: {
  type: string;
  id: string;
  state: State;
}): Promise<string> {
  try {
    const managedObject = await _getManagedObject({
      type,
      id,
      fields: ['givenName', 'sn'],
      state,
    });
    return `${managedObject.givenName} ${managedObject.sn}`;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // ignore
  }
  return id;
}

/** What kind of principal a resolved identity turned out to be. */
export type ResolvedIdentityKind =
  'user' | 'service' | 'admin' | 'admin-unconfirmed' | 'unknown';

export type ResolvedIdentity = {
  /** The uuid that was resolved (extracted from the DN, if one was given). */
  id: string;
  kind: ResolvedIdentityKind;
  /** Realm the identity belongs to. Only set for kind 'user'. */
  realm?: string;
  username?: string;
  displayName?: string;
  /** The managed/system object type the identity was actually found under, e.g. 'alpha_user', 'svcacct', 'teammember'. */
  resolvedVia?: string;
  /** Present for 'admin-unconfirmed'/'unknown': why a definitive kind couldn't be determined. */
  note?: string;
};

const DN_UUID_REGEX = /^id=([^,]+),/;
const DN_REALM_REGEX = /,o=([^,]+),/;

/**
 * Extracts the uuid and, if present, the realm segment from a userId-style DN
 * (e.g. "id=<uuid>,ou=user,o=<realm>,ou=services,ou=am-config"). A DN with no
 * o=<realm> segment (e.g. "id=<uuid>,ou=user,ou=am-config") is AM-internal —
 * either a service account or tenant admin, never a realm-scoped managed user.
 * @see the DN-realm-qualification heuristic established across this session's
 *   audit-log identity resolution work.
 */
function parseIdentityDn(
  idOrDn: string
): { uuid: string; realm?: string } | undefined {
  const uuidMatch = idOrDn.match(DN_UUID_REGEX);
  if (!uuidMatch) return undefined;
  const realmMatch = idOrDn.match(DN_REALM_REGEX);
  return { uuid: uuidMatch[1], realm: realmMatch ? realmMatch[1] : undefined };
}

async function tryReadManagedSystemObject({
  type,
  id,
  fields,
  state,
}: {
  type: string;
  id: string;
  fields: string[];
  state: State;
}): Promise<
  | { status: 'found'; object: IdObjectSkeletonInterface }
  | { status: 'not-found' }
  | { status: 'forbidden' }
> {
  try {
    const object = await _getManagedSystemObject({ type, id, fields, state });
    return { status: 'found', object };
  } catch (error) {
    if (error?.['response']?.status === 403) {
      return { status: 'forbidden' };
    }
    return { status: 'not-found' };
  }
}

/**
 * Resolves a DN or bare uuid to a structured identity, without the caller
 * needing to already know its managed object type. Replaces the older
 * resolvePerpetratorUuid, which returned an opaque formatted string, hardcoded
 * 'alpha_user'/'bravo_user' as the only realms, and couldn't distinguish "not
 * found" from "found but the calling credential lacks visibility" — a real
 * distinction: a service-account-authenticated session can read svcacct
 * objects but gets a 403, not a 404, on teammember.
 */
export async function resolveIdentity({
  idOrDn,
  realm,
  state,
}: {
  idOrDn: string;
  realm?: string;
  state: State;
}): Promise<ResolvedIdentity> {
  const parsedDn = parseIdentityDn(idOrDn);
  const uuid = parsedDn?.uuid ?? idOrDn;
  const effectiveRealm = parsedDn?.realm ?? realm;
  const isCloud =
    state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY;
  const isCloudOrForgeops =
    isCloud ||
    state.getDeploymentType() === Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY;

  // A realm-qualified DN (or an explicit realm override) means this is a
  // genuine realm-scoped managed user — resolve it directly, no need to
  // consider service-account/admin at all. Only cloud partitions managed
  // users per realm (alpha_user, bravo_user, ...) — verified live this
  // session against a real forgeops tenant, whose IDM managed object
  // families are a flat, deployment-wide 'user' with no realm prefix at
  // all, same as classic.
  if (effectiveRealm) {
    const userType = isCloud ? `${effectiveRealm}_user` : 'user';
    try {
      const user = await _getManagedObject({
        type: userType,
        id: uuid,
        fields: ['givenName', 'sn', 'userName'],
        state,
      });
      return {
        id: uuid,
        kind: 'user',
        realm: effectiveRealm,
        username: user.userName as string,
        displayName: `${user.givenName ?? ''} ${user.sn ?? ''}`.trim(),
        resolvedVia: userType,
      };
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error) {
      return {
        id: uuid,
        kind: 'unknown',
        note: `Not found as ${userType} in realm ${effectiveRealm}.`,
      };
    }
  }

  // No realm segment: AM-internal identity. Cloud/forgeops distinguishes
  // service account from tenant admin via two managed system object types;
  // classic has neither concept, so an unqualified DN there is unresolvable.
  if (!isCloudOrForgeops) {
    return {
      id: uuid,
      kind: 'unknown',
      note: 'No realm segment in the DN and this deployment type has no service-account/tenant-admin managed object types to check.',
    };
  }

  const svcacct = await tryReadManagedSystemObject({
    type: 'svcacct',
    id: uuid,
    fields: ['name', 'description'],
    state,
  });
  if (svcacct.status === 'found') {
    return {
      id: uuid,
      kind: 'service',
      username: svcacct.object.name as string,
      displayName: svcacct.object.description as string,
      resolvedVia: 'svcacct',
    };
  }

  const teammember = await tryReadManagedSystemObject({
    type: 'teammember',
    id: uuid,
    fields: ['givenName', 'sn', 'userName'],
    state,
  });
  if (teammember.status === 'found') {
    return {
      id: uuid,
      kind: 'admin',
      username: teammember.object.userName as string,
      displayName:
        `${teammember.object.givenName ?? ''} ${teammember.object.sn ?? ''}`.trim(),
      resolvedVia: 'teammember',
    };
  }

  if (teammember.status === 'forbidden') {
    return {
      id: uuid,
      kind: 'admin-unconfirmed',
      note: 'Not a service account, and the calling credential lacks permission to check teammember directly (403, not 404) — service accounts typically cannot read teammember. By elimination this is presumed to be a tenant admin, but it could not be independently confirmed with this credential.',
    };
  }

  if (svcacct.status === 'forbidden') {
    return {
      id: uuid,
      kind: 'unknown',
      note: 'Not a tenant admin (teammember lookup succeeded and found nothing), but the calling credential lacks permission to check svcacct directly (403, not 404), so service-account status could not be confirmed either.',
    };
  }

  return {
    id: uuid,
    kind: 'unknown',
    note: 'No realm segment in the DN, and not found as svcacct or teammember — an AM-internal identity of an unrecognized kind (e.g. an agent).',
  };
}

// ── Service objects as a file set ───────────────────────────────────────────────────────────────────────────────────
//
// A service object is a managed object that a search finds (a user, a role, a group). It is data and not configuration, and it is
// not the "service object" of the Access Management services (`ServiceApi`, `ServiceOps`). A pull takes the searches from the
// caller, a push takes every file of the file set.

/** The folder of the service objects in a file set, with a folder for each managed object type in it. */
const SERVICE_OBJECTS_FOLDER = 'service-objects';

/** What the name of the property that is searched may be made of: it goes into the query filter, which has no escape for it. */
const SEARCH_FIELD = /^\/?[\w.-]+(\/[\w.-]+)*$/;

/** What the name of a property that a pull asks for may be made of: it goes into the path of the request; `*` names all. */
const FIELD = /^\/?[\w.*-]+(\/[\w.*-]+)*$/;

/** A text that is one placeholder and nothing else, `${NAME}` or `${BASE64:NAME}`: a push fills it with a value that the caller supplies. */
const WHOLE_PLACEHOLDER = /^\$\{(?:BASE64:)?[A-Za-z0-9_.-]+\}$/;

/** How deep the overrides of a search may be. */
const MAX_OVERRIDES_DEPTH = 32;

/** Why a pull without a selection gives nothing. */
const NO_SELECTION =
  'no selection was given: a pull of service objects needs the searches for each managed object type';

/** Why a selection is refused: a fixed sentence, which holds nothing of what the caller gave. */
const SELECTION_REFUSED =
  'the selection is not an object that holds a list of searches for each managed object type';

/** What a pull read for one search of a selection: the search, and what the tenant answered, or why it was not made. */
type ServiceObjectRead = {
  /** The managed object type of the search; none for a selection that could not be read. */
  type?: string;
  /** The value that was searched for; none for a search that has no value that is a text. */
  searchValue?: string;
  /** The property that was searched. */
  searchField?: string;
  /** The properties that the search asks for. */
  fields?: string[];
  /** The values to merge into the object that was found. */
  overrides?: Record<string, unknown>;
  /** The page that the query answered; only for a search that was made. */
  answer?: unknown;
  /** Why the search was not made, or why it failed; there is no answer then. */
  failure?: { kind: PullFinding['kind']; message: string };
};

/** A search that is not made: why, and the type and the value that it names, when they are texts. */
function refusedSearch(
  message: string,
  type?: string,
  searchValue?: string
): ServiceObjectRead {
  return { type, searchValue, failure: { kind: 'refused', message } };
}

/** Whether a value is an object that is not a list. */
function isObjectOfMembers(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The text that an object holds itself as a plain member, or undefined. */
function ownTextMember(holder: object, name: string): string | undefined {
  const held = ownPlainMember(holder, name);
  return held && typeof held.value === 'string' ? held.value : undefined;
}

/**
 * The entries of a list that holds a plain value in every place of its own, or undefined: a hole, a getter and what is not a
 * list give none. Only the places are read, never the prototype chain, and the first place without a value ends the reading.
 */
function entriesOfWholeList(value: unknown): unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const entries: unknown[] = [];
  for (let index = 0; index < value.length; index++) {
    const held = ownPlainMember(value, String(index));
    if (!held) return undefined;
    entries.push(held.value);
  }
  return entries;
}

/**
 * A copy of plain data (texts, numbers, booleans, `null`, lists without holes and plain objects) by its own members. A member
 * that is `undefined` is left out, as JSON leaves it out.
 * @param {unknown} value the value
 * @param {number} depth how deep the value is
 * @returns {unknown} the copy
 * @throws {Error} if the value is not such data, or is too deep
 */
function copyOfPlainData(value: unknown, depth = 0): unknown {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  ) {
    return value;
  }
  if (typeof value !== 'object' || depth > MAX_OVERRIDES_DEPTH) {
    throw new Error('not plain data');
  }
  if (Array.isArray(value)) {
    const entries = entriesOfWholeList(value);
    if (entries === undefined) throw new Error('not plain data');
    return entries.map((entry) => copyOfPlainData(entry, depth + 1));
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Error('not plain data');
  }
  return Object.fromEntries(
    Object.keys(value).flatMap((key) => {
      const held = ownPlainMember(value, key);
      if (!held) throw new Error('not plain data');
      return held.value === undefined
        ? []
        : [[key, copyOfPlainData(held.value, depth + 1)]];
    })
  );
}

/** Whether a value can name a folder or a file without being changed or refused. */
function fileNameOrNone(value: string): string | undefined {
  try {
    return nameInFolder(value);
  } catch {
    return undefined;
  }
}

/**
 * Why nothing is read for a managed object type, or undefined when it can be read: the type is one name without a `;` (a server
 * may read `a;b` as `a`, which would give one type a second folder), is not a managed system object type, and names the folder
 * of its files as it is, because a push takes the type from the name of that folder.
 */
function refusalOfType(type: string): string | undefined {
  if (!isPlainId(type)) return 'its managed object type is not one name';
  if (MANAGED_SYSTEM_OBJECT_TYPES.includes(type)) {
    return 'its managed object type is a managed system object type, which this does not read';
  }
  return fileNameOrNone(type) === type
    ? undefined
    : 'its managed object type cannot name the folder of its files';
}

/** Check one search of a type: the search that can be made, or why it cannot. */
function checkSearch(
  type: string,
  place: number,
  search: unknown
): ServiceObjectRead {
  if (!isObjectOfMembers(search)) {
    return refusedSearch(`search ${place} of its type is not an object`, type);
  }
  const searchValue = ownTextMember(search, 'searchValue');
  const refused = (message: string): ServiceObjectRead =>
    refusedSearch(message, type, searchValue);
  if (searchValue === undefined) {
    return refused(
      `search ${place} of its type has no searchValue that is a text`
    );
  }
  const typeRefusal = refusalOfType(type);
  if (typeRefusal !== undefined) return refused(typeRefusal);
  if (searchValue === '' || !searchValue.isWellFormed()) {
    return refused('its searchValue is empty or is not text');
  }
  if (fileNameOrNone(searchValue) === undefined) {
    return refused('its searchValue leaves no file name');
  }
  const searchField = ownTextMember(search, 'searchField');
  if (searchField === undefined || !SEARCH_FIELD.test(searchField)) {
    return refused('its searchField is not the name of a property');
  }
  let fields: string[] = ['*'];
  const heldFields = ownPlainMember(search, 'fields');
  if (heldFields === null || heldFields?.value !== undefined) {
    const entries = entriesOfWholeList(heldFields?.value);
    if (
      entries === undefined ||
      !entries.every((entry) => typeof entry === 'string' && FIELD.test(entry))
    ) {
      return refused('its fields are not a list of names of properties');
    }
    fields = entries as string[];
  }
  let overrides: Record<string, unknown> | undefined;
  const heldOverrides = ownPlainMember(search, 'overrides');
  if (heldOverrides === null || (heldOverrides?.value ?? null) !== null) {
    try {
      const copy = copyOfPlainData(heldOverrides?.value);
      if (!isObjectOfMembers(copy)) throw new Error('not an object');
      overrides = copy;
    } catch {
      return refused('its overrides are not an object of plain data');
    }
  }
  return { type, searchValue, searchField, fields, overrides };
}

/**
 * Read a selection once, copying what it holds: for every search of every type, the search that can be made or why it cannot,
 * in the order of the selection. Only what the selection holds as plain values of its own is read, and whatever it does when it
 * is read (a getter or a trap that throws, a revoked `Proxy`) is a refusal.
 * @param {unknown} select the selection that the caller gave
 * @returns {ServiceObjectRead[]} the searches
 */
function checkServiceObjectsSelection(select: unknown): ServiceObjectRead[] {
  try {
    if (select === undefined) return [refusedSearch(NO_SELECTION)];
    if (!isObjectOfMembers(select)) return [refusedSearch(SELECTION_REFUSED)];
    return Object.keys(select).flatMap((type) => {
      const searches = entriesOfWholeList(ownPlainMember(select, type)?.value);
      return searches === undefined
        ? [refusedSearch('the searches of its type are not a list', type)]
        : searches.map((search, index) => checkSearch(type, index + 1, search));
    });
  } catch {
    return [refusedSearch(SELECTION_REFUSED)];
  }
}

/** Ask the tenant for the objects of one search: one page, which holds all there is to a search of one object. */
async function answerOfSearch(
  search: ServiceObjectRead,
  state: State
): Promise<ServiceObjectRead> {
  try {
    const answer = await _queryManagedObjects({
      type: search.type,
      filter: `${search.searchField} eq "${escapeFilterValue(search.searchValue, '"')}"`,
      fields: search.fields,
      pageSize: DEFAULT_PAGE_SIZE,
      state,
    });
    return { ...search, answer };
  } catch (error) {
    return {
      ...search,
      failure: {
        kind: 'unreadable',
        message: `the search failed${statusWords(error)}`,
      },
    };
  }
}

/** The one object that a search found, or why there is none to write. */
function objectOfAnswer(
  answer: unknown
): { object: Record<string, unknown> } | { message: string } {
  const page = isObjectOfMembers(answer) ? answer : {};
  const result = ownMemberOf(page, 'result');
  if (!Array.isArray(result)) {
    return { message: 'the answer of the search holds no list of entries' };
  }
  const pagedResultsCookie = ownMemberOf(page, 'pagedResultsCookie');
  if (result.length === 1 && !pagedResultsCookie) {
    const object = ownPlainMember(result, '0')?.value;
    return isObjectOfMembers(object) && ownTextMember(object, '_id')
      ? { object }
      : {
          message:
            'the entry that was found is not an object that holds an id that is a text',
        };
  }
  return {
    message: `${result.length}${pagedResultsCookie ? ' or more' : ''} entries found, expected 1`,
  };
}

/**
 * The place of the first secret that the data of a file holds in the clear, as the reason that no file is written, or undefined
 * when it holds none. A property whose name holds a secret (see `isSecretMemberName`) has to be `null`, empty or one
 * placeholder, and nothing below it is looked at; an object that holds `$crypto` is an encrypted value of the tenant, wherever
 * it stands. The walk keeps a list of what is left to look at and does not call itself, so no depth makes it fail.
 * @param {unknown} data the data of the file, as it is written
 * @returns {string | undefined} the reason, which names the place and never a value
 */
function clearSecretOf(data: unknown): string | undefined {
  const left: { value: unknown; path: (string | number)[] }[] = [
    { value: data, path: [] },
  ];
  for (let step = left.pop(); step; step = left.pop()) {
    const { value, path } = step;
    if (typeof value !== 'object' || value === null) continue;
    if (Object.hasOwn(value, '$crypto')) {
      return `it holds an encrypted value at ${describePlace([...path, '$crypto'])}, which is never written to a file`;
    }
    const members: [string | number, unknown][] = Array.isArray(value)
      ? value.map((member, index) => [index, member])
      : Object.entries(value);
    for (const [name, member] of members) {
      if (typeof name === 'string' && isSecretMemberName(name)) {
        if (
          member !== null &&
          member !== '' &&
          !(typeof member === 'string' && WHOLE_PLACEHOLDER.test(member))
        ) {
          return `it holds a secret at ${describePlace([...path, name])}: a property with that name can hold only a placeholder \${NAME}, so that no secret is written to a file`;
        }
      } else {
        left.push({ value: member, path: [...path, name] });
      }
    }
  }
  return undefined;
}

/**
 * Why no file is written for the data of an object, or undefined when it can be written: its `_id` is one that a push takes (the
 * rule of the lists of objects, so that a pull never writes a file that a push would refuse), and it holds no secret in the
 * clear.
 * @param {Record<string, unknown>} data the data of the file, as it is written
 * @returns {{ kind: PullFinding['kind']; message: string } | undefined} the finding, without its id
 */
function refusalOfData(
  data: Record<string, unknown>
): { kind: PullFinding['kind']; message: string } | undefined {
  const id = ownMemberOf(data, '_id');
  if (typeof id !== 'string') {
    return { kind: 'refused', message: 'its id is not a text' };
  }
  const notAnId = refusalOfListId(id, '');
  if (notAnId !== undefined) {
    return { kind: notAnId.kind, message: notAnId.message };
  }
  const secret = clearSecretOf(data);
  return secret === undefined
    ? undefined
    : { kind: 'refused', message: secret };
}

/**
 * Split what a pull read for the searches of a selection into a file set, and say what could not be written. Pure: it reads no
 * tenant and no file, prints nothing, and what it is given is not changed. The files and the findings are what the pull
 * `pullServiceObjectsConfig` says; two searches whose files are one file, or whose types have folders that a file system takes
 * for one, or that found one object of a type, are a `collision` for the later one, which writes no file.
 * @param {ServiceObjectRead[]} options.reads one entry for each search, in the order of the selection
 * @returns {PullResult} the file set, which owns no folder, and the findings in the order of the searches
 */
export function splitServiceObjectsConfig({
  reads,
}: {
  reads: ServiceObjectRead[];
}): PullResult {
  const files: VirtualFile[] = [];
  const findings: PullFinding[] = [];
  // what a file system takes for one name, with the folder or the search that has it
  const folders = new Map<string, { folder: string; id: string }>();
  const claimed = new Map<string, string>();
  // the objects that have a file, by their type and their `_id`, with the search that found them
  const objects = new Map<string, string>();
  for (const read of reads) {
    const { type, searchValue } = read;
    const id =
      type === undefined
        ? undefined
        : searchValue === undefined
          ? type
          : `${type}/${searchValue}`;
    const find = (
      kind: PullFinding['kind'],
      message: string,
      firstId?: string
    ): void => {
      findings.push({
        kind,
        ...(id === undefined ? {} : { id }),
        ...(firstId === undefined ? {} : { firstId }),
        message,
      });
    };
    if (read.failure !== undefined) {
      find(read.failure.kind, read.failure.message);
      continue;
    }
    const found = objectOfAnswer(read.answer);
    if ('message' in found) {
      find('unreadable', found.message);
      continue;
    }
    const typeFolder = fileNameOrNone(type);
    const name = fileNameOrNone(searchValue);
    if (typeFolder === undefined || name === undefined) {
      find('refused', 'its searchValue or its type leaves no file name');
      continue;
    }
    const folder = `${SERVICE_OBJECTS_FOLDER}/${typeFolder}`;
    const path = `${folder}/${name}.json`;
    const file = fileOfObject({
      path,
      object: found.object,
      overrides: read.overrides,
      keepRev: true,
      keepModifiedProperties: false,
    });
    // what the file holds is what is looked at: the object with its overrides merged in, as it is written
    const data = JSON.parse(file.content) as Record<string, unknown>;
    const refusal = refusalOfData(data);
    if (refusal !== undefined) {
      find(refusal.kind, refusal.message);
      continue;
    }
    const sameFolder = folders.get(sameOnAnyFileSystem(folder));
    const firstId =
      sameFolder !== undefined && sameFolder.folder !== folder
        ? sameFolder.id
        : claimed.get(sameOnAnyFileSystem(path));
    if (firstId !== undefined) {
      find('collision', 'another search has the same file', firstId);
      continue;
    }
    const object = JSON.stringify([type, ownMemberOf(data, '_id')]);
    const holder = objects.get(object);
    if (holder !== undefined) {
      find('collision', 'another search found the same object', holder);
      continue;
    }
    folders.set(sameOnAnyFileSystem(folder), { folder, id });
    claimed.set(sameOnAnyFileSystem(path), id);
    objects.set(object, id);
    files.push(file);
  }
  return { fileSet: buildFileSet({ files, ownedFolders: [] }), findings };
}

/** One entry of the folder of the service objects: the folder of a managed object type, or a result for what cannot be used. */
type ServiceObjectFolder = { type?: string; unusable?: ListRead };

/**
 * What the folder of the service objects holds: the folders of the managed object types, and the entries that cannot be used,
 * in ordinal order of their names. A `.json` file that lies in no folder of a type cannot be used; other entries that are not
 * folders are left alone.
 * @param {FileSetReader} reader the reader of the file set
 * @returns {Promise<ServiceObjectFolder[] | undefined>} the entries, or undefined when the folder does not exist
 * @throws {FrodoError} if the reader cannot list the folder
 */
async function serviceObjectFolders(
  reader: FileSetReader
): Promise<ServiceObjectFolder[] | undefined> {
  let entries: Awaited<ReturnType<FileSetReader['listDirectory']>>;
  try {
    entries = await reader.listDirectory(SERVICE_OBJECTS_FOLDER);
  } catch (error) {
    // the error of a reader on a remote store holds its request, with its headers (a bearer token) and its body
    throw new FrodoError(
      `Error listing the folder ${SERVICE_OBJECTS_FOLDER}`,
      withoutRequest(error)
    );
  }
  if (entries === undefined) return undefined;
  return [...entries]
    .sort((a, b) => compareOrdinal(a.name, b.name))
    .flatMap(({ name, isDirectory }): ServiceObjectFolder[] => {
      const path = `${SERVICE_OBJECTS_FOLDER}/${name}`;
      const unusable = (message: string) => [
        { unusable: { id: path, path, error: new FrodoError(message) } },
      ];
      if (!isDirectory) {
        return name.endsWith('.json')
          ? unusable(
              `The file "${shownInMessage(name)}" lies in the folder ${SERVICE_OBJECTS_FOLDER} and in no folder of a managed object type.`
            )
          : [];
      }
      // a name that is not one name would lead the reader out of the folder, and a `;` would give one type a second folder
      try {
        if (!isPlainId(name)) throw new Error('not one name');
        assertFileSetPath(path);
      } catch {
        return unusable(
          `The reader listed a folder whose name is not the name of a managed object type: "${shownInMessage(name)}".`
        );
      }
      return [{ type: name }];
    });
}

/** The one result of a push or a merge of a file set that has no folder of service objects. */
function missingServiceObjectsFolder(): ListRead {
  return {
    id: SERVICE_OBJECTS_FOLDER,
    path: SERVICE_OBJECTS_FOLDER,
    error: new FrodoError(
      `The folder ${SERVICE_OBJECTS_FOLDER} does not exist: there are no service objects to push.`
    ),
  };
}

/** What the list functions of the engine are told about the folder of one managed object type. */
function serviceObjectsSpec(type: string): ListSpec {
  return {
    folder: `${SERVICE_OBJECTS_FOLDER}/${type}`,
    idPrefix: '',
    type: serviceObjectsConfigType,
  };
}

/**
 * The error of a file that holds no `_id` of its own, or undefined: a file is refused when its `_id` is one that only
 * `Object.prototype` holds. `where` names the file or its folder.
 */
function missingOwnId(
  object: Record<string, unknown>,
  where: string
): FrodoError | undefined {
  return Object.hasOwn(object, '_id')
    ? undefined
    : new FrodoError(`${where} holds no _id of its own.`);
}

/**
 * Merge a file set back into the service objects. Pure but for what the reader reads: the `.json` files of each folder
 * `service-objects/<managed object type>` are read, the folders in ordinal order and the files of one in the order of their paths,
 * and nothing else is listed or read. The id of an object is the `_id` that its file holds, never the name of the file. A file
 * that cannot be used is a result of its own with its path for an id and the error, as for every list of objects; so are a `.json`
 * file that lies in no folder of a type and a file set that has no folder `service-objects`.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<(ListRead & { type?: string })[]>} one result for each file, with the type of its folder
 * @throws {FrodoError} if the reader cannot list a folder
 */
export async function mergeServiceObjectsConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<(ListRead & { type?: string })[]> {
  const folders = await serviceObjectFolders(reader);
  if (folders === undefined) return [missingServiceObjectsFolder()];
  const reads: (ListRead & { type?: string })[] = [];
  for (const { type, unusable } of folders) {
    if (unusable !== undefined) {
      reads.push(unusable);
      continue;
    }
    for (const read of await mergeList({
      ...serviceObjectsSpec(type),
      reader,
      state,
    })) {
      const error =
        read.object && missingOwnId(read.object, `The file ${read.path}`);
      reads.push(
        error
          ? { id: read.path, path: read.path, error, type }
          : { ...read, type }
      );
    }
  }
  return reads;
}

/**
 * What a push sends for a file: the object without `_rev`, and without the `_refProperties` of the object itself (the ones of the
 * objects that it refers to stay).
 */
function bodyOfServiceObject(
  object: Record<string, unknown>
): IdObjectSkeletonInterface {
  return withoutMembers(object, [
    '_rev',
    '_refProperties',
  ]) as IdObjectSkeletonInterface;
}

/**
 * Pull service objects: make each search of the selection with one query (`queryManagedObjects`), in the order of the selection,
 * and split what was found. See the facade method `pullServiceObjectsConfig` for the files and the findings.
 * @param {ServiceObjectsSelection} options.select Optional. The searches for each managed object type. It counts only when the options hold it themselves; without it nothing is asked and one finding says so
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullServiceObjectsConfig({
  state,
  ...options
}: {
  select?: ServiceObjectsSelection;
  state: State;
}): Promise<PullResult> {
  const reads: ServiceObjectRead[] = [];
  for (const search of checkServiceObjectsSelection(selectionOf(options))) {
    reads.push(search.failure ? search : await answerOfSearch(search, state));
  }
  return splitServiceObjectsConfig({ reads });
}

/**
 * The outcome of a file of a folder of a type, as the push of the service objects gives it: an object that was written, or that
 * failed, is `<managed object type>/<_id>`, and its error names that id. A file that could not be used has its path for an id,
 * which holds a slash, as no `_id` does.
 */
function outcomeOfType(type: string, outcome: PushOutcome): PushOutcome {
  if (outcome.id.startsWith(`${SERVICE_OBJECTS_FOLDER}/`)) return outcome;
  const id = `${type}/${outcome.id}`;
  return outcome.error === undefined
    ? { ...outcome, id }
    : {
        id,
        error: new FrodoError(
          `Error processing ${id}`,
          outcome.error.originalErrors
        ),
      };
}

/**
 * Push service objects: merge the files of each folder `service-objects/<managed object type>` and write each object with
 * `putManagedObject`, without `_rev` and the `_refProperties` of the object itself. See the facade method
 * `pushServiceObjectsConfig` for what a push does.
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file: `<managed object type>/<_id>`, or the path of the file
 * @throws {FrodoError} if the reader cannot list the folder `service-objects`
 */
export async function pushServiceObjectsConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<PushOutcome[]> {
  const folders = await serviceObjectFolders(reader);
  if (folders === undefined) {
    const { id, error } = missingServiceObjectsFolder();
    return [{ id, error: error as FrodoError }];
  }
  const outcomes: PushOutcome[] = [];
  for (const { type, unusable } of folders) {
    if (unusable !== undefined) {
      outcomes.push({ id: unusable.id, error: unusable.error as FrodoError });
      continue;
    }
    const spec = serviceObjectsSpec(type);
    try {
      const written = await mergeAndWriteList({
        ...spec,
        reader,
        state,
        write: async (object, id) => {
          const missing = missingOwnId(
            object,
            `A file of the folder ${spec.folder}`
          );
          if (missing) throw missing;
          try {
            return await _putManagedObject({
              type,
              id,
              moData: bodyOfServiceObject(object),
              state,
            });
          } catch (error) {
            // the request that failed holds its headers, which hold the bearer token, and its body, which holds the object
            throw withoutRequest(error);
          }
        },
      });
      outcomes.push(...written.map((outcome) => outcomeOfType(type, outcome)));
    } catch (error) {
      // the folder of this type cannot be listed: the other types are still pushed
      outcomes.push({ id: spec.folder, error: error as FrodoError });
    }
  }
  return outcomes;
}

/**
 * The descriptor of the service objects for the registry of the configuration types: managed objects that a search finds, which
 * are data and not configuration. A pull needs the searches from the caller, so a descriptor says so.
 */
export const serviceObjectsConfigType: ConfigTypeDescriptor = {
  key: 'service-objects',
  scope: 'global',
  isStatic: false,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 260,
  importOrder: 1260,
  volume: 'bounded',
  needsInput: true,
  pull: pullServiceObjectsConfig,
  push: pushServiceObjectsConfig,
};
