import {
  deletePolicy as _deletePolicy,
  getPolicies as _getPolicies,
  getPoliciesByPolicySet as _getPoliciesByPolicySet,
  getPolicy as _getPolicy,
  putPolicy as _putPolicy,
  type PolicyCondition,
  type PolicySkeleton,
} from '../api/PoliciesApi';
import { type PolicySetSkeleton } from '../api/PolicySetApi';
import {
  getResourceType,
  type ResourceTypeSkeleton,
} from '../api/ResourceTypesApi';
import { type ScriptSkeleton } from '../api/ScriptApi';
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
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { FrodoError, isNotFoundError } from './FrodoError';
import { assertRequestSegment } from './internal/RequestPathIds';
import { type ExportMetaData, type ResultCallback } from './OpsTypes';
import { readPolicySet, updatePolicySet } from './PolicySetOps';
import { updateResourceType } from './ResourceTypeOps';
import { readScript, updateScript } from './ScriptOps';

export type Policy = {
  /**
   * Create policy export template
   */
  createPolicyExportTemplate(): PolicyExportInterface;
  /**
   * Read all policies
   * @returns {Promise<PolicySkeleton>} a promise that resolves to an array of policy set objects
   */
  readPolicies(): Promise<PolicySkeleton[]>;
  /**
   * Get policies by policy set
   * @param {string} policySetId policy set id/name
   * @returns {Promise<PolicySkeleton[]>} a promise resolving to an array of policy objects
   */
  readPoliciesByPolicySet(policySetId: string): Promise<PolicySkeleton[]>;
  /**
   * Get policy
   * @param {string} policyId policy id/name
   * @returns {Promise<PolicySkeleton>} promise resolving to a policy object
   */
  readPolicy(policyId: string): Promise<PolicySkeleton>;
  /**
   * Update or create policy
   * @param {string} policyId policy id/name
   * @param {PolicySkeleton} policyData policy object
   * @returns {Promise<PolicySkeleton>} promise resolving to a policy object
   */
  createPolicy(
    policyId: string,
    policyData: PolicySkeleton
  ): Promise<PolicySkeleton>;
  /**
   * Update or create policy
   * @param {string} policyId policy id/name
   * @param {PolicySkeleton} policyData policy object
   * @returns {Promise<PolicySkeleton | null>} promise resolving to a policy object if an update is made, or null if no update is made
   */
  updatePolicy(
    policyId: string,
    policyData: PolicySkeleton
  ): Promise<PolicySkeleton | null>;
  /**
   * Delete policy
   * @param {string} policyId policy id/name
   * @returns {Promise<PolicySkeleton>} promise resolving to a policy object
   * @throws {FrodoError} If the policy id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank). Nothing is requested then.
   */
  deletePolicy(policyId: string): Promise<any>;
  /**
   * Export policy
   * @param {string} policyId policy id/name
   * @param {PolicyExportOptions} options export options
   * @returns {Promise<PolicyExportInterface>} a promise that resolves to a PolicyExportInterface object
   */
  exportPolicy(
    policyId: string,
    options?: PolicyExportOptions
  ): Promise<PolicyExportInterface>;
  /**
   * Export policies
   * @param {PolicyExportOptions} options export options
   * @param {ResultCallback<PolicySkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every policy is passed to it as it happens: a policy that was exported completely as the policy, a policy whose prerequisites or dependencies could not be exported as an error that names the policy and carries the causes. Such a policy is left out of the export and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every policy was tried. Failing to read the policies always throws.
   * @returns {Promise<PolicyExportInterface>} a promise that resolves to an PolicyExportInterface object
   */
  exportPolicies(
    options?: PolicyExportOptions,
    resultCallback?: ResultCallback<PolicySkeleton>
  ): Promise<PolicyExportInterface>;
  /**
   * Export policies by policy set
   * @param {string} policySetName policy set id/name
   * @param {PolicyExportOptions} options export options
   * @param {ResultCallback<PolicySkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every policy is passed to it as it happens: a policy that was exported completely as the policy, a policy whose prerequisites or dependencies could not be exported as an error that names the policy and carries the causes. Such a policy is left out of the export and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every policy was tried. Failing to read the policies of the policy set always throws.
   * @returns {Promise<PolicyExportInterface>} a promise that resolves to an PolicyExportInterface object
   */
  exportPoliciesByPolicySet(
    policySetName: string,
    options?: PolicyExportOptions,
    resultCallback?: ResultCallback<PolicySkeleton>
  ): Promise<PolicyExportInterface>;
  /**
   * Import policy by id
   * @param {string} policyId policy id
   * @param {PolicyExportInterface} importData import data
   * @param {PolicyImportOptions} options import options
   * @returns {Promise<PolicySkeleton>} imported policy object, or null if no update is made
   */
  importPolicy(
    policyId: string,
    importData: PolicyExportInterface,
    options?: PolicyImportOptions
  ): Promise<PolicySkeleton | null>;
  /**
   * Import first policy
   * @param {PolicyExportInterface} importData import data
   * @param {PolicyImportOptions} options import options
   * @returns {Promise<PolicySkeleton | null>} imported policy object, or null if no update is made
   */
  importFirstPolicy(
    importData: PolicyExportInterface,
    options?: PolicyImportOptions
  ): Promise<PolicySkeleton | null>;
  /**
   * Import policies
   * @param {PolicyExportInterface} importData import data
   * @param {PolicyImportOptions} options import options
   * @param {ResultCallback<PolicySkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every policy is passed to it once, as it happens: a policy that was imported completely as the policy (a policy that needed no update as it is in the import data), a policy that could not be imported, or whose prerequisites or dependencies could not be imported, as one error that names the policy and carries the causes. Such a policy is not part of the result and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every policy was tried.
   * @returns {Promise<PolicySkeleton[]>} array of imported policy objects
   */
  importPolicies(
    importData: PolicyExportInterface,
    options?: PolicyImportOptions,
    resultCallback?: ResultCallback<PolicySkeleton>
  ): Promise<PolicySkeleton[]>;
};

