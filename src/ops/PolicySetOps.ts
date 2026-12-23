import {
  getPoliciesByPolicySet as _getPoliciesByPolicySet,
  type PolicySkeleton,
} from '../api/PoliciesApi';
import {
  createPolicySet as _createPolicySet,
  deletePolicySet as _deletePolicySet,
  getPolicySet as _getPolicySet,
  getPolicySets as _getPolicySets,
  updatePolicySet as _updatePolicySet,
  type PolicySetSkeleton,
} from '../api/PolicySetApi';
import {
  getResourceType,
  type ResourceTypeSkeleton,
} from '../api/ResourceTypesApi';
import { type ScriptSkeleton } from '../api/ScriptApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import {
  convertBase64TextToArray,
  getMetadata,
  updateRemote,
} from '../utils/ExportImportUtils';
import {
  assertFileSetPath,
  isOneSafeSegment,
  nameInFolder,
  sameOnAnyFileSystem,
  shownInMessage,
} from '../utils/FileSetPathUtils';
import {
  buildFileSet,
  compareOrdinal,
  type FileSetEntry,
  type FileSetReader,
  type VirtualFile,
} from '../utils/FileSetUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { FrodoError } from './FrodoError';
import { withoutOperationalAttributes } from './internal/AgentFileShape';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  resetEsvNamesWrittenInFiles,
} from './internal/EsvPlaceholderPrecondition';
import {
  fileOfObject,
  inRealm,
  ownMemberOf,
  ownNameOf,
  ownPlainMember,
  readFileSetJson,
  realmFolderIfName,
  realmsOfTree,
  refusalOfListId,
  runPerObject,
  selectionOf,
  skippedOf,
  statusWords,
  withoutRequest,
  type ListRead,
  type RealmObjectFailure,
} from './internal/FileSetEngine';
import { itemsOfPage } from './internal/OperationNotAvailable';
import {
  type ConfigTypeDescriptor,
  type ExportMetaData,
  type PullFinding,
  type PullResult,
  type PushOutcome,
  type ResultCallback,
} from './OpsTypes';
import {
  findScriptUuids,
  getScripts,
  importPolicy,
  readPoliciesByPolicySet,
  updatePolicy,
  type PolicyExportInterface,
} from './PolicyOps';
import { getRealms } from './RealmOps';
import {
  importResourceType,
  readResourceType,
  type ResourceTypeExportInterface,
} from './ResourceTypeOps';
import { updateScript } from './ScriptOps';

export type PolicySet = {
  /**
   * Create policy export template
   * @returns {PolicySetExportInterface} policy export interface
   */
  createPolicySetExportTemplate(): PolicySetExportInterface;
  /**
   * Read all policy sets
   * @returns {Promise<PolicySetSkeleton[]>} a promise that resolves to an array of policy set objects
   */
  readPolicySets(): Promise<PolicySetSkeleton[]>;
  /**
   * Read policy set
   * @param {string} policySetName policy set name
   * @returns {Promise<PolicySetSkeleton>} a promise that resolves to a policy set object
   */
  readPolicySet(policySetName: string): Promise<PolicySetSkeleton>;
  /**
   * Create policy set. With a policy set name, the policy set is written under that name with an update (PUT) request, which replaces an existing policy set of that name.
   * @param {PolicySetSkeleton} policySetData policy set object
   * @param {string} policySetName optional policy set name; when given, the policy set is written under this name by an update request instead of being created
   * @returns {Promise<PolicySetSkeleton>} a promise that resolves to the created policy set object
   */
  createPolicySet(
    policySetData: PolicySetSkeleton,
    policySetName?: string
  ): Promise<PolicySetSkeleton>;
  /**
   * Update policy set
   * @param {PolicySetSkeleton} policySetData policy set object
   * @param {string} policySetName optional policy set name; when it is not given, the name of the policy set object is used
   * @returns {Promise<PolicySetSkeleton | null>} the updated policy set, or null if no update was made
   */
  updatePolicySet(
    policySetData: PolicySetSkeleton,
    policySetName?: string
  ): Promise<PolicySetSkeleton | null>;
  /**
   * Delete policy set
   * @param {string} policySetName policy set name
   * @returns {Promise<PolicySetSkeleton>} a promise that resolves to the deleted policy set object
   * @throws {FrodoError} If the policy set name leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deletePolicySet(policySetName: string): Promise<PolicySetSkeleton>;
  /**
   * Export policy set
   * @param {string} policySetName policy set name
   * @param {PolicySetExportOptions} options export options
   * @returns {Promise<PolicySetExportInterface>} a promise that resolves to an PolicySetExportInterface object
   */
  exportPolicySet(
    policySetName: string,
    options?: PolicySetExportOptions
  ): Promise<PolicySetExportInterface>;
  /**
   * Export policy sets
   * @param {PolicySetExportOptions} options export options
   * @param {ResultCallback<PolicySetSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every policy set is passed to it as it happens: a policy set that was exported completely as the policy set, a policy set whose prerequisites or dependencies could not be exported as an error that names the policy set and carries the cause. Such a policy set is left out of the export and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every policy set was tried. Failing to read the policy sets always throws.
   * @returns {Promise<PolicySetExportInterface>} a promise that resolves to an PolicySetExportInterface object
   */
  exportPolicySets(
    options?: PolicySetExportOptions,
    resultCallback?: ResultCallback<PolicySetSkeleton>
  ): Promise<PolicySetExportInterface>;
  /**
   * Import policy set
   * @param {string} policySetName policy set name
   * @param {PolicySetExportInterface} importData import data
   * @param {PolicySetImportOptions} options import options
   * @returns {Promise<PolicySetSkeleton | null>} the imported policy set, or null if no update was made
   */
  importPolicySet(
    policySetName: string,
    importData: PolicySetExportInterface,
    options?: PolicySetImportOptions
  ): Promise<PolicySetSkeleton | null>;
  /**
   * Import first policy set
   * @param {PolicySetExportInterface} importData import data
   * @param {PolicySetImportOptions} options import options
   * @returns {Promise<PolicySetSkeleton | null>} the imported policy set, or null if no update was made
   */
  importFirstPolicySet(
    importData: PolicySetExportInterface,
    options?: PolicySetImportOptions
  ): Promise<PolicySetSkeleton | null>;
  /**
   * Import policy sets
   * @param {PolicySetExportInterface} importData import data
   * @param {PolicySetImportOptions} options import options
   * @param {ResultCallback<PolicySetSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every policy set is passed to it once, as it happens: a policy set that was imported completely as the policy set (a policy set that needed no update as it is in the import data), a policy set that could not be imported, or whose prerequisites or dependencies could not be imported, as one error that names the policy set and carries the causes. Such a policy set is not part of the result and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every policy set was tried.
   * @returns {Promise<PolicySetSkeleton[]>} The imported policy sets
   */
  importPolicySets(
    importData: PolicySetExportInterface,
    options?: PolicySetImportOptions,
    resultCallback?: ResultCallback<PolicySetSkeleton>
  ): Promise<PolicySetSkeleton[]>;
  /**
   * Pull the authorization policies of every realm (or of one realm, or of the policy sets that are named) as a file set: the policy sets, their policies and the resource types that the policies use. The files are below `realms/<realm folder>/authorization`, where the folder of the root realm is `root`: one for each policy set, `policy-sets/<set name>/<set name>.json` (with `_id`, the name of the set), one for each policy of a set, `policy-sets/<set name>/policies/<policy name>.json`, and one for each resource type, `resource-types/<resource type name>.json` (with `_id`, its `uuid`). The files hold the objects as the tenant answers them, with their `_rev` and modified properties, with the keys in order and every `${` escaped, so that a push reads it as text. For each realm the pull lists the policy sets (`readPolicySets`), reads each set (`readPolicySet`) and its policies (one query of the policies of the set), and reads each resource type that a policy uses once (`readResourceType`); a resource type that no policy uses is not read. The root realm is visited on every deployment type, also on Cloud. What cannot be read or written is a finding and not an error, so that one bad entry does not stop the others: a set whose name is not one name or holds `${` (no request is sent for it), a set or the policies of a set that cannot be read, a list of policies that is cut, a policy whose resource type cannot be read (the other policies are written), two objects whose files are one file on a file system that ignores case (the id that sorts first keeps it). A realm whose policy sets cannot be listed is one finding, and the other realms are still pulled. Realms that have one folder (`/` and a realm named `root`, or folders that differ only in case) are not read: each is a `refused` finding. With a selection the pull reads each named set by its name and lists none, a realm that the selection does not name is not read, only the resource types that the policies of the named sets use are read, and the file set owns no folder, so that a caller that cleans owned folders removes nothing that the selection did not name. A name that no policy set of the realm has, and a name that is not one name, is a finding for it. Without a selection the file set owns the folders `policy-sets` and `resource-types` of each realm that was read without a finding, so that a caller that cleans owned folders removes only what the tenant no longer has. The id of a finding is `<realm folder>/policy-sets/<set name>`, `<realm folder>/policies/<policy name>` or `<realm folder>/resource-types/<uuid>`, and `<realm folder>` for a finding about a realm. Nothing is written: the caller writes the file set where it wants it.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {Record<string, string[]>} select Optional. The names of the policy sets to read, for each realm. A key is the name of a realm (`/` for the root realm). A selection that is not an object of lists of texts (a getter, a list with a hole, a revoked `Proxy`) is one `refused` finding and no request is sent; it counts only as a plain value of its own
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and why
   */
  pullPolicySetsConfig(
    realm?: string,
    select?: Record<string, string[]>
  ): Promise<PullResult>;
  /**
   * Push the authorization policies from a file set: for every realm that the file set has a folder for (or the one that was asked for), in the order of the names of the folders, read the files below `realms/<realm folder>/authorization` and write the resource types, then the policy sets, then the policies. Each file is filled from the placeholders of the state (and, when the switch of the state for it is on, from the variables of the process); a value whose placeholder stands inside a string of the file is the content of that string. A resource type is the `uuid` that its file holds, a policy set and a policy are the `name` that their file holds, and the file of a set lies in the folder of its name, as the file of a policy lies in the folder of the set that its `applicationName` names; neither the name of a file nor `_id` of a resource type or a set is read. The members `_id`, `_rev`, `_pushApiVersion`, `createdBy`, `creationDate`, `lastModifiedBy` and `lastModifiedDate` are not sent (a policy is sent with `_id`, its name). Each object is written by the function that imports one object of its sort (`importResourceType`, `importPolicySet` without its dependencies, `importPolicy` without its dependencies): it reads the object first and writes only when it differs, and always writes when the state forces updates. No script is written. When an object of a realm fails in one of the three steps, the later steps of that realm are not tried: each object of theirs is an error that says so, and the other realms are pushed as usual. Realms that have one folder (`/` and a realm named `root`, or folders that differ only in case) are neither read nor pushed: each is an outcome with the same error. A file that cannot be used, an object that names an ESV that the tenant does not hold, and an object that the tenant refuses are the error of their outcome; the error holds the status and the answer of the tenant and not the request that was sent. The id of an outcome is `<realm folder>/resource-types/<uuid>`, `<realm folder>/policy-sets/<set name>` or `<realm folder>/policies/<policy name>`, the path of a file that could not be used, and `<realm folder>` for a realm that is not a name.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
   * @param {Record<string, string[]>} select Optional. Push only these policy sets, named for each realm: the folders of the named sets are read and no other, with their policies, and of the resource types only those that the policies of the named sets use and that the named sets list. A key is the name of a realm (`/` for the root realm), and a realm that the selection does not name is not read. A file of a resource type that cannot be used is left alone (`skipped`) when every resource type that the policies of the named sets use has a file that can be used, and is an error otherwise. A name that no file of the realm holds, and a name that is not one name, is an error for it, which stops no other object
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each file, realm by realm
   * @throws {FrodoError} if the reader cannot list the folder `realms`, or the selection is not an object of lists of texts (a getter, a list with a hole, a revoked `Proxy`); it is checked before anything is listed or read
   */
  pushPolicySetsConfig(
    reader: FileSetReader,
    realm?: string,
    select?: Record<string, string[]>
  ): Promise<PushOutcome[]>;
};

