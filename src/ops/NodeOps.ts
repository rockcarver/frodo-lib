import { v4 as uuidv4 } from 'uuid';
import {
  createNode as _createNode,
  deleteCustomNode as _deleteCustomNode,
  deleteNode as _deleteNode,
  getCustomNodeSchema as _getCustomNodeSchema,
  getCustomNodeUsage as _getCustomNodeUsage,
  getNode as _getNode,
  getNodes as _getNodes,
  getNodesByType as _getNodesByType,
  getNodesByTypeUnversioned as _getNodesByTypeUnversioned,
  getNodeSchema as _getNodeSchema,
  getNodeType as _getNodeType,
  getNodeTypes as _getNodeTypes,
  getNodeUnversioned as _getNodeUnversioned,
  putNode as _putNode,
  createCustomNode,
  CustomNodeSkeleton,
  CustomNodeUsage,
  getCustomNode,
  getCustomNodes,
  putCustomNode,
  requireVersion,
  type NodeSkeleton,
  type NodeTypeSkeleton,
} from '../api/NodeApi';
import { getTrees } from '../api/TreeApi';
import { State } from '../shared/State';
import { theme } from '../utils/ColorTheme';
import {
  createProgressIndicator,
  debugMessage,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
  verboseMessage,
} from '../utils/Console';
import { getMetadata, getResult } from '../utils/ExportImportUtils';
import { type FileSetReader } from '../utils/FileSetUtils';
import { applyNameCollisionPolicy } from '../utils/ForgeRockUtils';
import { sleep } from '../utils/FrodoUtils';
import { cloneDeep } from '../utils/JsonUtils';
import {
  assertAddressableListedId,
  assertPlainId,
  listedIdOf,
  ownValueOf,
} from '../utils/RequestPathUtils';
import { isUnopened } from '../utils/secrets/FrodoSecret';
import { eq, gt, lt } from '../utils/SemverUtils';
import { createStateScopedCache } from '../utils/StateScopedCache';
import { FrodoError, isNotFoundError } from './FrodoError';
import { assertEsvPlaceholdersBeforeWrite } from './internal/EsvPlaceholderPrecondition';
import {
  narrowedToSelection,
  ownMemberOf,
  selectionOfPull,
  selectionOfPush,
} from './internal/FileSetEngine';
import { normaliseNodeTypeVersion } from './internal/NodeVersionInput';
import {
  mergeAndWriteObjectFolders,
  mergeObjectFolders,
  ObjectFolderRefusal,
  splitObjectFolders,
  type ObjectFolderRead,
  type ObjectFolderSpec,
} from './internal/ObjectFolderEngine';
import {
  ExportMetaData,
  ResultCallback,
  type ConfigTypeDescriptor,
  type ObjectSelector,
  type PullResult,
  type PushOutcome,
} from './OpsTypes';

/**
 * Semver-style filter used by readNodesByVersion to select node type versions.
 *
 * Supported comparisons:
 * - `eq`: exact version match
 * - `gt` / `gte`: greater than / greater than or equal
 * - `lt` / `lte`: less than / less than or equal
 * - `from` / `to`: inclusive range bounds by default
 * - `includeFrom` / `includeTo`: override range bound inclusivity
 */
export type NodeVersionFilter = {
  /** Exact version match. */
  eq?: string;
  /** Strictly greater than the supplied version. */
  gt?: string;
  /** Greater than or equal to the supplied version. */
  gte?: string;
  /** Strictly less than the supplied version. */
  lt?: string;
  /** Less than or equal to the supplied version. */
  lte?: string;
  /** Range lower bound. Inclusive unless includeFrom is set to false. */
  from?: string;
  /** Range upper bound. Inclusive unless includeTo is set to false. */
  to?: string;
  /** Whether the from bound is inclusive. Defaults to true. */
  includeFrom?: boolean;
  /** Whether the to bound is inclusive. Defaults to true. */
  includeTo?: boolean;
};

