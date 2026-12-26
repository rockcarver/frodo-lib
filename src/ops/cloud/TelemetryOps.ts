import {
  deleteTelemetryExporter,
  getTelemetryExporters,
  LogExporterSkeleton,
  OtlpExporterSkeleton,
  putTelemetryExporter,
  SplunkExporterSkeleton,
  TelemetryExporterCategory,
  TelemetryExporters,
} from '../../api/cloud/TelemetryApi';
import { State } from '../../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../../utils/Console';
import { getMetadata } from '../../utils/ExportImportUtils';
import {
  assertFileSetPath,
  isOneSafeSegment,
  nameInFolder,
  shownInMessage,
} from '../../utils/FileSetPathUtils';
import {
  buildFileSet,
  compareOrdinal,
  type FileSetEntry,
  type FileSetReader,
  type VirtualFile,
} from '../../utils/FileSetUtils';
import { isPlainId } from '../../utils/RequestPathUtils';
import {
  createVariableNames,
  secretVariableName,
} from '../../utils/secrets/PullRule';
import { type ReferenceNamer } from '../../utils/secrets/ReplaceSecrets';
import { removeUserInfo } from '../../utils/SensitiveDataUtils';
import { FrodoError } from '../FrodoError';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  resetEsvNamesWrittenInFiles,
} from '../internal/EsvPlaceholderPrecondition';
import {
  assignFileNames,
  fileOfObject,
  isSelected,
  listFolderAsSpelled,
  ownMemberOf,
  ownPlainMember,
  readFileSetJson,
  runPerObject,
  selectionOf,
  selectionOfPull,
  selectorOrThrow,
  settleSelectionOfRealm,
  skippedOf,
  withoutRequest,
  type ListRead,
} from '../internal/FileSetEngine';
import { entryPlacesOf } from '../internal/SecretReferences';
import { SecretRefusal } from '../internal/SecretRuleStep';
import {
  ConfigTypeDescriptor,
  ExportMetaData,
  ObjectSelector,
  PullFinding,
  PullResult,
  PushOutcome,
} from '../OpsTypes';

