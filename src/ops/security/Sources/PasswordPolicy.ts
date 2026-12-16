import type { State } from '../../../shared/State';
import {
  getCurrentRealmName,
  getRealmName,
} from '../../../utils/ForgeRockUtils';
import { FrodoError } from '../../FrodoError';
import type { readConfigEntity } from '../../IdmConfigOps';
import { readConfigEntity as readEntity } from '../../IdmConfigOps';
import { SecuritySourceNotApplicableError } from '../Evaluate';
import { securityIsNotFound, securityReadFailure } from './Cause';
import { isSecurityCloudRoot, securityNotApplicable } from './NotApplicable';

/**
 * The reason that the scan lists when the root realm of a Cloud deployment has no password policy. The library says so
 * itself (the password policy of a realm is the config entity `fieldPolicy/<realm>_user`, and the root realm of a Cloud
 * deployment has none, see `IdmConfigOps`). This rests on that comment: no tenant has confirmed it yet.
 */
const NO_ROOT_POLICY =
  'Not offered in the root realm of a Cloud deployment: the root realm has no password policy';

/**
 * Read the realm IDM field-policy password security source. An answer that is
 * not a password policy (an empty body, a login page, a list, a text, an empty
 * object) is an unreadable source, never a policy without validators. A
 * refusal (HTTP 403 or OPERATION_NOT_AVAILABLE) in the root realm of a Cloud
 * deployment makes the source not applicable there, and the scan lists it as
 * such instead of as unreadable. So does an answer of HTTP 404 for the entity
 * of the root realm of a Cloud deployment, which has no password policy; a 404
 * of any other realm or deployment is an unreadable source.
 */
export async function readPasswordSecuritySource(
  { realm, state }: { realm: string; state: State },
  reader: typeof readConfigEntity = readEntity
): Promise<unknown> {
  const currentRealm = realm || getCurrentRealmName(state);
  const entityId =
    currentRealm === '/'
      ? 'fieldPolicy/user'
      : `fieldPolicy/${getRealmName(currentRealm)}_user`;
  try {
    const answer = (await reader({ entityId, state })) as unknown as Record<
      string,
      unknown
    > | null;
    if (!answer || typeof answer !== 'object' || Array.isArray(answer))
      throw new FrodoError('The answer is not a password policy');
    // members that the answer has itself: one that a prototype holds is no validator list
    if (
      !Object.hasOwn(answer, '_id') &&
      !Object.hasOwn(answer, 'type') &&
      !Object.hasOwn(answer, 'validator')
    )
      throw new FrodoError(
        'The answer is not a password policy: it names no validator list'
      );
    return answer;
  } catch (error) {
    throw (
      securityNotApplicable(error, state) ??
      noRootPolicy(error, entityId, state) ??
      securityReadFailure(
        `Error reading security password policy ${entityId}`,
        error
      )
    );
  }
}

/**
 * The root realm of a Cloud deployment has no password policy, so its read answers 404: the source is not applicable
 * there. It takes the entity that was read (the one of the root realm), the deployment (Cloud) and the answer (a 404
 * and nothing else) together; any other failure, realm or deployment is an unreadable source.
 */
function noRootPolicy(
  error: unknown,
  entityId: string,
  state: State
): SecuritySourceNotApplicableError | null {
  return entityId === 'fieldPolicy/user' &&
    isSecurityCloudRoot(state) &&
    securityIsNotFound(error)
    ? new SecuritySourceNotApplicableError(NO_ROOT_POLICY)
    : null;
}
