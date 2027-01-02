/**
 * The role assignments of a PingOne application: read back here for the
 * worker application itself, to learn the minimum roles it needs for read
 * access (`PLAN.md` P1-02, "find the minimum roles for read").
 *
 * @remarks
 * **Path unconfirmed.** `PLAN.md` says `GET /environments/{id}/applications/{clientId}/roleAssignments`
 * "or whatever the real path turns out to be" `[A]`. This spike's worker
 * application was disabled in the PingOne admin console when this was
 * written (`invalid_client: Client is disabled`, a live 400 from the token
 * endpoint, not a code or sandbox problem), so no call in this file was
 * exercised against a real environment. Enable the application, then run
 * this spike's recording pass to confirm or correct the path before anyone
 * builds on it.
 */
import { buildApiUrl, readAllHalPages } from './PingOneClient';
import type { PingOneCredentials, PingOneRoleAssignment } from './PingOneTypes';

/**
 * Reads the role assignments of the worker application named by
 * `credentials.clientId`, following HAL paging.
 * @param {object} params params
 * @param {PingOneCredentials} params.credentials the worker and environment to read; `clientId` is also the application id read back
 * @returns {Promise<PingOneRoleAssignment[]>} every role assignment of the worker application
 */
export async function readWorkerRoleAssignments({
  credentials,
}: {
  credentials: PingOneCredentials;
}): Promise<PingOneRoleAssignment[]> {
  return readAllHalPages<PingOneRoleAssignment>({
    credentials,
    startUrl: buildApiUrl(
      credentials,
      `/environments/${credentials.environmentId}/applications/${credentials.clientId}/roleAssignments`
    ),
    embeddedKey: 'roleAssignments',
  });
}
