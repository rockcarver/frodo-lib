import {
  type IdObjectSkeletonInterface,
  type PagedResult,
} from '../api/ApiTypes';
import {
  createInternalRole as _createInternalRole,
  deleteInternalRole as _deleteInternalRole,
  getInternalRole as _getInternalRole,
  putInternalRole as _putInternalRole,
  queryAllInternalRoles as _queryAllInternalRoles,
  queryInternalRoles as _queryInternalRoles,
} from '../api/InternalRoleApi';
import {
  internalSystemRoleRefusal,
  listedInternalSystemRoleId,
} from '../api/InternalSystemRoleApi';
import { State } from '../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { getMetadata } from '../utils/ExportImportUtils';
import { nameInFolder } from '../utils/FileSetPathUtils';
import { compareOrdinal, type FileSetReader } from '../utils/FileSetUtils';
import { escapeFilterValue } from '../utils/QueryFilterUtils';
import { isRequestSegment, listedIdOf } from '../utils/RequestPathUtils';
import { FrodoError } from './FrodoError';
import { keepExactMatches } from './internal/ExactMatch';
import {
  isSelectedEntry,
  mergeAndWriteList,
  mergeList,
  narrowedToSelection,
  ownMemberOf,
  ownNameOf,
  selectionOfPull,
  selectionOfPush,
  splitList,
  withoutRequest,
  type ListRead,
  type ListSpec,
} from './internal/FileSetEngine';
import { assertCookieMovedOn } from './internal/PagedResults';
import {
  type ConfigTypeDescriptor,
  type ExportMetaData,
  type ObjectSelector,
  type PullFinding,
  type PullResult,
  type PushOutcome,
  type ResultCallback,
} from './OpsTypes';

const defaultFields = [
  'condition',
  'description',
  'name',
  'privileges',
  'temporalConstraints',
];

/**
 * The internal roles, apart from the internal system roles. The internal system roles are the seven roles that the platform
 * defines itself: `openidm-admin`, `openidm-authorized`, `openidm-cert`, `openidm-prometheus`, `openidm-reg`, `openidm-tasks-manager` and `platform-provisioning`. A role is one of them by its id, never by what it grants; the case of the letters, the compatibility forms of the letters (full width letters, the long s, the Kelvin sign, the dotless i), combining marks, format characters and dashes do not matter, so an id that folds onto one of the seven is one of them. No function of
 * this module reads, lists, exports, writes, imports or deletes one: a function that is given the id of one refuses it, and every
 * list, export and delete of all roles leaves them out. An id that is not one name (it holds a slash, `;`, `?`, `#` or `%`, starts or ends
 * with a blank, and so on) is refused by every function that takes an id, so that a spelling that a request layer or a server is known to read as the role does not reach one:
 * `openidm-admin `, `openidm%2Dadmin` and `x/../openidm-admin` are refused, and so is `openidm-admin;x`, which names the role before
 * the `;` (a `;` anywhere in an id is refused). The comparison folds the id (see `canonicalInternalRoleId`: case,
 * compatibility forms, combining marks, format and control characters, dashes, Hangul fillers) because the platform's own matching
 * of ids is not verified; it does not cover a server that normalises the path before it parses it. A custom role whose id folds
 * onto one of the seven is refused by these functions and left out of their lists, and no function reads or deletes it.
 * `frodo.roleSystem` reads and deletes them, for the seven ids as they are listed
 * (in any case of the ASCII letters) and for no other spelling; no function updates one.
 */
