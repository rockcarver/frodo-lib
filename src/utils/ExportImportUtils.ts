import { randomBytes } from 'crypto';
import fs from 'fs';
import { chmod, lstat, readdir, readFile, writeFile } from 'fs/promises';
import { dirname, join } from 'path';
import { Reader } from 'properties-reader';
import { SearchResult, SearchTargetFilterOperation } from '../api/ApiTypes';
import { generateGovernanceApi } from '../api/BaseApi';
import { VariableSkeleton } from '../api/cloud/VariablesApi';
import { resolveVariable } from '../ops/cloud/VariablesOps';
import {
  EmailTemplateSkeleton,
  readEmailTemplate,
} from '../ops/EmailTemplateOps';
import { FrodoError, isNotFoundError } from '../ops/FrodoError';
import { ErrorFilter, ExportMetaData, ResultCallback } from '../ops/OpsTypes';
import { InsufficientScopeError } from '../ops/RequiredScopesOps';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import {
  decode,
  decodeBase64Url,
  encode,
  encodeBase64Url,
} from './Base64Utils';
import {
  debugMessage,
  printMessage,
  updateProgressIndicator,
  verboseMessage,
} from './Console';
import {
  isCredentialEnvironmentVariable,
  isPlatformCredentialEnvironmentVariable,
  readProcessEnvironment,
} from './CredentialVariables';
import {
  buildExportEnvelope,
  escapePlaceholders,
  fillHeldNames,
  getTypedFilename,
  isOneJsonValue,
  joinWorkingDirectory,
  nameHeldValues,
  normalizeFilePath,
  NOT_ONE_JSON_VALUE,
  parseExportJson,
  placeholderRefusal,
  readValue,
  resolvePlaceholders as resolvePlaceholdersInText,
  serializeExportJson,
  unescapePlaceholders,
  valueLeftAsWritten,
  withTrailingNewline,
} from './ExportFileFormatUtils';
import { isEqualJson } from './JsonUtils';
import {
  findFailedRequest,
  isOperationNotAvailable,
} from './OperationNotAvailableUtils';
import { holdsSecretContent } from './SecretContent';
import { removeUserInfo } from './SensitiveDataUtils';

export { findFailedRequest };

export { escapePlaceholders, getTypedFilename, unescapePlaceholders };

export type ExportImport = {
  /**
   * Get the metadata header of an export file: the host of the connection as `origin`, the AM version, the user who exported, the date, and the tool and its version. The `origin` is written without the user info of the host (`https://user:password@host/am` is written as `https://host/am`), because an export file is made to be passed on; a host without user info is written as it is.
   * @returns {ExportMetaData} the metadata header
   */
  getMetadata(): ExportMetaData;
  titleCase(input: string): string;
  getRealmString(): string;
  convertBase64TextToArray(b64text: string): any[];
  convertBase64UrlTextToArray(b64UTF8Text: string): any[];
  convertTextArrayToBase64(textArray: string[]): string;
  convertTextArrayToBase64Url(textArray: string[]): any;
  validateImport(metadata: any): boolean;
  getTypedFilename(name: string, type: string, suffix?: string): string;
  getWorkingDirectory(mkdirs?: boolean): string;
  getFilePath(fileName: string, mkdirs?: boolean): string;
  /**
   * Read a JSON file and fill its `${NAME}` placeholders with the values of the state (`setEnv`, `setEnvs`) and, when the switch of the state for it is on, with the variables of the process. A value whose placeholder stands inside a string is put in as the content of that string: a value that is the content of a JSON string is read as escaped (`ab\\"cd`, `line1\\nline2`), and every other value is taken as it is (`ab"cd`, a line break). A placeholder without quotes stands for a whole value: its value is one JSON value, put in as it is, where a value stands. No member name may hold a placeholder. `\\${NAME}` is read as the text `${NAME}`.
   * @param {string | number} filePath path or file descriptor of the file
   * @param {boolean} resolvePlaceholders Optional. False reads the file as it is written. Default: true
   * @returns {object} the parsed JSON
   * @throws {FrodoError} if the file cannot be read, a placeholder has no value, the value of a placeholder without quotes is not one JSON value or does not stand where a value stands, a member name holds a placeholder, or the text is not JSON
   */
  readJsonFile(
    filePath: string | number,
    resolvePlaceholders?: boolean
  ): object;
  escapePlaceholders(content: object): object;
  unescapePlaceholders(content: string): string;
  /**
   * Save object to file in Frodo export format
   * @param {any} data data object
   * @param {string} identifier key of identifier in the data object
   * @param {string} filename file name
   * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
   * @param {boolean} keepModifiedProperties true to keep modified properties in the json, otherwise delete them. Default: false
   * @throws {FrodoError} If the directory cannot be created or the file cannot be written. Names the file and carries the original error.
   */
  saveToFile(
    type: string,
    data: object,
    identifier: string,
    filename: string,
    includeMeta?: boolean,
    keepModifiedProperties?: boolean
  ): void;
  /**
   * Save JSON object to file
   * @param {Object} data data object
   * @param {String} filename file name
   * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
   * @param {boolean} keepRev keep the _rev key from objects. Default: false
   * @param {boolean} keepModifiedProperties true to keep modified properties in the json, otherwise delete them. Default: false
   * @returns {void}
   * @throws {FrodoError} If the directory cannot be created or the file cannot be written. Names the file and carries the original error.
   */
  saveJsonToFile(
    data: object,
    filename: string,
    includeMeta?: boolean,
    keepRev?: boolean,
    keepModifiedProperties?: boolean
  ): void;
  /**
   * Save text data to file. A file whose text holds private key material or a secret value is made readable by its owner only (mode 0600), also when it was there before; the same is true of `saveJsonToFile` and `saveToFile`, which write through it.
   * @param data text data
   * @param filename file name
   * @returns {void}
   * @throws {FrodoError} If the directory cannot be created or the file cannot be written. Names the file and carries the original error.
   */
  saveTextToFile(data: string, filename: string): void;
  /**
   * Append text data to file
   * @param {String} data text data
   * @param {String} filename file name
   */
  appendTextToFile(data: string, filename: string): void;
  /**
   * Find files by name
   * @param {string} fileName file name to search for
   * @param {boolean} fast return first result and stop search
   * @param {string} path path to directory where to start the search
   * @returns {string[]} array of found file paths relative to starting directory
   */
  findFilesByName(fileName: string, fast?: boolean, path?: string): string[];
  /**
   * find all (nested) files in a directory
   *
   * @param directory directory to search
   * @returns list of files
   */
  readFiles(directory: string): Promise<
    {
      path: string;
      content: string;
    }[]
  >;

  /**
   * Put `${KEY}` in the place of the values of the reader in a text, the longer values first. In a JSON text a value inside a string is looked for in what the string holds, as the text that the value stands for: a value that is the content of a JSON string is read as escaped (`line1\\nline2`), every other value is taken as it is, so a quote, a backslash or a line break is found. A value that is read as escaped and that a string holds as it is written is left, with a warning that names it. Outside a string of a JSON text every value is looked for as it is written, also a number and a part of a number, so a short value can leave a text that is no JSON. In a text that is not JSON every value is looked for as it is written.
   * @param {string} input the text
   * @param {Reader} reader the values by key
   * @returns {string} the text with the placeholders
   */
  substituteEnvParams(input: string, reader: Reader): string;

  /**
   * Fill the `${KEY}` of the keys of the reader into a text, once; every other `${...}` stays, and a value is not read again. In a JSON text a value whose placeholder stands inside a string is put in as the content of that string (a value that is the content of a JSON string is read as escaped, every other value is taken as it is), and a value for a whole value as it is; in a text that is not JSON every value is put in as it is.
   * @param {string} input the text
   * @param {Reader} reader the values by key
   * @returns {string} the filled text
   */
  unSubstituteEnvParams(input: string, reader: Reader): string;
  /*
   * Parse a URL into its components and make them easily accessible by name
   *
   * Use in a Scripte Decision Node Script as follows:
   * var referer = parseUrl(requestHeaders.get("referer").get(0));
   * var origin = referer.origin;
   *
   * e.g.: https://openam-volker-dev.forgeblocks.com/am/XUI/?realm=/bravo&authIndexType=service&authIndexValue=InitiateOwnerClaim#/
   * {
   *     hash: '#/',
   *     host: 'openam-volker-dev.forgeblocks.com',
   *     hostname: 'openam-volker-dev.forgeblocks.com',
   *     href: 'https://openam-volker-dev.forgeblocks.com/am/XUI/?realm=/bravo&authIndexType=service&authIndexValue=InitiateOwnerClaim#/',
   *     origin: 'https://openam-volker-dev.forgeblocks.com',
   *     pathname: '/am/XUI/',
   *     port: '',
   *     protocol: 'https',
   *     search: '?realm=/bravo&authIndexType=service&authIndexValue=InitiateOwnerClaim',
   *     username: '',
   *     password: '',
   *     searchParam: {
   *         realm: '/bravo',
   *         authIndexType: 'service',
   *         authIndexValue: 'InitiateOwnerClaim'
   *     }
   * }
   */
  parseUrl(href: string): any;
  /**
   * Check if a string is a valid URL
   * @param {string} urlString input string to be evaluated
   * @returns {boolean} true if a valid URL, false otherwise
   */
  isValidUrl(urlString: string): boolean;
};

