import { type IdObjectSkeletonInterface } from '../api/ApiTypes';
import {
  deleteManagedObjectSchemaProperty as _deleteManagedObjectSchemaProperty,
  getManagedObjectSchema as _getManagedObjectSchema,
  getManagedObjectSchemaProperty as _getManagedObjectSchemaProperty,
  putManagedObjectSchemaProperty as _putManagedObjectSchemaProperty,
  type ManagedObjectSchema,
  type ManagedObjectSchemaProperty,
} from '../api/ManagedObjectApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { debugMessage } from '../utils/Console';
import { titleCase } from '../utils/ExportImportUtils';
import {
  assertFileSetPath,
  nameInFolder,
  shownInMessage,
} from '../utils/FileSetPathUtils';
import { compareOrdinal, type FileSetReader } from '../utils/FileSetUtils';
import { cloneDeep } from '../utils/JsonUtils';
import { assertOneName } from '../utils/RequestPathUtils';
import { createStateScopedCache } from '../utils/StateScopedCache';
import { FrodoError, isNotFoundError } from './FrodoError';
import {
  importConfigEntities,
  importSubConfigEntity,
  readConfigEntity,
  readSubConfigEntity,
  removeSubConfigEntity,
} from './IdmConfigOps';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  resetEsvNamesWrittenInFiles,
} from './internal/EsvPlaceholderPrecondition';
import {
  fileOfObject,
  fillNamesHeld,
  isSelected,
  listFolderAsSpelled,
  narrowedToSelection,
  ownNameOf,
  readFileSetJson,
  readsToUse,
  runPerObject,
  selectionOf,
  selectionOfPull,
  selectionOfPush,
  settleListSelection,
  statusWords,
  withLeftAlone,
  withoutRequest,
  type SelectionRules,
} from './internal/FileSetEngine';
import {
  holdsScriptOutsideFolder,
  mergeObjectFolders,
  ObjectFolderRefusal,
  splitObjectFolders,
  type ObjectCompanion,
  type ObjectFolderRead,
  type ObjectFolderSpec,
  type ObjectReference,
} from './internal/ObjectFolderEngine';
import {
  type ConfigTypeDescriptor,
  type ObjectSelector,
  type PullFinding,
  type PullResult,
  type PushOutcome,
} from './OpsTypes';

/**
 * A managed-object type's **schema** is its resolved property/relationship
 * definitions, readable in full via `readManagedObjectSchema` below — a
 * read-only projection of the same underlying configuration
 * `IdmConfigOps.ts`'s `readSubConfigEntity('managed', type)` /
 * `importSubConfigEntity('managed', ...)` read and write as a whole
 * document. See `ManagedObjectOps.ts`'s own header comment for how schema
 * relates to managed-object *records* and *configuration*, the other two
 * things this domain covers.
 *
 * Neither path is available on classic (AM-only) deployments at all — there
 * is no IDM instance there, so neither the dedicated v2 API nor the generic
 * config path below has anything to talk to. Both require a deployment that
 * actually runs IDM (Cloud or ForgeOps); see
 * {@link assertIdmDeploymentForSchemaPropertyApi}.
 *
 * There are two ways to *mutate* a type's schema on a deployment that does
 * run IDM, and they are not interchangeable:
 * 1. `readManagedObjectSchemaProperty` / `updateManagedObjectSchemaProperty` /
 *    `removeManagedObjectSchemaProperty` below use IDM's dedicated v2 schema
 *    API, which is specifically for **relationship-property definitions**,
 *    one at a time, in place, with no whole-blob read-modify-write. This is
 *    a standard IDM REST API, introduced in **IDM 7.5.0** (confirmed
 *    directly in IDM 7.5.0's own "New features" release notes, which link
 *    to this same endpoint) and present unchanged through IDM 8.1 — not
 *    Cloud-only, contrary to an earlier version of this comment, which
 *    wrongly assumed the API was Cloud-specific. Confirmed by directly
 *    comparing Ping's self-hosted PingIDM REST API reference (7.5 and 8.1)
 *    against the PingOne Advanced Identity Cloud REST API reference:
 *    identical endpoint (`/openidm/schema/managed/{type}/
 *    properties/{propertyName}`), identical `Accept-API-Version: resource=2.0`
 *    header, identical field shape (including `reverseProperty`), and no
 *    deployment restriction stated on either side. So this path specifically
 *    requires IDM 7.5+ (Cloud always qualifies; a ForgeOps deployment on an
 *    older IDM version would not, though Frodo has no way to detect that and
 *    doesn't attempt to — the deployment-type gate alone can't distinguish
 *    IDM versions within ForgeOps). See
 *    [rockcarver/frodo-lib#388](https://github.com/rockcarver/frodo-lib/issues/388)
 *    for the original feature request (which itself doesn't claim Cloud-only
 *    either).
 * 2. For every other case — any non-relationship property, relationship
 *    properties on an IDM version that predates 7.5, and whole-type schema
 *    changes — use `IdmConfigOps.ts`'s `readSubConfigEntity('managed', type)`
 *    / `importSubConfigEntity('managed', ...)` to read-modify-write the
 *    entire type definition (edit `.schema.properties` on the object you
 *    read before writing it back). This is the general-purpose path,
 *    available on any IDM version; #1 above is an optimization for one
 *    particular case on a sufficiently recent one, not the default.
 *
 * Neither path touches the underlying repository's index/persistence-layer
 * definitions (e.g. DS's `repo.ds` on ForgeOps) — Frodo has no support for
 * writing `repo.ds` today (the pull of the managed objects only reads it, to
 * find the custom relationships), so adding a genuinely new custom
 * relationship property on ForgeOps still requires a manual, Frodo-unassisted
 * edit to that file outside either API above.
 */