export type InternalRole = {
  /**
   * Create an empty internal role export template
   * @returns {InternalRoleExportInterface} an empty internal role export template
   */
  createInternalRoleExportTemplate(): InternalRoleExportInterface;
  /**
   * Create internal role. A role whose `_id` is the id of an internal system role is refused (see `frodo.roleSystem`).
   * @param {InternalRoleSkeleton} roleData internal role data
   * @returns {Promise<InternalRoleSkeleton>} a promise that resolves to an internal role object
   * @throws {FrodoError} If the data holds an `_id` that is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank), or is the id of an internal system role (see `frodo.roleSystem`). Nothing is requested then.
   */
  createInternalRole(
    roleData: InternalRoleSkeleton
  ): Promise<InternalRoleSkeleton>;
  /**
   * Read internal role. The id of an internal system role is refused (see `frodo.roleSystem`).
   * @param {string} roleId internal role uuid
   * @returns {Promise<InternalRoleSkeleton>} a promise that resolves to an internal role object
   * @throws {FrodoError} If the id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank), or is the id of an internal system role (see `frodo.roleSystem`). Nothing is requested then.
   */
  readInternalRole(roleId: string): Promise<InternalRoleSkeleton>;
  /**
   * Read internal role by name. Only a role whose name is the given name is returned. A name that is the id of an internal system role is refused (see `frodo.roleSystem`).
   * @param {string} roleName internal role name
   * @returns {Promise<InternalRoleSkeleton>} a promise that resolves to an internal role object
   * @throws {FrodoError} If the name is the id of an internal system role (see `frodo.roleSystem`) (also in a folded spelling: see the type): nothing is requested then, so a custom role that has such a name and an id of its own is read by its id only. A role whose id is the id of an internal system role is never found, whatever its name.
   */
  readInternalRoleByName(roleName: string): Promise<InternalRoleSkeleton>;
  /**
   * Read all internal roles. Results are sorted aphabetically. The internal system roles (`openidm-admin`, `openidm-authorized`, `openidm-cert`, `openidm-prometheus`, `openidm-reg`, `openidm-tasks-manager` and `platform-provisioning`) are left out: `frodo.roleSystem.readInternalSystemRoles` reads them.
   * @returns {Promise<InternalRoleSkeleton[]>} a promise that resolves to an array of internal role objects
   */
  readInternalRoles(): Promise<InternalRoleSkeleton[]>;
  /**
   * Update internal role. The id of an internal system role is refused (see `frodo.roleSystem`). No function updates an internal system role.
   * @param {string} roleId internal role uuid
   * @param {InternalRoleSkeleton} roleData internal role data
   * @returns {Promise<InternalRoleSkeleton>} a promise that resolves to an internal role object
   * @throws {FrodoError} If the id, or the `_id` of the data, is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank), or is the id of an internal system role (see `frodo.roleSystem`). Nothing is requested then: no function updates one.
   */
  updateInternalRole(
    roleId: string,
    roleData: InternalRoleSkeleton
  ): Promise<InternalRoleSkeleton>;
  /**
   * Delete internal role. The id of an internal system role is refused: only `frodo.roleSystem.deleteInternalSystemRole` deletes one.
   * @param {string} roleId internal role uuid
   * @returns {Promise<InternalRoleSkeleton>} a promise that resolves to an internal role object
   * @throws {FrodoError} If the role id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank), or is the id of an internal system role (see `frodo.roleSystem`): `frodo.roleSystem.deleteInternalSystemRole` deletes those, and only it. Nothing is requested then.
   */
  deleteInternalRole(roleId: string): Promise<InternalRoleSkeleton>;
  /**
   * Delete internal role by name. Only a role whose name is the given name is deleted. A name that is the id of an internal system role is refused: only `frodo.roleSystem.deleteInternalSystemRole` deletes one.
   * @param {string} roleName internal role name
   * @returns {Promise<InternalRoleSkeleton>} a promise that resolves to an internal role object
   * @throws {FrodoError} If the name is the id of an internal system role (see `frodo.roleSystem`) (also in a folded spelling: see the type): nothing is requested then, so a custom role that has such a name and an id of its own is deleted by its id only. If no role has the name, or more than one has: nothing is deleted then. A role that the tenant lists with an id that is not one name is not deleted and counts as one that failed, as a delete that fails does: no request is sent for it.
   */
  deleteInternalRoleByName(roleName: string): Promise<InternalRoleSkeleton>;
  /**
   * Delete all internal roles. The internal system roles (`openidm-admin`, `openidm-authorized`, `openidm-cert`, `openidm-prometheus`, `openidm-reg`, `openidm-tasks-manager` and `platform-provisioning`) are never read as roles to delete and never requested: every other role is tried, with or without privileges.
   * @returns {Promise<InternalRoleSkeleton[]>} a promise that resolves to an array of internal role objects
   * @throws {FrodoError} A role that the tenant lists with an id that is not one name is not deleted and counts as one that failed, as a delete that fails does: no request is sent for it.
   */
  deleteInternalRoles(): Promise<InternalRoleSkeleton[]>;
  /**
   * Query internal roles. The internal system roles are left out of the result, also when the filter matches them.
   * @param {string} filter CREST search filter
   * @param {string[]} fields array of fields to return
   */
  queryInternalRoles(
    filter: string,
    fields?: string[]
  ): Promise<InternalRoleSkeleton[]>;
  /**
   * Export internal role. The response can be saved to file as is. The id of an internal system role is refused (see `frodo.roleSystem`).
   * @param {string} roleId internal role uuid
   * @returns {Promise<InternalRoleExportInterface} Promise resolving to an InternalRoleExportInterface object.
   * @throws {FrodoError} If the id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank), or is the id of an internal system role (see `frodo.roleSystem`). Nothing is requested then.
   */
  exportInternalRole(roleId: string): Promise<InternalRoleExportInterface>;
  /**
   * Export internal role by name. The response can be saved to file as is. A name that is the id of an internal system role is refused (see `frodo.roleSystem`).
   * @param {string} roleName internal role name
   * @returns {Promise<InternalRoleExportInterface} Promise resolving to an InternalRoleExportInterface object.
   * @throws {FrodoError} If the name is the id of an internal system role (see `frodo.roleSystem`) (also in a folded spelling: see the type). Nothing is requested then.
   */
  exportInternalRoleByName(
    roleName: string
  ): Promise<InternalRoleExportInterface>;
  /**
   * Export all internal roles. The response can be saved to file as is. The export holds no internal system role (`openidm-admin`, `openidm-authorized`, `openidm-cert`, `openidm-prometheus`, `openidm-reg`, `openidm-tasks-manager` and `platform-provisioning`).
   * @returns {Promise<InternalRoleExportInterface>} Promise resolving to an InternalRoleExportInterface object.
   */
  exportInternalRoles(): Promise<InternalRoleExportInterface>;
  /**
   * Import internal role. The import data is usually read from an internal role export file. The id of an internal system role is refused: it is not written (see `frodo.roleSystem`).
   * @param {string} roleId internal role uuid
   * @param {InternalRoleExportInterface} importData internal role import data.
   * @returns {Promise<InternalRoleSkeleton>} Promise resolving to an internal role object.
   * @throws {FrodoError} If the id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank), or is the id of an internal system role (see `frodo.roleSystem`): it is not written, and nothing is requested for it.
   */
  importInternalRole(
    roleId: string,
    importData: InternalRoleExportInterface
  ): Promise<InternalRoleSkeleton>;
  /**
   * Import internal role by name. The import data is usually read from an internal role export file. An entry that has the id of an internal system role is refused: it is not written (see `frodo.roleSystem`).
   * @param {string} roleName internal role name
   * @param {InternalRoleExportInterface} importData internal role import data.
   * @returns {Promise<InternalRoleSkeleton>} Promise resolving to an internal role object.
   * @throws {FrodoError} If the entry of the import data that has the name has an id that is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank), or is the id of an internal system role (see `frodo.roleSystem`): it is not written, and nothing is requested for it.
   */
  importInternalRoleByName(
    roleName: string,
    importData: InternalRoleExportInterface
  ): Promise<InternalRoleSkeleton>;
  /**
   * Import first internal role. The import data is usually read from an internal role export file. Only the first role of the import data is imported. A first role that has the id of an internal system role is refused: it is not written (see `frodo.roleSystem`).
   * @param {InternalRoleExportInterface} importData internal role import data.
   * @returns {Promise<InternalRoleSkeleton[]>} a promise resolving to an array that holds the imported internal role
   * @throws {FrodoError} If the import data holds no internal role, or the first role cannot be imported, which is the case when its id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank), or is the id of an internal system role (see `frodo.roleSystem`) (nothing is requested for it).
   */
  importFirstInternalRole(
    importData: InternalRoleExportInterface
  ): Promise<InternalRoleSkeleton[]>;
  /**
   * Import internal roles. The import data is usually read from an internal role export file. Every role is tried: a role that cannot be imported does not stop the others. A role of the import data whose id is the id of an internal system role (see `frodo.roleSystem`) is one that failed, named in the error: it is not written, nothing is requested for it, and the other roles are imported.
   * @param {InternalRoleExportInterface} importData internal role import data.
   * @param {ResultCallback<InternalRoleSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every role is passed to it as it happens (a failed role as an error that names it, with the cause nested) and a failed role does not throw: the roles that could be imported are returned. Without it, the failures are collected and thrown as one error after every role was tried.
   */
  importInternalRoles(
    importData: InternalRoleExportInterface,
    resultCallback?: ResultCallback<InternalRoleSkeleton>
  ): Promise<InternalRoleSkeleton[]>;
  /**
   * Pull the internal roles that grant privileges as a file set. The file set holds one file for each such role, `internal-roles/<name>.json`, and owns the folder `internal-roles`, also when the tenant has no such role. The name of a file is the name of the role, not its id (the id is a uuid or a word such as `openidm-admin`): a name that is one name of a file is kept as it is, any other is written with `%XX` for the characters of a path, and a name that does not fit in a file name is shortened and ends with a checksum. The pull reads every internal role with `readInternalRoles`, as the tenant has them, and splits them; it does not go through the export. A role that holds an id and has no privileges is not written, and no finding says so: it grants nothing. An internal system role (`openidm-admin`, `openidm-authorized`, `openidm-cert`, `openidm-prometheus`, `openidm-reg`, `openidm-tasks-manager` and `platform-provisioning`) is not read by `readInternalRoles`, so it is never pulled, also when a tenant has given it privileges, and no finding says so. Each file is the JSON of the role with the modified properties left out and `_rev` kept, the keys in order and every `${` escaped, so that a push reads it as text. The roles are taken in the order of their ids, so the same roles give the same files whatever order the tenant answers in. What is not written is a finding and not an error, so one bad entry does not stop the others: an entry that is not an object that holds an id that is a text, a role whose id is not one name (it holds a slash, a backslash, `?`, `#`, `%`, a control character or a blank at an end, is `.` or `..`) or holds `${`, a role that has no name that can be a file name, and a role whose file name another role has (the role whose id sorts first keeps the name). A role whose id holds a `;` is no finding here and is written as a file, but `pushInternalRolesConfig` refuses that file, so such a role does not round-trip. Nothing is written: the caller writes the file set where it wants it. Given `select`, the pull keeps the selected internal roles only: the role whose `_id` is an id (`{ id }`), the role with a name (`{ name }`) or the roles whose name starts with one of the prefixes (`{ prefixes }`), exactly one of the three. It reads and splits the whole list as it does for every role, so that the names of the files and the collisions are decided as they are for all of them, and keeps the files and the findings of the selected roles (a `collision` that names a selected role as the one that has the file name among them); a finding has the `name` of the role when it has one. When that leaves no file and no finding because the selected role grants no privilege, the role is one `notice` finding that says so. The file set then owns no folder, so that a caller that cleans owned folders removes nothing. A list that holds no role with the id or the name is one `unreadable` finding that has the `id` or the `name`; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) is one `refused` finding, and no request is sent.
   * @param {ObjectSelector} select Optional. The internal roles to pull: `{ id }`, `{ name }` or `{ prefixes }`; every role that grants privileges when it is left out
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what the tenant answered with that is not in it
   * @throws {FrodoError} if the internal roles cannot be read
   */
  pullInternalRolesConfig(select?: ObjectSelector): Promise<PullResult>;
  /**
   * Push the internal roles from a file set: list the folder `internal-roles` through the reader, read every file of it whose name ends in `.json` (no other file is read), fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write each role with `importInternalRoles`, one request (a PUT of `internal/role/<id>`) for each, in the order of the ids, without `_rev` and `_provider` and without a list of temporal constraints that is empty. The id of a role is the `_id` that its file holds once its placeholders are filled (a placeholder can make it), and never the name of the file. It has to be one name, with no `;` anywhere in it, and must not hold `${`: a file that holds the id of an internal system role (see `frodo.roleSystem`) (no function writes those), another id (`../managed/x`, `a/b`, `a;b`) or none, or the id of an earlier file, is refused and nothing is sent for it, so that a file set cannot point the push at another object. The refusal never repeats the id. The push grants the privileges that the files hold to the roles: whoever holds a role may do more or less afterwards. Whatever fails for a role (a file that cannot be read or is not JSON, a placeholder that has no value, a refused id, a refusal of the tenant) is the error of its outcome, and the push does not throw for it: the other roles are pushed. A folder that is not there, or has no file, gives no outcome. A `${NAME}` that a file holds escaped is sent as the text `${NAME}`. Given `select`, the push writes the selected internal roles only (by `_id`, by name or by prefixes of the name). The files are read as they are for every role, with the placeholders filled, and the object that a file holds is matched before anything of it is checked: the file of another role is not used, whatever else is wrong with it (it has no outcome, its ESVs are not checked and nothing is sent for it). A file that cannot be filled is left out too when its text as it is written is the JSON of another role. A file that cannot be read, whose text is not JSON, or whose JSON is a number, a text or `null`, is the error of its outcome also when a selected role was found in another file, as it may have held the selected one. Of two files with one selected id the later one fails. When no file holds the role that an id or a name selects, there is one outcome more, the last, whose id is that id or name and whose error says so, also when other files failed; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) throws before a file is listed or read, with a message that holds nothing of what the caller gave.
   * @param {FileSetReader} reader the reader of the file set
   * @param {ObjectSelector} select Optional. The internal roles to push: `{ id }`, `{ name }` or `{ prefixes }`; every file when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for every file, in the order of the ids, each with the id of the role (the path of the file when it could not be used) and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `internal-roles`, or the selection is refused
   */
  pushInternalRolesConfig(
    reader: FileSetReader,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
};

export default (state: State): InternalRole => {
  return {
    createInternalRoleExportTemplate(): InternalRoleExportInterface {
      return createInternalRoleExportTemplate({ state });
    },
    async createInternalRole(
      roleData: InternalRoleSkeleton
    ): Promise<InternalRoleSkeleton> {
      return createInternalRole({
        roleData,
        state,
      });
    },
    async readInternalRole(
      roleId: string,
      fields = defaultFields
    ): Promise<InternalRoleSkeleton> {
      return readInternalRole({ roleId, fields, state });
    },
    async readInternalRoleByName(
      roleName: string,
      fields = defaultFields
    ): Promise<InternalRoleSkeleton> {
      return readInternalRoleByName({ roleName, fields, state });
    },
    async readInternalRoles(): Promise<InternalRoleSkeleton[]> {
      return readInternalRoles({ state });
    },
    async updateInternalRole(
      roleId: string,
      ioData: InternalRoleSkeleton
    ): Promise<InternalRoleSkeleton> {
      return updateInternalRole({
        roleId,
        roleData: ioData,
        state,
      });
    },
    async deleteInternalRole(roleId: string): Promise<InternalRoleSkeleton> {
      return deleteInternalRole({ roleId, state });
    },
    async deleteInternalRoleByName(
      roleName: string
    ): Promise<InternalRoleSkeleton> {
      return deleteInternalRoleByName({
        roleName,
        state,
      });
    },
    async deleteInternalRoles(): Promise<InternalRoleSkeleton[]> {
      return deleteInternalRoles({ state });
    },
    async queryInternalRoles(
      filter: string,
      fields: string[] = defaultFields
    ): Promise<InternalRoleSkeleton[]> {
      return queryInternalRoles({ filter, fields, state });
    },
    async exportInternalRole(
      roleId: string
    ): Promise<InternalRoleExportInterface> {
      return exportInternalRole({ roleId, state });
    },
    async exportInternalRoleByName(
      roleName: string
    ): Promise<InternalRoleExportInterface> {
      return exportInternalRoleByName({ roleName, state });
    },
    async exportInternalRoles(): Promise<InternalRoleExportInterface> {
      return exportInternalRoles({ state });
    },
    async importInternalRole(
      roleId: string,
      importData: InternalRoleExportInterface
    ): Promise<InternalRoleSkeleton> {
      return importInternalRole({ roleId, importData, state });
    },
    async importInternalRoleByName(
      roleName: string,
      importData: InternalRoleExportInterface
    ): Promise<InternalRoleSkeleton> {
      return importInternalRoleByName({
        roleName,
        importData,
        state,
      });
    },
    async importFirstInternalRole(
      importData: InternalRoleExportInterface
    ): Promise<InternalRoleSkeleton[]> {
      return [await importFirstInternalRole({ importData, state })];
    },
    async importInternalRoles(
      importData: InternalRoleExportInterface,
      resultCallback: ResultCallback<InternalRoleSkeleton> = undefined
    ): Promise<InternalRoleSkeleton[]> {
      return importInternalRoles({ importData, resultCallback, state });
    },
    async pullInternalRolesConfig(
      select?: ObjectSelector
    ): Promise<PullResult> {
      return pullInternalRolesConfig({ select, state });
    },
    async pushInternalRolesConfig(
      reader: FileSetReader,
      select?: ObjectSelector
    ): Promise<PushOutcome[]> {
      return pushInternalRolesConfig({ reader, select, state });
    },
  };
};

export type InternalRoleSkeleton = IdObjectSkeletonInterface & {
  condition: string;
  description: string;
  name: string;
  privileges: {
    accessFlags: {
      attribute: string;
      readOnly: boolean;
    }[];
    actions: string[];
    filter: string;
    name: string;
    path: string;
    permissions: string[];
  }[];
  temporalConstraints: { duration: string }[];
};

/**
 * Export format for internal roles
 */
export interface InternalRoleExportInterface {
  /**
   * Metadata
   */
  meta?: ExportMetaData;
  /**
   * Internal roles
   */
  internalRole: Record<string, InternalRoleSkeleton>;
}

export function createInternalRoleExportTemplate({
  state,
}: {
  state: State;
}): InternalRoleExportInterface {
  return {
    meta: getMetadata({ state }),
    internalRole: {},
  } as InternalRoleExportInterface;
}

export async function createInternalRole({
  roleData,
  state,
}: {
  roleData: InternalRoleSkeleton;
  state: State;
}): Promise<InternalRoleSkeleton> {
  try {
    // Due to a bug with the temporal constraint policy, you cannot use empty arrays for temporalConstraints. However, deleting the array entirely before creating achieves the same effect.
    if (
      roleData.temporalConstraints &&
      roleData.temporalConstraints.length === 0
    ) {
      delete roleData.temporalConstraints;
    }
    const role = await _createInternalRole({
      ioData: roleData,
      state,
    });
    return role as InternalRoleSkeleton;
  } catch (error) {
    throw new FrodoError(`Error creating internal role ${roleData._id}`, error);
  }
}

export async function readInternalRole({
  roleId,
  fields = defaultFields,
  state,
}: {
  roleId: string;
  fields?: string[];
  state: State;
}): Promise<InternalRoleSkeleton> {
  try {
    const role = await _getInternalRole({
      id: roleId,
      fields,
      state,
    });
    return role as InternalRoleSkeleton;
  } catch (error) {
    throw new FrodoError(`Error reading internal role ${roleId}`, error);
  }
}

/**
 * Look the internal roles up by the name that the caller typed. The name goes into the filter of the lookup, and a filter can
 * answer more than the role that was named, so only the roles whose name is the typed name, character for character, are
 * returned. The answer has to carry the name to be compared, so the name is asked for when the fields do not already include it.
 * @param {string} roleName internal role name, as the caller typed it
 * @param {string[]} fields the fields to ask for
 * @returns {Promise<InternalRoleSkeleton[]>} the roles that have exactly this name
 */
async function _findInternalRolesByName({
  roleName,
  fields,
  state,
}: {
  roleName: string;
  fields: string[];
  state: State;
}): Promise<InternalRoleSkeleton[]> {
  // a name that is the id of an internal system role is refused before any request: the role is not found by name, which is
  // read and deleted by the internal system role functions only
  const listed = listedInternalSystemRoleId(roleName);
  if (listed !== undefined) {
    throw new Error(internalSystemRoleRefusal(listed));
  }
  const asked =
    fields.length > 0 && !fields.includes('name') && !fields.includes('*')
      ? [...fields, 'name']
      : fields;
  const roles = await queryInternalRoles({
    filter: `name eq '${escapeFilterValue(roleName, "'")}'`,
    fields: asked,
    state,
  });
  return keepExactMatches(roles, roleName, (role) => role.name);
}

export async function readInternalRoleByName({
  roleName,
  fields = defaultFields,
  state,
}: {
  roleName: string;
  fields?: string[];
  state: State;
}): Promise<InternalRoleSkeleton> {
  try {
    const roles = await _findInternalRolesByName({ roleName, fields, state });
    switch (roles.length) {
      case 1:
        return roles[0];
      case 0:
        throw new Error(`InternalRole '${roleName}' not found`);
      default:
        throw new Error(`${roles.length} internal roles '${roleName}' found`);
    }
  } catch (error) {
    throw new FrodoError(`Error reading internal role ${roleName}`, error);
  }
}

export async function readInternalRoles({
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
      page = await _queryAllInternalRoles({
        fields,
        pageCookie: sent,
        state,
      });
      assertCookieMovedOn({ sent, received: page.pagedResultsCookie });
      roles = roles.concat(page.result);
    } while (page.pagedResultsCookie);
    return roles as InternalRoleSkeleton[];
  } catch (error) {
    throw new FrodoError(`Error reading internal roles`, error);
  }
}