export default (state: State): ExportImport => {
  return {
    getMetadata(): ExportMetaData {
      return getMetadata({ state });
    },
    titleCase(input: string) {
      return titleCase(input);
    },
    getRealmString() {
      return getRealmString({ state });
    },
    convertBase64TextToArray(b64text: string) {
      return convertBase64TextToArray(b64text);
    },
    convertBase64UrlTextToArray(b64UTF8Text: string) {
      return convertBase64UrlTextToArray(b64UTF8Text);
    },
    convertTextArrayToBase64(textArray: string[]) {
      return convertTextArrayToBase64(textArray);
    },
    convertTextArrayToBase64Url(textArray: string[]) {
      return convertTextArrayToBase64Url(textArray);
    },
    validateImport(metadata): boolean {
      return validateImport(metadata);
    },
    getTypedFilename(name: string, type: string, suffix = 'json'): string {
      return getTypedFilename(name, type, suffix);
    },
    getWorkingDirectory(mkdirs = false) {
      return getWorkingDirectory({ mkdirs, state });
    },
    getFilePath(fileName: string, mkdirs = false): string {
      return getFilePath({ fileName, mkdirs, state });
    },
    saveToFile(
      type: string,
      data: object,
      identifier: string,
      filename: string,
      includeMeta = true,
      keepModifiedProperties = false
    ): void {
      return saveToFile({
        type,
        data,
        identifier,
        filename,
        includeMeta,
        keepModifiedProperties,
        state,
      });
    },
    saveJsonToFile(
      data: object,
      filename: string,
      includeMeta = true,
      keepRev = false,
      keepModifiedProperties = false
    ): void {
      return saveJsonToFile({
        data,
        filename,
        includeMeta,
        keepRev,
        keepModifiedProperties,
        state,
      });
    },
    saveTextToFile(data: string, filename: string): void {
      return saveTextToFile({ data, filename, state });
    },
    appendTextToFile(data: string, filename: string) {
      return appendTextToFile(data, filename);
    },
    findFilesByName(fileName: string, fast = true, path = './'): string[] {
      return findFilesByName(fileName, fast, path);
    },
    async readFiles(directory: string): Promise<
      {
        path: string;
        content: string;
      }[]
    > {
      return readFiles(directory);
    },
    substituteEnvParams(input: string, reader: Reader): string {
      const left = new Set<string>();
      const named = substituteEnvParams(input, reader, (name) =>
        left.add(name)
      );
      for (const name of left) {
        printMessage({
          message: valueLeftAsWritten(name),
          type: 'warn',
          state,
        });
      }
      return named;
    },
    unSubstituteEnvParams(input: string, reader: Reader): string {
      return unSubstituteEnvParams(input, reader);
    },
    parseUrl(href: string): any {
      return parseUrl(href);
    },
    isValidUrl(urlString: string): boolean {
      return isValidUrl(urlString);
    },
    readJsonFile(
      filePath: string | number,
      resolvePlaceholders: boolean = true
    ): object {
      return readJsonFile({ filePath, resolvePlaceholders, state });
    },
    escapePlaceholders(content: object): object {
      return escapePlaceholders(content);
    },
    unescapePlaceholders(content: string): string {
      return unescapePlaceholders(content);
    },
  };
};

/**
 * Get the metadata header of an export file. The `origin` is the host of the connection without its user info: an export file is
 * made to be passed on, so a host that was typed as `https://user:password@host/am` is written as `https://host/am`. A host
 * without user info is written as it is.
 * @param {object} params parameters object
 * @param {State} params.state library state
 * @returns {ExportMetaData} the metadata header
 */
export function getMetadata({ state }: { state: State }): ExportMetaData {
  const metadata: ExportMetaData = {
    origin: removeUserInfo(state.getHost()),
    originAmVersion: state.getAmVersion(),
    exportedBy: state.getUsername(),
    exportDate: new Date().toISOString(),
    exportTool: Constants.FRODO_METADATA_ID,
    exportToolVersion: state.getFrodoVersion(),
  };
  return metadata;
}

/*
 * Output str in title case
 *
 * e.g.: 'ALL UPPERCASE AND all lowercase' = 'All Uppercase And All Lowercase'
 */
export function titleCase(input: string) {
  const str = input.toString();
  const splitStr = str.toLowerCase().split(' ');
  for (let i = 0; i < splitStr.length; i += 1) {
    splitStr[i] = splitStr[i].charAt(0).toUpperCase() + splitStr[i].slice(1);
  }
  return splitStr.join(' ');
}

export function getRealmString({ state }: { state: State }) {
  const realm = state.getRealm();
  return realm
    .split('/')
    .reduce((result, item) => `${result}${titleCase(item)}`, '');
}

export function convertBase64TextToArray(b64text: string) {
  let plainText = decode(b64text);
  plainText = plainText.replace(/\t/g, '    ');
  return plainText.split('\n');
}

export function convertBase64UrlTextToArray(b64UTF8Text: string) {
  let plainText = decodeBase64Url(b64UTF8Text);
  plainText = plainText.replace(/\t/g, '    ');
  return plainText.split('\n');
}

export function convertTextArrayToBase64(textArray: string[]) {
  const joinedText = textArray.join('\n');
  const b64encodedScript = encode(joinedText);
  return b64encodedScript;
}

export function convertTextArrayToBase64Url(textArray: string[]) {
  const joinedText = textArray.join('\n');
  const b64encodedScript = encodeBase64Url(joinedText);
  return b64encodedScript;
}

export function validateImport(metadata): boolean {
  return metadata || true;
}

