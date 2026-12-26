import { type State } from '../../shared/State';
import { withTrailingNewline } from '../../utils/ExportFileFormatUtils';
import {
  assertFileSetPath,
  isOneSafeSegment,
  nameInFolder,
  nameInStem,
  referencedFilePath,
  sameOnAnyFileSystem,
  shownInMessage,
} from '../../utils/FileSetPathUtils';
import {
  buildFileSet,
  compareOrdinal,
  type FileSetReader,
  type VirtualFile,
} from '../../utils/FileSetUtils';
import { createVariableNames } from '../../utils/secrets/PullRule';
import { type ReferenceNamer } from '../../utils/secrets/ReplaceSecrets';
import { FrodoError } from '../FrodoError';
import {
  type ConfigTypeDescriptor,
  type ObjectSelector,
  type PullFinding,
  type PullResult,
  type PushOutcome,
} from '../OpsTypes';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  noteEsvNamesWrittenInFile,
  resetEsvNamesWrittenInFiles,
} from './EsvPlaceholderPrecondition';
import {
  assertBounded,
  assignFileNames,
  fileOfObject,
  isSelected,
  listFolderAsSpelled,
  ownMemberOf,
  ownNameOf,
  parseAsWritten,
  readFileSetJson,
  refusalOfListId,
  runPerObject,
  selectionNameOf,
  selectionOf,
  selectionRulesOf,
  settleListSelection,
  skippedOf,
  withoutMembers,
  withoutRequest,
  type SelectionRules,
} from './FileSetEngine';
import { assertSecretsStayInObject, SecretRefusal } from './SecretRuleStep';

/**
 * The parts of a pull to a file set and a push from one for a type whose objects each have a folder of their own: the folder
 * holds the file of the object, `<folder>/<name>/<name>.json`, and the files that were taken out of the object because they are
 * text that a person edits (a script, a page, a style sheet), which the JSON refers to with `{ "file": "<file name>" }` in the
 * place where the text was. Endpoints and schedules (a script), email templates (pages, messages, styles) and custom nodes (a
 * script) are such types. The engine for a list of objects (`splitList` and its siblings in `FileSetEngine.ts`) cannot serve
 * them: it has one file for each object.
 *
 * What the functions here know is what the types share: the folder of the type, the names of the folders (made once, with the
 * longest ending of the files of the object, so that a name that was cut keeps one name for every file), that a pull is all or
 * nothing for an object (a file that cannot be made refuses the whole object, so that no half of an object is written), that a
 * pull owns the folder only when every object became its folder (a caller that cleans an owned folder would delete the folder of
 * an object that was left out), and that a push reads a reference only when it is the one that a pull wrote (a reference is never
 * made by a placeholder). A type tells the engine only what is its own: which entries are its objects, what its objects are called,
 * which text is taken out of an object and which references a push reads.
 *
 * The companion files hold text as it is: a pull does not escape a `${` in them and a push does not fill a placeholder in them.
 * The JSON escapes `${` on a pull and has its placeholders filled on a push, as every file of a file set does.
 *
 * The engine reads no file of its own accord, prints nothing and knows nothing about who calls it. It reads the tenant only
 * for the check before a write (the ESVs that an object names, `assertEsvPlaceholdersInDataBeforeWrite`), and only for an object
 * that names one. These functions are internal: none is on the facade.
 */

/**
 * A reason that an object cannot be written to a file set, in the words of a finding. It never holds a value of the answer of
 * the tenant: the finding names the object by its id, and the sentence says what is wrong.
 */
export class ObjectFolderRefusal extends Error {}

/**
 * A file that is made next to the JSON of an object.
 * @property {string} name the name of the file, below the folder of the object (`<stem>.js`)
 * @property {string} text the text of the file, which is written as it is (with a newline at the end, added when the text has none)
 */
export type ObjectCompanion = {
  name: string;
  text: string;
};

/**
 * What a type has decided for one object that is its own: its name, and what is taken out of it.
 * @property {string} name what the folder and the files of the object are named after, as the object has it (a name of an endpoint, the display name of a custom node); the engine turns it into a name that a file can have
 * @property {string} suffix the longest ending that a file of the object has after the name (`.json`, `.groovy`, `.en.html`), so that a name that does not fit in a file name is cut once, with that ending, and every file of the object has the same cut name
 * @property {(stem: string, folderName: string) => { object: Record<string, unknown>; companions: ObjectCompanion[] }} extract makes the companion files, and gives a copy of the object that holds a reference in the place of each text. It is given the start of the name of a file that a reference names (`stem`, which writes a colon after a leading letter as `%3A`) and the name of the folder. It throws {@link ObjectFolderRefusal} when the object cannot be turned into files. It never changes the object that it was given
 */
export type ObjectPlan = {
  name: string;
  suffix: string;
  extract: (
    stem: string,
    folderName: string
  ) => { object: Record<string, unknown>; companions: ObjectCompanion[] };
};

/**
 * A reference that the file of an object holds to a file next to it, as a push reads it.
 * @property {string} file the name of the file, below the folder of the object, as the object holds it with its placeholders filled
 * @property {string[]} at Optional. The keys that lead from the object to the one that holds `file`, for a reference that a pull wrote into the JSON: the push then checks that the file of the object held that very reference before the placeholders were filled, because a reference is never made by a placeholder. Not there for a file that the type names itself (a constant of the type), which is read as it is
 * @property {string} label the words that name the text in a message (`the page in "en"`): the message never holds the reference
 * @property {(text: string) => void} put puts the text where the reference was, and removes the reference
 */
export type ObjectReference = {
  file: string;
  at?: string[];
  label: string;
  put: (text: string) => void;
};