export default (state: State): PolicySet => {
  return {
    createPolicySetExportTemplate(): PolicySetExportInterface {
      return createPolicySetExportTemplate({ state });
    },
    async readPolicySets(): Promise<PolicySetSkeleton[]> {
      return readPolicySets({ state });
    },
    async readPolicySet(policySetName: string) {
      return readPolicySet({ policySetName, state });
    },
    async createPolicySet(
      policySetData: PolicySetSkeleton,
      policySetName = undefined
    ) {
      return createPolicySet({ policySetData, policySetName, state });
    },
    async updatePolicySet(
      policySetData: PolicySetSkeleton,
      policySetName = undefined
    ): Promise<PolicySetSkeleton | null> {
      return updatePolicySet({ policySetData, policySetName, state });
    },
    async deletePolicySet(policySetName: string) {
      return deletePolicySet({ policySetName, state });
    },
    async exportPolicySet(
      policySetName: string,
      options: PolicySetExportOptions = {
        deps: true,
        prereqs: false,
        useStringArrays: true,
      }
    ): Promise<PolicySetExportInterface> {
      return exportPolicySet({ policySetName, options, state });
    },
    async exportPolicySets(
      options: PolicySetExportOptions = {
        deps: true,
        prereqs: false,
        useStringArrays: true,
      },
      resultCallback: ResultCallback<PolicySetSkeleton> = void 0
    ): Promise<PolicySetExportInterface> {
      return exportPolicySets({ options, resultCallback, state });
    },
    async importPolicySet(
      policySetName: string,
      importData: PolicySetExportInterface,
      options: PolicySetImportOptions = { deps: true, prereqs: false }
    ): Promise<PolicySetSkeleton | null> {
      return importPolicySet({
        policySetName,
        importData,
        options,
        state,
      });
    },
    async importFirstPolicySet(
      importData: PolicySetExportInterface,
      options: PolicySetImportOptions = { deps: true, prereqs: false }
    ): Promise<PolicySetSkeleton | null> {
      return importFirstPolicySet({ importData, options, state });
    },
    async importPolicySets(
      importData: PolicySetExportInterface,
      options: PolicySetImportOptions = { deps: true, prereqs: false },
      resultCallback: ResultCallback<PolicySetSkeleton> = void 0
    ): Promise<PolicySetSkeleton[]> {
      return importPolicySets({ importData, options, resultCallback, state });
    },
    async pullPolicySetsConfig(
      realm?: string,
      select?: Record<string, string[]>
    ): Promise<PullResult> {
      return pullPolicySetsConfig({ realm, select, state });
    },
    async pushPolicySetsConfig(
      reader: FileSetReader,
      realm?: string,
      select?: Record<string, string[]>
    ): Promise<PushOutcome[]> {
      return pushPolicySetsConfig({ reader, realm, select, state });
    },
  };
};

export interface PolicySetExportInterface {
  meta?: ExportMetaData;
  script: Record<string, ScriptSkeleton>;
  resourcetype: Record<string, ResourceTypeSkeleton>;
  policy: Record<string, PolicySkeleton>;
  policyset: Record<string, PolicySetSkeleton>;
}

/**
 * Application/policy set export options
 */
export interface PolicySetExportOptions {
  /**
   * Include any dependencies (policies, scripts, resource types).
   */
  deps: boolean;
  /**
   * Include any prerequisites (policy sets, resource types).
   */
  prereqs: boolean;
  /**
   * Use string arrays to store multi-line text in scripts.
   */
  useStringArrays: boolean;
}

/**
 * Policy set import options
 */
export interface PolicySetImportOptions {
  /**
   * Include any dependencies (policies, scripts, resource types).
   */
  deps: boolean;
  /**
   * Include any prerequisites (policy sets, resource types).
   */
  prereqs: boolean;
}

/**
 * Create an empty export template
 * @returns {PolicySetExportInterface} an empty export template
 */
export function createPolicySetExportTemplate({
  state,
}: {
  state: State;
}): PolicySetExportInterface {
  return {
    meta: getMetadata({ state }),
    script: {},
    policy: {},
    resourcetype: {},
    policyset: {},
  } as PolicySetExportInterface;
}

/**
 * Get all policy sets
 * @returns {Promise} a promise that resolves to an array of policy set objects
 */
export async function readPolicySets({
  state,
}: {
  state: State;
}): Promise<PolicySetSkeleton[]> {
  try {
    const { result } = await _getPolicySets({ state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} policy sets`,
      error
    );
  }
}

export async function readPolicySet({
  policySetName,
  state,
}: {
  policySetName: string;
  state: State;
}) {
  try {
    const response = await _getPolicySet({ policySetName, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} policy set ${policySetName}`,
      error
    );
  }
}

export async function createPolicySet({
  policySetName = undefined,
  policySetData,
  state,
}: {
  policySetName?: string;
  policySetData: PolicySetSkeleton;
  state: State;
}) {
  try {
    if (!policySetName) {
      const response = await _createPolicySet({ policySetData, state });
      return response;
    }
    const response = await _updatePolicySet({
      policySetName,
      policySetData,
      state,
    });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error creating ${getCurrentRealmName(state) + ' realm'} policy set ${policySetName}`,
      error
    );
  }
}

export async function updatePolicySet({
  policySetName = undefined,
  policySetData,
  state,
}: {
  policySetName?: string;
  policySetData: PolicySetSkeleton;
  state: State;
}): Promise<PolicySetSkeleton | null> {
  if (!policySetName) policySetName = policySetData.name;
  try {
    return await updateRemote({
      data: policySetData,
      type: 'policy set',
      readFn: async () => await readPolicySet({ policySetName, state }),
      updateFn: async () =>
        await _updatePolicySet({ policySetName, policySetData, state }),
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} policy set ${policySetName}`,
      error
    );
  }
}