export type Telemetry = {
  /**
   * Read all telemetry exporters
   * @returns {Promise<TelemetryExporters>} a promise resolving to the telemetry exporters
   */
  readTelemetry(): Promise<TelemetryExporters>;
  /**
   * Export telemetry exporters, optionally filtered by id and/or category
   * @param {string} exporterId optional exporter id to filter by
   * @param {TelemetryExporterCategory} category optional category to filter by
   * @returns {Promise<TelemetryExportInterface[]>} a promise resolving to a TelemetryExportInterface object
   */
  exportTelemetry(
    exporterId?: string,
    category?: TelemetryExporterCategory
  ): Promise<TelemetryExportInterface>;
  /**
   * Import telemetry exporters
   * @param {TelemetryExportInterface} importData telemetry import data
   * @param {string} exporterId optional exporter id; if provided, only imports the specified exporter
   * @param {TelemetryExporterCategory} category optional exporter category; if provided, only imports exporters of the specified category
   * @returns {Promise<LogExporterSkeleton[]>} the imported log exporters
   */
  importTelemetry(
    importData: TelemetryExportInterface,
    exporterId?: string,
    category?: TelemetryExporterCategory
  ): Promise<LogExporterSkeleton[]>;
  /**
   * Create or update a telemetry exporter
   * @param {TelemetryExporterCategory} category exporter category
   * @param {string} exporterId exporter id
   * @param {LogExporterSkeleton} exporterData exporter configuration
   * @returns {Promise<LogExporterSkeleton>} the updated exporter
   */
  updateTelemetry(
    category: TelemetryExporterCategory,
    exporterId: string,
    exporterData: LogExporterSkeleton
  ): Promise<LogExporterSkeleton>;
  /**
   * Delete telemetry exporters
   * @param {string} exporterId optional exporter id; if provided, only deletes the specified exporter. An empty one, or one that is not a text, is refused before any request: only leaving it out (or `null`) deletes every exporter
   * @param {TelemetryExporterCategory} category optional exporter category; if provided, only deletes exporters in the specified category
   * @returns {Promise<LogExporterSkeleton[]>}
   * @throws {FrodoError} An exporter that the tenant lists with an id that leaves the route of the request is not deleted and ends the call, as a delete that fails does: the request for it is refused.
   */
  deleteTelemetry(
    exporterId?: string,
    category?: TelemetryExporterCategory
  ): Promise<LogExporterSkeleton[]>;
  /**
   * Pull the telemetry log exporters as a file set: one JSON file for each exporter, `telemetry/<category>/<name>.json`, where the category is `otlp` or `splunk` and the name is the id of the exporter as a file name (an id that is not one file name is written with `%XX`, a long one is cut and ends with a checksum). The file holds the exporter as the tenant has it, without `_rev` and the modified properties, with the keys in order, every `${` escaped and a newline at the end. The value of every header is replaced by the placeholder `${TELEMETRY_HEADER_<CATEGORY>_<ID>_<HEADER>}` (capital letters, each `-` written as `_`), so that a file never holds the value of a header and a push fills it from the value that the caller supplies for that name. The exporters are read once, with `readTelemetry`, and nothing is written: the caller writes the file set where it wants it. An exporter that cannot be written is a finding and not an error, so that one bad entry does not stop the others. An entry that is not an object that holds an id that is a text, and a category whose list cannot be read, are `unreadable`. `refused` are: an id that is not one name that a request path can hold (a slash, `..`, `?`, `;` or a blank at an end, say) or that holds `${`; an exporter that holds a member named `__proto__` or a value that is not plain data; headers that are not an object, or a header name whose placeholder a file cannot hold (a `}`, a `${`, a quote, a backslash, a control character or a line separator); two headers that have one placeholder name; a `basicAuth` that is not an object; and a secret that no variable can stand for (a number at a member whose name holds a secret, say). Any other secret in the clear gets a variable of the rule of the pull for secrets (`frodo.utils.secrets`), with a `notice` finding that names the place and the variable and never the value: a `token`, a `basicAuth.password`, another member whose name holds a secret or a private key is written as `${TELEMETRY_<CATEGORY>_<ID>_<PLACE>}`, and an endpoint with a user name or a password as `${TELEMETRY_<CATEGORY>_<ID>_ENDPOINT}`; an id that is not lower-case letters and digits ends such a variable with a checksum. A push fills them as it fills the placeholders of the headers. A second exporter with the id of another, one whose file is the file of another on a file system that ignores case, and one whose header has the placeholder of a header of an earlier exporter are a `collision`. A category that the answer holds and that is neither `otlp` nor `splunk` is a `notice`. The id of a finding is `<category>/<id>`, or the category. The file set owns the folder `telemetry/<category>` of each category that the answer holds a list for and whose every exporter was written (a caller that cleans an owned folder would remove the file of an exporter that was refused, so none is owned then).
   * @param {TelemetryExporterCategory} category Optional. Pull only the exporters of this category, `otlp` or `splunk`; both when it is left out (`null` is left out too). Another value is one `refused` finding, and no request is sent
   * @param {ObjectSelector} select Optional. Pull only the exporter whose `id` is the id (`{ id }`); every exporter when it is left out. The exporters take an id only, so a selection by name or by prefix is refused. The pull sends the same one request and splits the whole answer, so that the files and the findings are those that the pull of every exporter gives for that exporter, and keeps only the file and the findings of the selected one (and the findings about a category that could not be read). When no exporter has the id, one `unreadable` finding has the id of the selection. The file set owns no folder, so that a caller that cleans owned folders removes nothing. A selection that is refused (not an object, none of the members, more than one, a text that is empty, a member that is not `id`, or a member that is not a plain value of the object itself: a getter, one that is not enumerable) is one `refused` finding that holds neither an id nor a name, and no request is sent. Only the members that the selection holds itself count, and the selection is read once and copied.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   * @throws {FrodoError} if the exporters cannot be read (the error never holds the request that failed) or the answer of the tenant is not an object
   */
  pullTelemetryConfig(
    category?: TelemetryExporterCategory,
    select?: ObjectSelector
  ): Promise<PullResult>;
  /**
   * Push the telemetry log exporters from a file set: read the `.json` files (the ending in any letter case) of the folders `telemetry/otlp` and `telemetry/splunk` through the reader, fill their placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write each exporter with `updateTelemetry`, the update that the import of an exporter uses, one request each, the exporters of `otlp` before those of `splunk`, and in the order of the ids. The exporter is what the filled file holds, as it is, secrets included: a secret may be given to the tenant in a file (usually as a placeholder). A value whose placeholder stands inside a string of the file is put in as the content of that string: a value that is the content of a JSON string (escaped by hand, as an env file holds it) is read as escaped, and every other value is taken as it is, so a quote, a backslash or a line break in it arrives as it is, and no value can change what the file says. The category of an exporter is the folder of its file and its id is the `id` that the file holds once its placeholders are filled (a placeholder can make it), never the name of the file: it has to be one name that a request path can hold (no slash, `?`, `;` or blank at an end) and hold no `${`, and the later of two files of one category that hold one id fails. Nothing is deleted. A tenant may allow one exporter only: the refusal of another is the error of its outcome, and the others are written. A file that cannot be used (it is not a JSON object once its placeholders are filled, it holds a member named `__proto__`, no `id` of its own that is a text or an id that is not one name, or a placeholder has no value) is the error of its own outcome and sends no request. A folder below `telemetry` that is neither `otlp` nor `splunk` and holds a `.json` file is the error of one outcome, and nothing is sent for it; when a category is given only its folder is looked at. Before an exporter is written, every string and every member name of it, with its placeholders filled, is read for the ESV placeholders that it names (`&{esv.<name>}` with no default): an exporter that names an ESV that the tenant does not hold is the error of its outcome, and no request writes it; the state option that allows unresolved ESV placeholders lifts the refusal. A failed write is kept as a copy of its error without the request: the bearer token and the body of the request, which holds the values, are not in it. A folder `telemetry` that does not exist is nothing to push: the result is empty. The push takes no result callback: the outcomes say how it ended.
   * @param {FileSetReader} reader the reader of the file set
   * @param {TelemetryExporterCategory} category Optional. Push only the exporters of this category, `otlp` or `splunk`; both when it is left out (`null` is left out too). Another value throws before a file is listed or read
   * @param {ObjectSelector} select Optional. Push only the exporter whose `id` is the id (`{ id }`); every exporter when it is left out. The exporters take an id only, so a selection by name or by prefix is refused. The files are listed and read as they are for every exporter, and the exporter that a filled file holds is matched. The file of an exporter that was not selected is not used: it has no outcome, nothing is sent for it, and its ESVs are not checked. A file that cannot be used has its error as its outcome, unless a selected exporter was found in another file: then its outcome is `skipped` and has no error, because the file is not the one that was asked for. When no file holds the selected exporter and no file failed, there is one outcome with an error whose id is the selected id. A selection that is refused throws before a file is listed or read, with a message that holds nothing of what the caller gave.
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each file: the id of the exporter as `<category>/<id>` (the path of the file when the file could not be used) and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `telemetry` or a folder of a category, the category is not `otlp` or `splunk`, or the selection is refused
   */
  pushTelemetryConfig(
    reader: FileSetReader,
    category?: TelemetryExporterCategory,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
};

export default (state: State): Telemetry => {
  return {
    async readTelemetry(): Promise<TelemetryExporters> {
      return readTelemetry({ state });
    },
    async exportTelemetry(
      exporterId: string = null,
      category: TelemetryExporterCategory = null
    ): Promise<TelemetryExportInterface> {
      return exportTelemetry({ exporterId, category, state });
    },
    async importTelemetry(
      importData: TelemetryExportInterface,
      exporterId: string = null,
      category: TelemetryExporterCategory = null
    ): Promise<LogExporterSkeleton[]> {
      return importTelemetry({ exporterId, category, importData, state });
    },
    async updateTelemetry(
      category: TelemetryExporterCategory,
      exporterId: string,
      exporterData: LogExporterSkeleton
    ): Promise<LogExporterSkeleton> {
      return updateTelemetry({
        category,
        exporterId,
        exporterData,
        state,
      });
    },
    async deleteTelemetry(
      exporterId: string = null,
      category: TelemetryExporterCategory = null
    ): Promise<LogExporterSkeleton[]> {
      return deleteTelemetry({
        exporterId,
        category,
        state,
      });
    },
    async pullTelemetryConfig(
      category?: TelemetryExporterCategory,
      select?: ObjectSelector
    ): Promise<PullResult> {
      return pullTelemetryConfig({ category, select, state });
    },
    async pushTelemetryConfig(
      reader: FileSetReader,
      category?: TelemetryExporterCategory,
      select?: ObjectSelector
    ): Promise<PushOutcome[]> {
      return pushTelemetryConfig({ reader, category, select, state });
    },
  };
};

export interface TelemetryExportInterface {
  meta?: ExportMetaData;
  telemetry: TelemetryExporters;
}

/**
 * Create an empty telemetry export template
 * @returns {TelemetryExportInterface} an empty telemetry export template
 */
export function createTelemetryExportTemplate({
  state,
}: {
  state: State;
}): TelemetryExportInterface {
  return {
    meta: getMetadata({ state }),
    telemetry: { otlp: [], splunk: [] },
  };
}

/**
 * Read all telemetry exporters
 * @returns {Promise<TelemetryExporters>} a promise resolving to telemetry exporters
 */
export async function readTelemetry({
  state,
}: {
  state: State;
}): Promise<TelemetryExporters> {
  try {
    debugMessage({ message: `TelemetryOps.readTelemetry: start`, state });
    const telemetry = await getTelemetryExporters({ state });
    debugMessage({ message: `TelemetryOps.readTelemetry: end`, state });
    return telemetry;
  } catch (e) {
    throw new FrodoError('Error reading telemetry exporters', e);
  }
}

/**
 * Export telemetry exporters, optionally filtered by id and/or category
 * @param {string} exporterId optional exporter id to filter by
 * @param {TelemetryExporterCategory} category optional category to filter by
 * @returns {Promise<TelemetryExportInterface>} a promise resolving to a TelemetryExportInterface object
 */
export async function exportTelemetry({
  exporterId,
  category,
  state,
}: {
  exporterId?: string;
  category?: TelemetryExporterCategory;
  state: State;
}): Promise<TelemetryExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({ message: `TelemetryOps.exportTelemetry: start`, state });
    const telemetry = await readTelemetry({ state });
    const exportData = createTelemetryExportTemplate({ state });

    const exporters = (
      Object.keys(telemetry) as TelemetryExporterCategory[]
    ).flatMap((cat) => {
      if (category && category !== cat) return [];

      return telemetry[cat]
        .filter((provider) => !exporterId || provider.id === exporterId)
        .map((provider) => ({ category: cat, provider }));
    });

    indicatorId = createProgressIndicator({
      total: exporters.length,
      message: 'Exporting telemetry exporters...',
      state,
    });

    for (const exporter of exporters) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting telemetry exporter ${exporter.provider.id}`,
        state,
      });

      exportData.telemetry[exporter.category].push(exporter.provider as any);
    }

    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${exporters.length} telemetry exporters.`,
      state,
    });
    debugMessage({ message: `TelemetryOps.exportTelemetry: end`, state });

    return exportData;
  } catch (e) {
    stopProgressIndicator({
      id: indicatorId,
      message: 'Error exporting telemetry exporters',
      status: 'fail',
      state,
    });
    throw new FrodoError('Error exporting telemetry', e);
  }
}
/**
 * Import telemetry exporters
 * @param {string} exporterId optional exporter id; if provided, only imports the specified exporter
 * @param {TelemetryExporterCategory} category optional exporter category; if provided, only imports exporters of the specified category
 * @param {TelemetryExportInterface} importData telemetry import data
 * @returns {Promise<LogExporterSkeleton[]>} the imported telemetry exporters
 */
