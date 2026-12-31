/**
 * More requests at once than the agent has sockets (frodo-lib#1320): every one
 * of them has to be answered. Local servers on the loopback address only.
 *
 * Run with:
 *
 *        npm run test:only -- src/utils/ProxyAgentUtils.pool.unit.test.ts
 */
import { createServer, get, Agent as HttpAgent, request, Server } from 'http';
import type { AddressInfo } from 'net';
import { ProxyAgent, ProxyAgentOptions } from './ProxyAgentUtils';

const MAX_SOCKETS = 4;
const REQUESTS = 30;

/** A server on a free port of the loopback address. */
async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Send `REQUESTS` requests at once; how many were answered within two seconds. */
async function answered(url: string, agent: ProxyAgent): Promise<number> {
  let count = 0;
  const all = Array.from(
    { length: REQUESTS },
    () =>
      new Promise<void>((resolve, reject) => {
        get(url, { agent }, (response) => {
          response.resume();
          response.on('end', () => {
            count++;
            resolve();
          });
        }).on('error', reject);
      })
  );
  let timer: ReturnType<typeof setTimeout>;
  await Promise.race([
    Promise.all(all),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 2000);
    }),
  ]).finally(() => clearTimeout(timer));
  return count;
}

describe('ProxyAgent with more requests at once than sockets', () => {
  let target: Server;
  let proxy: Server;
  let targetUrl: string;
  let proxyUrl: string;
  let open = 0;
  let mostOpen = 0;

  beforeAll(async () => {
    target = createServer((_req, res) => setTimeout(() => res.end('ok'), 5));
    target.on('connection', (socket) => {
      mostOpen = Math.max(mostOpen, ++open);
      socket.on('close', () => open--);
    });
    proxy = createServer((req, res) => {
      // a connection of its own for each request, so that none of an earlier test is used
      request(req.url, { method: req.method, agent: false }, (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
      })
        .on('error', () => res.destroy())
        .end();
    });
    targetUrl = await listen(target);
    proxyUrl = await listen(proxy);
  });

  afterAll(() => {
    for (const server of [target, proxy]) {
      server.closeAllConnections();
      server.close();
    }
  });

  /** The agent as BaseApi makes it: the same pool settings inside and outside. */
  function agentWith(keepAlive: boolean, through: string): ProxyAgent {
    const options = { keepAlive, maxSockets: MAX_SOCKETS };
    return new ProxyAgent({
      ...options,
      httpAgent: new HttpAgent(options),
      getProxyForUrl: () => through,
    } as ProxyAgentOptions);
  }

  test.each([true, false])(
    'every request is answered without a proxy, keepAlive %s, on no more sockets than allowed',
    async (keepAlive) => {
      target.closeAllConnections();
      await new Promise((resolve) => setTimeout(resolve, 20));
      mostOpen = open;
      const agent = agentWith(keepAlive, '');
      expect(await answered(targetUrl, agent)).toBe(REQUESTS);
      // a closing socket and the one that takes its place overlap for a moment
      expect(mostOpen).toBeLessThanOrEqual(MAX_SOCKETS * 2);
      (agent.httpAgent as HttpAgent).destroy();
    }
  );

  // without keep-alive, as BaseApi makes the agent for an http: target (lib#985)
  test('every request is answered through a proxy, each by its whole URL', async () => {
    expect(await answered(targetUrl, agentWith(false, proxyUrl))).toBe(
      REQUESTS
    );
  });
});
