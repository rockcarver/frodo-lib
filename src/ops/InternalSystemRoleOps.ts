import {
  type IdObjectSkeletonInterface,
  type PagedResult,
} from '../api/ApiTypes';
import {
  deleteInternalSystemRole as _deleteInternalSystemRole,
  getInternalSystemRole as _getInternalSystemRole,
  queryAllInternalSystemRoles as _queryAllInternalSystemRoles,
} from '../api/InternalSystemRoleApi';
import { State } from '../shared/State';
import { debugMessage } from '../utils/Console';
import { FrodoError } from './FrodoError';
import { assertCookieMovedOn } from './internal/PagedResults';
import { assertRequestSegment } from './internal/RequestPathIds';
import { type InternalRoleSkeleton } from './InternalRoleOps';

const defaultFields = [
  'condition',
  'description',
  'name',
  'privileges',
  'temporalConstraints',
];

/**
 * The internal system roles: `openidm-admin`, `openidm-authorized`, `openidm-cert`, `openidm-prometheus`, `openidm-reg`,
 * `openidm-tasks-manager` and `platform-provisioning`. A role is an internal system role by its id (case does not matter), never
 * by what it grants. The regular internal role functions (`frodo.role`) never read, list, export, write or delete these roles and
 * refuse their ids; the functions of this module do, and only this module.
 */
export type InternalSystemRole = {
  /**
   * Read internal system role
   * @param {string} roleId internal system role id: one of the seven ids, `openidm-admin`, `openidm-authorized`, `openidm-cert`, `openidm-prometheus`, `openidm-reg`, `openidm-tasks-manager` and `platform-provisioning` (case does not matter)
   * @returns {Promise<InternalRoleSkeleton>} a promise that resolves to an internal role object
   * @throws {FrodoError} If the id is not the id of an internal system role (nothing is requested then), or the role cannot be read.
   */
  readInternalSystemRole(roleId: string): Promise<InternalRoleSkeleton>;
  /**
   * Read all internal system roles. Only the roles with one of the seven ids that the tenant holds are returned, in the order that the tenant lists them. The request is the one of `frodo.role.readInternalRoles`, which leaves these roles out.
   * @returns {Promise<InternalRoleSkeleton[]>} a promise that resolves to an array of internal role objects
   */
  readInternalSystemRoles(): Promise<InternalRoleSkeleton[]>;
  /**
   * Delete internal system role. The role is deleted when this function is asked to: nothing here asks whether the platform needs it, and no other function deletes it.
   * @param {string} roleId internal system role id: one of the seven ids, `openidm-admin`, `openidm-authorized`, `openidm-cert`, `openidm-prometheus`, `openidm-reg`, `openidm-tasks-manager` and `platform-provisioning` (case does not matter; the request is sent with the listed spelling)
   * @returns {Promise<InternalRoleSkeleton>} a promise that resolves to an internal role object
   * @throws {FrodoError} If the role id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank), or is not the id of an internal system role. Nothing is requested then.
   */
  deleteInternalSystemRole(roleId: string): Promise<InternalRoleSkeleton>;
};

export default (state: State): InternalSystemRole => {
  return {
    async readInternalSystemRole(
      roleId: string,
      fields = defaultFields
    ): Promise<InternalRoleSkeleton> {
      return readInternalSystemRole({ roleId, fields, state });
    },
    async readInternalSystemRoles(): Promise<InternalRoleSkeleton[]> {
      return readInternalSystemRoles({ state });
    },
    async deleteInternalSystemRole(
      roleId: string
    ): Promise<InternalRoleSkeleton> {
      return deleteInternalSystemRole({ roleId, state });
    },
  };
};

export async function readInternalSystemRole({
  roleId,
  fields = defaultFields,
  state,
}: {
  roleId: string;
  fields?: string[];
  state: State;
}): Promise<InternalRoleSkeleton> {
  try {
    const role = await _getInternalSystemRole({
      id: roleId,
      fields,
      state,
    });
    return role as InternalRoleSkeleton;
  } catch (error) {
    throw new FrodoError(`Error reading internal system role ${roleId}`, error);
  }
}

export async function readInternalSystemRoles({
  fields = defaultFields,
  state,
}: {
  fields?: string[];
  state: State;
}): Promise<InternalRoleSkeleton[]> {
  try {
    let roles: IdObjectSkeletonInterface[] = [];
    let page: PagedResult<IdObjectSkeletonInterface> = {
      result: [],
      resultCount: 0,
      pagedResultsCookie: null,
      totalPagedResultsPolicy: 'NONE',
      totalPagedResults: -1,
      remainingPagedResults: -1,
    };
    do {
      const sent = page.pagedResultsCookie;
      page = await _queryAllInternalSystemRoles({
        fields,
        pageCookie: sent,
        state,
      });
      assertCookieMovedOn({ sent, received: page.pagedResultsCookie });
      roles = roles.concat(page.result);
    } while (page.pagedResultsCookie);
    return roles as InternalRoleSkeleton[];
  } catch (error) {
    throw new FrodoError(`Error reading internal system roles`, error);
  }
}

export async function deleteInternalSystemRole({
  roleId,
  state,
}: {
  roleId: string;
  state: State;
}): Promise<InternalRoleSkeleton> {
  assertRequestSegment(roleId, 'internal role id');
  try {
    debugMessage({
      message: `InternalSystemRoleOps.deleteInternalSystemRole: start`,
      state,
    });
    const roleData = (await _deleteInternalSystemRole({
      id: roleId,
      state,
    })) as InternalRoleSkeleton;
    debugMessage({
      message: `InternalSystemRoleOps.deleteInternalSystemRole: end`,
      state,
    });
    return roleData;
  } catch (error) {
    throw new FrodoError(
      `Error deleting internal system role ${roleId}`,
      error
    );
  }
}