export type Node = {
  /**
   * Read all node types
   * @returns {Promise<any>} a promise that resolves to an array of node type objects
   */
  readNodeTypes(): Promise<any>;
  /**
   * Read a specific node type
   * @param {string} nodeType node type
   * @param {string} nodeTypeVersion node type version as text, for example `'2.0'`. Optional: left out, or the word `'latest'`, it means `'1.0'` for now. A valid version is ignored below AM 8.1.0, which has no versions; a value that is not a valid version is refused on every deployment
   * @returns {Promise<any>} a promise that resolves to a node type object
   * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if the version is not text of two or three numbers joined by dots (at most 12 characters), `'latest'` or left out. Nothing is sent.
   */
  readNodeType(nodeType: string, nodeTypeVersion?: string): Promise<any>;
  /**
   * Read a node type's configurable-property schema (the schema an agent or UI
   * needs to construct valid node config before creating/updating a node instance).
   * @param {string} nodeType node type
   * @param {string} nodeTypeVersion node type version as text, for example `'2.0'`; optional, see `readNodeType`
   * @param {boolean} refreshCache whether to refresh the schema cache for the specified node type/version
   * @returns {Promise<NodeSkeleton>} a promise that resolves to a node schema object
   * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if the version is not valid, see `readNodeType`
   */
  readNodeSchema(
    nodeType: string,
    nodeTypeVersion?: string,
    refreshCache?: boolean
  ): Promise<NodeSkeleton>;
  /**
   * Read all nodes
   * @returns {Promise<NodeSkeleton[]>} a promise that resolves to an object containing an array of node objects
   */
  readNodes(): Promise<NodeSkeleton[]>;
  /**
   * Read all nodes across types and versions with optional version filtering.
   * @param {NodeVersionFilter} nodeVersionFilter optional node version filter
   * @returns {Promise<NodeSkeleton[]>} matched node instances
   */
  readNodesByVersion(
    nodeVersionFilter?: NodeVersionFilter
  ): Promise<NodeSkeleton[]>;
  /**
   * Read all nodes by type
   * @param {string} nodeType node type
   * @param {string} nodeTypeVersion node type version as text, for example `'2.0'`; optional, see `readNodeType`
   * @returns {Promise<NodeSkeleton[]>} a promise that resolves to an object containing an array of node objects of the requested type
   * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if the version is not valid, see `readNodeType`
   */
  readNodesByType(
    nodeType: string,
    nodeTypeVersion?: string
  ): Promise<NodeSkeleton[]>;
  /**
   * Read node by uuid and type
   * @param {string} nodeId node uuid
   * @param {string} nodeType node type
   * @param {string} nodeTypeVersion node type version as text, for example `'2.0'`; optional, see `readNodeType`
   * @returns {Promise<NodeSkeleton>} a promise that resolves to a node object
   * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if the version is not valid, see `readNodeType`
   */
  readNode(
    nodeId: string,
    nodeType: string,
    nodeTypeVersion?: string
  ): Promise<NodeSkeleton>;
  /**
   * Export all nodes
   * @returns {Promise<NodeExportInterface>} a promise that resolves to an array of node objects
   */
  exportNodes(): Promise<NodeExportInterface>;
  /**
   * Create node by type
   * @param {string} nodeType node type
   * @param {NodeSkeleton} nodeData node object
   * @param {string} nodeTypeVersion node type version as text, for example `'2.0'`; optional, see `readNodeType`
   * @returns {Promise<NodeSkeleton>} a promise that resolves to an object containing a node object
   * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if the version is not valid, see `readNodeType`
   */
  createNode(
    nodeType: string,
    nodeData: NodeSkeleton,
    nodeTypeVersion?: string
  ): Promise<NodeSkeleton>;
  /**
   * Update or create node by uuid and type
   * @param {string} nodeId node uuid
   * @param {string} nodeType node type
   * @param {NodeSkeleton} nodeData node object
   * @param {string} nodeTypeVersion node type version as text, for example `'2.0'`; optional, see `readNodeType`
   * @returns {Promise<NodeSkeleton>} a promise that resolves to an object containing a node object
   * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if the version is not valid, see `readNodeType`
   */
  updateNode(
    nodeId: string,
    nodeType: string,
    nodeData: NodeSkeleton,
    nodeTypeVersion?: string
  ): Promise<NodeSkeleton>;
  /**
   * Delete node by uuid and type
   * @param {string} nodeId node uuid
   * @param {string} nodeType node type
   * @param {string} nodeTypeVersion node type version as text, for example `'2.0'`; optional, see `readNodeType`
   * @returns {Promise<NodeSkeleton>} a promise that resolves to an object containing a node object
   * @throws {FrodoError} If the node id, the node type or the version of the type leaves the route of the request. The request path guard of the library refuses it, and nothing is sent. With the code `NODE_VERSION_INVALID` if the version is not valid, see `readNodeType`.
   */
  deleteNode(
    nodeId: string,
    nodeType: string,
    nodeTypeVersion?: string
  ): Promise<NodeSkeleton>;
  /**
   * Read custom node. Either ID or name must be provided.
   * @param {string} nodeId ID or service name of custom node. Takes priority over node display name if both are provided.
   * @param {string} nodeName Display name of custom node.
   * @returns {Promise<CustomNodeSkeleton>} a promise that resolves to a custom node object
   */
  readCustomNode(
    nodeId?: string,
    nodeName?: string
  ): Promise<CustomNodeSkeleton>;
  /**
   * Read all custom nodes
   * @returns {Promise<CustomNodeSkeleton[]>} a promise that resolves to an array of custom nodes objects
   */
  readCustomNodes(): Promise<CustomNodeSkeleton[]>;
  /**
   * Read a custom node's configurable-property schema.
   * @param {string} serviceName custom node service name (not the '_id' and without the 'designer-' prefix)
   * @param {boolean} refreshCache whether to refresh the schema cache for the specified custom node
   * @returns {Promise<NodeSkeleton>} a promise that resolves to a node schema object
   */
  readCustomNodeSchema(
    serviceName: string,
    refreshCache?: boolean
  ): Promise<NodeSkeleton>;
  /**
   * Export custom node. Either ID or name must be provided.
   * @param {string} nodeId ID or service name of custom node. Takes priority over node display name if both are provided.
   * @param {string} nodeName Display name of custom node.
   * @param {CustomNodeExportOptions} options Custom node export options
   * @returns {Promise<CustomNodeExportInterface>} a promise that resolves to a custom node export object
   */
  exportCustomNode(
    nodeId?: string,
    nodeName?: string,
    options?: CustomNodeExportOptions
  ): Promise<CustomNodeExportInterface>;
  /**
   * Export all custom nodes
   * @param {CustomNodeExportOptions} options Custom node export options
   * @returns {Promise<CustomNodeExportInterface>} a promise that resolves to a custom node export object
   */
  exportCustomNodes(
    options?: CustomNodeExportOptions
  ): Promise<CustomNodeExportInterface>;
  /**
   * Update custom node by ID
   * @param {string} nodeId ID or service name of custom node.
   * @param {CustomNodeSkeleton} nodeData node object
   * @returns {Promise<CustomNodeSkeleton>} a promise that resolves to a custom node object
   * @throws {FrodoError} If the script text names an ESV placeholder (`&{esv.<name>}`, no default) for an ESV that the tenant does not hold, that placeholders may not use (a secret that is not allowed in them), or in a form that is not the documented mapping of the id (a `-` typed in the name) (code `ESV_PLACEHOLDER_UNRESOLVED`), or that cannot be checked because the ESVs of a Cloud tenant cannot be read (code `ESV_PLACEHOLDER_UNVERIFIED`). Nothing is written. The state option `allowUnresolvedEsvPlaceholders` (`state.setAllowUnresolvedEsvPlaceholders(true)`) allows such a text.
   */
  updateCustomNode(
    nodeId: string,
    nodeData: CustomNodeSkeleton
  ): Promise<CustomNodeSkeleton>;
  /**
   * Import custom nodes
   * @param {string} nodeId ID or service name of custom node. If supplied, only the custom node of that id is imported. Takes priority over node display name if both are provided.
   * @param {string} nodeName Display name of custom node. If supplied, only the custom node of that name is imported
   * @param {CustomNodeExportInterface} importData Custom node import data
   * @param {CustomNodeImportOptions} options Custom node import options
   * @param {ResultCallback<CustomNodeSkeleton>} resultCallback Optional callback to process individual results
   * @returns {Promise<CustomNodeSkeleton[]>} the imported custom nodes
   * @throws {FrodoError} Without a result callback, if the script of a custom node names an ESV placeholder that the tenant does not hold, that placeholders may not use, or that is not in the documented form, or that cannot be checked (the codes are in the cause: `ESV_PLACEHOLDER_UNRESOLVED`, `ESV_PLACEHOLDER_UNVERIFIED`); that custom node is not written. With a result callback the error goes to the callback and the other custom nodes are imported. The state option `allowUnresolvedEsvPlaceholders` (`state.setAllowUnresolvedEsvPlaceholders(true)`) allows such a script.
   */
  importCustomNodes(
    nodeId: string,
    nodeName: string,
    importData: CustomNodeExportInterface,
    options?: CustomNodeImportOptions,
    resultCallback?: ResultCallback<CustomNodeSkeleton>
  ): Promise<CustomNodeSkeleton[]>;
  /**
   * Delete custom node. Either ID or name must be provided.
   * @param {string} nodeId ID or service name of custom node. Takes priority over node display name if both are provided.
   * @param {string} nodeName Display name of custom node.
   * @returns {Promise<CustomNodeSkeleton>} promise that resolves to a custom node object
   * @throws {FrodoError} If the custom node id, as it was given, or the id that the tenant lists for the display name, is not a plain id (it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank): nothing is deleted and no request for it is sent. The id is checked before the version suffix `-1` is added to a service name, so the suffix cannot hide a blank at its end.
   */
  deleteCustomNode(
    nodeId?: string,
    nodeName?: string
  ): Promise<CustomNodeSkeleton>;
  /**
   * Delete custom nodes
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @returns {Promise<CustomNodeSkeleton[]>} promise that resolves to an array of custom node objects
   * @throws {FrodoError} A custom node that the tenant lists with an id that is not a plain id (it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank) is not deleted and counts as one that failed, as a delete that fails does: no request is sent for it.
   */
  deleteCustomNodes(
    resultCallback?: ResultCallback<CustomNodeSkeleton>
  ): Promise<CustomNodeSkeleton[]>;
  /**
   * Find all node configuration objects that are no longer referenced by any tree
   * @returns {Promise<NodeSkeleton[]>} a promise that resolves to an array of orphaned nodes
   */
  findOrphanedNodes(): Promise<NodeSkeleton[]>;
  /**
   * Remove orphaned nodes. Every orphaned node is tried: a node that cannot be deleted does not stop the others. A node whose id or node type is not a text, is empty or blank, or holds a `?` or a `;` (the id `a?b` addresses `a`) is not deleted and counts as one that failed: no request is sent for it. A hole in the list, or `undefined`, is not an entry and is skipped.
   * @param {NodeSkeleton[]} orphanedNodes Pass in an array of orphaned node configuration objects to remove
   * @param {ResultCallback<NodeSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every node is passed to it as it happens (a failed node as an error that names it and carries the cause) and the error of a failed node is not printed. Without it, the error of a failed node is printed and nothing is passed on.
   * @returns {Promise<NodeSkeleton[]>} a promise that resolves to an array nodes that encountered errors deleting
   */
  removeOrphanedNodes(
    orphanedNodes: NodeSkeleton[],
    resultCallback?: ResultCallback<NodeSkeleton>
  ): Promise<NodeSkeleton[]>;
  /**
   * Get custom node usage by ID
   * @param {String} nodeId ID or service name of the custom node
   * @returns {Promise<CustomNodeUsage>} a promise that resolves to an object containing a custom node usage object
   */
  getCustomNodeUsage(nodeId: string): Promise<CustomNodeUsage>;
  /**
   * Pull the custom nodes (the node types of the node designer) as a file set. The pull reads them with `readCustomNodes`, one request (the list of the node types), and splits what it read; it does not read the nodes one by one. The file set holds a folder for each custom node, `custom-nodes/nodes/<display name>/`, with the JSON of the node, `<display name>.json`, and its script, `<display name>.js`, and owns the folder `custom-nodes/nodes`. In the JSON the script is replaced by a reference, `{ "file": "<display name>.js" }`, with `_rev` and the modified properties left out, the keys in order and every `${` escaped, so that a push reads it as text. The script is written as the tenant has it, with no `${` escaped, and ends with a newline (one is added when the text has none). The name of a folder is the display name made into a name that a file can have: the characters of a path are written as `%XX`, and a name that does not fit in a file name is shortened and ends with a checksum of the whole name. What cannot be written is a finding and not an error, so one bad entry does not stop the others: a custom node whose id is not one name or holds `${`, one that has no display name that is a text or no script that is a text, one whose display name leaves no name of a file (`..` for one), and one whose folder name another custom node has (the id that sorts first keeps it, also on a file system that ignores case; the other is a `collision`). A pull in which a custom node could not be written owns no folder, so that a caller that cleans owned folders cannot remove the folder of a custom node that the pull lacks. A secret is not written: where an object holds one (a member that is named like a secret, a header that carries a credential, a private key or an address with a password), the file has the placeholder of a variable, `${TYPE_REALM_OBJECT_MEMBER}`, in its place and a `notice` finding says so, and a push fills it from the variable of that name; a secret that no variable can stand for, such as a private key inside a script, gives the object no file and a `refused` finding. Nothing is written: the caller writes the file set where it wants it. Given `select`, the pull keeps the selected custom nodes only: the node whose `_id` is an id (`{ id }`), the node with a display name (`{ name }`) or the nodes whose display name starts with one of the prefixes (`{ prefixes }`), exactly one of the three. It sends the same one request and splits the whole list, so that the names of the folders and the collisions are decided as they are for every custom node, and keeps the folders and the findings of the selected nodes (a `collision` that names a selected node as the one that has the folder name among them); a finding has the `name` of the node when it has one. The file set then owns no folder, so that a caller that cleans owned folders removes nothing. A list that holds no custom node with the id or the name is one `unreadable` finding that has the `id` or the `name`; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) is one `refused` finding, and no request is sent.
   * @param {ObjectSelector} select Optional. The custom nodes to pull: `{ id }`, `{ name }` (the display name) or `{ prefixes }` (of the display name); every custom node when it is left out
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull
   * @throws {FrodoError} if the custom nodes cannot be read, or the answer of the tenant holds no list
   */
  pullCustomNodesConfig(select?: ObjectSelector): Promise<PullResult>;
  /**
   * Push the custom nodes from a file set: list the folders of `custom-nodes/nodes` through the reader (only directories are read, in the order of their names; a file that lies there is ignored), read the JSON of each, `<folder>/<folder>.json`, and fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process). The script of a custom node is the file `<folder>/<folder>.js`, read as it is, with no placeholder filled and no `${` unescaped; the reference that the JSON holds is not read, so a hand edit of it changes nothing. Each custom node is imported with `importCustomNodes`, one node at a time (the create request, and the update request when the node exists). A custom node whose script names an ESV placeholder that the tenant does not hold is refused before it is written, as an import refuses it. The id of a custom node is the `_id` that its JSON holds and never the name of its folder: it has to be one name and hold no `${`, and the later of two folders that hold one id fails. A folder without its JSON or without its script, a JSON that is not an object, a text that is not JSON once the placeholders are filled, a placeholder that has no value, and a folder whose name is not one name of a file are the error of the outcome of that folder, and the other custom nodes are pushed. The message of the error of a folder that cannot be used holds the path of its JSON and no id and no script. The id of the outcome of a custom node that was written, or whose write failed, is the `_id` that its JSON holds, and an `_id` with a placeholder in it is the text of the file and never the value that the state holds for the name; the message of a failed write, `Error processing <id>`, holds that id, and the errors under it are the errors of the write: the error of a create names the custom node by its display name, and the URL of a failed update holds the id with the value of the state. A file whose `_id` is one placeholder without quotes (`"_id": ${ID}`) is named by the path of its JSON, also when it is written. A failed write is kept as a copy of its error without the request: the headers (the bearer token) and the body (the script) of the request are not in it. A folder of the type that does not exist is nothing to push: the result is empty. The push takes no result callback: the outcomes say how it ended. Given `select`, the push writes the selected custom nodes only (by `_id`, by display name or by prefixes of the display name, as the pull selects them). The folders are read as they are for every custom node up to their JSON, with the placeholders filled, and the object that a JSON holds is matched before anything else of it is checked: the folder of another node is not used, whatever else is wrong with it (it has no outcome, its script is not read, its ESVs are not checked and nothing is sent for it). A folder whose JSON cannot be read as an object, or is not there, is the error of its outcome also when a selected node was found in another folder, as it may have held the selected one. When no folder holds the node that an id or a name selects, there is one outcome more, the last, whose id is that id or name and whose error says so, also when other folders failed; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) throws before a folder is listed or read, with a message that holds nothing of what the caller gave.
   * @param {FileSetReader} reader the reader of the file set
   * @param {ObjectSelector} select Optional. The custom nodes to push: `{ id }`, `{ name }` (the display name) or `{ prefixes }` (of the display name); every folder when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each folder, in the order of the folder names: the id of the custom node (the `_id` that its JSON holds, or the text of the file for an `_id` with a placeholder in it), or the path of its JSON when the folder could not be used or its `_id` is one placeholder without quotes, and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `custom-nodes/nodes`, or the selection is refused
   */
  pushCustomNodesConfig(
    reader: FileSetReader,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
};

export default (state: State): Node => {
  return {
    async readNodeTypes(): Promise<any> {
      return readNodeTypes({ state });
    },
    async readNodeType(
      nodeType: string,
      nodeTypeVersion?: string
    ): Promise<any> {
      return readNodeType({ nodeType, nodeTypeVersion, state });
    },
    async readNodeSchema(
      nodeType: string,
      nodeTypeVersion?: string,
      refreshCache = false
    ): Promise<NodeSkeleton> {
      return readNodeSchema({ nodeType, nodeTypeVersion, refreshCache, state });
    },
    async readNodes(): Promise<NodeSkeleton[]> {
      return readNodes({ state });
    },
    async readNodesByVersion(
      nodeVersionFilter?: NodeVersionFilter
    ): Promise<NodeSkeleton[]> {
      return readNodesByVersion({ nodeVersionFilter, state });
    },
    async readNodesByType(
      nodeType: string,
      nodeTypeVersion?: string
    ): Promise<NodeSkeleton[]> {
      return readNodesByType({ nodeType, nodeTypeVersion, state });
    },
    async readNode(
      nodeId: string,
      nodeType: string,
      nodeTypeVersion?: string
    ): Promise<NodeSkeleton> {
      return readNode({ nodeId, nodeType, nodeTypeVersion, state });
    },
    async exportNodes(): Promise<NodeExportInterface> {
      return exportNodes({ state });
    },
    async createNode(
      nodeType: string,
      nodeData: NodeSkeleton,
      nodeTypeVersion?: string
    ): Promise<NodeSkeleton> {
      return createNode({ nodeType, nodeTypeVersion, nodeData, state });
    },
    async updateNode(
      nodeId: string,
      nodeType: string,
      nodeData: NodeSkeleton,
      nodeTypeVersion?: string
    ): Promise<NodeSkeleton> {
      return updateNode({ nodeId, nodeType, nodeTypeVersion, nodeData, state });
    },
    async deleteNode(
      nodeId: string,
      nodeType: string,
      nodeTypeVersion?: string
    ): Promise<NodeSkeleton> {
      return deleteNode({ nodeId, nodeType, nodeTypeVersion, state });
    },
    async readCustomNode(
      nodeId?: string,
      nodeName?: string
    ): Promise<CustomNodeSkeleton> {
      return readCustomNode({
        nodeId,
        nodeName,
        state,
      });
    },
    async readCustomNodes(): Promise<CustomNodeSkeleton[]> {
      return readCustomNodes({
        state,
      });
    },
    async readCustomNodeSchema(
      serviceName: string,
      refreshCache = false
    ): Promise<NodeSkeleton> {
      return readCustomNodeSchema({ serviceName, refreshCache, state });
    },
    async exportCustomNode(
      nodeId?: string,
      nodeName?: string,
      options: CustomNodeExportOptions = {
        useStringArrays: true,
      }
    ): Promise<CustomNodeExportInterface> {
      return exportCustomNode({
        nodeId,
        nodeName,
        options,
        state,
      });
    },
    exportCustomNodes(
      options: CustomNodeExportOptions = {
        useStringArrays: true,
      }
    ): Promise<CustomNodeExportInterface> {
      return exportCustomNodes({
        options,
        state,
      });
    },
    async updateCustomNode(
      nodeId: string,
      nodeData: CustomNodeSkeleton
    ): Promise<CustomNodeSkeleton> {
      return updateCustomNode({
        nodeId,
        nodeData,
        state,
      });
    },
    async importCustomNodes(
      nodeId: string,
      nodeName: string,
      importData: CustomNodeExportInterface,
      options: CustomNodeImportOptions = {
        reUuid: false,
        wait: false,
      },
      resultCallback?: ResultCallback<CustomNodeSkeleton>
    ): Promise<CustomNodeSkeleton[]> {
      return importCustomNodes({
        nodeId,
        nodeName,
        importData,
        options,
        resultCallback,
        state,
      });
    },
    async deleteCustomNode(
      nodeId?: string,
      nodeName?: string
    ): Promise<CustomNodeSkeleton> {
      return deleteCustomNode({
        nodeId,
        nodeName,
        state,
      });
    },
    async deleteCustomNodes(
      resultCallback?: ResultCallback<CustomNodeSkeleton>
    ): Promise<CustomNodeSkeleton[]> {
      return deleteCustomNodes({
        resultCallback,
        state,
      });
    },
    async findOrphanedNodes(): Promise<NodeSkeleton[]> {
      return findOrphanedNodes({ state });
    },
    async removeOrphanedNodes(
      orphanedNodes: NodeSkeleton[],
      resultCallback: ResultCallback<NodeSkeleton> = undefined
    ): Promise<NodeSkeleton[]> {
      return removeOrphanedNodes({ orphanedNodes, resultCallback, state });
    },
    async getCustomNodeUsage(nodeId: string): Promise<CustomNodeUsage> {
      return getCustomNodeUsage({
        nodeId,
        state,
      });
    },
    async pullCustomNodesConfig(select?: ObjectSelector): Promise<PullResult> {
      return pullCustomNodesConfig({ select, state });
    },
    async pushCustomNodesConfig(
      reader: FileSetReader,
      select?: ObjectSelector
    ): Promise<PushOutcome[]> {
      return pushCustomNodesConfig({ reader, select, state });
    },
  };
};

export interface NodeExportInterface {
  meta?: ExportMetaData;
  node: Record<string, NodeSkeleton>;
}

export interface CustomNodeExportInterface {
  meta?: ExportMetaData;
  // Use nodeTypes since this is how AIC exports them
  nodeTypes: Record<string, CustomNodeSkeleton>;
}

/**
 * Custom node import options
 */
export interface CustomNodeImportOptions {
  /**
   * Generate new UUIDs and service names for all custom nodes during import.
   */
  reUuid: boolean;
  /**
   * Wait for AM to load new custom nodes before returning.
   */
  wait: boolean;
}

/**
 * Custom node export options
 */
export interface CustomNodeExportOptions {
  /**
   * Use string arrays to store script code
   */
  useStringArrays: boolean;
}

const containerNodes = ['PageNode', 'CustomPageNode'];

// Node objects in different API contexts expose version under different keys.
// Prefer explicit type version when present, then fallback to node-level keys.
function resolveNodeTypeVersion({
  node,
  state,
}: {
  node: any;
  state: State;
}): string {
  if (!requireVersion(state)) {
    return '1.0';
  }
  return (node?._type?.version ||
    node?.version ||
    node?.nodeVersion ||
    '1.0') as string;
}

/**
 * Create an empty node export template
 * @returns {NodeExportInterface} an empty node export template
 */
export function createNodeExportTemplate({
  state,
}: {
  state: State;
}): NodeExportInterface {
  return {
    meta: getMetadata({ state }),
    node: {},
  };
}

/**
 * Create an empty custom node export template
 * @returns {CustomNodeExportInterface} an empty custom node export template
 */
export function createCustomNodeExportTemplate({
  state,
}: {
  state: State;
}): CustomNodeExportInterface {
  return {
    meta: getMetadata({ state }),
    nodeTypes: {},
  };
}

/**
 * Read all node types
 * @returns {Promise<NodeTypeSkeleton[]>} a promise that resolves to an array of node type objects
 */
export async function readNodeTypes({
  state,
}: {
  state: State;
}): Promise<NodeTypeSkeleton[]> {
  try {
    const { result } = await _getNodeTypes({ state });
    return result;
  } catch (error) {
    throw new FrodoError(`Error reading node types`, error);
  }
}

/**
 * Read a specific node type
 * @param {string} nodeType node type
 * @param {string} nodeTypeVersion node type version as text, for example `'2.0'`; optional, see `readNodeType` of the facade
 * @param {State} state state object
 * @returns {Promise<NodeTypeSkeleton[]>} a promise that resolves to an array of node type objects
 * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if the version is not valid
 */
export async function readNodeType({
  nodeType,
  nodeTypeVersion,
  state,
}: {
  nodeType: string;
  nodeTypeVersion?: string;
  state: State;
}): Promise<NodeTypeSkeleton> {
  // S2 replaces this with the resolver
  const version = normaliseNodeTypeVersion(nodeTypeVersion) ?? '1.0';
  try {
    const result = await _getNodeType({
      nodeType,
      nodeTypeVersion: version,
      state,
    });
    return result;
  } catch (error) {
    throw new FrodoError(`Error reading node type ${nodeType}`, error);
  }
}

/**
 * The node schemas read so far, kept for each instance and for the tenant it is
 * pointed at (lib#1048): another instance reads the schema of its own tenant.
 * A copy goes in and a copy comes out, so a caller that changes the schema it
 * was handed does not change what the next read returns.
 */
const nodeSchemaCache = createStateScopedCache<NodeSkeleton>();

/**
 * Read a node type's configurable-property schema.
 * @param {string} nodeType node type
 * @param {string} nodeTypeVersion node type version as text, for example `'2.0'`; optional, see `readNodeType` of the facade
 * @param {boolean} refreshCache whether to refresh the schema cache for the specified node type/version
 * @param {State} state state object
 * @returns {Promise<NodeSkeleton>} a promise that resolves to a node schema object
 * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if the version is not valid
 */
export async function readNodeSchema({
  nodeType,
  nodeTypeVersion,
  refreshCache = false,
  state,
}: {
  nodeType: string;
  nodeTypeVersion?: string;
  refreshCache?: boolean;
  state: State;
}): Promise<NodeSkeleton> {
  // S2 replaces this with the resolver
  const version = normaliseNodeTypeVersion(nodeTypeVersion) ?? '1.0';
  const cacheKey = `${nodeType}:${version}`;
  try {
    const cached = nodeSchemaCache.get(state, cacheKey);
    if (!refreshCache && cached) {
      debugMessage({
        message: `NodeOps.readNodeSchema: Using cached schema for node type "${nodeType}" version "${version}"`,
        state,
      });
      return cloneDeep(cached);
    }
    const schema = await _getNodeSchema({
      nodeType,
      nodeTypeVersion: version,
      state,
    });
    nodeSchemaCache.set(state, cacheKey, cloneDeep(schema));
    return schema;
  } catch (error) {
    throw new FrodoError(
      `Error reading schema for node type ${nodeType}`,
      error
    );
  }
}

/**
 * Read a custom node's configurable-property schema.
 * @param {string} serviceName custom node service name (not the '_id' and without the 'designer-' prefix)
 * @param {boolean} refreshCache whether to refresh the schema cache for the specified custom node
 * @param {State} state state object
 * @returns {Promise<NodeSkeleton>} a promise that resolves to a node schema object
 */
export async function readCustomNodeSchema({
  serviceName,
  refreshCache = false,
  state,
}: {
  serviceName: string;
  refreshCache?: boolean;
  state: State;
}): Promise<NodeSkeleton> {
  const cacheKey = `designer-${serviceName}`;
  try {
    const cached = nodeSchemaCache.get(state, cacheKey);
    if (!refreshCache && cached) {
      debugMessage({
        message: `NodeOps.readCustomNodeSchema: Using cached schema for custom node "${serviceName}"`,
        state,
      });
      return cloneDeep(cached);
    }
    const schema = await _getCustomNodeSchema({ serviceName, state });
    nodeSchemaCache.set(state, cacheKey, cloneDeep(schema));
    return schema;
  } catch (error) {
    throw new FrodoError(
      `Error reading schema for custom node ${serviceName}`,
      error
    );
  }
}

/**
 * Get all nodes
 * @returns {Promise<NodeSkeleton[]>} a promise that resolves to an object containing an array of node objects
 */
export async function readNodes({
  state,
}: {
  state: State;
}): Promise<NodeSkeleton[]> {
  try {
    const { result } = await _getNodes({ state });
    return result;
  } catch (error) {
    throw new FrodoError(`Error reading nodes`, error);
  }
}

/**
 * Read all nodes across types and versions with optional version filtering.
 * @param {NodeVersionFilter} nodeVersionFilter optional node version filter
 * @returns {Promise<NodeSkeleton[]>} matched node instances
 */
export async function readNodesByVersion({
  nodeVersionFilter,
  state,
}: {
  nodeVersionFilter?: NodeVersionFilter;
  state: State;
}): Promise<NodeSkeleton[]> {
  const normalizeSemver = (value: string): string => {
    const trimmed = value.trim();
    const match = trimmed.match(/^[vV]?(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
    if (!match) {
      return trimmed;
    }
    const major = Number(match[1]);
    const minor = Number(match[2] ?? '0');
    const patch = Number(match[3] ?? '0');
    return `${major}.${minor}.${patch}`;
  };

  const matchesNodeVersionFilter = (
    version: string,
    filter: NodeVersionFilter
  ): boolean => {
    const normalizedVersion = normalizeSemver(version);

    if (filter.eq && !eq(normalizedVersion, normalizeSemver(filter.eq))) {
      return false;
    }
    if (filter.gt && !gt(normalizedVersion, normalizeSemver(filter.gt))) {
      return false;
    }
    if (
      filter.gte &&
      !(
        gt(normalizedVersion, normalizeSemver(filter.gte)) ||
        eq(normalizedVersion, normalizeSemver(filter.gte))
      )
    ) {
      return false;
    }
    if (filter.lt && !lt(normalizedVersion, normalizeSemver(filter.lt))) {
      return false;
    }
    if (
      filter.lte &&
      !(
        lt(normalizedVersion, normalizeSemver(filter.lte)) ||
        eq(normalizedVersion, normalizeSemver(filter.lte))
      )
    ) {
      return false;
    }

    if (filter.from) {
      const from = normalizeSemver(filter.from);
      const includeFrom = filter.includeFrom ?? true;
      const fromOk = includeFrom
        ? gt(normalizedVersion, from) || eq(normalizedVersion, from)
        : gt(normalizedVersion, from);
      if (!fromOk) {
        return false;
      }
    }

    if (filter.to) {
      const to = normalizeSemver(filter.to);
      const includeTo = filter.includeTo ?? true;
      const toOk = includeTo
        ? lt(normalizedVersion, to) || eq(normalizedVersion, to)
        : lt(normalizedVersion, to);
      if (!toOk) {
        return false;
      }
    }

    return true;
  };

  try {
    const typeResult = await readNodeTypes({ state });
    const types = Array.isArray(typeResult)
      ? typeResult
      : (Object.values(typeResult || {}) as NodeTypeSkeleton[]);
    const nodes: NodeSkeleton[] = [];
    for (const type of types) {
      // a type that lists no versions (and every type below AM 8.1.0) is read at '1.0', as it always was
      const versions =
        requireVersion(state) && type.versions && type.versions.length > 0
          ? type.versions
              .map((version) =>
                typeof version === 'string' ? version.trim() : ''
              )
              .filter((version) => version.length > 0)
          : ['1.0'];
      for (const version of versions) {
        if (
          nodeVersionFilter &&
          !matchesNodeVersionFilter(version, nodeVersionFilter)
        ) {
          continue;
        }
        try {
          const byType = await _getNodesByType({
            nodeType: type._id,
            nodeTypeVersion: version,
            state,
          });
          nodes.push(...byType.result);
        } catch {
          // Ignore types/versions that are not queryable in the current environment.
        }
      }
    }
    return nodes;
  } catch (error) {
    throw new FrodoError(`Error reading nodes by version`, error);
  }
}

/**
 * Read all nodes by type
 * @param {string} nodeType node type
 * @param {string} nodeTypeVersion node type version as text, for example `'2.0'`; optional, see `readNodeType` of the facade
 * @returns {Promise<NodeSkeleton[]>} a promise that resolves to an object containing an array of node objects of the requested type
 * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if the version is not valid
 */
export async function readNodesByType({
  nodeType,
  nodeTypeVersion,
  state,
}: {
  nodeType: string;
  nodeTypeVersion?: string;
  state: State;
}): Promise<NodeSkeleton[]> {
  // S2 replaces this with the resolver
  const version = normaliseNodeTypeVersion(nodeTypeVersion) ?? '1.0';
  try {
    const { result } = await _getNodesByType({
      nodeType,
      nodeTypeVersion: version,
      state,
    });
    return result;
  } catch (error) {
    throw new FrodoError(`Error reading ${nodeType} nodes`, error);
  }
}

/**
 * Read node
 * @param {String} nodeId node uuid
 * @param {String} nodeType node type
 * @param {String} nodeTypeVersion node type version as text, for example `'2.0'`; optional, see `readNodeType` of the facade
 * @returns {Promise} a promise that resolves to a node object
 * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if the version is not valid
 */
export async function readNode({
  nodeId,
  nodeType,
  nodeTypeVersion,
  state,
}: {
  nodeId: string;
  nodeType: string;
  nodeTypeVersion?: string;
  state: State;
}): Promise<NodeSkeleton> {
  // S2 replaces this with the resolver
  const version = normaliseNodeTypeVersion(nodeTypeVersion) ?? '1.0';
  try {
    return await _getNode({
      nodeId,
      nodeType,
      nodeTypeVersion: version,
      state,
    });
  } catch (error) {
    throw new FrodoError(`Error reading ${nodeType} node ${nodeId}`, error);
  }
}

/**
 * Read a node the way the read of all nodes reads, see `getNodeUnversioned`. For a reader that reads some nodes in place
 * of the read of all nodes; it is not part of the facade.
 * @param {String} nodeId node uuid
 * @param {String} nodeType node type
 * @returns {Promise} a promise that resolves to a node object
 */
export async function readNodeUnversioned({
  nodeId,
  nodeType,
  state,
}: {
  nodeId: string;
  nodeType: string;
  state: State;
}): Promise<NodeSkeleton> {
  try {
    return await _getNodeUnversioned({ nodeId, nodeType, state });
  } catch (error) {
    throw new FrodoError(`Error reading ${nodeType} node ${nodeId}`, error);
  }
}

/**
 * Read the nodes of one type the way the read of all nodes reads, see `getNodesByTypeUnversioned`. It is not part of the
 * facade.
 * @param {String} nodeType node type
 * @returns {Promise<NodeSkeleton[]>} a promise that resolves to the nodes of the type
 */
export async function readNodesByTypeUnversioned({
  nodeType,
  state,
}: {
  nodeType: string;
  state: State;
}): Promise<NodeSkeleton[]> {
  try {
    const { result } = await _getNodesByTypeUnversioned({ nodeType, state });
    return result;
  } catch (error) {
    throw new FrodoError(`Error reading ${nodeType} nodes`, error);
  }
}

/**
 * Export all nodes
 * @returns {Promise<NodeExportInterface>} a promise that resolves to an array of node objects
 */
export async function exportNodes({
  state,
}: {
  state: State;
}): Promise<NodeExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({ message: `NodeOps.exportNodes: start`, state });
    const exportData = createNodeExportTemplate({ state });
    const nodes = await readNodes({ state });
    indicatorId = createProgressIndicator({
      total: nodes.length,
      message: 'Exporting nodes...',
      state,
    });
    for (const node of nodes) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting node ${node._id}`,
        state,
      });
      exportData.node[node._id] = node;
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${nodes.length} nodes.`,
      state,
    });
    debugMessage({ message: `NodeOps.exportNodes: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting nodes.`,
      status: 'fail',
      state,
    });
    throw new FrodoError(`Error reading nodes`, error);
  }
}

