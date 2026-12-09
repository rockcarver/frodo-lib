import { getSecrets } from '../../api/cloud/SecretsApi';
import { getVariables } from '../../api/cloud/VariablesApi';
import Constants from '../../shared/Constants';
import type { State } from '../../shared/State';
import { debugMessage, printMessage } from '../../utils/Console';
import {
  findEsvPlaceholders,
  findEsvPlaceholdersInData,
  type EsvPlaceholder,
} from '../../utils/EsvPlaceholderUtils';
import { createStateScopedCache } from '../../utils/StateScopedCache';
import { scopeSatisfies } from '../AccessProfileOps';
import { FrodoError } from '../FrodoError';
import { itemsOfPage, wrapFailure } from './OperationNotAvailable';

/**
 * Script text that names an ESV placeholder, `&{esv.<name>}`, for an ESV that the tenant does not hold can stop AM from
 * starting, and with AM down no client can log in to repair it (see the decision record about the placeholders of script
 * text). The functions that write the text of an AM script or of a custom node script ask `assertEsvPlaceholdersBeforeWrite`
 * first, so that a refused text writes nothing. The values of the objects that the pushes of a file set write are asked with
 * `assertEsvPlaceholdersInDataBeforeWrite` (every string and every member name of the object, script text in them included),
 * which makes the same decision with the same codes, the same override and the same lists of ESVs. They are the only places
 * that decide: a new route for script text, or a new push of a file set, calls one of them, and a test fails if it does not
 * (`EsvPlaceholderGuard.coverage.unit.test.ts`).
 *
 * The checks run from the cheapest to the dearest, and a text that names no placeholder that needs its ESV costs a scan and
 * touches nothing else (no state, no request):
 * 1. a text with no placeholder without a default, or with only placeholders with a default or of another namespace: return;
 * 2. the state allows unresolved placeholders: a debug line, return;
 * 3. an id that the payload that is being imported defines (`declareEsvIds`) counts as present (written in the same spelling);
 * 4. the tenant is known not to be a Cloud tenant (it has no ESVs): a notice, return;
 * 5. the granted scope is known and lacks the scope that reads the ESVs: refuse with no request, so that the escalation of
 *    the credential never starts in the middle of an import;
 * 6. the ESVs are read (the variables and the secrets, cached for `ESV_INDEX_TTL_MS`): a placeholder with no ESV is refused,
 *    and a list that could not be read is never taken for an empty one.
 *
 * A placeholder names an ESV by the one mapping that the platform documents: each `.` of the name is a `-` of the id
 * (`esv.a.b` is `esv-a-b`) and nothing else is folded: not the case, not `_`, and not a `-` that is typed in the name
 * (`&{esv.a-b}` is not the ESV `esv-a-b`). An ESV whose id differs only in case, `_`, `-` or `.` is not the ESV of the
 * placeholder; it is named in the refusal as a hint (`similarIds`).
 *
 * The files of a push have their placeholders filled before the object is checked, and the value that fills a placeholder is
 * never shown (secrets are never written in the clear). A reference whose name no file wrote, because the name was built by
 * filling (`&{esv.${PART}}`), or because a file wrote it in a form that is not plain text (a JSON escape), is still checked, and
 * the message for it is a fixed sentence that names no text of the object: the files that a push reads tell the check which
 * names they wrote (`noteEsvNamesWrittenInFile`), and the caller says that its object comes from files (`fromFiles`, which has
 * no default). The list of the written names is of one push: `resetEsvNamesWrittenInFiles` empties it, and each push calls that
 * first (the five engines of the file-set pushes, `pushOrgPrivilegesConfig` and `pushCspConfig`). It is also capped:
 * beyond `MAX_NAMES_WRITTEN_IN_FILES` names every name counts as built, which is the side that shows nothing.
 */

/** How long the list of the ESVs of a tenant is kept, in milliseconds. A write of an ESV by the library clears it earlier (`forgetEsvIndex`). */
export const ESV_INDEX_TTL_MS = 10000;

/** The most characters of a name or an id that a message names: an ESV id is at most 124 characters long. */
const MAX_NAMED = 124;

/** How many placeholders a message names before it says how many more there are. */
const MAX_LISTED = 3;

/** An ESV of the list, reduced to what the check needs: never a value. */
type EsvEntry = {
  id: string;
  loaded: boolean | undefined;
  useInPlaceholders: boolean | undefined;
};