export type ManagedObjectSchemaOps = {
  setSchemaProperty: typeof setSchemaProperty;
  removeSchemaProperty: typeof removeSchemaProperty;
  parseSubPropertyPath: typeof parseSubPropertyPath;
  navigateToPropertyContainer: typeof navigateToPropertyContainer;
  navigatePropertyPath: typeof navigatePropertyPath;
  MANAGED_OBJECT_SCHEMA_CREATABLE_PROPERTY_TYPES: typeof MANAGED_OBJECT_SCHEMA_CREATABLE_PROPERTY_TYPES;
  buildManagedObjectSchemaPropertyPayload: typeof buildManagedObjectSchemaPropertyPayload;
  extractManagedObjectSchemaPropertyFields: typeof extractManagedObjectSchemaPropertyFields;
  mergeManagedObjectSchemaPropertyFields: typeof mergeManagedObjectSchemaPropertyFields;
  mergeManagedObjectSchemaRelationshipPropertyFields: typeof mergeManagedObjectSchemaRelationshipPropertyFields;
  buildManagedObjectTypeSchema: typeof buildManagedObjectTypeSchema;
  MANAGED_OBJECT_TYPE_DEFAULT_ICON: typeof MANAGED_OBJECT_TYPE_DEFAULT_ICON;
  buildManagedObjectSchemaRelationshipPropertyPayload: typeof buildManagedObjectSchemaRelationshipPropertyPayload;
  extractManagedObjectSchemaRelationshipPropertyFields: typeof extractManagedObjectSchemaRelationshipPropertyFields;
  toManagedObjectSchemaRelationshipReverseFields: typeof toManagedObjectSchemaRelationshipReverseFields;
  inferManagedObjectSchemaRelationshipReverseIdentity: typeof inferManagedObjectSchemaRelationshipReverseIdentity;
  /**
   * Read managed object schema
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {boolean} refreshCache whether to refresh the schema cache for the specified type
   * @param {ManagedObjectSchemaOptions} options options to filter the returned schema
   * @returns {Promise<ManagedObjectSchema>} a promise that resolves to a managed object schema
   */
  readManagedObjectSchema(
    type: string,
    refreshCache?: boolean,
    options?: ManagedObjectSchemaOptions
  ): Promise<ManagedObjectSchema>;
  /**
   * Read a single managed object relationship-property definition. Requires
   * IDM 7.5+ (Cloud always qualifies) — uses IDM's dedicated v2
   * relationship-schema API to read one relationship-property definition
   * without fetching the type's entire schema. For any non-relationship
   * property, or on an IDM version that predates 7.5, use
   * readSubConfigEntity('managed', type) and read the property off the
   * returned schema.properties instead. Neither path is reachable on
   * classic (AM-only, no IDM at all).
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} propertyName schema property name, e.g. custom_merchantId
   * @returns {Promise<ManagedObjectSchemaProperty>} a promise that resolves to the property definition
   */
  readManagedObjectSchemaProperty(
    type: string,
    propertyName: string
  ): Promise<ManagedObjectSchemaProperty>;
  /**
   * Create or update a single managed object relationship-property
   * definition, leaving the rest of the type's schema untouched. Requires
   * IDM 7.5+ — see {@link readManagedObjectSchemaProperty}. For any
   * non-relationship property, or on an IDM version that predates 7.5, use
   * importSubConfigEntity('managed', ...) with the full updated type
   * definition instead. Neither path is reachable on classic.
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} propertyName schema property name, e.g. custom_merchantId
   * @param {ManagedObjectSchemaProperty} propertyData the property definition to write
   * @returns {Promise<ManagedObjectSchemaProperty>} a promise that resolves to the written property definition
   */
  updateManagedObjectSchemaProperty(
    type: string,
    propertyName: string,
    propertyData: ManagedObjectSchemaProperty
  ): Promise<ManagedObjectSchemaProperty>;
  /**
   * Remove a single managed object relationship-property definition, leaving
   * the rest of the type's schema untouched. Requires IDM 7.5+ — see
   * {@link readManagedObjectSchemaProperty}.
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} propertyName schema property name, e.g. custom_merchantId
   * @returns {Promise<ManagedObjectSchemaProperty>} a promise that resolves to the removed property definition
   */
  removeManagedObjectSchemaProperty(
    type: string,
    propertyName: string
  ): Promise<ManagedObjectSchemaProperty>;
  /**
   * Create a flat (non-relationship) schema property on a managed object
   * type -- or, with `subProperty`, nested inside an existing `type: object`
   * property, as a dot-path relative to `propertyName`. Available on any
   * deployment that runs IDM (Cloud and ForgeOps) -- unlike
   * {@link updateManagedObjectSchemaProperty}, this goes through the generic
   * `readSubConfigEntity`/`importSubConfigEntity` whole-type path, not the
   * dedicated (relationship-only) v2 schema API, so it has no IDM 7.5+
   * requirement. Refuses (throws `FrodoError`) if the property already
   * exists at that path -- use
   * {@link ManagedObjectSchemaOps.updateManagedObjectSchemaFlatProperty}
   * instead.
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} propertyName schema property name, e.g. custom_merchantId
   * @param {ManagedObjectSchemaPropertyFields} fields the property's field values
   * @param {string} subProperty dot-path to nest the new property under an existing object property beneath propertyName, e.g. "address.street"
   * @returns {Promise<Record<string, unknown>>} a promise that resolves to the written property definition
   */
  createManagedObjectSchemaFlatProperty(
    type: string,
    propertyName: string,
    fields: ManagedObjectSchemaPropertyFields,
    subProperty?: string
  ): Promise<Record<string, unknown>>;
  /**
   * Update an existing flat (non-relationship) schema property on a managed
   * object type -- or, with `subProperty`, a nested property reached via
   * that dot-path. Only the fields present in `changedFields` change;
   * everything else keeps its current value, the keys of the property that
   * the library does not model included
   * ({@link ManagedObjectSchemaOps.mergeManagedObjectSchemaPropertyFields}
   * says how a change is applied and when it is refused). The type's list of
   * required names changes only when `changedFields` sets `required`. See
   * {@link ManagedObjectSchemaOps.createManagedObjectSchemaFlatProperty} for
   * the deployment/API-path notes. Refuses (throws `FrodoError`) if the
   * property doesn't exist at that path -- use
   * {@link ManagedObjectSchemaOps.createManagedObjectSchemaFlatProperty}
   * instead.
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} propertyName schema property name, e.g. custom_merchantId
   * @param {Partial<ManagedObjectSchemaPropertyFields>} changedFields only the field overrides to apply
   * @param {string} subProperty dot-path to a nested property beneath propertyName, e.g. "address.street"
   * @returns {Promise<{ current: Record<string, unknown>; propertyData: Record<string, unknown> }>} a promise that resolves to the property's prior and newly-written definitions
   */
  updateManagedObjectSchemaFlatProperty(
    type: string,
    propertyName: string,
    changedFields: Partial<ManagedObjectSchemaPropertyFields>,
    subProperty?: string
  ): Promise<{
    current: Record<string, unknown>;
    propertyData: Record<string, unknown>;
  }>;
  /**
   * Remove a flat (non-relationship) schema property from a managed object
   * type -- or, with `subProperty`, a nested property reached via that
   * dot-path. See
   * {@link ManagedObjectSchemaOps.createManagedObjectSchemaFlatProperty} for
   * the deployment/API-path notes. Refuses (throws `FrodoError`) if the
   * property doesn't exist at that path.
   * @param {string} type managed object type, e.g. alpha_user or user
   * @param {string} propertyName schema property name, e.g. custom_merchantId
   * @param {string} subProperty dot-path to a nested property beneath propertyName, e.g. "address.street"
   * @returns {Promise<Record<string, unknown>>} a promise that resolves to the removed property definition
   */
  removeManagedObjectSchemaFlatProperty(
    type: string,
    propertyName: string,
    subProperty?: string
  ): Promise<Record<string, unknown>>;
  /**
   * Create a new managed object type. Refuses (throws `FrodoError`) if a
   * type with that name already exists -- use
   * {@link ManagedObjectSchemaOps.updateManagedObjectType} instead. Seeds a
   * minimal schema (just the `_id` property, a populated `order` array, and
   * a default icon if `fields.icon` isn't given); custom properties/
   * relationships are added afterward via the flat-property/relationship-
   * property paths, which already keep `order`/`required` in sync as they
   * go.
   * @param {string} type managed object type, e.g. alpha_widget
   * @param {ManagedObjectTypeFields} fields the new type's field values (title required)
   * @returns {Promise<Record<string, unknown>>} a promise that resolves to the written type schema
   */
  createManagedObjectType(
    type: string,
    fields: ManagedObjectTypeFields
  ): Promise<Record<string, unknown>>;
  /**
   * Update an existing managed object type's own metadata (title/icon/
   * description). Only the fields present in `changedFields` change;
   * everything else keeps its current value. Refuses (throws `FrodoError`)
   * if the type doesn't exist -- use
   * {@link ManagedObjectSchemaOps.createManagedObjectType} instead.
   * @param {string} type managed object type, e.g. alpha_widget
   * @param {Partial<ManagedObjectTypeFields>} changedFields only the field overrides to apply
   * @returns {Promise<{ current: ManagedObjectTypeFields; proposed: ManagedObjectTypeFields }>} a promise that resolves to the type's prior and newly-written metadata
   */
  updateManagedObjectType(
    type: string,
    changedFields: Partial<ManagedObjectTypeFields>
  ): Promise<{
    current: ManagedObjectTypeFields;
    proposed: ManagedObjectTypeFields;
  }>;
  /**
   * Remove a managed object type's entire definition (schema included). No
   * separate existence pre-check -- the underlying config write already
   * throws its own not-found error if the type is missing, so a second read
   * here would be a redundant round trip.
   * @param {string} type managed object type, e.g. alpha_widget
   * @returns {Promise<void>} a promise that resolves when the type has been removed
   */
  removeManagedObjectType(type: string): Promise<void>;
  /**
   * Create a new relationship schema property, via IDM's dedicated v2
   * schema API (requires IDM 7.5+; Cloud always qualifies). Refuses
   * (throws `FrodoError`) if a property with that name already exists --
   * use {@link ManagedObjectSchemaOps.updateManagedObjectSchemaRelationshipProperty}
   * instead. When `reverse` is given, the reverse side on
   * `fields.targetObject` is auto-created by the server in the same write.
   * @param {string} type managed object type, e.g. alpha_aiagentprivilege
   * @param {string} propertyName relationship property name, e.g. agent
   * @param {ManagedObjectSchemaRelationshipPropertyFields} fields the forward side's field values
   * @param {ManagedObjectSchemaRelationshipReverseFields} reverse the reverse side's field values, if creating both sides
   * @returns {Promise<Record<string, unknown>>} a promise that resolves to the written forward-side definition
   */
  createManagedObjectSchemaRelationshipProperty(
    type: string,
    propertyName: string,
    fields: ManagedObjectSchemaRelationshipPropertyFields,
    reverse?: ManagedObjectSchemaRelationshipReverseFields
  ): Promise<Record<string, unknown>>;
  /**
   * Update an existing relationship schema property, via IDM's dedicated
   * v2 schema API. Refuses (throws `FrodoError`) if the property doesn't
   * exist -- use
   * {@link ManagedObjectSchemaOps.createManagedObjectSchemaRelationshipProperty}
   * instead. Only the fields present in `changedFields` change; everything
   * else keeps its current value, the keys of the property that the library
   * does not model included (the grant type of its reference properties, its
   * policies, the further entries of its resource collection, the id the
   * server assigned; see
   * {@link ManagedObjectSchemaOps.mergeManagedObjectSchemaRelationshipPropertyFields}
   * for how a change is applied). A change of the to-many setting moves the
   * property's core between the node and `items` and keeps all of its keys. A
   * configured reverse side's descriptor is
   * always re-supplied (required by the v2 API on every write of a
   * bidirectional property), regardless of `withReverse`; `withReverse`
   * additionally applies `changedFields`' overrides to the reverse side
   * itself and writes it as a second, separate call -- if that second call
   * fails after the forward write already succeeded, the thrown error says
   * so explicitly; there is no automatic rollback.
   * @param {string} type managed object type, e.g. alpha_aiagentprivilege
   * @param {string} propertyName relationship property name, e.g. agent
   * @param {Partial<ManagedObjectSchemaRelationshipPropertyFields>} changedFields only the field overrides to apply
   * @param {boolean} withReverse true to also update the inferred reverse side
   * @returns {Promise<{ forward: Record<string, unknown>; reverse?: { type: string; propertyName: string; propertyData: Record<string, unknown> } }>} a promise that resolves to the written definition(s)
   */
  updateManagedObjectSchemaRelationshipProperty(
    type: string,
    propertyName: string,
    changedFields: Partial<ManagedObjectSchemaRelationshipPropertyFields>,
    withReverse?: boolean
  ): Promise<{
    forward: Record<string, unknown>;
    reverse?: {
      type: string;
      propertyName: string;
      propertyData: Record<string, unknown>;
    };
  }>;
  /**
   * Remove a relationship schema property, via IDM's dedicated v2 schema
   * API. `withReverse` infers the reverse side from the forward property's
   * own current definition and deletes it first, then the forward side.
   * Deleting the reverse side of a bidirectionally-auto-created pair
   * cascades and removes the forward side too, confirmed live -- a 404 on
   * the forward-side delete immediately after a `withReverse` reverse-side
   * delete means the desired end state (both sides gone) was already
   * reached, and is treated as success, not surfaced as an error.
   * @param {string} type managed object type, e.g. alpha_aiagentprivilege
   * @param {string} propertyName relationship property name, e.g. agent
   * @param {boolean} withReverse true to also delete the inferred reverse side
   * @returns {Promise<{ current: Record<string, unknown>; reverse?: { type: string; propertyName: string; current: Record<string, unknown> } }>} a promise that resolves to the removed definition(s)
   */
  removeManagedObjectSchemaRelationshipProperty(
    type: string,
    propertyName: string,
    withReverse?: boolean
  ): Promise<{
    current: Record<string, unknown>;
    reverse?: {
      type: string;
      propertyName: string;
      current: Record<string, unknown>;
    };
  }>;
  /**
   * Read a single relationship schema property, returning `null` (rather
   * than throwing) if it doesn't exist. A confirmed 404 from the dedicated
   * v2 API reliably means the property itself doesn't exist; any other
   * failure propagates rather than being silently treated as "not found".
   * @param {string} type managed object type, e.g. alpha_aiagentprivilege
   * @param {string} propertyName relationship property name, e.g. agent
   * @returns {Promise<Record<string, unknown> | null>} a promise that resolves to the property definition, or null if not found
   */
  readManagedObjectSchemaRelationshipPropertyOrNull(
    type: string,
    propertyName: string
  ): Promise<Record<string, unknown> | null>;
  // File sets
  /**
   * Pull the managed objects as a file set. The managed objects are the list `objects` of the configuration `managed`, one entry for each type of object, known by its `name` (`alpha_user`). The file set has one folder for each type, `managed-objects/<name>/`, which holds `<name>.json` and one file for each script of the type that a person edits: a script that is a member of the top level (`onCreate`, `onUpdate`, `postCreate`, and the other scripts of the type) is `<name>.<member>.js`, one of `actions` is `<name>.actions.<action>.js`, and one of the hooks `onStore`, `onRetrieve` and `onValidate` of a property is `<name>.<property>.<hook>.js`. The JSON refers to each file with `file` in the place of `source`; a script with no source, and a script that names a file of the server by a path (`roles/onDelete-roles.js`), stay as they are. The text of a script is written as it is, with a newline at the end, and a source that is a list of texts is written with one text for each line. The keys of each JSON are in order, `_rev` and the modified properties are left out, and every `${` is escaped, so that a push reads it as text; a name that does not fit in a file name is cut and ends with a checksum, and every file of the type has the same cut name. The file set owns the folder `managed-objects`, unless a type of the tenant could not be written (see below), because a caller that cleans an owned folder would remove its folder. A secret is not written: where an object holds one (a member that is named like a secret, a header that carries a credential, a private key or an address with a password), the file has the placeholder of a variable, `${TYPE_REALM_OBJECT_MEMBER}`, in its place and a `notice` finding says so, and a push fills it from the variable of that name; a secret that no variable can stand for, such as a private key inside a script, gives the object no file and a `refused` finding. Nothing is written: the caller writes the file set where it wants it.
   * By default the pull reads the configuration `managed`, one request. With `customRelationships` it also writes the schema of the custom relationships of each type, one file each, `managed-objects/<name>/schema/<name>.schema.<property>.json`: the properties that the repository mapping maps as a reference to a custom attribute (a property whose mapping in the configuration `repo.ds` has the type `reference` and an attribute that starts with `fr-idm-reference-`). The schema of such a property is not part of the configuration `managed`, so the pull reads `repo.ds` first, then `managed`, then the schema of each custom relationship, one request for each. A tenant whose `repo.ds` cannot be read gives no file set (the call is rejected), so the option is for a deployment that has one. A type that has a custom relationship whose schema cannot be read (the tenant refuses the read, or the answer is not a JSON object) is a finding, and the other types are written. A custom relationship whose property name is not one name that a request can carry (it is empty, `.` or `..`, holds `/`, `\`, `?`, `#`, `%`, a control character or a lone surrogate, has no name before a `;`, starts or ends with a blank, or is any other name that `isRequestSegment` refuses) refuses its type alone, with a finding, and no request is sent for it. The managed system object types `svcacct` and `teammember` have no relationship schema that the library reads: with the option, such a type that has a custom relationship is a finding. Given `select`, the pull keeps the selected types only: the type with a name (`{ id }` and `{ name }` both match the `name` of a type, which is what it is known by) or the types whose name starts with one of the prefixes (`{ prefixes }`), exactly one of the three. It sends the requests of the pull of every type (also the reads of the schema of every custom relationship) and splits the whole list, so that the folder names and the collisions are decided as they are for every type, and keeps the folders and the findings of the selected types; a finding has the `name` of the type. The file set then owns no folder, so that a caller that cleans owned folders removes nothing. A list that holds no type with the id or the name is one `unreadable` finding that has the `id` or the `name`; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) is one `refused` finding, and no request is sent.
   * What cannot be written is a finding and not an error, so that one bad entry does not stop the others: an entry that is not an object that has a `name` that is a text (`unreadable`), a name that a folder cannot have, a name that is not one name that a request can carry (the rule of the push, whatever the option: it is empty, `.` or `..`, holds `/`, `\`, `?`, `#`, `%`, a control character or a lone surrogate, has no name before a `;`, starts or ends with a blank, or is any other name that `isRequestSegment` refuses, so that the pull never writes a folder for a name that the push refuses, the system types `svcacct` and `teammember` excepted: a merge refuses them and a pull writes them, except with the option when they have a custom relationship, see above), a member or a property that holds a script and has a name that a file cannot have, a source that is not a text or a list of texts, and a custom relationship whose schema cannot be read (`refused`), and two entries with one folder name, also on a file system that ignores case (`collision`). The pull then owns no folder.
   * @param {boolean} customRelationships Optional. Also write the schema of the custom relationships of each type, which costs one request for each. Default: false
   * @param {ObjectSelector} select Optional. The managed object types to pull: `{ id }`, `{ name }` or `{ prefixes }`; every type when it is left out
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull
   * @throws {FrodoError} if the configuration `managed` cannot be read or holds no list of objects, or `customRelationships` is set and the configuration `repo.ds` cannot be read
   */
  pullManagedObjectsConfig(
    customRelationships?: boolean,
    select?: ObjectSelector
  ): Promise<PullResult>;
  /**
   * Push the managed objects from a file set: read the folders of `managed-objects` through the reader, in the order of their names, put the text of each script file in the place of its reference (a member of the top level, of `actions`, or a hook `onStore`, `onRetrieve` or `onValidate` of a property, that holds `{ type: 'text/javascript', file }` with a plain file name, no slash and no backslash in it, and no `source`; a script that is any other reference to a file that stays in the folder passes as it is, because it names a file of the server), fill the placeholders (`${NAME}`) of each JSON with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and in the text of each script file, once, only the names that the state holds (every other `${...}` stays, and so does one behind an odd number of backslashes, as written), and write each type. What was read is not filled again, and what the tenant holds is written back as it is. The name of a type is the `name` that its JSON holds and never the name of its folder, and it is one name that a request can carry: a JSON whose `name` is not text, is empty, `.` or `..`, holds `/`, `\`, `?`, `#`, `%`, a control character or a lone surrogate, has no name before a `;` (`;x`), starts or ends with a blank, or is any other name that `isRequestSegment` refuses, refuses that folder and no other (an error for its folder, and nothing is sent for it). A JSON that is not an object, and two folders that hold one name (the later one fails), refuse a folder as well. A reference to a file of the folder anywhere else in the type, a reference that a pull did not write (one that a placeholder made), and a file that is not there refuse that type and no other: a pull never writes one. So does a script (`text/javascript` with a `file`), at any depth, whose `file` leaves the folder of the type (it goes up out of it, is absolute, starts with a drive letter, or is a value other than a text, such as a number or a list): it is no file of the folder and no file of the server. A `file` that is empty, `null`, `false` or `0` is written as it is. A `${NAME}` that a JSON holds escaped stays text, also when the state holds a value for `NAME`.
   * By default each type is written one after the other, in the order of the folder names: one `GET config/managed` and one `PUT config/managed` of the configuration as it is stored, with this type put in the place of the entry that has its name, or added at the end, and every other type and every other property of the configuration written back as it was read. Nothing is deleted: a type that the tenant has and the file set lacks stays. A second push of the same files sends the same requests again: nothing is compared with the tenant, so that a push of N types is N reads and N writes. The types `svcacct` and `teammember` are not written this way: the outcome of each is an error, and no write is sent for it (when its file names an ESV that the tenant does not hold, the error says that, and the reads of the ESVs are sent first).
   * With `replaceAll` the configuration is replaced with the types of the file set, in the order of the folder names, in one `PUT config/managed` of `{ _id: 'managed', objects }`. EVERY TYPE THAT THE FILE SET LACKS IS DELETED FROM THE TENANT, and every other property of the stored configuration is dropped. This way was never observed on a PingOne Advanced Identity Cloud tenant: use it only with a file set that holds every type that is to stay, and only after it was tried on a tenant that can be lost. It is a replacement and not an addition, so it is all or nothing: it is refused, and no write is sent (when every folder can be used and a type or a file of the schema names an ESV, the two reads of the ESVs go out first; an earlier refusal, a folder that cannot be used or a name that is not one name, ends it with no request at all), when a folder of the file set cannot be read or used (each folder has an outcome: its own error, or that nothing was sent), when the name of a type is not one name that a request can carry, when a type names an ESV that the tenant does not hold (the check is of every type, before the one request: the type that is refused has the error, and each of the others the outcome that nothing was sent), when a file of the schema of a custom relationship cannot be used (it cannot be read, does not hold a JSON object, or its property is not one name) or names an ESV that the tenant does not hold (the file has the error as its outcome, and every folder the outcome that nothing was sent), and when the file set holds no type at all (the call is rejected, because an empty list would delete every type). It may write `svcacct` and `teammember`. Once the one request is sent, a write of a file of the schema that the tenant then refuses is the error of that file, and the types stay replaced.
   * Before a type is written, every string and every member name of it, with the text of its script files put in and its placeholders filled, is read for the ESV placeholders that it names (`&{esv.<name>}` with no default): a type that names an ESV that the tenant does not hold is the error of the outcome of its folder, with the code `ESV_PLACEHOLDER_UNRESOLVED` (`ESV_PLACEHOLDER_UNVERIFIED` when the ESVs of the tenant cannot be read, or the token lacks the scope that reads them), and no request writes it. A push whose files name no ESV sends no request for the ESVs, and the state option that allows unresolved ESV placeholders lifts the refusal.
   * The files `managed-objects/<name>/schema/<name>.schema.<property>.json` are the definitions of custom relationships. After the configuration is written, each file is written as it holds it with one `PUT schema/managed/<name>/properties/<property>?waitForCompletion=true`, in the order of the folders and of the file names, and its placeholders are filled and its ESVs are checked like those of the JSON. The property is the property of the type whose name in a file name is the one of the file; a file that names no such property has the property that its name spells, decoded. The outcome of a file has the id `<name>/schema/<file name>`, after the outcomes of the types. A file is not attempted, and its outcome is an error that says so, when the type that it belongs to was not written (a type that failed, or every type when the replacement was not sent). A file that cannot be read, that does not hold a JSON object, or whose property is not one name that a request can carry (see the name of a type), is the error of its outcome, and nothing is sent for it; with `replaceAll` nothing is sent for the types either. A file whose write the tenant refuses is the error of its outcome as well. Every other file is written: the files of a type are not rolled back when another fails. Any other file or folder below `schema` is not read.
   * A folder that cannot be read, a name that cannot be used, or a write that the tenant refuses is the error of the outcome of that folder, and the other types are written. The push takes no result callback: the outcomes say how it ended. Given `select`, the push writes the selected types only (by `{ id }` or `{ name }`, both the `name` of a type, or by prefixes of the name). The folders are read as they are for every type up to their JSON, with the placeholders filled, and the object that a JSON holds is matched before anything else of it is checked: the folder of another type is not used, whatever else is wrong with it (it has no outcome, its scripts and schema files are not read, its ESVs are not checked and nothing is sent for it). A folder that holds no JSON is left alone (`skipped`), and so is a folder whose JSON cannot be read as an object when a selected type was found in another folder; when none was, that folder is the error of its outcome. Every selected folder that holds a name that another selected folder holds fails. When no folder holds the type that an id or a name selects, there is one outcome more, the last, after the outcomes of the schema files, whose id is that id or name and whose error says so, also when other folders failed; a selection by prefix that matches nothing has none. `select` cannot be combined with `replaceAll`, which would delete the types that the selection does not name: the call is rejected before a folder is listed or read, and so is a selection that is refused (see `ObjectSelector`).
   * @param {FileSetReader} reader the reader of the file set
   * @param {boolean} replaceAll Optional. Replace the configuration `managed` with the types of the file set, which DELETES the types that it lacks (one request, never observed on a Cloud tenant). Default: false, which writes each type and deletes none
   * @param {ObjectSelector} select Optional. The managed object types to push: `{ id }`, `{ name }` or `{ prefixes }`; every folder when it is left out. Not with `replaceAll`
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each folder, in the order of the folder names (the name of the type, or the path of the JSON when the folder could not be used), then one for each schema file, with the error if there was one
   * @throws {FrodoError} if the reader cannot list the folder `managed-objects`, `replaceAll` is set and the file set holds no type, `select` is given with `replaceAll`, or the selection is refused
   */
  pushManagedObjectsConfig(
    reader: FileSetReader,
    replaceAll?: boolean,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
};

export default (state: State): ManagedObjectSchemaOps => {
  return {
    setSchemaProperty,
    removeSchemaProperty,
    parseSubPropertyPath,
    navigateToPropertyContainer,
    navigatePropertyPath,
    MANAGED_OBJECT_SCHEMA_CREATABLE_PROPERTY_TYPES,
    buildManagedObjectSchemaPropertyPayload,
    extractManagedObjectSchemaPropertyFields,
    mergeManagedObjectSchemaPropertyFields,
    mergeManagedObjectSchemaRelationshipPropertyFields,
    buildManagedObjectTypeSchema,
    MANAGED_OBJECT_TYPE_DEFAULT_ICON,
    buildManagedObjectSchemaRelationshipPropertyPayload,
    extractManagedObjectSchemaRelationshipPropertyFields,
    toManagedObjectSchemaRelationshipReverseFields,
    inferManagedObjectSchemaRelationshipReverseIdentity,
    async readManagedObjectSchema(
      type: string,
      refreshCache: boolean = false,
      options: ManagedObjectSchemaOptions = {}
    ): Promise<ManagedObjectSchema> {
      return readManagedObjectSchema({ type, refreshCache, options, state });
    },
    async readManagedObjectSchemaProperty(
      type: string,
      propertyName: string
    ): Promise<ManagedObjectSchemaProperty> {
      return readManagedObjectSchemaProperty({ type, propertyName, state });
    },
    async updateManagedObjectSchemaProperty(
      type: string,
      propertyName: string,
      propertyData: ManagedObjectSchemaProperty
    ): Promise<ManagedObjectSchemaProperty> {
      return updateManagedObjectSchemaProperty({
        type,
        propertyName,
        propertyData,
        state,
      });
    },
    async removeManagedObjectSchemaProperty(
      type: string,
      propertyName: string
    ): Promise<ManagedObjectSchemaProperty> {
      return removeManagedObjectSchemaProperty({ type, propertyName, state });
    },
    async createManagedObjectSchemaFlatProperty(
      type: string,
      propertyName: string,
      fields: ManagedObjectSchemaPropertyFields,
      subProperty?: string
    ): Promise<Record<string, unknown>> {
      return createManagedObjectSchemaFlatProperty({
        type,
        propertyName,
        fields,
        subProperty,
        state,
      });
    },
    async updateManagedObjectSchemaFlatProperty(
      type: string,
      propertyName: string,
      changedFields: Partial<ManagedObjectSchemaPropertyFields>,
      subProperty?: string
    ): Promise<{
      current: Record<string, unknown>;
      propertyData: Record<string, unknown>;
    }> {
      return updateManagedObjectSchemaFlatProperty({
        type,
        propertyName,
        changedFields,
        subProperty,
        state,
      });
    },
    async removeManagedObjectSchemaFlatProperty(
      type: string,
      propertyName: string,
      subProperty?: string
    ): Promise<Record<string, unknown>> {
      return removeManagedObjectSchemaFlatProperty({
        type,
        propertyName,
        subProperty,
        state,
      });
    },
    async createManagedObjectType(
      type: string,
      fields: ManagedObjectTypeFields
    ): Promise<Record<string, unknown>> {
      return createManagedObjectType({ type, fields, state });
    },
    async updateManagedObjectType(
      type: string,
      changedFields: Partial<ManagedObjectTypeFields>
    ): Promise<{
      current: ManagedObjectTypeFields;
      proposed: ManagedObjectTypeFields;
    }> {
      return updateManagedObjectType({ type, changedFields, state });
    },
    async removeManagedObjectType(type: string): Promise<void> {
      return removeManagedObjectType({ type, state });
    },
    async createManagedObjectSchemaRelationshipProperty(
      type: string,
      propertyName: string,
      fields: ManagedObjectSchemaRelationshipPropertyFields,
      reverse?: ManagedObjectSchemaRelationshipReverseFields
    ): Promise<Record<string, unknown>> {
      return createManagedObjectSchemaRelationshipProperty({
        type,
        propertyName,
        fields,
        reverse,
        state,
      });
    },
    async updateManagedObjectSchemaRelationshipProperty(
      type: string,
      propertyName: string,
      changedFields: Partial<ManagedObjectSchemaRelationshipPropertyFields>,
      withReverse: boolean = false
    ): Promise<{
      forward: Record<string, unknown>;
      reverse?: {
        type: string;
        propertyName: string;
        propertyData: Record<string, unknown>;
      };
    }> {
      return updateManagedObjectSchemaRelationshipProperty({
        type,
        propertyName,
        changedFields,
        withReverse,
        state,
      });
    },
    async removeManagedObjectSchemaRelationshipProperty(
      type: string,
      propertyName: string,
      withReverse: boolean = false
    ): Promise<{
      current: Record<string, unknown>;
      reverse?: {
        type: string;
        propertyName: string;
        current: Record<string, unknown>;
      };
    }> {
      return removeManagedObjectSchemaRelationshipProperty({
        type,
        propertyName,
        withReverse,
        state,
      });
    },
    async readManagedObjectSchemaRelationshipPropertyOrNull(
      type: string,
      propertyName: string
    ): Promise<Record<string, unknown> | null> {
      return readManagedObjectSchemaRelationshipPropertyOrNull({
        type,
        propertyName,
        state,
      });
    },
    async pullManagedObjectsConfig(
      customRelationships?: boolean,
      select?: ObjectSelector
    ): Promise<PullResult> {
      return pullManagedObjectsConfig({ customRelationships, select, state });
    },
    async pushManagedObjectsConfig(
      reader: FileSetReader,
      replaceAll?: boolean,
      select?: ObjectSelector
    ): Promise<PushOutcome[]> {
      return pushManagedObjectsConfig({ reader, replaceAll, select, state });
    },
  };
};

/**
 * The schemas read so far, kept for each instance and for the tenant it is
 * pointed at (lib#1046): another instance reads the schema of its own tenant.
 */
const managedObjectSchemaCache = createStateScopedCache<ManagedObjectSchema>();

export type ManagedObjectSchemaOptions = {
  /**
   * Whether to exclude virtual properties from the returned schema.
   * Virtual properties are non-persisted properties that are calculated
   * or derived at runtime.
   * */
  excludeVirtual?: boolean;
  /**
   * Whether to exclude relationship properties from the returned schema.
   */
  excludeRelationships?: boolean;
  /**
   * If specified, only relationship properties whose resourceCollection
   * path matches any of the values in this array will be included in the
   * returned schema when excludeRelationships is true. This option is
   * ignored if excludeRelationships is false.
   */
  includeRelationshipsFilter?: string[];
};

export async function readManagedObjectSchema({
  type,
  refreshCache = false,
  options = {
    excludeVirtual: false,
    excludeRelationships: false,
    includeRelationshipsFilter: undefined,
  },
  state,
}: {
  type: string;
  refreshCache?: boolean;
  options?: ManagedObjectSchemaOptions;
  state: State;
}): Promise<ManagedObjectSchema> {
  try {
    debugMessage({
      message: `ManagedObjectSchemaOps.readManagedObjectSchema: start`,
      state,
    });
    let schema: ManagedObjectSchema;
    const cached = managedObjectSchemaCache.get(state, type);
    if (!refreshCache && cached) {
      debugMessage({
        message: `ManagedObjectSchemaOps.readManagedObjectSchema: Using cached schema for type "${type}"`,
        state,
      });
      schema = cloneDeep(cached);
    } else {
      debugMessage({
        message: `ManagedObjectSchemaOps.readManagedObjectSchema: Fetching schema for type "${type}" from API`,
        state,
      });
      schema = await _getManagedObjectSchema({ type, state });
      managedObjectSchemaCache.set(state, type, cloneDeep(schema));
    }
    // Apply schema options
    if (options.excludeVirtual) {
      for (const prop in schema.properties) {
        if (schema.properties[prop]['isVirtual']) {
          debugMessage({
            message: `ManagedObjectSchemaOps.readManagedObjectSchema: Excluding virtual property "${prop}" from schema for type "${type}"`,
            state,
          });
          delete schema.properties[prop];
        }
      }
    }
    if (options.excludeRelationships) {
      for (const prop in schema.properties) {
        if (
          schema.properties[prop]['type'] === 'relationship' ||
          (schema.properties[prop]['type'] === 'array' &&
            schema.properties[prop]['items'] &&
            schema.properties[prop]['items']['type'] === 'relationship')
        ) {
          // apply relationship type filter if specified
          // sample relationship property definition:
          // agent: {
          //   description: 'Agent',
          //   id: 'urn:jsonschema:org:forgerock:openidm:managed:api:AIAgentPrivilege:agent',
          //   notifySelf: true,
          //   properties: {
          //     _ref: {
          //       description: 'References a relationship from a managed object',
          //       type: 'string'
          //     },
          //     _refProperties: {
          //       description: 'Supports metadata within the relationship',
          //       properties: {
          //         _id: {
          //           description: '_refProperties object ID',
          //           propName: '_id',
          //           required: false,
          //           type: 'string'
          //         }
          //       },
          //       title: 'Agent Privilege Agent _refProperties',
          //       type: 'object'
          //     }
          //   },
          //   resourceCollection: [
          //     {
          //       label: 'Agent',
          //       notify: false,
          //       path: 'managed/alpha_aiagent',
          //       query: { fields: [ '_id' ], queryFilter: 'true', sortKeys: [] }
          //     }
          //   ],
          //   returnByDefault: false,
          //   reversePropertyName: 'privileges',
          //   reverseRelationship: true,
          //   searchable: false,
          //   title: 'Agent',
          //   type: 'relationship',
          //   userEditable: false,
          //   validate: true,
          //   viewable: true
          // }
          const resourcePath =
            schema.properties[prop]['resourceCollection']?.[0]?.['path'];
          debugMessage({
            message: `ManagedObjectSchemaOps.readManagedObjectSchema: Found relationship property "${prop}" with resource path "${resourcePath}" in schema for type "${type}"`,
            state,
          });
          if (
            !options.includeRelationshipsFilter ||
            options.includeRelationshipsFilter.length === 0 ||
            !resourcePath ||
            !options.includeRelationshipsFilter.includes(
              resourcePath.split('/')[1]
            )
          ) {
            debugMessage({
              message: `ManagedObjectSchemaOps.readManagedObjectSchema: Excluding relationship property "${prop}" from schema for type "${type}"`,
              state,
            });
            delete schema.properties[prop];
          }
        }
      }
    }
    debugMessage({
      message: `ManagedObjectSchemaOps.readManagedObjectSchema: end`,
      state,
    });
    return schema;
  } catch (error) {
    throw new FrodoError(`Error reading managed ${type} schema`, error);
  }
}

/**
 * Throws if the current deployment is classic (AM-only, no IDM at all) —
 * the only deployment type this dedicated v2 relationship-schema API
 * genuinely can't reach, since there's no IDM instance to serve it. Note
 * this gate cannot check the IDM *version* on ForgeOps (this API needs IDM
 * 7.5+ — see the module header comment) — it only distinguishes "runs IDM
 * at all" from "doesn't."
 *
 * This was previously gated to Cloud only, on the assumption the API was
 * Cloud-specific. That assumption was wrong: directly comparing Ping's
 * self-hosted PingIDM REST API reference (confirmed present, identically
 * shaped, in both the 7.5 and 8.1 self-hosted doc snapshots -- the oldest
 * and newest publicly reachable ones; everything between has been moved to
 * an unreachable archive) against the PingOne Advanced Identity Cloud REST
 * API reference shows the identical endpoint
 * (`/openidm/schema/managed/{type}/properties/{propertyName}`), identical
 * `Accept-API-Version: resource=2.0` header, and identical field shape on
 * both sides, with no deployment restriction stated on either. It's a
 * standard IDM REST API (introduced in IDM 7.5.0, confirmed via that
 * release's own release notes), available wherever IDM itself runs (Cloud
 * and ForgeOps) -- not gated on which product family, only on whether IDM
 * is present at all. Not independently live-verified against a real
 * ForgeOps deployment (no working ForgeOps tenant credentials were
 * available at the time this was corrected) -- this reclassification rests
 * on the documentation comparison above, not a live round trip.
 *
 * This gate is specific to this relationship-schema API; it does not mean
 * generic schema property CRUD is available on classic either. Every other
 * case (any non-relationship property, or a relationship property on an
 * IDM version that predates 7.5) is handled the regular way via
 * readSubConfigEntity/importSubConfigEntity instead -- but that path also
 * requires IDM, so it's equally unreachable on classic. Classic simply has
 * no managed-object schema surface at all, through either path.
 */
function assertIdmDeploymentForSchemaPropertyApi({
  type,
  state,
}: {
  type: string;
  state: State;
}): void {
  if (state.getDeploymentType() === Constants.CLASSIC_DEPLOYMENT_TYPE_KEY) {
    throw new FrodoError(
      `The dedicated relationship-schema v2 API for managed type "${type}" requires a deployment that runs IDM (Cloud or ForgeOps, IDM 7.5+); classic deployments have no IDM instance to serve it, so there is no schema-property path available for this type at all on classic.`
    );
  }
}

/**
 * Read a single managed object relationship-property definition. Available
 * on any deployment that runs IDM (Cloud and ForgeOps) — see
 * {@link assertIdmDeploymentForSchemaPropertyApi}.
 */
export async function readManagedObjectSchemaProperty({
  type,
  propertyName,
  state,
}: {
  type: string;
  propertyName: string;
  state: State;
}): Promise<ManagedObjectSchemaProperty> {
  try {
    assertIdmDeploymentForSchemaPropertyApi({ type, state });
    return await _getManagedObjectSchemaProperty({ type, propertyName, state });
  } catch (error) {
    throw new FrodoError(
      `Error reading managed ${type} schema property ${propertyName}`,
      error
    );
  }
}

/**
 * Create or update a single managed object relationship-property
 * definition, leaving the rest of the type's schema untouched. Available
 * on any deployment that runs IDM (Cloud and ForgeOps) — see
 * {@link assertIdmDeploymentForSchemaPropertyApi}. Invalidates
 * (rather than eagerly re-fetching) the cached whole-type schema
 * readManagedObjectSchema uses, so the next read for this type picks up the
 * change without an extra round-trip here.
 * @param {boolean} wait wait for the config change to fully propagate before returning. Defaults to true — see {@link putManagedObjectSchemaProperty}.
 */
export async function updateManagedObjectSchemaProperty({
  type,
  propertyName,
  propertyData,
  wait = true,
  state,
}: {
  type: string;
  propertyName: string;
  propertyData: ManagedObjectSchemaProperty;
  wait?: boolean;
  state: State;
}): Promise<ManagedObjectSchemaProperty> {
  try {
    assertIdmDeploymentForSchemaPropertyApi({ type, state });
    const result = await _putManagedObjectSchemaProperty({
      type,
      propertyName,
      propertyData,
      wait,
      state,
    });
    managedObjectSchemaCache.delete(state, type);
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error updating managed ${type} schema property ${propertyName}`,
      error
    );
  }
}

/**
 * Remove a single managed object relationship-property definition, leaving
 * the rest of the type's schema untouched. Available on any deployment that
 * runs IDM (Cloud and ForgeOps) — see
 * {@link assertIdmDeploymentForSchemaPropertyApi}. Invalidates the cached
 * whole-type schema; see {@link updateManagedObjectSchemaProperty}.
 * @param {boolean} wait wait for the config change to fully propagate before returning. Defaults to true — see {@link putManagedObjectSchemaProperty}.
 */
export async function removeManagedObjectSchemaProperty({
  type,
  propertyName,
  wait = true,
  state,
}: {
  type: string;
  propertyName: string;
  wait?: boolean;
  state: State;
}): Promise<ManagedObjectSchemaProperty> {
  try {
    assertIdmDeploymentForSchemaPropertyApi({ type, state });
    const result = await _deleteManagedObjectSchemaProperty({
      type,
      propertyName,
      wait,
      state,
    });
    managedObjectSchemaCache.delete(state, type);
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error removing managed ${type} schema property ${propertyName}`,
      error
    );
  }
}

