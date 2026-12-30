/**
 * Hermetic tests of the proxy support of the library's HTTP layer.
 *
 * Run with:
 *
 *        npm run test:only -- src/api/BaseApi.proxy.test.ts
 *
 * The library sends every request through its `ProxyAgent` (`getHttpAgent()`
 * and `getHttpsAgent()` in BaseApi.ts), which reads HTTP_PROXY, HTTPS_PROXY,
 * ALL_PROXY and NO_PROXY from the environment when a request is made. These
 * tests start a proxy and the targets in the test process, on the loopback
 * interface, and drive the real request path (`getServerInfo()` of
 * ServerInfoApi.ts, the call the live probe in BaseApi.proxy.live.test.ts also
 * makes). Nothing leaves the machine, and no squid is needed.
 *
 * What a test proves is read from the proxy, not guessed from the answer: the
 * proxy records every CONNECT, every forwarded request and the bytes that pass
 * through its tunnels, and a target records every request and connection it
 * sees. A request that bypassed the proxy would still get an answer, so the
 * answer alone proves nothing.
 *
 * Every test sets the proxy variables it needs and nothing else: `beforeEach`
 * clears all of them (the jest setup file test/jest-no-ambient-proxy.setup.js
 * has already hidden the ones of the machine) and `afterEach` restores them.
 *
 * The tests that depend on FRODO_NO_KEEPALIVE import the library afresh,
 * because BaseApi.ts reads it when it is loaded (like BaseApi.agentConfig.unit.test.ts).
 *
 * The files that make up the proxy set are listed in the `test:proxy` script of
 * package.json; the last describe block below keeps that list from shrinking.
 * See decisions/0017-proxy-support-is-guarded-by-a-short-named-set-of-tests.md.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';
import path from 'path';
import 'reflect-metadata';
import { jest } from '@jest/globals';
import { FrodoError } from '../ops/FrodoError';
import StateImpl from '../shared/State';
import { closedPort, listen } from '../test/utils/ClosedPort';
import { createLoopbackCertificate } from '../test/utils/LoopbackCertificate';
import { proxyProbeVerdict, runProxyProbe } from '../test/utils/ProxyProbe';
import { generateAmApi } from './BaseApi';
import { getServerInfo } from './ServerInfoApi';

const ROOT = process.cwd();

/** What the targets answer with, so that a test can tell the answer reached it. */
const COOKIE_NAME = 'frodoProxyTestCookie';

/** The path the library asks for: `<host>/json/serverinfo/*`, host being `<origin>/am`. */
const SERVER_INFO_PATH = '/am/json/serverinfo/*';

/** A name that only the test proxy can resolve (the `.invalid` TLD never resolves). */
const PROXY_ONLY_NAME = 'frodo-target.invalid';

/**
 * Every variable these tests touch: those proxy-from-env reads (lower case
 * first, then upper case), the npm_config_ ones, which it no longer reads, and
 * the keep-alive switch.
 */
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
  'FRODO_NO_KEEPALIVE',
];

// ---------------------------------------------------------------------------
// The servers: targets and a proxy, all on the loopback interface
// ---------------------------------------------------------------------------

type Seen = {
  method: string;
  /** The request target as the server read it: a path, `host:port` for CONNECT, an absolute URI for a forwarded request. */
  url: string;
  headers: http.IncomingHttpHeaders;
};

type Target = {
  scheme: 'http' | 'https';
  port: number;
  /** `127.0.0.1:<port>`, what a CONNECT for this target names. */
  hostPort: string;
  /** The `host` of a state that points at this target. */
  host: string;
  requests: Seen[];
  /** The body of every request, in the order the requests arrived. */
  bodies: string[];
  connections: number;
};

type Proxy = {
  /** What to put into a proxy variable: `http://127.0.0.1:<port>`. */
  url: string;
  port: number;
  /** Every CONNECT received. */
  connects: Seen[];
  /** Every plain request received (the request target is an absolute URI). */
  forwards: Seen[];
  /** Plain requests whose request target is a path, not an absolute URI: a proxy cannot tell where to send them, and answers 400. */
  relative: Seen[];
  /** TCP connections from the client, one per tunnel or per kept-alive connection. */
  connections: number;
  /** Bytes the clients sent into the tunnels. */
  tunnelBytes: number;
  /** Bytes a client sent after the proxy refused its CONNECT: a request that was meant for the target. */
  bytesAfterRefusal: number;
};

type ProxyOptions = {
  /** Answer every CONNECT and forwarded request with this status instead of serving it. */
  refuseWith?: number;
  /** Require this `user:password` as Basic credentials, answer 407 without them. */
  credentials?: string;
  /** Names the proxy resolves on its own: name to address. */
  hosts?: Record<string, string>;
};

const STATUS_TEXT: Record<number, string> = {
  403: 'Forbidden',
  407: 'Proxy Authentication Required',
  502: 'Bad Gateway',
};

/** Servers started by a test, closed by `afterEach`. */
const cleanups: Array<() => Promise<void>> = [];

/** Closes a server, destroying the connections that a client keeps alive. */
function closer(server: http.Server, sockets: Set<net.Socket>) {
  return () =>
    new Promise<void>((resolve) => {
      sockets.forEach((socket) => socket.destroy());
      server.close(() => resolve());
    });
}

async function startTarget(
  scheme: 'http' | 'https',
  tls?: { key: string; cert: string }
): Promise<Target> {
  const target = {
    scheme,
    requests: [],
    bodies: [],
    connections: 0,
  } as unknown as Target;
  const handler: http.RequestListener = (req, res) => {
    target.requests.push({
      method: req.method ?? '',
      url: req.url ?? '',
      headers: req.headers,
    });
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      target.bodies.push(Buffer.concat(chunks).toString());
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ cookieName: COOKIE_NAME }));
    });
  };
  const server: http.Server | https.Server =
    scheme === 'https'
      ? https.createServer({ key: tls?.key, cert: tls?.cert }, handler)
      : http.createServer(handler);
  const sockets = new Set<net.Socket>();
  server.on(scheme === 'https' ? 'secureConnection' : 'connection', (s) => {
    target.connections++;
    sockets.add(s as net.Socket);
    s.on('close', () => sockets.delete(s as net.Socket));
  });
  // a TLS server also emits 'connection' for the raw socket: track those to close them
  server.on('connection', (s: net.Socket) => sockets.add(s));
  target.port = await listen(server);
  target.hostPort = `127.0.0.1:${target.port}`;
  target.host = `${scheme}://${target.hostPort}/am`;
  cleanups.push(closer(server, sockets));
  return target;
}

