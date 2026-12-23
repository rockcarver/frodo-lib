import {
  deleteVariable as _deleteVariable,
  getVariable as _getVariable,
  getVariables as _getVariables,
  putVariable as _putVariable,
  setVariableDescription as _setVariableDescription,
  VariableExpressionType,
  VariableSkeleton,
} from '../../api/cloud/VariablesApi';
import Constants from '../../shared/Constants';
import { State } from '../../shared/State';
import { decode, encode } from '../../utils/Base64Utils';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../../utils/Console';
import { getMetadata, updateRemote } from '../../utils/ExportImportUtils';
import { compareOrdinal, type FileSetReader } from '../../utils/FileSetUtils';
import { FrodoError } from '../FrodoError';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  declareEsvIds,
  forgetEsvIndex,
  resetEsvNamesWrittenInFiles,
} from '../internal/EsvPlaceholderPrecondition';
import {
  isSelectedEntry,
  mergeList,
  ownMemberOf,
  ownPlainMember,
  refusalOfListId,
  runPerObject,
  selectionOf,
  selectionOfPull,
  selectorOrThrow,
  settleSelectionOfRealm,
  skippedOf,
  splitList,
  withoutRequest,
  type ListRead,
  type ListSpec,
} from '../internal/FileSetEngine';
import {
  ConfigTypeDescriptor,
  ExportMetaData,
  ObjectSelector,
  PullFinding,
  PullResult,
  PushOutcome,
  ResultCallback,
} from '../OpsTypes';

