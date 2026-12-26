import Constants from '../../shared/Constants';
import { type State } from '../../shared/State';
import {
  assertFileSetPath,
  sameOnAnyFileSystem,
} from '../../utils/FileSetPathUtils';
import {
  buildFileSet,
  type FileSetReader,
  type VirtualFile,
} from '../../utils/FileSetUtils';
import { createVariableNames } from '../../utils/secrets/PullRule';
import { FrodoError } from '../FrodoError';
import {
  type PullFinding,
  type PullResult,
  type PushOutcome,
} from '../OpsTypes';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  resetEsvNamesWrittenInFiles,
} from './EsvPlaceholderPrecondition';
import {
  fileOfObject,
  holdsFolder,
  inRealm,
  isCloudRootRealm,
  noFolderSentence,
  noFolderWords,
  ownedFoldersOf,
  readFileSetJson,
  realmFolderIfName,
  realmsOfTree,
  realmsToVisit,
  runPerObject,
  statusWords,
  withoutRequest,
} from './FileSetEngine';
import { SecretRefusal, type TypeSecrets } from './SecretRuleStep';

/**
 * The parts of a pull to a file set and a push from one for a type that has one object in every realm: its file is at a path
 * that depends on the realm, there is no list of objects in the realm, and no id of the object is chosen by the person who made
 * the file. The password policy is such a type (one config entity for each realm), and so are the authentication settings of a
 * realm. The engine of the lists of objects in every realm (`splitRealmList` and its siblings in `FileSetEngine.ts`) cannot serve
 * them: it has a folder of files for each realm and an id for each file, which a type with one object has no use for.
 *
 * What the functions here know is what is about the realms: which realms are visited, that a realm that fails leaves the
 * others, that the root realm of a Cloud deployment is answered and not visited, that a realm that does not offer the type is a
 * notice, the realm of the state while a realm is worked on, and the ids of the findings and of the outcomes, which are the
 * folder of the realm (the object of a realm has no other name). A type tells the engine only what is its own: the path of the
 * file, the id of the object (or that it has none), and what the files keep.
 *
 * The engine reads no tenant and no file of its own accord, prints nothing and knows nothing about who calls it. These
 * functions are internal: none is on the facade.
 */

/**
 * What a type with one object in every realm tells the engine about itself.
 * @property {TypeSecrets} type the type, whose rule for secrets a pull applies to the object of each realm
 * @property {(realmFolder: string) => string} pathOf the path of the file of a realm in the file set, from the folder of the realm below `realms` (`root` for the root realm); the path is checked as a path of a file set, and a realm for which none can be made is a finding of the kind `refused`
 * @property {((realm: string) => string) | null} idOf the id of the object of a realm, which is made from the name of the realm and so is never read from a file name. A pull writes no file for an object that holds another `_id`, and a push refuses a file that holds another `_id`, so that a file set cannot point a push at another config entity. `null` for a type whose object holds no id: the file is then taken as it is
 * @property {boolean} keepRev true if the files keep the `_rev` keys
 * @property {boolean} keepModifiedProperties Optional. True if the files keep the modified properties. Default: false, the rule of the files of the single-object types
 * @property {boolean} ownsFolder true if the set owns the folder of the file of each realm that was read (the folder holds nothing but this type, so a consumer that cleans owned folders may remove what the tenant no longer has); false if the folder also holds the files of other types
 * @property {(parameters: { data: Record<string, unknown>; id: string }) => Record<string, unknown>} unwrap Optional. Takes the object out of a file that holds it inside a wrapper (`{ "idm": { "<id>": { ... } } }`), before the id is checked: a push accepts both forms. It is given the data of the file with its placeholders filled, and the id of the object; it gives what is to be checked, and gives the data back unchanged for a file that is not wrapped
 * @property {(realm: string, state: State) => string | undefined} unsupported Optional. Says why the type is not handled in a realm: a sentence, or `undefined` for a realm that it is handled in. No request is sent for such a realm. A pull says the sentence in a finding, of the kind `refused` when the realm was asked for and `notice` in a pull of every realm. A push gives it as the error of the realm when the realm was asked for or the file set has the folder of the type for it
 * @property {(object: Record<string, unknown>) => string | undefined} refuseAsWritten Optional. Says what in the object of a file keeps it out of a tenant, as the file holds it, before its placeholders are filled (a placeholder that stands for a whole value is read as `null`): a sentence that names the place and never shows a value, or `undefined`. It is the way for a type to take a secret only from a variable, and never one that a person wrote into the file
 * @property {(object: Record<string, unknown>) => string | undefined} refuse Optional. Says what in an object keeps it out of a file set and out of a tenant: a sentence that names the place and never shows a value, or `undefined` for an object that is fit. A pull writes no file for an object that it refuses (a finding of the kind `refused` that holds the sentence), and a push sends no request for a file that it refuses (the error of the outcome holds the sentence). It is the way for a type to keep a rule about a secret on both sides, so that no pull writes what a push would refuse. It is given the object as the tenant answered it, and the object of a file with its placeholders filled and taken out of its wrapper (what a push would send)
 */
