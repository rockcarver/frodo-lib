/**
 * Tests of the TLS handshake of a request that goes through a proxy to an
 * https: target, with a peer whose answer is already waiting when the request
 * gets its socket.
 *
 * Run with:
 *
 *        npm run test:only -- src/api/BaseApi.proxyTunnelHandshake.test.ts
 *
 * Why this exists: Node.js 22.24, 24.24 and 26.15 fail a request with
 * `socket hang up` (and reset the socket) when bytes of the peer are waiting on
 * the socket the request is given (https://github.com/nodejs/node/issues/68144).
 * A socket that https-proxy-agent makes for a CONNECT tunnel is connected already, so
 * the TLS handshake starts on it before the request has it, and the answer of
 * the target is waiting when the process is slow (a busy machine, a test
 * runner). A test that runs the proxy and the target in the process of the
 * client never sees it, because they cannot answer while the client has not
 * given the event loop back.
 *
 * So the proxy and the target run in a worker thread, which answers while the
 * test thread is held, and the test thread is held, deliberately, right after
 * the ClientHello has been sent (the handshake over the tunnel's socket), until
 * the worker has written the first answer of the target to the client. That
 * case fails every time on a Node that has the problem, whatever the machine.
 *
 * The same is done through a SOCKS proxy (the library holds those requests as
 * well). A request that is aborted while it waits is tested with a target that
 * never answers the first tunnel.
 *
 * On a Node that does not have the problem, the tests of the answer that is
 * waiting pass with and without the fix; they show that the requests still
 * work. The test of the abort fails without the fix on every Node. What the
 * library does is in ProxyAgentUtils.ts, and the stand-in tests of its parts are
 * in src/utils/ProxyAgentUtils.tunnelHandshake.unit.test.ts.
 *
 * `FRODO_TUNNEL_HANDSHAKE_ROUNDS` makes each case run that many times, one
 * tunnel and one worker for each.
 */
import https from 'https';
import tls from 'tls';
import { Worker } from 'worker_threads';
import 'reflect-metadata';
import { jest } from '@jest/globals';
import StateImpl from '../shared/State';
import { createLoopbackCertificate } from '../test/utils/LoopbackCertificate';
import { HANDSHAKE_WAIT_MS, ProxyAgent } from '../utils/ProxyAgentUtils';
import { getServerInfo } from './ServerInfoApi';

const ROUNDS = Number(process.env.FRODO_TUNNEL_HANDSHAKE_ROUNDS) || 3;

const COOKIE_NAME = 'frodoTunnelHandshakeCookie';

/** The proxy variables the library reads; `NO_PROXY` too, because the jest setup file puts the loopback interface in it. */
const ENV_NAMES = [
  'HTTP_PROXY',
  'http_proxy',
  'HTTPS_PROXY',
  'https_proxy',
  'ALL_PROXY',
  'all_proxy',
  'NO_PROXY',
  'no_proxy',
  'npm_config_proxy',
  'npm_config_http_proxy',
  'npm_config_https_proxy',
  'npm_config_no_proxy',
];

// What the worker counts, in a memory the test thread can wait on
/** `counters[ANSWERED]`: how many chunks of the target the proxy has written to the client */
const ANSWERED = 1;
const CONNECTS = 2;
const SERVED = 3;
/** `counters[CLOSED]`: how many tunnels the client has closed */
const CLOSED = 4;

/**
 * The proxy and the target (https), in a worker. The proxy takes CONNECT, or
 * SOCKS5 without authentication with `socks`. With `stallFirst` the target
 * never answers the first tunnel (it reads what the client sends and says
 * nothing), with `dropHello` it closes the tunnel at the ClientHello.
 */
