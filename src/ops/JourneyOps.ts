import fs from 'fs';
import axios, { AxiosError } from 'axios';
import { v4 as uuidv4 } from 'uuid';
import {
  createCircleOfTrust,
  updateCircleOfTrust,
  type CircleOfTrustSkeleton,
} from '../api/CirclesOfTrustApi';
import { VariableSkeleton } from '../api/cloud/VariablesApi';
import {
  type CustomNodeSkeleton,
  type InnerNodeRefSkeletonInterface,
  type NodeRefSkeletonInterface,
  type NodeSkeleton,
  type StaticNodeRefSkeletonInterface,
} from '../api/NodeApi';
import {
  getPolicies,
  type PolicyCondition,
  type PolicySkeleton,
} from '../api/PoliciesApi';
import { isRequestPathRefusal } from '../api/RequestPathRefusal';
import {
  createProvider,
  getProvider,
  getProviderMetadata,
  queryProviderStubs,
  updateProvider,
  type Saml2ProviderSkeleton,
} from '../api/Saml2Api';
import { type ScriptSkeleton } from '../api/ScriptApi';
import { getService } from '../api/ServiceApi';
import { type SocialIdpSkeleton } from '../api/SocialIdentityProvidersApi';
import {
  deleteTree,
  getTree,
  getTrees,
  getTreesCount,
  putTree,
  type TreeSkeleton,
} from '../api/TreeApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import {
  decode,
  encode,
  encodeBase64Url,
  isBase64Encoded,
} from '../utils/Base64Utils';
import {
  createProgressIndicator,
  debugMessage,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import {
  convertBase64TextToArray,
  convertTextArrayToBase64,
  convertTextArrayToBase64Url,
  findFilesByName,
  getMetadata,
  getResult,
  getTypedFilename,
  notJson,
} from '../utils/ExportImportUtils';
import {
  assertFileSetPath,
  encodedName,
  isOneSafeSegment,
  nameInFolder,
  sameOnAnyFileSystem,
  shownInMessage,
} from '../utils/FileSetPathUtils';
import {
  buildFileSet,
  compareOrdinal,
  type FileSetReader,
  type VirtualFile,
} from '../utils/FileSetUtils';
import {
  getCurrentRealmManagedUser,
  getCurrentRealmName,
} from '../utils/ForgeRockUtils';
import { sleep } from '../utils/FrodoUtils';
import {
  readValidAttributesToRepair,
  repairKeepsAMember,
} from '../utils/InvalidAttributeUtils';
import {
  JOURNEY_CONTAINER_NODE_TYPES,
  validateJourneyDependencies,
  validateJourneyExportKeys,
  validateJourneyReferences,
  type JourneyValidationCode,
  type JourneyValidationFinding,
} from '../utils/JourneyValidationUtils';
import { findInArray } from '../utils/JsonUtils';
import { escapeFilterValue } from '../utils/QueryFilterUtils';
import {
  assertAddressableListedId,
  isAddressableTarget,
  listedIdOf,
} from '../utils/RequestPathUtils';
import { isUnopened } from '../utils/secrets/FrodoSecret';
import { labelledValuesOfNode } from '../utils/secrets/LabelSupplied';
import { createVariableNames } from '../utils/secrets/PullRule';
import { type ReferenceNamer } from '../utils/secrets/ReplaceSecrets';
import { readAgentGroups, readAIAgents } from './AgentOps';
import { readAuthenticationSettings } from './AuthenticationSettingsOps';
import { readCirclesOfTrust } from './CirclesOfTrustOps';
import { resolveVariable, updateVariable } from './cloud/VariablesOps';
import {
  readEmailTemplate,
  updateEmailTemplate,
  type EmailTemplateSkeleton,
} from './EmailTemplateOps';
import { FrodoError, getFailedResponse, isNotFoundError } from './FrodoError';
import {
  createSocialIdentityProvider,
  readSocialIdentityProviders,
} from './IdpOps';
import { isAgentTypeOffered } from './internal/AgentTypeHelpers';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  resetEsvNamesWrittenInFiles,
} from './internal/EsvPlaceholderPrecondition';
import {
  assignFileNames,
  fileOfObject,
  httpStatusBelow,
  inRealm,
  isCloudRootRealm,
  isSelected,
  listedRealm,
  listFolderAsSpelled,
  noFolderSentence,
  noFolderWords,
  notFoundInRealm,
  ownMemberOf,
  ownPlainMember,
  readFileSetJson,
  realmFolderIfName,
  realmsOfTree,
  realmsToVisit,
  refusalOfListId,
  runPerObject,
  selectionOf,
  selectionOfPull,
  selectorOrThrow,
  settleSelectionOfRealm,
  skippedOf,
  statusWords,
  withoutRequest,
} from './internal/FileSetEngine';
import { asShown, isJsonObject } from './internal/ObjectFolderEngine';
import { skipWhenNotAvailable } from './internal/OperationNotAvailable';
import {
  defineReferenceSource as defineSource,
  findReferencesInSources,
  joinReferences,
  type ReferenceReads,
  type ReferenceSource,
} from './internal/ReferenceLookup';
import { assertMetadataNamesEntity } from './internal/SamlMetadata';
import {
  mappedSecretLabelsForPull,
  takeOutSuppliedValues,
} from './internal/SecretLabelSupply';
import { SecretRefusal } from './internal/SecretRuleStep';
import {
  CustomNodeExportInterface,
  deleteNode,
  importCustomNodes,
  readCustomNode,
  readNode,
  readNodes,
  updateNode,
} from './NodeOps';
import { readCIMDProfiles } from './OAuth2CIMDProfileOps';
import { readOAuth2Clients } from './OAuth2ClientOps';
import { readOAuth2Provider } from './OAuth2ProviderOps';
import {
  ResultCallback,
  type ConfigType,
  type ConfigTypeDescriptor,
  type ExportMetaData,
  type ObjectSelector,
  type PullFinding,
  type PullResult,
  type PushOutcome,
  type ReferenceDependency,
} from './OpsTypes';
import { forEachLeafCondition } from './PolicyOps';
import { getRealms } from './RealmOps';
import { readSaml2ProviderStubs } from './Saml2Ops';
import {
  getLibraryScriptNames,
  mergeScriptsConfig,
  readScript,
  readScriptByName,
  splitScriptsConfig,
  updateScript,
} from './ScriptOps';
import { readThemes, updateThemes, type ThemeSkeleton } from './ThemeOps';

export type Journey = {
  /**
   * Validate journeys for referential integrity.
   *
   * | `journeyIds` | `journeysExport` | Behavior |
   * | --- | --- | --- |
   * | omitted, `null` or `[]` | omitted | Read and validate all journeys in the realm. |
   * | `['login']` | omitted | Read and validate journey `login` from the realm. |
   * | omitted, `null` or `[]` | supplied | Validate all journeys in the export offline. |
   * | `['login']` | supplied | Validate tree `login` in the export offline. |
   *
   * Duplicate IDs are processed once. Live validation reads each journey once;
   * findings are returned without printing. When verbose, live validation
   * prints the export trace as `exportJourney` does (findings are never
   * printed). Missing, blank, or unreadable journeys are reported together
   * after all requested journeys are processed: without a result callback the
   * function then throws one error that nests one error per failed journey
   * and returns no findings; with one, each journey's outcome is passed to
   * the callback as it happens (the findings of the journey, or an error that
   * names the journey), the function does not throw for a failed journey and
   * returns the findings of all journeys that could be validated.
   * Dependency-completeness warnings are export-only: each non-empty dependency
   * section is checked against that journey's node references. Empty sections
   * are skipped. Live validation reads with `deps: false`, so it performs no
   * dependency checks and does not check resource existence in the tenant.
   * @param {string[]} journeyIds journey names; omit or pass an empty array to validate all journeys
   * @param {MultiTreeExportInterface} journeysExport optional export; when supplied, validation is offline
   * @param {ResultCallback<JourneyValidationFinding[]>} resultCallback Optional callback to process individual results: the findings of one journey (an empty array for a journey without findings) or an error that names the journey that could not be validated. Failing to list the journeys of the realm, and invalid arguments, always throw.
   * @returns {Promise<JourneyValidationFinding[]>} validation findings
   */
  validateJourneys(
    journeyIds?: string[],
    journeysExport?: MultiTreeExportInterface,
    resultCallback?: ResultCallback<JourneyValidationFinding[]>
  ): Promise<JourneyValidationFinding[]>;
  /**
   * Create an empty single tree export template
   * @returns {SingleTreeExportInterface} an empty single tree export template
   */
  createSingleTreeExportTemplate(): SingleTreeExportInterface;
  /**
   * Create an empty multi tree export template
   * @returns {MultiTreeExportInterface} an empty multi tree export template
   */
  createMultiTreeExportTemplate(): MultiTreeExportInterface;
  /**
   * Create export data for a tree/journey with all its nodes and dependencies. The export data can be written to a file as is. A realm that the deployment does not offer SAML2 providers, circles of trust or social identity providers in (PingOne Advanced Identity Cloud answers that the operation is not available) exports the journey without them; every other failure to read them fails the export.
   * @param {string} treeId tree id/name
   * @param {TreeExportOptions} options export options
   * @returns {Promise<MultiTreeExportInterface>} a promise that resolves to an object containing the tree and any exported dependencies
   */
  exportJourney(
    treeId: string,
    options?: TreeExportOptions
  ): Promise<MultiTreeExportInterface>;
  /**
   * Create export data for all trees/journeys with all their nodes and dependencies. The export data can be written to a file as is.
   * @param {TreeExportOptions} options export options
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @returns {Promise<MultiTreeExportInterface>} a promise that resolves to an object containing the trees and all their nodes and dependencies
   */
  exportJourneys(
    options?: TreeExportOptions,
    resultCallback?: ResultCallback<SingleTreeExportInterface>
  ): Promise<MultiTreeExportInterface>;
  /**
   * Read all journeys without dependencies.
   * @returns {Promise<TreeSkeleton[]>} a promise that resolves to an array of journey objects
   */
  readJourneys(): Promise<TreeSkeleton[]>;
  /**
   * Count all journeys in the active realm.
   * @returns {Promise<number>} exact count when supported by the backing API
   */
  countJourneys(): Promise<number>;
  /**
   * Find every journey/node that references a given script, by scanning all
   * nodes in the active realm for a matching script id and cross-referencing
   * against every journey's node map. Also resolves references nested inside
   * a container node (e.g. a Page Node), reporting the top-level node a
   * journey actually references alongside the inner node that uses the
   * script.
   * @param {string} scriptId script id to find references to
   * @returns {Promise<ScriptReference[]>} a promise that resolves to every reference found
   */
  findScriptReferences(scriptId: string): Promise<ScriptReference[]>;
  /**
   * Find what in the active realm still names a journey, before you delete it
   * or after you deleted it. It reads these sources:
   * other journeys (an Inner Tree Evaluator or Back Channel Initialize node,
   * also when the node sits inside a Page Node), the default journey and the
   * default administrator journey of the realm (`authentication-settings`),
   * every journey of the self-service settings (`self-service-trees`), the
   * password grant journey of the OAuth2 provider (`oauth2-provider`), OAuth2
   * clients, SAML service providers (remote and hosted), AI agents, agent
   * groups and CIMD profiles that are set to authenticate through the journey,
   * the themes that link it (Cloud and ForgeOps only) and the policies with a
   * condition that authenticates to it (at any nesting depth; the answer
   * carries the policy set). It makes about fifteen requests, plus one for
   * every SAML service provider.
   *
   * What a reference carries: every reference has `source` (which holder it
   * is) and `dependency`. A reference from another journey names the node:
   * `journeyId` (the journey that holds it), `nodeId`, `nodeType`,
   * `nodeDisplayName` and, for a node inside a Page Node, `innerNodeId`; it
   * has no `from`. Every other reference has `from`, the field that holds the
   * name as an Access Management field path. A reference from an object (an
   * OAuth2 client, a SAML service provider, an agent, a group, a profile, a
   * theme or a policy) also has its `id`; a theme and a policy have a `name`,
   * a policy its policy set as `applicationName`. There is one reference per
   * holder and field, however often the field names the journey. An object
   * that only inherits the value (Access Management's `inherited: true`, for
   * example an AI agent whose group sets the journey) is reported on its own,
   * with `inherited: true`, and the group that holds the value is reported as
   * well.
   *
   * Every reference carries a `dependency` flag, in the words of the policy
   * import code. `hard` means the holder breaks at run time without the
   * journey (a journey node, the authentication settings, the self-service
   * settings, the OAuth2 provider, an OAuth2 client, a SAML service provider,
   * an AI agent, an agent group, a CIMD profile, a policy condition). `soft`
   * means the holder works without it (a theme that links the journey stops
   * being applied to it). The flag is a property of the holder and its field,
   * not a check of the tenant, and it says what happens to the holder.
   *
   * The flag is separate from what Access Management does when the journey is
   * deleted: a `hard` holder is not necessarily one that Access Management
   * protects. What was observed (an observation, not a guarantee, and it may
   * differ between versions): in November 2026, on one Cloud development
   * tenant, with throw-away objects, Access Management refused to delete a
   * journey that an OAuth2 client, a SAML remote service provider or a SAML
   * hosted service provider names (it answered with a server error, HTTP 500,
   * that names the type of the holder), and it deleted a journey that an Inner
   * Tree Evaluator node, a Back Channel Initialize node, a policy condition
   * (authentication by service, transaction) or an AI agent names, leaving the
   * holder unchanged and pointing at nothing. Writing the placeholder for no
   * journey (`[Empty]`) as the journey name of the client or of the SAML
   * provider was observed to let the delete through. An AI agent whose journey
   * was deleted could no longer be updated or deleted: Access Management
   * checks the stored journey name on every write to an existing AI agent (a
   * validation error, HTTP 400), and a delete of the agent removed its managed
   * identity first and then failed. Writing the placeholder (in the wrapped
   * form, with `inherited` false) cleared the agent only while the journey
   * still existed; afterwards the journey and the agent could be deleted. So a
   * dangling reference to a deleted journey can block later maintenance of the
   * holder. Not observed: the default journeys of the realm, the self-service
   * journeys, the password grant journey of the OAuth2 provider, themes, agent
   * groups and CIMD profiles. A non-empty answer is not a prediction of a
   * refusal.
   *
   * Read-only: every source is read once, the answer is joined in memory, and
   * nothing is written or printed. The journey does not have to exist, so the
   * same call after a delete lists what now points at nothing. A journey that
   * names itself is not reported. A source that is not there at all (no
   * provider, no self-service settings, an object type that the realm does not
   * offer, settings that Cloud does not offer) counts as none.
   *
   * The answer is "what this library can read", never proof that a journey is
   * unused. An empty array means only that none of the sources above names the
   * journey. Not read, and so not seen: the mapping of authentication context
   * values to journeys of the OAuth2 provider and the `service` part of the
   * "then" clause of an IP or environment policy condition (the format of both
   * has not been seen filled in); a journey that a script chooses at run time
   * (for example through a Configuration Provider node); a journey that an
   * application, an SDK, Amster, a connection profile or a link starts directly
   * by its name; and a journey name inside text (URLs, REST payloads, page
   * text, scripts of IDM endpoints, email templates, login URLs of agents). A
   * node inside a Page Node is seen only if the read of all nodes returns that
   * Page Node (some Page Node versions are missing from it); no node type that
   * names a journey is known to sit inside a Page Node. Do not treat an empty
   * answer as permission to delete.
   *
   * Fails closed: every source is attempted, and if any source cannot be read
   * (including a node of a journey or a policy list that cannot be read in
   * full) the function throws one error that nests one error per source that
   * could not be read and returns no references, so a failed read is never
   * mistaken for "not referenced".
   * @param {string} journeyId journey id/name, the journey that references are looked up for
   * @returns {Promise<JourneyReference[]>} a promise that resolves to every reference found, ordered by source (journeys, authentication settings, self-service journeys, OAuth2 provider, OAuth2 clients, SAML providers, AI agents, agent groups, CIMD profiles, themes, policies) and by id within a source
   */
  findJourneyReferences(journeyId: string): Promise<JourneyReference[]>;
  /**
   * Read journey without dependencies.
   * @param {string} journeyId journey id/name
   * @returns {Promise<TreeSkeleton>} a promise that resolves to a journey object
   */
  readJourney(journeyId: string): Promise<TreeSkeleton>;
  /**
   * Create journey without dependencies.
   * @param {string} journeyId journey id/name
   * @param {TreeSkeleton} journeyData journey payload object
   * @returns {Promise<TreeSkeleton>} a promise that resolves to a journey object
   */
  createJourney(
    journeyId: string,
    journeyData: TreeSkeleton
  ): Promise<TreeSkeleton>;
  /**
   * Update journey without dependencies.
   * @param {string} journeyId journey id/name
   * @param {TreeSkeleton} journeyData journey payload object
   * @returns {Promise<TreeSkeleton>} a promise that resolves to a journey object
   */
  updateJourney(
    journeyId: string,
    journeyData: TreeSkeleton
  ): Promise<TreeSkeleton>;
  /**
   * Import journey. When the server refuses a node, an inner node or the tree with "Invalid attribute specified." and names the attributes it accepts, the other attributes are left out of the object (the `_id` stays), and it is sent once more. A list that names no attribute (an empty list), or that is not a list of names, is not used: nothing is left out, the object is not sent a second time, and the error of the first request is the cause of the error of the import. The same holds for a list that names none of the attributes of the object except its `_id`, `_type` and `_rev`: the object would be sent with nothing of what the caller gave.
   * @param {SingleTreeExportInterface} treeObject tree object containing tree and all its dependencies
   * @param {TreeImportOptions} options import options
   * @returns {Promise<TreeSkeleton>} a promise that resolves to a journey object
   */
  importJourney(
    treeObject: SingleTreeExportInterface,
    options: TreeImportOptions
  ): Promise<TreeSkeleton>;
  /**
   * Resolve journey dependencies: put the journeys of a batch in the order of their dependencies, so that a journey comes after the journeys it needs
   * @param {string[]} installedJorneys Map of installed journeys
   * @param {Record<string, SingleTreeExportInterface>} journeyMap Map of journeys to resolve dependencies for
   * @param {string[]} unresolvedJourneys Map to hold the names of unresolved journeys and their dependencies
   * @param {string[]} resolvedJourneys Array to hold the names of resolved journeys, in the order of their dependencies
   * @param {int} index Number of journeys that were still unresolved after an earlier call, leave it out
   * @remarks A journey that needs a journey of the same batch comes after it, whether that journey is installed or not.
   * A journey that needs a journey outside of the batch needs it to be installed. Journeys that form a circle, or refer to
   * themselves, cannot be ordered: when they are installed they are resolved in the order of the batch, after the journeys
   * that could be ordered; a circle of journeys that are not installed stays unresolved.
   */
  resolveDependencies(
    installedJorneys: any,
    journeyMap: any,
    unresolvedJourneys: any,
    resolvedJourneys: any,
    index?: number
  ): Promise<void>;
  /**
   * Import journeys
   * @param {MultiTreeExportInterface} importData map of trees object
   * @param {TreeImportOptions} options import options
   * @param {ResultCallback} resultCallback Optional callback to process individual results. When given, the outcome of every journey is passed to it as it happens (the journey, or an error that names the journey) and a failed journey does not throw. Without it, a validation error or a missing dependency rejects the batch before anything is written, and a journey that cannot be written throws. Failing to list the installed journeys always throws.
   * @returns {Promise<TreeSkeleton[]>} a promise that resolves to the journeys that were imported
   * @remarks The journeys are written in the order of their dependencies: a journey that needs another journey of the import
   * data is written after it, whether that journey is installed or not, so an inner journey is written (and a disabled or
   * broken installed copy of it repaired) before the journey that uses it is saved. Journeys that do not need each other keep
   * the order of the import data. Journeys that form a circle, or refer to themselves, cannot be ordered: when they are
   * installed they are written after the journeys that could be ordered, in the order of the import data among themselves.
   *
   * Without a result callback the complete batch is validated before reading installed journeys or
   * writing any journey. If validation fails, the batch is rejected without
   * partially importing valid journeys. With a result callback every journey is an item of its own:
   * a journey that has validation errors, a journey that needs a journey that is neither installed nor in the import data,
   * and a journey that needs a journey of the batch that failed are reported to the callback as failed and are not written;
   * every other journey is imported. A journey is judged when its turn comes, in the order of writing: it is skipped when
   * a journey it needs has failed before. An installed journey that cannot be imported because of its own dependencies
   * still counts as resolved for the journeys that need it, so a journey that needs such a journey can be written before
   * that journey is judged.
   */
  importJourneys(
    importData: MultiTreeExportInterface,
    options: TreeImportOptions,
    resultCallback?: ResultCallback<TreeSkeleton>
  ): Promise<TreeSkeleton[]>;
  /**
   * Get the node reference obbject for a node object. Node reference objects
   * are used in a tree flow definition and within page nodes to reference
   * nodes. Among other things, node references contain all the non-configuration
   * meta data that exists for readaility, like the x/y coordinates of the node
   * and the display name chosen by the tree designer. The dislay name is the
   * only intuitive link between the graphical representation of the tree and
   * the node configurations that make up the tree.
   * @param nodeObj node object to retrieve the node reference object for
   * @param singleTreeExport tree export with or without dependencies
   * @returns {NodeRefSkeletonInterface | InnerNodeRefSkeletonInterface} node reference object
   */
  getNodeRef(
    nodeObj: NodeSkeleton,
    singleTreeExport: SingleTreeExportInterface
  ): NodeRefSkeletonInterface | InnerNodeRefSkeletonInterface;
  /**
   * Default tree export resolver used to resolve a tree id/name to a full export
   * w/o dependencies of that tree from a platform instance.
   * @param {string} treeId id/name of the tree to resolve
   * @returns {TreeExportResolverInterface} tree export
   */
  onlineTreeExportResolver: TreeExportResolverInterface;
  /**
   * Tree export resolver used to resolve a tree id/name to a full export
   * of that tree from individual `treename.journey.json` export files.
   * @param {string} treeId id/name of the tree to resolve
   * @returns {TreeExportResolverInterface} tree export
   */
  fileByIdTreeExportResolver: TreeExportResolverInterface;
  /**
   * Factory that creates a tree export resolver used to resolve a tree id
   * to a full export of that tree from a multi-tree export file.
   * @param {string} file multi-tree export file
   * @returns {TreeExportResolverInterface} tree export resolver
   */
  createFileParamTreeExportResolver(file: string): TreeExportResolverInterface;
  /**
   * Get tree dependencies (all descendent inner trees). The whole tree is
   * described, to any depth: a sub-journey referenced by several journeys is
   * repeated and expanded in full under every parent. A sub-journey that is
   * already an ancestor on the current path (a cycle), or whose id is in
   * `resolvedTreeIds`, appears as a leaf and is not expanded again. A
   * sub-journey that cannot be resolved appears as a leaf. Each sub-journey is
   * resolved at most once per call.
   * @param {SingleTreeExportInterface} treeExport single tree export
   * @param {TreeExportResolverInterface} resolveTreeExport tree export resolver callback function
   * @param {string[]} resolvedTreeIds list of tree ids that are listed as leaves and not expanded (the list is not modified)
   * @returns {Promise<TreeDependencyMapInterface>} a promise that resolves to a tree dependency map
   */
  getTreeDescendents(
    treeExport: SingleTreeExportInterface,
    resolveTreeExport: TreeExportResolverInterface,
    resolvedTreeIds?: string[]
  ): Promise<TreeDependencyMapInterface>;
  /**
   * Delete a journey
   * @param {string} journeyId journey id/name
   * @param {Object} options deep=true also delete all the nodes and inner nodes, verbose=true print verbose info
   * @remarks The function does not throw. A journey id that leaves the route of the request (a dot segment, a backslash, an escaped slash or a control character) is refused by the request path guard of the library, so that the request that deletes the journey is not sent: the status is `error` and its `error` holds the refusal, which does not hold the id. A node of the journey whose id leaves the route of the request is reported as failed in the status of that node.
   */
  deleteJourney(
    journeyId: string,
    options: {
      deep: boolean;
      verbose: boolean;
      progress?: boolean;
    }
  ): Promise<DeleteJourneyStatus>;
  /**
   * Delete all journeys
   * @param {Object} options deep=true also delete all the nodes and inner nodes, verbose=true print verbose info
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @throws {FrodoError} A journey that the tenant lists with an id that is not a text, is empty or blank, holds a `?` or a `;`, or leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: no request is sent for it. It is reported in the status of that journey (the status of a journey whose id is not a text is listed under `(not text, entry <position in the list>)`).
   */
  deleteJourneys(
    options: {
      deep: boolean;
      verbose: boolean;
    },
    resultCallback?: ResultCallback<DeleteJourneyStatus>
  ): Promise<DeleteJourneysStatus>;
  /**
   * Enable a journey
   * @param journeyId journey id/name
   * @returns {Promise<TreeSkeleton>} the updated tree/journey object
   */
  enableJourney(journeyId: string): Promise<TreeSkeleton>;
  /**
   * Disable a journey
   * @param journeyId journey id/name
   * @returns {Promise<TreeSkeleton>} the updated tree/journey object
   */
  disableJourney(journeyId: string): Promise<TreeSkeleton>;
  /**
   * EXPERIMENTAL: pull the journeys of the realms as a file set: for each journey a folder, `realms/<realm folder>/journeys/<journey id>/`, which holds the tree of the journey, `<journey id>.json`, and a file for each of its nodes in `nodes/`, `<display name> - <node id>.json`; the inner nodes of a page node (`PageNode`, `CustomPageNode`) are in a folder of `nodes/` that has the name of the page node. A node that the journey gives no display name is named by its id. The files are the files that the command line wrote for the journeys.
   *
   * The journeys are read as `exportJourneys` reads them, with none of the dependencies that the export follows by itself (themes, e-mail templates, SAML entities, social identity providers, custom nodes), the coordinates of the nodes kept and no scripts as lists of lines: for each realm that is visited, the list of the journeys, and for each journey its tree and its nodes. The export prints what it prints (a count of the journeys with validation findings, a progress indicator) through the console of the library. The dependencies that this pull follows are its own, and are told below.
   *
   * A selection (`select`) names the journeys to pull: the journey with an id (`{ id }`), the journey with a name (`{ name }`; the name of a journey is its id) or the journeys whose name starts with one of the prefixes (`{ prefixes }`), exactly one of the three. In each realm that is visited, a journey with an id is read with the requests for that journey and the list of the journeys is not read, and the journeys of a name or of prefixes are found in that list and only those are read, so that no other journey of the realm is read. An id that is not one name is a `refused` finding and no request is sent for it. The file set owns no folder, so that a caller that cleans owned folders removes nothing. A realm that was read and holds no journey with the id is one `unreadable` finding, `<realm folder>/<id>`; one that holds none with the name is an `unreadable` finding that has the `name` and no `id`; a selection by prefix that matches nothing gives no finding. A selection that is refused (not an object, none of the three, more than one, a text that is empty, a list that is empty or has a hole or an entry that is not a text that is not empty, a member that is none of the three, or a member that is not a plain value of the object itself: a getter, one that is not enumerable) is one `refused` finding that holds neither an id nor a name, and nothing is sent. Only the members that the selection holds itself count, and it is read once and copied.
   *
   * The dependencies (`dependencies`) are the keys of the types whose objects a journey needs and that are written with it: `journeys` and `scripts`, both when the list is left out. `scripts`: the scripts that the nodes of the journeys name (a scripted node whose script is not `[Empty]` and that uses it) are read, each once for each realm, with the request for that script and not with the list of the scripts, and written as a pull of the scripts writes them, whatever journeys name them: the configuration in `realms/<realm folder>/scripts/scripts-config/<script id>.json` and the text in `scripts-content/<context>/<name>.js`, or in `<name>.groovy` for a script whose language is `GROOVY`. A script of any language is written, and the folders of the scripts are never owned by this pull. `journeys`: when a selection is given, the journeys that the selected ones need (the tree of an inner journey node and of a back channel initialization node), and those that they need in turn, to any depth, each once, so that a circle ends; they are read with the requests for that journey and written like the selected ones. Without a selection every journey is pulled, so that none is added. A journey or a script that is needed and cannot be read is one `unreadable` finding that has its own id, `<realm folder>/<id>`, and the others are still pulled; a script whose id is not one name is a `refused` finding and no request is sent for it. An empty list pulls the journeys that are selected, and no other object. A key that is none of these, a list with a hole or an entry that is not a text, or a list that is a getter, is one `refused` finding that names the keys that are allowed, and nothing is sent.
   *
   * Every `${` of a value is written escaped, so that a push reads it as text and not as a placeholder, `_rev` and the modified properties are kept, and the keys of every file are in order. Apart from a secret, which gets a variable (see below), everything is written as the tenant holds it.
   *
   * What is not written is a finding, and one journey that cannot be written does not stop the others. A journey whose nodes cannot be read (a node that the tenant does not have is the usual case) is one `unreadable` finding that has the id of the journey, `<realm folder>/<id>`, and names the ids of the nodes in its message, and it has no files; a journey whose id is not one name or leaves no name of a folder, or whose export cannot be turned into files, is `refused`; a journey whose folder name is the folder name of another journey on a file system that ignores case is a `collision`; a journey whose validation found anything is written, and is one `notice`. A realm that cannot be read is one `unreadable` finding for the realm, and leaves no files and no owned folder, so that a caller that cleans owned folders does not remove the journeys of a realm that it could not read. A realm that has a journey that could not be read does not own its folder of journeys either. The root realm of a Cloud deployment has no journeys and is one `notice`. A secret is not written: where an object holds one (a member that is named like a secret, a header that carries a credential, a private key or an address with a password), the file has the placeholder of a variable, `${TYPE_REALM_OBJECT_MEMBER}`, in its place and a `notice` finding says so, and a push fills it from the variable of that name; a secret that no variable can stand for, such as a private key inside a script, gives the object no file and a `refused` finding. A value that a secret label replaces gets no variable and is not written, where the realm maps the label: the `secretKey` of a CAPTCHA node (`product-CaptchaNode`), the `password` of the OTP Email and OTP SMS Sender nodes and the `hmacSigningKey` of the persistent cookie nodes, each when the node has a Secret Label Identifier and a secret store of the realm maps the label that AM makes of it (such as `am.authentication.nodes.captcha.<identifier>.secret`); a `notice` finding names the node and the label, and a realm that the journey is pushed to has to map the label too. The mappings of a realm are read only when a node of it has such a value; when they cannot be read, the variable is written and a `notice` finding of the realm says so.
   * @experimental The dependencies that a pull and a push of the journeys follow, and the files that they write for them, may change in any release.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {ObjectSelector} select Optional. Pull only the journeys that this names (see above); every journey when it is left out
   * @param {ConfigType[]} dependencies Optional. The keys of the types whose objects a journey needs and that are pulled with it, `journeys` and `scripts`; both when it is left out, and none when it is an empty list
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullJourneys(
    realm?: string,
    select?: ObjectSelector,
    dependencies?: ConfigType[]
  ): Promise<PullResult>;
  /**
   * EXPERIMENTAL: push the journeys of the realms from a file set: for each realm, read the folders of `realms/<realm folder>/journeys` in the order of their names (the tree in `<journey id>/<journey id>.json`, and the nodes in the files of `<journey id>/nodes/`, with the inner nodes of a page node in the folder of that node), check each journey for the ESVs that it names, and write the journeys of the realm with one call of `importJourneys`, with the ids of the nodes kept and the journeys validated (unless `validate` is `false`). The import writes the journeys in the order of what they need (an inner journey before the journey that uses it, whatever the order of the folders), and a journey that needs one that is neither installed nor in the file set fails alone.
   *
   * The id of a journey, and of each of its nodes, is the `_id` that its file holds, never the name of a folder or of a file, and it has to be one name (not empty, not `.` or `..`, no slash, backslash, `?`, `#`, `%`, control character or `${`, no blank at an end): a folder that holds one that is not, or a node of a type that is not, is the failed outcome of that folder and nothing is sent for it. Two folders that hold one id, or ids that differ only in case, are not both written: the first is written and the second is a failed outcome that names the path of the first.
   *
   * A selection (`select`) names the journeys to push, as it does for a pull (`pullJourneys`): the journey whose `_id` is an id (`{ id }`), the journey with a name (`{ name }`; the name of a journey is its id) or the journeys whose name starts with one of the prefixes (`{ prefixes }`), exactly one of the three. Every folder of the journeys of a realm is listed and its tree is read, to learn which journey it holds, and the files of the nodes are read only for the journeys that are selected, and for those that they need (see the dependencies): a folder of another journey has no outcome, nothing is sent for it and its ESVs are not checked. A folder whose tree cannot be used has its error as its outcome, unless a selected journey was found in another folder of its realm and the folder is not that of a journey that is wanted (a folder that has the name that a pull gives the folder of a journey that the selection names, or of one that a journey that is wanted needs and no other folder holds, is taken for the folder of that journey; for a prefix, a name that starts with the name that a pull gives the prefix, or that a pull cut and whose start is the start of it): then its outcome is `skipped`, has no error and is named by the path of the folder, because the folder is not the one that was asked for. The folder of a journey that is wanted whose nodes cannot be used has its error, whatever else was found. A realm in which no folder holds the journey that an id or a name selects, and no folder failed, has one outcome with an error whose id is the realm folder; a selection by prefix that matches nothing has none. A selection that is refused (see `pullJourneys`) throws before a folder is listed or a file is read, with a message that holds nothing of what the caller gave.
   *
   * The dependencies (`dependencies`) are the keys of the types whose objects a journey needs and that are pushed with it: `journeys` and `scripts`, both when the list is left out. `scripts`: the scripts that the nodes of a journey name (as for a pull) are read from the files of the scripts of its realm, as a push of the scripts reads them (every file of `realms/<realm folder>/scripts/scripts-config`, once for each realm that has a journey that needs a script), and the import writes them before the nodes of the journey; the ESVs that their text names are checked with the journey, which is refused alone, with nothing written for it, when the tenant does not hold one, and a script that is the same as the tenant's is not written again. A journey that names a script that no file of its realm holds is a failed outcome that names the script, and nothing is sent for it. `journeys`: when a selection is given, the journeys that the selected ones need (the tree of an inner journey node and of a back channel initialization node), and those that they need in turn, to any depth, each once, are read from their folders and written with them, in the order of what they need, whether the tenant holds them or not; a journey that is needed and that no folder holds is a failed outcome that names it, for the journey that needs it, and for those that need that journey, and nothing is sent for them. Without a selection every folder is pushed, so that none is added. An empty list pushes the journeys alone. A key that is none of these, a list with a hole or an entry that is not a text, or a list that is a getter, throws before a folder is listed or a file is read, with a message that names the keys that are allowed.
   *
   * A journey that names an ESV placeholder, in the tree, in a node or in a script that it needs, for an ESV that the tenant does not hold is refused alone, unless the state allows unresolved ESV placeholders, and the others are written. A journey that does not validate (a node that its tree names is missing, a connection leads nowhere) is a failed outcome whose error is the validation error of the import. A failed write is the error of its journey, without its request (the request holds the bearer token and the body). A folder that cannot be used (its file is missing, is not JSON, holds no `_id`, or a node file cannot be used) is the failed outcome of that folder; the other folders are still written. A realm folder that holds no folder of a journey is left alone: no request is sent for it and it gives no outcome.
   *
   * The validation of the journeys is a step of its own, and `validate` switches it off: with `false` the import writes the journeys without it, so that a journey that does not validate is written as the files hold it, and no outcome says anything of a validation. Left out, `undefined` or `true`, the journeys are validated, as described above. The switch turns off the validation and nothing else: the check of the ESVs, the order of what the journeys need, a journey that needs one that is neither installed nor in the file set, and the check of the ids work as they do with the validation on. The switch is part of what is experimental. Only a member that the options hold themselves counts: one that only the prototype chain holds is left out. A value that is neither `true` nor `false`, and a member that is not a plain value (a getter, one that is not enumerable), is refused as the selection and the dependencies are, before a folder is listed or a file is read, with a sentence that holds nothing of what the caller gave.
   * @experimental The dependencies that a pull and a push of the journeys follow, and the files that they write for them, may change in any release.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm folder of the file set when it is left out
   * @param {ObjectSelector} select Optional. Push only the journeys that this names (see above); every journey when it is left out
   * @param {ConfigType[]} dependencies Optional. The keys of the types whose objects a journey needs and that are pushed with it, `journeys` and `scripts`; both when it is left out, and none when it is an empty list
   * @param {boolean} validate Optional. `false` writes the journeys without the validation of the import (see above); the journeys are validated when it is left out or `true`
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each folder of a journey that was pushed, realm by realm in the order of the names of the realms and, in a realm, in the order of the folder names
   * @throws {FrodoError} if the reader cannot list the folder `realms`, or the selection, the dependencies or the switch of the validation are refused
   */
  pushJourneys(
    reader: FileSetReader,
    realm?: string,
    select?: ObjectSelector,
    dependencies?: ConfigType[],
    validate?: boolean
  ): Promise<PushOutcome[]>;
};

