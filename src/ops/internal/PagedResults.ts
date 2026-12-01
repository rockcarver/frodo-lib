import { FrodoError } from '../FrodoError';

/**
 * A read that follows the paged results cookie ends with an error when the answer carries the cookie that its
 * request carried: the server does not move on, and the next request would be the same one, without end.
 * The message says what happened and never holds the cookie.
 */
export function assertCookieMovedOn({
  sent,
  received,
}: {
  sent?: string;
  received?: string;
}) {
  if (sent && received === sent) {
    throw new FrodoError(
      'The answer carries the same paged results cookie as the request, so the next page cannot be read'
    );
  }
}