export async function importTelemetry({
  exporterId,
  category,
  importData,
  state,
}: {
  exporterId?: string;
  category?: TelemetryExporterCategory;
  importData: TelemetryExportInterface;
  state: State;
}): Promise<LogExporterSkeleton[]> {
  try {
    debugMessage({ message: `TelemetryOps.importTelemetry: start`, state });
    const results: LogExporterSkeleton[] = [];

    for (const cat of Object.keys(
      importData.telemetry
    ) as TelemetryExporterCategory[]) {
      if (category && category !== cat) continue;
      for (const exporterData of importData.telemetry[cat]) {
        if (exporterId && exporterId !== exporterData.id) continue;

        const response = await updateTelemetry({
          category: cat,
          exporterId: exporterData.id,
          exporterData,
          state,
        });
        results.push(response);
      }
    }
    debugMessage({ message: `TelemetryOps.importTelemetry: end`, state });
    return results;
  } catch (e) {
    throw new FrodoError('Error importing telemetry exporters', e);
  }
}
/**
 * Create or update a single telemetry exporter
 * @param {TelemetryExporterCategory} category exporter category
 * @param {string} exporterId exporter id
 * @param {LogExporterSkeleton} exporterData exporter data
 * @returns {Promise<LogExporterSkeleton>} the created/updated exporter
 */
export async function updateTelemetry({
  category,
  exporterId,
  exporterData,
  state,
}: {
  category: TelemetryExporterCategory;
  exporterId: string;
  exporterData: LogExporterSkeleton;
  state: State;
}): Promise<LogExporterSkeleton> {
  try {
    debugMessage({ message: 'TelemetryOps.updateTelemetry: start', state });

    const result = await putTelemetryExporter({
      category,
      exporterId,
      exporterData,
      state,
    });

    debugMessage({ message: 'TelemetryOps.updateTelemetry: end', state });

    return result;
  } catch (e) {
    throw new FrodoError('Error updating telemetry exporter', e);
  }
}
/**
 * Delete telemetry exporters
 * @param {string} exporterId optional exporter id; an id that is given and is empty, or is not a text, is refused (only leaving it out, or `null`, deletes every exporter)
 * @param {TelemetryExporterCategory} category optional exporter category
 * @returns {Promise<LogExporterSkeleton[]>}
 */