/**
 * What one of the two reads gave: the ESVs by id, and by the lenient spelling of the id (used for the hint in a refusal
 * only, never to decide that an ESV exists), or the error that explains why they are not known.
 */
type ListRead =
  | {
      read: true;
      byId: Map<string, EsvEntry>;
      byLenientId: Map<string, EsvEntry>;
    }
  | { read: false; error: FrodoError };

type EsvIndex = { variables: ListRead; secrets: ListRead };

/** What is kept for a state: the promise of the outcome (it never rejects, so parallel writes share one read) and when it was started. */
type EsvIndexEntry = { at: number; index: Promise<EsvIndex> };

const indexCache = createStateScopedCache<EsvIndexEntry>();
const INDEX_KEY = 'esv-index';

/** The ids that the payload of an import defines, by state, with how many calls declared each. */
const declaredIds = new WeakMap<State, Map<string, number>>();

/**
 * How many distinct names of ESV placeholders the list of the names that files wrote keeps for one push. Past it the list is
 * dropped and every name counts as built, so that the memory of a push with an enormous file set stays bounded and the
 * message shows nothing (the fail-safe side).
 */
export const MAX_NAMES_WRITTEN_IN_FILES = 200000;

/** What files wrote down: the names of the ESV placeholders (before any placeholder was filled), and whether there were too many to keep. */
type WrittenNames = { names: Set<string>; overflowed: boolean };

/** What the files read with a state wrote down, by state. It is of one push: `resetEsvNamesWrittenInFiles` empties it. */
const namesWrittenInFiles = new WeakMap<State, WrittenNames>();

/** Whether a file wrote the name of an ESV placeholder in plain text, in the push that is running with the state. */
const wasWrittenInFile = (state: State, name: string): boolean => {
  const written = namesWrittenInFiles.get(state);
  return (
    written !== undefined && !written.overflowed && written.names.has(name)
  );
};

/** When a notice was last printed, by state and notice, so that a long import does not print the same notice for every script. */
const noticesPrinted = new WeakMap<State, Map<string, number>>();

/**
 * The form of an id that two spellings of a name share: lower case, and `.`, `_` and `-` the same character. It decides
 * nothing: it only finds the ESV that a refusal names as a hint, when the placeholder was written another way than the id.
 * @param {string} id the id of an ESV
 * @returns {string} the lenient form
 */
function lenient(id: string): string {
  return id.toLowerCase().replace(/[._]/g, '-');
}

/**
 * Does the name of the placeholder type a `-`? The platform documents one mapping, `.` of the name for `-` of the id, so a
 * name that types a `-` (`esv.a-b`) is not the documented form of any ESV, also when an ESV with that id exists.
 * @param {EsvPlaceholder} placeholder the placeholder
 * @returns {boolean} true if the name has a `-`
 */
function typesHyphen(placeholder: EsvPlaceholder): boolean {
  return placeholder.name.includes('-');
}

/**
 * Forget the list of the ESVs that was read for a state. The functions of the library that create, update or delete an ESV
 * call it, so that the next script that names a placeholder reads the list again. An ESV that someone else creates (the
 * admin UI, another tool) is seen after at most `ESV_INDEX_TTL_MS`.
 * @param {State} state the state whose list is forgotten; the lists of other states are kept
 */
export function forgetEsvIndex(state: State): void {
  try {
    indexCache.delete(state, INDEX_KEY);
  } catch (error) {
    // The functions that write an ESV call this in a `finally`: it must never throw, or it would replace the error of the
    // write. A state that has no usable host (the cache is keyed to it) never read a list, so there is nothing to forget.
    debugMessage({
      message: `EsvPlaceholderPrecondition.forgetEsvIndex: nothing to forget (${(error as Error).message})`,
      state,
    });
  }
}

/**
 * Declare the ids of the ESVs that the payload of an import is about to write, so that a script or a custom node of the
 * same payload that names one of them is not refused for an ESV that the import creates a moment later. Nothing is read or
 * written. Calls may nest and overlap: an id stays declared until every call that declared it has released it.
 * @param {State} state the state the import runs with
 * @param {Iterable<string>} ids the ids of the variables and secrets of the payload
 * @returns {() => void} the function that releases the ids; call it in a `finally`, once the import is over
 */
export function declareEsvIds(state: State, ids: Iterable<string>): () => void {
  const mine = [...new Set(ids)];
  let counts = declaredIds.get(state);
  if (!counts) {
    counts = new Map<string, number>();
    declaredIds.set(state, counts);
  }
  for (const id of mine) counts.set(id, (counts.get(id) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const id of mine) {
      const left = (counts.get(id) ?? 1) - 1;
      if (left > 0) counts.set(id, left);
      else counts.delete(id);
    }
  };
}

