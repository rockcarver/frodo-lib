import type { State } from '../shared/State';
import type { FileSetReader, VirtualFileSet } from '../utils/FileSetUtils';
import { FrodoError } from './FrodoError';

export interface ExportMetaData {
  /** The host that the export was made from, without its user info. */
  origin: string;
  originAmVersion: string;
  exportedBy: string;
  exportDate: string;
  exportTool: string;
  exportToolVersion: string;
}

export type ResultCallback<R> = (error?: FrodoError, result?: R) => void;

/**
 * Callback that tells the caller which attributes of an object were left out. The server refuses an attribute that it
 * does not know; the library then leaves the unknown top-level attributes out of a copy of the body and sends it once
 * more. When an object was stored without such attributes, the callback is called once for that object, after the
 * second request has succeeded. It is not called when nothing was left out, and not when the object could not be stored.
 * The callback should not throw: an error it throws ends that call with that error.
 * @param {string} id the id of the object that was stored without the attributes
 * @param {string[]} attributes the names of the top-level attributes that were left out; a new array that the callback may keep
 */
export type LeftOutAttributesCallback = (
  id: string,
  attributes: string[]
) => void;

/**
 * What became of one object of a push: its id, and the error when the push of it failed. A push gives one outcome for every
 * object it was asked to push, in the order it was given them, so that one failure never hides the others. The error is the
 * failure of the whole object. A push takes no result callback to tell of the failure of a part of it.
 * - `id`: the id of the object, as the file of the object holds it; when the file could not be used, the path of the file. A type
 *   that is visited by realm gives `<realm folder>/<id>`, and `<realm folder>` for an outcome about the realm itself.
 * - `error`: why the object was not pushed, with the cause nested. It is not there when the push of the object succeeded.
 * - `skipped`: why nothing was pushed for the object, or for the realm that the id names, although nothing failed: the realm does
 *   not offer the type, so its files were not sent; or, for a push that was given a selection, the file could not be used, and the
 *   object that was selected was found in another file of its realm, so the file is left alone. It is a notice and never an error:
 *   the object was not pushed, and the run does not fail for it (a tree that was made for a newer deployment can be pushed to an
 *   older one). An outcome has either an `error` or `skipped`, never both, and an outcome of an object that was pushed has neither.
 * - `notices`: what the caller should tell of an object that was pushed: nothing failed, but it may not work as it is (a secret
 *   label of an OAuth2 client that no secret store of the realm maps). Only an outcome without an `error` has them.
 */
export type PushOutcome = {
  id: string;
  error?: FrodoError;
  skipped?: string;
  notices?: string[];
};

export type ErrorFilter = (error: FrodoError) => boolean;

/**
 * How much a holder depends on the object it names. A `hard` dependency breaks
 * the holder at run time without the object, a `soft` dependency does not (the
 * holder works without it). The flag says what happens to the holder, not what
 * the platform does when the object is deleted: a `hard` holder is not
 * necessarily protected.
 */
export type ReferenceDependency = 'hard' | 'soft';

/**
 * One object that names another object, found by one of the reference lookups
 * (`findJourneyReferences` reports the same fields for the objects that hold a
 * journey name). `source` says which type of holder it is, `id` which one, and
 * `from` where in the holder the name was found. An empty answer is never
 * proof that the named object is unused: it means only that the sources the
 * lookup reads do not name it.
 */
export type ObjectReference<Source extends string> = {
  /** Which type of holder this is. */
  source: Source;
  /** How much the holder depends on the object it names. */
  dependency: ReferenceDependency;
  /** The id of the holder: a configuration id, an application id, a server cluster name or a connector name. */
  id: string;
  /** The name of the holder, where it has one (applications, mappings). */
  name?: string;
  /** The realm of the holder, only for a holder that lives in one realm (applications). */
  realm?: string;
  /** The field of the holder that holds the name, as a dotted path without list indexes; a list is reported by the path of the list. */
  from: string;
};

/** A configuration type: its key. The keys are plain strings: the word that the type goes by, in lower case (`kba`). */
export type ConfigType = string;

