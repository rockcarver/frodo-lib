import type { PagedResult } from '../../../api/ApiTypes';
import {
  getOAuth2Clients,
  type OAuth2ClientSkeleton,
} from '../../../api/OAuth2ClientApi';
import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import type { readOAuth2Clients } from '../../OAuth2ClientOps';
import { SECURITY_UNREAD, securityGet, type SecurityUnread } from '../Evaluate';
import { securityReadFailure } from './Cause';
import { resolveDefaultJourneys } from './DefaultJourneys';
import { securityNotApplicable } from './NotApplicable';

const DEFAULT_SECURITY_PAGE_SIZE = 100;
/** The most pages one scan follows; a server that keeps answering a new cookie fails the read visibly. */
export const MAX_SECURITY_CLIENT_PAGES = 1000;

/**
 * A failed page read with the opaque cookie returned by the last successful
 * page. Pass it as `pageCookie` to {@link readOAuth2ClientPages} to resume
 * after that page. The cookie is data, never part of the error message. The
 * message ends with the answer that the failure carries, as the message of
 * every other unreadable source does (`Error reading security OAuth2 client
 * pages (HTTP 500)`): a status or a known code, never a body, an address, a
 * host name, a token or the cookie.
 */
export class SecurityClientPaginationError extends FrodoError {
  lastGoodCookie?: string;

  constructor(error: unknown, lastGoodCookie?: string) {
    // the text and the cause are the ones of every unreadable source: a cause that the error cannot take is left out
    const read = securityReadFailure(
      'Error reading security OAuth2 client pages',
      error
    );
    super(
      read.message,
      read.originalErrors.length ? read.originalErrors : undefined
    );
    this.lastGoodCookie = lastGoodCookie;
  }
}

/**
 * Read bounded OAuth2-client pages without collecting the whole collection. At
 * most `maxPages` pages are followed; a longer list fails the read with the
 * cookie to resume from. The root realm of a Cloud deployment does not offer
 * OAuth2 clients: when it refuses the first page the source is not applicable
 * there, which is not a failed read.
 */
export async function* readOAuth2ClientPages({
  pageSize = DEFAULT_SECURITY_PAGE_SIZE,
  pageCookie,
  maxPages = MAX_SECURITY_CLIENT_PAGES,
  state,
}: {
  pageSize?: number;
  pageCookie?: string;
  maxPages?: number;
  state: State;
}): AsyncGenerator<OAuth2ClientSkeleton[], void, void> {
  let sent = pageCookie;
  let lastGoodCookie = pageCookie;
  let pages = 0;
  const seen = new Set<string>();
  if (pageCookie) seen.add(pageCookie);
  try {
    do {
      if (pages >= maxPages)
        throw new FrodoError(
          `The OAuth2 client list has more than ${maxPages} pages, so the read stopped`
        );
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
      pages++;
      yield page.result;
      lastGoodCookie = received || undefined;
      sent = received || undefined;
    } while (sent);
  } catch (error) {
    if (pages === 0) {
      const notApplicable = securityNotApplicable(error, state);
      if (notApplicable) throw notApplicable;
    }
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
      throw (
        securityNotApplicable(error, state) ??
        securityReadFailure('Error reading security OAuth2 clients', error)
      );
    }
  }
  return readOAuth2ClientPages({ pageSize, pageCookie, state });
}

/**
 * What {@link withPasswordGrantJourney} adds to every client that has the
 * password grant, flattened to scalars and arrays of scalars (never a nested
 * object) because evidence keeps only those
 * ({@link safeSecurityEvidenceValue} in `../Safety`).
 * `passwordGrantJourneyNamed` is false when the realm has no OAuth2 provider,
 * or when which journey the grant takes cannot be told;
 * `passwordGrantJourneyNotAssessed` is true when it names one the journeys
 * source cannot read as a journey (a classic auth chain, or a name the realm
 * does not list). `SECURITY_UNREAD` says that
 * `passwordGrantJourneyUnprotected` was not read.
 */