export function getWorkingDirectory({
  mkdirs = false,
  state,
}: {
  mkdirs: boolean;
  state: State;
}) {
  let wd = '.';
  if (state.getDirectory()) {
    wd = state.getDirectory().replace(/\/$/, '');
    // create directory if it doesn't exist
    if (mkdirs && !fs.existsSync(wd)) {
      debugMessage({
        message: `ExportImportUtils.getWorkingDirectory: creating directory '${wd}'`,
        state,
      });
      fs.mkdirSync(wd, { recursive: true });
    }
  }
  return wd;
}

/**
 * Get the file path to a file in the working directory. If working directory does not exist, it will return the fileName as the file path.
 * @param fileName The file name
 * @param mkdirs If directories to working directory don't exist, makes the directories if true, and if false does not make the directories. Default: false
 * @return The file path to the file in the working directory
 */
export function getFilePath({
  fileName,
  mkdirs = false,
  state,
}: {
  fileName: string;
  mkdirs: boolean;
  state: State;
}): string {
  fileName = normalizeFilePath(fileName);
  const directory = state.getDirectory();
  if (directory) {
    // creates the working directory when mkdirs is true
    getWorkingDirectory({ mkdirs, state });
  }
  const path = joinWorkingDirectory(directory, fileName);
  // If the fileName contains directories, make those directories.
  if (mkdirs && fileName.includes('/')) {
    const dir = path.substring(0, path.lastIndexOf('/'));
    if (!fs.existsSync(dir)) {
      debugMessage({
        message: `ExportImportUtils.getFilePath: creating directory '${dir}'`,
        state,
      });
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  return path;
}

/**
 * Save object to file in Frodo export format. The object (or the list of objects) is not changed: the metadata is added
 * to, and the properties that are not kept are removed from, a copy that is written.
 * @param {any} data data object
 * @param {string} identifier key of identifier in the data object
 * @param {string} filename file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties in the json, otherwise delete them. Default: false
 * @throws {FrodoError} If the directory cannot be created or the file cannot be written. Names the file and carries the original error.
 */
export function saveToFile({
  type,
  data,
  identifier,
  filename,
  includeMeta = true,
  keepModifiedProperties = false,
  state,
}: {
  type: string;
  data: object;
  identifier: string;
  filename: string;
  includeMeta?: boolean;
  keepModifiedProperties?: boolean;
  state: State;
}): void {
  const exportData = buildExportEnvelope({ type, data, identifier });
  saveJsonToFile({
    data: exportData,
    includeMeta,
    keepModifiedProperties,
    filename,
    state,
  });
}

/**
 * Save JSON object to file. The object is not changed: the metadata is added to, and the properties that are not kept
 * are removed from, a copy that is written.
 * @param {object} data data object
 * @param {string} filename file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepRev Keep the _rev key from objects. Default: false
 * @param {boolean} keepModifiedProperties true to keep modified properties in the json, otherwise delete them. Default: false
 * @returns {void}
 * @throws {FrodoError} If the directory cannot be created or the file cannot be written. Names the file and carries the original error.
 */
export function saveJsonToFile({
  data,
  filename,
  includeMeta = true,
  keepRev = false,
  keepModifiedProperties = false,
  state,
}: {
  data: object;
  filename: string;
  includeMeta?: boolean;
  keepRev?: boolean;
  keepModifiedProperties?: boolean;
  state: State;
}): void {
  saveTextToFile({
    data: serializeExportJson({
      data,
      metadata: getMetadata({ state }),
      includeMeta,
      keepRev,
      keepModifiedProperties,
    }),
    filename,
    state,
  });
}

/**
 * Make sure the directory portion of a file path exists so the file can be
 * created. Best-effort: the caller's own error handling applies if the
 * directory cannot be created (e.g. permission denied).
 * @param {string} filename file name (absolute or relative path)
 */
export function ensureDirectoryForFile(filename: string): void {
  fs.mkdirSync(dirname(filename), { recursive: true });
}

/**
 * Make sure the directory portion of a file path exists and is only
 * accessible to the owner (0700). Used for directories that hold
 * credentials or other secrets (connection profiles, master key, token
 * cache) so they aren't readable/listable by other local users. `mkdirSync`'s
 * `mode` is subject to the process umask, so the directory is chmod'd
 * afterward as well, which also tightens it up if it already existed with
 * looser permissions from an older frodo version. Best-effort: a chmod
 * failure (e.g. a filesystem that doesn't support Unix permissions) is
 * swallowed, matching ensureDirectoryForFile's best-effort contract.
 * @param {string} filename file name (absolute or relative path)
 */
export function ensureSecureDirectoryForFile(filename: string): void {
  const dir = dirname(filename);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // best effort
  }
}

/**
 * Write a file that holds credentials or other secrets (connection
 * profiles, master key, token cache) with owner-only permissions (0600), so
 * it isn't readable by other local users. Creates the parent directory
 * (also owner-only, see ensureSecureDirectoryForFile) if needed, and
 * chmod's the file after writing so an existing, previously
 * group/world-readable file left over from an older frodo version is
 * tightened up in place rather than only protecting newly created ones.
 * @param {string} filename file name (absolute or relative path)
 * @param {string | NodeJS.ArrayBufferView} data data to write
 */
export function writeSecureFileSync(
  filename: string,
  data: string | NodeJS.ArrayBufferView
): void {
  ensureSecureDirectoryForFile(filename);
  fs.writeFileSync(filename, data, { mode: 0o600 });
  try {
    fs.chmodSync(filename, 0o600);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // best effort
  }
}

/**
 * Async counterpart to {@link writeSecureFileSync}, for callers already in
 * an async context (e.g. DataProtection's master key bootstrap).
 * @param {string} filename file name (absolute or relative path)
 * @param {string | NodeJS.ArrayBufferView} data data to write
 */
export async function writeSecureFile(
  filename: string,
  data: string | NodeJS.ArrayBufferView
): Promise<void> {
  ensureSecureDirectoryForFile(filename);
  await writeFile(filename, data, { mode: 0o600 });
  try {
    await chmod(filename, 0o600);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // best effort
  }
}

/**
 * Block the calling thread for a number of milliseconds. Only for the short
 * retry back-off of synchronous file operations that another process can make
 * fail for a moment (see {@link writeSecureFileAtomicSync}); never for waiting
 * on anything long.
 * @param {number} ms milliseconds to wait
 */
export function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Rename a file over another, retrying briefly when the platform refuses
 * because another process has the target open (Windows answers EPERM, EACCES
 * or EBUSY for a moment in that case; a rename over an open file works
 * elsewhere).
 * @param {string} from existing file
 * @param {string} to target file, replaced if it exists
 */
function renameWithRetrySync(from: string, to: string): void {
  const retryable = ['EPERM', 'EACCES', 'EBUSY'];
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      if (attempt >= 8 || !retryable.includes(error.code)) throw error;
      sleepSync(Math.min(5 * 2 ** attempt, 100));
    }
  }
}

/**
 * Write a file so that no reader, in this or another process, ever sees a
 * partial file, and so that two writers never interleave: the data goes to a
 * uniquely named temporary file in the same directory and is then renamed over
 * the target (see {@link renameWithRetrySync}). The last rename wins. A secure
 * file is created owner-only (the temporary file too, so it is never readable
 * by others, not even briefly) in an owner-only directory. Leaves no
 * temporary file behind when the write fails.
 */