/**
 * Create node
 * @param {string} nodeId node uuid
 * @param {string} nodeType node type
 * @param {string} nodeTypeVersion node type version as text, for example `'2.0'`; optional, see `readNodeType` of the facade
 * @param {NodeSkeleton} nodeData node object
 * @returns {Promise<NodeSkeleton>} a promise that resolves to an object containing a node object
 * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if the version is not valid
 */
export async function createNode({
  nodeId,
  nodeType,
  nodeTypeVersion,
  nodeData,
  state,
}: {
  nodeId?: string;
  nodeType: string;
  nodeTypeVersion?: string;
  nodeData: NodeSkeleton;
  state: State;
}): Promise<NodeSkeleton> {
  // S2 replaces this with the resolver
  const version = normaliseNodeTypeVersion(nodeTypeVersion) ?? '1.0';
  try {
    if (nodeId) {
      try {
        await readNode({
          nodeId,
          nodeType,
          nodeTypeVersion: version,
          state,
        });
      } catch (error) {
        if (!isNotFoundError(error)) {
          throw error;
        }
        const result = await updateNode({
          nodeId,
          nodeType,
          nodeTypeVersion: version,
          nodeData,
          state,
        });
        return result;
      }
      throw new FrodoError(`Node ${nodeId} already exists!`);
    }
    return await _createNode({
      nodeType,
      nodeTypeVersion: version,
      nodeData,
      state,
    });
  } catch (error) {
    throw new FrodoError(`Error creating ${nodeType} node ${nodeId}`, error);
  }
}

