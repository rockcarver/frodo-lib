import type { State } from '../../../shared/State';
import type { readAuthenticationSettings } from '../../AuthenticationSettingsOps';
import { readAuthenticationSettings as readSettings } from '../../AuthenticationSettingsOps';
import { FrodoError } from '../../FrodoError';
import { securityNotApplicable } from './NotApplicable';

/**
 * Read the realm authentication-settings security source. The root realm of a
 * Cloud deployment does not offer authentication settings; when it refuses the
 * read (HTTP 403 or OPERATION_NOT_AVAILABLE) the source is not applicable
 * there, and the scan lists it as such instead of as unreadable.
 */
export async function readAuthenticationSecuritySource(
  { state }: { state: State },
  reader: typeof readAuthenticationSettings = readSettings
): Promise<unknown> {
  try {
    return await reader({ state, globalConfig: false });
  } catch (error) {
    throw (
      securityNotApplicable(error, state) ??
      new FrodoError('Error reading security authentication settings', error)
    );
  }
}