export type RealmSingletonSpec = {
  type: TypeSecrets;
  pathOf: (realmFolder: string) => string;
  idOf: ((realm: string) => string) | null;
  keepRev: boolean;
  keepModifiedProperties?: boolean;
  ownsFolder: boolean;
  unwrap?: (parameters: {
    data: Record<string, unknown>;
    id: string;
  }) => Record<string, unknown>;
  refuse?: (object: Record<string, unknown>) => string | undefined;
  refuseAsWritten?: (object: Record<string, unknown>) => string | undefined;
  unsupported?: (realm: string, state: State) => string | undefined;
};

/**
 * What a read of one realm gave: that the realm does not offer the type, or the object of the realm as the tenant answered it.
 */
export type RealmSingletonRead =
  { offered: false } | { offered?: true; object: unknown };

/**
 * What the tenant answered for one realm of a pull: the realm, and what the type read in it or why it could not.
 */
export type RealmSingletonAnswer =
  | { realm: string; read: RealmSingletonRead }
  | { realm: string; error: unknown };

/** The longest text of the cause that a finding holds, in characters. */
const CAUSE_IN_FINDING = 500;

/**
 * The cause of a failed read as a finding shows it: the combined message of the error (the error, the request that failed and what
 * the tenant said), on one line, in a form that a terminal shows safely. The message is text of the tenant, so every control
 * character, bidirectional control, zero-width character, separator of lines or paragraphs and lone surrogate is written as
 * `\u{...}`, a line break of the message becomes ` | `, and a long message is cut and ends with a mark.
 * @param {unknown} error what the read threw
 * @returns {string} the cause for a message
 */
function causeInFinding(error: unknown): string {
  const text =
    error instanceof FrodoError
      ? error.getCombinedMessage()
      : error instanceof Error
        ? error.message
        : String(error);
  let shown = '';
  for (const character of text.replace(/\r?\n[ \t]*/g, ' | ')) {
    const piece = /[\p{C}\p{Zl}\p{Zp}]/u.test(character)
      ? `\\u{${character.codePointAt(0)?.toString(16)}}`
      : character;
    if (shown.length + piece.length > CAUSE_IN_FINDING) return `${shown}...`;
    shown += piece;
  }
  return shown;
}