/**
 * Put node by uuid and type
 * @param {string} nodeId node uuid
 * @param {string} nodeType node type
 * @param {string} nodeTypeVersion node type version as text, for example `'2.0'`; optional, see `readNodeType` of the facade
 * @param {object} nodeData node object
 * @returns {Promise} a promise that resolves to an object containing a node object
 * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if the version is not valid
 */
export async function updateNode({
  nodeId,
  nodeType,
  nodeTypeVersion,
  nodeData,
  state,
}: {
  nodeId: string;
  nodeType: string;
  nodeTypeVersion?: string;
  nodeData: NodeSkeleton;
  state: State;
}): Promise<NodeSkeleton> {
  // S2 replaces this with the resolver
  const version = normaliseNodeTypeVersion(nodeTypeVersion) ?? '1.0';
  try {
    return await _putNode({
      nodeId,
      nodeType,
      nodeTypeVersion: version,
      nodeData,
      state,
    });
  } catch (error) {
    throw new FrodoError(`Error updating ${nodeType} node ${nodeId}`, error);
  }
}

/**
 * Delete node by uuid and type
 * @param {String} nodeId node uuid
 * @param {String} nodeType node type
 * @param {String} nodeTypeVersion node type version as text, for example `'2.0'`; optional, see `readNodeType` of the facade
 * @returns {Promise} a promise that resolves to an object containing a node object
 * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if the version is not valid
 */