export async function deleteTelemetry({
  exporterId,
  category,
  state,
}: {
  exporterId?: string;
  category?: TelemetryExporterCategory;
  state: State;
}): Promise<LogExporterSkeleton[]> {
  try {
    debugMessage({ message: `TelemetryOps.deleteTelemetry: start`, state });

    // only an id that is left out means every exporter: an empty one would delete them all, so it is refused before any request
    if (
      exporterId !== undefined &&
      exporterId !== null &&
      (typeof exporterId !== 'string' || exporterId === '')
    ) {
      throw new Error(
        'The exporter id is empty or is not a text: give the id of an exporter, or leave it out to delete every exporter.'
      );
    }

    const telemetry = await readTelemetry({ state });

    const results = [];
    for (const cat of Object.keys(telemetry) as TelemetryExporterCategory[]) {
      if (category && cat !== category) continue;

      for (const exporter of telemetry[cat]) {
        if (exporterId && exporter.id !== exporterId) continue;

        const response = await deleteTelemetryExporter({
          category: cat,
          exporterId: exporter.id,
          state,
        });
        results.push(response);
      }
    }

    debugMessage({ message: `TelemetryOps.deleteTelemetry: end`, state });
    return results;
  } catch (e) {
    throw new FrodoError('Error deleting telemetry exporters', e);
  }
}

// ── The telemetry log exporters as a file set ───────────────────────────────────────────────────────────────────────
//
// One file for each exporter, `telemetry/<category>/<name>.json`, where the category is `otlp` or `splunk`. The category is
// the folder of the file and the id of an exporter is the `id` that its file holds, never the name of the file. The value of
// every header is a placeholder; any other secret in the clear gets a variable of the rule for secrets, and a push sends what
// the file holds.
// The exporters have an `id` and not an `_id`, so this type is composed from the functions of the engine for one file at a
// time and not from its list functions.

/** The folder of the exporters in a file set. */
const TELEMETRY_FOLDER = 'telemetry';

/** The categories of the exporters, in the order of a pull and a push. */
const TELEMETRY_CATEGORIES: readonly TelemetryExporterCategory[] = [
  'otlp',
  'splunk',
];

/** The exporters take an id as a selection and nothing else. */
const ID_ONLY = ['id'] as const;

/**
 * What the name of a placeholder may not hold: a character that would end the placeholder early (`}`), that a file writes
 * in another form (a quote, a backslash, a control character, a lone surrogate), that no placeholder reads over (a line
 * separator), or a second `${`.
 */
const UNFILLABLE = /[\p{Cc}\p{Cs}\u2028\u2029"\\}]|\$\{/u;

/** The deepest that a value of an exporter goes (a real exporter is two levels deep; a value that holds itself ends here too). */
const MAX_DEPTH = 32;

/**
 * The telemetry log exporters in the registry of the configuration types. A type of Cloud only, global and dynamic: its place
 * in the full pull is after the variables and the types that follow them, and in the push after the static types (1000 plus
 * its place). The type is bounded: a tenant allows very few exporters.
 */
export const telemetryConfigType: ConfigTypeDescriptor = {
  key: 'telemetry',
  scope: 'global',
  isStatic: false,
  deployments: ['cloud'],
  exportOrder: 400,
  importOrder: 1400,
  volume: 'bounded',
  pull: pullTelemetryConfig,
  push: pushTelemetryConfig,
  secrets: 'replace',
};

/** Why a value of an exporter cannot be written: a sentence that holds no value and no name of the tenant. */
class Unwritable extends Error {}

/** Whether a value is a category of the exporters, compared as it is (never looked up in a prototype). */
function isCategory(value: unknown): value is TelemetryExporterCategory {
  return TELEMETRY_CATEGORIES.includes(value as TelemetryExporterCategory);
}

/**
 * The category that a caller put among the options of a pull or a push, or why it is refused. It counts only as a member of
 * the options themselves; `undefined` and `null` are both no category.
 * @param {object} options the options that the caller gave
 * @returns {{ category?: TelemetryExporterCategory; refusal?: string }} the category, or the reason for the refusal
 */
function categoryOf(options: object): {
  category?: TelemetryExporterCategory;
  refusal?: string;
} {
  const value = ownMemberOf(options, 'category');
  // both members are always own members of the answer, so that nothing on `Object.prototype` is read for either
  if (value === undefined || value === null) {
    return { category: undefined, refusal: undefined };
  }
  return isCategory(value)
    ? { category: value, refusal: undefined }
    : { category: undefined, refusal: 'the category is not otlp or splunk' };
}

/** Whether a value is an object that is not a list and that can be read; a revoked `Proxy` is not one. */
function isReadableObject(value: unknown): value is Record<string, unknown> {
  try {
    return (
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      Object.keys(value) !== undefined
    );
  } catch {
    return false;
  }
}

/** The value of a member of an exporter that is a plain value of the object itself. */
function plainMember(holder: object, name: string): unknown {
  const held = ownPlainMember(holder, name);
  if (held === undefined || held === null) {
    throw new Unwritable('it holds a member that is not a plain value');
  }
  return held.value;
}

/**
 * A copy of a value that holds plain data of its own members only: texts, numbers, booleans, `null`, lists without holes and
 * objects with no prototype of their own. Nothing else is read, and a member named `__proto__` is refused, because a file
 * would lose it.
 * @param {unknown} value the value
 * @param {number} depth how deep it is, from 0
 * @returns {unknown} the copy
 * @throws {Unwritable} for a value that is not such data; a trap or a getter of the value may throw its own error
 */
function dataOf(value: unknown, depth: number): unknown {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  ) {
    return value;
  }
  if (typeof value !== 'object' || depth > MAX_DEPTH) {
    throw new Unwritable('it holds a value that is not plain data');
  }
  if (Array.isArray(value)) {
    // the count is checked first, so that a list that claims billions of places is not walked
    if (Object.keys(value).length !== value.length) {
      throw new Unwritable('it holds a list with a hole');
    }
    return Array.from({ length: value.length }, (_, place) =>
      dataOf(plainMember(value, String(place)), depth + 1)
    );
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Unwritable('it holds a value that is not plain data');
  }
  const entries: [string, unknown][] = [];
  for (const name of Object.keys(value)) {
    if (name === '__proto__') {
      throw new Unwritable(
        'it holds a member named __proto__, which a file cannot hold'
      );
    }
    const member = plainMember(value, name);
    if (member !== undefined) {
      entries.push([name, dataOf(member, depth + 1)]);
    }
  }
  return Object.fromEntries(entries);
}