export default (state: State): Policy => {
  return {
    createPolicyExportTemplate(): PolicyExportInterface {
      return createPolicyExportTemplate({ state });
    },
    async readPolicies(): Promise<PolicySkeleton[]> {
      return readPolicies({ state });
    },
    async readPoliciesByPolicySet(
      policySetId: string
    ): Promise<PolicySkeleton[]> {
      return readPoliciesByPolicySet({ policySetId, state });
    },
    async readPolicy(policyId: string) {
      return readPolicy({ policyId, state });
    },
    async createPolicy(policyId: string, policyData: PolicySkeleton) {
      return createPolicy({ policyId, policyData, state });
    },
    async updatePolicy(
      policyId: string,
      policyData: PolicySkeleton
    ): Promise<PolicySkeleton | null> {
      return updatePolicy({ policyId, policyData, state });
    },
    async deletePolicy(policyId: string) {
      return deletePolicy({ policyId, state });
    },
    async exportPolicy(
      policyId: string,
      options: PolicyExportOptions = {
        deps: true,
        prereqs: false,
        useStringArrays: true,
      }
    ): Promise<PolicyExportInterface> {
      return exportPolicy({ policyId, options, state });
    },
    async exportPolicies(
      options: PolicyExportOptions = {
        deps: true,
        prereqs: false,
        useStringArrays: true,
      },
      resultCallback: ResultCallback<PolicySkeleton> = void 0
    ): Promise<PolicyExportInterface> {
      return exportPolicies({ options, resultCallback, state });
    },
    async exportPoliciesByPolicySet(
      policySetName: string,
      options: PolicyExportOptions = {
        deps: true,
        prereqs: false,
        useStringArrays: true,
      },
      resultCallback: ResultCallback<PolicySkeleton> = void 0
    ): Promise<PolicyExportInterface> {
      return exportPoliciesByPolicySet({
        policySetName,
        options,
        resultCallback,
        state,
      });
    },
    async importPolicy(
      policyId: string,
      importData: PolicyExportInterface,
      options: PolicyImportOptions = { deps: true, prereqs: false }
    ): Promise<PolicySkeleton | null> {
      return importPolicy({ policyId, importData, options, state });
    },
    async importFirstPolicy(
      importData: PolicyExportInterface,
      options: PolicyImportOptions = { deps: true, prereqs: false }
    ): Promise<PolicySkeleton | null> {
      return importFirstPolicy({ importData, options, state });
    },
    async importPolicies(
      importData: PolicyExportInterface,
      options: PolicyImportOptions = { deps: true, prereqs: false },
      resultCallback: ResultCallback<PolicySkeleton> = void 0
    ): Promise<PolicySkeleton[]> {
      return importPolicies({ importData, options, resultCallback, state });
    },
  };
};

export interface PolicyExportInterface {
  meta?: ExportMetaData;
  script: Record<string, ScriptSkeleton>;
  resourcetype: Record<string, ResourceTypeSkeleton>;
  policy: Record<string, PolicySkeleton>;
  policyset: Record<string, PolicySetSkeleton>;
}

/**
 * Policy export options
 */
