import { getService } from '../../../api/ServiceApi';
import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import { securityReadFailure } from './Cause';
import { securityNotApplicable } from './NotApplicable';

/**
 * Read the realm session-service dynamic security source. The check reads the
 * session service of the realm itself (the realm-level maximum idle and
 * session times). A value that a user, a node or a tree overrides at a lower
 * level, or that the realm inherits from the global service, is not read. A
 * realm that has not added the session service answers 404, which is reported
 * as an unreadable source; an answer that is not the session configuration (an
 * empty body, a login page, a list, a text) is refused the same way. The root
 * realm of a Cloud deployment does not offer the session service: when it
 * refuses the read (HTTP 403 or OPERATION_NOT_AVAILABLE) the source is not
 * applicable there, and the scan lists it as such instead of as unreadable.
 */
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
    const answer = service as unknown as Record<string, unknown> | null;
    if (!answer || typeof answer !== 'object' || Array.isArray(answer))
      throw new FrodoError('The answer is not the session service');
    const dynamic = answer.dynamic;
    if (dynamic !== undefined && dynamic !== null) {
      if (typeof dynamic !== 'object' || Array.isArray(dynamic))
        throw new FrodoError('The session service has no dynamic section');
      return dynamic;
    }
    if (!('maxIdleTime' in answer) && !('maxSessionTime' in answer))
      throw new FrodoError(
        'The answer is not the session service: it has no session times'
      );
    return answer;
  } catch (error) {
    throw (
      securityNotApplicable(error, state) ??
      securityReadFailure('Error reading security session service', error)
    );
  }
}
