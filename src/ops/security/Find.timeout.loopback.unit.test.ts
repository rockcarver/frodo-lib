/**
 * Run tests
 *
 *        npm run test:only Find.timeout.loopback
 *
 * A search for a client id that was given a time limit gives up on the list of the clients when the time is over. The
 * read of the pages goes on in the background unless it is ended: this test counts what a tenant on 127.0.0.1 still
 * receives after `find` has returned. The tenant pages the clients with a delay for each page, and the library reads it
 * with its own client reader, as it does for a tenant. Unit test support only: no recording, no real tenant.
 */
import http from 'http';
import { AddressInfo } from 'net';
import FrodoLib, { type Frodo } from '../../lib/FrodoLib';

const PAGE_SIZE = 100;
const PAGE_DELAY_MS = 40;

type ClientTenant = {
  /** the page requests that the tenant received */
  pages: () => number;
  /** the other requests that the tenant received, except for the information about the environment */
  others: () => number;
  frodo: () => Frodo;
  close: () => Promise<void>;
};

/** A loopback tenant with `clients` OAuth 2.0 clients of the realm alpha, paged, with a delay for each page. */
async function startClientTenant(clients: number): Promise<ClientTenant> {
  let pages = 0;
  let others = 0;
  const timers = new Set<NodeJS.Timeout>();
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://x');
    const send = (status: number, body: unknown): void => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (url.pathname.endsWith('/environment/info'))
      return send(200, { immutable: false, locked: false });
    if (url.pathname.endsWith('/realm-config/agents/OAuth2Client')) {
      pages++;
      const size = Number(url.searchParams.get('_pageSize') ?? PAGE_SIZE);
      const from = Number(url.searchParams.get('_pagedResultsCookie') ?? 0);
      const result: unknown[] = [];
      for (let at = from; at < Math.min(clients, from + size); at++)
        result.push({
          _id: `app-${at}`,
          advancedOAuth2ClientConfig: { grantTypes: ['implicit'] },
        });
      const timer = setTimeout(() => {
        timers.delete(timer);
        send(200, {
          result,
          resultCount: result.length,
          pagedResultsCookie:
            from + size < clients ? String(from + size) : null,
          totalPagedResultsPolicy: 'NONE',
          totalPagedResults: -1,
          remainingPagedResults: -1,
        });
      }, PAGE_DELAY_MS);
      timers.add(timer);
      return;
    }
    others++;
    send(404, { code: 404, message: 'Not found' });
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const host = `http://127.0.0.1:${(server.address() as AddressInfo).port}/am`;
  return {
    pages: () => pages,
    others: () => others,
    frodo: () => {
      const instance = FrodoLib({
        host,
        deploymentType: 'cloud',
        realm: 'alpha',
      });
      instance.state.setUseTokenCache(false);
      instance.state.setUseBearerTokenForAmApis(true);
      instance.state.setServiceAccountId('service-account-1');
      instance.state.setBearerTokenMeta({
        access_token: 'MARKER-A-0001',
        token_type: 'Bearer',
        scope: 'fr:am:* fr:idm:*',
        expires_in: 3600,
        expires: Date.now() + 3600 * 1000,
      } as never);
      (
        instance.login as unknown as { getTokens: () => Promise<void> }
      ).getTokens = async () => undefined;
      return instance;
    },
    close: async () => {
      for (const timer of timers) clearTimeout(timer);
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('a search for a client id with a time limit, against a tenant that pages the clients slowly', () => {
  it('stops asking the tenant for pages when the time is over: no more than the page in flight, and the answer is the fixed sentence', async () => {
    // 100 pages, 4 seconds in all: the time limit of a quarter of a second is over long before the list is
    const tenant = await startClientTenant(10_000);
    try {
      const started = Date.now();
      const result = await tenant.frodo().security.find('SEC-OA2-DEADBEEF', {
        realm: 'alpha',
        timeoutMs: 250,
      });
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(result.status).toBe('not-found');
      expect(result.coverage.complete).toBe(false);
      const read = result.located.read.find(
        (one) => one.source === 'oauth2-clients'
      );
      expect(read).toMatchObject({
        status: 'failed',
        error: 'The read did not answer in the time that the search was given',
      });
      const atReturn = tenant.pages();
      // not asked to be above 0: on a starved machine the first request may not have arrived yet; the two bounds that follow carry the proof
      expect(atReturn).toBeGreaterThanOrEqual(0);
      expect(atReturn).toBeLessThan(40);
      // a page of a read that goes on takes 40 ms: 1.5 seconds would be more than 30 more pages
      await sleep(1_500);
      expect(tenant.pages() - atReturn).toBeLessThanOrEqual(1);
      expect(tenant.others()).toBe(0);
    } finally {
      await tenant.close();
    }
  });

  it('reads the whole list when the time is enough, and when there is none', async () => {
    const tenant = await startClientTenant(300);
    try {
      for (const timeoutMs of [60_000, undefined]) {
        const before = tenant.pages();
        const result = await tenant.frodo().security.find('SEC-OA2-DEADBEEF', {
          realm: 'alpha',
          ...(timeoutMs === undefined ? {} : { timeoutMs }),
        });
        expect(result.status).toBe('not-found');
        expect(result.coverage.complete).toBe(true);
        expect(tenant.pages() - before).toBe(3);
      }
    } finally {
      await tenant.close();
    }
  });
});