async function startProxy(options: ProxyOptions = {}): Promise<Proxy> {
  const proxy = {
    connects: [],
    forwards: [],
    relative: [],
    connections: 0,
    tunnelBytes: 0,
    bytesAfterRefusal: 0,
  } as unknown as Proxy;
  const sockets = new Set<net.Socket>();
  const server = http.createServer();

  const resolveHost = (name: string) => options.hosts?.[name] ?? name;
  const expected = options.credentials
    ? `Basic ${Buffer.from(options.credentials).toString('base64')}`
    : undefined;
  /** The status the proxy answers with instead of serving the request, if any. */
  const refusal = (headers: http.IncomingHttpHeaders): number | undefined => {
    if (options.refuseWith) return options.refuseWith;
    if (expected && headers['proxy-authorization'] !== expected) return 407;
    return undefined;
  };
  const refusalHead = (status: number) =>
    `HTTP/1.1 ${status} ${STATUS_TEXT[status] ?? 'Error'}\r\n` +
    (status === 407
      ? 'Proxy-Authenticate: Basic realm="frodo-test-proxy"\r\n'
      : '') +
    'Content-Length: 0\r\nConnection: close\r\n\r\n';

  server.on('connection', (socket) => {
    proxy.connections++;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  // HTTPS targets: a tunnel that is piped blindly in both directions, so that
  // the TLS handshake happens between the client and the target.
  server.on('connect', (req, clientSocket, head) => {
    proxy.connects.push({
      method: req.method ?? '',
      url: req.url ?? '',
      headers: req.headers,
    });
    const status = refusal(req.headers);
    if (status) {
      clientSocket.on('data', (chunk) => {
        proxy.bytesAfterRefusal += chunk.length;
      });
      clientSocket.end(refusalHead(status));
      return;
    }
    const [name, port] = (req.url ?? '').split(':');
    const upstream = net.connect(Number(port) || 443, resolveHost(name), () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      clientSocket.on('data', (chunk) => {
        proxy.tunnelBytes += chunk.length;
      });
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    sockets.add(upstream);
    upstream.on('close', () => sockets.delete(upstream));
    upstream.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => upstream.destroy());
    clientSocket.on('close', () => upstream.destroy());
  });

  // HTTP targets: a forward proxy. The request target is an absolute URI.
  server.on('request', (req, res) => {
    if (!/^http:\/\//i.test(req.url ?? '')) {
      proxy.relative.push({
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
      });
      res.writeHead(400).end();
      return;
    }
    proxy.forwards.push({
      method: req.method ?? '',
      url: req.url ?? '',
      headers: req.headers,
    });
    const status = refusal(req.headers);
    if (status) {
      res.writeHead(status, {
        ...(status === 407 && {
          'Proxy-Authenticate': 'Basic realm="frodo-test-proxy"',
        }),
        'Content-Length': '0',
      });
      res.end();
      return;
    }
    const url = new URL(req.url as string);
    const headers = { ...req.headers, host: url.host };
    delete headers['proxy-authorization'];
    delete headers['proxy-connection'];
    const upstream = http.request(
      {
        host: resolveHost(url.hostname),
        port: Number(url.port) || 80,
        path: url.pathname + url.search,
        method: req.method,
        headers,
        agent: false,
      },
      (answer) => {
        // Connection and Keep-Alive describe the hop between the proxy and the
        // target (the proxy asks it to close, with `agent: false`), not the one
        // between the client and the proxy: a proxy does not pass them on.
        // Passing `Connection: close` on would end every kept-alive connection.
        const answerHeaders = { ...answer.headers };
        delete answerHeaders.connection;
        delete answerHeaders['keep-alive'];
        res.writeHead(answer.statusCode ?? 502, answerHeaders);
        answer.pipe(res);
      }
    );
    upstream.on('error', () => res.writeHead(502).end());
    req.pipe(upstream);
  });

  proxy.port = await listen(server);
  proxy.url = `http://127.0.0.1:${proxy.port}`;
  cleanups.push(closer(server, sockets));
  return proxy;
}

// ---------------------------------------------------------------------------
// Driving the library
// ---------------------------------------------------------------------------

/** A state that points at the target; the certificate of an HTTPS target is self-signed. */
function stateFor(host: string, allowInsecureConnection = true) {
  const state = StateImpl({});
  state.setAllowInsecureConnection(allowInsecureConnection);
  state.setHost(host);
  return state;
}

/** One unauthenticated request, the one the library makes before it logs in. */
async function ask(host: string, allowInsecureConnection = true) {
  return getServerInfo({ state: stateFor(host, allowInsecureConnection) });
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

/**
 * What a call came to, without throwing: the answer, or a short description of
 * the failure. A test that reads the wire first and the outcomes after shows
 * what the proxy was sent, not only that a call failed.
 */
async function outcome(
  call: Promise<unknown>
): Promise<{ data: unknown } | { failed: string }> {
  try {
    return { data: await call };
  } catch (error: any) {
    return {
      failed: error?.response?.status
        ? `status ${error.response.status}`
        : String(error?.code ?? error?.message),
    };
  }
}

/** Imports the library afresh, so that BaseApi.ts reads FRODO_NO_KEEPALIVE again. */
async function importLibraryAfresh() {
  jest.resetModules();
  const { getServerInfo: freshGetServerInfo } = await import('./ServerInfoApi');
  const freshStateImpl = (await import('../shared/State')).default;
  return (host: string) => {
    const state = freshStateImpl({});
    state.setAllowInsecureConnection(true);
    state.setHost(host);
    return freshGetServerInfo({ state });
  };
}

// ---------------------------------------------------------------------------
// The tests
// ---------------------------------------------------------------------------

const savedEnv = new Map<string, string | undefined>();
let tls: { key: string; cert: string };

beforeAll(async () => {
  tls = await createLoopbackCertificate();
});

beforeEach(() => {
  for (const name of ENV_NAMES) {
    savedEnv.set(name, process.env[name]);
    delete process.env[name];
  }
});

afterEach(async () => {
  for (const [name, value] of savedEnv) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  savedEnv.clear();
  await Promise.all(cleanups.splice(0).map((close) => close()));
});

/**
 * A proxy that refused a CONNECT must not be sent the request meant for the
 * target (it could carry an Authorization header): the library sends nothing
 * more on that connection. Gives a late write a moment to arrive.
 */
async function expectNothingSentAfterRefusal(proxy: Proxy) {
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(proxy.bytesAfterRefusal).toBe(0);
}

/** A direct request: nothing reached the proxy, and the target saw the request. */
function expectDirect(proxy: Proxy, target: Target, requests = 1) {
  expect(proxy.connects).toEqual([]);
  expect(proxy.forwards).toEqual([]);
  expect(proxy.tunnelBytes).toBe(0);
  expect(target.requests).toHaveLength(requests);
}

/**
 * The error names the proxy and says what it did, with a stable code (the
 * failures themselves are tested in BaseApi.proxyFailure.test.ts): here it
 * is asserted next to each status or address that these tests pin.
 */
function expectNamesProxy(
  error: any,
  proxyPort: number,
  facts: {
    code: string;
    target: 'http' | 'https';
    status?: number;
  }
) {
  expect(error.proxyFailure).toMatchObject({
    code: facts.code,
    proxy: { protocol: 'http', host: '127.0.0.1', port: proxyPort },
    target: facts.target,
    ...(facts.status && { status: facts.status }),
  });
  // a caller finds the code on the error an ops function raises, and a person reads the proxy
  const wrapped = new FrodoError('Error getting server info', error);
  expect(wrapped.code).toBe(facts.code);
  expect(wrapped.getCombinedMessage()).toContain(`127.0.0.1:${proxyPort}`);
}

describe('BaseApi with HTTPS_PROXY: an HTTPS target is reached through a CONNECT tunnel', () => {
  test('the proxy sees one CONNECT for the target host and port, and the answer reaches the caller', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    process.env.HTTPS_PROXY = proxy.url;

    const data = await ask(target.host);

    expect(data).toEqual({ cookieName: COOKIE_NAME });
    expect(proxy.connects.map((c) => [c.method, c.url])).toEqual([
      ['CONNECT', target.hostPort],
    ]);
    expect(proxy.forwards).toEqual([]);
    expect(proxy.tunnelBytes).toBeGreaterThan(0);
    expect(target.requests.map((r) => r.url)).toEqual([SERVER_INFO_PATH]);
  });

  test('the proxy is given the host name, not an address the library resolved', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy({
      hosts: { [PROXY_ONLY_NAME]: '127.0.0.1' },
    });
    process.env.HTTPS_PROXY = proxy.url;

    const data = await ask(`https://${PROXY_ONLY_NAME}:${target.port}/am`);

    expect(data).toEqual({ cookieName: COOKIE_NAME });
    expect(proxy.connects.map((c) => c.url)).toEqual([
      `${PROXY_ONLY_NAME}:${target.port}`,
    ]);
  });

  test.each(['HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy'])(
    '%s selects the proxy',
    async (name) => {
      const target = await startTarget('https', tls);
      const proxy = await startProxy();
      process.env[name] = proxy.url;

      await ask(target.host);

      expect(proxy.connects.map((c) => c.url)).toEqual([target.hostPort]);
    }
  );

  test('https_proxy takes precedence over HTTPS_PROXY', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    process.env.HTTPS_PROXY = `http://127.0.0.1:${await closedPort()}`;
    process.env.https_proxy = proxy.url;

    await ask(target.host);

    expect(proxy.connects.map((c) => c.url)).toEqual([target.hostPort]);
  });

  test('a variable for the scheme takes precedence over ALL_PROXY', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    process.env.ALL_PROXY = `http://127.0.0.1:${await closedPort()}`;
    process.env.HTTPS_PROXY = proxy.url;

    await ask(target.host);

    expect(proxy.connects.map((c) => c.url)).toEqual([target.hostPort]);
  });

  test('HTTP_PROXY alone does not touch an HTTPS request', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    process.env.HTTP_PROXY = proxy.url;

    const data = await ask(target.host);

    expect(data).toEqual({ cookieName: COOKIE_NAME });
    expectDirect(proxy, target);
  });

  test('the self-signed certificate of the target is checked end to end, through the tunnel', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    process.env.HTTPS_PROXY = proxy.url;

    // allowInsecureConnection is off: the library must see the target's
    // certificate (the proxy only pipes bytes), and refuse it
    const error = await failureOf(ask(target.host, false));

    expect(error.code).toMatch(
      /^(DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|INVALID_PURPOSE|UNABLE_TO_VERIFY_LEAF_SIGNATURE)$/
    );
    expect(proxy.connects).toHaveLength(1);
    expect(target.requests).toEqual([]);
  });
});

