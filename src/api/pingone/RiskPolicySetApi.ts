/**
 * PingOne Protect's risk policy sets (`PLAN.md` 3.1): a read-only list call
 * for this spike. Import and export (`PR-04`) are out of scope here.
 */
import { buildApiUrl, readAllHalPages } from './PingOneClient';
import type { PingOneCredentials, PingOneRiskPolicySet } from './PingOneTypes';

/**
 * Lists every risk policy set of an environment, following HAL paging.
 * @param {object} params params
 * @param {PingOneCredentials} params.credentials the worker and environment to read
 * @returns {Promise<PingOneRiskPolicySet[]>} every risk policy set
 */
export async function listRiskPolicySets({
  credentials,
}: {
  credentials: PingOneCredentials;
}): Promise<PingOneRiskPolicySet[]> {
  return readAllHalPages<PingOneRiskPolicySet>({
    credentials,
    startUrl: buildApiUrl(
      credentials,
      `/environments/${credentials.environmentId}/riskPolicySets`
    ),
    embeddedKey: 'riskPolicySets',
  });
}
