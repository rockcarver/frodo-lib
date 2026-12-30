import type { State } from '../../../shared/State';
import type { readOAuth2Provider } from '../../OAuth2ProviderOps';
import { securityOwnMember } from '../Safety';
import {
  providerReadFailure,
  readStoredProviderSecuritySource,
  SECURITY_PROVIDER_CLIENT_OVERRIDES,
} from './OAuth2ProviderStored';

export { SECURITY_PROVIDER_CLIENT_OVERRIDES };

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
  // loaded when it is needed: the writers, which the catalogue loads, import this file
  const { readOAuth2ClientPages } = await import('./OAuth2Clients');
  for await (const page of readOAuth2ClientPages({ state }))
    if (page.some(asksForSignedClientSideTokens)) return true;
  return false;
}

/**
 * Read the realm OAuth2 provider security source: the stored provider (see
 * {@link readStoredProviderSecuritySource}), which is given the member
 * {@link SECURITY_PROVIDER_CLIENT_OVERRIDES} when the provider does not issue
 * client-side tokens and a client of the realm does so by its own override.
 */
export async function readProviderSecuritySource(
  { state }: { state: State },
  reader?: typeof readOAuth2Provider
): Promise<unknown> {
  const answer = await readStoredProviderSecuritySource({ state }, reader);
  if (answer === null) return answer;
  try {
    if (!(await hasClientSideTokenOverride(answer, state))) return answer;
  } catch (error) {
    throw providerReadFailure(error, state);
  }
  return {
    ...(answer as object),
    [SECURITY_PROVIDER_CLIENT_OVERRIDES]: { statelessTokensEnabled: true },
  };
}