/**
 * Cut a name or an id for a message.
 * @param {string} text the name or the id
 * @returns {string} the text, cut at `MAX_NAMED` characters with `...` if it was longer
 */
function cut(text: string): string {
  return text.length > MAX_NAMED ? `${text.slice(0, MAX_NAMED)}...` : text;
}

/**
 * Name the placeholders of a message: the first three, then how many more.
 * @param {EsvPlaceholder[]} placeholders the placeholders
 * @param {boolean} withIds name the id that each placeholder maps to
 * @param {(placeholder: EsvPlaceholder) => string | undefined} similar the id of an ESV with a similar name, named as a hint
 * @returns {string} the names, as in `&{esv.a} (id esv-a), &{esv.b} (id esv-b; an ESV with a similar name exists: esv-B) and 2 more`
 */
function nameThem(
  placeholders: EsvPlaceholder[],
  withIds: boolean,
  similar?: (placeholder: EsvPlaceholder) => string | undefined
): string {
  const listed = placeholders.slice(0, MAX_LISTED).map((p) => {
    const notes: string[] = [];
    if (withIds) notes.push(`id ${cut(p.esvId)}`);
    const near = similar?.(p);
    if (near !== undefined) {
      notes.push(`an ESV with a similar name exists: ${cut(near)}`);
    }
    return `&{${cut(p.name)}}${notes.length > 0 ? ` (${notes.join('; ')})` : ''}`;
  });
  const more = placeholders.length - listed.length;
  const head = listed.join(', ');
  return more > 0 ? `${head} and ${more} more` : head;
}

/**
 * Name ids in a message: the first three, then how many more.
 * @param {string[]} ids the ids
 * @returns {string} the ids, as in `esv-a, esv-b, esv-c and 2 more`
 */
function nameIds(ids: string[]): string {
  const listed = ids.slice(0, MAX_LISTED).map(cut);
  const more = ids.length - listed.length;
  const head = listed.join(', ');
  return more > 0 ? `${head} and ${more} more` : head;
}

/** How many placeholders a fixed sentence is about: one, or several. */
const several = (count: number) => count !== 1;

/**
 * The words for references whose name no file wrote in plain text: the name was built by filling a placeholder, or a file wrote
 * it in a form that is not plain text (a JSON escape). They name no text of the object, because the name is, or holds, a value
 * that was filled in, which is never shown.
 * @param {number} count how many references
 * @returns {string} `through a value that is filled in or written in a form that is not plain text`, or the same in the plural
 */
function throughFilling(count: number): string {
  return several(count)
    ? 'through values that are filled in or written in forms that are not plain text'
    : 'through a value that is filled in or written in a form that is not plain text';
}

/**
 * The error of a placeholder that does not resolve: both lists were read and none holds the id, or the name types a `-`,
 * which is not the documented form, or the ESV is a secret that is not allowed in placeholders. One message tells each case.
 * A reference that exists only because the files filled a placeholder is told by a fixed sentence, which names no text of the
 * object.
 * @param {EsvPlaceholder[]} missing the placeholders that no ESV matches, that a file wrote
 * @param {string[]} restricted the ids of the secrets that exist and are not allowed in placeholders, that a file wrote
 * @param {(placeholder: EsvPlaceholder) => string | undefined} similar the id of an ESV with a similar name, if there is one
 * @param {string} subject what names the placeholders, as the first words of a sentence: `Script text`
 * @param {number} builtMissing how many references that no ESV matches were built by filling
 * @param {number} builtRestricted how many references to a secret that is not allowed in placeholders were built by filling
 * @returns {FrodoError} the error, with the code `ESV_PLACEHOLDER_UNRESOLVED`
 */
