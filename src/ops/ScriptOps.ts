import { v4 as uuidv4 } from 'uuid';
import {
  deleteScript as _deleteScript,
  getScript as _getScript,
  getScriptByName as _getScriptByName,
  getScripts as _getScripts,
  putScript as _putScript,
  getLibraryScriptConfigByName,
  type ScriptSkeleton,
} from '../api/ScriptApi';
import { ResultCallback, type ExportMetaData } from '../ops/OpsTypes';
import { State } from '../shared/State';
import { decode, encode, isBase64Encoded } from '../utils/Base64Utils';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
  verboseMessage,
} from '../utils/Console';
import {
  convertBase64TextToArray,
  convertTextArrayToBase64,
  getMetadata,
  getResult,
  updateRemote,
} from '../utils/ExportImportUtils';
import {
  applyNameCollisionPolicy,
  getCurrentRealmName,
} from '../utils/ForgeRockUtils';
import { isScriptValid } from '../utils/ScriptValidationUtils';
import { FrodoError, isNotFoundError } from './FrodoError';
import { assertEsvPlaceholdersBeforeWrite } from './internal/EsvPlaceholderPrecondition';
import { keepExactMatches } from './internal/ExactMatch';

export type Script = {
  /**
   * Create an empty script export template
   * @returns {ScriptExportInterface} an empty script export template
   */
  createScriptExportTemplate(): ScriptExportInterface;
  /**
   * Read all scripts
   * @param {ScriptFilter} filter Optional script filter
   * @returns {Promise<ScriptSkeleton[]>} a promise that resolves to an array of script objects
   */
  readScripts(filter?: ScriptFilter): Promise<ScriptSkeleton[]>;
  /**
   * List scripts with only lightweight identifying fields (no script body)
   * @param {ScriptFilter} filter Optional script filter
   * @returns {Promise<ScriptSummary[]>} a promise that resolves to an array of lightweight script summaries
   */
  listScripts(filter?: ScriptFilter): Promise<ScriptSummary[]>;
  /**
   * Get the names of library scripts required by the input script object
   *
   * @param {ScriptSkeleton} scriptObj the script object
   * @returns an array of required library script names
   */
  getLibraryScriptNames(scriptObj: ScriptSkeleton): string[];
  /**
   * Read script
   * @param {string} scriptId script id
   * @returns {Promise<ScriptSkeleton>} promise that resolves to a script object
   */
  readScript(scriptId: string): Promise<ScriptSkeleton>;
  /**
   * Read script by name. Only a script whose name is the given name is returned.
   * @param {string} scriptName name of the script
   * @returns {Promise<ScriptSkeleton>} promise that resolves to a script object
   */
  readScriptByName(scriptName: string): Promise<ScriptSkeleton>;
  /**
   * Read a script's plain-text source only, without the surrounding metadata
   * @param {string} scriptId script id
   * @returns {Promise<string>} the decoded script source
   */
  readScriptSource(scriptId: string): Promise<string>;
  /**
   * Read a script's plain-text source only, by name, without the surrounding metadata
   * @param {string} scriptName name of the script
   * @returns {Promise<string>} the decoded script source
   */
  readScriptSourceByName(scriptName: string): Promise<string>;
  /**
   * Create script
   * @param {string} scriptId script id
   * @param {string} scriptName name of the script
   * @param {ScriptSkeleton} scriptData script object
   * @returns {Promise<ScriptSkeleton>} a status object
   * @throws {FrodoError} If the script text names an ESV placeholder (`&{esv.<name>}`, no default) for an ESV that the tenant does not hold, that placeholders may not use (a secret that is not allowed in them), or in a form that is not the documented mapping of the id (a `-` typed in the name) (the error that this one wraps has the code `ESV_PLACEHOLDER_UNRESOLVED`), or that cannot be checked because the ESVs of a Cloud tenant cannot be read (code `ESV_PLACEHOLDER_UNVERIFIED`). Nothing is written. The state option `allowUnresolvedEsvPlaceholders` (`state.setAllowUnresolvedEsvPlaceholders(true)`) allows such a text.
   */
  createScript(
    scriptId: string,
    scriptName: string,
    scriptData: ScriptSkeleton
  ): Promise<ScriptSkeleton>;
  /**
   * Create or update script
   * @param {string} scriptId script id
   * @param {ScriptSkeleton} scriptData script object
   * @returns {Promise<ScriptSkeleton | null>} a script object, or null if no update was made
   * @throws {FrodoError} If the script text names an ESV placeholder (`&{esv.<name>}`, no default) for an ESV that the tenant does not hold, that placeholders may not use (a secret that is not allowed in them), or in a form that is not the documented mapping of the id (a `-` typed in the name) (the error that this one wraps has the code `ESV_PLACEHOLDER_UNRESOLVED`), or that cannot be checked because the ESVs of a Cloud tenant cannot be read (code `ESV_PLACEHOLDER_UNVERIFIED`). Nothing is written. The state option `allowUnresolvedEsvPlaceholders` (`state.setAllowUnresolvedEsvPlaceholders(true)`) allows such a text.
   */
  updateScript(
    scriptId: string,
    scriptData: ScriptSkeleton
  ): Promise<ScriptSkeleton | null>;
  /**
   * Update only a script's source, preserving all other metadata
   * @param {string} scriptId script id
   * @param {string} source new plain-text script source
   * @returns {Promise<ScriptSkeleton>} the updated script object
   * @throws {FrodoError} If the script text names an ESV placeholder (`&{esv.<name>}`, no default) for an ESV that the tenant does not hold, that placeholders may not use (a secret that is not allowed in them), or in a form that is not the documented mapping of the id (a `-` typed in the name) (the error that this one wraps has the code `ESV_PLACEHOLDER_UNRESOLVED`), or that cannot be checked because the ESVs of a Cloud tenant cannot be read (code `ESV_PLACEHOLDER_UNVERIFIED`). Nothing is written. The state option `allowUnresolvedEsvPlaceholders` (`state.setAllowUnresolvedEsvPlaceholders(true)`) allows such a text.
   */
  updateScriptSource(scriptId: string, source: string): Promise<ScriptSkeleton>;
  /**
   * Delete script
   * @param {string} scriptId script id
   * @returns {Promise<ScriptSkeleton>} promise that resolves to a script object
   * @throws {FrodoError} If the script id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteScript(scriptId: string): Promise<ScriptSkeleton>;
  /**
   * Delete script by name. Only a script whose name is the given name is deleted.
   * @param {String} scriptName script name
   * @returns {Promise<ScriptSkeleton>} a promise that resolves to a script object
   * @throws {FrodoError} If no script has the name, or more than one has: nothing is deleted then. A script that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteScriptByName(scriptName: string): Promise<ScriptSkeleton>;
  /**
   * Delete all non-default scripts
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @param {ScriptFilter} filter Optional script filter
   * @returns {Promise<ScriptSkeleton[]>} a promise that resolves to an array of script objects
   * @throws {FrodoError} A script that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteScripts(
    resultCallback?: ResultCallback<ScriptSkeleton>,
    filter?: ScriptFilter
  ): Promise<ScriptSkeleton[]>;
  /**
   * Export all scripts
   * @param {ScriptExportOptions} options script export options
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @returns {Promise<ScriptExportInterface>} a promise that resolved to a ScriptExportInterface object
   */
  exportScripts(
    options?: ScriptExportOptions,
    resultCallback?: ResultCallback<ScriptSkeleton>
  ): Promise<ScriptExportInterface>;
  /**
   * Export script by id
   * @param {string} scriptId script uuid
   * @param {ScriptExportOptions} options script export options
   * @returns {Promise<ScriptExportInterface>} a promise that resolved to a ScriptExportInterface object
   */
  exportScript(
    scriptId: string,
    options?: ScriptExportOptions
  ): Promise<ScriptExportInterface>;
  /**
   * Export script by name
   * @param {string} scriptName script name
   * @param {ScriptExportOptions} options script export options
   * @returns {Promise<ScriptExportInterface>} a promise that resolved to a ScriptExportInterface object
   */
  exportScriptByName(
    scriptName: string,
    options?: ScriptExportOptions
  ): Promise<ScriptExportInterface>;
  /**
   * Import scripts
   * @param {string} scriptId Optional id of script. If supplied, only the script of that id is imported. Takes priority over scriptName if both are provided.
   * @param {string} scriptName Optional name of script. If supplied, only the script of that name is imported
   * @param {ScriptExportInterface} importData Script import data
   * @param {ScriptImportOptions} options Script import options
   * @param {boolean} validate If true, validates Javascript scripts to ensure no errors exist in them. Default: false
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @returns {Promise<ScriptSkeleton[]>} the imported scripts
   */
  importScripts(
    scriptId: string,
    scriptName: string,
    importData: ScriptExportInterface,
    options?: ScriptImportOptions,
    validate?: boolean,
    resultCallback?: ResultCallback<ScriptSkeleton>
  ): Promise<ScriptSkeleton[]>;
};