/**
 * Something that a pull found and did not put into the file set. A pull that finds one still gives the file set of everything
 * else, so that one bad entry does not stop the others; it never drops one silently, so the caller decides what it means for
 * the outcome that it reports. The message states the reason and never holds the id: the id is the `id` field, because it is
 * text that came from the tenant (it can hold characters that change what a terminal shows) and the caller shows it in the
 * form that is safe for its output.
 * - `kind`: why the entry is not in the file set. `collision`: another object has the same file name (`firstId` is the id that
 *   keeps the name). `refused`: the entity or the entry is not written, for a reason that the message names: an id that the
 *   engine refuses (it is not an id of the type, leaves no file name or holds a placeholder), or a secret that is in the clear.
 *   `unreadable`: the entry is not an object that holds an id that is a text (it has no `id`), or the tenant could not give it
 *   (the read of the object or of its realm failed). `not-of-type`: the id does not start with the prefix of the type, so the
 *   entry is not an object of this type, which a query for the prefix can return; it is a notice and not a failure. `notice`:
 *   something that the caller should be told and that is not a failure: a key set that was replaced by a placeholder, an
 *   overrides entry that matched no object, a realm that does not offer the type. The object is written, or there was none to
 *   write; the run does not fail for it.
 * - `id`: the id of the entry, as the tenant gave it; not there for an entry that holds none. A type that is visited by realm
 *   gives `<realm folder>/<id>` for an object, and `<realm folder>` for a finding about the realm itself (`root` for the root
 *   realm).
 * - `firstId`: only for a `collision`, the id of the object that has the file name.
 * - `name`: only in a pull that was given a selection (see {@link ObjectSelector}): the name of the object that the finding is
 *   about, as the tenant gave it, when the object has a name that is a text; for the finding of a selection by name that matched
 *   no object, the name that was asked for (and the finding has no `id`). Like the id it is text that came from the tenant or
 *   from the caller, so a caller shows it in the form that is safe for its output. A pull that was given no selection never
 *   sets it. The services have none that their list or their files hold, so a finding about a service never has it.
 * - `message`: the reason, without the id and without the name.
 */
export type PullFinding = {
  kind: 'collision' | 'refused' | 'unreadable' | 'not-of-type' | 'notice';
  id?: string;
  firstId?: string;
  name?: string;
  message: string;
};

/**
 * Which object or objects of a type a pull or a push is for, when it is not for all of them: exactly one of the members. A
 * selection that has none, two or more of them, an empty text, a member that the type of the objects does not take (the services take `id` only), a list with a
 * hole, or a member that is not one of these three is refused, and so is one that holds a member that is not a plain value of the
 * object itself (a getter, one that is not enumerable): a pull answers it with one `refused` finding and sends no request, and a
 * push throws a `FrodoError` before it reads a file. Only the members that the selection holds itself count: one that only its
 * prototype holds is not read, so it is ignored when the selection holds one member itself, and a selection that holds none
 * itself is refused as one that holds none (a changed `Object.prototype` cannot make a selection select something; other names on
 * it can still change what the engines of the file sets do, with a selection or without). The selection is
 * read once, and what it does when it is read (a getter or a `Proxy` that throws) is a refusal too.
 * - `id`: the object whose id is exactly this text (no case is folded and no form of Unicode is changed).
 * - `name`: the object whose name is exactly this text.
 * - `prefixes`: the objects whose name starts with one of these texts; the list holds at least one text, and no text is empty.
 * What the name of an object is depends on the type (the member `name`, the display name, or the part of the id after its
 * prefix), and the documentation of the methods that take a selection says it.
 * The selection is applied in each realm that the pull or the push visits, to the objects that it reads anyway. It is a way to
 * leave objects out of a pull or a push that was going to read them; it never adds an object.
 */
export type ObjectSelector =
  | { id: string; name?: never; prefixes?: never }
  | { name: string; id?: never; prefixes?: never }
  | { prefixes: string[]; id?: never; name?: never };

/**
 * One search of a selection of service objects (see {@link ServiceObjectsSelection}): which object of one managed object type to
 * pull. A service object is a managed object that a search finds (a user, a role, a group): it is data and not configuration. It is
 * not the "service object" of the Access Management services (`ServiceApi`, `ServiceOps`), which is a configuration.
 * - `searchField`: the property that is searched, for example `userName` or `/name` (a name of a property: letters, digits, `_`,
 *   `.` and `-`, with `/` between the parts).
 * - `searchValue`: the value that the property has; exactly one object of the type has to have it. It also names the file of the
 *   object.
 * - `fields`: the properties of the object that the pull asks for, each a name of a property, which can hold `*` (`authzRoles`,
 *   `manager/*`, `*_ref`). Default: every property (`*`).
 * - `overrides`: values that are merged into the object after the pull, as they are written, so that a `${NAME}` in them is a
 *   placeholder that a push fills. A property that holds a secret in the clear (`password`, for example) gets a variable that the
 *   pull names; an override that is one whole placeholder names it instead. Default: none.
 */
export type ServiceObjectSearch = {
  searchField: string;
  searchValue: string;
  fields?: string[];
  overrides?: Record<string, unknown>;
};

/**
 * Which service objects a pull takes: for each managed object type (`alpha_user` on Cloud, `user` on ForgeOps), the list of the
 * searches for its objects (see {@link ServiceObjectSearch}). It is the content of the configuration file of the pull. It is read
 * once and copied; what is not a plain value of the object itself (a getter, a hole in a list) is refused.
 */
export type ServiceObjectsSelection = Record<string, ServiceObjectSearch[]>;

/**
 * What a pull gives: the file set, and what it found that is not in it. A pull of a type that has one object has nothing to
 * find, and its list is empty. Both are required, so that a caller cannot write the file set and drop the findings by
 * mistake: `write(await pull())` does not compile.
 * - `fileSet`: the files that the pull made, and the folders that the set owns.
 * - `findings`: the entries that are not in the file set, and why; empty when there are none.
 */
export type PullResult = {
  fileSet: VirtualFileSet;
  findings: PullFinding[];
};