/**
 * What a type tells the engine about itself.
 * @property {string} folder the folder of the type in the file set; the set owns it
 * @property {string | null} idPrefix what the id of an object of the type looks like (see `ListSpec` in `FileSetEngine.ts`): checked on a pull, on the id that the tenant gave, and on a push, on the id that the file holds
 * @property {string} idProperty Optional. The member of an object that holds what the object is known by: `_id` unless the type says otherwise (a mapping is known by its `name`, and has no `_id` of its own when it is stored in the `sync` configuration). It is the member that a pull reads the id from, that a push reads it from, and that the messages name. Default: `_id`
 * @property {Pick<ConfigTypeDescriptor, 'key' | 'volume' | 'secrets'>} type the type itself, so that the flag that makes the engine refuse an unbounded type, and the rule for secrets, have one source
 * @property {string} realm Optional. The folder of the realm of the objects, for a type that is visited by realm: the variables of secrets are named after it
 * @property {boolean} keepRev true if the JSON of an object keeps its `_rev` keys
 * @property {boolean} missingFileFails true if a folder without its JSON is a failed object, false if it is not an object and is left alone
 * @property {(entry: Record<string, unknown>, id: string) => ObjectPlan | { notOfType: string }} planOf decides on one entry of the answer whose id is an id of the type: its plan, or the reason that the entry is not an object of the type (a sentence that holds no value of the entry). It throws {@link ObjectFolderRefusal} for an entry that cannot be written
 * @property {(object: Record<string, unknown>, folderName: string) => ObjectReference[]} referencesOf the references that the JSON of an object holds, for a push: one for each file that is to be read. It is given the object with its placeholders filled, and the name of the folder. It throws {@link ObjectFolderRefusal} for an object whose shape cannot be used
 * @property {string[]} esvCheckedByWrite Optional. The members of the object (by name, at the top) whose text the write of the type checks for the ESVs that it names as script text, so that the engine does not check it twice. The other members are checked by the engine before the write. Default: none, the whole object is checked by the engine
 * @property {(text: string, state: State) => string} fillText Optional. What the text of a file that a reference names becomes when it is read, for a type whose script or text files take placeholders. Default: none, and the text is taken as it is
 * @property {SelectionRules} selection Optional. How a selection names the objects of the type, and which folders a push that was given one leaves out (see {@link SelectionRules}). Default: none, a name is the member `name`, and the id of a folder is checked before its object is matched
 */
export type ObjectFolderSpec = {
  folder: string;
  idPrefix: string | null;
  idProperty?: string;
  type: Pick<ConfigTypeDescriptor, 'key' | 'volume' | 'secrets'>;
  realm?: string;
  keepRev: boolean;
  missingFileFails: boolean;
  planOf: (
    entry: Record<string, unknown>,
    id: string
  ) => ObjectPlan | { notOfType: string };
  referencesOf: (
    object: Record<string, unknown>,
    folderName: string
  ) => ObjectReference[];
  esvCheckedByWrite?: string[];
  fillText?: (text: string, state: State) => string;
  selection?: SelectionRules;
};

/**
 * Whether a value is a JSON object: not `null`, not an array.
 * @param {unknown} value the value
 * @returns {boolean} true for an object that is not a list
 */
export const isJsonObject = (
  value: unknown
): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The member that holds the id of an object unless the type names another one. */
const DEFAULT_ID_PROPERTY = '_id';

/** The findings that do not mean that an object is missing from the file set: a notice, and an entry that is not an object of the type. */
const HARMLESS_FINDINGS: PullFinding['kind'][] = ['notice', 'not-of-type'];

/**
 * Split the entries that the tenant answered for a type into a file set: a folder for each object, with its JSON and its companion
 * files, and say what could not be written. Pure: it reads no tenant and no file, and prints nothing. The entries are not changed.
 *
 * The objects are taken in the ordinal order of their ids before any name is made, so that the same entries give the same files
 * whatever order the tenant answered in, and of two objects that have one folder name (their names differ only in case or Unicode
 * form, or leave the same cut name) the one that sorts first keeps the name. What is not written is a finding, never silently
 * dropped and never thrown, so one bad entry does not stop the others:
 * - `unreadable`: the entry is not an object that holds an id that is a text that is not empty (it has no `id`),
 * - `not-of-type`: the id does not start with the prefix of the type, or the type says that the entry is not one of its
 *   objects (the reason is in the message); a notice and not a failure,
 * - `refused`: the id is not the prefix and one name, or holds `${`, or the object cannot be turned into files (its name
 *   cannot be a name of a file, a text is not a text, two of its files would have one name on a file system that ignores case),
 * - `collision`: another object has the same folder name, and `firstId` is the id that has it (an id that the answer holds twice
 *   collides with itself).
 * The findings are in this order: the unreadable ones in the order of the answer, then the others by id in ordinal order. No
 * message holds an id. An answer that is not a list is not an empty list and is an error, as nothing is known of the objects.
 *
 * The file set owns the folder of the type only when every entry became its folder or was left out as not being an object of the
 * type: a caller that cleans an owned folder would delete the folder of an object that was refused, because the set lacks it.
 * @param {ObjectFolderSpec} spec what the type tells the engine
 * @param {unknown[]} entries what the tenant answered, one entry for each object
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it. The split runs on every entry, so that the folder names and the collisions are decided as they are for the whole list, and the result keeps only what is about the selected objects: their folders, the findings whose `id` is one of theirs, the `collision` findings whose `firstId` is one of theirs (another object has the folder name of a selected one), and the entries that have no usable id and whose name the selection names. Each finding that is about an object that has a name gets that name as its `name`. Findings are told apart by id: an id that the answer holds twice is one id, so a selection that names one of the entries with it keeps the findings about both, and they carry the name of the entry that the selection names. The file set owns the folder of each selected object that was written, and no other: a caller that cleans an owned folder removes only what the tenant no longer has for those objects. Default: none, and nothing of this applies
 * @returns {PullResult} the file set, and the findings
 * @throws {FrodoError} if the type is unbounded, or the entries are not a list ("Error reading the <type>: the answer of the tenant holds no list")
 */
