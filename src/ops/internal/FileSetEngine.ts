import Constants from '../../shared/Constants';
import { type State } from '../../shared/State';
import { answerBodyOf } from '../../utils/ErrorSerializationUtils';
import {
  asJsonStringContent,
  escapePlaceholders,
  isOneJsonValue,
  NOT_ONE_JSON_VALUE,
  parseExportJson,
  placeholderRefusal,
  serializeExportJson,
  wholeValuePlaceholdersAsNull,
} from '../../utils/ExportFileFormatUtils';
import {
  getErrorCallback,
  notJson,
  replaceEnvSpecificValues,
} from '../../utils/ExportImportUtils';
import {
  assertFileSetPath,
  fileNameOf,
  isOneSafeSegment,
  nameInFolder,
  realmFolderOf,
  sameOnAnyFileSystem,
  shownInMessage,
} from '../../utils/FileSetPathUtils';
import {
  buildFileSet,
  compareOrdinal,
  type FileSetReader,
  type VirtualFile,
  type VirtualFileSet,
} from '../../utils/FileSetUtils';
import { cloneDeep, mergeDeep } from '../../utils/JsonUtils';
import { isRequestSegment } from '../../utils/RequestPathUtils';
import { createVariableNames } from '../../utils/secrets/PullRule';
import { type ReferenceNamer } from '../../utils/secrets/ReplaceSecrets';
import { FrodoError } from '../FrodoError';
import {
  type ConfigTypeDescriptor,
  type LeftOutAttributesCallback,
  type ObjectSelector,
  type PullFinding,
  type PullResult,
  type PushOutcome,
  type ResultCallback,
} from '../OpsTypes';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  noteEsvNamesWrittenInFile,
  resetEsvNamesWrittenInFiles,
} from './EsvPlaceholderPrecondition';
import {
  applySecretRule,
  assertSecretsStayInObject,
  SecretRefusal,
  type SecretsOfObject,
} from './SecretRuleStep';

/**
 * The parts of a pull to a file set and a push from one that do not depend on the configuration type: which realms to
 * visit, the file name of every object, the overrides, reading a file of a file set, writing an object to one, and running a
 * push object by object. A type passes in what differs (what to read from the tenant, what to write to it, how the files of
 * the type are named) and the rules of the family are written once.
 *
 * The engine does not print, reads no file (a file set is read through a {@link FileSetReader} that the caller gives it) and
 * knows nothing about a command line. It reaches the tenant only through what the caller passes in, with one exception: before
 * a push writes an object, it asks the tenant for the ESVs that the object names (`assertEsvPlaceholdersInDataBeforeWrite`),
 * and refuses the object, and only it, when one of them does not exist. An object that names no ESV causes no request.
 */

/**
 * The overrides of the objects of a type: for each realm, the objects that get overrides. An entry names an object by its
 * id and holds the values to merge into the object.
 */
export type RealmOverrides = Record<
  string,
  { id: string; overrides?: Record<string, unknown> }[]
>;

/**
 * Whether the realm that was asked for is the root realm of a Cloud deployment, which has no configuration of these types: it
 * is answered and not visited.
 * @param {string} realm the realm that was asked for, if any
 * @param {State} state the state, which knows the deployment type
 * @returns {boolean} true for `/` on Cloud
 */
export function isCloudRootRealm({
  realm,
  state,
}: {
  realm?: string;
  state: State;
}): boolean {
  return (
    realm === '/' &&
    state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY
  );
}

/**
 * The realms that a pull or a push visits: the realm that was asked for, or every realm of the deployment. The root realm
 * of a Cloud deployment is left out, as it has no realm configuration and a request for it would be refused.
 * @param {string} realm the realm that was asked for; none, or the default key, means every realm
 * @param {() => Promise<string[]>} realmNames gives the names of every realm of the deployment; it is called only when no realm was asked for, because the engine reads no tenant
 * @param {State} state the state, which knows the deployment type
 * @returns {Promise<string[]>} the realms, in the order given
 */
export async function realmsToVisit({
  realm,
  realmNames,
  state,
}: {
  realm?: string;
  realmNames: () => Promise<string[]>;
  state: State;
}): Promise<string[]> {
  const realms =
    realm && realm !== Constants.DEFAULT_REALM_KEY
      ? [realm]
      : await realmNames();
  return state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY
    ? realms.filter((r) => r !== '/')
    : realms;
}

/**
 * Run work with the state set to a realm, and put the realm of the caller back afterwards, whether the work succeeded or
 * threw. Without it a failure in the loop over realms leaves the state on the realm that was being visited, and every
 * later call on the same state goes to the wrong realm (frodo-lib#838).
 * @param {string} realm the realm to work in
 * @param {State} state the state
 * @param {() => Promise<R>} work the work
 * @returns {Promise<R>} what the work gives
 */
export async function inRealm<R>({
  realm,
  state,
  work,
}: {
  realm: string;
  state: State;
  work: () => Promise<R>;
}): Promise<R> {
  const callersRealm = state.getRealm();
  state.setRealm(realm);
  try {
    return await work();
  } finally {
    state.setRealm(callersRealm);
  }
}

/**
 * The file names of objects that are written to one folder. Two ids whose names are the same on a file system that ignores
 * case or Unicode form collide: the first id keeps the name and the later ones are reported. The name functions of
 * `FileSetPathUtils` give a name that fits in a file name to every id that has a name: an id that was not a valid file name
 * with its suffix, or that is not text (a lone surrogate, U+007F), gets a shortened name, the start of its name and a checksum
 * of the complete id, so long ids that start alike have their own names. Two ids can still collide, when the cut and the 8
 * hexadecimal characters of the checksum are both the same (about one pair in four billion that shares a cut), and when an id
 * is written like the shortened name of another (`a` repeated 241 times and `~e8722168` is the name of `a` repeated 300
 * times, and it is also an id of 250 bytes that keeps its name): the first id keeps the name, the other is reported as a
 * collision, and nothing is renamed or written for it, so a name never depends on the other ids. An id for which the name
 * function throws gets no name: it is reported as refused, with the error, and never thrown, so one id that leaves no name
 * does not stop the others. The ids are taken in the order they are given: a caller that wants the same names whatever order
 * the tenant answers in sorts them first (`compareOrdinal`).
 * @param {string[]} ids the ids, in the order they are written
 * @param {(id: string) => string} nameOf gives the file name of an id, without the extension; the name that the agent types use by default
 * @returns {{ names: Map<string, string>; collisions: { id: string; firstId: string }[]; refused: { id: string; error: Error }[] }} the file name of each id that has one, the ids that collide with an earlier one, and the ids that have no name
 */
export function assignFileNames(
  ids: string[],
  nameOf: (id: string) => string = fileNameOf
): {
  names: Map<string, string>;
  collisions: { id: string; firstId: string }[];
  refused: { id: string; error: Error }[];
} {
  const names = new Map<string, string>();
  const collisions: { id: string; firstId: string }[] = [];
  const refused: { id: string; error: Error }[] = [];
  const taken = new Map<string, string>();
  for (const id of ids) {
    let name: string;
    try {
      name = nameOf(id);
    } catch (error) {
      refused.push({
        id,
        error: error instanceof Error ? error : new Error(String(error)),
      });
      continue;
    }
    const key = sameOnAnyFileSystem(name);
    const firstId = taken.get(key);
    if (firstId !== undefined) {
      collisions.push({ id, firstId });
      continue;
    }
    taken.set(key, id);
    names.set(id, name);
  }
  return { names, collisions, refused };
}

/** The key under which a matched overrides entry is remembered. */
const entryKey = (realm: string, id: string): string =>
  `${realm}\u0000${id.toLowerCase()}`;

/**
 * The overrides of one object. An id matches ignoring case, because the servers of these types hold one object for ids that
 * differ only in case.
 * @param {RealmOverrides | undefined} entries the overrides, if there are any
 * @param {string} realm the realm of the object
 * @param {string} id the id of the object
 * @param {Set<string>} matched remembers which entries were used, for {@link unmatchedOverrides}
 * @returns {Record<string, unknown> | undefined} the overrides to merge into the object, if its entry has any
 */
export function overridesOf(
  entries: RealmOverrides | undefined,
  realm: string,
  id: string,
  matched: Set<string>
): Record<string, unknown> | undefined {
  // an own entry only: `constructor`, `toString` and `__proto__` are names of realms like any other, not members that every object has
  const own =
    entries && Object.hasOwn(entries, realm) ? entries[realm] : undefined;
  const entry = own?.find(
    (candidate) => candidate.id.toLowerCase() === id.toLowerCase()
  );
  if (!entry) return undefined;
  matched.add(entryKey(realm, entry.id));
  return entry.overrides;
}

/**
 * The entries of the overrides that matched no object. This is the only accounting that the engine does: what it tells the
 * caller is for the caller to say.
 * @param {RealmOverrides | undefined} entries the overrides, if there are any
 * @param {Set<string>} matched what {@link overridesOf} remembered
 * @param {Set<string>} visited the realms that were looked at; an entry of a realm that was not visited is not reported
 * @returns {{ realm: string; id: string }[]} the entries that were not used
 */
export function unmatchedOverrides(
  entries: RealmOverrides | undefined,
  matched: Set<string>,
  visited: Set<string>
): { realm: string; id: string }[] {
  const unmatched: { realm: string; id: string }[] = [];
  for (const [realm, list] of Object.entries(entries ?? {})) {
    if (!visited.has(realm)) continue;
    for (const entry of list) {
      if (!matched.has(entryKey(realm, entry.id))) {
        unmatched.push({ realm, id: entry.id });
      }
    }
  }
  return unmatched;
}

/**
 * Merge overrides into an object. A scalar, an object or `null` in the overrides replaces what the object has under that
 * key, and the arrays of the two merge by position and are never shortened (the rules of `frodo.utils.json.mergeDeep`).
 * Both arguments are copied first and neither is changed, and what is returned shares nothing with either.
 * @param {Record<string, unknown>} object the object, which is JSON data
 * @param {Record<string, unknown> | undefined} overrides the values to merge in, if there are any
 * @returns {Record<string, unknown>} a new object
 */
export function applyOverrides(
  object: Record<string, unknown>,
  overrides?: Record<string, unknown>
): Record<string, unknown> {
  const copy = cloneDeep(object);
  return overrides === undefined ? copy : mergeDeep(copy, cloneDeep(overrides));
}

/**
 * The realm that the folder of a realm in a file set stands for.
 * @param {string} dir the name of the folder
 * @returns {string} the realm, as the state names it: `/` for `root`
 */
export function realmOfDir(dir: string): string {
  return dir === 'root' ? '/' : dir;
}

/**
 * Refuse a folder that is there only under another spelling. A disk that ignores letter case, or folds other characters,
 * takes the two for one folder, while a reader that takes a name as it is spelled says that the folder is not there: its
 * files would be left out without a word. Asked only for what was not found: the folder is looked for in the listing of the
 * one above it, and so on upwards while that one is not there either. The first folder of a path cannot be looked up,
 * because the root of a file set cannot be listed.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} folder the folder that was not found, or the folder of a file that was not found
 * @returns {Promise<void>} a promise that resolves when the folder is missing, or is there as it is spelled
 * @throws {FrodoError} if a folder of the path is there under another spelling; the message names the two
 */
async function assertSpelledAsRead(
  reader: FileSetReader,
  folder: string
): Promise<void> {
  const names = folder.split('/');
  // from the folder upwards: the first folder above that is there says how the one below it is spelled
  for (let at = names.length - 1; at > 0; at--) {
    const above = names.slice(0, at).join('/');
    let entries: Awaited<ReturnType<FileSetReader['listDirectory']>>;
    try {
      entries = await reader.listDirectory(above);
    } catch {
      // nothing can be told of a folder that cannot be listed
      return;
    }
    if (entries === undefined) continue;
    if (entries.some((entry) => entry.name === names[at])) return;
    const other = entries.find(
      (entry) =>
        entry.isDirectory &&
        sameOnAnyFileSystem(entry.name) === sameOnAnyFileSystem(names[at])
    );
    if (other) {
      throw new FrodoError(
        `The folder '${above}/${shownInMessage(other.name)}' is spelled otherwise than '${above}/${names[at]}', which is what is read: rename it.`
      );
    }
    return;
  }
}

/**
 * The listing of a folder of a file set, as the reader gives it, for every read of a folder by its name: a folder that is not
 * there as it is spelled, but is there under another spelling, is an error and not a missing folder.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} folder the folder
 * @returns {Promise<FileSetEntry[] | undefined>} the entries of the folder, or undefined when there is none
 * @throws {FrodoError} if the folder is there under another spelling; anything else is the error of the reader
 */
export async function listFolderAsSpelled(
  reader: FileSetReader,
  folder: string
): ReturnType<FileSetReader['listDirectory']> {
  const entries = await reader.listDirectory(folder);
  if (entries === undefined) await assertSpelledAsRead(reader, folder);
  return entries;
}

/**
 * Read the content of a file of a file set through the reader, without looking at what it is.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} path the path of the file
 * @returns {Promise<unknown>} what the reader gave: the text of the file, or undefined when the file does not exist
 * @throws {FrodoError} if the reader fails ("Error reading file"); the error of the reader is kept as a copy without the request that failed (`withoutRequest`)
 */
async function readFileSetContent(
  reader: FileSetReader,
  path: string
): Promise<unknown> {
  try {
    const content = await reader.readFile(path);
    if (content === undefined && path.includes('/')) {
      await assertSpelledAsRead(reader, path.slice(0, path.lastIndexOf('/')));
    }
    return content;
  } catch (error) {
    // a reader on a remote store fails with the error of its own request, which holds its headers (a bearer token) and its body
    throw new FrodoError(`Error reading file ${path}`, withoutRequest(error));
  }
}

/**
 * The text of a file, from what the reader gave: a reader gives text or nothing, and anything else breaks its contract, so what
 * it gave is not shown.
 * @param {unknown} content what the reader gave for the file
 * @param {string} path the path of the file
 * @returns {string} the text
 * @throws {FrodoError} if the reader gave something that is not text ("The reader did not return text for")
 */
function textOfContent(content: unknown, path: string): string {
  if (typeof content !== 'string') {
    throw new FrodoError(`The reader did not return text for ${path}.`);
  }
  return content;
}

/**
 * Fill the placeholders of a text from the state. A value whose placeholder stands inside a string of the JSON text is put in as
 * the content of that string, character for character; a value that stands for a whole value (no quotes around it) is put in as
 * it is. The names in `fillValues` have the values that it gives for the fill of this one text, in the place of the values of the
 * state, and they are already in the form that the text needs, so they are put in as they are: the state holds its own values
 * again as soon as the fill is done, whatever happens, and a value of `fillValues` is never kept. This is the one fill of the
 * file-set pushes; `frodo.utils.fillFileSetPlaceholders` is it for a consumer.
 * @param {string} content the text
 * @param {State} state the state, which holds the values of the placeholders
 * @param {Record<string, string>} fillValues Optional. The values for the names that the text of this file needs in a form of their own
 * @param {(value: string, placeholder: string) => string} formatOutsideString Optional. What a value becomes that stands for a whole value. Default: none, and it is put in as it is
 * @returns {string} the text with the placeholders filled
 * @throws {FrodoError} if a placeholder has no value
 */
export function replaceWithValues(
  content: string,
  state: State,
  fillValues?: Record<string, string>,
  formatOutsideString?: (value: string, placeholder: string) => string
): string {
  const names = fillValues === undefined ? [] : Object.keys(fillValues);
  const asGiven = new Set(names.map((name) => `\${${name}}`));
  const formatInString = (value: string, placeholder: string): string =>
    asGiven.has(placeholder) ? value : asJsonStringContent(value);
  const fill = () =>
    replaceEnvSpecificValues({
      content,
      state,
      formatInString,
      formatOutsideString,
    });
  if (fillValues === undefined || names.length === 0) return fill();
  const before = { ...state.getEnvs() };
  try {
    for (const name of names) state.setEnv(name, fillValues[name]);
    return fill();
  } finally {
    state.setEnvs(before, true);
  }
}

/**
 * Fill the placeholders of a script or text file that a push of an IDM config entity reads beside its JSON, where the file is
 * read: the one fill of such a text. It is not JSON, and people write `${...}` of their own in it (a template literal of a
 * script), so only a name that the state holds is a placeholder: every other `${...}` stays, and so does one that an odd number
 * of backslashes stands before, as it is written. A value is put in as it is and is not read again, and the environment of the
 * process is not read.
 * @param {string} content the text of the file
 * @param {State} state the state, which holds the values
 * @returns {string} the text with the placeholders filled
 */
export function fillNamesHeld(content: string, state: State): string {
  const values = state.getEnvs();
  // the longest name first, so that a name that holds a `}` is not cut there
  const names = Object.keys(values).sort((a, b) => b.length - a.length);
  if (names.length === 0) return content;
  const held = new RegExp(
    `\\$\\{(${names
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|')})\\}`,
    'g'
  );
  return content.replace(held, (found: string, name: string, at: number) => {
    let escapes = 0;
    while (content[at - 1 - escapes] === '\\') escapes++;
    return escapes % 2 === 1 ? found : String(values[name]);
  });
}

/**
 * The data of the text of a JSON file as it is written, before its placeholders are filled: a placeholder that stands for a
 * whole value is read as `null`, a placeholder inside a string and an escaped `\\${` stay as they are. A type that compares what
 * a file says with what it says once filled (a reference that a placeholder never makes) reads it so: a whole value that a
 * placeholder made is then never the value that the file wrote.
 * @param {string} text the text of the file
 * @returns {unknown} the data of the text as it is written
 * @throws {SyntaxError} if the text is not JSON that way, which a text that `readFileSetJson` or `mergeList` has read is
 */
export function parseAsWritten(text: string): unknown {
  return parseExportJson(wholeValuePlaceholdersAsNull(text));
}

/**
 * The names of the members of every object of a text that is JSON, decoded: one list for each object, at any depth, with each
 * name as often as the object writes it. A parser keeps the last of a name that is written twice, without a word.
 * @param {string} json the text, which is JSON
 * @returns {string[][]} the names, one list for each object
 */