export interface PolicyExportOptions {
  /**
   * Include any dependencies (scripts).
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
 * Policy import options
 */
export interface PolicyImportOptions {
  /**
   * Include any dependencies (scripts).
   */
  deps: boolean;
  /**
   * Include any prerequisites (policy sets, resource types).
   */
  prereqs: boolean;
  /**
   * Import policies into different policy set
   */
  policySetName?: string;
}

/**
 * Create an empty export template
 * @returns {PolicyExportInterface} an empty export template
 */
export function createPolicyExportTemplate({
  state,
}: {
  state: State;
}): PolicyExportInterface {
  return {
    meta: getMetadata({ state }),
    script: {},
    policy: {},
    resourcetype: {},
    policyset: {},
  } as PolicyExportInterface;
}

/**
 * Get all policies
 * @returns {Promise<PolicySkeleton>} a promise that resolves to an array of policy set objects
 */
export async function readPolicies({
  state,
}: {
  state: State;
}): Promise<PolicySkeleton[]> {
  try {
    const { result } = await _getPolicies({ state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} policies`,
      error
    );
  }
}

export async function readPolicy({
  policyId,
  state,
}: {
  policyId: string;
  state: State;
}) {
  try {
    const response = await _getPolicy({ policyId, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} policy ${policyId}`,
      error
    );
  }
}

export async function deletePolicy({
  policyId,
  state,
}: {
  policyId: string;
  state: State;
}) {
  assertRequestSegment(policyId, 'policy id');
  try {
    const response = await _deletePolicy({ policyId, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} policy ${policyId}`,
      error
    );
  }
}

/**
 * Get policies by policy set
 * @param {string} policySetId policy set id/name
 * @returns {Promise<PolicySkeleton[]>} a promise resolving to an array of policy objects
 */
export async function readPoliciesByPolicySet({
  policySetId,
  state,
}: {
  policySetId: string;
  state: State;
}): Promise<PolicySkeleton[]> {
  try {
    const data = await _getPoliciesByPolicySet({ policySetId, state });
    return data.result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} policies in set ${policySetId}`,
      error
    );
  }
}

export async function createPolicy({
  policyId,
  policyData,
  state,
}: {
  policyId: string;
  policyData: PolicySkeleton;
  state: State;
}) {
  debugMessage({ message: `PolicyOps.createPolicy: start`, state });
  try {
    await _getPolicy({ policyId, state });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw new FrodoError(
        `Error checking if ${getCurrentRealmName(state) + ' realm'} policy ${policyId} already exists`,
        error
      );
    }
    try {
      const result = await _putPolicy({
        policyId,
        policyData,
        state,
      });
      debugMessage({
        message: `PolicyOps.createPolicy: end`,
        state,
      });
      return result;
    } catch (error) {
      throw new FrodoError(
        `Error creating ${getCurrentRealmName(state) + ' realm'} policy ${policyId}`,
        error
      );
    }
  }
  throw new FrodoError(`Policy ${policyId} already exists!`);
}

export async function updatePolicy({
  policyId,
  policyData,
  state,
}: {
  policyId: string;
  policyData: PolicySkeleton;
  state: State;
}): Promise<PolicySkeleton | null> {
  try {
    return await updateRemote({
      data: policyData,
      type: 'policy',
      readFn: async () => await readPolicy({ policyId, state }),
      updateFn: async () => await _putPolicy({ policyId, policyData, state }),
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} policy ${policyId}`,
      error
    );
  }
}

/**
 * Find all script references in a deeply-nested policy condition object
 * @param {PolicyCondition} condition condition object
 * @returns {string[]} array of script UUIDs
 * 
 * Sample condition block:
 * 
      "condition": {
        "type": "AND",
        "conditions": [
          {
            "type": "Script",
            "scriptId": "62f18ede-e5e7-4a7b-8b73-1b02fcbd241a"
          },
          {
            "type": "AuthenticateToService",
            "authenticateToService": "TxAuthz"
          },
          {
            "type": "OR",
            "conditions": [
              {
                "type": "Session",
                "maxSessionTime": 5,
                "terminateSession": false
              },
              {
                "type": "OAuth2Scope",
                "requiredScopes": [
                  "openid"
                ]
              },
              {
                "type": "NOT",
                "condition": {
                  "type": "Script",
                  "scriptId": "729ee140-a4e9-43af-b358-d60eeda13cc3"
                }
              }
            ]
          }
        ]
      },
*/
export function findScriptUuids(condition: PolicyCondition): string[] {
  const scriptUuids: string[] = [];
  forEachLeafCondition(condition, (leaf) => {
    if (leaf.type === 'Script') {
      scriptUuids.push(leaf.scriptId as string);
    }
  });
  // de-duplicate
  return [...new Set(scriptUuids)];
}

/**
 * Visit every leaf condition of a deeply-nested policy condition object.
 *
 * The combinators AND, OR and NOT are not leaves: the walk goes into their
 * `condition` (a single nested condition) and into every member of their
 * `conditions` (an array of nested conditions), at any depth, and calls the
 * visitor for everything else (Script, AuthenticateToService, Session, ...).
 * A missing condition is nothing to visit.
 * @param {PolicyCondition} condition condition object, may be undefined
 * @param {(leaf: PolicyCondition) => void} visit called once for every leaf condition
 */
export function forEachLeafCondition(
  condition: PolicyCondition | undefined,
  visit: (leaf: PolicyCondition) => void
): void {
  if (!condition) return;
  if (
    condition.type === 'AND' ||
    condition.type === 'OR' ||
    condition.type === 'NOT'
  ) {
    // single condition
    if (condition.condition) {
      forEachLeafCondition(condition.condition, visit);
    }
    // array of conditions
    if (condition.conditions) {
      for (const cond of condition.conditions) {
        forEachLeafCondition(cond, visit);
      }
    }
  } else {
    visit(condition);
  }
}

/**
 * Get scripts for a policy object
 * @param {PolicySkeleton} policyData policy object
 * @returns {Promise<ScriptSkeleton[]>} a promise that resolves to an array of script objects
 */
export async function getScripts({
  policyData,
  state,
}: {
  policyData: PolicySkeleton;
  state: State;
}): Promise<ScriptSkeleton[]> {
  debugMessage({
    message: `PolicyOps.getScripts: start [policy=${policyData['name']}]`,
    state,
  });
  const errors = [];
  const scripts = [];
  try {
    const scriptUuids = findScriptUuids(policyData.condition);
    debugMessage({ message: `found scripts: ${scriptUuids}`, state });
    for (const scriptUuid of scriptUuids) {
      try {
        const script = await readScript({ scriptId: scriptUuid, state });
        scripts.push(script);
      } catch (error) {
        errors.push(
          new FrodoError(
            `Error retrieving ${getCurrentRealmName(state) + ' realm'} script ${scriptUuid} referenced in policy ${policyData['name']}`,
            error
          )
        );
      }
    }
  } catch (error) {
    errors.push(
      new FrodoError(
        `Error finding ${getCurrentRealmName(state) + ' realm'} scripts in policy ${policyData['name']}`,
        error
      )
    );
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error getting ${getCurrentRealmName(state) + ' realm'} policy scripts`,
      errors
    );
  }
  debugMessage({ message: `PolicySetOps.getScripts: end`, state });
  return scripts;
}