/** The name of the placeholder that stands for the value of a header, without the `${` and the `}`. */
function placeholderNameOf(
  category: TelemetryExporterCategory,
  id: string,
  header: string
): string {
  return `TELEMETRY_HEADER_${category}_${id}_${header}`
    .replaceAll('-', '_')
    .toUpperCase();
}

/** What a split does with one exporter: its data without the headers, and the placeholders that stand for their values. */
type Plan = {
  id: string;
  object: Record<string, unknown>;
  overrides: { headers: Record<string, string> } | undefined;
  placeholders: string[];
  /** true when the endpoint holds a user name or a password, so that a variable stands for it */
  endpointWithUserInfo: boolean;
};

/**
 * Decide on one exporter whose data is plain: the plan of its file, or the reason that no file is written for it.
 * @param {TelemetryExporterCategory} category its category
 * @param {string} id its id
 * @param {Record<string, unknown>} data its data
 * @returns {Plan | string} the plan, or the reason
 */
function planOfExporter(
  category: TelemetryExporterCategory,
  id: string,
  data: Record<string, unknown>
): Plan | string {
  if (!isPlainId(id)) {
    return 'its id is not one name that a request path can hold';
  }
  if (id.includes('${')) return 'its id holds a placeholder';
  const headers = ownMemberOf(data, 'headers');
  const object = Object.fromEntries(
    Object.entries(data).filter(([name]) => name !== 'headers')
  );
  const basicAuth = ownMemberOf(object, 'basicAuth');
  if (
    basicAuth !== undefined &&
    basicAuth !== null &&
    !isReadableObject(basicAuth)
  ) {
    return 'its basicAuth is not an object, so a secret in it cannot be ruled out';
  }
  // whatever form the user name or the password has: the rule for secrets reads only a password behind a scheme
  const endpoint = ownMemberOf(object, 'endpoint');
  const endpointWithUserInfo =
    typeof endpoint === 'string' && removeUserInfo(endpoint) !== endpoint;
  if (headers === undefined || headers === null) {
    return {
      id,
      object: headers === null ? { ...object, headers } : object,
      overrides: undefined,
      placeholders: [],
      endpointWithUserInfo,
    };
  }
  if (!isReadableObject(headers)) {
    return 'its headers are not an object';
  }
  const names = new Map<string, string>();
  for (const header of Object.keys(headers)) {
    const name = placeholderNameOf(category, id, header);
    if (UNFILLABLE.test(name)) {
      return 'its id or a header name holds a character that a placeholder cannot hold';
    }
    if ([...names.values()].includes(name)) {
      return 'two of its headers have one placeholder name';
    }
    names.set(header, name);
  }
  return {
    id,
    object,
    // the placeholders are written as they are, after the escaping that every other `${` of the file gets
    overrides: {
      headers: Object.fromEntries(
        [...names].map(([header, name]) => [header, `\${${name}}`])
      ),
    },
    placeholders: [...names.values()],
    endpointWithUserInfo,
  };
}

/** What the answer of the tenant holds for one category: the entries, or that it holds no list, or nothing at all. */
function entriesOfCategory(
  answer: Record<string, unknown>,
  category: TelemetryExporterCategory
): { entries: unknown[]; missing: number } | 'absent' | 'unreadable' {
  try {
    const held = ownPlainMember(answer, category);
    if (held === undefined) return 'absent';
    if (held === null || !Array.isArray(held.value)) return 'unreadable';
    const list = held.value as unknown[];
    const places = entryPlacesOf(list);
    return {
      entries: places.map(
        (place) => ownPlainMember(list, String(place))?.value
      ),
      missing: list.length - places.length,
    };
  } catch {
    return 'unreadable';
  }
}

/** One entry of a category: its id and its data, or why it is not an exporter that can be written. */
type ReadExporter = {
  id: string | undefined;
  data: Record<string, unknown> | undefined;
  kind: 'unreadable' | 'refused' | undefined;
  message: string | undefined;
};

/** Read one entry of the answer as plain data of its own members. */
function readExporter(entry: unknown): ReadExporter {
  let id: string | undefined;
  // every member is always an own member of the result, so that nothing on `Object.prototype` is read for one
  const failed = (
    kind: ReadExporter['kind'],
    message: string
  ): ReadExporter => ({ id, data: undefined, kind, message });
  const notAnExporter = () =>
    failed(
      'unreadable',
      'the entry is not an object that holds an id that is a text'
    );
  try {
    if (!isReadableObject(entry)) return notAnExporter();
    const held = ownPlainMember(entry, 'id')?.value;
    if (typeof held !== 'string' || held === '') return notAnExporter();
    id = held;
    return {
      id,
      data: dataOf(entry, 0) as Record<string, unknown>,
      kind: undefined,
      message: undefined,
    };
  } catch (error) {
    if (id === undefined) return notAnExporter();
    return error instanceof Unwritable
      ? failed('refused', error.message)
      : failed('unreadable', 'the entry cannot be read');
  }
}

/** A finding, the id of the exporter that it is about (none for one that names none), and whether it is about a whole list. */
type Noted = {
  finding: PullFinding;
  exporter: string | undefined;
  list: boolean;
};

/** What the split of one category gives. */
type CategorySplit = {
  files: { id: string; file: VirtualFile }[];
  noted: Noted[];
  owned: boolean;
  ids: Set<string>;
};