export default (state: State): Journey => {
  return {
    createSingleTreeExportTemplate(): SingleTreeExportInterface {
      return createSingleTreeExportTemplate({ state });
    },
    createMultiTreeExportTemplate(): MultiTreeExportInterface {
      return createMultiTreeExportTemplate({ state });
    },
    async validateJourneys(
      journeyIds?: string[],
      journeysExport?: MultiTreeExportInterface,
      resultCallback: ResultCallback<JourneyValidationFinding[]> = undefined
    ): Promise<JourneyValidationFinding[]> {
      return validateJourneys({
        journeyIds,
        journeysExport,
        resultCallback,
        state,
      });
    },
    async exportJourney(
      treeId: string,
      options: TreeExportOptions = {
        useStringArrays: true,
        deps: true,
        coords: true,
      }
    ): Promise<MultiTreeExportInterface> {
      return exportJourney({ journeyId: treeId, options, state });
    },
    async exportJourneys(
      options: TreeExportOptions = {
        useStringArrays: true,
        deps: true,
        coords: true,
      },
      resultCallback = void 0
    ): Promise<MultiTreeExportInterface> {
      return exportJourneys({ options, resultCallback, state });
    },
    async readJourneys(): Promise<TreeSkeleton[]> {
      return readJourneys({ state });
    },
    async countJourneys(): Promise<number> {
      return countJourneys({ state });
    },
    async findScriptReferences(scriptId: string): Promise<ScriptReference[]> {
      return findScriptReferences({ scriptId, state });
    },
    async findJourneyReferences(
      journeyId: string
    ): Promise<JourneyReference[]> {
      return findJourneyReferences({ journeyId, state });
    },
    async readJourney(journeyId: string): Promise<TreeSkeleton> {
      return readJourney({ journeyId, state });
    },
    async createJourney(
      journeyId: string,
      journeyData: TreeSkeleton
    ): Promise<TreeSkeleton> {
      return createJourney({ journeyId, journeyData, state });
    },
    async updateJourney(
      journeyId: string,
      journeyData: TreeSkeleton
    ): Promise<TreeSkeleton> {
      return updateJourney({ journeyId, journeyData, state });
    },
    async importJourney(
      treeObject: SingleTreeExportInterface,
      options: TreeImportOptions
    ): Promise<TreeSkeleton> {
      return importJourney({ importData: treeObject, options, state });
    },
    async resolveDependencies(
      installedJorneys,
      journeyMap,
      unresolvedJourneys,
      resolvedJourneys,
      index = -1
    ) {
      return resolveDependencies(
        installedJorneys,
        journeyMap,
        unresolvedJourneys,
        resolvedJourneys,
        index
      );
    },
    async importJourneys(
      treesMap: MultiTreeExportInterface,
      options: TreeImportOptions,
      resultCallback = void 0
    ): Promise<TreeSkeleton[]> {
      return importJourneys({
        importData: treesMap,
        options,
        resultCallback,
        state,
      });
    },
    getNodeRef(
      nodeObj: NodeSkeleton,
      singleTreeExport: SingleTreeExportInterface
    ): NodeRefSkeletonInterface | InnerNodeRefSkeletonInterface {
      return getNodeRef(nodeObj, singleTreeExport);
    },
    onlineTreeExportResolver,
    fileByIdTreeExportResolver,
    createFileParamTreeExportResolver(
      file: string
    ): TreeExportResolverInterface {
      return createFileParamTreeExportResolver(file, state);
    },
    async getTreeDescendents(
      treeExport: SingleTreeExportInterface,
      resolveTreeExport: TreeExportResolverInterface,
      resolvedTreeIds: string[] = []
    ): Promise<TreeDependencyMapInterface> {
      return getTreeDescendents({
        treeExport,
        resolveTreeExport,
        resolvedTreeIds,
        state,
      });
    },
    async deleteJourney(
      journeyId: string,
      options: { deep: boolean; verbose: boolean; progress?: boolean }
    ) {
      return deleteJourney({ journeyId, options, state });
    },
    async deleteJourneys(
      options: { deep: boolean; verbose: boolean },
      resultCallback = void 0
    ) {
      return deleteJourneys({ options, resultCallback, state });
    },
    async enableJourney(journeyId: string): Promise<TreeSkeleton> {
      return enableJourney({ journeyId, state });
    },
    async disableJourney(journeyId: string): Promise<TreeSkeleton> {
      return disableJourney({ journeyId, state });
    },
    async pullJourneys(
      realm?: string,
      select?: ObjectSelector,
      dependencies?: ConfigType[]
    ): Promise<PullResult> {
      return pullJourneys({ realm, select, dependencies, state });
    },
    async pushJourneys(
      reader: FileSetReader,
      realm?: string,
      select?: ObjectSelector,
      dependencies?: ConfigType[],
      validate?: boolean
    ): Promise<PushOutcome[]> {
      return pushJourneys({
        reader,
        realm,
        select,
        dependencies,
        validate,
        state,
      });
    },
  };
};

/**
 * Tree export options
 */
export interface TreeExportOptions {
  /**
   * Where applicable, use string arrays to store multi-line text (e.g. scripts).
   */
  useStringArrays: boolean;
  /**
   * Include any dependencies specific to AIC (scripts, email templates, SAML entity providers and circles of trust, social identity providers, themes).
   */
  deps: boolean;
  /**
   * Include x and y coordinate positions of the journey/tree nodes.
   */
  coords: boolean;
}

/**
 * Tree import options
 */
export interface TreeImportOptions {
  /**
   * Generate new UUIDs for all nodes during import.
   */
  reUuid: boolean;
  /**
   * Include any dependencies specific to AIC or Frodo (scripts, email templates, SAML entity providers and circles of trust, social identity providers, themes, custom nodes).
   */
  deps: boolean;
  /**
   * Validate journey node references before import. Defaults to true.
   */
  validate?: boolean;
}

export interface SingleTreeExportInterface {
  meta?: ExportMetaData;
  innerNodes?: Record<string, NodeSkeleton>;
  innernodes?: Record<string, NodeSkeleton>;
  nodeTypes?: Record<string, CustomNodeSkeleton>;
  nodes: Record<string, NodeSkeleton>;
  scripts: Record<string, ScriptSkeleton>;
  emailTemplates: Record<string, EmailTemplateSkeleton>;
  socialIdentityProviders: Record<string, SocialIdpSkeleton>;
  themes: ThemeSkeleton[];
  saml2Entities: Record<string, Saml2ProviderSkeleton>;
  circlesOfTrust: Record<string, CircleOfTrustSkeleton>;
  tree: TreeSkeleton;
  variable: Record<string, VariableSkeleton>;
}

export interface MultiTreeExportInterface {
  meta?: ExportMetaData;
  trees: Record<string, SingleTreeExportInterface>;
}

export interface TreeDependencyMapInterface {
  [k: string]: TreeDependencyMapInterface[];
}

export interface TreeExportResolverInterface {
  (treeId: string, state: State): Promise<SingleTreeExportInterface>;
}

function validateJourneysExport(
  journeys: MultiTreeExportInterface
): JourneyValidationFinding[] {
  return [
    ...Object.values(journeys.trees).flatMap(validateJourneyReferences),
    ...Object.values(journeys.trees).flatMap((journey) =>
      validateJourneyDependencies(journey, hasScriptDependency)
    ),
    ...validateJourneyExportKeys(journeys.trees),
  ];
}

function reportJourneyFindings(
  findings: JourneyValidationFinding[],
  state: State
): void {
  const findingsByJourney = new Map<string, JourneyValidationFinding[]>();
  for (const finding of findings) {
    const journeyFindings = findingsByJourney.get(finding.journeyId) || [];
    journeyFindings.push(finding);
    findingsByJourney.set(finding.journeyId, journeyFindings);
  }
  for (const [journeyId, journeyFindings] of findingsByJourney) {
    const errors = journeyFindings.filter(
      (finding) => finding.severity === 'error'
    ).length;
    const warnings = journeyFindings.length - errors;
    const summary = [
      errors > 0 ? `${errors} error${errors === 1 ? '' : 's'}` : '',
      warnings > 0 ? `${warnings} warning${warnings === 1 ? '' : 's'}` : '',
    ]
      .filter(Boolean)
      .join(' and ');
    printMessage({
      message: `${summary} in journey ${journeyId}`,
      type: 'warn',
      state,
    });
    if (state.getVerbose()) {
      for (const finding of journeyFindings) {
        printMessage({
          message: `[${finding.code}] ${finding.message}`,
          type: 'warn',
          state,
        });
      }
    }
  }
}

/**
 * Short names of the journey validation findings, for the one-line summary of
 * an export of many journeys: `[singular, plural]`.
 */
const JOURNEY_FINDING_LABELS: Record<
  JourneyValidationCode,
  [singular: string, plural: string]
> = {
  MISSING_NODE_DEFINITION: [
    'node without a definition',
    'nodes without a definition',
  ],
  NODE_ID_MISMATCH: ['node ID mismatch', 'node ID mismatches'],
  MISSING_CONNECTION_TARGET: [
    'connection to a missing node',
    'connections to a missing node',
  ],
  MISSING_ENTRY_NODE: ['unresolved entry node', 'unresolved entry nodes'],
  MISSING_INNER_NODE: ['missing inner node', 'missing inner nodes'],
  UNKNOWN_CONNECTION_OUTCOME: [
    'unknown connection outcome',
    'unknown connection outcomes',
  ],
  UNCONNECTED_OUTCOME: ['unconnected outcome', 'unconnected outcomes'],
  UNREACHABLE_NODE: ['unreachable node', 'unreachable nodes'],
  UNREFERENCED_INNER_NODE: [
    'unreferenced inner node',
    'unreferenced inner nodes',
  ],
  UNREPRESENTED_NODE: [
    'node missing from the tree',
    'nodes missing from the tree',
  ],
  PAGE_NODE_OUTCOME_MISMATCH: [
    'page node outcome mismatch',
    'page node outcome mismatches',
  ],
  NO_REACHABLE_TERMINAL: ['without a reachable end', 'without a reachable end'],
  NODE_TYPE_MISMATCH: ['node type mismatch', 'node type mismatches'],
  INNER_NODE_REFERENCED_BY_MULTIPLE_PAGES: [
    'inner node used by several page nodes',
    'inner nodes used by several page nodes',
  ],
  NODE_ID_COLLISION: ['node ID collision', 'node ID collisions'],
  TREE_ID_MISMATCH: ['journey ID mismatch', 'journey ID mismatches'],
  MISSING_SCRIPT_DEPENDENCY: ['missing script', 'missing scripts'],
  MISSING_EMAIL_TEMPLATE_DEPENDENCY: [
    'missing email template',
    'missing email templates',
  ],
  MISSING_THEME_DEPENDENCY: ['missing theme', 'missing themes'],
  MISSING_SOCIAL_IDENTITY_PROVIDER_DEPENDENCY: [
    'missing social identity provider',
    'missing social identity providers',
  ],
  MISSING_SAML_ENTITY_DEPENDENCY: [
    'missing SAML entity',
    'missing SAML entities',
  ],
};

/**
 * Report the findings of an export of many journeys. When the state is
 * verbose: one line per journey and one per finding, as
 * {@link reportJourneyFindings}. Otherwise one line for the whole export, which
 * names how many journeys have findings and how many findings of each kind
 * there are, because a realm of a few hundred journeys would print a line per
 * journey that says nothing about what is wrong. The line states facts only: it
 * never tells the reader how to see more, because how to ask for details is
 * specific to the interface that calls the library.
 * Exported for the unit tests only; it is not part of the `frodo` facade.
 * @param {JourneyValidationFinding[]} findings the findings of all exported journeys
 * @param {number} exportedCount the number of journeys that were exported
 * @param {State} state the state
 */
export function reportJourneyExportFindings(
  findings: JourneyValidationFinding[],
  exportedCount: number,
  state: State
): void {
  if (findings.length === 0) return;
  if (state.getVerbose()) {
    reportJourneyFindings(findings, state);
    return;
  }
  const journeyCount = new Set(findings.map((finding) => finding.journeyId))
    .size;
  const errors = findings.filter(
    (finding) => finding.severity === 'error'
  ).length;
  const warnings = findings.length - errors;
  const countsByCode = new Map<string, number>();
  for (const finding of findings) {
    countsByCode.set(finding.code, (countsByCode.get(finding.code) ?? 0) + 1);
  }
  const kinds = [...countsByCode]
    .map(([code, count]) => {
      const labels = JOURNEY_FINDING_LABELS[code as JourneyValidationCode];
      const label = labels ? labels[count === 1 ? 0 : 1] : code;
      return { count, text: `${count} ${label}` };
    })
    .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text))
    .map(({ text }) => text);
  const severities =
    errors > 0
      ? ` (${[
          `${errors} error${errors === 1 ? '' : 's'}`,
          warnings > 0 ? `${warnings} warning${warnings === 1 ? '' : 's'}` : '',
        ]
          .filter(Boolean)
          .join(' and ')})`
      : '';
  printMessage({
    message: `${journeyCount} of ${exportedCount} ${exportedCount === 1 ? 'journey' : 'journeys'} ${journeyCount === 1 ? 'has' : 'have'} validation findings${severities}: ${kinds.join(', ')}.`,
    type: 'warn',
    state,
  });
}

/**
 * The error for the findings of severity error among the findings that were given, naming the journeys they are about.
 * @returns {FrodoError | undefined} the error, or undefined if there is no finding of severity error
 */