/**
 * Helper function to export dependencies of a policy set
 * @param {PolicySkeleton} policyData policy set data
 * @param {PolicyExportInterface} exportData export data
 */
async function exportPolicyPrerequisites({
  policyData,
  exportData,
  state,
}: {
  policyData: PolicySkeleton;
  exportData: PolicyExportInterface;
  state: State;
}) {
  const errors: Error[] = [];
  debugMessage({
    message: `PolicyOps.exportPolicyPrerequisites: start [policy=${policyData['name']}]`,
    state,
  });
  // resource types
  if (policyData.resourceTypeUuid) {
    try {
      const resourceType = await getResourceType({
        resourceTypeUuid: policyData.resourceTypeUuid,
        state,
      });
      exportData.resourcetype[policyData.resourceTypeUuid] = resourceType;
    } catch (error) {
      errors.push(error);
    }
  }
  // policy set
  if (policyData.applicationName) {
    try {
      const policySet = await readPolicySet({
        policySetName: policyData.applicationName,
        state,
      });
      exportData.policyset[policyData.applicationName] = policySet;
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} policy prerequisites`,
      errors
    );
  }
  debugMessage({
    message: `PolicySetOps.exportPolicyPrerequisites: end`,
    state,
  });
}

/**
 * Helper function to export dependencies of a policy set
 * @param {PolicySkeleton} policyData policy set data
 * @param {PolicyExportOptions} options export options
 * @param {PolicyExportInterface} exportData export data
 */
async function exportPolicyDependencies({
  policyData,
  options,
  exportData,
  state,
}: {
  policyData: PolicySkeleton;
  options: PolicyExportOptions;
  exportData: PolicyExportInterface;
  state: State;
}) {
  debugMessage({
    message: `PolicyOps.exportPolicyDependencies: start [policy=${policyData['name']}]`,
    state,
  });
  // scripts
  try {
    const scripts = await getScripts({ policyData, state });
    for (const scriptData of scripts) {
      if (options.useStringArrays) {
        scriptData.script = convertBase64TextToArray(
          scriptData.script as string
        );
      }
      exportData.script[scriptData._id] = scriptData;
    }
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} policy dependencies`,
      error
    );
  }
  debugMessage({
    message: `PolicySetOps.exportPolicySetDependencies: end`,
    state,
  });
}

/**
 * Export policy
 * @param {string} policyId policy id/name
 * @returns {Promise<PolicyExportInterface>} a promise that resolves to a PolicyExportInterface object
 */
