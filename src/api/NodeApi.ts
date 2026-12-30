import util from 'util';
import { requireNodeTypeVersion } from '../ops/internal/NodeVersionInput';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { getCurrentRealmPath } from '../utils/ForgeRockUtils';
import { deleteDeepByKey } from '../utils/JsonUtils';
import { encodePathName, encodeTargetName } from '../utils/RequestPathUtils';
import { eq, gt } from '../utils/SemverUtils';
import {
  AmConfigEntityInterface,
  type IdObjectSkeletonInterface,
  type NoIdObjectSkeletonInterface,
  type PagedResult,
  type QueryResult,
} from './ApiTypes';
import { generateAmApi } from './BaseApi';

const queryAllNodeTypesURLTemplate =
  '%s/json%s/realm-config/authentication/authenticationtrees/nodes?_action=getAllTypes';
const nodeTypeURLTemplate =
  '%s/json%s/realm-config/authentication/authenticationtrees/nodes/%s%s?_action=getType';
const queryAllNodesByTypeURLTemplate =
  '%s/json%s/realm-config/authentication/authenticationtrees/nodes/%s%s?_queryFilter=true';
const queryAllNodesURLTemplate =
  '%s/json%s/realm-config/authentication/authenticationtrees/nodes?_action=nextdescendents';
const nodeURLTemplate =
  '%s/json%s/realm-config/authentication/authenticationtrees/nodes/%s%s/%s';
const createNodeURLTemplate =
  '%s/json%s/realm-config/authentication/authenticationtrees/nodes/%s%s?_action=create';
const nodeSchemaURLTemplate =
  '%s/json%s/realm-config/authentication/authenticationtrees/nodes/%s%s?_action=schema';
const customNodeTypeURLTemplate = '%s/json/node-designer/node-type';
const queryAllCustomNodesURLTemplate =
  customNodeTypeURLTemplate + '?_queryFilter=true';
const customNodeURLTemplate = customNodeTypeURLTemplate + '/%s';
const journeyUsageCustomNodesURLTemplate =
  customNodeURLTemplate + '?_action=journeys';

const getNodeApiConfig = () => {
  return {
    apiVersion: `protocol=2.1,resource=1.0`,
  };
};
const getNodeVersionApiConfig = ({ state }: { state: State }) => {
  return {
    apiVersion: `protocol=2.1,resource=${requireVersion(state) ? '3.0' : '1.0'}`,
  };
};

export interface NodeRefSkeletonInterface {
  connections: Record<string, string>;
  displayName: string;
  nodeType: string;
  /**
   * The version of the node type that the node of this reference has, for example `'2.0'`. AM 8.1.0 and later write it into a
   * tree for the nodes they know by version; a tree of an older AM, or one that was written without it, has none.
   */
  version?: string;
  x: number;
  y: number;
}

export interface StaticNodeRefSkeletonInterface {
  x: number;
  y: number;
}

export interface InnerNodeRefSkeletonInterface {
  _id: string;
  displayName: string;
  nodeType: string;
  /**
   * The version of the node type that the inner node of this reference (a node inside a Page Node) has, for example `'2.0'`.
   * AM 8.1.0 and later write it; one that was written without it has none.
   */
  nodeVersion?: string;
}

export type CustomNodeProperty = {
  title: string;
  description: string;
  type: 'NUMBER' | 'STRING' | 'OBJECT' | 'BOOLEAN';
  required: boolean;
  defaultValue?:
    string | number | boolean | Record<string, string> | string[] | number[];
  multivalued: boolean;
  options?: Record<string, string>;
};

export type CustomNodeSkeleton = IdObjectSkeletonInterface & {
  serviceName: string;
  displayName: string;
  description: string;
  outcomes: string[];
  outputs: string[];
  inputs: string[];
  script: string | string[];
  errorOutcome: boolean;
  tags: string[];
  properties: Record<string, CustomNodeProperty>;
};

export type NodeSkeleton = AmConfigEntityInterface & {
  nodes?: InnerNodeRefSkeletonInterface[];
  tree?: string;
  identityResource?: string;
  script?: string;
  emailTemplateName?: string;
  filteredProviders?: string[];
  useScript?: boolean;
  useFilterScript?: boolean;
};

export type NodeTypeSkeleton = IdObjectSkeletonInterface & {
  name: string;
  collection?: boolean;
  tags?: string[];
  metadata?: {
    tags?: string[];
    [k: string]: string | number | boolean | string[];
  };
  help?: string;
  versions?: string[];
};

/**
 * Object that is layed out as follows: <realm-path>.<journey-name> = array of nodes where custom node type is used in the journey in the specified realm
 */
export type CustomNodeUsage = Record<string, Record<string, string[]>>;