function unresolved(
  missing: EsvPlaceholder[],
  restricted: string[],
  similar: (placeholder: EsvPlaceholder) => string | undefined,
  subject: string,
  builtMissing: number = 0,
  builtRestricted: number = 0
): FrodoError {
  const absent = missing.filter((p) => !typesHyphen(p));
  const hyphenated = missing.filter(typesHyphen);
  const sentences: string[] = [];
  if (absent.length > 0) {
    sentences.push(
      absent.length === 1
        ? `${subject} names an ESV that does not exist in this tenant: ${nameThem(absent, true, similar)}.`
        : `${subject} names ESVs that do not exist in this tenant: ${nameThem(absent, true, similar)}.`
    );
  }
  if (hyphenated.length > 0) {
    sentences.push(
      `${subject} names ${hyphenated.length === 1 ? 'a placeholder' : 'placeholders'} with a '-' in the name, which is not the documented form (each '-' of an ESV id is a '.' in the name, as &{esv.a.b} for esv-a-b): ${nameThem(hyphenated, false, similar)}.`
    );
  }
  if (builtMissing > 0) {
    sentences.push(
      `${subject} names ${several(builtMissing) ? 'ESVs' : 'an ESV'} ${throughFilling(builtMissing)}, and ${several(builtMissing) ? 'those ESVs are' : 'that ESV is'} not found in this tenant (the documented name has a '.' for each '-' of the id).`
    );
  }
  if (restricted.length > 0) {
    sentences.push(
      restricted.length === 1
        ? `ESV ${nameIds(restricted)} exists but is a secret that is not allowed in placeholders.`
        : `ESVs ${nameIds(restricted)} exist but are secrets that are not allowed in placeholders.`
    );
  }
  if (builtRestricted > 0) {
    sentences.push(
      `${subject} names ${several(builtRestricted) ? 'ESVs' : 'an ESV'} ${throughFilling(builtRestricted)}, and ${several(builtRestricted) ? 'they exist but are secrets that are not allowed in placeholders' : 'it exists but is a secret that is not allowed in placeholders'}.`
    );
  }
  return new FrodoError(
    sentences.join(' '),
    null,
    'ESV_PLACEHOLDER_UNRESOLVED'
  );
}

/**
 * The words that name what a check could not verify, in the message of a notice or of an error: the placeholders that a file
 * wrote, with their names, and the ones that the files built by filling, by their number only.
 * @param {EsvPlaceholder[]} plain the placeholders that a file wrote
 * @param {number} built how many references were built by filling
 * @returns {string} the words that follow `names`, as in `an ESV placeholder (&{esv.a})`
 */
function whatIsNamed(plain: EsvPlaceholder[], built: number): string {
  if (built === 0) {
    return `${plain.length === 1 ? 'an ESV placeholder' : 'ESV placeholders'} (${nameThem(plain, false)})`;
  }
  if (plain.length === 0) {
    return `${several(built) ? 'ESV placeholders' : 'an ESV placeholder'} ${throughFilling(built)}`;
  }
  return `ESV placeholders (${nameThem(plain, false)}) and ${several(built) ? `${built} more` : 'one more'} ${throughFilling(built)}`;
}

/**
 * The error of a placeholder that cannot be checked: the ESVs of the tenant could not be read, which is not the same as
 * the tenant holding none.
 * @param {EsvPlaceholder[]} unknown the placeholders that could not be checked, that a file wrote
 * @param {number} built how many references that could not be checked were built by filling: they are told by their number
 * @param {string} reason why the ESVs cannot be read, as in `read failed`
 * @param {Error[]} causes the errors of the reads that failed, kept in `originalErrors`
 * @param {string} subject what names the placeholders, as the first words of a sentence: `Script text`
 * @returns {FrodoError} the error, with the code `ESV_PLACEHOLDER_UNVERIFIED`
 */
function unverified(
  unknown: EsvPlaceholder[],
  built: number,
  reason: string,
  causes: Error[],
  subject: string
): FrodoError {
  const text = `${subject} names ${whatIsNamed(unknown, built)}, but the ESVs of this tenant cannot be read (${reason}), so ${unknown.length + built === 1 ? 'it is' : 'they are'} not verified.`;
  const error = causes.length > 0 ? causes : null;
  return new FrodoError(text, error, 'ESV_PLACEHOLDER_UNVERIFIED');
}

/**
 * Print a notice, unless the same notice was printed for the state less than `ESV_INDEX_TTL_MS` ago.
 * @param {State} state the state whose print handler gets the notice
 * @param {string} key what the notice is about, for example `esv-a|not-applied`
 * @param {string} message the notice
 */
function noticeOnce(state: State, key: string, message: string): void {
  const now = Date.now();
  let printed = noticesPrinted.get(state);
  if (!printed) {
    printed = new Map<string, number>();
    noticesPrinted.set(state, printed);
  }
  const at = printed.get(key);
  if (at !== undefined && now - at >= 0 && now - at < ESV_INDEX_TTL_MS) return;
  printed.set(key, now);
  printMessage({ message, type: 'warn', state });
}

