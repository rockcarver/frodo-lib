import type { State } from '../../../shared/State';
import {
  getCurrentRealmName,
  getRealmName,
} from '../../../utils/ForgeRockUtils';
import { FrodoError } from '../../FrodoError';
import type { readConfigEntity } from '../../IdmConfigOps';
import { readConfigEntity as readEntity } from '../../IdmConfigOps';
import { securityReadFailure } from './Cause';
import { securityNotApplicable } from './NotApplicable';

/**
 * Read the realm IDM field-policy password security source. An answer that is
 * not a password policy (an empty body, a login page, a list, a text, an empty
 * object) is an unreadable source, never a policy without validators. A
 * refusal (HTTP 403 or OPERATION_NOT_AVAILABLE) in the root realm of a Cloud
 * deployment makes the source not applicable there, and the scan lists it as
 * such instead of as unreadable.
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
      securityReadFailure(
        `Error reading security password policy ${entityId}`,
        error
      )
    );
  }
}