function createJourneyValidationError(
  findings: JourneyValidationFinding[],
  state: State
): FrodoError | undefined {
  const errors = findings.filter((finding) => finding.severity === 'error');
  if (errors.length > 0) {
    const journeyIds = [...new Set(errors.map((finding) => finding.journeyId))];
    const journeyLabel =
      journeyIds.length === 1
        ? `journey '${journeyIds[0]}'`
        : `journeys ${journeyIds.map((journeyId) => `'${journeyId}'`).join(', ')}`;
    return new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} ${journeyLabel}:\n${errors
        .map(
          (finding) =>
            `  - [${finding.code}] ${finding.journeyId}: ${finding.message}`
        )
        .join('\n')}`
    );
  }
  return undefined;
}

function assertNoJourneyErrors(
  findings: JourneyValidationFinding[],
  state: State
): void {
  const error = createJourneyValidationError(findings, state);
  if (error) throw error;
}

const scriptedNodesConditions = {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  ClientScriptNode: (_nodeConfig: NodeSkeleton): boolean => {
    return true;
  },
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  ConfigProviderNode: (_nodeConfig: NodeSkeleton): boolean => {
    return true;
  },
  DeviceMatchNode: (nodeConfig: NodeSkeleton): boolean => {
    return nodeConfig.useScript;
  },
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  OidcNode: (_nodeConfig: NodeSkeleton): boolean => {
    return true;
  },
  PingOneVerifyCompletionDecisionNode: (nodeConfig: NodeSkeleton): boolean => {
    return nodeConfig.useFilterScript;
  },
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  ScriptedDecisionNode: (_nodeConfig: NodeSkeleton): boolean => {
    return true;
  },
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  SocialProviderHandlerNode: (_nodeConfig: NodeSkeleton): boolean => {
    return true;
  },
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  SocialProviderHandlerNodeV2: (_nodeConfig: NodeSkeleton): boolean => {
    return true;
  },
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  CustomScriptNode: (_nodeConfig: NodeSkeleton): boolean => {
    return true;
  },
};

export function hasScriptDependency(nodeConfig: NodeSkeleton): boolean {
  if (Object.keys(scriptedNodesConditions).includes(nodeConfig._type._id)) {
    const handler: any = scriptedNodesConditions[nodeConfig._type._id];
    return handler(nodeConfig);
  }
  return false;
}

const emailTemplateNodes = ['EmailSuspendNode', 'EmailTemplateNode'];

const emptyScriptPlaceholder = '[Empty]';
const treeDependencyNodeTypes = new Set([
  'InnerTreeEvaluatorNode',
  'BackChannelInitNode',
]);

function getTreeDependencyId({
  nodeType,
  nodeConfig,
}: {
  nodeType?: string;
  nodeConfig?: NodeSkeleton;
}): string | undefined {
  const dependencyNodeType = nodeType ?? nodeConfig?._type?._id;
  if (
    !dependencyNodeType ||
    !treeDependencyNodeTypes.has(dependencyNodeType) ||
    typeof nodeConfig?.tree !== 'string'
  ) {
    return undefined;
  }
  return nodeConfig.tree;
}

function collectTreeDependencyIds(
  treeDependencyMap: TreeDependencyMapInterface,
  treeIds: string[] = []
): string[] {
  for (const [treeId, dependencies] of Object.entries(treeDependencyMap)) {
    for (const dependencyMap of dependencies) {
      collectTreeDependencyIds(dependencyMap, treeIds);
    }
    if (!treeIds.includes(treeId)) {
      treeIds.push(treeId);
    }
  }
  return treeIds;
}

function stripExportMetadata(
  exportData: SingleTreeExportInterface
): SingleTreeExportInterface {
  const treeExport = {
    ...exportData,
  };
  delete treeExport.meta;
  return treeExport;
}

/**
 * Create an empty single tree export template
 * @returns {SingleTreeExportInterface} an empty single tree export template
 */
function createSingleTreeExportTemplate({
  state,
}: {
  state: State;
}): SingleTreeExportInterface {
  return {
    meta: getMetadata({ state }),
    innerNodes: {},
    nodes: {},
    scripts: {},
    emailTemplates: {},
    socialIdentityProviders: {},
    themes: [],
    saml2Entities: {},
    circlesOfTrust: {},
    tree: {},
  } as SingleTreeExportInterface;
}

/**
 * Create an empty multi tree export template
 * @returns {MultiTreeExportInterface} an empty multi tree export template
 */
function createMultiTreeExportTemplate({
  state,
}: {
  state: State;
}): MultiTreeExportInterface {
  return {
    meta: getMetadata({ state }),
    trees: {},
  } as MultiTreeExportInterface;
}

/**
 * Updates coordinates of the nodes in a tree to the same as the nodes on the server if the nodes on the tree do not exist.
 * @param {TreeSkeleton} tree The tree being imported
 * @param {string} nodesAttributeName The name (key) of the attribute on the tree that has nodes
 * @param {TreeSkeleton} serverTree The current tree on the server
 * @returns {TreeSkeleton} The current tree on the server
 */
export async function updateCoordinates({
  tree,
  nodesAttributeName,
  serverTree,
  state,
}: {
  tree: TreeSkeleton;
  nodesAttributeName: string;
  serverTree: TreeSkeleton | null;
  state: State;
}): Promise<TreeSkeleton | null> {
  if (!tree[nodesAttributeName]) {
    return serverTree;
  }
  const nodeEntries = Object.entries(
    tree[nodesAttributeName] as
      NodeRefSkeletonInterface | StaticNodeRefSkeletonInterface
  ).filter(
    ([, nodeInfo]) => nodeInfo.x === undefined || nodeInfo.y === undefined
  );
  if (nodeEntries.length === 0) {
    return serverTree;
  }
  if (serverTree === null) {
    try {
      serverTree = await getTree({ id: tree._id, state: state });
    } catch (e) {
      if (
        !axios.isAxiosError(e) ||
        (e as AxiosError).response?.status !== 404
      ) {
        throw e;
      }
    }
  }
  nodeEntries.forEach(([nodeId, nodeInfo]) => {
    const coords =
      serverTree == undefined ||
      serverTree[nodesAttributeName] == undefined ||
      serverTree[nodesAttributeName][nodeId] == undefined
        ? {
            x: 0,
            y: 0,
          }
        : serverTree[nodesAttributeName][nodeId];
    nodeInfo.x =
      nodeInfo.x === undefined
        ? coords.x == undefined
          ? 0
          : coords.x
        : nodeInfo.x;
    nodeInfo.y =
      nodeInfo.y === undefined
        ? coords.y == undefined
          ? 0
          : coords.y
        : nodeInfo.y;
  });
  return serverTree;
}

/**
 * Helper to get all SAML2 dependencies for a given node object
 * @param {Object} nodeObject node object
 * @param {[Object]} allProviders array of all saml2 providers objects
 * @param {[Object]} allCirclesOfTrust array of all circle of trust objects
 * @returns {Promise} a promise that resolves to an object containing a saml2 dependencies
 */
async function getSaml2NodeDependencies(
  nodeObject: any,
  allProviders: any[],
  allCirclesOfTrust: any[],
  state: State
) {
  const samlProperties = ['metaAlias', 'idpEntityId'];
  const saml2EntityPromises = [];
  const saml2Entities = [];
  let circlesOfTrust = [];
  let saml2NodeDependencies = {
    saml2Entities,
    circlesOfTrust,
  };
  const errors = [];
  for (const samlProperty of samlProperties) {
    // In the following line nodeObject[samlProperty] will look like '/alpha/iSPAzure'.
    const entityId =
      samlProperty === 'metaAlias'
        ? nodeObject[samlProperty].split('/').pop()
        : nodeObject[samlProperty];
    const entity = findInArray(allProviders, { entityId });
    if (entity) {
      try {
        const providerResponse = await getProvider({
          location: entity.location,
          entityId64: entity._id,
          state,
        });
        /**
         * Adding entityLocation here to the entityResponse because the import tool
         * needs to know whether the saml2 entity is remote or not (this will be removed
         * from the config before importing see updateSaml2Entity and createSaml2Entity functions).
         * Importing a remote saml2 entity is a slightly different request (see createSaml2Entity).
         */
        providerResponse.entityLocation = entity.location;

        if (entity.location === 'remote') {
          // get the xml representation of this entity and add it to the entityResponse;
          const metaDataResponse = await getProviderMetadata({
            entityId: providerResponse.entityId,
            state,
          });
          providerResponse.base64EntityXML = encodeBase64Url(metaDataResponse);
        }
        saml2EntityPromises.push(providerResponse);
      } catch (error) {
        error.message = `Error reading ${getCurrentRealmName(state) + ' realm'} saml2 dependencies: ${
          error.response?.data?.message || error.message
        }`;
        errors.push(error);
      }
    }
  }
  try {
    const saml2EntitiesPromisesResults = await Promise.all(saml2EntityPromises);
    for (const saml2Entity of saml2EntitiesPromisesResults) {
      if (saml2Entity) {
        saml2Entities.push(saml2Entity);
      }
    }
    const samlEntityIds = saml2Entities.map(
      (saml2EntityConfig) => `${saml2EntityConfig.entityId}|saml2`
    );
    circlesOfTrust = allCirclesOfTrust.filter((circleOfTrust) => {
      let hasEntityId = false;
      for (const trustedProvider of circleOfTrust.trustedProviders) {
        if (!hasEntityId && samlEntityIds.includes(trustedProvider)) {
          hasEntityId = true;
        }
      }
      return hasEntityId;
    });
    saml2NodeDependencies = {
      saml2Entities,
      circlesOfTrust,
    };
  } catch (error) {
    error.message = `Error reading ${getCurrentRealmName(state) + ' realm'} saml2 dependencies: ${
      error.response?.data?.message || error.message
    }`;
    errors.push(error);
  }
  if (errors.length) {
    const errorMessages = errors.map((error) => error.message).join('\n');
    throw new Error(
      `${getCurrentRealmName(state) + ' realm'} saml2 dependencies error:\n${errorMessages}`
    );
  }
  return saml2NodeDependencies;
}

/**
 * Waits for the reads of the nodes of a journey and returns the nodes that were read. A node that the tenant does not
 * have (a plain 404) is left out; any other failure ends the wait with that failure, as waiting for all of them would.
 * @param {Promise<T>[]} reads the node reads
 * @returns {Promise<T[]>} the nodes that were read
 */
async function settleWithoutMissingNodes<T>(reads: Promise<T>[]): Promise<T[]> {
  const nodes: T[] = [];
  for (const result of await Promise.allSettled(reads)) {
    if (result.status === 'fulfilled') nodes.push(result.value);
    else if (!isNotFoundError(result.reason)) throw result.reason;
  }
  return nodes;
}

/**
 * Waits for the reads of the nodes of a journey, all of them, and fails when one or more of them failed: with the error of
 * the one read, or with an error that holds all of them, in the order of the reads. What the error says does not depend on
 * which answer arrived first.
 * @param {Promise<unknown>[]} reads the node reads
 * @param {string} title what the error is called when more than one read failed
 */
async function failWithEveryUnreadNode(
  reads: Promise<unknown>[],
  title: string
): Promise<void> {
  const failures: Error[] = (await Promise.allSettled(reads)).flatMap(
    (result) => (result.status === 'rejected' ? [result.reason] : [])
  );
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new FrodoError(title, failures);
}

/**
 * Create export data for a tree/journey with all its nodes and dependencies. The export data can be written to a file as is.
 * @param {string} journeyId journey id/name
 * @param {TreeExportOptions} options export options
 * @param {boolean} tolerateMissingNodes true to leave out a node that the tenant does not have (a plain 404) instead of failing the export; only the validation of journeys sets it, because it reports such a node as a finding and an export written to a file must be complete. Default: false
 * @returns {Promise<SingleTreeExportInterface>} a promise that resolves to an object containing the tree and all its nodes and dependencies
 */
async function exportSingleJourney({
  journeyId,
  options = {
    useStringArrays: true,
    deps: true,
    coords: true,
  },
  tolerateMissingNodes = false,
  state,
}: {
  journeyId: string;
  options?: TreeExportOptions;
  tolerateMissingNodes?: boolean;
  state: State;
}): Promise<SingleTreeExportInterface> {
  debugMessage({
    message: `JourneyOps.exportJourney: start [journey=${journeyId}]`,
    state,
  });
  const exportData = createSingleTreeExportTemplate({ state });
  const errors = [];
  try {
    const treeObject = await getTree({ id: journeyId, state });
    const { useStringArrays, deps, coords } = options;
    const verbose = state.getVerbose();

    if (verbose)
      printMessage({
        message: `- ${treeObject._id}`,
        type: 'info',
        newline: false,
        state,
      });

    // Process tree
    if (verbose) printMessage({ message: '\n  - Flow', newline: false, state });
    exportData.tree = treeObject;
    if (verbose && treeObject.identityResource)
      printMessage({
        message: `\n    - identityResource: ${treeObject.identityResource}`,
        type: 'info',
        newline: false,
        state,
      });
    if (verbose)
      printMessage({
        message: `\n    - Done`,
        newline: false,
        type: 'info',
        state,
      });

    const variables: Record<string, VariableSkeleton> = {};
    const nodePromises = [];
    const scriptPromises = [];
    const customNodePromises = [];
    const emailTemplatePromises = [];
    const innerNodePromises = [];
    const saml2ConfigPromises = [];
    let socialProviderPromise = null;
    let themePromise = null;
    const isPlatformDeployment =
      state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY ||
      state.getDeploymentType() === Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY;
    if (deps && isPlatformDeployment) {
      themePromise = readThemes({ state });
    }

    let allSaml2Providers = null;
    let allCirclesOfTrust = null;
    let filteredSocialProviders = null;
    const themes = [];

    // get all the nodes
    for (const [nodeId, nodeInfo] of Object.entries(treeObject.nodes)) {
      nodePromises.push(
        readNode({
          nodeId,
          nodeType: nodeInfo['nodeType'],
          nodeTypeVersion: nodeInfo['version'] || '1.0',
          state,
        })
      );
      if (!coords) {
        delete nodeInfo['x'];
        delete nodeInfo['y'];
      }
    }
    if (!coords && treeObject.staticNodes) {
      for (const [, nodeInfo] of Object.entries(treeObject.staticNodes)) {
        delete nodeInfo['x'];
        delete nodeInfo['y'];
      }
    }
    if (verbose && nodePromises.length > 0)
      printMessage({ message: '\n  - Nodes:', newline: false, state });
    if (!tolerateMissingNodes) {
      await failWithEveryUnreadNode(
        nodePromises,
        `Error reading ${getCurrentRealmName(state) + ' realm'} nodes`
      );
    }
    const nodeObjects = tolerateMissingNodes
      ? await settleWithoutMissingNodes(nodePromises)
      : await Promise.all(nodePromises);

    // iterate over every node in tree
    for (const nodeObject of nodeObjects) {
      const nodeId: string = nodeObject._id;
      const nodeType: string = nodeObject._type._id;
      if (verbose)
        printMessage({
          message: `\n    - ${nodeId} (${nodeType})`,
          type: 'info',
          newline: false,
          state,
        });
      exportData.nodes[nodeObject._id] = nodeObject;

      // handle script node types
      if (
        deps &&
        hasScriptDependency(nodeObject) &&
        nodeObject.script !== emptyScriptPlaceholder
      ) {
        scriptPromises.push(readScript({ scriptId: nodeObject.script, state }));
      }

      // handle custom node types
      if (
        deps &&
        nodeObject._type?._id &&
        nodeObject._type._id.startsWith('designer-')
      ) {
        customNodePromises.push(
          readCustomNode({
            nodeId: nodeObject._type._id.substring(9) + '-1',
            state,
          })
        );
      }

      // frodo supports email templates in platform deployments
      if (deps && isPlatformDeployment) {
        if (emailTemplateNodes.includes(nodeType)) {
          try {
            const emailTemplate = await readEmailTemplate({
              templateId: await resolveVariable({
                input: nodeObject.emailTemplateName,
                variables,
                state,
              }),
              state,
            });
            emailTemplatePromises.push(emailTemplate);
          } catch (error) {
            error.message = `Error reading email template ${
              nodeObject.emailTemplateName
            }: ${error.response?.data?.message || error.message}`;
            errors.push(error);
          }
        }
      }

      // handle SAML2 node dependencies
      if (deps && nodeType === 'product-Saml2Node') {
        if (!allSaml2Providers) {
          try {
            // a realm that does not offer SAML2 providers has none to export
            allSaml2Providers = await skipWhenNotAvailable({
              run: () => readSaml2ProviderStubs({ state }),
              fallback: [],
              caller: 'JourneyOps.exportJourney',
              what: 'reading the saml2 providers',
              state,
            });
          } catch (error) {
            errors.push(new FrodoError(`Error reading saml2 providers`, error));
          }
        }
        if (!allCirclesOfTrust) {
          try {
            // a realm that does not offer circles of trust has none to export
            allCirclesOfTrust = await skipWhenNotAvailable({
              run: () => readCirclesOfTrust({ state }),
              fallback: [],
              caller: 'JourneyOps.exportJourney',
              what: 'reading the circles of trust',
              state,
            });
          } catch (error) {
            errors.push(
              new FrodoError(`Error reading circles of trust`, error)
            );
          }
        }
        saml2ConfigPromises.push(
          getSaml2NodeDependencies(
            nodeObject,
            allSaml2Providers,
            allCirclesOfTrust,
            state
          )
        );
      }

      // If this is a SocialProviderHandlerNode get each enabled social identity provider.
      if (
        deps &&
        !socialProviderPromise &&
        nodeType.startsWith('SocialProviderHandlerNode')
      ) {
        // a realm that does not offer social identity providers has none to export
        socialProviderPromise = skipWhenNotAvailable({
          run: () => readSocialIdentityProviders({ state }),
          fallback: [],
          caller: 'JourneyOps.exportJourney',
          what: 'reading the social identity providers',
          state,
        });
      }

      // If this is a SelectIdPNode and filteredProviters is not already set to empty array set filteredSocialProviers.
      if (deps && !filteredSocialProviders && nodeType === 'SelectIdPNode') {
        filteredSocialProviders = filteredSocialProviders || [];
        for (const filteredProvider of nodeObject.filteredProviders) {
          if (!filteredSocialProviders.includes(filteredProvider)) {
            filteredSocialProviders.push(filteredProvider);
          }
        }
      }

      // get inner nodes (nodes inside container nodes)
      if (JOURNEY_CONTAINER_NODE_TYPES.includes(nodeType)) {
        for (const innerNode of nodeObject.nodes) {
          debugMessage({
            message: `JourneyOps.exportJourney: reading inner node [node=${innerNode._id}]`,
            state,
          });
          debugMessage({
            message: innerNode,
            state,
          });
          innerNodePromises.push(
            readNode({
              nodeId: innerNode._id,
              nodeType: innerNode.nodeType,
              nodeTypeVersion: innerNode.nodeVersion || '1.0',
              state,
            })
          );
        }
        // frodo supports themes in platform deployments
        if (deps && isPlatformDeployment) {
          let themeId = false;

          if (nodeObject.stage) {
            // see if themeId is part of the stage object
            try {
              themeId = JSON.parse(nodeObject.stage).themeId;
              // eslint-disable-next-line @typescript-eslint/no-unused-vars
            } catch (error) {
              themeId = false;
            }
            // if the page node's themeId is set the "old way" set themeId accordingly
            if (!themeId && nodeObject.stage.indexOf('themeId=') === 0) {
              themeId = nodeObject.stage.split('=')[1];
            }
          }

          if (themeId) {
            if (!themes.includes(themeId)) themes.push(themeId);
          }
        }
      }
    }

    // Process inner nodes
    if (verbose && innerNodePromises.length > 0)
      printMessage({ message: '\n  - Inner nodes:', newline: false, state });
    try {
      const settledPromises = await Promise.allSettled(innerNodePromises);
      for (const settledPromise of settledPromises) {
        if (settledPromise.status === 'fulfilled' && settledPromise.value) {
          const innerNodeObject = settledPromise.value as NodeSkeleton;
          const innerNodeId: string = innerNodeObject._id;
          const innerNodeType: string = innerNodeObject._type._id;
          if (verbose)
            printMessage({
              message: `\n    - ${innerNodeId} (${innerNodeType})`,
              type: 'info',
              newline: false,
              state,
            });
          exportData.innerNodes[innerNodeId] = innerNodeObject;

          // handle script node types
          if (deps && hasScriptDependency(innerNodeObject)) {
            scriptPromises.push(
              readScript({ scriptId: innerNodeObject.script, state })
            );
          }

          // handle custom node types
          if (
            deps &&
            innerNodeObject._type?._id &&
            innerNodeObject._type._id.startsWith('designer-')
          ) {
            customNodePromises.push(
              readCustomNode({
                nodeId: innerNodeObject._type._id.substring(9) + '-1',
                state,
              })
            );
          }

          // frodo supports email templates in platform deployments
          if (deps && isPlatformDeployment) {
            if (emailTemplateNodes.includes(innerNodeType)) {
              try {
                const emailTemplate = await readEmailTemplate({
                  templateId: innerNodeObject.emailTemplateName,
                  state,
                });
                emailTemplatePromises.push(emailTemplate);
              } catch (error) {
                errors.push(
                  new FrodoError(`Error reading email template`, error)
                );
              }
            }
          }

          // handle SAML2 node dependencies
          if (deps && innerNodeType === 'product-Saml2Node') {
            if (!allSaml2Providers) {
              try {
                // a realm that does not offer SAML2 providers has none to export
                allSaml2Providers = await skipWhenNotAvailable({
                  run: () => readSaml2ProviderStubs({ state }),
                  fallback: [],
                  caller: 'JourneyOps.exportJourney',
                  what: 'reading the saml2 providers',
                  state,
                });
              } catch (error) {
                errors.push(
                  new FrodoError(`Error reading saml2 providers`, error)
                );
              }
            }
            if (!allCirclesOfTrust) {
              try {
                // a realm that does not offer circles of trust has none to export
                allCirclesOfTrust = await skipWhenNotAvailable({
                  run: () => readCirclesOfTrust({ state }),
                  fallback: [],
                  caller: 'JourneyOps.exportJourney',
                  what: 'reading the circles of trust',
                  state,
                });
              } catch (error) {
                errors.push(
                  new FrodoError(`Error reading circles of trust`, error)
                );
              }
            }
            saml2ConfigPromises.push(
              getSaml2NodeDependencies(
                innerNodeObject,
                allSaml2Providers,
                allCirclesOfTrust,
                state
              )
            );
          }

          // If this is a SocialProviderHandlerNode get each enabled social identity provider.
          if (
            deps &&
            !socialProviderPromise &&
            innerNodeType.startsWith('SocialProviderHandlerNode')
          ) {
            // a realm that does not offer social identity providers has none to export
            socialProviderPromise = skipWhenNotAvailable({
              run: () => readSocialIdentityProviders({ state }),
              fallback: [],
              caller: 'JourneyOps.exportJourney',
              what: 'reading the social identity providers',
              state,
            });
          }

          // If this is a SelectIdPNode and filteredProviters is not already set to empty array set filteredSocialProviers.
          if (
            deps &&
            !filteredSocialProviders &&
            innerNodeType === 'SelectIdPNode' &&
            innerNodeObject.filteredProviders
          ) {
            filteredSocialProviders = filteredSocialProviders || [];
            for (const filteredProvider of innerNodeObject.filteredProviders) {
              if (!filteredSocialProviders.includes(filteredProvider)) {
                filteredSocialProviders.push(filteredProvider);
              }
            }
          }
        } else if (
          settledPromise.status === 'rejected' &&
          !(tolerateMissingNodes && isNotFoundError(settledPromise.reason))
        ) {
          errors.push(new FrodoError(settledPromise.reason));
        }
      }
    } catch (error) {
      errors.push(
        new FrodoError(
          `Error reading ${getCurrentRealmName(state) + ' realm'} inner nodes`,
          error
        )
      );
    }

    // Process variables
    exportData.variable = variables;
    if (verbose && Object.keys(variables).length > 0) {
      printMessage({
        message: '\n  - Variables:',
        newline: false,
        state,
      });
      for (const variable of Object.values(variables)) {
        printMessage({
          message: `\n    - ${variable._id}`,
          type: 'info',
          newline: false,
          state,
        });
      }
    }

    // Process email templates
    if (verbose && emailTemplatePromises.length > 0)
      printMessage({
        message: '\n  - Email templates:',
        newline: false,
        state,
      });
    try {
      const settledEmailTemplatePromises = await Promise.allSettled(
        emailTemplatePromises
      );
      for (const settledPromise of settledEmailTemplatePromises) {
        if (settledPromise.status === 'fulfilled' && settledPromise.value) {
          if (verbose)
            printMessage({
              message: `\n    - ${settledPromise.value._id.split('/')[1]}${
                settledPromise.value.displayName
                  ? ` (${settledPromise.value.displayName})`
                  : ''
              }`,
              type: 'info',
              newline: false,
              state,
            });
          exportData.emailTemplates[settledPromise.value._id.split('/')[1]] =
            settledPromise.value;
        }
      }
    } catch (error) {
      errors.push(new FrodoError(`Error reading email templates`, error));
    }

    // Process SAML2 providers and circles of trust
    try {
      const saml2NodeDependencies = await Promise.all(saml2ConfigPromises);
      for (const saml2NodeDependency of saml2NodeDependencies) {
        if (saml2NodeDependency) {
          if (verbose)
            printMessage({
              message: '\n  - SAML2 entity providers:',
              newline: false,
              state,
            });
          for (const saml2Entity of saml2NodeDependency.saml2Entities) {
            if (verbose)
              printMessage({
                message: `\n    - ${saml2Entity.entityLocation} ${saml2Entity.entityId}`,
                type: 'info',
                newline: false,
                state,
              });
            exportData.saml2Entities[saml2Entity._id] = saml2Entity;
          }
          if (verbose)
            printMessage({
              message: '\n  - SAML2 circles of trust:',
              newline: false,
              state,
            });
          for (const circleOfTrust of saml2NodeDependency.circlesOfTrust) {
            if (verbose)
              printMessage({
                message: `\n    - ${circleOfTrust._id}`,
                type: 'info',
                newline: false,
                state,
              });
            exportData.circlesOfTrust[circleOfTrust._id] = circleOfTrust;
          }
        }
      }
    } catch (error) {
      errors.push(
        new FrodoError(
          `Error reading ${getCurrentRealmName(state) + ' realm'} saml2 dependencies`,
          error
        )
      );
    }

    // Process socialIdentityProviders
    try {
      const socialProviders = await Promise.resolve(socialProviderPromise);
      if (socialProviders) {
        if (verbose)
          printMessage({
            message: '\n  - OAuth2/OIDC (social) identity providers:',
            newline: false,
            state,
          });
        for (const socialProvider of socialProviders) {
          // If the list of socialIdentityProviders needs to be filtered based on the
          // filteredProviders property of a SelectIdPNode do it here.
          if (
            socialProvider &&
            (!filteredSocialProviders ||
              filteredSocialProviders.length === 0 ||
              filteredSocialProviders.includes(socialProvider._id))
          ) {
            if (verbose)
              printMessage({
                message: `\n    - ${socialProvider._id}`,
                type: 'info',
                newline: false,
                state,
              });
            scriptPromises.push(
              readScript({ scriptId: socialProvider.transform, state })
            );
            exportData.socialIdentityProviders[socialProvider._id] =
              socialProvider;
          }
        }
      }
    } catch (error) {
      errors.push(
        new FrodoError(
          `Error reading ${getCurrentRealmName(state) + ' realm'} social identity providers`,
          error
        )
      );
    }

    // Process scripts
    if (verbose && scriptPromises.length > 0)
      printMessage({ message: '\n  - Scripts:', newline: false, state });
    try {
      const scriptObjects = await Promise.all(scriptPromises);
      const name2uuid: { [key: string]: string } = {};
      for (const scriptObject of scriptObjects) {
        if (scriptObject) {
          if (verbose)
            printMessage({
              message: `\n    - ${scriptObject._id} (${scriptObject.name})`,
              type: 'info',
              newline: false,
              state,
            });
          scriptObject.script = useStringArrays
            ? convertBase64TextToArray(scriptObject.script)
            : // Stringify necessary to export journey scripts in the same format as Ping AIC
              JSON.stringify(decode(scriptObject.script));
          exportData.scripts[scriptObject._id] = scriptObject;

          // handle library scripts
          const scriptNames = getLibraryScriptNames(scriptObject);
          for (const scriptName of scriptNames) {
            if (name2uuid[scriptName] === undefined) {
              const libScriptObject = await readScriptByName({
                scriptName,
                state,
              });
              name2uuid[scriptName] = libScriptObject._id;
              libScriptObject.script = useStringArrays
                ? convertBase64TextToArray(libScriptObject.script as string)
                : // Stringify necessary to export journey scripts in the same format as Ping AIC
                  JSON.stringify(decode(scriptObject.script));
              exportData.scripts[libScriptObject._id] = libScriptObject;
            }
          }
        }
      }
    } catch (error) {
      errors.push(
        new FrodoError(
          `Error reading ${getCurrentRealmName(state) + ' realm'} scripts`,
          error
        )
      );
    }

    // Process custom nodes
    if (verbose && customNodePromises.length > 0)
      printMessage({ message: '\n  - Custom Nodes:', newline: false, state });
    try {
      const customNodeObjects = await Promise.all(customNodePromises);
      for (const customNodeObject of customNodeObjects) {
        if (!customNodeObject) continue;
        if (verbose)
          printMessage({
            message: `\n    - ${customNodeObject._id} (${customNodeObject.displayName})`,
            type: 'info',
            newline: false,
            state,
          });
        if (useStringArrays)
          customNodeObject.script = (customNodeObject.script as string).split(
            '\n'
          );
        if (!exportData.nodeTypes) exportData.nodeTypes = {};
        exportData.nodeTypes[customNodeObject._id] = customNodeObject;
      }
    } catch (error) {
      errors.push(new FrodoError(`Error reading custom nodes`, error));
    }

    // Process themes
    if (themePromise) {
      if (verbose)
        printMessage({ message: '\n  - Themes:', newline: false, state });
      try {
        const themePromiseResults = await Promise.resolve(themePromise);
        for (const themeObject of themePromiseResults) {
          if (
            themeObject &&
            // has the theme been specified by id or name in a page node?
            (themes.includes(themeObject._id) ||
              themes.includes(themeObject.name) ||
              // has this journey been linked to a theme?
              themeObject.linkedTrees?.includes(treeObject._id))
          ) {
            if (verbose)
              printMessage({
                message: `\n    - ${themeObject._id} (${themeObject.name})`,
                type: 'info',
                newline: false,
                state,
              });
            exportData.themes.push(themeObject);
          }
        }
      } catch (error) {
        errors.push(new FrodoError(`Error reading themes`, error));
      }
    }
    if (verbose)
      printMessage({
        message: `\n`,
        type: 'info',
        newline: false,
        state,
      });
  } catch (error) {
    errors.push(error);
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} journey ${journeyId}`,
      errors
    );
  }
  debugMessage({
    message: `JourneyOps.exportJourney: end [journey=${journeyId}]`,
    state,
  });
  return exportData;
}

/**
 * Validate journeys from an export or from the active tenant. Every requested journey is processed: a journey that is missing, blank or unreadable does not stop the others.
 * A node that the tree names and the tenant does not have (a plain 404 when it is read) is a finding of the journey (MISSING_NODE_DEFINITION for a node of the tree, MISSING_INNER_NODE for a node of a Page Node), not a reason to fail it; any other failure to read a node fails the journey.
 * @param {string[]} journeyIds journey names; omit or pass an empty array to validate all journeys
 * @param {MultiTreeExportInterface} journeysExport optional export; when supplied, validation is offline
 * @param {ResultCallback<JourneyValidationFinding[]>} resultCallback Optional callback to process individual results. When given, the outcome of every journey is passed to it as it happens (the findings of the journey, an empty array when there are none, or an error that names the journey) and a failed journey does not throw. Without it, the failed journeys are collected and thrown as one error after all journeys were processed. Failing to list the journeys of the realm, and invalid arguments, always throw.
 * @returns {Promise<JourneyValidationFinding[]>} a promise that resolves to the findings of all journeys that could be validated
 * @throws {FrodoError} If an argument is invalid or the journeys cannot be listed (always), or if one or more journeys cannot be validated and there is no result callback. The error carries one nested error per failed journey, naming it.
 */
export async function validateJourneys({
  journeyIds,
  journeysExport,
  resultCallback,
  state,
}: {
  journeyIds?: string[];
  journeysExport?: MultiTreeExportInterface;
  resultCallback?: ResultCallback<JourneyValidationFinding[]>;
  state: State;
}): Promise<JourneyValidationFinding[]> {
  const findings: JourneyValidationFinding[] = [];
  const errors: FrodoError[] = [];
  // a validated journey goes to the result and to the callback
  const succeed = (journeyFindings: JourneyValidationFinding[]) => {
    findings.push(...journeyFindings);
    if (resultCallback) resultCallback(undefined, journeyFindings);
  };
  // a failure goes to the callback, or is collected to be thrown after every journey was processed
  const fail = (error: FrodoError) => {
    if (resultCallback) resultCallback(error, undefined);
    else errors.push(error);
  };
  const realm = `${getCurrentRealmName(state)} realm`;
  const errorMessage = `Error validating ${realm} journeys`;
  if (
    journeyIds != null &&
    (!Array.isArray(journeyIds) ||
      !journeyIds.every((journeyId) => typeof journeyId === 'string'))
  ) {
    throw new FrodoError(
      errorMessage,
      new Error('journeyIds must be an array of strings')
    );
  }
  if (
    journeysExport !== undefined &&
    (!journeysExport ||
      typeof journeysExport !== 'object' ||
      !journeysExport.trees ||
      typeof journeysExport.trees !== 'object' ||
      Array.isArray(journeysExport.trees))
  ) {
    throw new FrodoError(
      errorMessage,
      new Error(
        'journeysExport must contain a trees map (a multi-journey export); wrap a single-journey export as { trees: { <id>: export } }'
      )
    );
  }
  const requestedIds = journeyIds?.length
    ? [...new Set(journeyIds)]
    : undefined;
  let ids = requestedIds;

  if (!ids && journeysExport) {
    ids = Object.keys(journeysExport.trees);
  } else if (!ids) {
    try {
      ids = [
        ...new Set((await readJourneys({ state })).map((tree) => tree._id)),
      ];
    } catch (error) {
      errors.push(
        error instanceof FrodoError
          ? error
          : new FrodoError(`Error validating ${realm} journeys`, error)
      );
    }
  }

  for (const journeyId of ids || []) {
    const message = `Error validating ${realm} journey '${journeyId}'`;
    if (typeof journeyId !== 'string' || !journeyId.trim()) {
      fail(new FrodoError(message, new Error('Journey ID must not be blank')));
      continue;
    }

    if (journeysExport) {
      const journey = journeysExport.trees[journeyId];
      if (!journey) {
        fail(
          new FrodoError(
            message,
            new Error(`Journey '${journeyId}' not found in supplied export`)
          )
        );
        continue;
      }
      succeed(validateJourneysExport({ trees: { [journeyId]: journey } }));
      continue;
    }

    let journeyFindings: JourneyValidationFinding[];
    let failure: FrodoError;
    try {
      // a node that the tenant does not have is a finding of the validation
      // (MISSING_NODE_DEFINITION, MISSING_INNER_NODE), not a reason to fail
      const journey = await exportSingleJourney({
        journeyId,
        options: { deps: false, useStringArrays: true, coords: false },
        tolerateMissingNodes: true,
        state,
      });
      journeyFindings = validateJourneyReferences(journey);
    } catch (error) {
      failure = new FrodoError(message, error);
    }
    if (failure) fail(failure);
    else succeed(journeyFindings);
  }

  if (errors.length > 0) {
    throw new FrodoError(`Error validating ${realm} journeys`, errors);
  }
  return findings;
}

/**
 * Create export data for a tree/journey with all its nodes and dependencies. The export data can be written to a file as is.
 * @param {string} journeyId journey id/name
 * @param {TreeExportOptions} options export options
 * @returns {Promise<MultiTreeExportInterface>} a promise that resolves to an object containing the tree and any exported dependencies
 */
export async function exportJourney({
  journeyId,
  options = {
    useStringArrays: true,
    deps: true,
    coords: true,
  },
  resolveTreeExport = onlineTreeExportResolver,
  state,
}: {
  journeyId: string;
  options?: TreeExportOptions;
  resolveTreeExport?: TreeExportResolverInterface;
  state: State;
}): Promise<MultiTreeExportInterface> {
  const exportData = await exportSingleJourney({ journeyId, options, state });
  if (!options.deps) {
    const multiTreeExport = createMultiTreeExportTemplate({ state });
    multiTreeExport.trees[journeyId] = stripExportMetadata(exportData);
    reportJourneyFindings(validateJourneysExport(multiTreeExport), state);
    return multiTreeExport;
  }
  const treeDependencyMap = await getTreeDescendents({
    treeExport: exportData,
    resolveTreeExport,
    resolvedTreeIds: [],
    state,
  });
  const dependencyTreeIds = collectTreeDependencyIds(treeDependencyMap).filter(
    (treeId) => treeId !== journeyId
  );
  const multiTreeExport = createMultiTreeExportTemplate({ state });
  for (const dependencyTreeId of dependencyTreeIds) {
    const dependencyExport =
      resolveTreeExport === onlineTreeExportResolver
        ? await exportSingleJourney({
            journeyId: dependencyTreeId,
            options,
            state,
          })
        : await resolveTreeExport(dependencyTreeId, state);
    multiTreeExport.trees[dependencyTreeId] =
      stripExportMetadata(dependencyExport);
  }
  multiTreeExport.trees[journeyId] = stripExportMetadata(exportData);
  reportJourneyFindings(validateJourneysExport(multiTreeExport), state);
  return multiTreeExport;
}

/**
 * Create export data for all trees/journeys with all their nodes and dependencies. The export data can be written to a file as is.
 * @param {TreeExportOptions} options export options
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {Promise<MultiTreeExportInterface>} a promise that resolves to an object containing the trees and all their nodes and dependencies
 */
export async function exportJourneys({
  options = {
    useStringArrays: true,
    deps: true,
    coords: true,
  },
  resultCallback = void 0,
  state,
}: {
  options?: TreeExportOptions;
  resultCallback?: ResultCallback<SingleTreeExportInterface>;
  state: State;
}): Promise<MultiTreeExportInterface> {
  const multiTreeExport = createMultiTreeExportTemplate({ state });
  const trees = await readJourneys({ state });
  const indicatorId = createProgressIndicator({
    total: trees.length,
    message: `Exporting ${getCurrentRealmName(state) + ' realm'} journeys...`,
    state,
  });
  const findings: JourneyValidationFinding[] = [];
  let exportedCount = 0;
  for (const tree of trees) {
    const exportData: SingleTreeExportInterface = await getResult(
      resultCallback,
      `Error exporting the ${getCurrentRealmName(state) + ' realm'} journey ${tree._id}`,
      exportSingleJourney,
      {
        journeyId: tree._id,
        options,
        state,
      }
    );
    if (exportData) {
      findings.push(
        ...validateJourneysExport({ trees: { [tree._id]: exportData } })
      );
      delete exportData.meta;
      multiTreeExport.trees[tree._id] = exportData;
      exportedCount++;
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting ${getCurrentRealmName(state) + ' realm'} journey ${tree._id}`,
        state,
      });
    }
  }
  reportJourneyExportFindings(findings, exportedCount, state);
  stopProgressIndicator({
    id: indicatorId,
    message: `Exported ${
      exportedCount === trees.length
        ? exportedCount
        : `${exportedCount} of ${trees.length}`
    } ${getCurrentRealmName(state) + ' realm'} journeys.`,
    state,
  });
  return multiTreeExport;
}

/**
 * Get all the journeys/trees without all their nodes and dependencies.
 * @returns {Promise<TreeSkeleton[]>} a promise that resolves to an array of journey objects
 */
export async function readJourneys({
  state,
}: {
  state: State;
}): Promise<TreeSkeleton[]> {
  try {
    const { result } = await getTrees({ state });
    result.sort((a, b) => a._id.localeCompare(b._id));
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} journeys`,
      error
    );
  }
}

/** A single journey/node reference to a script, found by {@link findScriptReferences}. */
export type ScriptReference = {
  journeyId: string;
  /** The top-level node id a journey's own node map actually references. */
  nodeId: string;
  nodeType: string;
  nodeDisplayName?: string;
  /**
   * Present when the script-referencing node is nested inside a container
   * node (e.g. a Page Node) rather than being the top-level node itself —
   * this is the inner node's id, distinct from `nodeId` (the container).
   */
  innerNodeId?: string;
};

/**
 * Finds every journey/node in the active realm that references a given
 * script, via two bulk realm-scoped reads (all nodes, all journeys) and an
 * in-memory join — no per-node fetches, so this stays cheap even on realms
 * with many journeys.
 * @param {string} scriptId script id to find references to
 * @returns {Promise<ScriptReference[]>} a promise that resolves to every reference found
 */
export async function findScriptReferences({
  scriptId,
  state,
}: {
  scriptId: string;
  state: State;
}): Promise<ScriptReference[]> {
  try {
    const [nodes, journeys] = await Promise.all([
      readNodes({ state }),
      readJourneys({ state }),
    ]);

    const matchingNodeIds = new Set(
      nodes.filter((node) => node.script === scriptId).map((node) => node._id)
    );
    if (matchingNodeIds.size === 0) {
      return [];
    }

    // Inner nodes (e.g. inside a Page Node) are real node instances too, but
    // a journey's own node map only ever references the container's id, not
    // the inner node's — resolve inner id -> container id so those matches
    // can still be attributed to the right journey.
    const containerByInnerNodeId = new Map<string, string>();
    for (const node of nodes) {
      for (const inner of node.nodes ?? []) {
        containerByInnerNodeId.set(inner._id, node._id);
      }
    }

    const matchesByTopLevelNodeId = new Map<
      string,
      { innerNodeId?: string }[]
    >();
    for (const matchId of matchingNodeIds) {
      const containerId = containerByInnerNodeId.get(matchId);
      const topLevelId = containerId ?? matchId;
      const existing = matchesByTopLevelNodeId.get(topLevelId) ?? [];
      existing.push(containerId ? { innerNodeId: matchId } : {});
      matchesByTopLevelNodeId.set(topLevelId, existing);
    }

    const references: ScriptReference[] = [];
    for (const journey of journeys) {
      for (const [nodeId, nodeRef] of Object.entries(journey.nodes ?? {})) {
        for (const match of matchesByTopLevelNodeId.get(nodeId) ?? []) {
          references.push({
            journeyId: journey._id,
            nodeId,
            nodeType: nodeRef.nodeType,
            nodeDisplayName: nodeRef.displayName,
            ...(match.innerNodeId && { innerNodeId: match.innerNodeId }),
          });
        }
      }
    }
    return references;
  } catch (error) {
    throw new FrodoError(
      `Error finding references to script ${scriptId}`,
      error
    );
  }
}

/**
 * The `source` values of a {@link JourneyReference}, in one place: the key says
 * what the holder is, the value is what a caller reads in the result. A rename
 * of a value is one edit here (and the places that quote it in text).
 */
export const JOURNEY_REFERENCE_SOURCES = {
  journey: 'journey',
  authenticationSettings: 'authentication-settings',
  selfServiceTrees: 'self-service-trees',
  oauth2Provider: 'oauth2-provider',
  oauth2Client: 'oauth2-client',
  saml2Provider: 'saml2-provider',
  aiAgent: 'ai-agent',
  agentGroup: 'agent-group',
  cimdProfile: 'cimd-profile',
  theme: 'theme',
  policy: 'policy',
} as const;

/**
 * How much a holder depends on the journey it names. The words are the ones of
 * the policy import code: a `hard` dependency breaks the holder at run time
 * without the journey, a `soft` dependency does not (the holder works
 * without it). The flag says what happens to the holder, not what Access
 * Management does when the journey is deleted: a `hard` holder is not
 * necessarily protected (see {@link findJourneyReferences} for what was
 * observed).
 */
export type JourneyReferenceDependency = ReferenceDependency;

/**
 * One place that names a journey, found by {@link findJourneyReferences}.
 * `source` says which holder it is; the other fields say where in that holder
 * the name was found (`from` is the Access Management field path), and
 * `dependency` says how much the holder depends on the journey: `hard` means
 * the holder breaks at run time without it, `soft` means the holder works
 * without it (for example a theme that stops being applied to the journey).
 * The flag is a property of the holder and its field, not a check of the
 * tenant. An empty answer is never proof that a journey is unused, see
 * {@link findJourneyReferences}.
 */
export type JourneyReference = {
  dependency: JourneyReferenceDependency;
} & (
  | {
      /** Another journey: one of its nodes names the journey. */
      source: typeof JOURNEY_REFERENCE_SOURCES.journey;
      /** The journey that holds the reference (not the journey that was looked up). */
      journeyId: string;
      /** The top-level node id a journey's own node map actually references. */
      nodeId: string;
      nodeType: string;
      nodeDisplayName?: string;
      /**
       * Present when the node that names the journey is nested inside a
       * container node (e.g. a Page Node) rather than being the top-level node
       * itself: this is the inner node's id, distinct from `nodeId` (the
       * container).
       */
      innerNodeId?: string;
    }
  | {
      /** A realm setting: the default authentication journeys, the self-service journeys or the OAuth2 provider. */
      source:
        | typeof JOURNEY_REFERENCE_SOURCES.authenticationSettings
        | typeof JOURNEY_REFERENCE_SOURCES.selfServiceTrees
        | typeof JOURNEY_REFERENCE_SOURCES.oauth2Provider;
      /** The field of the setting that holds the name, as a dotted path (for example `core.orgConfig`). */
      from: string;
    }
  | {
      /** An object that names the journey in a field of its own. */
      source:
        | typeof JOURNEY_REFERENCE_SOURCES.oauth2Client
        | typeof JOURNEY_REFERENCE_SOURCES.saml2Provider
        | typeof JOURNEY_REFERENCE_SOURCES.aiAgent
        | typeof JOURNEY_REFERENCE_SOURCES.agentGroup
        | typeof JOURNEY_REFERENCE_SOURCES.cimdProfile
        | typeof JOURNEY_REFERENCE_SOURCES.theme;
      /** The id of the object: the client id, the entity id of the provider, the agent, group, profile or theme id. */
      id: string;
      /** The name of the object, where it has one (themes). */
      name?: string;
      /** The field that holds the name, as a dotted path (for example `advancedOAuth2ClientConfig.treeName` or `linkedTrees`). */
      from: string;
      /**
       * Present, and `true`, when the object does not hold the name itself but
       * inherits it (Access Management's `inherited: true`): an agent whose
       * group sets the journey. The group is reported as well when it holds
       * the value.
       */
      inherited?: true;
    }
  | {
      /** A policy with a condition that names the journey. */
      source: typeof JOURNEY_REFERENCE_SOURCES.policy;
      /** The id of the policy. */
      id: string;
      name?: string;
      /** The policy set of the policy (the `applicationName` of Access Management), the same policy id can be in two sets. */
      applicationName: string;
      /** The condition property that holds the name (for example `condition.authenticateToService`); the condition can be nested. */
      from: string;
    }
);

/**
 * How a property holds journey names: `single` is one name, `list` is an array
 * of names, `map` is an object whose values are names (every value counts,
 * whatever its key).
 */
export type JourneyNameShape = 'single' | 'list' | 'map';

/** A field that holds journey names: its dotted path in the holder (this is also the `from` of a result) and its shape. */
export type JourneyReferenceField = { from: string; shape: JourneyNameShape };

/**
 * A node type whose configuration names a journey, and where. Adding a node
 * type that takes a journey name is adding a row to
 * {@link journeyReferenceNodeRows}.
 */
export type JourneyReferenceNodeRow = {
  /** The node type id, for example `InnerTreeEvaluatorNode`. */
  nodeType: string;
  /** The property of the node configuration that holds the name, as a dotted path. */
  property: string;
  shape: JourneyNameShape;
  /** How much a journey that has such a node depends on the journey the node names. */
  dependency: JourneyReferenceDependency;
};