/**
 * Read one list of ESVs and reduce it at once to what the check needs. A variable carries its value in the list; the value
 * is never kept, printed or logged here.
 * @param {'variables' | 'secrets'} kind which list
 * @param {State} state the state to read with
 * @returns {Promise<ListRead>} the entries, or the error that explains why they are not known; never rejects
 */
async function readList(
  kind: 'variables' | 'secrets',
  state: State
): Promise<ListRead> {
  try {
    const answer =
      kind === 'variables'
        ? await getVariables({ state })
        : await getSecrets({ state });
    const items = itemsOfPage<{
      _id?: unknown;
      loaded?: unknown;
      useInPlaceholders?: unknown;
    }>(answer, `ESV ${kind}`);
    const byId = new Map<string, EsvEntry>();
    const byLenientId = new Map<string, EsvEntry>();
    for (const item of items) {
      if (!item || typeof item._id !== 'string') continue;
      const entry: EsvEntry = {
        id: item._id,
        loaded: typeof item.loaded === 'boolean' ? item.loaded : undefined,
        useInPlaceholders:
          typeof item.useInPlaceholders === 'boolean'
            ? item.useInPlaceholders
            : undefined,
      };
      byId.set(entry.id, entry);
      if (!byLenientId.has(lenient(entry.id))) {
        byLenientId.set(lenient(entry.id), entry);
      }
    }
    return { read: true, byId, byLenientId };
  } catch (caught) {
    return {
      read: false,
      error: wrapFailure(`Error reading ESV ${kind}`, caught),
    };
  }
}

/**
 * Read both lists, one after the other.
 * @param {State} state the state to read with
 * @returns {Promise<EsvIndex>} what the two reads gave; never rejects
 */
async function readIndex(state: State): Promise<EsvIndex> {
  const variables = await readList('variables', state);
  const secrets = await readList('secrets', state);
  return { variables, secrets };
}

/**
 * The list of the ESVs of the tenant, from the cache when it is younger than `ESV_INDEX_TTL_MS`. A failed read is kept for
 * the same time, so that a long import does not send a failing request for every script. Calls that overlap share one read.
 * @param {State} state the state to read with
 * @returns {Promise<EsvIndex>} what the reads gave
 */
function esvIndex(state: State): Promise<EsvIndex> {
  const now = Date.now();
  const cached = indexCache.get(state, INDEX_KEY);
  if (cached && now - cached.at >= 0 && now - cached.at < ESV_INDEX_TTL_MS) {
    return cached.index;
  }
  const index = readIndex(state);
  indexCache.set(state, INDEX_KEY, { at: now, index });
  return index;
}

/**
 * Is the scope that reads the ESVs known to be missing from the credential? An unknown scope (no token, or a token that
 * names none) is not a missing one: the request layer decides then. The same comparison as the request layer's gate
 * (`scopeSatisfies`), made here so that no request, and no escalation of the credential, starts.
 * @param {State} state the state
 * @returns {boolean} true if the granted scope is known and does not cover the scope that reads the ESVs
 */
function esvReadScopeIsMissing(state: State): boolean {
  const granted = (state.getBearerTokenMeta()?.scope ?? '')
    .split(' ')
    .filter(Boolean);
  if (granted.length === 0) return false;
  return !granted.some((g) =>
    scopeSatisfies(g, Constants.AVAILABLE_SCOPES.ESVReadScope)
  );
}

/**
 * Tell the check which ESV placeholders a file wrote, before the placeholders of the file are filled. A push reads its files
 * through the functions that fill them, and each of those calls this with the text as the reader gave it. The object that is
 * checked later has its placeholders filled, and a reference whose name no file wrote (`&{esv.${PART}}` filled with a value)
 * exists only because of the value, which is never shown: the message for it names nothing of the object (see
 * `assertEsvPlaceholdersInDataBeforeWrite`, `fromFiles`). A text that holds no `&{esv.` costs one search and keeps nothing.
 * The list is of one push and capped: see `resetEsvNamesWrittenInFiles` and `MAX_NAMES_WRITTEN_IN_FILES`.
 * @param {object} params structured and named parameters
 * @param {string} params.text the text of the file as it was read, with its placeholders not filled
 * @param {State} params.state the state the push runs with
 */