describe('BaseApi with the npm_config_ proxy settings of npm: they are not read', () => {
  test.each(['npm_config_proxy', 'npm_config_https_proxy'])(
    '%s does not select a proxy',
    async (name) => {
      const target = await startTarget('https', tls);
      const proxy = await startProxy();
      process.env[name] = proxy.url;

      await ask(target.host);

      expectDirect(proxy, target);
    }
  );

  test('npm_config_http_proxy does not select a proxy for an http: target', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy();
    process.env.npm_config_http_proxy = proxy.url;

    await ask(target.host);

    expectDirect(proxy, target);
  });

  test('npm_config_no_proxy does not exclude a target from HTTPS_PROXY', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    process.env.HTTPS_PROXY = proxy.url;
    process.env.npm_config_no_proxy = '127.0.0.1';

    await ask(target.host);

    expect(proxy.connects.map((c) => c.url)).toEqual([target.hostPort]);
  });
});

describe('BaseApi with NO_PROXY', () => {
  test.each([
    ['NO_PROXY', '127.0.0.1'],
    ['no_proxy', '127.0.0.1'],
    ['NO_PROXY', 'corp.example,127.0.0.1,other.example'],
    ['NO_PROXY', '*'],
  ])('%s=%s: the target is reached directly', async (name, value) => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    process.env.HTTPS_PROXY = proxy.url;
    process.env[name] = value;

    const data = await ask(target.host);

    expect(data).toEqual({ cookieName: COOKIE_NAME });
    expectDirect(proxy, target);
  });

  test('NO_PROXY with the port of the target: the target is reached directly', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    process.env.HTTPS_PROXY = proxy.url;
    process.env.NO_PROXY = target.hostPort;

    await ask(target.host);

    expectDirect(proxy, target);
  });

  test('NO_PROXY with another port of the same host does not exclude the target', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    process.env.HTTPS_PROXY = proxy.url;
    process.env.NO_PROXY = `127.0.0.1:${target.port + 1}`;

    await ask(target.host);

    expect(proxy.connects.map((c) => c.url)).toEqual([target.hostPort]);
  });

  test('NO_PROXY naming another host does not exclude the target', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    process.env.HTTPS_PROXY = proxy.url;
    process.env.NO_PROXY = 'other.example';

    await ask(target.host);

    expect(proxy.connects.map((c) => c.url)).toEqual([target.hostPort]);
  });

  test('no_proxy takes precedence over NO_PROXY: a lower case list that does not name the target wins', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    process.env.HTTPS_PROXY = proxy.url;
    process.env.no_proxy = 'other.example';
    process.env.NO_PROXY = '127.0.0.1';

    await ask(target.host);

    expect(proxy.connects.map((c) => c.url)).toEqual([target.hostPort]);
  });

  test('no_proxy takes precedence over NO_PROXY: a lower case list that names the target wins', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    process.env.HTTPS_PROXY = proxy.url;
    process.env.no_proxy = '127.0.0.1';
    process.env.NO_PROXY = 'other.example';

    await ask(target.host);

    expectDirect(proxy, target);
  });

  test('NO_PROXY also excludes an HTTP target from HTTP_PROXY', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy();
    process.env.HTTP_PROXY = proxy.url;
    process.env.NO_PROXY = '127.0.0.1';

    const data = await ask(target.host);

    expect(data).toEqual({ cookieName: COOKIE_NAME });
    expectDirect(proxy, target);
  });
});

describe('BaseApi with credentials in the proxy URL', () => {
  const basic = (credentials: string) =>
    `Basic ${Buffer.from(credentials).toString('base64')}`;

  test('the proxy sees a Proxy-Authorization header, and the target does not', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy({ credentials: 'alice:s3cret' });
    process.env.HTTPS_PROXY = `http://alice:s3cret@127.0.0.1:${proxy.port}`;

    const data = await ask(target.host);

    expect(data).toEqual({ cookieName: COOKIE_NAME });
    expect(proxy.connects).toHaveLength(1);
    expect(proxy.connects[0].headers['proxy-authorization']).toBe(
      basic('alice:s3cret')
    );
    // the credentials belong to the proxy: they are not sent on to the target
    expect(target.requests).toHaveLength(1);
    expect(target.requests[0].headers['proxy-authorization']).toBeUndefined();
    expect(target.requests[0].headers.authorization).toBeUndefined();
  });

  test('percent-encoded credentials are decoded before they are sent', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy({ credentials: 'al@ice:p:ss/w rd' });
    process.env.HTTPS_PROXY = `http://al%40ice:p%3Ass%2Fw%20rd@127.0.0.1:${proxy.port}`;

    await ask(target.host);

    expect(proxy.connects[0].headers['proxy-authorization']).toBe(
      basic('al@ice:p:ss/w rd')
    );
    expect(target.requests).toHaveLength(1);
  });

  test('a proxy that wants credentials and gets none answers 407, and the error says so', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy({ credentials: 'alice:s3cret' });
    process.env.HTTPS_PROXY = proxy.url;

    const started = Date.now();
    const error = await failureOf(ask(target.host));

    expect(Date.now() - started).toBeLessThan(5000);
    expect(error.response?.status).toBe(407);
    // the challenge of the proxy is kept, so a caller can tell the proxy from the target
    expect(error.response?.headers['proxy-authenticate']).toMatch(/^Basic/);
    expectNamesProxy(error, proxy.port, {
      code: 'PROXY_AUTHENTICATION_REQUIRED',
      target: 'https',
      status: 407,
    });
    expect(error.proxyFailure.authenticate).toMatch(/^Basic/);
    expect(proxy.connects[0].headers['proxy-authorization']).toBeUndefined();
    expect(target.requests).toEqual([]);
    await expectNothingSentAfterRefusal(proxy);

    // what an ops function makes of it, and a command prints
    const wrapped = new FrodoError('Error getting server info', error);
    expect(wrapped.isHttpError).toBe(true);
    expect(wrapped.httpStatus).toBe(407);
    expect(wrapped.getCombinedMessage()).toContain('Status: 407');
  });

  test('wrong credentials also answer 407, and the target is not contacted', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy({ credentials: 'alice:s3cret' });
    process.env.HTTPS_PROXY = `http://alice:wrong@127.0.0.1:${proxy.port}`;

    const error = await failureOf(ask(target.host));

    expect(error.response?.status).toBe(407);
    expectNamesProxy(error, proxy.port, {
      code: 'PROXY_AUTHENTICATION_REQUIRED',
      target: 'https',
      status: 407,
    });
    expect(proxy.connects[0].headers['proxy-authorization']).toBe(
      basic('alice:wrong')
    );
    expect(target.requests).toEqual([]);
  });

  test.each([403, 502])(
    'a proxy that refuses the tunnel with %i: the error carries that status',
    async (status) => {
      const target = await startTarget('https', tls);
      const proxy = await startProxy({ refuseWith: status });
      process.env.HTTPS_PROXY = proxy.url;

      const error = await failureOf(ask(target.host));

      expect(error.response?.status).toBe(status);
      expect(new FrodoError('x', error).getCombinedMessage()).toContain(
        `Status: ${status}`
      );
      expectNamesProxy(error, proxy.port, {
        code: 'PROXY_TUNNEL_REFUSED',
        target: 'https',
        status,
      });
      expect(target.requests).toEqual([]);
      await expectNothingSentAfterRefusal(proxy);
    }
  );

  test('credentials are sent with a forwarded HTTP request too', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy({ credentials: 'alice:s3cret' });
    process.env.HTTP_PROXY = `http://alice:s3cret@127.0.0.1:${proxy.port}`;

    const data = await ask(target.host);

    expect(data).toEqual({ cookieName: COOKIE_NAME });
    expect(proxy.forwards).toHaveLength(1);
    expect(proxy.forwards[0].headers['proxy-authorization']).toBe(
      basic('alice:s3cret')
    );
    expect(target.requests[0].headers['proxy-authorization']).toBeUndefined();
  });

  test('an HTTP request to a proxy that wants credentials and gets none answers 407', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy({ credentials: 'alice:s3cret' });
    process.env.HTTP_PROXY = proxy.url;

    const error = await failureOf(ask(target.host));

    expect(error.response?.status).toBe(407);
    expectNamesProxy(error, proxy.port, {
      code: 'PROXY_AUTHENTICATION_REQUIRED',
      target: 'http',
      status: 407,
    });
    expect(target.requests).toEqual([]);
  });
});