export async function updateInternalRole({
  roleId,
  roleData,
  state,
}: {
  roleId: string;
  roleData: InternalRoleSkeleton;
  state: State;
}): Promise<InternalRoleSkeleton> {
  try {
    // Due to a bug with the temporal constraint policy, you cannot use empty arrays for temporalConstraints. However, deleting the array entirely before updating achieves the same effect.
    if (
      roleData.temporalConstraints &&
      roleData.temporalConstraints.length === 0
    ) {
      delete roleData.temporalConstraints;
    }
    const role = await _putInternalRole({
      id: roleId,
      ioData: roleData,
      failIfExists: false,
      state,
    });
    return role as InternalRoleSkeleton;
  } catch (error) {
    throw new FrodoError(`Error updating internal role ${roleId}`, error);
  }
}

export async function deleteInternalRole({
  roleId,
  state,
}: {
  roleId: string;
  state: State;
}): Promise<InternalRoleSkeleton> {
  try {
    debugMessage({
      message: `InternalRoleOps.deleteInternalRole: start`,
      state,
    });
    const roleData: InternalRoleSkeleton = (await _deleteInternalRole({
      id: roleId,
      state,
    })) as InternalRoleSkeleton;
    debugMessage({ message: `InternalRoleOps.deleteInternalRole: end`, state });
    return roleData as InternalRoleSkeleton;
  } catch (error) {
    throw new FrodoError(`Error deleting internal role ${roleId}`, error);
  }
}