const WORKER = `
const { parentPort, workerData } = require('worker_threads');
const http = require('http');
const https = require('https');
const net = require('net');
const { key, cert, shared, tlsVersion, dropHello, stallFirst, socks } = workerData;
const counters = new Int32Array(shared);
const bump = (index) => { Atomics.add(counters, index, 1); Atomics.notify(counters, index); };

const target = https.createServer(
  { key, cert, minVersion: tlsVersion, maxVersion: tlsVersion },
  (req, res) => {
    bump(${SERVED});
    req.resume();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ cookieName: '${COOKIE_NAME}' }));
  }
);

/** Opens a tunnel from a client to the target; accept() tells the client that it is open. */
function tunnel(client, accept) {
  const nth = Atomics.add(counters, ${CONNECTS}, 1) + 1;
  Atomics.notify(counters, ${CONNECTS});
  let hellos = 0;
  const upstream = net.connect(target.address().port, '127.0.0.1', () => {
    accept();
    client.on('data', (chunk) => {
      if (stallFirst && nth === 1) return;
      if (dropHello && hellos++ === 0) { client.destroy(); upstream.destroy(); return; }
      upstream.write(chunk);
    });
    upstream.on('data', (chunk) => client.write(chunk, () => bump(${ANSWERED})));
  });
  upstream.on('error', () => client.destroy());
  upstream.on('close', () => client.destroy());
  client.on('error', () => upstream.destroy());
  // a server socket of Node's http server stays half open when the peer ends it
  let gone = false;
  const leave = () => {
    if (gone) return;
    gone = true;
    upstream.destroy();
    client.destroy();
    bump(${CLOSED});
  };
  client.on('end', leave);
  client.on('close', leave);
}

const proxy = socks
  ? net.createServer((client) => {
      client.on('error', () => {});
      client.once('data', () => {
        client.write(Buffer.from([5, 0]));
        client.once('data', (request) => {
          let host;
          let port;
          if (request[3] === 1) { host = [...request.subarray(4, 8)].join('.'); port = request.readUInt16BE(8); }
          else { const length = request[4]; host = request.subarray(5, 5 + length).toString(); port = request.readUInt16BE(5 + length); }
          tunnel(client, () => client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])));
        });
      });
    })
  : http.createServer().on('connect', (req, client) => {
      tunnel(client, () => client.write('HTTP/1.1 200 Connection Established\\r\\n\\r\\n'));
    });
target.listen(0, '127.0.0.1', () => {
  proxy.listen(0, '127.0.0.1', () => {
    parentPort.postMessage({ proxyPort: proxy.address().port, targetPort: target.address().port });
  });
});
`;

type Tunnel = {
  /** `http://127.0.0.1:<port>` (`socks5://` for a SOCKS proxy), for HTTPS_PROXY */
  proxy: string;
  /** The `host` of a state that points at the target */
  host: string;
  counters: Int32Array;
};

const workers: Worker[] = [];

async function startTunnel(
  certificate: { key: string; cert: string },
  options: {
    tlsVersion?: 'TLSv1.2' | 'TLSv1.3';
    dropHello?: boolean;
    stallFirst?: boolean;
    socks?: boolean;
  } = {}
): Promise<Tunnel> {
  const counters = new Int32Array(new SharedArrayBuffer(4 * 16));
  const worker = new Worker(WORKER, {
    eval: true,
    workerData: {
      ...certificate,
      shared: counters.buffer,
      tlsVersion: options.tlsVersion ?? 'TLSv1.3',
      dropHello: options.dropHello ?? false,
      stallFirst: options.stallFirst ?? false,
      socks: options.socks ?? false,
    },
  });
  workers.push(worker);
  const ports = await new Promise<{ proxyPort: number; targetPort: number }>(
    (resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
    }
  );
  return {
    proxy: `${options.socks ? 'socks5' : 'http'}://127.0.0.1:${ports.proxyPort}`,
    host: `https://127.0.0.1:${ports.targetPort}/am`,
    counters,
  };
}

/** Blocks this thread until the worker has written the first chunk of the target to the client, or throws. */
function holdUntilAnswered(counters: Int32Array): void {
  const deadline = Date.now() + 20000;
  while (Atomics.load(counters, ANSWERED) === 0) {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error('the target did not answer in time');
    Atomics.wait(counters, ANSWERED, 0, left);
  }
}

