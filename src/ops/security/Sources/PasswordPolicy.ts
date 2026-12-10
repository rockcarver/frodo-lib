import type { State } from '../../../shared/State';
import {
  getCurrentRealmName,
  getRealmName,
} from '../../../utils/ForgeRockUtils';
import { FrodoError } from '../../FrodoError';
import type { readConfigEntity } from '../../IdmConfigOps';
import { readConfigEntity as readEntity } from '../../IdmConfigOps';

/**
 * Read the realm IDM field-policy password security source. An answer that is
 * not a password policy (an empty body, a login page, a list, a text, an empty
 * object) is an unreadable source, never a policy without validators.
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
    if (!('_id' in answer) && !('type' in answer) && !('validator' in answer))
      throw new FrodoError(
        'The answer is not a password policy: it names no validator list'
      );
    return answer;
  } catch (error) {
    throw new FrodoError(
      `Error reading security password policy ${entityId}`,
      error
    );
  }
}