/** Split the entries of one category: a file for each exporter that can be written, and a finding for each that cannot. */
function splitCategory(
  category: TelemetryExporterCategory,
  entries: unknown[],
  missing: number,
  variables: ReferenceNamer
): CategorySplit {
  const noted: Noted[] = [];
  const note = (
    kind: PullFinding['kind'],
    message: string,
    exporter?: string,
    firstId?: string
  ) =>
    noted.push({
      exporter,
      list: false,
      finding: {
        kind,
        id: exporter === undefined ? category : `${category}/${exporter}`,
        ...(firstId === undefined ? {} : { firstId }),
        message,
      },
    });
  if (missing > 0) {
    note(
      'unreadable',
      missing === 1
        ? '1 place of the list holds no entry that can be read'
        : `${missing} places of the list hold no entry that can be read`
    );
  }
  const read = entries.map(readExporter);
  for (const exporter of read) {
    if (exporter.id === undefined) {
      note(exporter.kind as PullFinding['kind'], exporter.message as string);
    }
  }
  // the ids in ordinal order, so that of two that collide the id that sorts first keeps what it claims
  const named = read
    .filter((exporter) => exporter.id !== undefined)
    .sort((a, b) => compareOrdinal(a.id as string, b.id as string));
  const seen = new Set<string>();
  const plans: Plan[] = [];
  for (const exporter of named) {
    const id = exporter.id as string;
    if (seen.has(id)) {
      note(
        'collision',
        'the answer holds two exporters with this id',
        id,
        `${category}/${id}`
      );
      continue;
    }
    seen.add(id);
    const plan =
      exporter.data === undefined
        ? (exporter.message as string)
        : planOfExporter(category, id, exporter.data);
    if (typeof plan === 'string') {
      note(exporter.kind ?? 'refused', plan, id);
    } else {
      plans.push(plan);
    }
  }
  const { names, collisions, refused } = assignFileNames(
    plans.map((plan) => plan.id),
    nameInFolder
  );
  for (const { id, firstId } of collisions) {
    note(
      'collision',
      'another exporter has the same file name',
      id,
      `${category}/${firstId}`
    );
  }
  for (const { id } of refused) {
    note('refused', 'its id does not name a file', id);
  }
  const owners = new Map<string, string>();
  const files: CategorySplit['files'] = [];
  for (const {
    id,
    object,
    overrides,
    placeholders,
    endpointWithUserInfo,
  } of plans) {
    const name = names.get(id);
    if (name === undefined) continue;
    const taken = placeholders.find((placeholder) => owners.has(placeholder));
    if (taken !== undefined) {
      note(
        'collision',
        'a header of it has the placeholder of a header of another exporter',
        id,
        `${category}/${owners.get(taken) as string}`
      );
      continue;
    }
    for (const placeholder of placeholders) owners.set(placeholder, id);
    const told: string[] = [];
    let endpointOverride: Record<string, string> | undefined;
    if (endpointWithUserInfo) {
      const variable = secretVariableName(
        {
          type: telemetryConfigType.key,
          realm: category,
          name: id,
          path: ['endpoint'],
        },
        variables
      );
      endpointOverride = { endpoint: `\${${variable}}` };
      told.push(
        `The value of endpoint is not written: the file has \${${variable}} in its place, and a push fills it from the variable of that name.`
      );
    }
    let file: VirtualFile;
    try {
      file = fileOfObject({
        path: `${TELEMETRY_FOLDER}/${category}/${name}.json`,
        object,
        overrides:
          overrides || endpointOverride
            ? { ...overrides, ...endpointOverride }
            : undefined,
        keepModifiedProperties: false,
        type: telemetryConfigType,
        realm: category,
        name: id,
        names: variables,
        tell: (message) => told.push(message),
      });
    } catch (error) {
      if (!(error instanceof SecretRefusal)) throw error;
      note('refused', error.message, id);
      continue;
    }
    for (const message of told) note('notice', message, id);
    files.push({ id, file });
  }
  const owned = noted.every(({ finding }) => finding.kind === 'notice');
  return { files, noted, owned, ids: seen };
}

/**
 * Split the exporters that a tenant answered into a file set: one file for each exporter, `telemetry/<category>/<name>.json`,
 * with the values of its headers as placeholders. Pure: it reads no tenant and no file, prints nothing, and what it is given
 * is not changed; only the members that an object holds itself are read, as plain values. What could not be written is a
 * finding and not thrown, so that one bad entry does not stop the others (see `pullTelemetryConfig`).
 * @param {object} options the options
 * @param {unknown} options.telemetry what the tenant answered: the lists of the exporters by category
 * @param {TelemetryExporterCategory} options.category Optional. The category to put into the file set (see the facade method `pullTelemetryConfig`). It counts only when the options hold it themselves
 * @param {ObjectSelector} options.select Optional. The exporter to put into the file set (see the facade method). It counts only when the options hold it themselves
 * @returns {PullResult} the file set, and the findings
 * @throws {FrodoError} if `telemetry` is not an object
 */
export function splitTelemetryConfig(options: {
  telemetry: unknown;
  category?: TelemetryExporterCategory;
  select?: ObjectSelector;
}): PullResult {
  const { category, refusal } = categoryOf(options);
  if (refusal !== undefined) return refusedPull(refusal);
  // a selection that is refused is the whole answer: one finding, and no file
  const { selector, refused } = selectionOfPull(options, ID_ONLY);
  if (refused !== undefined) return refused;
  const answer = options.telemetry;
  if (!isReadableObject(answer)) {
    throw new FrodoError(
      'The answer of the tenant holds no telemetry exporters.'
    );
  }
  const wanted =
    selector === undefined
      ? undefined
      : (ownMemberOf(selector, 'id') as string);
  const files: VirtualFile[] = [];
  const noted: Noted[] = [];
  const ownedFolders: string[] = [];
  let found = false;
  // one namer for the variables of the pull
  const variables = createVariableNames();
  for (const each of category === undefined
    ? TELEMETRY_CATEGORIES
    : [category]) {
    const held = entriesOfCategory(answer, each);
    if (held === 'absent') continue;
    if (held === 'unreadable') {
      noted.push({
        exporter: undefined,
        list: true,
        finding: {
          kind: 'unreadable',
          id: each,
          message: 'the answer holds no list of exporters for this category',
        },
      });
      continue;
    }
    const split = splitCategory(each, held.entries, held.missing, variables);
    found ||= wanted !== undefined && split.ids.has(wanted);
    files.push(
      ...split.files
        .filter(({ id }) => wanted === undefined || id === wanted)
        .map(({ file }) => file)
    );
    noted.push(...split.noted);
    if (split.owned && wanted === undefined) {
      ownedFolders.push(`${TELEMETRY_FOLDER}/${each}`);
    }
  }
  if (wanted === undefined && category === undefined) {
    for (const name of Object.keys(answer).filter((key) => !isCategory(key))) {
      noted.push({
        exporter: undefined,
        list: false,
        finding: {
          kind: 'notice',
          id: name,
          message:
            'the answer holds a category that is not otlp or splunk, which is not pulled',
        },
      });
    }
  }
  const findings = noted
    .filter(
      ({ exporter, list }) =>
        wanted === undefined || exporter === wanted || list
    )
    .map(({ finding }) => finding);
  if (wanted !== undefined && !found) {
    findings.push({
      kind: 'unreadable',
      id: category === undefined ? wanted : `${category}/${wanted}`,
      message: 'no exporter has this id',
    });
  }
  findings.sort((a, b) => compareOrdinal(a.id as string, b.id as string));
  return { fileSet: buildFileSet({ files, ownedFolders }), findings };
}