/**
 * The node types that name a journey in their configuration: the only two of
 * the standard and custom node types of a Cloud tenant that have a journey
 * property. These are also the types that the export of a journey treats as
 * dependencies (`treeDependencyNodeTypes`).
 */
export const journeyReferenceNodeRows: readonly JourneyReferenceNodeRow[] = [
  {
    nodeType: 'InnerTreeEvaluatorNode',
    property: 'tree',
    shape: 'single',
    dependency: 'hard',
  },
  {
    nodeType: 'BackChannelInitNode',
    property: 'tree',
    shape: 'single',
    dependency: 'hard',
  },
];

/**
 * A policy condition type that names a journey, and where. Adding a condition
 * type is adding a row to {@link journeyReferencePolicyConditionRows}.
 */
export type JourneyReferencePolicyConditionRow = {
  /** The condition type, for example `AuthenticateToService`. */
  conditionType: string;
  /** The property of the condition that holds the name. */
  property: string;
  shape: JourneyNameShape;
  /** The condition names a journey only when this property of the condition has this value (other values are not journeys). */
  when?: { property: string; equals: string };
  /** How much the policy depends on the journey the condition names. */
  dependency: JourneyReferenceDependency;
};

/**
 * The policy conditions that name a journey. `AuthenticateToService` holds the
 * journey in `authenticateToService`. `Transaction` holds it in
 * `strategySpecifier` only for the strategy `AuthenticateToTreeConditionAdvice`;
 * the other strategies hold a realm, a level or a module there.
 */
export const journeyReferencePolicyConditionRows: readonly JourneyReferencePolicyConditionRow[] =
  [
    {
      conditionType: 'AuthenticateToService',
      property: 'authenticateToService',
      shape: 'single',
      dependency: 'hard',
    },
    {
      conditionType: 'Transaction',
      property: 'strategySpecifier',
      shape: 'single',
      when: {
        property: 'authenticationStrategy',
        equals: 'AuthenticateToTreeConditionAdvice',
      },
      dependency: 'hard',
    },
  ];

/** The placeholder that a journey picker of Access Management shows for "no journey". */
const NO_JOURNEY = '[Empty]';

/**
 * The one normaliser for what a field holds: a plain string, the wrapped form
 * `{ inherited, value }` that agents, groups, profiles and clients read in, or
 * the placeholder for "no journey". Returns the journey name and whether the
 * holder inherits it (`inherited: true` in the wrapped form), or undefined if
 * the field names none.
 */
function normaliseJourneyName(
  value: unknown
): { name: string; inherited: boolean } | undefined {
  let name = value;
  let inherited = false;
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const wrapped = value as { inherited?: unknown; value?: unknown };
    inherited = wrapped.inherited === true;
    name = wrapped.value;
  }
  return typeof name === 'string' && name !== '' && name !== NO_JOURNEY
    ? { name, inherited }
    : undefined;
}

/**
 * The journey names that a field of a holder names, each with the path of the
 * field it was found in (for a `map`, the path of the value: `path.key`).
 * Anything that is not a name (a missing field, a number, an array where a
 * string is expected, the placeholder) is skipped.
 */
function readJourneyNames(
  holder: unknown,
  path: string,
  shape: JourneyNameShape
): { from: string; name: string; inherited: boolean }[] {
  let value: unknown = holder;
  for (const key of path.split('.')) {
    if (value === null || typeof value !== 'object') return [];
    value = (value as Record<string, unknown>)[key];
  }
  let entries: [string, unknown][] = [];
  if (shape === 'single') {
    entries = [[path, value]];
  } else if (shape === 'list') {
    entries = Array.isArray(value) ? value.map((item) => [path, item]) : [];
  } else if (
    shape === 'map' &&
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value)
  ) {
    entries = Object.entries(value).map(([key, item]) => [
      `${path}.${key}`,
      item,
    ]);
  }
  return entries.flatMap(([from, item]) => {
    const named = normaliseJourneyName(item);
    return named === undefined ? [] : [{ from, ...named }];
  });
}

/**
 * The fields of a holder that name a journey, as their paths, in the order of
 * the fields, each once, with whether the holder only inherits the name there
 * (it does if every entry of that path that names the journey is inherited).
 */
function findNamingFields(
  holder: unknown,
  fields: readonly JourneyReferenceField[],
  journeyId: string
): { from: string; inherited: boolean }[] {
  const found = new Map<string, boolean>();
  for (const field of fields) {
    for (const entry of readJourneyNames(holder, field.from, field.shape)) {
      if (entry.name === journeyId) {
        found.set(
          entry.from,
          (found.get(entry.from) ?? true) && entry.inherited
        );
      }
    }
  }
  return [...found].map(([from, inherited]) => ({ from, inherited }));
}

/** The data of the one set of reads that feeds the join: one entry per source. */
export type JourneyReferenceReads = ReferenceReads<JourneyReference['source']>;

/**
 * One source of {@link findJourneyReferences}: what is read, and how the
 * references to one journey are found in it (the shared row of the reference
 * lookups, see `internal/ReferenceLookup.ts`).
 */
export type JourneyReferenceSource = ReferenceSource<
  JourneyReference['source'],
  JourneyReference
>;

/** Make a source row from typed reader and matcher. */
function defineReferenceSource<T>(row: {
  source: JourneyReference['source'];
  label: string;
  appliesTo?: (state: State) => boolean;
  read: (state: State) => Promise<T>;
  find: (data: T, journeyId: string) => JourneyReference[];
}): JourneyReferenceSource {
  return defineSource<JourneyReference['source'], JourneyReference, T>(row);
}

/**
 * A source that reads one realm setting: its row says which fields hold a
 * journey name. Adding a field is a row entry, adding a setting is a row and a
 * reader.
 */
export function defineSettingSource<T>(row: {
  source:
    | typeof JOURNEY_REFERENCE_SOURCES.authenticationSettings
    | typeof JOURNEY_REFERENCE_SOURCES.selfServiceTrees
    | typeof JOURNEY_REFERENCE_SOURCES.oauth2Provider;
  label: string;
  read: (state: State) => Promise<T>;
  fields: readonly JourneyReferenceField[];
  /** How much the realm depends on the journeys these fields name. */
  dependency: JourneyReferenceDependency;
}): JourneyReferenceSource {
  return defineReferenceSource<T>({
    source: row.source,
    label: row.label,
    read: row.read,
    find: (setting, journeyId) =>
      findNamingFields(setting, row.fields, journeyId).map(({ from }) => ({
        source: row.source,
        dependency: row.dependency,
        from,
      })),
  });
}

const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);

/**
 * A source that reads a list of objects (clients, providers, agents, themes):
 * its row says how to read them, which field is their id and which fields hold
 * a journey name. Adding an object type is a row and a reader.
 */
export function defineHolderSource<T>(row: {
  source:
    | typeof JOURNEY_REFERENCE_SOURCES.oauth2Client
    | typeof JOURNEY_REFERENCE_SOURCES.saml2Provider
    | typeof JOURNEY_REFERENCE_SOURCES.aiAgent
    | typeof JOURNEY_REFERENCE_SOURCES.agentGroup
    | typeof JOURNEY_REFERENCE_SOURCES.cimdProfile
    | typeof JOURNEY_REFERENCE_SOURCES.theme;
  label: string;
  appliesTo?: (state: State) => boolean;
  read: (state: State) => Promise<T[]>;
  idOf: (holder: T) => string;
  nameOf?: (holder: T) => string | undefined;
  fields: readonly JourneyReferenceField[];
  /** How much such an object depends on the journey it names. */
  dependency: JourneyReferenceDependency;
}): JourneyReferenceSource {
  return defineReferenceSource<T[]>({
    source: row.source,
    label: row.label,
    appliesTo: row.appliesTo,
    read: row.read,
    find: (holders, journeyId) =>
      holders
        .flatMap((holder) =>
          findNamingFields(holder, row.fields, journeyId).map(
            ({ from, inherited }) => {
              const name = row.nameOf?.(holder);
              return {
                source: row.source,
                dependency: row.dependency,
                id: row.idOf(holder),
                ...(name !== undefined && { name }),
                from,
                ...(inherited && { inherited: true as const }),
              };
            }
          )
        )
        .sort(byId),
  });
}

type JourneyNodeEdge = {
  /** The journey that the node names. */
  namedJourneyId: string;
  /** The reference to report, if the journey that is looked up is the named one. */
  reference: Extract<
    JourneyReference,
    { source: typeof JOURNEY_REFERENCE_SOURCES.journey }
  >;
};

/**
 * Every (journey, node, named journey) edge of the realm. Pure: it joins the
 * node map of each journey to the node configurations by node id, so a node
 * that no journey references is ignored, and it looks inside container nodes
 * (a Page Node lists its inner nodes) the way `findScriptReferences` does,
 * reporting the top-level node together with the inner node. Which node types
 * and properties name a journey is in `rows`.
 */
function collectJourneyNodeEdges({
  journeys,
  nodes,
  rows,
}: {
  journeys: TreeSkeleton[];
  nodes: NodeSkeleton[];
  rows: readonly JourneyReferenceNodeRow[];
}): JourneyNodeEdge[] {
  const configById = new Map<string, NodeSkeleton>();
  for (const node of nodes) configById.set(node._id, node);
  // one edge per holder and name; if two rows name the same one, hard wins
  const edgeByKey = new Map<string, JourneyNodeEdge>();
  for (const journey of journeys) {
    for (const [nodeId, nodeRef] of Object.entries(journey.nodes ?? {})) {
      const config = configById.get(nodeId);
      // the node itself, then the nodes inside it if it is a container
      const holders: { id: string; type?: string; innerNodeId?: string }[] = [
        { id: nodeId, type: nodeRef.nodeType },
        ...(config?.nodes ?? []).map((inner) => ({
          id: inner._id,
          type: inner.nodeType,
          innerNodeId: inner._id,
        })),
      ];
      for (const holder of holders) {
        const holderConfig = configById.get(holder.id);
        const holderType = holder.type ?? holderConfig?._type?._id;
        for (const row of rows) {
          if (row.nodeType !== holderType) continue;
          for (const { name: namedJourneyId } of readJourneyNames(
            holderConfig,
            row.property,
            row.shape
          )) {
            const key = JSON.stringify([
              journey._id,
              nodeId,
              holder.innerNodeId,
              namedJourneyId,
            ]);
            const known = edgeByKey.get(key);
            if (known) {
              if (row.dependency === 'hard') {
                known.reference.dependency = 'hard';
              }
              continue;
            }
            edgeByKey.set(key, {
              namedJourneyId,
              reference: {
                source: JOURNEY_REFERENCE_SOURCES.journey,
                dependency: row.dependency,
                journeyId: journey._id,
                nodeId,
                nodeType: nodeRef.nodeType,
                nodeDisplayName: nodeRef.displayName,
                ...(holder.innerNodeId && { innerNodeId: holder.innerNodeId }),
              },
            });
          }
        }
      }
    }
  }
  return [...edgeByKey.values()].sort(
    (a, b) =>
      a.reference.journeyId.localeCompare(b.reference.journeyId) ||
      a.reference.nodeId.localeCompare(b.reference.nodeId) ||
      (a.reference.innerNodeId ?? '').localeCompare(
        b.reference.innerNodeId ?? ''
      )
  );
}

/**
 * Read the journeys and the nodes. The bulk node read asks for one version of
 * every node type and does not return every node (some versions are missing),
 * so a node of a type that names a journey that a journey references and the
 * bulk read lacks is read by its id, and so is such a node inside a container
 * node (a Page Node) that the bulk read returned. If such a node cannot be
 * read the source fails (one nested error per node): a node that cannot be
 * read is never skipped, because it could be the one that names the journey.
 * The limit: if the bulk read lacks the container node itself, the nodes inside
 * it are not known and are not read.
 */
async function readJourneysAndNodes({ state }: { state: State }): Promise<{
  journeys: TreeSkeleton[];
  nodes: NodeSkeleton[];
}> {
  const [journeys, nodes] = await Promise.all([
    readJourneys({ state }),
    readNodes({ state }),
  ]);
  const read = new Map(nodes.map((node) => [node._id, node]));
  const namesJourney = (nodeType: string) =>
    journeyReferenceNodeRows.some((row) => row.nodeType === nodeType);
  const lacking = new Map<
    string,
    { journeyId: string; nodeType: string; version: string }
  >();
  for (const journey of journeys) {
    for (const [nodeId, nodeRef] of Object.entries(journey.nodes ?? {})) {
      if (
        !read.has(nodeId) &&
        !lacking.has(nodeId) &&
        namesJourney(nodeRef.nodeType)
      ) {
        lacking.set(nodeId, {
          journeyId: journey._id,
          nodeType: nodeRef.nodeType,
          version: nodeRef['version'] || '1.0',
        });
      }
      // the nodes inside a container that was read (a Page Node) are the same
      for (const inner of read.get(nodeId)?.nodes ?? []) {
        if (
          !read.has(inner._id) &&
          !lacking.has(inner._id) &&
          namesJourney(inner.nodeType)
        ) {
          lacking.set(inner._id, {
            journeyId: journey._id,
            nodeType: inner.nodeType,
            version: inner['nodeVersion'] || inner['version'] || '1.0',
          });
        }
      }
    }
  }
  const ids = [...lacking.keys()];
  const settled = await Promise.allSettled(
    ids.map(async (nodeId) =>
      readNode({
        nodeId,
        nodeType: lacking.get(nodeId).nodeType,
        nodeTypeVersion: lacking.get(nodeId).version,
        state,
      })
    )
  );
  const errors: FrodoError[] = [];
  const found: NodeSkeleton[] = [];
  settled.forEach((result, index) => {
    const { journeyId, nodeType } = lacking.get(ids[index]);
    if (result.status === 'fulfilled') {
      found.push(result.value);
    } else {
      errors.push(
        new FrodoError(
          `Error reading ${nodeType} node ${ids[index]} of journey ${journeyId}`,
          result.reason
        )
      );
    }
  });
  if (errors.length > 0) {
    throw new FrodoError(
      `Error reading the nodes that the bulk node read lacks: ${errors.map((error) => error.message).join('; ')}`,
      errors
    );
  }
  return { journeys, nodes: [...nodes, ...found] };
}

/** A SAML service provider as read, with the entity id of its stub. */
type Saml2ServiceProvider = { entityId: string; [key: string]: unknown };

/**
 * Read the profiles of every SAML service provider. The list of providers is
 * read once; only the entities whose roles include `serviceProvider` are read
 * one by one (a provider that is only an identity provider names no journey).
 * A provider that cannot be read fails the source.
 */
async function readSaml2ServiceProviders({
  state,
}: {
  state: State;
}): Promise<Saml2ServiceProvider[]> {
  const stubs = await readSaml2ProviderStubs({ state });
  const serviceProviders = stubs.filter((stub) =>
    stub.roles?.includes('serviceProvider')
  );
  const settled = await Promise.allSettled(
    serviceProviders.map(async (stub) =>
      getProvider({
        location: stub.location,
        entityId64: stub._id,
        state,
      })
    )
  );
  const errors: FrodoError[] = [];
  const providers: Saml2ServiceProvider[] = [];
  settled.forEach((result, index) => {
    const { entityId } = serviceProviders[index];
    if (result.status === 'fulfilled') {
      providers.push({ ...(result.value as object), entityId });
    } else {
      errors.push(
        new FrodoError(
          `Error reading saml2 provider ${entityId}`,
          result.reason
        )
      );
    }
  });
  if (errors.length > 0) {
    throw new FrodoError(
      `Error reading the saml2 service providers: ${errors.map((error) => error.message).join('; ')}`,
      errors
    );
  }
  return providers;
}

/**
 * Read all policies of the realm. The answer is one list: if Access Management
 * says that more policies remain than the list holds (a paged answer), the
 * source fails, because a policy that was not read could be the one that names
 * the journey.
 */
async function readAllPolicies({
  state,
}: {
  state: State;
}): Promise<PolicySkeleton[]> {
  let answer: {
    result?: PolicySkeleton[];
    pagedResultsCookie?: string | null;
    remainingPagedResults?: number;
  };
  try {
    answer = await getPolicies({ state });
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} policies`,
      error
    );
  }
  if (answer?.pagedResultsCookie || Number(answer?.remainingPagedResults) > 0) {
    throw new FrodoError(
      `The list of ${getCurrentRealmName(state) + ' realm'} policies is paged and only the first page was read, ${answer.remainingPagedResults} more remain`
    );
  }
  return answer?.result ?? [];
}

/**
 * The conditions of a policy that name a journey: the `from` path of the
 * property that holds the name, with the dependency of its row (if two rows
 * give the same path, hard wins).
 */
function findPolicyConditionFields(
  policy: PolicySkeleton,
  journeyId: string
): Map<string, JourneyReferenceDependency> {
  const found = new Map<string, JourneyReferenceDependency>();
  forEachLeafCondition(policy.condition, (leaf: PolicyCondition) => {
    for (const row of journeyReferencePolicyConditionRows) {
      if (leaf.type !== row.conditionType) continue;
      if (
        row.when &&
        (leaf as Record<string, unknown>)[row.when.property] !== row.when.equals
      ) {
        continue;
      }
      if (
        readJourneyNames(leaf, row.property, row.shape).some(
          (entry) => entry.name === journeyId
        )
      ) {
        const from = `condition.${row.property}`;
        if (found.get(from) !== 'hard') found.set(from, row.dependency);
      }
    }
  });
  return found;
}

const isPlatformDeployment = (state: State) =>
  state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY ||
  state.getDeploymentType() === Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY;

/**
 * Every source that findJourneyReferences reads, in the order of the result
 * (the first holds the journeys). Adding a realm setting that names a journey
 * is a row here plus its reader; adding a node type that names a journey is a
 * row of {@link journeyReferenceNodeRows}, a policy condition a row of
 * {@link journeyReferencePolicyConditionRows}.
 */
const journeyReferenceSources: readonly JourneyReferenceSource[] = [
  defineReferenceSource<{ journeys: TreeSkeleton[]; nodes: NodeSkeleton[] }>({
    source: JOURNEY_REFERENCE_SOURCES.journey,
    label: 'journeys and their nodes',
    read: async (state) => readJourneysAndNodes({ state }),
    find: ({ journeys, nodes }, journeyId) =>
      collectJourneyNodeEdges({
        journeys,
        nodes,
        rows: journeyReferenceNodeRows,
      })
        // a journey that names itself is not a reference to be told about
        .filter(
          (edge) =>
            edge.namedJourneyId === journeyId &&
            edge.reference.journeyId !== journeyId
        )
        .map((edge) => edge.reference),
  }),
  defineSettingSource({
    source: JOURNEY_REFERENCE_SOURCES.authenticationSettings,
    dependency: 'hard',
    label: 'authentication settings',
    read: async (state) =>
      readAuthenticationSettings({ globalConfig: false, state }),
    fields: [
      { from: 'core.orgConfig', shape: 'single' },
      { from: 'core.adminAuthModule', shape: 'single' },
    ],
  }),
  defineSettingSource({
    source: JOURNEY_REFERENCE_SOURCES.selfServiceTrees,
    dependency: 'hard',
    label: 'self-service journey settings',
    read: async (state) => {
      try {
        return await getService({
          serviceId: 'selfServiceTrees',
          globalConfig: false,
          state,
        });
      } catch (error) {
        // the service is not configured in this realm
        if (isNotFoundError(error)) return null;
        throw error;
      }
    },
    // every value of the map: the four flows and any key added by hand
    fields: [{ from: 'treeMapping', shape: 'map' }],
  }),
  defineSettingSource({
    source: JOURNEY_REFERENCE_SOURCES.oauth2Provider,
    dependency: 'hard',
    label: 'OAuth2 provider settings',
    read: async (state) => readOAuth2Provider({ state }),
    fields: [
      {
        from: 'advancedOAuth2Config.passwordGrantAuthService',
        shape: 'single',
      },
    ],
  }),
  defineHolderSource({
    source: JOURNEY_REFERENCE_SOURCES.oauth2Client,
    dependency: 'hard',
    label: 'OAuth2 clients',
    read: async (state) => readOAuth2Clients({ state }),
    idOf: (client) => client._id,
    fields: [{ from: 'advancedOAuth2ClientConfig.treeName', shape: 'single' }],
  }),
  defineHolderSource({
    source: JOURNEY_REFERENCE_SOURCES.saml2Provider,
    dependency: 'hard',
    label: 'SAML service providers',
    read: async (state) => readSaml2ServiceProviders({ state }),
    idOf: (provider) => provider.entityId,
    fields: [
      // remote service provider
      {
        from: 'serviceProvider.advanced.treeConfiguration.treeName',
        shape: 'single',
      },
      // hosted service provider
      {
        from: 'serviceProvider.assertionProcessing.redirectTreeConfiguration.redirectTreeName',
        shape: 'single',
      },
    ],
  }),
  defineHolderSource({
    source: JOURNEY_REFERENCE_SOURCES.aiAgent,
    dependency: 'hard',
    label: 'AI agents',
    read: async (state) =>
      (await isAgentTypeOffered({ agentType: 'AIAgent', state }))
        ? readAIAgents({ includeAgentIdentity: false, state })
        : [],
    idOf: (agent) => agent._id,
    fields: [{ from: 'advancedOAuth2ClientConfig.treeName', shape: 'single' }],
  }),
  defineHolderSource({
    source: JOURNEY_REFERENCE_SOURCES.agentGroup,
    dependency: 'hard',
    label: 'agent groups',
    read: async (state) => {
      try {
        return await readAgentGroups({ state });
      } catch (error) {
        // the realm has no agent groups
        if (isNotFoundError(error)) return [];
        throw error;
      }
    },
    idOf: (group) => group._id,
    fields: [{ from: 'advancedOAuth2ClientConfig.treeName', shape: 'single' }],
  }),
  defineHolderSource({
    source: JOURNEY_REFERENCE_SOURCES.cimdProfile,
    dependency: 'hard',
    label: 'CIMD profiles',
    read: async (state) => readCIMDProfiles({ state }),
    idOf: (profile) => profile._id,
    fields: [{ from: 'advancedOAuth2ClientConfig.treeName', shape: 'single' }],
  }),
  defineHolderSource({
    source: JOURNEY_REFERENCE_SOURCES.theme,
    dependency: 'soft',
    label: 'themes',
    appliesTo: isPlatformDeployment,
    read: async (state) => readThemes({ state }),
    idOf: (theme) => theme._id,
    nameOf: (theme) => theme.name,
    fields: [{ from: 'linkedTrees', shape: 'list' }],
  }),
  defineReferenceSource<PolicySkeleton[]>({
    source: JOURNEY_REFERENCE_SOURCES.policy,
    label: 'policies',
    read: async (state) => readAllPolicies({ state }),
    find: (policies, journeyId) =>
      policies
        .flatMap((policy) =>
          [...findPolicyConditionFields(policy, journeyId)].map(
            ([from, dependency]) => ({
              source: JOURNEY_REFERENCE_SOURCES.policy,
              dependency,
              id: policy._id,
              name: policy.name,
              applicationName: policy.applicationName,
              from,
            })
          )
        )
        .sort(byId),
  }),
];

/**
 * The pure join of {@link findJourneyReferences}: the references to a journey
 * in one set of reads. Nothing is read here, so the same reads can answer any
 * number of journeys. A source that has no entry in `reads` (for example the
 * themes on a deployment that has none) yields no reference.
 * @param {JourneyReferenceReads} reads what every source returned, keyed by source
 * @param {string} journeyId journey id/name
 * @returns {JourneyReference[]} every reference found, in the order of the sources
 */
export function joinJourneyReferences(
  reads: JourneyReferenceReads,
  journeyId: string
): JourneyReference[] {
  return joinReferences(journeyReferenceSources, reads, journeyId);
}

/**
 * Finds everything in the active realm that still names a journey. Every
 * source is read once, together, and the answer is joined in memory. See the
 * facade method for the sources and for what an empty answer does and does not
 * mean.
 *
 * Fails closed: if any source cannot be read, every source is still
 * attempted, then one error is thrown that nests one error per source that
 * failed. A source that is not there (no OAuth2 provider, no self-service
 * settings, an agent type or a setting that the realm does not offer) is none,
 * not a failure.
 * @param {string} journeyId journey id/name
 * @returns {Promise<JourneyReference[]>} a promise that resolves to every reference found
 */
export async function findJourneyReferences({
  journeyId,
  state,
}: {
  journeyId: string;
  state: State;
}): Promise<JourneyReference[]> {
  const realm = getCurrentRealmName(state) + ' realm';
  if (typeof journeyId !== 'string' || journeyId.trim() === '') {
    // an empty name matches nothing, which would read as "unused"
    throw new FrodoError(
      `Error finding references to a journey in the ${realm}: the journey id is empty`
    );
  }
  return findReferencesInSources({
    sources: journeyReferenceSources,
    state,
    id: journeyId,
    failure: `Error finding references to ${realm} journey ${journeyId}`,
  });
}

/**
 * Count all journeys/trees in the active realm.
 * @returns {Promise<number>} exact count when supported by the backing API
 */
export async function countJourneys({
  state,
}: {
  state: State;
}): Promise<number> {
  try {
    const total = await getTreesCount({ state });
    return total;
  } catch (error) {
    throw new FrodoError(
      `Error counting ${getCurrentRealmName(state) + ' realm'} journeys`,
      error
    );
  }
}

/**
 * Get a journey/tree without all its nodes and dependencies.
 * @param {string} journeyId journey id/name
 * @returns {Promise<TreeSkeleton>} a promise that resolves to a journey object
 */
export async function readJourney({
  journeyId,
  state,
}: {
  journeyId: string;
  state: State;
}): Promise<TreeSkeleton> {
  try {
    const response = await getTree({ id: journeyId, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} journey ${journeyId}`,
      error
    );
  }
}

/**
 * Create journey without dependencies.
 * @param {string} journeyId journey id/name
 * @returns {Promise<TreeSkeleton>} a promise that resolves to a journey object
 */
export async function createJourney({
  journeyId,
  journeyData,
  state,
}: {
  journeyId: string;
  journeyData: TreeSkeleton;
  state: State;
}): Promise<TreeSkeleton> {
  debugMessage({ message: `JourneyOps.createJourney: start`, state });
  try {
    await readJourney({ journeyId, state });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw new FrodoError(
        `Error checking if ${getCurrentRealmName(state) + ' realm'} journey ${journeyId} already exists`,
        error
      );
    }
    try {
      const result = await putTree({
        treeId: journeyId,
        treeData: journeyData,
        state,
      });
      debugMessage({ message: `JourneyOps.createJourney: end`, state });
      return result;
    } catch (error) {
      throw new FrodoError(
        `Error creating ${getCurrentRealmName(state) + ' realm'} journey ${journeyId}`,
        error
      );
    }
  }
  throw new FrodoError(
    `${getCurrentRealmName(state) + ' realm'} journey ${journeyId} already exists!`
  );
}

/**
 * Update or create journey without dependencies.
 * @param {string} journeyId journey id/name
 * @returns {Promise<TreeSkeleton>} a promise that resolves to a journey object
 */