/**
 * ---------------------------------------------------------------------
 * Flat (non-relationship) schema property support.
 * ---------------------------------------------------------------------
 * Everything below this point supports `createManagedObjectSchemaFlatProperty`
 * / `updateManagedObjectSchemaFlatProperty` /
 * `removeManagedObjectSchemaFlatProperty` — the generic, always-available
 * (path 2 in this file's module header) read-modify-write of a single flat
 * property definition, via `readSubConfigEntity`/`importSubConfigEntity`.
 * Unlike the dedicated v2 relationship-property API above, this path has no
 * IDM-version requirement and is not limited to relationship properties, but
 * it is also not atomic against a concurrent writer of the same type — the
 * same tradeoff `readSubConfigEntity`/`importSubConfigEntity` always carry.
 */

type ManagedObjectTypeConfig = IdObjectSkeletonInterface & {
  name: string;
  schema?: ManagedObjectSchema;
};

/** A schema property container: a managed-object type's own schema, or a nested `type: object` property's own sub-schema — both shapes carry the same `properties`/`order`/`required` triad. */
export type PropertyContainer = {
  properties?: Record<string, Record<string, unknown>>;
  order?: string[];
  required?: string[];
};

/**
 * Adds a name to a container's own `required` list, creating the list when
 * the container has none. A name that is already in the list stays where it
 * is, and the list is not touched again.
 */
function addToRequiredList(
  container: PropertyContainer,
  propertyName: string
): void {
  if (!container.required) {
    container.required = [propertyName];
  } else if (!container.required.includes(propertyName)) {
    container.required = [...container.required, propertyName];
  }
}

/**
 * Removes a name from a container's own `required` list. A container that
 * has no list does not get one.
 */
function removeFromRequiredList(
  container: PropertyContainer,
  propertyName: string
): void {
  if (container.required?.includes(propertyName)) {
    container.required = container.required.filter(
      (name) => name !== propertyName
    );
  }
}

/**
 * Sets or replaces a schema property definition within a property container
 * (a managed-object type's own schema, or — via a sub-property path — a
 * nested `type: object` property's own sub-schema), keeping that container's
 * own order array in sync.
 *
 * The container's `required` list changes only when the property data says so
 * with a boolean `required`: `true` adds the property's name (creating the
 * list if the container has none), `false` removes it (a container without a
 * list does not get one). Property data without `required`, and property data
 * whose `required` is anything else, leave the list exactly as it is. That
 * includes the array a `type: object` property carries in `required` (the
 * list of its own sub-properties, not a flag for itself) and every property
 * definition read from a Cloud tenant, which never has a `required` key of
 * its own because the type's list holds the name.
 */
export function setSchemaProperty(
  container: PropertyContainer,
  propertyName: string,
  propertyData: Record<string, unknown>
): void {
  container.properties = {
    ...container.properties,
    [propertyName]: propertyData,
  };
  const required = (propertyData as { required?: unknown }).required;
  if (required === true) {
    addToRequiredList(container, propertyName);
  } else if (required === false) {
    removeFromRequiredList(container, propertyName);
  }
  if (!(container.order || []).includes(propertyName)) {
    container.order = [...(container.order || []), propertyName];
  }
}

/**
 * Removes a schema property definition (and its required/order bookkeeping)
 * from a property container — see {@link setSchemaProperty}.
 */
export function removeSchemaProperty(
  container: PropertyContainer,
  propertyName: string
): void {
  const properties = { ...container.properties };
  delete properties[propertyName];
  container.properties = properties;
  container.required = (container.required || []).filter(
    (name) => name !== propertyName
  );
  container.order = (container.order || []).filter(
    (name) => name !== propertyName
  );
}

/** Splits a sub-property dot-path (e.g. `"address.geo.lat"`) into segments; `undefined`/empty yields no segments. */
export function parseSubPropertyPath(subProperty?: string): string[] {
  return subProperty
    ? subProperty.split('.').filter((segment) => segment.length > 0)
    : [];
}

/**
 * Walks a property path (e.g. `["profile", "address"]`) starting from the
 * type's own schema, down through `type: object` (or array-of-object)
 * properties, requiring every segment to already exist and be `type:
 * object`. Returns the resulting container — itself a valid target for
 * `setSchemaProperty`/`removeSchemaProperty`/further navigation, since a
 * nested object property's own body has the same
 * `properties`/`order`/`required` shape as the type's top-level schema.
 */
export function navigateToPropertyContainer(
  schema: PropertyContainer,
  path: string[]
): PropertyContainer {
  let container: PropertyContainer = schema;
  for (let i = 0; i < path.length; i++) {
    const segmentLabel = path.slice(0, i + 1).join('.');
    const property = container.properties?.[path[i]];
    if (!property) {
      throw new FrodoError(`Property "${segmentLabel}" not found.`);
    }
    const core = (
      property.type === 'array' ? property.items : property
    ) as Record<string, unknown>;
    if (core.type !== 'object') {
      throw new FrodoError(
        `"${segmentLabel}" is not an object property; a sub-property path requires each level to be type object.`
      );
    }
    container = core as PropertyContainer;
  }
  return container;
}

/**
 * Walks a property path (e.g. `["profile", "address", "street"]`, where
 * `"profile"` is the top-level property name and `["address", "street"]`
 * came from a sub-property path) down to its leaf. Every segment except the
 * last must already exist and be `type: object`. Returns the immediate
 * parent container (whose `.properties`/`.order`/`.required` the caller
 * reads/writes) and the leaf property name, so the same read/write logic
 * works identically whether the target is top-level or nested.
 */
export function navigatePropertyPath(
  schema: PropertyContainer,
  path: string[]
): { container: PropertyContainer; propertyName: string } {
  return {
    container: navigateToPropertyContainer(schema, path.slice(0, -1)),
    propertyName: path[path.length - 1],
  };
}

/**
 * Every schema property type the Admin UI's own property-type picker offers
 * (confirmed live against a hand-built managed-object type). Single source
 * of truth feeding both frodo-cli's `--property-type` CLI `.choices()`/help
 * text and this module's own {@link buildManagedObjectSchemaPropertyPayload}
 * validation: add a type here once IDM's picker offers it, and every
 * consumer picks it up automatically, instead of drifting out of sync as
 * separately-maintained lists.
 */
export const MANAGED_OBJECT_SCHEMA_CREATABLE_PROPERTY_TYPES = [
  'string',
  'number',
  'boolean',
  'date',
  'time',
  'datetime',
  'duration',
  'object',
] as const;

export type ManagedObjectSchemaCreatablePropertyType =
  (typeof MANAGED_OBJECT_SCHEMA_CREATABLE_PROPERTY_TYPES)[number];

/**
 * Field values for a flat (non-relationship) schema property. Used both for
 * create (fully specified) and update (only the explicitly-changed subset,
 * merged onto the property's current definition via
 * {@link extractManagedObjectSchemaPropertyFields}).
 */
export type ManagedObjectSchemaPropertyFields = {
  type?: ManagedObjectSchemaCreatablePropertyType;
  array?: boolean;
  title?: string;
  description?: string;
  /**
   * `true` adds the property's name to the list of required names of its type
   * (and writes `required: true` on the property where it can be one), `false`
   * removes it. Left unset, the list is not touched.
   */
  required?: boolean;
  searchable?: boolean;
  userEditable?: boolean;
  notViewable?: boolean;
  returnByDefault?: boolean;
  defaultValue?: unknown;
  enumValues?: string[];
  enumTitles?: string[];
  /** JS source (already read from the file a caller's --on-retrieve-script points at), not a file path. */
  onRetrieveScript?: string;
  /** JS source (already read from the file a caller's --on-store-script points at), not a file path. */
  onStoreScript?: string;
  /** Relationship property name(s) this RDVP derives its value through — IDM's `queryConfig.referencedRelationshipFields`. */
  deriveFromRelationship?: string[];
  /** Fields to pull from each referenced object — IDM's `queryConfig.referencedObjectFields`. */
  deriveFields?: string[];
  flatten?: boolean;
};

/**
 * Turns a property name like "widgetSize" or "custom_merchantId" into a
 * human-readable default title ("Widget Size", "Custom Merchant Id") when
 * the caller didn't pass an explicit title.
 */
function humanizePropertyName(propertyName: string): string {
  const spaced = propertyName
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return titleCase(spaced);
}

