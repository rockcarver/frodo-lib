import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import type { readOAuth2Clients } from '../../OAuth2ClientOps';
import { readOAuth2Clients as readClients } from '../../OAuth2ClientOps';

/** Read the realm OAuth2-client list security source. */
export async function readClientsSecuritySource(
  { state }: { state: State },
  reader: typeof readOAuth2Clients = readClients
): Promise<unknown> {
  try {
    return await reader({ state });
  } catch (error) {
    throw new FrodoError('Error reading security OAuth2 clients', error);
  }
}
