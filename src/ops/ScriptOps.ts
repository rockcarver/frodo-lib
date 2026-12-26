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
import { withTrailingNewline } from '../utils/ExportFileFormatUtils';
import {
  convertBase64TextToArray,
  convertTextArrayToBase64,
  getMetadata,
  getResult,
  updateRemote,
} from '../utils/ExportImportUtils';
import { encodedName, nameInFolder } from '../utils/FileSetPathUtils';
import { type FileSetReader } from '../utils/FileSetUtils';
import {
  applyNameCollisionPolicy,
  getCurrentRealmName,
} from '../utils/ForgeRockUtils';
import { listedIdOf } from '../utils/RequestPathUtils';
import { isScriptValid } from '../utils/ScriptValidationUtils';
import { FrodoError, isNotFoundError } from './FrodoError';
import { assertEsvPlaceholdersBeforeWrite } from './internal/EsvPlaceholderPrecondition';
import { keepExactMatches } from './internal/ExactMatch';
import {
  listedRealm,
  mergeAndWriteRealmList,
  mergeRealmList,
  ownPlainMember,
  readAndSplitRealmList,
  selectionOf,
  splitRealmList,
  type ListRead,
  type RealmRead,
  type RealmSpecOf,
} from './internal/FileSetEngine';
import { readReferencedTexts } from './internal/ObjectFolderEngine';
import type {
  ConfigTypeDescriptor,
  ObjectSelector,
  PullResult,
  PushOutcome,
} from './OpsTypes';
import { getRealms } from './RealmOps';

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
   * @throws {FrodoError} If the script id is not a plain id: it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank. It is refused before any request, and nothing is sent. If the script cannot be deleted.
   */
  deleteScript(scriptId: string): Promise<ScriptSkeleton>;
  /**
   * Delete script by name. Only a script whose name is the given name is deleted.
   * @param {String} scriptName script name
   * @returns {Promise<ScriptSkeleton>} a promise that resolves to a script object
   * @throws {FrodoError} If no script has the name, or more than one has: nothing is deleted then. If the id that the tenant lists for the script is not a plain id (it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank): the script is not deleted, no request for it is sent, and the error names the script by its name, never by the id.
   */
  deleteScriptByName(scriptName: string): Promise<ScriptSkeleton>;
  /**
   * Delete all non-default scripts
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @param {ScriptFilter} filter Optional script filter
   * @returns {Promise<ScriptSkeleton[]>} a promise that resolves to an array of script objects
   * @throws {FrodoError} A script that the tenant lists with an id that is not a plain id (it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank) is not deleted and counts as one that failed, as a delete that fails does: no request is sent for it, and the others are still tried.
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
  /**
   * Pull the scripts of every realm (or of one realm) as a file set, whatever their language. For each script the file set holds its configuration, `realms/<realm folder>/scripts/scripts-config/<id>.json`, with a reference to the text file, `{ "file": "scripts-content/<context>/<name>.js" }`, in the place of the script text, and the text itself in that file, `realms/<realm folder>/scripts/scripts-content/<context>/<name>.js`, where the folder of a realm is its name (`root` for the root realm). The text file ends in `.groovy` for a script whose language is `GROOVY` and in `.js` for every other language (a missing language, a text that the tenant does not know, and a language that cannot be read as a plain value of the script itself are `.js`; a language that is a value of the script itself and is not a text, a number or a list for example, is a `not-of-type` finding and the script has no file); the ending is a name and nothing more: the language stays in the configuration as the tenant has it, and a push takes the language from the configuration and the text from the file that it refers to, whatever the ending of that file is, and never infers the one from the other. The text is written as the tenant holds it: tabs and line ends are kept, a `${` is not escaped, and a newline is added at the end when the text has none. The file set owns the folders `scripts-config` and `scripts-content` of every realm that was read, also when the realm has no script. The pull reads the list of realms when no realm was asked for, and then the list of the scripts of each realm, which is one request for each realm: a script, or a library of a script, is never read a second time. The configuration is the script as the tenant has it, with the modified properties and without its `_rev`, with the keys in order and every `${` escaped, so that a push reads it as text. The name of the configuration file is the id of the script and the name of the text file is the name of the script, each made into a name that a file can have (the characters of a path are written as `%XX`, and a name that is too long for its ending is cut and ends with a checksum of the whole name; the ending counts in the length, so that a Groovy script is cut at a shorter name than a script of another language). What cannot be written is a finding and not an error, so one bad entry does not stop the others: a script whose id is not one name or holds `${`, whose name or context is not a name that a file can have, or whose text is not a text, is a `refused` finding; a script whose files are files of an earlier script on a file system that ignores case or Unicode form (the id that sorts first keeps them) is a `collision` finding that names that script, and none of its files is written. A realm that cannot be read is an `unreadable` finding that names its folder, and the other realms are still pulled; it owns no folder, so that a caller that cleans owned folders removes nothing for it. A realm whose folder is the folder of an earlier realm on a file system that ignores case or Unicode form is a `collision` finding. A list of realms that cannot be read is one `unreadable` finding that names the list (`realms`). The root realm of a Cloud deployment has no scripts and no request is made for it: it is left out of the list of realms, and answered with a `notice` finding when it was asked for. The id of a finding is `<realm folder>/<id>`, and `<realm folder>` for a finding about the realm. A secret is not written: where an object holds one (a member that is named like a secret, a header that carries a credential, a private key or an address with a password), the file has the placeholder of a variable, `${TYPE_REALM_OBJECT_MEMBER}`, in its place and a `notice` finding says so, and a push fills it from the variable of that name; a secret that no variable can stand for, such as a private key inside a script, gives the object no file and a `refused` finding. Nothing is written: the caller writes the file set where it wants it.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {ObjectSelector} select Optional. Pull only the scripts that this names: the script with an id (`{ id }`), the script with a name (`{ name }`) or the scripts whose name starts with one of the prefixes (`{ prefixes }`), exactly one of the three; every script when it is left out. The pull sends the same requests as the pull of every script (the list of realms when no realm was asked for, and the list of the scripts of each realm), splits the whole list, so that the names of the files and the collisions are decided as they are for every script, and keeps what is about the selected scripts: their files, and the findings about them. A finding about a script that was selected has its `name` when the script has one, as it has its `id`; a finding about another script is not in the result, except a `collision` that names a selected script as the one that has the file name. An id that the answer of the tenant holds twice stands for the script that comes first, the one whose files are written: a selection that names only a later script with that id gives no file, and the findings about the id carry the name of the script that it names. A realm that was read and holds no script with the selected id is one `unreadable` finding, `<realm folder>/<id>`; one that holds none with the selected name is an `unreadable` finding that has the `name` and no `id`; a selection by prefix that matches nothing gives no finding. The file set owns no folder, so that a caller that cleans owned folders removes nothing. A selection that is refused (not an object, none of the three, more than one, a text that is empty, a list that is empty or has a hole or an entry that is not a text that is not empty, a member that is none of the three, or a member that is not a plain value of the object itself: a getter, one that is not enumerable) is one `refused` finding that holds neither an id nor a name, and nothing is sent. Only the members that the selection holds itself count: one that only its prototype holds is not read, so it is ignored when the selection holds one member itself, and a selection that holds none itself is refused as one that holds none. The selection is read once and copied: nothing that the caller does to it afterwards reaches the pull, and what it does when it is read (a getter or a revoked `Proxy` that throws) is a refusal too. The findings of a realm, of the list of realms and of the root realm of a Cloud deployment are the findings of the pull of every script.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullScriptsConfig(
    realm?: string,
    select?: ObjectSelector
  ): Promise<PullResult>;
  /**
   * Push the scripts from a file set: for every realm that the file set has a folder for (or the one that was asked for), list the folder `realms/<realm folder>/scripts/scripts-config` through the reader, read every file of it whose name ends in `.json` (no other file is read), fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), read the text file that the `script` of the configuration refers to, and write each script with `updateScript`, with the state set to its realm. The text is read as it is: no placeholder in it is filled, and it is encoded by the push, so a text that happens to be valid base64 is still a text. The reference has to be the one that a pull wrote: a reference that a placeholder made, or that leaves `realms/<realm folder>/scripts`, makes the file one that cannot be used, and so does a script without a name that is a text and is not blank. The id of a script is the `_id` that its file holds once its placeholders are filled (a placeholder can make it), and never the name of the file; it has to be one name and must not hold `${`. The scripts of a realm are written in the order of their ids, realm by realm, and a script that is identical to the tenant's is not written (a script that the tenant already holds with another script's name is written under a name with a number, as `updateScript` does). The root realm of a Cloud deployment is not visited. Two files of one folder whose ids differ only in case are not both pushed: the later file (in the order of the paths) fails with an error that names the path of the earlier one. A script is never deleted. Whatever fails for a script (a file that cannot be read or is not JSON, a placeholder that has no value, a refused id, a refusal of the tenant) is the error of its outcome, and the push does not throw for it: the other scripts are pushed. A script whose text names an ESV placeholder (`&{esv.<name>}`, no default) for an ESV that the tenant does not hold is refused before any request writes it, with the error of the check (code `ESV_PLACEHOLDER_UNRESOLVED`, or `ESV_PLACEHOLDER_UNVERIFIED` when the ESVs cannot be read); the text is checked only for a script that differs from the tenant's, and the switch `allowUnresolvedEsvPlaceholders` of the state allows such a script. No other member is checked, as the commands did not: a description that names such an ESV is written as it stands in the file. The id of an outcome is `<realm folder>/<id>`, or the path of the file when it could not be used.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
   * @param {ObjectSelector} select Optional. Push only the scripts that this names: the script whose `_id` is an id (`{ id }`), the script with a name (`{ name }`) or the scripts whose name starts with one of the prefixes (`{ prefixes }`), exactly one of the three; every script when it is left out. The files are listed and read as they are for every script (the placeholders are filled and the id is checked), and the script that a file holds, as it holds it after the placeholders are filled, is matched. The file of a script that was not selected is not used: it has no outcome, nothing is sent for it, its text is not read and its ESVs are not checked. A selected script goes through every step that it goes through when every script is pushed, in the same order: the text, the check of the ESVs that its text names, and the write. Of two files with one id only the selected ones count, so that a file of another script with that id is no reason to refuse the selected one. A file that cannot be used (it is not JSON, holds no id, refers to a text that is not there) has its error as its outcome, as it does when every script is pushed, unless a script that was selected was found in another file of its realm: then its outcome is `skipped` and has no error, because the file is not the one that was asked for. The error of a file that holds a selected script is always the error of its outcome. A realm in which no file holds the script that an id or a name selects, and no file failed, has one outcome with an error whose id is the realm folder; a selection by prefix that matches nothing has none. A selection that is refused (not an object, none of the three, more than one, a text that is empty, a list that is empty or has a hole or an entry that is not a text that is not empty, a member that is none of the three, or a member that is not a plain value of the object itself: a getter, one that is not enumerable) throws before a file is listed or read, with a message that holds nothing of what the caller gave. Only the members that the selection holds itself count: one that only its prototype holds is not read, so it is ignored when the selection holds one member itself, and a selection that holds none itself is refused as one that holds none. The selection is read once and copied: what it does when it is read (a getter or a revoked `Proxy` that throws) is a refusal too.
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each file, realm by realm, in the order of the ids, each with the id and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `realms`, or the selection is refused
   */
  pushScriptsConfig(
    reader: FileSetReader,
    realm?: string,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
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
    async pullScriptsConfig(realm, select) {
      return pullScriptsConfig({ realm, select, state });
    },
    async pushScriptsConfig(reader, realm, select) {
      return pushScriptsConfig({ reader, realm, select, state });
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
  // `require( 'x' )` is the same call as `require('x')`: blanks around the bracket and inside it count for nothing
  const regex = /require\s*\(\s*['"](.+?)['"]\s*\)/g;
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
 * Delete script. The id is checked before any request (a script id is a plain id: see `deleteScript` of the api layer), whether a
 * caller typed it or a list that the tenant gave held it.
 * @param {string} scriptId script uuid
 * @returns {Promise<ScriptSkeleton>} a promise resolving to a script object
 * @throws {FrodoError} If the script id is not a plain id: nothing is sent. If the script cannot be deleted.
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
 * @throws {FrodoError} If no script has the name, if more than one has, if the id that the tenant lists for the script is not a plain id (nothing is sent for it), or if the script cannot be deleted.
 */
export async function deleteScriptByName({
  scriptName,
  state,
}: {
  scriptName: string;
  state: State;
}): Promise<ScriptSkeleton> {
  try {
    // the script is looked up by its name and deleted by the id that the tenant lists for it: `_deleteScript` (the api layer) checks
    // that id, which is text that the tenant gave, before it sends the request, and the error names the script by its name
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
    return await _deleteScript({
      scriptId: listedIdOf(script) as string,
      state,
    });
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
        scriptId: listedIdOf(script) as string,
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

// ── The scripts as a file set ───────────────────────────────────────────────────────────────────────────────────────
//
// A type that is visited by realm: for each realm the configuration of each script, of any language, in
// `realms/<realm folder>/scripts/scripts-config/<id>.json` and its text in
// `realms/<realm folder>/scripts/scripts-content/<context>/<name>.groovy` for a Groovy script and `<name>.js` for every other
// language. The functions for a realm are the engine's (`splitRealmList`,
// `readAndSplitRealmList`, `mergeRealmList` and `mergeAndWriteRealmList`), and the text is what the engine calls a companion file
// (see `ListCompanions` in `internal/FileSetEngine.ts`). What this type tells them: where the files are, that an id is one name,
// what the files keep (the modified properties, not `_rev`), which scripts are its own (all of them, whatever the language), how
// the text files are named, and that the write is `updateScript`, which checks the text of a script for the ESVs that it names.

/**
 * The scripts in the registry of the configuration types. The type is static and is visited by realm, and every deployment offers
 * it. The order numbers are the place of the type in the list of the full pull (the 23rd) and in the list of static types that the
 * full static pull and push share (the 25th), in tens.
 */
export const scriptsConfigType: ConfigTypeDescriptor = {
  key: 'scripts',
  scope: 'realm',
  isStatic: true,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 230,
  importOrder: 250,
  volume: 'bounded',
  pull: pullScriptsConfig,
  push: pushScriptsConfig,
  secrets: 'replace',
};

/**
 * Whether a value is a text that a script can hold: a text, or a list of lines.
 * @param {unknown} value the `script` member of a script
 * @returns {boolean} true for a text, and for a list of texts
 */
const isScriptText = (value: unknown): boolean =>
  typeof value === 'string' ||
  (Array.isArray(value) && value.every((line) => typeof line === 'string'));

/** Whether a value is a JSON object: not `null`, not a list. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The ending of the text file of a script: `.groovy` for a script whose language is exactly the text `GROOVY`, and `.js` for every
 * other language, for a script that has none and for a language that is not a plain value of the script itself (an accessor, a
 * member that does not show among its keys, one that only the prototype holds). A language that is a plain value of the script
 * itself and is not a text (a number, a list, an object, a symbol, a big integer) has no ending: the script is not written, as
 * every script that was not a JavaScript script was not written before the other languages were. The language reaches no path but
 * through this one comparison, so that no value of it can put a character into a file name; the ending is a name and nothing more:
 * a push takes the language from the configuration and the text from the file that it refers to, whatever the ending of that file
 * is.
 * @param {Record<string, unknown>} entry the script as the tenant answered it
 * @returns {'.groovy' | '.js' | undefined} the ending of the text file, or undefined for a language that is not a text
 */
const textEndingOf = (
  entry: Record<string, unknown>
): '.groovy' | '.js' | undefined => {
  const language = ownPlainMember(entry, 'language')?.value;
  if (language !== undefined && typeof language !== 'string') return undefined;
  return language === 'GROOVY' ? '.groovy' : '.js';
};

/**
 * What the engine needs to know about the folders of the scripts of a realm: where they are, that an id is one name, which
 * entries are scripts of the type, what a script is turned into, and how a push reads it back.
 * @param {string} realmFolder the folder of the realm below `realms`
 * @returns {ListSpec} the spec for the folders of the realm
 */
const scriptsSpecOf: RealmSpecOf = ({ realmFolder }) => {
  const base = `realms/${realmFolder}/scripts`;
  return {
    folder: `${base}/scripts-config`,
    idPrefix: '',
    type: scriptsConfigType,
    companions: {
      ownedFolders: [`${base}/scripts-content`],
      planOf: (entry) => {
        if (!isScriptText(entry.script)) {
          return { refused: 'its script is not a text' };
        }
        let reference: string;
        try {
          if (typeof entry.context !== 'string') {
            throw new Error('its context is not a text');
          }
          if (typeof entry.name !== 'string') {
            throw new Error('its name is not a text');
          }
          // the name of a script is the start of the name of its text file, which ends with `.groovy` for a Groovy script and with `.js`
          // for every other language: the ending is part of the budget of the name, so that a name is cut for the ending that it gets
          const ending = textEndingOf(entry);
          if (ending === undefined) {
            return { notOfType: 'its language is not a text' };
          }
          reference = `scripts-content/${nameInFolder(entry.context)}/${encodedName(entry.name, ending)}${ending}`;
        } catch {
          return {
            refused:
              'its name or its context is not a name that a file can have',
          };
        }
        return {
          object: { ...entry, script: { file: reference } },
          files: [
            {
              path: `${base}/${reference}`,
              // a text file ends with a newline, as the text files of this layout always did; the text is not changed otherwise
              text: withTrailingNewline(
                decodeScriptSource(entry as ScriptSkeleton)
              ),
            },
          ],
        };
      },
      readTexts: async ({ object, text, path, reader, state }) => {
        // the tenant needs a name, and a blank one is refused by it: the file is not used
        if (typeof object.name !== 'string' || object.name.trim() === '') {
          throw new FrodoError(
            `The file ${path} cannot be used: the script has no name that is a text and not blank.`
          );
        }
        const file = isRecord(object.script) ? object.script.file : undefined;
        if (typeof file !== 'string') {
          throw new FrodoError(
            `The file ${path} cannot be used: its script is not a reference to a file.`
          );
        }
        await readReferencedTexts({
          references: [
            {
              file,
              at: ['script'],
              label: 'the script',
              put: (value) => {
                object.script = value;
              },
            },
          ],
          folder: base,
          folderWords: 'the folder of the scripts',
          path,
          data: object,
          given: text,
          reader,
          state,
        });
      },
      // `updateScript` checks the text as script text before it writes it, and only for a script that differs from the tenant's;
      // the engine checks no member, as the commands wrote them: a description that names an ESV is written as it stands in the file
      esvCheckedByWriteOnly: true,
    },
  };
};

/**
 * Split the scripts that a tenant answered into a file set: for each script, of any language, its configuration and its text, in the
 * folders of its realm (see `pullScriptsConfig`). Pure: it reads no tenant and no file, and prints nothing.
 * A realm whose folder is the folder of an earlier realm on a file system that ignores case or Unicode form is a `collision`
 * finding and leaves nothing in the set: the set would not be one that a file system can hold.
 * @param {Record<string, unknown[]>} scripts the list that the tenant answered for each realm, as `readScripts` gives it; they are not changed
 * @returns {PullResult} the file set, and the findings (the ids are `<realm folder>/<id>`, and `<realm folder>` for a finding about a realm)
 */
export function splitScriptsConfig({
  scripts,
}: {
  scripts: Record<string, unknown[]>;
}): PullResult {
  return splitRealmList({
    answers: Object.entries(scripts).map(([realm, objects]) => ({
      realm,
      read: { lists: [{ objects }] },
    })),
    specOf: scriptsSpecOf,
    keepRev: false,
    keepModifiedProperties: true,
    findRealmCollisions: true,
  });
}

/**
 * Merge a file set back into the scripts of every realm that it has a folder for: the `.json` files of the folder `scripts-config`
 * of each realm are read, in the order of their paths, and the text that each refers to; nothing else is listed or read. The id of
 * a script is the `_id` that its file holds, never the name of the file. A file that cannot be used is a result of its own with its
 * path and the error, which never holds the id that the file holds or the reference to the text. Pure but for what the reader
 * reads.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; every realm that the file set has a folder for when it is left out
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, ListRead[]>>} the files of each realm, with the script of each file that could be used (its `script` is the text)
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergeScriptsConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<Record<string, ListRead[]>> {
  const merged: [string, ListRead[]][] = [];
  for (const files of await mergeRealmList({
    reader,
    realm,
    specOf: scriptsSpecOf,
    state,
  })) {
    merged.push([files.realm, files.lists.flatMap((list) => list.reads)]);
  }
  return Object.fromEntries(merged);
}

/**
 * What a read of the scripts of one realm gives the engine: the list of the realm, one request.
 * @param {State} state the state, which is set to the realm
 * @returns {Promise<RealmRead>} the scripts of the realm as the tenant has them
 * @throws {FrodoError} if the list cannot be read or the answer holds no list
 */
async function readScriptsOfRealm({
  state,
}: {
  state: State;
}): Promise<RealmRead> {
  const scripts = await readScripts({ state });
  // an answer that holds no list is not an empty list: a caller that cleans the folders that a set owns would remove every
  // script that the realm holds
  if (!Array.isArray(scripts)) {
    throw new FrodoError(
      'Error reading the scripts: the answer of the tenant holds no list'
    );
  }
  return { lists: [{ objects: scripts }] };
}

/**
 * Pull the scripts: for every realm that is visited, read the list of its scripts (one request each, in the realm), and split it
 * (see `Script.pullScriptsConfig` of the facade for the files and the findings). A script is the list item, so no request is made
 * for one script. A read that fails is the finding of its realm and gives no file set for it: an empty file set would own the
 * folders, and a caller that cleans an owned folder would remove every script that it holds.
 * @param {object} options the options
 * @param {string} options.realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {ObjectSelector} options.select Optional. The script or scripts to put into the file set (see `Script.pullScriptsConfig` of the facade); every script when it is left out. The requests are those of the pull of every script. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullScriptsConfig(options: {
  realm?: string;
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { realm, state } = options;
  return readAndSplitRealmList({
    realm,
    realmNames: async () =>
      (await getRealms({ state })).map((r) => listedRealm(r) as string),
    readRealm: () => readScriptsOfRealm({ state }),
    specOf: scriptsSpecOf,
    keepRev: false,
    keepModifiedProperties: true,
    findRealmCollisions: true,
    // the selection counts only when the options hold it themselves, and what it is is checked by the engine
    select: selectionOf(options) as ObjectSelector | undefined,
    state,
  });
}

/**
 * Push the scripts: merge the files of the folders of every realm and write each script with `updateScript`, one script at a time,
 * in the order of the ids (see `Script.pushScriptsConfig` of the facade for what a file must hold and what is refused). The text of
 * a script is a text, so it is encoded before `updateScript` is asked for it: a text that is valid base64 is not taken for an
 * encoded one. The push takes no result callback: the outcomes say how it ended.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {string} options.realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
 * @param {ObjectSelector} options.select Optional. The script or scripts to push (see `Script.pushScriptsConfig` of the facade); every script when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file
 * @throws {FrodoError} if the reader cannot list the folder `realms`, or the selection is refused
 */
export async function pushScriptsConfig(options: {
  reader: FileSetReader;
  realm?: string;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  const { reader, realm, state } = options;
  return mergeAndWriteRealmList({
    reader,
    realm,
    // the selection counts only when the options hold it themselves, and what it is is checked by the engine
    select: selectionOf(options) as ObjectSelector | undefined,
    specOf: scriptsSpecOf,
    state,
    write: async ({ id, object }) => {
      const scriptData = object as ScriptSkeleton;
      // the text of a file is text: `updateScript` takes a text that is valid base64 for an encoded one, so it is encoded here
      scriptData.script = encode(scriptData.script as string);
      return updateScript({ scriptId: id, scriptData, state });
    },
  });
}