/**
 * Assembles a schema-property payload (a leaf type, or an array of that
 * type) from resolved field values, validating `type` and the
 * `enumValues`/`enumTitles` pairing along the way (throws `FrodoError`).
 * `date`/`time`/`datetime`/`duration` are all `type: "string"` with a
 * `format` field under the hood — confirmed against a type created via the
 * Admin UI's own property-type picker (which offers exactly these four
 * alongside String/Number/Boolean/Object), including the exact `format`
 * values (`"date"`, `"time"`, `"datetime"` — not the more common
 * `"date-time"` — and `"duration"`). `object` is always written as a bare
 * `{ type: "object" }` with no `properties`/`order`, matching a live example
 * of an empty object property — a *structured* object property (its own
 * nested set of sub-properties) is a deliberate scope choice, not a
 * technical limitation of the property itself: these fields only cover a
 * flat property definition, so a structured object needs a verbatim
 * `readSubConfigEntity`/`importSubConfigEntity` round trip instead, which
 * writes the definition as-is and has no such restriction.
 *
 * `default`/`enum`/`enumTitles` sit on the leaf type node (so they land on
 * `items` for an array property, constraining each element) — confirmed
 * against a live `enum` property. `isVirtual`/`onRetrieve`/`onStore`/
 * `queryConfig` sit at the top level instead, confirmed against two live
 * managed-object examples: a pure RDVP (relationship-derived virtual
 * property, `queryConfig` only, no script), and a script-derived virtual
 * property (`onRetrieve` only, no `queryConfig`) — both live entirely inside
 * `schema.properties`, the same place create/update already read and write,
 * so no new API surface was needed for either.
 *
 * Note on the `type` validation below: it runs against whatever ends up in
 * `fields.type`, including a value merely carried through unchanged from an
 * existing property's current definition during an update (see
 * {@link extractManagedObjectSchemaPropertyFields}) — so updating so much as
 * the title of a property whose type isn't one of
 * {@link MANAGED_OBJECT_SCHEMA_CREATABLE_PROPERTY_TYPES} (e.g. one
 * hand-crafted outside this flat-property path) fails here too. That's a
 * deliberate tradeoff for a single, consistently-enforced source of truth
 * rather than validating only caller-supplied overrides; a property in that
 * situation still has the unrestricted `readSubConfigEntity`/
 * `importSubConfigEntity` verbatim round trip available as an escape hatch.
 */
export function buildManagedObjectSchemaPropertyPayload(
  propertyName: string,
  fields: ManagedObjectSchemaPropertyFields
): Record<string, unknown> {
  if (
    fields.type !== undefined &&
    !(
      MANAGED_OBJECT_SCHEMA_CREATABLE_PROPERTY_TYPES as readonly string[]
    ).includes(fields.type)
  ) {
    throw new FrodoError(
      `Invalid property type "${fields.type}". Valid types: ${MANAGED_OBJECT_SCHEMA_CREATABLE_PROPERTY_TYPES.join(', ')}.`
    );
  }
  if (
    fields.enumTitles &&
    fields.enumValues &&
    fields.enumTitles.length !== fields.enumValues.length
  ) {
    throw new FrodoError(
      `enumTitles must have the same number of entries as enumValues (got ${fields.enumTitles.length} titles for ${fields.enumValues.length} values).`
    );
  }
  const title = fields.title || humanizePropertyName(propertyName);
  const typeCore: Record<string, unknown> =
    fields.type === 'date' ||
    fields.type === 'time' ||
    fields.type === 'datetime' ||
    fields.type === 'duration'
      ? { type: 'string', format: fields.type }
      : { type: fields.type };
  if (fields.defaultValue !== undefined) {
    typeCore.default = fields.defaultValue;
  }
  if (fields.enumValues && fields.enumValues.length > 0) {
    typeCore.enum = fields.enumValues;
  }
  if (fields.enumTitles && fields.enumTitles.length > 0) {
    typeCore.enumTitles = fields.enumTitles;
  }
  const isVirtual = !!(
    fields.onRetrieveScript ||
    fields.onStoreScript ||
    fields.deriveFromRelationship
  );
  const baseFields: Record<string, unknown> = {
    title,
    ...(fields.description && { description: fields.description }),
    viewable: !fields.notViewable,
    userEditable: !!fields.userEditable,
    returnByDefault: !!fields.returnByDefault,
    ...(isVirtual && { isVirtual: true }),
    ...(fields.onRetrieveScript && {
      onRetrieve: {
        type: 'text/javascript',
        globals: {},
        source: fields.onRetrieveScript,
      },
    }),
    ...(fields.onStoreScript && {
      onStore: {
        type: 'text/javascript',
        globals: {},
        source: fields.onStoreScript,
      },
    }),
    ...(fields.deriveFromRelationship && {
      queryConfig: {
        flattenProperties: !!fields.flatten,
        referencedObjectFields: fields.deriveFields || [],
        referencedRelationshipFields: fields.deriveFromRelationship,
      },
    }),
    ...(fields.searchable !== undefined && { searchable: fields.searchable }),
    ...(fields.required !== undefined && { required: fields.required }),
  };
  if (!fields.array) {
    return { ...typeCore, ...baseFields };
  }
  return { type: 'array', ...baseFields, items: typeCore };
}

/**
 * Reverse-parses a live schema property definition back into
 * {@link ManagedObjectSchemaPropertyFields}, so update can merge only the
 * explicitly-changed overrides onto the property's actual current state
 * rather than create-time defaults.
 */
export function extractManagedObjectSchemaPropertyFields(
  current: Record<string, unknown>
): ManagedObjectSchemaPropertyFields {
  const array = current.type === 'array';
  const core = (array ? current.items : current) as Record<string, unknown>;
  const type = (
    core.type === 'string' && typeof core.format === 'string'
      ? core.format
      : core.type
  ) as ManagedObjectSchemaCreatablePropertyType;
  const onRetrieve = current.onRetrieve as { source?: string } | undefined;
  const onStore = current.onStore as { source?: string } | undefined;
  const queryConfig = current.queryConfig as
    | {
        flattenProperties?: boolean;
        referencedObjectFields?: string[];
        referencedRelationshipFields?: string[];
      }
    | undefined;
  return {
    type,
    array,
    title: current.title as string | undefined,
    description: current.description as string | undefined,
    required: current.required as boolean | undefined,
    searchable: current.searchable as boolean | undefined,
    userEditable: !!current.userEditable,
    notViewable: current.viewable === false,
    returnByDefault: !!current.returnByDefault,
    defaultValue: core.default,
    enumValues: core.enum as string[] | undefined,
    enumTitles: core.enumTitles as string[] | undefined,
    onRetrieveScript: onRetrieve?.source,
    onStoreScript: onStore?.source,
    deriveFromRelationship: queryConfig?.referencedRelationshipFields,
    deriveFields: queryConfig?.referencedObjectFields,
    flatten: queryConfig?.flattenProperties,
  };
}

/** Drops keys whose value is `undefined`, so a partial overrides object only overrides what was actually set. */
function pruneUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const result: Partial<T> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      (result as Record<string, unknown>)[key] = value;
    }
  }
  return result;
}

/** True when `key` is a key of `obj` itself, not one it inherits (`constructor`, `toString`). */
function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** True for a JSON object: not `null`, not an array. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Deep equality of two JSON values. `isEqualJson` of `JsonUtils` throws on a
 * `null` value, and a property definition can hold one (`default: null`).
 */
function jsonValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((value, index) => jsonValuesEqual(value, b[index]))
    );
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => hasOwn(b, key) && jsonValuesEqual(a[key], b[key]))
    );
  }
  return false;
}

/** The paths (dotted, relative to `current`) of the keys of `current` that `modelled` lacks, looking inside every object the two share. */
function keysOutsideModel(current: unknown, modelled: unknown): string[] {
  if (!isPlainObject(current)) return [];
  return Object.keys(current).flatMap((key) => {
    if (!isPlainObject(modelled) || !hasOwn(modelled, key)) return [key];
    return keysOutsideModel(current[key], modelled[key]).map(
      (path) => `${key}.${path}`
    );
  });
}

/**
 * Applies the difference between two builds of a definition to the definition
 * as it is. `base` is the build of `current` as it stands, `proposed` the
 * build with the changes. Path by path:
 *
 * - in both and equal: nothing, `current` keeps its own value (so a default
 *   the builder fills in never reaches `current`);
 * - in both and different: set, going down into the objects that all three
 *   hold, so only the leaf that differs is written (arrays are replaced whole);
 * - only in `proposed`: add;
 * - only in `base`: delete from `current`, but refuse (`FrodoError`) when
 *   what `current` holds there has keys that `base` does not, because the
 *   delete would drop data the library does not model.
 *
 * The arrays named in `elementWiseKeys` are the exception to "arrays are
 * replaced whole": the first entry is merged by the same rules and the other
 * entries stay as they are. `current` is changed in no place, a new object is
 * built wherever something changes, and the key order of `current` is kept.
 * The result shares objects with `current` where nothing changed, so a caller
 * that returns it passes a copy of `current`.
 */
function applyPropertyChange(
  current: Record<string, unknown>,
  base: Record<string, unknown>,
  proposed: Record<string, unknown>,
  label: string,
  elementWiseKeys: readonly string[] = [],
  location: string[] = []
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...current };
  for (const key of Object.keys(proposed)) {
    if (!hasOwn(base, key)) {
      result[key] = cloneDeep(proposed[key]);
    } else if (!jsonValuesEqual(base[key], proposed[key])) {
      const [currentValue, baseValue, proposedValue] = [
        current[key],
        base[key],
        proposed[key],
      ];
      if (
        elementWiseKeys.includes(key) &&
        Array.isArray(currentValue) &&
        Array.isArray(baseValue) &&
        Array.isArray(proposedValue)
      ) {
        // The builder models the first entry of such an array only: merge it, keep the others as they are.
        result[key] = currentValue.map((entry, index) =>
          index === 0 &&
          isPlainObject(entry) &&
          isPlainObject(baseValue[0]) &&
          isPlainObject(proposedValue[0])
            ? applyPropertyChange(
                entry,
                baseValue[0],
                proposedValue[0],
                label,
                elementWiseKeys,
                [...location, key, '0']
              )
            : entry
        );
      } else if (
        isPlainObject(currentValue) &&
        isPlainObject(baseValue) &&
        isPlainObject(proposedValue)
      ) {
        result[key] = applyPropertyChange(
          currentValue,
          baseValue,
          proposedValue,
          label,
          elementWiseKeys,
          [...location, key]
        );
      } else {
        result[key] = cloneDeep(proposedValue);
      }
    }
  }
  for (const key of Object.keys(base)) {
    if (hasOwn(proposed, key) || !hasOwn(current, key)) continue;
    const unmodelled = keysOutsideModel(current[key], base[key]);
    if (unmodelled.length > 0) {
      const path = [...location, key].join('.');
      throw new FrodoError(
        `Property "${label}": "${path}" holds keys that the change would remove and the library does not model (${unmodelled.join(', ')}).`
      );
    }
    delete result[key];
  }
  return result;
}

/**
 * Applies changed field values to a property definition as the tenant holds
 * it and returns the definition to write, without changing `current`. It is
 * the definition that {@link ManagedObjectSchemaOps.updateManagedObjectSchemaFlatProperty}
 * writes, so a caller can show what an update does before it does it.
 *
 * Every key of `current` that a change does not reach stays as it is: the
 * keys the library does not model (`usageDescription`, `policies`, `pattern`,
 * `scope`, the `properties` and `order` of an object property) and the
 * unmodelled keys inside the keys it does model (`globals` of a script, the
 * `title` of `items`). A field set to the value the definition already has,
 * or to the value that its absence means (`userEditable: false`,
 * `returnByDefault: false`, a viewable property), writes nothing.
 *
 * This is not a deep merge of `changedFields` into `current`, because the
 * fields are not keys of the definition. The builder turns them into keys,
 * and a few need the schema to be understood: an array property holds the
 * type, `enum` and `default` on `items` and everything else on the node, so
 * switching it on or off moves keys between the two; a script is an object
 * whose `type` and `globals` the builder fills in; the `required` of an
 * object property is the list of its own sub-properties, not a flag for the
 * property. So the definition is built twice, once from `current` alone and
 * once with `changedFields`, and only the difference of the two builds is
 * written onto `current`. Arrays (`enum`, `enumTitles`) are replaced whole.
 * A property that cannot be built from its own fields (an enum with the
 * wrong number of titles) has no first build, and the second build is then
 * applied over `current` as a whole.
 *
 * Throws a `FrodoError`, as {@link buildManagedObjectSchemaPropertyPayload}
 * does, for a type it does not know and for enum titles that do not match the
 * values. It also throws, and writes nothing, when the change would remove
 * keys the library does not model: turning an array property into a single
 * value removes `items`, and clearing a script removes its object.
 *
 * A boolean `required` in `changedFields` writes the key `required` of the
 * property only where it can be one: `true` on a property whose `required` is
 * not an array, `false` only where the property already has a boolean
 * `required`. The list of required names of the type belongs to the type and
 * is not changed here.
 * @param propertyName the property name, used for a default title and in messages
 * @param current the property definition as it is, for example from `readManagedObjectSchemaProperty`
 * @param changedFields only the field values to change
 * @returns the property definition with the changes applied
 */
export function mergeManagedObjectSchemaPropertyFields(
  propertyName: string,
  current: Record<string, unknown>,
  changedFields: Partial<ManagedObjectSchemaPropertyFields>
): Record<string, unknown> {
  const overrides = pruneUndefined(changedFields);
  const currentFields = extractManagedObjectSchemaPropertyFields(current);
  const proposed = buildManagedObjectSchemaPropertyPayload(propertyName, {
    ...currentFields,
    ...overrides,
  });
  let base: Record<string, unknown>;
  try {
    base = buildManagedObjectSchemaPropertyPayload(propertyName, currentFields);
  } catch {
    base = {};
  }
  if (
    typeof overrides.required === 'boolean' &&
    (Array.isArray(current.required) ||
      (overrides.required === false && typeof current.required !== 'boolean'))
  ) {
    if (hasOwn(base, 'required')) {
      proposed.required = base.required;
    } else {
      delete proposed.required;
    }
  }
  return applyPropertyChange(cloneDeep(current), base, proposed, propertyName);
}

/**
 * Throws (`FrodoError`) unless every name in `relationshipNames` is an
 * existing top-level property on `schema` whose type (unwrapping an array
 * property's `items`) is `relationship` — the constraint a relationship-
 * derived virtual property's `deriveFromRelationship` must satisfy.
 */
function assertRelationshipPropertiesExist(
  schema: PropertyContainer,
  relationshipNames: string[],
  type: string
): void {
  for (const name of relationshipNames) {
    const candidate = schema.properties?.[name];
    const core = (candidate?.type === 'array' ? candidate.items : candidate) as
      Record<string, unknown> | undefined;
    if (!candidate || core?.type !== 'relationship') {
      throw new FrodoError(
        `"${name}" is not a relationship property on managed object type "${type}"; deriveFromRelationship must name an existing relationship property.`
      );
    }
  }
}

/**
 * Create a flat (non-relationship) schema property. See
 * {@link ManagedObjectSchemaOps.createManagedObjectSchemaFlatProperty} for
 * the full doc comment.
 */
export async function createManagedObjectSchemaFlatProperty({
  type,
  propertyName,
  fields,
  subProperty,
  state,
}: {
  type: string;
  propertyName: string;
  fields: ManagedObjectSchemaPropertyFields;
  subProperty?: string;
  state: State;
}): Promise<Record<string, unknown>> {
  const path = [propertyName, ...parseSubPropertyPath(subProperty)];
  const leafName = path[path.length - 1];
  try {
    const propertyData = buildManagedObjectSchemaPropertyPayload(
      leafName,
      fields
    );
    const typeConfig = (await readSubConfigEntity({
      entityId: 'managed',
      name: type,
      state,
    })) as ManagedObjectTypeConfig;
    if (!typeConfig.schema) {
      throw new FrodoError(
        `Managed object type "${type}" has no schema definition.`
      );
    }
    if (fields.deriveFromRelationship) {
      assertRelationshipPropertiesExist(
        typeConfig.schema as unknown as PropertyContainer,
        fields.deriveFromRelationship,
        type
      );
    }
    const { container } = navigatePropertyPath(
      typeConfig.schema as unknown as PropertyContainer,
      path
    );
    if (container.properties?.[leafName]) {
      throw new FrodoError(
        `Property "${path.join('.')}" already exists on managed object type "${type}". Use update instead.`
      );
    }
    setSchemaProperty(container, leafName, propertyData);
    await importSubConfigEntity({
      entityId: 'managed',
      updatedSubConfigEntity: typeConfig,
      options: { validate: false },
      state,
    });
    managedObjectSchemaCache.delete(state, type);
    return propertyData;
  } catch (error) {
    throw new FrodoError(
      `Error creating property "${path.join('.')}" on managed object type "${type}"`,
      error
    );
  }
}

/**
 * Update a flat (non-relationship) schema property. See
 * {@link ManagedObjectSchemaOps.updateManagedObjectSchemaFlatProperty} for
 * the full doc comment.
 */
export async function updateManagedObjectSchemaFlatProperty({
  type,
  propertyName,
  changedFields,
  subProperty,
  state,
}: {
  type: string;
  propertyName: string;
  changedFields: Partial<ManagedObjectSchemaPropertyFields>;
  subProperty?: string;
  state: State;
}): Promise<{
  current: Record<string, unknown>;
  propertyData: Record<string, unknown>;
}> {
  const path = [propertyName, ...parseSubPropertyPath(subProperty)];
  const leafName = path[path.length - 1];
  try {
    const typeConfig = (await readSubConfigEntity({
      entityId: 'managed',
      name: type,
      state,
    })) as ManagedObjectTypeConfig;
    if (!typeConfig.schema) {
      throw new FrodoError(
        `Managed object type "${type}" has no schema definition.`
      );
    }
    const { container } = navigatePropertyPath(
      typeConfig.schema as unknown as PropertyContainer,
      path
    );
    const current = container.properties?.[leafName];
    if (!current) {
      throw new FrodoError(
        `Property "${path.join('.')}" not found on managed object type "${type}". Use create instead.`
      );
    }
    const overrides = pruneUndefined(changedFields);
    const mergedFields = {
      ...extractManagedObjectSchemaPropertyFields(current),
      ...overrides,
    };
    if (mergedFields.deriveFromRelationship) {
      assertRelationshipPropertiesExist(
        typeConfig.schema as unknown as PropertyContainer,
        mergedFields.deriveFromRelationship,
        type
      );
    }
    const propertyData = mergeManagedObjectSchemaPropertyFields(
      leafName,
      current,
      changedFields
    );
    container.properties = {
      ...container.properties,
      [leafName]: propertyData,
    };
    if (overrides.required === true) {
      addToRequiredList(container, leafName);
    } else if (overrides.required === false) {
      removeFromRequiredList(container, leafName);
    }
    await importSubConfigEntity({
      entityId: 'managed',
      updatedSubConfigEntity: typeConfig,
      options: { validate: false },
      state,
    });
    managedObjectSchemaCache.delete(state, type);
    return { current, propertyData };
  } catch (error) {
    throw new FrodoError(
      `Error updating property "${path.join('.')}" on managed object type "${type}"`,
      error
    );
  }
}

