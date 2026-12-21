import {
  IdObjectSkeletonInterface,
  PagedResult,
  PatchOperationInterface,
} from '../api/ApiTypes';
import {
  countManagedSystemObjects as _countManagedSystemObjects,
  createManagedSystemObject as _createManagedSystemObject,
  deleteManagedSystemObject as _deleteManagedSystemObject,
  getManagedSystemObject as _getManagedSystemObject,
  patchManagedSystemObject as _patchManagedSystemObject,
  putManagedSystemObject as _putManagedSystemObject,
  queryAllManagedSystemObjectsByType as _queryAllManagedSystemObjectsByType,
  queryManagedSystemObjects as _queryManagedSystemObjects,
  queryRelatedManagedSystemObjects as _queryRelatedManagedSystemObjects,
  DEFAULT_PAGE_SIZE,
} from '../api/ManagedSystemObjectApi';
import { State } from '../shared/State';
import { FrodoError } from './FrodoError';
import { deleteEveryId, readEveryId } from './internal/PagedResults';
import {
  addRelationshipImpl,
  readRelationshipImpl,
  removeRelationshipImpl,
  replaceRelationshipImpl,
} from './internal/RelationshipHelpers';
import { type RelationshipTarget } from './ManagedObjectOps';

export type ManagedSystemObject = {
  /**
   * Create managed system object
   * @param {string} type managed system object type, e.g. teammember or alpha_user
   * @param {IdObjectSkeletonInterface} moData managed system object data
   * @param {string} id managed system object _id
   */
  createManagedSystemObject(
    type: string,
    moData: IdObjectSkeletonInterface,
    id?: string
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Read managed system object
   * @param {string} type managed system object type, e.g. alpha_user or user
   * @param {string} id managed system object id
   * @param {string[]} fields Optional array of fields to include; all fields when it is left out
   * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an IdObjectSkeletonInterface
   */
  readManagedSystemObject(
    type: string,
    id: string,
    fields?: string[]
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Read all managed system object of the specified type
   * @param {string} type managed system object type, e.g. alpha_user or user
   * @param {string[]} fields array of fields to return
   * @returns {Promise<IdObjectSkeletonInterface[]>} a promise that resolves to an array of IdObjectSkeletonInterfaces
   */
  readManagedSystemObjects(
    type: string,
    fields: string[]
  ): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Count managed system objects of the specified type.
   * @param {string} type managed system object type, e.g. teammember or svcacct
   * @param {string} filter CREST search filter
   * @returns {Promise<number>} a promise that resolves to the object count
   */
  countManagedSystemObjects(type: string, filter?: string): Promise<number>;
  /**
   * Update managed system object
   * @param {string} type managed system object type, e.g. alpha_user or user
   * @param {string} id managed system object id
   * @param {IdObjectSkeletonInterface} moData managed system object data
   * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an IdObjectSkeletonInterface
   */
  updateManagedSystemObject(
    type: string,
    id: string,
    moData: IdObjectSkeletonInterface
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Partially update managed system object through a collection of patch operations.
   * @param {string} type managed system object type, e.g. alpha_user or user
   * @param {string} id managed system object id
   * @param {PatchOperationInterface[]} operations collection of patch operations to perform on the object
   * @param {string} rev managed system object revision
   * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an IdObjectSkeletonInterface
   */
  updateManagedSystemObjectProperties(
    type: string,
    id: string,
    operations: PatchOperationInterface[],
    rev?: string
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Partially update multiple managed system object through a collection of patch operations.
   * @param {string} type managed system object type, e.g. alpha_user or user
   * @param {string} filter CREST search filter
   * @param {PatchOperationInterface[]} operations collection of patch operations to perform on the object
   * @param {string} rev managed system object revision
   * @param {number} pageSize page size
   * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an IdObjectSkeletonInterface
   */
  updateManagedSystemObjectsProperties(
    type: string,
    filter: string,
    operations: PatchOperationInterface[],
    rev?: string,
    pageSize?: number
  ): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Delete managed system object
   * @param {string} type managed system object type, e.g. alpha_user or user
   * @param {string} id managed system object id
   * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an IdObjectSkeletonInterface
   * @throws {FrodoError} If the type is not a managed system object type, or if the id leaves the route of the request. The request is refused, and nothing is sent.
   */
  deleteManagedSystemObject(
    type: string,
    id: string
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Delete managed system objects by filter. The ids of every matching object are read first (the ids only, one page after the other until the list ends, at most 1,000 pages of 1,000 ids: one million ids), and only then are the objects deleted, one request each, so that a delete never changes the list between two pages, whatever the paged results cookie of the tenant is. The filter is evaluated on that read. An object that cannot be deleted does not stop the others: every object is tried.
   * @param {string} type managed system object type, e.g. alpha_user or user
   * @param {string} filter filter
   * @returns {Promise<number>} a promise that resolves the number of deleted objects
   * @throws {FrodoError} If the type is not a managed system object type, or if the ids cannot all be read (a request that fails, an answer that is not a page of objects with an id each, a last page that says that more results remain, a paged results cookie that does not move on, or a list of more than 1,000 pages of 1,000 ids, which is one million ids; a tenant that caps the page size below 1,000 reaches the bound with fewer objects). The query that reads the objects is refused or failed, nothing is deleted, and the error says that 0 objects were deleted. If an object cannot be deleted, the others are deleted all the same, the first 100 failures are listed, one last error counts the failures that are not listed, and the error says how many objects were deleted. An object that is already gone when its turn comes (deleted by someone else, or as a side effect of an earlier delete) counts as one that failed. An id that the tenant lists and that the request path guard refuses (for example one with a `..` segment, a backslash, a `#` or a control character) is not deleted and counts as one that failed, as a delete that fails does.
   */
  deleteManagedSystemObjects(type: string, filter: string): Promise<number>;
  /**
   * Query managed system objects
   * @param {string} type managed system object type, e.g. alpha_user or user
   * @param {string} filter CREST search filter
   * @param {string[]} fields array of fields to return
   * @param {number} pageSize page size: the number of objects that one request reads. Every page is read, so the result is not limited to it.
   * @return {Promise<IdObjectSkeletonInterface[]>} a promise resolving to an array of managed system objects
   */
  queryManagedSystemObjects(
    type: string,
    filter?: string,
    fields?: string[],
    pageSize?: number
  ): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Query related managed system objects
   * @param {string} type managed system object type, e.g. svcacct or teammember
   * @param {string} id managed system object id
   * @param {string} relationship name of the relationship to query
   * @param {string[]} fields array of fields to return
   * @param {number} pageSize page size
   * @return {Promise<IdObjectSkeletonInterface[]>} a promise resolving to an array of managed system objects
   */
  queryRelatedManagedSystemObjects(
    type: string,
    id: string,
    relationship: string,
    fields?: string[],
    pageSize?: number
  ): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Read the current value of a relationship field directly off a managed
   * system object (the forward direction). For the reverse direction use
   * queryRelatedManagedSystemObjects.
   * @param {string} type managed system object type, e.g. svcacct or teammember
   * @param {string} id managed system object id
   * @param {string} field relationship field name
   * @returns {Promise<unknown>} the field's current value: a single ref object, an array of them, or null/undefined if unset
   */
  readRelationship(type: string, id: string, field: string): Promise<unknown>;
  /**
   * Add one target to a many-valued relationship field without disturbing
   * any existing members.
   * @param {string} type managed system object type, e.g. svcacct or teammember
   * @param {string} id managed system object id
   * @param {string} field relationship field name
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
   * @param {string} type managed system object type, e.g. svcacct or teammember
   * @param {string} id managed system object id
   * @param {string} field relationship field name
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
   * null to clear it) for a single-valued field, or an array of targets for
   * a many-valued field. Replaces the whole field — use
   * addRelationship/removeRelationship to change one member of a
   * many-valued field without disturbing the rest.
   * @param {string} type managed system object type, e.g. svcacct or teammember
   * @param {string} id managed system object id
   * @param {string} field relationship field name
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
};

export default (state: State): ManagedSystemObject => {
  return {
    async createManagedSystemObject(
      type: string,
      moData: IdObjectSkeletonInterface,
      id: string = undefined
    ): Promise<IdObjectSkeletonInterface> {
      return createManagedSystemObject({ type, id, moData, state });
    },
    async readManagedSystemObject(
      type: string,
      id: string,
      fields?: string[]
    ): Promise<IdObjectSkeletonInterface> {
      return readManagedSystemObject({ type, id, fields, state });
    },
    async readManagedSystemObjects(
      type: string,
      fields: string[]
    ): Promise<IdObjectSkeletonInterface[]> {
      return readManagedSystemObjects({ type, fields, state });
    },
    async countManagedSystemObjects(
      type: string,
      filter: string = 'true'
    ): Promise<number> {
      return countManagedSystemObjects({ type, filter, state });
    },
    async updateManagedSystemObject(
      type: string,
      id: string,
      moData: IdObjectSkeletonInterface
    ): Promise<IdObjectSkeletonInterface> {
      return updateManagedSystemObject({ type, id, moData, state });
    },
    async updateManagedSystemObjectProperties(
      type: string,
      id: string,
      operations: PatchOperationInterface[],
      rev?: string
    ): Promise<IdObjectSkeletonInterface> {
      return updateManagedSystemObjectProperties({
        type,
        id,
        operations,
        rev,
        state,
      });
    },
    async updateManagedSystemObjectsProperties(
      type: string,
      filter: string,
      operations: PatchOperationInterface[],
      rev?: string,
      pageSize: number = DEFAULT_PAGE_SIZE
    ): Promise<IdObjectSkeletonInterface[]> {
      return updateManagedSystemObjectsProperties({
        type,
        filter,
        operations,
        rev,
        pageSize,
        state,
      });
    },
    async deleteManagedSystemObject(
      type: string,
      id: string
    ): Promise<IdObjectSkeletonInterface> {
      return deleteManagedSystemObject({ type, id, state });
    },
    async deleteManagedSystemObjects(
      type: string,
      filter: string
    ): Promise<number> {
      return deleteManagedSystemObjects({ type, filter, state });
    },
    async queryManagedSystemObjects(
      type: string,
      filter: string = undefined,
      fields: string[] = [],
      pageSize: number = DEFAULT_PAGE_SIZE
    ): Promise<IdObjectSkeletonInterface[]> {
      return queryManagedSystemObjects({
        type,
        filter,
        fields,
        pageSize,
        state,
      });
    },
    async queryRelatedManagedSystemObjects(
      type: string,
      id: string,
      relationship: string,
      fields: string[] = [],
      pageSize: number = DEFAULT_PAGE_SIZE
    ): Promise<IdObjectSkeletonInterface[]> {
      return queryRelatedManagedSystemObjects({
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
  };
};

export async function createManagedSystemObject({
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
      return await _putManagedSystemObject({
        type,
        id,
        moData,
        failIfExists: true,
        state,
      });
    return await _createManagedSystemObject({ type, moData, state });
  } catch (error) {
    throw new FrodoError(
      `Error creating managed ${type} object${id ? ' (' + id + ')' : ''}`,
      error
    );
  }
}

export async function readManagedSystemObject({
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
    return await _getManagedSystemObject({ type, id, fields, state });
  } catch (error) {
    throw new FrodoError(`Error reading managed ${type} object`, error);
  }
}

export async function readManagedSystemObjects({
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
      result = await _queryAllManagedSystemObjectsByType({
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

export async function countManagedSystemObjects({
  type,
  filter = 'true',
  state,
}: {
  type: string;
  filter?: string;
  state: State;
}): Promise<number> {
  try {
    return await _countManagedSystemObjects({ type, filter, state });
  } catch (error) {
    throw new FrodoError(
      `Error counting managed ${type} objects matching filter "${filter}"`,
      error
    );
  }
}

export async function updateManagedSystemObject({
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
    return await _putManagedSystemObject({ type, id, moData, state });
  } catch (error) {
    throw new FrodoError(
      `Error updating managed ${type} object (${id})`,
      error
    );
  }
}

export async function updateManagedSystemObjectProperties({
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
    return await _patchManagedSystemObject({
      type,
      id,
      operations,
      rev,
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error updating managed ${type} object properties (${id})`,
      error
    );
  }
}

export async function updateManagedSystemObjectsProperties({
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
      page = await _queryManagedSystemObjects({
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
            await _patchManagedSystemObject({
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

export async function deleteManagedSystemObject({
  type,
  id,
  state,
}: {
  type: string;
  id: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  try {
    return await _deleteManagedSystemObject({ type, id, state });
  } catch (error) {
    throw new FrodoError(
      `Error deleting managed ${type} object (${id})`,
      error
    );
  }
}

export async function deleteManagedSystemObjects({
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
        _queryManagedSystemObjects({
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
    deleteOne: (id) => deleteManagedSystemObject({ type, id, state }),
  });
  if (failed > 0) {
    throw new FrodoError(message(deleted), causes);
  }
  return deleted;
}

export async function queryManagedSystemObjects({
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
      page = await _queryManagedSystemObjects({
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
 * Query related managed system object
 * @param {object} params structured and named parameters
 * @param {string} params.type managed system object type, e.g. svcacct or teammember
 * @param {string} params.id managed system object id
 * @param {string} params.relationship relationship name
 * @param {string[]} params.fields array of fields to include
 * @param {string} params.pageCookie paged results cookie
 * @param {State} params.state library state
 * @returns {Promise<IdObjectSkeletonInterface[]>} a promise that resolves to an array of managed system objects
 */
export async function queryRelatedManagedSystemObjects({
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
      page = await _queryRelatedManagedSystemObjects({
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
 * system object — the forward direction. For the reverse direction use
 * queryRelatedManagedSystemObjects instead.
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
    readObject: readManagedSystemObject,
  });
}

/**
 * Adds one target to a many-valued relationship field without disturbing
 * any existing members.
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
    updateProperties: updateManagedSystemObjectProperties,
  });
}

/**
 * Removes one target from a many-valued relationship field without
 * disturbing any other members.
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
    readObject: readManagedSystemObject,
    updateProperties: updateManagedSystemObjectProperties,
  });
}

/**
 * Replaces the entire value of a relationship field: a single target (or
 * null to clear it) for a single-valued field, or an array of targets for a
 * many-valued field. Use addRelationship/removeRelationship instead when
 * you only want to change one member of a many-valued field.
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
    updateProperties: updateManagedSystemObjectProperties,
  });
}