export async function deletePolicySet({
  policySetName,
  state,
}: {
  policySetName: string;
  state: State;
}) {
  try {
    const response = await _deletePolicySet({ policySetName, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} policy set ${policySetName}`,
      error
    );
  }
}

/**
 * Helper function to export prerequisites of a policy set
 * @param {PolicySetSkeleton} policySetData policy set object
 * @param {PolicySetExportInterface} exportData export data
 */
async function exportPolicySetPrerequisites({
  policySetData,
  exportData,
  state,
}: {
  policySetData: PolicySetSkeleton;
  exportData: PolicySetExportInterface;
  state: State;
}) {
  debugMessage({
    message: `PolicySetOps.exportPolicySetPrerequisites: start [policySet=${policySetData['name']}]`,
    state,
  });
  const errors = [];
  // resource types
  for (const resourceTypeUuid of policySetData.resourceTypeUuids) {
    try {
      const resourceType = await getResourceType({ resourceTypeUuid, state });
      exportData.resourcetype[resourceTypeUuid] = resourceType;
    } catch (error) {
      errors.push(
        new FrodoError(
          `Error retrieving ${getCurrentRealmName(state) + ' realm'} resource type ${resourceTypeUuid} for policy set ${policySetData.name}`,
          error
        )
      );
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} policy set prerequisites`,
      errors
    );
  }
  debugMessage({
    message: `PolicySetOps.exportPolicySetPrerequisites: end`,
    state,
  });
}

/**
 * Helper function to export dependencies of a policy set
 * @param {PolicySetSkeleton} policySetData policy set object
 * @param {PolicySetExportOptions} options export options
 * @param {PolicySetExportInterface} exportData export data
 */
async function exportPolicySetDependencies({
  policySetData,
  options,
  exportData,
  state,
}: {
  policySetData: PolicySetSkeleton;
  options: PolicySetExportOptions;
  exportData: PolicySetExportInterface;
  state: State;
}) {
  debugMessage({
    message: `PolicySetOps.exportPolicySetDependencies: start [policySet=${policySetData['name']}]`,
    state,
  });
  const errors = [];
  // policies
  try {
    const policies = await readPoliciesByPolicySet({
      policySetId: policySetData.name,
      state,
    });
    for (const policy of policies) {
      exportData.policy[policy.name] = policy;
      // scripts
      try {
        const scripts = await getScripts({ policyData: policy, state });
        for (const scriptData of scripts) {
          if (options.useStringArrays) {
            scriptData.script = convertBase64TextToArray(
              scriptData.script as string
            );
          }
          exportData.script[scriptData._id] = scriptData;
        }
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error exporting ${getCurrentRealmName(state) + ' realm'} policy set ${policySetData.name} dependencies`
      );
    }
    debugMessage({
      message: `PolicySetOps.exportPolicySetDependencies: end`,
      state,
    });
  } catch (error) {
    // re-throw previously caught error
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} policy set ${policySetData.name} dependencies`,
      error
    );
  }
}

/**
 * Export policy set
 * @param {string} policySetName policy set name
 * @param {PolicySetExportOptions} options export options
 * @returns {Promise<PolicySetExportInterface>} a promise that resolves to an PolicySetExportInterface object
 */
export async function exportPolicySet({
  policySetName,
  options = {
    deps: true,
    prereqs: false,
    useStringArrays: true,
  },
  state,
}: {
  policySetName: string;
  options?: PolicySetExportOptions;
  state: State;
}): Promise<PolicySetExportInterface> {
  debugMessage({ message: `PolicySetOps.exportPolicySet: start`, state });
  const exportData = createPolicySetExportTemplate({ state });
  const errors = [];
  try {
    const policySetData = await _getPolicySet({ policySetName, state });
    exportData.policyset[policySetData.name] = policySetData;
    if (options.prereqs) {
      try {
        await exportPolicySetPrerequisites({
          policySetData,
          exportData,
          state,
        });
      } catch (error) {
        errors.push(error);
      }
    }
    if (options.deps) {
      try {
        await exportPolicySetDependencies({
          policySetData,
          options,
          exportData,
          state,
        });
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error exporting ${getCurrentRealmName(state) + ' realm'} policy set ${policySetName}`,
        errors
      );
    }
    debugMessage({ message: `PolicySetOps.exportPolicySet: end`, state });
    return exportData;
  } catch (error) {
    // re-throw previously caught error
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} policy set ${policySetName}`,
      error
    );
  }
}

/**
 * Export policy sets
 * @param {PolicySetExportOptions} options export options
 * @param {ResultCallback<PolicySetSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every policy set is passed to it as it happens: a policy set that was exported completely as the policy set, a policy set whose prerequisites or dependencies could not be exported as an error that names the policy set and carries the cause. Such a policy set is left out of the export and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every policy set was tried. Failing to read the policy sets always throws.
 * @returns {Promise<PolicySetExportInterface>} a promise that resolves to an PolicySetExportInterface object
 */
export async function exportPolicySets({
  options = {
    deps: true,
    prereqs: false,
    useStringArrays: true,
  },
  resultCallback = void 0,
  state,
}: {
  options: PolicySetExportOptions;
  resultCallback?: ResultCallback<PolicySetSkeleton>;
  state: State;
}): Promise<PolicySetExportInterface> {
  debugMessage({ message: `PolicySetOps.exportPolicySet: start`, state });
  const exportData = createPolicySetExportTemplate({ state });
  const errors = [];
  let failed = 0;
  let indicatorId: string;
  try {
    const policySets = await readPolicySets({ state });
    indicatorId = createProgressIndicator({
      total: policySets.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} policy sets...`,
      state,
    });
    for (const policySetData of policySets) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting ${getCurrentRealmName(state) + ' realm'} policy set ${policySetData._id}`,
        state,
      });
      // with a callback a policy set is exported on its own, so that a failed policy set leaves nothing behind in the export
      const policySetExport = resultCallback
        ? createPolicySetExportTemplate({ state })
        : exportData;
      const policySetErrors: Error[] = [];
      policySetExport.policyset[policySetData.name] = policySetData;
      if (options.prereqs) {
        try {
          await exportPolicySetPrerequisites({
            policySetData,
            exportData: policySetExport,
            state,
          });
        } catch (error) {
          policySetErrors.push(error);
        }
      }
      if (options.deps) {
        try {
          await exportPolicySetDependencies({
            policySetData,
            options,
            exportData: policySetExport,
            state,
          });
        } catch (error) {
          policySetErrors.push(error);
        }
      }
      if (!resultCallback) {
        errors.push(...policySetErrors);
      } else if (policySetErrors.length > 0) {
        failed++;
        resultCallback(
          new FrodoError(
            `Error exporting ${getCurrentRealmName(state) + ' realm'} policy set ${policySetData.name}`,
            policySetErrors
          )
        );
      } else {
        Object.assign(exportData.script, policySetExport.script);
        Object.assign(exportData.resourcetype, policySetExport.resourcetype);
        Object.assign(exportData.policy, policySetExport.policy);
        Object.assign(exportData.policyset, policySetExport.policyset);
        resultCallback(undefined, policySetData);
      }
    }
    stopProgressIndicator({
      id: indicatorId,
      message:
        failed > 0
          ? `Exported ${policySets.length - failed} of ${policySets.length} ${getCurrentRealmName(state) + ' realm'} policy sets.`
          : `Exported ${policySets.length} ${getCurrentRealmName(state) + ' realm'} policy sets.`,
      status: failed > 0 ? 'fail' : 'none',
      state,
    });
    if (errors.length > 0) {
      throw new FrodoError(
        `Error exporting ${getCurrentRealmName(state) + ' realm'} policy sets`,
        errors
      );
    }
    debugMessage({ message: `PolicySetOps.exportPolicySet: end`, state });
    return exportData;
  } catch (error) {
    // re-throw previously caught error
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} policy sets`,
      error
    );
  }
}

/**
 * Helper function to import prerequisites of a policy set (resource types)
 * @param {PolicySetSkeleton} policySetData policy set data
 * @param {PolicySetExportInterface} exportData export data
 */
async function importPolicySetPrerequisites({
  policySetData,
  exportData,
  state,
}: {
  policySetData: PolicySetSkeleton;
  exportData: PolicySetExportInterface;
  state: State;
}) {
  debugMessage({
    message: `PolicySetOps.importPolicySetHardDependencies: start [policySet=${policySetData['name']}]`,
    state,
  });
  const errors = [];
  try {
    if (
      policySetData.resourceTypeUuids.length > 0 &&
      !exportData.resourcetype
    ) {
      throw new FrodoError(
        `Import data is missing prerequisite resource type definitions for policy set ${policySetData.name}. Provide import data with prerequisite resource type definitions included, or omit prerequisite import handling.`
      );
    }
    // resource types
    for (const resourceTypeUuid of policySetData.resourceTypeUuids) {
      if (exportData.resourcetype[resourceTypeUuid]) {
        try {
          debugMessage({
            message: `Importing ${getCurrentRealmName(state) + ' realm'} resource type ${resourceTypeUuid}`,
            state,
          });
          await importResourceType({
            resourceTypeUuid,
            importData: exportData,
            state,
          });
        } catch (error) {
          errors.push(error);
        }
      } else {
        errors.push(
          new FrodoError(
            `No resource type definition with id ${resourceTypeUuid} found in import data.`
          )
        );
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} hard dependencies for policy set ${policySetData.name}`,
        errors
      );
    }
    debugMessage({
      message: `PolicySetOps.importPolicySetHardDependencies: end`,
      state,
    });
  } catch (error) {
    // re-throw previously caught error
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} hard dependencies for policy set ${policySetData.name}`,
      error
    );
  }
}

/**
 * Helper function to import dependencies of a policy set (policies and scripts)
 * @param {PolicySetSkeleton} policySetData policy set data
 * @param {PolicySetExportInterface} exportData export data
 */
async function importPolicySetDependencies({
  policySetData,
  exportData,
  state,
}: {
  policySetData: PolicySetSkeleton;
  exportData: PolicySetExportInterface;
  state: State;
}) {
  debugMessage({
    message: `PolicySetOps.importPolicySetSoftDependencies: start [policySet=${policySetData['name']}]`,
    state,
  });
  const errors = [];
  try {
    // policies
    const policies = exportData.policy
      ? Object.values(exportData.policy).filter(
          (policy) => policy.applicationName === policySetData.name
        )
      : [];
    for (const policyData of policies) {
      try {
        debugMessage({
          message: `Importing ${getCurrentRealmName(state) + ' realm'} policy ${policyData._id}`,
          state,
        });
        await updatePolicy({ policyId: policyData._id, policyData, state });
      } catch (error) {
        errors.push(
          new FrodoError(
            `Error importing ${getCurrentRealmName(state) + ' realm'} policy ${policyData._id} in policy set ${policySetData.name}`,
            error
          )
        );
      }
      // scripts
      const scriptUuids = findScriptUuids(policyData.condition);
      for (const scriptUuid of scriptUuids) {
        try {
          const scriptData = exportData.script[scriptUuid];
          debugMessage({ message: `Importing script ${scriptUuid}`, state });
          await updateScript({ scriptId: scriptUuid, scriptData, state });
        } catch (error) {
          errors.push(
            new FrodoError(
              `Error importing ${getCurrentRealmName(state) + ' realm'} script ${scriptUuid} for policy ${policyData._id} in policy set ${policySetData.name}`,
              error
            )
          );
        }
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} soft dependencies for policy set ${policySetData.name}`,
        errors
      );
    }
    debugMessage({
      message: `PolicySetOps.importPolicySetSoftDependencies: end`,
      state,
    });
  } catch (error) {
    // re-throw previously caught error
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} soft dependencies for policy set ${policySetData.name}`,
      error
    );
  }
}

/**
 * Import policy set
 * @param {string} policySetName policy set name
 * @param {PolicySetExportInterface} importData import data
 * @param {PolicySetImportOptions} options import options
 * @returns {Promise<PolicySetSkeleton | null>} the imported policy set, or null if no update was made
 */
export async function importPolicySet({
  policySetName,
  importData,
  options = { deps: true, prereqs: false },
  state,
}: {
  policySetName: string;
  importData: PolicySetExportInterface;
  options?: PolicySetImportOptions;
  state: State;
}): Promise<PolicySetSkeleton | null> {
  let response = null;
  const errors = [];
  const imported = [];
  for (const id of Object.keys(importData.policyset)) {
    if (id === policySetName) {
      try {
        const policySetData = importData.policyset[id];
        delete policySetData._rev;
        if (options.prereqs) {
          try {
            await importPolicySetPrerequisites({
              policySetData,
              exportData: importData,
              state,
            });
          } catch (error) {
            errors.push(error);
          }
        }
        try {
          response = await updateRemote({
            data: policySetData,
            type: 'policy set',
            readFn: async () =>
              await readPolicySet({ policySetName: policySetData.name, state }),
            updateFn: async () =>
              await _updatePolicySet({ policySetData, state }),
            createFn: async () =>
              await _createPolicySet({ policySetData, state }),
            state,
          });
          imported.push(id);
        } catch (error) {
          errors.push(error);
        }
        if (options.deps) {
          try {
            await importPolicySetDependencies({
              policySetData,
              exportData: importData,
              state,
            });
          } catch (error) {
            errors.push(error);
          }
        }
      } catch (error) {
        errors.push(error);
      }
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} policy set ${policySetName}`,
      errors
    );
  }
  if (0 === imported.length) {
    throw new FrodoError(
      `Policy set ${policySetName} not found in import data`
    );
  }
  return response;
}