function writeFileAtomicWithMode(
  filename: string,
  data: string | NodeJS.ArrayBufferView,
  secure: boolean
): void {
  if (secure) {
    ensureSecureDirectoryForFile(filename);
  } else {
    fs.mkdirSync(dirname(filename), { recursive: true });
  }
  const temporaryFilename = `${filename}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(
      temporaryFilename,
      data,
      secure ? { mode: 0o600, flag: 'wx' } : { flag: 'wx' }
    );
    if (secure) {
      try {
        fs.chmodSync(temporaryFilename, 0o600);
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
      } catch (error) {
        // best effort
      }
    }
    renameWithRetrySync(temporaryFilename, filename);
  } catch (error) {
    try {
      fs.unlinkSync(temporaryFilename);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (unlinkError) {
      // nothing left to remove
    }
    throw error;
  }
}

/**
 * Write a file that holds credentials or other secrets so that no reader, in
 * this or another process, ever sees a partial file, and so that two writers
 * never interleave: the data goes to a uniquely named temporary file in the
 * same directory (created owner-only, so it is never readable by others, not
 * even briefly) and is then renamed over the target. The last rename wins.
 * Creates the parent directory (owner-only) if needed. Leaves no temporary
 * file behind when the write fails.
 * @param {string} filename file name (absolute or relative path)
 * @param {string | NodeJS.ArrayBufferView} data data to write
 */
export function writeSecureFileAtomicSync(
  filename: string,
  data: string | NodeJS.ArrayBufferView
): void {
  writeFileAtomicWithMode(filename, data, true);
}

/**
 * Write a file that holds no secret so that no reader, in this or another
 * process, ever sees a partial file: the data goes to a uniquely named
 * temporary file in the same directory and is then renamed over the target.
 * Creates the parent directory if needed (with the default permissions, which
 * are not changed if it exists). Leaves no temporary file behind when the write
 * fails. For a file that holds a secret use {@link writeSecureFileAtomicSync}.
 * @param {string} filename file name (absolute or relative path)
 * @param {string | NodeJS.ArrayBufferView} data data to write
 */
export function writeFileAtomicSync(
  filename: string,
  data: string | NodeJS.ArrayBufferView
): void {
  writeFileAtomicWithMode(filename, data, false);
}

/**
 * Create a file that holds a secret, with its whole content, only if it does
 * not exist yet. Of several processes that try this at the same moment exactly
 * one creates the file, and no process ever finds it empty or half written:
 * the data goes to a temporary file that is then hard-linked to the target
 * (the link fails when the target exists). A file system without hard links
 * falls back to an exclusive create.
 * @param {string} filename file name (absolute or relative path)
 * @param {string} data data to write
 * @returns {boolean} true if this call created the file, false if it already existed
 */
export function createSecureFileExclusiveSync(
  filename: string,
  data: string
): boolean {
  ensureSecureDirectoryForFile(filename);
  const temporaryFilename = `${filename}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temporaryFilename, data, { mode: 0o600, flag: 'wx' });
    try {
      fs.linkSync(temporaryFilename, filename);
      return true;
    } catch (error) {
      if (error.code === 'EEXIST') return false;
      // no hard links here: create it exclusively instead
      try {
        fs.writeFileSync(filename, data, { mode: 0o600, flag: 'wx' });
        return true;
      } catch (createError) {
        if (createError.code === 'EEXIST') return false;
        throw createError;
      }
    }
  } finally {
    try {
      fs.unlinkSync(temporaryFilename);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (unlinkError) {
      // nothing left to remove
    }
  }
}

/**
 * Tighten the permissions of a credential file (and its containing
 * directory) that already exists and isn't being rewritten on this call
 * path, e.g. the master key or a connection profiles file that's only read,
 * not written, by the current command. Self-heals installs created by an
 * older frodo version that didn't restrict permissions, without requiring
 * the file's content to change. Best-effort and silent: called from hot,
 * read-only paths (every command touches the master key), so a permission
 * error here must never surface as a command failure.
 * @param {string} filename file name (absolute or relative path)
 */
export function secureExistingFileSync(filename: string): void {
  try {
    fs.chmodSync(dirname(filename), 0o700);
    fs.chmodSync(filename, 0o600);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // best effort
  }
}

/**
 * Open a file for writing, make it readable by its owner only and write to it. The mode is set before the data is
 * written, also on a file that was there before. A file system that knows no modes keeps the file as it is.
 * @param {string} filename file name
 * @param {'w' | 'a'} flag `w` to replace what the file holds, `a` to append to it
 * @param {string} data the text
 */
function writeForOwnerOnly(filename: string, flag: 'w' | 'a', data: string) {
  const descriptor = fs.openSync(filename, flag, 0o600);
  try {
    try {
      fs.fchmodSync(descriptor, 0o600);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error) {
      // best effort
    }
    fs.writeFileSync(descriptor, data);
  } finally {
    fs.closeSync(descriptor);
  }
}

/**
 * Save text data to file. A file whose text holds private key material or a secret value (see `holdsSecretContent`)
 * is made readable by its owner only; the mode of its directory is not changed, because it is a directory of the user.
 * @param data text data
 * @param filename file name
 * @returns {void}
 * @throws {FrodoError} If the directory cannot be created or the file cannot be written. Names the file and carries the original error.
 */
export function saveTextToFile({
  data,
  filename,
}: {
  data: string;
  filename: string;
  state: State;
}): void {
  try {
    // create the directory portion of the path if it doesn't exist so bare
    // library consumers don't fail with ENOENT when they never called init*
    ensureDirectoryForFile(filename);
    const text = withTrailingNewline(data);
    if (holdsSecretContent(text)) writeForOwnerOnly(filename, 'w', text);
    else fs.writeFileSync(filename, text);
  } catch (error) {
    throw new FrodoError(`Error saving ${filename}`, error);
  }
}

/**
 * Append text data to file. When the appended text holds private key material or a secret value, the file is made
 * readable by its owner only.
 * @param {string} data text data
 * @param {string} filename file name
 */
export function appendTextToFile(data: string, filename: string) {
  if (holdsSecretContent(data)) writeForOwnerOnly(filename, 'a', data);
  else fs.appendFileSync(filename, data);
}

/**
 * Find files by name
 * @param {string} fileName file name to search for
 * @param {boolean} fast return first result and stop search
 * @param {string} path path to directory where to start the search
 * @returns {string[]} array of found file paths relative to starting directory
 */
export function findFilesByName(
  fileName: string,
  fast = true,
  path = './'
): string[] {
  const entries = fs.readdirSync(path, {
    encoding: 'utf8',
    withFileTypes: true,
  });

  // Get files within the current directory and add a path key to the file objects
  const files: string[] = entries
    .filter((entry) => !entry.isDirectory())
    .filter((file) => file.name === fileName)
    // .map((file) => ({ ...file, path: path + file.name }));
    .map((file) => path + file.name);

  if (fast && files.length > 0) return files;

  // search sub-folders
  const folders = entries.filter((entry) => entry.isDirectory());
  for (const folder of folders)
    files.push(...findFilesByName(fileName, fast, `${path}${folder.name}/`));

  return files;
}

/**
 * find all (nested) files in a directory
 *
 * @param directory directory to search
 * @returns list of files
 */
export async function readFiles(directory: string): Promise<
  {
    path: string;
    content: string;
  }[]
> {
  const items = await readdir(directory);

  const filePathsNested = await Promise.all(
    items.map(async (entity) => {
      const path = join(directory, entity).replaceAll('\\', '/');
      const isDirectory = (await lstat(path)).isDirectory();

      if (isDirectory) {
        return readFiles(path);
      }
      return {
        path,
        content: await readFile(path, 'utf8'),
      };
    })
  );

  return filePathsNested.flat();
}