export function noteEsvNamesWrittenInFile({
  text,
  state,
}: {
  text: string;
  state: State;
}): void {
  if (!text.includes('&{esv.')) return;
  let written = namesWrittenInFiles.get(state);
  if (!written) {
    written = { names: new Set<string>(), overflowed: false };
    namesWrittenInFiles.set(state, written);
  }
  if (written.overflowed) return;
  for (const placeholder of findEsvPlaceholders(text)) {
    written.names.add(placeholder.name);
    if (written.names.size > MAX_NAMES_WRITTEN_IN_FILES) {
      // too many to keep: drop them, and every name counts as built until the push ends
      written.names.clear();
      written.overflowed = true;
      return;
    }
  }
}

/**
 * Empty the list of the names that files wrote, at the entry of a push, so that a name that an earlier push of the same state
 * wrote does not make a name of this push look written. This is the one function that does it, and each push calls it first,
 * before it reads a file: the five engines of the file-set pushes (`mergeAndWriteSingleton`, `mergeAndWriteList`,
 * `mergeAndWriteRealmList`, `mergeAndWriteObjectFolders`, `mergeAndWriteRealmSingletons`) and the two pushes that write without
 * an engine (`pushOrgPrivilegesConfig`, `pushCspConfig`). Two pushes that run at the same time with one state share the list:
 * the one that starts later empties what the other has noted, so that more names count as built, which is the side that shows
 * nothing.
 * @param {State} state the state the push runs with
 */
export function resetEsvNamesWrittenInFiles(state: State): void {
  namesWrittenInFiles.delete(state);
}

/** What names script text in a message, as the first words of a sentence (a debug line says it in lower case). */
const SCRIPT_TEXT = 'Script text';

/** What names the values of an object that a push writes, when the caller says no other words. */
const CONFIGURATION = 'Configuration';

/**
 * Refuse the write of script text that names an ESV placeholder `&{esv.<name>}` (no default) for an ESV that the tenant does not
 * hold, before anything is written.
 *
 * @remarks
 * Call it with the text that is about to be sent, decoded and joined (a script that is sent as base64 is decoded first), at
 * every place where script text reaches the tenant; a test fails for a call of the api writers without it. A text that names
 * no such placeholder returns at once and reads nothing. The whole text is read, comments included: the platform reads them
 * too. A placeholder with a default, a placeholder of another namespace and a bare `esv.x` are not checked, and neither is a
 * form that the scanner does not know (see `findEsvPlaceholders`).
 *
 * The ESV of a placeholder is the id of the one mapping the platform documents (each `.` of the name is a `-` of the id);
 * nothing else is folded. A placeholder whose name types a `-` (`&{esv.a-b}`) is refused, also when the ESV `esv-a-b` exists.
 * When no ESV has the id but one with a similar spelling (case, `_`, `-`, `.`) does, the refusal names its id as a hint. An
 * ESV that exists but is a secret that is not allowed in placeholders is refused too. An ESV that exists but is not applied
 * yet is a notice (`printMessage`, type `warn`). On a tenant that is known not to be a Cloud tenant there are no ESVs to ask
 * for: a notice, no refusal. A deployment type that is not known is asked like a Cloud tenant and refused when the ESVs
 * cannot be read.
 *
 * The list of the ESVs is kept for `ESV_INDEX_TTL_MS`, a failed read as well: one failing request refuses every script of a
 * long import for that time, and a cause that is repaired without a write of an ESV by this library (a scope, a credential)
 * is seen after it. An ESV that someone else removes (another process, the admin UI) stays present for the same time.
 *
 * It never puts the value of an ESV in an error, a message or a log line: the variables are read with their values, and
 * each is reduced to its id and two flags the moment it is read.
 * @param {object} params structured and named parameters
 * @param {string} params.text the text that is about to be written
 * @param {State} params.state the state object
 * @throws {FrodoError} `ESV_PLACEHOLDER_UNRESOLVED` if a placeholder names an ESV that does not exist (or names it in a form that
 * is not the documented one, or the ESV is a secret that is not allowed in placeholders), `ESV_PLACEHOLDER_UNVERIFIED` if the
 * ESVs of a Cloud tenant cannot be read; nothing has been written
 */
export async function assertEsvPlaceholdersBeforeWrite({
  text,
  state,
}: {
  text: string;
  state: State;
}): Promise<void> {
  await assertPlaceholdersBeforeWrite({
    placeholders: () => findEsvPlaceholders(text),
    subject: SCRIPT_TEXT,
    state,
  });
}