/**
 * Import first policy set
 * @param {PolicySetExportInterface} importData import data
 * @param {PolicySetImportOptions} options import options
 * @returns {Promise<PolicySetSkeleton | null>} the imported policy set, or null if no update was made
 */
export async function importFirstPolicySet({
  importData,
  options = { deps: true, prereqs: false },
  state,
}: {
  importData: PolicySetExportInterface;
  options?: PolicySetImportOptions;
  state: State;
}): Promise<PolicySetSkeleton | null> {
  let response = null;
  const errors = [];
  const imported = [];
  for (const id of Object.keys(importData.policyset)) {
    try {
      const policySetData = importData.policyset[id];
      delete policySetData._provider;
      delete policySetData._rev;
      if (options.prereqs) {
        try {
          await importPolicySetPrerequisites({
            policySetData,
            exportData: importData,
            state,
          });
        } catch (error) {
          errors.push(error);
        }
      }
      try {
        response = await updateRemote({
          data: policySetData,
          type: 'policy set',
          readFn: async () =>
            await readPolicySet({ policySetName: policySetData.name, state }),
          updateFn: async () =>
            await _updatePolicySet({ policySetData, state }),
          createFn: async () =>
            await _createPolicySet({ policySetData, state }),
          state,
        });
        imported.push(id);
      } catch (error) {
        errors.push(error);
      }
      if (options.deps) {
        try {
          await importPolicySetDependencies({
            policySetData,
            exportData: importData,
            state,
          });
        } catch (error) {
          errors.push(error);
        }
      }
    } catch (error) {
      errors.push(error);
    }
    break;
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing first ${getCurrentRealmName(state) + ' realm'} policy set`,
      errors
    );
  }
  if (0 === imported.length) {
    throw new FrodoError(`No policy sets found in import data`);
  }
  return response;
}

/**
 * Import policy sets
 * @param {PolicySetExportInterface} importData import data
 * @param {PolicySetImportOptions} options import options
 * @param {ResultCallback<PolicySetSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every policy set is passed to it once, as it happens: a policy set that was imported completely as the policy set (a policy set that needed no update as it is in the import data), a policy set that could not be imported, or whose prerequisites or dependencies could not be imported, as one error that names the policy set and carries the causes. Such a policy set is not part of the result and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every policy set was tried.
 * @returns {Promise<PolicySetSkeleton[]>} The imported policy sets
 */
export async function importPolicySets({
  importData,
  options = { deps: true, prereqs: false },
  resultCallback = void 0,
  state,
}: {
  importData: PolicySetExportInterface;
  options?: PolicySetImportOptions;
  resultCallback?: ResultCallback<PolicySetSkeleton>;
  state: State;
}): Promise<PolicySetSkeleton[]> {
  const response: PolicySetSkeleton[] = [];
  const errors = [];
  for (const id of Object.keys(importData.policyset)) {
    // the errors of this policy set: with a callback they are reported as one error that names the policy set
    const policySetErrors: Error[] = [];
    let written = false;
    let updated: PolicySetSkeleton | null = null;
    try {
      const policySetData = importData.policyset[id];
      delete policySetData._rev;
      if (options.prereqs) {
        try {
          await importPolicySetPrerequisites({
            policySetData,
            exportData: importData,
            state,
          });
        } catch (error) {
          policySetErrors.push(error);
        }
      }
      try {
        updated = await updateRemote({
          data: policySetData,
          type: 'policy set',
          readFn: async () =>
            await readPolicySet({ policySetName: policySetData.name, state }),
          updateFn: async () =>
            await _updatePolicySet({ policySetData, state }),
          createFn: async () =>
            await _createPolicySet({ policySetData, state }),
          state,
        });
        written = true;
      } catch (error) {
        policySetErrors.push(error);
      }
      if (options.deps) {
        try {
          await importPolicySetDependencies({
            policySetData,
            exportData: importData,
            state,
          });
        } catch (error) {
          policySetErrors.push(error);
        }
      }
    } catch (error) {
      policySetErrors.push(error);
    }
    if (!resultCallback) {
      if (written) response.push(updated);
      errors.push(...policySetErrors);
    } else if (policySetErrors.length > 0) {
      resultCallback(
        new FrodoError(
          `Error importing ${getCurrentRealmName(state) + ' realm'} policy set ${id}`,
          policySetErrors
        )
      );
    } else {
      response.push(updated);
      resultCallback(undefined, updated ?? importData.policyset[id]);
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} policy sets`,
      errors
    );
  }
  return response.filter((p) => p);
}

// ── The authorization policies as a file set ────────────────────────────────────────────────────────────────────────
//
// One configuration type, owned by the policy sets, that holds three things of every realm: the policy sets, their policies and
// the resource types that the policies use. Below `realms/<realm folder>/authorization` there is one folder for each policy set,
// `policy-sets/<set name>/`, which holds the set, `<set name>.json`, and its policies, `policies/<policy name>.json`, and one
// file for each resource type, `resource-types/<resource type name>.json`. A push writes the resource types first, because a set
// and a policy name the uuid of a resource type, then the sets, because a policy names its set, then the policies.

/**
 * The authorization policies in the registry of the configuration types. The type is dynamic and is visited by realm. Its
 * `importOrder` is 1000 plus its `exportOrder`, as for every type that is not static. The type exists on every deployment.
 */
export const policySetsConfigType: ConfigTypeDescriptor = {
  key: 'authz-policies',
  scope: 'realm',
  isStatic: false,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 40,
  importOrder: 1040,
  volume: 'bounded',
  pull: pullPolicySetsConfig,
  push: pushPolicySetsConfig,
};