/**
 * Where the parser of JSON says that a text is not JSON: the number after `at position` in its message (`... in JSON at position
 * 8`), and nothing else of the message. The messages of the parser that give a position hold no part of the text. The messages
 * that show a window of the text (`Unexpected token 'x', "..." is not valid JSON`) hold quotes and give no position, and so does
 * `Unexpected end of JSON input`. A message with a quote in it, or with anything after the position but the line and the column,
 * is therefore not read, so a text that itself says `at position 7` is not taken for a position.
 */
const POSITION_OF_THE_PARSER =
  /^[^"]* at position (\d+)(?: \(line \d+ column \d+\))?$/;

/**
 * The error that says a text is not JSON, in place of the one of the parser, for a text whose placeholders were filled. The
 * parser puts a window of the text into its message, the whole text when it is short, so a value that a placeholder was filled
 * with (a secret of the state or a variable of the process) would reach the message, the chain of causes and the stack. The
 * error here holds the position that the parser gives, if it gives one, and nothing else of what it said. The parser (V8, as
 * measured on Node.js 26.5) gives a position for a `:` that is missing after a property name (`{"a" 1}`), a `,` or `}` that is
 * missing after a value (also when the text ends there: `{"a":1`), a property name that is not a double-quoted string (`{a: 1}`,
 * `{"a": 1,}`), a string that is not closed, a bad escape and text after the value, and gives none for `Unexpected token` (a word or
 * a character where a value must start: `{"a": abc}`, `[1,]`, `{"a": }`) and for `Unexpected end of JSON input` (a text that ends
 * where a value must start: `{"a":`, `[1,`, an empty text, blanks only): then the error says only that the text is not JSON, and the
 * caller names the file or the object.
 * @param {unknown} error what the parser threw
 * @returns {FrodoError} the error to keep as the cause
 */
export function notJson(error: unknown): FrodoError {
  const position = POSITION_OF_THE_PARSER.exec(
    error instanceof Error ? error.message : ''
  )?.[1];
  return new FrodoError(
    position === undefined
      ? 'The text is not valid JSON.'
      : `The text is not valid JSON at position ${position}, counted in the text after its placeholders are filled.`
  );
}

/**
 * Reads a JSON file and resolves any environment placeholders. A value whose placeholder stands inside a string is put in as
 * the content of that string by the one rule of the imports (`readValue`): a value that is the content of a JSON string is
 * read as escaped, and every other value is taken as it is. A placeholder without quotes stands for a whole value: its value
 * is one JSON value, put in as it is, where a value stands. No member name may hold a placeholder. A push of a file set
 * reads its files by the same rules.
 * @param {string | number} filePath path or file descriptor to the JSON file
 * @param {boolean} resolvePlaceholders optional boolen to ignore placeholders
 * @returns {object} the parsed JSON with placeholders resolved
 * @throws {FrodoError} if the file cannot be read ("Error reading file"), a placeholder has no value, the value of a placeholder without quotes is not one JSON value, such a placeholder does not stand where a value stands, a member name holds a placeholder, or the text is not JSON ("Error parsing JSON from" and the file name). When the placeholders are filled the cause gives the position that the parser gives, if it gives one (it gives none for `Unexpected token`, where a word or a character stands that cannot start a value, and for a text that ends where a value must start), and never a part of the text, because the text holds the values that the placeholders were filled with. When they are not filled (`resolvePlaceholders` false) the cause is the error of the parser, which quotes a window of the file as it is written
 */
export function readJsonFile({
  filePath,
  resolvePlaceholders = true,
  state,
}: {
  filePath: string | number;
  resolvePlaceholders?: boolean;
  state: State;
}): object {
  let content: string;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new FrodoError(`Error reading file ${filePath}`, error);
  }
  const written = content;
  if (resolvePlaceholders) {
    content = replaceEnvSpecificValues({
      content,
      state,
      formatInString: (value) => readValue(value).content,
      formatOutsideString: (value) => {
        if (!isOneJsonValue(value)) {
          throw new FrodoError(`The file ${filePath} ${NOT_ONE_JSON_VALUE}`);
        }
        return value;
      },
    });
  }
  let data: object;
  try {
    data = parseExportJson(content);
  } catch (error) {
    // the error of the parser holds a window of the text. After the fill the text holds the values of the placeholders, so the
    // window is never kept; a file that was not filled holds what a person wrote into it, and the window is what helps them
    throw new FrodoError(
      `Error parsing JSON from ${filePath}`,
      resolvePlaceholders ? notJson(error) : error
    );
  }
  const refusal = resolvePlaceholders ? placeholderRefusal(written) : undefined;
  if (refusal !== undefined) {
    throw new FrodoError(`The file ${filePath} ${refusal}`);
  }
  return data;
}

/**
 * The value for the name of a placeholder: the value that the state holds for the name (`setEnv`, `setEnvs`) and,
 * only when the state holds none and the state's switch is on (`setUseProcessEnvironmentForPlaceholders`), the
 * variable of that name in the environment of the process (`readProcessEnvironment`, which never gives a credential
 * variable). The name of a variable that was taken is noted on the state. The value of a variable is never put into a
 * message.
 * @param {string} name the name of the placeholder, without `${` and `}`
 * @param {State} state the state that holds the values (and the switch)
 * @returns {string | undefined} the value (an empty string is a value), or undefined if there is none
 */
function placeholderValue(name: string, state: State): string | undefined {
  const fromState = state.getEnv(name);
  if (fromState !== undefined) {
    return fromState;
  }
  // optional call: a partial state (a test double, an older embedder) has no switch, which means off
  if (!state.getUseProcessEnvironmentForPlaceholders?.()) {
    return undefined;
  }
  const fromEnvironment = readProcessEnvironment(name);
  if (fromEnvironment !== undefined) {
    state.noteNameTakenFromProcessEnvironment?.(name);
  }
  return fromEnvironment;
}

/**
 * What the error for a placeholder without a value says. A name of a credential variable, of Frodo or of a platform, is
 * told apart, because the variable may well be set in the process.
 * @param {string} name the name of the placeholder
 * @param {State} state the state that holds the values (and the switch)
 * @returns {string} the message
 */
function noValueFor(name: string, state: State): string {
  const message = `No value found for placeholder "${name}"`;
  if (!state.getUseProcessEnvironmentForPlaceholders?.()) return message;
  if (isCredentialEnvironmentVariable(name)) {
    return `${message}: it is one of Frodo's own credential variables, which are never read from the environment of the process to fill a placeholder`;
  }
  return isPlatformCredentialEnvironmentVariable(name)
    ? `${message}: it is a credential variable of a CI system, a cloud provider or a package registry, which is never read from the environment of the process to fill a placeholder. A value that is given for the name is used`
    : message;
}

/**
 * Replace environment placeholders with their resolved values. A placeholder is filled from the values of the state
 * (`setEnv`, `setEnvs`); with `setUseProcessEnvironmentForPlaceholders(true)` a name that the state holds no value for is
 * filled from the environment of the process. A name with no value anywhere fails with an error that names it.
 * @param {string} content the raw file content to resolve placeholders in
 * @param {(value: string, placeholder: string) => string} formatInString Optional. What a value becomes where its placeholder stands inside a string of a JSON text (see `resolvePlaceholders`), as the pushes of file sets and `readJsonFile` have it. Default: none, and every value is put in as it is
 * @param {(value: string, placeholder: string) => string} formatOutsideString Optional. The same for a placeholder outside a string (see `resolvePlaceholders`). Default: none
 * @returns {string} the content with all placeholders resolved and escaped placeholders unescaped
 */