/** The answer of a pull that was refused before anything was read: no file, and one finding without an id. */
function refusedPull(message: string): PullResult {
  return {
    fileSet: { files: [], ownedFolders: [] },
    findings: [{ kind: 'refused', message }],
  };
}

/** List a folder through the reader; the error of a reader on a remote store holds its request, which is not kept. */
async function listFolder(
  reader: FileSetReader,
  folder: string
): Promise<FileSetEntry[]> {
  try {
    return (await listFolderAsSpelled(reader, folder)) ?? [];
  } catch (error) {
    throw new FrodoError(
      `Error listing the folder ${folder}`,
      withoutRequest(error)
    );
  }
}

/** The `.json` files of a listing, in the order of their names; the ending is read in any letter case. */
function jsonFilesOf(entries: FileSetEntry[]): string[] {
  return entries
    .filter((entry) => !entry.isDirectory && /\.json$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort(compareOrdinal);
}

/**
 * The path of a file that a reader listed, or an error when its name is not one name of a file: a name such as `../x.json`
 * would lead the reader out of the folder, and it is never asked for it.
 * @param {string} folder the folder that was listed
 * @param {string} name the name that was listed
 * @returns {string} the path
 * @throws {FrodoError} if the name is not one name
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
 * The exporter that a file holds, or the error that says why it holds none that can be written. No message holds a value of
 * the file: it can be what a placeholder was filled with. A value inside a string is the content of that string and cannot
 * close it, and a placeholder without quotes is one JSON value (the rules of `readFileSetJson`). A placeholder can make the
 * `id`, so the filled one is what is checked: it goes into the path of a request, and has to be one name.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {string} options.path the path of the file
 * @param {State} options.state the state, which holds the values of the placeholders
 * @returns {Promise<{ id: string; data: Record<string, unknown> }>} the id and the data
 * @throws {FrodoError} if the file holds no exporter that can be written
 */
async function exporterOfFile({
  reader,
  path,
  state,
}: {
  reader: FileSetReader;
  path: string;
  state: State;
}): Promise<{ id: string; data: Record<string, unknown> }> {
  const content = await readFileSetJson({ reader, path, state });
  if (content === undefined) {
    throw new FrodoError(`The file ${path} does not exist.`);
  }
  if (!isReadableObject(content)) {
    throw new FrodoError(`The file ${path} does not hold a JSON object.`);
  }
  let data: Record<string, unknown>;
  try {
    data = dataOf(content, 0) as Record<string, unknown>;
  } catch (error) {
    throw new FrodoError(
      `The file ${path} cannot be used: ${error instanceof Unwritable ? error.message : 'it cannot be read'}.`
    );
  }
  const id = ownMemberOf(data, 'id');
  if (typeof id !== 'string' || id === '') {
    throw new FrodoError(
      `The file ${path} holds no id of its own that is a text.`
    );
  }
  if (!isPlainId(id) || id.includes('${')) {
    throw new FrodoError(`The file ${path} holds an id that is not one name.`);
  }
  return { id, data };
}

/**
 * Merge a file set back into the exporters. Pure but for what the reader reads: the folder `telemetry`, the folders of the
 * categories and their `.json` files. The category of an exporter is the folder of its file and its id is the `id` that the
 * file holds, never the name of the file. A file that cannot be used is a result of its own, with its path for an id and the
 * error. A folder below `telemetry` that is no category and holds a `.json` file is a result too, unless a category is given.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {TelemetryExporterCategory} options.category Optional. The category to use (see the facade method `pushTelemetryConfig`). It counts only when the options hold it themselves
 * @param {ObjectSelector} options.select Optional. The exporter to use (see the facade method); every file when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state, which holds the values of the placeholders
 * @returns {Promise<ListRead[]>} one result for each file, by category (`otlp` first) and then by id, with `<category>/<id>` for the id of an exporter; a file of an exporter that was not selected has none
 * @throws {FrodoError} if the reader cannot list a folder, the category is not `otlp` or `splunk`, or the selection is refused
 */
export async function mergeTelemetryConfig(options: {
  reader: FileSetReader;
  category?: TelemetryExporterCategory;
  select?: ObjectSelector;
  state: State;
}): Promise<ListRead[]> {
  const { reader, state } = options;
  const { category, refusal } = categoryOf(options);
  if (refusal !== undefined) {
    throw new FrodoError('The category is not otlp or splunk.');
  }
  const select = selectionOf(options);
  const selector =
    select === undefined ? undefined : selectorOrThrow(select, ID_ONLY);
  const folders = (await listFolder(reader, TELEMETRY_FOLDER))
    .filter((entry) => entry.isDirectory)
    .map((entry) => entry.name)
    .sort(compareOrdinal);
  const reads: ListRead[] = [];
  for (const each of TELEMETRY_CATEGORIES) {
    if (category !== undefined && each !== category) continue;
    // only a folder that the listing has under this very name: a file system that ignores case would give `OTLP` as `otlp`
    if (!folders.includes(each)) continue;
    const folder = `${TELEMETRY_FOLDER}/${each}`;
    // the id of each exporter that was read, and the file that holds it
    const holders = new Map<string, string>();
    const ofCategory: ListRead[] = [];
    for (const name of jsonFilesOf(await listFolder(reader, folder))) {
      let path = `${folder}/${name}`;
      let selected = false;
      try {
        path = listedPath(folder, name);
        const { id, data } = await exporterOfFile({ reader, path, state });
        if (selector !== undefined) {
          // a file that holds an exporter that is not selected is read as every file is, and then left out
          if (!isSelected(selector, { id })) continue;
          selected = true;
        }
        const earlier = holders.get(id);
        if (earlier !== undefined) {
          throw new FrodoError(
            `The file ${path} holds the same id as the file ${earlier}.`
          );
        }
        holders.set(id, path);
        ofCategory.push({
          id: `${each}/${id}`,
          path,
          object: data,
          ...(selected ? { selected } : {}),
        });
      } catch (error) {
        ofCategory.push({
          id: path,
          path,
          error: error as Error,
          ...(selected ? { selected } : {}),
        });
      }
    }
    reads.push(...ofCategory.sort((a, b) => compareOrdinal(a.id, b.id)));
  }
  if (category !== undefined) return reads;
  for (const name of folders.filter((folder) => !isCategory(folder))) {
    const path = `${TELEMETRY_FOLDER}/${name}`;
    try {
      listedPath(TELEMETRY_FOLDER, name);
      if (jsonFilesOf(await listFolder(reader, path)).length === 0) continue;
      throw new FrodoError(
        'The folder is not a category of the exporters, which are otlp and splunk.'
      );
    } catch (error) {
      reads.push({ id: path, path, error: error as Error });
    }
  }
  return reads;
}

/**
 * Pull the telemetry log exporters: read them once with `readTelemetry`, as the tenant has them, and split them. An answer that
 * is not an object is an error and gives no file set.
 * @param {object} options the options
 * @param {TelemetryExporterCategory} options.category Optional. The category to pull (see the facade method `pullTelemetryConfig`). It counts only when the options hold it themselves
 * @param {ObjectSelector} options.select Optional. The exporter to pull (see the facade method). It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings: what the tenant answered with that is not in it
 * @throws {FrodoError} if the exporters cannot be read, or the answer of the tenant is not an object; the error never holds the request that failed
 */
export async function pullTelemetryConfig(options: {
  category?: TelemetryExporterCategory;
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { state } = options;
  // what is refused is the whole answer: nothing is sent
  const { category, refusal } = categoryOf(options);
  if (refusal !== undefined) return refusedPull(refusal);
  const { selector, refused } = selectionOfPull(options, ID_ONLY);
  if (refused !== undefined) return refused;
  let telemetry: unknown;
  try {
    telemetry = await readTelemetry({ state });
  } catch (error) {
    // the request that failed holds its headers, which hold the bearer token
    throw withoutRequest(error);
  }
  return splitTelemetryConfig({ telemetry, category, select: selector });
}

/**
 * Push the telemetry log exporters: merge the files of the categories and write each exporter with `updateTelemetry`, one
 * request each, in the order of the category and the id. A file that cannot be used, an exporter that names an ESV that the
 * tenant does not hold, and an exporter that the tenant refuses are the error of their outcome, and the others are written.
 * Nothing that the files do not hold is deleted. The push takes no result callback: the outcomes say how it ended.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {TelemetryExporterCategory} options.category Optional. The category to push (see the facade method `pushTelemetryConfig`). It counts only when the options hold it themselves
 * @param {ObjectSelector} options.select Optional. The exporter to push (see the facade method); every exporter when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file
 * @throws {FrodoError} if the reader cannot list a folder, the category is not `otlp` or `splunk`, or the selection is refused
 */
export async function pushTelemetryConfig(options: {
  reader: FileSetReader;
  category?: TelemetryExporterCategory;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const { reader, state } = options;
  // a category or a selection that is refused throws before a file is listed or read
  const { category, refusal } = categoryOf(options);
  if (refusal !== undefined) {
    throw new FrodoError('The category is not otlp or splunk.');
  }
  const select = selectionOf(options);
  const selector =
    select === undefined ? undefined : selectorOrThrow(select, ID_ONLY);
  const lists = [
    {
      reads: await mergeTelemetryConfig({
        reader,
        category,
        select: selector,
        state,
      }),
    },
  ];
  if (
    selector !== undefined &&
    settleSelectionOfRealm(lists, selector) !== undefined
  ) {
    // no file holds the selected exporter, and none failed: the folders have no outcome of their own to say so
    const id = ownMemberOf(selector, 'id') as string;
    return [
      {
        id: category === undefined ? id : `${category}/${id}`,
        error: new FrodoError(
          `No file of the folder ${TELEMETRY_FOLDER} holds the exporter that was selected.`
        ),
      },
    ];
  }
  const reads = lists[0].reads;
  // a file that is left alone (a selection found the exporter in another file) has its outcome here, in its place, and
  // nothing is done for it
  const objects = reads
    .map((read, place) => ({ read, place }))
    .filter(({ read }) => skippedOf(read) === undefined)
    .map(({ read, place }) => ({ id: read.id, place }));
  const ran = await runPerObject({
    objects,
    work: async ({ object }) => {
      const read = reads[object.place];
      const error = ownMemberOf(read, 'error');
      if (error !== undefined) throw error;
      const exporter = ownMemberOf(read, 'object') as unknown as
        OtlpExporterSkeleton | SplunkExporterSkeleton;
      try {
        await assertEsvPlaceholdersInDataBeforeWrite({
          data: exporter,
          fromFiles: true,
          state,
        });
        await updateTelemetry({
          // the path of a file of an exporter is `telemetry/<category>/<name>.json`
          category: read.path.split('/')[1] as TelemetryExporterCategory,
          exporterId: exporter.id,
          exporterData: exporter,
          state,
        });
      } catch (failure) {
        // the request that failed holds its headers, which hold the bearer token, and its body, which holds the secrets
        throw withoutRequest(failure);
      }
    },
  });
  let next = 0;
  return reads.map((read) => {
    const skipped = skippedOf(read);
    return skipped === undefined ? ran[next++] : { id: read.path, skipped };
  });
}