export async function deleteNode({
  nodeId,
  nodeType,
  nodeTypeVersion,
  state,
}: {
  nodeId: string;
  nodeType: string;
  nodeTypeVersion?: string;
  state: State;
}): Promise<NodeSkeleton> {
  // S2 replaces this with the resolver
  const version = normaliseNodeTypeVersion(nodeTypeVersion) ?? '1.0';
  try {
    return await _deleteNode({
      nodeId,
      nodeType,
      nodeTypeVersion: version,
      state,
    });
  } catch (error) {
    throw new FrodoError(`Error deleting ${nodeType} node ${nodeId}`, error);
  }
}

/**
 * Get custom node usage by ID
 * @param {String} nodeId ID or service name of the custom node
 * @returns {Promise<CustomNodeUsage>} a promise that resolves to an object containing a custom node usage object
 */
export async function getCustomNodeUsage({
  nodeId,
  state,
}: {
  nodeId: string;
  state: State;
}): Promise<CustomNodeUsage> {
  try {
    return await _getCustomNodeUsage({
      nodeId: getCustomNodeId(nodeId),
      state,
    });
  } catch (error) {
    throw new FrodoError(`Error getting custom node usage`, error);
  }
}

/**
 * Helper that normalized a service name to custom node id if needed
 * @param nodeId The custom node id or service name
 * @returns nodeId if falsey or in id format, otherwise returns nodeId in id format
 */
export function getCustomNodeId(nodeId?: string): string | undefined | null {
  return !nodeId || nodeId.endsWith('-1') ? nodeId : nodeId + '-1';
}

/**
 * Read custom node. Either ID or name must be provided.
 * @param {string} nodeId ID or service name of custom node. Takes priority over node display name if both are provided.
 * @param {string} nodeName Display name of custom node.
 * @returns {Promise<CustomNodeSkeleton>} a promise that resolves to a custom node object
 */
export async function readCustomNode({
  nodeId,
  nodeName,
  state,
}: {
  nodeId?: string;
  nodeName?: string;
  state: State;
}): Promise<CustomNodeSkeleton> {
  nodeId = getCustomNodeId(nodeId);
  if (!nodeId && !nodeName) {
    throw new FrodoError(`No custom node ID or display name provided.`);
  }
  try {
    if (nodeId) {
      return await getCustomNode({ nodeId, state });
    }
    const nodes = await readCustomNodes({ state });
    for (const node of nodes) {
      if (node.displayName === nodeName) {
        return node;
      }
    }
    throw new FrodoError(`Custom node '${nodeName}' not found`);
  } catch (error) {
    throw new FrodoError(
      `Error reading custom node ${nodeName || nodeId}`,
      error
    );
  }
}

/**
 * Read all custom nodes
 * @returns {Promise<CustomNodeSkeleton[]>} a promise that resolves to an array of custom nodes objects
 */
export async function readCustomNodes({
  state,
}: {
  state: State;
}): Promise<CustomNodeSkeleton[]> {
  try {
    const { result } = await getCustomNodes({ state });
    return result;
  } catch (error) {
    throw new FrodoError(`Error reading custom nodes`, error);
  }
}

