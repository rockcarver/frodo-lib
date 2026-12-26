/**
 * What a request takes along when a server redirects it: a credential goes to the server that the request was sent to
 * and to no other.
 *
 * The HTTP client already drops `Authorization`, `Cookie` and `Proxy-Authorization` when a redirect leaves the host, and
 * nothing else: the log API key and secret, the session value in the header that is named after the session cookie, the
 * header overrides and the body would go along. So on a redirect to another server only the headers below are kept, and
 * a request that writes or signs in is not sent there at all.
 */
import type { AxiosRequestConfig } from 'axios';

type BeforeRedirect = NonNullable<AxiosRequestConfig['beforeRedirect']>;

/** The headers that say nothing about who is asking: they may go along to another server. */
const PLAIN_HEADERS: ReadonlySet<string> = new Set([
  'accept',
  'accept-api-version',
  'accept-encoding',
  'accept-language',
  'content-length',
  'content-type',
  'user-agent',
  'x-forgerock-transactionid',
]);

/** The methods of a request that carries nothing in its body. */
const READING_METHODS: ReadonlySet<string> = new Set([
  'GET',
  'HEAD',
  'OPTIONS',
]);

/**
 * Whether a redirect stays with the server that was asked: the same host and port, over the same protocol or, from the
 * default port of `http` to the default port of `https`, over a safer one.
 * @param {URL} from the address that answered with the redirect
 * @param {URL} to the address it redirects to
 * @returns {boolean} true if the server is the same
 */
function isSameServer(from: URL, to: URL): boolean {
  if (from.hostname !== to.hostname) return false;
  if (from.protocol === to.protocol) return from.port === to.port;
  return (
    from.protocol === 'http:' &&
    to.protocol === 'https:' &&
    from.port === '' &&
    to.port === ''
  );
}

/**
 * The redirect hook of every request of the library.
 * @param {BeforeRedirect} then Optional. The hook that the caller of the instance gave, which runs afterwards
 * @returns {BeforeRedirect} the hook
 * @throws {Error} (from the hook) if a request that writes or signs in is redirected to another server
 */
export function redirectGuard(then?: BeforeRedirect): BeforeRedirect {
  return (options, responseDetails, requestDetails) => {
    const to = new URL(options.href);
    if (!isSameServer(new URL(requestDetails.url), to)) {
      const method = String(options.method).toUpperCase();
      if (!READING_METHODS.has(method)) {
        throw new Error(
          `Refused a redirect of a ${method} request to another server, ${to.origin}: a request that writes or signs in is sent to the server it was made for and to no other.`
        );
      }
      for (const name of Object.keys(options.headers)) {
        if (!PLAIN_HEADERS.has(name.toLowerCase())) {
          delete options.headers[name];
        }
      }
    }
    then?.(options, responseDetails, requestDetails);
  };
}