export async function exportPolicy({
  policyId,
  options = {
    deps: true,
    prereqs: false,
    useStringArrays: true,
  },
  state,
}: {
  policyId: string;
  options?: PolicyExportOptions;
  state: State;
}): Promise<PolicyExportInterface> {
  const errors: Error[] = [];
  try {
    debugMessage({ message: `PolicyOps.exportPolicy: start`, state });
    const policyData = await _getPolicy({ policyId, state });
    const exportData = createPolicyExportTemplate({ state });
    exportData.policy[policyData._id] = policyData;
    if (options.prereqs) {
      try {
        await exportPolicyPrerequisites({ policyData, exportData, state });
      } catch (error) {
        errors.push(error);
      }
    }
    if (options.deps) {
      try {
        await exportPolicyDependencies({
          policyData,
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
        `Error exporting ${getCurrentRealmName(state) + ' realm'} policy ${policyId}`,
        errors
      );
    }
    debugMessage({ message: `PolicyOps.exportPolicy: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} policy ${policyId}`,
      error
    );
  }
}

/**
 * Export one policy of a bulk export, with the prerequisites and dependencies the options ask for.
 * Without a result callback everything is added to the export and the errors are added to `errors`, which the caller throws together.
 * With one, the policy is added to the export only if all of it could be exported, and the outcome is passed to the callback.
 * @param {PolicySkeleton} policyData the policy
 * @param {PolicyExportOptions} options export options
 * @param {PolicyExportInterface} exportData export data of the bulk export
 * @param {Error[]} errors the errors of the bulk export (used without a result callback)
 * @param {ResultCallback<PolicySkeleton>} resultCallback Optional callback to process the outcome
 * @returns {Promise<boolean>} true if the policy was exported completely, false otherwise
 */
async function exportPolicyOfBulk({
  policyData,
  options,
  exportData,
  errors,
  resultCallback,
  state,
}: {
  policyData: PolicySkeleton;
  options: PolicyExportOptions;
  exportData: PolicyExportInterface;
  errors: Error[];
  resultCallback?: ResultCallback<PolicySkeleton>;
  state: State;
}): Promise<boolean> {
  // with a callback a policy is exported on its own, so that a failed policy leaves nothing behind in the export
  const policyExport = resultCallback
    ? createPolicyExportTemplate({ state })
    : exportData;
  const policyErrors: Error[] = [];
  policyExport.policy[policyData._id] = policyData;
  if (options.prereqs) {
    try {
      await exportPolicyPrerequisites({
        policyData,
        exportData: policyExport,
        state,
      });
    } catch (error) {
      policyErrors.push(error);
    }
  }
  if (options.deps) {
    try {
      await exportPolicyDependencies({
        policyData,
        options,
        exportData: policyExport,
        state,
      });
    } catch (error) {
      policyErrors.push(error);
    }
  }
  if (!resultCallback) {
    errors.push(...policyErrors);
    return policyErrors.length === 0;
  }
  if (policyErrors.length > 0) {
    resultCallback(
      new FrodoError(
        `Error exporting ${getCurrentRealmName(state) + ' realm'} policy ${policyData._id}`,
        policyErrors
      )
    );
    return false;
  }
  Object.assign(exportData.script, policyExport.script);
  Object.assign(exportData.resourcetype, policyExport.resourcetype);
  Object.assign(exportData.policy, policyExport.policy);
  Object.assign(exportData.policyset, policyExport.policyset);
  resultCallback(undefined, policyData);
  return true;
}

/**
 * Export policies
 * @param {PolicyExportOptions} options export options
 * @param {ResultCallback<PolicySkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every policy is passed to it as it happens: a policy that was exported completely as the policy, a policy whose prerequisites or dependencies could not be exported as an error that names the policy and carries the causes. Such a policy is left out of the export and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every policy was tried. Failing to read the policies always throws.
 * @returns {Promise<PolicyExportInterface>} a promise that resolves to an PolicyExportInterface object
 */
export async function exportPolicies({
  options = {
    deps: true,
    prereqs: false,
    useStringArrays: true,
  },
  resultCallback = void 0,
  state,
}: {
  options?: PolicyExportOptions;
  resultCallback?: ResultCallback<PolicySkeleton>;
  state: State;
}): Promise<PolicyExportInterface> {
  debugMessage({ message: `PolicyOps.exportPolicies: start`, state });
  const exportData = createPolicyExportTemplate({ state });
  const errors = [];
  let failed = 0;
  let indicatorId: string;
  try {
    const policies = await readPolicies({ state });
    indicatorId = createProgressIndicator({
      total: policies.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} policies...`,
      state,
    });
    for (const policyData of policies) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting ${getCurrentRealmName(state) + ' realm'} policy ${policyData._id}`,
        state,
      });
      if (
        !(await exportPolicyOfBulk({
          policyData,
          options,
          exportData,
          errors,
          resultCallback,
          state,
        }))
      ) {
        failed++;
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error exporting ${getCurrentRealmName(state) + ' realm'} policies`,
        errors
      );
    }
    stopProgressIndicator({
      id: indicatorId,
      message:
        failed > 0
          ? `Exported ${policies.length - failed} of ${policies.length} ${getCurrentRealmName(state) + ' realm'} policies.`
          : `Exported ${policies.length} ${getCurrentRealmName(state) + ' realm'} policies.`,
      status: failed > 0 ? 'fail' : 'none',
      state,
    });
    debugMessage({ message: `PolicyOps.exportPolicies: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${getCurrentRealmName(state) + ' realm'} policies.`,
      status: 'fail',
      state,
    });
    // re-throw previously caught error
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} policies`,
      error
    );
  }
}

/**
 * Export policies by policy set
 * @param {string} policySetName policy set id/name
 * @param {PolicyExportOptions} options export options
 * @param {ResultCallback<PolicySkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every policy is passed to it as it happens: a policy that was exported completely as the policy, a policy whose prerequisites or dependencies could not be exported as an error that names the policy and carries the causes. Such a policy is left out of the export and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every policy was tried. Failing to read the policies of the policy set always throws.
 * @returns {Promise<PolicyExportInterface>} a promise that resolves to an PolicyExportInterface object
 */
export async function exportPoliciesByPolicySet({
  policySetName,
  options = {
    deps: true,
    prereqs: false,
    useStringArrays: true,
  },
  resultCallback = void 0,
  state,
}: {
  policySetName: string;
  options?: PolicyExportOptions;
  resultCallback?: ResultCallback<PolicySkeleton>;
  state: State;
}): Promise<PolicyExportInterface> {
  debugMessage({ message: `PolicyOps.exportPolicies: start`, state });
  const exportData = createPolicyExportTemplate({ state });
  const errors = [];
  try {
    const policies = await readPoliciesByPolicySet({
      policySetId: policySetName,
      state,
    });
    for (const policyData of policies) {
      await exportPolicyOfBulk({
        policyData,
        options,
        exportData,
        errors,
        resultCallback,
        state,
      });
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error exporting ${getCurrentRealmName(state) + ' realm'} policies in set ${policySetName}`,
        errors
      );
    }
    debugMessage({ message: `PolicyOps.exportPolicies: end`, state });
    return exportData;
  } catch (error) {
    // re-throw previously caught error
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} policies in set ${policySetName}`,
      error
    );
  }
}

/**
 * Helper function to import hard dependencies of a policy
 * @param {PolicySkeleton} policyData policy object
 * @param {PolicyExportInterface} exportData export data
 */
async function importPolicyPrerequisites({
  policyData,
  exportData,
  skipPolicySetImport = false,
  state,
}: {
  policyData: PolicySkeleton;
  exportData: PolicyExportInterface;
  skipPolicySetImport?: boolean;
  state: State;
}) {
  debugMessage({
    message: `PolicyOps.importPolicyHardDependencies: start [policy=${policyData._id}]`,
    state,
  });
  const errors = [];
  try {
    if (policyData.resourceTypeUuid && !exportData.resourcetype) {
      throw new FrodoError(
        `Import data is missing prerequisite resource type definitions for policy ${policyData._id}. Provide import data with prerequisite resource type definitions included, or omit prerequisite import handling.`
      );
    }
    // resource type
    if (exportData.resourcetype[policyData.resourceTypeUuid]) {
      try {
        debugMessage({
          message: `Importing resource type ${policyData.resourceTypeUuid}`,
          state,
        });
        await updateResourceType({
          resourceTypeUuid: policyData.resourceTypeUuid,
          resourceTypeData:
            exportData.resourcetype[policyData.resourceTypeUuid],
          state,
        });
      } catch (error) {
        errors.push(
          new FrodoError(
            `Error importing ${getCurrentRealmName(state) + ' realm'} prerequisite resource type ${policyData.resourceTypeUuid}`,
            error
          )
        );
      }
    } else if (policyData.resourceTypeUuid) {
      errors.push(
        new FrodoError(
          `No prerequisite resource type definition with id ${policyData.resourceTypeUuid} found in import data for policy ${policyData._id}.`
        )
      );
    }
    if (skipPolicySetImport) {
      if (errors.length > 0) {
        throw new FrodoError(
          `Error importing ${getCurrentRealmName(state) + ' realm'} prerequisites for policy ${policyData._id}`,
          errors
        );
      }
      debugMessage({
        message: `PolicyOps.importPolicyHardDependencies: end`,
        state,
      });
      return;
    }
    if (policyData.applicationName && !exportData.policyset) {
      throw new FrodoError(
        `Import data is missing prerequisite policy set definitions for policy ${policyData._id}. Provide import data with prerequisite policy set definitions included, or omit prerequisite import handling.`
      );
    }
    // policy set
    if (exportData.policyset[policyData.applicationName]) {
      try {
        debugMessage({
          message: `Importing policy set ${policyData.applicationName}`,
          state,
        });
        await updatePolicySet({
          policySetData: exportData.policyset[policyData.applicationName],
          state,
        });
      } catch (error) {
        errors.push(
          new FrodoError(
            `Error importing ${getCurrentRealmName(state) + ' realm'} prerequisite policy set ${policyData.applicationName}`,
            error
          )
        );
      }
    } else if (policyData.applicationName) {
      errors.push(
        new FrodoError(
          `No prerequisite policy set definition with id ${policyData.applicationName} found in import data for policy ${policyData._id}.`
        )
      );
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} prerequisites for policy ${policyData._id}`,
        errors
      );
    }
    debugMessage({
      message: `PolicyOps.importPolicyHardDependencies: end`,
      state,
    });
  } catch (error) {
    // re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} prerequisites for policy ${policyData._id}`,
      error
    );
  }
}

function validatePolicyPrerequisiteDefinitions({
  policyData,
  exportData,
  skipPolicySetImport = false,
}: {
  policyData: PolicySkeleton;
  exportData: PolicyExportInterface;
  skipPolicySetImport?: boolean;
}) {
  if (policyData.resourceTypeUuid && !exportData.resourcetype) {
    throw new FrodoError(
      `Import data is missing prerequisite resource type definitions for policy ${policyData._id}. Provide import data with prerequisite resource type definitions included, or omit prerequisite import handling.`
    );
  }
  if (
    policyData.resourceTypeUuid &&
    !exportData.resourcetype[policyData.resourceTypeUuid]
  ) {
    throw new FrodoError(
      `No prerequisite resource type definition with id ${policyData.resourceTypeUuid} found in import data for policy ${policyData._id}.`
    );
  }
  if (skipPolicySetImport || !policyData.applicationName) {
    return;
  }
  if (!exportData.policyset) {
    throw new FrodoError(
      `Import data is missing prerequisite policy set definitions for policy ${policyData._id}. Provide import data with prerequisite policy set definitions included, or omit prerequisite import handling.`
    );
  }
  if (!exportData.policyset[policyData.applicationName]) {
    throw new FrodoError(
      `No prerequisite policy set definition with id ${policyData.applicationName} found in import data for policy ${policyData._id}.`
    );
  }
}

/**
 * Helper function to import soft dependencies of a policy
 * @param {PolicySkeleton} policyData policy object
 * @param {PolicyExportInterface} exportData export data
 */
async function importPolicyDependencies({
  policyData,
  exportData,
  state,
}: {
  policyData: PolicySkeleton;
  exportData: PolicyExportInterface;
  state: State;
}) {
  debugMessage({
    message: `PolicyOps.importPolicySoftDependencies: start [policy=${policyData._id}]`,
    state,
  });
  const errors = [];
  try {
    // scripts
    const scriptUuids = findScriptUuids(policyData.condition);
    if (scriptUuids.length > 0 && !exportData.script) {
      throw new FrodoError(
        `Import data is missing dependency script definitions for policy ${policyData._id}. Provide import data with dependency script definitions included, or omit dependency import handling.`
      );
    }
    for (const scriptUuid of scriptUuids) {
      try {
        const scriptData = exportData.script[scriptUuid];
        if (!scriptData) {
          throw new FrodoError(
            `No dependency script definition with id ${scriptUuid} found in import data for policy ${policyData._id}.`
          );
        }
        debugMessage({ message: `Importing script ${scriptUuid}`, state });
        await updateScript({ scriptId: scriptUuid, scriptData, state });
      } catch (error) {
        errors.push(
          new FrodoError(
            `Error importing ${getCurrentRealmName(state) + ' realm'} script ${scriptUuid} for policy ${policyData._id}`,
            error
          )
        );
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} soft dependencies for policy ${policyData._id}`,
        errors
      );
    }
    debugMessage({
      message: `PolicyOps.importPolicySoftDependencies: end`,
      state,
    });
  } catch (error) {
    // re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} soft dependencies for policy ${policyData._id}`,
      error
    );
  }
}

function validatePolicyDependencyDefinitions({
  policyData,
  exportData,
}: {
  policyData: PolicySkeleton;
  exportData: PolicyExportInterface;
}) {
  const scriptUuids = findScriptUuids(policyData.condition);
  if (scriptUuids.length > 0 && !exportData.script) {
    throw new FrodoError(
      `Import data is missing dependency script definitions for policy ${policyData._id}. Provide import data with dependency script definitions included, or omit dependency import handling.`
    );
  }
  for (const scriptUuid of scriptUuids) {
    if (!exportData.script[scriptUuid]) {
      throw new FrodoError(
        `No dependency script definition with id ${scriptUuid} found in import data for policy ${policyData._id}.`
      );
    }
  }
}

/**
 * Import policy by id
 * @param {string} policyId policy id
 * @param {PolicyExportInterface} importData import data
 * @param {PolicyImportOptions} options import options
 * @returns {Promise<PolicySkeleton | null>} imported policy object, or null if no update is made
 */
export async function importPolicy({
  policyId,
  importData,
  options = { deps: true, prereqs: false },
  state,
}: {
  policyId: string;
  importData: PolicyExportInterface;
  options?: PolicyImportOptions;
  state: State;
}): Promise<PolicySkeleton | null> {
  let response = null;
  const errors = [];
  const imported = [];
  for (const id of Object.keys(importData.policy)) {
    if (id === policyId) {
      try {
        const policyData = importData.policy[id];
        delete policyData._rev;
        if (options.policySetName) {
          policyData.applicationName = options.policySetName;
        }
        if (options.prereqs) {
          validatePolicyPrerequisiteDefinitions({
            policyData,
            exportData: importData,
            skipPolicySetImport: Boolean(options.policySetName),
          });
        }
        if (options.deps) {
          validatePolicyDependencyDefinitions({
            policyData,
            exportData: importData,
          });
        }
        if (options.prereqs) {
          await importPolicyPrerequisites({
            policyData,
            exportData: importData,
            skipPolicySetImport: Boolean(options.policySetName),
            state,
          });
        }
        try {
          response = await updatePolicy({
            policyId: policyData._id,
            policyData,
            state,
          });
          imported.push(id);
        } catch (error) {
          errors.push(error);
        }
        if (options.deps) {
          try {
            await importPolicyDependencies({
              policyData,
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
      `Error importing ${getCurrentRealmName(state) + ' realm'} policy ${policyId}`,
      errors
    );
  }
  if (0 === imported.length) {
    throw new FrodoError(`Policy ${policyId} not found in import data`);
  }
  return response;
}

/**
 * Import first policy
 * @param {PolicyExportInterface} importData import data
 * @param {PolicyImportOptions} options import options
 * @returns {Promise<PolicySkeleton | null>} imported policy object, or null if no update is made
 */
export async function importFirstPolicy({
  importData,
  options = { deps: true, prereqs: false },
  state,
}: {
  importData: PolicyExportInterface;
  options?: PolicyImportOptions;
  state: State;
}): Promise<PolicySkeleton | null> {
  let response = null;
  const errors = [];
  const imported = [];
  for (const id of Object.keys(importData.policy)) {
    try {
      const policyData = importData.policy[id];
      delete policyData._rev;
      if (options.policySetName) {
        policyData.applicationName = options.policySetName;
      }
      if (options.prereqs) {
        validatePolicyPrerequisiteDefinitions({
          policyData,
          exportData: importData,
          skipPolicySetImport: Boolean(options.policySetName),
        });
      }
      if (options.deps) {
        validatePolicyDependencyDefinitions({
          policyData,
          exportData: importData,
        });
      }
      if (options.prereqs) {
        await importPolicyPrerequisites({
          policyData,
          exportData: importData,
          skipPolicySetImport: Boolean(options.policySetName),
          state,
        });
      }
      try {
        response = await updatePolicy({
          policyId: policyData._id,
          policyData,
          state,
        });
        imported.push(id);
      } catch (error) {
        errors.push(error);
      }
      if (options.deps) {
        try {
          await importPolicyDependencies({
            policyData,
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
      `Error importing first ${getCurrentRealmName(state) + ' realm'} policy`,
      errors
    );
  }
  if (0 === imported.length) {
    throw new FrodoError(`No policy found in import data`);
  }
  return response;
}

/**
 * Import policies
 * @param {PolicyExportInterface} importData import data
 * @param {PolicyImportOptions} options import options
 * @param {ResultCallback<PolicySkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every policy is passed to it once, as it happens: a policy that was imported completely as the policy (a policy that needed no update as it is in the import data), a policy that could not be imported, or whose prerequisites or dependencies could not be imported, as one error that names the policy and carries the causes. Such a policy is not part of the result and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every policy was tried.
 * @returns {Promise<PolicySkeleton[]>} array of imported policy objects
 */
export async function importPolicies({
  importData,
  options = { deps: true, prereqs: false },
  resultCallback = void 0,
  state,
}: {
  importData: PolicyExportInterface;
  options?: PolicyImportOptions;
  resultCallback?: ResultCallback<PolicySkeleton>;
  state: State;
}): Promise<PolicySkeleton[]> {
  const response = [];
  const errors = [];
  for (const id of Object.keys(importData.policy)) {
    // the errors of this policy: with a callback they are reported as one error that names the policy
    const policyErrors: Error[] = [];
    let written = false;
    let updated: PolicySkeleton | null = null;
    try {
      const policyData = importData.policy[id];
      delete policyData._rev;
      if (options.policySetName) {
        policyData.applicationName = options.policySetName;
      }
      if (options.prereqs) {
        validatePolicyPrerequisiteDefinitions({
          policyData,
          exportData: importData,
          skipPolicySetImport: Boolean(options.policySetName),
        });
      }
      if (options.deps) {
        validatePolicyDependencyDefinitions({
          policyData,
          exportData: importData,
        });
      }
      if (options.prereqs) {
        await importPolicyPrerequisites({
          policyData,
          exportData: importData,
          skipPolicySetImport: Boolean(options.policySetName),
          state,
        });
      }
      try {
        updated = await updatePolicy({
          policyId: policyData._id,
          policyData,
          state,
        });
        written = true;
      } catch (error) {
        policyErrors.push(error);
      }
      if (options.deps) {
        try {
          await importPolicyDependencies({
            policyData,
            exportData: importData,
            state,
          });
        } catch (error) {
          policyErrors.push(error);
        }
      }
    } catch (error) {
      policyErrors.push(error);
    }
    if (!resultCallback) {
      if (written) response.push(updated);
      errors.push(...policyErrors);
    } else if (policyErrors.length > 0) {
      resultCallback(
        new FrodoError(
          `Error importing ${getCurrentRealmName(state) + ' realm'} policy ${id}`,
          policyErrors
        )
      );
    } else {
      response.push(updated);
      resultCallback(undefined, updated ?? importData.policy[id]);
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} policies`,
      errors
    );
  }
  return response.filter((p) => p);
}
