import type { State } from '../../../shared/State';
import {
  getCurrentRealmName,
  getRealmName,
} from '../../../utils/ForgeRockUtils';
import { FrodoError } from '../../FrodoError';
import type { readConfigEntity } from '../../IdmConfigOps';
import { readConfigEntity as readEntity } from '../../IdmConfigOps';

/** Read the realm IDM field-policy password security source. */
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
    return await reader({ entityId, state });
  } catch (error) {
    throw new FrodoError(
      `Error reading security password policy ${entityId}`,
      error
    );
  }
}
