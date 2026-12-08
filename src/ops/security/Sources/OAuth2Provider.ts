import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import type { readOAuth2Provider } from '../../OAuth2ProviderOps';
import { readOAuth2Provider as readProvider } from '../../OAuth2ProviderOps';

/** Read the realm OAuth2 provider security source. */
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
