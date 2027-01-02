/**
 * PingOne Protect's risk predictors (`PLAN.md` 3.1): a read-only list call
 * for this spike. Import and export (`PR-03`) are out of scope here.
 */
import { buildApiUrl, readAllHalPages } from './PingOneClient';
import type { PingOneCredentials, PingOneRiskPredictor } from './PingOneTypes';

/**
 * Lists every risk predictor of an environment, following HAL paging.
 * @param {object} params params
 * @param {PingOneCredentials} params.credentials the worker and environment to read
 * @returns {Promise<PingOneRiskPredictor[]>} every risk predictor
 */
export async function listRiskPredictors({
  credentials,
}: {
  credentials: PingOneCredentials;
}): Promise<PingOneRiskPredictor[]> {
  return readAllHalPages<PingOneRiskPredictor>({
    credentials,
    startUrl: buildApiUrl(
      credentials,
      `/environments/${credentials.environmentId}/riskPredictors`
    ),
    embeddedKey: 'riskPredictors',
  });
}