export async function updateJourney({
  journeyId,
  journeyData,
  state,
}: {
  journeyId: string;
  journeyData: TreeSkeleton;
  state: State;
}): Promise<TreeSkeleton> {
  try {
    const response = await putTree({
      treeId: journeyId,
      treeData: journeyData,
      state,
    });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} journey ${journeyId}`,
      error
    );
  }
}

/**
 * Import a tree with all dependencies from a `SingleTreeExportInterface` object (typically read from a file). When the
 * server refuses a node, an inner node or the tree with "Invalid attribute specified." and names the attributes it
 * accepts, the other attributes are left out of the object (the `_id` stays), and it is sent once more. A list that
 * names no attribute (an empty list), or that is not a list of names, is not used: nothing is left out, the object is
 * not sent a second time, and the error of the first request is the cause of the error of the import. The same holds
 * for a list that names none of the attributes of the object except its `_id`, `_type` and `_rev`: the object would be
 * sent with nothing of what the caller gave.
 * @param {SingleTreeExportInterface} importData tree object containing tree and all its dependencies
 * @param {TreeImportOptions} options import options
 * @returns {Promise<TreeSkeleton>} a promise that resolves to true if no errors occurred during import
 */
export async function importJourney({
  importData,
  options,
  state,
}: {
  importData: SingleTreeExportInterface;
  options: TreeImportOptions;
  state: State;
}): Promise<TreeSkeleton> {
  let response = null;
  const errors = [];

  if (options.validate !== false) {
    const validationFindings = validateJourneysExport({
      trees: { [importData.tree._id]: importData },
    });
    reportJourneyFindings(
      validationFindings.filter((finding) => finding.severity === 'warning'),
      state
    );
    assertNoJourneyErrors(validationFindings, state);
  }

  try {
    const { reUuid, deps } = options;
    const verbose = state.getVerbose();
    if (verbose)
      printMessage({
        message: `- ${importData.tree._id}\n`,
        type: 'info',
        newline: false,
        state,
      });
    let newUuid = '';
    const uuidMap: { [k: string]: string } = {};
    const treeId = importData.tree._id;

    // Process variables
    if (
      deps &&
      importData.variable &&
      Object.entries(importData.variable).length > 0
    ) {
      if (verbose)
        printMessage({ message: '  - Variables:', newline: false, state });
      for (const [variableId, variableObject] of Object.entries(
        importData.variable
      )) {
        if (verbose)
          printMessage({
            message: `\n    - ${variableId}`,
            type: 'info',
            newline: false,
            state,
          });
        try {
          await updateVariable({
            variableId,
            value: variableObject.value,
            description: variableObject.description,
            expressionType: variableObject.expressionType,
            state,
          });
        } catch (error) {
          errors.push(
            new FrodoError(
              `Error importing variable ${variableId} referenced by journey ${treeId}`,
              error
            )
          );
        }
        if (verbose) printMessage({ message: '', state });
      }
    }

    // Process scripts
    if (
      deps &&
      importData.scripts &&
      Object.entries(importData.scripts).length > 0
    ) {
      if (verbose)
        printMessage({ message: '  - Scripts:', newline: false, state });
      for (const [scriptId, scriptObject] of Object.entries(
        importData.scripts
      )) {
        if (verbose)
          printMessage({
            message: `\n    - ${scriptId} (${scriptObject['name']})`,
            type: 'info',
            newline: false,
            state,
          });
        // is the script stored as an array of strings or just b64 blob?
        if (Array.isArray(scriptObject['script'])) {
          scriptObject['script'] = convertTextArrayToBase64(
            scriptObject['script']
          );
        } else if (
          // a source that is encrypted and could not be opened is no text of a script
          !isUnopened(scriptObject['script']) &&
          !isBase64Encoded(scriptObject['script'])
        ) {
          // JSON.parse is necessary to import scripts, otherwise it imports them as a single string
          try {
            scriptObject['script'] = encode(JSON.parse(scriptObject['script']));
          } catch (error) {
            // the text of the script is part of data whose placeholders were filled, so it can hold a value that a placeholder stands
            // for, and the error of the parser quotes a window of the text: only the position is kept
            throw new FrodoError(
              `Error importing ${getCurrentRealmName(state) + ' realm'} script ${scriptObject['name']} (${scriptId}) in journey ${treeId}`,
              notJson(error)
            );
          }
        }
        try {
          await updateScript({ scriptId, scriptData: scriptObject, state });
        } catch (error) {
          errors.push(
            new FrodoError(
              `Error importing ${getCurrentRealmName(state) + ' realm'} script ${scriptObject['name']} (${scriptId}) in journey ${treeId}`,
              error
            )
          );
        }
        if (verbose) printMessage({ message: '', state });
      }
    }

    // Process custom nodes
    if (
      deps &&
      importData.nodeTypes &&
      Object.entries(importData.nodeTypes).length > 0
    ) {
      if (verbose)
        printMessage({ message: '\n  - Custom Nodes:', newline: false, state });
      await importCustomNodes({
        importData: importData as CustomNodeExportInterface,
        options: {
          reUuid: false,
          wait: true,
        },
        resultCallback: (err, node) => {
          // a node that failed is not passed on: the error names it
          if (verbose && node)
            printMessage({
              message: `\n    - ${node['serviceName']} (${node['displayName']})`,
              type: 'info',
              newline: false,
              state,
            });
          if (err) errors.push(err);
        },
        state,
      });
    }

    // Process email templates
    if (
      deps &&
      importData.emailTemplates &&
      Object.entries(importData.emailTemplates).length > 0
    ) {
      if (verbose)
        printMessage({
          message: '\n  - Email templates:',
          newline: false,
          state,
        });
      for (const [templateId, templateData] of Object.entries(
        importData.emailTemplates
      )) {
        if (verbose)
          printMessage({
            message: `\n    - ${templateId}`,
            type: 'info',
            newline: false,
            state,
          });
        try {
          await updateEmailTemplate({ templateId, templateData, state });
        } catch (error) {
          errors.push(new FrodoError(`Error importing email templates`, error));
        }
        if (verbose) printMessage({ message: '', state });
      }
    }

    // Process themes
    if (deps && importData.themes && importData.themes.length > 0) {
      if (verbose)
        printMessage({ message: '\n  - Themes:', newline: false, state });
      const themes: Record<string, ThemeSkeleton> = {};
      for (const theme of importData.themes) {
        if (verbose)
          printMessage({
            message: `\n    - ${theme['_id']} (${theme['name']})`,
            type: 'info',
            newline: false,
            state,
          });
        themes[theme['_id']] = theme;
      }
      try {
        await updateThemes({ themeMap: themes, state });
      } catch (error) {
        errors.push(
          new FrodoError(
            `Error importing ${getCurrentRealmName(state) + ' realm'} themes`,
            error
          )
        );
      }
    }

    // Process social providers
    if (
      deps &&
      importData.socialIdentityProviders &&
      Object.entries(importData.socialIdentityProviders).length > 0
    ) {
      if (verbose)
        printMessage({
          message: '\n  - OAuth2/OIDC (social) identity providers:',
          newline: false,
          state,
        });
      for (const [providerId, providerData] of Object.entries(
        importData.socialIdentityProviders
      )) {
        if (verbose)
          printMessage({
            message: `\n    - ${providerId}`,
            type: 'info',
            newline: false,
            state,
          });
        const providerType = providerData['_type']['_id'] + '';
        try {
          await createSocialIdentityProvider({
            providerType,
            providerId,
            providerData,
            errorIfExists: false,
            state,
          });
        } catch (error) {
          errors.push(
            new FrodoError(
              `Error importing ${getCurrentRealmName(state) + ' realm'} provider ${providerId} in journey ${treeId}`,
              error
            )
          );
        }
      }
    }

    // Process saml providers
    if (
      deps &&
      importData.saml2Entities &&
      Object.entries(importData.saml2Entities).length > 0
    ) {
      if (verbose)
        printMessage({
          message: '\n  - SAML2 entity providers:',
          newline: false,
          state,
        });
      for (const [, providerData] of Object.entries(importData.saml2Entities)) {
        delete providerData['_rev'];
        const entityId = providerData['entityId'];
        const entityLocation = providerData['entityLocation'];
        if (verbose)
          printMessage({
            message: `\n    - ${entityLocation} ${entityId}`,
            type: 'info',
            newline: false,
            state,
          });
        let metaData = null;
        if (entityLocation === 'remote') {
          if (Array.isArray(providerData['base64EntityXML'])) {
            metaData = convertTextArrayToBase64Url(
              providerData['base64EntityXML']
            );
          } else {
            metaData = providerData['base64EntityXML'];
          }
        }
        delete providerData['entityLocation'];
        delete providerData['base64EntityXML'];
        // create the provider if it doesn't already exist, or just update it
        if (
          (
            await queryProviderStubs({
              filter: `entityId eq '${escapeFilterValue(entityId, "'")}'`,
              fields: ['location'],
              state,
            })
          ).resultCount === 0
        ) {
          try {
            // the server creates the provider of the metadata: it has to be the provider of the data
            if (entityLocation === 'remote' && metaData) {
              assertMetadataNamesEntity(metaData, entityId);
            }
            await createProvider({
              location: entityLocation,
              providerData,
              metaData,
              state,
            });
          } catch (error) {
            errors.push(
              new FrodoError(
                `Error creating ${getCurrentRealmName(state) + ' realm'} provider ${entityId}`,
                error
              )
            );
          }
        } else {
          try {
            await updateProvider({
              location: entityLocation,
              providerData,
              state,
            });
          } catch (error) {
            errors.push(
              new FrodoError(
                `Error updating ${getCurrentRealmName(state) + ' realm'} provider ${entityId}`,
                error
              )
            );
          }
        }
      }
    }

    // Process circles of trust
    if (
      deps &&
      importData.circlesOfTrust &&
      Object.entries(importData.circlesOfTrust).length > 0
    ) {
      if (verbose)
        printMessage({
          message: '\n  - SAML2 circles of trust:',
          newline: false,
          state,
        });
      for (const [cotId, cotData] of Object.entries(
        importData.circlesOfTrust
      )) {
        delete cotData['_rev'];
        if (verbose)
          printMessage({
            message: `\n    - ${cotId}`,
            type: 'info',
            newline: false,
            state,
          });
        try {
          await createCircleOfTrust({ cotData, state });
        } catch (error) {
          if (
            error.response?.status === 409 ||
            error.response?.status === 500
          ) {
            try {
              await updateCircleOfTrust({ cotId, cotData, state });
            } catch (updateCotErr) {
              errors.push(
                new FrodoError(
                  `Error updating ${getCurrentRealmName(state) + ' realm'} circle of trust ${cotId}`,
                  updateCotErr
                )
              );
            }
          } else {
            errors.push(
              new FrodoError(
                `Error creating ${getCurrentRealmName(state) + ' realm'} circle of trust ${cotId}`,
                error
              )
            );
          }
        }
      }
    }

    // Process inner nodes
    let innerNodes = {};
    if (
      importData.innerNodes &&
      Object.entries(importData.innerNodes).length > 0
    ) {
      innerNodes = importData.innerNodes;
    }
    // old export file format
    else if (
      importData.innernodes &&
      Object.entries(importData.innernodes).length > 0
    ) {
      innerNodes = importData.innernodes;
    }
    if (Object.entries(innerNodes).length > 0) {
      if (verbose)
        printMessage({
          message: '\n  - Inner nodes:',
          type: 'text',
          newline: false,
          state,
        });
      for (const [innerNodeId, innerNodeData] of Object.entries(innerNodes)) {
        delete innerNodeData['_rev'];
        const nodeType = innerNodeData['_type']['_id'];
        if (!reUuid) {
          newUuid = innerNodeId;
        } else {
          newUuid = uuidv4();
          uuidMap[innerNodeId] = newUuid;
        }
        innerNodeData['_id'] = newUuid;

        if (verbose)
          printMessage({
            message: `\n    - ${newUuid}${reUuid ? '*' : ''} (${nodeType})`,
            type: 'info',
            newline: false,
            state,
          });

        // If the node has an identityResource config setting
        // and the identityResource ends in 'user'
        // and the node's identityResource is the same as the tree's identityResource
        // change it to the current realm managed user identityResource otherwise leave it alone.
        if (
          innerNodeData['identityResource'] &&
          innerNodeData['identityResource'].endsWith('user') &&
          innerNodeData['identityResource'] === importData.tree.identityResource
        ) {
          innerNodeData['identityResource'] =
            `managed/${getCurrentRealmManagedUser({
              state,
            })}`;
          if (verbose)
            printMessage({
              message: `\n      - identityResource: ${innerNodeData['identityResource']}`,
              type: 'info',
              newline: false,
              state,
            });
        }
        //special case nodes referencing PingOne Service
        if (innerNodeData['tntpPingOneConfigName']) {
          const p1ServiceName = (
            innerNodeData['tntpPingOneConfigName'] as string
          ).replace(
            /(.+?\[\/)(.+?)(])/g,
            '$1' + getCurrentRealmName(state) + '$3'
          );
          innerNodeData['tntpPingOneConfigName'] = p1ServiceName;
          if (verbose)
            printMessage({
              message: `\n      - tntpPingOneConfigName: ${p1ServiceName}`,
              type: 'info',
              newline: false,
              state,
            });
        }
        try {
          await updateNode({
            nodeId: newUuid,
            nodeType,
            nodeTypeVersion: innerNodeData['_type']?.['version'] || '1.0',
            nodeData: innerNodeData as NodeSkeleton,
            state,
          });
        } catch (nodeImportError) {
          const nodeImportResponse = getFailedResponse(nodeImportError);
          // the attributes that the server named as valid, only if a repair may rely on them (a non-empty list of names)
          const validAttributes =
            readValidAttributesToRepair(nodeImportResponse);
          if (
            nodeImportResponse?.status === 400 &&
            nodeImportResponse?.data?.message ===
              'Data validation failed for the attribute, Script'
          ) {
            throw new FrodoError(
              `Missing ${getCurrentRealmName(state) + ' realm'} script ${
                innerNodeData['script']
              } referenced by inner node ${innerNodeId}${
                innerNodeId === newUuid ? '' : ` [${newUuid}]`
              } (${innerNodeData['_type']['_id']}) in journey ${treeId}`,
              nodeImportError
            );
          } else if (
            nodeImportResponse?.status === 400 &&
            nodeImportResponse?.data?.message ===
              'Invalid attribute specified.' &&
            validAttributes &&
            // a list that names none of the attributes of the node would send it with nothing but its id and type
            repairKeepsAMember(innerNodeData, validAttributes)
          ) {
            validAttributes.push('_id');
            for (const attribute of Object.keys(innerNodeData)) {
              if (!validAttributes.includes(attribute)) {
                if (verbose)
                  printMessage({
                    message: `\n      - Removing invalid attribute: ${attribute}`,
                    type: 'warn',
                    newline: false,
                    state,
                  });
                delete innerNodeData[attribute];
              }
            }
            try {
              await updateNode({
                nodeId: newUuid,
                nodeType,
                nodeTypeVersion: innerNodeData['_type']?.['version'] || '1.0',
                nodeData: innerNodeData as NodeSkeleton,
                state,
              });
            } catch (nodeImportError2) {
              throw new FrodoError(
                `Error importing ${getCurrentRealmName(state) + ' realm'} node ${innerNodeId}${
                  innerNodeId === newUuid ? '' : ` [${newUuid}]`
                } in journey ${treeId}`,
                nodeImportError2
              );
            }
          } else if (nodeImportResponse?.status === 404) {
            throw new FrodoError(
              `Unable to import ${getCurrentRealmName(state) + ' realm'} node ${innerNodeId}${
                innerNodeId === newUuid ? '' : ` [${newUuid}]`
              } in journey ${treeId} because its type ${(innerNodeData as NodeSkeleton)._type._id} doesn't exist in deployment`,
              nodeImportError
            );
          } else {
            throw new FrodoError(
              `Error importing ${getCurrentRealmName(state) + ' realm'} inner node ${innerNodeId}${
                innerNodeId === newUuid ? '' : ` [${newUuid}]`
              } in journey ${treeId}`,
              nodeImportError
            );
          }
        }
        if (verbose) printMessage({ message: '', state });
      }
    }

    // Process nodes
    if (importData.nodes && Object.entries(importData.nodes).length > 0) {
      if (verbose)
        printMessage({ message: '\n  - Nodes:', newline: false, state });
      // eslint-disable-next-line prefer-const
      for (let [nodeId, nodeData] of Object.entries(importData.nodes)) {
        delete nodeData['_rev'];
        const nodeType = nodeData['_type']['_id'];
        const nodeTypeVersion = (nodeData['_type']?.['version'] ||
          '1.0') as string;
        if (!reUuid) {
          newUuid = nodeId;
        } else {
          newUuid = uuidv4();
          uuidMap[nodeId] = newUuid;
        }
        nodeData['_id'] = newUuid;

        if (nodeType === 'PageNode' && reUuid) {
          for (const [, inPageNodeData] of Object.entries(nodeData['nodes'])) {
            const currentId = inPageNodeData['_id'];
            try {
              nodeData = JSON.parse(
                JSON.stringify(nodeData).replaceAll(
                  currentId,
                  uuidMap[currentId]
                )
              );
            } catch (error) {
              // an id that is JSON text makes the text invalid once it is replaced, and the node holds values that placeholders were
              // filled with: the error of the parser quotes a window of that text, so only the position is kept
              throw new FrodoError(
                `Error replacing the ids of the inner nodes of ${getCurrentRealmName(state) + ' realm'} node ${nodeId} in journey ${treeId}`,
                notJson(error)
              );
            }
          }
        }

        if (verbose)
          printMessage({
            message: `\n    - ${newUuid}${reUuid ? '*' : ''} (${nodeType})`,
            type: 'info',
            newline: false,
            state,
          });

        // If the node has an identityResource config setting
        // and the identityResource ends in 'user'
        // and the node's identityResource is the same as the tree's identityResource
        // change it to the current realm managed user identityResource otherwise leave it alone.
        if (
          nodeData.identityResource &&
          nodeData.identityResource.endsWith('user') &&
          nodeData.identityResource === importData.tree.identityResource
        ) {
          nodeData['identityResource'] = `managed/${getCurrentRealmManagedUser({
            state,
          })}`;
          if (verbose)
            printMessage({
              message: `\n      - identityResource: ${nodeData['identityResource']}`,
              type: 'info',
              newline: false,
              state,
            });
        }
        //special case nodes referencing PingOne Service
        if (nodeData['tntpPingOneConfigName']) {
          const p1ServiceName = (
            nodeData['tntpPingOneConfigName'] as string
          ).replace(
            /(.+?\[\/)(.+?)(])/g,
            '$1' + getCurrentRealmName(state) + '$3'
          );
          nodeData['tntpPingOneConfigName'] = p1ServiceName;
          if (verbose)
            printMessage({
              message: `\n      - tntpPingOneConfigName: ${p1ServiceName}`,
              type: 'info',
              newline: false,
              state,
            });
        }
        try {
          await updateNode({
            nodeId: newUuid,
            nodeType,
            nodeTypeVersion,
            nodeData,
            state,
          });
        } catch (nodeImportError) {
          const nodeImportResponse = getFailedResponse(nodeImportError);
          // the attributes that the server named as valid, only if a repair may rely on them (a non-empty list of names)
          const validAttributes =
            readValidAttributesToRepair(nodeImportResponse);
          if (
            nodeImportResponse?.status === 400 &&
            nodeImportResponse?.data?.message ===
              'Data validation failed for the attribute, Script'
          ) {
            throw new FrodoError(
              `Missing ${getCurrentRealmName(state) + ' realm'} script ${
                nodeData['script']
              } referenced by node ${nodeId}${
                nodeId === newUuid ? '' : ` [${newUuid}]`
              } (${nodeData['_type']['_id']}) in journey ${treeId}`,
              nodeImportError
            );
          } else if (
            nodeImportResponse?.status === 400 &&
            nodeImportResponse?.data?.message ===
              'Invalid attribute specified.' &&
            validAttributes &&
            // a list that names none of the attributes of the node would send it with nothing but its id and type
            repairKeepsAMember(nodeData, validAttributes)
          ) {
            validAttributes.push('_id');
            for (const attribute of Object.keys(nodeData)) {
              if (!validAttributes.includes(attribute)) {
                if (verbose)
                  printMessage({
                    message: `\n      - Removing invalid attribute: ${attribute}`,
                    type: 'warn',
                    newline: false,
                    state,
                  });
                delete nodeData[attribute];
              }
            }
            try {
              await updateNode({
                nodeId: newUuid,
                nodeType,
                nodeTypeVersion,
                nodeData,
                state,
              });
            } catch (nodeImportError2) {
              throw new FrodoError(
                `Error importing ${getCurrentRealmName(state) + ' realm'} node ${nodeId}${
                  nodeId === newUuid ? '' : ` [${newUuid}]`
                } in journey ${treeId}`,
                nodeImportError2
              );
            }
          } else if (nodeImportResponse?.status === 404) {
            throw new FrodoError(
              `Unable to import ${getCurrentRealmName(state) + ' realm'} node ${nodeId}${
                nodeId === newUuid ? '' : ` [${newUuid}]`
              } in journey ${treeId} because its type ${nodeData._type._id} doesn't exist in deployment`,
              nodeImportError
            );
          } else {
            throw new FrodoError(
              `Error importing ${getCurrentRealmName(state) + ' realm'} node ${nodeId}${
                nodeId === newUuid ? '' : ` [${newUuid}]`
              } in journey ${treeId}`,
              nodeImportError
            );
          }
        }
        if (verbose) printMessage({ message: '', state });
      }
    }

    // Process tree
    if (verbose) printMessage({ message: '\n  - Flow', newline: false, state });

    if (reUuid) {
      let journeyText = JSON.stringify(importData.tree, null, 2);
      for (const [oldId, newId] of Object.entries(uuidMap)) {
        journeyText = journeyText.replaceAll(oldId, newId);
      }
      try {
        importData.tree = JSON.parse(journeyText);
      } catch (error) {
        // as for the inner nodes of a page node: only the position of the parser is kept, never a window of the text
        throw new FrodoError(
          `Error replacing the ids of ${getCurrentRealmName(state) + ' realm'} journey ${treeId}`,
          notJson(error)
        );
      }
    }

    // If the tree has an identityResource config setting
    // and the identityResource ends in 'user'
    // Set the identityResource for the tree to the selected resource.
    if (
      (importData.tree.identityResource &&
        (importData.tree['identityResource'] as string).endsWith('user')) ||
      state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY ||
      state.getDeploymentType() === Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY
    ) {
      importData.tree.identityResource = `managed/${getCurrentRealmManagedUser({
        state,
      })}`;
      if (verbose)
        printMessage({
          message: `\n    - identityResource: ${importData.tree.identityResource}`,
          type: 'info',
          newline: false,
          state,
        });
    }

    // Process tree nodes
    const serverTreeObject = await updateCoordinates({
      tree: importData.tree,
      nodesAttributeName: 'nodes',
      serverTree: null,
      state: state,
    });
    // Process tree static nodes
    await updateCoordinates({
      tree: importData.tree,
      nodesAttributeName: 'staticNodes',
      serverTree: serverTreeObject,
      state: state,
    });

    delete importData.tree._rev;
    try {
      response = await putTree({
        treeId,
        treeData: importData.tree,
        state,
      });
      if (verbose)
        printMessage({
          message: `\n    - Done`,
          type: 'info',
          newline: true,
          state,
        });
    } catch (importError) {
      // the attributes that the server named as valid, only if a repair may rely on them (a non-empty list of names)
      const validAttributes = readValidAttributesToRepair(importError.response);
      if (
        importError.response?.status === 400 &&
        importError.response?.data?.message ===
          'Invalid attribute specified.' &&
        validAttributes &&
        // a list that names none of the attributes of the tree would send it with nothing but its id
        repairKeepsAMember(importData.tree, validAttributes)
      ) {
        validAttributes.push('_id');
        for (const attribute of Object.keys(importData.tree)) {
          if (!validAttributes.includes(attribute)) {
            if (verbose)
              printMessage({
                message: `\n    - Removing invalid attribute: ${attribute}`,
                type: 'warn',
                newline: false,
                state,
              });
            delete importData.tree[attribute];
          }
        }
        try {
          response = await putTree({
            treeId,
            treeData: importData.tree,
            state,
          });
          if (verbose)
            printMessage({
              message: `\n    - Done`,
              type: 'info',
              newline: true,
              state,
            });
        } catch (importError2) {
          errors.push(
            new FrodoError(
              `Error importing ${getCurrentRealmName(state) + ' realm'} journey flow ${treeId}`,
              importError2
            )
          );
        }
      } else {
        errors.push(
          new FrodoError(
            `Error importing ${getCurrentRealmName(state) + ' realm'} journey flow ${treeId}`,
            importError
          )
        );
      }
    }
  } catch (error) {
    errors.push(error);
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} journey${importData && importData.tree && importData.tree._id ? ` '${importData.tree._id}'` : ''}`,
      errors
    );
  }
  return response;
}

/**
 * Resolve inner tree dependencies: put the candidate journeys in the order of their dependencies, with the same rule
 * as `resolveDependencies`.
 * @param {string[]} existingJorneys Array of existing journey names
 * @param {MultiTreeExportInterface} candidateJourneys Map of journeys to resolve dependencies for
 * @param {{ [k: string]: string[] }} unresolvedJourneys Map of unresolved journey names and their dependencies
 * @param {string[]} resolvedJourneys Array of resolved journey names
 * @param {number} index Number of journeys that were still unresolved after an earlier call, leave it out
 * @returns {Promise<{unresolvedJourneys: { [k: string]: string[] }; resolvedJourneys: string[];}>} a promise resolving to a dependency status object
 */
export async function resolveInnerTreeDependencies({
  existingJorneys,
  candidateJourneys,
  unresolvedJourneys = {},
  resolvedJourneys = [],
  index = -1,
}: {
  existingJorneys: string[];
  candidateJourneys: MultiTreeExportInterface;
  unresolvedJourneys?: { [k: string]: string[] };
  resolvedJourneys?: string[];
  index?: number;
}): Promise<{
  unresolvedJourneys: { [k: string]: string[] };
  resolvedJourneys: string[];
}> {
  resolveJourneyOrder({
    installedJourneys: existingJorneys,
    // the map of journeys by name is what the callers pass
    journeyMap: candidateJourneys as unknown as Record<
      string,
      SingleTreeExportInterface
    >,
    unresolvedJourneys,
    resolvedJourneys,
    index,
  });
  return { unresolvedJourneys, resolvedJourneys };
}

/**
 * Get the journeys that a journey needs: the ones its inner journey nodes (and back channel initialization nodes) refer to.
 * @param {SingleTreeExportInterface} journey the export of the journey
 * @returns {string[]} the names of the journeys the journey needs, in the order of its nodes
 */
function getJourneyDependencies(journey: SingleTreeExportInterface): string[] {
  const dependencies: string[] = [];
  for (const node in journey.nodes) {
    const dependency = getTreeDependencyId({ nodeConfig: journey.nodes[node] });
    if (dependency) {
      dependencies.push(dependency);
    }
  }
  return dependencies;
}

/**
 * Put the journeys of a batch in the order of their dependencies: a journey comes after every journey it needs. This is
 * the one ordering loop behind `resolveDependencies` and `resolveInnerTreeDependencies`.
 *
 * First, a journey that needs a journey of the same batch comes after it, whether that journey is installed in the
 * realm or not, so that an inner journey is written (and a disabled or broken installed copy of it repaired) before
 * the journey that evaluates it is saved. A journey that needs a journey outside of the batch needs it to be installed.
 *
 * Then, the journeys that are left because they are part of a circle, or refer to themselves, are ordered by the rule
 * that applied before frodo-lib#1122: an installed journey counts as resolved. Those come after the journeys that could
 * be ordered, in the order of the batch among themselves, and a circle of journeys that are not installed stays
 * unresolved. So the set of resolved and unresolved journeys is what it always was; only the order of the resolved
 * ones changes.
 * @param {string[]} installedJourneys Names of the installed journeys
 * @param {Record<string, SingleTreeExportInterface>} journeyMap Map of journeys to resolve dependencies for
 * @param {{ [k: string]: string[] }} unresolvedJourneys Map to hold the names of unresolved journeys and their dependencies
 * @param {string[]} resolvedJourneys Array to hold the names of resolved journeys, in the order of their dependencies
 * @param {number} index Number of journeys that were unresolved before the first pass, -1 for none
 */
function resolveJourneyOrder({
  installedJourneys,
  journeyMap,
  unresolvedJourneys,
  resolvedJourneys,
  index = -1,
}: {
  installedJourneys: string[];
  journeyMap: Record<string, SingleTreeExportInterface>;
  unresolvedJourneys: { [k: string]: string[] };
  resolvedJourneys: string[];
  index?: number;
}): void {
  for (const strict of [true, false]) {
    // the number of unresolved journeys after the previous pass, -1 before the first one
    let before = strict ? index : -1;
    for (;;) {
      for (const tree of Object.keys(journeyMap)) {
        const dependencies = getJourneyDependencies(journeyMap[tree]);
        const allResolved = dependencies.every(
          (dependency) =>
            resolvedJourneys.includes(dependency) ||
            (installedJourneys.includes(dependency) &&
              !(strict && {}.hasOwnProperty.call(journeyMap, dependency)))
        );
        if (allResolved) {
          if (resolvedJourneys.indexOf(tree) === -1)
            resolvedJourneys.push(tree);
          delete unresolvedJourneys[tree];
        } else {
          unresolvedJourneys[tree] = dependencies;
        }
      }
      const after = Object.keys(unresolvedJourneys).length;
      // done, or no progress since the last pass
      if (after === 0 || (before !== -1 && after === before)) break;
      before = after;
    }
    if (Object.keys(unresolvedJourneys).length === 0) return;
  }
}

/**
 * Resolve journey dependencies: put the journeys of a batch in the order of their dependencies, so that a journey comes
 * after the journeys it needs. A journey that needs a journey of the same batch comes after it, whether that journey is
 * installed or not. A journey that needs a journey outside of the batch needs it to be installed. Journeys that form a
 * circle, or refer to themselves, come after the journeys that could be ordered when they are installed, in the order
 * of the batch among themselves.
 * @param {string[]} installedJorneys Map of installed journeys
 * @param {Record<string, SingleTreeExportInterface>} journeyMap Map of journeys to resolve dependencies for
 * @param {string[]} unresolvedJourneys Map to hold the names of unresolved journeys and their dependencies
 * @param {string[]} resolvedJourneys Array to hold the names of resolved journeys, in the order of their dependencies
 * @param {number} index Number of journeys that were still unresolved after an earlier call, leave it out
 */
export async function resolveDependencies(
  installedJorneys: string[],
  journeyMap: Record<string, SingleTreeExportInterface>,
  unresolvedJourneys: { [k: string]: string[] },
  resolvedJourneys: string[],
  index = -1
) {
  resolveJourneyOrder({
    installedJourneys: installedJorneys,
    journeyMap,
    unresolvedJourneys,
    resolvedJourneys,
    index,
  });
}

/**
 * Import journeys, in the order of their dependencies.
 *
 * A journey that needs another journey of the import data is written after it, whether that journey is installed or
 * not, so that an inner journey is written (and a disabled or broken installed copy of it repaired) before the
 * journey that uses it is saved. Journeys that do not need each other keep the order of the import data. Journeys that
 * form a circle, or refer to themselves, cannot be ordered: when they are installed they are written after the
 * journeys that could be ordered, in the order of the import data among themselves.
 *
 * Without a result callback the complete batch is validated and its dependencies are resolved before any journey
 * is written, so an invalid journey or a missing dependency rejects the batch without partially importing valid
 * journeys, and a journey that cannot be written ends the import with an error.
 *
 * With a result callback every journey is an item of its own and the outcome of every one is passed to the callback
 * as it happens: the journey as imported, or an error that names the journey. A journey that has validation errors, a
 * journey that needs a journey that is neither installed nor importable from the import data, and a journey that needs
 * a journey of the batch that failed (for any of these reasons or because it could not be written) fail without being
 * written, and every other journey is imported. A journey is judged when its turn comes, in the order of writing: it is
 * skipped when a journey it needs has failed before. An installed journey that cannot be imported because of its own
 * dependencies still counts as resolved for the journeys that need it, so a journey that needs such a journey can be
 * written before that journey is judged. Warnings are reported as without a callback.
 * @param {MultiTreeExportInterface} importData map of trees object
 * @param {TreeImportOptions} options import options
 * @param {ResultCallback} resultCallback Optional callback to process individual results. When given, the outcome of every journey is passed to it as it happens (the journey, or an error that names the journey) and a failed journey does not throw. Without it, a validation error or a missing dependency rejects the batch before anything is written, and a journey that cannot be written throws. Failing to list the installed journeys always throws.
 * @returns {Promise<TreeSkeleton[]>} a promise that resolves to the journeys that were imported
 */
export async function importJourneys({
  importData,
  options,
  resultCallback = void 0,
  state,
}: {
  importData: MultiTreeExportInterface;
  options: TreeImportOptions;
  resultCallback?: ResultCallback<TreeSkeleton>;
  state: State;
}): Promise<TreeSkeleton[]> {
  const response = [];
  // with a result callback: the journeys that are not imported, by name, with the error that names them
  const blockedJourneys = new Map<string, FrodoError>();
  if (options.validate !== false) {
    const validationFindings = validateJourneysExport(importData);
    reportJourneyFindings(
      validationFindings.filter((finding) => finding.severity === 'warning'),
      state
    );
    if (resultCallback) {
      // each journey on its own, so that the findings are those of its key in the import data
      for (const [journeyId, journey] of Object.entries(importData.trees)) {
        const validationError = createJourneyValidationError(
          validateJourneysExport({ trees: { [journeyId]: journey } }),
          state
        );
        if (validationError) {
          blockedJourneys.set(
            journeyId,
            new FrodoError(
              `Error importing the ${getCurrentRealmName(state) + ' realm'} journey ${journeyId}`,
              validationError
            )
          );
        }
      }
    } else {
      assertNoJourneyErrors(validationFindings, state);
    }
  }

  const installedJourneys = (await readJourneys({ state })).map((x) => x._id);
  const unresolvedJourneys: {
    [k: string]: string[];
  } = {};
  const resolvedJourneys = [];
  let indicatorId = createProgressIndicator({
    total: undefined,
    message: `Resolving ${getCurrentRealmName(state) + ' realm'} dependencies`,
    type: 'indeterminate',
    state,
  });
  await resolveDependencies(
    installedJourneys,
    importData.trees,
    unresolvedJourneys,
    resolvedJourneys
  );
  if (Object.keys(unresolvedJourneys).length === 0) {
    // no unresolved journeys
    stopProgressIndicator({
      id: indicatorId,
      message: `Resolved all ${getCurrentRealmName(state) + ' realm'} dependencies.`,
      status: 'success',
      state,
    });
  } else {
    stopProgressIndicator({
      id: indicatorId,
      message: `${
        Object.keys(unresolvedJourneys).length
      } ${getCurrentRealmName(state) + ' realm'} journeys with unresolved dependencies`,
      status: 'fail',
      state,
    });
    if (!resultCallback) {
      const message: string[] = [
        `${
          Object.keys(unresolvedJourneys).length
        } ${getCurrentRealmName(state) + ' realm'} journeys with unresolved dependencies:`,
      ];
      for (const journey of Object.keys(unresolvedJourneys)) {
        message.push(`  - ${journey} requires ${unresolvedJourneys[journey]}`);
      }
      throw new FrodoError(message.join('\n'));
    }
    for (const journey of Object.keys(unresolvedJourneys)) {
      // a journey with validation errors is reported for those
      if (blockedJourneys.has(journey)) continue;
      const missing = unresolvedJourneys[journey].filter(
        (dependency) =>
          !installedJourneys.includes(dependency) &&
          !resolvedJourneys.includes(dependency)
      );
      blockedJourneys.set(
        journey,
        new FrodoError(
          `Error importing the ${getCurrentRealmName(state) + ' realm'} journey ${journey}`,
          new FrodoError(
            `Journey ${journey} requires ${missing.join(', ')}, which ${missing.length === 1 ? 'is' : 'are'} not installed and cannot be imported from the import data`
          )
        )
      );
    }
  }
  // the journeys that are known before anything is written to be unfit are reported first, in the order of the import data
  if (resultCallback) {
    for (const journey of Object.keys(importData.trees)) {
      if (blockedJourneys.has(journey)) {
        resultCallback(blockedJourneys.get(journey), undefined);
      }
    }
  }
  indicatorId = createProgressIndicator({
    total: resolvedJourneys.length,
    message: `Importing into ${getCurrentRealmName(state) + ' realm'}`,
    state,
  });
  // the journeys that did not get imported: a journey that needs one of them is not imported either
  const failedJourneys = new Set(blockedJourneys.keys());
  for (const tree of resolvedJourneys) {
    if (blockedJourneys.has(tree)) continue;
    if (resultCallback) {
      const failedDependencies = getJourneyDependencies(
        importData.trees[tree]
      ).filter((dependency) => failedJourneys.has(dependency));
      if (failedDependencies.length > 0) {
        failedJourneys.add(tree);
        resultCallback(
          new FrodoError(
            `Error importing the ${getCurrentRealmName(state) + ' realm'} journey ${tree}`,
            new FrodoError(
              `Journey ${tree} requires ${failedDependencies.join(', ')}, which could not be imported`
            )
          ),
          undefined
        );
        continue;
      }
    }
    const result = await getResult(
      resultCallback,
      `Error importing the ${getCurrentRealmName(state) + ' realm'} journey ${tree}`,
      importJourney,
      {
        importData: importData.trees[tree],
        options: { ...options, validate: false },
        state,
      }
    );
    if (result) {
      response.push(result);
      updateProgressIndicator({ id: indicatorId, message: `${tree}`, state });
    } else {
      failedJourneys.add(tree);
    }
  }
  stopProgressIndicator({
    id: indicatorId,
    message: `Finished importing ${getCurrentRealmName(state) + ' realm'} journeys`,
    state,
  });
  return response;
}

/**
 * Get the node reference obbject for a node object. Node reference objects
 * are used in a tree flow definition and within page nodes to reference
 * nodes. Among other things, node references contain all the non-configuration
 * meta data that exists for readaility, like the x/y coordinates of the node
 * and the display name chosen by the tree designer. The dislay name is the
 * only intuitive link between the graphical representation of the tree and
 * the node configurations that make up the tree.
 * @param nodeObj node object to retrieve the node reference object for
 * @param singleTreeExport tree export with or without dependencies
 * @returns {NodeRefSkeletonInterface | InnerNodeRefSkeletonInterface} node reference object
 */
export function getNodeRef(
  nodeObj: NodeSkeleton,
  singleTreeExport: SingleTreeExportInterface
): NodeRefSkeletonInterface | InnerNodeRefSkeletonInterface {
  if (singleTreeExport.tree.nodes[nodeObj._id]) {
    return singleTreeExport.tree.nodes[nodeObj._id];
  } else {
    for (const node of Object.values(singleTreeExport.nodes)) {
      if (JOURNEY_CONTAINER_NODE_TYPES.includes(node._type._id)) {
        for (const nodeRef of node.nodes) {
          if (nodeRef._id === nodeObj._id) {
            return nodeRef;
          }
        }
      }
    }
  }
  return undefined;
}

/**
 * Default tree export resolver used to resolve a tree id/name to a full export
 * w/o dependencies of that tree from a platform instance.
 * @param {string} treeId id/name of the tree to resolve
 * @returns {TreeExportResolverInterface} tree export
 */
export const onlineTreeExportResolver: TreeExportResolverInterface =
  async function (treeId: string, state: State) {
    debugMessage({ message: `onlineTreeExportResolver(${treeId})`, state });
    return await exportSingleJourney({
      journeyId: treeId,
      options: {
        deps: false,
        useStringArrays: false,
        coords: true,
      },
      state,
    });
  };

/**
 * Tree export resolver used to resolve a tree id/name to a full export
 * of that tree from individual `treename.journey.json` export files.
 * @param {string} treeId id/name of the tree to resolve
 * @returns {TreeExportResolverInterface} tree export
 */
export const fileByIdTreeExportResolver: TreeExportResolverInterface =
  async function (
    treeId: string,
    state: State
  ): Promise<SingleTreeExportInterface> {
    debugMessage({ message: `fileByIdTreeExportResolver(${treeId})`, state });
    let treeExport = createSingleTreeExportTemplate({ state });
    const files = findFilesByName(getTypedFilename(`${treeId}`, 'journey'));
    try {
      const file = files.pop();
      const jsonData = JSON.parse(fs.readFileSync(file, 'utf8'));
      debugMessage({
        message: `fileByIdTreeExportResolver: resolved '${treeId}' to ${file}`,
        state,
      });
      // did we resolve the tree we were asked to resolved?
      if (jsonData.tree?._id === treeId) {
        treeExport = jsonData;
      }
      // check if this is a file with multiple trees and get journey by id
      else if (jsonData.trees && jsonData.trees[treeId]) {
        treeExport = jsonData.trees[treeId];
      }
    } catch (error) {
      throw new FrodoError(`Unable to resolve '${treeId}' to a file`, error);
    }
    return treeExport;
  };

/**
 * Factory that creates a tree export resolver used to resolve a tree id
 * to a full export of that tree from a multi-tree export file.
 * @param {string} file multi-tree export file
 * @returns {TreeExportResolverInterface} tree export resolver
 */
export function createFileParamTreeExportResolver(
  file: string,
  state: State
): TreeExportResolverInterface {
  const fileParamTreeExportResolver: TreeExportResolverInterface =
    async function (treeId: string) {
      debugMessage({
        message: `fileParamTreeExportResolver(${treeId})`,
        state,
      });
      let treeExport: SingleTreeExportInterface =
        createSingleTreeExportTemplate({ state });
      try {
        const jsonData = JSON.parse(fs.readFileSync(file, 'utf8'));
        // did we resolve the tree we were asked to resolved?
        if (jsonData.tree?._id === treeId) {
          treeExport = jsonData;
        }
        // check if this is a file with multiple trees and get journey by id
        else if (jsonData.trees && jsonData.trees[treeId]) {
          treeExport = jsonData.trees[treeId];
        }
        // fall back to fileByIdTreeExportResolver
        else {
          treeExport = await fileByIdTreeExportResolver(treeId, state);
        }
      } catch (error) {
        debugMessage({ message: error.message, state });
      }
      return treeExport;
    };
  debugMessage({ message: `fileParamTreeExportResolver: file=${file}`, state });
  return fileParamTreeExportResolver;
}

/**
 * Get tree dependencies (all descendent inner trees). The whole tree is
 * described, to any depth: a sub-journey referenced by several journeys is
 * repeated and expanded in full under every parent. A sub-journey that is
 * already an ancestor on the current path (a cycle), or whose id is in
 * `resolvedTreeIds`, appears as a leaf and is not expanded again. A sub-journey
 * that cannot be resolved appears as a leaf. Each sub-journey is resolved at
 * most once per call.
 * @param {SingleTreeExportInterface} treeExport single tree export
 * @param {string[]} resolvedTreeIds list of tree ids that are listed as leaves and not expanded (the list is not modified)
 * @param {TreeExportResolverInterface} resolveTreeExport tree export resolver callback function
 * @returns {Promise<TreeDependencyMapInterface>} a promise that resolves to a tree dependency map
 */
export async function getTreeDescendents({
  treeExport,
  resolveTreeExport = onlineTreeExportResolver,
  resolvedTreeIds = [],
  state,
}: {
  treeExport: SingleTreeExportInterface;
  resolveTreeExport: TreeExportResolverInterface;
  resolvedTreeIds: string[];
  state: State;
}): Promise<TreeDependencyMapInterface> {
  const treeExportCache = new Map<string, Promise<SingleTreeExportInterface>>();
  treeExportCache.set(treeExport.tree._id + '', Promise.resolve(treeExport));
  const resolveOnce = (treeId: string): Promise<SingleTreeExportInterface> => {
    if (!treeExportCache.has(treeId)) {
      treeExportCache.set(
        treeId,
        Promise.resolve().then(() => resolveTreeExport(treeId, state))
      );
    }
    return treeExportCache.get(treeId);
  };
  return walkTreeDescendents({
    treeExport,
    resolveOnce,
    excludedTreeIds: new Set(resolvedTreeIds),
    state,
  });
}

async function walkTreeDescendents({
  treeExport,
  resolveOnce,
  excludedTreeIds,
  state,
}: {
  treeExport: SingleTreeExportInterface;
  resolveOnce: (treeId: string) => Promise<SingleTreeExportInterface>;
  excludedTreeIds: Set<string>;
  state: State;
}): Promise<TreeDependencyMapInterface> {
  const treeId = treeExport.tree._id + '';
  debugMessage({
    message: `getTreeDependencies(${treeId}, [${[...excludedTreeIds].join(', ')}])`,
    state,
  });
  // the ids on the current path, which must not be expanded again
  const pathTreeIds = new Set(excludedTreeIds).add(treeId);
  const dependencies: TreeDependencyMapInterface[] = [];
  for (const [nodeId, node] of Object.entries(treeExport.tree.nodes)) {
    let innerTreeId: string;
    try {
      innerTreeId = getTreeDependencyId({
        nodeType: node.nodeType,
        nodeConfig: treeExport.nodes[nodeId],
      });
      if (!innerTreeId) continue;
      if (pathTreeIds.has(innerTreeId)) {
        dependencies.push({ [innerTreeId]: [] });
        continue;
      }
      const innerTreeExport = await resolveOnce(innerTreeId);
      debugMessage({
        message: `resolved inner tree: ${innerTreeExport.tree._id}`,
        state,
      });
      dependencies.push(
        await walkTreeDescendents({
          treeExport: innerTreeExport,
          resolveOnce,
          excludedTreeIds: pathTreeIds,
          state,
        })
      );
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error) {
      if (innerTreeId) {
        const unresolvableMap: TreeDependencyMapInterface = {
          [innerTreeId]: [],
        };
        dependencies.push(unresolvableMap);
      }
    }
  }
  return { [treeId]: dependencies };
}

export type DeleteJourneyStatus = {
  status: string;
  nodes: { status?: string };
};

type DeleteJourneyTask = {
  key: string;
  reportError: (error: unknown) => void;
  run: () => Promise<void>;
  lastError?: unknown;
};

function isConnectedNodeDeleteError(error: unknown): boolean {
  if (error instanceof FrodoError && error.getOriginalErrors().length > 0) {
    return isConnectedNodeDeleteError(error.getOriginalErrors()[0]);
  }
  return (
    axios.isAxiosError(error) &&
    error.response?.status === 400 &&
    error.response?.data?.message ===
      'Cannot delete a node that is connected in a tree.'
  );
}

/**
 * Delete a journey. The result tells what became of the journey and of its nodes; the function does not throw. A journey id that leaves the route of the request (a dot segment, a backslash, an escaped slash or a control character) is refused by the request path guard of the library, so that the request that deletes the journey is not sent: the status is `error` and its `error` holds the refusal, which does not hold the id. A node of the journey whose id leaves the route of the request is reported as failed in the status of that node.
 * @param {string} journeyId journey id/name
 * @param {Object} options deep=true also delete all the nodes and inner nodes, verbose=true print verbose info
 */
export async function deleteJourney({
  journeyId,
  options,
  state,
}: {
  journeyId: string;
  options: { deep: boolean; verbose: boolean; progress?: boolean };
  state: State;
}): Promise<DeleteJourneyStatus> {
  const { deep, verbose } = options;
  const progress = !('progress' in options) ? true : options.progress;
  const status: DeleteJourneyStatus = { status: 'unknown', nodes: {} };
  let indicatorId: string | undefined;
  let progressIndicatorVisible = false;
  if (progress)
    indicatorId = createProgressIndicator({
      total: undefined,
      message: `Deleting ${getCurrentRealmName(state) + ' realm'} journey ${journeyId}...`,
      type: 'indeterminate',
      state,
    });
  if (progress) {
    progressIndicatorVisible = true;
  }
  if (progress && verbose) {
    stopProgressIndicator({ id: indicatorId, state });
    progressIndicatorVisible = false;
  }
  try {
    const deleteTreeResponse = await deleteTree({ treeId: journeyId, state });
    try {
      await getTree({ id: journeyId, state });
      throw new FrodoError(
        `Delete endpoint returned success but ${getCurrentRealmName(state) + ' realm'} journey ${journeyId} still exists`
      );
    } catch (error) {
      if (
        !(axios.isAxiosError(error) && error.response?.status === 404) &&
        !(error instanceof FrodoError)
      ) {
        throw error;
      }
      if (error instanceof FrodoError) {
        throw error;
      }
    }
    status['status'] = 'success';
    const deleteTasks: DeleteJourneyTask[] = [];
    if (verbose && deep)
      printMessage({
        message: `Deleted journey ${journeyId}`,
        type: 'info',
        state,
      });
    if (deep) {
      for (const [nodeId, nodeObject] of Object.entries(
        deleteTreeResponse.nodes
      )) {
        // delete inner nodes (nodes inside container nodes). What a container holds says which nodes are deleted, so it is not
        // read by an id that a delete refuses: it is deleted like any node, which fails for that id
        if (
          JOURNEY_CONTAINER_NODE_TYPES.includes(nodeObject['nodeType']) &&
          isAddressableTarget(nodeId)
        ) {
          try {
            const containerNode = await readNode({
              nodeId,
              nodeType: nodeObject['nodeType'],
              nodeTypeVersion: nodeObject['version'] || '1.0',
              state,
            });
            if (verbose)
              printMessage({
                message: `Read ${nodeId} (${nodeObject['nodeType']}) from ${journeyId}`,
                type: 'info',
                state,
              });
            for (const innerNodeObject of containerNode.nodes) {
              deleteTasks.push({
                key: innerNodeObject._id,
                reportError: (error: unknown) => {
                  status.nodes[innerNodeObject._id] = {
                    status: 'error',
                    error,
                  };
                  if (verbose)
                    printMessage({
                      message: `Error deleting inner node ${innerNodeObject._id} (${innerNodeObject.nodeType}) from ${journeyId}: ${
                        error instanceof Error ? error.message : String(error)
                      }`,
                      type: 'error',
                      state,
                    });
                },
                run: async () => {
                  await deleteNode({
                    nodeId: innerNodeObject._id,
                    nodeType: innerNodeObject.nodeType,
                    nodeTypeVersion: innerNodeObject.nodeVersion || '1.0',
                    state,
                  });
                  status.nodes[innerNodeObject._id] = { status: 'success' };
                  if (verbose)
                    printMessage({
                      message: `Deleted ${innerNodeObject._id} (${innerNodeObject.nodeType}) from ${journeyId}`,
                      type: 'info',
                      state,
                    });
                },
              });
            }
            deleteTasks.push({
              key: containerNode._id,
              reportError: (error: unknown) => {
                status.nodes[containerNode._id] = {
                  status: 'error',
                  error,
                };
                if (verbose)
                  printMessage({
                    message: `Error deleting container node ${containerNode._id} (${containerNode['_type']['_id']}) from ${journeyId}: ${
                      error instanceof Error ? error.message : String(error)
                    }`,
                    type: 'error',
                    state,
                  });
              },
              run: async () => {
                try {
                  await deleteNode({
                    nodeId: containerNode._id,
                    nodeType: containerNode['_type']['_id'],
                    // the version that the container node answered with, else the one of its reference in the tree
                    nodeTypeVersion:
                      containerNode['_type']['version'] ||
                      nodeObject['version'] ||
                      '1.0',
                    state,
                  });
                  status.nodes[containerNode._id] = { status: 'success' };
                  if (verbose)
                    printMessage({
                      message: `Deleted ${containerNode._id} (${containerNode['_type']['_id']}) from ${journeyId}`,
                      type: 'info',
                      state,
                    });
                } catch (error) {
                  const failed = getFailedResponse(error);
                  if (
                    failed?.data?.code === 500 &&
                    failed.data.message ===
                      'Unable to read SMS config: Node did not exist'
                  ) {
                    status.nodes[containerNode._id] = { status: 'success' };
                    if (verbose)
                      printMessage({
                        message: `Deleted ${containerNode._id} (${containerNode['_type']['_id']}) from ${journeyId}`,
                        type: 'info',
                        state,
                      });
                  } else {
                    throw error;
                  }
                }
              },
            });
          } catch (error) {
            // a container node whose id leaves the route of the request is not read (the request path guard refuses the request): it
            // is one failed node, as a node that is deleted and fails is, and the other nodes are still deleted. A read that fails
            // for another reason is not reported in the status, as it never was
            if (isRequestPathRefusal(error)) {
              status.nodes[nodeId] = { status: 'error', error };
            }
            if (verbose)
              printMessage({
                message: `Error getting container node ${nodeId} (${nodeObject['nodeType']}) from ${journeyId}: ${
                  error instanceof Error ? error.message : String(error)
                }`,
                type: 'error',
                state,
              });
          }
        } else {
          // delete the node
          deleteTasks.push({
            key: nodeId,
            reportError: (error: unknown) => {
              status.nodes[nodeId] = { status: 'error', error };
              if (verbose)
                printMessage({
                  message: `Error deleting node ${nodeId} (${nodeObject['nodeType']}) from ${journeyId}: ${
                    error instanceof Error ? error.message : String(error)
                  }`,
                  type: 'error',
                  state,
                });
            },
            run: async () => {
              await deleteNode({
                nodeId,
                nodeType: nodeObject['nodeType'],
                nodeTypeVersion: nodeObject['version'] || '1.0',
                state,
              });
              status.nodes[nodeId] = { status: 'success' };
              if (verbose)
                printMessage({
                  message: `Deleted ${nodeId} (${nodeObject['nodeType']}) from ${journeyId}`,
                  type: 'info',
                  state,
                });
            },
          });
        }
      }
    }
    let pendingTasks = deleteTasks;
    while (pendingTasks.length > 0) {
      const nextPendingTasks: DeleteJourneyTask[] = [];
      let deletedInPass = 0;
      const settledTasks = await Promise.all(
        pendingTasks.map(async (task) => {
          try {
            await task.run();
            return { task, success: true as const };
          } catch (error) {
            return { task, success: false as const, error };
          }
        })
      );
      for (const settledTask of settledTasks) {
        if (settledTask.success) {
          deletedInPass += 1;
          continue;
        }
        const { task, error } = settledTask;
        task.lastError = error;
        if (isConnectedNodeDeleteError(error)) {
          nextPendingTasks.push(task);
        } else {
          task.reportError(error);
        }
      }
      if (nextPendingTasks.length === 0) {
        break;
      }
      if (deletedInPass === 0) {
        for (const task of nextPendingTasks) {
          task.reportError(task.lastError);
        }
        break;
      }
      pendingTasks = nextPendingTasks;
    }

    // report status
    let nodeCount = 0;
    let errorCount = 0;
    for (const node of Object.keys(status.nodes)) {
      nodeCount += 1;
      if (status.nodes[node].status === 'error') errorCount += 1;
    }
    const summaryMessage = deep
      ? `Deleted ${getCurrentRealmName(state) + ' realm'} journey ${journeyId} and ${
          nodeCount - errorCount
        }/${nodeCount} nodes.`
      : `Deleted ${getCurrentRealmName(state) + ' realm'} journey ${journeyId}.`;
    if (progress && indicatorId && progressIndicatorVisible) {
      stopProgressIndicator({
        id: indicatorId,
        message: summaryMessage,
        status: errorCount === 0 ? 'success' : 'fail',
        state,
      });
    } else if (verbose) {
      printMessage({
        message: summaryMessage,
        type: errorCount === 0 ? 'info' : 'error',
        state,
      });
    }
    return status;
  } catch (error) {
    status['status'] = 'error';
    status['error'] = new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} journey ${journeyId}`,
      error
    );
    const errorMessage = `Error deleting ${getCurrentRealmName(state) + ' realm'} journey ${journeyId}.`;
    if (progress && indicatorId && progressIndicatorVisible) {
      stopProgressIndicator({
        id: indicatorId,
        message: errorMessage,
        status: 'fail',
        state,
      });
    }
    if (verbose)
      printMessage({
        message: `Error deleting ${getCurrentRealmName(state) + ' realm'} journey ${journeyId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        type: 'error',
        state,
      });
    return status;
  }
}

export type DeleteJourneysStatus = {
  [k: string]: DeleteJourneyStatus;
};

/**
 * The status of a journey that the tenant lists with an id that a request cannot address (`a?b` addresses `a`, see
 * `assertAddressableListedId`): a failed journey, for which no request is sent.
 * @param {string} journeyId the id as the tenant listed it
 * @param {string} name what the journey is called in the message
 * @param {State} state the state
 * @returns {DeleteJourneyStatus | undefined} the status, or undefined for an id that can be addressed
 */
function refusedJourneyStatus({
  journeyId,
  name,
  state,
}: {
  journeyId: string;
  name: string;
  state: State;
}): DeleteJourneyStatus | undefined {
  try {
    assertAddressableListedId(journeyId, 'journey id');
    return undefined;
  } catch (error) {
    const status: DeleteJourneyStatus = { status: 'error', nodes: {} };
    // as `deleteJourney` reports a delete that failed
    status['error'] = new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} journey ${name}`,
      error
    );
    return status;
  }
}

