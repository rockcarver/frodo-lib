import { getService } from '../../../api/ServiceApi';
import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';

/** Read the realm session-service dynamic security source. */
export async function readSessionSecuritySource(
  { state }: { state: State },
  reader: typeof getService = getService
): Promise<unknown> {
  try {
    const service = await reader({
      serviceId: 'session',
      globalConfig: false,
      state,
    });
    return service.dynamic ?? service;
  } catch (error) {
    throw new FrodoError('Error reading security session service', error);
  }
}