describe('BaseApi with a proxy that cannot be reached', () => {
  test('an HTTPS request fails quickly, and names the proxy address', async () => {
    const target = await startTarget('https', tls);
    const dead = await closedPort();
    process.env.HTTPS_PROXY = `http://127.0.0.1:${dead}`;

    const started = Date.now();
    const error = await failureOf(ask(target.host));

    expect(Date.now() - started).toBeLessThan(5000);
    expect(error.code).toBe('ECONNREFUSED');
    expect(error.message).toContain(`127.0.0.1:${dead}`);
    expectNamesProxy(error, dead, {
      code: 'PROXY_CONNECTION_REFUSED',
      target: 'https',
    });
    // the library does not fall back to a direct request
    expect(target.requests).toEqual([]);
    expect(
      new FrodoError('Error getting server info', error).getCombinedMessage()
    ).toContain(`ECONNREFUSED 127.0.0.1:${dead}`);
  }, 15000);

  test('an HTTP request fails quickly, and names the proxy address', async () => {
    const target = await startTarget('http');
    const dead = await closedPort();
    process.env.HTTP_PROXY = `http://127.0.0.1:${dead}`;

    const started = Date.now();
    const error = await failureOf(ask(target.host));

    expect(Date.now() - started).toBeLessThan(5000);
    expect(error.code).toBe('ECONNREFUSED');
    expect(error.message).toContain(`127.0.0.1:${dead}`);
    expectNamesProxy(error, dead, {
      code: 'PROXY_CONNECTION_REFUSED',
      target: 'http',
    });
    expect(target.requests).toEqual([]);
  }, 15000);
});

describe('BaseApi with HTTP_PROXY: an HTTP target is reached through a forward proxy', () => {
  test('the proxy sees an absolute-URI request line, and the answer reaches the caller', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy();
    process.env.HTTP_PROXY = proxy.url;

    const data = await ask(target.host);

    expect(data).toEqual({ cookieName: COOKIE_NAME });
    expect(proxy.forwards.map((r) => [r.method, r.url])).toEqual([
      ['GET', `http://${target.hostPort}${SERVER_INFO_PATH}`],
    ]);
    expect(proxy.connects).toEqual([]);
    // the target sees the request as if it came straight from the client
    expect(target.requests.map((r) => r.url)).toEqual([SERVER_INFO_PATH]);
    expect(target.requests[0].headers.host).toBe(target.hostPort);
  });

  test('the proxy is given the host name, not an address the library resolved', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy({
      hosts: { [PROXY_ONLY_NAME]: '127.0.0.1' },
    });
    process.env.http_proxy = proxy.url;

    const data = await ask(`http://${PROXY_ONLY_NAME}:${target.port}/am`);

    expect(data).toEqual({ cookieName: COOKIE_NAME });
    expect(proxy.forwards.map((r) => r.url)).toEqual([
      `http://${PROXY_ONLY_NAME}:${target.port}${SERVER_INFO_PATH}`,
    ]);
  });

  test('HTTPS_PROXY alone does not touch an HTTP request', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy();
    process.env.HTTPS_PROXY = proxy.url;

    const data = await ask(target.host);

    expect(data).toEqual({ cookieName: COOKIE_NAME });
    expectDirect(proxy, target);
  });
});

describe('BaseApi refuses a proxy setting that asks for a PAC script', () => {
  const REFUSED =
    /^Proxy auto-config \(PAC\) scripts are not supported: the proxy setting starts with "pac\+" and the request was not sent\./;

  /** Serves a PAC script that would send every request straight to its target. */
  async function startScriptHost() {
    const asked: string[] = [];
    const sockets = new Set<net.Socket>();
    const server = http.createServer((req, res) => {
      asked.push(req.url ?? '');
      res.writeHead(200, {
        'Content-Type': 'application/x-ns-proxy-autoconfig',
      });
      res.end('function FindProxyForURL() { return "DIRECT"; }');
    });
    server.on('connection', (socket) => sockets.add(socket));
    const port = await listen(server);
    cleanups.push(closer(server, sockets));
    return { asked, url: `pac+http://127.0.0.1:${port}/proxy.pac` };
  }

  test.each([
    ['HTTPS_PROXY', 'https'],
    ['https_proxy', 'https'],
    ['ALL_PROXY', 'https'],
    ['all_proxy', 'http'],
    ['HTTP_PROXY', 'http'],
    ['http_proxy', 'http'],
  ] as const)(
    '%s with an %s target: nothing is sent, not to the script either',
    async (variable, scheme) => {
      const target = await startTarget(scheme, tls);
      const script = await startScriptHost();
      process.env[variable] = script.url;

      const error = await failureOf(ask(target.host));

      expect(error.message).toMatch(REFUSED);
      expect(script.asked).toEqual([]);
      expect(target.requests).toEqual([]);
      expect(target.connections).toBe(0);
      // what a command prints
      expect(
        new FrodoError('Error getting server info', error).getCombinedMessage()
      ).toContain('Proxy auto-config (PAC) scripts are not supported');
    }
  );

  test.each([
    'pac+data:text/javascript,function FindProxyForURL() { return "DIRECT"; }',
    'pac+file:///nowhere/proxy.pac',
    'pac+file:/nowhere/proxy.pac',
    'pac+https://proxy.example.com/proxy.pac',
    'pac+ftp://proxy.example.com/proxy.pac',
  ])('%s is refused with the same message', async (value) => {
    const target = await startTarget('https', tls);
    process.env.HTTPS_PROXY = value;

    const error = await failureOf(ask(target.host));

    expect(error.message).toMatch(REFUSED);
    expect(target.connections).toBe(0);
  });

  test('a target named in NO_PROXY is reached straight, as with any proxy setting', async () => {
    const target = await startTarget('https', tls);
    const script = await startScriptHost();
    process.env.HTTPS_PROXY = script.url;
    process.env.NO_PROXY = '127.0.0.1';

    const data = await ask(target.host);

    expect(data).toEqual({ cookieName: COOKIE_NAME });
    expect(script.asked).toEqual([]);
  });

  test('a variable that does not apply to the request leaves it alone', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    const script = await startScriptHost();
    process.env.HTTPS_PROXY = proxy.url;
    process.env.HTTP_PROXY = script.url;
    process.env.ALL_PROXY = script.url;

    const data = await ask(target.host);

    expect(data).toEqual({ cookieName: COOKIE_NAME });
    expect(proxy.connects).toHaveLength(1);
    expect(script.asked).toEqual([]);
  });
});

describe('BaseApi reuses a tunnel through the shared agents', () => {
  test('two sequential HTTPS requests use one CONNECT tunnel', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    process.env.HTTPS_PROXY = proxy.url;
    const askAfresh = await importLibraryAfresh();

    await askAfresh(target.host);
    await askAfresh(target.host);

    expect(proxy.connects).toHaveLength(1);
    expect(proxy.connections).toBe(1);
    expect(target.requests).toHaveLength(2);
    expect(target.connections).toBe(1);
  });

  test('with FRODO_NO_KEEPALIVE=1 they use two', async () => {
    const target = await startTarget('https', tls);
    const proxy = await startProxy();
    process.env.HTTPS_PROXY = proxy.url;
    process.env.FRODO_NO_KEEPALIVE = '1';
    const askAfresh = await importLibraryAfresh();

    await askAfresh(target.host);
    await askAfresh(target.host);

    expect(proxy.connects).toHaveLength(2);
    expect(proxy.connections).toBe(2);
    expect(target.requests).toHaveLength(2);
    expect(target.connections).toBe(2);
  });

  // lib#985: on a kept-alive connection to a forward proxy, the second request
  // of an HTTP target used to go out with a relative request line
  // (`GET /am/json/serverinfo/*`) and without its Proxy-Authorization, so a
  // proxy answered 400 or 407. The describe block 'BaseApi sends every request
  // to an HTTP target through a forward proxy...' below covers it in depth.
  test('two sequential HTTP requests through a forward proxy both carry an absolute-URI request line and the proxy credentials', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy({ credentials: 'alice:s3cret' });
    process.env.HTTP_PROXY = `http://alice:s3cret@127.0.0.1:${proxy.port}`;

    const answers = [
      await outcome(ask(target.host)),
      await outcome(ask(target.host)),
    ];

    expect(proxy.relative).toEqual([]);
    expect(proxy.forwards.map((r) => r.url)).toEqual([
      `http://${target.hostPort}${SERVER_INFO_PATH}`,
      `http://${target.hostPort}${SERVER_INFO_PATH}`,
    ]);
    for (const forward of proxy.forwards) {
      expect(forward.headers['proxy-authorization']).toBe(
        `Basic ${Buffer.from('alice:s3cret').toString('base64')}`
      );
    }
    expect(answers).toEqual([
      { data: { cookieName: COOKIE_NAME } },
      { data: { cookieName: COOKIE_NAME } },
    ]);
    expect(target.requests).toHaveLength(2);
  });

  test('with FRODO_NO_KEEPALIVE=1 two sequential HTTP requests each open a connection to the forward proxy and carry an absolute-URI request line and the proxy credentials', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy({ credentials: 'alice:s3cret' });
    process.env.HTTP_PROXY = `http://alice:s3cret@127.0.0.1:${proxy.port}`;
    process.env.FRODO_NO_KEEPALIVE = '1';
    const askAfresh = await importLibraryAfresh();

    await askAfresh(target.host);
    await askAfresh(target.host);

    expect(proxy.connections).toBe(2);
    expect(proxy.forwards.map((r) => r.url)).toEqual([
      `http://${target.hostPort}${SERVER_INFO_PATH}`,
      `http://${target.hostPort}${SERVER_INFO_PATH}`,
    ]);
    for (const forward of proxy.forwards) {
      expect(forward.headers['proxy-authorization']).toBe(
        `Basic ${Buffer.from('alice:s3cret').toString('base64')}`
      );
    }
    expect(target.requests).toHaveLength(2);
  });
});