export default (state: State): Script => {
  return {
    createScriptExportTemplate(): ScriptExportInterface {
      return createScriptExportTemplate({ state });
    },
    async readScripts(filter?: ScriptFilter): Promise<ScriptSkeleton[]> {
      return readScripts({ filter, state });
    },
    async listScripts(filter?: ScriptFilter): Promise<ScriptSummary[]> {
      return listScripts({ filter, state });
    },
    getLibraryScriptNames(scriptObj: ScriptSkeleton): string[] {
      return getLibraryScriptNames(scriptObj);
    },
    async readScript(scriptId: string): Promise<ScriptSkeleton> {
      return readScript({ scriptId, state });
    },
    async readScriptByName(scriptName: string): Promise<ScriptSkeleton> {
      return readScriptByName({ scriptName, state });
    },
    async readScriptSource(scriptId: string): Promise<string> {
      return readScriptSource({ scriptId, state });
    },
    async readScriptSourceByName(scriptName: string): Promise<string> {
      return readScriptSourceByName({ scriptName, state });
    },
    async createScript(
      scriptId: string,
      scriptName: string,
      scriptData: ScriptSkeleton
    ): Promise<ScriptSkeleton> {
      return createScript({ scriptId, scriptName, scriptData, state });
    },
    async updateScript(
      scriptId: string,
      scriptData: ScriptSkeleton
    ): Promise<ScriptSkeleton | null> {
      return updateScript({ scriptId, scriptData, state });
    },
    async updateScriptSource(
      scriptId: string,
      source: string
    ): Promise<ScriptSkeleton> {
      return updateScriptSource({ scriptId, source, state });
    },
    async deleteScript(scriptId: string): Promise<ScriptSkeleton> {
      return deleteScript({ scriptId, state });
    },
    async deleteScriptByName(scriptName: string): Promise<ScriptSkeleton> {
      return deleteScriptByName({ scriptName, state });
    },
    async deleteScripts(
      resultCallback?: ResultCallback<ScriptSkeleton>,
      filter?: ScriptFilter
    ): Promise<ScriptSkeleton[]> {
      return deleteScripts({ filter, resultCallback, state });
    },
    async exportScript(
      scriptId: string,
      options: ScriptExportOptions = {
        deps: true,
        includeDefault: true,
        useStringArrays: true,
      }
    ): Promise<ScriptExportInterface> {
      return exportScript({ scriptId, options, state });
    },
    async exportScriptByName(
      scriptName: string,
      options: ScriptExportOptions = {
        deps: true,
        includeDefault: true,
        useStringArrays: true,
      }
    ): Promise<ScriptExportInterface> {
      return exportScriptByName({ scriptName, options, state });
    },
    async exportScripts(
      options: ScriptExportOptions = {
        deps: true,
        includeDefault: false,
        useStringArrays: true,
      },
      resultCallback = void 0
    ): Promise<ScriptExportInterface> {
      return exportScripts({ options, resultCallback, state });
    },
    async importScripts(
      scriptId: string,
      scriptName: string,
      importData: ScriptExportInterface,
      options = {
        deps: true,
        reUuid: false,
        includeDefault: false,
      },
      validate = false,
      resultCallback = void 0
    ): Promise<ScriptSkeleton[]> {
      return importScripts({
        scriptId,
        scriptName,
        importData,
        options,
        validate,
        resultCallback,
        state,
      });
    },
  };
};

