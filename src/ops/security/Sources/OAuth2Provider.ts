import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import type { readOAuth2Provider } from '../../OAuth2ProviderOps';
import { readOAuth2Provider as readProvider } from '../../OAuth2ProviderOps';
import { securityReadFailure } from './Cause';
import { securityNotApplicable } from './NotApplicable';
import { hasSecuritySection } from './Shape';

/** The sections of an OAuth2 provider; a real answer has all of them. */
const PROVIDER_SECTIONS = [
  'advancedOAuth2Config',
  'advancedOIDCConfig',
  'cibaConfig',
  'clientDynamicRegistrationConfig',
  'consent',
  'coreOAuth2Config',
  'coreOIDCConfig',
  'deviceCodeConfig',
  'pluginsConfig',
];

/**
 * Read the realm OAuth2 provider security source. A realm that has no OAuth2
 * provider (the deployment answers 404) answers null and the checks that read
 * the provider count as run on an empty configuration; every other failure,
 * including an answer that the provider is not offered and an answer that is
 * not a provider (an empty body, a login page, a list, an empty object, an
 * object without any of its sections), is an unreadable source. The one
 * exception is a refusal (HTTP 403 or OPERATION_NOT_AVAILABLE) in the root realm
 * of a Cloud deployment, which does not offer the provider there: the source is
 * not applicable, and the scan lists it as such.
 */
export async function readProviderSecuritySource(
  { state }: { state: State },
  reader: typeof readOAuth2Provider = readProvider
): Promise<unknown> {
  try {
    const answer = (await reader({ state })) as unknown;
    if (answer === null) return answer;
    if (!hasSecuritySection(answer, PROVIDER_SECTIONS))
      throw new FrodoError(
        'The answer is not an OAuth2 provider: it has none of its sections'
      );
    return answer;
  } catch (error) {
    throw (
      securityNotApplicable(error, state) ??
      securityReadFailure('Error reading security OAuth2 provider', error)
    );
  }
}