export type Variable = {
  /**
   * Read variable by id/name
   * @param {string} variableId variable id/name
   * @param {boolean} noDecode Do not decode value (default: false)
   * @returns {Promise<VariableSkeleton>} a promise that resolves to a variable object
   */
  readVariable(
    variableId: string,
    noDecode?: boolean
  ): Promise<VariableSkeleton>;
  /**
   * Read all variables
   * @param {boolean} noDecode Do not decode values (default: false)
   * @returns {Promise<VariableSkeleton[]>} a promise that resolves to an array of variable objects
   */
  readVariables(noDecode?: boolean): Promise<VariableSkeleton[]>;
  /**
   * Export variable. The response can be saved to file as is.
   * @param {string} variableId variable id/name
   * @param {boolean} noDecode Do not decode value (default: false)
   * @returns {Promise<VariablesExportInterface>} Promise resolving to a VariablesExportInterface object.
   */
  exportVariable(
    variableId: string,
    noDecode?: boolean
  ): Promise<VariablesExportInterface>;
  /**
   * Export all variables
   * @param {boolean} noDecode Do not decode values (default: false)
   * @returns {Promise<VariablesExportInterface>} Promise resolving to an VariablesExportInterface object.
   */
  exportVariables(noDecode?: boolean): Promise<VariablesExportInterface>;
  /**
   * Import variable by id
   * @param {string} variableId variable id/name
   * @param {VariablesExportInterface} importData import data
   * @returns {Promise<VariableSkeleton | null>} imported variable object, or null if no update was made
   */
  importVariable(
    variableId: string,
    importData: VariablesExportInterface
  ): Promise<VariableSkeleton | null>;
  /**
   * Import variables
   * @param {VariablesExportInterface} importData import data
   * @param {ResultCallback<VariableSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every variable is passed to it once, as it happens: a variable that was imported as the variable (a variable that needed no update as it is in the import data), a variable that could not be imported as an error that names the variable and carries the cause. Such a variable is not part of the result and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every variable was tried.
   * @returns {Promise<VariableSkeleton[]>} array of imported variable objects
   */
  importVariables(
    importData: VariablesExportInterface,
    resultCallback?: ResultCallback<VariableSkeleton>
  ): Promise<VariableSkeleton[]>;
  /**
   * Create variable
   * @param {string} variableId variable id/name
   * @param {string} value variable value
   * @param {string} description variable description
   * @param {VariableExpressionType} expressionType type of the value
   * @param {boolean} noEncode do not encode if passing a pre-encoded (base64) value
   * @returns {Promise<VariableSkeleton>} a promise that resolves to a variable object
   */
  createVariable(
    variableId: string,
    value: string,
    description?: string,
    expressionType?: VariableExpressionType,
    noEncode?: boolean
  ): Promise<VariableSkeleton>;
  /**
   * Update or create variable
   * @param {string} variableId variable id/name
   * @param {string} value variable value
   * @param {string} description variable description
   * @param {VariableExpressionType} expressionType type of the value
   * @param {boolean} noEncode do not encode if passing a pre-encoded (base64) value
   * @returns {Promise<VariableSkeleton | null>} a promise that resolves to a variable object, or null if no update was made
   */
  updateVariable(
    variableId: string,
    value?: string,
    description?: string,
    expressionType?: VariableExpressionType,
    noEncode?: boolean
  ): Promise<VariableSkeleton | null>;
  /**
   * Update variable description
   * @param {string} variableId variable id/name
   * @param {string} description variable description
   * @returns {Promise<VariableSkeleton | null>} a promise that resolves to a variable object, or null if no update was made
   */
  updateVariableDescription(
    variableId: string,
    description: string
  ): Promise<VariableSkeleton | null>;
  /**
   * Delete variable by id/name
   * @param {string} variableId variable id/name
   * @returns {Promise<VariableSkeleton>} a promise that resolves to a variable object
   * @throws {FrodoError} If the variable id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteVariable(variableId: string): Promise<VariableSkeleton>;
  /**
   * Attempt to resolve a string to an ESV variable in AIC deployments.
   * @param {string} input Input string to be evaluated as a possible ESV.
   * @param {Map<string, VariableSkeleton>} variables Provide an empty or prepopulated map of ESV variables. The function adds any resolved variables to the map that don't exist.
   * @returns {string} Returns the resolved value of the ESV or the original input string
   */
  resolveVariable(
    input: string,
    variables: Record<string, VariableSkeleton>
  ): Promise<string>;
  /**
   * Pull the ESV variables as a file set: one JSON file for each variable, `esvs/variables/<id>.json`, with the members `_id`, `description` (when the variable has one), `expressionType` (when the tenant gives one) and `valueBase64`. The file never holds the value of the variable: `valueBase64` is the placeholder `${ESV_<ID>}`, the id in capital letters with each `-` written as `_`, so that a push fills it from the value that the caller supplies for that name. A `${` in a description is escaped, so that a push reads it as text, the keys are in order, and the text ends with a newline. The pull sends one request, the list of the variables that `readVariables` reads, and takes it as the tenant gives it (nothing is decoded); it never reads a variable one by one. A variable that cannot be written is a finding and not an error, so that one bad entry does not stop the others: an entry that is not an object that holds an id that is a text (`unreadable`), an id that is not one name that a request path can hold (`refused`), a description or an expression type that is not a text (`refused`), an id whose placeholder is not made of capital letters, digits and underscores (`refused`), and a variable whose placeholder is the placeholder of another one, or whose id the answer holds twice (`collision`: the id that sorts first keeps it). A list that the tenant cuts, one that says that more results remain or carries a paged results cookie, is one `unreadable` finding, because the file set would hold some of the variables only. The file set owns the folder `esvs/variables`, unless a finding says that a variable of the tenant is not in it (a caller that cleans an owned folder would remove its file). An answer that holds no list of variables is an error and never an empty file set. Nothing is written: the caller writes the file set where it wants it.
   * @param {ObjectSelector} select Optional. Pull only the variable that this names: the variable whose `_id` is the id (`{ id }`); every variable when it is left out. The variables take an id only, so a selection by name or by prefix is refused. The pull sends the same one request and splits the whole list, so that the files and the findings are those that the pull of every variable gives for that variable, and keeps only the file and the findings of the selected one. A list that holds no variable with that id is one `unreadable` finding whose id is the selected id. The file set owns no folder, so that a caller that cleans owned folders removes nothing. A selection that is refused (not an object, none of the members, more than one, a text that is empty, a member that is not `id`, or a member that is not a plain value of the object itself: a getter, one that is not enumerable) is one `refused` finding that holds neither an id nor a name, and no request is sent. Only the members that the selection holds itself count, and the selection is read once and copied.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   * @throws {FrodoError} if the variables cannot be read (the error never holds the request that failed) or the answer of the tenant holds no list
   */
  pullVariablesConfig(select?: ObjectSelector): Promise<PullResult>;
  /**
   * Push the ESV variables from a file set: read the `.json` files of the folder `esvs/variables` through the reader, in the order of their paths, fill their placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write each variable with `updateVariable`, the update that the import of a variable uses, one after the other in the order of the ids. A variable is read first and written only when it differs from the tenant's (a second push of the same files sends no update), unless the state forces the update, which sends the update without the read; a variable that the tenant does not hold is created. The value of a variable is the `valueBase64` of its file after the fill, as text: it is encoded to base64 on the way out, so a file that holds a placeholder for a value that the state does not have is the error of that file's outcome and nothing is sent for it. A file without `valueBase64`, or with an empty one, updates the description only (nothing is sent when it has none either). Nothing is applied, no restart is asked for, and no variable is deleted. The id of a variable is the `_id` that its file holds, never the name of the file: it has to be one name that a request path can hold and hold no `${`, and the later of two files that hold one id fails. A file that cannot be used (it is not JSON once its placeholders are filled, it holds no `_id` of its own that is a text, an `_id` that is no id, a `description`, an `expressionType` or a `valueBase64` that is not a text, a placeholder without a value, or the id of another file) is the error of its own outcome and sends no request, and the other variables are written. Before a variable is written, every string and every member name of it, with its placeholders filled, is read for the ESV placeholders that it names (`&{esv.<name>}` with no default): a variable that names an ESV that the tenant does not hold is the error of its outcome, and no request writes it; the state option that allows unresolved ESV placeholders lifts the refusal. Every usable variable file of the push counts as held for that check for the whole run, also one whose own write then fails or that the check refuses (a full import follows the same rule for the ESVs of its data), so a variable may name another of the same files that the tenant does not hold yet; with a selection only the file of the selected variable is used, so only it counts. A failed write is kept as a copy of its error without the request: the bearer token and the body of the request, which holds the value, are not in it. A folder that does not exist is nothing to push: the result is empty. The push takes no result callback: the outcomes say how it ended, and the outcome of a variable that needed no update is the same as that of one that was written.
   * @param {FileSetReader} reader the reader of the file set
   * @param {ObjectSelector} select Optional. Push only the variable that this names: the variable whose `_id` is the id (`{ id }`); every variable when it is left out. The variables take an id only, so a selection by name or by prefix is refused. The files are listed and read as they are for every variable (the placeholders are filled and the id is checked), and the variable that a file holds is matched. The file of a variable that was not selected is not used: it has no outcome, nothing is sent for it, and its ESVs are not checked. A file that cannot be used has its error as its outcome, as it has when every variable is pushed, unless a variable that was selected was found in another file: then its outcome is `skipped` and has no error, because the file is not the one that was asked for. A folder in which no file holds the selected variable, and no file failed, has one outcome with an error whose id is the selected id. A selection that is refused throws before a file is listed or read, with a message that holds nothing of what the caller gave.
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each file, in the order of the ids: the id of the variable (the path of the file when the file could not be used) and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `esvs/variables`, or the selection is refused
   */
  pushVariablesConfig(
    reader: FileSetReader,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
};

export default (state: State): Variable => {
  return {
    async readVariable(
      variableId: string,
      noDecode: boolean = false
    ): Promise<VariableSkeleton> {
      return readVariable({ variableId, noDecode, state });
    },
    async readVariables(
      noDecode: boolean = false
    ): Promise<VariableSkeleton[]> {
      return readVariables({ noDecode, state });
    },
    async exportVariable(
      variableId: string,
      noDecode: boolean = false
    ): Promise<VariablesExportInterface> {
      return exportVariable({ variableId, noDecode, state });
    },
    async exportVariables(
      noDecode: boolean = false
    ): Promise<VariablesExportInterface> {
      return exportVariables({ noDecode, state });
    },
    async importVariable(
      variableId: string,
      importData: VariablesExportInterface
    ): Promise<VariableSkeleton | null> {
      return importVariable({ variableId, importData, state });
    },
    async importVariables(
      importData: VariablesExportInterface,
      resultCallback: ResultCallback<VariableSkeleton> = void 0
    ): Promise<VariableSkeleton[]> {
      return importVariables({ importData, resultCallback, state });
    },
    async createVariable(
      variableId: string,
      value: string,
      description: string = '',
      expressionType: VariableExpressionType = 'string',
      noEncode: boolean = false
    ): Promise<VariableSkeleton> {
      return createVariable({
        variableId,
        value,
        description,
        expressionType,
        noEncode,
        state,
      });
    },
    async updateVariable(
      variableId: string,
      value?: string,
      description?: string,
      expressionType: VariableExpressionType = 'string',
      noEncode: boolean = false
    ): Promise<VariableSkeleton | null> {
      return updateVariable({
        variableId,
        value,
        description,
        expressionType,
        noEncode,
        state,
      });
    },
    async updateVariableDescription(
      variableId: string,
      description: string
    ): Promise<VariableSkeleton | null> {
      return updateVariableDescription({
        variableId,
        description,
        state,
      });
    },
    async deleteVariable(variableId: string): Promise<VariableSkeleton> {
      return deleteVariable({ variableId, state });
    },
    async resolveVariable(
      input: string,
      variables: Record<string, VariableSkeleton>
    ): Promise<string> {
      return resolveVariable({ input, variables, state });
    },
    async pullVariablesConfig(select?: ObjectSelector): Promise<PullResult> {
      return pullVariablesConfig({ select, state });
    },
    async pushVariablesConfig(
      reader: FileSetReader,
      select?: ObjectSelector
    ): Promise<PushOutcome[]> {
      return pushVariablesConfig({ reader, select, state });
    },
  };
};

export interface VariablesExportInterface {
  meta?: ExportMetaData;
  variable: Record<string, VariableSkeleton>;
}

export function createVariablesExportTemplate({
  state,
}: {
  state: State;
}): VariablesExportInterface {
  return {
    meta: getMetadata({ state }),
    variable: {},
  } as VariablesExportInterface;
}

export async function readVariable({
  variableId,
  noDecode = false,
  state,
}: {
  variableId: string;
  noDecode?: boolean;
  state: State;
}): Promise<VariableSkeleton> {
  try {
    const variable = await _getVariable({ variableId, state });
    if (!noDecode) {
      variable.value = decode(variable.valueBase64);
      delete variable.valueBase64;
    }
    return variable;
  } catch (error) {
    throw new FrodoError(`Error reading variable ${variableId}`, error);
  }
}

export async function readVariables({
  noDecode = false,
  state,
}: {
  noDecode?: boolean;
  state: State;
}): Promise<VariableSkeleton[]> {
  try {
    const { result } = await _getVariables({ state });
    if (!noDecode) {
      result.map((variable) => {
        variable.value = decode(variable.valueBase64);
        delete variable.valueBase64;
        return variable;
      });
    }
    return result;
  } catch (error) {
    throw new FrodoError(`Error reading variables`, error);
  }
}

export async function exportVariable({
  variableId,
  noDecode,
  state,
}: {
  variableId: string;
  noDecode: boolean;
  state: State;
}): Promise<VariablesExportInterface> {
  try {
    debugMessage({ message: `VariablesOps.exportVariable: start`, state });
    const exportData = createVariablesExportTemplate({ state });
    const variable = await _getVariable({ variableId, state });
    if (!noDecode) {
      variable.value = decode(variable.valueBase64);
      delete variable.valueBase64;
    }
    exportData.variable[variable._id] = variable;
    debugMessage({ message: `VariablesOps.exportVariable: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error exporting variable ${variableId}`, error);
  }
}

export async function exportVariables({
  noDecode,
  state,
}: {
  noDecode: boolean;
  state: State;
}): Promise<VariablesExportInterface> {
  try {
    debugMessage({ message: `VariablesOps.exportVariables: start`, state });
    const exportData = createVariablesExportTemplate({ state });
    const variables = await readVariables({ noDecode, state });
    const indicatorId = createProgressIndicator({
      total: variables.length,
      message: 'Exporting variables...',
      state,
    });
    for (const variable of variables) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting variable ${variable._id}`,
        state,
      });
      exportData.variable[variable._id] = variable;
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${variables.length} variables.`,
      state,
    });
    debugMessage({ message: `VariablesOps.exportVariables: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error exporting variables`, error);
  }
}

/**
 * Import variable
 * @param {string} variableId variable id/name
 * @param {VariablesExportInterface} importData import data
 * @returns {Promise<VariableSkeleton | null>} imported variable object, or null if no update was made
 */
export async function importVariable({
  variableId,
  importData,
  state,
}: {
  variableId?: string;
  importData: VariablesExportInterface;
  state: State;
}): Promise<VariableSkeleton | null> {
  let response = null;
  const errors = [];
  const imported = [];
  for (const id of Object.keys(importData.variable)) {
    if (variableId && id !== variableId) continue;
    try {
      const variable = importData.variable[id];
      delete variable._rev;
      if (variable.value) {
        variable.valueBase64 = encode(variable.value);
        delete variable.value;
      }
      response = await updateVariable({
        variableId: variable._id,
        value: variable.value ? variable.value : variable.valueBase64,
        description: variable.description,
        expressionType: variable.expressionType || 'string',
        noEncode: variable.value ? false : true,
        state,
      });
      imported.push(id);
    } catch (error) {
      errors.push(error);
    }
    break;
  }
  if (errors.length > 0) {
    throw new FrodoError(`Error importing variable ${variableId}`, errors);
  }
  if (0 === imported.length) {
    throw new FrodoError(`Variable ${variableId} not found in import data`);
  }
  return response;
}

/**
 * Import variables
 * @param {VariablesExportInterface} importData import data
 * @param {ResultCallback<VariableSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every variable is passed to it once, as it happens: a variable that was imported as the variable (a variable that needed no update as it is in the import data), a variable that could not be imported as an error that names the variable and carries the cause. Such a variable is not part of the result and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every variable was tried.
 * @returns {Promise<VariableSkeleton[]>} array of imported variable objects
 */
export async function importVariables({
  importData,
  resultCallback = void 0,
  state,
}: {
  importData: VariablesExportInterface;
  resultCallback?: ResultCallback<VariableSkeleton>;
  state: State;
}): Promise<VariableSkeleton[]> {
  const response = [];
  const errors = [];
  for (const id of Object.keys(importData.variable)) {
    const variable = importData.variable[id];
    delete variable._rev;
    let imported: VariableSkeleton | null;
    try {
      imported = await updateVariable({
        variableId: variable._id,
        value: variable.value ? variable.value : variable.valueBase64,
        description: variable.description,
        expressionType: variable.expressionType || 'string',
        noEncode: variable.value ? false : true,
        state,
      });
    } catch (error) {
      const failure = new FrodoError(
        `Error importing variable ${variable._id}`,
        error
      );
      if (resultCallback) resultCallback(failure);
      else errors.push(failure);
      continue;
    }
    response.push(imported);
    // a variable that needed no update is reported as it is in the import data
    if (resultCallback) resultCallback(undefined, imported ?? variable);
  }
  if (errors.length > 0) {
    throw new FrodoError(`Error importing variables`, errors);
  }
  return response.filter((v) => v);
}

export async function createVariable({
  variableId,
  value,
  description = '',
  expressionType = 'string',
  noEncode = false,
  state,
}: {
  variableId: string;
  value: string;
  description?: string;
  expressionType?: VariableExpressionType;
  noEncode?: boolean;
  state: State;
}): Promise<VariableSkeleton> {
  debugMessage({
    message: `VariablesOps.createVariable: start`,
    state,
  });
  try {
    await _getVariable({ variableId, state });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    try {
      const result = await _putVariable({
        variableId,
        valueBase64: noEncode ? value : encode(value),
        description,
        expressionType,
        state,
      });
      debugMessage({
        message: `VariablesOps.createVariable: end`,
        state,
      });
      return result;
    } catch (error) {
      throw new FrodoError(`Error creating variable ${variableId}`, error);
    } finally {
      // the ESVs of the tenant changed (or may have): the list that the script check kept is not true any more
      forgetEsvIndex(state);
    }
  }
  throw new FrodoError(`Variable ${variableId} already exists`);
}

/**
 * Update or create variable
 * @param {string} variableId variable id/name
 * @param {string} value variable value
 * @param {string} description variable description
 * @param {VariableExpressionType} expressionType type of the value
 * @param {boolean} noEncode do not encode if passing a pre-encoded (base64) value
 * @returns {Promise<VariableSkeleton | null>} a promise that resolves to a variable object, or null if no update was made
 */
export async function updateVariable({
  variableId,
  value,
  description,
  expressionType,
  noEncode = false,
  state,
}: {
  variableId: string;
  value?: string;
  description?: string;
  expressionType?: VariableExpressionType;
  noEncode?: boolean;
  state: State;
}): Promise<VariableSkeleton | null> {
  try {
    if (!value && !description) return null;
    if (!value) {
      return await updateVariableDescription({
        variableId,
        description,
        state,
      });
    }
    const valueBase64 = noEncode ? value : encode(value);
    return await updateRemote({
      data: {
        valueBase64,
        description,
      },
      type: 'ESV variable',
      readFn: async () =>
        await readVariable({ variableId, noDecode: true, state }),
      updateFn: async () => {
        try {
          return await _putVariable({
            variableId,
            valueBase64,
            description,
            expressionType,
            state,
          });
        } finally {
          // the ESVs of the tenant changed (or may have): the list that the script check kept is not true any more
          forgetEsvIndex(state);
        }
      },
      // Note that expressionType cannot be updated (even though it's being provided in the update function), so we ignore it when comparing
      ignoreAttributes: ['loaded', 'expressionType'],
      state,
    });
  } catch (error) {
    throw new FrodoError(`Error updating variable ${variableId}`, error);
  }
}

export async function updateVariableDescription({
  variableId,
  description,
  state,
}: {
  variableId: string;
  description: string;
  state: State;
}): Promise<VariableSkeleton | null> {
  try {
    debugMessage({
      message: `VariablesOps.updateVariableDescription: start`,
      state,
    });
    const response = await updateRemote({
      data: {
        description,
      },
      type: 'ESV variable description',
      readFn: async () =>
        await readVariable({ variableId, noDecode: true, state }),
      updateFn: async () => {
        await _setVariableDescription({
          variableId,
          description,
          state,
        });
        // Must return the updated ESV since _setVariableDescription doesn't return it
        return await readVariable({ variableId, noDecode: true, state });
      },
      ignoreAttributes: ['loaded', 'expressionType', 'valueBase64'],
      state,
    });
    debugMessage({
      message: `VariablesOps.updateVariableDescription: end`,
      state,
    });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error updating description of variable ${variableId}`,
      error
    );
  }
}

export async function deleteVariable({
  variableId,
  state,
}: {
  variableId: string;
  state: State;
}): Promise<VariableSkeleton> {
  try {
    const result = await _deleteVariable({ variableId, state });
    return result;
  } catch (error) {
    throw new FrodoError(`Error deleting variable ${variableId}`, error);
  } finally {
    // the ESVs of the tenant changed (or may have): the list that the script check kept is not true any more
    forgetEsvIndex(state);
  }
}

/**
 * Attempt to resolve a string to an ESV variable in AIC deployments.
 * @param {string} input Input string to be evaluated as a possible ESV.
 * @param {Map<string, VariableSkeleton>} variables Provide an empty or prepopulated map of ESV variables. The function adds any resolved variables to the map that don't exist.
 * @returns {string} Returns the resolved value of the ESV or the original input string
 */
export async function resolveVariable({
  input,
  variables = {},
  state,
}: {
  input: string;
  variables?: Record<string, VariableSkeleton>;
  state: State;
}): Promise<string> {
  if (state.getDeploymentType() !== Constants.CLOUD_DEPLOYMENT_TYPE_KEY) {
    return input;
  }
  // is variable? variable reference example: &{esv.email.template.registration}
  if (input && input.startsWith('&{esv.') && input.endsWith('}')) {
    const name = input.substring(2, input.length - 1).replaceAll('.', '-');
    // is variable in map of variables?
    let variable: VariableSkeleton = variables[name];
    // read variable definition and value
    if (!variable) {
      variable = await readVariable({
        variableId: name,
        state,
      });
      // add variable to map of variables
      variables[name] = variable;
    }
    // return variable value
    return variable.value;
  } else {
    return input;
  }
}

// ── The ESV variables as a file set ─────────────────────────────────────────────────────────────────────────────────
//
// One file for each variable, `esvs/variables/<name>.json`. The file never holds the value of the variable: its `valueBase64` is
// the placeholder `${ESV_<ID>}`, which a push fills with the value that the caller supplies for that name. The id of a variable is
// the `_id` that its file holds and never the name of the file. A pull reads the one list of the variables and splits it; a push
// reads each variable and writes it only when it differs from the tenant's (`updateVariable`).

/** The folder of the variables in a file set. */
const VARIABLES_FOLDER = 'esvs/variables';

/**
 * The ESV variables in the registry of the configuration types. A type of Cloud only, global, and dynamic (a value of an ESV is
 * not static configuration): its place in the full pull is after the UI configuration, and in the push after the static types
 * (1000 plus its place, as every dynamic type has). The type is bounded: a tenant has a few hundred variables at most.
 *
 * It is declared before the spec below, which holds it as its `type`, so that the flag that makes the engine refuse an unbounded
 * type has one source; the pull and the push are functions of the module, which are known before any line runs.
 */
export const variablesConfigType: ConfigTypeDescriptor = {
  key: 'variables',
  scope: 'global',
  isStatic: false,
  deployments: ['cloud'],
  exportOrder: 310,
  importOrder: 1310,
  volume: 'bounded',
  pull: pullVariablesConfig,
  push: pushVariablesConfig,
};

/**
 * What the list functions of the engine need to know about the variables, in one constant for the split, the merge and the push:
 * the folder, what an id looks like (one name, with no prefix), and the type. The names of the files are the engine's default.
 */
const VARIABLES_SPEC: ListSpec = {
  folder: VARIABLES_FOLDER,
  idPrefix: '',
  type: variablesConfigType,
};

/** The variables take an id as a selection and nothing else. */
const ID_ONLY = ['id'] as const;

/** What the name of a placeholder may be made of: the name is put into `${}` in a file, and filled from the state by that name. */
const PLACEHOLDER_NAME = /^[A-Z0-9_]+$/;

/** The members of a variable whose value, when it is there, is a text; with the words that a message uses for each. */
const TEXT_MEMBERS = [
  ['description', 'description'],
  ['expressionType', 'expression type'],
] as const;

/** The findings that mean that a variable that the tenant has is not in the file set. */
const MISSING_VARIABLE_FINDINGS: PullFinding['kind'][] = [
  'refused',
  'collision',
  'unreadable',
];

/**
 * The name of the placeholder that stands for the value of a variable: the id in capital letters, with each `-` written as `_`
 * (`esv-matrix-url` is `ESV_MATRIX_URL`), which is the name that a caller sets in the environment of a push.
 * @param {string} id the id of the variable
 * @returns {string} the name, without the `${` and the `}`
 */
function placeholderNameOf(id: string): string {
  return id.toUpperCase().replaceAll('-', '_');
}

/** The value of a member that an entry holds but that is not a plain value of its own (a getter, a member that does not show): nothing that is a text. */
const NOT_A_VALUE: unique symbol = Symbol('not a plain value');

/**
 * What the pull keeps of one entry of the answer: a copy that holds the members `_id`, `description` and `expressionType` if the
 * entry holds them as plain values of its own, and nothing else, so that the value of the variable and whatever else the answer
 * holds can never reach a file. Only the entry's own members are read, so a changed `Object.prototype` gives it nothing, and the
 * copy has no prototype, so that nothing is read from one later. Whatever the entry does when it is read (a getter or a trap that
 * throws, a revoked `Proxy`) makes it an entry that cannot be read.
 * @param {unknown} entry one entry of the answer of the tenant
 * @returns {Record<string, unknown> | null} the copy, or null when the entry is not an object that can be read
 */
function copyOfEntry(entry: unknown): Record<string, unknown> | null {
  try {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return null;
    }
    const copy = Object.create(null) as Record<string, unknown>;
    for (const member of ['_id', ...TEXT_MEMBERS.map(([name]) => name)]) {
      const held = ownPlainMember(entry, member);
      if (held === undefined) continue;
      // an absent value and `null` are the same as no member: the file has none
      if (held !== null && (held.value === undefined || held.value === null)) {
        continue;
      }
      copy[member] = held === null ? NOT_A_VALUE : held.value;
    }
    return copy;
  } catch {
    return null;
  }
}

/**
 * The entries of a list that a tenant answered, as the plain values of the list itself, and how many of its places hold none (a
 * hole, a getter): a list is not read through its prototype, and a place that cannot be read is counted and never skipped
 * without a word. A list that is not one, or cannot be read (a revoked `Proxy`, a trap that throws), is none.
 * @param {unknown} value what the answer holds as the list
 * @returns {{ entries: unknown[]; missing: number } | undefined} the entries in order, and the number of places without one; undefined when it is no list
 */
function entriesOfList(
  value: unknown
): { entries: unknown[]; missing: number } | undefined {
  try {
    if (!Array.isArray(value)) return undefined;
    // the length of a list is a value of its own that does not show among its keys
    const length = Object.getOwnPropertyDescriptor(value, 'length');
    const count =
      length !== undefined && Object.hasOwn(length, 'value')
        ? length.value
        : undefined;
    if (
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < 0
    ) {
      return undefined;
    }
    // only the places that exist are visited: a list that claims a billion places is not walked
    const places = Object.keys(value).filter(
      (key) => /^(?:0|[1-9]\d*)$/.test(key) && Number(key) < count
    );
    const entries = places.map((key) => {
      const held = ownPlainMember(value, key);
      return held === undefined || held === null ? null : held.value;
    });
    return { entries, missing: count - places.length };
  } catch {
    return undefined;
  }
}

/** Whether a copy of an entry holds an id that is a text that is not empty. */
const hasTextId = (copy: Record<string, unknown> | null): boolean =>
  copy !== null && typeof copy._id === 'string' && copy._id !== '';

/**
 * Split the variables that a tenant answered into a file set: one file for each variable, `esvs/variables/<name>.json`, which
 * holds `_id`, `description` and `expressionType` (when the variable has them) and `valueBase64`, which is the placeholder
 * `${ESV_<ID>}` and never the value. Pure: it reads no tenant and no file, prints nothing, and what it is given is not changed;
 * only the members `_id`, `description` and `expressionType` of an entry are read, as plain values of the entry itself. What could
 * not be written is a finding and not thrown, so that one bad entry does not stop the others (see `pullVariablesConfig`). The set
 * owns the folder `esvs/variables` unless a variable of the answer could not be written, and never when a selection was given.
 * @param {object} options the options
 * @param {unknown} options.variables what the tenant answered, the entries of the list, one for each variable
 * @param {ObjectSelector} options.select Optional. The variable to put into the file set (see the facade method `pullVariablesConfig`); every variable when it is left out. It counts only when the options hold it themselves
 * @returns {PullResult} the file set, and the findings
 * @throws {FrodoError} if `variables` is no list
 */
export function splitVariablesConfig(options: {
  variables: unknown;
  select?: ObjectSelector;
}): PullResult {
  // a selection that is refused is the whole answer: one finding, and no file
  const { selector, refused } = selectionOfPull(options, ID_ONLY);
  if (refused !== undefined) return refused;
  const list = entriesOfList(options.variables);
  if (list === undefined) {
    throw new FrodoError(
      'The answer of the tenant holds no list of variables.'
    );
  }
  const copies = list.entries.map(copyOfEntry);
  const mine: PullFinding[] = [];
  const droppedIds = new Set<string>();
  const owners = new Map<string, string>();
  const seen = new Set<string>();
  // the ids in ordinal order, so that of two variables that have one placeholder the id that sorts first keeps it, whatever order
  // the tenant answered in; an id that the answer holds twice is looked at once (the engine says that it is held twice)
  const withIds = copies
    .filter(hasTextId)
    .sort((a, b) => compareOrdinal(a?._id as string, b?._id as string));
  for (const copy of withIds) {
    const id = (copy as Record<string, unknown>)._id as string;
    if (seen.has(id)) continue;
    seen.add(id);
    // an id that is not an id of the type is refused by the engine, with its own sentence, and claims nothing
    if (refusalOfListId(id, '') !== undefined) continue;
    const member = TEXT_MEMBERS.find(
      ([name]) =>
        copy !== null &&
        Object.hasOwn(copy, name) &&
        typeof copy[name] !== 'string'
    );
    if (member !== undefined) {
      mine.push({
        kind: 'refused',
        id,
        message: `its ${member[1]} is not a text`,
      });
      droppedIds.add(id);
      continue;
    }
    const name = placeholderNameOf(id);
    if (!PLACEHOLDER_NAME.test(name)) {
      mine.push({
        kind: 'refused',
        id,
        message:
          'its placeholder is not made of capital letters, digits and underscores',
      });
      droppedIds.add(id);
      continue;
    }
    const first = owners.get(name);
    if (first !== undefined) {
      mine.push({
        kind: 'collision',
        id,
        firstId: first,
        message: 'its placeholder is the placeholder of another variable',
      });
      droppedIds.add(id);
      continue;
    }
    owners.set(name, id);
  }
  const { fileSet, findings } = splitList({
    ...VARIABLES_SPEC,
    objects: copies.filter(
      (copy) => !(hasTextId(copy) && droppedIds.has(copy?._id as string))
    ),
    keepRev: false,
    keepModifiedProperties: false,
    // the placeholder is written as it is, after the escaping that every other `${` of the file gets
    overridesFor: (id) => ({ valueBase64: `\${${placeholderNameOf(id)}}` }),
    select: selector,
  });
  const all: PullFinding[] = [];
  if (selector === undefined) {
    all.push(...findings, ...mine);
    // the places that hold no entry are not about a variable: the sort below puts this finding in front, whatever it follows
    if (list.missing > 0) {
      all.push({
        kind: 'unreadable',
        message:
          list.missing === 1
            ? '1 place of the list holds no entry that can be read'
            : `${list.missing} places of the list hold no entry that can be read`,
      });
    }
  } else {
    // a selection keeps the findings about the selected variable, as the engine does for its own
    const wanted = ownMemberOf(selector, 'id') as string;
    all.push(
      ...findings,
      ...mine.filter(
        (finding) => finding.id === wanted || finding.firstId === wanted
      )
    );
    if (
      !copies.some((copy) => copy !== null && isSelectedEntry(selector, copy))
    ) {
      all.push({
        kind: 'unreadable',
        id: wanted,
        message: 'the list holds no variable with this id',
      });
    }
  }
  // the findings that name no id come first, then the others by id
  const placeOf = (finding: PullFinding) => (finding.id === undefined ? 0 : 1);
  all.sort(
    (a, b) =>
      placeOf(a) - placeOf(b) ||
      (a.id !== undefined && b.id !== undefined
        ? compareOrdinal(a.id, b.id)
        : 0)
  );
  const complete =
    selector === undefined &&
    !all.some(({ kind }) => MISSING_VARIABLE_FINDINGS.includes(kind));
  return {
    fileSet: complete ? fileSet : { ...fileSet, ownedFolders: [] },
    findings: all,
  };
}

/**
 * What is wrong with a file that was read for a push, beyond what the engine checks of the id: an id that the file holds only
 * through `Object.prototype`, a member that is there and is not a text. The sentence names the path and never a value.
 * @param {Record<string, unknown>} object the object of the file, with its placeholders filled
 * @param {string} path the path of the file
 * @returns {string | undefined} the sentence, or undefined when the file is fine
 */
function problemOfFile(
  object: Record<string, unknown>,
  path: string
): string | undefined {
  if (!Object.hasOwn(object, '_id')) {
    return `The file ${path} holds no _id of its own.`;
  }
  for (const [member, words] of [
    ...TEXT_MEMBERS,
    ['valueBase64', 'valueBase64'],
  ]) {
    const value = ownMemberOf(object, member);
    if (value !== undefined && typeof value !== 'string') {
      return `The file ${path} holds a ${words} that is not a text.`;
    }
  }
  return undefined;
}

/**
 * Merge a file set back into the variables. Pure but for what the reader reads: the `.json` files of the folder `esvs/variables`
 * are read, in the order of their paths, and nothing else is listed or read. The id of a variable is the `_id` that its file
 * holds, never the name of the file, and it has to be one name that a request path can hold. A file that cannot be used is a
 * result of its own, with its path for an id and the error, which never holds the id that the file holds: it is not JSON once
 * its placeholders are filled, a placeholder has no value, the id is not an id or is the id of another file, the file holds no
 * `_id` of its own, or `description`, `expressionType` or `valueBase64` is there and is not a text.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. The variable to use (see the facade method `pushVariablesConfig`); every file when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state, which holds the values of the placeholders
 * @returns {Promise<ListRead[]>} one result for each file, in the order of the paths; a file of a variable that was not selected has none
 * @throws {FrodoError} if the reader cannot list the folder, or the selection is refused
 */
export async function mergeVariablesConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<ListRead[]> {
  const { reader, state } = options;
  const select = selectionOf(options);
  const selector =
    select === undefined ? undefined : selectorOrThrow(select, ID_ONLY);
  const reads = await mergeList({
    ...VARIABLES_SPEC,
    reader,
    state,
    select: selector,
  });
  return reads.map((read) => {
    const object = ownMemberOf(read, 'object') as
      Record<string, unknown> | undefined;
    if (ownMemberOf(read, 'error') !== undefined || object === undefined) {
      return read;
    }
    const problem = problemOfFile(object, read.path);
    return problem === undefined
      ? read
      : {
          id: read.path,
          path: read.path,
          error: new FrodoError(problem),
          // a file that held the selected variable and cannot be used is the file of that variable
          ...(selector === undefined ? {} : { selected: true }),
        };
  });
}

/** Whether a value is a list: a revoked `Proxy` is none, and `Array.isArray` throws for it. */
function isList(value: unknown): boolean {
  try {
    return Array.isArray(value);
  } catch {
    return false;
  }
}

/**
 * Whether the answer of a list says that it holds some of the variables only: it carries a paged results cookie, or says that more
 * results remain. The read follows no cookie (it is one request), so such an answer is not the whole list. An answer that cannot be
 * read is taken for cut.
 * @param {unknown} page what the tenant answered
 * @returns {boolean} true if the answer is cut
 */
function isCutAnswer(page: unknown): boolean {
  try {
    if (typeof page !== 'object' || page === null) return true;
    const cookie = ownPlainMember(page, 'pagedResultsCookie');
    if (cookie === null) return true;
    if (
      cookie !== undefined &&
      cookie.value !== undefined &&
      cookie.value !== null &&
      cookie.value !== ''
    ) {
      return true;
    }
    const remaining = ownPlainMember(page, 'remainingPagedResults');
    if (remaining === null) return true;
    return (
      remaining !== undefined &&
      typeof remaining.value === 'number' &&
      remaining.value > 0
    );
  } catch {
    return true;
  }
}

/** The finding for an answer that holds some of the variables only. */
const CUT_LIST_FINDING: PullFinding = {
  kind: 'unreadable',
  message:
    'the tenant says that more variables remain than the answer holds, so the file set would hold some of them only',
};

/**
 * Pull the variables: read the list with one request, the one that `readVariables` sends, as the tenant has it (the value of a
 * variable is never decoded, and no value of the state is put back as a placeholder), and split it. A pull never reads a variable one by one, and never holds a
 * value: the files hold the placeholders of the values. An answer that holds no list is an error and gives no file set: an empty
 * file set would own the folder `esvs/variables`, and a consumer that cleans an owned folder would remove every file of it.
 * @param {object} options the options
 * @param {ObjectSelector} options.select Optional. The variable to put into the file set (see the facade method `pullVariablesConfig`); every variable when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings: what the tenant answered with that is not in it
 * @throws {FrodoError} if the variables cannot be read, or the answer of the tenant holds no list; the error never holds the request that failed
 */
export async function pullVariablesConfig(options: {
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { state } = options;
  // the selection is checked first: one that is refused is the whole answer, and nothing is sent
  const { selector, refused } = selectionOfPull(options, ID_ONLY);
  if (refused !== undefined) return refused;
  let page: unknown;
  try {
    page = await _getVariables({ state });
  } catch (error) {
    // the request that failed holds its headers, which hold the bearer token
    throw new FrodoError('Error reading variables', withoutRequest(error));
  }
  const held = (() => {
    try {
      return typeof page === 'object' && page !== null
        ? ownPlainMember(page, 'result')
        : undefined;
    } catch {
      return undefined;
    }
  })();
  if (held === undefined || held === null || !isList(held.value)) {
    throw new FrodoError(
      'Error reading variables: the answer of the tenant holds no list'
    );
  }
  const pulled = splitVariablesConfig({
    variables: held.value,
    select: selector,
  });
  if (!isCutAnswer(page)) return pulled;
  return {
    fileSet: { ...pulled.fileSet, ownedFolders: [] },
    findings: [CUT_LIST_FINDING, ...pulled.findings],
  };
}

/**
 * Push the variables: merge the files of the folder `esvs/variables` and write each variable with `updateVariable`, which reads
 * the variable and sends the update only when it differs (and always when the state forces the update), one variable after the
 * other in the order of their ids. The value is the `valueBase64` of the file after the fill, as text, and is encoded on the way
 * out. A file that cannot be used, a variable that names an ESV that the tenant does not hold, and a variable that the tenant
 * refuses are the error of their outcome, and the other variables are written. Every usable variable file of the push counts as
 * held for the ESV check for the whole run (see `declareEsvIds`), also one whose own write then fails or that the check refuses,
 * as in a full import, so that one variable may name another. Given a selection, only the file of the selected
 * variable is used: a file of another variable has no outcome and nothing is read, checked or written for it. The push takes no
 * result callback: the outcomes say how it ended.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. The variable to push (see the facade method `pushVariablesConfig`); every variable when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file, in the order of the ids: the id of the variable, or the path of the file when it could not be used, and the error
 * @throws {FrodoError} if the reader cannot list the folder, or the selection is refused
 */
export async function pushVariablesConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const { reader, state } = options;
  // a selection that is refused throws before a file is listed or read; it counts only as a member of the options
  const select = selectionOf(options);
  const selector =
    select === undefined ? undefined : selectorOrThrow(select, ID_ONLY);
  const lists = [
    {
      reads: (
        await mergeVariablesConfig({ reader, select: selector, state })
      ).sort((a, b) => compareOrdinal(a.id, b.id)),
    },
  ];
  if (
    selector !== undefined &&
    settleSelectionOfRealm(lists, selector) !== undefined
  ) {
    // no file holds the selected variable, and none failed: the folder has no outcome of its own to say so
    return [
      {
        id: ownMemberOf(selector, 'id') as string,
        error: new FrodoError(
          `No file of the folder ${VARIABLES_FOLDER} holds the variable that was selected.`
        ),
      },
    ];
  }
  const reads = lists[0].reads;
  // a file that is left alone (a selection found the variable in another file) has its outcome here, among the others in the order
  // of the ids, and nothing is done for it
  const objects = reads
    .map((read, place) => ({ read, place }))
    .filter(({ read }) => skippedOf(read) === undefined)
    .map(({ read, place }) => ({ id: read.id, place }));
  // every usable variable file of this push counts as present for the ESV guard for the whole run, also one whose own write then
  // fails or that the guard refuses, as a full import counts the ESVs of its data, so that a first push of a set in which one
  // variable names another is not refused (the id of a file that cannot be used is its path, which names no ESV)
  const release = declareEsvIds(
    state,
    objects.map(({ id }) => id)
  );
  const ran = await runPerObject({
    objects,
    work: async ({ object }) => {
      const read = reads[object.place];
      const error = ownMemberOf(read, 'error');
      if (error !== undefined) throw error;
      const variable = ownMemberOf(read, 'object') as Record<string, unknown>;
      try {
        await assertEsvPlaceholdersInDataBeforeWrite({
          data: variable,
          fromFiles: true,
          state,
        });
        await updateVariable({
          variableId: read.id,
          value: ownMemberOf(variable, 'valueBase64') as string | undefined,
          description: ownMemberOf(variable, 'description') as
            string | undefined,
          expressionType: ownMemberOf(variable, 'expressionType') as
            VariableExpressionType | undefined,
          noEncode: false,
          state,
        });
      } catch (failure) {
        // the request that failed holds its headers, which hold the bearer token, and its body, which holds the value
        throw withoutRequest(failure);
      }
    },
  }).finally(release);
  let next = 0;
  return reads.map((read) => {
    const skipped = skippedOf(read);
    return skipped === undefined ? ran[next++] : { id: read.path, skipped };
  });
}