export interface ScriptExportInterface {
  meta?: ExportMetaData;
  script: Record<string, ScriptSkeleton>;
}

/**
 * Script import options
 */
export interface ScriptImportOptions {
  /**
   * Include dependency (library) scripts in export
   */
  deps: boolean;
  /**
   * Generate new UUIDs for all scripts during import.
   */
  reUuid: boolean;
  /**
   * Include default scripts in import if true
   */
  includeDefault: boolean;
  /**
   * Optional script filter to select which scripts to import
   */
  filter?: ScriptFilter;
}

/**
 * Script export options
 */
export interface ScriptExportOptions {
  /**
   * Include dependency (library) scripts in export
   */
  deps: boolean;
  /**
   * Include default scripts in export if true
   */
  includeDefault: boolean;
  /**
   * Use string arrays to store script code
   */
  useStringArrays: boolean;
  /**
   * Optional script filter to select which scripts to export
   */
  filter?: ScriptFilter;
}

export interface ScriptFilterCondition {
  /**
   * Script property to filter by.
   *
   * Supported built-in fields:
   * - `language`: the script engine (`field: 'language'`), such as `JAVASCRIPT` or `GROOVY`
   * - `context` / `use`: the AM script use (`field: 'context'` or `field: 'use'`), such as
   *   `AUTHENTICATION_TREE_DECISION_NODE` or `OAUTH2_ACCESS_TOKEN_MODIFICATION`
   * - `evaluatorVersion`: the script evaluator schema version (`field: 'evaluatorVersion'`), such as
   *   `1.0` (legacy) or `2.0` (nextgen)
   *
   * Any other script property name is matched directly against the script object.
   */
  field: string;
  /**
   * One or more values to match against the selected field.
   * Multiple values are OR-ed together.
   *
   * Examples:
   * - `value: 'javascript'`
   * - `value: ['AUTHENTICATION_TREE_DECISION_NODE', 'OAUTH2_ACCESS_TOKEN_MODIFICATION']`
   * - `value: '2.0'`
   */
  value: string | string[];
}