/**
 * Export custom node. Either ID or name must be provided.
 * @param {string} nodeId ID or service name of custom node. Takes priority over node display name if both are provided.
 * @param {string} nodeName Display name of custom node.
 * @param {CustomNodeExportOptions} options Custom node export options
 * @returns {Promise<CustomNodeExportInterface>} a promise that resolves to a custom node export object
 */
export async function exportCustomNode({
  nodeId,
  nodeName,
  options = {
    useStringArrays: true,
  },
  state,
}: {
  nodeId?: string;
  nodeName?: string;
  options?: CustomNodeExportOptions;
  state: State;
}): Promise<CustomNodeExportInterface> {
  nodeId = getCustomNodeId(nodeId);
  if (!nodeId && !nodeName) {
    throw new FrodoError(`No custom node ID or display name provided.`);
  }
  try {
    debugMessage({ message: `NodeOps.exportCustomNode: start`, state });
    const exportData = createCustomNodeExportTemplate({ state });
    const node = await readCustomNode({ nodeId, nodeName, state });
    if (options.useStringArrays) {
      node.script = (node.script as string).split('\n');
    }
    exportData.nodeTypes[node._id] = node;
    debugMessage({ message: `NodeOps.exportCustomNode: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting custom node ${nodeName || nodeId}`,
      error
    );
  }
}

/**
 * Export all custom nodes
 * @param {CustomNodeExportOptions} options Custom node export options
 * @returns {Promise<CustomNodeExportInterface>} a promise that resolves to a custom node export object
 */
export async function exportCustomNodes({
  options = {
    useStringArrays: true,
  },
  state,
}: {
  options?: CustomNodeExportOptions;
  state: State;
}): Promise<CustomNodeExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({ message: `NodeOps.exportCustomNodes: start`, state });
    const exportData = createCustomNodeExportTemplate({ state });
    const nodes = await readCustomNodes({ state });
    indicatorId = createProgressIndicator({
      total: nodes.length,
      message: 'Exporting custom nodes...',
      state,
    });
    for (const node of nodes) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting custom node ${node.displayName}`,
        state,
      });
      if (options.useStringArrays) {
        node.script = (node.script as string).split('\n');
      }
      exportData.nodeTypes[node._id] = node;
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${nodes.length} custom nodes.`,
      state,
    });
    debugMessage({ message: `NodeOps.exportCustomNodes: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting custom nodes.`,
      status: 'fail',
      state,
    });
    throw new FrodoError(`Error exporting custom nodes`, error);
  }
}

/**
 * Update custom node by ID
 * @param {string} nodeId ID or service name of custom node.
 * @param {CustomNodeSkeleton} nodeData node object
 * @returns {Promise<CustomNodeSkeleton>} a promise that resolves to a custom node object
 */
export async function updateCustomNode({
  nodeId,
  nodeData,
  state,
}: {
  nodeId: string;
  nodeData: CustomNodeSkeleton;
  state: State;
}): Promise<CustomNodeSkeleton> {
  nodeId = getCustomNodeId(nodeId);
  if (Array.isArray(nodeData.script)) {
    nodeData.script = nodeData.script.join('\n');
  }
  // a custom node script that names an ESV placeholder that does not resolve is refused before the write, with the error as it is
  await assertEsvPlaceholdersBeforeWrite({ text: nodeData.script, state });
  let result;
  try {
    result = await putCustomNode({ nodeId, nodeData, state });
  } catch (error) {
    const message = error.response?.data?.message;
    if (
      error.response?.status === 409 &&
      typeof message === 'string' &&
      message.startsWith('Node Type with display name') &&
      message.endsWith('already exists')
    ) {
      verboseMessage({
        message: `updateCustomNode WARNING: custom node with display name ${nodeData.displayName} already exists, using renaming policy... <name> => <name - imported (n)>`,
        state,
      });
      const newName = applyNameCollisionPolicy(nodeData.displayName);
      nodeData.displayName = newName;
      result = await updateCustomNode({ nodeId, nodeData, state });
      verboseMessage({
        message: `Saved custom node as ${newName}`,
        state,
      });
    } else {
      throw new FrodoError(`Error updating custom node`, error);
    }
  }
  return result;
}

/**
 * Import custom nodes
 * @param {string} nodeId ID or service name of custom node. If supplied, only the custom node of that id is imported. Takes priority over node display name if both are provided.
 * @param {string} nodeName Display name of custom node. If supplied, only the custom node of that name is imported
 * @param {CustomNodeExportInterface} importData Custom node import data
 * @param {CustomNodeImportOptions} options Custom node import options
 * @param {ResultCallback<CustomNodeSkeleton>} resultCallback Optional callback to process individual results
 * @returns {Promise<CustomNodeSkeleton[]>} the imported custom nodes
 */
export async function importCustomNodes({
  nodeId,
  nodeName,
  importData,
  options = {
    reUuid: false,
    wait: false,
  },
  resultCallback,
  state,
}: {
  nodeId?: string;
  nodeName?: string;
  importData: CustomNodeExportInterface;
  options: CustomNodeImportOptions;
  resultCallback?: ResultCallback<CustomNodeSkeleton>;
  state: State;
}): Promise<CustomNodeSkeleton[]> {
  nodeId = getCustomNodeId(nodeId);
  debugMessage({ message: `NodeOps.importCustomNodes: start`, state });
  const response: CustomNodeSkeleton[] = [];
  for (const existingId of Object.keys(importData.nodeTypes)) {
    try {
      const nodeData = importData.nodeTypes[existingId];
      const shouldNotImportCustomNode =
        (nodeId && nodeId !== nodeData._id) ||
        (!nodeId && nodeName && nodeName !== nodeData.displayName);
      if (shouldNotImportCustomNode) continue;
      debugMessage({
        message: `NodeOps.importCustomNodes: Importing custom node ${nodeData.displayName} (${existingId})`,
        state,
      });
      let newId = existingId;
      if (options.reUuid) {
        newId = uuidv4().replaceAll('-', '');
        debugMessage({
          message: `NodeOps.importCustomNodes: Re-uuid-ing custom node ${nodeData.displayName} ${existingId} => ${newId}-1...`,
          state,
        });
        nodeData._id = newId + '-1';
        nodeData.serviceName = newId;
      }
      if (Array.isArray(nodeData.script))
        nodeData.script = nodeData.script.join('\n');
      // the one place that creates a custom node: a script that names an ESV placeholder that does not resolve is refused before
      // the create, and the error goes to the callback like any other failure of this node, so the other nodes go on
      await assertEsvPlaceholdersBeforeWrite({ text: nodeData.script, state });
      // First attempt to create the node. If it fails, try updating it
      let result;
      try {
        // a script that is encrypted and cannot be opened is none for a new node: only an update can keep the tenant's
        result = isUnopened(nodeData.script)
          ? await updateCustomNode({ nodeId: newId, nodeData, state })
          : await createCustomNode({ nodeData, state });
      } catch (error) {
        debugMessage({
          message: `NodeOps.importCustomNodes: Custom node ${nodeData.displayName} (${existingId}) already exists, attempting to update...`,
          state,
        });
        if (error.response?.status === 409) {
          result = await updateCustomNode({
            nodeId: newId,
            nodeData,
            state,
          });
        } else throw error;
      }
      if (resultCallback) {
        resultCallback(undefined, result);
      }
      response.push(result);
    } catch (e) {
      debugMessage({
        message: `NodeOps.importCustomNodes: Error importing custom node ${importData.nodeTypes[existingId].displayName} (${existingId})\n${e}\n${e.stack}`,
        state,
      });
      if (resultCallback) {
        resultCallback(e, undefined);
      } else {
        throw new FrodoError(
          `Error importing custom node '${importData.nodeTypes[existingId].displayName}'`,
          e
        );
      }
    }
  }
  if (options.wait) {
    debugMessage({
      message: `NodeOps.importCustomNodes: Waiting for AM to load new custom nodes...`,
      state,
    });
    for (const customNode of response) {
      let loaded = false;
      let retries = 3;
      do {
        try {
          await _getCustomNodeSchema({
            serviceName: customNode.serviceName,
            state,
          });
          loaded = true;
          debugMessage({
            message: `NodeOps.importCustomNodes: Custom node ${customNode.displayName} loaded successfully.`,
            state,
          });
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
        } catch (error) {
          debugMessage({
            message: `NodeOps.importCustomNodes: Custom node ${customNode.displayName} not loaded yet. Retrying...`,
            state,
          });
        }
        // wait 100 milliseconds before retrying
        if (!loaded) {
          await sleep(100);
        }
      } while (!loaded && retries-- > 0);
    }
  }
  debugMessage({ message: `NodeOps.importCustomNodes: end`, state });
  return response;
}

/**
 * Delete custom node. Either ID or name must be provided. The id, as it was given or as the tenant lists it for the display name,
 * is checked before any request: a custom node id is a plain id. The check is made on the id as it was given, before
 * `getCustomNodeId` adds the version suffix to a service name, because the suffix would hide a blank at the end of the id.
 * @param {string} nodeId ID or service name of custom node. Takes priority over node display name if both are provided.
 * @param {string} nodeName Display name of custom node.
 * @returns {Promise<CustomNodeSkeleton>} promise that resolves to a custom node object
 * @throws {FrodoError} If neither is provided, if the id (or the id that the tenant lists for the display name) is not a plain id (nothing is sent then), or if the node cannot be deleted.
 */