/** What a pull read of one realm: the objects as the tenant answered them, and what it could not read. */
type PolicySetsOfRealm = {
  /** The realm, as the state names it. */
  realm: string;
  /** The policy sets that were read, one entry for each. */
  policySets: unknown[];
  /** The policies of those sets. */
  policies: unknown[];
  /** The resource types that the policies use, each read once. */
  resourceTypes: unknown[];
  /** The resource types that could not be read: their uuid, and the words of the status of the answer. */
  unreadTypes?: Map<string, string>;
  /** What was asked for and could not be read; the id names the folder of the sort of the object. */
  failed?: RealmObjectFailure[];
};

/** The files of one realm of a file set, read for a push or a merge: one result for each file of each of the three sorts. */
type PolicySetsFiles = {
  realm: string;
  realmFolder?: string;
  resourceTypes: ListRead[];
  policySets: ListRead[];
  policies: ListRead[];
  /** The names of a selection that no file of the realm holds, or that are not one name, and why. */
  missing?: { id: string; error: FrodoError }[];
  /** Why the realm could not be read at all: it is not the name of a realm. */
  error?: FrodoError;
};

/** Why a selection is refused: a fixed sentence, which holds nothing of what the caller gave. */
const SELECTION_REFUSED =
  'the selection is not an object that holds a list of policy set names for each realm';

/**
 * The names of the policy sets that a pull or a push was asked for, for each realm, copied once from the selection of the
 * caller. Only what the selection holds as plain values of its own is read: a getter, a list with a hole, an entry that is no
 * text and a value that cannot be read are refused. A realm whose list is `undefined` is left out.
 */
function namesOfSelection(select: unknown): Map<string, string[]> | undefined {
  try {
    if (!isEntryObject(select)) return undefined;
    const names = new Map<string, string[]>();
    for (const realm of Object.keys(select)) {
      const held = ownPlainMember(select, realm);
      if (held === null || held === undefined) return undefined;
      if (held.value === undefined) continue;
      const list = held.value;
      if (!Array.isArray(list)) return undefined;
      const length = Object.getOwnPropertyDescriptor(list, 'length')
        ?.value as number;
      const copy: string[] = [];
      for (let index = 0; index < length; index++) {
        const entry = ownPlainMember(list, String(index));
        if (!entry || typeof entry.value !== 'string') return undefined;
        copy.push(entry.value);
      }
      names.set(realm, [...new Set(copy)].sort(compareOrdinal));
    }
    return names;
  } catch {
    // a getter or a trap of the selection threw, or a revoked `Proxy` was given: what it said is not repeated
    return undefined;
  }
}

/** Why nothing is read or written for a realm whose folder another of the realms has too. */
const SHARED_FOLDER =
  'another of the realms has the same folder, or one that differs only in case, so nothing is read or written for any of them';

/**
 * The test of whether more than one of the realms has a realm folder, by what a file system takes for one name: `/` and a
 * realm named `root` have one folder, and so have folders that differ only in case. Nothing is pulled or pushed for any of
 * those realms, so which one is taken never depends on their order.
 */
function sharedFolderTest(realms: unknown[]): (folder: string) => boolean {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const realm of realms) {
    const folder =
      typeof realm === 'string' && realm !== Constants.DEFAULT_REALM_KEY
        ? realmFolderIfName(realm)
        : undefined;
    if (folder === undefined) continue;
    const key = sameOnAnyFileSystem(folder);
    (seen.has(key) ? shared : seen).add(key);
  }
  return (folder) => shared.has(sameOnAnyFileSystem(folder));
}

/** The realms of a selection that name at least one policy set, in the order of the names of their folders. */
function realmsOfSelection(names: Map<string, string[]>): string[] {
  const folderOf = (realm: string) => realmFolderIfName(realm) ?? realm;
  return [...names.keys()]
    .filter((realm) => names.get(realm)?.length)
    .sort((a, b) => compareOrdinal(folderOf(a), folderOf(b)));
}

/** The three steps of a push of a realm, in their order: the folder of the sort and what a message calls one of its objects. */
const PUSH_STEPS = [
  {
    member: 'resourceTypes',
    folder: 'resource-types',
    one: 'a resource type',
  },
  { member: 'policySets', folder: 'policy-sets', one: 'a policy set' },
  { member: 'policies', folder: 'policies', one: 'a policy' },
] as const;

/** Why a push with a selection leaves a file of a resource type alone that cannot be used. */
const LEFT_ALONE =
  'the file cannot be used, and every resource type that the selected policies use has a file that can, so this one is left alone';

/** The folder of the authorization policies of a realm in a file set. */
const authorizationFolderOf = (realmFolder: string): string =>
  `realms/${realmFolder}/authorization`;