/*
 * lib#985. A request for an HTTP target that goes through a forward proxy must
 * carry the whole URL in its request line and the proxy credentials in
 * Proxy-Authorization, on every request. http-proxy-agent writes both when it
 * opens a connection to the proxy, and not when a request reuses a kept-alive
 * one, so a request for an http: target that goes through a proxy opens its
 * own connection (getHttpAgent() in BaseApi.ts). Everything else keeps its
 * connections: a request that goes straight to its target (no proxy variable,
 * or a host named in NO_PROXY) and an https: target (a CONNECT tunnel).
 *
 * The proxy of these tests answers 400 to a request whose request line is not
 * an absolute URI, and 407 to one without the credentials it wants, as a real
 * proxy does, and keeps what it was sent in `forwards` and `relative`. Every
 * test reads that first and the outcome of the calls after it, so a failure
 * shows what the proxy was sent.
 */
describe('BaseApi sends every request to an HTTP target through a forward proxy with an absolute-URI request line and the proxy credentials (lib#985)', () => {
  const CREDENTIALS = 'user:made-up-pass';
  const basic = (credentials: string) =>
    `Basic ${Buffer.from(credentials).toString('base64')}`;
  const OK = { data: { cookieName: COOKIE_NAME } };
  const absolute = (target: Target, path = SERVER_INFO_PATH) =>
    `http://${target.hostPort}${path}`;

  /** The proxy URL of a proxy that wants CREDENTIALS. */
  const withCredentials = (proxy: Proxy, credentials = CREDENTIALS) =>
    `http://${credentials}@127.0.0.1:${proxy.port}`;

  /** What the proxy was sent, request by request: the request target and Proxy-Authorization. */
  const sentToProxy = (proxy: Proxy) =>
    proxy.forwards.map((r) => ({
      target: `${r.method} ${r.url}`,
      authorization: r.headers['proxy-authorization'],
    }));

  /** Requests whose request line was a path: what the bug sent. */
  const relativeRequests = (proxy: Proxy) =>
    proxy.relative.map((r) => `${r.method} ${r.url}`);

  /** `count` calls one after the other, each one answered before the next is sent. */
  async function askSequentially(host: string, count: number) {
    const outcomes = [];
    for (let i = 0; i < count; i++) outcomes.push(await outcome(ask(host)));
    return outcomes;
  }

  /** `waves` times `width` calls at once, a wave after the sockets of the one before were freed. */
  async function askInWaves(host: string, width: number, waves: number) {
    const outcomes = [];
    for (let wave = 0; wave < waves; wave++) {
      outcomes.push(
        ...(await Promise.all(
          Array.from({ length: width }, () => outcome(ask(host)))
        ))
      );
      await new Promise((resolve) => setImmediate(resolve));
    }
    return outcomes;
  }

  /** The proxy was sent `count` requests for the server info of the target, all with the credentials (or all without). */
  function expectEveryRequestCarried(
    proxy: Proxy,
    target: Target,
    count: number,
    credentials?: string
  ) {
    expect(relativeRequests(proxy)).toEqual([]);
    expect(sentToProxy(proxy)).toEqual(
      Array.from({ length: count }, () => ({
        target: `GET ${absolute(target)}`,
        authorization:
          credentials === undefined ? undefined : basic(credentials),
      }))
    );
    expectNotSentOnToTarget(target, credentials);
  }

  /** The credentials belong to the proxy: no header the target saw holds them, in any form. */
  function expectNotSentOnToTarget(target: Target, credentials?: string) {
    if (credentials === undefined) return;
    const headersSeen = JSON.stringify(target.requests.map((r) => r.headers));
    expect(headersSeen).not.toContain(
      Buffer.from(credentials).toString('base64')
    );
    expect(headersSeen).not.toContain(
      credentials.slice(credentials.indexOf(':') + 1)
    );
  }

  test.each([2, 3, 10])(
    '%i sequential requests: the proxy is sent an absolute-URI request line and the same Proxy-Authorization with each',
    async (count) => {
      const target = await startTarget('http');
      const proxy = await startProxy({ credentials: CREDENTIALS });
      process.env.HTTP_PROXY = withCredentials(proxy);

      const outcomes = await askSequentially(target.host, count);

      expectEveryRequestCarried(proxy, target, count, CREDENTIALS);
      expect(outcomes).toEqual(Array.from({ length: count }, () => OK));
      expect(target.requests).toHaveLength(count);
      // the credentials belong to the proxy: they are not sent on to the target
      for (const request of target.requests) {
        expect(request.headers['proxy-authorization']).toBeUndefined();
      }
    }
  );

  test('without credentials in the proxy URL no request carries a Proxy-Authorization header', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy();
    process.env.HTTP_PROXY = proxy.url;

    const outcomes = await askSequentially(target.host, 5);

    expectEveryRequestCarried(proxy, target, 5);
    expect(outcomes).toEqual(Array.from({ length: 5 }, () => OK));
  });

  test('percent-encoded credentials are decoded on every request, not only on the first', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy({ credentials: 'al@ice:p:ss/w rd' });
    process.env.HTTP_PROXY = `http://al%40ice:p%3Ass%2Fw%20rd@127.0.0.1:${proxy.port}`;

    const outcomes = await askSequentially(target.host, 4);

    expectEveryRequestCarried(proxy, target, 4, 'al@ice:p:ss/w rd');
    expect(outcomes).toEqual(Array.from({ length: 4 }, () => OK));
  });

  test('requests made at the same time, in two waves, all carry the credentials', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy({ credentials: CREDENTIALS });
    process.env.HTTP_PROXY = withCredentials(proxy);

    const outcomes = await askInWaves(target.host, 4, 2);

    expectEveryRequestCarried(proxy, target, 8, CREDENTIALS);
    expect(outcomes).toEqual(Array.from({ length: 8 }, () => OK));
  });

  test('requests with a body carry the credentials, and the body arrives intact', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy({ credentials: CREDENTIALS });
    process.env.HTTP_PROXY = withCredentials(proxy);
    const api = generateAmApi({
      resource: {},
      requiredScopes: [],
      anonymous: true,
      state: stateFor(target.host),
    });
    const send = (call: Promise<unknown>) =>
      outcome(call.then((r: any) => r.data));

    const outcomes = [
      await send(api.get(`${target.host}/json/serverinfo/*`)),
      await send(
        api.post(`${target.host}/json/first?_action=login&realm=%2Falpha`, {
          n: 1,
          text: 'a',
        })
      ),
      await send(api.post(`${target.host}/json/second`, { n: 2, text: 'b' })),
      await send(
        api.get(`${target.host}/json/serverinfo/*?_fields=a,b&q=x%20y`)
      ),
      await send(api.post(`${target.host}/json/third`, { n: 3, text: 'c' })),
    ];

    // what the library asked for, and so what the proxy has to be sent (the
    // whole URL, query included) and has to pass on (the path and the query)
    const lines = [
      'GET /am/json/serverinfo/*',
      'POST /am/json/first?_action=login&realm=%2Falpha',
      'POST /am/json/second',
      'GET /am/json/serverinfo/*?_fields=a,b&q=x%20y',
      'POST /am/json/third',
    ];
    expect(relativeRequests(proxy)).toEqual([]);
    expect(sentToProxy(proxy)).toEqual(
      lines.map((line) => {
        const [method, path] = line.split(' ');
        return {
          target: `${method} ${absolute(target, path)}`,
          authorization: basic(CREDENTIALS),
        };
      })
    );
    expect(target.requests.map((r) => `${r.method} ${r.url}`)).toEqual(lines);
    expect(outcomes).toEqual(Array.from({ length: 5 }, () => OK));
    expect(target.bodies).toEqual([
      '',
      JSON.stringify({ n: 1, text: 'a' }),
      JSON.stringify({ n: 2, text: 'b' }),
      '',
      JSON.stringify({ n: 3, text: 'c' }),
    ]);
  });

  test('a Host header without a port, set by the caller, still gets the port of the target into the request line', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy({
      credentials: CREDENTIALS,
      hosts: { [PROXY_ONLY_NAME]: '127.0.0.1' },
    });
    process.env.HTTP_PROXY = withCredentials(proxy);
    const api = generateAmApi({
      resource: {},
      requiredScopes: [],
      anonymous: true,
      state: stateFor(target.host),
      requestOverride: { headers: { Host: PROXY_ONLY_NAME } },
    });

    const outcomes = [
      await outcome(api.get(`${target.host}/json/serverinfo/*`)),
      await outcome(api.get(`${target.host}/json/serverinfo/*`)),
    ];

    expect(relativeRequests(proxy)).toEqual([]);
    expect(sentToProxy(proxy)).toEqual(
      Array.from({ length: 2 }, () => ({
        target: `GET http://${PROXY_ONLY_NAME}:${target.port}${SERVER_INFO_PATH}`,
        authorization: basic(CREDENTIALS),
      }))
    );
    expect(outcomes).toHaveLength(2);
    expect(outcomes.map((o) => 'data' in o)).toEqual([true, true]);
  });

  test('each request of an HTTP target through a proxy opens its own connection to the proxy', async () => {
    // This is the rule that fixes lib#985 and its price: the connections of the
    // agents made for the proxies are not kept alive. Not a promise about HTTP
    // targets that go straight to the target, nor about HTTPS targets: see below.
    const target = await startTarget('http');
    const proxy = await startProxy({ credentials: CREDENTIALS });
    process.env.HTTP_PROXY = withCredentials(proxy);

    await askSequentially(target.host, 6);

    expect(proxy.connections).toBe(6);
    expect(proxy.forwards).toHaveLength(6);
  });

  test('a proxy switched between requests gets its own credentials on each request', async () => {
    const target = await startTarget('http');
    const proxyA = await startProxy({ credentials: 'userA:made-up-pass-a' });
    const proxyB = await startProxy({ credentials: 'userB:made-up-pass-b' });
    const outcomes = [];

    for (const proxy of [proxyA, proxyA, proxyB, proxyB, proxyA, proxyA]) {
      process.env.HTTP_PROXY = withCredentials(
        proxy,
        proxy === proxyA ? 'userA:made-up-pass-a' : 'userB:made-up-pass-b'
      );
      outcomes.push(await outcome(ask(target.host)));
    }

    expectEveryRequestCarried(proxyA, target, 4, 'userA:made-up-pass-a');
    expectEveryRequestCarried(proxyB, target, 2, 'userB:made-up-pass-b');
    expect(outcomes).toEqual(Array.from({ length: 6 }, () => OK));
  });

  test('the proxy variables are read for each request: through the proxy, straight to the target, through the proxy again', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy({ credentials: CREDENTIALS });
    const outcomes = [];

    for (const viaProxy of [true, true, false, false, true, true]) {
      if (viaProxy) process.env.HTTP_PROXY = withCredentials(proxy);
      else delete process.env.HTTP_PROXY;
      outcomes.push(await outcome(ask(target.host)));
    }

    expectEveryRequestCarried(proxy, target, 4, CREDENTIALS);
    expect(outcomes).toEqual(Array.from({ length: 6 }, () => OK));
    // the target saw all six, two of them straight from the library
    expect(target.requests).toHaveLength(6);
  });

  test('a proxy that wants credentials and is given none answers 407 to every request, and nothing more is sent', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy({ credentials: CREDENTIALS });
    process.env.HTTP_PROXY = proxy.url;

    const outcomes = await askSequentially(target.host, 3);

    expect(relativeRequests(proxy)).toEqual([]);
    expect(sentToProxy(proxy)).toEqual(
      Array.from({ length: 3 }, () => ({
        target: `GET ${absolute(target)}`,
        authorization: undefined,
      }))
    );
    expect(outcomes).toEqual(
      Array.from({ length: 3 }, () => ({ failed: 'status 407' }))
    );
    expect(target.requests).toEqual([]);
  });

  describe('what does not go through the proxy, or does not need it, keeps its connection', () => {
    test('a target named in NO_PROXY is reached straight, and over one connection', async () => {
      const target = await startTarget('http');
      const proxy = await startProxy({ credentials: CREDENTIALS });
      process.env.HTTP_PROXY = withCredentials(proxy);
      process.env.NO_PROXY = target.hostPort;

      const outcomes = await askSequentially(target.host, 6);

      expectDirect(proxy, target, 6);
      expect(proxy.connections).toBe(0);
      expect(target.connections).toBe(1);
      expect(target.requests.map((r) => r.url)).toEqual(
        Array.from({ length: 6 }, () => SERVER_INFO_PATH)
      );
      expect(outcomes).toEqual(Array.from({ length: 6 }, () => OK));
    });

    test('without any proxy variable the target is reached over one connection', async () => {
      const target = await startTarget('http');
      const proxy = await startProxy();

      const outcomes = await askSequentially(target.host, 6);

      expectDirect(proxy, target, 6);
      expect(target.connections).toBe(1);
      expect(outcomes).toEqual(Array.from({ length: 6 }, () => OK));
    });

    test('two targets, one named in NO_PROXY, in turn: the one is straight and kept alive, the other carries the credentials each time', async () => {
      const straight = await startTarget('http');
      const proxied = await startTarget('http');
      const proxy = await startProxy({ credentials: CREDENTIALS });
      process.env.HTTP_PROXY = withCredentials(proxy);
      process.env.NO_PROXY = straight.hostPort;
      const outcomes = [];

      for (let i = 0; i < 4; i++) {
        outcomes.push(await outcome(ask(straight.host)));
        outcomes.push(await outcome(ask(proxied.host)));
      }

      expectEveryRequestCarried(proxy, proxied, 4, CREDENTIALS);
      expect(straight.requests).toHaveLength(4);
      expect(straight.connections).toBe(1);
      expect(outcomes).toEqual(Array.from({ length: 8 }, () => OK));
    });

    test('with FRODO_NO_KEEPALIVE=1 a target reached straight gets a connection per request, as before', async () => {
      const target = await startTarget('http');
      process.env.FRODO_NO_KEEPALIVE = '1';
      const askAfresh = await importLibraryAfresh();

      for (let i = 0; i < 4; i++) await askAfresh(target.host);

      expect(target.requests).toHaveLength(4);
      expect(target.connections).toBe(4);
    });

    test('with FRODO_NO_KEEPALIVE=1 five requests through a proxy all carry the credentials, as before', async () => {
      const target = await startTarget('http');
      const proxy = await startProxy({ credentials: CREDENTIALS });
      process.env.HTTP_PROXY = withCredentials(proxy);
      process.env.FRODO_NO_KEEPALIVE = '1';
      const askAfresh = await importLibraryAfresh();
      const outcomes = [];

      for (let i = 0; i < 5; i++) {
        outcomes.push(await outcome(askAfresh(target.host)));
      }

      expectEveryRequestCarried(proxy, target, 5, CREDENTIALS);
      expect(proxy.connections).toBe(5);
      expect(outcomes).toEqual(Array.from({ length: 5 }, () => OK));
    });

    test.each([2, 6])(
      '%i sequential requests to an HTTPS target through the proxy use one CONNECT tunnel',
      async (count) => {
        const target = await startTarget('https', tls);
        const proxy = await startProxy({ credentials: CREDENTIALS });
        process.env.HTTPS_PROXY = withCredentials(proxy);

        const outcomes = await askSequentially(target.host, count);

        expect(outcomes).toEqual(Array.from({ length: count }, () => OK));
        expect(proxy.connects.map((c) => c.url)).toEqual([target.hostPort]);
        expect(proxy.connects[0].headers['proxy-authorization']).toBe(
          basic(CREDENTIALS)
        );
        expect(proxy.connections).toBe(1);
        expect(target.requests).toHaveLength(count);
        expect(target.connections).toBe(1);
        expect(proxy.forwards).toEqual([]);
        expect(proxy.relative).toEqual([]);
      }
    );

    test('requests to an HTTPS target made at the same time reuse the tunnels of the waves before', async () => {
      const target = await startTarget('https', tls);
      const proxy = await startProxy();
      process.env.HTTPS_PROXY = proxy.url;

      // two waves open the tunnels they need (a wave may find some of the
      // sockets of the one before still busy), the next two need no new one
      const warmUp = await askInWaves(target.host, 4, 2);
      const tunnels = proxy.connects.length;
      const later = await askInWaves(target.host, 4, 2);

      expect([...warmUp, ...later]).toEqual(
        Array.from({ length: 16 }, () => OK)
      );
      expect(target.requests).toHaveLength(16);
      expect(tunnels).toBeGreaterThanOrEqual(4);
      expect(tunnels).toBeLessThanOrEqual(8);
      expect(proxy.connects).toHaveLength(tunnels);
      expect(proxy.connections).toBe(tunnels);
      expect(target.connections).toBe(tunnels);
    });

    test('an HTTP target and an HTTPS target through the same proxy, in turn: the HTTP target carries the credentials each time, the HTTPS target keeps its tunnel', async () => {
      const plain = await startTarget('http');
      const secure = await startTarget('https', tls);
      const proxy = await startProxy({ credentials: CREDENTIALS });
      process.env.HTTP_PROXY = withCredentials(proxy);
      process.env.HTTPS_PROXY = withCredentials(proxy);
      const outcomes = [];

      for (let i = 0; i < 4; i++) {
        outcomes.push(await outcome(ask(plain.host)));
        outcomes.push(await outcome(ask(secure.host)));
      }

      expectEveryRequestCarried(proxy, plain, 4, CREDENTIALS);
      expect(proxy.connects.map((c) => c.url)).toEqual([secure.hostPort]);
      expect(secure.requests).toHaveLength(4);
      expect(secure.connections).toBe(1);
      expect(outcomes).toEqual(Array.from({ length: 8 }, () => OK));
    });
  });

  test('the proxy password is not logged or put in an error message, by the library or by the failed requests', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy({ credentials: CREDENTIALS });
    process.env.HTTP_PROXY = `http://user:made-up-wrong-pass@127.0.0.1:${proxy.port}`;
    const written: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
      (name) =>
        jest.spyOn(console, name).mockImplementation((...args: unknown[]) => {
          written.push(args.map(String).join(' '));
        })
    );
    const stdout = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk: any) => {
        written.push(String(chunk));
        return true;
      });
    const stderr = jest
      .spyOn(process.stderr, 'write')
      .mockImplementation((chunk: any) => {
        written.push(String(chunk));
        return true;
      });
    let messages: string[];
    try {
      const errors = [
        await failureOf(ask(target.host)),
        await failureOf(ask(target.host)),
      ];
      messages = errors.flatMap((error) => [
        error.message,
        new FrodoError('Error getting server info', error).getCombinedMessage(),
      ]);
    } finally {
      [...spies, stdout, stderr].forEach((spy) => spy.mockRestore());
    }

    expect(messages).toHaveLength(4);
    for (const text of [...messages, ...written]) {
      expect(text).not.toContain('made-up-wrong-pass');
      expect(text).not.toContain(
        Buffer.from('user:made-up-wrong-pass').toString('base64')
      );
    }
    expect(proxy.forwards).toHaveLength(2);
    expect(messages[1]).toContain('Status: 407');
  });
});