export async function deleteCustomNode({
  nodeId,
  nodeName,
  state,
}: {
  nodeId?: string;
  nodeName?: string;
  state: State;
}): Promise<CustomNodeSkeleton> {
  const given = nodeId;
  if (!given && !nodeName) {
    throw new FrodoError(`No custom node ID or display name provided.`);
  }
  try {
    // the id as it was given, listed or typed: what is checked is what is sent, apart from the suffix that is checked on its own
    if (given) assertPlainId(given, 'custom node id');
    nodeId = getCustomNodeId(given);
    let id = nodeId;
    if (!id) {
      const node = await readCustomNode({ nodeId, nodeName, state });
      id = listedIdOf(node) as string;
      assertPlainId(id, 'custom node id');
    }
    return await _deleteCustomNode({ nodeId: id, state });
  } catch (error) {
    throw new FrodoError(
      `Error deleting custom node ${nodeName || (typeof nodeId === 'string' ? nodeId : 'with an id that is not text')}`,
      error
    );
  }
}

/**
 * Delete custom nodes
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {Promise<CustomNodeSkeleton[]>} promise that resolves to an array of custom node objects
 */
export async function deleteCustomNodes({
  resultCallback,
  state,
}: {
  resultCallback: ResultCallback<CustomNodeSkeleton>;
  state: State;
}): Promise<CustomNodeSkeleton[]> {
  const nodes = await readCustomNodes({ state });
  const deletedNodes = [];
  for (const node of nodes) {
    const result: CustomNodeSkeleton = await getResult(
      resultCallback,
      `Error deleting custom node ${node.displayName}`,
      deleteCustomNode,
      {
        nodeId: listedIdOf(node) as string,
        nodeName: node.displayName,
        state,
      }
    );
    if (result) {
      deletedNodes.push(result);
    }
  }
  return deletedNodes;
}

/**
 * Find all node configuration objects that are no longer referenced by any tree
 * @returns {Promise<NodeSkeleton[]>} a promise that resolves to an array of orphaned nodes
 */
export async function findOrphanedNodes({
  state,
}: {
  state: State;
}): Promise<NodeSkeleton[]> {
  const allNodes = [];
  const allNodeMap = new Map<string, NodeSkeleton>();
  const orphanedNodes = [];
  let types: NodeTypeSkeleton[];
  const allJourneys = (await getTrees({ state })).result;
  let errorMessage = '';
  const errorTypes = [];

  const indicatorId = createProgressIndicator({
    total: undefined,
    message: `Counting total nodes...`,
    type: 'indeterminate',
    state,
  });
  try {
    types = await readNodeTypes({ state });
  } catch (error) {
    throw new FrodoError(`Error retrieving all available node types`, error);
  }
  for (const type of types) {
    if (requireVersion(state) && type.versions && type.versions.length > 0) {
      for (const version of type.versions) {
        try {
          const nodes = (
            await _getNodesByType({
              nodeType: type._id,
              nodeTypeVersion: version,
              state,
            })
          ).result;
          for (const node of nodes) {
            allNodes.push(node);
            if (!allNodeMap.has(node._id)) {
              allNodeMap.set(node._id, node);
            }
            updateProgressIndicator({
              id: indicatorId,
              message: `${allNodeMap.size} total nodes${errorMessage}`,
              state,
            });
          }
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
        } catch (error) {
          errorTypes.push(`${type._id} v${version}`);
          errorMessage = theme(state).warning(
            ` (Skipped type(s): ${errorTypes})`
          );
          updateProgressIndicator({
            id: indicatorId,
            message: `${allNodeMap.size} total nodes${errorMessage}`,
            state,
          });
        }
      }
    } else {
      try {
        // a type that lists no versions is read at '1.0', as it always was: the api layer has no default of its own
        const nodes = (
          await _getNodesByType({
            nodeType: type._id,
            nodeTypeVersion: '1.0',
            state,
          })
        ).result;
        for (const node of nodes) {
          allNodes.push(node);
          if (!allNodeMap.has(node._id)) {
            allNodeMap.set(node._id, node);
          }
          updateProgressIndicator({
            id: indicatorId,
            message: `${allNodeMap.size} total nodes${errorMessage}`,
            state,
          });
        }
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
      } catch (error) {
        errorTypes.push(type._id);
        errorMessage = theme(state).warning(
          ` (Skipped type(s): ${errorTypes})`
        );
        updateProgressIndicator({
          id: indicatorId,
          message: `${allNodeMap.size} total nodes${errorMessage}`,
          state,
        });
      }
    }
  }
  if (errorTypes.length > 0) {
    printMessage({
      message:
        `Warning: skipped ${errorTypes.length} node type/version scan(s) while counting total nodes. ` +
        `Results may be partial for this run.`,
      type: 'warn',
      state,
    });
    stopProgressIndicator({
      id: indicatorId,
      message: `${allNodeMap.size} total nodes${errorMessage}`,
      state,
      status: 'warn',
    });
  } else {
    stopProgressIndicator({
      id: indicatorId,
      message: `${allNodeMap.size} total nodes`,
      status: 'success',
      state,
    });
  }

  const indicatorId2 = createProgressIndicator({
    total: undefined,
    message: 'Counting active nodes...',
    type: 'indeterminate',
    state,
  });
  const activeNodes = [];
  const activeNodeSet = new Set<string>();
  const activeNodeSetInTotal = new Set<string>();
  const activeNodeErrorNodes = [];

  for (const journey of allJourneys) {
    for (const nodeId in journey.nodes) {
      if ({}.hasOwnProperty.call(journey.nodes, nodeId)) {
        activeNodes.push(nodeId);
        activeNodeSet.add(nodeId);
        if (allNodeMap.has(nodeId)) {
          activeNodeSetInTotal.add(nodeId);
        }
        updateProgressIndicator({
          id: indicatorId2,
          message: `${activeNodeSetInTotal.size} active nodes`,
          state,
        });
        const node = journey.nodes[nodeId];
        if (containerNodes.includes(node.nodeType)) {
          const nodeTypeVersion = resolveNodeTypeVersion({ node, state });
          try {
            const containerNode = await _getNode({
              nodeId,
              nodeType: node.nodeType,
              nodeTypeVersion,
              state,
            });
            for (const innerNode of containerNode.nodes) {
              activeNodes.push(innerNode._id);
              activeNodeSet.add(innerNode._id);
              if (allNodeMap.has(innerNode._id)) {
                activeNodeSetInTotal.add(innerNode._id);
              }
              updateProgressIndicator({
                id: indicatorId2,
                message: `${activeNodeSetInTotal.size} active nodes`,
                state,
              });
            }
          } catch (error) {
            activeNodeErrorNodes.push(
              `${nodeId} (${node.nodeType} v${nodeTypeVersion})`
            );
            printError({
              error: error as Error,
              message:
                `Failed to inspect container node ${nodeId} ` +
                `(${node.nodeType} v${nodeTypeVersion}); continuing.\n`,
              state,
            });
          }
        }
      }
    }
  }
  stopProgressIndicator({
    id: indicatorId2,
    message:
      activeNodeErrorNodes.length > 0
        ? `${activeNodeSetInTotal.size} active nodes (skipped ${activeNodeErrorNodes.length} container node(s))`
        : `${activeNodeSetInTotal.size} active nodes`,
    status: activeNodeErrorNodes.length > 0 ? 'warn' : 'success',
    state,
  });
  if (activeNodeErrorNodes.length > 0) {
    printMessage({
      message:
        `Warning: ${activeNodeErrorNodes.length} container node(s) could not be inspected while counting active nodes. ` +
        `Continuing with partial active-node data may overestimate orphaned nodes for this run.`,
      type: 'warn',
      state,
    });
    debugMessage({
      message: `Skipped container nodes: ${activeNodeErrorNodes.join(', ')}`,
      state,
    });
  }

  const indicatorId3 = createProgressIndicator({
    total: undefined,
    message: 'Calculating orphaned nodes...',
    type: 'indeterminate',
    state,
  });
  const orphanedNodeMap = new Map<string, NodeSkeleton>();
  const diff = Array.from(allNodeMap.values()).filter(
    (x) => !activeNodeSetInTotal.has(x._id)
  );
  for (const node of diff) {
    if (!orphanedNodeMap.has(node._id)) {
      orphanedNodeMap.set(node._id, node);
    }
  }
  for (const orphanedNode of orphanedNodeMap.values()) {
    orphanedNodes.push(orphanedNode);
  }
  stopProgressIndicator({
    id: indicatorId3,
    message: `${orphanedNodes.length} orphaned nodes`,
    status: 'success',
    state,
  });
  return orphanedNodes;
}

/**
 * Remove orphaned nodes. Every orphaned node is tried: a node that cannot be deleted does not stop the others.
 * @param {NodeSkeleton[]} orphanedNodes Pass in an array of orphaned node configuration objects to remove
 * @param {ResultCallback<NodeSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every node is passed to it as it happens (a failed node as an error that names it and carries the cause) and the error of a failed node is not printed. Without it, the error of a failed node is printed and nothing is passed on.
 * @returns {Promise<NodeSkeleton[]>} a promise that resolves to an array nodes that encountered errors deleting
 */
