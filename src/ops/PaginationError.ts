import { FrodoError } from './FrodoError';

/**
 * A page of a paged read that could not be read, or the list that says which reads to make (of the realms): the error of
 * `readOAuth2ClientPages` and `pullOAuth2ClientsConfig`, and of the paged reads to come. The cookie is data and is not in the
 * message: give `lastGoodCookie` as the page cookie of the read, with the realm, to resume after the last page that was read.
 */
export class PaginationError extends FrodoError {
  /** The cookie of the last page that was read; none when no page was read. */
  lastGoodCookie?: string;
  /** The realm whose list was being read; none when the list of realms could not be read. */
  realm?: string;

  constructor(
    message: string,
    error: Error,
    lastGoodCookie?: string,
    realm?: string
  ) {
    super(message, error);
    this.lastGoodCookie = lastGoodCookie;
    this.realm = realm;
  }
}
