import type { State } from '../../../shared/State';
import type { readAuthenticationSettings } from '../../AuthenticationSettingsOps';
import { readAuthenticationSettings as readSettings } from '../../AuthenticationSettingsOps';
import { FrodoError } from '../../FrodoError';
import { securityReadFailure } from './Cause';
import { securityNotApplicable } from './NotApplicable';
import { hasSecuritySection } from './Shape';

/** The sections of the realm authentication configuration; a real answer has several. */
const AUTHENTICATION_SECTIONS = [
  'accountlockout',
  'core',
  'general',
  'postauthprocess',
  'security',
  'trees',
  'userprofile',
];

/**
 * Read the realm authentication-settings security source. The root realm of a
 * Cloud deployment does not offer authentication settings; when it refuses the
 * read (HTTP 403 or OPERATION_NOT_AVAILABLE) the source is not applicable
 * there, and the scan lists it as such instead of as unreadable. An answer
 * that is not the authentication configuration (an empty body, a login page, a
 * list, an empty object, an object without any of its sections) is an
 * unreadable source, never a configuration without findings.
 */
export async function readAuthenticationSecuritySource(
  { state }: { state: State },
  reader: typeof readAuthenticationSettings = readSettings
): Promise<unknown> {
  try {
    const answer = (await reader({ state, globalConfig: false })) as unknown;
    if (!hasSecuritySection(answer, AUTHENTICATION_SECTIONS))
      throw new FrodoError(
        'The answer is not the authentication settings: it has none of their sections'
      );
    return answer;
  } catch (error) {
    throw (
      securityNotApplicable(error, state) ??
      securityReadFailure(
        'Error reading security authentication settings',
        error
      )
    );
  }
}