describe('BaseApi shares its agents between request instances', () => {
  // A tunnel is kept in the pool of an agent. An agent made per call would
  // open a tunnel per call, whatever the keep-alive option says.
  const requestFor = (allowInsecureConnection: boolean) =>
    generateAmApi({
      resource: {},
      requiredScopes: [],
      state: stateFor('http://127.0.0.1:1/am', allowInsecureConnection),
    });

  test('the HTTP agent, and the HTTPS agent of each certificate mode, are created once', () => {
    const [insecure1, insecure2] = [requestFor(true), requestFor(true)];
    const [secure1, secure2] = [requestFor(false), requestFor(false)];

    expect(insecure1.defaults.httpAgent).toBeDefined();
    expect(insecure1.defaults.httpAgent).toBe(insecure2.defaults.httpAgent);
    expect(insecure1.defaults.httpAgent).toBe(secure1.defaults.httpAgent);
    expect(insecure1.defaults.httpsAgent).toBeDefined();
    expect(insecure1.defaults.httpsAgent).toBe(insecure2.defaults.httpsAgent);
    expect(secure1.defaults.httpsAgent).toBeDefined();
    expect(secure1.defaults.httpsAgent).toBe(secure2.defaults.httpsAgent);
    // the agent that accepts any certificate is never handed to a request that does not allow that
    expect(secure1.defaults.httpsAgent).not.toBe(insecure1.defaults.httpsAgent);
  });

  test('axios is told not to apply the proxy variables itself', () => {
    expect(requestFor(true).defaults.proxy).toBe(false);
  });
});

