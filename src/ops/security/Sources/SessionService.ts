import { getService } from '../../../api/ServiceApi';
import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import { securityIsNotFound, securityReadFailure } from './Cause';
import { securityNotApplicable } from './NotApplicable';

/**
 * The name of the note that a source adds to the session times of a realm that has no session service of its own: the
 * times are those of the global service. The checks do not list it as evidence yet, so a finding does not show it; it is
 * there for a later change that lists it.
 */
const INHERITED_NOTE = 'inheritedFrom';

/**
 * True when the realm answered "not found": an HTTP 404 and nothing else (a failure that wraps a 404 and another failure is
 * not one, so that the other failure is not hidden by a read of the global service), never another failure, and never a
 * failure that cannot be read.
 */
function isMissing(error: unknown): boolean {
  return securityIsNotFound(error);
}

/**
 * The session times of an answer: its dynamic section, or the answer itself when it carries the times at the top. Only
 * the members that the answer has itself are read. An answer that is not the session configuration (an empty body, a login
 * page, a list, a text) is refused.
 */
function sessionTimes(service: unknown): Record<string, unknown> {
  const answer = service as Record<string, unknown> | null;
  if (!answer || typeof answer !== 'object' || Array.isArray(answer))
    throw new FrodoError('The answer is not the session service');
  const dynamic = Object.hasOwn(answer, 'dynamic') ? answer.dynamic : undefined;
  if (dynamic !== undefined && dynamic !== null) {
    if (typeof dynamic !== 'object' || Array.isArray(dynamic))
      throw new FrodoError('The session service has no dynamic section');
    return dynamic as Record<string, unknown>;
  }
  if (
    !Object.hasOwn(answer, 'maxIdleTime') &&
    !Object.hasOwn(answer, 'maxSessionTime')
  )
    throw new FrodoError(
      'The answer is not the session service: it has no session times'
    );
  return answer;
}

/**
 * A copy of the session times of the global service, with the note that they are inherited. Only the members that the
 * answer has itself are copied, each as a plain data member (a key named `__proto__` stays a key), and the note is set
 * last, so that the answer cannot name it. The answer of the platform is not changed.
 */
function inheritedTimes(
  times: Record<string, unknown>
): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  const set = (key: string, value: unknown): void => {
    Object.defineProperty(copy, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  };
  for (const key of Object.keys(times)) set(key, times[key]);
  set(INHERITED_NOTE, 'global');
  return copy;
}

/**
 * Read the realm session-service dynamic security source. The check reads the
 * session service of the realm itself (the realm-level maximum idle and
 * session times). A value that a user, a node or a tree overrides at a lower
 * level is not read. A realm that has not added the session service answers
 * 404 and inherits the global service: the source then reads the global
 * service, and its times carry the note `inheritedFrom` with the value
 * `global`. The checks do not show the note in a finding yet. A realm that has
 * its own service never reads the global one. If the global service cannot be
 * read either, the source is unreadable, and its text names the global service
 * (`Error reading security global session service (HTTP 500)`), so that it
 * differs from a failed read of the realm. A failure other than a 404 of the
 * realm (a failure that wraps a 404 and another failure is one) is an
 * unreadable source, and an answer that is not the session configuration (an
 * empty body, a login page, a list, a text) is refused the same way. The
 * root realm of a Cloud deployment does not offer the session service: when it
 * refuses the read (HTTP 403 or OPERATION_NOT_AVAILABLE) the source is not
 * applicable there, and the scan lists it as such instead of as unreadable.
 */
export async function readSessionSecuritySource(
  { state }: { state: State },
  reader: typeof getService = getService
): Promise<unknown> {
  let inherited = false;
  try {
    let service: unknown;
    try {
      service = await reader({
        serviceId: 'session',
        globalConfig: false,
        state,
      });
    } catch (error) {
      if (!isMissing(error)) throw error;
      // set before the read, so that a failure of the global service is never taken for a refusal of the realm
      inherited = true;
      service = await reader({
        serviceId: 'session',
        globalConfig: true,
        state,
      });
    }
    const times = sessionTimes(service);
    return inherited ? inheritedTimes(times) : times;
  } catch (error) {
    throw (
      (inherited ? null : securityNotApplicable(error, state)) ??
      securityReadFailure(
        inherited
          ? 'Error reading security global session service'
          : 'Error reading security session service',
        error
      )
    );
  }
}