/**
 * Remove a flat (non-relationship) schema property. See
 * {@link ManagedObjectSchemaOps.removeManagedObjectSchemaFlatProperty} for
 * the full doc comment.
 */
export async function removeManagedObjectSchemaFlatProperty({
  type,
  propertyName,
  subProperty,
  state,
}: {
  type: string;
  propertyName: string;
  subProperty?: string;
  state: State;
}): Promise<Record<string, unknown>> {
  const path = [propertyName, ...parseSubPropertyPath(subProperty)];
  const leafName = path[path.length - 1];
  try {
    const typeConfig = (await readSubConfigEntity({
      entityId: 'managed',
      name: type,
      state,
    })) as ManagedObjectTypeConfig;
    if (!typeConfig.schema) {
      throw new FrodoError(
        `Managed object type "${type}" has no schema definition.`
      );
    }
    const { container } = navigatePropertyPath(
      typeConfig.schema as unknown as PropertyContainer,
      path
    );
    const current = container.properties?.[leafName];
    if (!current) {
      throw new FrodoError(
        `Property "${path.join('.')}" not found on managed object type "${type}".`
      );
    }
    removeSchemaProperty(container, leafName);
    await importSubConfigEntity({
      entityId: 'managed',
      updatedSubConfigEntity: typeConfig,
      options: { validate: false },
      state,
    });
    managedObjectSchemaCache.delete(state, type);
    return current;
  } catch (error) {
    throw new FrodoError(
      `Error removing property "${path.join('.')}" from managed object type "${type}"`,
      error
    );
  }
}

/**
 * ---------------------------------------------------------------------
 * Managed-object type-level create/update/remove support.
 * ---------------------------------------------------------------------
 * Everything below this point supports `createManagedObjectType` /
 * `updateManagedObjectType` / `removeManagedObjectType` -- creating,
 * renaming/re-iconing/re-describing, and removing a managed-object type's
 * own definition (as opposed to one of its schema properties, above). Uses
 * the same `readSubConfigEntity`/`importSubConfigEntity`/
 * `removeSubConfigEntity` path as the flat-property functions, since a
 * type's own metadata (title/icon/description) lives on the same
 * `schema` object as its `properties`.
 */

/**
 * Default icon written for a new managed-object type when `fields.icon`
 * isn't given. A Material Design Icon name (not a Font Awesome name) --
 * confirmed via PingIDM's docs that `icon` only applies to standalone IDM,
 * while `mat-icon` is what the Ping Identity Platform's own Admin UI reads,
 * and managed-object type create/update only ever target Cloud/ForgeOps
 * (Platform deployments), never standalone IDM.
 */
export const MANAGED_OBJECT_TYPE_DEFAULT_ICON = 'widgets';

/**
 * A managed-object type's own metadata, as resolved from caller-supplied
 * field values. Used both for create (title required) and update (only the
 * explicitly-changed subset, merged onto the type's current definition).
 */
export type ManagedObjectTypeFields = {
  title?: string;
  icon?: string;
  description?: string;
};

/**
 * Assembles a minimal managed-object type definition from resolved field
 * values -- just the type's own identity/metadata, no custom properties
 * (those are added afterward via the flat-property/relationship-property
 * paths, which already keep `schema.order`/`schema.required` in sync as
 * they go). Always writes a populated `order` array (`['_id']`) and a
 * `mat-icon`, even when `fields.icon` isn't given -- a type whose schema
 * lacks a populated `order` array has been observed to cause the v2
 * relationship-property API to fail later, so an icon is kept as a paired
 * default rather than risking that failure mode.
 *
 * Cast via `unknown`: the real API doesn't require `resourceCollection` on
 * the whole-type schema (absent in every real fixture confirmed this
 * session), even though `ManagedObjectSchema`'s type declares it required;
 * `mat-icon`/`description` aren't in `ManagedObjectSchema`'s type at all
 * (frodo-lib only declares `icon`), same reason.
 */
export function buildManagedObjectTypeSchema(
  type: string,
  fields: ManagedObjectTypeFields
): ManagedObjectTypeConfig {
  const schema = {
    $schema: 'http://json-schema.org/draft-04/schema#',
    title: fields.title,
    'mat-icon': fields.icon || MANAGED_OBJECT_TYPE_DEFAULT_ICON,
    ...(fields.description && { description: fields.description }),
    type: 'object',
    properties: { _id: { type: 'string', title: 'Id' } },
    order: ['_id'],
    required: [] as string[],
  } as unknown as ManagedObjectSchema;
  return { name: type, schema };
}

/**
 * Create a managed object type. See
 * {@link ManagedObjectSchemaOps.createManagedObjectType} for the full doc
 * comment.
 */
export async function createManagedObjectType({
  type,
  fields,
  state,
}: {
  type: string;
  fields: ManagedObjectTypeFields;
  state: State;
}): Promise<Record<string, unknown>> {
  try {
    const typeConfig = buildManagedObjectTypeSchema(type, fields);
    const managedConfig = (await readConfigEntity({
      entityId: 'managed',
      state,
    })) as IdObjectSkeletonInterface & {
      objects?: { name: string }[];
    };
    if ((managedConfig.objects || []).some((object) => object.name === type)) {
      throw new FrodoError(
        `Managed object type "${type}" already exists. Use update instead.`
      );
    }
    await importSubConfigEntity({
      entityId: 'managed',
      updatedSubConfigEntity: typeConfig,
      options: { validate: false },
      state,
    });
    return typeConfig.schema as unknown as Record<string, unknown>;
  } catch (error) {
    throw new FrodoError(`Error creating managed object type "${type}"`, error);
  }
}

/**
 * Update a managed object type. See
 * {@link ManagedObjectSchemaOps.updateManagedObjectType} for the full doc
 * comment.
 */
export async function updateManagedObjectType({
  type,
  changedFields,
  state,
}: {
  type: string;
  changedFields: Partial<ManagedObjectTypeFields>;
  state: State;
}): Promise<{
  current: ManagedObjectTypeFields;
  proposed: ManagedObjectTypeFields;
}> {
  try {
    const typeConfig = (await readSubConfigEntity({
      entityId: 'managed',
      name: type,
      state,
    })) as ManagedObjectTypeConfig;
    if (!typeConfig.schema) {
      throw new FrodoError(
        `Managed object type "${type}" not found. Use create instead.`
      );
    }
    const schemaRecord = typeConfig.schema as unknown as Record<
      string,
      unknown
    >;
    const current: ManagedObjectTypeFields = {
      title: typeConfig.schema.title,
      icon: schemaRecord['mat-icon'] as string | undefined,
      description: schemaRecord.description as string | undefined,
    };
    const overrides = pruneUndefinedFields(changedFields);
    const proposed: ManagedObjectTypeFields = { ...current, ...overrides };
    typeConfig.schema.title = proposed.title;
    schemaRecord['mat-icon'] = proposed.icon;
    schemaRecord.description = proposed.description;
    await importSubConfigEntity({
      entityId: 'managed',
      updatedSubConfigEntity: typeConfig,
      options: { validate: false },
      state,
    });
    return { current, proposed };
  } catch (error) {
    throw new FrodoError(`Error updating managed object type "${type}"`, error);
  }
}

/** Drops keys whose value is `undefined`, so a partial overrides object only overrides what was actually set. */
function pruneUndefinedFields<T extends Record<string, unknown>>(
  obj: T
): Partial<T> {
  const result: Partial<T> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      (result as Record<string, unknown>)[key] = value;
    }
  }
  return result;
}

/**
 * Remove a managed object type. See
 * {@link ManagedObjectSchemaOps.removeManagedObjectType} for the full doc
 * comment.
 */
export async function removeManagedObjectType({
  type,
  state,
}: {
  type: string;
  state: State;
}): Promise<void> {
  try {
    await removeSubConfigEntity({
      entityId: 'managed',
      name: type,
      options: { validate: false },
      state,
    });
    managedObjectSchemaCache.delete(state, type);
  } catch (error) {
    throw new FrodoError(`Error removing managed object type "${type}"`, error);
  }
}

/**
 * ---------------------------------------------------------------------
 * Relationship-property create/update/remove support.
 * ---------------------------------------------------------------------
 * Everything below this point supports
 * `createManagedObjectSchemaRelationshipProperty` /
 * `updateManagedObjectSchemaRelationshipProperty` /
 * `removeManagedObjectSchemaRelationshipProperty` -- unlike the flat-
 * property and type-level functions above, these go through the dedicated
 * v2 relationship-schema API (`readManagedObjectSchemaProperty` /
 * `updateManagedObjectSchemaProperty` / `removeManagedObjectSchemaProperty`,
 * already defined earlier in this file), not the generic
 * `readSubConfigEntity`/`importSubConfigEntity` whole-type path -- see this
 * file's own module header for why. A bidirectional relationship has a
 * forward and a reverse side, each its own separate property on (usually)
 * two different managed-object types; creation can auto-create both sides
 * in one write (the server does this), but update/remove of an existing
 * bidirectional pair always requires two separate API calls, one per side,
 * with no cross-call transaction -- the ordering and partial-failure
 * handling below exists specifically to keep that reality honest rather
 * than pretending it's atomic.
 */

/** Field values for a relationship (or array-of-relationship) schema property, as resolved from caller-supplied values. */
export type ManagedObjectSchemaRelationshipPropertyFields = {
  targetObject?: string;
  many?: boolean;
  queryFields?: string[];
  title?: string;
  description?: string;
  label?: string;
  queryFilter?: string;
  sortKeys?: string[];
  notify?: boolean;
  notifySelf?: boolean;
  searchable?: boolean;
  userEditable?: boolean;
  notViewable?: boolean;
  notValidate?: boolean;
  returnByDefault?: boolean;
  reversePropertyName?: string;
};

/** Field values for the reverse side of a bidirectional relationship, embedded in the forward side's own write. */
export type ManagedObjectSchemaRelationshipReverseFields = {
  propertyName: string;
  many: boolean;
  queryFields: string[];
  title?: string;
  description?: string;
};

/** The `_ref`/`_refProperties` sub-schema every relationship property carries -- structurally identical (only the `_refProperties.title` label varies, derived from the property's own title) across every relationship property surveyed live. */
function buildRelationshipRefProperties(
  effectiveTitle: string
): Record<string, unknown> {
  return {
    _ref: {
      type: 'string',
      description: 'References a relationship from a managed object',
    },
    _refProperties: {
      type: 'object',
      description: 'Supports metadata within the relationship',
      title: `${effectiveTitle} _refProperties`,
      properties: {
        _id: { type: 'string', description: '_refProperties object ID' },
      },
    },
  };
}

/**
 * Describes the reverse side for the v2 API's single-call bidirectional
 * auto-creation mechanism: embedding this descriptor in the forward side's
 * own `resourceCollection[0].reverseProperty` makes the server create the
 * reverse property itself, in the same write that creates the forward
 * side -- live-confirmed to work for all four single/many combinations on
 * both sides (this is also the definitive, live-confirmed answer to
 * whether the v2 API auto-creates the reverse side: yes, given this
 * descriptor; without it, `reverseRelationship: true` is rejected outright
 * with a 400, "field is required"). The server does NOT honor a custom
 * title/description here -- the auto-created property always gets the raw
 * property name for both, live-confirmed -- but they're still passed
 * through for forward compatibility in case that changes.
 */
function buildReversePropertyDescriptor(
  reverse: ManagedObjectSchemaRelationshipReverseFields
): Record<string, unknown> {
  return {
    type: reverse.many ? 'array' : 'relationship',
    ...(reverse.title && { title: reverse.title }),
    ...(reverse.description && { description: reverse.description }),
    validate: true,
    resourceCollection: {
      notify: false,
      query: { fields: reverse.queryFields, queryFilter: 'true' },
    },
  };
}

function buildRelationshipResourceCollectionItem(
  fields: ManagedObjectSchemaRelationshipPropertyFields,
  reverse?: ManagedObjectSchemaRelationshipReverseFields
): Record<string, unknown> {
  return {
    label: fields.label || humanizePropertyName(fields.targetObject),
    notify: !!fields.notify,
    path: `managed/${fields.targetObject}`,
    ...(reverse && {
      reverseProperty: buildReversePropertyDescriptor(reverse),
    }),
    query: {
      fields: fields.queryFields,
      queryFilter: fields.queryFilter || 'true',
      ...(fields.sortKeys ? { sortKeys: fields.sortKeys } : {}),
    },
  };
}

/**
 * Assembles a full relationship (or array-of-relationship) schema-property
 * payload from resolved field values: `validate`/`viewable` default true,
 * `userEditable`/`returnByDefault`/`notifySelf`/resourceCollection `notify`
 * default false, `queryFilter` defaults `'true'`, and `searchable`/
 * `sortKeys` are omitted entirely unless explicitly given. `reverse`, when
 * given (create, or update re-supplying an existing bidirectional
 * property's required descriptor), embeds a reverse-property descriptor --
 * see {@link buildReversePropertyDescriptor}.
 *
 * Built as a plain object and cast at the call site rather than typed as
 * `ManagedObjectSchemaProperty` throughout: the real IDM v2 API is more
 * lenient than that type declares (`sortKeys`/`searchable` in particular
 * are routinely absent from real property definitions returned by the
 * server).
 */
export function buildManagedObjectSchemaRelationshipPropertyPayload(
  propertyName: string,
  fields: ManagedObjectSchemaRelationshipPropertyFields,
  reverse?: ManagedObjectSchemaRelationshipReverseFields
): Record<string, unknown> {
  const title = fields.title || humanizePropertyName(propertyName);
  const itemsTitle = `${title} Items`;
  const effectiveTitle = fields.many ? itemsTitle : title;

  const relationshipCore: Record<string, unknown> = {
    id: propertyName,
    type: 'relationship',
    ...(fields.many && { title: itemsTitle }),
    properties: buildRelationshipRefProperties(effectiveTitle),
    resourceCollection: [
      buildRelationshipResourceCollectionItem(fields, reverse),
    ],
    reverseRelationship: !!fields.reversePropertyName,
    ...(fields.reversePropertyName && {
      reversePropertyName: fields.reversePropertyName,
    }),
    validate: !fields.notValidate,
    notifySelf: !!fields.notifySelf,
  };

  const baseFields: Record<string, unknown> = {
    title,
    ...(fields.description && { description: fields.description }),
    viewable: !fields.notViewable,
    userEditable: !!fields.userEditable,
    returnByDefault: !!fields.returnByDefault,
    ...(fields.searchable !== undefined && { searchable: fields.searchable }),
  };

  if (!fields.many) {
    return { ...relationshipCore, ...baseFields };
  }
  return { type: 'array', ...baseFields, items: relationshipCore };
}

/**
 * Reverse-parses a live relationship (or array-of-relationship) property
 * definition back into {@link ManagedObjectSchemaRelationshipPropertyFields},
 * so update can merge only the explicitly-changed overrides onto the
 * property's actual current state rather than create-time defaults.
 */
export function extractManagedObjectSchemaRelationshipPropertyFields(
  current: Record<string, unknown>
): ManagedObjectSchemaRelationshipPropertyFields {
  const many = current.type === 'array';
  const rel = (many ? current.items : current) as Record<string, unknown>;
  const base = many ? current : rel;
  const resourceCollection = (
    rel.resourceCollection as Array<Record<string, unknown>>
  )?.[0];
  const query = resourceCollection?.query as
    Record<string, unknown> | undefined;
  const path = resourceCollection?.path as string | undefined;
  return {
    targetObject: path?.startsWith('managed/')
      ? path.slice('managed/'.length)
      : undefined,
    many,
    queryFields: (query?.fields as string[]) || [],
    title: base.title as string | undefined,
    description: base.description as string | undefined,
    label: resourceCollection?.label as string | undefined,
    queryFilter: query?.queryFilter as string | undefined,
    sortKeys: query?.sortKeys as string[] | undefined,
    notify: !!resourceCollection?.notify,
    notifySelf: !!rel.notifySelf,
    searchable: base.searchable as boolean | undefined,
    userEditable: !!base.userEditable,
    notViewable: base.viewable === false,
    notValidate: rel.validate === false,
    returnByDefault: !!base.returnByDefault,
    reversePropertyName: rel.reversePropertyName as string | undefined,
  };
}

/**
 * Turns an already-fetched relationship property's extracted fields into
 * the descriptor shape {@link buildManagedObjectSchemaRelationshipPropertyPayload}'s
 * `reverse` parameter expects. Used on update: the v2 API requires a
 * `resourceCollection[0].reverseProperty` descriptor on *every* write of a
 * property that has `reverseRelationship: true` set, not just its initial
 * creation -- live-confirmed via a 400 ("field is required") when updating
 * an already-bidirectional property without one -- so any update to a
 * property with a configured reverse side must re-supply this descriptor
 * even when the caller isn't touching the reverse side's own fields.
 */
export function toManagedObjectSchemaRelationshipReverseFields(
  propertyName: string,
  fields: ManagedObjectSchemaRelationshipPropertyFields
): ManagedObjectSchemaRelationshipReverseFields {
  return {
    propertyName,
    many: !!fields.many,
    queryFields: fields.queryFields || [],
    title: fields.title,
    description: fields.description,
  };
}

/**
 * Infers a relationship property's reverse side (type + property name) from
 * its own definition -- the source of truth `withReverse` reads from on
 * update/remove, needing no separate identity parameters.
 */
export function inferManagedObjectSchemaRelationshipReverseIdentity(
  property: Record<string, unknown>
): { type: string; propertyName: string } | null {
  const rel = (property.type === 'array' ? property.items : property) as Record<
    string,
    unknown
  >;
  const reversePropertyName = rel?.reversePropertyName as string | undefined;
  const resourceCollection = (
    rel?.resourceCollection as Array<Record<string, unknown>>
  )?.[0];
  const path = resourceCollection?.path as string | undefined;
  if (!reversePropertyName || !path?.startsWith('managed/')) {
    return null;
  }
  return {
    type: path.slice('managed/'.length),
    propertyName: reversePropertyName,
  };
}

/** The keys that sit on the node of a single relationship property and, for a to-many property, on its `items`. Every other key of a relationship property sits on the node in both shapes. */
const RELATIONSHIP_CORE_KEYS = [
  'type',
  'reverseRelationship',
  'reversePropertyName',
  'notifySelf',
  'validate',
  'properties',
  'resourceCollection',
] as const;