describe('BaseApi reads the proxy variables when it sends a request', () => {
  test('variables set after the agents were created apply to the next request, and unsetting them makes it direct', async () => {
    const target = await startTarget('https', tls);
    const proxyA = await startProxy();
    const proxyB = await startProxy();

    // 1: the agents are created by this request, which has no proxy
    await ask(target.host);
    expectDirect(proxyA, target, 1);

    // 2: set now, used by the next request
    process.env.HTTPS_PROXY = proxyA.url;
    await ask(target.host);
    expect(proxyA.connects.map((c) => c.url)).toEqual([target.hostPort]);
    expect(proxyA.tunnelBytes).toBeGreaterThan(0);
    expect(target.requests).toHaveLength(2);

    // 3: unset, and the next request is direct again, not through a kept tunnel
    delete process.env.HTTPS_PROXY;
    const carried = proxyA.tunnelBytes;
    await ask(target.host);
    expect(proxyA.tunnelBytes).toBe(carried);
    expect(proxyA.connects).toHaveLength(1);
    expect(target.requests).toHaveLength(3);

    // 4: another proxy, and the next request goes through that one
    process.env.HTTPS_PROXY = proxyB.url;
    await ask(target.host);
    expect(proxyB.connects.map((c) => c.url)).toEqual([target.hostPort]);
    expect(proxyA.connects).toHaveLength(1);
    expect(target.requests).toHaveLength(4);

    // 5: NO_PROXY set now excludes the target from the next request
    process.env.NO_PROXY = '127.0.0.1';
    const carriedB = proxyB.tunnelBytes;
    await ask(target.host);
    expect(proxyB.tunnelBytes).toBe(carriedB);
    expect(proxyB.connects).toHaveLength(1);
    expect(target.requests).toHaveLength(5);
  });

  test('the same holds for HTTP requests and HTTP_PROXY', async () => {
    const target = await startTarget('http');
    const proxy = await startProxy();

    await ask(target.host);
    expectDirect(proxy, target, 1);

    process.env.HTTP_PROXY = proxy.url;
    await ask(target.host);
    expect(proxy.forwards).toHaveLength(1);

    delete process.env.HTTP_PROXY;
    await ask(target.host);
    expect(proxy.forwards).toHaveLength(1);
    expect(target.requests).toHaveLength(3);
  });
});

/*
 * The live probe (BaseApi.proxy.live.test.ts) must not fail a pull request
 * because the tenant is down, and must not pass when the proxy is broken. It
 * sends the request without the proxy first, and sends it through the proxy
 * only if the tenant answered 2xx. The decision and the order are pinned here
 * with answers made up in the test, because the probe itself needs a tenant.
 */
describe('the live probe decides from the direct answer whether it can say anything about the proxy', () => {
  /** An error as axios rejects a non-2xx answer: with the answer attached. */
  const answered = (status: number) => ({
    error: Object.assign(
      new Error(`Request failed with status code ${status}`),
      {
        response: { status },
      }
    ),
  });
  /** An error of a request that got no answer. */
  const unanswered = (code: string, message: string) => ({
    error: Object.assign(new Error(message), { code }),
  });

  test.each([200, 201, 204, 299])('a %i answer runs the probe', (status) => {
    expect(proxyProbeVerdict({ status })).toEqual({ run: true });
  });

  test.each([500, 502, 503, 504, 429, 408, 404, 403, 401, 400, 301])(
    'a %i answer skips the probe, and the reason names the status',
    (status) => {
      expect(proxyProbeVerdict(answered(status))).toEqual({
        run: false,
        reason: `status ${status}`,
      });
      expect(proxyProbeVerdict({ status })).toEqual({
        run: false,
        reason: `status ${status}`,
      });
    }
  );

  test.each([
    ['ECONNABORTED', 'timeout of 30000ms exceeded'],
    ['ETIMEDOUT', 'connect ETIMEDOUT 203.0.113.7:443'],
    ['ECONNREFUSED', 'connect ECONNREFUSED 203.0.113.7:443'],
    ['ECONNRESET', 'socket hang up'],
    ['ENOTFOUND', 'getaddrinfo ENOTFOUND tenant.example'],
    ['EAI_AGAIN', 'getaddrinfo EAI_AGAIN tenant.example'],
  ])(
    'no answer (%s) skips the probe, and the reason names the error',
    (code, message) => {
      expect(proxyProbeVerdict(unanswered(code, message))).toEqual({
        run: false,
        reason: `no answer, ${code}`,
      });
    }
  );

  test('an error without a code or an answer skips the probe and is named by its message', () => {
    expect(proxyProbeVerdict({ error: new Error('boom') })).toEqual({
      run: false,
      reason: 'no answer, boom',
    });
    expect(proxyProbeVerdict({ error: undefined })).toMatchObject({
      run: false,
    });
  });

  /** Runs the probe with answers made up, and tells what it did. */
  async function probe(
    direct: 'ok' | { error: unknown },
    proxied: 'ok' | Error
  ) {
    const calls: string[] = [];
    const announced: string[] = [];
    const result = await runProxyProbe({
      askDirect: async () => {
        calls.push('direct');
        if (direct !== 'ok') throw direct.error;
      },
      askThroughProxy: async () => {
        calls.push('proxy');
        if (proxied !== 'ok') throw proxied;
      },
      announce: (message) => announced.push(message),
    }).then(
      (outcome) => ({ outcome }),
      (error) => ({ error })
    );
    return { calls, announced, ...result };
  }

  test('a tenant that answers directly: the request through the proxy is sent after it, and nothing is announced', async () => {
    const run = await probe('ok', 'ok');
    expect(run).toEqual({
      outcome: 'ran',
      calls: ['direct', 'proxy'],
      announced: [],
    });
  });

  test('a tenant that answers directly and a proxy that fails: the probe fails with the error of the request through the proxy', async () => {
    const failure = new Error('the proxy is broken');
    const run = await probe('ok', failure);
    expect(run.error).toBe(failure);
    expect(run.calls).toEqual(['direct', 'proxy']);
    expect(run.announced).toEqual([]);
  });

  test.each([
    ['a 502', answered(502).error, 'status 502'],
    ['a 503', answered(503).error, 'status 503'],
    ['a 429', answered(429).error, 'status 429'],
    ['a timeout', unanswered('ECONNABORTED', 'timeout').error, 'ECONNABORTED'],
    [
      'a refused connection',
      unanswered('ECONNREFUSED', 'no').error,
      'ECONNREFUSED',
    ],
    ['a DNS error', unanswered('ENOTFOUND', 'no').error, 'ENOTFOUND'],
  ])(
    'a tenant that answers %s directly: the probe does not send the request through the proxy, does not fail, and says so',
    async (_name, error, reason) => {
      // a proxy that would fail the request shows that it was not asked
      const run = await probe({ error }, new Error('must not be asked'));
      expect(run.error).toBeUndefined();
      expect(run.outcome).toBe('skipped');
      expect(run.calls).toEqual(['direct']);
      expect(run.announced).toHaveLength(1);
      expect(run.announced[0]).toContain(reason);
      expect(run.announced[0]).toContain('proxy probe');
      expect(run.announced[0]).toContain('not run');
    }
  );
});