export async function removeOrphanedNodes({
  orphanedNodes,
  resultCallback,
  state,
}: {
  orphanedNodes: NodeSkeleton[];
  resultCallback?: ResultCallback<NodeSkeleton>;
  state: State;
}): Promise<NodeSkeleton[]> {
  const errorNodes = [];

  // the id and the type of a node are read as own data properties: what is checked is what is sent, and an entry that is not a
  // node has none
  const nodeTypeOf = (node: unknown) =>
    listedIdOf(ownValueOf(node, '_type')) as string;
  const orphanedNodeMap = new Map<unknown, NodeSkeleton>();
  for (const node of orphanedNodes) {
    // a hole of a list is read as `undefined`: it is no entry
    if (node === undefined) continue;
    const id = listedIdOf(node);
    // an entry without an id is kept as itself, so that each is one failed node
    const key = typeof id === 'string' ? id : node;
    if (!orphanedNodeMap.has(key)) {
      orphanedNodeMap.set(key, node);
    }
  }
  const uniqueOrphanedNodes = Array.from(orphanedNodeMap.values());
  const orderedOrphanedNodes = uniqueOrphanedNodes.sort((a, b) => {
    const aIsContainer = containerNodes.includes(nodeTypeOf(a));
    const bIsContainer = containerNodes.includes(nodeTypeOf(b));
    if (aIsContainer === bIsContainer) {
      return 0;
    }
    return aIsContainer ? 1 : -1;
  });

  const getFailedRequestUrl = (error: any): string | undefined => {
    return (
      error?.config?.url ||
      error?.originalErrors?.[0]?.config?.url ||
      error?.originalErrors?.find?.((e: any) => e?.config?.url)?.config?.url
    );
  };

  const indicatorId = createProgressIndicator({
    total: orderedOrphanedNodes.length,
    message: 'Removing orphaned nodes...',
    state,
  });
  for (const node of orderedOrphanedNodes) {
    const nodeId = listedIdOf(node) as string;
    const nodeType = nodeTypeOf(node);
    const idText = typeof nodeId === 'string' ? nodeId : '(not text)';
    const typeText = typeof nodeType === 'string' ? nodeType : '(not text)';
    let nodeTypeVersion = '1.0';
    updateProgressIndicator({
      id: indicatorId,
      message: `Removing ${idText}...`,
      state,
    });
    let deleteFailed = false;
    let deleteError: Error;
    try {
      // `a?b` addresses `a`: a node that a request cannot address is a failed node, and no request is sent for it
      assertAddressableListedId(nodeId, 'node id');
      assertAddressableListedId(nodeType, 'node type');
      nodeTypeVersion = resolveNodeTypeVersion({ node, state });
      await deleteNode({ nodeId, nodeType, nodeTypeVersion, state });
    } catch (error) {
      deleteFailed = true;
      deleteError = error as Error;
    }
    if (!deleteFailed) {
      if (resultCallback) resultCallback(undefined, node);
      continue;
    }
    errorNodes.push(node);
    const nodeContext =
      `Failed to delete orphaned node ${idText} ` +
      `(${typeText} v${nodeTypeVersion})`;
    if (resultCallback) {
      // the caller reports the failure: name the node and keep the cause
      resultCallback(new FrodoError(nodeContext, deleteError), undefined);
    } else {
      const failedRequestUrl = getFailedRequestUrl(deleteError);
      const details = failedRequestUrl
        ? `\n  Request URL: ${failedRequestUrl}`
        : '';
      printError({
        error: deleteError,
        message: `${nodeContext}${details}\n`,
        state,
      });
    }
  }

  const removedCount = orderedOrphanedNodes.length - errorNodes.length;
  const failedCount = errorNodes.length;
  stopProgressIndicator({
    id: indicatorId,
    message:
      failedCount > 0
        ? `Removed ${removedCount} orphaned nodes (${failedCount} failed).`
        : `Removed ${removedCount} orphaned nodes.`,
    status: failedCount > 0 ? 'warn' : 'success',
    state,
  });
  return errorNodes;
}

// ── The custom nodes as a file set ──────────────────────────────────────────────────────────────────────────────────
//
// A custom node is a node type of the node designer: its JSON (the display name, the outcomes, the properties) and its script. The
// type has a folder for each node, `custom-nodes/nodes/<name>/`, which holds `<name>.json` and `<name>.js`; the engine for such
// types is `internal/ObjectFolderEngine.ts`. This module says what is its own: which entries are custom nodes, what a node is
// called, and which write puts a node back.

/** The folder of the custom nodes in a file set: a folder for each node is below it. */
const CUSTOM_NODES_FOLDER = 'custom-nodes/nodes';

/** The type of the custom nodes, which the spec and the descriptor share. */
const CUSTOM_NODES_TYPE = { key: 'custom-nodes', secrets: 'replace' } as const;

/** What the engine for a folder for each object is told about the custom nodes. */
const CUSTOM_NODES_SPEC: ObjectFolderSpec = {
  // a selection names a custom node by its `_id`, and by its display name
  selection: {
    noun: 'custom node',
    nameOf: (node) => ownMemberOf(node, 'displayName'),
  },
  folder: CUSTOM_NODES_FOLDER,
  // the id of a custom node is made by the tenant (`<uuid>-1`): any one name
  idPrefix: '',
  type: CUSTOM_NODES_TYPE,
  // the command line never kept `_rev` of a custom node
  keepRev: false,
  missingFileFails: true,
  planOf: (entry) => {
    const { displayName, script } = entry;
    if (typeof displayName !== 'string' || displayName === '') {
      throw new ObjectFolderRefusal('it has no display name that is a text');
    }
    if (typeof script !== 'string') {
      throw new ObjectFolderRefusal('its script is not a text');
    }
    return {
      name: displayName,
      // the longest ending of the two files of a node, `<name>.json` and `<name>.js`
      suffix: '.json',
      extract: (_stem, folderName) => ({
        object: { ...entry, script: { file: `${folderName}.js` } },
        companions: [{ name: `${folderName}.js`, text: script }],
      }),
    };
  },
  // the script is always the file of the folder that is named like it; the reference in the JSON is not read
  referencesOf: (object, folderName) => [
    {
      file: `${folderName}.js`,
      label: 'the script',
      put: (text) => {
        object.script = text;
      },
    },
  ],
  // `importCustomNodes` checks the script as script text before it writes the node, so the engine leaves it out of its check
  esvCheckedByWrite: ['script'],
};

/**
 * Split the custom nodes that a tenant answered into a file set: a folder for each node with its JSON and its script. Pure: it
 * reads no tenant and no file. See `pullCustomNodesConfig` for what the folders hold and what a finding is.
 * @param {unknown[]} nodes the custom nodes, as `readCustomNodes` gives them; they are not changed
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it. Default: none, every custom node
 * @returns {PullResult} the file set and the findings
 */
export function splitCustomNodesConfig(
  nodes: unknown[],
  select?: ObjectSelector
): PullResult {
  const result = splitObjectFolders({
    spec: CUSTOM_NODES_SPEC,
    entries: nodes,
    select,
  });
  return select === undefined
    ? result
    : narrowedToSelection(result, select, CUSTOM_NODES_SPEC.selection, nodes);
}

/**
 * Read the folders of the custom nodes of a file set for a push: the JSON of each node with its script in the place of the
 * reference. Pure but for what the reader reads. See `pushCustomNodesConfig` for what is refused.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ObjectFolderRead[]>} one result for each folder, in the order of the folder names
 * @throws {FrodoError} if the reader cannot list the folder of the custom nodes
 */
export async function mergeCustomNodesConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ObjectFolderRead[]> {
  return mergeObjectFolders({ spec: CUSTOM_NODES_SPEC, reader, state });
}

/**
 * Pull the custom nodes: read them with `readCustomNodes`, one request, and split them (see `pullCustomNodesConfig`).
 * @param {object} options the options
 * @param {ObjectSelector} options.select Optional. The custom nodes to put into the file set (see the facade method); all of them when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set and the findings
 * @throws {FrodoError} if the custom nodes cannot be read, or the answer of the tenant holds no list
 */
export async function pullCustomNodesConfig(options: {
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { state } = options;
  // the selection is checked first: one that is refused is the whole answer, and nothing is sent
  const { selector, refused } = selectionOfPull(options);
  if (refused !== undefined) return refused;
  return splitCustomNodesConfig(await readCustomNodes({ state }), selector);
}

/**
 * Push the custom nodes: merge the folders, and import each node with `importCustomNodes` (see `pushCustomNodesConfig`).
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. The custom nodes to push (see the facade method); every folder when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each folder, in the order of the folder names
 * @throws {FrodoError} if the reader cannot list the folder of the custom nodes, or the selection is refused
 */
export async function pushCustomNodesConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  const { reader, state } = options;
  return mergeAndWriteObjectFolders({
    spec: CUSTOM_NODES_SPEC,
    reader,
    state,
    select: selectionOfPush(options),
    write: async (node, id) => {
      // one call for each node, as the command line made it: the requests are the same, and a failure is the node's
      await importCustomNodes({
        importData: { nodeTypes: { [id]: node as CustomNodeSkeleton } },
        options: { reUuid: false, wait: false },
        state,
      });
    },
  });
}

/**
 * The custom nodes in the registry of the configuration types. The type is a global type of every deployment that offers the
 * node designer, and is static. The order numbers are the place of the type in the Cloud list of the full pull (the 8th) and in
 * the list of static types that the full static pull and push share (the 9th), in tens.
 */
export const customNodesConfigType: ConfigTypeDescriptor = {
  ...CUSTOM_NODES_TYPE,
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 80,
  importOrder: 90,
  pull: pullCustomNodesConfig,
  push: pushCustomNodesConfig,
};
