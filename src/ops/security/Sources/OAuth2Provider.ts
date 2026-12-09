import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import type { readOAuth2Provider } from '../../OAuth2ProviderOps';
import { readOAuth2Provider as readProvider } from '../../OAuth2ProviderOps';

/**
 * Read the realm OAuth2 provider security source. A realm that has no OAuth2
 * provider (the deployment answers 404) answers null and the checks that read
 * the provider count as run on an empty configuration; every other failure,
 * including an answer that the provider is not offered, is an unreadable
 * source.
 */
export async function readProviderSecuritySource(
  { state }: { state: State },
  reader: typeof readOAuth2Provider = readProvider
): Promise<unknown> {
  try {
    return await reader({ state });
  } catch (error) {
    throw new FrodoError('Error reading security OAuth2 provider', error);
  }
}