export interface ScriptFilterGroup {
  /**
   * Logical operator used to evaluate nested filters. Defaults to `AND`.
   */
  operator?: 'AND' | 'OR';
  /**
   * Nested filters evaluated with the selected operator.
   */
  filters: ScriptFilter[];
}

export type ScriptFilter = ScriptFilterCondition | ScriptFilterGroup;

/**
 * Lightweight script identifying fields, without the (potentially large)
 * script body. Returned by {@link listScripts} so callers that only need to
 * enumerate scripts (e.g. to check what exists, or diff against another
 * source of ids) don't have to fetch every script's full body to get there.
 */
export type ScriptSummary = Pick<
  ScriptSkeleton,
  '_id' | 'name' | 'context' | 'language' | 'evaluatorVersion' | 'default'
>;

/**
 * Create an empty script export template
 * @returns {ScriptExportInterface} an empty script export template
 */
export function createScriptExportTemplate({
  state,
}: {
  state: State;
}): ScriptExportInterface {
  return {
    meta: getMetadata({ state }),
    script: {},
  } as ScriptExportInterface;
}

/**
 * Get all scripts
 * @param {ScriptFilter} filter Optional script filter
 * @returns {Promise<ScriptSkeleton[]>} a promise that resolves to an array of script objects
 */
export async function readScripts({
  filter,
  state,
}: {
  filter?: ScriptFilter;
  state: State;
}): Promise<ScriptSkeleton[]> {
  try {
    const { result } = await _getScripts({ state });
    return applyScriptFilter(result, filter);
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} scripts`,
      error
    );
  }
}

/**
 * List scripts with only lightweight identifying fields (no script body)
 *
 * @remarks
 * A realm can hold hundreds of scripts, and {@link readScripts} always
 * returns the full body of every one of them. This is a strip-down wrapper
 * over readScripts (the underlying AM endpoint doesn't currently support
 * field-projection query params here), so it doesn't reduce the network
 * call, but it avoids ever handing large script bodies to a caller that only
 * needs to know what scripts exist.
 *
 * @param {ScriptFilter} filter Optional script filter
 * @returns {Promise<ScriptSummary[]>} a promise that resolves to an array of lightweight script summaries
 */
export async function listScripts({
  filter,
  state,
}: {
  filter?: ScriptFilter;
  state: State;
}): Promise<ScriptSummary[]> {
  const scripts = await readScripts({ filter, state });
  return scripts.map((script) => ({
    _id: script._id,
    name: script.name,
    context: script.context,
    language: script.language,
    evaluatorVersion: script.evaluatorVersion,
    default: script.default,
  }));
}

/**
 * Decodes a script's body to plain text, regardless of whether it is stored
 * as a base64 string or a string array.
 *
 * @param {ScriptSkeleton} scriptData the script object
 * @returns {string} the decoded, plain-text script source
 */
function decodeScriptSource(scriptData: ScriptSkeleton): string {
  return Array.isArray(scriptData.script)
    ? scriptData.script.join('\n')
    : decode(scriptData.script as string);
}

/**
 * Get the names of library scripts required by the input script object
 *
 * @param {ScriptSkeleton} scriptObj the script object
 * @returns {string[]} an array of required library script names
 */
export function getLibraryScriptNames(scriptObj: ScriptSkeleton): string[] {
  const script = decodeScriptSource(scriptObj);
  const regex = /require\(['|"](.+?)['|"]\)/g;
  const matches = [...script.matchAll(regex)];
  return matches.map((m) => String(m[1]));
}

/**
 * Gets all library scripts for a given script recursively
 *
 * @param {ScriptSkeleton} scriptData the script object
 * @returns {ScriptSkeleton[]} all the library scripts needed for the given script
 */
export async function getLibraryScripts({
  scriptData,
  state,
}: {
  scriptData: ScriptSkeleton;
  state: State;
}): Promise<ScriptSkeleton[]> {
  const scripts = await getLibraryScriptsRecurse({
    scriptData,
    scripts: {},
    state,
  });
  return Object.values(scripts);
}

/**
 * Recursive helper method for getting library scripts
 *
 * @param {ScriptSkeleton} scriptData the script object
 */
async function getLibraryScriptsRecurse({
  scriptData,
  scripts = {},
  state,
}: {
  scriptData: ScriptSkeleton;
  scripts: Record<string, ScriptSkeleton>;
  state: State;
}): Promise<Record<string, ScriptSkeleton>> {
  const scriptNames = getLibraryScriptNames(scriptData);
  const scriptObjs = await Promise.all(
    scriptNames
      // Filter is necessary here to prevent infinite recursion if there is a circular dependency
      .filter((scriptName) => !(scriptName in scripts))
      .map((scriptName) => readScriptByName({ scriptName, state }))
  );
  for (const scriptObj of scriptObjs) {
    scripts[scriptObj.name] = scriptObj;
  }
  for (const scriptObj of scriptObjs) {
    await getLibraryScriptsRecurse({
      scriptData: scriptObj,
      scripts,
      state,
    });
  }
  return scripts;
}

/**
 * Get script
 *
 * @param {string} scriptId the script id
 * @returns {Promise<ScriptSkeleton>} a promise that resolves to an array of script objects
 */
export async function readScript({
  scriptId,
  state,
}: {
  scriptId: string;
  state: State;
}): Promise<ScriptSkeleton> {
  try {
    return await _getScript({ scriptId, state });
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} script ${scriptId}`,
      error
    );
  }
}