/** Whether a value is a JSON object: not `null`, not an array. */
const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Split what the tenant answered, realm by realm, into a file set of one file for each realm that was read, and say what could
 * not be written. Pure: it reads no tenant and no file and prints nothing, and the answers are not changed.
 * - A realm that is not a name or a path of names (`..`, `a%2fb`, `;x`, `${x}`) is a finding of the kind `refused` and leaves no
 *   file. A realm whose read failed (`error`) is a finding of the kind `unreadable` that names the realm folder and holds the
 *   cause (the combined message of the error, with the request that failed, written so that a terminal shows it safely and cut):
 *   the realm leaves no file and no owned folder, and the other realms are still written. A realm that does not offer the type
 *   is a finding of the kind `notice` and leaves no file and no owned folder either.
 * - An answer that is not an object is `unreadable`; an object whose `_id` is not the id that the type gives the realm
 *   (`idOf`) is `refused`, because a push would refuse its file (a pull never writes a file that a push refuses); so is an
 *   object that the type refuses (`refuse`), with the sentence of the type as the message. A realm for
 *   which the path of the file cannot be made is `refused`, and a realm whose file has the path of an earlier realm on a file
 *   system that ignores case or Unicode form is a `collision` (the finding names the earlier realm folder as `firstId`).
 * - The id of a finding is the folder of the realm. No message holds an id.
 * The findings are in the order of the answers.
 * @param {RealmSingletonAnswer[]} answers what the tenant answered, realm by realm
 * @param {RealmSingletonSpec} spec what the type is
 * @returns {PullResult} the file set of every realm that was read, and the findings
 */
export function splitRealmSingletons({
  answers,
  spec,
}: {
  answers: RealmSingletonAnswer[];
  spec: RealmSingletonSpec;
}): PullResult {
  const files: VirtualFile[] = [];
  const ownedFolders: string[] = [];
  const findings: PullFinding[] = [];
  const firstOfPath = new Map<string, string>();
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
    if ('error' in answer) {
      findings.push({
        kind: 'unreadable',
        id: realmFolder,
        message: `the realm could not be read: ${causeInFinding(answer.error)}`,
      });
      continue;
    }
    if (answer.read.offered === false) {
      findings.push({
        kind: 'notice',
        id: realmFolder,
        message: 'the realm does not offer this type of object',
      });
      continue;
    }
    const { object } = answer.read;
    if (!isJsonObject(object)) {
      findings.push({
        kind: 'unreadable',
        id: realmFolder,
        message: 'the answer is not an object',
      });
      continue;
    }
    if (spec.idOf !== null && object._id !== spec.idOf(answer.realm)) {
      findings.push({
        kind: 'refused',
        id: realmFolder,
        message:
          'its _id is not the id that the object of this type has in a realm: a push would refuse the file',
      });
      continue;
    }
    const refusal = spec.refuse?.(object);
    if (refusal !== undefined) {
      findings.push({ kind: 'refused', id: realmFolder, message: refusal });
      continue;
    }
    let path: string;
    try {
      path = spec.pathOf(realmFolder);
      assertFileSetPath(path);
    } catch {
      findings.push({
        kind: 'refused',
        id: realmFolder,
        message: 'it leaves no file name',
      });
      continue;
    }
    const key = sameOnAnyFileSystem(path);
    const first = firstOfPath.get(key);
    if (first !== undefined) {
      findings.push({
        kind: 'collision',
        id: realmFolder,
        firstId: first,
        message: 'another realm has the same file name',
      });
      continue;
    }
    firstOfPath.set(key, realmFolder);
    const told: string[] = [];
    try {
      files.push(
        fileOfObject({
          path,
          object,
          keepRev: spec.keepRev,
          keepModifiedProperties: spec.keepModifiedProperties ?? false,
          type: spec.type,
          realm: realmFolder,
          name: '',
          names,
          tell: (message) => told.push(message),
        })
      );
    } catch (error) {
      if (!(error instanceof SecretRefusal)) throw error;
      findings.push({
        kind: 'refused',
        id: realmFolder,
        message: error.message,
      });
      continue;
    }
    for (const message of told) {
      findings.push({ kind: 'notice', id: realmFolder, message });
    }
    if (spec.ownsFolder) ownedFolders.push(...ownedFoldersOf(path));
  }
  return { fileSet: buildFileSet({ files, ownedFolders }), findings };
}

