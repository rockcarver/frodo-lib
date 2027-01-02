/**
 * The role assignments of a PingOne application: read back here for the
 * worker application itself, to learn the minimum roles it needs for read
 * access (`PLAN.md` P1-02, "find the minimum roles for read").
 *
 * @remarks
 * **Path plausible, not yet confirmed with a 200.** `PLAN.md` says
 * `GET /environments/{id}/applications/{clientId}/roleAssignments` "or
 * whatever the real path turns out to be" `[A]`. Tried live against one
 * real environment: PingOne answered with `403 ACCESS_FAILED` ("The actor
 * attempting to perform the request is not authorized"), not a `404` — it
 * evaluated authorization for a real resource rather than saying the route
 * does not exist, which is evidence the path is right, but the worker's
 * assigned role ("Identity Data Read Only", the environment's own
 * `p1-spike.env.template` suggestion) does not carry the right to read an
 * application's role assignments, its own included. A credential with a
 * broader role (candidates from the organization's role catalog:
 * "Environment Admin", "Configuration Read Only") would be needed to get a
 * real `200` and confirm the exact response shape; that was not tried here
 * (out of scope for a read-only spike that must not change what this
 * worker can do). See `PingOneLiveSpike.test.ts`'s test 5 for the recorded
 * proof of the 403.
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
