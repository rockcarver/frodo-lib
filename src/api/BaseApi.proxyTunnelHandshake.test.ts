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
 * A socket that proxy-agent makes for a CONNECT tunnel is connected already, so
 * the TLS handshake starts on it before the request has it, and the answer of
 * the target is waiting when the process is slow (a busy machine, a test
 * runner). A test that runs the proxy and the target in the process of the
 * client never sees it, because they cannot answer while the client has not
 * given the event loop back.
 *
 * So the proxy and the target run in a worker thread, which answers while the
 * test thread is held, and the test thread is held, deliberately, right after
 * the ClientHello has been sent (`tls.connect` over the tunnel's socket), until
 * the worker has written the first answer of the target to the client. That
 * case fails every time on a Node that has the problem, whatever the machine.
 *
 * On a Node that does not have the problem, these tests pass with and without
 * the fix; they show that the requests still work. What the library does about
 * it is in ProxyAgentUtils.ts, and the stand-in tests of its parts are in
 * src/utils/ProxyAgentUtils.tunnelHandshake.unit.test.ts.
 *
 * `FRODO_TUNNEL_HANDSHAKE_ROUNDS` makes each case run that many times, one
 * tunnel and one worker for each.
 */
import tls from 'tls';
import { Worker } from 'worker_threads';
import 'reflect-metadata';
import { jest } from '@jest/globals';
import StateImpl from '../shared/State';
import { createLoopbackCertificate } from '../test/utils/LoopbackCertificate';
import { getServerInfo } from './ServerInfoApi';

const ROUNDS = Number(process.env.FRODO_TUNNEL_HANDSHAKE_ROUNDS) || 120;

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

/** The proxy (CONNECT only) and the target (https), in a worker. */
const WORKER = `
const { parentPort, workerData } = require('worker_threads');
const http = require('http');
const https = require('https');
const net = require('net');
const { key, cert, shared, tlsVersion, dropHello } = workerData;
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
const proxy = http.createServer();
proxy.on('connect', (req, client) => {
  bump(${CONNECTS});
  let hellos = 0;
  const upstream = net.connect(target.address().port, '127.0.0.1', () => {
    client.write('HTTP/1.1 200 Connection Established\\r\\n\\r\\n');
    client.on('data', (chunk) => {
      if (dropHello && hellos++ === 0) { client.destroy(); upstream.destroy(); return; }
      upstream.write(chunk);
    });
    upstream.on('data', (chunk) => client.write(chunk, () => bump(${ANSWERED})));
  });
  upstream.on('error', () => client.destroy());
  upstream.on('close', () => client.destroy());
  client.on('error', () => upstream.destroy());
  client.on('close', () => upstream.destroy());
});
target.listen(0, '127.0.0.1', () => {
  proxy.listen(0, '127.0.0.1', () => {
    parentPort.postMessage({ proxyPort: proxy.address().port, targetPort: target.address().port });
  });
});
`;

type Tunnel = {
  /** `http://127.0.0.1:<port>`, for HTTPS_PROXY */
  proxy: string;
  /** The `host` of a state that points at the target */
  host: string;
  counters: Int32Array;
};

const workers: Worker[] = [];

async function startTunnel(
  certificate: { key: string; cert: string },
  options: { tlsVersion?: 'TLSv1.2' | 'TLSv1.3'; dropHello?: boolean } = {}
): Promise<Tunnel> {
  const counters = new Int32Array(new SharedArrayBuffer(4 * 16));
  const worker = new Worker(WORKER, {
    eval: true,
    workerData: {
      ...certificate,
      shared: counters.buffer,
      tlsVersion: options.tlsVersion ?? 'TLSv1.3',
      dropHello: options.dropHello ?? false,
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
    proxy: `http://127.0.0.1:${ports.proxyPort}`,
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

/**
 * Holds this thread where the answer of the target can be waiting: after
 * proxy-agent has called `tls.connect` over the socket of the tunnel, which
 * has sent the ClientHello, and before the request is given the socket.
 * Returns how many times it held.
 */
function holdTunnelHandshakes(tunnel: Tunnel): { held: number } {
  const result = { held: 0 };
  const connect = tls.connect;
  jest.spyOn(tls, 'connect').mockImplementation(((...args: unknown[]) => {
    const socket = (connect as (...a: unknown[]) => tls.TLSSocket)(...args);
    if ((args[0] as { socket?: unknown } | undefined)?.socket) {
      holdUntilAnswered(tunnel.counters);
      result.held++;
    }
    return socket;
  }) as unknown as typeof tls.connect);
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

  test('a request that goes straight to its target is not held and works', async () => {
    const tunnel = await startTunnel(certificate);
    process.env.NO_PROXY = '127.0.0.1';
    process.env.HTTPS_PROXY = tunnel.proxy;

    expect(await ask(tunnel.host)).toMatchObject({ cookieName: COOKIE_NAME });

    expect(Atomics.load(tunnel.counters, CONNECTS)).toBe(0);
    expect(Atomics.load(tunnel.counters, SERVED)).toBe(1);
  });
});