/**
 * Pull the object of a type that has one object in every realm, and split it (see {@link splitRealmSingletons}): read what the
 * type reads in each realm that is visited, with the state set to the realm and put back afterwards, even when the read throws.
 * - The realms are the realm that was asked for, or every realm of the deployment (`realmNames`, which is called only when no
 *   realm was asked for: the engine reads no tenant).
 * - The root realm of a Cloud deployment is never visited: when it was asked for, the answer is one finding of the kind `notice`
 *   and an empty set, and no request; when it came from the list of realms, it is left out.
 * - A realm that is not a name reaches no request. A realm whose read throws is the finding of that realm, and the other realms
 *   are still read. A list of realms that cannot be read is one finding of the kind `unreadable` that names the list (`realms`),
 *   with the status and nothing else of the request, and an empty set.
 * @param {string} realm Optional. The one realm to pull; none, or the default key, means every realm
 * @param {() => Promise<string[]>} realmNames gives the names of every realm of the deployment; it is called only when no realm was asked for
 * @param {(realm: string) => Promise<RealmSingletonRead>} readRealm reads what the type reads in a realm, with the state set to the realm
 * @param {RealmSingletonSpec} spec what the type is
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set of every realm that was read, and the findings
 */
export async function readAndSplitRealmSingletons({
  realm,
  realmNames,
  readRealm,
  spec,
  state,
}: {
  realm?: string;
  realmNames: () => Promise<string[]>;
  readRealm: (realm: string) => Promise<RealmSingletonRead>;
  spec: RealmSingletonSpec;
  state: State;
}): Promise<PullResult> {
  const nothing = (finding: PullFinding): PullResult => ({
    fileSet: buildFileSet({ files: [], ownedFolders: [] }),
    findings: [finding],
  });
  if (isCloudRootRealm({ realm, state })) {
    return nothing({
      kind: 'notice',
      id: 'root',
      message:
        'the root realm of a Cloud deployment has no objects of this type',
    });
  }
  let visits: string[];
  try {
    visits = await realmsToVisit({ realm, realmNames, state });
  } catch (error) {
    // the list of realms is the one read that no realm can stand for: the finding names the list, and nothing was read
    return nothing({
      kind: 'unreadable',
      id: 'realms',
      message: `the list of realms could not be read${statusWords(error)}`,
    });
  }
  const answers: RealmSingletonAnswer[] = [];
  const unsupported: PullFinding[] = [];
  const asked = realm !== undefined && realm !== Constants.DEFAULT_REALM_KEY;
  for (const visit of visits) {
    // a realm that is not a name is not read: the split says so
    const folder = realmFolderIfName(visit);
    if (folder === undefined) {
      answers.push({ realm: visit, error: undefined });
      continue;
    }
    const why = spec.unsupported?.(visit, state);
    if (why !== undefined) {
      unsupported.push({
        kind: asked ? 'refused' : 'notice',
        id: folder,
        message: why,
      });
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
  const split = splitRealmSingletons({ answers, spec });
  return { ...split, findings: [...unsupported, ...split.findings] };
}

/**
 * The file of one realm of a file set, read for a push or a merge.
 * @property {string} realm the realm, as the state names it
 * @property {string} realmFolder Optional. The folder of the realm below `realms`; not there when the realm is not a name
 * @property {string} path Optional. The path of the file of the realm; not there when the realm is not a name or no path can be made
 * @property {Record<string, unknown>} object Optional. The object of the realm, with its placeholders filled, taken out of its wrapper and checked
 * @property {boolean} missing Optional. True when the file set has no file for the realm
 * @property {FrodoError} error Optional. Why the file could not be used
 */
export type RealmSingletonFile = {
  realm: string;
  realmFolder?: string;
  path?: string;
  object?: Record<string, unknown>;
  missing?: true;
  error?: FrodoError;
};

/**
 * Read the file of one realm, and check it: it is JSON once the placeholders are filled, it is an object (taken out of its
 * wrapper when the spec says how), for a type whose object has an id it holds the id that the type gives the realm, and the type
 * does not refuse it (`refuse` of the spec). The comparison of the ids is exact (no case folding, no trimming, no Unicode normalisation), and no message holds the id that the
 * file holds, which can be the value of a placeholder.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm the realm
 * @param {string} path the path of the file
 * @param {RealmSingletonSpec} spec what the type is
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, unknown> | undefined>} the object, or undefined when there is no file
 * @throws {FrodoError} if the file cannot be read, a placeholder has no value, the text is not JSON, the file does not hold an object, the object holds no id that is a text or holds the id of another object, or the type refuses the object (the error holds the sentence of the type, which names a place and never a value)
 */
async function objectOfRealmFile(
  reader: FileSetReader,
  realm: string,
  path: string,
  spec: RealmSingletonSpec,
  state: State
): Promise<Record<string, unknown> | undefined> {
  let written: unknown;
  const read = await readFileSetJson({
    reader,
    path,
    state,
    asWritten: (data) => {
      written = data;
    },
  });
  if (read === undefined) return undefined;
  if (!isJsonObject(read)) {
    throw new FrodoError(`The file ${path} does not hold a JSON object.`);
  }
  let object = read;
  if (spec.idOf !== null) {
    const id = spec.idOf(realm);
    object = spec.unwrap ? spec.unwrap({ data: read, id }) : read;
    const held = isJsonObject(object) ? object._id : undefined;
    if (typeof held !== 'string' || held === '') {
      throw new FrodoError(`The file ${path} holds no _id that is a text.`);
    }
    if (held !== id) {
      throw new FrodoError(
        `The file ${path} does not hold the id of this type in this realm, ${JSON.stringify(id)}.`
      );
    }
  }
  const refusal =
    spec.refuse?.(object) ??
    (isJsonObject(written) ? spec.refuseAsWritten?.(written) : undefined);
  if (refusal !== undefined) {
    throw new FrodoError(`The file ${path} is refused: ${refusal}`);
  }
  return object;
}

/**
 * Merge a file set back, realm by realm: for each realm that is visited, the one file of the type, read as {@link readFileSetJson}
 * reads it and checked (see above). Pure but for what the reader reads: only the files of the realms are read.
 * - The realms are the realm that was asked for, or the folders below `realms` (the reader is asked to list `realms` only then).
 *   The root realm of a Cloud deployment is never visited, and gives nothing.
 * - A realm that is not a name or a path of names reaches nothing: its result has the error. A realm whose file cannot be used
 *   has its error and the path, and the other realms are still read. A realm that has no file is `missing`.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; none, or the default key, means every realm that the file set has a folder for
 * @param {RealmSingletonSpec} spec what the type is
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<RealmSingletonFile[]>} one result for each realm that was visited, in the order visited
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergeRealmSingletons({
  reader,
  realm,
  spec,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  spec: RealmSingletonSpec;
  state: State;
}): Promise<RealmSingletonFile[]> {
  const results: RealmSingletonFile[] = [];
  for (const visit of await realmsToVisit({
    realm,
    realmNames: () => realmsOfTree(reader, 'realm-name', state),
    state,
  })) {
    const realmFolder = realmFolderIfName(visit);
    if (realmFolder === undefined) {
      results.push({
        realm: visit,
        error: new FrodoError(noFolderSentence(visit)),
      });
      continue;
    }
    let path: string;
    try {
      path = spec.pathOf(realmFolder);
      assertFileSetPath(path);
    } catch (error) {
      results.push({
        realm: visit,
        realmFolder,
        error: new FrodoError(
          `The file of the realm ${realmFolder} has no path that a file set can hold.`,
          error
        ),
      });
      continue;
    }
    const why = spec.unsupported?.(visit, state);
    if (why !== undefined) {
      const asked =
        realm !== undefined && realm !== Constants.DEFAULT_REALM_KEY;
      // a folder of the type for such a realm was made to be pushed, so it is not left out without a word
      const given =
        asked ||
        (await holdsFolder(reader, path.slice(0, path.lastIndexOf('/'))));
      results.push(
        given
          ? { realm: visit, realmFolder, path, error: new FrodoError(why) }
          : { realm: visit, realmFolder, path, missing: true }
      );
      continue;
    }
    try {
      const object = await objectOfRealmFile(reader, visit, path, spec, state);
      results.push(
        object === undefined
          ? { realm: visit, realmFolder, path, missing: true }
          : { realm: visit, realmFolder, path, object }
      );
    } catch (error) {
      results.push({
        realm: visit,
        realmFolder,
        path,
        error:
          error instanceof FrodoError
            ? error
            : new FrodoError(`Error reading the file ${path}`, error),
      });
    }
  }
  return results;
}

/**
 * Push the object of a type that has one object in every realm: merge the files with {@link mergeRealmSingletons}, then write the
 * object of each realm with the state set to the realm (put back afterwards), realm by realm in the order of the merge. Whatever
 * fails for a realm is the error of its outcome and the other realms are written. The tenant is not asked for its realms: the
 * realms are the realm that was asked for, or the folders of the file set.
 * - The id of an outcome is the folder of the realm; for a file that could not be used it is the path of the file, and for a realm
 *   that is not a name it is the realm.
 * - A realm folder that has no file of the type is `skipped`, with no error and no request. A realm that was asked for and has no
 *   file fails: what was asked for has to be in the file set.
 * - An error of a write is given back as a copy without the request that failed (`withoutRequest`).
 * - Before the object of a realm is written it is checked for the ESVs that it names (see {@link assertEsvPlaceholdersInDataBeforeWrite}):
 *   an object that names an ESV that the tenant does not hold, or that cannot be checked, is the error of the outcome of its realm
 *   (a copy without the request that failed), and no write is sent for it. An object that names none sends no request for the check.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to push; none, or the default key, means every realm that the file set has a folder for
 * @param {RealmSingletonSpec} spec what the type is
 * @param {(parameters: { realm: string; id: string | undefined; object: Record<string, unknown> }) => Promise<R>} write writes the object of one realm to the tenant, with the state set to the realm; `id` is the id that the type gives the realm, none for a type whose object has no id
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each realm that was visited, in the order visited
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergeAndWriteRealmSingletons<R>({
  reader,
  realm,
  spec,
  write,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  spec: RealmSingletonSpec;
  write: (parameters: {
    realm: string;
    id: string | undefined;
    object: Record<string, unknown>;
  }) => Promise<R>;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(state);
  const named = !!realm && realm !== Constants.DEFAULT_REALM_KEY;
  const outcomes: PushOutcome[] = [];
  for (const file of await mergeRealmSingletons({
    reader,
    realm,
    spec,
    state,
  })) {
    if (file.error) {
      outcomes.push({
        id: file.path ?? file.realmFolder ?? file.realm,
        error: file.error,
      });
    } else if (file.missing) {
      outcomes.push(
        named
          ? {
              id: file.realmFolder as string,
              error: new FrodoError(
                `There is no file ${file.path} for the realm ${file.realmFolder}.`
              ),
            }
          : {
              id: file.realmFolder as string,
              skipped: `the file set has no file ${file.path} for this realm`,
            }
      );
    } else {
      outcomes.push(
        ...(await inRealm({
          realm: file.realm,
          state,
          work: () =>
            runPerObject({
              objects: [{ id: file.realmFolder as string }],
              work: async () => {
                try {
                  await assertEsvPlaceholdersInDataBeforeWrite({
                    data: file.object,
                    fromFiles: true,
                    state,
                  });
                  return await write({
                    realm: file.realm,
                    id: spec.idOf?.(file.realm),
                    object: file.object as Record<string, unknown>,
                  });
                } catch (error) {
                  // the request that failed holds the body of the write, which can hold a key set from a variable
                  throw withoutRequest(error);
                }
              },
            }),
        }))
      );
    }
  }
  return outcomes;
}
