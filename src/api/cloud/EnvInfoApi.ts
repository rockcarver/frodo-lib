import util from 'util';
import Constants from '../../shared/Constants';
import { State } from '../../shared/State';
import { getHostOnlyUrl } from '../../utils/ForgeRockUtils';
import { generateAmApi } from '../BaseApi';

const envInfoURLTemplate = '%s/environment/info';

const apiVersion = 'protocol=1.0,resource=1.0';
const getApiConfig = () => ({
  path: `/environment/info`,
  apiVersion,
});

export interface EnvInfoInterface {
  immutable: boolean;
  locked: boolean;
  region: string;
  tier: string;
  // the name of the environment: a UAT reports the tier `staging`, its display name says `uat`, `uat2` and so on
  promotionTierInfo?: {
    tierDisplayName?: string;
    tiers?: string[];
    upperTierDisplayName?: string | null;
    lowerTierDisplayName?: string | null;
  };
  warning_message_html: string;
  message_box_title: string;
  message_box_html: string;
  message_variant: string;
  config_promotion_done: boolean;
  placeholder_management: 'CUSTOMER' | 'SRE';
  placeholder_management_migration_date: string;
}

/**
 * Get info about the environment
 * @returns {Promise<EnvInfoInterface>} a promise that resolves to an environment info object
 */
export async function getEnvInfo({
  state,
}: {
  state: State;
}): Promise<EnvInfoInterface> {
  const urlString = util.format(
    envInfoURLTemplate,
    getHostOnlyUrl(state.getHost())
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(),
    requestOverride: {},
    // TODO: verify against a live tenant whether this specific endpoint
    // actually requires fr:am:* or is unauthenticated/lower-privilege —
    // defaulted conservatively to this file's own domain.
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data as EnvInfoInterface;
}
