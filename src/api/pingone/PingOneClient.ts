/**
 * A minimal, experimental HTTP client for PingOne (P1-02 spike).
 *
 * @remarks
 * This does **not** reuse `api/BaseApi.ts`'s `generate*Api` helpers: those are
 * built around AM/IDM headers, OAuth2 scope checks and AM's own credential
 * resolution, none of which apply to a PingOne worker application's
 * `client_credentials` grant. Reusing them would either pull AM-specific
 * code into this module (breaking the seam rule, `DECISIONS.md` #1) or force
 * unrelated changes into the heavily-tested `BaseApi.ts`, for a throwaway
 * spike. What is reused is the *pattern*: a small, typed axios call, a fixed
 * timeout, a `User-Agent`, and every failure wrapped in a `FrodoError`.
 *
 * Record/replay reuses this codebase's actual mechanism, Polly.js (not
 * nock): see `PingOneAutoSetupPolly.ts` for why that file exists instead of
 * the library's own `utils/AutoSetupPolly.ts`. Polly's Node HTTP adapter
 * intercepts Node's `http`/`https` modules directly, so a plain `axios.get`/
 * `axios.post` (as used here, not an instance from `BaseApi.ts`) is recorded
 * and replayed the same way.
 *
 * Token caching here is a process-lifetime `Map`, not `State` and not the
 * on-disk token cache AM logins use: this spike takes credentials as a
 * plain parameter object, not through `State` (PingOne has no field there
 * yet — that is `P1-04`, explicitly out of scope for this spike).
 */
import axios from 'axios';
import { FrodoError } from '../../ops/FrodoError';
import { getUserAgent } from '../../shared/Version';
import type {
  PingOneCredentials,
  PingOneHalPage,
  PingOneRegion,
} from './PingOneTypes';

const TIMEOUT_MS = 30000;

/** How long before a cached token's real expiry it is treated as stale, so a request never races a just-about-to-expire token. */
const TOKEN_FRESHNESS_BUFFER_MS = 30000;

/**
 * The regional hosts this client resolves. Only `US` was exercised against a
 * live environment in this spike (`PLAN.md`, tag `[V]`); the others are
 * taken from Ping's public documentation and are unverified here (`[A]`).
 */
const REGION_HOSTS: Readonly<
  Record<PingOneRegion, { authHost: string; apiHost: string }>
> = {
  US: { authHost: 'auth.pingone.com', apiHost: 'api.pingone.com' },
  EU: { authHost: 'auth.pingone.eu', apiHost: 'api.pingone.eu' },
  CA: { authHost: 'auth.pingone.ca', apiHost: 'api.pingone.ca' },
  AP: { authHost: 'auth.pingone.asia', apiHost: 'api.pingone.asia' },
  AU: { authHost: 'auth.pingone.com.au', apiHost: 'api.pingone.com.au' },
};

/**
 * The host names for a region's token and API endpoints.
 * @param {PingOneRegion} region the region
 * @returns {{ authHost: string; apiHost: string }} the two host names
 */
export function resolveHost(region: PingOneRegion): {
  authHost: string;
  apiHost: string;
} {
  const hosts = REGION_HOSTS[region];
  if (!hosts) {
    throw new FrodoError(`Unknown PingOne region '${region}'`);
  }
  return hosts;
}

/**
 * The absolute URL of a path on the API host of a region (`/v1` is this
 * client's only API version; every call in this spike uses it).
 * @param {PingOneCredentials} credentials the target environment
 * @param {string} path the path, starting with `/`
 * @returns {string} the absolute URL
 */
export function buildApiUrl(
  credentials: PingOneCredentials,
  path: string
): string {
  return `https://${resolveHost(credentials.region).apiHost}/v1${path}`;
}

type CachedToken = { accessToken: string; expiresAt: number };

/** One cached token per environment/worker, for the life of the process. */
const tokenCache = new Map<string, CachedToken>();

function cacheKey(credentials: PingOneCredentials): string {
  return `${credentials.region}:${credentials.environmentId}:${credentials.clientId}`;
}

/** Clears every cached token. For tests only: production code never needs to call this. */
export function clearPingOneTokenCache(): void {
  tokenCache.clear();
}

/**
 * A valid access token for `credentials`, from the in-memory cache if one is
 * fresh enough, otherwise a new `client_credentials` grant against the
 * environment's token endpoint
 * (`https://auth.pingone.<tld>/{environmentId}/as/token`). The worker's id
 * and secret go in an HTTP `Basic` `Authorization` header (`client_secret_basic`,
 * the PingOne default for a worker application), never in the body: the
 * existing recording scrubber already redacts every `Authorization` header
 * value, whatever scheme it carries, so no new secret-masking rule is
 * needed for this spike's recordings.
 * @param {PingOneCredentials} credentials the worker and environment to authenticate as
 * @returns {Promise<string>} the access token
 */