/**
 * Refuse the write of an object that names an ESV placeholder `&{esv.<name>}` (no default) in one of its strings or member names,
 * for an ESV that the tenant does not hold, before anything is written.
 *
 * @remarks
 * It is the check of {@link assertEsvPlaceholdersBeforeWrite} for the values that a push of a file set writes, and decides in
 * the same way: the same two codes, the same state option that allows an unresolved placeholder, the same ids declared by an
 * import (`declareEsvIds`), the same lists of ESVs kept for `ESV_INDEX_TTL_MS`, the same skips (a deployment that is known not
 * to be a Cloud tenant gets a notice; the scope that reads the ESVs known to be missing refuses with no request) and the same
 * notice for an ESV that is not applied yet. Call it with the object that is about to be sent, after what the object holds
 * from other files was put into it and its own placeholders were filled, and before the write. The object is read as
 * {@link findEsvPlaceholdersInData} reads it, script text in a member included; a text that is checked as script text by its
 * own write is left out of the object by the caller, so that it is not checked twice. An object that names no placeholder that
 * needs its ESV returns at once and reads nothing: no request, no state.
 *
 * The message names the placeholders and the ids, never a value of the object and never a value of an ESV. An object that comes
 * from files (`fromFiles`) had its placeholders filled, and a name that a placeholder built (`&{esv.${PART}}`) holds the value
 * that filled it: such a reference is checked like any other, and the message for it is a fixed sentence that names no text of
 * the object, with the same code. A name is a built one when no file that the running push read with the state wrote it in
 * plain text (see `noteEsvNamesWrittenInFile`); an object that does not come from files is told as it is. The data of a file set
 * must pass `fromFiles: true`.
 * @param {object} params structured and named parameters
 * @param {unknown} params.data the object that is about to be written (any data: only its strings and member names are read)
 * @param {string} params.subject Optional. What names the placeholders, as the first words of a sentence, for example `Configuration`: words only, never a value of the object. Default: `Configuration`
 * @param {boolean} params.fromFiles Required, with no default, so that a caller that forgets it does not compile. True if the object was read from files whose placeholders were filled (the data of a file set must pass `fromFiles: true`): a name that no file wrote in plain text is never shown. False only for data that no file made: its names are told as they are. At run time anything but `false` counts as true, the side that shows nothing
 * @param {State} params.state the state object
 * @throws {FrodoError} `ESV_PLACEHOLDER_UNRESOLVED` if a placeholder names an ESV that does not exist (or names it in a form that
 * is not the documented one, or the ESV is a secret that is not allowed in placeholders), `ESV_PLACEHOLDER_UNVERIFIED` if the
 * ESVs of a Cloud tenant cannot be read; nothing has been written. The error of a failed read is kept in `originalErrors` and
 * holds the request that failed: a caller that keeps the error gives it back through `withoutRequest`
 */
export async function assertEsvPlaceholdersInDataBeforeWrite({
  data,
  subject = CONFIGURATION,
  fromFiles,
  state,
}: {
  data: unknown;
  subject?: string;
  fromFiles: boolean;
  state: State;
}): Promise<void> {
  await assertPlaceholdersBeforeWrite({
    placeholders: () => findEsvPlaceholdersInData(data),
    // only an explicit `false` names every name: a caller that gives nothing (a JavaScript caller) gets the side that shows nothing
    isBuilt:
      fromFiles === false
        ? () => false
        : (placeholder) => !wasWrittenInFile(state, placeholder.name),
    subject,
    state,
  });
}

/**
 * The decision of both checks, once the placeholders of what is to be written are known: the steps from the second, in order,
 * after the first has found that something has to be checked.
 * @param {() => EsvPlaceholder[]} placeholders finds the placeholders of what is to be written (the scan of the text or the walk of the object)
 * @param {(placeholder: EsvPlaceholder) => boolean} isBuilt Optional. True for a placeholder whose name no file wrote, which a message never names. Default: none
 * @param {string} subject what names the placeholders in a message, as the first words of a sentence
 * @param {State} state the state object
 */