function memberNamesOf(json: string): string[][] {
  const objects: string[][] = [];
  const open: string[][] = [];
  // every string (with the colon that makes it a name) and every brace, in the order of the text
  for (const [token, colon] of json.matchAll(
    /"[^"\\]*(?:\\.[^"\\]*)*"(\s*:)?|[{}]/g
  )) {
    if (token === '{') {
      const names: string[] = [];
      objects.push(names);
      open.push(names);
    } else if (token === '}') {
      open.pop();
    } else if (colon !== undefined) {
      open[open.length - 1].push(JSON.parse(token.slice(0, -colon.length)));
    }
  }
  return objects;
}

/**
 * Check a file of a file set as it is read, so that no value of the state adds, removes, replaces or names a member of it:
 * - as the file is written, every placeholder that stands for a whole value stands where a value stands, and no member name
 *   holds a placeholder (see {@link placeholderRefusal}; an escaped `\\${` is text and may stand in a name). No value of the
 *   state reaches this check;
 * - once filled, no object writes a member name twice, at any depth: a parser would keep the last one without a word.
 * @param {string} text the text of the file, whose filled form was read
 * @param {string} resolved the filled text, which is JSON
 * @param {string} path the path of the file
 * @throws {FrodoError} if the file breaks one of the rules; the message names the path, never a name or a value
 */
function assertPlaceholdersAddNoMember(
  text: string,
  resolved: string,
  path: string
): void {
  const refusal = placeholderRefusal(text);
  if (refusal !== undefined) {
    throw new FrodoError(`The file ${path} ${refusal}`);
  }
  if (
    memberNamesOf(resolved).some((names) => new Set(names).size < names.length)
  ) {
    throw new FrodoError(
      `The file ${path} writes a member name twice in one object once its placeholders are filled.`
    );
  }
}

/**
 * A value that stands for a whole value, taken only when it is one JSON value and nothing else, so that it can neither add a
 * member nor follow a value.
 * @param {string} path the path of the file, for the message
 * @returns {(value: string, placeholder: string) => string} the check, which gives the value as it is
 */
function oneJsonValueIn(path: string): (value: string) => string {
  return (value) => {
    if (!isOneJsonValue(value)) {
      throw new FrodoError(`The file ${path} ${NOT_ONE_JSON_VALUE}`);
    }
    return value;
  };
}

/**
 * Fill the placeholders of the text of a file and parse it: the one way a push reads a JSON file of a file set. A placeholder
 * without quotes stands for a whole value and is one JSON value ({@link oneJsonValueIn}), and neither the file as it is written
 * nor its filled text may let a placeholder add or name a member ({@link assertPlaceholdersAddNoMember}). A text that is not
 * JSON after the fill is an error that names the file and gives where the text fails, when the parser says so, and never a part
 * of the text: the text holds what the placeholders were filled with.
 * @param {string} content the text of the file
 * @param {string} path the path of the file
 * @param {State} state the state, which holds the values of the placeholders
 * @param {Record<string, string>} fillValues Optional. The values for the names that the text of this file needs in a form of their own (see {@link replaceWithValues})
 * @returns {object} the data of the file, with the placeholders filled
 * @throws {FrodoError} if a placeholder has no value, a value without quotes is not one JSON value, the text is not JSON ("Error parsing JSON from", with the position as its cause when there is one), a placeholder without quotes does not stand where a value stands, a member name holds a placeholder, or a member name is written twice in one object
 */
function parseFileSetText(
  content: string,
  path: string,
  state: State,
  fillValues?: Record<string, string>
): object {
  // the check of the ESVs that the object names is told which placeholders the file wrote before they are filled
  noteEsvNamesWrittenInFile({ text: content, state });
  const resolved = replaceWithValues(
    content,
    state,
    fillValues,
    oneJsonValueIn(path)
  );
  let data: object;
  try {
    data = parseExportJson(resolved);
  } catch (error) {
    throw new FrodoError(`Error parsing JSON from ${path}`, notJson(error));
  }
  assertPlaceholdersAddNoMember(content, resolved, path);
  return data;
}

/**
 * Read a JSON file of a file set and fill its placeholders: the values that the state holds (and, only when the state's
 * switch is on, the variables of the process) and `BASE64:` values, and the escaped `\\${` stays as it was written. A
 * placeholder that stands inside a string of the file is filled with the value as the content of that string, so a quote, a
 * backslash, a newline or JSON text in a value arrive as they are and cannot add a member to the file; a placeholder that
 * stands for a whole value, written without quotes, is replaced by the value, which is one JSON value (a text in quotes, a
 * number, an object) and stands where a value stands. No member name holds a placeholder, and once filled no object writes a
 * member name twice, so that in what this reads a value can never add, remove or replace a member of the file, name one or
 * follow a value. This reads a value once, and no push fills what it read again: a `${NAME}` that the file writes escaped, or
 * that a value holds, is sent as that text. A placeholder that has no value fails with an error that names the placeholder and
 * never shows a value.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} path the path of the file
 * @param {State} state the state, which holds the values of the placeholders
 * @param {(data: unknown) => void} asWritten Optional. Told the data of the file as it is written, before its placeholders are filled (see {@link parseAsWritten}), once the filled file was read
 * @returns {Promise<object | undefined>} the data of the file, or undefined when the file does not exist
 * @throws {FrodoError} if the file cannot be read ("Error reading file"), the reader gives something that is not text ("The reader did not return text for"), or its text cannot be used (see {@link parseFileSetText}: a placeholder has no value, a value without quotes is not one JSON value, the text is not JSON once the placeholders are filled, a member name holds a placeholder or is written twice); no message holds a value
 */
export async function readFileSetJson({
  reader,
  path,
  state,
  asWritten,
}: {
  reader: FileSetReader;
  path: string;
  state: State;
  asWritten?: (data: unknown) => void;
}): Promise<object | undefined> {
  const content = await readFileSetContent(reader, path);
  if (content === undefined) return undefined;
  const text = textOfContent(content, path);
  const data = parseFileSetText(text, path, state);
  asWritten?.(parseAsWritten(text));
  return data;
}

/**
 * The file that an object is written to, as a pull writes it: every `${` in the object is escaped, so that a push does not
 * take it for a placeholder (the values that the state holds for placeholders are never put into a file); the keys are
 * sorted at every depth; the text ends with a newline. `_rev` is left out unless `keepRev` is set, and the modified
 * properties are kept unless `keepModifiedProperties` is false: the defaults are the rules of the agent files, and a type
 * whose files follow other rules passes what differs. Without overrides the object is escaped as it is. With overrides they
 * are merged in after the escaping and written as they are, so that a `${NAME}` in an override stays a placeholder for a push
 * to fill; the two options apply to the merged object. The object and the overrides are not changed. Then the rule of the type
 * for secrets is applied (see `SecretRuleStep.ts`): every file that the engines write for an object goes through this function.
 * @param {string} path the path of the file in the file set
 * @param {object} object the object to write, which is JSON data
 * @param {Record<string, unknown> | undefined} overrides the overrides of the object, if it has any
 * @param {boolean} keepRev true to keep the `_rev` keys. Default: false
 * @param {boolean} keepModifiedProperties false to leave out the modified properties (`lastModifiedBy`, `lastModifiedDate`, `modified`, `modifiedDate`, `lastChangeDate`, `lastChangedBy`, `lastChanged`, `createdBy`, `creationDate`, `createdDate`, `lastUpdated`, `updatedBy`, `updatedByFullName`) at every depth. Default: true, the rule of the agent files; {@link splitSingleton} has the opposite default (false, the rule of the files of the single-object types), so a type that writes a file with this function passes the option it means
 * @param {TypeSecrets} type the type of the object, whose rule for secrets is applied; the other members of {@link SecretsOfObject} say what the rule names variables after. Default name: the path without `.json`
 * @returns {VirtualFile} the file
 * @throws {SecretRefusal} if the rule of the type keeps the object out of a file set
 */
export function fileOfObject(
  parameters: {
    path: string;
    object: object;
    overrides?: Record<string, unknown>;
    keepRev?: boolean;
    keepModifiedProperties?: boolean;
  } & SecretsOfObject
): VirtualFile {
  return fileAndNoticesOfObject({ ...parameters, id: '' }).file;
}

/**
 * A step of a pull that changes the data of one object after its overrides are merged in and before the file is serialized, and
 * says what it did. The data is a copy that the engine owns: the step changes it in place. Whatever it puts into the data is
 * written as it is, so the step is the last word on what a file holds, which is what a rule about a secret needs (a value that an
 * override put in is still seen by it).
 * @param {string} id the id of the object
 * @param {Record<string, unknown>} data the data of the file, with the placeholders escaped and the overrides merged in
 * @param {string} realm Optional. The folder of the realm of the object, for a type that is visited by realm
 * @param {string} group Optional. The group of the object in its realm (for an agent, its agent type), for a type that has groups
 * @returns {string[]} what the step did, one sentence for each thing, which never holds the id: each becomes a finding of the kind `notice`
 */
export type AfterOverrides = (parameters: {
  id: string;
  data: Record<string, unknown>;
  realm?: string;
  group?: string;
}) => string[];

/**
 * A step of a push that gives the values for placeholders of a file before they are filled, for the names whose value is already
 * in the form that the text needs and must not be made into the content of a string again (a key set that a person escaped by
 * hand). Each value is put in as it is. The values are used for the fill of this one text and never kept.
 * @param {string} text the text of the file, as it is written, with its placeholders
 * @param {State} state the state, which holds the values that the placeholders are filled from
 * @returns {Record<string, string>} the value to fill for each name, none for a name that takes the value of the state
 */
export type FillValuesOf = (parameters: {
  text: string;
  state: State;
}) => Record<string, string>;

/**
 * {@link fileOfObject}, with the step after the overrides: the file, and what the step said.
 * @param {string} id the id of the object, which the step is told
 * @param {AfterOverrides} afterOverrides Optional. The step after the overrides are merged in
 * @returns {{ file: VirtualFile; notices: string[] }} the file, and the sentences of the step
 */
function fileAndNoticesOfObject({
  path,
  id,
  object,
  overrides,
  afterOverrides,
  keepRev = false,
  keepModifiedProperties = true,
  type,
  realm,
  name = path.replace(/\.json$/, ''),
  names,
  tell,
}: {
  path: string;
  id: string;
  object: object;
  overrides?: Record<string, unknown>;
  afterOverrides?: AfterOverrides;
  keepRev?: boolean;
  keepModifiedProperties?: boolean;
} & SecretsOfObject): { file: VirtualFile; notices: string[] } {
  const escaped = escapePlaceholders(object) as Record<string, unknown>;
  const data =
    overrides === undefined ? escaped : applyOverrides(escaped, overrides);
  const notices = afterOverrides?.({ id, data }) ?? [];
  // the rule is the last word: it sees what an override and the step of the type put in
  applySecretRule(data, { type, realm, name, names, tell });
  return {
    file: {
      path,
      content: serializeExportJson({
        data,
        metadata: {},
        includeMeta: false,
        keepRev,
        keepModifiedProperties,
      }),
    },
    notices,
  };
}

/**
 * Run work for every object, one after the other, and say what became of each. Every object runs: a throw is the failure of
 * that object, wrapped in a `FrodoError` that keeps the cause, and the others still run. What the caller can rely on:
 * - The result holds one outcome for every object, in the order the objects were given. An outcome has an `error` when the
 *   work threw, and only then.
 * - `resultCallback` is told once for every object how its work ended: `(error)` after a throw, `(undefined, result)` after
 *   a return. It is told more than once for an object whose work reports through the `errorCallback` that it was given: the
 *   error goes to `resultCallback(error)` at that moment and the work goes on, and when it returns, `resultCallback` is told
 *   `(undefined, result)` as for any success, and the outcome of that object has no error. A caller that makes an exit code from
 *   the outcomes alone does not see such a failure of a part: it counts the errors that its callback was told as well.
 * - Without a `resultCallback`, the `errorCallback` throws the error it is given, so the work ends and the failure is the
 *   object's: it is in the outcome.
 * - A throw ends the run only when it comes from a call that the engine makes itself: a `resultCallback` that throws, after a
 *   success or after a failure, is the caller's code and not the object's, so the objects after it do not run and the function
 *   rejects with that error (the outcomes so far are not returned). A throw from the call that the `errorCallback` makes inside
 *   the work is a throw of the work: it is the failure of that object (wrapped, with the callback's error as its cause), the
 *   callback is told of it as of any other failure, and the run goes on.
 *
 * The work is also given the `leftOutCallback` as it was passed in; the engine counts and prints nothing.
 * @param {T[]} objects the objects, each with its id
 * @param {(arguments: { object: T; errorCallback: ResultCallback<unknown>; leftOutCallback?: LeftOutAttributesCallback }) => Promise<R>} work what to do with one object; its result goes to the callback
 * @param {ResultCallback<R>} resultCallback Optional. Told how the work of every object ended, and of every error that the work gave to its `errorCallback`
 * @param {LeftOutAttributesCallback} leftOutCallback Optional. Passed on to the work
 * @returns {Promise<PushOutcome[]>} one outcome for every object, in the order the objects were given
 */
export async function runPerObject<T extends { id: string }, R>({
  objects,
  work,
  resultCallback,
  leftOutCallback,
}: {
  objects: T[];
  work: (parameters: {
    object: T;
    errorCallback: ResultCallback<unknown>;
    leftOutCallback?: LeftOutAttributesCallback;
  }) => Promise<R>;
  resultCallback?: ResultCallback<R>;
  leftOutCallback?: LeftOutAttributesCallback;
}): Promise<PushOutcome[]> {
  const errorCallback = getErrorCallback<R, unknown>(resultCallback);
  const outcomes: PushOutcome[] = [];
  for (const object of objects) {
    let result: R | undefined;
    let failure: FrodoError | undefined;
    try {
      result = await work({ object, errorCallback, leftOutCallback });
    } catch (error) {
      // the id of a file that could not be used is its path, which can hold a control character or a lone surrogate: the message
      // shows it escaped and cut (the id of the outcome stays what it is), and the message of every other id is the id as it is
      failure = new FrodoError(
        `Error processing ${/[\p{Cc}\p{Cs}]/u.test(object.id) ? shownInMessage(object.id) : object.id}`,
        error instanceof Error ? error : new Error(String(error))
      );
    }
    if (failure) {
      outcomes.push({ id: object.id, error: failure });
      resultCallback?.(failure);
    } else {
      outcomes.push({ id: object.id });
      resultCallback?.(undefined, result);
    }
  }
  return outcomes;
}

/**
 * The folders that a type owns when it keeps its one object in a single file: the folder that the file lies in. A file at
 * the root of the set has no folder, so the type owns none: the file is the whole of what the type owns, and a consumer that
 * cleans owned folders has nothing to remove for it.
 * @param {string} path the path of the file in the file set
 * @returns {string[]} the owned folders: the folder of the file, or none for a file at the root
 */
export function ownedFoldersOf(path: string): string[] {
  const end = path.lastIndexOf('/');
  return end === -1 ? [] : [path.slice(0, end)];
}

/**
 * What a type that has exactly one object, kept in one file, passes to the functions below: where the file is, and what the
 * object is called. The object is the type: it has one id, which is a constant of the type and is never read from a file
 * name, and a push refuses a file that names another.
 * @property {string} path the path of the file in the file set
 * @property {string} id the id of the one object of the type
 * @property {string | null} idKey the key of the object that holds its id: `_id` unless said otherwise, and `null` for a type whose object holds no id (the file is then taken as it is)
 */
export type SingletonSpec = {
  path: string;
  id: string;
  idKey?: string | null;
};

/**
 * Split the one object of a type into a file set of one file. The file is written by the rules of the files of a
 * single-object type: `_rev` and the modified properties are left out unless the type keeps them, the keys are in order,
 * every `${` is escaped and the text ends with a newline. The object is not changed. The rule of the type for secrets is applied;
 * what it replaced is not told (a pull that has to tell uses {@link splitSingletonWithFindings}).
 * @param {object} object the object, as the tenant has it
 * @param {string} path the path of the file in the file set; the folder it lies in is owned by the set (none for a file at the root)
 * @param {boolean} keepRev true if the file keeps the `_rev` keys. Default: false
 * @param {boolean} keepModifiedProperties true if the file keeps the modified properties. Default: false, the rule of the files of the single-object types; {@link fileOfObject} has the opposite default (true, the rule of the agent files), because the files of the types that call it first were written that way
 * @param {TypeSecrets} type the type of the object, whose rule for secrets is applied
 * @returns {VirtualFileSet} the file set
 * @throws {Error} if the path is not a path of a file set
 * @throws {SecretRefusal} if the rule of the type keeps the object out of a file set
 */
export function splitSingleton({
  object,
  path,
  keepRev = false,
  keepModifiedProperties = false,
  type,
}: {
  object: object;
  path: string;
  keepRev?: boolean;
  keepModifiedProperties?: boolean;
  type: SecretsOfObject['type'];
}): VirtualFileSet {
  return buildFileSet({
    files: [
      fileOfObject({
        path,
        object,
        keepRev,
        keepModifiedProperties,
        type,
        name: '',
        tell: () => undefined,
      }),
    ],
    ownedFolders: ownedFoldersOf(path),
  });
}

/**
 * {@link splitSingleton} for a pull, which says what the rule of the type for secrets did: a finding of the kind `notice` for
 * each variable, and, when the rule keeps the object out of a file set, no file, no owned folder and one `refused` finding. A type
 * whose rule is not `replace` gives the file set of {@link splitSingleton} and no finding.
 * @param {string} id the id of the object, for the findings
 * @returns {PullResult} the file set and the findings
 */
export function splitSingletonWithFindings({
  id,
  object,
  path,
  keepRev = false,
  keepModifiedProperties = false,
  type,
}: {
  id: string;
  object: object;
  path: string;
  keepRev?: boolean;
  keepModifiedProperties?: boolean;
  type: SecretsOfObject['type'];
}): PullResult {
  const findings: PullFinding[] = [];
  try {
    const file = fileOfObject({
      path,
      object,
      keepRev,
      keepModifiedProperties,
      type,
      name: '',
      tell: (message) => findings.push({ kind: 'notice', id, message }),
    });
    return {
      fileSet: buildFileSet({
        files: [file],
        ownedFolders: ownedFoldersOf(path),
      }),
      findings,
    };
  } catch (error) {
    if (!(error instanceof SecretRefusal)) throw error;
    return {
      fileSet: buildFileSet({ files: [], ownedFolders: [] }),
      findings: [{ kind: 'refused', id, message: error.message }],
    };
  }
}

/**
 * Merge the file of a single-object type back into its object. Only the one file is asked for, and the id of the object
 * is the one that the file holds, compared with the id of the type exactly (no case folding, no trimming, no Unicode
 * normalisation) after the placeholders of the file are filled: a file that names another id is refused, so that a file set
 * cannot point a push at another object (an id such as `../managed/x` would be a request to another path). The message of
 * the refusal names the path and the id of the type and never the id that the file holds, which can be the value of a
 * placeholder. The name of the file is never read. A type that keeps the id of its objects in a file that is a list of
 * them has no constant to compare with, and decides for itself how such an id is checked.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} path the path of the file in the file set
 * @param {string} id the id of the one object of the type
 * @param {string | null} idKey the key of the object that holds its id: `_id` unless said otherwise; `null` for a type whose object holds none. Default: `_id`
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<object>} the object, with the placeholders filled
 * @throws {FrodoError} if the file is not there or cannot be read, a placeholder has no value, the text is not JSON, the file holds no object, holds no id that is a text, or holds the id of another object
 */
export async function mergeSingleton({
  reader,
  path,
  id,
  idKey = '_id',
  state,
}: SingletonSpec & { reader: FileSetReader; state: State }): Promise<object> {
  const object = (await readFileSetJson({ reader, path, state })) as
    Record<string, unknown> | null | undefined;
  if (object === undefined) {
    throw new FrodoError(`The file ${path} does not exist.`);
  }
  const isObject =
    typeof object === 'object' && object !== null && !Array.isArray(object);
  if (idKey === null) {
    if (!isObject) {
      throw new FrodoError(`The file ${path} does not hold a JSON object.`);
    }
    return object;
  }
  const held = isObject ? object[idKey] : undefined;
  if (typeof held !== 'string' || held === '') {
    throw new FrodoError(`The file ${path} holds no ${idKey} that is a text.`);
  }
  if (held !== id) {
    // the id that the file holds is not in the message: it is what the placeholders of the file made of it, so it can be the
    // value of a name of the state or of the environment of the process, which a message must never show
    throw new FrodoError(
      `The file ${path} does not hold the id of this type, ${JSON.stringify(id)}.`
    );
  }
  return object;
}

/**
 * Push the one object of a type: merge its file, then write what the merge gave. The object is the one object of the run
 * of {@link runPerObject}, so whatever fails for it is the error of its outcome and nothing is thrown. The id of the outcome
 * is the id of the type; when the merge fails, so that the file could not be used, it is the path of the file.
 * @param {string} id the id of the one object of the type
 * @param {string} path the path of its file, for the outcome of a file that could not be used
 * @param {() => Promise<M>} merge merges the file into what the write needs; it throws for a file that cannot be used (see {@link mergeSingleton})
 * @param {(merged: M) => Promise<R>} write writes what the merge gave to the tenant; what it gives back is not kept
 * @param {State} state the state, which the check of the ESVs that the merged object names is made with: the object is refused, with no request to write it, when it names an ESV that the tenant does not hold (see {@link assertEsvPlaceholdersInDataBeforeWrite})
 * @returns {Promise<PushOutcome[]>} one outcome
 */
export async function mergeAndWriteSingleton<M, R>({
  id,
  path,
  merge,
  write,
  state,
}: {
  id: string;
  path: string;
  merge: () => Promise<M>;
  write: (merged: M) => Promise<R>;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(state);
  let read: { id: string; merged?: M; error?: Error };
  try {
    read = { id, merged: await merge() };
  } catch (error) {
    read = {
      id: path,
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }
  return runPerObject({
    objects: [read],
    work: async ({ object }) => {
      if (object.error) throw object.error;
      try {
        await assertEsvPlaceholdersInDataBeforeWrite({
          data: object.merged,
          fromFiles: true,
          state,
        });
      } catch (error) {
        // the error of a failed read of the ESVs holds the request that failed, with its headers (the bearer token)
        throw withoutRequest(error);
      }
      return write(object.merged as M);
    },
  });
}

/**
 * A shallow copy of an object without some of its members, for the check of the ESVs that the object names. The object is not changed.
 * @param {Record<string, unknown>} object the object
 * @param {string[]} names the names of the members to leave out; none leaves the object as it is
 * @returns {Record<string, unknown>} the object, or a copy of it without those members
 */
export function withoutMembers(
  object: Record<string, unknown>,
  names: string[] = []
): Record<string, unknown> {
  if (names.length === 0) return object;
  return Object.fromEntries(
    Object.entries(object).filter(([name]) => !names.includes(name))
  );
}

// ── The selection of one object, or of some ────────────────────────────────────────────────────────────────────────

/** The members that a selection can hold (see {@link ObjectSelector}). */
const SELECTOR_MEMBERS = ['id', 'name', 'prefixes'] as const;

/** A member of a selection. */
export type SelectorMember = (typeof SELECTOR_MEMBERS)[number];

/** The words that name the members that a type takes, for a message. */
const wordsOfMembers = (takes: readonly SelectorMember[]): string =>
  takes.length === 1
    ? `the member ${takes[0]}`
    : `one of the members ${takes.slice(0, -1).join(', ')} and ${takes[takes.length - 1]}`;

/** Whether a value is a text that is not empty. */
const isText = (value: unknown): value is string =>
  typeof value === 'string' && value !== '';

/**
 * The value of a member that an object holds as a plain value of its own: not one that its prototype chain holds, not a getter,
 * not a member that does not show among its keys. Nothing is read through a getter or the prototype, so that nothing which the
 * caller controls beyond its data (an accessor, a class, a changed `Object.prototype`) can reach the engine.
 * @param {object} holder the object that should hold the member
 * @param {string} name the name of the member, or its index in a list
 * @returns {{ value: unknown } | undefined | null} the value in an object; undefined when the object holds no such member; null when it holds one that is not a plain value of its own
 */
export function ownPlainMember(
  holder: object,
  name: string
): { value: unknown } | undefined | null {
  const descriptor = Object.getOwnPropertyDescriptor(holder, name);
  if (descriptor === undefined) return undefined;
  if (!Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
    return null;
  }
  return { value: descriptor.value };
}

/** The value of a member that an entry holds but that is not a plain value of its own (a getter, a member that does not show): nothing that is a text, a boolean or a number. */
const NOT_A_VALUE: unique symbol = Symbol('not a plain value');

/**
 * The copy that a split keeps of one entry of an answer: it holds the given members, if the entry holds them as plain values of
 * its own, and nothing else, so that a value of a secret or a variable, and whatever else the answer holds, can never reach a
 * file. Only the entry's own members are read, so a changed `Object.prototype` gives it nothing, and the copy has no prototype,
 * so that nothing is read from one later. A member that is absent, `undefined` or `null` is not in the copy, and one that is
 * there and is not a plain value holds a symbol, which is no text, boolean or number. Whatever the entry does when it is read (a
 * getter or a trap that throws, a revoked `Proxy`) makes it an entry that cannot be read.
 * @param {unknown} entry one entry of the answer of the tenant
 * @param {readonly string[]} members the names of the members to keep
 * @returns {Record<string, unknown> | null} the copy, or null when the entry is not an object that can be read
 */
export function copyOfOwnMembers(
  entry: unknown,
  members: readonly string[]
): Record<string, unknown> | null {
  try {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return null;
    }
    const copy = Object.create(null) as Record<string, unknown>;
    for (const member of members) {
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
export function entriesOfList(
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

/**
 * Whether the answer of a list says that it holds some of the objects only: it carries a paged results cookie, or says that more
 * results remain. A read of a list that follows no cookie (it is one request) does not give the whole list then. An answer that
 * cannot be read is taken for cut.
 * @param {unknown} page what the tenant answered
 * @returns {boolean} true if the answer is cut
 */
export function isCutAnswer(page: unknown): boolean {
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

/**
 * Copy a list of prefixes: every index below its length has to be a plain value of its own that is a text that is not empty, so a
 * hole, a getter or an entry that is no text refuses the list. The list is read once, and the copy is what is used afterwards.
 * @param {unknown[]} list the list that the caller gave
 * @returns {string[] | undefined} the copy, or undefined if the list is empty or any of its entries is not a text that is not empty
 */
function copyOfPrefixes(list: unknown[]): string[] | undefined {
  // the length of a list is a value of its own that does not show among its keys
  const length = Object.getOwnPropertyDescriptor(list, 'length');
  const count =
    length !== undefined && Object.hasOwn(length, 'value') ? length.value : 0;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) {
    return undefined;
  }
  const copy: string[] = [];
  for (let index = 0; index < count; index++) {
    const entry = ownPlainMember(list, String(index));
    if (entry === undefined || entry === null || !isText(entry.value)) {
      return undefined;
    }
    copy.push(entry.value);
  }
  return copy;
}

/**
 * Check a selection that a caller gave, and make the copy of it that the engine works with, so that nothing the caller changes
 * afterwards reaches a later step. A selection is an object that holds exactly one of the members `id`, `name` and `prefixes`
 * as a plain value of its own: `id` and `name` are texts that are not empty, `prefixes` is a list of at least one text that is not
 * empty. A member that is `undefined` is a member that is left out, so that a caller can pass what it was given as it is. Only
 * the members that the selection holds itself count: one that only its prototype holds is not read, so it is ignored when the
 * selection holds one member itself, and a selection that holds none itself is refused as one that holds none. A getter, a member
 * that is not enumerable, a list with a hole or a getter, and a member that no selection has are refused, and nothing is read
 * through them. A member that the type does not take (the services take `id` only) is refused as one that no selection has is.
 * Every step is guarded: whatever the caller's object does when it is asked (a getter or a trap that throws, a revoked `Proxy`) is
 * a refusal too. The reason is a fixed sentence that holds nothing of what the caller gave.
 * @param {unknown} select what the caller gave
 * @param {readonly SelectorMember[]} takes the members that the type takes. Default: all three
 * @returns {{ selector: ObjectSelector } | { refusal: string }} the copy, or why the selection is refused
 */
export function checkSelector(
  select: unknown,
  takes: readonly SelectorMember[] = SELECTOR_MEMBERS
): { selector: ObjectSelector } | { refusal: string } {
  try {
    if (
      typeof select !== 'object' ||
      select === null ||
      Array.isArray(select)
    ) {
      return { refusal: 'the selection is not an object' };
    }
    for (const key of Object.keys(select)) {
      if (!(SELECTOR_MEMBERS as readonly string[]).includes(key)) {
        return {
          refusal: `the selection has a member that no selection has: it can hold ${wordsOfMembers(takes)}`,
        };
      }
    }
    const given = new Map<SelectorMember, unknown>();
    for (const member of SELECTOR_MEMBERS) {
      const held = ownPlainMember(select, member);
      if (held === null) {
        return {
          refusal: 'the selection has a member that is not a plain value',
        };
      }
      // a member that is `undefined` is left out
      if (held !== undefined && held.value !== undefined) {
        given.set(member, held.value);
      }
    }
    if ([...given.keys()].some((member) => !takes.includes(member))) {
      return {
        refusal: `the selection has a member that this type does not take: it can hold ${wordsOfMembers(takes)}`,
      };
    }
    if (given.size !== 1) {
      return {
        refusal: `the selection has to hold exactly one member: it can hold ${wordsOfMembers(takes)}`,
      };
    }
    const id = given.get('id');
    if (given.has('id')) {
      return isText(id)
        ? { selector: { id } }
        : {
            refusal: 'the id of the selection is not a text that is not empty',
          };
    }
    const name = given.get('name');
    if (given.has('name')) {
      return isText(name)
        ? { selector: { name } }
        : {
            refusal:
              'the name of the selection is not a text that is not empty',
          };
    }
    const prefixes = given.get('prefixes');
    const copy = Array.isArray(prefixes) ? copyOfPrefixes(prefixes) : undefined;
    return copy !== undefined
      ? { selector: { prefixes: copy } }
      : {
          refusal:
            'the prefixes of the selection are not a list of at least one text, each a text that is not empty',
        };
  } catch {
    // a getter or a trap of the caller's object threw, or a revoked `Proxy` was given: what it said is not repeated
    return { refusal: 'the selection could not be read' };
  }
}

/**
 * Check a selection for a push, which throws where a pull gives a finding.
 * @param {unknown} select what the caller gave
 * @param {readonly SelectorMember[]} takes Optional. The members that the type takes. Default: all three
 * @returns {ObjectSelector} the copy that the engine works with
 * @throws {FrodoError} if the selection is refused (see {@link checkSelector}); the message holds nothing of what the caller gave
 */
export function selectorOrThrow(
  select: unknown,
  takes?: readonly SelectorMember[]
): ObjectSelector {
  const checked = checkSelector(select, takes);
  if (isRefusal(checked)) {
    throw new FrodoError(
      `${checked.refusal[0].toUpperCase()}${checked.refusal.slice(1)}.`
    );
  }
  return checked.selector;
}

/**
 * The selection that a caller put among the options of a pull or a push. It counts only as a member of the options themselves:
 * one that only the prototype chain of the options holds (a changed `Object.prototype`) is none.
 * @param {object} options the options that the caller gave
 * @returns {unknown} the selection, or undefined when the options hold none of their own
 */
export function selectionOf(options: object): unknown {
  return Object.hasOwn(options, 'select')
    ? (options as { select?: unknown }).select
    : undefined;
}

/**
 * The selection of a push as the engine takes it: the checked copy of the one that the options hold themselves (see
 * {@link selectionOf}).
 * @param {object} options the options that the caller gave
 * @returns {ObjectSelector | undefined} the copy, or undefined when the options hold no selection
 * @throws {FrodoError} if the selection is refused (see {@link checkSelector}); the message holds nothing of what the caller gave
 */
export function selectionOfPush(options: object): ObjectSelector | undefined {
  const select = selectionOf(options);
  return select === undefined ? undefined : selectorOrThrow(select);
}

/**
 * A member of a checked selection, which is `undefined` for a member that the selection does not hold itself: the prototype chain
 * of the selection is never asked.
 * @param {ObjectSelector} selector the selection, as {@link checkSelector} made it
 * @param {SelectorMember} member the member
 * @returns {string | string[] | undefined} the member, or undefined
 */
function ownSelectorMember(
  selector: ObjectSelector,
  member: SelectorMember
): string | string[] | undefined {
  return Object.hasOwn(selector, member) ? selector[member] : undefined;
}

/**
 * A member that an object holds itself. One that only the prototype chain holds (a changed `Object.prototype`) is none. The
 * engine reads what it set on its own results (the flags of a read, the refusal of a check) and what it takes from an answer to
 * a selection only through this, so that a name that was put on `Object.prototype` cannot make a flag true that nothing set.
 * @param {object} holder the object that should hold the member
 * @param {string} key the name of the member
 * @returns {unknown} the value of its own member, or undefined
 */
export function ownMemberOf(holder: object, key: string): unknown {
  return Object.hasOwn(holder, key)
    ? (holder as Record<string, unknown>)[key]
    : undefined;
}

/**
 * A realm that the tenant listed, as the library addresses it and as a file set holds it: its name for the root realm (`/`) and
 * for a realm directly below it, and `parent/child` for a sub-realm, whose name alone would address a realm of the root realm.
 * Only members that the entry holds itself count.
 * @param {object} listed the entry of the list of realms
 * @returns {unknown} the realm; what the entry holds for a name when that is no text
 */
export function listedRealm(listed: object): unknown {
  const name = ownMemberOf(listed, 'name');
  const parent = ownMemberOf(listed, 'parentPath');
  if (typeof name !== 'string' || typeof parent !== 'string') return name;
  return [...parent.split('/').filter((part) => part !== ''), name].join('/');
}

/**
 * The name that an object holds itself. A `name` that only the prototype chain holds is none, so that it cannot make an object
 * that has no name one that a selection names.
 * @param {object} holder the object of the answer of a tenant, or of a file
 * @returns {unknown} the value of its own member `name`, or undefined
 */
export function ownNameOf(holder: object): unknown {
  return ownMemberOf(holder, 'name');
}

/**
 * Whether the result of {@link checkSelector} is a refusal: the member `refusal` is its own, never one of the prototype chain.
 * @param {{ selector: ObjectSelector } | { refusal: string }} checked the result of the check
 * @returns {boolean} true if it is a refusal
 */
function isRefusal(
  checked: { selector: ObjectSelector } | { refusal: string }
): checked is { refusal: string } {
  return Object.hasOwn(checked, 'refusal');
}

/**
 * Whether an object is one that a selection names. The comparison is exact: no case is folded, no form of Unicode is changed, and
 * a value that is not a text never matches.
 * @param {ObjectSelector} selector the selection, as {@link checkSelector} made it
 * @param {{ id?: unknown; name?: unknown }} candidate the id and the name of the object, as it holds them
 * @returns {boolean} true if the id is the id of the selection, the name is its name, or the name starts with one of its prefixes
 */
export function isSelected(
  selector: ObjectSelector,
  candidate: { id?: unknown; name?: unknown }
): boolean {
  const id = ownSelectorMember(selector, 'id');
  if (id !== undefined) return candidate.id === id;
  const name = candidate.name;
  if (typeof name !== 'string') return false;
  const wanted = ownSelectorMember(selector, 'name');
  if (wanted !== undefined) return name === wanted;
  const prefixes = ownSelectorMember(selector, 'prefixes');
  return (
    Array.isArray(prefixes) &&
    prefixes.some((prefix) => name.startsWith(prefix))
  );
}

/**
 * What a type says about the selection of its objects where the default of the engine does not serve. By default a name is the
 * member `name` of an object, and a push checks the id of a file before it matches its object. A type with these rules has one
 * list for the tenant, or one list in every realm; its push matches the object that a file holds, with its placeholders filled,
 * before anything else of it is checked, so that the file of another object is not used at all, whatever is wrong with it.
 * @property {string} noun what one object of the type is called in a message (`endpoint`)
 * @property {(object: Record<string, unknown>) => unknown} nameOf what a selection by name or by prefix matches. It reads the
 *   members that the object holds itself only
 * @property {string} idProperty Optional. The member of an object that a pull matches a selection by id with, for a type whose
 *   objects are known by another member than `_id` (a mapping is known by its `name`). Default: `_id`
 * @property {boolean} leavesOutScalars Optional. For a type with a list of objects: a file whose JSON is a number, a text, a
 *   boolean or `null` is left out like the file of another object. Default: it is a file that cannot be used
 * @property {boolean} leavesUnreadable Optional. A file, or a folder, that cannot be read as an object is left alone
 *   (`skipped`) by a push when the selected object was found in another one. For a type with a list of objects it also means
 *   that a file that cannot be filled is not matched as it is written, and that a JSON that is not an object (a list, a number,
 *   `null`) is a file that cannot be read and not the file of another object. Default: it fails
 * @property {boolean} leavesMissing Optional. For a type with a folder for each object whose folders must hold their JSON: a
 *   push with a selection leaves a folder without it alone (`skipped`). Default: it fails
 * @property {boolean} refusesEveryDuplicate Optional. Every selected file, or folder, that holds an id that another selected one
 *   holds fails. Default: the later one fails
 */
export type SelectionRules = {
  noun: string;
  nameOf: (object: Record<string, unknown>) => unknown;
  idProperty?: string;
  leavesOutScalars?: boolean;
  leavesUnreadable?: boolean;
  leavesMissing?: boolean;
  refusesEveryDuplicate?: boolean;
};

/**
 * The rules of the selection that the spec of a type holds itself; one that only the prototype chain holds is none.
 * @param {object} spec the spec of a type
 * @returns {SelectionRules | undefined} the rules, or undefined for a type that has none
 */
export function selectionRulesOf(spec: object): SelectionRules | undefined {
  return ownMemberOf(spec, 'selection') as SelectionRules | undefined;
}

/**
 * The name that a selection by name or by prefix matches an object by.
 * @param {object} object the object of the answer of a tenant, or of a file
 * @param {SelectionRules} rules Optional. The rules of the type. Default: the name is the member `name` of the object
 * @returns {unknown} the name, or undefined
 */
export function selectionNameOf(
  object: object,
  rules?: SelectionRules
): unknown {
  return rules === undefined
    ? ownNameOf(object)
    : rules.nameOf(object as Record<string, unknown>);
}

/**
 * The name of the objects of a type whose id is a prefix and a name (`endpoint/<name>`): the part of the own `_id` of the object
 * after the prefix. It is a function declaration, so that a module can call it while the modules that import each other load.
 * @param {string} prefix the prefix of the ids of the type
 * @returns {(object: Record<string, unknown>) => string | undefined} gives the name, or undefined for an object whose `_id` is not a text that starts with the prefix
 */
export function nameAfterPrefix(
  prefix: string
): (object: Record<string, unknown>) => string | undefined {
  return (object) => {
    const id = ownMemberOf(object, '_id');
    return typeof id === 'string' && id.startsWith(prefix)
      ? id.slice(prefix.length)
      : undefined;
  };
}

/**
 * Whether an entry of the answer of a tenant is an object that a selection names.
 * @param {ObjectSelector} selector the selection
 * @param {unknown} entry one entry of the answer
 * @param {SelectionRules} rules Optional. The rules of the type, which say what the name of an object is
 * @returns {boolean} true if the entry is an object whose own id (`_id` unless the rules name another member) or name the selection names: one that only `Object.prototype` holds is none
 */
export function isSelectedEntry(
  selector: ObjectSelector,
  entry: unknown,
  rules?: SelectionRules
): boolean {
  const idProperty = (rules && ownMemberOf(rules, 'idProperty')) ?? '_id';
  return (
    isJsonObject(entry) &&
    isSelected(selector, {
      id: ownMemberOf(entry, idProperty as string),
      name: selectionNameOf(entry, rules),
    })
  );
}

/**
 * What a pull of a type with one list for the tenant gives for a selection: the file set of the selected objects owns no folder,
 * so that a caller that cleans owned folders removes nothing, and a list that holds no object that an id or a name selects says
 * so with a finding.
 * @param {PullResult} result what the split gave for the selection
 * @param {ObjectSelector} selector the selection, as {@link checkSelector} made it
 * @param {SelectionRules} rules the rules of the type
 * @param {unknown[]} entries what the tenant answered, one entry for each object
 * @returns {PullResult} the result with no owned folder, and the finding of a selected object that the list does not hold
 */
export function narrowedToSelection(
  result: PullResult,
  selector: ObjectSelector,
  rules: SelectionRules,
  entries: unknown[]
): PullResult {
  const findings = [...result.findings];
  const id = ownSelectorMember(selector, 'id') as string | undefined;
  const name = ownSelectorMember(selector, 'name') as string | undefined;
  if (
    (id !== undefined || name !== undefined) &&
    !entries.some((entry) => isSelectedEntry(selector, entry, rules))
  ) {
    findings.push({
      kind: 'unreadable',
      ...(id !== undefined ? { id } : { name }),
      message: `the list holds no ${rules.noun} with this ${id !== undefined ? 'id' : 'name'}`,
    });
  }
  return {
    fileSet: { ...result.fileSet, ownedFolders: [] },
    findings,
  };
}

/**
 * The finding for a selection that matched no object of a realm that was read. A selection by prefix has none: a prefix that
 * names nothing is an empty answer, not a failure.
 * @param {ObjectSelector} selector the selection
 * @param {string} realmFolder the folder of the realm
 * @returns {PullFinding | undefined} the finding, or undefined for a selection by prefix
 */
function notFoundFinding(
  selector: ObjectSelector,
  realmFolder: string
): PullFinding | undefined {
  const id = ownSelectorMember(selector, 'id');
  if (id !== undefined) {
    return {
      kind: 'unreadable',
      id: `${realmFolder}/${id as string}`,
      message: 'the realm has no object with this id',
    };
  }
  const name = ownSelectorMember(selector, 'name');
  if (name !== undefined) {
    return {
      kind: 'unreadable',
      name: name as string,
      message: `the realm has no object with this name (in the realm ${realmFolder})`,
    };
  }
  return undefined;
}

/**
 * The finding for a realm that was read and holds no entry that the selection names. A selection by prefix has none.
 * @param {ObjectSelector} selector the selection
 * @param {string} realmFolder the folder of the realm
 * @param {unknown[]} entries what the tenant answered for the realm, one entry for each object (see {@link isSelectedEntry})
 * @param {SelectionRules} rules Optional. The rules of the type, which say what the name of an object is
 * @returns {PullFinding | undefined} the finding, or undefined when an entry is selected or the selection is by prefix
 */
export function notFoundInRealm(
  selector: ObjectSelector,
  realmFolder: string,
  entries: unknown[],
  rules?: SelectionRules
): PullFinding | undefined {
  return entries.some((entry) => isSelectedEntry(selector, entry, rules))
    ? undefined
    : notFoundFinding(selector, realmFolder);
}

/**
 * Check the selection that a caller put among the options of a pull, before anything else is looked at. It counts only as a member
 * of the options themselves (see {@link selectionOf}). A selection that is refused is the whole answer of the pull: one
 * `refused` finding that holds neither an id nor a name, an empty file set, and no request. Both members of the result are its
 * own, whatever they hold, so that nothing on `Object.prototype` is read for either.
 * @param {object} options the options that the caller gave
 * @param {readonly SelectorMember[]} takes Optional. The members that the type takes. Default: all three
 * @returns {{ selector: ObjectSelector | undefined; refused: PullResult | undefined }} the copy that the engine works with (none when the pull has no selection), or the answer of the pull for a selection that is refused
 */
export function selectionOfPull(
  options: object,
  takes?: readonly SelectorMember[]
): { selector: ObjectSelector | undefined; refused: PullResult | undefined } {
  const select = selectionOf(options);
  if (select === undefined) return { selector: undefined, refused: undefined };
  const checked = checkSelector(select, takes);
  if (isRefusal(checked)) {
    return {
      selector: undefined,
      refused: {
        fileSet: buildFileSet({ files: [], ownedFolders: [] }),
        findings: [{ kind: 'refused', message: checked.refusal }],
      },
    };
  }
  return { selector: checked.selector, refused: undefined };
}

/** Why a file that cannot be used is left alone by a push that was given a selection: the object that it names was found elsewhere. */
const LEFT_ALONE =
  'the file cannot be used, and the object that was selected is in another file of its realm, so this one is left alone';

/**
 * What a push that was given a selection knows of one file, or one folder, that it read: whether it holds an object (under the
 * member that its type keeps it in), why it failed, whether it failed after its object was matched, and why it is left alone.
 * @property {Error} error Optional. Why the file cannot be used
 * @property {boolean} selected Optional. True when the file failed after the object that it holds was matched
 * @property {string} skipped Optional. Why the file that cannot be used is left alone
 */
export type SelectionRead = {
  error?: Error;
  selected?: boolean;
  skipped?: string;
};

/** The members of a read that hold the object that it read, for the types that read files (`object`), the one that reads a service (`service`) and the one that reads the folder of a journey (`journey`). */
export type HolderKey = 'object' | 'service' | 'journey';

/** Whether a file failed and holds no selected object (whose it is, nobody can tell): what the engine set on the read is read as members of the read itself. */
export function isUnattributedFailure(read: SelectionRead): boolean {
  return (
    ownMemberOf(read, 'error') !== undefined &&
    ownMemberOf(read, 'selected') !== true
  );
}

/**
 * Whether a read answers for the selected object: it holds an object, or it is the file of the selected object that failed.
 * @param {SelectionRead} read the read
 * @param {HolderKey} holder Optional. The member of the read that holds the object. Default: `object`
 * @returns {boolean} true if the read answers for the selected object
 */
export function isFoundRead(
  read: SelectionRead,
  holder: HolderKey = 'object'
): boolean {
  return (
    ownMemberOf(read, holder) !== undefined ||
    ownMemberOf(read, 'selected') === true
  );
}

/** The reason why the engine left a read alone, when it did: set only as a member of the read itself. */
export function skippedOf(read: SelectionRead): string | undefined {
  return ownMemberOf(read, 'skipped') as string | undefined;
}

/**
 * Say what a push of a type with one list for the tenant makes of what it read for a selection. A file that cannot be used stays
 * a failure, unless the rules of the type leave a file or a folder that cannot be read (`unreadable`) alone when a selected
 * object was found elsewhere; the reason it is left with says whether a selected object can be used at all. When nothing holds
 * the object that an id or a name selects, there is one outcome more that says so, also when other files failed, as the caller
 * cannot tell it from their outcomes.
 * @param {R[]} reads the reads, one for each file or folder that has an outcome
 * @param {ObjectSelector} selector the selection, as {@link checkSelector} made it
 * @param {SelectionRules} rules the rules of the type
 * @param {string} folder the folder of the type in the file set
 * @param {'file' | 'folder'} holder what holds one object of the type
 * @returns {{ reads: R[]; missing: PushOutcome | undefined }} the reads, those that are left alone with `skipped`, and the outcome for a selected object that nothing holds
 */
export function settleListSelection<
  R extends SelectionRead & { unreadable?: boolean },
>(
  reads: R[],
  selector: ObjectSelector,
  rules: SelectionRules,
  folder: string,
  holder: 'file' | 'folder'
): { reads: R[]; missing: PushOutcome | undefined } {
  const found = reads.some((read) => isFoundRead(read));
  const leaves = found && ownMemberOf(rules, 'leavesUnreadable') === true;
  const wanted = (ownSelectorMember(selector, 'id') ??
    ownSelectorMember(selector, 'name')) as string | undefined;
  // a selected object that failed is found too, but nothing of it is written: the reason has to say which of the two it is
  const usable = reads.some(
    (read) => ownMemberOf(read, 'object') !== undefined
  );
  const selected = usable
    ? `the ${rules.noun} that was selected is in another ${holder}`
    : `the ${holder} of the ${rules.noun} that was selected cannot be used either`;
  return {
    reads: leaves
      ? reads.map((read) =>
          ownMemberOf(read, 'unreadable') === true
            ? {
                ...read,
                skipped: `the ${holder} cannot be used, and ${selected}, so this one is left alone`,
              }
            : read
        )
      : reads,
    missing:
      found || wanted === undefined
        ? undefined
        : {
            id: wanted,
            error: new FrodoError(
              `No ${holder} of the folder ${folder} holds the ${rules.noun} that was selected.`
            ),
          },
  };
}

/** Why a push that was given a selection fails for a realm in which no file holds the object that it names. */
const NO_FILE_HOLDS_THE_SELECTION =
  'No file of the realm holds the object that was selected.';

/**
 * Say what a push that was given a selection makes of what it read in one realm: the files of the selected objects are used, and
 * a file that cannot be used is left as it is, with its error, unless a selected object was found in another file of the realm
 * (a file of it that failed is not that one: its error is about the object); the file is then marked as left alone (`skipped`), so
 * that its outcome is not a failure. When no file holds the object that an id or a name selects, and none failed, the realm has an
 * error, which says so; a selection by prefix has none. Nothing is read.
 * @param {{ reads: R[] }[]} lists the reads of each list of the realm; those of a file that is left alone are replaced in place by a copy that has `skipped`
 * @param {ObjectSelector} selector the selection, as {@link checkSelector} made it
 * @param {HolderKey} holder Optional. The member of a read that holds the object. Default: `object`
 * @returns {FrodoError | undefined} why the realm has no outcome of its files, or undefined when it has
 */
export function settleSelectionOfRealm<R extends SelectionRead>(
  lists: { reads: R[] }[],
  selector: ObjectSelector,
  holder: HolderKey = 'object'
): FrodoError | undefined {
  const all = lists.flatMap((list) => list.reads);
  // a file of the selected object that failed is the answer for that object, so the object was found
  const found = all.some((read) => isFoundRead(read, holder));
  // a file that cannot be used and holds no selected object: whose it is, nobody can tell
  const unattributed = all.filter(isUnattributedFailure);
  if (found) {
    for (const list of lists) {
      list.reads = list.reads.map((read) =>
        isUnattributedFailure(read) ? { ...read, skipped: LEFT_ALONE } : read
      );
    }
    return undefined;
  }
  return unattributed.length === 0 &&
    ownSelectorMember(selector, 'prefixes') === undefined
    ? new FrodoError(NO_FILE_HOLDS_THE_SELECTION)
    : undefined;
}

// ── A type with a list of objects ───────────────────────────────────────────────────────────────────────────────────

/**
 * What a type with a list of objects (a file for each object, in one folder) passes to the functions below: where its files
 * are, what its ids look like, and what it is. The functions take the spec as it is, so a type holds one constant and hands it
 * to the split, the merge and the push.
 * @property {string} folder the folder of the type in the file set; the set owns it
 * @property {string | null} idPrefix what the id of an object of the type looks like, which is checked on a pull and on a push, because a push reads the id from the content of a file and puts it into the path of a request, and nothing else says which object the file is for. A prefix, such as `a/`, means the id is that prefix and one name, as `isRequestSegment` says what a name is (the type decides which entries of a tenant are its objects by the prefix). The empty text means the id is one name and has no prefix. `null` means the id never reaches a request, so any text that is not empty will do, if it holds no control character and no lone surrogate. A push takes the id as the file holds it once its placeholders are filled (a placeholder can make it), and it is that id that is checked. In every case an id that holds `${` is refused, and an id that is accepted is still text from a file or a tenant: in the mode `null` it can hold characters that change what a terminal shows (a bidirectional control, a zero-width character), and it is the `id` of the outcome of a push and is in the text of the error that the run of a push gives for the object, so a caller shows it in the form that is safe for its output
 * @property {Pick<ConfigTypeDescriptor, 'key' | 'volume' | 'secrets'>} type the type itself: its descriptor, so that the flag that makes the engine refuse an unbounded type, and the rule for secrets, have one source
 * @property {(name: string) => string} nameOf gives the file name of an object, without the extension, from its id without the prefix. Default: `nameInFolder`, which keeps the name as it is when it is one name of a file (`Login:SSO` keeps its colon), and writes every other name with the characters of a path as `%XX`: a name that holds `C:` anywhere is written so, and its colon is `%3A` (`ABC:x` is `ABC%3Ax`), because the library removes `C:` from a path
 * @property {boolean} anyCaseJsonEnding Optional. For a push of a type whose files are read whatever the letter case of the ending `.json`: two names of one folder that differ in the letter case of the ending only are both errors, so that neither is picked without a word. Default: false: only names that end in `.json`
 * @property {ListCompanions} companions Optional. For a type whose objects hold a text that a person edits (a script, a page), which is taken out of the object into a file of its own, next to the folder of the objects. Default: none, and an object is its one file
 * @property {SelectionRules} selection Optional. How a selection names the objects of the type, and which files a push that was given one leaves out (see {@link SelectionRules}). Default: none, and a name is the member `name`
 */
export type ListSpec = {
  folder: string;
  idPrefix: string | null;
  type: Pick<ConfigTypeDescriptor, 'key' | 'volume' | 'secrets'>;
  nameOf?: (name: string) => string;
  companions?: ListCompanions;
  anyCaseJsonEnding?: boolean;
  selection?: SelectionRules;
};

/**
 * What a type decided for one object of a list that has companion files: the object as its file holds it, with a reference in
 * the place of each text, and the files that the texts go to.
 * @property {Record<string, unknown>} object a copy of the object whose texts are taken out, with a reference in their place; the object that the tenant gave is not changed
 * @property {{ path: string; text: string }[]} files the files of the texts: the path in the file set, and the text, which is written as it is (a text that is to end with a newline ends with one here)
 */
export type ListCompanionPlan = {
  object: Record<string, unknown>;
  files: { path: string; text: string }[];
};

/**
 * What a type tells the engine about the text that it keeps in files next to the files of its objects (a script, a page, a style
 * sheet). The JSON of an object refers to each file with `{ "file": "<path>" }` in the place where the text was, and the text is
 * written, and read, as it is: a pull does not escape a `${` in it, a push does not fill a placeholder in it. A pull is all or
 * nothing for an object: a file that cannot be made refuses the whole object, so that no half of an object is written. What the
 * references are, and that a push reads a reference only when it is the one that a pull wrote (a reference is never made by a
 * placeholder), is the type's to say: it reads them with `readReferencedTexts` of the engine for a folder for each object, which `ObjectFolderEngine.ts` has.
 * @property {string[]} ownedFolders the folders that the set owns besides the folder of the objects, because the files of the texts are below them: a consumer that cleans an owned folder removes the files that the tenant no longer has
 * @property {(entry: Record<string, unknown>, id: string) => ListCompanionPlan | { notOfType: string } | { refused: string }} planOf decides on one entry of the answer whose id is an id of the type: its plan, the reason that the entry is not an object of the type (a notice, and no name is made for it), or the reason that it cannot be written (a `refused` finding); a sentence that holds no value of the entry
 * @property {(parameters: { object: Record<string, unknown>; text: string; path: string; reader: FileSetReader; state: State }) => Promise<void>} readTexts for a push: reads the files that the JSON of an object refers to and puts each text into the object where its reference was. It is given the object with its placeholders filled, the text of its JSON as the reader gave it (before the placeholders were filled), the path of its JSON, the reader and the state. It throws for an object that it cannot use (the file that holds the object is then a file that cannot be used); a message holds neither a reference nor a value
 * @property {string[]} esvCheckedByWrite Optional. The members of the object (by name, at the top) whose text the write of the type checks for the ESVs that it names as script text, so that the engine does not check it twice. The other members are checked by the engine before the write, unless `esvCheckedByWriteOnly` says that the engine checks none. Default: none, the whole object is checked by the engine
 * @property {boolean} esvCheckedByWriteOnly Optional. When true, the engine checks no member of the object for the ESVs that it names: the write of the type is the only check, so a member such as a description that names an ESV the tenant does not hold is written as it stands in the file. Default: false, the members that `esvCheckedByWrite` does not name are checked by the engine
 */
export type ListCompanions = {
  ownedFolders: string[];
  planOf: (
    entry: Record<string, unknown>,
    id: string
  ) => ListCompanionPlan | { notOfType: string } | { refused: string };
  readTexts: (parameters: {
    object: Record<string, unknown>;
    text: string;
    path: string;
    reader: FileSetReader;
    state: State;
  }) => Promise<void>;
  esvCheckedByWrite?: string[];
  esvCheckedByWriteOnly?: boolean;
};

/**
 * What the engine checks for the ESVs that it names before it writes an object that a list read: the object without the members
 * that the write of its type checks itself (`esvCheckedByWrite`), or nothing when the type says that its write is the only check
 * (`esvCheckedByWriteOnly`).
 * @param {Record<string, unknown>} object the object as it will be written
 * @param {ListCompanions} companions Optional. What the type tells the engine about its texts
 * @returns {Record<string, unknown>} the data that the check of the ESVs is given
 */
function dataToCheckForEsvs(
  object: Record<string, unknown>,
  companions?: ListCompanions
): Record<string, unknown> {
  if (companions?.esvCheckedByWriteOnly) return {};
  return withoutMembers(object, companions?.esvCheckedByWrite);
}

/**
 * One file of the folder of a type with a list of objects, read for a push: the object, or why the file cannot be used.
 * @property {string} id the id of the object, as the file holds it; when the file cannot be used, the path of the file
 * @property {string} path the path of the file
 * @property {Record<string, unknown>} object the object with its placeholders filled; not there when the file cannot be used
 * @property {Error} error why the file cannot be used; never holds the id that the file holds, which can be the value of a placeholder
 * @property {boolean} selected Optional. Only for a read that was given a selection and failed: true when the file holds an object that the selection names and failed after that (its text could not be read, or its id is the id of an earlier selected file), so that the error is about the selected object. Never set otherwise
 * @property {string} skipped Optional. Only for a read that was given a selection: why a file that could not be used is left alone, because the object that was selected was found in another file (of the realm, for a type by realm); the push gives the outcome `skipped` and not its error. Never set otherwise
 * @property {boolean} unreadable Optional. Only for a read that was given a selection, of a type whose rules leave such a file alone (`leavesUnreadable`): true when the file could not be read as an object. Never set otherwise
 */
export type ListRead = {
  id: string;
  path: string;
  object?: Record<string, unknown>;
  error?: Error;
  selected?: boolean;
  skipped?: string;
  unreadable?: boolean;
};

/**
 * Throw for a type that is unbounded, so that the functions for a list of objects never read, list or write anything for one: a
 * file set holds the whole of a type in memory, and a type with more objects than that has no file set. A type that names no
 * volume is bounded.
 * @param {Pick<ConfigTypeDescriptor, 'key' | 'volume'>} type the type, as its descriptor says
 * @throws {FrodoError} if the volume of the type is `unbounded`
 */
export function assertBounded(
  type: Pick<ConfigTypeDescriptor, 'key' | 'volume'>
): void {
  if (type.volume === 'unbounded') {
    throw new FrodoError(
      `The configuration type '${type.key}' is unbounded: a file set holds the whole of a type in memory, so a type that can have more objects than that is not pulled to a file set and not pushed from one.`
    );
  }
}

/** The opener of a placeholder. An id never holds one: a value of the state or of the process would end up in a request. */
const PLACEHOLDER_OPENER = '${';

/** Whether a value is a JSON object: not `null`, not an array. */
const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What a check of an id finds. */
type IdVerdict =
  'ok' | 'not-of-type' | 'not-an-id' | 'not-text' | 'placeholder';

/**
 * Check an id against the spec of a type. The same check runs on a pull, on the id that the tenant gave, and on a push, on the id
 * that the file holds, so that a pull never writes a file that a push would refuse.
 * @param {string} id the id, which is text that is not empty
 * @param {string | null} idPrefix what the id of the type looks like (see {@link ListSpec})
 * @returns {IdVerdict} `not-of-type` for an id that does not start with the prefix, `not-an-id` for one that is not the prefix and one name, `not-text` for an id that never reaches a request and holds a control character or a lone surrogate, `placeholder` for one that holds `${`, `ok` otherwise
 */
function judgeId(id: string, idPrefix: string | null): IdVerdict {
  if (idPrefix !== null) {
    if (!id.startsWith(idPrefix)) return 'not-of-type';
    if (!isRequestSegment(id.slice(idPrefix.length))) return 'not-an-id';
  } else if (/\p{Cc}/u.test(id) || !id.isWellFormed()) {
    return 'not-text';
  }
  return id.includes(PLACEHOLDER_OPENER) ? 'placeholder' : 'ok';
}

/** What one name is, in the words of a message: what `isRequestSegment` accepts. */
const ONE_NAME =
  'one name (not empty, not "." or "..", not starting with ";", ".;" or "..;", with or without blanks before the ";", no slash, backslash, "?", "#", "%" or control character, and no blank at either end)';

/** What an id has to be, in the words of a message, with the prefix of the type (a constant of the type) and never an id. */
const shapeOfId = (idPrefix: string | null): string =>
  idPrefix
    ? `the prefix ${JSON.stringify(idPrefix)} followed by ${ONE_NAME}`
    : ONE_NAME;

/**
 * The finding for an id that is not an id of the type. One message for each reason, and none holds an id: the id is the `id` of
 * the finding.
 * @param {string} id the id
 * @param {IdVerdict} verdict what the check found, not `ok`
 * @param {string | null} idPrefix what the id of the type looks like
 * @returns {PullFinding} the finding
 */
function findingOfVerdict(
  id: string,
  verdict: Exclude<IdVerdict, 'ok'>,
  idPrefix: string | null
): PullFinding {
  switch (verdict) {
    case 'not-of-type':
      return {
        kind: 'not-of-type',
        id,
        message:
          'its id does not start with the prefix: not an object of this type',
      };
    case 'not-an-id':
      return {
        kind: 'refused',
        id,
        message: `its id is not an id of this type: it is not ${shapeOfId(idPrefix)}`,
      };
    case 'not-text':
      return {
        kind: 'refused',
        id,
        message:
          'its id holds a control character or a character that is not text',
      };
    case 'placeholder':
      return {
        kind: 'refused',
        id,
        message: 'its id holds a placeholder opener, which an id never holds',
      };
  }
}

/**
 * Ask the type for the plan of each object of a list that has companion files, before any name is made, so that an entry that is
 * not an object of the type, or cannot be written, leaves no name and no file. The path of every file of a plan has to be a path of
 * a file set. Each entry that is left out is a finding that holds no id in its message.
 * @param {ListCompanions} companions what the type tells the engine
 * @param {{ id: string; object: Record<string, unknown> }[]} kept the entries whose id is an id of the type, in the order of their ids
 * @param {PullFinding[]} findings where the findings of the entries that are left out are added
 * @returns {{ planned: { id: string; object: Record<string, unknown> }[]; plans: Map<string, ListCompanionPlan> }} the entries that have a plan, in the same order, and the plan of each by its id
 */
function planListCompanions(
  companions: ListCompanions,
  kept: { id: string; object: Record<string, unknown> }[],
  findings: PullFinding[]
): {
  planned: { id: string; object: Record<string, unknown> }[];
  plans: Map<string, ListCompanionPlan>;
} {
  const planned: { id: string; object: Record<string, unknown> }[] = [];
  const plans = new Map<string, ListCompanionPlan>();
  for (const entry of kept) {
    const plan = companions.planOf(entry.object, entry.id);
    if ('notOfType' in plan) {
      findings.push({
        kind: 'not-of-type',
        id: entry.id,
        message: plan.notOfType,
      });
      continue;
    }
    if ('refused' in plan) {
      findings.push({ kind: 'refused', id: entry.id, message: plan.refused });
      continue;
    }
    try {
      for (const { path } of plan.files) assertFileSetPath(path);
    } catch {
      findings.push({
        kind: 'refused',
        id: entry.id,
        message:
          'one of its files would have a name that a file set cannot hold',
      });
      continue;
    }
    plans.set(entry.id, plan);
    planned.push(entry);
  }
  return { planned, plans };
}

/**
 * Claim the paths of the files of one object, unless a file system that ignores case or Unicode form would take one of them, or a
 * folder on the way to it, for a path of an object that claimed its paths before. The object that claims first keeps its
 * paths, so the outcome does not depend on anything but the order of the ids. Nothing is claimed for an object that clashes.
 * @param {string} id the id of the object
 * @param {string[]} paths the paths of its files
 * @param {Map<string, { spelling: string; id: string }>} claimed what earlier objects claimed, by the form that a file system takes for one name; added to when the paths are free
 * @returns {string | undefined} the id of the object that holds the clashing path (the id itself for two paths of the object that are one), or undefined when the paths are free
 */
function clashOfPaths(
  id: string,
  paths: string[],
  claimed: Map<string, { spelling: string; id: string }>
): string | undefined {
  const wanted = new Map<string, string>();
  for (const path of paths) {
    const parts = path.split('/');
    for (let place = 0; place < parts.length; place++) {
      const spelling = parts.slice(0, place + 1).join('/');
      const key = sameOnAnyFileSystem(spelling);
      const isFile = place === parts.length - 1;
      const own = wanted.get(key);
      if (own !== undefined && (isFile || own !== spelling)) return id;
      const first = claimed.get(key);
      if (first !== undefined && (isFile || first.spelling !== spelling)) {
        return first.id;
      }
      wanted.set(key, spelling);
    }
  }
  for (const [key, spelling] of wanted) {
    if (!claimed.has(key)) claimed.set(key, { spelling, id });
  }
  return undefined;
}

/**
 * Split the objects of a type with a list of objects into a file set of one file for each, and say what could not be written.
 * Pure: it reads no tenant and no file, and prints nothing. The objects are not changed.
 *
 * The ids are taken in ordinal order before any file name is made, so that the same objects give the same files whatever order
 * the tenant answered in, and of two ids that have one file name (they differ only in case or Unicode form, or the name
 * function writes them alike) the one that sorts first keeps the name. What is not written is a finding, never silently
 * dropped and never thrown, so one bad entry does not stop the others:
 * - `unreadable`: the entry is not an object that holds an id that is a text that is not empty (it has no `id`),
 * - `not-of-type`: the id does not start with the prefix, so the entry is not an object of this type (a query for a prefix can
 *   answer with others); a notice, and not a failure,
 * - `refused`: the id is not the prefix and one name, or holds `${`, or leaves no file name,
 * - `collision`: another object has the same file name, and `firstId` is the id that has it (an id that the answer holds twice
 *   collides with itself).
 * The findings are in this order: the unreadable ones in the order of the answer, then the others by id in ordinal order. No
 * message holds an id.
 *
 * The file set owns the folder, also when there is no object, so a consumer that cleans owned folders removes what the tenant no
 * longer has. A consumer that finds findings does not clean.
 * @param {string} folder the folder of the type in the file set
 * @param {string | null} idPrefix what the id of the type looks like (see {@link ListSpec})
 * @param {Pick<ConfigTypeDescriptor, 'key' | 'volume'>} type the type; an unbounded type is refused before the objects are looked at
 * @param {(name: string) => string} nameOf Optional. Gives the file name of an object from its id without the prefix. Default: `nameInFolder`
 * @param {unknown[]} objects what the tenant answered, one entry for each object, each of which should be an object that holds an `_id`
 * @param {boolean | ((id: string) => boolean)} keepRev true if the files keep the `_rev` keys, or a function of the whole id (the prefix included) that says it for each file that is written, for a list whose files differ in this (the organization privileges: the global assignments have no revision to keep, the files of the realms have); there is no default, because the defaults of the files of the types differ
 * @param {boolean} keepModifiedProperties true if the files keep the modified properties; there is no default, as for `keepRev`
 * @param {(id: string) => Record<string, unknown> | undefined} overridesFor Optional. Gives the overrides of the object with the id, which are merged in after the escaping and written as they are
 * @param {AfterOverrides} afterOverrides Optional. A step that changes the data of each object after the overrides are merged in, and before the file is serialized; what it says is a finding of the kind `notice` for the object. Default: none, and the files are what they were
 * @param {ListCompanions} companions Optional. The files that hold the texts that are taken out of the objects. The type plans each object first (before any name is made): an entry that it says is not an object of the type is a `not-of-type` finding and one that it refuses is a `refused` finding, and neither takes a name; of two objects whose files are the same file on a file system that ignores case or Unicode form (the one whose id sorts first keeps its files) the other is a `collision` finding and writes no file at all, not even its JSON. The folders that the type names are owned besides the folder of the objects. Default: none, and an object is its one file
 * @param {ObjectSelector} select Optional. A selection, as {@link checkSelector} made it. The split runs on every entry of the answer, so that the file names and the collisions are decided as they are for the whole list, and the result keeps only what is about the selected objects: their files, the findings whose `id` is one of theirs, the `collision` findings whose `firstId` is one of theirs (another object has the file name of a selected one), and the entries that have no usable id and whose name the selection names. Each finding that is about an object that has a name gets that name as its `name`. An id that the answer holds twice stands for the entry that comes first, the one that is kept: a selection that names only a later entry with that id gives no file, and the findings about the id carry the name of the entry that it names. The file set still owns the folders that it owns for the whole list: a caller that selects says whether it keeps them. Default: none, and nothing of this applies
 * @param {string} realm Optional. The folder of the realm of the list, which the variables of secrets are named after
 * @param {string} objectGroup Optional. The group of the list in its realm, which the variables of secrets are named after too
 * @param {ReferenceNamer} names Optional. The namer of the variables of secrets, shared by the lists of one pull. Default: one for this list
 * @returns {PullResult} the file set, and the findings. An object that the rule of its type for secrets keeps out of the set is a `refused` finding and no file, and each variable that the rule wrote is a `notice` finding
 * @throws {FrodoError} if the type is unbounded
 * @throws {Error} if the folder is not a path of a file set, or the name function gives a name that is not one
 */
export function splitList(
  options: ListSpec & {
    objects: unknown[];
    keepRev: boolean | ((id: string) => boolean);
    keepModifiedProperties: boolean;
    overridesFor?: (id: string) => Record<string, unknown> | undefined;
    afterOverrides?: AfterOverrides;
    select?: ObjectSelector;
    realm?: string;
    objectGroup?: string;
    names?: ReferenceNamer;
  }
): PullResult {
  const {
    folder,
    idPrefix,
    type,
    nameOf = nameInFolder,
    objects,
    keepRev,
    keepModifiedProperties,
    overridesFor,
    afterOverrides,
    companions,
    realm,
    objectGroup,
    names = createVariableNames(),
  } = options;
  // a selection counts only when the options hold it themselves: a changed `Object.prototype` is none
  const select = selectionOf(options) as ObjectSelector | undefined;
  const rules = selectionRulesOf(options);
  assertBounded(type);
  const unreadable: PullFinding[] = [];
  const entries: { id: string; object: Record<string, unknown> }[] = [];
  // what a selection needs to know about the entries: the ids that it names (by any entry that holds the id), the ids whose kept
  // entry it names (the first of the answer: the one that has the files), and the name that the findings of an id carry
  const selectedIds = new Set<string>();
  const keptSelectedIds = new Set<string>();
  const idsSeen = new Set<string>();
  const namesOfIds = new Map<string, string>();
  for (const entry of objects) {
    const id = isJsonObject(entry) ? entry._id : undefined;
    const ownName = isJsonObject(entry)
      ? selectionNameOf(entry, rules)
      : undefined;
    const entryName = typeof ownName === 'string' ? ownName : undefined;
    const isMine =
      select !== undefined && isSelectedEntry(select, entry, rules);
    if (typeof id !== 'string' || id === '') {
      // a selection keeps an entry that holds no usable id only when it names the entry by its name
      if (select === undefined || isMine) {
        unreadable.push({
          kind: 'unreadable',
          ...(select !== undefined && entryName !== undefined
            ? { name: entryName }
            : {}),
          message: 'the entry is not an object that holds an id that is a text',
        });
      }
    } else {
      entries.push({ id, object: entry as Record<string, unknown> });
      const isFirstOfId = !idsSeen.has(id);
      idsSeen.add(id);
      if (isMine && isFirstOfId) keptSelectedIds.add(id);
      // the name of the findings of an id is the name of the first entry that the selection names, or else of the first entry
      if (
        select !== undefined &&
        entryName !== undefined &&
        (!namesOfIds.has(id) || (isMine && !selectedIds.has(id)))
      ) {
        namesOfIds.set(id, entryName);
      }
      if (isMine) selectedIds.add(id);
    }
  }
  // a stable sort: of two entries with one id the first of the answer is the one that is kept
  entries.sort((a, b) => compareOrdinal(a.id, b.id));

  const others: PullFinding[] = [];
  const kept: typeof entries = [];
  const keptIds = new Set<string>();
  for (const entry of entries) {
    const verdict = judgeId(entry.id, idPrefix);
    if (verdict !== 'ok') {
      others.push(findingOfVerdict(entry.id, verdict, idPrefix));
    } else if (keptIds.has(entry.id)) {
      others.push({
        kind: 'collision',
        id: entry.id,
        firstId: entry.id,
        message: 'another object has the same file name',
      });
    } else {
      keptIds.add(entry.id);
      kept.push(entry);
    }
  }

  // a type that keeps texts in files of their own plans each object before any name is made, so that an entry that is not an object
  // of the type leaves no name
  const { planned, plans } = companions
    ? planListCompanions(companions, kept, others)
    : { planned: kept, plans: new Map<string, ListCompanionPlan>() };

  const prefixLength = idPrefix === null ? 0 : idPrefix.length;
  const named = assignFileNames(
    planned.map((entry) => entry.id),
    (id) => nameOf(id.slice(prefixLength))
  );
  for (const { id, firstId } of named.collisions) {
    others.push({
      kind: 'collision',
      id,
      firstId,
      message: 'another object has the same file name',
    });
  }
  for (const { id } of named.refused) {
    others.push({
      kind: 'refused',
      id,
      message: 'its id leaves no file name',
    });
  }

  const claimed = new Map<string, { spelling: string; id: string }>();
  const files = planned.flatMap((entry) => {
    const name = named.names.get(entry.id);
    if (name === undefined) return [];
    const plan = plans.get(entry.id);
    const path = `${folder}/${name}.json`;
    if (plan) {
      const holder = clashOfPaths(
        entry.id,
        [path, ...plan.files.map((companion) => companion.path)],
        claimed
      );
      if (holder !== undefined) {
        others.push({
          kind: 'collision',
          id: entry.id,
          firstId: holder,
          message:
            'one of its files has the same name as a file of another object',
        });
        return [];
      }
    }
    // the names and the paths of every object are claimed, as for the whole list; only the files of the selected ones are made
    const left = select !== undefined && !keptSelectedIds.has(entry.id);
    // a step after the overrides can give names that depend on the objects before (the references of the secrets), so it is run
    // for every object, and the file of a selected one is the file that the split of the whole list makes. The variables of the
    // rule for secrets depend on their own object alone
    if (left && afterOverrides === undefined) return [];
    const told: string[] = [];
    let made: { file: VirtualFile; notices: string[] };
    try {
      if (plan) {
        assertSecretsStayInObject({
          type,
          before: entry.object,
          after: plan.object,
          texts: plan.files.map(({ text }) => text),
        });
      }
      const objectName = entry.id.slice(prefixLength);
      made = fileAndNoticesOfObject({
        path,
        id: entry.id,
        object: plan ? plan.object : entry.object,
        overrides: overridesFor?.(entry.id),
        afterOverrides,
        keepRev: typeof keepRev === 'function' ? keepRev(entry.id) : keepRev,
        keepModifiedProperties,
        type,
        realm,
        name: objectGroup ? `${objectGroup}-${objectName}` : objectName,
        names,
        tell: (message) => told.push(message),
      });
    } catch (error) {
      if (!(error instanceof SecretRefusal)) throw error;
      others.push({ kind: 'refused', id: entry.id, message: error.message });
      return [];
    }
    const { file, notices } = made;
    if (left) return [];
    for (const message of [...notices, ...told]) {
      others.push({ kind: 'notice', id: entry.id, message });
    }
    return [
      file,
      ...(plan
        ? plan.files.map(({ path: where, text }) => ({
            path: where,
            content: text,
          }))
        : []),
    ];
  });
  others.sort((a, b) => compareOrdinal(a.id as string, b.id as string));
  const fileSet = buildFileSet({
    files,
    ownedFolders: [folder, ...(companions?.ownedFolders ?? [])],
  });
  if (select === undefined) {
    return { fileSet, findings: [...unreadable, ...others] };
  }
  // a selection keeps the findings about the selected objects, and says which object each is about
  const aboutSelected = others
    .filter((finding) => {
      const firstId = ownMemberOf(finding, 'firstId');
      return (
        selectedIds.has(ownMemberOf(finding, 'id') as string) ||
        (ownMemberOf(finding, 'kind') === 'collision' &&
          firstId !== undefined &&
          selectedIds.has(firstId as string))
      );
    })
    .map((finding) => {
      const name = namesOfIds.get(ownMemberOf(finding, 'id') as string);
      return name === undefined ? finding : { ...finding, name };
    });
  return { fileSet, findings: [...unreadable, ...aboutSelected] };
}

/**
 * The names of a listing that differ from another one of it in the letter case of the ending `.json` only.
 * @param {string[]} names the names that end in `.json` in any letter case
 * @returns {Map<string, string[]>} for each such name, the other names of its group
 */
function otherSpellingsOf(names: string[]): Map<string, string[]> {
  const groups = new Map<string, Set<string>>();
  for (const name of names) {
    const stem = name.slice(0, -'.json'.length);
    groups.set(stem, (groups.get(stem) ?? new Set()).add(name));
  }
  const others = new Map<string, string[]>();
  for (const group of groups.values()) {
    if (group.size < 2) continue;
    for (const name of group) {
      others.set(
        name,
        [...group].filter((other) => other !== name).sort(compareOrdinal)
      );
    }
  }
  return others;
}

/**
 * Check the id that a file of a type with a list of objects holds, before anything is sent for it: the `_id` that the file holds
 * once its placeholders are filled (see {@link parseFileSetText}) is a text that is not empty and an id of the type (see
 * {@link ListSpec}). A placeholder can make the `_id`, so the filled one is what is checked, by the one rule for every id,
 * whether a person wrote it or a value made it.
 * @param {unknown} object what the file holds, with its placeholders filled
 * @param {string} path the path of the file
 * @param {string | null} idPrefix what the id of the type looks like
 * @returns {Record<string, unknown>} the object
 * @throws {FrodoError} if the file cannot be used; the message names the path and never an id
 */
function objectOfListFile(
  object: unknown,
  path: string,
  idPrefix: string | null
): Record<string, unknown> {
  const id = isJsonObject(object) ? object._id : undefined;
  if (id === undefined || id === null) {
    throw new FrodoError(`The file ${path} holds no _id.`);
  }
  if (typeof id !== 'string' || id === '') {
    throw new FrodoError(
      `The file ${path} holds an _id that is empty or not a text.`
    );
  }
  const verdict = judgeId(id, idPrefix);
  if (verdict === 'not-text') {
    throw new FrodoError(
      `The file ${path} holds an _id with a control character or a character that is not text.`
    );
  }
  // an escaped `\\${` of a file, or a value of the state that holds a `${`
  if (verdict === 'placeholder') {
    throw new FrodoError(
      `The file ${path} holds an _id with a placeholder opener, which an id never holds.`
    );
  }
  if (verdict !== 'ok') {
    throw new FrodoError(
      `The file ${path} does not hold an id of this type: it is not ${shapeOfId(idPrefix)}.`
    );
  }
  return object as Record<string, unknown>;
}

/**
 * Whether the JSON value of a file can be told to be no object that a selection names, by the rules of the type: an object or a
 * list that the selection does not name, and, for a type that says so, a number, a text, a boolean or `null`.
 * @param {unknown} value the value
 * @param {ObjectSelector} selector the selection
 * @param {SelectionRules} rules the rules of the type
 * @returns {boolean} true if the file is left out
 */
function isAnotherObject(
  value: unknown,
  selector: ObjectSelector,
  rules: SelectionRules
): boolean {
  if (typeof value !== 'object' || value === null) {
    return ownMemberOf(rules, 'leavesOutScalars') === true;
  }
  return !isSelected(selector, {
    id: ownMemberOf(value, '_id'),
    name: selectionNameOf(value, rules),
  });
}

/**
 * What a text that cannot be filled holds as it is written, for a selection: the file of another object is left out, whatever is
 * wrong with its placeholders, and the file of a selected object is one that was found.
 * @param {string} text the text of the file
 * @returns {{ value: unknown } | undefined} the JSON value that the text holds, or undefined when it is not JSON as it is
 */
function valueAsWritten(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

/**
 * Check that a name that a reader listed is one name of a file of the folder, before a path is made of it and the reader is asked
 * for that path. A listing of a real folder holds only such names, so this refuses a reader that is hostile or faulty: a name with
 * a `/` (`a/b.json` is a file of a folder below, `../x.json` and `sub/../esc.json` leave the folder), an empty one, `.` or `..`,
 * a backslash, a control character or `C:` (the library rewrites a path after it is built, so what it reads is not what was
 * checked), and a path that is not a path of a file set (a lone surrogate, a part of more than 255 bytes). The rule is the one of
 * the paths of a file set, not the one of an id (`isRequestSegment`): a file can be named `100%.json` or `a%2Fb.json`.
 * @param {string} folder the folder that was listed
 * @param {string} name the name of the entry, as the reader gave it
 * @param {string} path the path that is made of the folder and the name
 * @throws {FrodoError} if the name is not one name of a file; the message says what is wrong and shows the name with its control characters and lone surrogates escaped
 */
function assertListedName(folder: string, name: string, path: string): void {
  if (isOneSafeSegment(name)) {
    try {
      assertFileSetPath(path);
      return;
    } catch (error) {
      throw new FrodoError(
        `The reader listed a file of the folder ${folder} whose path is not a path inside a file set.`,
        error
      );
    }
  }
  // the message shows the name with its control characters and lone surrogates escaped and a long name cut, as the other messages about paths do
  throw new FrodoError(
    `The reader listed a file of the folder ${folder} whose name is not one name of a file: "${shownInMessage(name)}".`
  );
}

/**
 * Read the files of a type with a list of objects, and check every id, for a push. Only the `.json` files that lie in the folder
 * are read (in any letter case of the ending with `anyCaseJsonEnding` of the spec, where two names that differ only in that are
 * both results with an error), in the order of their paths; a folder that does not exist has no file, and nothing else is listed or read. The id
 * of an object is the `_id` that its file holds and never the name of the file: files can be renamed, or shortened because their
 * id is long, and the object is the same object. A file that cannot be used is a result of its own with its path for an id and
 * the error, and the other files are read: the reader cannot read the file, the text is not JSON, a placeholder has no value, the
 * file holds no `_id` that is a text that is not empty, the id is not an id of the type (see {@link ListSpec}), or it holds `${`, or another file that is
 * earlier in the order of the paths holds the same id (the later file is refused and the message names the earlier PATH). A name
 * that the reader lists and that is not one name of a file (`../x.json`, `a/b.json`, `a\b.json`, a name with a control character,
 * a path of more than 255 bytes in a part) is a file that cannot be used as well: the reader is never asked for its path, and the
 * result has the path for an id. No
 * message holds an id. The comparison of ids is exact, with no case folding and no Unicode normalisation, as for the single
 * object of a type.
 * @param {string} folder the folder of the type in the file set
 * @param {string | null} idPrefix what the id of the type looks like (see {@link ListSpec})
 * @param {Pick<ConfigTypeDescriptor, 'key' | 'volume'>} type the type; an unbounded type is refused before anything is listed or read
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @param {FillValuesOf} fillValuesOf Optional. A step before the placeholders of a file are filled, which gives the values for the names that stand for more than a plain value (see {@link FillValuesOf}). Default: none, and every placeholder takes the value of the state
 * @param {ListCompanions} companions Optional. The files that hold the texts that are taken out of the objects: for each object that was read, `readTexts` of the type reads the files that its JSON refers to and puts their text into the object. When it throws, the file that holds the object is a file that cannot be used, and its error is kept as a copy without the request that failed. Default: none
 * @param {ObjectSelector} select Optional. A selection, as {@link checkSelector} made it. Every file is read, its placeholders are filled and its id is checked as they are for the whole folder, and then its object is matched: a file whose object the selection does not name has no result, is not looked at for a duplicate id, and its texts are not read. The error of a file that fails after its object was matched has `selected` set, as it is about the selected object. With rules of selection (see {@link SelectionRules}), a file that could not be read as an object has `unreadable` set when the type leaves such a file alone, and every selected file that holds an id that another selected file holds fails when the type says so. Default: none, and every file has its result
 * @returns {Promise<ListRead[]>} one result for every file, in the order of the paths
 * @throws {FrodoError} if the type is unbounded, or the reader cannot list the folder ("Error listing the folder"): nothing can be read then, so it rejects for every file at once. A file that the reader cannot read ("Error reading file", with the cause) is a result of its own and does not reject. The error of a reader is kept as a copy without the request that failed (`withoutRequest`)
 */
export async function mergeList(
  options: ListSpec & {
    reader: FileSetReader;
    state: State;
    fillValuesOf?: FillValuesOf;
    select?: ObjectSelector;
  }
): Promise<ListRead[]> {
  const { folder, idPrefix, type, reader, state, fillValuesOf, companions } =
    options;
  const { anyCaseJsonEnding } = options;
  // a selection counts only when the options hold it themselves: a changed `Object.prototype` is none
  const select = selectionOf(options) as ObjectSelector | undefined;
  const rules = selectionRulesOf(options);
  // both are rules of a push with a selection: a push without one reads and refuses as it does
  const selecting =
    select !== undefined && rules !== undefined ? rules : undefined;
  const leavesUnreadable =
    selecting !== undefined &&
    ownMemberOf(selecting, 'leavesUnreadable') === true;
  const refusesEveryDuplicate =
    selecting !== undefined &&
    ownMemberOf(selecting, 'refusesEveryDuplicate') === true;
  assertBounded(type);
  let entries: Awaited<ReturnType<FileSetReader['listDirectory']>>;
  try {
    entries = await listFolderAsSpelled(reader, folder);
  } catch (error) {
    // the error of a reader on a remote store holds its request, with its headers (a bearer token) and its body
    throw new FrodoError(
      `Error listing the folder ${folder}`,
      withoutRequest(error)
    );
  }
  let listed = (entries ?? [])
    .filter(
      (entry) =>
        !entry.isDirectory &&
        (anyCaseJsonEnding
          ? /\.json$/i.test(entry.name)
          : entry.name.endsWith('.json'))
    )
    .map((entry) => ({ name: entry.name, path: `${folder}/${entry.name}` }))
    .sort((a, b) => compareOrdinal(a.path, b.path));
  // a reader that lists one name twice (no folder of a disk does) would give a file that is its own duplicate
  if (refusesEveryDuplicate) {
    listed = listed.filter(
      ({ path }, place) => place === 0 || listed[place - 1].path !== path
    );
  }
  const otherSpellings = anyCaseJsonEnding
    ? otherSpellingsOf(listed.map(({ name }) => name))
    : new Map<string, string[]>();
  const reads: ListRead[] = [];
  // the id of each object that was read, and the file it was read from
  const holders = new Map<string, string>();
  // the paths of the files that hold each selected id, for a type that refuses every one of two
  const held = new Map<string, string[]>();
  for (const { name, path } of listed) {
    // whether the object of the file is one that the selection names; set only when a selection was given
    let isMine = false;
    // whether the reader was asked for the file and gave something for it, and whether that was read as a JSON object
    let asked = false;
    let isObject = false;
    try {
      // a name that is not one name of a file would lead the reader out of the folder (`../x.json`) or into another one
      // (`a/b.json`): it is a file that cannot be used, and the reader is never asked for it
      assertListedName(folder, name, path);
      const others = otherSpellings.get(name);
      if (others !== undefined) {
        throw new FrodoError(
          `The file ${path} differs only in the letter case of its ending from ${others.map((other) => `${folder}/${other}`).join(' and ')}, so none of them is read.`
        );
      }
      // a reader that cannot read this file is one failed object, as a file that cannot be used: the others are read
      asked = true;
      const content = await readFileSetContent(reader, path);
      if (content === undefined) {
        asked = false;
        throw new FrodoError(`The file ${path} does not exist.`);
      }
      const text = textOfContent(content, path);
      let parsed: unknown;
      try {
        parsed = parseFileSetText(
          text,
          path,
          state,
          fillValuesOf?.({ text, state })
        );
      } catch (error) {
        // a type that leaves a file that cannot be read alone does not match it by what it holds as it is written
        const written =
          select !== undefined && rules !== undefined && !leavesUnreadable
            ? valueAsWritten(text)
            : undefined;
        if (written !== undefined) {
          if (isAnotherObject(written.value, select, rules)) continue;
          isMine = isJsonObject(written.value);
        }
        throw error;
      }
      isObject = isJsonObject(parsed);
      // a type with rules of selection matches the object of a file before anything of it is checked
      if (select !== undefined && rules !== undefined) {
        if (
          (isObject || !leavesUnreadable) &&
          isAnotherObject(parsed, select, rules)
        ) {
          continue;
        }
        isMine = isObject;
        const heldId = isMine
          ? ownMemberOf(parsed as object, '_id')
          : undefined;
        if (refusesEveryDuplicate && typeof heldId === 'string') {
          held.set(heldId, [...(held.get(heldId) ?? []), path]);
        }
      }
      const object = objectOfListFile(parsed, path, idPrefix);
      const id = object._id as string;
      if (select !== undefined && rules === undefined) {
        // a file that holds an object that is not selected is read as every file is, and then left out: nothing is done for it
        if (!isSelected(select, { id, name: ownNameOf(object) })) continue;
        isMine = true;
      }
      const earlier = holders.get(id);
      if (earlier !== undefined) {
        throw new FrodoError(
          `The file ${path} holds the same _id as the file ${earlier}.`
        );
      }
      holders.set(id, path);
      if (companions) {
        try {
          await companions.readTexts({ object, text, path, reader, state });
        } catch (error) {
          // the error of a reader on a remote store holds its request, with its headers (a bearer token) and its body
          throw withoutRequest(error);
        }
      }
      reads.push({ id, path, object });
    } catch (error) {
      reads.push({
        id: path,
        path,
        error: error instanceof Error ? error : new Error(String(error)),
        ...(isMine ? { selected: true } : {}),
        ...(leavesUnreadable && asked && !isObject ? { unreadable: true } : {}),
      });
    }
  }
  refuseEveryDuplicate(reads, held);
  return reads;
}

/**
 * Fail every file that holds an id that another selected file holds, so that neither of two files is written for one object. A
 * file that is the only one of its id is left as it is.
 * @param {ListRead[]} reads the results of the files; those of an id that is held twice are replaced in place
 * @param {Map<string, string[]>} held the paths of the files that hold each selected id, for a type that refuses every one of two
 */
function refuseEveryDuplicate(
  reads: ListRead[],
  held: Map<string, string[]>
): void {
  for (const paths of held.values()) {
    if (paths.length < 2) continue;
    for (const path of paths) {
      const others = paths.filter((other) => other !== path);
      reads[reads.findIndex((read) => read.path === path)] = {
        id: path,
        path,
        error: new FrodoError(
          `The file ${path} holds the same _id as the file${others.length > 1 ? 's' : ''} ${others.join(', ')}.`
        ),
        selected: true,
      };
    }
  }
}

/**
 * Push the objects of a type with a list of objects: read the files of the folder with {@link mergeList}, then write each object,
 * one after the other, in the order of their ids (a file that cannot be used has its path for an id and sorts with the others,
 * and nothing is written for it). Whatever fails for an object is the error of its outcome and is not thrown, and the other
 * objects are written; see {@link runPerObject} for what the outcomes are, which is what this function hands on.
 * Before an object is written it is checked for the ESVs that it names (see {@link assertEsvPlaceholdersInDataBeforeWrite}): an
 * object that names an ESV that the tenant does not hold, or that cannot be checked, is the error of its outcome, and no write
 * is sent for it. An object that names none sends no request for the check.
 * @param {string} folder the folder of the type in the file set
 * @param {string | null} idPrefix what the id of the type looks like (see {@link ListSpec})
 * @param {Pick<ConfigTypeDescriptor, 'key' | 'volume'>} type the type; an unbounded type is refused before anything is listed, read or written
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @param {(object: Record<string, unknown>, id: string) => Promise<R>} write writes one object to the tenant; what it gives back is not kept
 * @param {FillValuesOf} fillValuesOf Optional. A step before the placeholders of a file are filled (see {@link mergeList})
 * @param {ListCompanions} companions Optional. The files that hold the texts that are taken out of the objects (see {@link mergeList}); the members that it says the write checks itself (`esvCheckedByWrite`) are left out of the check of the ESVs that the engine makes before the write, and none is checked when it says `esvCheckedByWriteOnly`
 * @param {ObjectSelector} select Optional. A selection, as {@link checkSelector} made it, for a type with rules of selection (see {@link SelectionRules}): only the files of the selected objects are used (see {@link mergeList}), and when none holds the object that an id or a name selects there is one outcome more, with an error, whose id is that id or name
 * @returns {Promise<PushOutcome[]>} one outcome for every file, in the order of the ids; the id is the `_id` of the file, or its path when the file could not be used, which a file that the reader cannot read is too
 * @throws {FrodoError} if the type is unbounded, or the reader cannot list the folder
 */
export async function mergeAndWriteList<R>(
  options: ListSpec & {
    reader: FileSetReader;
    state: State;
    fillValuesOf?: FillValuesOf;
    select?: ObjectSelector;
    write: (object: Record<string, unknown>, id: string) => Promise<R>;
  }
): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const {
    folder,
    idPrefix,
    type,
    reader,
    state,
    write,
    fillValuesOf,
    companions,
    anyCaseJsonEnding,
  } = options;
  // both count only as members of the options themselves
  const select = selectionOf(options) as ObjectSelector | undefined;
  const rules = selectionRulesOf(options);
  // `mergeList` refuses an unbounded type before it lists or reads anything
  let reads = await mergeList({
    folder,
    idPrefix,
    type,
    reader,
    state,
    fillValuesOf,
    companions,
    anyCaseJsonEnding,
    selection: rules,
    select,
  });
  let missing: PushOutcome | undefined;
  if (select !== undefined && rules !== undefined) {
    ({ reads, missing } = settleListSelection(
      reads,
      select,
      rules,
      folder,
      'file'
    ));
  }
  reads.sort((a, b) => compareOrdinal(a.id, b.id));
  const outcomes = withLeftAlone(
    reads,
    await runPerObject({
      objects: readsToUse(reads),
      work: async ({ object }) => {
        if (object.error) throw object.error;
        try {
          await assertEsvPlaceholdersInDataBeforeWrite({
            data: dataToCheckForEsvs(
              object.object as Record<string, unknown>,
              companions
            ),
            fromFiles: true,
            state,
          });
        } catch (error) {
          // the error of a failed read of the ESVs holds the request that failed, with its headers (the bearer token)
          throw withoutRequest(error);
        }
        return write(object.object as Record<string, unknown>, object.id);
      },
    })
  );
  return missing === undefined ? outcomes : [...outcomes, missing];
}

/**
 * The reads that a push does something for: all but those that are left alone (`skipped`).
 * @param {T[]} reads the reads
 * @returns {T[]} those that are not left alone, in the same order
 */
export function readsToUse<T extends { skipped?: string }>(reads: T[]): T[] {
  return reads.filter((read) => skippedOf(read) === undefined);
}

/**
 * The outcomes of a push, with one for each read that is left alone in its place among the others: it has `skipped` with why,
 * and no error.
 * @param {T[]} reads the reads, in the order of the outcomes
 * @param {PushOutcome[]} outcomes the outcomes of the reads that {@link readsToUse} gave, in its order
 * @returns {PushOutcome[]} one outcome for each read
 */
export function withLeftAlone<T extends { id: string; skipped?: string }>(
  reads: T[],
  outcomes: PushOutcome[]
): PushOutcome[] {
  let place = 0;
  return reads.map((read) => {
    const skipped = skippedOf(read);
    return skipped === undefined ? outcomes[place++] : { id: read.id, skipped };
  });
}

/**
 * Give the finding of an id that is not an id of a type, for a caller that has an id before it reaches a request (the id that a
 * person asked for), with the same reasons and the same words as the split of a list: the id is not the prefix and one name, or
 * it holds `${`, or it is not text.
 * @param {string} id the id
 * @param {string | null} idPrefix what the id of the type looks like (see {@link ListSpec})
 * @returns {PullFinding | undefined} the finding, or undefined when the id is an id of the type
 */
export function refusalOfListId(
  id: string,
  idPrefix: string | null
): PullFinding | undefined {
  if (id === '') {
    return {
      kind: 'refused',
      id,
      message: `its id is not an id of this type: it is not ${shapeOfId(idPrefix)}`,
    };
  }
  const verdict = judgeId(id, idPrefix);
  return verdict === 'ok' ? undefined : findingOfVerdict(id, verdict, idPrefix);
}

// ── A type with a list of objects in every realm ────────────────────────────────────────────────────────────────────
//
// The first type that is visited by realm is `ToyType` of the tests; the functions below are what the real ones use. A type of
// this sort has one folder of files for each realm (and, for a type that holds several groups of objects in a realm, one for each
// group), `realms/<realm folder>/...`. The engine knows one folder at a time, so these functions ask it once for each
// realm and each group, and they keep what is about the realms: which realms are visited, that a realm that fails leaves the
// others, that the root realm of a Cloud deployment is answered and not visited, that a realm that does not offer the type is a
// notice, the realm of the state while a realm is worked on, and the ids of the findings and of the outcomes, which name the realm.

/**
 * What a read of one group of objects in one realm gave: the objects, and the ones that could not be read.
 * @property {string} group Optional. The group of the objects (the agent type, for the agents), when a realm holds several in folders of their own; none for a type with one folder
 * @property {unknown[]} objects what the tenant answered, one entry for each object, as {@link splitList} takes them
 * @property {RealmObjectFailure[]} failed Optional. The objects that were named, or listed, and could not be read or must not be, each with the reason (which never holds the id); each is a finding, and the others are still split
 */
export type RealmObjects = {
  group?: string;
  objects: unknown[];
  failed?: RealmObjectFailure[];
};

/**
 * An object that a read was asked for and could not give, or that it gave with something missing: the id as it was asked for, why,
 * and whether it was refused before any request (an id that is not an id of the type), could not be read (the tenant has none, or
 * answered with an error), or is only a notice (the object is written, and the caller is told what is missing from it).
 */
export type RealmObjectFailure = {
  kind?: 'unreadable' | 'refused' | 'notice';
  id: string;
  message: string;
};

/**
 * What a type gives back for the read of one realm: that the realm does not offer the type, or the objects of the realm. A realm
 * that does not offer the type can still have `failed` objects: the ones that were asked for by id, which cannot exist there. A
 * realm that does offer it can have `failed` objects that belong to no list (an agent type that is not a name, so that no folder
 * can be made for it).
 */
export type RealmRead =
  | { offered: false; failed?: RealmObjectFailure[] }
  | { offered?: true; lists: RealmObjects[]; failed?: RealmObjectFailure[] };

/**
 * What a type tells the engine about the folder of one group of objects in one realm.
 * @param {string} realmFolder the folder of the realm below `realms` (`root` for the root realm)
 * @param {string} group Optional. The group of the objects (see {@link RealmObjects}), none for a type with one folder
 * @returns {ListSpec} the spec for the folder, with the realm in its path
 */
export type RealmSpecOf = (parameters: {
  realmFolder: string;
  group?: string;
}) => ListSpec;

/** The names of the path of a realm. */
function namesOfRealm(realm: string): string[] {
  return realm.split('/').filter((name) => name !== '');
}

/**
 * Whether a realm is a sub-realm with a name, below the first, that a file set has in the folder of a realm for a type: its folder
 * would be inside that folder of its parent. File systems that ignore case take `Themes` for `themes`.
 * @param {unknown} realm the realm
 * @returns {boolean} true if it is one
 */
function isNamedLikeATypeFolder(realm: unknown): boolean {
  return (
    typeof realm === 'string' &&
    namesOfRealm(realm)
      .slice(1)
      .some((name) => FOLDERS_OF_A_REALM.has(name.toLowerCase()))
  );
}

/**
 * Why a realm has no folder in a file set, as a finding says it.
 * @param {unknown} realm the realm
 * @returns {string} the words
 */
export function noFolderWords(realm: unknown): string {
  return isNamedLikeATypeFolder(realm)
    ? 'it is a sub-realm with the name of a folder that the folder of a realm has for a type, so it has no folder of its own: a request is never sent for it'
    : 'it is not the name of a realm: a request is never sent for it';
}

/**
 * {@link noFolderWords} as the sentence of an error.
 * @param {unknown} realm the realm
 * @returns {string} the sentence
 */
export function noFolderSentence(realm: unknown): string {
  const words = noFolderWords(realm);
  return `${words[0].toUpperCase()}${words.slice(1)}.`;
}

/**
 * The folder of a realm, if the realm is a name or a path of names that a request and a folder can have: `/` or each part is one
 * name (see `isRequestSegment`), with no `${`, and a folder of a file set (no part of more than 255 bytes). A realm that is not one
 * reaches no request.
 * @param {string} realm the realm, as the state names it
 * @returns {string | undefined} the folder below `realms`, or undefined when the realm is not a name that can be used
 */
export function realmFolderIfName(realm: string): string | undefined {
  if (isNamedLikeATypeFolder(realm)) return undefined;
  try {
    const folder = realmFolderOf(realm);
    if (
      !folder
        .split('/')
        .every((part) => isRequestSegment(part) && !part.includes('${'))
    ) {
      return undefined;
    }
    // the folder has to be a folder of a file set: a part of more than 255 bytes cannot be one, and it is not cut, because the
    // push takes the realm back from the name of the folder (an id keeps its name in its file, and a cut name loses nothing)
    assertFileSetPath(`realms/${folder}`);
    return folder;
  } catch {
    return undefined;
  }
}

/** The status of the answer that made an error, found in the error or in the errors below it. */
export function httpStatusBelow(error: unknown, depth = 0): number | undefined {
  if (depth > 8 || typeof error !== 'object' || error === null) {
    return undefined;
  }
  // what the error holds itself: a member that only a changed `Object.prototype` holds is no answer of a tenant
  const response = ownMemberOf(error, 'response');
  for (const status of [
    ownMemberOf(error, 'httpStatus'),
    typeof response === 'object' && response !== null
      ? ownMemberOf(response, 'status')
      : undefined,
  ]) {
    if (typeof status === 'number') return status;
  }
  const originals = ownMemberOf(error, 'originalErrors');
  for (const original of Array.isArray(originals) ? originals : []) {
    const found = httpStatusBelow(original, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * The words that say why something could not be read from the tenant, for a finding: the status of the answer when there is one,
 * and never the text of the error, which holds ids and whatever the tenant said.
 * @param {unknown} error what the read threw
 * @returns {string} the end of the message: ` (HTTP 404)`, or nothing
 */
export function statusWords(error: unknown): string {
  const status = httpStatusBelow(error);
  return status === undefined ? '' : ` (HTTP ${status})`;
}

/**
 * The finding for an object that a read could not give.
 * @param {RealmObjectFailure} failed the object, with the reason
 * @param {string} realmFolder the folder of the realm
 * @returns {PullFinding} the finding, with `<realm folder>/<id>` for its id
 */
function failureFinding(
  failed: RealmObjectFailure,
  realmFolder: string
): PullFinding {
  return {
    kind: failed.kind ?? 'unreadable',
    id: `${realmFolder}/${failed.id}`,
    message: failed.message,
  };
}

/**
 * Make the finding of a pull of a type that is visited by realm: the id names the realm folder and then the object.
 * @param {PullFinding} finding a finding of the split of one folder
 * @param {string} realmFolder the folder of the realm
 * @returns {PullFinding} the finding with `<realm folder>/<id>` for its id (`firstId` too), and the realm in the message of an entry that has no id
 */
function inRealmFinding(
  finding: PullFinding,
  realmFolder: string
): PullFinding {
  const result: PullFinding = { ...finding };
  if (finding.id === undefined) {
    result.message = `${finding.message} (in the realm ${realmFolder})`;
  } else {
    result.id = `${realmFolder}/${finding.id}`;
  }
  if (finding.firstId !== undefined) {
    result.firstId = `${realmFolder}/${finding.firstId}`;
  }
  return result;
}

/**
 * What the tenant answered for one realm of a pull: the realm, and what the type read in it or why it could not.
 */
export type RealmAnswer =
  { realm: string; read: RealmRead } | { realm: string; error: unknown };

/**
 * The objects that a read of a realm, or of one list of it, could not read: the ones that it holds itself, none when it holds none.
 * @param {object} holder the read of a realm, or a list of it
 * @returns {RealmObjectFailure[]} the failures
 */
function failuresOf(holder: object): RealmObjectFailure[] {
  const failed = ownMemberOf(holder, 'failed');
  return Array.isArray(failed) ? (failed as RealmObjectFailure[]) : [];
}

/**
 * Split what the tenant answered, realm by realm, into a file set, and say what could not be written. Pure: it reads no tenant and
 * no file and prints nothing, and the answers are not changed. Everything that is about the realms is here, so that a type tells
 * the engine only what is its own.
 * - A realm that is not a name or a path of names (`..`, `a%2fb`, `;x`, `${x}`) is a finding of the kind `refused` and leaves no
 *   file. A realm whose read failed (`error`) is a finding of the kind `unreadable` with the status of the answer, and the realm
 *   leaves no file and no owned folder: a consumer that cleans owned folders has nothing to remove for it. A realm that does not
 *   offer the type is a finding of the kind `notice`, and owns no folder either.
 * - Every list of a realm is split by {@link splitList}, so an object that cannot be written is a finding of its own, and an
 *   object that the type could not read (`failed`) is a finding of the kind `unreadable`. The overrides are merged in object by
 *   object (an entry matches the id of an object ignoring case) and an entry that matched no object of a realm that was looked at
 *   is a finding of the kind `notice`.
 * - The id of a finding is `<realm folder>/<id>`, and `<realm folder>` when it is about the realm. No message holds an id.
 * The findings are in this order: for each realm in the order given, the finding of the realm or the findings of its lists (the
 * objects that could not be read, then the findings of the split of the list); then the entries of the overrides that matched
 * nothing.
 * @param {RealmAnswer[]} answers what the tenant answered, realm by realm
 * @param {RealmSpecOf} specOf tells the engine the folder of a list in a realm
 * @param {boolean} keepRev true if the files keep the `_rev` keys
 * @param {boolean} keepModifiedProperties true if the files keep the modified properties
 * @param {RealmOverrides} overrides Optional. The overrides, for each realm
 * @param {AfterOverrides} afterOverrides Optional. A step after the overrides of an object are merged in, which says what it did (see {@link splitList})
 * @param {boolean} partial Optional. True when the read was narrowed to the objects that were named: the file set owns no folder then, for a realm that was read or one that was not. Default: false
 * @param {boolean} findRealmCollisions Optional. True when a realm whose folder is the folder of an earlier realm on a file system that ignores case or Unicode form (`Alpha` and `alpha`, or `alpha` and `/alpha`) is a finding of the kind `collision` for the later realm, which leaves nothing in the set, as the engine for a type with one object in every realm does it. Default: false, and the set is built with both realms, which the builder of file sets refuses by throwing
 * @param {ObjectSelector} select Optional. A selection, as {@link checkSelector} made it, applied to the list of every realm that was read (see {@link splitList}): only the selected objects have files and findings, and the findings that are about an object say its `name`. A realm that was read and has no object that the selection names by id or by name is one finding of the kind `unreadable` (`<realm folder>/<id>` for an id; the name, and no id, for a name; none for prefixes). The findings about a realm are kept as they are. A selection owns no folder, as a read that was narrowed (`partial`), and the entries of the overrides that matched no object are not reported, as the objects that were not selected did not look for them. Default: none, and nothing of this applies
 * @returns {PullResult} the file set of every realm that was read, and the findings
 */
export function splitRealmList(options: {
  answers: RealmAnswer[];
  specOf: RealmSpecOf;
  keepRev: boolean;
  keepModifiedProperties: boolean;
  overrides?: RealmOverrides;
  afterOverrides?: AfterOverrides;
  partial?: boolean;
  findRealmCollisions?: boolean;
  select?: ObjectSelector;
}): PullResult {
  const {
    answers,
    specOf,
    keepRev,
    keepModifiedProperties,
    overrides,
    afterOverrides,
    partial = false,
    findRealmCollisions = false,
  } = options;
  // a selection counts only when the options hold it themselves: a changed `Object.prototype` is none
  const select = selectionOf(options) as ObjectSelector | undefined;
  const files: VirtualFile[] = [];
  const ownedFolders: string[] = [];
  const findings: PullFinding[] = [];
  const matched = new Set<string>();
  const visited = new Set<string>();
  const folderOfVisited = new Map<string, string>();
  const firstOfFolder = new Map<string, string>();
  // one namer for the variables of the pull, so that two realms or groups never share one
  const names = createVariableNames();
  for (const answer of answers) {
    const realmFolder = realmFolderIfName(answer.realm);
    if (realmFolder === undefined) {
      findings.push({
        kind: 'refused',
        id: answer.realm,
        message: noFolderWords(answer.realm),
      });
      continue;
    }
    visited.add(answer.realm);
    folderOfVisited.set(answer.realm, realmFolder);
    // what an answer holds itself: a member that only a changed `Object.prototype` holds is no answer of a tenant
    if (Object.hasOwn(answer, 'error')) {
      findings.push({
        kind: 'unreadable',
        id: realmFolder,
        message: `the realm could not be read${statusWords((answer as { error: unknown }).error)}`,
      });
      continue;
    }
    const read = (answer as { read: RealmRead }).read;
    const offered = ownMemberOf(read, 'offered') !== false;
    if (!offered) {
      // an object that was asked for by id cannot exist in a realm that does not offer the type: that is a finding for the
      // object, and the realm is a notice only when nothing was asked for
      const asked = failuresOf(read);
      if (asked.length === 0) {
        findings.push({
          kind: 'notice',
          id: realmFolder,
          message: 'the realm does not offer this type of object',
        });
      }
      for (const failed of asked) {
        findings.push(failureFinding(failed, realmFolder));
      }
      continue;
    }
    if (findRealmCollisions) {
      // only a realm that leaves files or an owned folder can collide: one that failed or does not offer the type leaves none
      const key = sameOnAnyFileSystem(`realms/${realmFolder}`);
      const first = firstOfFolder.get(key);
      if (first !== undefined) {
        findings.push({
          kind: 'collision',
          id: realmFolder,
          firstId: first,
          message: 'another realm has the same file name',
        });
        continue;
      }
      firstOfFolder.set(key, realmFolder);
    }
    const { lists } = read as Extract<RealmRead, { lists: RealmObjects[] }>;
    let rules: SelectionRules | undefined;
    for (const list of lists) {
      for (const failed of failuresOf(list)) {
        findings.push(failureFinding(failed, realmFolder));
      }
      const spec = specOf({ realmFolder, group: list.group });
      rules = selectionRulesOf(spec);
      const result = splitList({
        ...spec,
        objects: list.objects,
        keepRev,
        keepModifiedProperties,
        overridesFor: (id) => overridesOf(overrides, answer.realm, id, matched),
        afterOverrides:
          afterOverrides &&
          (({ id, data }) =>
            afterOverrides({
              id,
              data,
              realm: realmFolder,
              group: list.group,
            })),
        select,
        realm: realmFolder,
        objectGroup: list.group,
        names,
      });
      files.push(...result.fileSet.files);
      ownedFolders.push(...result.fileSet.ownedFolders);
      findings.push(
        ...result.findings.map((finding) =>
          inRealmFinding(finding, realmFolder)
        )
      );
    }
    for (const failed of failuresOf(read)) {
      findings.push(failureFinding(failed, realmFolder));
    }
    // a realm that was read and holds no object that the selection names is told so; the realms that were not read have said why
    if (select !== undefined) {
      const missing = notFoundInRealm(
        select,
        realmFolder,
        lists.flatMap((list) => list.objects),
        rules
      );
      if (missing) findings.push(missing);
    }
  }
  for (const { realm: entryRealm, id } of select === undefined
    ? unmatchedOverrides(overrides, matched, visited)
    : []) {
    findings.push({
      kind: 'notice',
      id: `${folderOfVisited.get(entryRealm)}/${id}`,
      message:
        'this entry of the overrides matched no object, so its overrides were not applied',
    });
  }
  // a read that was narrowed to the objects that were named cannot say what the tenant no longer has: it owns no folder, so that a
  // caller that cleans owned folders removes nothing that the selection did not name
  return {
    fileSet: buildFileSet({
      files,
      ownedFolders: partial || select !== undefined ? [] : ownedFolders,
    }),
    findings,
  };
}

/**
 * Pull the objects of a type that has a list of objects in every realm, and split them (see {@link splitRealmList}): read what the
 * type reads in each realm that is visited, with the state set to the realm and put back afterwards, even when the read throws.
 * - The realms are the realm that was asked for, or the realms of the type's selection (`selectedRealms`), or every realm of the
 *   deployment (`realmNames`, which is called only when it is needed: the engine reads no tenant).
 * - The root realm of a Cloud deployment is never visited: when it was asked for, the answer is one finding of the kind `notice`
 *   and an empty set, and no request; when it came from the list of realms, it is left out.
 * - A realm that is not a name reaches no request. A realm whose read throws is the finding of that realm, and the other realms
 *   are still read. A list of realms that cannot be read is one finding of the kind `unreadable` that names the list (`realms`),
 *   with the status and nothing else of the request, and an empty set.
 * @param {string} realm Optional. The one realm to pull; none, or the default key, means every realm
 * @param {string[]} selectedRealms Optional. The realms that a selection names, which are visited instead of every realm of the deployment when no one realm was asked for
 * @param {() => Promise<string[]>} realmNames gives the names of every realm of the deployment; it is called only when no realm was asked for and none is selected
 * @param {(realm: string) => Promise<RealmRead>} readRealm reads what the type reads in a realm, with the state set to the realm
 * @param {RealmSpecOf} specOf tells the engine the folder of a list in a realm
 * @param {boolean} keepRev true if the files keep the `_rev` keys
 * @param {boolean} keepModifiedProperties true if the files keep the modified properties
 * @param {RealmOverrides} overrides Optional. The overrides, for each realm
 * @param {AfterOverrides} afterOverrides Optional. A step after the overrides of an object are merged in, which says what it did (see {@link splitList})
 * @param {boolean} partial Optional. True when the read was narrowed to the objects that were named (a selection): the file set owns no folder then (see {@link splitRealmList}). Default: false
 * @param {boolean} findRealmCollisions Optional. True when two realms whose folders are one folder on a file system that ignores case or Unicode form are a finding of the kind `collision` and not a failure of the pull (see {@link splitRealmList}). Default: false
 * @param {ObjectSelector} select Optional. A selection of the objects to put into the file set (see {@link splitRealmList}). It is checked first, with {@link checkSelector}: a selection that is refused is one finding of the kind `refused`, an empty file set and no request, before the root realm of a Cloud deployment or any other realm is looked at. The reads are the reads of a pull of every object, and the realms are visited as they are for it. Default: none, and the pull is the pull of every object
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set of every realm that was read, and the findings
 */
export async function readAndSplitRealmList(options: {
  realm?: string;
  selectedRealms?: string[];
  realmNames: () => Promise<string[]>;
  readRealm: (realm: string) => Promise<RealmRead>;
  specOf: RealmSpecOf;
  keepRev: boolean;
  keepModifiedProperties: boolean;
  overrides?: RealmOverrides;
  afterOverrides?: AfterOverrides;
  partial?: boolean;
  findRealmCollisions?: boolean;
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const {
    realm,
    selectedRealms,
    realmNames,
    readRealm,
    specOf,
    keepRev,
    keepModifiedProperties,
    overrides,
    afterOverrides,
    partial = false,
    findRealmCollisions = false,
    state,
  } = options;
  // the selection is checked first: one that is refused is the whole answer
  const { selector, refused } = selectionOfPull(options);
  if (refused !== undefined) return refused;
  if (isCloudRootRealm({ realm, state })) {
    return {
      fileSet: buildFileSet({ files: [], ownedFolders: [] }),
      findings: [
        {
          kind: 'notice',
          id: 'root',
          message:
            'the root realm of a Cloud deployment has no objects of this type',
        },
      ],
    };
  }
  const answers: RealmAnswer[] = [];
  let visits: string[];
  try {
    visits = await realmsToVisit({
      realm,
      realmNames: async () => selectedRealms ?? (await realmNames()),
      state,
    });
  } catch (error) {
    // the list of realms is the one read that no realm can stand for: the finding names the list, and nothing was read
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
  for (const visit of visits) {
    // a realm that is not a name is not read: the split says so
    if (realmFolderIfName(visit) === undefined) {
      answers.push({ realm: visit, error: undefined });
      continue;
    }
    try {
      answers.push({
        realm: visit,
        read: await inRealm({
          realm: visit,
          state,
          work: () => readRealm(visit),
        }),
      });
    } catch (error) {
      answers.push({ realm: visit, error });
    }
  }
  return splitRealmList({
    answers,
    specOf,
    keepRev,
    keepModifiedProperties,
    overrides,
    afterOverrides,
    partial,
    findRealmCollisions,
    select: selector,
  });
}

/**
 * An error as a caller of a push may keep it, without the request that failed. The error of a failed request holds the request:
 * its body and its headers (the bearer token), and the body of a write of an object that can hold a key set holds the key set,
 * which the error view redacts by the name of a member and not by what a string holds. A copy is made of the chain, and the
 * object that was passed in is not changed:
 * - A `FrodoError` keeps its message, its code and its transaction id and holds the copies of its errors. It keeps its `httpStatus`
 *   when that is a number, also when somebody set it by hand (the copy of a `FrodoError` that was built over an error of axios
 *   has it from the answer), and not when it is anything else. Its other `http*` fields are made from the copy of the first error
 *   that it holds, so they hold nothing of an answer unless that error is an error of axios.
 * - The error of a request keeps its name, message and code, its status, the method and the url of the request, the answer of the
 *   server (its status, its text and its body, which is the server's and not ours) and the two facts that the library attaches to
 *   a failure of the network (the proxy that failed, why a name did not resolve), and nothing else. The error of a request is
 *   every error that axios made, which is told by `isAxiosError` and not by the name: a failure with no answer (the connection
 *   was refused, the name did not resolve, the connection was reset) has the name of the error of the system that axios wrapped,
 *   and holds the request and the headers all the same.
 * - An `AggregateError` is copied with the copies of its errors.
 * - Any other error, whatever class it is and whatever it holds, is copied as a plain `Error` that holds only its name, message,
 *   stack, code (a text or a number), status (a number: its `status`, its `statusCode` or the status of its `response`) and
 *   transaction id (a text). That covers an error from a reader that is not the library's own: the error of an HTTP client, an
 *   error with a `config`, a `request` or a `response`, an error with a `cause`.
 *
 * No copy holds the `cause` of an error: the cause of an error is the error that made it, which holds its request in turn. A
 * value that is not an error is given as an error with the text of the value (the text that `String` gives, or a sentence when the
 * value cannot be written as text). Beyond twelve errors deep, and for an error that holds itself, the error is copied without the
 * errors that it holds. An error that cannot be read, because a getter throws, is copied with what can be read.
 *
 * The work is bounded, so that a hostile error cannot hold a push for ever: a list of errors (the `errors` of an `AggregateError`,
 * the `originalErrors` of a `FrodoError`) is copied up to its first 1000 errors, and one call copies at most 10000 members of lists
 * in all (the copy also holds the errors themselves and the errors that say how many are left out, so it can hold a few more than
 * 10000 errors). The members that are left out are replaced by one last error in the copy of the list, which says how many are not
 * copied. A member of a list that cannot be read is an error that says so, and so is a hole of a list (an error with the text
 * `undefined`). This function does not throw, and it returns for any error that holds a fixed set of members. An error that makes
 * new errors every time one of its members is read is cut off by the limit of 10000.
 * @param {unknown} error what the write or the read threw
 * @param {number} depth how deep in the chain the error is, for the recursion
 * @returns {Error} the copy
 */
export function withoutRequest(error: unknown, depth = 0): Error {
  return copyWithoutRequest(error, depth, {
    made: new Map(),
    open: new Set(),
    left: ERROR_COPY_BUDGET,
  });
}

/** How many errors deep `withoutRequest` follows the errors that an error holds. */
const ERROR_COPY_DEPTH = 12;

/** How many errors of one list (the `errors` of an `AggregateError`, the `originalErrors` of a `FrodoError`) `withoutRequest` copies. */
const ERROR_COPY_MEMBERS = 1000;

/** How many members of lists one call of `withoutRequest` copies in all (the errors that say what is left out are not counted). */
const ERROR_COPY_BUDGET = 10000;

/** What the copy of a list says in place of a member that cannot be read. */
const UNREADABLE_MEMBER = 'An error of the list could not be read';

/** What `withoutRequest` says when a value that is not an error was thrown and cannot be written as text. */
const UNREADABLE_THROWN_VALUE =
  'A value that is not an error was thrown, and it cannot be written as text';

/**
 * What one call of `withoutRequest` keeps: the copies that it has made, the errors that it is in the middle of copying, and how
 * many more errors of lists it may copy.
 */
type ErrorCopies = {
  made: Map<Error, Error>;
  open: Set<Error>;
  left: number;
};

/** A member of an object, or nothing when reading it throws (a getter, a revoked proxy). */
function memberOf(holder: unknown, name: string): unknown {
  if (typeof holder !== 'object' || holder === null) return undefined;
  try {
    return Reflect.get(holder, name);
  } catch {
    return undefined;
  }
}

/** Whether a value is an error; a value whose class cannot be told (a revoked proxy) is not. */
function isErrorValue(value: unknown): value is Error {
  try {
    return value instanceof Error;
  } catch {
    return false;
  }
}

/** The text of a thrown value that is not an error, or a sentence when the value cannot be written as text. */
function textOfThrown(value: unknown): string {
  try {
    return String(value);
  } catch {
    return UNREADABLE_THROWN_VALUE;
  }
}

/**
 * The copies of the errors of a list, for the `errors` of an `AggregateError` and the `originalErrors` of a `FrodoError`. Only the
 * first indexes of the list are read, so that a list that claims a length of billions (a sparse array) costs no more than a short
 * one. When errors are left out (more than the limit of a list, or the call has used its budget), the copy ends with one error that
 * says how many. What is not a list is no errors.
 */
function copiesOfList(
  list: unknown,
  depth: number,
  copies: ErrorCopies
): Error[] {
  if (!Array.isArray(list)) return [];
  const length = memberOf(list, 'length');
  const size = typeof length === 'number' && length > 0 ? length : 0;
  const result: Error[] = [];
  let index = 0;
  while (
    index < size &&
    result.length < ERROR_COPY_MEMBERS &&
    copies.left > 0
  ) {
    copies.left -= 1;
    let member: unknown;
    try {
      member = Reflect.get(list, index);
    } catch {
      result.push(new Error(UNREADABLE_MEMBER));
      index += 1;
      continue;
    }
    result.push(copyWithoutRequest(member, depth + 1, copies));
    index += 1;
  }
  if (index < size) {
    const left = size - index;
    result.push(
      new Error(
        left === 1
          ? 'One more error was not copied'
          : `${left} more errors were not copied`
      )
    );
  }
  return result;
}

/**
 * A copy of an error that holds only what an allow list names: its name, message, stack, code (a text or a number), status (a
 * number: its `status`, its `statusCode` or the status of its `response`) and the transaction id (a text). Whatever else the error
 * holds (its `config`, `request`, `response`, `cause`, headers, body, parameters) is not looked at. A member that cannot be read is
 * left out, and no constructor of the error is called.
 */
function allowedOf(error: Error, members?: Error[]): Error {
  const message = memberOf(error, 'message');
  const copy =
    members === undefined
      ? new Error(typeof message === 'string' ? message : '')
      : new AggregateError(members, typeof message === 'string' ? message : '');
  const name = memberOf(error, 'name');
  if (typeof name === 'string') copy.name = name;
  const stack = memberOf(error, 'stack');
  if (typeof stack === 'string') copy.stack = stack;
  const code = memberOf(error, 'code');
  if (typeof code === 'string' || typeof code === 'number') {
    Object.assign(copy, { code });
  }
  const status = [
    memberOf(error, 'status'),
    memberOf(error, 'statusCode'),
    memberOf(memberOf(error, 'response'), 'status'),
  ].find((found) => typeof found === 'number');
  if (status !== undefined) Object.assign(copy, { status });
  const transactionId = memberOf(error, 'httpTransactionId');
  if (typeof transactionId === 'string') {
    Object.assign(copy, { httpTransactionId: transactionId });
  }
  return copy;
}

/**
 * The copy of one value that was thrown: a value that is not an error is an error with its text, an error that is already copied
 * in this call is the same copy, and an error that is too deep or holds itself is copied without the errors it holds. The copy of
 * an error that cannot be copied, because a member throws, is the allow-list copy of what can be read.
 */
function copyWithoutRequest(
  error: unknown,
  depth: number,
  copies: ErrorCopies
): Error {
  if (!isErrorValue(error)) return new Error(textOfThrown(error));
  const original = error as Error;
  const made = copies.made.get(original);
  if (made !== undefined) return made;
  // too deep, or an error that holds itself: the error is kept without the errors that it holds
  if (depth > ERROR_COPY_DEPTH || copies.open.has(original)) {
    return allowedOf(original);
  }
  copies.open.add(original);
  try {
    const copy = copyOfOne(original, depth, copies);
    copies.made.set(original, copy);
    return copy;
  } catch {
    return allowedOf(original);
  } finally {
    copies.open.delete(original);
  }
}

/** The copy of one error by its class: a `FrodoError`, an `AggregateError`, the error of axios, or any other error. */
function copyOfOne(error: Error, depth: number, copies: ErrorCopies): Error {
  if (error instanceof FrodoError) {
    const originals = copiesOfList(error.originalErrors, depth, copies);
    const copy = new FrodoError(
      error.message,
      originals.length > 0 ? originals : undefined,
      error.code
    );
    copy.stack = error.stack;
    if (error.httpTransactionId !== undefined) {
      copy.httpTransactionId = error.httpTransactionId;
    }
    // the status of the answer was found in the error that was wrapped, and that error is a copy now that holds no answer
    if (
      typeof error.httpStatus === 'number' &&
      typeof copy.httpStatus !== 'number'
    ) {
      copy.httpStatus = error.httpStatus;
    }
    return copy;
  }
  if (error instanceof AggregateError) {
    return allowedOf(
      error,
      copiesOfList(memberOf(error, 'errors'), depth, copies)
    );
  }
  const request = error as Error & {
    isAxiosError?: boolean;
    config?: { url?: string; method?: string };
    response?: {
      status?: number;
      statusText?: string;
      data?: unknown;
      headers?: unknown;
    };
    status?: number;
    code?: string;
    proxyFailure?: unknown;
    nameResolutionDiagnosis?: unknown;
  };
  if (error.name !== 'AxiosError' && request.isAxiosError !== true) {
    return allowedOf(error);
  }
  const config = {
    url: request.config?.url,
    method: request.config?.method,
    headers: {},
  };
  const copy = Object.assign(new Error(error.message), {
    name: error.name,
    isAxiosError: true,
    code: request.code,
    status: request.status ?? request.response?.status,
    config,
    response: request.response && {
      status: request.response.status,
      statusText: request.response.statusText,
      // the copy has no request any more, so its answer is the one that a message may say
      data: answerBodyOf(error),
      headers: request.response.headers,
      config,
    },
  });
  // the two facts that the library attaches to a failure of the network: they hold no credential (the proxy without its user info,
  // a sentence), and the message of a failed request prints them
  for (const fact of ['proxyFailure', 'nameResolutionDiagnosis'] as const) {
    if (request[fact] !== undefined) {
      Object.assign(copy, { [fact]: request[fact] });
    }
  }
  copy.stack = error.stack;
  return copy;
}

/**
 * The files of one realm of a file set, read for a push or a merge.
 * @property {string} realm the realm, as the state names it
 * @property {string} realmFolder Optional. The folder of the realm below `realms`; not there when the realm is not a name
 * @property {{ group?: string; reads: ListRead[] }[]} lists the files of each list of the realm, in the order of their paths
 * @property {FrodoError} error Optional. Why the realm could not be read as a whole: it is not a name, or the reader cannot list a folder
 */
export type RealmFiles = {
  realm: string;
  realmFolder?: string;
  lists: { group?: string; reads: ListRead[] }[];
  error?: FrodoError;
};

/**
 * What a type tells the engine about where its files are, for a merge and a push.
 * @property {FileSetReader} reader the reader of the file set
 * @property {string} realm Optional. The one realm to read; none, or the default key, means every realm that the file set has a folder for
 * @property {RealmSpecOf} specOf tells the engine the folder of a list in a realm
 * @property {(parameters: { realmFolder: string; reader: FileSetReader }) => Promise<string[]>} groupsOf Optional. The groups of the objects that the realm holds folders for, when it holds several (the folders of the files are `specOf` of each). Default: one folder, with no group
 * @property {FillValuesOf} fillValuesOf Optional. A step before the placeholders of a file are filled (see {@link mergeList})
 * @property {ObjectSelector} select Optional. A selection of the objects to push (see {@link mergeRealmList}). It is checked before the realms are listed or a file is read. Default: none, and every file is used
 * @property {State} state the state
 */
export type RealmFolders = {
  reader: FileSetReader;
  realm?: string;
  specOf: RealmSpecOf;
  groupsOf?: (parameters: {
    realmFolder: string;
    reader: FileSetReader;
  }) => Promise<string[]>;
  fillValuesOf?: FillValuesOf;
  select?: ObjectSelector;
  state: State;
};

/**
 * The order in which a push visits the realms that a file set has folders for, when it was not asked for one realm: `realm-name`
 * is the order of the names of the realms (`/`, the root realm, comes first, as its folder is named `root`), and `folder-name` is
 * the order of the names of the folders below `realms` (`alpha`, `bravo`, `root`).
 */
export type RealmOrder = 'realm-name' | 'folder-name';

/**
 * The order that a caller asked for. It counts only as a plain value of the options themselves (a changed `Object.prototype` is
 * none, and a getter is never called), and is one of the two orders or left out.
 * @param {object} options the options that the caller gave
 * @returns {RealmOrder | undefined} the order, or undefined when the options hold none of their own, or hold `undefined`
 * @throws {FrodoError} if the options hold an order that is none of the two, or one that is not a plain value; the message holds nothing of what the caller gave
 */
export function realmOrderOf(options: object): RealmOrder | undefined {
  const held = ownPlainMember(options, 'realmOrder');
  if (held === undefined) return undefined;
  if (held !== null) {
    if (held.value === undefined) return undefined;
    if (held.value === 'realm-name' || held.value === 'folder-name') {
      return held.value;
    }
  }
  throw new FrodoError(
    'The order of the realms is not one of realm-name and folder-name.'
  );
}

/** The folders that a file set holds in the folder of a realm, one for each kind of type: any other folder there may be a sub-realm. */
const FOLDERS_OF_A_REALM: ReadonlySet<string> = new Set([
  'applications',
  'authorization',
  'journeys',
  'password-policy',
  'realm-config',
  'scripts',
  'secret-mappings',
  'services',
  'themes',
]);

/** How many names below a realm of the root realm a sub-realm is looked for. */
const SUB_REALM_DEPTH = 8;

/**
 * Whether a deployment can have sub-realms: PingOne Advanced Identity Cloud has none. A state that does not say its deployment
 * type may.
 * @param {State} state Optional. The state
 * @returns {boolean} false for a Cloud deployment
 */
export function mayHaveSubRealms(state?: State): boolean {
  return state?.getDeploymentType() !== Constants.CLOUD_DEPLOYMENT_TYPE_KEY;
}

/**
 * Why a type that keeps one thing for each realm under the name of the realm does not handle a sub-realm: another realm can have
 * the same name. A Cloud deployment has no sub-realm, so a read there takes a realm written as a path as it is; a write leaves
 * the state out, because what it writes under the name of such a path would reach another realm there too.
 * @param {string} realm the realm
 * @param {string} what the type, in the words of the sentence
 * @param {State} state Optional. The state, which knows the deployment type; leave it out for a rule that holds on every deployment
 * @returns {string | undefined} the sentence, or undefined for a realm that is no sub-realm
 */
export function subRealmRefusal(
  realm: string,
  what: string,
  state?: State
): string | undefined {
  return mayHaveSubRealms(state) && namesOfRealm(realm).length > 1
    ? `${what} of a sub-realm are not supported, only those of the root realm and of the realms directly below it`
    : undefined;
}

/**
 * Whether a file set has a folder, or something in its place that cannot be listed.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} folder the folder
 * @returns {Promise<boolean>} true if the folder is there or cannot be listed
 */
export async function holdsFolder(
  reader: FileSetReader,
  folder: string
): Promise<boolean> {
  try {
    return (await listFolderAsSpelled(reader, folder)) !== undefined;
  } catch {
    return true;
  }
}

/**
 * The folders of the sub-realms at and below a folder of a realm: a folder below the folder of a realm that is not the folder of a
 * type and holds one is the folder of a sub-realm. A folder that cannot be listed has none here; the realm that it is below is
 * listed all the same, and the read of its files says what is wrong with it. A reader may list a link to a folder as a folder, so
 * a folder that lists what the folder around it lists is taken for a link to it, and a name that was passed on the way down is not
 * entered again.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} folder the folder, below `realms`
 * @param {number} depth how many names the folder is below a realm of the root realm
 * @param {string} around Optional. What the folder around it lists, as one text
 * @returns {Promise<string[]>} the folders of the sub-realms, below `realms`
 */
async function subRealmFolders(
  reader: FileSetReader,
  folder: string,
  depth: number,
  around?: string
): Promise<string[]> {
  let entries: Awaited<ReturnType<FileSetReader['listDirectory']>>;
  try {
    entries = await reader.listDirectory(`realms/${folder}`);
  } catch {
    return [];
  }
  const names = (entries ?? [])
    .filter((entry) => entry.isDirectory)
    .map((entry) => entry.name);
  const listed = JSON.stringify([...names].sort(compareOrdinal));
  if (listed === around) return [];
  const found =
    depth > 0 && names.some((name) => FOLDERS_OF_A_REALM.has(name))
      ? [folder]
      : [];
  if (depth === SUB_REALM_DEPTH) return found;
  const passed = folder.split('/');
  for (const name of names) {
    if (FOLDERS_OF_A_REALM.has(name) || passed.includes(name)) continue;
    found.push(
      ...(await subRealmFolders(reader, `${folder}/${name}`, depth + 1, listed))
    );
  }
  return found;
}

/**
 * The realms that a file set has folders for: the folders below `realms`, as realms, and the folders of their sub-realms
 * (`realms/parent/child` is the realm `parent/child`; a Cloud deployment has none, so they are not looked for when the state says
 * it is one), in the order of their names (the root realm
 * first) or, when the order says `folder-name`, in the order of the names of their folders. Both orders are ordinal.
 * @param {FileSetReader} reader the reader of the file set
 * @param {RealmOrder} order Optional. How the realms are ordered (see {@link RealmOrder}). Default: `realm-name`
 * @param {State} state Optional. The state, which knows the deployment type
 * @returns {Promise<string[]>} the realms
 * @throws {Error} if the reader cannot list the folder `realms`: the error of the reader, as a copy without the request that failed (`withoutRequest`)
 */
export async function realmsOfTree(
  reader: FileSetReader,
  order: RealmOrder = 'realm-name',
  state?: State
): Promise<string[]> {
  let entries: Awaited<ReturnType<FileSetReader['listDirectory']>>;
  try {
    entries = await reader.listDirectory('realms');
  } catch (error) {
    // the error of a reader on a remote store holds its request, with its headers (a bearer token) and its body
    throw withoutRequest(error);
  }
  const folders = (entries ?? [])
    .filter((entry) => entry.isDirectory)
    .map((entry) => entry.name);
  // the folders below the folder of the root realm are no sub-realms: the realms below the root realm are beside it
  const parents = mayHaveSubRealms(state)
    ? folders.filter((name) => name !== 'root')
    : [];
  for (const folder of parents) {
    folders.push(...(await subRealmFolders(reader, folder, 0)));
  }
  return order === 'folder-name'
    ? folders.sort(compareOrdinal).map(realmOfDir)
    : folders.map(realmOfDir).sort(compareOrdinal);
}

/**
 * Refuse the later of two files of one folder whose ids differ only in case. The servers of these types hold one object for ids
 * that differ only in case, so two such files would be two writes to one object, the second over the first, and a person who
 * wrote both has made a mistake that a push must not hide. The files are taken in the order of their paths: the first keeps its
 * place, and each later one becomes a result with an error that names the path of the first (and its own), never an id. A file
 * that could not be used is left as it is.
 * @param {ListRead[]} reads the files of a folder, in the order of their paths
 * @param {boolean} selecting true when the files are those of a selection: the failure of a file is then about an object that was selected (`selected`). Default: false
 * @returns {ListRead[]} the same results, with the later of two files of one id in different case replaced by a failure
 */
function refuseIdsOfOneCase(reads: ListRead[], selecting = false): ListRead[] {
  const first = new Map<string, string>();
  return reads.map((read) => {
    if (read.error || !read.object) return read;
    const key = read.id.toLowerCase();
    const earlier = first.get(key);
    if (earlier === undefined) {
      first.set(key, read.path);
      return read;
    }
    return {
      id: read.path,
      path: read.path,
      error: new FrodoError(
        `The file ${read.path} holds an _id that differs from the _id of the file ${earlier} only in case, which the server takes for one object: the file is not pushed.`
      ),
      ...(selecting ? { selected: true } : {}),
    };
  });
}

/**
 * Merge a file set back, realm by realm: for each realm that is visited, the files of every list that the realm has a folder
 * for, read as {@link mergeList} reads them (the id of an object is the `_id` that its file holds, a file that cannot be used is a
 * result of its own with its error). Pure but for what the reader reads: only the folders of the lists are listed, and only their
 * `.json` files are read.
 * - The realms are the realm that was asked for, or the folders below `realms`. The root realm of a Cloud deployment is never
 *   visited, and gives nothing.
 * - A realm that is not a name or a path of names reaches nothing: its result has the error. A realm whose folder the reader
 *   cannot list is a result with the error, and the other realms are still read.
 * - Given a selection, every file of a realm is listed and read as it is without one, and only the files of the selected objects
 *   are used (see {@link mergeList}): the texts that a file refers to are read only for those. A file that cannot be used is
 *   left as it is, with its error, unless the object that was selected is in another file of the realm (a file of it that failed
 *   is not that one: its error is about the object), and then it has `skipped`. A realm in which no file holds the object that
 *   an id or a name selects, and none failed, is a result with an error, which says so; a selection by prefix has none.
 * @param {RealmFolders} folders where the files are
 * @returns {Promise<RealmFiles[]>} one result for each realm that was visited
 * @throws {FrodoError} if the reader cannot list the folder `realms`, or the selection is refused (it is checked before anything is listed or read; see {@link checkSelector})
 */
export async function mergeRealmList(
  options: RealmFolders
): Promise<RealmFiles[]> {
  const { reader, realm, specOf, groupsOf, fillValuesOf, state } = options;
  // a selection counts only when the options hold it themselves: a changed `Object.prototype` is none
  const select = selectionOf(options) as ObjectSelector | undefined;
  const selector = select === undefined ? undefined : selectorOrThrow(select);
  const results: RealmFiles[] = [];
  for (const visit of await realmsToVisit({
    realm,
    realmNames: () => realmsOfTree(reader, 'realm-name', state),
    state,
  })) {
    const realmFolder = realmFolderIfName(visit);
    if (realmFolder === undefined) {
      results.push({
        realm: visit,
        lists: [],
        error: new FrodoError(noFolderSentence(visit)),
      });
      continue;
    }
    try {
      const groups = groupsOf
        ? await groupsOf({ realmFolder, reader })
        : [undefined];
      const lists: RealmFiles['lists'] = [];
      for (const group of groups) {
        let reads: ListRead[];
        let folder =
          group === undefined ? realmFolder : `${realmFolder}/${group}`;
        try {
          const spec = specOf({ realmFolder, group });
          folder = spec.folder;
          reads = refuseIdsOfOneCase(
            await mergeList({
              ...spec,
              reader,
              state,
              fillValuesOf,
              select: selector,
            }),
            selector !== undefined
          );
        } catch (error) {
          // a folder that is not a folder of the type, or cannot be listed, is one failed result of its own (its path, the cause
          // under it): the other folders of the realm are still read
          reads = [
            {
              id: folder,
              path: folder,
              error: new FrodoError(
                `Error reading the folder ${folder}`,
                error
              ),
            },
          ];
        }
        lists.push({ group, reads });
      }
      if (selector !== undefined) {
        const why = settleSelectionOfRealm(lists, selector);
        if (why !== undefined) {
          results.push({ realm: visit, realmFolder, lists, error: why });
          continue;
        }
      }
      results.push({ realm: visit, realmFolder, lists });
    } catch (error) {
      results.push({
        realm: visit,
        realmFolder,
        lists: [],
        error: new FrodoError(
          `Error reading the files of the realm ${realmFolder}`,
          error
        ),
      });
    }
  }
  return results;
}

/**
 * Push the objects of a type that has a list of objects in every realm: merge the files with {@link mergeRealmList}, then write
 * each object with the state set to its realm (put back afterwards). The rules of a list are those of {@link mergeAndWriteList}:
 * whatever fails for an object is the error of its outcome and the others are written, and an object is written in the order of
 * the ids of its list. Lists are written one after the other, in the order that `groupsOf` gave them.
 * - The id of an outcome is `<realm folder>/<id>`; for a file that could not be used it is the path of the file; for a realm that
 *   failed as a whole (it is not a name, the reader cannot list a folder, the check whether it offers the type failed) it is the
 *   realm folder, or the realm when it is not a name.
 * - A realm that does not offer the type (`isOffered`) receives none of its files: one outcome for the realm, with `skipped` and no
 *   error, says so, and the files that could not be used are still outcomes with their error. The question is asked with the
 *   state set to the realm, and only when the realm has a file that can be used.
 * - Two files of one folder whose ids differ only in case are not both pushed: the later one fails with an error that names the
 *   earlier file.
 * - An error of a write is given back as a copy without the request that failed (`withoutRequest`).
 * - Before an object is written it is checked for the ESVs that it names (see {@link assertEsvPlaceholdersInDataBeforeWrite}), with
 *   the state set to the realm: an object that names an ESV that the tenant does not hold, or that cannot be checked, is the error
 *   of its outcome (a copy without the request that failed), and no write is sent for it. An object that names none sends no
 *   request for the check. The members that the list says its write checks itself (`esvCheckedByWrite` of the companions of
 *   the spec of its folder) are left out of that check, and so is every member when the companions say `esvCheckedByWriteOnly`.
 * - Given a selection (`select` of the folders, see {@link mergeRealmList}), only the files of the selected objects are pushed,
 *   and nothing else is checked or written: a file of another object has no outcome, and its text is not read. The selected
 *   objects go through the same steps as without a selection, in the same order, with the same check of the ESVs that each
 *   names before its write. A file that cannot be used has its error as its outcome, unless the selected object was found in
 *   another file of its realm: then its outcome is `skipped` and has no error. A realm in which no file holds the object that
 *   an id or a name selects, and none failed, has one outcome with an error, with the realm folder for its id. A selection that
 *   is refused throws before anything is listed or read.
 * - `beforeWrites` is asked once for each realm that offers the type and has a file that can be used, with the state set to the
 *   realm, after the question about the type and before the first write, with the objects of those files (in the order of the
 *   writes). A type that needs something of all the files of a realm at once (the ids of the names that all its files use) finds it
 *   there with one request, instead of one for each file. What it throws is not an outcome: the writes go on as if it had done
 *   nothing, so the hook keeps for itself what it could not do.
 * @param {RealmFolders} folders where the files are
 * @param {() => Promise<boolean>} isOffered Optional. Whether the realm offers the type. Default: every realm offers it
 * @param {(parameters: { realm: string; objects: { group?: string; id: string; object: Record<string, unknown> }[] }) => Promise<void>} beforeWrites Optional. A step before the writes of a realm (see above). Default: none
 * @param {(parameters: { realm: string; group?: string; id: string; object: Record<string, unknown> }) => Promise<R>} write writes one object to the tenant, with the state set to its realm
 * @returns {Promise<PushOutcome[]>} the outcomes, realm by realm
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergeAndWriteRealmList<R>({
  isOffered,
  beforeWrites,
  write,
  ...folders
}: RealmFolders & {
  isOffered?: () => Promise<boolean>;
  beforeWrites?: (parameters: {
    realm: string;
    objects: {
      group?: string;
      id: string;
      object: Record<string, unknown>;
    }[];
  }) => Promise<void>;
  write: (parameters: {
    realm: string;
    group?: string;
    id: string;
    object: Record<string, unknown>;
  }) => Promise<R>;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(folders.state);
  const outcomes: PushOutcome[] = [];
  for (const files of await mergeRealmList(folders)) {
    const { realm, realmFolder } = files;
    if (files.error) {
      outcomes.push({ id: realmFolder ?? realm, error: files.error });
      continue;
    }
    const reads = files.lists.flatMap(({ group, reads: list }) =>
      [...list]
        .sort((a, b) => compareOrdinal(a.id, b.id))
        .map((read) => ({ group, read }))
    );
    const failures: PushOutcome[] = [];
    let offered = true;
    let skipped = false;
    if (isOffered && reads.some(({ read }) => !read.error)) {
      try {
        offered = await inRealm({
          realm,
          state: folders.state,
          work: isOffered,
        });
        skipped = !offered;
      } catch (error) {
        offered = false;
        failures.push({
          id: realmFolder as string,
          // the request that failed holds its headers, which hold the bearer token: the outcome keeps a copy of the error without it
          error: new FrodoError(
            `Error finding out whether the realm ${realmFolder} offers this type`,
            withoutRequest(error)
          ),
        });
      }
    }
    outcomes.push(
      ...(await inRealm({
        realm,
        state: folders.state,
        work: async () => {
          const usable = reads
            .filter(({ read }) => !read.error)
            .map(({ group, read }) => ({
              group,
              id: read.id,
              object: read.object as Record<string, unknown>,
            }));
          if (offered && beforeWrites && usable.length > 0) {
            try {
              await beforeWrites({ realm, objects: usable });
            } catch {
              // the step keeps for itself what it could not do: the writes go on
            }
          }
          // a file that is left alone has its outcome here, among the others in the order of the ids, and nothing is done for it
          const considered = reads.filter(({ read }) => offered || read.error);
          const ran = await runPerObject({
            objects: considered
              .filter(({ read }) => skippedOf(read) === undefined)
              .map(({ group, read }) => ({
                id: read.object ? `${realmFolder}/${read.id}` : read.path,
                group,
                read,
              })),
            work: async ({ object }) => {
              if (object.read.error) throw object.read.error;
              try {
                await assertEsvPlaceholdersInDataBeforeWrite({
                  data: dataToCheckForEsvs(
                    object.read.object as Record<string, unknown>,
                    // the members whose text the write checks as script text are not checked twice, and a type may say that no other member is checked
                    folders.specOf({
                      realmFolder: realmFolder as string,
                      group: object.group,
                    }).companions
                  ),
                  fromFiles: true,
                  state: folders.state,
                });
                return await write({
                  realm,
                  group: object.group,
                  id: object.read.id,
                  object: object.read.object as Record<string, unknown>,
                });
              } catch (error) {
                // the request that failed holds the body of the write, which can hold a key set from a variable
                throw withoutRequest(error);
              }
            },
          });
          let next = 0;
          return considered.map(({ read }) => {
            const skipped = skippedOf(read);
            return skipped === undefined
              ? ran[next++]
              : { id: read.path, skipped };
          });
        },
      })),
      ...failures,
      // the files of a realm that does not offer the type are not sent: one outcome for the realm says so, and it is no failure
      ...(skipped
        ? [
            {
              id: realmFolder as string,
              skipped: 'the realm does not offer this type of object',
            },
          ]
        : [])
    );
  }
  return outcomes;
}
