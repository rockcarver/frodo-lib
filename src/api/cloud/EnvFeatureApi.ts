import util from 'util';
import { IdObjectSkeletonInterface } from '../../api/ApiTypes';
import Constants from '../../shared/Constants';
import { State } from '../../shared/State';
import { getHostOnlyUrl } from '../../utils/ForgeRockUtils';
import { generateEnvApi } from '../BaseApi';
import { ANY_ANSWER } from '../WriteAnswerGuard';

const envFeaturesURLTemplate = '%s/environment/feature';
const envFeatureActionURLTemplate = '%s/environment/feature/%s?_action=%s';

const apiVersion = 'protocol=1.0,resource=1.0';
const getApiConfig = () => ({
  apiVersion,
});

/**
 * A feature of the environment (the platform side of an Advanced Identity Cloud tenant, for example `remote-mcp`),
 * as `GET /environment/feature` lists it. This is a different resource from the IDM tenant-configuration features
 * (`IdmFeatureInterface`): the two lists have no id in common and the IDM list has no status.
 */
export interface EnvFeatureInterface extends IdObjectSkeletonInterface {
  /** The versions that can be installed. */
  availableVersions: string[];
  /**
   * The status as the platform words it. Observed: `installed` and `uninstalled`; the platform may use other words
   * while an install or an uninstall runs, so a caller compares with the words it knows and treats the rest as
   * unknown.
   */
  status?: string;
  /** The installed version. Absent while the feature is not installed. */
  installedVersion?: string;
}

/**
 * The body of the answer to `POST /environment/feature/{id}?_action=install` or `?_action=uninstall` as the platform
 * documents it.
 */
export interface EnvFeatureActionResponse {
  /** For example `feature installed`. */
  message?: string;
  /** The `status` field of the body (200 in every documented answer). */
  status?: number;
  /** True when the action was carried out. */
  success?: boolean;
}

/**
 * Get all features of the environment and their status.
 * @param {string} [accessToken] a token to send instead of the one of the session; the pre-flight scope check of the session is then not made
 * @returns {Promise<{ result: EnvFeatureInterface[] }>} a promise that resolves to an object containing an array of feature objects
 */
export async function getEnvFeatures({
  accessToken,
  state,
}: {
  accessToken?: string;
  state: State;
}): Promise<{
  result: EnvFeatureInterface[];
}> {
  const urlString = util.format(
    envFeaturesURLTemplate,
    getHostOnlyUrl(state.getHost())
  );
  const { data } = await generateEnvApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.FeatureReadScope],
    requestOverride: accessToken
      ? { headers: { Authorization: `Bearer ${accessToken}` } }
      : {},
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Install a feature of the environment. The platform answers 409 when an install or an uninstall of the feature is
 * running and when the feature is installed already: the request layer throws that answer as an error, the ops layer
 * turns it into a result.
 * @param {string} featureId feature id, one name, for example `remote-mcp`. The id is put into the path as it is: the ops layer refuses an id that is not one name
 * @returns {Promise<EnvFeatureActionResponse>} a promise that resolves to the answer of the platform
 */
export async function installEnvFeature({
  featureId,
  state,
}: {
  featureId: string;
  state: State;
}): Promise<EnvFeatureActionResponse> {
  const urlString = util.format(
    envFeatureActionURLTemplate,
    getHostOnlyUrl(state.getHost()),
    featureId,
    'install'
  );
  const { data } = await generateEnvApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.FeatureFullScope],
    state,
  }).post(
    urlString,
    {},
    {
      withCredentials: true,
      // any 2xx answer is taken: only the status of the feature proves it
      ...ANY_ANSWER,
    }
  );
  return data;
}

/**
 * Uninstall a feature of the environment. The platform answers 409 when an install or an uninstall of the feature is
 * running and when the feature is not installed: the request layer throws that answer as an error, the ops layer
 * turns it into a result.
 * @param {string} featureId feature id, one name, for example `remote-mcp`. The id is put into the path as it is: the ops layer refuses an id that is not one name
 * @returns {Promise<EnvFeatureActionResponse>} a promise that resolves to the answer of the platform
 */
export async function uninstallEnvFeature({
  featureId,
  state,
}: {
  featureId: string;
  state: State;
}): Promise<EnvFeatureActionResponse> {
  const urlString = util.format(
    envFeatureActionURLTemplate,
    getHostOnlyUrl(state.getHost()),
    featureId,
    'uninstall'
  );
  const { data } = await generateEnvApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.FeatureFullScope],
    state,
  }).post(
    urlString,
    {},
    {
      withCredentials: true,
      // any 2xx answer is taken: only the status of the feature proves it
      ...ANY_ANSWER,
    }
  );
  return data;
}
