import type { State } from '../../../shared/State';
import type { readAuthenticationSettings } from '../../AuthenticationSettingsOps';
import { readAuthenticationSettings as readSettings } from '../../AuthenticationSettingsOps';
import { FrodoError } from '../../FrodoError';

/** Read the realm authentication-settings security source. */
export async function readAuthenticationSecuritySource(
  { state }: { state: State },
  reader: typeof readAuthenticationSettings = readSettings
): Promise<unknown> {
  try {
    return await reader({ state, globalConfig: false });
  } catch (error) {
    throw new FrodoError(
      'Error reading security authentication settings',
      error
    );
  }
}
