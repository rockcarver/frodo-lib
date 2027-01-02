/**
 * The Bill of Materials of a PingOne environment: which services it has
 * provisioned (Protect, Verify, Authorize, DaVinci, Credentials, MFA, ...).
 * Read this first: a later call to a service this environment does not
 * have answers with a capability error, not useful data.
 *
 * @remarks
 * `PLAN.md` marks this path `[A]` (assumed, not verified): this spike reads
 * it live to settle that. See the spike's report for what this one
 * environment's answer actually contained.
 */
import { pingOneGet } from './PingOneClient';
import type {
  PingOneBillOfMaterials,
  PingOneCredentials,
} from './PingOneTypes';

/**
 * Reads the Bill of Materials of an environment.
 * @param {object} params params
 * @param {PingOneCredentials} params.credentials the worker and environment to read
 * @returns {Promise<PingOneBillOfMaterials>} the Bill of Materials
 */
export async function readBillOfMaterials({
  credentials,
}: {
  credentials: PingOneCredentials;
}): Promise<PingOneBillOfMaterials> {
  return pingOneGet<PingOneBillOfMaterials>({
    credentials,
    path: `/environments/${credentials.environmentId}/billOfMaterials`,
  });
}