export function replaceEnvSpecificValues({
  content,
  state,
  formatInString,
  formatOutsideString,
}: {
  content: string;
  state: State;
  formatInString?: (value: string, placeholder: string) => string;
  formatOutsideString?: (value: string, placeholder: string) => string;
}): string {
  return resolvePlaceholdersInText({
    content,
    formatInString,
    formatOutsideString,
    lookup: (name) => {
      const value = placeholderValue(name, state);
      if (value === undefined) {
        throw new FrodoError(noValueFor(name, state));
      }
      return value;
    },
  });
}

export function substituteEnvParams(
  input: string,
  reader: Reader,
  onLeft?: (name: string) => void
): string {
  // replaceall(value, `${key}`, input) semantics: on export, the env VALUE is
  // replaced by its `${KEY}` placeholder, in a JSON text as the text that the
  // value stands for (see `nameHeldValues`)
  return nameHeldValues(
    input,
    Object.fromEntries(Object.entries(reader)) as Record<string, string>,
    onLeft
  );
}

export function unSubstituteEnvParams(input: string, reader: Reader): string {
  // replaceall(`${key}`, value, input) semantics: on import, the `${KEY}`
  // placeholder is replaced by the env VALUE, once, and in a JSON text as the
  // content of the string that it stands in (see `fillHeldNames`)
  return fillHeldNames(
    input,
    Object.fromEntries(Object.entries(reader)) as Record<string, string>
  );
}

/*
 * Parse a URL into its components and make them easily accessible by name
 *
 * Use in a Scripte Decision Node Script as follows:
 * var referer = parseUrl(requestHeaders.get("referer").get(0));
 * var origin = referer.origin;
 *
 * e.g.: https://openam-volker-dev.forgeblocks.com/am/XUI/?realm=/bravo&authIndexType=service&authIndexValue=InitiateOwnerClaim#/
 * {
 *     hash: '#/',
 *     host: 'openam-volker-dev.forgeblocks.com',
 *     hostname: 'openam-volker-dev.forgeblocks.com',
 *     href: 'https://openam-volker-dev.forgeblocks.com/am/XUI/?realm=/bravo&authIndexType=service&authIndexValue=InitiateOwnerClaim#/',
 *     origin: 'https://openam-volker-dev.forgeblocks.com',
 *     pathname: '/am/XUI/',
 *     port: '',
 *     protocol: 'https',
 *     search: '?realm=/bravo&authIndexType=service&authIndexValue=InitiateOwnerClaim',
 *     username: '',
 *     password: '',
 *     searchParam: {
 *         realm: '/bravo',
 *         authIndexType: 'service',
 *         authIndexValue: 'InitiateOwnerClaim'
 *     }
 * }
 */