/** Whether a value is an object that is not a list; a revoked `Proxy` is none. */
function isEntryObject(value: unknown): value is Record<string, unknown> {
  try {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

/**
 * A text that an object holds as a plain value of its own.
 */
function ownTextOf(holder: unknown, member: string): string | undefined {
  try {
    if (!isEntryObject(holder)) return undefined;
    const held = ownPlainMember(holder, member);
    return held && typeof held.value === 'string' && held.value !== ''
      ? held.value
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The entries of a list, each as the plain value of its own place. Only the places that exist are visited, so a list that claims
 * billions of places is not walked. A place without a value, and a value that is no list or cannot be read, give one entry that
 * is `undefined`, which the split reports: nothing is left out without a word.
 */
function entriesOf(list: unknown): unknown[] {
  try {
    if (!Array.isArray(list)) return [undefined];
    const length = Object.getOwnPropertyDescriptor(list, 'length')
      ?.value as number;
    const places = Object.keys(list).filter(
      (key) => /^(?:0|[1-9]\d*)$/.test(key) && Number(key) < length
    );
    const entries = places.map((key) => ownPlainMember(list, key)?.value);
    return places.length < length ? [...entries, undefined] : entries;
  } catch {
    return [undefined];
  }
}

/** The name that the file of an object has, or undefined when the text gives none. */
function fileNameIfAny(name: string): string | undefined {
  try {
    return nameInFolder(name);
  } catch {
    return undefined;
  }
}

/**
 * Split what was read of one realm into its files, and say what could not be written (see `pullPolicySetsConfig`). The entries
 * of each sort are taken in the order of their ids, so that the same objects give the same files whatever order the tenant
 * answered in, and of two objects with one id, or with one file, the first keeps it. A policy is written when its set is in the
 * file set and its resource type was read.
 */
function splitPolicySetsOfRealm(
  realmFolder: string,
  read: PolicySetsOfRealm
): { files: VirtualFile[]; findings: PullFinding[] } {
  const authorization = authorizationFolderOf(realmFolder);
  const files: VirtualFile[] = [];
  const findings: PullFinding[] = (read.failed ?? []).map((failed) => ({
    kind: failed.kind ?? 'unreadable',
    id: `${realmFolder}/${failed.id}`,
    message: failed.message,
  }));
  // the files that objects have, by what a file system takes for one name
  const claimed = new Map<string, string>();

  /** The entries of one sort that have an id that can be used, in the order of the ids; the others are findings. */
  const candidatesOf = (
    list: unknown[],
    idMember: string,
    folder: string
  ): { id: string; entry: Record<string, unknown> }[] => {
    const candidates: { id: string; entry: Record<string, unknown> }[] = [];
    for (const entry of entriesOf(list)) {
      const id = ownTextOf(entry, idMember);
      if (id === undefined) {
        findings.push({
          kind: 'unreadable',
          message: `an entry of the ${folder.replace('-', ' ')} holds no ${idMember} that is a text (in the realm ${realmFolder})`,
        });
        continue;
      }
      const refusal = refusalOfListId(id, '');
      if (refusal) {
        findings.push({
          ...refusal,
          id: `${realmFolder}/${folder}/${id}`,
        });
        continue;
      }
      candidates.push({ id, entry: entry as Record<string, unknown> });
    }
    return candidates.sort((a, b) => compareOrdinal(a.id, b.id));
  };

  /**
   * Write one object, unless an earlier object has its id or its file.
   */
  const write = ({
    id,
    findingId,
    path,
    seen,
    object,
  }: {
    id: string;
    findingId: string;
    path: string;
    seen: Map<string, string>;
    object: () => object;
  }): boolean => {
    const key = sameOnAnyFileSystem(path);
    const first = seen.get(id.toLowerCase()) ?? claimed.get(key);
    if (first !== undefined) {
      findings.push({
        kind: 'collision',
        id: findingId,
        firstId: first,
        message: 'its file is the file of another object',
      });
      return false;
    }
    let file: VirtualFile;
    try {
      assertFileSetPath(path);
      file = fileOfObject({
        path,
        object: object(),
        keepRev: true,
        keepModifiedProperties: true,
      });
    } catch {
      findings.push({
        kind: 'refused',
        id: findingId,
        message: 'it cannot be written to a file',
      });
      return false;
    }
    files.push(file);
    seen.set(id.toLowerCase(), findingId);
    claimed.set(key, findingId);
    return true;
  };

  const refused = (findingId: string, message: string): void => {
    findings.push({ kind: 'refused', id: findingId, message });
  };

  // the resource types: a type is used by name in its file, and by uuid by a set and a policy
  const readTypes = new Set<string>();
  const seenTypes = new Map<string, string>();
  for (const { id, entry } of candidatesOf(
    read.resourceTypes,
    'uuid',
    'resource-types'
  )) {
    readTypes.add(id);
    const findingId = `${realmFolder}/resource-types/${id}`;
    const name = ownTextOf(entry, 'name');
    const fileName = name === undefined ? undefined : fileNameIfAny(name);
    if (fileName === undefined) {
      refused(findingId, 'it has no name that a file can have');
      continue;
    }
    write({
      id,
      findingId,
      path: `${authorization}/resource-types/${fileName}.json`,
      seen: seenTypes,
      object: () => ({ ...entry, _id: id }),
    });
  }

  // the policy sets: the folder of a set is its name
  const folderOfSet = new Map<string, string>();
  const seenSets = new Map<string, string>();
  for (const { id, entry } of candidatesOf(
    read.policySets,
    'name',
    'policy-sets'
  )) {
    const findingId = `${realmFolder}/policy-sets/${id}`;
    const folder = fileNameIfAny(id);
    if (folder === undefined) {
      refused(findingId, 'it has no name that a file can have');
      continue;
    }
    const written = write({
      id,
      findingId,
      path: `${authorization}/policy-sets/${folder}/${folder}.json`,
      seen: seenSets,
      object: () => ({ ...entry, _id: id }),
    });
    if (written) folderOfSet.set(id, folder);
  }

  // the policies: in the folder of the set that they name, when their resource type was read
  const seenPolicies = new Map<string, string>();
  for (const { id, entry } of candidatesOf(read.policies, 'name', 'policies')) {
    const findingId = `${realmFolder}/policies/${id}`;
    const setName = ownTextOf(entry, 'applicationName');
    const folder = setName === undefined ? undefined : folderOfSet.get(setName);
    if (folder === undefined) {
      findings.push({
        kind: 'unreadable',
        id: findingId,
        message: 'its policy set is not in the file set',
      });
      continue;
    }
    const uuid = ownTextOf(entry, 'resourceTypeUuid');
    if (uuid === undefined || refusalOfListId(uuid, '') !== undefined) {
      refused(findingId, 'it names no resource type that can be read');
      continue;
    }
    if (!readTypes.has(uuid)) {
      findings.push({
        kind: 'unreadable',
        id: findingId,
        message: `its resource type could not be read from the tenant${read.unreadTypes?.get(uuid) ?? ''}`,
      });
      continue;
    }
    const fileName = fileNameIfAny(id);
    if (fileName === undefined) {
      refused(findingId, 'it has no name that a file can have');
      continue;
    }
    write({
      id,
      findingId,
      path: `${authorization}/policy-sets/${folder}/policies/${fileName}.json`,
      seen: seenPolicies,
      object: () => entry,
    });
  }

  findings.sort(
    (a, b) =>
      compareOrdinal(a.id ?? '', b.id ?? '') ||
      compareOrdinal(a.message, b.message)
  );
  return { files, findings };
}

/**
 * Split what the tenant answered, realm by realm, into the file set of `pullPolicySetsConfig`, and say what could not be written.
 * Pure: it reads no tenant and no file, and prints nothing. The answers are not changed. A realm that is not a name is a finding
 * and leaves nothing, and so is every realm whose folder another of the realms has too (see `sharedFolderTest`). The file set
 * owns the folders `policy-sets` and `resource-types` of each realm that has no finding.
 * @param {PolicySetsOfRealm[]} realms what was read, realm by realm
 * @returns {PullResult} the file set, and the findings, realm by realm
 */
export function splitPolicySetsConfig({
  realms,
}: {
  realms: PolicySetsOfRealm[];
}): PullResult {
  const files: VirtualFile[] = [];
  const ownedFolders: string[] = [];
  const findings: PullFinding[] = [];
  const isShared = sharedFolderTest(realms.map((read) => read.realm));
  for (const read of realms) {
    const realmFolder = realmFolderIfName(read.realm);
    if (
      realmFolder === undefined ||
      read.realm === Constants.DEFAULT_REALM_KEY
    ) {
      findings.push(notARealm(read.realm));
      continue;
    }
    if (isShared(realmFolder)) {
      findings.push({
        kind: 'refused',
        id: realmFolder,
        message: SHARED_FOLDER,
      });
      continue;
    }
    const split = splitPolicySetsOfRealm(realmFolder, read);
    files.push(...split.files);
    findings.push(...split.findings);
    if (split.findings.length === 0) {
      const authorization = authorizationFolderOf(realmFolder);
      ownedFolders.push(
        `${authorization}/policy-sets`,
        `${authorization}/resource-types`
      );
    }
  }
  return { fileSet: buildFileSet({ files, ownedFolders }), findings };
}

/** The finding for a realm that is not the name of a realm; it holds the realm as its id when that is a text. */
function notARealm(realm: unknown): PullFinding {
  return {
    kind: 'refused',
    ...(typeof realm === 'string' ? { id: realm } : {}),
    message: 'it is not the name of a realm: a request is never sent for it',
  };
}

/**
 * Read the policy sets of one realm, their policies and the resource types that the policies use (see `pullPolicySetsConfig`).
 * The state is set to the realm.
 */
async function readPolicySetsOfRealm({
  realm,
  names,
  state,
}: {
  realm: string;
  names?: string[];
  state: State;
}): Promise<PolicySetsOfRealm> {
  const read: PolicySetsOfRealm = {
    realm,
    policySets: [],
    policies: [],
    resourceTypes: [],
    unreadTypes: new Map(),
    failed: [],
  };
  let wanted = names;
  if (wanted === undefined) {
    const listed = new Set<string>();
    for (const entry of itemsOfPage<unknown>(
      await _getPolicySets({ state }),
      'policy sets'
    )) {
      const name = ownTextOf(entry, 'name');
      // an entry without a name is nothing that can be asked for: the split reports it
      if (name === undefined) read.policySets.push(entry);
      else listed.add(name);
    }
    wanted = [...listed].sort(compareOrdinal);
  }
  const askedTypes = new Set<string>();
  for (const name of wanted) {
    const id = `policy-sets/${name}`;
    const refusal = refusalOfListId(name, '');
    if (refusal) {
      read.failed.push({ kind: 'refused', id, message: refusal.message });
      continue;
    }
    let policySet: unknown;
    try {
      policySet = await readPolicySet({ policySetName: name, state });
    } catch (error) {
      read.failed.push({
        id,
        message: `it could not be read from the tenant${statusWords(error)}`,
      });
      continue;
    }
    if (ownTextOf(policySet, 'name') !== name) {
      read.failed.push({
        id,
        message: 'the tenant answered with a policy set of another name',
      });
      continue;
    }
    read.policySets.push(policySet);
    let policies: unknown[];
    try {
      policies = itemsOfPage<unknown>(
        await _getPoliciesByPolicySet({ policySetId: name, state }),
        'policies'
      );
    } catch (error) {
      read.failed.push({
        id,
        message: `its policies could not be read from the tenant${statusWords(error)}`,
      });
      continue;
    }
    for (const policy of policies) {
      read.policies.push(policy);
      const uuid = ownTextOf(policy, 'resourceTypeUuid');
      if (
        uuid === undefined ||
        askedTypes.has(uuid) ||
        refusalOfListId(uuid, '') !== undefined
      ) {
        continue;
      }
      askedTypes.add(uuid);
      try {
        read.resourceTypes.push(
          await readResourceType({ resourceTypeUuid: uuid, state })
        );
      } catch (error) {
        read.unreadTypes.set(uuid, statusWords(error));
      }
    }
  }
  return read;
}

/**
 * Pull the authorization policies: for every realm that is visited, read the policy sets, their policies and the resource types
 * that the policies use (in the realm), and split them (`splitPolicySetsConfig`). A realm whose sets cannot be listed is the
 * finding of the realm and leaves no file and no owned folder: an empty file set would own the folders, and a caller that cleans
 * an owned folder would remove what it holds. The root realm is visited on every deployment type.
 * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {Record<string, string[]>} select Optional. The names of the sets to read, for each realm (see the facade method `pullPolicySetsConfig`). It counts only when the options hold it themselves
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullPolicySetsConfig(options: {
  realm?: string;
  select?: Record<string, string[]>;
  state: State;
}): Promise<PullResult> {
  const { realm, state } = options;
  // the selection is checked first: one that is refused is the whole answer, and nothing is sent
  const select = selectionOf(options);
  const names = select === undefined ? undefined : namesOfSelection(select);
  if (select !== undefined && names === undefined) {
    return {
      fileSet: buildFileSet({ files: [], ownedFolders: [] }),
      findings: [{ kind: 'refused', message: SELECTION_REFUSED }],
    };
  }
  let visits: unknown[];
  if (realm && realm !== Constants.DEFAULT_REALM_KEY) {
    visits = names === undefined || names.get(realm)?.length ? [realm] : [];
  } else if (names !== undefined) {
    visits = realmsOfSelection(names);
  } else {
    try {
      visits = (await getRealms({ state })).map((entry) => ownNameOf(entry));
    } catch (error) {
      return {
        fileSet: buildFileSet({ files: [], ownedFolders: [] }),
        findings: [
          {
            kind: 'unreadable',
            id: 'realms',
            message: `the list of realms could not be read${statusWords(error)}`,
          },
        ],
      };
    }
  }
  const realms: PolicySetsOfRealm[] = [];
  const findings: PullFinding[] = [];
  const isShared = sharedFolderTest(visits);
  for (const visit of visits) {
    const realmFolder =
      typeof visit === 'string' ? realmFolderIfName(visit) : undefined;
    if (realmFolder === undefined || visit === Constants.DEFAULT_REALM_KEY) {
      findings.push(notARealm(visit));
      continue;
    }
    if (isShared(realmFolder)) {
      findings.push({
        kind: 'refused',
        id: realmFolder,
        message: SHARED_FOLDER,
      });
      continue;
    }
    try {
      realms.push(
        await inRealm({
          realm: visit as string,
          state,
          work: () =>
            readPolicySetsOfRealm({
              realm: visit as string,
              names: names?.get(visit as string),
              state,
            }),
        })
      );
    } catch (error) {
      findings.push({
        kind: 'unreadable',
        id: realmFolder,
        message: `the policy sets of the realm could not be read from the tenant${statusWords(error)}`,
      });
    }
  }
  const split = splitPolicySetsConfig({ realms });
  return {
    // a selection says nothing about what the tenant no longer has, so the set owns no folder
    fileSet:
      names === undefined
        ? split.fileSet
        : { ...split.fileSet, ownedFolders: [] },
    findings: [...findings, ...split.findings],
  };
}

/** A file, or a folder, that cannot be used: its path for an id, and why. */
const failedRead = (path: string, error: unknown): ListRead => ({
  id: path,
  path,
  error: error instanceof Error ? error : new Error(String(error)),
});

/** The direct children of a folder of the file set; none for a folder that does not exist. */
async function listedIn(
  reader: FileSetReader,
  folder: string
): Promise<FileSetEntry[]> {
  try {
    return (await reader.listDirectory(folder)) ?? [];
  } catch (error) {
    // the error of a reader on a remote store holds its request, with its headers and its body
    throw new FrodoError(
      `Error listing the folder ${folder}`,
      withoutRequest(error)
    );
  }
}

/**
 * The path of a file or a folder that a reader listed, or an error when its name is not one name: a name such as `../x.json`
 * would lead the reader out of the folder, and it is never asked for it.
 */
function listedPath(folder: string, name: string): string {
  const path = `${folder}/${name}`;
  try {
    if (!isOneSafeSegment(name)) throw new Error('not one name');
    assertFileSetPath(path);
  } catch {
    throw new FrodoError(
      `The reader listed an entry of the folder ${folder} whose name is not one name: "${shownInMessage(name)}".`
    );
  }
  return path;
}

/**
 * The object that a file of the type holds, with its placeholders filled. A value inside a string is the content of that string
 * and cannot close it, but a placeholder can still make the name of a member, and so give the file the member that names the
 * object a second time, and a push would write another object than the file names. That member therefore has to be in the text
 * of the file as it is written, without a placeholder, and be the same after the fill. No message holds a value of the file.
 */
async function objectOfFile({
  reader,
  path,
  member,
  state,
}: {
  reader: FileSetReader;
  path: string;
  member: 'uuid' | 'name';
  state: State;
}): Promise<{ id: string; data: Record<string, unknown> }> {
  // the text as the file holds it, kept for the check of the member below, while the file is read and filled as every file is
  let text = '';
  const watching: FileSetReader = {
    listDirectory: (folder) => reader.listDirectory(folder),
    async readFile(name) {
      const read = await reader.readFile(name);
      text = read as string;
      return read;
    },
  };
  const content: unknown = await readFileSetJson({
    reader: watching,
    path,
    state,
  });
  if (content === undefined) {
    throw new FrodoError(`The file ${path} does not exist.`);
  }
  let written: string | undefined;
  let isWrittenJson = true;
  try {
    written = ownTextOf(JSON.parse(text), member);
  } catch {
    isWrittenJson = false;
  }
  if (!isEntryObject(content)) {
    throw new FrodoError(`The file ${path} does not hold a JSON object.`);
  }
  if (!isWrittenJson) {
    throw new FrodoError(
      `The file ${path} is not JSON until its placeholders are filled, so its ${member} cannot be checked.`
    );
  }
  const id = ownTextOf(content, member);
  if (id === undefined) {
    throw new FrodoError(`The file ${path} holds no ${member} that is a text.`);
  }
  if (written?.includes('${') || id !== written) {
    throw new FrodoError(
      `The file ${path} holds a ${member} that its placeholders write or change, which a ${member} never does.`
    );
  }
  if (refusalOfListId(id, '') !== undefined) {
    throw new FrodoError(
      `The file ${path} holds a ${member} that is not one name.`
    );
  }
  return { id, data: content };
}

/** Refuse each later file that holds the id of an earlier one, also in another case: a server takes the two for one object. */
function refuseRepeated(
  reads: ListRead[],
  member: 'uuid' | 'name'
): ListRead[] {
  const first = new Map<string, string>();
  return reads.map((read) => {
    if (ownMemberOf(read, 'object') === undefined) return read;
    const key = read.id.toLowerCase();
    const earlier = first.get(key);
    if (earlier === undefined) {
      first.set(key, read.path);
      return read;
    }
    return failedRead(
      read.path,
      new FrodoError(
        `The file ${read.path} holds the same ${member} as the file ${earlier}, or one that differs from it only in case, which the server takes for one object: it is not pushed.`
      )
    );
  });
}

/**
 * Read the `.json` files of a folder, in the order of their names, each as a result with its object or with why it cannot be
 * used. A folder that does not exist has none, and a folder that cannot be listed is one result with that error.
 */
async function readsOfFolder({
  reader,
  folder,
  member,
  state,
  objectToWrite,
}: {
  reader: FileSetReader;
  folder: string;
  member: 'uuid' | 'name';
  state: State;
  objectToWrite: (
    id: string,
    data: Record<string, unknown>
  ) => Record<string, unknown>;
}): Promise<ListRead[]> {
  let names: string[];
  try {
    names = (await listedIn(reader, folder))
      .filter((entry) => !entry.isDirectory && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort(compareOrdinal);
  } catch (error) {
    return [failedRead(folder, error)];
  }
  const reads: ListRead[] = [];
  for (const name of names) {
    let path = `${folder}/${name}`;
    try {
      path = listedPath(folder, name);
      const { id, data } = await objectOfFile({
        reader,
        path,
        member,
        state,
      });
      reads.push({ id, path, object: objectToWrite(id, data) });
    } catch (error) {
      reads.push(failedRead(path, error));
    }
  }
  return reads;
}

/**
 * The files of the resource types that a push with a selection uses: those that the policies of the selected sets use and those
 * that the selected sets list. A file that cannot be used may hold any of them: it is left alone when every type that a policy
 * uses has a file that can be used.
 */
function typesOfSelection(
  reads: ListRead[],
  policySets: ListRead[],
  policies: ListRead[]
): ListRead[] {
  const used = new Set(
    policies.map((read) =>
      ownTextOf(ownMemberOf(read, 'object'), 'resourceTypeUuid')
    )
  );
  used.delete(undefined);
  const listed = new Set(
    policySets.flatMap((read) => {
      const object = ownMemberOf(read, 'object');
      return object === undefined
        ? []
        : entriesOf(ownMemberOf(object as object, 'resourceTypeUuids'));
    })
  );
  const kept = reads.filter(
    (read) =>
      ownMemberOf(read, 'object') === undefined ||
      used.has(read.id) ||
      listed.has(read.id)
  );
  const complete = [...used].every((uuid) =>
    kept.some(
      (read) => ownMemberOf(read, 'object') !== undefined && read.id === uuid
    )
  );
  return kept.map((read) =>
    complete && ownMemberOf(read, 'object') === undefined
      ? { ...read, skipped: LEFT_ALONE }
      : read
  );
}

/**
 * The files of one realm: its resource types, and for every folder of a policy set the file of the set and the files of its
 * policies. A set lies in the folder of its name, and a policy in the folder of the set that its `applicationName` names: a
 * file that does not is one that cannot be used. With names, only the folders of those sets are read, and of the resource types
 * only those that the selected sets and their policies use (see {@link typesOfSelection}).
 */
async function readPolicySetFilesOfRealm({
  reader,
  realm,
  realmFolder,
  names,
  state,
}: {
  reader: FileSetReader;
  realm: string;
  realmFolder: string;
  names?: string[];
  state: State;
}): Promise<PolicySetsFiles> {
  const authorization = authorizationFolderOf(realmFolder);
  const resourceTypes = await readsOfFolder({
    reader,
    folder: `${authorization}/resource-types`,
    member: 'uuid',
    state,
    objectToWrite: (_id, data) => withoutOperationalAttributes(data),
  });
  const policySets: ListRead[] = [];
  const policies: ListRead[] = [];
  const setsFolder = `${authorization}/policy-sets`;
  let folders: string[] = [];
  try {
    folders = (await listedIn(reader, setsFolder))
      .filter((entry) => entry.isDirectory)
      .map((entry) => entry.name)
      .sort(compareOrdinal);
  } catch (error) {
    policySets.push(failedRead(setsFolder, error));
  }
  const missing: { id: string; error: FrodoError }[] = [];
  if (names !== undefined) {
    // the folder of each selected set: the folder that a pull writes it to
    const wanted = new Set<string>();
    for (const name of names) {
      const id = `${realmFolder}/policy-sets/${name}`;
      const folder =
        refusalOfListId(name, '') === undefined
          ? fileNameIfAny(name)
          : undefined;
      if (folder === undefined) {
        missing.push({
          id,
          error: new FrodoError(
            'It is not the name of a policy set: a request is never sent for it.'
          ),
        });
      } else if (!folders.includes(folder)) {
        missing.push({
          id,
          error: new FrodoError(
            'No file of the realm holds the policy set that was selected.'
          ),
        });
      } else {
        wanted.add(folder);
      }
    }
    folders = folders.filter((folder) => wanted.has(folder));
  }
  for (const folder of folders) {
    let setFolder = `${setsFolder}/${folder}`;
    try {
      setFolder = listedPath(setsFolder, folder);
    } catch (error) {
      policySets.push(failedRead(setFolder, error));
      continue;
    }
    const path = `${setFolder}/${folder}.json`;
    try {
      const { id, data } = await objectOfFile({
        reader,
        path,
        member: 'name',
        state,
      });
      if (nameInFolder(id) !== folder) {
        throw new FrodoError(
          `The file ${path} holds the name of another folder than the one that it lies in.`
        );
      }
      policySets.push({ id, path, object: withoutOperationalAttributes(data) });
    } catch (error) {
      policySets.push(failedRead(path, error));
    }
    const ofSet = await readsOfFolder({
      reader,
      folder: `${setFolder}/policies`,
      member: 'name',
      state,
      objectToWrite: (id, data) => ({
        ...withoutOperationalAttributes(data),
        // the write of a policy takes its id from the object, which is its name
        _id: id,
      }),
    });
    policies.push(
      ...ofSet.map((read) => {
        const object = ownMemberOf(read, 'object');
        if (object === undefined) return read;
        const setName = ownTextOf(object, 'applicationName');
        return setName !== undefined && fileNameIfAny(setName) === folder
          ? read
          : failedRead(
              read.path,
              new FrodoError(
                `The file ${read.path} does not name the policy set of its folder in applicationName.`
              )
            );
      })
    );
  }
  return {
    realm,
    realmFolder,
    resourceTypes: refuseRepeated(
      names === undefined
        ? resourceTypes
        : typesOfSelection(resourceTypes, policySets, policies),
      'uuid'
    ),
    policySets: refuseRepeated(policySets, 'name'),
    policies: refuseRepeated(policies, 'name'),
    missing,
  };
}

/**
 * Merge a file set back into the objects of every realm that it has a folder for (the folders below `realms`, in the order of
 * their names), or of one realm. Pure but for what the reader reads: only the folders of the type are listed, and only their
 * `.json` files are read. A file that cannot be used is a result of its own with its path for an id and the error (see
 * `pushPolicySetsConfig` for the rules); a realm that is not a name, and every realm whose folder another of the realms has
 * too, has the error and nothing is listed for it. With a
 * selection the realms are those that it names, and only the folders of the selected sets are read.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; every realm that the file set has a folder for when it is left out
 * @param {Record<string, string[]>} select Optional. The names of the sets to read, for each realm (see the facade method `pushPolicySetsConfig`). It counts only when the options hold it themselves
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<PolicySetsFiles[]>} the files of each realm
 * @throws {FrodoError} if the reader cannot list the folder `realms`, or the selection is refused
 */
export async function mergePolicySetsConfig(options: {
  reader: FileSetReader;
  realm?: string;
  select?: Record<string, string[]>;
  state: State;
}): Promise<PolicySetsFiles[]> {
  const { reader, realm, state } = options;
  // a selection that is refused throws before a folder is listed or a file is read
  const select = selectionOf(options);
  const names = select === undefined ? undefined : namesOfSelection(select);
  if (select !== undefined && names === undefined) {
    throw new FrodoError(
      `${SELECTION_REFUSED[0].toUpperCase()}${SELECTION_REFUSED.slice(1)}.`
    );
  }
  let visits: string[];
  if (realm && realm !== Constants.DEFAULT_REALM_KEY) {
    visits = names === undefined || names.get(realm)?.length ? [realm] : [];
  } else {
    visits =
      names === undefined
        ? await realmsOfTree(reader, 'folder-name')
        : realmsOfSelection(names);
  }
  const results: PolicySetsFiles[] = [];
  const unread = (realm: string, why: string, realmFolder?: string) => ({
    realm,
    realmFolder,
    resourceTypes: [],
    policySets: [],
    policies: [],
    error: new FrodoError(why),
  });
  const isShared = sharedFolderTest(visits);
  for (const visit of visits) {
    const realmFolder = realmFolderIfName(visit);
    if (realmFolder === undefined || visit === Constants.DEFAULT_REALM_KEY) {
      results.push(
        unread(
          visit,
          'It is not the name of a realm: a request is never sent for it.'
        )
      );
      continue;
    }
    if (isShared(realmFolder)) {
      results.push(
        unread(
          visit,
          `${SHARED_FOLDER[0].toUpperCase()}${SHARED_FOLDER.slice(1)}.`,
          realmFolder
        )
      );
      continue;
    }
    results.push(
      await readPolicySetFilesOfRealm({
        reader,
        realm: visit,
        realmFolder,
        names: names?.get(visit),
        state,
      })
    );
  }
  return results;
}

/**
 * Push the authorization policies: merge the files of every realm (`mergePolicySetsConfig`) and write the resource types, the
 * policy sets and the policies of each realm, one after the other, with `importResourceType`, `importPolicySet` and
 * `importPolicy`. When an object of one of the three steps of a realm fails, the later steps of the realm are not tried (see the
 * facade method `pushPolicySetsConfig`). The push takes no result callback: the outcomes say how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
 * @param {Record<string, string[]>} select Optional. The names of the sets to push, for each realm (see the facade method `pushPolicySetsConfig`). It counts only when the options hold it themselves
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file
 * @throws {FrodoError} if the reader cannot list the folder `realms`, or the selection is refused
 */
export async function pushPolicySetsConfig(options: {
  reader: FileSetReader;
  realm?: string;
  select?: Record<string, string[]>;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const { reader, realm, state } = options;
  const outcomes: PushOutcome[] = [];
  for (const files of await mergePolicySetsConfig({
    reader,
    realm,
    select: selectionOf(options) as Record<string, string[]> | undefined,
    state,
  })) {
    const unusable = ownMemberOf(files, 'error') as FrodoError | undefined;
    if (unusable !== undefined) {
      outcomes.push({
        id: files.realmFolder ?? files.realm,
        error: unusable,
      });
      continue;
    }
    const ofRealm = await inRealm({
      realm: files.realm,
      state,
      work: async () => {
        // a selected set that no file holds is an outcome of its own, and it stops nothing
        const done: PushOutcome[] = [...(files.missing ?? [])];
        // what failed in an earlier step of the realm, which stops the later ones
        let failed: string | undefined;
        for (const { member, folder, one } of PUSH_STEPS) {
          const stopped = failed;
          const ran = await runPerObject({
            objects: files[member]
              .filter((read) => skippedOf(read) === undefined)
              .map((read) => ({
                id:
                  ownMemberOf(read, 'object') === undefined
                    ? read.path
                    : `${files.realmFolder}/${folder}/${read.id}`,
                read,
              })),
            work: async ({ object }) => {
              const { read } = object;
              const error = ownMemberOf(read, 'error');
              if (error !== undefined) throw error;
              if (stopped !== undefined) {
                throw new FrodoError(
                  `It was not pushed: ${stopped} of its realm could not be pushed.`
                );
              }
              const data = ownMemberOf(read, 'object') as Record<
                string,
                unknown
              >;
              try {
                await assertEsvPlaceholdersInDataBeforeWrite({
                  data,
                  fromFiles: true,
                  state,
                });
                // the functions that import one object read it first and write it when it differs
                if (member === 'resourceTypes') {
                  await importResourceType({
                    resourceTypeUuid: read.id,
                    importData: {
                      resourcetype: { [read.id]: data },
                    } as unknown as ResourceTypeExportInterface,
                    state,
                  });
                } else if (member === 'policySets') {
                  await importPolicySet({
                    policySetName: read.id,
                    importData: {
                      policyset: { [read.id]: data },
                    } as unknown as PolicySetExportInterface,
                    options: { deps: false, prereqs: false },
                    state,
                  });
                } else {
                  await importPolicy({
                    policyId: read.id,
                    importData: {
                      policy: { [read.id]: data },
                    } as unknown as PolicyExportInterface,
                    options: { deps: false, prereqs: false },
                    state,
                  });
                }
              } catch (failure) {
                // the request that failed holds its headers, which hold the bearer token
                throw withoutRequest(failure);
              }
            },
          });
          if (
            failed === undefined &&
            ran.some((outcome) => ownMemberOf(outcome, 'error') !== undefined)
          ) {
            failed = one;
          }
          // a file that is left alone has its outcome here, among the others of its step, and nothing is done for it
          let next = 0;
          done.push(
            ...files[member].map((read) => {
              const skipped = skippedOf(read);
              return skipped === undefined
                ? ran[next++]
                : { id: read.path, skipped };
            })
          );
        }
        return done;
      },
    });
    outcomes.push(...ofRealm);
  }
  return outcomes;
}
