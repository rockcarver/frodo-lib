import type { State } from '../../../shared/State';
import type { readAuthenticationSettings } from '../../AuthenticationSettingsOps';
import { readAuthenticationSettings as readSettings } from '../../AuthenticationSettingsOps';
import { FrodoError } from '../../FrodoError';
import { SECURITY_UNREAD } from '../Evaluate';
import { securityReadFailure } from './Cause';
import {
  resolveDefaultJourneys,
  worstDefaultJourneyFinding,
} from './DefaultJourneys';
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

/**
 * Read the realm authentication-settings security source, with the flat
 * `defaultJourney*` members added that `authn.default-journey-unprotected`
 * reads: the resolution of {@link resolveDefaultJourneys} over this same
 * realm's `core.orgConfig`, `core.adminAuthModule` and (read for this) the
 * OAuth2 provider's `advancedOAuth2Config.passwordGrantAuthService`, flattened
 * to scalars and arrays of scalars (never a nested object) because evidence
 * keeps only those ({@link worstDefaultJourneyFinding}).
 * `defaultJourneyUnprotected` is true when any named candidate is unprotected;
 * the other `defaultJourney*` members describe the one candidate
 * {@link worstDefaultJourneyFinding} picks, to show as evidence, never a
 * second, independent claim. When no candidate is unprotected and a setting or
 * the journeys could not be read, the answer says under `SECURITY_UNREAD` that
 * `defaultJourneyUnprotected` was not read, so that the check is unreadable
 * and the other checks of the source are not.
 *
 * This is never the function the writer of this source calls:
 * `Writers/AuthenticationSettings.ts` reads and sends back the plain
 * authentication settings, `readAuthenticationSecuritySource`, so that a
 * computed member added here is never part of what the library sends to a
 * tenant. Only the catalogue's source dispatcher (`Sources/index.ts`, and so
 * a scan, a mitigation plan and `find`) reads through this function.
 *
 * @param options - The state.
 * @returns The authentication settings, with the `defaultJourney*` members added.
 */
export async function readAuthenticationSecuritySourceWithDefaultJourney({
  state,
}: {
  state: State;
}): Promise<unknown> {
  const settings = await readAuthenticationSecuritySource({ state });
  const { findings, notAssessed, unread } = await resolveDefaultJourneys({
    state,
    authnSettings: settings,
  });
  const worst = worstDefaultJourneyFinding(findings);
  const unprotected = findings.some((finding) => finding.unprotected);
  return {
    ...(settings as object),
    defaultJourneyUnprotected: unprotected,
    defaultJourneyDoubt:
      unread !== undefined || findings.some((finding) => finding.doubt),
    defaultJourneySource: worst?.source,
    defaultJourneyId: worst?.journeyId,
    defaultJourneyInnerId: worst?.innerJourneyId,
    defaultJourneyPath: worst?.path ?? [],
    defaultJourneyNotAssessed: notAssessed.map(
      (entry) => `${entry.source}:${entry.journeyId}`
    ),
    ...(unread !== undefined && !unprotected
      ? {
          [SECURITY_UNREAD]: {
            paths: ['defaultJourneyUnprotected'],
            reason: unread,
          },
        }
      : {}),
  };
}