export function parseUrl(href: string): any {
  const m = href.match(
      /^(([^:/?#]+):?(?:\/\/((?:([^/?#:]*):([^/?#:]*)@)?([^/?#:]*)(?::([^/?#:]*))?)))?([^?#]*)(\?[^#]*)?(#.*)?$/
    ),
    r = {
      hash: m[10] || '',
      host: m[3] || '',
      hostname: m[6] || '',
      href: m[0] || '',
      origin: m[1] || '',
      pathname: m[8] || (m[1] ? '/' : ''),
      port: m[7] || '',
      protocol: m[2] || '',
      search: m[9] || '',
      username: m[4] || '',
      password: m[5] || '',
      searchParam: {}, // { realm: '/bravo',
      //   authIndexType: 'service',
      //   authIndexValue: 'InitiateOwnerClaim' }
    };
  if (r.protocol.length == 2) {
    r.protocol = 'file:///' + r.protocol.toUpperCase();
    r.origin = r.protocol + '//' + r.host;
  }
  if (r.search.length > 2) {
    const query =
      r.search.indexOf('?') === 0 ? r.search.substring(1) : r.search;
    const vars = query.split('&');
    for (let i = 0; i < vars.length; i++) {
      const pair = vars[i].split('=');
      r.searchParam[decodeURIComponent(pair[0])] = decodeURIComponent(pair[1]);
    }
  }
  r.href = r.origin + r.pathname + r.search + r.hash;
  return r;
}

/**
 * Check if a string is a valid URL
 * @param {string} urlString input string to be evaluated
 * @returns {boolean} true if a valid URL, false otherwise
 */
export function isValidUrl(urlString: string): boolean {
  try {
    return Boolean(new URL(urlString));
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    return false;
  }
}

/**
 * Performs an export given a function with its parameters with custom error handling that will just print the error if one is thrown and return null.
 * @param func The export function.
 * @param parameters The parameters to call the export function with. By default, it is { state }.
 * @param type The type (plural) of the entities being imported
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @param perform Performs and returns the export if true, otherwise returns null. Default: true
 * @returns {Promise<R | null>} Returns the result of the export function, or null if an error is thrown or perform is false
 */
export async function exportWithErrorHandling<P extends { state: State }, R>(
  func: (params: P) => Promise<R>,
  parameters: P,
  type: string,
  resultCallback = void 0,
  perform: boolean = true
): Promise<R | null> {
  return perform
    ? await getResult(
        resultCallback,
        `Error Exporting ${type}`,
        func,
        parameters
      )
    : null;
}

/**
 * Performs an import given a function with its parameters with custom error handling that will just print the error if one is thrown and return null.
 * @param func The import function.
 * @param parameters The parameters to call the import function with. By default, it is { state }.
 * @param id Indicator id for the progress indicator
 * @param type The type (plural) of the entities being imported
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @param perform Performs and returns the export if true, otherwise returns null. Default: true
 * @returns {Promise<R | null>} Returns the result of the import function, or null if an error is thrown
 */
export async function importWithErrorHandling<P extends { state: State }, R>(
  func: (params: P) => Promise<R>,
  parameters: P,
  id: string,
  type: string,
  resultCallback = void 0,
  perform: boolean = true
): Promise<R | null> {
  updateProgressIndicator({
    id,
    message: perform ? `Importing ${type}...` : `Skipping ${type}...`,
    state: parameters.state,
  });
  return perform
    ? await getResult(
        resultCallback,
        `Error Importing ${type}`,
        func,
        parameters
      )
    : null;
}

/**
 * Walks a (possibly multi-level) FrodoError.originalErrors chain to check
 * whether it was ultimately caused by an InsufficientScopeError -- i.e. the
 * tenant supports the feature but the current credential just isn't granted
 * the scope for it (distinct from the feature being unavailable outright).
 * FrodoError only derives its own httpStatus/httpMessage from the
 * *immediate* original error, so a shallow check misses this once the error
 * has been wrapped more than one layer deep, which is the common case for
 * export-everything style callers.
 * @param {unknown} error the error to inspect
 * @returns {boolean} true if an InsufficientScopeError is anywhere in the chain
 */
function isCausedByInsufficientScope(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  if (error instanceof InsufficientScopeError) return true;
  const originalErrors = (error as FrodoError).originalErrors;
  return (
    Array.isArray(originalErrors) &&
    originalErrors.some(isCausedByInsufficientScope)
  );
}

/**
 * Helper that calls a function expecting a result, and handles that result in the given result callback if it exists.
 * A result that is not null or undefined is passed to the callback as a success, including a falsy one (false, 0 or an empty string); an error is passed to it as a failure.
 * Two kinds of failure are treated on purpose:
 * - The answer of PingOne Advanced Identity Cloud that an operation is not available in it (HTTP 403) is neither a success nor a failure: it is not passed to the callback, nothing is thrown and null is returned, so that an export of everything skips what the deployment does not offer. A debug message names the skipped operation and the request. The answer is recognised by `isOperationNotAvailable`, the one test of it: the raw `AxiosError` of the api layer, a `FrodoError` that copied it, and a `FrodoError` that carries the code `OPERATION_NOT_AVAILABLE`, or that wraps errors that all carry it, at any depth (the raw answer is looked for at the first level only). A read of the library throws that code (it does not hide the refusal in an empty result) and this function is where an export skips it.
 * - A credential that lacks a scope the operation needs (an `InsufficientScopeError` anywhere in the error chain) is a failure like any other: the item could not be processed. The error that is thrown or passed to the callback carries the code `INSUFFICIENT_SCOPE`.
 * @param {ResultCallback<R> | undefined} resultCallback The result callback
 * @param {string} errorMessage The error message to associate with the error if one occurs
 * @param {(...params: any) => Promise<R | null>} func The function to call to get the result
 * @param {any} parameters The parameters for the function. The first one that has a `state` property is the state that debug messages are written to.
 * @returns {R | null} The result of calling the function, or null if the operation is not available in the cloud or an error occurs that is handled by the resultCallback
 */
export async function getResult<R>(
  resultCallback: ResultCallback<R> | undefined,
  errorMessage: string,
  func: (...params: any) => Promise<R | null>,
  ...parameters: any
): Promise<R | null> {
  try {
    const result = await func(...parameters);
    // a call that succeeded is reported, also when its result is falsy (false, 0, an empty string)
    if (result !== null && result !== undefined && resultCallback) {
      resultCallback(undefined, result);
    }
    return result;
  } catch (error) {
    if (isOperationNotAvailable(error)) {
      const state = (parameters as { state?: State }[]).find(
        (parameter) => typeof parameter?.state?.getDebugHandler === 'function'
      )?.state;
      if (state) {
        const operation =
          [func.name, errorMessage && `(${errorMessage})`]
            .filter(Boolean)
            .join(' ') || 'an operation';
        const request = findFailedRequest(error);
        debugMessage({
          message: `ExportImportUtils.getResult: skipped ${operation}, it is not available in PingOne Advanced Identity Cloud${request ? ` [${request}]` : ''}`,
          state,
        });
      }
    } else {
      const finalError = errorMessage
        ? new FrodoError(
            errorMessage,
            error,
            isCausedByInsufficientScope(error)
              ? 'INSUFFICIENT_SCOPE'
              : undefined
          )
        : error;
      if (resultCallback) {
        resultCallback(finalError, undefined);
      } else {
        throw finalError;
      }
    }
  }
  return null;
}

/**
 * Transforms a ResultCallback into another ResultCallback that handles only errors and ignores results.
 * @param resultCallback The result callback function
 * @param errorFilter Filter that returns true when the error should be handled, false otherwise
 * @returns The new result callback function that handles only errors
 */
export function getErrorCallback<T, R>(
  resultCallback: ResultCallback<T>,
  errorFilter: ErrorFilter = () => true
): ResultCallback<R> {
  return (e: FrodoError) => {
    if (!e || !errorFilter(e)) {
      return;
    }
    if (resultCallback) {
      resultCallback(e, undefined);
      return;
    }
    throw e;
  };
}

/**
 * Helper that does an API GET search on an IGA endpoint, and returns all results across all pages.
 * @param {string} url The full url string to the endpoint to search on (e.g. 'https://<tenant-host>/iga/governance/requestTypes')
 * @param {number} pageSize Optional pageSize at which to query the results. Smaller page sizes will result in more API requests to get all results.
 *                          Default is 10000, which seems to be the max amount (any higher and no results will be returned from the API).
 * @param {string} queryFilter Optional filter to use when searching the results, as text of the filter grammar (a name in it is escaped by the caller, see `escapeFilterValue`); it is URL encoded here. No filter provided will result in returning all results.
 * @param {string[]} fields Optional fields array to specify which fields to return. No fields provided will result in returning all fields.
 * @param {State} state The library state
 * @returns An array of all search results
 */
export async function getApiSearchAll<T>({
  url,
  pageSize = 10000,
  queryFilter = 'true',
  fields = [],
  state,
}: {
  url: string;
  pageSize?: number;
  queryFilter?: string;
  fields?: string[];
  state: State;
}): Promise<T[]> {
  // the filter is text, not a query: a name in it may hold `&`, `+`, `%` or `#`, which must not end up as query syntax
  // (the slash stays as it is: it is legal in a query, and the filters hold ids such as `workflow/<id>`)
  const initialParams = `_queryFilter=${encodeURIComponent(queryFilter).replaceAll('%2F', '/')}${fields && fields.length ? `&_fields=${fields.join(',')}` : ''}`;
  return await governanceApiSearchAll<T>({
    url,
    pageSize,
    queryParamBuilder: (size, offset) =>
      `${initialParams}&_pageSize=${size}&_pagedResultsOffset=${offset}`,
    state,
  });
}

/**
 * Helper that does an API POST search on an IGA endpoint, and returns all results across all pages.
 * @param {string} url The full url string to the endpoint to search on (e.g. 'https://<tenant-host>/iga/commons/glossary/schema/search')
 * @param {number} pageSize Optional pageSize at which to query the results. Smaller page sizes will result in more API requests to get all results.
 *                          Default is 10000, which seems to be the max amount (any higher and no results will be returned from the API).
 * @param {SearchTargetFilterOperation} targetFilter Optional filter to use when searching the results. No filter provided will result in returning all results.
 * @param {State} state The library state
 * @returns An array of all search results
 */
export async function postApiSearchAll<T>({
  url,
  pageSize = 10000,
  targetFilter,
  state,
}: {
  url: string;
  pageSize?: number;
  targetFilter?: SearchTargetFilterOperation;
  state: State;
}): Promise<T[]> {
  return await governanceApiSearchAll<T>({
    url,
    method: 'POST',
    pageOffsetStrategy: 'PAGE',
    pageSize,
    body: targetFilter
      ? {
          targetFilter,
        }
      : undefined,
    queryParamBuilder: (size, offset) =>
      `pageSize=${size}&pageNumber=${offset}`,
    state,
  });
}

export async function governanceApiSearchAll<T>({
  url,
  method = 'GET',
  pageOffsetStrategy = 'RESULT',
  pageSize = 10000,
  body,
  queryParamBuilder,
  state,
}: {
  url: string;
  method?: 'GET' | 'POST';
  pageOffsetStrategy?: 'RESULT' | 'PAGE';
  pageSize?: number;
  body?: any;
  queryParamBuilder?: (pageSize: number, offset: number) => string;
  state;
}) {
  const results: T[] = [];
  let currentSearchResult: SearchResult<T>;
  let currentSearchTotalCount: number;
  let pageNumber = 0;
  do {
    const axios = generateGovernanceApi({
      resource: {},
      requiredScopes: [Constants.AVAILABLE_SCOPES.IGAFullScope],
      state,
    });
    const urlString = `${url}?${queryParamBuilder(pageSize, pageOffsetStrategy === 'PAGE' ? pageNumber++ : results.length)}`;
    if (method === 'GET') {
      currentSearchResult = (
        await axios.get(urlString, {
          withCredentials: true,
        })
      ).data;
    } else {
      currentSearchResult = (
        await axios.post(urlString, body, {
          withCredentials: true,
        })
      ).data;
    }
    // If both totalCount and totalHits are nullish, then resultCount should just be 0, meaning no results found.
    currentSearchTotalCount =
      currentSearchResult.totalCount ??
      currentSearchResult.totalHits ??
      currentSearchResult.resultCount;
    results.push(...currentSearchResult.result);
  } while (
    currentSearchResult.resultCount === pageSize &&
    results.length < currentSearchTotalCount
  );
  if (results.length !== currentSearchTotalCount) {
    throw new FrodoError(
      `Number of search results (${results.length}) doesn't match number of expected results (${currentSearchTotalCount})`
    );
  }
  return results;
}

/**
 * Transforms any script found in the object or its children that is a string into an array
 *
 * @param {any} obj The object to update the scripts for
 */
export function transformScriptStringsToArrays(obj: any): void {
  objectRecurse(obj, (o) => {
    if (o.isExpression === true && typeof o.value === 'string') {
      o.value = o.value.split('\n');
    }
    if (
      (typeof o.language === 'string' || o.type === 'script') &&
      typeof o.script === 'string'
    ) {
      o.script = o.script.split('\n');
    }
    if (typeof o.condition === 'string') {
      o.condition = o.condition.split('\n');
    }
  });
}

/**
 * Transforms any script found in the object or its children that is an array into a string
 *
 * @param {any} obj The object to update the scripts for
 */
export function transformScriptArraysToStrings(obj: any): void {
  objectRecurse(obj, (o) => {
    if (o.isExpression === true && Array.isArray(o.value)) {
      o.value = o.value.join('\n');
    }
    if (
      (typeof o.language === 'string' || o.type === 'script') &&
      Array.isArray(o.script)
    ) {
      o.script = o.script.join('\n');
    }
    if (Array.isArray(o.condition)) {
      o.condition = o.condition.join('\n');
    }
  });
}

/**
 * Helper to get email template dependencies from an IGA object
 *
 * @param {any} obj The object to get email dependencies from
 * @param {Record<string, VariableSkeleton>} variables The variable object that caches resolved variables
 * @param {FrodoError[]} errors the errors encountered while getting the dependencies
 * @returns {EmailTemplateSkeleton[]} The array of email template dependencies
 */
export async function getIGANotificationEmailTemplateDependencies(
  obj: any,
  variables: Record<string, VariableSkeleton>,
  errors: FrodoError[] = [],
  state: State
): Promise<EmailTemplateSkeleton[]> {
  const emailTemplateIdPromises: Promise<string>[] = [];
  const fieldsToCheck = [
    'notification',
    'templateName',
    'assignmentNotification',
    'reassignNotification',
    'expirationNotification',
    'reminderNotification',
    'escalationNotification',
  ];
  objectRecurse(obj, async (o) => {
    for (const field of fieldsToCheck) {
      if (o[field] && typeof o[field] === 'string') {
        emailTemplateIdPromises.push(
          resolveVariable({
            // Sometimes, the name is of the form "emailTemplate/<id>", so this ensures we get only the id from each name
            input: o[field].split('/').pop(),
            variables,
            state,
          })
        );
      }
    }
  });
  const emailTemplateIds = new Set(
    await settlePromises(emailTemplateIdPromises, errors)
  );
  return await settlePromises(
    [...emailTemplateIds].map((id) =>
      readEmailTemplate({
        templateId: id,
        state,
      })
    ),
    errors
  );
}

/**
 * Helper that runs Promise.allSettled() on the promises and returns the lists of fulfilled and rejected promises
 * @param {Promise<T>[]} promises Array of promises to settle.
 * @param {FrodoError[]} errors Array of rejected promise errors.
 * @returns {Promise<T[]>} Array of fulfilled promise values
 */
export async function settlePromises<T>(
  promises: Promise<T>[],
  errors: FrodoError[] = []
): Promise<T[]> {
  return (await Promise.allSettled(promises))
    .filter((p) => {
      if (p.status === 'fulfilled' && p.value) return true;
      if (p.status === 'rejected') {
        errors.push(new FrodoError(p.reason));
      }
      return false;
    })
    .map((p) => (p as PromiseFulfilledResult<T>).value);
}

/**
 * Helper to iterate through all objects recursively within the given object
 *
 * @param {any} obj the object to iterate through
 * @param {Record<string, any>} objOp the function to run on each object
 */
export function objectRecurse(
  obj: any,
  objOp: (obj: Record<string, any>) => void
): void {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    obj.forEach((o) => objectRecurse(o, objOp));
    return;
  }
  objOp(obj);
  Object.values(obj).forEach((o) => objectRecurse(o, objOp));
}

/**
 * Helper that handles updating a remote entity if there have been changes
 * @param {string} type The type of data being updated (used for verbose messaging)
 * @param {() => Promise<T>} updateFn The function that updates the remote entity
 * @param {T} data If state.getForceUpdate() is false and readFn is provided, compares this data with the remote data to determine if update is needed
 * @param {() => Promise<T>} readFn optional function that reads in the remote entity for comparison (if state.getForceUpdate() is false); if not provided, will just attempt to update (and create if createFn is provided)
 * @param {() => Promise<T>} createFn optional function that creates the remote entity if update fails; if not provided, will just throw the update error
 * @param {(e: any) => boolean} notFoundCheck function that checks whether the error thrown during an update is a "not found" error (true if so, false for any other error); defaults to {@link isNotFoundError}, which recognizes a plain HTTP 404 as well as one wrapped inside a `FrodoError` chain. Only a confirmed "not found" falls through to createFn (if provided) -- any other error (a validation failure, a permission error, a network error, ...) is thrown as-is rather than papered over with a create attempt that would itself fail confusingly (e.g. a 409 "already exists" that hides the real cause).
 * @param {string[]} ignoreAttributes attributes to ignore during remote comparison in addition to the usual ones (e.g. _rev, _id) that automatically get ignored
 * @param {(remoteData: T, data: T) => boolean} isDifferent optional check for a difference that the comparison cannot see, which leaves out ignored attributes such as `id` at every depth; true means that the update is made
 * @param {State} state The library state
 * @returns {T | null} the updated object, or null if no update was made
 */
export async function updateRemote<T extends object>({
  type,
  updateFn,
  data,
  readFn,
  createFn,
  notFoundCheck = isNotFoundError,
  ignoreAttributes = [],
  isDifferent,
  state,
}: {
  type: string;
  updateFn: () => Promise<T>;
  data?: T;
  readFn?: () => Promise<T>;
  createFn?: () => Promise<T>;
  notFoundCheck?: (e: any) => boolean;
  ignoreAttributes?: string[];
  isDifferent?: (remoteData: T, data: T) => boolean;
  state: State;
}): Promise<T | null> {
  if (!state.getForceUpdate() && readFn) {
    verboseMessage({
      message: `Comparing ${type} with remote...`,
      state,
    });
    try {
      const remoteData = await readFn();
      const isEqual =
        !isDifferent?.(remoteData, data) &&
        isEqualJson(remoteData, data, [
          '_id',
          'id',
          '_rev',
          'createdBy',
          'creationDate',
          'lastModifiedBy',
          'lastModifiedDate',
          'lastChangeDate',
          'lastChangedBy',
          'modifiedDate',
          'createdDate',
          ...ignoreAttributes,
        ]);
      if (isEqual) {
        verboseMessage({
          message: `Identical ${type} already exists in remote. Update skipped.`,
          state,
        });
        return null;
      }
      verboseMessage({
        message: `Different ${type} exists in remote. Attempting update...`,
        state,
      });
    } catch (e) {
      verboseMessage({
        message: `Unable to compare ${type} due to error (${e}). Attempting update...`,
        state,
      });
    }
  }
  try {
    return await updateFn();
  } catch (e) {
    if (createFn && notFoundCheck(e)) {
      verboseMessage({
        message: `Unable to update ${type} since not found. Attempting create...`,
        state,
      });
      return await createFn();
    }
    throw e;
  }
}
