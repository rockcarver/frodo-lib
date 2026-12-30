import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import type { readOAuth2Provider } from '../../OAuth2ProviderOps';
import { readOAuth2Provider as readProvider } from '../../OAuth2ProviderOps';
import { securityOwnMember } from '../Safety';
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
 * The member that the source adds to a provider whose clients can get
 * client-side tokens although the provider does not issue them. It is derived
 * from the clients and is no part of the stored object, so a writer leaves it
 * out of what it sends.
 */
export const SECURITY_PROVIDER_CLIENT_OVERRIDES = 'clientOverrides';

/** The error of an OAuth2 provider source that could not be read. */
export const providerReadFailure = (error: unknown, state: State): Error =>
  securityNotApplicable(error, state) ??
  securityReadFailure('Error reading security OAuth2 provider', error);

/**
 * Read the stored OAuth2 provider of the realm, and nothing of another object:
 * what a writer of the provider reads before and after its request. A realm that
 * has no OAuth2 provider (the deployment answers 404) answers null and the
 * checks that read the provider count as run on an empty configuration; every
 * other failure, including an answer that the provider is not offered and an
 * answer that is not a provider (an empty body, a login page, a list, an empty
 * object, an object without any of its sections, an object that already has the
 * member that the source adds), is an unreadable source. The one exception is a
 * refusal (HTTP 403 or OPERATION_NOT_AVAILABLE) in the root realm of a Cloud
 * deployment, which does not offer the provider there: the source is not
 * applicable, and the scan lists it as such.
 */
export async function readStoredProviderSecuritySource(
  { state }: { state: State },
  reader: typeof readOAuth2Provider = readProvider
): Promise<unknown> {
  try {
    const answer = (await reader({ state })) as unknown;
    if (answer === null) return answer;
    if (
      !hasSecuritySection(answer, PROVIDER_SECTIONS) ||
      securityOwnMember(answer, SECURITY_PROVIDER_CLIENT_OVERRIDES) !==
        undefined
    )
      throw new FrodoError(
        'The answer is not an OAuth2 provider: it has none of its sections'
      );
    return answer;
  } catch (error) {
    throw providerReadFailure(error, state);
  }
}
