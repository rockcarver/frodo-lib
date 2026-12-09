import type { PagedResult } from '../../../api/ApiTypes';
import {
  getOAuth2Clients,
  type OAuth2ClientSkeleton,
} from '../../../api/OAuth2ClientApi';
import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import type { readOAuth2Clients } from '../../OAuth2ClientOps';

const DEFAULT_SECURITY_PAGE_SIZE = 100;

/**
 * A failed page read with the opaque cookie returned by the last successful
 * page. Pass it as `pageCookie` to {@link readOAuth2ClientPages} to resume
 * after that page. The cookie is data, never part of the error message.
 */
export class SecurityClientPaginationError extends FrodoError {
  lastGoodCookie?: string;

  constructor(error: unknown, lastGoodCookie?: string) {
    super('Error reading security OAuth2 client pages', error as Error);
    this.lastGoodCookie = lastGoodCookie;
  }
}

/** Read bounded OAuth2-client pages without collecting the whole collection. */
export async function* readOAuth2ClientPages({
  pageSize = DEFAULT_SECURITY_PAGE_SIZE,
  pageCookie,
  state,
}: {
  pageSize?: number;
  pageCookie?: string;
  state: State;
}): AsyncGenerator<OAuth2ClientSkeleton[], void, void> {
  let sent = pageCookie;
  let lastGoodCookie = pageCookie;
  const seen = new Set<string>();
  if (pageCookie) seen.add(pageCookie);
  try {
    do {
      const page = (await getOAuth2Clients({
        pageSize,
        pageCookie: sent,
        state,
      })) as PagedResult<OAuth2ClientSkeleton>;
      if (!page || typeof page !== 'object' || !Array.isArray(page.result))
        throw new FrodoError('The answer is not a page of OAuth2 clients');
      const received = page.pagedResultsCookie;
      if (received != null && typeof received !== 'string')
        throw new FrodoError(
          'The OAuth2 client page has an invalid paged results cookie'
        );
      if (received) {
        if (seen.has(received))
          throw new FrodoError(
            'The OAuth2 client pages repeat a paged results cookie, so the next page cannot be read'
          );
        seen.add(received);
      }
      yield page.result;
      lastGoodCookie = received || undefined;
      sent = received || undefined;
    } while (sent);
  } catch (error) {
    throw new SecurityClientPaginationError(error, lastGoodCookie);
  }
}

/** Read the realm OAuth2-client security source by page by default. */
export async function readClientsSecuritySource(
  {
    pageSize = DEFAULT_SECURITY_PAGE_SIZE,
    pageCookie,
    state,
  }: { pageSize?: number; pageCookie?: string; state: State },
  reader?: typeof readOAuth2Clients
): Promise<unknown> {
  if (reader) {
    try {
      return await reader({ state });
    } catch (error) {
      throw new FrodoError('Error reading security OAuth2 clients', error);
    }
  }
  return readOAuth2ClientPages({ pageSize, pageCookie, state });
}