export async function deleteInternalRoleByName({
  roleName,
  state,
}: {
  roleName: string;
  state: State;
}): Promise<InternalRoleSkeleton> {
  let roles: InternalRoleSkeleton[];
  try {
    roles = await _findInternalRolesByName({
      roleName,
      fields: ['_id', 'name'],
      state,
    });
    if (roles.length == 1) {
      return await deleteInternalRole({
        roleId: listedIdOf(roles[0]) as string,
        state,
      });
    }
  } catch (error) {
    throw new FrodoError(`Error deleting internal role ${roleName}`, error);
  }
  if (roles.length == 0) {
    throw new FrodoError(`InternalRole '${roleName}' not found`);
  }
  if (roles.length > 1) {
    throw new FrodoError(`${roles.length} internal roles '${roleName}' found`);
  }
}

export async function deleteInternalRoles({
  state,
}: {
  state: State;
}): Promise<InternalRoleSkeleton[]> {
  const errors: Error[] = [];
  try {
    debugMessage({
      message: `InternalRoleOps.deleteInternalRoles: start`,
      state,
    });
    const roles = await readInternalRoles({
      state,
    });
    const deleted: InternalRoleSkeleton[] = [];
    for (const role of roles) {
      // the id as an own data property, read once (see `listedIdOf`): what is checked is what is sent
      const roleId = listedIdOf(role) as string;
      debugMessage({
        message: `InternalRoleOps.deleteInternalRoles: '${typeof roleId === 'string' ? roleId : 'an id that is not text'}'`,
        state,
      });
      try {
        deleted.push(
          await deleteInternalRole({
            roleId,
            state,
          })
        );
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) {
      throw new FrodoError(`Error deleting internal roles`, errors);
    }
    debugMessage({
      message: `InternalRoleOps.deleteInternalRoles: end`,
      state,
    });
    return deleted;
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(`Error deleting internal roles`, error);
  }
}

export async function queryInternalRoles({
  filter,
  fields = defaultFields,
  state,
}: {
  filter: string;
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
      page = await _queryInternalRoles({
        filter,
        fields,
        pageCookie: sent,
        state,
      });
      assertCookieMovedOn({ sent, received: page.pagedResultsCookie });
      roles = roles.concat(page.result);
    } while (page.pagedResultsCookie);
    return roles as InternalRoleSkeleton[];
  } catch (error) {
    throw new FrodoError(
      `Error querying internal roles with filter ${filter}`,
      error
    );
  }
}