interface PasswordGrantJourneyFields {
  passwordGrantJourneyNamed: boolean;
  passwordGrantJourneySource?: 'passwordGrantAuthService' | 'orgConfig';
  passwordGrantJourneyId?: string;
  passwordGrantJourneyNotAssessed: boolean;
  passwordGrantJourneyUnprotected: boolean;
  passwordGrantJourneyDoubt: boolean;
  passwordGrantJourneyInnerId?: string;
  passwordGrantJourneyPath: string[];
  [SECURITY_UNREAD]?: SecurityUnread;
}

/**
 * The one set of `passwordGrantJourney*` fields that every client of the
 * realm with the password grant shares: what {@link resolveDefaultJourneys}
 * finds of the journey of the password grant.
 */
async function passwordGrantJourneyFields(
  state: State
): Promise<PasswordGrantJourneyFields> {
  const { passwordGrant, findings, notAssessed, unread } =
    await resolveDefaultJourneys({ state, passwordGrantOnly: true });
  const finding = findings[0];
  const unprotected = finding?.unprotected === true;
  return {
    passwordGrantJourneyNamed: passwordGrant !== undefined,
    passwordGrantJourneySource: passwordGrant?.source,
    passwordGrantJourneyId: passwordGrant?.journeyId,
    passwordGrantJourneyNotAssessed: notAssessed.length > 0,
    passwordGrantJourneyUnprotected: unprotected,
    passwordGrantJourneyDoubt: unread !== undefined || finding?.doubt === true,
    passwordGrantJourneyInnerId: finding?.innerJourneyId,
    passwordGrantJourneyPath: finding?.path ?? [],
    ...(unread !== undefined && !unprotected
      ? {
          [SECURITY_UNREAD]: {
            paths: ['passwordGrantJourneyUnprotected'],
            reason: unread,
          },
        }
      : {}),
  };
}

const hasPasswordGrant = (client: unknown): boolean => {
  const grants = securityGet(client, 'advancedOAuth2ClientConfig.grantTypes');
  return Array.isArray(grants) && grants.includes('password');
};

/**
 * Add the `passwordGrantJourney*` fields to every client that has the password
 * grant, of a list or of pages of clients (see
 * {@link PasswordGrantJourneyFields}). The journey is resolved once, and only
 * when such a client turns up; other clients are left as they are.
 *
 * @param clients - The clients, or their pages.
 * @param state - The state view of the realm.
 * @returns The same shape, with the fields added.
 */
export function withPasswordGrantJourney(
  clients: unknown,
  state: State
): Promise<unknown[]> | AsyncGenerator<unknown[], void, void> {
  let fields: Promise<PasswordGrantJourneyFields> | undefined;
  const addTo = (page: unknown[]): Promise<unknown[]> =>
    Promise.all(
      page.map(async (client) =>
        hasPasswordGrant(client)
          ? {
              ...(client as object),
              ...(await (fields ??= passwordGrantJourneyFields(state))),
            }
          : client
      )
    );
  if (Array.isArray(clients)) return addTo(clients);
  return (async function* () {
    for await (const page of clients as AsyncIterable<unknown[]>)
      yield await addTo(page);
  })();
}

/**
 * Read the realm OAuth2-client security source (see
 * {@link readClientsSecuritySource}), with the `passwordGrantJourney*` fields
 * that `oauth2.password-grant-door` reads added to every client with the
 * password grant (see {@link withPasswordGrantJourney}).
 *
 * Only the catalogue's source dispatcher (`Sources/index.ts`, and so a scan,
 * a mitigation plan and `find`) reads through this function. There is no
 * writer of `oauth2-clients` (`Writers/index.ts` has none), so there is no
 * write-back path to protect here, unlike the authn-settings source.
 *
 * @param options - The page size, the resuming cookie, and the state.
 * @param reader - The existing reader, for tests and for a baseline; left out for a scan.
 * @returns The clients, with the fields added.
 */
export async function readClientsSecuritySourceWithDefaultJourney(
  options: { pageSize?: number; pageCookie?: string; state: State },
  reader?: typeof readOAuth2Clients
): Promise<unknown> {
  return withPasswordGrantJourney(
    await readClientsSecuritySource(options, reader),
    options.state
  );
}
