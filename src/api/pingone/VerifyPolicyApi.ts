/**
 * PingOne Verify's verify policies (`PLAN.md` 3.2): a read-only list call
 * for this spike. Import, export and voice phrases (`VF-01`/`VF-02`/`VF-03`)
 * are out of scope here.
 */
import { buildApiUrl, readAllHalPages } from './PingOneClient';
import type { PingOneCredentials, PingOneVerifyPolicy } from './PingOneTypes';

/**
 * Lists every verify policy of an environment, following HAL paging.
 * @param {object} params params
 * @param {PingOneCredentials} params.credentials the worker and environment to read
 * @returns {Promise<PingOneVerifyPolicy[]>} every verify policy
 */
export async function listVerifyPolicies({
  credentials,
}: {
  credentials: PingOneCredentials;
}): Promise<PingOneVerifyPolicy[]> {
  return readAllHalPages<PingOneVerifyPolicy>({
    credentials,
    startUrl: buildApiUrl(
      credentials,
      `/environments/${credentials.environmentId}/verifyPolicies`
    ),
    embeddedKey: 'verifyPolicies',
  });
}