/**
 * Determine if the current AM version requires the use of the new version-aware node API (>= 8.1.0)
 * @param state State object
 * @returns {boolean} true if the new version-aware node API is required, false otherwise
 */
export function requireVersion(state: State): boolean {
  const amVersion = state.getAmVersion();
  if (!amVersion) {
    return false;
  }
  return gt(amVersion, '8.1.0') || eq(amVersion, '8.1.0');
}

/**
 * Get the node version path segment for version-aware node endpoints. The api layer has no default version: with AM 8.1.0
 * or later the version is part of the path, so a caller has to give one. Below 8.1.0 the version is not read and not checked.
 * @param nodeTypeVersion node type version, as text such as `'2.0'`
 * @param state State object
 * @returns node version path segment or an empty string when versioning is off
 * @throws {FrodoError} with the code `NODE_VERSION_INVALID` if AM is 8.1.0 or later and there is no version, or it is not a node type version; nothing is sent
 */
export function getNodeVersionPathSegment({
  nodeTypeVersion,
  state,
}: {
  nodeTypeVersion?: string;
  state: State;
}): string {
  return requireVersion(state)
    ? `/${requireNodeTypeVersion(nodeTypeVersion)}`
    : '';
}

/**
 * Get all node types
 * @returns {Promise<QueryResult<NodeTypeSkeleton>>} a promise that resolves to an array of node type objects
 */
export async function getNodeTypes({
  state,
}: {
  state: State;
}): Promise<QueryResult<NodeTypeSkeleton>> {
  const urlString = util.format(
    queryAllNodeTypesURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state)
  );
  const { data } = await generateAmApi({
    resource: getNodeVersionApiConfig({ state }),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).post(
    urlString,
    {},
    {
      withCredentials: true,
      headers: { 'Accept-Encoding': 'gzip, deflate, br' },
    }
  );
  return data;
}

/**
 * Get node type
 * @param {string} nodeType node type
 * @param {string} nodeTypeVersion node type version as text such as '2.0': required with AM 8.1.0 or later (no default here), ignored below
 * @param {State} state state object
 * @returns {Promise<QueryResult<NodeTypeSkeleton>>} a promise that resolves to an array of node type objects
 */