export async function exportInternalRole({
  roleId,
  state,
}: {
  roleId: string;
  state: State;
}): Promise<InternalRoleExportInterface> {
  try {
    debugMessage({
      message: `InternalRoleOps.exportInternalRole: start`,
      state,
    });
    const roleData = await readInternalRole({ roleId, state });
    const exportData = createInternalRoleExportTemplate({ state });
    exportData.internalRole[roleData._id] = roleData;
    debugMessage({ message: `InternalRoleOps.exportInternalRole: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error exporting internal role ${roleId}`, error);
  }
}

export async function exportInternalRoleByName({
  roleName,
  state,
}: {
  roleName: string;
  state: State;
}): Promise<InternalRoleExportInterface> {
  try {
    debugMessage({
      message: `InternalRoleOps.exportInternalRoleByName: start`,
      state,
    });
    const roleData = await readInternalRoleByName({
      roleName,
      state,
    });
    const exportData = createInternalRoleExportTemplate({ state });
    exportData.internalRole[roleData._id] = roleData;
    debugMessage({
      message: `InternalRoleOps.exportInternalRoleByName: end`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error exporting internal role ${roleName}`, error);
  }
}

export async function exportInternalRoles({
  state,
}: {
  state: State;
}): Promise<InternalRoleExportInterface> {
  const errors: Error[] = [];
  let indicatorId: string;
  try {
    debugMessage({
      message: `InternalRoleOps.exportInternalRole: start`,
      state,
    });
    const exportData = createInternalRoleExportTemplate({ state });
    const roles = await readInternalRoles({ state });
    indicatorId = createProgressIndicator({
      total: roles.length,
      message: 'Exporting internal roles...',
      state,
    });
    for (const roleData of roles) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting internal role ${roleData.name}`,
        state,
      });
      exportData.internalRole[roleData._id] = roleData;
    }
    if (errors.length > 0) {
      stopProgressIndicator({
        id: indicatorId,
        message: `Error exporting internal roles`,
        status: 'fail',
        state,
      });
      throw new FrodoError(`Error exporting internal roles`, errors);
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${roles.length} internal roles`,
      state,
    });
    debugMessage({ message: `InternalRoleOps.exportInternalRole: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting internal roles`,
      status: 'fail',
      state,
    });
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(`Error exporting internal roles`, error);
  }
}

/**
 * Import internal role
 * @param {string} clientId client id
 * @param {InternalRoleExportInterface} importData import data
 * @returns {Promise<InternalRoleSkeleton>} a promise resolving to an oauth2 client
 */
export async function importInternalRole({
  roleId,
  importData,
  state,
}: {
  roleId: string;
  importData: InternalRoleExportInterface;
  state: State;
}): Promise<InternalRoleSkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  try {
    for (const id of Object.keys(importData.internalRole)) {
      if (id === roleId) {
        try {
          const roleData = importData.internalRole[id];
          delete roleData._provider;
          delete roleData._rev;
          response = await updateInternalRole({
            roleId,
            roleData,
            state,
          });
          imported.push(id);
        } catch (error) {
          errors.push(error);
        }
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(`Error importing internal role ${roleId}`, errors);
    }
    if (0 === imported.length) {
      throw new FrodoError(
        `Import error:\n${roleId} not found in import data!`
      );
    }
    return response;
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0 || imported.length == 0) {
      throw error;
    }
    throw new FrodoError(`Error importing internal role ${roleId}`, error);
  }
}

/**
 * Import internal role
 * @param {string} clientId client id
 * @param {InternalRoleExportInterface} importData import data
 * @returns {Promise<InternalRoleSkeleton>} a promise resolving to an oauth2 client
 */
export async function importInternalRoleByName({
  roleName: roleName,
  importData,
  state,
}: {
  roleName: string;
  importData: InternalRoleExportInterface;
  state: State;
}): Promise<InternalRoleSkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  try {
    for (const roleId of Object.keys(importData.internalRole)) {
      if (importData.internalRole[roleId].name === roleName) {
        try {
          const roleData = importData.internalRole[roleId];
          delete roleData._provider;
          delete roleData._rev;
          response = await updateInternalRole({
            roleId,
            roleData,
            state,
          });
          imported.push(roleId);
        } catch (error) {
          errors.push(error);
        }
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(`Error importing internal role ${roleName}`, errors);
    }
    if (0 === imported.length) {
      throw new FrodoError(
        `Import error:\n${roleName} not found in import data!`
      );
    }
    return response;
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0 || imported.length == 0) {
      throw error;
    }
    throw new FrodoError(`Error importing internal role ${roleName}`, error);
  }
}

/**
 * Import first internal role. Only the first role of the import data is imported.
 * @param {InternalRoleExportInterface} importData import data
 * @returns {Promise<InternalRoleSkeleton>} a promise resolving to the imported internal role
 * @throws {FrodoError} If the import data holds no internal role, or the first role cannot be imported.
 */
export async function importFirstInternalRole({
  importData,
  state,
}: {
  importData: InternalRoleExportInterface;
  state: State;
}): Promise<InternalRoleSkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  try {
    for (const roleId of Object.keys(importData.internalRole)) {
      try {
        const roleData = importData.internalRole[roleId];
        delete roleData._provider;
        delete roleData._rev;
        response = await updateInternalRole({
          roleId,
          roleData,
          state,
        });
        imported.push(roleId);
      } catch (error) {
        errors.push(error);
      }
      break;
    }
    if (errors.length > 0) {
      throw new FrodoError(`Error importing first internal role`, errors);
    }
    if (0 === imported.length) {
      throw new FrodoError(
        `Import error:\nNo internal roles found in import data!`
      );
    }
    return response;
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0 || imported.length == 0) {
      throw error;
    }
    throw new FrodoError(`Error importing first internal role`, error);
  }
}

/**
 * Import internal roles. Every role is tried: a role that cannot be imported does not stop the others.
 * @param {InternalRoleExportInterface} importData import data
 * @param {ResultCallback<InternalRoleSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every role is passed to it as it happens (a failed role as an error that names it, with the cause nested) and a failed role does not throw: the roles that could be imported are returned. Without it, the failures are collected and thrown as one error after every role was tried.
 * @returns {Promise<InternalRoleSkeleton[]>} a promise resolving to an array of internal roles
 * @throws {FrodoError} If one or more roles cannot be imported and there is no result callback. The error carries one nested error per failed role.
 */
export async function importInternalRoles({
  importData,
  resultCallback = undefined,
  state,
}: {
  importData: InternalRoleExportInterface;
  resultCallback?: ResultCallback<InternalRoleSkeleton>;
  state: State;
}): Promise<InternalRoleSkeleton[]> {
  const response = [];
  const errors = [];
  try {
    for (const roleId of Object.keys(importData.internalRole)) {
      const roleData = importData.internalRole[roleId];
      delete roleData._provider;
      delete roleData._rev;
      let imported: InternalRoleSkeleton;
      let failed = false;
      let failure: unknown;
      try {
        imported = await updateInternalRole({
          roleId,
          roleData,
          state,
        });
      } catch (error) {
        failed = true;
        failure = error;
      }
      // the callback is called outside the try: an exception of the callback
      // must not be taken for a failed import and reported a second time
      if (!failed) {
        response.push(imported);
        if (resultCallback) resultCallback(undefined, imported);
      } else if (resultCallback) {
        resultCallback(
          new FrodoError(
            `Error importing internal role ${roleData?.name ?? roleId}`,
            failure as Error
          ),
          undefined
        );
      } else {
        errors.push(failure);
      }
    }
    if (errors.length) {
      throw new FrodoError(`Error importing internal roles`, errors);
    }
    return response;
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(`Error importing internal roles`, error);
  }
}

// ── The internal roles as a file set ────────────────────────────────────────────────────────────────────────────────
//
// The second configuration type that holds a list of objects: one file for each internal role that grants privileges, in the
// folder `internal-roles`. The functions for a list are the engine's (`splitList`, `mergeList` and `mergeAndWriteList`), which
// check every id before it reaches a request. What this type tells them is where the files are, what an id looks like (one
// name, with no prefix: a uuid or a word), what the files keep (`_rev`, not the modified properties), and what a file is
// called, which is the name of the role and not its id. The type is not static: a full pull reads it and a promotion does not
// carry it.

/** The folder of the internal roles in a file set. */
const INTERNAL_ROLES_FOLDER = 'internal-roles';

/**
 * The internal roles in the registry of the configuration types. The type is dynamic, so it has no place in the list of static
 * types that the full static pull and push share, and no place in a promotion. Its `exportOrder` is the place in the Cloud list
 * of the full pull (the 12th), in tens (120). Its `importOrder` is 1000 plus its `exportOrder` (1120), which keeps it after every
 * static type and apart from their places. It is the first type that is not static, so this is the rule that the types after it
 * follow, and the number is internal to the library. The type names no volume: the roles that a tenant defines are few, which is
 * what a type that names none is.
 *
 * It is declared before the spec below, which holds it as its `type`, so that the flag that makes the engine refuse an unbounded
 * type has one source; the pull and the push are functions of the module, which are known before any line runs.
 */
export const internalRolesConfigType: ConfigTypeDescriptor = {
  key: 'internal-roles',
  scope: 'global',
  isStatic: false,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 120,
  importOrder: 1120,
  pull: pullInternalRolesConfig,
  push: pushInternalRolesConfig,
  secrets: 'pending',
};

/**
 * What the list functions of the engine need to know about the internal roles, in one constant for the merge and the push: the
 * folder, what an id looks like (one name, no prefix), and the type. The split adds the names of the files, which come from the
 * roles that it is given.
 */
const INTERNAL_ROLES_SPEC: ListSpec = {
  folder: INTERNAL_ROLES_FOLDER,
  idPrefix: '',
  type: internalRolesConfigType,
  // a selection names a role by its `_id`, and by its member `name`
  selection: { noun: 'internal role', nameOf: ownNameOf },
};

/**
 * Whether a value is an object that is neither `null` nor a list.
 * @param {unknown} value the value
 * @returns {boolean} true for an object
 */
function isRoleObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Split the internal roles that grant privileges into a file set: one file for each role, `internal-roles/<name>.json`, and
 * the folder `internal-roles` owned by the set, also when there is no such role. A file keeps `_rev` and leaves out the modified
 * properties, as the file that the command line wrote did. Pure: it reads no tenant and no file.
 *
 * A role that holds an id that is a text and no list of privileges, or an empty one, is not written, and it is no finding: it
 * grants nothing, and the command line never wrote it. Every other entry goes to the list functions of the engine, so what could
 * not be written is a finding and not thrown: an entry that is not an object that holds an id that is a text, an id that is not
 * one name or holds `${`, a role that has no name that can be a file name, and a role whose file name another one has (the id
 * that sorts first keeps it, also on a file system that ignores case or Unicode form).
 * @param {unknown[]} roles what the tenant answered, one entry for each internal role; they are not changed
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it (see `pullInternalRolesConfig` of the facade). Default: none, every role that grants privileges
 * @returns {PullResult} the file set, and the findings
 */
export function splitInternalRolesConfig(
  roles: unknown[],
  select?: ObjectSelector
): PullResult {
  const written = roles.filter(
    (role) =>
      !(
        isRoleObject(role) &&
        typeof role._id === 'string' &&
        role._id !== '' &&
        !(Array.isArray(role.privileges) && role.privileges.length > 0)
      )
  );
  // The file of a role is named after its name. The engine says "its id leaves no file name" for a name that fails, which sends a
  // person to the wrong field, so a role whose id is fine and whose name is no name that a file can have is told for its name here,
  // and the engine is given the others. A role whose id is not fine is the engine's, with the reason about the id.
  const unnamed: PullFinding[] = [];
  const named: unknown[] = [];
  const names = new Map<string, string>();
  for (const role of written) {
    const id = isRoleObject(role) ? role._id : undefined;
    if (
      !isRoleObject(role) ||
      typeof id !== 'string' ||
      id === '' ||
      !isRequestSegment(id) ||
      id.includes('${')
    ) {
      named.push(role);
      continue;
    }
    try {
      const file = fileNameOfRole(role.name);
      // the first of two entries with one id is the one that is kept
      if (!names.has(id)) names.set(id, file);
      named.push(role);
    } catch {
      // a selection keeps the findings about the selected roles only, and says which role each is about
      if (select !== undefined && !isSelectedEntry(select, role)) continue;
      const name = ownNameOf(role);
      unnamed.push({
        kind: 'refused',
        id,
        ...(select !== undefined && typeof name === 'string' ? { name } : {}),
        message:
          'its name is missing, is not a text or is not a name that a file can have: the file of a role is named after its name',
      });
    }
  }
  const result = splitList({
    ...INTERNAL_ROLES_SPEC,
    objects: named,
    nameOf: (id) => names.get(id) as string,
    keepRev: true,
    keepModifiedProperties: false,
    select,
  });
  // the findings are in the order that the engine gives them: the entries that have no id as they came, then the others by id
  const findings =
    unnamed.length === 0
      ? result.findings
      : [
          ...result.findings.filter((finding) => finding.kind === 'unreadable'),
          ...[
            ...result.findings.filter(
              (finding) => finding.kind !== 'unreadable'
            ),
            ...unnamed,
          ].sort((a, b) => compareOrdinal(a.id as string, b.id as string)),
        ];
  if (select === undefined) return { fileSet: result.fileSet, findings };
  // a selected role that is not written because it grants nothing is told, when nothing else says anything of the selection
  if (result.fileSet.files.length === 0 && findings.length === 0) {
    const kept = new Set(written);
    for (const role of roles) {
      if (kept.has(role) || !isSelectedEntry(select, role)) continue;
      const name = ownNameOf(role as object);
      findings.push({
        kind: 'notice',
        id: ownMemberOf(role as object, '_id') as string,
        ...(typeof name === 'string' ? { name } : {}),
        message: 'it grants no privilege, so no file is written for it',
      });
    }
  }
  return narrowedToSelection(
    { fileSet: result.fileSet, findings },
    select,
    INTERNAL_ROLES_SPEC.selection,
    roles
  );
}

/**
 * The name of the file of a role, without the extension: the name of the role, as one name of a file.
 * @param {unknown} name the `name` of the role
 * @returns {string} the name of the file
 * @throws {Error} if the name is not a text, is empty, or leaves no name (`.`, `..`)
 */
function fileNameOfRole(name: unknown): string {
  if (typeof name !== 'string' || name === '') {
    throw new Error('the role has no name');
  }
  return nameInFolder(name);
}

/**
 * Merge a file set back into the internal roles. Pure but for what the reader reads: the `.json` files of the folder
 * `internal-roles` are read, in the order of their paths, and nothing else is listed or read. The id of a role is the `_id` that
 * its file holds, never the name of the file, and it has to be one name. A file that cannot be used is a result of its own with
 * its path for an id and the error, which never holds the id that the file holds: the reader cannot read it, it is not JSON, a
 * placeholder has no value, it holds no `_id` that is a text, the id is not one name or holds `${`, or an earlier file holds
 * the same id.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ListRead[]>} one result for each file, in the order of the paths
 * @throws {FrodoError} if the reader cannot list the folder
 */
export async function mergeInternalRolesConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ListRead[]> {
  return mergeList({ ...INTERNAL_ROLES_SPEC, reader, state });
}

/**
 * Pull the internal roles: read every role with `readInternalRoles`, one request for each page of the list (the roles of a tenant
 * fit in one), as the tenant has them (no value of the state is put back as a placeholder, which an export would do), and split
 * them. A read that fails gives no file set, as a failed read does: an empty file set would own the folder `internal-roles`, and
 * a consumer that cleans an owned folder would remove every role that it holds. A role whose id holds a `;` is written as a file and
 * is no finding, but the push refuses that file, so such a role does not round-trip.
 * @param {object} options the options
 * @param {ObjectSelector} options.select Optional. The internal roles to put into the file set (see the facade method); every role that grants privileges when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings: what the tenant answered with that is not in it
 * @throws {FrodoError} if the internal roles cannot be read
 */
export async function pullInternalRolesConfig(options: {
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { state } = options;
  // the selection is checked first: one that is refused is the whole answer, and nothing is sent
  const { selector, refused } = selectionOfPull(options);
  if (refused !== undefined) return refused;
  return splitInternalRolesConfig(await readInternalRoles({ state }), selector);
}

/**
 * Push the internal roles: merge the files of the folder `internal-roles` and write each role with `importInternalRoles`, one
 * request for each, in the order of the ids, without `_rev` and `_provider` and without a list of temporal constraints that is
 * empty. A file that cannot be used, and a role that the tenant refuses, are the error of their outcome, and the other roles are
 * pushed. A file whose id is not one name, with no `;` anywhere in it, is refused and nothing is sent for it. The push takes no result
 * callback: the outcomes say how it ended.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. The internal roles to push (see the facade method); every file when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file, in the order of the ids: the id of the role, or the path of the file when it could not be used, and the error
 * @throws {FrodoError} if the reader cannot list the folder, or the selection is refused
 */
export async function pushInternalRolesConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  const { reader, state } = options;
  return mergeAndWriteList({
    ...INTERNAL_ROLES_SPEC,
    reader,
    state,
    select: selectionOfPush(options),
    write: async (role, id) => {
      try {
        return await importInternalRoles({
          importData: {
            internalRole: { [id]: role as InternalRoleSkeleton },
          },
          state,
        });
      } catch (error) {
        // the request that failed holds its headers, which hold the bearer token, and its body, which holds the role: the
        // outcome keeps a copy of the error without them
        throw withoutRequest(error);
      }
    },
  });
}
