import type { PagedResult } from '../../../api/ApiTypes';
import {
  getOAuth2Clients,
  type OAuth2ClientSkeleton,
} from '../../../api/OAuth2ClientApi';
import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import type { readOAuth2Clients } from '../../OAuth2ClientOps';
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
 * What {@link readClientsSecuritySourceWithDefaultJourney} adds to every
 * client, flattened to scalars and arrays of scalars (never a nested object)
 * because evidence keeps only those ({@link safeSecurityEvidenceValue} in
 * `../Safety`). `passwordGrantJourneyNamed` is false when the realm's OAuth2
 * provider names no password-grant journey at all (nothing to assess);
 * `passwordGrantJourneyNotAssessed` is true when it names one the journeys
 * source cannot read as a journey (a classic auth chain, or a name the realm
 * does not list).
 */
interface PasswordGrantJourneyFields {
  passwordGrantJourneyNamed: boolean;
  passwordGrantJourneyId?: string;
  passwordGrantJourneyNotAssessed: boolean;
  passwordGrantJourneyUnprotected: boolean;
  passwordGrantJourneyDoubt: boolean;
  passwordGrantJourneyDiluted: boolean;
  passwordGrantJourneyDilutedRetryLimit?: number;
  passwordGrantJourneyPath: string[];
}

const NOT_NAMED: PasswordGrantJourneyFields = {
  passwordGrantJourneyNamed: false,
  passwordGrantJourneyNotAssessed: false,
  passwordGrantJourneyUnprotected: false,
  passwordGrantJourneyDoubt: false,
  passwordGrantJourneyDiluted: false,
  passwordGrantJourneyPath: [],
};

/**
 * The one set of `passwordGrantJourney*` fields that every client of the
 * realm shares: the `passwordGrantAuthService` candidate of
 * {@link resolveDefaultJourneys}, computed once per read, never per client
 * (resolving it is realm-wide, not per-client). A failure of that resolution
 * never fails this read: it answers {@link NOT_NAMED}, same as a realm that
 * names no password-grant journey at all.
 */
async function passwordGrantJourneyFields(
  state: State
): Promise<PasswordGrantJourneyFields> {
  try {
    const resolution = await resolveDefaultJourneys({ state });
    const finding = resolution.findings.find(
      (entry) => entry.source === 'passwordGrantAuthService'
    );
    if (finding)
      return {
        passwordGrantJourneyNamed: true,
        passwordGrantJourneyId: finding.journeyId,
        passwordGrantJourneyNotAssessed: false,
        passwordGrantJourneyUnprotected: finding.unprotected,
        passwordGrantJourneyDoubt: finding.doubt,
        passwordGrantJourneyDiluted: finding.diluted,
        passwordGrantJourneyDilutedRetryLimit: finding.dilutedRetryLimit,
        passwordGrantJourneyPath: finding.path,
      };
    const notAssessed = resolution.notAssessed.find(
      (entry) => entry.source === 'passwordGrantAuthService'
    );
    if (notAssessed)
      return {
        ...NOT_NAMED,
        passwordGrantJourneyNamed: true,
        passwordGrantJourneyId: notAssessed.journeyId,
        passwordGrantJourneyNotAssessed: true,
      };
    return NOT_NAMED;
  } catch {
    return NOT_NAMED;
  }
}

/** One client, with the `passwordGrantJourney*` fields added. */
function withPasswordGrantJourneyOne<T extends object>(
  client: T,
  fields: PasswordGrantJourneyFields
): T & PasswordGrantJourneyFields {
  return { ...client, ...fields };
}

/** A generator of pages of clients, with the `passwordGrantJourney*` fields added to every client of every page. */
async function* withPasswordGrantJourneyPages<T extends object>(
  pages: AsyncGenerator<T[], void, void>,
  fields: PasswordGrantJourneyFields
): AsyncGenerator<(T & PasswordGrantJourneyFields)[], void, void> {
  for await (const page of pages)
    yield page.map((client) => withPasswordGrantJourneyOne(client, fields));
}

/**
 * Read the realm OAuth2-client security source (see
 * {@link readClientsSecuritySource}), with the `passwordGrantJourney*` fields
 * added to every client: see {@link PasswordGrantJourneyFields}. Used by
 * `oauth2.password-grant-door`, on top of the existing
 * `advancedOAuth2ClientConfig.grantTypes` that `oauth2.client.password-grant`
 * alone already reads.
 *
 * Only the catalogue's source dispatcher (`Sources/index.ts`, and so a scan,
 * a mitigation plan and `find`) reads through this function. There is no
 * writer of `oauth2-clients` (`Writers/index.ts` has none), so there is no
 * write-back path to protect here, unlike the authn-settings source.
 *
 * @param options - The page size, the resuming cookie, and the state.
 * @param reader - The existing reader, for tests and for a baseline; left out for a scan.
 * @returns The clients, with the `passwordGrantJourney*` fields added to each.
 */
export async function readClientsSecuritySourceWithDefaultJourney(
  options: { pageSize?: number; pageCookie?: string; state: State },
  reader?: typeof readOAuth2Clients
): Promise<unknown> {
  const fields = await passwordGrantJourneyFields(options.state);
  const clients = await readClientsSecuritySource(options, reader);
  if (Array.isArray(clients))
    return clients.map((client) =>
      withPasswordGrantJourneyOne(client as object, fields)
    );
  return withPasswordGrantJourneyPages(
    clients as AsyncGenerator<object[], void, void>,
    fields
  );
}
