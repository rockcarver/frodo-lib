import { assertRequestPath } from '../../api/RequestPathRefusal';

/**
 * A function that sends a request that changes something BEFORE the request that carries an id in its path asks the request path
 * guard about that path first, so that an id that the guard refuses changes nothing. It calls the one function that the
 * interceptor of every instance calls (`assertRequestPath`): there is no second set of rules, and a function that can send the
 * request that carries the id first needs nothing, because the guard refuses that request itself. Use it only where a function
 * cannot do that, name the writes that come first in a comment, and build the URL with the function of the api module that
 * builds it for the request, so that the two cannot drift apart.
 * @param {string} url the URL of the request that carries the id, as the api module builds it
 * @throws {RequestPathRefusedError} if the path of the URL leaves its route; nothing has been sent
 */
export function assertPathBeforeWrites(url: string): void {
  assertRequestPath(url);
}