/**
 * Moves the core of a relationship property between the node and `items`, for
 * a property that changes from to-one to to-many or back, so that every key
 * of the core, the ones the library does not model included (the `_grantType`
 * of `properties`, the `conditionalAssociationField` of a resource collection
 * entry), travels with it. The keys of the node stay on the node. Going to
 * to-one, the `id` and `title` of `items` are dropped (the node has its own,
 * and a to-one property has no items title) and a key that both have is taken
 * from the node. Going to to-many, `items` gets the `id` and the `title` that
 * `proposedItems` (the `items` of the build with the change) holds, as the
 * builder writes them for every to-many property, because a to-one property has
 * none to move. Returns `current` itself when the shape does not change.
 */
function reshapeRelationshipProperty(
  current: Record<string, unknown>,
  toMany: boolean,
  proposedItems?: Record<string, unknown>
): Record<string, unknown> {
  if ((current.type === 'array') === toMany) {
    return current;
  }
  if (toMany) {
    const node: Record<string, unknown> = {};
    const items: Record<string, unknown> = {};
    for (const key of ['id', 'title']) {
      if (proposedItems && hasOwn(proposedItems, key)) {
        items[key] = proposedItems[key];
      }
    }
    for (const [key, value] of Object.entries(current)) {
      const target = (RELATIONSHIP_CORE_KEYS as readonly string[]).includes(key)
        ? items
        : node;
      target[key] = value;
    }
    return { ...node, type: 'array', items };
  }
  const node = { ...current };
  delete node.items;
  const core: Record<string, unknown> = isPlainObject(current.items)
    ? { ...current.items }
    : {};
  for (const key of ['type', 'id', 'title']) {
    delete core[key];
  }
  return { ...core, ...node, type: 'relationship' };
}

/** The `items` of a to-many relationship body, `undefined` for a body that has none. */
function relationshipItemsOf(
  body: Record<string, unknown>
): Record<string, unknown> | undefined {
  return body.type === 'array' && isPlainObject(body.items)
    ? body.items
    : undefined;
}

/** Where the core of a relationship body sits: the body itself, or its `items` for a to-many property. */
function relationshipCoreOf(
  body: Record<string, unknown>
): Record<string, unknown> | undefined {
  const core = body.type === 'array' ? body.items : body;
  return isPlainObject(core) ? core : undefined;
}

/**
 * Merges the changes into one side of a relationship (see
 * {@link mergeManagedObjectSchemaRelationshipPropertyFields}). `base` is the
 * build of the side as it stands, in the shape the change asks for, `proposed`
 * the build with the change; each carries the descriptor of the other side
 * (`currentDescriptor`, `mergedDescriptor`).
 */
function mergeRelationshipSide(
  propertyName: string,
  current: Record<string, unknown>,
  currentFields: ManagedObjectSchemaRelationshipPropertyFields,
  mergedFields: ManagedObjectSchemaRelationshipPropertyFields,
  currentDescriptor?: ManagedObjectSchemaRelationshipReverseFields,
  mergedDescriptor?: ManagedObjectSchemaRelationshipReverseFields
): Record<string, unknown> {
  const proposed = buildManagedObjectSchemaRelationshipPropertyPayload(
    propertyName,
    mergedFields,
    mergedDescriptor
  );
  const base = buildManagedObjectSchemaRelationshipPropertyPayload(
    propertyName,
    { ...currentFields, many: !!mergedFields.many },
    currentDescriptor
  );
  const result = applyPropertyChange(
    reshapeRelationshipProperty(
      cloneDeep(current),
      !!mergedFields.many,
      relationshipItemsOf(proposed)
    ),
    base,
    proposed,
    propertyName,
    ['resourceCollection']
  );
  // The server answers 400 to a write of a bidirectional property without the
  // descriptor of its reverse side, and a stored property does not carry one:
  // base and proposed both hold it, so the difference never contains it.
  const entry = relationshipCoreOf(result)?.resourceCollection;
  const descriptor = (
    relationshipCoreOf(proposed)?.resourceCollection as
      Array<Record<string, unknown>> | undefined
  )?.[0]?.reverseProperty;
  if (
    descriptor &&
    Array.isArray(entry) &&
    isPlainObject(entry[0]) &&
    entry[0].reverseProperty === undefined
  ) {
    entry[0].reverseProperty = cloneDeep(descriptor);
  }
  return result;
}

/**
 * Applies changed field values to a relationship property definition (and,
 * with `withReverse`, to its reverse side) as the tenant holds them and
 * returns the definitions to write, without changing its inputs. They are the
 * definitions that
 * {@link ManagedObjectSchemaOps.updateManagedObjectSchemaRelationshipProperty}
 * puts, so a caller can show what an update does before it does it.
 *
 * It is the relationship counterpart of
 * {@link mergeManagedObjectSchemaPropertyFields}, and for the same reason it
 * is not a deep merge of `changedFields`: they are not keys of the definition.
 * The definition is built twice, once from `current` and once with the
 * changes, and only the difference of the two builds is written onto
 * `current`, so every key the library does not model stays (`policies`,
 * `usageDescription`, `isPersonal`, `notifyRelationships`,
 * `relationshipGrantTemporalConstraintsEnforced`, the `_grantType` of the
 * reference properties, the `conditionalAssociationField` of a resource
 * collection entry, the `id` the server assigned) and a value the builder
 * fills in by default is not written. Three rules belong to relationships:
 *
 * - The resource collection is merged entry by entry. The first entry is the
 *   one the library models (target, label, query, notification); further
 *   entries and a target that is not a managed type (`internal/role`) stay as
 *   they are.
 * - The descriptor of the reverse side, `resourceCollection[0].reverseProperty`,
 *   is put into the forward definition whenever the property has a reverse
 *   side that the library can infer (a `reversePropertyName` and a `managed/`
 *   target): the server refuses a write of a bidirectional property without
 *   it. It is built from the current definition of the reverse side (changed
 *   too with `withReverse`), which is why `reverseCurrent` must be given then.
 *   A definition that carries a descriptor already keeps it.
 * - A change of `many` reshapes the definition first: the core (the reference
 *   properties, the resource collection, the validation and reverse keys)
 *   moves between the node and `items` with all its keys, and the changes are
 *   applied afterwards. A property that becomes to-many gets the `id` and the
 *   `title` of `items` that the builder writes for every to-many property
 *   (the property name, and the title with " Items"); one that becomes to-one
 *   loses them, because a to-one property has no place for them.
 *
 * Throws a `FrodoError` when `withReverse` is set and the property has no
 * reverse side the library can infer, and when it has one and `reverseCurrent`
 * is missing. A to-one or to-many definition is rebuilt by the builder
 * functions of this module, so they throw what they throw (an invalid target
 * without a label, for one).
 * @param propertyName the property name
 * @param current the forward definition as it is, for example from `readManagedObjectSchemaRelationshipPropertyOrNull`
 * @param changedFields only the field values to change
 * @param reverseCurrent the definition of the reverse side as it is; needed whenever `current` names a reverse side
 * @param withReverse true to apply `changedFields` to the reverse side too and return its definition
 * @returns the forward definition to write and, with `withReverse`, the reverse definition to write
 */
export function mergeManagedObjectSchemaRelationshipPropertyFields(
  propertyName: string,
  current: Record<string, unknown>,
  changedFields: Partial<ManagedObjectSchemaRelationshipPropertyFields>,
  reverseCurrent?: Record<string, unknown>,
  withReverse: boolean = false
): { forward: Record<string, unknown>; reverse?: Record<string, unknown> } {
  const reverseIdentity =
    inferManagedObjectSchemaRelationshipReverseIdentity(current);
  if (withReverse && !reverseIdentity) {
    throw new FrodoError(
      `Relationship "${propertyName}" has no reverse relationship configured; withReverse cannot be used.`
    );
  }
  if (reverseIdentity && !reverseCurrent) {
    throw new FrodoError(
      `Relationship "${propertyName}" has a reverse relationship "${reverseIdentity.propertyName}" and its current definition is needed to merge the change.`
    );
  }
  const overrides = pruneUndefinedFields(changedFields);
  const forwardFields =
    extractManagedObjectSchemaRelationshipPropertyFields(current);
  const mergedForwardFields = { ...forwardFields, ...overrides };
  const reverseFields =
    reverseIdentity && reverseCurrent
      ? extractManagedObjectSchemaRelationshipPropertyFields(reverseCurrent)
      : undefined;
  const mergedReverseFields = reverseFields
    ? withReverse
      ? { ...reverseFields, ...overrides }
      : reverseFields
    : undefined;
  const forward = mergeRelationshipSide(
    propertyName,
    current,
    forwardFields,
    mergedForwardFields,
    reverseFields && reverseIdentity
      ? toManagedObjectSchemaRelationshipReverseFields(
          reverseIdentity.propertyName,
          reverseFields
        )
      : undefined,
    mergedReverseFields && reverseIdentity
      ? toManagedObjectSchemaRelationshipReverseFields(
          reverseIdentity.propertyName,
          mergedReverseFields
        )
      : undefined
  );
  if (
    !withReverse ||
    !reverseCurrent ||
    !reverseIdentity ||
    !reverseFields ||
    !mergedReverseFields
  ) {
    return { forward };
  }
  const reverse = mergeRelationshipSide(
    reverseIdentity.propertyName,
    reverseCurrent,
    reverseFields,
    mergedReverseFields,
    toManagedObjectSchemaRelationshipReverseFields(propertyName, forwardFields),
    toManagedObjectSchemaRelationshipReverseFields(
      propertyName,
      mergedForwardFields
    )
  );
  return { forward, reverse };
}

/**
 * Read a relationship schema property. See
 * {@link ManagedObjectSchemaOps.readManagedObjectSchemaRelationshipPropertyOrNull}
 * for the full doc comment.
 */
export async function readManagedObjectSchemaRelationshipPropertyOrNull({
  type,
  propertyName,
  state,
}: {
  type: string;
  propertyName: string;
  state: State;
}): Promise<Record<string, unknown> | null> {
  try {
    const property = await readManagedObjectSchemaProperty({
      type,
      propertyName,
      state,
    });
    return property as unknown as Record<string, unknown>;
  } catch (error) {
    if (isNotFoundError(error)) {
      return null;
    }
    throw error;
  }
}

/**
 * Create a relationship schema property. See
 * {@link ManagedObjectSchemaOps.createManagedObjectSchemaRelationshipProperty}
 * for the full doc comment.
 */
export async function createManagedObjectSchemaRelationshipProperty({
  type,
  propertyName,
  fields,
  reverse,
  state,
}: {
  type: string;
  propertyName: string;
  fields: ManagedObjectSchemaRelationshipPropertyFields;
  reverse?: ManagedObjectSchemaRelationshipReverseFields;
  state: State;
}): Promise<Record<string, unknown>> {
  try {
    const existingForward =
      await readManagedObjectSchemaRelationshipPropertyOrNull({
        type,
        propertyName,
        state,
      });
    if (existingForward) {
      throw new FrodoError(
        `Relationship "${propertyName}" already exists on managed object type "${type}". Use update instead.`
      );
    }
    if (reverse) {
      const existingReverse =
        await readManagedObjectSchemaRelationshipPropertyOrNull({
          type: fields.targetObject,
          propertyName: reverse.propertyName,
          state,
        });
      if (existingReverse) {
        throw new FrodoError(
          `Relationship "${reverse.propertyName}" already exists on managed object type "${fields.targetObject}". Use update instead.`
        );
      }
    }
    const forwardPayload = buildManagedObjectSchemaRelationshipPropertyPayload(
      propertyName,
      {
        ...fields,
        reversePropertyName: reverse
          ? reverse.propertyName
          : fields.reversePropertyName,
      },
      reverse
    );
    await updateManagedObjectSchemaProperty({
      type,
      propertyName,
      propertyData: forwardPayload as unknown as ManagedObjectSchemaProperty,
      state,
    });
    return forwardPayload;
  } catch (error) {
    throw new FrodoError(
      `Error creating relationship "${propertyName}" on managed object type "${type}"`,
      error
    );
  }
}

/**
 * Update a relationship schema property. See
 * {@link ManagedObjectSchemaOps.updateManagedObjectSchemaRelationshipProperty}
 * for the full doc comment.
 */
export async function updateManagedObjectSchemaRelationshipProperty({
  type,
  propertyName,
  changedFields,
  withReverse = false,
  state,
}: {
  type: string;
  propertyName: string;
  changedFields: Partial<ManagedObjectSchemaRelationshipPropertyFields>;
  withReverse?: boolean;
  state: State;
}): Promise<{
  forward: Record<string, unknown>;
  reverse?: {
    type: string;
    propertyName: string;
    propertyData: Record<string, unknown>;
  };
}> {
  try {
    const current = await readManagedObjectSchemaRelationshipPropertyOrNull({
      type,
      propertyName,
      state,
    });
    if (!current) {
      throw new FrodoError(
        `Relationship "${propertyName}" not found on managed object type "${type}". Use create instead.`
      );
    }
    // A configured reverse side's descriptor must be re-supplied on every
    // write, not just when withReverse asks to also change its fields --
    // see toManagedObjectSchemaRelationshipReverseFields. So the reverse
    // side is fetched whenever one exists, regardless of withReverse.
    const reverseIdentity =
      inferManagedObjectSchemaRelationshipReverseIdentity(current);
    if (withReverse && !reverseIdentity) {
      throw new FrodoError(
        `Relationship "${propertyName}" on managed object type "${type}" has no reverse relationship configured; withReverse cannot be used.`
      );
    }
    let reverseCurrent: Record<string, unknown> | null = null;
    if (reverseIdentity) {
      reverseCurrent = await readManagedObjectSchemaRelationshipPropertyOrNull({
        type: reverseIdentity.type,
        propertyName: reverseIdentity.propertyName,
        state,
      });
      if (!reverseCurrent) {
        throw new FrodoError(
          `Reverse relationship "${reverseIdentity.propertyName}" not found on managed object type "${reverseIdentity.type}".`
        );
      }
    }
    const { forward: forwardPayload, reverse: reversePayload } =
      mergeManagedObjectSchemaRelationshipPropertyFields(
        propertyName,
        current,
        changedFields,
        reverseCurrent ?? undefined,
        withReverse
      );
    await updateManagedObjectSchemaProperty({
      type,
      propertyName,
      propertyData: forwardPayload as unknown as ManagedObjectSchemaProperty,
      state,
    });
    if (withReverse && reversePayload && reverseIdentity) {
      try {
        await updateManagedObjectSchemaProperty({
          type: reverseIdentity.type,
          propertyName: reverseIdentity.propertyName,
          propertyData:
            reversePayload as unknown as ManagedObjectSchemaProperty,
          state,
        });
      } catch (error) {
        throw new FrodoError(
          `Updated relationship "${propertyName}" on "${type}", but failed to update its reverse relationship "${reverseIdentity.type}.${reverseIdentity.propertyName}"`,
          error
        );
      }
      return {
        forward: forwardPayload,
        reverse: {
          type: reverseIdentity.type,
          propertyName: reverseIdentity.propertyName,
          propertyData: reversePayload,
        },
      };
    }
    return { forward: forwardPayload };
  } catch (error) {
    throw new FrodoError(
      `Error updating relationship "${propertyName}" on managed object type "${type}"`,
      error
    );
  }
}

/**
 * Remove a relationship schema property. See
 * {@link ManagedObjectSchemaOps.removeManagedObjectSchemaRelationshipProperty}
 * for the full doc comment.
 */
export async function removeManagedObjectSchemaRelationshipProperty({
  type,
  propertyName,
  withReverse = false,
  state,
}: {
  type: string;
  propertyName: string;
  withReverse?: boolean;
  state: State;
}): Promise<{
  current: Record<string, unknown>;
  reverse?: {
    type: string;
    propertyName: string;
    current: Record<string, unknown>;
  };
}> {
  try {
    const current = await readManagedObjectSchemaRelationshipPropertyOrNull({
      type,
      propertyName,
      state,
    });
    if (!current) {
      throw new FrodoError(
        `Relationship "${propertyName}" not found on managed object type "${type}"`
      );
    }
    let reverseIdentity: { type: string; propertyName: string } | null = null;
    let reverseCurrent: Record<string, unknown> | null = null;
    if (withReverse) {
      reverseIdentity =
        inferManagedObjectSchemaRelationshipReverseIdentity(current);
      if (!reverseIdentity) {
        throw new FrodoError(
          `Relationship "${propertyName}" on managed object type "${type}" has no reverse relationship configured; withReverse cannot be used.`
        );
      }
      reverseCurrent = await readManagedObjectSchemaRelationshipPropertyOrNull({
        type: reverseIdentity.type,
        propertyName: reverseIdentity.propertyName,
        state,
      });
      if (!reverseCurrent) {
        throw new FrodoError(
          `Reverse relationship "${reverseIdentity.propertyName}" not found on managed object type "${reverseIdentity.type}".`
        );
      }
    }
    if (withReverse && reverseIdentity) {
      try {
        await removeManagedObjectSchemaProperty({
          type: reverseIdentity.type,
          propertyName: reverseIdentity.propertyName,
          state,
        });
      } catch (error) {
        throw new FrodoError(
          `Error deleting reverse relationship "${reverseIdentity.propertyName}" from "${reverseIdentity.type}". Forward relationship "${type}.${propertyName}" was left untouched.`,
          error
        );
      }
    }
    try {
      await removeManagedObjectSchemaProperty({ type, propertyName, state });
    } catch (error) {
      // Deleting a relationship property auto-created via the bidirectional
      // create mechanism (see buildReversePropertyDescriptor) cascades:
      // removing the reverse side already removed this forward side too --
      // live-confirmed. A 404 here right after a withReverse deletion means
      // the end state we wanted (both sides gone) was already reached, not
      // a failure.
      if (!(withReverse && isNotFoundError(error))) {
        throw error;
      }
    }
    return {
      current,
      ...(reverseIdentity && reverseCurrent
        ? {
            reverse: {
              type: reverseIdentity.type,
              propertyName: reverseIdentity.propertyName,
              current: reverseCurrent,
            },
          }
        : {}),
    };
  } catch (error) {
    throw new FrodoError(
      `Error removing relationship "${propertyName}" from managed object type "${type}"`,
      error
    );
  }
}

// ── The managed objects as a file set ───────────────────────────────────────────────────────────────────────────────
//
// The managed objects are the list `objects` of the configuration `managed`: one entry for each type of object, known by its
// `name`. The file set has one folder for each type, `managed-objects/<name>/`, which holds `<name>.json`, a file for each script
// that a person edits (`<name>.<member>.js` for a member of the top level, `<name>.actions.<action>.js` for an action,
// `<name>.<property>.<hook>.js` for a hook of a property) and, when the pull is asked for the custom relationships, a file for
// the schema of each of them (`schema/<name>.schema.<property>.json`). The engine for such types is
// `internal/ObjectFolderEngine.ts`; what is here is what is of the managed objects alone: where the scripts are, how a custom
// relationship is told, and how the files of a schema are written after the configuration.

/** The folder of the managed objects in a file set: a folder for each type is below it. */
const MANAGED_OBJECTS_FOLDER = 'managed-objects';