/*
 * The jest setup file is the reason the other suites with real sockets pass
 * behind a proxy. Run it in a process of its own, with the variables a
 * corporate machine has, instead of trusting that the tests of this run saw
 * a clean environment (they would also see one if this run had none to hide).
 */
describe('the jest setup file test/jest-no-ambient-proxy.setup.js', () => {
  const SETUP = path.join(ROOT, 'test', 'jest-no-ambient-proxy.setup.js');
  const AMBIENT: Record<string, string> = {
    HTTP_PROXY: 'http://upper-http.corp.example:3128',
    http_proxy: 'http://lower-http.corp.example:3128',
    HTTPS_PROXY: 'http://upper-https.corp.example:3128',
    https_proxy: 'http://lower-https.corp.example:3128',
    ALL_PROXY: 'socks5://upper-all.corp.example:1080',
    all_proxy: 'socks5://lower-all.corp.example:1080',
    NO_PROXY: 'corp.example',
    no_proxy: 'lower.corp.example',
    npm_config_proxy: 'http://npm.corp.example:3128',
    npm_config_http_proxy: 'http://npm-http.corp.example:3128',
    npm_config_https_proxy: 'http://npm-https.corp.example:3128',
    npm_config_no_proxy: 'npm.corp.example',
  };

  function runSetup(env: Record<string, string>) {
    const run = spawnSync(
      process.execPath,
      [
        '-e',
        `require(${JSON.stringify(SETUP)}); process.stdout.write(JSON.stringify(process.env));`,
      ],
      { env, encoding: 'utf8' }
    );
    expect(run.status).toBe(0);
    return JSON.parse(run.stdout) as Record<string, string | undefined>;
  }

  test('removes every proxy variable, in either case, and the npm_config_ ones', () => {
    const after = runSetup({ ...AMBIENT, OTHER_SETTING: 'kept' });
    for (const name of Object.keys(AMBIENT)) {
      if (name === 'NO_PROXY') continue;
      expect({ name, value: after[name] }).toEqual({ name, value: undefined });
    }
    expect(after.OTHER_SETTING).toBe('kept');
  });

  test('exempts the loopback interface from proxying, whatever NO_PROXY was', () => {
    const after = runSetup(AMBIENT);
    expect(after.NO_PROXY).toBe('127.0.0.1,localhost,::1');
    expect(after.no_proxy).toBeUndefined();
  });

  test('keeps what it removed for the live probe, and only what was set', () => {
    const after = runSetup(AMBIENT);
    expect(JSON.parse(after.FRODO_TEST_AMBIENT_PROXY as string)).toEqual(
      AMBIENT
    );
    const none = runSetup({ HTTPS_PROXY: 'http://only.corp.example:3128' });
    expect(JSON.parse(none.FRODO_TEST_AMBIENT_PROXY as string)).toEqual({
      HTTPS_PROXY: 'http://only.corp.example:3128',
    });
  });

  test('is wired into jest.config.js as a setup file', () => {
    const config = fs.readFileSync(path.join(ROOT, 'jest.config.js'), 'utf8');
    expect(config).toMatch(
      /setupFiles:\s*\['<rootDir>\/test\/jest-no-ambient-proxy\.setup\.js'\]/
    );
  });
});

/*
 * The proxy set is the file list of the `test:proxy` script. CI runs that
 * script against a real proxy, so a list that quietly shrank (a renamed file,
 * a deleted one, a path that no longer matches) would leave proxy support
 * guarded by nothing. jest ignores a name that matches no file.
 */
describe('the test:proxy script of package.json', () => {
  const REQUIRED = [
    'src/api/BaseApi.proxy.test.ts',
    'src/api/BaseApi.proxyFailure.test.ts',
    'src/api/BaseApi.expiredCert.test.ts',
    'src/api/BaseApi.agentConfig.unit.test.ts',
    'src/api/BaseApi.connectionReuse.test.ts',
    'src/api/BaseApi.proxy.live.test.ts',
    'src/api/BaseApi.proxyTunnelHandshake.test.ts',
    'src/utils/ProxyAgentUtils.tunnelHandshake.unit.test.ts',
    'src/api/BaseApi.requirePqc.unit.test.ts',
  ];
  const scripts = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')
  ).scripts as Record<string, string>;
  const named = (scripts['test:proxy'] ?? '')
    .split(/\s+/)
    .filter((word) => word.endsWith('.test.ts'));

  test('names every file of the proxy set', () => {
    expect(named).toEqual(expect.arrayContaining(REQUIRED));
    expect(named.length).toBeGreaterThanOrEqual(REQUIRED.length);
  });

  test('names only files that exist', () => {
    expect(
      named.filter((file) => !fs.existsSync(path.join(ROOT, file)))
    ).toEqual([]);
  });

  test('names each file once, by path', () => {
    expect(new Set(named).size).toBe(named.length);
    expect(scripts['test:proxy']).toContain('--runTestsByPath');
  });

  test('runs jest with the command and the flags of test:only', () => {
    expect(scripts['test:only']).toContain('--experimental-vm-modules');
    expect(scripts['test:proxy'].startsWith(`${scripts['test:only']} `)).toBe(
      true
    );
  });
});

/*
 * The live probe is skipped without a tenant, so nothing runs its flow here.
 * Pin the three things that make it worth running: the direct request comes
 * first and has no proxy variable, the decision is the function tested above,
 * and the negative control does not depend on that decision.
 */
describe('the live probe file', () => {
  const live = fs.readFileSync(
    path.join(ROOT, 'src/api/BaseApi.proxy.live.test.ts'),
    'utf8'
  );

  test('runs its request through runProxyProbe, with a direct request that has no proxy variable', () => {
    expect(live).toContain(
      "import { runProxyProbe } from '../test/utils/ProxyProbe';"
    );
    expect(live).toMatch(
      /await runProxyProbe\(\{\s+askDirect: async \(\) => \{[\s\S]*?delete process\.env\[name\][\s\S]*?\},\s+askThroughProxy: async \(\) => \{[\s\S]*?\},\s+announce,\s+\}\);/
    );
  });

  test('tells that it did not run in a way `jest --silent` does not hide', () => {
    expect(live).toContain('console.warn(message)');
    expect(live).toContain('process.stderr.write(`::warning');
  });

  test('keeps the negative control outside the decision, with the dead proxy in both case forms', () => {
    const control = live.slice(live.indexOf("test('negative control"));
    expect(control.length).toBeGreaterThan(0);
    expect(control).toContain('process.env.HTTPS_PROXY = DEAD_PROXY;');
    expect(control).toContain('process.env.https_proxy = DEAD_PROXY;');
    expect(control).not.toContain('runProxyProbe');
  });

  test('still fails, not skips, when the tenant or the proxy is not configured', () => {
    expect(live).toMatch(/if \(missing\.length\) \{\s+throw new Error\(/);
  });
});