/**
 * Look the scripts up by the name that the caller typed. The name goes into the filter of the lookup, and a filter can answer more
 * than the script that was named, so only the scripts whose name is the typed name, character for character, are returned.
 * @param {string} scriptName name of the script, as the caller typed it
 * @returns {Promise<ScriptSkeleton[]>} the scripts that have exactly this name
 */
async function _findScriptsByName({
  scriptName,
  state,
}: {
  scriptName: string;
  state: State;
}): Promise<ScriptSkeleton[]> {
  const { result } = await _getScriptByName({ scriptName, state });
  return keepExactMatches(result, scriptName, (script) => script.name);
}

/**
 * Get script by name. Only a script whose name is the given name is returned.
 * @param {string} scriptName name of the script
 * @returns {Promise<ScriptSkeleton>} promise that resolves to a script object
 */
export async function readScriptByName({
  scriptName,
  state,
}: {
  scriptName: string;
  state: State;
}): Promise<ScriptSkeleton> {
  try {
    const scripts = await _findScriptsByName({ scriptName, state });
    switch (scripts.length) {
      case 1:
        return scripts[0];
      case 0:
        throw new FrodoError(
          `${getCurrentRealmName(state) + ' realm'} script '${scriptName}' not found`
        );
      default:
        throw new FrodoError(
          `${scripts.length} ${getCurrentRealmName(state) + ' realm'} scripts '${scriptName}' found`
        );
    }
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} script ${scriptName}`,
      error
    );
  }
}

/**
 * Read a script's plain-text source only, without the surrounding metadata
 * @param {string} scriptId script id
 * @returns {Promise<string>} the decoded script source
 */
export async function readScriptSource({
  scriptId,
  state,
}: {
  scriptId: string;
  state: State;
}): Promise<string> {
  const scriptData = await readScript({ scriptId, state });
  return decodeScriptSource(scriptData);
}

/**
 * Read a script's plain-text source only, by name, without the surrounding metadata
 * @param {string} scriptName name of the script
 * @returns {Promise<string>} the decoded script source
 */
export async function readScriptSourceByName({
  scriptName,
  state,
}: {
  scriptName: string;
  state: State;
}): Promise<string> {
  const scriptData = await readScriptByName({ scriptName, state });
  return decodeScriptSource(scriptData);
}

/**
 * Create script
 * @param {string} scriptId the script id
 * @param {string} scriptName the script name
 * @param {ScriptSkeleton} scriptData script object
 * @returns {Promise<ScriptSkeleton>} a promise resolving to a script object
 */
export async function createScript({
  scriptId,
  scriptName,
  scriptData,
  state,
}: {
  scriptId: string;
  scriptName: string;
  scriptData: ScriptSkeleton;
  state: State;
}): Promise<ScriptSkeleton> {
  debugMessage({ message: `ScriptOps.createOAuth2Client: start`, state });
  scriptData._id = scriptId;
  scriptData.name = scriptName;
  try {
    await _getScript({ scriptId, state });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw new FrodoError(
        `Error checking if ${getCurrentRealmName(state) + ' realm'} script ${scriptId} already exists`,
        error
      );
    }
    try {
      const result = await updateScript({
        scriptId,
        scriptData,
        state,
      });
      debugMessage({ message: `ScriptOps.createOAuth2Client: end`, state });
      return result;
    } catch (error) {
      throw new FrodoError(
        `Error creating ${getCurrentRealmName(state) + ' realm'} script`,
        error
      );
    }
  }
  throw new FrodoError(
    `${getCurrentRealmName(state) + ' realm'} script ${scriptData._id} already exists!`
  );
}

/**
 * Create or update script
 * @param {string} scriptId script uuid
 * @param {ScriptSkeleton} scriptData script object
 * @returns {Promise<ScriptSkeleton | null>} a script object, or null if no update was made
 */
export async function updateScript({
  scriptId,
  scriptData,
  state,
}: {
  scriptId: string;
  scriptData: ScriptSkeleton;
  state: State;
}): Promise<ScriptSkeleton | null> {
  let result;
  try {
    if (Array.isArray(scriptData.script)) {
      scriptData.script = convertTextArrayToBase64(scriptData.script);
    } else if (!isBase64Encoded(scriptData.script)) {
      scriptData.script = encode(scriptData.script);
    }
    result = await updateRemote({
      data: scriptData,
      type: 'script',
      readFn: async () => await readScript({ scriptId, state }),
      updateFn: async () => {
        // the one place where the text of an AM script reaches the tenant (a refused text writes nothing); it runs here and not
        // before the comparison with the remote, so that a script that is identical to the remote makes no ESV request
        await assertEsvPlaceholdersBeforeWrite({
          // the script is base64 here: the lines were converted, or the text was encoded, above
          text: decode(scriptData.script as string),
          state,
        });
        return await _putScript({ scriptId, scriptData, state });
      },
      ignoreAttributes: ['exports'],
      state,
    });
  } catch (error) {
    if (error.response?.status === 409) {
      verboseMessage({
        message: `createOrUpdateScript WARNING: script with name ${scriptData.name} already exists, using renaming policy... <name> => <name - imported (n)>`,
        state,
      });
      const newName = applyNameCollisionPolicy(scriptData.name);
      scriptData.name = newName;
      result = await updateScript({ scriptId, scriptData, state });
      verboseMessage({
        message: `Saved script as ${newName}`,
        state,
      });
    } else
      throw new FrodoError(
        `Error updating ${getCurrentRealmName(state) + ' realm'} script`,
        error
      );
  }
  return result;
}

/**
 * Update only a script's source, preserving all other metadata
 * @param {string} scriptId script uuid
 * @param {string} source new plain-text script source
 * @returns {Promise<ScriptSkeleton>} the updated script object
 */
export async function updateScriptSource({
  scriptId,
  source,
  state,
}: {
  scriptId: string;
  source: string;
  state: State;
}): Promise<ScriptSkeleton> {
  const scriptData = await readScript({ scriptId, state });
  scriptData.script = source;
  return updateScript({ scriptId, scriptData, state });
}

/**
 * Delete script
 * @param {string} scriptId script uuid
 * @returns {Promise<ScriptSkeleton>} a promise resolving to a script object
 */
export async function deleteScript({
  scriptId,
  state,
}: {
  scriptId: string;
  state: State;
}): Promise<ScriptSkeleton> {
  try {
    return await _deleteScript({ scriptId, state });
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} script ${scriptId}`,
      error
    );
  }
}