/** The folder of a type that holds the schema of its custom relationships. */
const RELATIONSHIP_SCHEMA_FOLDER = 'schema';

/** The type of the value that is a script. */
const SCRIPT_TYPE = 'text/javascript';

/** The hooks of a property whose script a pull takes out into a file. */
const PROPERTY_HOOKS = ['onStore', 'onRetrieve', 'onValidate'] as const;

/** A hook of a property that holds a script. */
type PropertyHook = (typeof PROPERTY_HOOKS)[number];

/** What the attribute of a property that is a custom relationship starts with, in the mapping of the repository. */
const CUSTOM_RELATIONSHIP_ATTRIBUTE_PREFIX = 'fr-idm-reference-';

/**
 * The managed objects in the registry of the configuration types. The type is a global type of the deployments that have an IDM,
 * and is static. The order numbers are the place of the type in the full pull (after the locales, before the organization
 * privileges) and in the list of static types that the full static pull and push share, in tens. The type is bounded: a tenant
 * has a few dozen types of managed object.
 *
 * It is declared before the spec below, which holds it as its `type`, so that the flag that makes the engine refuse an unbounded
 * type has one source; the pull and the push are functions of the module, which are known before any line runs.
 */
export const managedObjectsConfigType: ConfigTypeDescriptor = {
  key: 'managed-objects',
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 160,
  importOrder: 150,
  volume: 'bounded',
  pull: pullManagedObjectsConfig,
  push: pushManagedObjectsConfig,
  secrets: 'replace',
};

/**
 * The member of an object, when the object has it itself and not through its prototype (`constructor`, `toString`): the names
 * of properties and of types come from a tenant or from a file, and any of them can be the name of a member that every object has.
 * @param {unknown} value the object, or anything else
 * @param {string} key the name of the member
 * @returns {unknown} the member, or undefined when the value is no object or has no such member of its own
 */
function ownMember(value: unknown, key: string): unknown {
  return isPlainObject(value) && hasOwn(value, key) ? value[key] : undefined;
}

/**
 * The properties of a type, as the definition of the type holds them: `schema.properties`.
 * @param {Record<string, unknown>} entry the definition of the type
 * @returns {Record<string, unknown> | undefined} the properties, or undefined when the definition holds no object of them
 */
function propertiesOf(
  entry: Record<string, unknown>
): Record<string, unknown> | undefined {
  const properties = ownMember(ownMember(entry, 'schema'), 'properties');
  return isPlainObject(properties) ? properties : undefined;
}

/**
 * Whether a value is a script that a pull takes out into a file: a `text/javascript` with a source. A script with no source (an
 * empty one, or a reference to a file) stays where it is.
 * @param {unknown} value the value of a member
 * @returns {boolean} true for a script with a source
 */
function isScriptWithSource(value: unknown): value is Record<string, unknown> {
  return isPlainObject(value) && value.type === SCRIPT_TYPE && !!value.source;
}

/**
 * Whether a value is a reference to a file of the folder of the type, as a pull writes it in the place of a script source: a
 * `text/javascript` that has no source and a `file` that is a plain file name. A `file` with a path (`roles/onDelete-roles.js`)
 * is how IDM names a file of its own, on the server, and is not read (a push refuses one that leaves the folder of the type).
 * @param {unknown} value the value of a member
 * @returns {boolean} true for a reference to a file of the folder
 */
function isFileOfFolder(value: unknown): value is Record<string, unknown> {
  return (
    isPlainObject(value) &&
    value.type === SCRIPT_TYPE &&
    value.source === undefined &&
    typeof value.file === 'string' &&
    value.file !== '' &&
    !/[\\/]/.test(value.file)
  );
}

/**
 * The text of the source of a script: a text as it is, a list of texts joined with a newline each.
 * @param {unknown} source the source of the script
 * @returns {string} the text
 * @throws {ObjectFolderRefusal} if the source is neither a text nor a list of texts
 */
function scriptText(source: unknown): string {
  if (typeof source === 'string') return source;
  if (
    Array.isArray(source) &&
    source.every((line) => typeof line === 'string')
  ) {
    return source.join('\n');
  }
  throw new ObjectFolderRefusal(
    'a script of the managed object has a source that is not a text or a list of texts'
  );
}

/** Where the scripts that a pull takes out are, in the definition of one type. */
type ScriptSites = {
  /** the members of the top level that are a script, in order */
  top: string[];
  /** the members of `actions` that are a script, in order */
  actions: string[];
  /** the properties that have a script in one of their hooks, hook by hook, the properties in the order of the definition */
  hooks: { property: string; hook: PropertyHook }[];
};

/**
 * Find the scripts of a type that a pull takes out: the members of the top level, of `actions`, and of the hooks of the properties
 * that are a `text/javascript` with a source.
 * @param {Record<string, unknown>} entry the definition of the type
 * @returns {ScriptSites} the places
 */
function scriptSitesOf(entry: Record<string, unknown>): ScriptSites {
  const withSource = (container: unknown): string[] =>
    isPlainObject(container)
      ? Object.keys(container)
          .filter((key) => isScriptWithSource(container[key]))
          .sort(compareOrdinal)
      : [];
  const properties = propertiesOf(entry);
  const hooks: ScriptSites['hooks'] = [];
  if (properties) {
    for (const hook of PROPERTY_HOOKS) {
      for (const property of Object.keys(properties)) {
        if (isScriptWithSource(ownMember(properties[property], hook))) {
          hooks.push({ property, hook });
        }
      }
    }
  }
  return {
    top: withSource(entry),
    actions: withSource(ownMember(entry, 'actions')),
    hooks,
  };
}

/**
 * The longest ending that a file of one type has after its name: `.json` for the JSON, the end of each script file and the end of
 * each schema file of a custom relationship that the pull is going to write. The name of the folder is made once with it, so that a
 * name that has to be cut is cut once and every file of the type has the same cut name.
 * @param {ScriptSites} sites where the scripts of the type are
 * @param {string[]} relationships the properties whose schema is written to a file
 * @returns {string} the longest ending, the first of the longest by bytes
 * @throws {Error} if a member or a property has a name that leaves no file name
 */
function longestEnding(sites: ScriptSites, relationships: string[]): string {
  return [
    '.json',
    ...sites.top.map((key) => `.${nameInFolder(key)}.js`),
    ...sites.actions.map((key) => `.actions.${nameInFolder(key)}.js`),
    ...sites.hooks.map(
      ({ property, hook }) => `.${nameInFolder(property)}.${hook}.js`
    ),
    ...relationships.map(
      (property) => `.schema.${nameInFolder(property)}.json`
    ),
  ].reduce((longest, ending) =>
    Buffer.byteLength(ending) > Buffer.byteLength(longest) ? ending : longest
  );
}

/**
 * Whether a type holds a reference to a file of its folder that is not at one of the places that a pull writes one (`sites`). A
 * pull never writes one anywhere else and a push does not read one there, so the push refuses the type instead of sending the
 * reference to the tenant, where it names no file. The walk keeps its own list of what is left to see, so that no depth can
 * overflow it.
 * @param {Record<string, unknown>} entry the definition of the type
 * @param {Set<unknown>} sites the references at the places that a pull writes one
 * @returns {boolean} true if there is one
 */
function holdsOtherFileReference(
  entry: Record<string, unknown>,
  sites: Set<unknown>
): boolean {
  const left: unknown[] = [...Object.values(entry)];
  while (left.length > 0) {
    const value = left.pop();
    if (Array.isArray(value)) {
      left.push(...value);
    } else if (isPlainObject(value)) {
      if (isFileOfFolder(value) && !sites.has(value)) return true;
      left.push(...Object.values(value));
    }
  }
  return false;
}

/**
 * The schema of the custom relationships of each type, by the name of the type and then by the name of the property (maps, for the
 * names come from a tenant).
 */
type RelationshipSchemas = ReadonlyMap<string, ReadonlyMap<string, unknown>>;

/**
 * The one rule for the name of a type, for the pull (the split and the reads of the schema), the merge of the folders and so a
 * replacement: the name is one name that a request can carry (see `assertOneName`). It is put into the path of the request that
 * reads or writes a property of the schema of the type, and a name that is more than one name could address another type, so a type
 * whose name is not one is left out of a pull and refused by a push, whatever the option.
 * @param {unknown} name the name of the type, as its JSON holds it
 * @returns {Error | undefined} why the name is not one name that a request can carry (a message that never holds the name), or undefined when it is
 */
function typeNameRefusal(name: unknown): Error | undefined {
  try {
    assertOneName(name, 'name of the managed object type');
    return undefined;
  } catch (error) {
    return error as Error;
  }
}

/**
 * How a selection names the types of managed objects: a type is known by its `name`, a push leaves a folder that holds no JSON,
 * or one that cannot be read when a selected type was found, alone, and no two folders of one selected name are written.
 */
const MANAGED_OBJECTS_SELECTION: SelectionRules = {
  noun: 'managed object type',
  nameOf: ownNameOf,
  idProperty: 'name',
  leavesUnreadable: true,
  leavesMissing: true,
  refusesEveryDuplicate: true,
};

/**
 * What the engine for a folder for each object is told about the managed objects. The id of a type is its `name`. A type has its
 * scripts taken out of it, and the schema of the custom relationships that are handed in written to files of their own.
 * @param {RelationshipSchemas} relationshipSchemas Optional. The schema of the custom relationships of each type, which the pull read. Default: none
 * @returns {ObjectFolderSpec} the spec
 */
function managedObjectsSpec(
  relationshipSchemas?: RelationshipSchemas
): ObjectFolderSpec {
  return {
    folder: MANAGED_OBJECTS_FOLDER,
    // a name is any name that a folder can have; the name of a type is one name that a request can carry too (`typeNameRefusal`), which
    // the pull checks in `planOf` and the merge of the folders checks when it has read a folder
    idPrefix: null,
    idProperty: 'name',
    type: managedObjectsConfigType,
    keepRev: false,
    missingFileFails: true,
    fillText: fillNamesHeld,
    selection: MANAGED_OBJECTS_SELECTION,
    planOf: (entry, name) => {
      if (typeNameRefusal(name)) {
        throw new ObjectFolderRefusal(
          'its name is not one name that a request can carry'
        );
      }
      const sites = scriptSitesOf(entry);
      const schemas = relationshipSchemas?.get(name);
      const relationships = [...(schemas?.keys() ?? [])].sort(compareOrdinal);
      let suffix: string;
      try {
        suffix = longestEnding(sites, relationships);
      } catch {
        throw new ObjectFolderRefusal(
          'a member or a property that holds a script, or a custom relationship, has a name that a file cannot have'
        );
      }
      return {
        name,
        suffix,
        extract: (stem, folderName) => {
          const companions: ObjectCompanion[] = [];
          const takeOut = (
            script: unknown,
            file: string
          ): Record<string, unknown> => {
            const { source, ...rest } = script as Record<string, unknown>;
            companions.push({ name: file, text: scriptText(source) });
            return { ...rest, file };
          };
          // the names of members and properties are the tenant's: a map without a prototype takes any of them as a key
          const top: Record<string, unknown> = Object.create(null);
          for (const key of sites.top) {
            top[key] = takeOut(entry[key], `${stem}.${nameInFolder(key)}.js`);
          }
          const object: Record<string, unknown> = { ...entry, ...top };
          if (sites.actions.length > 0) {
            const actions = entry.actions as Record<string, unknown>;
            const replaced: Record<string, unknown> = Object.create(null);
            for (const key of sites.actions) {
              replaced[key] = takeOut(
                actions[key],
                `${stem}.actions.${nameInFolder(key)}.js`
              );
            }
            object.actions = { ...actions, ...replaced };
          }
          if (sites.hooks.length > 0) {
            const properties = propertiesOf(entry) as Record<string, unknown>;
            const replaced: Record<string, unknown> = Object.create(null);
            for (const { property, hook } of sites.hooks) {
              const holder = (replaced[property] ??
                properties[property]) as Record<string, unknown>;
              replaced[property] = {
                ...holder,
                [hook]: takeOut(
                  holder[hook],
                  `${stem}.${nameInFolder(property)}.${hook}.js`
                ),
              };
            }
            object.schema = {
              ...(entry.schema as Record<string, unknown>),
              properties: { ...properties, ...replaced },
            };
          }
          for (const property of relationships) {
            const body = schemas?.get(property);
            if (!isPlainObject(body)) {
              throw new ObjectFolderRefusal(
                'the schema of a custom relationship is not a JSON object'
              );
            }
            companions.push({
              name: `${RELATIONSHIP_SCHEMA_FOLDER}/${folderName}.schema.${nameInFolder(property)}.json`,
              text: fileOfObject({
                path: '',
                object: body,
                keepRev: false,
                keepModifiedProperties: false,
                type: managedObjectsConfigType,
              }).content,
            });
          }
          return { object, companions };
        },
      };
    },
    referencesOf: (object, folderName): ObjectReference[] => {
      const folder = `${MANAGED_OBJECTS_FOLDER}/${folderName}`;
      if (holdsScriptOutsideFolder(object, folder)) {
        throw new ObjectFolderRefusal(
          'a script of the managed object refers to a file outside the folder of the managed object'
        );
      }
      const references: ObjectReference[] = [];
      const sites = new Set<unknown>();
      const add = (
        script: Record<string, unknown>,
        at: string[],
        label: string
      ) => {
        sites.add(script);
        references.push({
          file: script.file as string,
          at,
          label,
          put: (text: string) => {
            script.source = text;
            delete script.file;
          },
        });
      };
      for (const member of Object.keys(object)) {
        const script = object[member];
        if (isFileOfFolder(script)) {
          add(script, [member], `the script in "${shownInMessage(member)}"`);
        }
      }
      const actions = ownMember(object, 'actions');
      if (isPlainObject(actions)) {
        for (const action of Object.keys(actions)) {
          const script = actions[action];
          if (isFileOfFolder(script)) {
            add(
              script,
              ['actions', action],
              `the script of the action "${shownInMessage(action)}"`
            );
          }
        }
      }
      const properties = propertiesOf(object);
      if (properties) {
        for (const hook of PROPERTY_HOOKS) {
          for (const property of Object.keys(properties)) {
            const script = ownMember(properties[property], hook);
            if (isFileOfFolder(script)) {
              add(
                script,
                ['schema', 'properties', property, hook],
                `the ${hook} script of the property "${shownInMessage(property)}"`
              );
            }
          }
        }
      }
      if (holdsOtherFileReference(object, sites)) {
        throw new ObjectFolderRefusal(
          'a script of the managed object refers to a file of the folder at a place where a pull never writes one and a push does not read one'
        );
      }
      return references;
    },
  };
}

/**
 * Split the managed objects that a tenant answered into a file set: a folder for each type with its JSON, its scripts, and the
 * schema of the custom relationships that are handed in. Pure: it reads no tenant and no file. See `pullManagedObjectsConfig` for
 * what the folders hold and what a finding is.
 *
 * @param {unknown[]} objects the types, as the configuration `managed` lists them in `objects`; they are not changed
 * @param {RelationshipSchemas} relationshipSchemas Optional. The schema of the custom relationships of each type, by the name of the type and then by the name of the property: one file for each. Default: none
 * @returns {PullResult} the file set and the findings
 * @throws {FrodoError} if the answer is not a list
 */
export function splitManagedObjectsConfig(
  objects: unknown[],
  relationshipSchemas?: RelationshipSchemas
): PullResult {
  return splitManagedObjects(objects, relationshipSchemas);
}

/**
 * {@link splitManagedObjectsConfig}, which keeps what is about the selected types only when a selection is given (see
 * `splitObjectFolders`).
 * @param {unknown[]} objects the types
 * @param {RelationshipSchemas} relationshipSchemas Optional. The schema of the custom relationships of each type
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it
 * @returns {PullResult} the file set and the findings
 */
function splitManagedObjects(
  objects: unknown[],
  relationshipSchemas?: RelationshipSchemas,
  select?: ObjectSelector
): PullResult {
  return splitObjectFolders({
    spec: managedObjectsSpec(relationshipSchemas),
    entries: objects,
    select,
  });
}

/**
 * One file of the schema of a custom relationship, read for a push.
 * @property {string} fileName the name of the file, below the folder `schema` of the type, as it is shown (a control character is written as an escape)
 * @property {string} property the property that the file is for
 * @property {unknown} body Optional. What the file holds, with its placeholders filled: a JSON object. Not there when the file cannot be used
 * @property {Error} error Optional. Why the file cannot be used; holds no request and never the text of the file
 */
type RelationshipSchemaRead = {
  fileName: string;
  property: string;
  body?: Record<string, unknown>;
  error?: Error;
};

/** A folder of a type, read for a push: the type as the engine reads it, and the files of its custom relationships. */
type ManagedObjectFolderRead = ObjectFolderRead & {
  schemas: RelationshipSchemaRead[];
};

/**
 * A name as a message and an outcome show it: with a control character or a lone surrogate written as an escape.
 * @param {string} text the name
 * @returns {string} the name to show
 */
const shownName = (text: string): string =>
  /[\p{Cc}\p{Cs}]/u.test(text) ? shownInMessage(text) : text;

/**
 * The name that a pull gives a property in the name of its schema file, or nothing for a property that has none.
 * @param {string} property the property
 * @returns {string | undefined} the name, which is the property with its path characters written as `%XX`, and shortened when it does not fit
 */
function schemaNameOf(property: string): string | undefined {
  try {
    return nameInFolder(property);
  } catch {
    return undefined;
  }
}

/**
 * Read the files of the schema of the custom relationships of one type: the files `<folder name>.schema.<property>.json` of its
 * folder `schema`, in the order of their names. Any other file or folder there is not one. The property of a file is the property
 * of the type whose name in a file name is the one of the file (a pull writes a name that does not fit as a shortened name, and
 * the JSON of the type holds the property); a file that names no property of the type has the property that its name spells,
 * decoded. A file that cannot be used is a result of its own with its error, and the others are read.
 * @param {string} folderName the name of the folder of the type
 * @param {Record<string, unknown>} object the JSON of the type
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<RelationshipSchemaRead[]>} the files, in the order of their names
 * @throws {FrodoError} if the folder `schema` cannot be listed ("Error listing the folder", with the error of the reader as a copy that holds no request)
 */
