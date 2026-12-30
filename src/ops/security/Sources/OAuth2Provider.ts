import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import type { readOAuth2Provider } from '../../OAuth2ProviderOps';
import { readOAuth2Provider as readProvider } from '../../OAuth2ProviderOps';
import { securityOwnMember } from '../Safety';
import { securityReadFailure } from './Cause';
import { securityNotApplicable } from './NotApplicable';
import { readOAuth2ClientPages } from './OAuth2Clients';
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

const isOn = (value: unknown): boolean => value === true || value === 'true';

/** Whether a client overrides the provider and asks for client-side tokens that are signed, not encrypted. */
const asksForSignedClientSideTokens = (client: unknown): boolean => {
  const overrides = securityOwnMember(client, 'overrideOAuth2ClientConfig');
  return (
    isOn(securityOwnMember(overrides, 'providerOverridesEnabled')) &&
    isOn(securityOwnMember(overrides, 'statelessTokensEnabled')) &&
    !isOn(securityOwnMember(overrides, 'tokenEncryptionEnabled'))
  );
};

/**
 * Whether some client of the realm gets signed client-side tokens by its own
 * override, which the provider alone does not tell. The clients are read only
 * when the provider says that it does not issue client-side tokens. It does not
 * depend on the signing algorithm, so that a read before and after a write of
 * the algorithm answers the same. A client read that fails, fails the source:
 * an answer that is not known is not a "no".
 */
async function hasClientSideTokenOverride(
  provider: unknown,
  state: State
): Promise<boolean> {
  const core = securityOwnMember(provider, 'coreOAuth2Config');
  const stateless = securityOwnMember(core, 'statelessTokensEnabled');
  if (stateless !== false && stateless !== 'false') return false;
  for await (const page of readOAuth2ClientPages({ state }))
    if (page.some(asksForSignedClientSideTokens)) return true;
  return false;
}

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
 *
 * A provider that does not issue client-side tokens is given the member
 * {@link SECURITY_PROVIDER_CLIENT_OVERRIDES} when a client of the realm does so
 * by its own override.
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
    if (!(await hasClientSideTokenOverride(answer, state))) return answer;
    return {
      ...(answer as object),
      [SECURITY_PROVIDER_CLIENT_OVERRIDES]: { statelessTokensEnabled: true },
    };
  } catch (error) {
    throw (
      securityNotApplicable(error, state) ??
      securityReadFailure('Error reading security OAuth2 provider', error)
    );
  }
}