/**
 * Delete script by name. Only a script whose name is the given name is deleted.
 * @param {String} scriptName script name
 * @returns {Promise<ScriptSkeleton>} a promise that resolves to a script object
 * @throws {FrodoError} If no script has the name, if more than one has, or if the script cannot be deleted.
 */
export async function deleteScriptByName({
  scriptName,
  state,
}: {
  scriptName: string;
  state: State;
}): Promise<ScriptSkeleton> {
  try {
    // the script is looked up by its name and deleted by the id that the tenant lists for it: the id is checked before it is sent
    const scripts = await _findScriptsByName({ scriptName, state });
    if (scripts.length === 0) {
      throw new Error(`Script with name ${scriptName} does not exist.`);
    }
    if (scripts.length > 1) {
      // the sentence holds no name: the name is text that the caller typed, and the caller knows it
      throw new FrodoError(
        'More than one script has this name: none was deleted'
      );
    }
    const [script] = scripts;
    return await _deleteScript({ scriptId: script._id, state });
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} script ${scriptName}`,
      error
    );
  }
}

/**
 * Delete all non-default scripts
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @param {ScriptFilter} filter Optional script filter
 * @returns {Promise<ScriptSkeleton[]>} a promise that resolves to an array of script objects
 */
export async function deleteScripts({
  filter,
  resultCallback,
  state,
}: {
  filter?: ScriptFilter;
  resultCallback?: ResultCallback<ScriptSkeleton>;
  state: State;
}): Promise<ScriptSkeleton[]> {
  const result = await readScripts({ filter, state });
  //Unable to delete default scripts, so filter them out
  const scripts = result.filter((s) => !s.default);
  const deletedScripts = [];
  for (const script of scripts) {
    const result: ScriptSkeleton = await getResult(
      resultCallback,
      `Error deleting ${getCurrentRealmName(state) + ' realm'} script ${script.name}`,
      deleteScript,
      {
        scriptId: script._id,
        state,
      }
    );
    if (result) {
      deletedScripts.push(result);
    }
  }
  return deletedScripts;
}

/**
 * Export script by id
 *
 * @param {string} scriptId script uuid
 * @param {ScriptExportOptions} options script export options
 * @returns {Promise<ScriptExportInterface>} a promise that resolved to a ScriptExportInterface object
 */
export async function exportScript({
  scriptId,
  options = {
    deps: true,
    includeDefault: true,
    useStringArrays: true,
  },
  state,
}: {
  scriptId: string;
  options?: ScriptExportOptions;
  state: State;
}): Promise<ScriptExportInterface> {
  try {
    debugMessage({ message: `ScriptOps.exportScriptById: start`, state });
    const scriptData = await readScript({ scriptId, state });
    const exportData = await prepareScriptExport({
      scriptData,
      options,
      state,
    });
    debugMessage({ message: `ScriptOps.exportScriptById: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} script ${scriptId}`,
      error
    );
  }
}

/**
 * Export script by name
 *
 * @param {string} scriptName script name
 * @param {ScriptExportOptions} options script export options
 * @returns {Promise<ScriptExportInterface>} a promise that resolved to a ScriptExportInterface object
 */
export async function exportScriptByName({
  scriptName,
  options = {
    deps: true,
    includeDefault: true,
    useStringArrays: true,
  },
  state,
}: {
  scriptName: string;
  options?: ScriptExportOptions;
  state: State;
}): Promise<ScriptExportInterface> {
  try {
    debugMessage({ message: `ScriptOps.exportScriptByName: start`, state });
    const scriptData = await readScriptByName({ scriptName, state });
    const exportData = await prepareScriptExport({
      scriptData,
      options,
      state,
    });
    debugMessage({ message: `ScriptOps.exportScriptByName: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} script ${scriptName}`,
      error
    );
  }
}

/**
 * Export all scripts
 *
 * @param {ScriptExportOptions} options script export options
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {Promise<ScriptExportInterface>} a promise that resolved to a ScriptExportInterface object
 */
export async function exportScripts({
  options = {
    deps: true,
    includeDefault: false,
    useStringArrays: true,
  },
  resultCallback = void 0,
  state,
}: {
  options?: ScriptExportOptions;
  resultCallback?: ResultCallback<ScriptSkeleton>;
  state: State;
}): Promise<ScriptExportInterface> {
  const { includeDefault, useStringArrays, filter } = options;
  let scriptList = await readScripts({ filter, state });
  if (!includeDefault)
    scriptList = scriptList.filter((script) => !script.default);
  const exportData = createScriptExportTemplate({ state });
  const indicatorId = createProgressIndicator({
    total: scriptList.length,
    message: `Exporting ${getCurrentRealmName(state) + ' realm'} ${scriptList.length} scripts...`,
    state,
  });
  for (const scriptData of scriptList) {
    updateProgressIndicator({
      id: indicatorId,
      message: `Reading ${getCurrentRealmName(state) + ' realm'} script ${scriptData.name}`,
      state,
    });
    const result: ScriptSkeleton = await getResult(
      resultCallback,
      `Error exporting ${getCurrentRealmName(state) + ' realm'} script ${scriptData.name}`,
      prepareScriptForExport,
      {
        scriptData,
        useStringArrays,
        state,
      }
    );
    if (result) {
      exportData.script[scriptData._id] = result;
    }
  }
  stopProgressIndicator({
    id: indicatorId,
    message: `Exported ${getCurrentRealmName(state) + ' realm'} ${scriptList.length} scripts.`,
    state,
  });
  return exportData;
}

/**
 * Import scripts
 * @param {object} params Params object.
 * @param {string} params.scriptId Optional id of script. If supplied, only the script of that id is imported. Takes priority over scriptName if both are provided.
 * @param {string} params.scriptName Optional name of script. If supplied, only the script of that name is imported
 * @param {ScriptExportInterface} params.importData Script import data
 * @param {ScriptImportOptions} params.options Script import options
 * @param {boolean} params.validate If true, validates Javascript scripts to ensure no errors exist in them. Default: false
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {Promise<ScriptSkeleton[]>} the imported scripts
 */
export async function importScripts({
  scriptId,
  scriptName,
  importData,
  options = {
    deps: true,
    reUuid: false,
    includeDefault: false,
  },
  validate = false,
  resultCallback = void 0,
  state,
}: {
  scriptId?: string;
  scriptName?: string;
  importData: ScriptExportInterface;
  options?: ScriptImportOptions;
  validate?: boolean;
  resultCallback?: ResultCallback<ScriptSkeleton>;
  state: State;
}): Promise<ScriptSkeleton[]> {
  debugMessage({ message: `ScriptOps.importScripts: start`, state });
  const response = [];
  for (const existingId of Object.keys(importData.script)) {
    try {
      const scriptData = importData.script[existingId];
      const doesNotMatchFilter =
        options.filter && !matchesScriptFilter(scriptData, options.filter);
      const isDefault = !options.includeDefault && scriptData.default;
      // Only import script if the scriptName matches the current script. Note this only applies if we are not importing dependencies since if there are dependencies then we want to import all the scripts in the file.
      const shouldNotImportScript =
        !options.deps &&
        ((scriptId && scriptId !== scriptData._id) ||
          (!scriptId && scriptName && scriptName !== scriptData.name));
      if (isDefault || shouldNotImportScript || doesNotMatchFilter) continue;
      debugMessage({
        message: `ScriptOps.importScripts: Importing script ${scriptData.name} (${existingId})`,
        state,
      });
      let newId = existingId;
      if (options.reUuid) {
        newId = uuidv4();
        debugMessage({
          message: `ScriptOps.importScripts: Re-uuid-ing script ${scriptData.name} ${existingId} => ${newId}...`,
          state,
        });
        scriptData._id = newId;
      }
      if (validate) {
        if (!isScriptValid({ scriptData, state })) {
          throw new FrodoError(
            `${getCurrentRealmName(state) + ' realm'} script ${newId} is invalid`
          );
        }
      }
      const result = await updateScript({
        scriptId: newId,
        scriptData,
        state,
      });
      if (result && resultCallback) {
        resultCallback(undefined, result);
      }
      response.push(result);
    } catch (e) {
      if (resultCallback) {
        resultCallback(e, undefined);
      } else {
        throw new FrodoError(
          `Error importing ${getCurrentRealmName(state) + ' realm'} script '${importData.script[existingId].name}'`,
          e
        );
      }
    }
  }
  debugMessage({ message: `ScriptOps.importScripts: end`, state });
  return response.filter((s) => s);
}

function applyScriptFilter(
  scripts: ScriptSkeleton[],
  filter?: ScriptFilter
): ScriptSkeleton[] {
  if (!filter) return scripts;
  return scripts.filter((script) => matchesScriptFilter(script, filter));
}

function matchesScriptFilter(
  script: ScriptSkeleton,
  filter?: ScriptFilter
): boolean {
  if (!filter) return true;
  if ('filters' in filter) {
    const filters = filter.filters ?? [];
    const operator = filter.operator ?? 'AND';
    if (filters.length === 0) return true;
    return operator === 'OR'
      ? filters.some((nestedFilter) =>
          matchesScriptFilter(script, nestedFilter)
        )
      : filters.every((nestedFilter) =>
          matchesScriptFilter(script, nestedFilter)
        );
  }
  const expectedValues = normalizeFilterValues(filter.value);
  const actualValues = getScriptFilterValues(script, filter.field);
  return actualValues.some((actualValue) =>
    expectedValues.includes(actualValue)
  );
}

function getScriptFilterValues(
  script: ScriptSkeleton,
  field: string
): string[] {
  const normalizedField = field.trim().toUpperCase();
  switch (normalizedField) {
    case 'LANGUAGE':
      return normalizeFilterValues(script.language);
    case 'CONTEXT':
    case 'USE':
      return normalizeFilterValues(script.context);
    case 'EVALUATORVERSION':
      return normalizeFilterValues(script.evaluatorVersion ?? '1.0');
    default: {
      const rawValue = Object.entries(script as Record<string, unknown>).find(
        ([key]) => key.toUpperCase() === normalizedField
      )?.[1];
      return normalizeFilterValues(rawValue);
    }
  }
}

function normalizeFilterValues(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => normalizeFilterValues(entry));
  }
  if (value === null || value === undefined) return [];
  const normalizedValue = String(value).trim().toUpperCase();
  return normalizedValue ? [normalizedValue] : [];
}

/**
 * Helper to export a single script (along with any library scripts if applicable)
 *
 * @param {ScriptSkeleton} scriptData The script data to export
 * @param {ScriptExportOptions} options script export options
 * @returns {Promise<ScriptExportInterface>} the script export
 */
async function prepareScriptExport({
  scriptData,
  options = {
    deps: true,
    includeDefault: true,
    useStringArrays: true,
  },
  state,
}: {
  scriptData: ScriptSkeleton;
  options?: ScriptExportOptions;
  state: State;
}): Promise<ScriptExportInterface> {
  const { deps, useStringArrays } = options;
  const exportData = createScriptExportTemplate({ state });
  exportData.script[scriptData._id] = await prepareScriptForExport({
    scriptData,
    useStringArrays,
    state,
  });
  // handle library scripts
  if (deps) {
    for (const script of await getLibraryScripts({ scriptData, state })) {
      exportData.script[script._id] = await prepareScriptForExport({
        scriptData: script,
        useStringArrays,
        state,
      });
    }
  }
  return exportData;
}

/**
 * Helper to prepare a single script for export
 *
 * @param {ScriptSkeleton} scriptData the script data to prepare for export
 * @param {ScriptExportOptions} options script export options
 * @returns {ScriptSkeleton} the prepared script data
 */
async function prepareScriptForExport({
  scriptData,
  useStringArrays,
  state,
}: {
  scriptData: ScriptSkeleton;
  useStringArrays: boolean;
  state: State;
}): Promise<ScriptSkeleton> {
  scriptData.script = convertBase64TextToArray(scriptData.script as string);
  if (!useStringArrays) {
    scriptData.script = scriptData.script.join('\n');
  }
  if (scriptData.context === 'LIBRARY') {
    const { result } = await getLibraryScriptConfigByName({
      scriptName: scriptData.name,
      state,
    });
    const config = result.find((s) => s._id === scriptData._id);
    return {
      ...scriptData,
      ...config,
    };
  }
  return scriptData;
}