export function splitObjectFolders(options: {
  spec: ObjectFolderSpec;
  entries: unknown[];
  select?: ObjectSelector;
}): PullResult {
  const { spec, entries } = options;
  // a selection counts only when the options hold it themselves: a changed `Object.prototype` is none
  const select = selectionOf(options) as ObjectSelector | undefined;
  const rules = selectionRulesOf(spec);
  assertBounded(spec.type);
  // an answer that holds no list is not an empty list: a consumer that cleans the folders that a set owns would remove every
  // folder of the type
  if (!Array.isArray(entries)) {
    throw new FrodoError(
      `Error reading the ${spec.type.key}: the answer of the tenant holds no list`
    );
  }
  const unreadable: PullFinding[] = [];
  const objects: {
    id: string;
    entry: Record<string, unknown>;
    isMine: boolean;
  }[] = [];
  const idProperty = spec.idProperty ?? DEFAULT_ID_PROPERTY;
  // what a selection needs to know about the entries: the ids that it names (by any entry that holds the id), and the name that the
  // findings of an id carry
  const selectedIds = new Set<string>();
  const namesOfIds = new Map<string, string>();
  for (const entry of entries) {
    const id = isJsonObject(entry) ? entry[idProperty] : undefined;
    const ownName = isJsonObject(entry)
      ? selectionNameOf(entry, rules)
      : undefined;
    const entryName = typeof ownName === 'string' ? ownName : undefined;
    const isMine =
      select !== undefined && isSelected(select, { id, name: ownName });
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
      objects.push({
        id,
        entry: entry as Record<string, unknown>,
        isMine,
      });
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
  objects.sort((a, b) => compareOrdinal(a.id, b.id));

  const others: PullFinding[] = [];
  const planned: {
    id: string;
    entry: Record<string, unknown>;
    plan: ObjectPlan;
    isMine: boolean;
  }[] = [];
  for (const { id, entry, isMine } of objects) {
    const refusal = refusalOfListId(id, spec.idPrefix);
    if (refusal) {
      others.push(refusal);
      continue;
    }
    try {
      const plan = spec.planOf(entry, id);
      if ('notOfType' in plan) {
        others.push({ kind: 'not-of-type', id, message: plan.notOfType });
      } else {
        planned.push({ id, entry, plan, isMine });
      }
    } catch (error) {
      if (!(error instanceof ObjectFolderRefusal)) throw error;
      others.push({ kind: 'refused', id, message: error.message });
    }
  }

  // the names are made for the objects by their place in the list, so that an id that the answer holds twice has two names and
  // the second is the collision
  const keys = planned.map((_, place) => String(place));
  const { names, collisions, refused } = assignFileNames(keys, (key) => {
    const { name, suffix } = planned[Number(key)].plan;
    return nameInFolder(name, suffix);
  });
  for (const { id, firstId } of collisions) {
    others.push({
      kind: 'collision',
      id: planned[Number(id)].id,
      firstId: planned[Number(firstId)].id,
      message: 'another object has the same folder name',
    });
  }
  for (const { id } of refused) {
    others.push({
      kind: 'refused',
      id: planned[Number(id)].id,
      message: 'its name is not a name that a folder can have',
    });
  }

  const files: VirtualFile[] = [];
  const writtenFolders: string[] = [];
  const variables = createVariableNames();
  for (const [key, folderName] of names) {
    const { id, entry, plan, isMine } = planned[Number(key)];
    // the names of every object are made as for the whole list; only the folders of the selected ones are made. The variables of
    // secrets depend on the objects before, so the files of every object are made for a type that writes them
    const left = select !== undefined && !isMine;
    if (left && spec.type.secrets !== 'replace') continue;
    try {
      const made = filesOfObject({
        spec,
        entry,
        plan,
        folderName,
        names: variables,
        tell: (message) => others.push({ kind: 'notice', id, message }),
      });
      if (left) continue;
      files.push(...made);
      writtenFolders.push(`${spec.folder}/${folderName}`);
    } catch (error) {
      if (
        !(error instanceof ObjectFolderRefusal) &&
        !(error instanceof SecretRefusal)
      ) {
        throw error;
      }
      others.push({ kind: 'refused', id, message: error.message });
    }
  }

  // a stable sort that keeps the findings of one id in the order they were made
  others.sort((a, b) => compareOrdinal(a.id ?? '', b.id ?? ''));
  if (select !== undefined) {
    // a selection keeps the findings about the selected objects, says which object each is about, and owns the folders that it wrote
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
    return {
      fileSet: buildFileSet({ files, ownedFolders: writtenFolders }),
      findings: [...unreadable, ...aboutSelected],
    };
  }
  const findings = [...unreadable, ...others];
  return {
    fileSet: buildFileSet({
      files,
      ownedFolders: findings.every(({ kind }) =>
        HARMLESS_FINDINGS.includes(kind)
      )
        ? [spec.folder]
        : [],
    }),
    findings,
  };
}

/**
 * The files of one object: its JSON and its companion files. All of them are made and checked before any is returned, so that a
 * file that cannot be made refuses the whole object. The rule of the type for secrets is applied to the JSON, and a secret that
 * would go into a companion file refuses the object.
 * @param {ObjectFolderSpec} spec what the type tells the engine
 * @param {ObjectPlan} plan what the type decided for the object
 * @param {string} folderName the name of the folder of the object
 * @returns {VirtualFile[]} the files, JSON first
 * @throws {ObjectFolderRefusal} if the object cannot be turned into files
 * @throws {SecretRefusal} if the rule for secrets keeps the object out of a file set
 */
function filesOfObject({
  spec,
  entry,
  plan,
  folderName,
  names,
  tell,
}: {
  spec: ObjectFolderSpec;
  entry: Record<string, unknown>;
  plan: ObjectPlan;
  folderName: string;
  names: ReferenceNamer;
  tell: (notice: string) => void;
}): VirtualFile[] {
  let stem: string;
  try {
    stem = nameInStem(plan.name, plan.suffix);
  } catch {
    throw new ObjectFolderRefusal(
      'its name is not a name that a file can have'
    );
  }
  const { object, companions } = plan.extract(stem, folderName);
  // before the texts are cut out: a file of a text holds no variable
  assertSecretsStayInObject({
    type: spec.type,
    before: entry,
    after: object,
    texts: companions.map(({ text }) => text),
  });
  const folder = `${spec.folder}/${folderName}`;
  const files: VirtualFile[] = [
    fileOfObject({
      path: `${folder}/${folderName}.json`,
      object,
      keepRev: spec.keepRev,
      keepModifiedProperties: false,
      type: spec.type,
      realm: spec.realm,
      name: folderName,
      names,
      tell,
    }),
    ...companions.map(({ name, text }) => ({
      path: `${folder}/${name}`,
      content: withTrailingNewline(text),
    })),
  ];
  const taken = new Set<string>();
  for (const { path } of files) {
    try {
      assertFileSetPath(path);
    } catch {
      throw new ObjectFolderRefusal(
        'one of its files would have a name that a file set cannot hold'
      );
    }
    const same = sameOnAnyFileSystem(path);
    if (taken.has(same)) {
      throw new ObjectFolderRefusal(
        'two of its files would have one file name, also on a file system that ignores case or Unicode form'
      );
    }
    taken.add(same);
  }
  return files;
}

/**
 * One object of a folder of a file set, read for a push: the object, or why the folder cannot be used.
 * @property {string} id the id of the object, as its JSON holds it with its placeholders filled; when the folder cannot be used, the path of its JSON
 * @property {string} shown Optional. How an outcome and a message name the object when `id` is not what they may show: the text that the JSON holds for an id that a placeholder filled (the value of a placeholder is never shown), or the path of the JSON when that text cannot be told. Not there when `id` can be shown as it is
 * @property {string} path the path of the JSON of the object
 * @property {Record<string, unknown>} object the object with its placeholders filled and the text of its companion files put in; not there when the folder cannot be used
 * @property {Error} error why the folder cannot be used; never holds the id that the JSON holds, which can be the value of a placeholder, and never a reference
 * @property {boolean} selected Optional. Only for a read that was given a selection and failed: true when the folder holds an object that the selection names and failed after that (a file that it refers to could not be read, or its id is the id of an earlier selected folder), so that the error is about the selected object. Never set otherwise
 * @property {string} skipped Optional. Only for a read that was given a selection: why a folder is left alone, because it could not be used and the object that was selected was found in another folder (of the realm, for a type by realm), or because it holds no JSON and the type says that such a folder is left alone (`leavesMissing`). Never set otherwise
 * @property {boolean} unreadable Optional. Only for a read that was given a selection, of a type with rules of selection: true when the JSON of the folder could not be read as an object. Never set otherwise
 */
export type ObjectFolderRead = {
  id: string;
  shown?: string;
  path: string;
  object?: Record<string, unknown>;
  error?: Error;
  selected?: boolean;
  skipped?: string;
  unreadable?: boolean;
};

/**
 * The same name of a key before and after the placeholders of the file were filled: what the fill may do to a name is to take
 * the escape off a `\\${` that a pull wrote.
 * @param {string} key the key, as the file writes it
 * @returns {string} the key as it is after the fill
 */
const afterFill = (key: string): string => key.replaceAll('\\${', '${');

/**
 * The reference at a place of an object as the file wrote it, before the placeholders were filled, checked against the filled
 * object: a reference is never made by a placeholder. The filled object is walked along the keys, and the object as it was
 * written is walked beside it by the place of each key (a name that a placeholder made may move to another place, and a number
 * as a name goes first in an object), and at every object on the way the keys must be the same before and after the fill, so
 * that the text that is taken for the reference is the text that the file holds for it. Then the reference must hold no bare
 * `${` and must be the same text after the fill as before it, but for the escape that the fill takes off.
 * @param {Record<string, unknown>} filled the object with its placeholders filled
 * @param {Record<string, unknown>} written the object as the file wrote it
 * @param {string[]} at the keys that lead to the object that holds `file`
 * @returns {string | undefined} what is wrong with the reference, in words that hold no part of it, or undefined when it is the one that was written
 */
function whyNotWritten(
  filled: Record<string, unknown>,
  written: Record<string, unknown>,
  at: string[]
): string | undefined {
  let here: unknown = filled;
  let there: unknown = written;
  for (const key of [...at, 'file']) {
    if (!isJsonObject(here) || !isJsonObject(there)) {
      return 'it does not hold a reference to a file until its placeholders are filled, and a reference is never made by a placeholder';
    }
    const filledKeys = Object.keys(here);
    const writtenKeys = Object.keys(there);
    if (
      filledKeys.length !== writtenKeys.length ||
      filledKeys.some((name, place) => name !== afterFill(writtenKeys[place]))
    ) {
      return 'its keys are not the same after the placeholders are filled, so its reference cannot be checked';
    }
    here = here[key];
    there = there[writtenKeys[filledKeys.indexOf(key)]];
  }
  if (typeof here !== 'string' || typeof there !== 'string') {
    return 'it does not hold a reference to a file until its placeholders are filled, and a reference is never made by a placeholder';
  }
  if (/(?<!\\)\$\{/.test(there)) {
    return 'it refers to a file by a name that holds a placeholder, and a reference never does: a pull writes every `${` escaped';
  }
  if (here !== afterFill(there)) {
    return 'it refers to a file by a name that the placeholders changed, and a reference is never made by a placeholder';
  }
  return undefined;
}

/**
 * Read the text of a file that an object refers to. The text is read as it is: nothing is filled or unescaped. The check of the
 * ESVs that the object names is told which placeholders the text wrote.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} path the path of the file
 * @param {string} label the words that name the text in a message
 * @param {State} state the state the push runs with
 * @returns {Promise<string>} the text
 * @throws {FrodoError} if the file cannot be read, does not exist, or the reader gives something that is not text
 */
async function readCompanionText(
  reader: FileSetReader,
  path: string,
  label: string,
  state: State
): Promise<string> {
  let content: string | undefined;
  try {
    content = await reader.readFile(path);
  } catch (error) {
    throw new FrodoError(`Error reading the file of ${label}`, error);
  }
  if (content === undefined) {
    throw new FrodoError(`The file of ${label} does not exist.`);
  }
  if (typeof content !== 'string') {
    throw new FrodoError(
      `The reader did not return text for the file of ${label}.`
    );
  }
  noteEsvNamesWrittenInFile({ text: content, state });
  return content;
}

/**
 * A text of a file as a message shows it: with a control character or a lone surrogate written as `\u0001` and cut, as every other
 * message of a file set shows such a name; a text without one as it is.
 * @param {string} text the text
 * @returns {string} the text to show
 */
export const asShown = (text: string): string =>
  /[\p{Cc}\p{Cs}]/u.test(text) ? shownInMessage(text) : text;

/**
 * How an outcome and a message name an object whose id was filled by a placeholder: the text that the file holds for the id
 * (`endpoint/${NAME}`), never the value that the state holds for the name. The text is the one of the file as the reader gave it:
 * the id that it fills to is an id that holds no control character, and the text differs from it only by placeholders.
 * @param {string} given the text of the JSON as the reader gave it, before the placeholders were filled
 * @param {string} id the id that the JSON holds once the placeholders are filled
 * @param {string} path the path of the JSON
 * @param {string} idProperty the member of the JSON that holds the id
 * @returns {string | undefined} what to show instead of the id, or undefined when the id may be shown as it is
 */
function shownIdOf(
  given: string,
  id: string,
  path: string,
  idProperty: string
): string | undefined {
  // nothing can have been filled in a text that holds no `${`
  if (!given.includes('${')) return undefined;
  const written = parseAsWritten(given);
  // a file that is one placeholder as a whole writes no object, and an id that a placeholder without quotes made is `null` as it
  // is written: in both cases the path names the folder
  if (!isJsonObject(written)) return path;
  const text = written[idProperty];
  if (text === id) return undefined;
  return typeof text === 'string' ? text : path;
}

/**
 * Whether a script of an object refers to a file that is not inside the folder of the object: a `text/javascript` that has a
 * `file`, at any depth below the object, whose `file` is not a path below the folder (it goes up and out of it, is absolute,
 * starts with a drive letter, or is a value other than a text, such as a number or a list). A `file` that is empty, `null`,
 * `false` or `0` names no file and is not looked at. A `file` with a path that stays inside the folder names a file of the
 * server or of the folder and is kept; one that leaves it names no file of either, and a server would take it for a file of its
 * own. The walk keeps its own list of what is left to see, so that no depth can overflow it.
 * @param {Record<string, unknown>} object the object, as its file holds it
 * @param {string} folder the folder of the object in the file set, which the references are relative to
 * @returns {boolean} true if there is one
 */
export function holdsScriptOutsideFolder(
  object: Record<string, unknown>,
  folder: string
): boolean {
  const left: unknown[] = Object.values(object);
  while (left.length > 0) {
    const value = left.pop();
    if (typeof value !== 'object' || value === null) continue;
    const node = value as Record<string, unknown>;
    const file =
      ownMemberOf(node, 'type') === 'text/javascript'
        ? ownMemberOf(node, 'file')
        : undefined;
    if (!file) {
      for (const member of Object.values(node)) left.push(member);
      continue;
    }
    try {
      referencedFilePath(folder, file as string);
    } catch {
      return true;
    }
  }
  return false;
}

/**
 * Read the files that the references of an object name, and put each text where its reference was. A reference that a pull wrote
 * into the JSON (it has `at`) is checked first: it has to be the one that the file held before the placeholders were filled, because
 * a reference is never made by a placeholder, and it has to name a file inside the folder it is relative to. A reference that has
 * no `at` is a file that the type names itself, in the folder as it is.
 * @param {ObjectReference[]} references the references of the object, as the type gave them
 * @param {string} folder the folder that the references are relative to
 * @param {string} folderWords how a message names that folder when a reference leaves it (`the folder of the object`)
 * @param {string} path the path of the JSON of the object, for the messages
 * @param {Record<string, unknown>} data the object with its placeholders filled
 * @param {string} given the text of the JSON as the reader gave it, before the placeholders were filled
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which the check of the ESVs is told the names of the placeholders that the files wrote with
 * @param {(text: string, state: State) => string} fillText Optional. What each text becomes before it is put in its place. Default: none, and it is put in as it is
 * @throws {FrodoError} if the JSON is not JSON as it is written, a reference was not written by the file or leaves the folder, or a file cannot be read, does not exist or is not text; no message holds a reference
 */
export async function readReferencedTexts({
  references,
  folder,
  folderWords,
  path,
  data,
  given,
  reader,
  state,
  fillText,
}: {
  references: ObjectReference[];
  folder: string;
  folderWords: string;
  path: string;
  data: Record<string, unknown>;
  given: string;
  reader: FileSetReader;
  state: State;
  fillText?: (text: string, state: State) => string;
}): Promise<void> {
  let written: Record<string, unknown> | undefined;
  for (const reference of references) {
    let filePath: string;
    if (reference.at === undefined) {
      filePath = `${folder}/${reference.file}`;
      assertFileSetPath(filePath);
    } else {
      if (written === undefined) {
        try {
          // a placeholder without quotes is `null` here, so a reference that it made is not one that the file wrote
          written = parseAsWritten(given) as Record<string, unknown>;
        } catch (error) {
          // only for a caller that did not read the JSON as `readFileSetJson` or `mergeList` do, which refuse such a file
          throw new FrodoError(
            `The file ${path} is not JSON until its placeholders are filled, so the references to its files cannot be checked.`,
            error
          );
        }
      }
      const why = whyNotWritten(data, written, reference.at);
      if (why) {
        throw new FrodoError(`${reference.label} cannot be read: ${why}.`);
      }
      try {
        filePath = referencedFilePath(folder, reference.file);
      } catch {
        // the error of the check says which reference it refused: the message does not, and it is not the cause
        throw new FrodoError(
          `${reference.label} refers to a file that is not inside ${folderWords}.`
        );
      }
    }
    const text = await readCompanionText(
      reader,
      filePath,
      reference.label,
      state
    );
    reference.put(fillText ? fillText(text, state) : text);
  }
}

/**
 * Read the folder of one object: its JSON, and the files that the JSON refers to.
 * @param {ObjectFolderSpec} spec what the type tells the engine
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @param {string} name the name of the folder
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it. The JSON is read, its placeholders are filled and its id is checked as they are without one, and then its object is matched: the files that it refers to are read only when the object is one that the selection names. Default: none
 * @param {(id: unknown) => void} matched Optional. Called with the id of the object when it is one that the selection names, before any file that it refers to is read, so that a caller knows that a failure after this is about the selected object
 * @param {() => void} unreadable Optional. Called when the JSON of the folder cannot be read as an object, before the error is thrown
 * @returns {Promise<{ id: string; shown?: string; object: Record<string, unknown> } | undefined | null>} the object (see {@link ObjectFolderRead}), undefined when the folder holds no JSON, or null when a selection was given and the folder holds an object that it does not name
 * @throws {FrodoError} if the folder cannot be used
 */
async function readObjectFolder({
  spec,
  reader,
  state,
  name,
  select,
  matched,
  unreadable,
}: {
  spec: ObjectFolderSpec;
  reader: FileSetReader;
  state: State;
  name: string;
  select?: ObjectSelector;
  matched?: (id: unknown) => void;
  unreadable?: () => void;
}): Promise<
  | { id: string; shown?: string; object: Record<string, unknown> }
  | undefined
  | null
> {
  const folder = `${spec.folder}/${name}`;
  const path = `${folder}/${name}.json`;
  // a name that is not one name of a file would lead the reader out of the folder or into another one: the reader is never asked
  // for it
  if (!isOneSafeSegment(name)) {
    throw new FrodoError(
      `The reader listed a folder of ${spec.folder} whose name is not one name of a file: "${shownInMessage(name)}".`
    );
  }
  assertFileSetPath(path);
  // the text of the JSON as the reader gave it, kept for the references: they are checked before the placeholders are filled
  let given: unknown;
  const watching: FileSetReader = {
    listDirectory: (listed) => reader.listDirectory(listed),
    async readFile(read) {
      const content = await reader.readFile(read);
      if (read === path) given = content;
      return content;
    },
  };
  let data: unknown;
  try {
    data = await readFileSetJson({ reader: watching, path, state });
    if (data !== undefined && !isJsonObject(data)) {
      throw new FrodoError(`The file ${path} does not hold an object.`);
    }
  } catch (error) {
    unreadable?.();
    throw error;
  }
  if (!isJsonObject(data)) return undefined;
  const idProperty = spec.idProperty ?? DEFAULT_ID_PROPERTY;
  const rules = selectionRulesOf(spec);
  // a type with rules of selection matches the object of a folder before anything of it is checked
  if (select !== undefined && rules !== undefined) {
    const held = ownMemberOf(data, idProperty);
    if (!isSelected(select, { id: held, name: selectionNameOf(data, rules) })) {
      return null;
    }
    matched?.(held);
  }
  const id = data[idProperty];
  if (typeof id !== 'string' || id === '') {
    throw new FrodoError(
      `The file ${path} holds no ${idProperty} that is a text.`
    );
  }
  const refusal = refusalOfListId(id, spec.idPrefix);
  if (refusal) {
    throw new FrodoError(
      `The file ${path} cannot be used: ${refusal.message}.`
    );
  }
  // an object that the selection does not name is left out: its files are not read, nothing is done for it
  if (select !== undefined && rules === undefined) {
    if (!isSelected(select, { id, name: ownNameOf(data) })) return null;
    matched?.(id);
  }
  let references: ObjectReference[];
  try {
    references = spec.referencesOf(data, name);
  } catch (error) {
    if (!(error instanceof ObjectFolderRefusal)) throw error;
    throw new FrodoError(`The file ${path} cannot be used: ${error.message}.`);
  }
  await readReferencedTexts({
    references,
    folder,
    folderWords: 'the folder of the object',
    path,
    data,
    given: given as string,
    reader,
    state,
    fillText: spec.fillText,
  });
  const shown = shownIdOf(given as string, id, path, idProperty);
  return { id, ...(shown === undefined ? {} : { shown }), object: data };
}

/**
 * Read the folders of a type for a push. Only the directories of the folder of the type are objects (a file that lies there is
 * not one), in the order of their names; a folder that does not exist has none. The id of an object is the `_id` that its JSON
 * holds and never the name of its folder: folders can be renamed, or cut because the name is long, and the object is the same
 * object. A folder that cannot be used is a result of its own with the path of its JSON for an id (a control character in it is
 * written as `\u0001`, as a message shows it) and the error (a copy that holds no request, as for a write), and the other
 * folders are read: the reader cannot read a file, the text is not JSON, a placeholder has no value, the JSON holds no `_id` that
 * is a text that is an id of the type, or another folder that is earlier holds the same id (the later is refused and the
 * message names the earlier PATH), a reference is not the one that a pull wrote or leaves the folder, a file that it names is
 * not there, or the JSON is not there (when the type says that it must be). A folder whose name is not one name of a file is a
 * folder that cannot be used as well, and the reader is never asked for its files. No message of such an error holds an id or a
 * reference. An object whose `_id` holds a placeholder has the id with the value of the state and, in `shown`, the text of the file.
 * For a type with rules of selection (see {@link SelectionRules}), a selection matches the object before its id is checked, a
 * result whose JSON could not be read as an object has `unreadable` set, and a type that says so refuses every selected folder
 * that holds an id that another selected folder holds.
 * @param {ObjectFolderSpec} spec what the type tells the engine
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it. Every folder is read as it is without one up to its JSON (the placeholders are filled and the id is checked), and then its object is matched: a folder whose object the selection does not name has no result, is not looked at for a duplicate id, and the files that it refers to are not read. The error of a folder that fails after its object was matched has `selected` set, as it is about the selected object. Default: none, and every folder has its result
 * @returns {Promise<ObjectFolderRead[]>} one result for every folder that holds an object or cannot be used, in the order of the folder names
 * @throws {FrodoError} if the type is unbounded, or the reader cannot list the folder of the type ("Error listing the folder", with the error of the reader as a copy that holds no request)
 */
export async function mergeObjectFolders(options: {
  spec: ObjectFolderSpec;
  reader: FileSetReader;
  state: State;
  select?: ObjectSelector;
}): Promise<ObjectFolderRead[]> {
  const { spec, reader, state } = options;
  // a selection counts only when the options hold it themselves: a changed `Object.prototype` is none
  const select = selectionOf(options) as ObjectSelector | undefined;
  assertBounded(spec.type);
  let entries: Awaited<ReturnType<FileSetReader['listDirectory']>>;
  try {
    entries = await listFolderAsSpelled(reader, spec.folder);
  } catch (error) {
    // a reader on a remote store fails with the error of its request, which holds its headers (a bearer token) and its body
    throw new FrodoError(
      `Error listing the folder ${spec.folder}`,
      withoutRequest(error)
    );
  }
  let names = (entries ?? [])
    .filter((entry) => entry.isDirectory)
    .map((entry) => entry.name)
    .sort(compareOrdinal);
  const reads: ObjectFolderRead[] = [];
  // the id of each object that was read, and the path of the JSON it was read from
  const holders = new Map<string, string>();
  const rules = selectionRulesOf(spec);
  const hasRules = select !== undefined && rules !== undefined;
  // a reader that lists one name twice (no folder of a disk does) would give a folder that is its own duplicate
  if (hasRules && ownMemberOf(rules, 'refusesEveryDuplicate') === true) {
    names = names.filter(
      (name, place) => place === 0 || names[place - 1] !== name
    );
  }
  // the paths of the folders that hold each selected id, for a type that refuses every one of two
  const held = new Map<string, string[]>();
  for (const name of names) {
    const path = `${spec.folder}/${name}/${name}.json`;
    // whether the object of the folder is one that the selection names; set only when a selection was given
    let isMine = false;
    // whether the JSON of the folder could not be read as an object
    let isUnreadable = false;
    try {
      const read = await readObjectFolder({
        spec,
        reader,
        state,
        name,
        select,
        matched: (id) => {
          isMine = true;
          if (typeof id === 'string') {
            held.set(id, [...(held.get(id) ?? []), path]);
          }
        },
        unreadable: () => {
          isUnreadable = true;
        },
      });
      if (read === undefined) {
        if (hasRules && ownMemberOf(rules, 'leavesMissing') === true) {
          reads.push({
            id: asShown(path),
            path,
            skipped:
              'the folder holds no JSON of its name, so it is left alone',
          });
          continue;
        }
        if (spec.missingFileFails) {
          throw new FrodoError(`The file ${path} does not exist.`);
        }
        continue;
      }
      // a folder that holds an object that is not selected is read up to its JSON as every folder is, and then left out
      if (read === null) continue;
      const earlier = holders.get(read.id);
      if (earlier !== undefined) {
        throw new FrodoError(
          `The file ${path} holds the same ${spec.idProperty ?? DEFAULT_ID_PROPERTY} as the file ${earlier}.`
        );
      }
      holders.set(read.id, path);
      reads.push({
        id: read.id,
        ...(ownMemberOf(read, 'shown') === undefined
          ? {}
          : { shown: ownMemberOf(read, 'shown') as string }),
        path,
        object: read.object,
      });
    } catch (error) {
      reads.push({
        // a control character of a folder name is written as `\u0001`, as a message shows it
        id: asShown(path),
        path,
        // the error of a reader on a remote store holds its request, with its headers (a bearer token) and its body
        error: withoutRequest(error),
        ...(isMine ? { selected: true } : {}),
        ...(isUnreadable && hasRules ? { unreadable: true } : {}),
      });
    }
  }
  if (hasRules && ownMemberOf(rules, 'refusesEveryDuplicate') === true) {
    for (const paths of held.values()) {
      if (paths.length < 2) continue;
      for (const path of paths) {
        const others = paths.filter((other) => other !== path);
        reads[reads.findIndex((read) => read.path === path)] = {
          id: asShown(path),
          path,
          error: new FrodoError(
            `The file ${path} holds the same ${spec.idProperty ?? DEFAULT_ID_PROPERTY} as the file${others.length > 1 ? 's' : ''} ${others.join(', ')}.`
          ),
          selected: true,
        };
      }
    }
  }
  return reads;
}

/**
 * What a write of one object answers: nothing, or that nothing was written although nothing failed.
 * @property {string} skipped why nothing was written (the tenant protects the object), a sentence that holds no value of the object
 */
export type ObjectFolderWritten = void | { skipped: string };

/**
 * Push the objects of a type: read the folders with {@link mergeObjectFolders}, then write each object, one after the other, in
 * the order of the folder names. Whatever fails for an object is the error of its outcome and is not thrown, and the other
 * objects are written; an error of a write is kept as a copy that holds no request, because the error of a failed request holds
 * its headers (the bearer token) and its body (the object, with its scripts). An object that the write skips is an outcome with
 * `skipped` and no error. A folder that cannot be used has the path of its JSON for an id and nothing is written for it. The id of
 * the outcome of an object whose `_id` holds a placeholder is the text of the file (see {@link ObjectFolderRead}) and never the
 * value of the state, and so is the id in `Error processing <id>`; the write is given the id that the object has, with the value,
 * and the errors that it throws (which are the errors of the write, kept as copies that hold no request) name the object by that
 * id and are not changed. Before an object is written it is checked for the ESVs that it names, with its companion files put in
 * and its placeholders filled (see {@link assertEsvPlaceholdersInDataBeforeWrite}), except for the members that the spec says
 * the write checks itself (`esvCheckedByWrite`): an object that names an ESV that the tenant does not hold, or that cannot be
 * checked, is the error of its outcome (a copy without the request that failed), and no write is sent for it. An object that
 * names none sends no request for the check.
 * @param {ObjectFolderSpec} spec what the type tells the engine
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @param {(object: Record<string, unknown>, id: string) => Promise<ObjectFolderWritten>} write writes one object to the tenant
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it, for a type with rules of selection (see {@link SelectionRules}): only the folders of the selected objects are used (see {@link mergeObjectFolders}), a folder that the rules leave alone is an outcome with `skipped`, and when none holds the object that an id or a name selects there is one outcome more, the last, with an error, whose id is that id or name. Default: none, and every folder is used
 * @returns {Promise<PushOutcome[]>} one outcome for every folder that was read, in the order of the folder names
 * @throws {FrodoError} if the type is unbounded, or the reader cannot list the folder of the type
 */
export async function mergeAndWriteObjectFolders(options: {
  spec: ObjectFolderSpec;
  reader: FileSetReader;
  state: State;
  write: (
    object: Record<string, unknown>,
    id: string
  ) => Promise<ObjectFolderWritten>;
  select?: ObjectSelector;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const { spec, reader, state, write } = options;
  // a selection counts only when the options hold it themselves: a changed `Object.prototype` is none
  const select = selectionOf(options) as ObjectSelector | undefined;
  const rules = selectionRulesOf(spec);
  let reads = await mergeObjectFolders({ spec, reader, state, select });
  let missing: PushOutcome | undefined;
  if (select !== undefined && rules !== undefined) {
    ({ reads, missing } = settleListSelection(
      reads,
      select,
      rules,
      spec.folder,
      'folder'
    ));
  }
  const used = reads.filter((read) => skippedOf(read) === undefined);
  const skipped = new Map<string, string>();
  const outcomes = await runPerObject({
    // an id that a placeholder filled is named by the text of the file in the outcome and in its message, never by the value that
    // the state holds: the write is given the id that the object has
    objects: used.map((read) => ({
      ...read,
      id: (ownMemberOf(read, 'shown') as string | undefined) ?? read.id,
      filledId: read.id,
    })),
    work: async ({ object }) => {
      if (object.error) throw object.error;
      try {
        await assertEsvPlaceholdersInDataBeforeWrite({
          data: withoutMembers(
            object.object as Record<string, unknown>,
            spec.esvCheckedByWrite
          ),
          fromFiles: true,
          state,
        });
        const result = await write(
          object.object as Record<string, unknown>,
          object.filledId
        );
        if (result) skipped.set(object.path, result.skipped);
      } catch (error) {
        throw withoutRequest(error);
      }
    },
  });
  // a folder that is left alone has its outcome among the others, in the order of the folders
  let place = 0;
  const all = reads.map((read) => {
    const left = skippedOf(read);
    if (left !== undefined) return { id: read.id, skipped: left };
    const outcome = outcomes[place++];
    const reason = skipped.get(read.path);
    return reason === undefined ? outcome : { id: outcome.id, skipped: reason };
  });
  return missing === undefined ? all : [...all, missing];
}
