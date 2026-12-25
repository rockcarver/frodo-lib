import util from 'util';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { getCurrentRealmPath } from '../utils/ForgeRockUtils';
import { encodePathName, encodeTargetName } from '../utils/RequestPathUtils';
import type { IdObjectSkeletonInterface } from './ApiTypes';
import { generateAmApi } from './BaseApi';
import { type NodeRefSkeletonInterface } from './NodeApi';

const treeByIdURLTemplate =
  '%s/json%s/realm-config/authentication/authenticationtrees/trees/%s';
const queryAllTreesURLTemplate =
  '%s/json%s/realm-config/authentication/authenticationtrees/trees?_queryFilter=true';
const countTreesURLTemplate =
  '%s/json%s/realm-config/authentication/authenticationtrees/trees?_queryFilter=true&_pageSize=0&_totalPagedResultsPolicy=EXACT';

const apiVersion = 'protocol=2.1,resource=1.0';
const getTreeApiConfig = () => {
  return {
    apiVersion,
  };
};

export interface UiConfigInterface {
  categories: string;
}

export type TreeSkeleton = IdObjectSkeletonInterface & {
  entryNodeId: string;
  nodes: Record<string, NodeRefSkeletonInterface>;
  identityResource?: string;
  uiConfig?: UiConfigInterface;
  enabled?: boolean;
  innerTreeOnly?: boolean;
  mustRun?: boolean;
  noSession?: boolean;
  transactionalOnly?: boolean;
};

/**
 * Get all trees
 * @returns {Promise<unknown[]>} a promise that resolves to an array of tree objects
 */
export async function getTrees({ state }: { state: State }) {
  const urlString = util.format(
    queryAllTreesURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state)
  );
  const { data } = await generateAmApi({
    resource: getTreeApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Get total number of trees/journeys in the current realm.
 *
 * @returns {Promise<number>} Exact total when available.
 */
export async function getTreesCount({
  state,
}: {
  state: State;
}): Promise<number> {
  const urlString = util.format(
    countTreesURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state)
  );
  const { data } = await generateAmApi({
    resource: getTreeApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });

  if (
    typeof data?.totalPagedResults === 'number' &&
    data.totalPagedResults >= 0
  ) {
    return data.totalPagedResults;
  }
  if (typeof data?.resultCount === 'number' && data.resultCount >= 0) {
    return data.resultCount;
  }
  return Array.isArray(data?.result) ? data.result.length : 0;
}

/**
 * Get tree by id/name
 * @param {String} id tree id/name
 * @returns {Promise} a promise that resolves to a tree object
 */
export async function getTree({ id, state }: { id: string; state: State }) {
  const urlString = util.format(
    treeByIdURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    encodePathName(id)
  );
  const { data } = await generateAmApi({
    resource: getTreeApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Put tree by id/name
 * @param {String} treeId tree id/name
 * @param {Object} treeData tree object
 * @returns {Promise} a promise that resolves to a tree object
 */
export async function putTree({
  treeId,
  treeData,
  state,
}: {
  treeId: string;
  treeData: TreeSkeleton | string;
  state: State;
}): Promise<TreeSkeleton> {
  const urlString = util.format(
    treeByIdURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    treeId
  );
  const { data } = await generateAmApi({
    resource: getTreeApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).put(urlString, treeData, {
    withCredentials: true,
  });
  return data;
}

/**
 * Delete tree by id/name
 * @param {String} treeId tree id/name
 * @returns {Promise} a promise that resolves to a tree object
 */
export async function deleteTree({
  treeId,
  state,
}: {
  treeId: string;
  state: State;
}) {
  const urlString = util.format(
    treeByIdURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    encodeTargetName(treeId)
  );
  const { data } = await generateAmApi({
    resource: getTreeApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).delete(urlString, {
    withCredentials: true,
  });
  return data;
}