export async function getPingOneAccessToken(
  credentials: PingOneCredentials
): Promise<string> {
  const key = cacheKey(credentials);
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt - Date.now() > TOKEN_FRESHNESS_BUFFER_MS) {
    return cached.accessToken;
  }
  const { authHost } = resolveHost(credentials.region);
  const url = `https://${authHost}/${credentials.environmentId}/as/token`;
  let data: { access_token?: string; expires_in?: number };
  try {
    const response = await axios.post(
      url,
      new URLSearchParams({ grant_type: 'client_credentials' }).toString(),
      {
        auth: {
          username: credentials.clientId,
          password: credentials.clientSecret,
        },
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': getUserAgent(),
        },
        timeout: TIMEOUT_MS,
      }
    );
    data = response.data;
  } catch (error) {
    throw new FrodoError(
      `Error obtaining a PingOne access token for environment ${credentials.environmentId}`,
      error as Error
    );
  }
  if (!data?.access_token) {
    throw new FrodoError(
      `PingOne token response for environment ${credentials.environmentId} carried no access_token`
    );
  }
  tokenCache.set(key, {
    accessToken: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 0) * 1000,
  });
  return data.access_token;
}

/**
 * A single authenticated `GET` against the PingOne API, either a relative
 * `path` (resolved against `credentials`' region) or an `absoluteUrl` (for
 * following a HAL `next` link, which is already absolute). Every failure is
 * wrapped in a `FrodoError`, consistent with how the rest of frodo-lib's API
 * layer reports a failed request — normally the ops layer does this
 * wrapping, not the api layer, but this spike has no ops layer yet (out of
 * scope: `PR-01`), so it happens here instead.
 * @param {object} params params
 * @param {PingOneCredentials} params.credentials the worker and environment to call
 * @param {string} [params.path] a path starting with `/`, relative to the region's API host
 * @param {string} [params.absoluteUrl] an absolute URL (a HAL `next` link); takes precedence over `path`
 * @returns {Promise<T>} the parsed JSON answer
 */
export async function pingOneGet<T = unknown>({
  credentials,
  path,
  absoluteUrl,
}: {
  credentials: PingOneCredentials;
  path?: string;
  absoluteUrl?: string;
}): Promise<T> {
  const url = absoluteUrl ?? buildApiUrl(credentials, path ?? '');
  const accessToken = await getPingOneAccessToken(credentials);
  try {
    const response = await axios.get<T>(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'User-Agent': getUserAgent(),
      },
      timeout: TIMEOUT_MS,
    });
    return response.data;
  } catch (error) {
    throw new FrodoError(`Error reading ${url}`, error as Error);
  }
}

/**
 * Every item of every page of a HAL-style list answer, following
 * `_links.next.href` until an answer carries none. A single test
 * environment is unlikely to hold enough objects to page (`PLAN.md` P1-02),
 * so this is exercised live with one page only in this spike; its own unit
 * test (`PingOneClient.halPaging.unit.test.ts`) proves the multi-page path
 * with injected fakes, no live environment needed.
 * @param {object} params params
 * @param {PingOneCredentials} params.credentials the worker and environment to call
 * @param {string} params.startUrl the absolute URL of the first page
 * @param {string} params.embeddedKey the member of `_embedded` that holds the items
 * @param {(url: string) => Promise<PingOneHalPage<T>>} [params.fetchPage] how to fetch one page; defaults to {@link pingOneGet}. A test overrides this to avoid any HTTP call.
 * @returns {Promise<T[]>} every item, in page order
 */
export async function readAllHalPages<T>({
  credentials,
  startUrl,
  embeddedKey,
  fetchPage = (url: string) =>
    pingOneGet<PingOneHalPage<T>>({ credentials, absoluteUrl: url }),
}: {
  credentials: PingOneCredentials;
  startUrl: string;
  embeddedKey: string;
  fetchPage?: (url: string) => Promise<PingOneHalPage<T>>;
}): Promise<T[]> {
  const items: T[] = [];
  let url: string | undefined = startUrl;
  // a defensive cap: a server that always answers its own `next` link (a bug, not a real list) must not loop forever
  const MAX_PAGES = 1000;
  for (let page = 0; url; page++) {
    if (page >= MAX_PAGES) {
      throw new FrodoError(
        `PingOne HAL paging did not stop after ${MAX_PAGES} pages at ${url}; refusing to continue`
      );
    }
    // pages must be requested in order: the next link is only known after the previous page
    const answer = await fetchPage(url);
    items.push(...(answer._embedded?.[embeddedKey] ?? []));
    url = answer._links?.next?.href;
  }
  return items;
}