/**
 * Delete all journeys
 * @param {Object} options deep=true also delete all the nodes and inner nodes, verbose=true print verbose info
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 */
export async function deleteJourneys({
  options,
  resultCallback = void 0,
  state,
}: {
  options?: {
    deep: boolean;
    verbose: boolean;
  };
  resultCallback: ResultCallback<DeleteJourneyStatus>;
  state: State;
}) {
  const { verbose } = options;
  const status: DeleteJourneysStatus = {};
  const trees = (await getTrees({ state })).result;
  const indicatorId = createProgressIndicator({
    total: trees.length,
    message: `Deleting ${getCurrentRealmName(state) + ' realm'} journeys...`,
    state,
  });
  for (const [index, tree] of trees.entries()) {
    const journeyId = listedIdOf(tree) as string;
    const name =
      typeof journeyId === 'string'
        ? journeyId
        : `(not text, entry ${index + 1})`;
    try {
      if (verbose) printMessage({ message: '', state });
      options['progress'] = false;
      const outcome =
        refusedJourneyStatus({ journeyId, name, state }) ??
        (await deleteJourney({ journeyId, options, state }));
      // a journey can be called `__proto__`: an assignment would replace the prototype of the statuses, and it would not be listed
      Object.defineProperty(status, name, {
        value: outcome,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      updateProgressIndicator({
        id: indicatorId,
        message: name,
        state,
      });
      // introduce a 100ms wait to allow the progress bar to update before the next verbose message prints from the async function
      if (verbose) await sleep(100);
    } catch (e) {
      if (resultCallback) {
        resultCallback(e, undefined);
      } else {
        throw new FrodoError(
          `Error deleting the ${getCurrentRealmName(state) + ' realm'} journey ${name}`,
          e
        );
      }
    }
  }
  let journeyCount = 0;
  let journeyErrorCount = 0;
  let nodeCount = 0;
  let nodeErrorCount = 0;
  for (const journey of Object.keys(status)) {
    journeyCount += 1;
    if (status[journey].status === 'error') journeyErrorCount += 1;
    for (const node of Object.keys(status[journey].nodes)) {
      nodeCount += 1;
      if (status[journey].nodes[node].status === 'error') nodeErrorCount += 1;
    }
    if (resultCallback) {
      resultCallback(undefined, status[journey]);
    }
  }
  stopProgressIndicator({
    id: indicatorId,
    message: options.deep
      ? `Deleted ${
          journeyCount - journeyErrorCount
        }/${journeyCount} ${getCurrentRealmName(state) + ' realm'} journeys and ${
          nodeCount - nodeErrorCount
        }/${nodeCount} nodes.`
      : `Deleted ${
          journeyCount - journeyErrorCount
        }/${journeyCount} ${getCurrentRealmName(state) + ' realm'} journeys.`,
    state,
  });
  return status;
}

/**
 * Enable a journey
 * @param journeyId journey id/name
 * @returns {Promise<TreeSkeleton>} updated tree/journey object
 */
export async function enableJourney({
  journeyId,
  state,
}: {
  journeyId: string;
  state: State;
}): Promise<TreeSkeleton> {
  try {
    const treeObject = await getTree({ id: journeyId, state });
    treeObject['enabled'] = true;
    delete treeObject._rev;
    const newTreeObject = await putTree({
      treeId: journeyId,
      treeData: treeObject,
      state,
    });
    return newTreeObject;
  } catch (error) {
    throw new FrodoError(
      `Error enabling ${getCurrentRealmName(state) + ' realm'} journey ${journeyId}`,
      error
    );
  }
}

/**
 * Disable a journey
 * @param journeyId journey id/name
 * @returns {Promise<TreeSkeleton>} true if the operation was successful, false otherwise
 */
export async function disableJourney({
  journeyId,
  state,
}: {
  journeyId: string;
  state: State;
}): Promise<TreeSkeleton> {
  try {
    const treeObject = await getTree({ id: journeyId, state });
    treeObject['enabled'] = false;
    delete treeObject._rev;
    const newTreeObject = await putTree({
      treeId: journeyId,
      treeData: treeObject,
      state,
    });
    return newTreeObject;
  } catch (error) {
    throw new FrodoError(
      `Error disabling ${getCurrentRealmName(state) + ' realm'} journey ${journeyId}`,
      error
    );
  }
}

// ── The journeys as a file set ──────────────────────────────────────────────────────────────────────────────────────

/**
 * The journeys in the registry of the configuration types. A type of the realms, static, offered by every deployment. The order
 * numbers are the place of the type in the list of the types of the full pull (after the internal roles and before the KBA
 * configuration) and in the list of the static types that the full static push uses (after the services), in tens.
 */
export const journeysConfigType: ConfigTypeDescriptor = {
  key: 'journeys',
  scope: 'realm',
  isStatic: true,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 130,
  importOrder: 280,
  volume: 'bounded',
  pull: pullJourneys,
  push: pushJourneys,
  secrets: 'replace',
};

/** What a pull of the journeys asks the export for: no dependencies, the coordinates of the nodes kept, no scripts as lists of lines. */
const JOURNEY_PULL_OPTIONS: TreeExportOptions = {
  deps: false,
  useStringArrays: false,
  coords: true,
};

/** What a push of the journeys asks the import for: no dependencies, the ids of the nodes kept, and by default the journeys validated. */
const JOURNEY_PUSH_OPTIONS: TreeImportOptions = {
  deps: false,
  reUuid: false,
  validate: true,
};

/**
 * A journey that a realm listed, or that another journey needs, and that could not be read: its id (none when the error does not say
 * which journey it is about), why, and whether it was read because another journey needs it.
 */
type JourneyFailure = { id?: string; error: unknown; needed?: boolean };

/**
 * What the tenant answered for one realm of a pull of the journeys: the export of each journey of the realm by its id, the journeys
 * that could not be read, the scripts that the journeys need as the tenant has them, and the findings of the reads that were made
 * for the selection and for the dependencies; or why the realm could not be read.
 */
type JourneysOfRealm =
  | {
      realm: string;
      trees: unknown;
      failed?: JourneyFailure[];
      scripts?: unknown[];
      findings?: PullFinding[];
      /** The secret labels that the realm maps; read only when a node has a value that a label could supply. */
      mappedLabels?: ReadonlySet<string>;
    }
  | { realm: string; error: unknown };

/** A journey that cannot be turned into files: why, in words that never hold an id. */
class JourneyRefused extends Error {}

/**
 * A member that an object holds itself. One that only the prototype chain holds (a changed `Object.prototype`) is none, so that it
 * cannot give an export or a file an id or a node that it does not hold.
 * @param {unknown} holder the object
 * @param {string} key the name of the member
 * @returns {unknown} the value of the member, or undefined when the holder is not an object or holds no such member itself
 */
function journeyMemberOf(holder: unknown, key: string): unknown {
  return isJsonObject(holder) && Object.hasOwn(holder, key)
    ? holder[key]
    : undefined;
}

/**
 * A member that holds a text that is not empty.
 * @param {unknown} holder the object
 * @param {string} key the name of the member
 * @returns {string | undefined} the text, or undefined
 */
function journeyTextOf(holder: unknown, key: string): string | undefined {
  const value = journeyMemberOf(holder, key);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * A member that an object of this module holds itself. The results and the reads that this module builds leave a member out when it
 * has no value (a read that has no `error`, a result that has no `realmFolder`): one that only the prototype chain holds (a changed
 * `Object.prototype`) is none, so that a read that failed for no reason never exists and a result never has an error that nobody made.
 * @param {object} holder the object that this module built
 * @param {string} key the name of the member
 * @returns {unknown} the value of the member, or undefined when the holder holds no such member itself
 */
function ownOf<T extends object, K extends keyof T>(
  holder: T,
  key: K
): T[K] | undefined {
  return Object.hasOwn(holder, key) ? holder[key] : undefined;
}

/**
 * The words that refuse an id of a journey or of a node, for a pull and a push alike, so that a pull never writes a file that a push
 * would refuse. The id is put into the path of the request that writes it, so it is one name: a slash, a backslash, `?`, `#`, `%`,
 * `.`, `..`, a name that begins with `;`, a control character or a blank at an end would reach the tenant as more than one segment,
 * a query or an escape, and an id that holds `${` would be read as a placeholder.
 * @param {string} id the id of a journey, the `_id` of a node, or the id of the type of a node
 * @returns {string | undefined} the reason, which never holds the id, or undefined when the id is one name that a request can hold
 */
function refusalOfJourneyId(id: string): string | undefined {
  return refusalOfListId(id, '')?.message;
}

/**
 * The map of a member of the export of a journey that holds objects by their ids (`nodes`, `innerNodes`). A map that is left out is
 * empty. The ids are the own names of the member.
 * @param {unknown} holder the export of the journey, or its tree
 * @param {string} key the name of the member
 * @returns {Map<string, unknown>} the entries, in the order of the member
 * @throws {JourneyRefused} if the member is there and is not an object
 */
function journeyEntriesOf(holder: unknown, key: string): Map<string, unknown> {
  const value = journeyMemberOf(holder, key);
  if (value === undefined) return new Map();
  if (!isJsonObject(value)) {
    throw new JourneyRefused(`its ${key} are not an object`);
  }
  return new Map(Object.entries(value));
}

/**
 * The name of the file of a node, without the extension: the display name that the journey gives the node and the id of the node, or
 * the id alone when the journey names none.
 * @param {string} id the id of the node
 * @param {string | undefined} displayName the display name
 * @returns {string} the name, which a file name function turns into a file name
 */
function journeyNodeStem(id: string, displayName: string | undefined): string {
  return displayName === undefined ? id : `${displayName} - ${id}`;
}

/**
 * Check a node that a file set holds or a split writes: an object that holds its own id and the id of its type, both of which are
 * one name.
 * @param {unknown} node the node
 * @param {string} id the id that the node is kept under
 * @returns {string} the id of the type of the node
 * @throws {JourneyRefused} if the node is not an object, holds another id, or holds an id that is not one name
 */
function journeyNodeTypeOf(node: unknown, id: string): string {
  if (!isJsonObject(node) || journeyMemberOf(node, '_id') !== id) {
    throw new JourneyRefused(
      'one of its nodes does not hold the id it is kept under'
    );
  }
  const type = journeyTextOf(journeyMemberOf(node, '_type'), '_id');
  if (type === undefined) {
    throw new JourneyRefused('one of its nodes holds no type that is a text');
  }
  if (
    refusalOfJourneyId(id) !== undefined ||
    refusalOfJourneyId(type) !== undefined
  ) {
    throw new JourneyRefused(
      'the id of one of its nodes, or of its type, is not one name'
    );
  }
  return type;
}

/**
 * The files of one journey: its tree, and a file for each node, with the inner nodes of a page node (`PageNode` and `CustomPageNode`)
 * in a folder that has the name of the node. The files are the files that the command line wrote:
 * `<journey>/<journey>.json`, `<journey>/nodes/<display name> - <node id>.json` and
 * `<journey>/nodes/<display name> - <node id>/<display name> - <inner node id>.json`. A node that the journey gives no display name is
 * named by its id.
 * @param {string} realmFolder the folder of the realm below `realms`
 * @param {string} id the id of the journey
 * @param {string} name the name of the folder of the journey, which `assignFileNames` gave it
 * @param {unknown} journey the export of the journey, as `exportJourneys` gives it (its tree and its nodes)
 * @returns {VirtualFile[]} the files
 * @throws {JourneyRefused} if the export cannot be turned into files; the message never holds an id
 */
function filesOfJourney({
  realmFolder,
  id,
  name,
  journey,
  names,
  tell,
  mapped,
}: {
  realmFolder: string;
  id: string;
  name: string;
  journey: unknown;
  names: ReferenceNamer;
  tell: (notice: string) => void;
  mapped?: ReadonlySet<string>;
}): VirtualFile[] {
  if (!isJsonObject(journey)) {
    throw new JourneyRefused('its export is not an object');
  }
  const tree = journeyMemberOf(journey, 'tree');
  if (!isJsonObject(tree) || journeyMemberOf(tree, '_id') !== id) {
    throw new JourneyRefused(
      'its export holds no tree with the id of the journey'
    );
  }
  const nodes = journeyEntriesOf(journey, 'nodes');
  const innerNodes = journeyEntriesOf(journey, 'innerNodes');
  const treeNodes = journeyEntriesOf(tree, 'nodes');
  for (const nodeId of treeNodes.keys()) {
    if (!nodes.has(nodeId)) {
      throw new JourneyRefused(
        'its export lacks a node that the journey names'
      );
    }
  }
  const folder = `realms/${realmFolder}/journeys/${name}`;
  // the variables of the secrets are named after the tree or the node of the file, which is the same in every journey
  const fileOf = (
    path: string,
    object: object,
    objectName: string
  ): VirtualFile =>
    fileOfObject({
      path,
      object,
      keepRev: true,
      keepModifiedProperties: true,
      type: journeysConfigType,
      realm: realmFolder,
      name: objectName,
      names,
      tell,
    });
  // a node without the value that a secret label supplies where the realm maps it, so that no variable is written for it
  const written = (node: object, nodeId: string): object => {
    const values = labelledValuesOfNode(node);
    if (!values.some(({ label }) => mapped?.has(label))) return node;
    const copy: Record<string, unknown> = { ...node };
    const of = `of the node ${shownInMessage(nodeId)}`;
    for (const notice of takeOutSuppliedValues(copy, values, mapped, of)) {
      tell(notice);
    }
    return copy;
  };
  const files: VirtualFile[] = [fileOf(`${folder}/${name}.json`, tree, id)];
  for (const [nodeId, node] of [...nodes].sort(([a], [b]) =>
    compareOrdinal(a, b)
  )) {
    const type = journeyNodeTypeOf(node, nodeId);
    const nodeName = encodedName(
      journeyNodeStem(
        nodeId,
        journeyTextOf(treeNodes.get(nodeId), 'displayName')
      )
    );
    files.push(
      fileOf(
        `${folder}/nodes/${nodeName}.json`,
        written(node as object, nodeId),
        nodeId
      )
    );
    if (!JOURNEY_CONTAINER_NODE_TYPES.includes(type)) continue;
    const references = journeyMemberOf(node, 'nodes');
    if (!Array.isArray(references)) {
      throw new JourneyRefused(
        'one of its page nodes holds no list of its nodes'
      );
    }
    // a list with a hole is read as it is: the entry that is not there is not an object that names a node
    for (let index = 0; index < references.length; index += 1) {
      const reference: unknown = references[index];
      const innerId = journeyTextOf(reference, '_id');
      if (innerId === undefined) {
        throw new JourneyRefused(
          'one of its page nodes names a node that has no id'
        );
      }
      const inner = innerNodes.get(innerId);
      if (inner === undefined) {
        throw new JourneyRefused(
          'one of its page nodes names a node that the export lacks'
        );
      }
      journeyNodeTypeOf(inner, innerId);
      const innerName = encodedName(
        journeyNodeStem(innerId, journeyTextOf(reference, 'displayName'))
      );
      files.push(
        fileOf(
          `${folder}/nodes/${nodeName}/${innerName}.json`,
          written(inner as object, innerId),
          innerId
        )
      );
    }
  }
  try {
    buildFileSet({ files, ownedFolders: [] });
  } catch {
    throw new JourneyRefused(
      'two of its files have the same name, or a name is not the name of a file'
    );
  }
  return files;
}

/**
 * Say, for a journey that was split, whether its validation found anything. The same validation that the export prints a count of.
 * @param {string} realmFolder the folder of the realm
 * @param {string} id the id of the journey
 * @param {unknown} journey the export of the journey
 * @returns {PullFinding | undefined} one `notice` for the journey, or undefined when the validation found nothing
 */
function validationNoticeOfJourney(
  realmFolder: string,
  id: string,
  journey: unknown
): PullFinding | undefined {
  const notice = (message: string): PullFinding => ({
    kind: 'notice',
    id: `${realmFolder}/${id}`,
    message,
  });
  let findings: JourneyValidationFinding[];
  try {
    findings = validateJourneysExport({
      trees: { [id]: journey as SingleTreeExportInterface },
    });
  } catch {
    return notice('its validation could not be run');
  }
  if (findings.length === 0) return undefined;
  const errors = findings.filter((found) => found.severity === 'error').length;
  const warnings = findings.length - errors;
  return notice(
    `its validation found ${errors} ${errors === 1 ? 'error' : 'errors'} and ${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`
  );
}

/** The first line of the error of a node that could not be read: the type and the id of the node. */
const NODE_READ_TITLE = /^Error reading (\S+) node (.+)$/;

/** How many errors deep the search for the nodes of a failed journey goes, and how many errors it looks at. */
const NODE_SEARCH_DEPTH = 12;
const NODE_SEARCH_ERRORS = 1000;

/**
 * The ids of the nodes that an error of the export of a journey says could not be read. The export reads every node of a journey, and
 * names each one that fails in an error of its own: a node of the tree in an error that wraps the answer of the tenant, a node
 * inside a page node in an error that holds that error as text. The error is a copy without the requests (see `withoutRequest`).
 * @param {Error} copy the error of the journey, without its requests
 * @returns {string[]} the ids, each once, in ordinal order
 */
function nodeIdsOfFailure(copy: Error): string[] {
  const ids = new Set<string>();
  let looked = 0;
  const visit = (error: unknown, depth: number): void => {
    if (!(error instanceof Error) || depth > NODE_SEARCH_DEPTH) return;
    looked += 1;
    if (looked > NODE_SEARCH_ERRORS) return;
    const found = NODE_READ_TITLE.exec(error.message.split('\n', 1)[0]);
    if (found) ids.add(found[2]);
    const inner = (error as { originalErrors?: unknown }).originalErrors;
    if (Array.isArray(inner)) {
      for (const next of inner) visit(next, depth + 1);
    }
  };
  visit(copy, 0);
  return [...ids].sort(compareOrdinal);
}

/**
 * Whether the tenant answered 404 for the tree of a journey itself, which says that the realm has no such journey. A 404 for a node
 * of a journey that exists is not that: the export names the node in the error that wraps the answer, and a tree that was read has
 * nodes to name. Such an error is the failure of the journey, which names the nodes (see `findingOfJourneyFailure`).
 * @param {unknown} error what the read of the one journey threw
 * @returns {boolean} true for a 404 of the tree and no failed node
 */
function isNotFoundOfTree(error: unknown): boolean {
  const copy = withoutRequest(error);
  return httpStatusBelow(copy) === 404 && nodeIdsOfFailure(copy).length === 0;
}

/**
 * The finding of a journey that the export could not read. When the error names nodes that could not be read (a node that the
 * tenant does not have is the usual case), the finding names them, so that a person can find them; it never holds a request, a
 * token or a value that the tenant answered.
 * @param {string} realmFolder the folder of the realm
 * @param {JourneyFailure} failure the journey and the error
 * @returns {PullFinding} the `unreadable` finding, with `<realm folder>/<id>` for its id (the realm folder when the error names no journey)
 */
function findingOfJourneyFailure(
  realmFolder: string,
  failure: JourneyFailure
): PullFinding {
  const copy = withoutRequest(failure.error);
  const status = statusWords(copy);
  if (failure.id === undefined) {
    return {
      kind: 'unreadable',
      id: realmFolder,
      message: `a journey of the realm could not be read${status}`,
    };
  }
  const nodes = nodeIdsOfFailure(copy);
  const shown = nodes.slice(0, 10).map(shownInMessage).join(', ');
  const more = nodes.length > 10 ? ` and ${nodes.length - 10} more` : '';
  // a journey that another journey needs says so, so that a caller can tell it from one that was asked for
  // a member that the module sets only sometimes is read as the module set it: a changed `Object.prototype` sets none
  const journey = ownOf(failure, 'needed')
    ? 'the journey that another journey needs'
    : 'the journey';
  return {
    kind: 'unreadable',
    id: `${realmFolder}/${failure.id}`,
    message:
      nodes.length === 0
        ? `${journey} could not be read${status}`
        : `${nodes.length === 1 ? 'a node' : 'nodes'} of ${journey} could not be read${status}: ${shown}${more}`,
  };
}

/** What `splitJourneysOfRealm` leaves of one realm. */
type JourneysSplit = {
  files: VirtualFile[];
  findings: PullFinding[];
  /** true when every journey that the realm listed has its files: the folder is owned only then */
  complete: boolean;
};

/**
 * Split the journeys of one realm into the files of a file set, and say what could not be written. The journeys are taken in the
 * ordinal order of their ids, so that the same export gives the same files whatever order the tenant answered in, and of two
 * journeys that have one folder name (their ids differ only in case or Unicode form) the one that sorts first keeps the name.
 * Pure: the journeys are not changed.
 * @param {string} realmFolder the folder of the realm below `realms`
 * @param {unknown} trees what the export gave for the realm, the export of each journey by the id of the journey
 * @param {JourneyFailure[]} failed the journeys that the realm listed and that could not be read
 * @returns {JourneysSplit} the files, the findings (the ids are `<realm folder>/<id>`), and whether nothing is missing
 */
function splitJourneysOfRealm({
  realmFolder,
  trees,
  failed,
  names: variables,
  mapped,
}: {
  realmFolder: string;
  trees: unknown;
  failed: JourneyFailure[];
  names: ReferenceNamer;
  mapped?: ReadonlySet<string>;
}): JourneysSplit {
  const files: VirtualFile[] = [];
  const findings: PullFinding[] = failed.map((failure) =>
    findingOfJourneyFailure(realmFolder, failure)
  );
  let complete = failed.length === 0;
  let entries: [string, unknown][];
  try {
    if (!isJsonObject(trees)) throw new Error('not an object');
    entries = Object.entries(trees).sort(([a], [b]) => compareOrdinal(a, b));
  } catch {
    findings.push({
      kind: 'unreadable',
      id: realmFolder,
      message: 'the journeys of the realm are not an object that can be read',
    });
    return { files, findings, complete: false };
  }
  const refusals = new Map<string, PullFinding>();
  const ids: string[] = [];
  for (const [id] of entries) {
    const why = refusalOfJourneyId(id);
    if (why === undefined) {
      ids.push(id);
    } else {
      refusals.set(id, {
        kind: 'refused',
        id: `${realmFolder}/${id}`,
        message: why,
      });
    }
  }
  const { names, collisions, refused } = assignFileNames(ids, nameInFolder);
  const collided = new Map(
    collisions.map((collision) => [collision.id, collision.firstId])
  );
  const unnamed = new Set(refused.map((one) => one.id));
  for (const [id, journey] of entries) {
    const refusal = refusals.get(id);
    if (refusal) {
      findings.push(refusal);
      complete = false;
      continue;
    }
    const first = collided.get(id);
    if (first !== undefined) {
      findings.push({
        kind: 'collision',
        id: `${realmFolder}/${id}`,
        firstId: `${realmFolder}/${first}`,
        message: 'another journey has the same file name',
      });
      complete = false;
      continue;
    }
    const name = names.get(id);
    if (name === undefined || unnamed.has(id)) {
      findings.push({
        kind: 'refused',
        id: `${realmFolder}/${id}`,
        message: 'its id leaves no name of a folder',
      });
      complete = false;
      continue;
    }
    const told: string[] = [];
    try {
      files.push(
        ...filesOfJourney({
          realmFolder,
          id,
          name,
          journey,
          names: variables,
          tell: (message) => told.push(message),
          mapped,
        })
      );
    } catch (error) {
      findings.push({
        kind: 'refused',
        id: `${realmFolder}/${id}`,
        message:
          error instanceof JourneyRefused || error instanceof SecretRefusal
            ? error.message
            : 'its export cannot be read',
      });
      complete = false;
      continue;
    }
    for (const message of told) {
      findings.push({ kind: 'notice', id: `${realmFolder}/${id}`, message });
    }
    const notice = validationNoticeOfJourney(realmFolder, id, journey);
    if (notice) findings.push(notice);
  }
  return { files, findings, complete };
}

/**
 * Split what the tenant answered for each realm into a file set, and say what could not be written. Pure: no tenant, no file, no
 * output, and the answers are not changed.
 * - A realm that is not a name or a path of names (`..`, `a%2fb`, `;x`, `${x}`) is a `refused` finding and leaves no file. A realm
 *   whose read failed is an `unreadable` finding with the status of the answer and leaves no file and no owned folder, so that a
 *   caller that cleans owned folders has nothing to remove for it. A realm whose folder is the folder of an earlier realm on a file
 *   system that ignores case or Unicode form is a `collision` finding and leaves nothing.
 * - The journeys of a realm are split by `splitJourneysOfRealm`. The realm owns its folder of journeys only when every journey that
 *   it listed has its files.
 * @param {JourneysOfRealm[]} answers what the tenant answered, realm by realm
 * @returns {PullResult} the file set of every realm that was read, and the findings, realm by realm in the order given
 */
function splitJourneysOfRealms(
  answers: JourneysOfRealm[],
  owns: boolean
): PullResult {
  const files: VirtualFile[] = [];
  const ownedFolders: string[] = [];
  const findings: PullFinding[] = [];
  const firstOfFolder = new Map<string, string>();
  const scriptsOfRealms = new Map<string, unknown[]>();
  // one namer for the variables of the pull
  const variables = createVariableNames();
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
    if (Object.hasOwn(answer, 'error')) {
      findings.push({
        kind: 'unreadable',
        id: realmFolder,
        message: `the realm could not be read${statusWords((answer as { error: unknown }).error)}`,
      });
      continue;
    }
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
    const read = answer as {
      trees: unknown;
      failed?: JourneyFailure[];
      scripts?: unknown[];
      findings?: PullFinding[];
      mappedLabels?: ReadonlySet<string>;
    };
    const failed = ownOf(read, 'failed');
    const result = splitJourneysOfRealm({
      realmFolder,
      trees: read.trees,
      failed: Array.isArray(failed) ? failed : [],
      names: variables,
      mapped: ownOf(read, 'mappedLabels'),
    });
    files.push(...result.files);
    // a pull that was given a selection owns no folder: the journeys that it left out are still there
    if (owns && result.complete) {
      ownedFolders.push(`realms/${realmFolder}/journeys`);
    }
    findings.push(...result.findings);
    const found = ownOf(read, 'findings');
    if (Array.isArray(found)) findings.push(...found);
    const scripts = ownOf(read, 'scripts');
    if (Array.isArray(scripts) && scripts.length > 0) {
      scriptsOfRealms.set(answer.realm, scripts);
    }
  }
  if (scriptsOfRealms.size > 0) {
    // the files of a script are the files that the pull of the scripts writes, and no folder of the scripts is owned: it holds
    // scripts that no journey needs
    try {
      const split = splitScriptsConfig({
        scripts: Object.fromEntries(scriptsOfRealms),
      });
      files.push(...split.fileSet.files);
      findings.push(...split.findings);
    } catch {
      // an entry that is not data (a revoked `Proxy`) makes the split of the scripts throw: the journeys are still written
      findings.push({
        kind: 'refused',
        id: 'scripts',
        message: 'the scripts that the journeys need could not be read',
      });
    }
  }
  return { fileSet: buildFileSet({ files, ownedFolders }), findings };
}

/** Whether what a caller gave for the scripts of a realm is a list: a revoked `Proxy` is not one, and nothing that it says is read. */
function isListOfScripts(value: unknown): value is unknown[] {
  try {
    return Array.isArray(value);
  } catch {
    return false;
  }
}

/**
 * Split the journeys that a tenant answered into a file set: a folder for each journey with its tree and a file for each of its
 * nodes, in the folder of its realm, and the files of the scripts that are given, which are the files that the split of the scripts
 * makes for them (`splitScriptsConfig`), in the folders of the scripts of the realm. Pure: it reads no tenant and no file, and
 * prints nothing. See `pullJourneys` for what the files hold and what a finding is.
 * @param {object} options the options
 * @param {Record<string, unknown>} options.journeys what the export gave for each realm, by the name of the realm: the export of each journey by its id, as `exportJourneys` gives it (its `trees`); the answers are not changed
 * @param {Record<string, unknown[]>} options.scripts Optional. The scripts that the journeys need, for each realm of `journeys`, as the tenant has them (as `readScripts` gives them); the scripts of a realm that is not written (it is refused, collides with another or is not in `journeys`) are left out. None when it is left out; the answers are not changed
 * @returns {PullResult} the file set, and the findings (the ids are `<realm folder>/<id>`); the file set owns the folder of the journeys of a realm when every journey of it was written, and never a folder of scripts
 */
export function splitJourneys({
  journeys,
  scripts,
}: {
  journeys: Record<string, unknown>;
  scripts?: Record<string, unknown[]>;
}): PullResult {
  return splitJourneysOfRealms(
    Object.entries(journeys).map(([realm, trees]) => {
      const own =
        scripts !== undefined && Object.hasOwn(scripts, realm)
          ? scripts[realm]
          : undefined;
      return isListOfScripts(own)
        ? { realm, trees, scripts: own }
        : { realm, trees };
    }),
    true
  );
}

// ── What a journey needs ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The types whose objects a pull and a push of the journeys follow from a journey, by their keys in the registry of the
 * configuration types. A type is added to this list by the change that makes the pull and the push follow it; a key that is not on it
 * is refused, and the refusal names the keys that are.
 */
const JOURNEY_DEPENDENCIES: readonly ConfigType[] = ['journeys', 'scripts'];

/** The most keys that a list of dependencies is read for: a longer list is not a list of the keys of types. */
const MAX_JOURNEY_DEPENDENCIES = 100;

/** The end of every refusal of the dependencies: which keys a list can hold. */
const WHICH_DEPENDENCIES = `it can hold ${JOURNEY_DEPENDENCIES.join(' and ')}`;

/**
 * Check the dependencies that a caller put among the options of a pull or a push, and make the copy of them that the code works
 * with. The list counts only as a member of the options themselves that is a plain value (not a getter, not one that only the
 * prototype chain holds), and is read once. Every entry has to be a plain value of the list that is the key of a type that the
 * journeys follow; a hole, a getter, an entry that is not a text, a key that is not on the list of the types and a list that is
 * longer than the types are refused, and so is anything that throws when it is read (a revoked `Proxy`, a getter). The reason is a
 * fixed sentence that holds nothing of what the caller gave, and names the keys that are allowed.
 * @param {object} options the options that the caller gave
 * @returns {{ follows: ReadonlySet<ConfigType> } | { refusal: string }} the keys, or why the list is refused; a list that is left out, or is `undefined`, is every key
 */
function checkJourneyDependencies(
  options: object
): { follows: ReadonlySet<ConfigType> } | { refusal: string } {
  try {
    const given = ownPlainMember(options, 'dependencies');
    if (given === null) {
      return {
        refusal: `the dependencies are not a plain value: ${WHICH_DEPENDENCIES}`,
      };
    }
    if (given === undefined || given.value === undefined) {
      return { follows: new Set(JOURNEY_DEPENDENCIES) };
    }
    const list = given.value;
    const notAList = {
      refusal: `the dependencies are not a list of the keys of types: ${WHICH_DEPENDENCIES}`,
    };
    if (!Array.isArray(list)) return notAList;
    // the length of a list is a value of its own that does not show among its keys
    const length = Object.getOwnPropertyDescriptor(list, 'length');
    const count =
      length !== undefined && Object.hasOwn(length, 'value')
        ? length.value
        : undefined;
    if (
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      count > MAX_JOURNEY_DEPENDENCIES
    ) {
      return notAList;
    }
    const follows = new Set<ConfigType>();
    for (let index = 0; index < count; index++) {
      const entry = ownPlainMember(list, String(index));
      if (
        entry === undefined ||
        entry === null ||
        typeof entry.value !== 'string'
      ) {
        return notAList;
      }
      if (!JOURNEY_DEPENDENCIES.includes(entry.value)) {
        return {
          refusal: `a dependency is not a type that the journeys follow: ${WHICH_DEPENDENCIES}`,
        };
      }
      follows.add(entry.value);
    }
    return { follows };
  } catch {
    // a getter or a trap of the caller's object threw, or a revoked `Proxy` was given: what it said is not repeated
    return {
      refusal: `the dependencies could not be read: ${WHICH_DEPENDENCIES}`,
    };
  }
}

/** Whether the result of {@link checkJourneyDependencies} is a refusal: the member `refusal` is its own, never one of the prototype chain. */
function isJourneyRefusal(
  checked: { follows: ReadonlySet<ConfigType> } | { refusal: string }
): checked is { refusal: string } {
  return Object.hasOwn(checked, 'refusal');
}

/**
 * Read the switch of the validation that a caller put among the options of a push once: it counts only as a member of the options
 * themselves that is a plain value (not a getter, not one that is not enumerable, not one that only the prototype chain holds), and
 * only `true` and `false` are switches. A switch that is left out, or is `undefined`, is `true`: the journeys are validated. The
 * reason for a refusal is a fixed sentence that holds nothing of what the caller gave.
 * @param {object} options the options that the caller gave
 * @returns {boolean | { refusal: string }} whether the journeys are validated, or why the switch is refused
 */
function checkJourneyValidation(
  options: object
): boolean | { refusal: string } {
  try {
    const given = ownPlainMember(options, 'validate');
    if (given === null) {
      return { refusal: 'the validation switch is not a plain value' };
    }
    if (given === undefined || given.value === undefined) return true;
    if (typeof given.value !== 'boolean') {
      return { refusal: 'the validation switch is not true or false' };
    }
    return given.value;
  } catch {
    // a trap of a `Proxy` that holds the options threw, or it was revoked: what it said is not repeated
    return { refusal: 'the validation switch could not be read' };
  }
}

/**
 * Read the selection that a caller put among the options once: it counts only as a member of the options themselves, and an
 * accessor of the caller that throws is a selection that cannot be read, whatever it said.
 * @param {object} options the options that the caller gave
 * @returns {{ select: unknown } | { refusal: string }} what the options hold for `select`, or why it cannot be read
 */
function selectionGiven(
  options: object
): { select: unknown } | { refusal: string } {
  try {
    return { select: selectionOf(options) };
  } catch {
    return { refusal: 'the selection could not be read' };
  }
}

/**
 * The selection that a push, or a merge, was given, checked and copied.
 * @param {object} options the options that the caller gave
 * @returns {ObjectSelector | undefined} the copy that is worked with, or undefined when the options hold no selection
 * @throws {FrodoError} if the selection is refused or cannot be read; the message holds nothing of what the caller gave
 */
function selectorOfPush(options: object): ObjectSelector | undefined {
  const given = selectionGiven(options);
  if (Object.hasOwn(given, 'refusal')) {
    throw new FrodoError('The selection could not be read.');
  }
  const { select } = given as { select: unknown };
  return select === undefined ? undefined : selectorOrThrow(select);
}

/**
 * The nodes of the export of a journey: the nodes of its tree and the inner nodes of its page nodes. A member that is not an object
 * has no nodes, and the split says what is wrong with such an export.
 * @param {unknown} journey the export of the journey
 * @returns {unknown[]} the nodes, the nodes of the tree first, in the order of their members
 */
function nodesOfJourneyExport(journey: unknown): unknown[] {
  try {
    return [
      ...journeyEntriesOf(journey, 'nodes').values(),
      ...journeyEntriesOf(journey, 'innerNodes').values(),
    ];
  } catch {
    // a member that is not an object, or a getter that threw: the journey is refused by the split, and names no dependency
    return [];
  }
}

/**
 * The id of the script that a node names: a node of a type that uses its script (the rule of the export and of the validation,
 * `hasScriptDependency`), whose script is an id and not `[Empty]`. The members of the node are read as members that it holds
 * itself, so that nothing on `Object.prototype` can name a script, or switch one on.
 * @param {unknown} node the node
 * @returns {string | undefined} the id of the script, or undefined when the node names none
 */
function scriptIdOfNode(node: unknown): string | undefined {
  const type = journeyTextOf(journeyMemberOf(node, '_type'), '_id');
  const script = journeyTextOf(node, 'script');
  if (type === undefined || script === undefined) return undefined;
  if (script === emptyScriptPlaceholder) return undefined;
  const view = {
    _type: { _id: type },
    useScript: journeyMemberOf(node, 'useScript'),
    useFilterScript: journeyMemberOf(node, 'useFilterScript'),
  } as unknown as NodeSkeleton;
  return hasScriptDependency(view) ? script : undefined;
}

/**
 * The scripts that the nodes of the export of a journey name, each once, in the order of the nodes.
 * @param {unknown} journey the export of the journey
 * @returns {string[]} the ids of the scripts
 */
function scriptIdsOfJourney(journey: unknown): string[] {
  const ids = new Set<string>();
  for (const node of nodesOfJourneyExport(journey)) {
    const id = scriptIdOfNode(node);
    if (id !== undefined) ids.add(id);
  }
  return [...ids];
}

/**
 * The journeys that the export of a journey needs: the journeys that the nodes of its tree name (an inner journey node and a back
 * channel initialization node), each once, in the order of the nodes. The members of the node are read as members that it holds
 * itself.
 * @param {unknown} journey the export of the journey
 * @returns {string[]} the ids of the journeys
 */
function innerJourneyIdsOf(journey: unknown): string[] {
  const ids = new Set<string>();
  try {
    for (const node of journeyEntriesOf(journey, 'nodes').values()) {
      const type = journeyTextOf(journeyMemberOf(node, '_type'), '_id');
      const tree = journeyTextOf(node, 'tree');
      if (
        type !== undefined &&
        tree !== undefined &&
        treeDependencyNodeTypes.has(type)
      ) {
        ids.add(tree);
      }
    }
  } catch {
    // a member that is not an object, or a getter that threw: the journey is refused by the split, and names no dependency
  }
  return [...ids];
}

/**
 * The id of the journey that a selection names by its id, when it names one.
 * @param {ObjectSelector} selector the selection, as {@link selectionOfPull} checked it
 * @returns {string | undefined} the id, or undefined for a selection by name or by prefixes
 */
function idOfSelection(selector: ObjectSelector): string | undefined {
  return Object.hasOwn(selector, 'id') ? (selector.id as string) : undefined;
}

/**
 * The ids of the journeys that a selection names in a realm that is read: the one id, or the journeys of the list of the realm
 * that the name or the prefixes name, in the order of their ids. Nothing is read for an id.
 * @param {ObjectSelector} selector the selection
 * @param {string} realmFolder the folder of the realm
 * @param {PullFinding[]} findings where the finding goes for a name that no journey has
 * @param {State} state the state, which is set to the realm
 * @returns {Promise<string[]>} the ids
 * @throws {FrodoError} if the list of the journeys cannot be read
 */
async function idsOfSelection(
  selector: ObjectSelector,
  realmFolder: string,
  findings: PullFinding[],
  state: State
): Promise<string[]> {
  const id = idOfSelection(selector);
  if (id !== undefined) return [id];
  const ids: string[] = [];
  for (const entry of await readJourneys({ state })) {
    const named = journeyTextOf(entry, '_id');
    // the name of a journey is its id
    if (
      named !== undefined &&
      isSelected(selector, { id: named, name: named })
    ) {
      ids.push(named);
    }
  }
  ids.sort(compareOrdinal);
  if (ids.length === 0) {
    const finding = notFoundInRealm(selector, realmFolder, []);
    if (finding) findings.push(finding);
  }
  return ids;
}

/**
 * Read what a pull of the journeys reads in one realm: the journeys that were asked for (every journey of the realm, or those that
 * the selection names), those that they need when `journeys` is among the dependencies and a selection was given, and the scripts
 * that the journeys need when `scripts` is. The state is set to the realm.
 * @param {object} options the options
 * @param {string} options.realm the realm
 * @param {string} options.realmFolder the folder of the realm
 * @param {ObjectSelector | undefined} options.selector the selection, none for every journey
 * @param {ReadonlySet<ConfigType>} options.follows the dependencies
 * @param {State} options.state the state
 * @returns {Promise<JourneysOfRealm>} what was read, and the findings of the reads
 * @throws {FrodoError} if the list of the journeys cannot be read
 */
async function readJourneysOfRealm({
  realm,
  realmFolder,
  selector,
  follows,
  state,
}: {
  realm: string;
  realmFolder: string;
  selector: ObjectSelector | undefined;
  follows: ReadonlySet<ConfigType>;
  state: State;
}): Promise<JourneysOfRealm> {
  const failed: JourneyFailure[] = [];
  const findings: PullFinding[] = [];
  // the journeys that were read, by their ids: an id such as `__proto__` is an id like any other
  let trees: Record<string, unknown>;
  if (selector === undefined) {
    const title = `Error exporting the ${getCurrentRealmName(state)} realm journey `;
    const exported = await exportJourneys({
      options: JOURNEY_PULL_OPTIONS,
      resultCallback: (error) => {
        if (!error) return;
        // the export names the journey in the message of its error, and in nothing that a caller could take for a field
        failed.push({
          id: error.message.startsWith(title)
            ? error.message.slice(title.length)
            : undefined,
          error,
        });
      },
      state,
    });
    trees = exported.trees;
  } else {
    trees = Object.create(null);
    // an id goes into the path of a request, so one that is not one name sends none
    const readOne = async (id: string, needed: boolean): Promise<boolean> => {
      const why = refusalOfJourneyId(id);
      if (why !== undefined) {
        findings.push({
          kind: 'refused',
          id: `${realmFolder}/${id}`,
          message: why,
        });
        return false;
      }
      try {
        // the read of one journey, as the export reads it, and not the export of one journey: that one keeps the journey in a list that
        // it keys by the id with an assignment, which an id such as `__proto__` is not a key of; the split says what the validation finds
        trees[id] = stripExportMetadata(
          await exportSingleJourney({
            journeyId: id,
            options: JOURNEY_PULL_OPTIONS,
            state,
          })
        );
        return true;
      } catch (error) {
        const notFound =
          !needed &&
          idOfSelection(selector) !== undefined &&
          isNotFoundOfTree(error)
            ? notFoundInRealm(selector, realmFolder, [])
            : undefined;
        if (notFound) findings.push(notFound);
        else failed.push({ id, error, ...(needed ? { needed } : {}) });
        return false;
      }
    };
    const requested = new Set<string>();
    const read: string[] = [];
    for (const id of await idsOfSelection(
      selector,
      realmFolder,
      findings,
      state
    )) {
      requested.add(id);
      if (await readOne(id, false)) read.push(id);
    }
    if (follows.has('journeys')) {
      // a worklist and not a recursion, so that a long chain of journeys is no depth of calls; an id that was asked for already ends a circle
      for (let at = 0; at < read.length; at++) {
        for (const inner of innerJourneyIdsOf(trees[read[at]])) {
          if (requested.has(inner)) continue;
          requested.add(inner);
          if (await readOne(inner, true)) read.push(inner);
        }
      }
    }
  }
  const scripts: unknown[] = [];
  if (follows.has('scripts')) {
    const ids = new Set<string>();
    for (const journey of Object.keys(trees)) {
      for (const id of scriptIdsOfJourney(trees[journey])) ids.add(id);
    }
    // one request for each script, in the order of the ids, whatever the number of the journeys that name it
    for (const id of [...ids].sort(compareOrdinal)) {
      const why = refusalOfJourneyId(id);
      if (why !== undefined) {
        findings.push({
          kind: 'refused',
          id: `${realmFolder}/${id}`,
          message: `a script that a journey needs: ${why}`,
        });
        continue;
      }
      try {
        scripts.push(await readScript({ scriptId: id, state }));
      } catch (error) {
        findings.push({
          kind: 'unreadable',
          id: `${realmFolder}/${id}`,
          message: `a script that a journey needs could not be read${statusWords(withoutRequest(error))}`,
        });
      }
    }
  }
  // the mappings are read only when a node has a value that a secret label could supply
  let mappedLabels: ReadonlySet<string> | undefined;
  if (hasLabelledValue(trees)) {
    const mapped = await mappedSecretLabelsForPull(state);
    mappedLabels = mapped.labels;
    if (mapped.notice) {
      findings.push({
        kind: 'notice',
        id: realmFolder,
        message: mapped.notice,
      });
    }
  }
  return {
    realm,
    trees,
    failed,
    ...(mappedLabels ? { mappedLabels } : {}),
    ...(scripts.length > 0 ? { scripts } : {}),
    ...(findings.length > 0 ? { findings } : {}),
  };
}

/** Whether a node of a journey, also one inside a page node, has a value that a secret label could supply. */
function hasLabelledValue(trees: Record<string, unknown>): boolean {
  return Object.values(trees).some((journey) =>
    ['nodes', 'innerNodes'].some((key) => {
      const nodes = journeyMemberOf(journey, key);
      return (
        isJsonObject(nodes) &&
        Object.values(nodes).some(
          (node) => labelledValuesOfNode(node).length > 0
        )
      );
    })
  );
}

/**
 * Pull the journeys: for every realm that is visited, read the journeys of the realm as the export of the library does it, with
 * none of the dependencies that the export follows by itself, and the dependencies that this pull follows (see the facade method
 * `pullJourneys`), and split them. A realm whose read fails is the finding of that realm and gives no file set for it: an empty
 * file set would own the folder, and a caller that cleans an owned folder would remove every journey that it holds. A journey that
 * cannot be read is the finding of that journey, and the others of its realm are still pulled.
 * @experimental The dependencies that a pull and a push of the journeys follow, and the files that they write for them, may change in any release.
 * @param {object} options the options
 * @param {string} options.realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {ObjectSelector} options.select Optional. The journey or journeys to pull (see the facade method `pullJourneys`); every journey when it is left out. It counts only when the options hold it themselves
 * @param {ConfigType[]} options.dependencies Optional. The keys of the types whose objects a journey needs and that are pulled with it (see the facade method `pullJourneys`); `journeys` and `scripts` when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullJourneys(options: {
  realm?: string;
  select?: ObjectSelector;
  dependencies?: ConfigType[];
  state: State;
}): Promise<PullResult> {
  const { realm, state } = options;
  // what the caller gave is checked before anything else is looked at: a refusal is the whole answer, and nothing is sent
  const given = selectionGiven(options);
  if (Object.hasOwn(given, 'refusal')) {
    return {
      fileSet: buildFileSet({ files: [], ownedFolders: [] }),
      findings: [
        { kind: 'refused', message: (given as { refusal: string }).refusal },
      ],
    };
  }
  const { selector, refused } = selectionOfPull({
    select: (given as { select: unknown }).select,
  });
  if (refused) return refused;
  const checked = checkJourneyDependencies(options);
  if (isJourneyRefusal(checked)) {
    return {
      fileSet: buildFileSet({ files: [], ownedFolders: [] }),
      findings: [{ kind: 'refused', message: checked.refusal }],
    };
  }
  const { follows } = checked;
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
  let visits: string[];
  try {
    visits = await realmsToVisit({
      realm,
      realmNames: async () =>
        (await getRealms({ state })).map((r) => listedRealm(r) as string),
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
  const answers: JourneysOfRealm[] = [];
  for (const visit of visits) {
    const realmFolder = realmFolderIfName(visit);
    // a realm that is not a name is not read: the split says so
    if (realmFolder === undefined) {
      answers.push({ realm: visit, error: undefined });
      continue;
    }
    try {
      answers.push(
        await inRealm({
          realm: visit,
          state,
          work: () =>
            readJourneysOfRealm({
              realm: visit,
              realmFolder,
              selector,
              follows,
              state,
            }),
        })
      );
    } catch (error) {
      answers.push({ realm: visit, error });
    }
  }
  return splitJourneysOfRealms(answers, selector === undefined);
}

/**
 * The journeys of one realm of a file set, read for a push: one result for each folder of a journey.
 * @property {string} id the id of the journey: the `_id` of its file; the path of the file when the folder could not be used
 * @property {string} path the path of the file of the journey
 * @property {SingleTreeExportInterface} journey Optional. What the import takes for the journey: the tree, and its nodes and inner nodes, with the placeholders filled, and the scripts that its nodes name when the scripts are a dependency; not there when the folder could not be used
 * @property {Error} error Optional. Why the folder could not be used; never holds the id or a value of a file
 * @property {boolean} selected Optional. Only for a read of a realm that was given a selection and failed: true when the folder holds a journey that the selection names, so that the error is about that journey (see `SelectionRead`)
 * @property {string} skipped Optional. Only for a read of a realm that was given a selection: why a folder that could not be used is left alone, because the journey that was selected was found in another folder (see `SelectionRead`)
 * @property {Error} blocked Optional. Why a journey that was read is not pushed: a script or a journey that it needs cannot be pushed. It names the script or the journey that it needs, by its id as it is shown in a message
 */
type JourneyRead = {
  id: string;
  path: string;
  journey?: SingleTreeExportInterface;
  error?: Error;
  selected?: boolean;
  skipped?: string;
  blocked?: Error;
};

/** The journeys of one realm of a file set, read for a push. */
type JourneyRealmFiles = {
  realm: string;
  realmFolder?: string;
  reads: JourneyRead[];
  error?: FrodoError;
};

/**
 * Read one JSON file of the folder of a journey as an object, or say why it cannot be used.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} path the path of the file
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, unknown>>} the data of the file, with the placeholders filled
 * @throws {FrodoError} if the file cannot be read or parsed, is gone, or is not a JSON object
 */
async function readJourneyFile(
  reader: FileSetReader,
  path: string,
  state: State
): Promise<Record<string, unknown>> {
  assertFileSetPath(path);
  const data = await readFileSetJson({ reader, path, state });
  if (data === undefined) {
    throw new FrodoError(`The file ${path} is gone.`);
  }
  if (!isJsonObject(data)) {
    throw new FrodoError(`The file ${path} does not hold a JSON object.`);
  }
  return data;
}

/**
 * Refuse a name that a reader listed and that is not one name of a file or of a folder (`..`, `.`, a name with `/` or `\`, an empty
 * name, a control character). Such a name would lead the reader out of the folder, or into another one, so the reader is never asked
 * for it. The message shows the name with the characters of a path made harmless.
 * @param {string} folder the folder that was listed
 * @param {string} name the name in the list
 * @throws {FrodoError} if the name is not one safe name
 */
function assertListedName(folder: string, name: string): void {
  if (!isOneSafeSegment(name)) {
    throw new FrodoError(
      `The reader listed an entry of ${folder} whose name is not one name of a file: "${shownInMessage(name)}".`
    );
  }
}

/**
 * The `*.json` files of a folder, and the folders of a folder, in the order of their names.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} path the path of the folder
 * @returns {Promise<{ files: string[]; folders: string[] }>} the names; none when the folder does not exist
 */
async function listJourneyFolder(
  reader: FileSetReader,
  path: string
): Promise<{ files: string[]; folders: string[] }> {
  const entries = (await listFolderAsSpelled(reader, path)) ?? [];
  const named = entries.map((entry) => ({
    name: entry.name,
    isDirectory: entry.isDirectory,
  }));
  return {
    files: named
      .filter((entry) => !entry.isDirectory && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort(compareOrdinal),
    folders: named
      .filter((entry) => entry.isDirectory)
      .map((entry) => entry.name)
      .sort(compareOrdinal),
  };
}

/** The tree of the folder of a journey, read: the file, its path, and the id that the file holds. */
type JourneyTree = { id: string; path: string; tree: Record<string, unknown> };

/**
 * Read the tree of the folder of one journey, `<name>/<name>.json`: the id of the journey is the `_id` that the file holds, never a
 * part of a file name, and it is one name.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} folder the folder of the journeys of the realm
 * @param {string} name the name of the folder of the journey
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<JourneyTree>} the tree, with its id and the path of its file
 * @throws {FrodoError} if the name is not one name, or the file cannot be used, or holds no `_id` that is one name
 */
async function readJourneyTree(
  reader: FileSetReader,
  folder: string,
  name: string,
  state: State
): Promise<JourneyTree> {
  const path = `${folder}/${name}/${name}.json`;
  // a name that is not one name would lead the reader out of the folder or into another one: the reader is never asked for it
  assertListedName(folder, name);
  const tree = await readJourneyFile(reader, path, state);
  const id = journeyTextOf(tree, '_id');
  if (id === undefined) {
    throw new FrodoError(`The file ${path} holds no _id that is a text.`);
  }
  const why = refusalOfJourneyId(id);
  if (why !== undefined) throw new FrodoError(`The file ${path}: ${why}.`);
  return { id, path, tree };
}

/**
 * Read the nodes of the folder of one journey, `<name>/nodes/*.json`, with the files of the inner nodes of each page node in a folder
 * of `<name>/nodes`, and make what the import takes for the journey. The id of each node is the `_id` that its file holds, and is one
 * name.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} folder the folder of the journeys of the realm
 * @param {string} name the name of the folder of the journey
 * @param {JourneyTree} found the tree of the folder
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<SingleTreeExportInterface>} the journey
 * @throws {FrodoError} if a file cannot be used
 */
async function readJourneyNodes(
  reader: FileSetReader,
  folder: string,
  name: string,
  found: JourneyTree,
  state: State
): Promise<SingleTreeExportInterface> {
  const journey = createSingleTreeExportTemplate({ state });
  journey.tree = found.tree as unknown as TreeSkeleton;
  // keyed by ids that the files choose: an id such as `__proto__` or `toString` is an id like any other
  journey.nodes = Object.create(null);
  journey.innerNodes = Object.create(null);
  journey.scripts = Object.create(null);
  const seen = new Map<string, string>();
  const readNode = async (
    nodePath: string,
    into: Record<string, NodeSkeleton>
  ): Promise<void> => {
    const node = await readJourneyFile(reader, nodePath, state);
    const nodeId = journeyTextOf(node, '_id');
    if (nodeId === undefined) {
      throw new FrodoError(`The file ${nodePath} holds no _id that is a text.`);
    }
    try {
      journeyNodeTypeOf(node, nodeId);
    } catch (error) {
      throw new FrodoError(
        `The file ${nodePath}: ${(error as Error).message}.`
      );
    }
    const earlier = seen.get(nodeId);
    if (earlier !== undefined) {
      throw new FrodoError(
        `The file ${nodePath} holds the node of the file ${earlier}: a node is not pushed twice.`
      );
    }
    seen.set(nodeId, nodePath);
    into[nodeId] = node as unknown as NodeSkeleton;
  };
  const nodesFolder = `${folder}/${name}/nodes`;
  const top = await listJourneyFolder(reader, nodesFolder);
  for (const file of top.files) {
    assertListedName(nodesFolder, file);
    await readNode(`${nodesFolder}/${file}`, journey.nodes);
  }
  for (const inner of top.folders) {
    assertListedName(nodesFolder, inner);
    const innerFolder = `${nodesFolder}/${inner}`;
    for (const file of (await listJourneyFolder(reader, innerFolder)).files) {
      assertListedName(innerFolder, file);
      await readNode(`${innerFolder}/${file}`, journey.innerNodes);
    }
  }
  return journey;
}

/**
 * The read of a folder that cannot be used: its path, and the error without the request.
 * @param {string} path the path of the file of the journey
 * @param {unknown} error what was thrown
 * @returns {JourneyRead} the read, with the path for its id, as it is shown in a message
 */
function failedJourneyRead(path: string, error: unknown): JourneyRead {
  // the error of a reader on a remote store holds its request, with its headers (a bearer token) and its body; a control character of
  // a name that a reader listed is written as `\u0001`, as a message shows it, so that the id never changes what a terminal shows
  return { id: asShown(path), path, error: withoutRequest(error) };
}

/**
 * Read the folder of one journey: the file of the journey, `<name>/<name>.json`, and the files of its nodes, `<name>/nodes/*.json`, with
 * the files of the inner nodes of each page node in a folder of `<name>/nodes`. The id of the journey and of each node is the `_id` that
 * its file holds, never a part of a file name, and every id is one name. The id of a journey that is held by another folder is refused
 * by `readJourneysOfRealmFolder`.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} folder the folder of the journeys of the realm
 * @param {string} name the name of the folder of the journey
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<JourneyRead>} the journey, or the path and the error of the file that cannot be used
 */
async function readJourneyFolder(
  reader: FileSetReader,
  folder: string,
  name: string,
  state: State
): Promise<JourneyRead> {
  const path = `${folder}/${name}/${name}.json`;
  try {
    const found = await readJourneyTree(reader, folder, name, state);
    const journey = await readJourneyNodes(reader, folder, name, found, state);
    return { id: found.id, path, journey };
  } catch (error) {
    return failedJourneyRead(path, error);
  }
}

/** The read of a folder whose journey has the id of the journey of an earlier folder, or differs from it only in case: it is not pushed twice. */
function duplicateJourneyRead(path: string, earlier: string): JourneyRead {
  return {
    id: path,
    path,
    error: new FrodoError(
      `The file ${path} holds a journey whose id is the id of the file ${earlier}, or differs from it only in case, which the server takes for one journey: the journey is not pushed twice.`
    ),
  };
}

/**
 * The name that a pull gives the folder of a journey with an id: the one place that turns an id into the name of a folder, for the
 * ids that a selection holds and the ids that a journey needs alike. It never throws: a value that leaves no name (`.`, `..`, empty)
 * or that is not text is the id of no folder, and is no error.
 * @param {unknown} id the id, as a selection or a node holds it
 * @returns {string | undefined} the name of the folder of the journey, or undefined for a value that has none
 */
function folderNameOfId(id: unknown): string | undefined {
  if (typeof id !== 'string') return undefined;
  try {
    return nameInFolder(id);
  } catch {
    return undefined;
  }
}

/**
 * The start of a name that a pull cut and gave a checksum (`<start>~<8 hexadecimal digits>`), or undefined for any other name.
 * @param {string} name the name of a folder
 * @returns {string | undefined} the start, which is not empty
 */
function cutStartOf(name: string): string | undefined {
  const at = name.length - 9;
  return at > 0 && name[at] === '~' && /^[0-9a-f]{8}$/.test(name.slice(at + 1))
    ? name.slice(0, at)
    : undefined;
}

/**
 * Tell which folder names could be the folder of a journey that a selection names. A folder whose tree cannot be used says nothing of
 * the journey that it holds, so the name of the folder is all that there is to go by. It is the name that a pull gives the folder of
 * the id or the name that the selection holds. For a prefix it is a name that starts with the prefix as it is, with the name that a
 * pull gives the prefix (`ABC:` is `ABC%3A`), or that a pull cut and whose start is a start of the name of the prefix (an id that is
 * longer than the prefix and was cut). The test never throws, whatever the selection holds.
 * @param {ObjectSelector} selector the selection
 * @returns {(name: string) => boolean} true for the name of a folder that could be the folder of a journey that the selection names
 */
function folderTestOfSelection(
  selector: ObjectSelector
): (name: string) => boolean {
  const exact = new Set<string>();
  for (const member of ['id', 'name'] as const) {
    const named = folderNameOfId(ownMemberOf(selector, member));
    if (named !== undefined) exact.add(named);
  }
  const prefixes: string[] = [];
  const named: string[] = [];
  // the selection is the copy that `checkSelector` made: a list of texts that are not empty
  const listed = ownMemberOf(selector, 'prefixes') as string[] | undefined;
  for (const prefix of listed ?? []) {
    prefixes.push(prefix);
    const found = folderNameOfId(prefix);
    if (found !== undefined) named.push(found);
  }
  return (name) => {
    if (exact.has(name) || prefixes.some((prefix) => name.startsWith(prefix))) {
      return true;
    }
    const cut = cutStartOf(name);
    return named.some(
      (start) =>
        name.startsWith(start) || (cut !== undefined && start.startsWith(cut))
    );
  };
}

/**
 * Read the journeys of one realm of a file set that a selection names, and those that they need when `journeys` is a dependency. The
 * tree of every folder is read, to learn which journey the folder holds, and the nodes only of the journeys that are wanted; a folder
 * of another journey is not a result. A folder whose tree cannot be used is a result of its own, as it is for every journey; it says
 * that the journey that was selected is in it when its name is the name that a pull gives the folder of a journey that the selection
 * names, or that a journey that is wanted needs and that no other folder holds. The nodes of a journey that is wanted and cannot be used make a result that says that
 * the journey was selected, whether the selection names the journey or a journey that is wanted needs it.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} folder the folder of the journeys of the realm
 * @param {string[]} folders the names of the folders of the journeys, in the order of their names
 * @param {ObjectSelector} selector the selection
 * @param {boolean} followsJourneys true if the journeys that the selected ones need are wanted too
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<JourneyRead[]>} one result for each folder that could not be used and each folder of a journey that is wanted, in the order of the names
 */
async function readSelectedJourneyFolders(
  reader: FileSetReader,
  folder: string,
  folders: string[],
  selector: ObjectSelector,
  followsJourneys: boolean,
  state: State
): Promise<JourneyRead[]> {
  // by the name of the folder: the folders that could not be used, and then the journeys that were wanted, as they are read
  const reads = new Map<string, JourneyRead>();
  const trees = new Map<string, JourneyTree>();
  const folderOfId = new Map<string, string>();
  const first = new Map<string, string>();
  // the folders whose tree cannot be used
  const unusable: string[] = [];
  for (const name of folders) {
    try {
      const found = await readJourneyTree(reader, folder, name, state);
      const key = found.id.toLowerCase();
      const earlier = first.get(key);
      if (earlier !== undefined) {
        const duplicate = duplicateJourneyRead(found.path, earlier);
        // a journey that the selection names and that is not pushed twice is a failure of a selected journey, as it is without a
        // selection; the folder of one that it does not name is left alone when the selected journey is found in another folder
        reads.set(
          name,
          isSelected(selector, { id: found.id, name: found.id })
            ? { ...duplicate, selected: true }
            : duplicate
        );
        continue;
      }
      first.set(key, found.path);
      trees.set(name, found);
      folderOfId.set(found.id, name);
    } catch (error) {
      unusable.push(name);
      reads.set(
        name,
        failedJourneyRead(`${folder}/${name}/${name}.json`, error)
      );
    }
  }
  const wanted: string[] = [];
  // a journey that is wanted, because the selection names it or because a journey that is wanted needs it, is a journey whose folder
  // failed for a reason of its own: its error stays an error, with its cause, and is never told as a folder that is left alone
  const readNodesOf = async (name: string): Promise<void> => {
    const found = trees.get(name) as JourneyTree;
    try {
      const journey = await readJourneyNodes(
        reader,
        folder,
        name,
        found,
        state
      );
      reads.set(name, { id: found.id, path: found.path, journey });
      wanted.push(name);
    } catch (error) {
      reads.set(name, {
        ...failedJourneyRead(found.path, error),
        selected: true,
      });
    }
  };
  for (const [name, found] of trees) {
    // the name of a journey is its id
    if (isSelected(selector, { id: found.id, name: found.id })) {
      await readNodesOf(name);
    }
  }
  // the ids of the journeys that a journey that is wanted needs and that no folder whose tree could be used holds
  const missing = new Set<string>();
  if (followsJourneys) {
    // a worklist and not a recursion, so that a long chain of journeys is no depth of calls, and a circle ends: a folder is read once
    for (let at = 0; at < wanted.length; at++) {
      const journey = (reads.get(wanted[at]) as JourneyRead).journey;
      for (const inner of innerJourneyIdsOf(journey)) {
        const name = folderOfId.get(inner);
        if (name === undefined) missing.add(inner);
        else if (!reads.has(name)) await readNodesOf(name);
      }
    }
  }
  // A folder whose tree cannot be used says nothing of the journey that it holds, so it is one that nobody can tell the owner of, and is
  // left alone when a selected journey is found in another folder. A folder that has the name that a pull gives the folder of a journey
  // that the selection names, or of one that is needed and that no other folder holds, is taken for the folder of that journey: its
  // error is the error of a journey that is wanted.
  const folderOfSelected = folderTestOfSelection(selector);
  const foldersOfMissing = new Set<string>();
  for (const id of missing) {
    const named = folderNameOfId(id);
    if (named !== undefined) foldersOfMissing.add(named);
  }
  for (const name of unusable) {
    if (folderOfSelected(name) || foldersOfMissing.has(name)) {
      reads.set(name, { ...(reads.get(name) as JourneyRead), selected: true });
    }
  }
  return folders.flatMap((name) => reads.get(name) ?? []);
}

/**
 * Read the journeys of one realm of a file set: the folders of `realms/<realm folder>/journeys`, in the order of their names, or
 * those that a selection names. A folder that cannot be used is a result of its own with the path and the error, which never holds an
 * id; the other folders are still read. A journey whose id is the id of an earlier folder, or differs from it only in case (the
 * server holds one journey for both), is refused: the first keeps its place, and the later one is a result with an error that names
 * the path of the first.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realmFolder the folder of the realm below `realms`
 * @param {State} state the state, which holds the values of the placeholders
 * @param {ObjectSelector} selector Optional. The journeys to read; every folder of a journey when it is left out
 * @param {boolean} followsJourneys Optional. True if the journeys that the selected ones need are read too; it counts only with a selection
 * @returns {Promise<JourneyRead[]>} one result for each folder of a journey
 * @throws {Error} if the reader cannot list the folder of the journeys: the error of the reader, as a copy without the request that failed
 */
async function readJourneysOfRealmFolder(
  reader: FileSetReader,
  realmFolder: string,
  state: State,
  selector?: ObjectSelector,
  followsJourneys = false
): Promise<JourneyRead[]> {
  const folder = `realms/${realmFolder}/journeys`;
  let folders: string[];
  try {
    folders = (await listJourneyFolder(reader, folder)).folders;
  } catch (error) {
    // the error of a reader on a remote store holds its request, with its headers (a bearer token) and its body
    throw withoutRequest(error);
  }
  if (selector !== undefined) {
    return readSelectedJourneyFolders(
      reader,
      folder,
      folders,
      selector,
      followsJourneys,
      state
    );
  }
  const reads: JourneyRead[] = [];
  const first = new Map<string, string>();
  for (const name of folders) {
    const read = await readJourneyFolder(reader, folder, name, state);
    if (ownOf(read, 'error') || !ownOf(read, 'journey')) {
      reads.push(read);
      continue;
    }
    const key = read.id.toLowerCase();
    const earlier = first.get(key);
    if (earlier !== undefined) {
      reads.push(duplicateJourneyRead(read.path, earlier));
      continue;
    }
    first.set(key, read.path);
    reads.push(read);
  }
  return reads;
}

/**
 * Give each journey that was read the scripts that its nodes name, from the files of the scripts of its realm, which are read as the
 * push of the scripts reads them (`mergeScriptsConfig`): once for the realm, and only when a journey names a script. A script goes to
 * the import as the lines of its text, as the import takes it. A journey that names a script that no file holds, or whose file
 * cannot be used, is blocked: its reason names the script, and nothing is sent for the journey.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm the realm
 * @param {JourneyRead[]} reads the journeys of the realm, as `readJourneysOfRealmFolder` gave them; a read that is blocked gets its reason
 * @param {State} state the state, which holds the values of the placeholders
 */
async function addScriptsToJourneys(
  reader: FileSetReader,
  realm: string,
  reads: JourneyRead[],
  state: State
): Promise<void> {
  const needs = reads.map((read) => {
    const journey = ownOf(read, 'journey');
    return journey && !ownOf(read, 'error') ? scriptIdsOfJourney(journey) : [];
  });
  if (needs.every((ids) => ids.length === 0)) return;
  const scripts = new Map<string, Record<string, unknown>>();
  // a file or a folder of the scripts that cannot be used is a result of its own, with no object: the journey that names the script
  // says that no usable file holds it. What the call throws is a failed listing of the realms (it lists them only for the realm that
  // is named like the default one), as a copy without the request, and `mergeJourneys` makes the error of the realm of it
  const merged = await mergeScriptsConfig({ reader, realm, state });
  for (const read of Object.hasOwn(merged, realm) ? merged[realm] : []) {
    const object = ownOf(read, 'object');
    if (object !== undefined && !ownOf(read, 'error')) {
      if (!scripts.has(read.id)) scripts.set(read.id, object);
    }
  }
  for (const [place, ids] of needs.entries()) {
    const read = reads[place];
    for (const id of ids) {
      const object = scripts.get(id);
      if (object === undefined) {
        read.blocked = new FrodoError(
          `The journey requires the script ${asShown(id)}, but no usable file of the scripts of its realm holds it.`
        );
        break;
      }
      const journey = read.journey as SingleTreeExportInterface;
      // the text is the text of the file that the configuration refers to, which `mergeScriptsConfig` read: a file with no such text is
      // one that cannot be used, and gives no object. `scripts` has no prototype (see `readJourneyNodes`): an id such as `__proto__`
      // is an id like any other
      journey.scripts[id] = {
        ...object,
        script: (object.script as string).split('\n'),
      } as unknown as ScriptSkeleton;
    }
  }
}

/**
 * Block the journeys that need a journey that cannot be pushed: one that no usable folder holds, one that is blocked itself, and so
 * the ones that need those in turn. Nothing is sent for a journey that is blocked.
 * @param {JourneyRead[]} reads the journeys of the realm that a selection named, and those that they need
 */
function blockJourneysThatNeedBlocked(reads: JourneyRead[]): void {
  const byId = new Map<string, JourneyRead>();
  for (const read of reads) {
    if (ownOf(read, 'journey') && !ownOf(read, 'error')) {
      byId.set(read.id, read);
    }
  }
  for (let changed = true; changed;) {
    changed = false;
    for (const read of byId.values()) {
      if (ownOf(read, 'blocked')) continue;
      for (const inner of innerJourneyIdsOf(read.journey)) {
        const needed = byId.get(inner);
        const why =
          needed === undefined
            ? 'no usable folder of the file set holds it'
            : ownOf(needed, 'blocked')
              ? 'it cannot be pushed'
              : undefined;
        if (why !== undefined) {
          read.blocked = new FrodoError(
            `The journey requires the journey ${asShown(inner)}, but ${why}.`
          );
          changed = true;
          break;
        }
      }
    }
  }
}

/**
 * Merge a file set back into the journeys of every realm that it has a folder for: each folder of `realms/<realm folder>/journeys` is
 * read as one journey, with its nodes and the inner nodes of its page nodes, as the import of the library takes it. The id of a
 * journey, and of each of its nodes, is the `_id` that its file holds, never the name of a folder or of a file. A folder that cannot be
 * used is a result of its own, with its path and the error, which never holds an id; the other folders are still read. Pure but for
 * what the reader reads.
 * - Given a selection, the tree of every folder is read, to learn which journey it holds, and the nodes of the selected journeys only
 *   (and of those that they need, when `journeys` is a dependency). A folder that cannot be used is left as it is, with its error,
 *   unless a selected journey was found in another folder of the realm and the folder is not that of a journey that is wanted, and then
 *   it has `skipped`: the folder of a journey that is wanted is one whose nodes cannot be used, or whose tree cannot be used and whose
 *   name is the name that a pull gives the folder of a journey that the selection names, or of one that a journey that is wanted needs
 *   and no other folder holds (an id that leaves no name has no folder). A realm in which no folder holds the journey that an id or a
 *   name selects, and none failed, is a result with an error, which says so; a selection by prefix has none.
 * - When `scripts` is a dependency, each journey that names a script has the script from the files of the scripts of its realm, with the
 *   lines of its text, in its `scripts`; one that names a script that no file holds is blocked, and says which. When `journeys` is a
 *   dependency and a selection was given, a journey that needs a journey that no usable folder holds, or one that is blocked, is
 *   blocked too.
 * @experimental The dependencies that a pull and a push of the journeys follow, and the files that they write for them, may change in any release.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {string} options.realm Optional. The one realm to read; every realm that the file set has a folder for when it is left out. The root realm of a Cloud deployment is never visited
 * @param {ObjectSelector} options.select Optional. The journeys to read; every journey when it is left out. It counts only when the options hold it themselves
 * @param {ConfigType[]} options.dependencies Optional. The keys of the types whose objects a journey needs; `journeys` and `scripts` when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state, which holds the values of the placeholders
 * @returns {Promise<JourneyRealmFiles[]>} the journeys of each realm, with the journey of each folder that could be used; a realm that could not be read as a whole has its error
 * @throws {Error} if the reader cannot list the folder `realms`: the error of the reader, as a copy without the request that failed
 * @throws {FrodoError} if the selection or the dependencies are refused, before a folder is listed or a file is read
 */
export async function mergeJourneys(options: {
  reader: FileSetReader;
  realm?: string;
  select?: ObjectSelector;
  dependencies?: ConfigType[];
  state: State;
}): Promise<JourneyRealmFiles[]> {
  const { reader, realm, state } = options;
  // what the caller gave is checked before a folder is listed or a file is read; the selection counts only when the options hold it themselves
  const selector = selectorOfPush(options);
  const checked = checkJourneyDependencies(options);
  if (isJourneyRefusal(checked)) {
    throw new FrodoError(
      `${checked.refusal[0].toUpperCase()}${checked.refusal.slice(1)}.`
    );
  }
  const { follows } = checked;
  const results: JourneyRealmFiles[] = [];
  for (const visit of await realmsToVisit({
    realm,
    realmNames: () => realmsOfTree(reader, 'realm-name', state),
    state,
  })) {
    const realmFolder = realmFolderIfName(visit);
    if (realmFolder === undefined) {
      results.push({
        realm: visit,
        reads: [],
        error: new FrodoError(noFolderSentence(visit)),
      });
      continue;
    }
    try {
      let reads = await readJourneysOfRealmFolder(
        reader,
        realmFolder,
        state,
        selector,
        follows.has('journeys')
      );
      if (follows.has('scripts')) {
        await addScriptsToJourneys(reader, visit, reads, state);
      }
      if (selector !== undefined) {
        if (follows.has('journeys')) blockJourneysThatNeedBlocked(reads);
        const lists = [{ reads }];
        const why = settleSelectionOfRealm(lists, selector, 'journey');
        reads = lists[0].reads;
        if (why !== undefined) {
          results.push({ realm: visit, realmFolder, reads, error: why });
          continue;
        }
      }
      results.push({ realm: visit, realmFolder, reads });
    } catch (error) {
      // readJourneysOfRealmFolder and mergeScriptsConfig leave the request out of every error that they throw
      results.push({
        realm: visit,
        realmFolder,
        reads: [],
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
 * Push the journeys: read the folders of every realm (see `mergeJourneys`), check each journey for the ESVs that it names (a journey
 * that names one that the tenant does not hold, in its tree, its nodes or the scripts that it needs, is refused, and the others are
 * written), and write the journeys of a realm with one call of `importJourneys`, which orders them by what they need, writes the
 * scripts that they carry and validates them (unless `validate` is `false`). A journey that cannot be written is the error of its own outcome, a realm that cannot be
 * read as a whole and a folder that cannot be used are the error of theirs. Nothing is thrown for them, and the other journeys and
 * realms are written.
 * @experimental The dependencies that a pull and a push of the journeys follow, and the files that they write for them, may change in any release.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {string} options.realm Optional. The one realm to push; every realm folder of the file set when it is left out
 * @param {ObjectSelector} options.select Optional. The journeys to push (see the facade method `pushJourneys`); every journey when it is left out. It counts only when the options hold it themselves
 * @param {ConfigType[]} options.dependencies Optional. The keys of the types whose objects a journey needs and that are pushed with it (see the facade method `pushJourneys`); `journeys` and `scripts` when it is left out. It counts only when the options hold it themselves
 * @param {boolean} options.validate Optional. `false` writes the journeys without the validation of the import (see the facade method `pushJourneys`); the journeys are validated when it is left out or `true`. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each folder of a journey that was read, realm by realm
 * @throws {Error} if the reader cannot list the folder `realms`
 * @throws {FrodoError} if the selection, the dependencies or the switch of the validation are refused, before a folder is listed or a file is read
 */
export async function pushJourneys(options: {
  reader: FileSetReader;
  realm?: string;
  select?: ObjectSelector;
  dependencies?: ConfigType[];
  validate?: boolean;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const { reader, realm, state } = options;
  // what the caller gave is checked once, and by `mergeJourneys` again, before a folder is listed or a file is read
  const selector = selectorOfPush(options);
  const checked = checkJourneyDependencies(options);
  if (isJourneyRefusal(checked)) {
    throw new FrodoError(
      `${checked.refusal[0].toUpperCase()}${checked.refusal.slice(1)}.`
    );
  }
  const dependencies = [...checked.follows];
  const validation = checkJourneyValidation(options);
  if (typeof validation !== 'boolean') {
    throw new FrodoError(
      `${validation.refusal[0].toUpperCase()}${validation.refusal.slice(1)}.`
    );
  }
  // the scripts of the journeys are in the data of the import, which writes them with the journeys
  const importOptions: TreeImportOptions = {
    ...JOURNEY_PUSH_OPTIONS,
    deps: checked.follows.has('scripts'),
    validate: validation,
  };
  const outcomes: PushOutcome[] = [];
  for (const files of await mergeJourneys({
    reader,
    realm,
    ...(selector === undefined ? {} : { select: selector }),
    dependencies,
    state,
  })) {
    const { realm: visit, reads } = files;
    const realmFolder = ownOf(files, 'realmFolder');
    const realmError = ownOf(files, 'error');
    if (realmError) {
      outcomes.push({ id: realmFolder ?? visit, error: realmError });
      continue;
    }
    // why a folder is not written: its own error, why it is blocked, then (below) what the check of the ESVs says of it
    const refusals: (Error | undefined)[] = reads.map(
      (read) => ownOf(read, 'error') ?? ownOf(read, 'blocked')
    );
    // a folder that is left alone has its outcome among the others, in the order of the folders, and nothing is done for it
    const considered = reads.flatMap((read, place) =>
      skippedOf(read) === undefined ? [{ read, place }] : []
    );
    // the journeys of a realm are written with one call of the import, which orders them by what they need: it is decided once, when
    // the outcome of the first folder is made, and the outcome of every folder tells what was decided
    let decision: Promise<void> | undefined;
    let failure: Error | undefined;
    const imported = new Set<string>();
    const failed = new Map<string, Error>();
    const outcomesOfRealm = await runPerObject({
      objects: considered.map(({ read, place }) => ({
        id: ownOf(read, 'journey') ? `${realmFolder}/${read.id}` : read.id,
        place,
      })),
      work: async ({ object }) => {
        decision ??= (async () => {
          // keyed by ids that the files choose: an id such as `__proto__` or `toString` is an id like any other
          const trees: Record<string, SingleTreeExportInterface> =
            Object.create(null);
          for (const [place, read] of reads.entries()) {
            const journey = ownOf(read, 'journey');
            if (refusals[place] || !journey) continue;
            try {
              await assertEsvPlaceholdersInDataBeforeWrite({
                data: journey,
                fromFiles: true,
                state,
              });
              trees[read.id] = journey;
            } catch (error) {
              // the error of a failed read of the ESVs holds the request that failed, with its headers (the bearer token)
              refusals[place] = withoutRequest(error);
            }
          }
          if (Object.keys(trees).length === 0) return;
          try {
            await inRealm({
              realm: visit,
              state,
              work: () => {
                const title = `Error importing the ${getCurrentRealmName(state)} realm journey `;
                return importJourneys({
                  importData: { trees },
                  options: importOptions,
                  resultCallback: (error, journey) => {
                    if (!error) {
                      // the answer of the tenant is read as data: a member that only a changed `Object.prototype` holds is none
                      const reported = journeyTextOf(journey, '_id');
                      if (reported !== undefined) imported.add(reported);
                      return;
                    }
                    // the import names the journey in the message of its error, and in nothing that a caller could take for a field
                    const id = error.message.startsWith(title)
                      ? error.message.slice(title.length)
                      : undefined;
                    if (id !== undefined && Object.hasOwn(trees, id)) {
                      failed.set(id, withoutRequest(error));
                    }
                  },
                  state,
                });
              },
            });
          } catch (error) {
            // the request that failed holds its headers, which hold the bearer token, and its body, which holds the journeys
            failure = withoutRequest(error);
          }
        })();
        await decision;
        const own = refusals[object.place];
        if (own) throw own;
        if (failure) throw failure;
        const id = reads[object.place].id;
        const rejected = failed.get(id);
        if (rejected) throw rejected;
        if (!imported.has(id)) {
          throw new FrodoError('The journey was not reported as imported.');
        }
      },
    });
    let next = 0;
    outcomes.push(
      ...reads.map((read) => {
        const skipped = skippedOf(read);
        return skipped === undefined
          ? outcomesOfRealm[next++]
          : { id: read.id, skipped };
      })
    );
  }
  return outcomes;
}