async function assertPlaceholdersBeforeWrite({
  placeholders: findPlaceholders,
  isBuilt,
  subject,
  state,
}: {
  placeholders: () => EsvPlaceholder[];
  isBuilt?: (placeholder: EsvPlaceholder) => boolean;
  subject: string;
  state: State;
}): Promise<void> {
  // 1. nothing that needs its ESV: nothing else is looked at
  const placeholders = findPlaceholders().filter(
    (p) => !p.withDefault && !p.insideDefault
  );
  if (placeholders.length === 0) return;

  // 2. the caller allows it
  if (state.getAllowUnresolvedEsvPlaceholders()) {
    debugMessage({
      message: `EsvPlaceholderPrecondition: ${placeholders.length} ESV placeholder(s) in ${subject.toLowerCase()} were not checked: unresolved ESV placeholders are allowed`,
      state,
    });
    return;
  }

  // 3. what the payload of this import defines
  const declared = declaredIds.get(state);
  const open = declared
    ? placeholders.filter((p) => typesHyphen(p) || !declared.has(p.esvId))
    : placeholders;
  if (open.length === 0) return;
  // what a message may name: the placeholders that a file wrote, and the others by their number
  const builtOf = isBuilt ?? (() => false);
  const openPlain = open.filter((p) => !builtOf(p));
  const openBuilt = open.length - openPlain.length;

  // 4. a tenant that is not a Cloud tenant has no ESV to ask for (an unknown deployment type is asked, a failure refuses)
  const deploymentType = state.getDeploymentType();
  if (
    deploymentType &&
    deploymentType !== Constants.CLOUD_DEPLOYMENT_TYPE_KEY
  ) {
    noticeOnce(
      state,
      `not-cloud|${openPlain.map((p) => p.esvId).join(',')}|${openBuilt}`,
      openBuilt === 0
        ? `${subject} names an ESV placeholder (${nameThem(openPlain, false)}), but this deployment has no ESV API, so it is not verified.`
        : `${subject} names ${whatIsNamed(openPlain, openBuilt)}, but this deployment has no ESV API, so ${open.length === 1 ? 'it is' : 'they are'} not verified.`
    );
    return;
  }

  // 5. no request, no escalation of the credential, when the scope is known to be missing
  if (esvReadScopeIsMissing(state)) {
    throw unverified(
      openPlain,
      openBuilt,
      `scope ${Constants.AVAILABLE_SCOPES.ESVReadScope} not granted`,
      [],
      subject
    );
  }

  // 6. the ESVs of the tenant: the id of the documented mapping, exactly, and no other spelling of it
  const { variables, secrets } = await esvIndex(state);
  const lists = [variables, secrets];
  const find = (p: EsvPlaceholder): EsvEntry | undefined => {
    if (typesHyphen(p)) return undefined;
    for (const list of lists) {
      if (!list.read) continue;
      const exact = list.byId.get(p.esvId);
      if (exact) return exact;
    }
    return undefined;
  };
  // the id of an ESV that is spelled differently (case, `_`, `-` or `.`), named in a refusal as a hint and never accepted
  const similarId = (p: EsvPlaceholder): string | undefined => {
    for (const list of lists) {
      if (!list.read) continue;
      const near = list.byLenientId.get(lenient(p.esvId));
      if (near) return near.id;
    }
    return undefined;
  };
  const found = open.map((p) => ({
    placeholder: p,
    entry: find(p),
    built: builtOf(p),
  }));
  const absentAll = found.filter((f) => !f.entry);
  const absent = absentAll.filter((f) => !f.built).map((f) => f.placeholder);
  const builtAbsent = absentAll.length - absent.length;
  const restrictedAll = found.filter(
    (f) => f.entry?.useInPlaceholders === false
  );
  const restricted = [
    ...new Set(
      restrictedAll.filter((f) => !f.built).map((f) => f.placeholder.esvId)
    ),
  ];
  const builtRestricted = restrictedAll.filter((f) => f.built).length;
  if (absentAll.length > 0) {
    if (variables.read && secrets.read) {
      throw unresolved(
        absent,
        restricted,
        similarId,
        subject,
        builtAbsent,
        builtRestricted
      );
    }
    const failed = lists.filter(
      (list): list is { read: false; error: FrodoError } => !list.read
    );
    const reason =
      failed.length === 2
        ? 'read failed'
        : variables.read
          ? 'the list of secrets could not be read'
          : 'the list of variables could not be read';
    throw unverified(
      absent,
      builtAbsent,
      reason,
      failed.map((list) => list.error),
      subject
    );
  }
  if (restrictedAll.length > 0) {
    throw unresolved([], restricted, similarId, subject, 0, builtRestricted);
  }
  for (const { placeholder, entry, built } of found) {
    if (entry?.loaded === false) {
      noticeOnce(
        state,
        built ? 'built|not-applied' : `${placeholder.esvId}|not-applied`,
        built
          ? `An ESV that is named ${throughFilling(1)} exists but is not applied yet; the placeholder resolves after the next apply.`
          : `ESV ${cut(placeholder.esvId)} exists but is not applied yet; the placeholder resolves after the next apply.`
      );
    }
  }
}