/** Waits, with the event loop running, until the worker has counted at least one, or throws. */
async function waitUntilCounted(
  counters: Int32Array,
  index: number
): Promise<void> {
  const deadline = Date.now() + 20000;
  while (Atomics.load(counters, index) === 0) {
    if (Date.now() > deadline)
      throw new Error('the worker did not count in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * Holds this thread where the answer of the target can be waiting: after
 * the agent for the proxy has started the handshake over the socket of the tunnel, which
 * has sent the ClientHello, and before the request is given the socket.
 * Returns how many times it held.
 *
 * The hook is `_start` of a TLS socket, which `tls.connect` calls, and not
 * `tls.connect` itself: the proxy agents are ES modules, and what an ES module
 * has imported from `tls` does not change when a test replaces the function.
 * The only TLS sockets this thread connects here are those over a tunnel.
 */
function holdTunnelHandshakes(tunnel: Tunnel): { held: number } {
  const result = { held: 0 };
  const sockets = tls.TLSSocket.prototype as unknown as { _start(): void };
  const start = sockets._start;
  jest.spyOn(sockets, '_start').mockImplementation(function (this: unknown) {
    start.call(this);
    holdUntilAnswered(tunnel.counters);
    result.held++;
  });
  return result;
}

/** One unauthenticated request, the one the library makes before it logs in. */
async function ask(host: string, allowInsecureConnection = true) {
  const state = StateImpl({});
  state.setAllowInsecureConnection(allowInsecureConnection);
  state.setHost(host);
  return getServerInfo({ state });
}

/** What a rejected call rejected with. */
async function failureOf(call: Promise<unknown>): Promise<any> {
  try {
    await call;
  } catch (error) {
    return error;
  }
  throw new Error('the call was expected to fail, and it succeeded');
}

const savedEnv = new Map<string, string | undefined>();
let certificate: { key: string; cert: string };

beforeAll(async () => {
  certificate = await createLoopbackCertificate();
});

beforeEach(() => {
  for (const name of ENV_NAMES) {
    savedEnv.set(name, process.env[name]);
    delete process.env[name];
  }
});

afterEach(async () => {
  jest.restoreAllMocks();
  for (const [name, value] of savedEnv) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  savedEnv.clear();
  await Promise.all(workers.splice(0).map((worker) => worker.terminate()));
});

describe('a request through a CONNECT tunnel whose peer has answered the handshake before the request has its socket', () => {
  test.each([
    ['TLS 1.3', 'TLSv1.3'],
    ['TLS 1.2', 'TLSv1.2'],
  ] as const)(
    'the answer of the target is waiting when the request would get its socket (%s)',
    async (_name, tlsVersion) => {
      for (let round = 0; round < ROUNDS; round++) {
        const tunnel = await startTunnel(certificate, { tlsVersion });
        process.env.HTTPS_PROXY = tunnel.proxy;
        const held = holdTunnelHandshakes(tunnel);

        const info = await ask(tunnel.host);

        expect(held.held).toBe(1);
        expect(info).toMatchObject({ cookieName: COOKIE_NAME });
        expect(Atomics.load(tunnel.counters, CONNECTS)).toBe(1);
        expect(Atomics.load(tunnel.counters, SERVED)).toBe(1);
        delete process.env.HTTPS_PROXY;
        jest.restoreAllMocks();
      }
    }
  );

  test('a certificate that is refused fails the request with the error of the handshake, and nothing is left unhandled', async () => {
    const tunnel = await startTunnel(certificate);
    process.env.HTTPS_PROXY = tunnel.proxy;
    const held = holdTunnelHandshakes(tunnel);

    const error = await failureOf(ask(tunnel.host, false));

    expect(held.held).toBe(1);
    // which of the verification errors OpenSSL gives for the certificate varies
    expect(error.code ?? error.original?.code).toMatch(
      /^(DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|INVALID_PURPOSE|UNABLE_TO_VERIFY_LEAF_SIGNATURE)$/
    );
    expect(Atomics.load(tunnel.counters, SERVED)).toBe(0);
  });

  test('a peer that closes the connection when it gets the ClientHello fails the request, as it did before', async () => {
    const tunnel = await startTunnel(certificate, { dropHello: true });
    process.env.HTTPS_PROXY = tunnel.proxy;

    const error = await failureOf(ask(tunnel.host));

    expect(error.code ?? error.original?.code).toBe('ECONNRESET');
    expect(String(error.message ?? error.original?.message)).toMatch(
      /disconnected before secure TLS connection was established|socket hang up/
    );
    expect(Atomics.load(tunnel.counters, SERVED)).toBe(0);
  });

  test('a tunnel that is kept alive is used again, and the second request does not wait for a handshake', async () => {
    const tunnel = await startTunnel(certificate);
    process.env.HTTPS_PROXY = tunnel.proxy;

    expect(await ask(tunnel.host)).toMatchObject({ cookieName: COOKIE_NAME });
    expect(await ask(tunnel.host)).toMatchObject({ cookieName: COOKIE_NAME });

    expect(Atomics.load(tunnel.counters, CONNECTS)).toBe(1);
    expect(Atomics.load(tunnel.counters, SERVED)).toBe(2);
  });

  test.each([
    ['TLS 1.3', 'TLSv1.3'],
    ['TLS 1.2', 'TLSv1.2'],
  ] as const)(
    'a request through a SOCKS proxy is held as well (%s)',
    async (_name, tlsVersion) => {
      for (let round = 0; round < ROUNDS; round++) {
        const tunnel = await startTunnel(certificate, {
          tlsVersion,
          socks: true,
        });
        process.env.HTTPS_PROXY = tunnel.proxy;
        const held = holdTunnelHandshakes(tunnel);

        const info = await ask(tunnel.host);

        expect(held.held).toBe(1);
        expect(info).toMatchObject({ cookieName: COOKIE_NAME });
        expect(Atomics.load(tunnel.counters, CONNECTS)).toBe(1);
        expect(Atomics.load(tunnel.counters, SERVED)).toBe(1);
        delete process.env.HTTPS_PROXY;
        jest.restoreAllMocks();
      }
    }
  );

  test('a certificate that is refused through a SOCKS proxy settles the request once: one error with the error of the handshake, one close, nothing uncaught', async () => {
    const tunnel = await startTunnel(certificate, { socks: true });
    // certificates are checked: the certificate of the target is not trusted
    const agent = new ProxyAgent({
      keepAlive: true,
      timeout: 30000,
      getProxyForUrl: () => tunnel.proxy,
    });
    const { port } = new URL(tunnel.host);
    try {
      const req = https.request({
        host: '127.0.0.1',
        port,
        path: '/am',
        agent,
      });
      // what the request emits, in the order it emits it
      const events: string[] = [];
      const errors: NodeJS.ErrnoException[] = [];
      const emit = req.emit.bind(req);
      req.emit = ((name: string, ...args: unknown[]) => {
        if (name === 'error' || name === 'close') events.push(name);
        return emit(name, ...args);
      }) as typeof req.emit;
      // `once`, as a caller does that expects one answer: a second `error`
      // has no listener and is thrown
      req.once('error', (error: NodeJS.ErrnoException) => errors.push(error));
      const closed = new Promise<void>((resolve) => req.once('close', resolve));
      req.end();

      await closed;
      // what is still on its way after the first close would show here
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(events).toEqual(['error', 'close']);
      expect(errors).toHaveLength(1);
      expect(errors[0].code).toMatch(
        /^(DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|INVALID_PURPOSE|UNABLE_TO_VERIFY_LEAF_SIGNATURE)$/
      );
      expect(Atomics.load(tunnel.counters, SERVED)).toBe(0);
    } finally {
      agent.destroy();
    }
  });

  test('a request that is aborted while its tunnel waits for the handshake ends at once, its socket is closed and not kept, and the next request opens a new tunnel', async () => {
    // the target never answers the first tunnel, as a middlebox that swallows a connection
    const tunnel = await startTunnel(certificate, { stallFirst: true });
    const agent = new ProxyAgent({
      keepAlive: true,
      maxFreeSockets: 16,
      timeout: 30000,
      rejectUnauthorized: false,
      getProxyForUrl: () => tunnel.proxy,
    });
    const { port } = new URL(tunnel.host);
    const get = (abortAfter?: number) =>
      new Promise<{ ms: number; outcome: string }>((resolve) => {
        const start = Date.now();
        const done = (outcome: string) =>
          resolve({ ms: Date.now() - start, outcome });
        const req = https.request(
          { host: '127.0.0.1', port, path: '/am', agent },
          (res) => {
            res.resume();
            res.on('end', () => done(`status ${res.statusCode}`));
          }
        );
        req.on('error', (error: NodeJS.ErrnoException) =>
          done(`error ${error.code ?? error.message}`)
        );
        req.end();
        if (abortAfter !== undefined)
          setTimeout(() => req.destroy(), abortAfter);
      });

    const aborted = await get(300);

    // the request ended long before the wait for the handshake is over
    expect(aborted.ms).toBeLessThan(HANDSHAKE_WAIT_MS - 1000);
    expect(aborted.outcome).toMatch(/^error/);
    // the tunnel was closed by the client, and the agent keeps no socket
    await waitUntilCounted(tunnel.counters, CLOSED);
    await new Promise((resolve) => setImmediate(resolve));
    const poolOf = (inner: any) =>
      [...Object.values(inner.sockets), ...Object.values(inner.freeSockets)]
        .flat()
        .filter((socket: any) => !socket.destroyed);
    const inner = [...agent.cache.values()];
    expect(inner.length).toBeGreaterThan(0);
    for (const one of inner) expect(poolOf(one)).toEqual([]);

    // the next request does not get the socket that never answered
    const next = await get();
    expect(next.outcome).toBe('status 200');
    expect(Atomics.load(tunnel.counters, CONNECTS)).toBe(2);
    expect(Atomics.load(tunnel.counters, SERVED)).toBe(1);
    agent.destroy();
  });

  test('a request that goes straight to its target is not held and works', async () => {
    const tunnel = await startTunnel(certificate);
    process.env.NO_PROXY = '127.0.0.1';
    process.env.HTTPS_PROXY = tunnel.proxy;

    expect(await ask(tunnel.host)).toMatchObject({ cookieName: COOKIE_NAME });

    expect(Atomics.load(tunnel.counters, CONNECTS)).toBe(0);
    expect(Atomics.load(tunnel.counters, SERVED)).toBe(1);
  });
});