async function readRelationshipSchemas({
  folderName,
  object,
  reader,
  state,
}: {
  folderName: string;
  object: Record<string, unknown>;
  reader: FileSetReader;
  state: State;
}): Promise<RelationshipSchemaRead[]> {
  const schemaFolder = `${MANAGED_OBJECTS_FOLDER}/${folderName}/${RELATIONSHIP_SCHEMA_FOLDER}`;
  let entries: Awaited<ReturnType<FileSetReader['listDirectory']>>;
  try {
    entries = await listFolderAsSpelled(reader, schemaFolder);
  } catch (error) {
    // a reader on a remote store fails with the error of its request, which holds its headers (a bearer token) and its body
    throw new FrodoError(
      `Error listing the folder ${schemaFolder}`,
      withoutRequest(error)
    );
  }
  const prefix = `${folderName}.schema.`;
  const suffix = '.json';
  const fileNames = (entries ?? [])
    .filter(
      (entry) =>
        !entry.isDirectory &&
        entry.name.startsWith(prefix) &&
        entry.name.endsWith(suffix) &&
        entry.name.length >= prefix.length + suffix.length
    )
    .map((entry) => entry.name)
    .sort(compareOrdinal);
  // the property that each file name stands for, the first of the properties that has it
  const propertyOfName = new Map<string, string>();
  for (const property of Object.keys(propertiesOf(object) ?? {})) {
    const encoded = schemaNameOf(property);
    if (encoded !== undefined && !propertyOfName.has(encoded)) {
      propertyOfName.set(encoded, property);
    }
  }
  const files: RelationshipSchemaRead[] = [];
  for (const fileName of fileNames) {
    const encoded = fileName.slice(
      prefix.length,
      fileName.length - suffix.length
    );
    let property = propertyOfName.get(encoded);
    if (property === undefined) {
      try {
        property = decodeURIComponent(encoded);
      } catch {
        // not a percent encoding (`100%`): the name as the file has it
        property = encoded;
      }
    }
    const file: RelationshipSchemaRead = {
      fileName: shownName(fileName),
      property,
    };
    try {
      const path = `${schemaFolder}/${fileName}`;
      // a name that is not one name of a file would lead the reader out of the folder: the reader is never asked for it
      assertFileSetPath(path);
      // the name reaches the path of a request: the api of the schema guards the type only, not the property (the merge has
      // checked the name of the type before it reads a file)
      assertOneName(property, 'name of the property');
      const body = await readFileSetJson({ reader, path, state });
      if (body === undefined) {
        throw new FrodoError(`The file ${path} does not exist.`);
      }
      if (!isPlainObject(body)) {
        throw new FrodoError(`The file ${path} does not hold a JSON object.`);
      }
      file.body = body;
    } catch (error) {
      // the error of a reader on a remote store holds its request, with its headers (a bearer token) and its body
      file.error = withoutRequest(error);
    }
    files.push(file);
  }
  return files;
}

/**
 * Read the folders of the managed objects of a file set for a push: the JSON of each type with its scripts in the place of the
 * references, and the files of the schema of its custom relationships. Pure but for what the reader reads. See
 * `pushManagedObjectsConfig` for what is refused.
 *
 * The folders are read as the engine reads any folder of an object (see `mergeObjectFolders`): a folder that cannot be used is a
 * result of its own with the path of its JSON for an id and its error, and the others are read. A folder whose type has a name
 * that is not one name that a request can carry (the `name` of its JSON holds a slash, `?`, a control character, and so on) cannot
 * be used, and its schema files are not read; nor can a folder whose folder `schema` cannot be listed, so that no half of a type
 * is written. A file of the schema that cannot be used is a result of its own (the type is still usable): the file cannot be
 * read, is not a JSON object, or its property is not one name that a request can carry.
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it: only the folders of the selected types are used (see `mergeObjectFolders`), and only their schema files are read. Default: none, every folder
 * @param {State} options.state the state, which holds the values of the placeholders
 * @returns {Promise<ManagedObjectFolderRead[]>} one result for each folder, in the order of the folder names
 * @throws {FrodoError} if the reader cannot list the folder of the managed objects
 */
export async function mergeManagedObjectsConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<ManagedObjectFolderRead[]> {
  const { reader, state } = options;
  // a selection counts only when the options hold it themselves: a changed `Object.prototype` is none
  const select = selectionOf(options) as ObjectSelector | undefined;
  const reads = await mergeObjectFolders({
    spec: managedObjectsSpec(),
    reader,
    select,
    state,
  });
  // the failure of a selected type is about that type: it is found, and it is not left alone
  const ofSelected = select === undefined ? {} : { selected: true };
  const result: ManagedObjectFolderRead[] = [];
  for (const read of reads) {
    if (read.error || read.object === undefined) {
      result.push({ ...read, schemas: [] });
      continue;
    }
    // the name of the type is put into the path of the request that writes a property of its schema, and a type whose name is more
    // than one name could address another type: it is one name that a request can carry, whatever the file set says
    const nameRefusal = typeNameRefusal(read.id);
    if (nameRefusal) {
      result.push({
        id: read.path,
        path: read.path,
        error: nameRefusal,
        ...ofSelected,
        schemas: [],
      });
      continue;
    }
    // `managed-objects/<folder name>/<folder name>.json`
    const folderName = read.path.slice(
      MANAGED_OBJECTS_FOLDER.length + 1,
      read.path.lastIndexOf('/')
    );
    try {
      result.push({
        ...read,
        schemas: await readRelationshipSchemas({
          folderName,
          object: read.object,
          reader,
          state,
        }),
      });
    } catch (error) {
      result.push({
        id: read.path,
        path: read.path,
        error: withoutRequest(error),
        ...ofSelected,
        schemas: [],
      });
    }
  }
  return result;
}

/**
 * The properties of a type that are custom relationships: the property is mapped, in the mapping of the repository, as a
 * reference to a custom attribute.
 * @param {Record<string, unknown>} entry the definition of the type
 * @param {unknown} repoMapping the configuration `repo.ds`
 * @returns {string[]} the properties, in the order of the definition
 */
function customRelationshipsOf(
  entry: Record<string, unknown>,
  repoMapping: unknown
): string[] {
  const properties = propertiesOf(entry);
  const typeMapping = ownMember(
    ownMember(ownMember(repoMapping, 'resourceMapping'), 'genericMapping'),
    `managed/${String(entry.name)}`
  );
  const propertyMappings = ownMember(typeMapping, 'properties');
  if (!properties || !isPlainObject(propertyMappings)) return [];
  return Object.keys(properties).filter((property) => {
    const mapping = ownMember(propertyMappings, property);
    const attribute = ownMember(mapping, 'ldapAttribute');
    return (
      ownMember(mapping, 'type') === 'reference' &&
      typeof attribute === 'string' &&
      attribute.startsWith(CUSTOM_RELATIONSHIP_ATTRIBUTE_PREFIX)
    );
  });
}

/**
 * Pull the managed objects (see the facade method). The configuration `repo.ds` is read first when the custom relationships are
 * wanted, then `managed`, then the schema of each custom relationship; a type whose schema cannot be read is a finding and is not
 * written.
 * @param {boolean} options.customRelationships Optional. Also write the schema of the custom relationships of each type. Default: false
 * @param {ObjectSelector} options.select Optional. The types to put into the file set (see the facade method); all of them when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set and the findings
 * @throws {FrodoError} if the configuration `managed` cannot be read or holds no list of objects, or the custom relationships are wanted and `repo.ds` cannot be read
 */
export async function pullManagedObjectsConfig(options: {
  customRelationships?: boolean;
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { customRelationships = false, state } = options;
  // the selection is checked first: one that is refused is the whole answer
  const { selector, refused: refusedSelection } = selectionOfPull(options);
  if (refusedSelection !== undefined) return refusedSelection;
  // the mapping of the repository is read before the managed objects, as the objects are then read for what the mapping names
  let repoMapping: unknown;
  if (customRelationships) {
    try {
      repoMapping = await readConfigEntity({ entityId: 'repo.ds', state });
    } catch (error) {
      // the error of the request holds its headers, which hold the bearer token
      throw withoutRequest(
        new FrodoError(
          'Error reading the mapping of the repository (repo.ds) of the managed objects',
          error
        )
      );
    }
  }
  let managed: unknown;
  try {
    managed = await readConfigEntity({ entityId: 'managed', state });
  } catch (error) {
    // the error of the request holds its headers, which hold the bearer token
    throw withoutRequest(
      new FrodoError('Error reading the managed objects', error)
    );
  }
  const objects = ownMember(managed, 'objects');
  if (!Array.isArray(objects)) {
    throw new FrodoError(
      'Error reading the managed objects: the managed configuration holds no list of objects'
    );
  }
  // what a selection keeps of a split: the list that the tenant answered says whether it holds a selected type at all
  const narrowed = (result: PullResult): PullResult =>
    selector === undefined
      ? result
      : narrowedToSelection(
          result,
          selector,
          MANAGED_OBJECTS_SELECTION,
          objects
        );
  if (!customRelationships) {
    return narrowed(splitManagedObjects(objects, undefined, selector));
  }

  const schemas = new Map<string, Map<string, unknown>>();
  // the types whose custom relationships could not be read, and why
  const failed = new Map<string, unknown>();
  for (const entry of objects) {
    const name = isPlainObject(entry) ? entry.name : undefined;
    // of two entries with one name the first is the one that is written
    // a type whose name is not one name that a request can carry is left out by the split, with a finding of its own: no schema is read
    // for it, and no request carries its name
    if (
      !isPlainObject(entry) ||
      typeof name !== 'string' ||
      typeNameRefusal(name) ||
      schemas.has(name)
    ) {
      continue;
    }
    const bodies = new Map<string, unknown>();
    schemas.set(name, bodies);
    for (const property of customRelationshipsOf(entry, repoMapping)) {
      try {
        // the api of the schema guards the type of a request and not the property, which a tenant names
        assertOneName(property, 'name of the property');
        bodies.set(
          property,
          await readManagedObjectSchemaProperty({
            type: name,
            propertyName: property,
            state,
          })
        );
      } catch (error) {
        failed.set(name, error);
        break;
      }
    }
  }
  const written = objects.filter(
    (entry) =>
      !(
        isPlainObject(entry) &&
        typeof entry.name === 'string' &&
        failed.has(entry.name)
      )
  );
  const { fileSet, findings } = splitManagedObjects(written, schemas, selector);
  if (failed.size === 0) return narrowed({ fileSet, findings });
  const unreadable = findings.filter(({ kind }) => kind === 'unreadable');
  const refused: PullFinding[] = [...failed]
    .filter(
      ([name]) =>
        selector === undefined || isSelected(selector, { id: name, name })
    )
    .map(([name, error]) => ({
      kind: 'refused',
      id: name,
      message: `the schema of a custom relationship could not be read${statusWords(error)}`,
      ...(selector === undefined ? {} : { name }),
    }));
  const others = [
    ...findings.filter(({ kind }) => kind !== 'unreadable'),
    ...refused,
  ].sort((a, b) => compareOrdinal(a.id ?? '', b.id ?? ''));
  return narrowed({
    // a caller that cleans an owned folder would delete the folder of a type that was left out
    fileSet: { ...fileSet, ownedFolders: [] },
    findings: [...unreadable, ...others],
  });
}

/**
 * What keeps a folder out of a replacement of the configuration `managed`: it cannot be read or used.
 * @param {ManagedObjectFolderRead} read what the merge read of the folder
 * @returns {Error | undefined} why the folder cannot be written into the replacement, or undefined when it can
 */
function whyNotInReplacement(read: ManagedObjectFolderRead): Error | undefined {
  return read.error;
}

/**
 * Push the managed objects (see the facade method). Without `replaceAll` each type is written with `importSubConfigEntity`, one
 * `GET` and one `PUT` of the configuration `managed` for each; with it the configuration is replaced with the types of the file
 * set, in one request that this function checks itself: it reads all the folders first, refuses the replacement when one of them
 * cannot be used, asks for the ESVs that each type names (`assertEsvPlaceholdersInDataBeforeWrite`), and only when every folder
 * can be used and none is refused sends one `PUT config/managed` of `{ _id: 'managed', objects }`, in the order of the folder
 * names. Then each file of the schema of a custom relationship is written with one `PUT` (`updateManagedObjectSchemaProperty`),
 * when the type that it belongs to was written. Each folder and each file has an outcome.
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {boolean} options.replaceAll Optional. Replace the configuration `managed`, which DELETES the types that the file set lacks. Default: false
 * @param {ObjectSelector} options.select Optional. The types to push (see the facade method); every folder when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each folder, in the order of the folder names, then one for each schema file, then the outcome of a selected type that no folder holds
 * @throws {FrodoError} if the reader cannot list the folder, `replaceAll` is set and the file set holds no type, `select` is given with `replaceAll`, or the selection is refused
 */
export async function pushManagedObjectsConfig(options: {
  reader: FileSetReader;
  replaceAll?: boolean;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const { reader, replaceAll = false, state } = options;
  const select = selectionOfPush(options);
  // a replacement deletes what the file set lacks, and a selection would make the file set lack everything else
  if (select !== undefined && replaceAll) {
    throw new FrodoError(
      'Nothing was sent: a selection cannot replace the managed configuration, which would delete every managed object type that the selection does not name.'
    );
  }
  let reads = await mergeManagedObjectsConfig({ reader, select, state });
  let missing: PushOutcome | undefined;
  if (select !== undefined) {
    ({ reads, missing } = settleListSelection(
      reads,
      select,
      MANAGED_OBJECTS_SELECTION,
      MANAGED_OBJECTS_FOLDER,
      'folder'
    ));
  }
  // an empty list would delete every type of the tenant
  if (replaceAll && reads.length === 0) {
    throw new FrodoError(
      'Nothing was sent: the file set holds no managed object, and replacing the managed configuration with an empty list would delete every managed object type.'
    );
  }
  // an id that a placeholder filled is named by the text of the file in the outcome and in its message, never by the value that
  // the state holds
  const shownNames = reads.map((read) => read.shown ?? read.id);
  // whether the type of each folder was written: a file of its schema is written only then
  const written = reads.map(() => false);
  let outcomes: PushOutcome[];
  // the files of the schema that a replacement refused before it sent anything, with why
  const schemaRefusals = new Map<RelationshipSchemaRead, Error>();
  if (!replaceAll) {
    const folders = reads.map((read, place) => ({
      ...read,
      id: shownNames[place],
      filledId: read.id,
      place,
    }));
    outcomes = withLeftAlone(
      folders,
      await runPerObject({
        objects: readsToUse(folders),
        work: async ({ object }) => {
          if (object.error) throw object.error;
          try {
            await assertEsvPlaceholdersInDataBeforeWrite({
              data: object.object,
              fromFiles: true,
              state,
            });
            await importSubConfigEntity({
              entityId: 'managed',
              updatedSubConfigEntity:
                object.object as IdObjectSkeletonInterface,
              options: { validate: false },
              fromFiles: true,
              state,
            });
          } catch (error) {
            // the request that failed holds its headers, which hold the bearer token, and its body, which holds the type
            throw withoutRequest(error);
          }
          managedObjectSchemaCache.delete(state, object.filledId);
          written[object.place] = true;
        },
      })
    );
  } else {
    // what keeps each folder out of the replacement
    const refusals = reads.map(whyNotInReplacement);
    // the files of the schema are decided on before the replacement is sent (a file cannot be used, or names an ESV that the
    // tenant does not hold), so that nothing is deleted for a file that cannot be written afterwards
    // the replacement is one request for the whole file set: it is decided once, when the outcome of the first folder is made, and
    // the outcome of every folder tells what was decided
    let decision: Promise<void> | undefined;
    let failure: Error | undefined;
    outcomes = await runPerObject({
      objects: reads.map((_, place) => ({ id: shownNames[place], place })),
      work: async ({ object }) => {
        decision ??= (async () => {
          // a type that names an ESV that the tenant does not hold is refused like a folder that cannot be used, and nothing is sent
          if (refusals.every((refusal) => refusal === undefined)) {
            for (const [place, read] of reads.entries()) {
              try {
                await assertEsvPlaceholdersInDataBeforeWrite({
                  data: read.object,
                  fromFiles: true,
                  state,
                });
              } catch (error) {
                // the error of a failed read of the ESVs holds the request that failed, with its headers (the bearer token)
                refusals[place] = withoutRequest(error);
              }
            }
          }
          if (refusals.every((refusal) => refusal === undefined)) {
            for (const read of reads) {
              for (const file of read.schemas) {
                if (file.error) {
                  schemaRefusals.set(file, file.error);
                  continue;
                }
                try {
                  await assertEsvPlaceholdersInDataBeforeWrite({
                    data: file.body,
                    fromFiles: true,
                    state,
                  });
                } catch (error) {
                  // the error of a failed read of the ESVs holds the request that failed, with its headers (the bearer token)
                  schemaRefusals.set(file, withoutRequest(error));
                }
              }
            }
          }
          if (
            refusals.every((refusal) => refusal === undefined) &&
            schemaRefusals.size === 0
          ) {
            try {
              await importConfigEntities({
                entityId: 'managed',
                importData: {
                  idm: {
                    managed: {
                      _id: 'managed',
                      objects: reads.map((read) => read.object),
                    } as IdObjectSkeletonInterface,
                  },
                },
                options: { validate: false },
                placeholders: 'filled',
                state,
              });
              for (const read of reads) {
                managedObjectSchemaCache.delete(state, read.id);
              }
            } catch (error) {
              // the request that failed holds its headers, which hold the bearer token, and its body, which holds every type
              failure = withoutRequest(
                new FrodoError('Error replacing the managed objects', error)
              );
            }
          }
        })();
        await decision;
        const own = refusals[object.place];
        if (own) throw own;
        if (refusals.some((refusal) => refusal !== undefined)) {
          throw new FrodoError(
            'Nothing was sent: the managed configuration is replaced only when every folder of the file set can be used, and another one cannot.'
          );
        }
        if (schemaRefusals.size > 0) {
          throw new FrodoError(
            'Nothing was sent: the managed configuration is replaced only when every file of the schema of a custom relationship can be used too, and one cannot.'
          );
        }
        if (failure) throw failure;
        written[object.place] = true;
      },
    });
  }
  // the properties belong to types that exist now: the configuration is written first
  const files = reads.flatMap((read, place) =>
    read.schemas.map((file) => ({
      id: `${shownNames[place]}/${RELATIONSHIP_SCHEMA_FOLDER}/${file.fileName}`,
      place,
      type: read.id,
      file,
    }))
  );
  const schemaOutcomes = await runPerObject({
    objects: files,
    work: async ({ object }) => {
      if (object.file.error) throw object.file.error;
      // a replacement has decided on the file before it was sent
      const refused = schemaRefusals.get(object.file);
      if (refused) throw refused;
      if (!written[object.place]) {
        throw new FrodoError(
          'Not attempted: the managed object that the file belongs to was not written, and a property can only be written to a type that exists.'
        );
      }
      try {
        // a replacement has checked the ESVs of every file before the one request
        if (!replaceAll) {
          await assertEsvPlaceholdersInDataBeforeWrite({
            data: object.file.body,
            fromFiles: true,
            state,
          });
        }
        await updateManagedObjectSchemaProperty({
          type: object.type,
          propertyName: object.file.property,
          propertyData: object.file
            .body as unknown as ManagedObjectSchemaProperty,
          state,
        });
      } catch (error) {
        // the request that failed holds its headers, which hold the bearer token, and its body, which holds the schema
        throw withoutRequest(error);
      }
    },
  });
  return [
    ...outcomes,
    ...schemaOutcomes,
    ...(missing === undefined ? [] : [missing]),
  ];
}