export async function getNodeType({
  nodeType,
  nodeTypeVersion,
  state,
}: {
  nodeType: string;
  nodeTypeVersion?: string;
  state: State;
}): Promise<NodeTypeSkeleton> {
  const urlString = util.format(
    nodeTypeURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    nodeType,
    getNodeVersionPathSegment({ nodeTypeVersion, state })
  );
  const { data } = await generateAmApi({
    resource: getNodeVersionApiConfig({ state }),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).post(
    urlString,
    {},
    {
      withCredentials: true,
      headers: { 'Accept-Encoding': 'gzip, deflate, br' },
    }
  );
  return data;
}

/**
 * Get all nodes
 * @returns {Promise} a promise that resolves to an object containing an array of node objects
 */
export async function getNodes({
  state,
}: {
  state: State;
}): Promise<QueryResult<NodeSkeleton>> {
  const urlString = util.format(
    queryAllNodesURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state)
  );
  const { data } = await generateAmApi({
    resource: getNodeApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).post(
    urlString,
    {},
    {
      withCredentials: true,
      headers: { 'Accept-Encoding': 'gzip, deflate, br' },
    }
  );
  return data;
}

/**
 * Get all nodes by type
 * @param {string} nodeType node type
 * @param {string} nodeTypeVersion node type version as text such as '2.0': required with AM 8.1.0 or later (no default here), ignored below
 * @returns {Promise<PagedResult<NodeSkeleton>>} a promise that resolves to an object containing an array of node objects of the requested type
 */
export async function getNodesByType({
  nodeType,
  nodeTypeVersion,
  state,
}: {
  nodeType: string;
  nodeTypeVersion?: string;
  state: State;
}): Promise<PagedResult<NodeSkeleton>> {
  const urlString = util.format(
    queryAllNodesByTypeURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    nodeType,
    getNodeVersionPathSegment({ nodeTypeVersion, state })
  );
  const { data } = await generateAmApi({
    resource: getNodeVersionApiConfig({ state }),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Get node by uuid and type
 * @param {string} nodeId node uuid
 * @param {string} nodeType node type
 * @param {string} nodeTypeVersion node type version as text such as '2.0': required with AM 8.1.0 or later (no default here), ignored below
 * @returns {Promise<NodeSkeleton>} a promise that resolves to a node object
 */
export async function getNode({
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
  const urlString = util.format(
    nodeURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    encodePathName(nodeType),
    getNodeVersionPathSegment({ nodeTypeVersion, state }),
    encodePathName(nodeId)
  );
  const { data } = await generateAmApi({
    resource: getNodeVersionApiConfig({ state }),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Get a node the way {@link getNodes}, the read of all nodes, reads: with its API version and with no node type version
 * in the path, also with AM 8.1.0 or later. {@link getNode} reads one version of the node type and can answer a node
 * differently from the read of all nodes, or a node that the read of all nodes does not list. See also
 * {@link getNodesByTypeUnversioned}.
 * @param {string} nodeId node uuid
 * @param {string} nodeType node type
 * @returns {Promise<NodeSkeleton>} a promise that resolves to a node object
 */
export async function getNodeUnversioned({
  nodeId,
  nodeType,
  state,
}: {
  nodeId: string;
  nodeType: string;
  state: State;
}): Promise<NodeSkeleton> {
  const urlString = util.format(
    nodeURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    encodePathName(nodeType),
    '',
    encodePathName(nodeId)
  );
  const { data } = await generateAmApi({
    resource: getNodeApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Get the nodes of one type the way {@link getNodes}, the read of all nodes, reads: with its API version and with no node
 * type version in the path, also with AM 8.1.0 or later, so that the list holds what the read of all nodes holds of the
 * type.
 * @param {string} nodeType node type
 * @returns {Promise<PagedResult<NodeSkeleton>>} a promise that resolves to an object containing an array of node objects
 */
export async function getNodesByTypeUnversioned({
  nodeType,
  state,
}: {
  nodeType: string;
  state: State;
}): Promise<PagedResult<NodeSkeleton>> {
  const urlString = util.format(
    queryAllNodesByTypeURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    encodePathName(nodeType),
    ''
  );
  const { data } = await generateAmApi({
    resource: getNodeApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Create node by type
 * @param {string} nodeType node type
 * @param {string} nodeTypeVersion node type version as text such as '2.0': required with AM 8.1.0 or later (no default here), ignored below
 * @param {object} nodeData node object
 * @returns {Promise<NodeSkeleton>} a promise that resolves to a node object
 */
export async function createNode({
  nodeType,
  nodeTypeVersion,
  nodeData,
  state,
}: {
  nodeType: string;
  nodeTypeVersion?: string;
  nodeData: NodeSkeleton;
  state: State;
}): Promise<NodeSkeleton> {
  const urlString = util.format(
    createNodeURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    nodeType,
    getNodeVersionPathSegment({ nodeTypeVersion, state })
  );
  const { data } = await generateAmApi({
    resource: getNodeVersionApiConfig({ state }),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).post(urlString, nodeData, {
    withCredentials: true,
    headers: { 'Accept-Encoding': 'gzip, deflate, br' },
  });
  return data;
}

/**
 * Get node schema by type
 * @param {string} nodeType node type
 * @param {string} nodeTypeVersion node type version as text such as '2.0': required with AM 8.1.0 or later (no default here), ignored below
 * @returns {Promise<NodeSkeleton>} a promise that resolves to a node object
 */
export async function getNodeSchema({
  nodeType,
  nodeTypeVersion,
  state,
}: {
  nodeType: string;
  nodeTypeVersion?: string;
  state: State;
}): Promise<NodeSkeleton> {
  const urlString = util.format(
    nodeSchemaURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    nodeType,
    getNodeVersionPathSegment({ nodeTypeVersion, state })
  );
  const { data } = await generateAmApi({
    resource: getNodeVersionApiConfig({ state }),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).post(
    urlString,
    {},
    {
      withCredentials: true,
      // headers: { 'Accept-Encoding': 'gzip, deflate, br' },
    }
  );
  return data;
}

/**
 * Get custom node schema by service name
 * @param {string} serviceName custom node service name (not the '_id' and without the 'designer-' prefix)
 * @returns {Promise<NodeSkeleton>} a promise that resolves to a node object
 */
export async function getCustomNodeSchema({
  serviceName,
  state,
}: {
  serviceName: string;
  state: State;
}): Promise<NodeSkeleton> {
  const nodeType = `designer-${serviceName}`;
  // a custom node (node designer) has one version, '1.0': this layer has no default, so it says so
  return getNodeSchema({ nodeType, nodeTypeVersion: '1.0', state });
}

/**
 * Put node by uuid and type
 * @param {string} nodeId node uuid
 * @param {string} nodeType node type
 * @param {string} nodeTypeVersion node type version as text such as '2.0': required with AM 8.1.0 or later (no default here), ignored below
 * @param {object} nodeData node object
 * @returns {Promise} a promise that resolves to an object containing a node object
 */
export async function putNode({
  nodeId,
  nodeType,
  nodeTypeVersion,
  nodeData,
  state,
}: {
  nodeId: string;
  nodeType: string;
  nodeTypeVersion?: string;
  nodeData: NodeSkeleton | NoIdObjectSkeletonInterface;
  state: State;
}) {
  // until we figure out a way to use transport keys in Frodo,
  // we'll have to drop those encrypted attributes.
  const cleanData = deleteDeepByKey(nodeData, '-encrypted');
  const urlString = util.format(
    nodeURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    nodeType,
    getNodeVersionPathSegment({ nodeTypeVersion, state }),
    nodeId
  );
  const { data } = await generateAmApi({
    resource: getNodeVersionApiConfig({ state }),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).put(urlString, cleanData, {
    withCredentials: true,
  });
  return data;
}

/**
 * Delete node by uuid and type
 * @param {String} nodeId node uuid
 * @param {String} nodeType node type
 * @param {string} nodeTypeVersion node type version as text such as '2.0': required with AM 8.1.0 or later (no default here), ignored below
 * @returns {Promise} a promise that resolves to an object containing a node object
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
}) {
  const urlString = util.format(
    nodeURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    encodeTargetName(nodeType),
    getNodeVersionPathSegment({ nodeTypeVersion, state }),
    encodeTargetName(nodeId)
  );
  const { data } = await generateAmApi({
    resource: getNodeVersionApiConfig({ state }),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).delete(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Create custom node
 * @param {CustomNodeSkeleton} nodeData custom node object
 * @returns {Promise<CustomNodeSkeleton>} a promise that resolves to an object containing a custom node object
 */
export async function createCustomNode({
  nodeData,
  state,
}: {
  nodeData: CustomNodeSkeleton;
  state: State;
}): Promise<CustomNodeSkeleton> {
  const urlString = util.format(customNodeTypeURLTemplate, state.getHost());
  const { data } = await generateAmApi({
    resource: getNodeApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).post(urlString, nodeData, {
    withCredentials: true,
  });
  return data;
}

/**
 * Get all custom nodes
 * @returns {Promise} a promise that resolves to an object containing an array of custom node objects
 */
export async function getCustomNodes({
  state,
}: {
  state: State;
}): Promise<QueryResult<CustomNodeSkeleton>> {
  const urlString = util.format(
    queryAllCustomNodesURLTemplate,
    state.getHost()
  );
  const { data } = await generateAmApi({
    resource: getNodeApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Get custom node by uuid
 * @param {string} nodeId custom node uuid
 * @returns {Promise<CustomNodeSkeleton>} a promise that resolves to a custom node object
 */
export async function getCustomNode({
  nodeId,
  state,
}: {
  nodeId: string;
  state: State;
}): Promise<CustomNodeSkeleton> {
  const urlString = util.format(customNodeURLTemplate, state.getHost(), nodeId);
  const { data } = await generateAmApi({
    resource: getNodeApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Put custom node by uuid.
 * NOTE: due to a bug in the current version of AIC (19646.0), you cannot create a custom node using PUT unless you don't include the if-match header,
 * which header is required to make updates to an existing custom node. Use createCustomNode if you want to create a new custom node.
 * @param {string} nodeId custom node uuid
 * @param {CustomNodeSkeleton} nodeData custom node object
 * @returns {Promise<CustomNodeSkeleton>} a promise that resolves to an object containing a custom node object
 */
export async function putCustomNode({
  nodeId,
  nodeData,
  state,
}: {
  nodeId: string;
  nodeData: CustomNodeSkeleton;
  state: State;
}): Promise<CustomNodeSkeleton> {
  const urlString = util.format(customNodeURLTemplate, state.getHost(), nodeId);
  const { data } = await generateAmApi({
    resource: getNodeApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).put(urlString, nodeData, {
    withCredentials: true,
    headers: {
      'If-Match': '*',
    },
  });
  return data;
}

/**
 * Delete custom node by uuid
 * @param {String} nodeId custom node uuid
 * @returns {Promise<CustomNodeSkeleton>} a promise that resolves to an object containing a custom node object
 */
export async function deleteCustomNode({
  nodeId,
  state,
}: {
  nodeId: string;
  state: State;
}): Promise<CustomNodeSkeleton> {
  const urlString = util.format(customNodeURLTemplate, state.getHost(), nodeId);
  const { data } = await generateAmApi({
    resource: getNodeApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).delete(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Get custom node usage by uuid
 * @param {String} nodeId custom node uuid
 * @returns {Promise<CustomNodeUsage>} a promise that resolves to an object containing a custom node usage object
 */
export async function getCustomNodeUsage({
  nodeId,
  state,
}: {
  nodeId: string;
  state: State;
}): Promise<CustomNodeUsage> {
  const urlString = util.format(
    journeyUsageCustomNodesURLTemplate,
    state.getHost(),
    nodeId
  );
  const { data } = await generateAmApi({
    resource: getNodeApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).post(urlString, undefined, {
    withCredentials: true,
  });
  return data;
}