/**
 * The pull of a configuration type to a file set: it reads the type from the tenant with the state it is given and returns
 * the file set and what it found that it did not put into it, and writes nothing. A type that is visited by realm, takes
 * overrides or takes a selection (see {@link ObjectSelector}) accepts more optional properties.
 */
export type FileSetPull = (options: { state: State }) => Promise<PullResult>;

/**
 * One page of the pull of an `unbounded` configuration type: the files and the findings of some of its objects. The pages of a
 * pull together are the pull, and a caller writes each page as it arrives.
 * - `fileSet`: the files of the objects of the page. It owns no folder: no one page holds all the objects of a folder.
 * - `findings`: what is not in the files of the page, and why.
 * - `completedFolders`: the folders of which every object was read, and is now in this page or in an earlier one, or has a
 *   finding that says why it has no file. A folder of which an object could not be read is not completed. A caller that
 *   removes what the tenant no longer has keeps the paths of the files of every page, and removes from these folders the files
 *   that no page listed.
 */
export type PullPage = PullResult & { completedFolders: string[] };

/**
 * The pull of an `unbounded` configuration type: its pages, one after the other. A request that fails throws out of the
 * iteration, with what a caller needs to resume.
 */
export type FileSetPagedPull = (options: {
  state: State;
}) => AsyncIterable<PullPage>;

/**
 * The push of a configuration type from a file set: it reads the files of the type through the reader, writes them to the
 * tenant with the state it is given, and gives one outcome for every object. A failure for an object is an outcome with the
 * error and is not thrown. A type that is visited by realm, takes overrides or takes a selection (see {@link ObjectSelector})
 * accepts more optional properties.
 */
export type FileSetPush = (options: {
  reader: FileSetReader;
  state: State;
}) => Promise<PushOutcome[]>;

/**
 * How much of a configuration type there can be. A `bounded` type has so few objects that the whole of it is held in memory and
 * written as one file set. An `unbounded` type can have more objects than that (the OAuth2 clients of a deployment that registers
 * them dynamically, the users): the engine's functions for a whole list refuse it before they read or list anything, and its
 * owner reads it page by page (see {@link FileSetPagedPull}), so that no more than one page of it is held at a time.
 */
export type Volume = 'bounded' | 'unbounded';

/**
 * What the pull of a configuration type does about the secrets of its objects (core record 0032: every pull of a type says it).
 * - `none`: no file of the type can hold a secret. A type is declared so only with evidence: its pull writes a fixed set of
 *   members and variables for the values, or objects of the type with made-up secrets set on them were read on a tenant.
 * - `pending`: not decided yet. A pull writes the objects as the tenant has them. No type of the registry says it
 *   (`ConfigTypeRegistry.secrets.unit.test.ts` fails on one).
 * - `replace`: a pull writes a variable `${TYPE_REALM_OBJECT_MEMBER}` where an object holds a secret and says so, and writes no
 *   file for an object that holds a secret that no variable can stand for (`utils/secrets/PullRule.ts`).
 */
export type SecretRule = 'none' | 'pending' | 'replace';

/** A function of a configuration type that is not typed yet: it takes what the type needs, and answers when it is done. */
type ConfigTypeFunction = (...args: never[]) => Promise<unknown>;

/**
 * What the registry of the configuration types knows about one configuration type. The module that owns the type writes it
 * (one owner per type).
 */
export interface ConfigTypeDescriptor {
  /** The key of the type. */
  key: ConfigType;
  /** Whether the type lives once for the tenant (`global`) or once for every realm (`realm`). */
  scope: 'global' | 'realm';
  /** Whether the type is static configuration (what a promotion carries) or dynamic. */
  isStatic: boolean;
  /** The deployment types that offer the type. */
  deployments: ('cloud' | 'forgeops' | 'classic')[];
  /** The place of the type in an export: types are exported in ascending order. */
  exportOrder: number;
  /** The place of the type in an import: types are imported in ascending order, which need not be the export order. */
  importOrder: number;
  /** The function that exports the type, if it has one. */
  export?: ConfigTypeFunction;
  /** The function that imports the type, if it has one. */
  import?: ConfigTypeFunction;
  /** The function that pulls the type to a file set, if it has one. An `unbounded` type has a {@link FileSetPagedPull}. */
  pull?: FileSetPull | FileSetPagedPull;
  /** The function that pushes the type from a file set, if it has one. */
  push?: FileSetPush;
  /** How much of the type there can be. Default: `bounded`. The engine of the types with a list of objects refuses an `unbounded` type. */
  volume?: Volume;
  /** What the pull of the type does about the secrets of its objects. */
  secrets: SecretRule;
  /**
   * True for a type in whose objects the platform substitutes no reference to an ESV (`&{esv.name}`), because they are dynamic
   * configuration in which it reads the text as it stands. A reference at a secret of such an object is a value, so a pull
   * writes a variable for it. Default: false.
   */
  esvNotSubstituted?: boolean;
  /**
   * True when the pull of the type cannot run without a selection that the caller gives (what to pull), so that a pull that visits
   * every type has nothing to pull for it without one. A push needs none. Default: false.
   */
  needsInput?: boolean;
}
