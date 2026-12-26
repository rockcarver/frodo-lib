/**
 * The requirement for post-quantum TLS (`state.setRequirePqc(true)`,
 * `FRODO_REQUIRE_PQC`) against local servers that offer one thing only: the
 * hybrid group, classical groups, or TLS 1.2.
 *
 * The hybrid group takes OpenSSL 3.5 (Node.js 22.20, 24.5 or 26). On an older
 * runtime the tests that need it are skipped, and the tests of the refusal run
 * in their place.
 */
import { execFile } from 'child_process';
import { webcrypto } from 'crypto';
import { writeFileSync } from 'fs';
import http from 'http';
import https from 'https';
import net, { AddressInfo } from 'net';
import os from 'os';
import { join, resolve } from 'path';
import 'reflect-metadata';
import tls from 'tls';
import { pathToFileURL } from 'url';
import {
  BasicConstraintsExtension,
  GeneralName,
  KeyUsageFlags,
  KeyUsagesExtension,
  SubjectAlternativeNameExtension,
  X509CertificateGenerator,
} from '@peculiar/x509';
import { isolatedChildEnv } from '../../test/support/runWorkers';
import { frodo } from '../lib/FrodoLib';
import { FrodoError } from '../ops/FrodoError';
import StateImpl, { State } from '../shared/State';
import {
  assertPqcRuntime,
  enforcePqcRequirement,
  isPqcRuntime,
} from '../utils/PqcUtils';
import { generateAmApi } from './BaseApi';

const capable = isPqcRuntime();
const describeCapable = capable ? describe : describe.skip;
const describeIncapable = capable ? describe.skip : describe;
// Node.js 26 names the hybrid group of a connection; older releases name none
const namesHybridGroup = Number(process.versions.node.split('.')[0]) >= 26;

type Kind = 'hybrid' | 'classical' | 'tls12' | 'dhe' | 'open';

const SERVER_OPTIONS: Record<Kind, https.ServerOptions> = {
  hybrid: { ecdhCurve: 'X25519MLKEM768', minVersion: 'TLSv1.3' },
  classical: { ecdhCurve: 'X25519:P-256:P-384', minVersion: 'TLSv1.3' },
  tls12: { maxVersion: 'TLSv1.2' },
  // TLS 1.2 with a key exchange that the list of groups says nothing about:
  // only the minimum version keeps a connection from it
  dhe: {
    maxVersion: 'TLSv1.2',
    ciphers: 'DHE-RSA-AES256-GCM-SHA384',
    dhparam: 'auto',
  },
  open: {},
};

/** A self-signed certificate for 127.0.0.1 and localhost, and its key. */
async function createCertificate(
  type: 'ec' | 'rsa' = 'ec'
): Promise<{ key: string; cert: string }> {
  const algorithm =
    type === 'ec'
      ? { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' }
      : {
          name: 'RSASSA-PKCS1-v1_5',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        };
  const keys = await webcrypto.subtle.generateKey(algorithm, true, [
    'sign',
    'verify',
  ]);
  const certificate = await X509CertificateGenerator.createSelfSigned({
    serialNumber: '01',
    name: 'CN=localhost',
    notBefore: new Date(Date.now() - 60 * 60 * 1000),
    notAfter: new Date(Date.now() + 24 * 60 * 60 * 1000),
    keys,
    signingAlgorithm: algorithm,
    extensions: [
      new SubjectAlternativeNameExtension([
        new GeneralName('dns', 'localhost'),
        new GeneralName('ip', '127.0.0.1'),
      ]),
      new BasicConstraintsExtension(true, undefined, true),
      new KeyUsagesExtension(
        KeyUsageFlags.digitalSignature | KeyUsageFlags.keyCertSign,
        true
      ),
    ],
  });
  const pkcs8 = Buffer.from(
    await webcrypto.subtle.exportKey('pkcs8', keys.privateKey)
  );
  return {
    key: `-----BEGIN PRIVATE KEY-----\n${pkcs8.toString('base64')}\n-----END PRIVATE KEY-----\n`,
    cert: certificate.toString('pem'),
  };
}

function listen(server: net.Server): Promise<number> {
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve((server.address() as AddressInfo).port)
    )
  );
}

/** A proxy that tunnels CONNECT requests; with a certificate, one that is reached over TLS. */
function createProxy(options?: https.ServerOptions): {
  server: http.Server;
  tunnels: string[];
} {
  const tunnels: string[] = [];
  const server = options ? https.createServer(options) : http.createServer();
  server.on('connect', (req, client, head) => {
    tunnels.push(req.url);
    const [host, port] = req.url.split(':');
    const upstream = net.connect(Number(port), host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  return { server: server as http.Server, tunnels };
}

/** A SOCKS5 proxy without authentication that tunnels CONNECT requests to IPv4 addresses and host names. */
function createSocksProxy(): { server: net.Server; tunnels: string[] } {
  const tunnels: string[] = [];
  const server = net.createServer((client) => {
    client.on('error', () => client.destroy());
    // the greeting: the methods of the client, answered with "no authentication"
    client.once('data', () => {
      // the request: 05 01 00, the type of the address, the address, the port
      client.once('data', (request) => {
        const host =
          request[3] === 1
            ? request.subarray(4, 8).join('.')
            : request.subarray(5, 5 + request[4]).toString();
        const port = request.readUInt16BE(request.length - 2);
        tunnels.push(`${host}:${port}`);
        const upstream = net.connect(port, host, () => {
          client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          upstream.pipe(client);
          client.pipe(upstream);
        });
        upstream.on('error', () => client.destroy());
        client.on('error', () => upstream.destroy());
      });
      client.write(Buffer.from([5, 0]));
    });
  });
  return { server, tunnels };
}

let certificate: { key: string; cert: string };
let rsaCertificate: { key: string; cert: string };
const servers = {} as Record<Kind, https.Server>;
const urls = {} as Record<Kind, string>;
const requests = {} as Record<Kind, number>;
let previousCertificates: string[];
const sockets = new Set<net.Socket>();

function track(server: net.Server): void {
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
}

beforeAll(async () => {
  certificate = await createCertificate();
  rsaCertificate = await createCertificate('rsa');
  const kinds: Kind[] = capable
    ? ['hybrid', 'classical', 'tls12', 'dhe', 'open']
    : ['classical', 'tls12', 'dhe', 'open'];
  for (const kind of kinds) {
    servers[kind] = https.createServer(
      {
        ...(kind === 'dhe' ? rsaCertificate : certificate),
        ...SERVER_OPTIONS[kind],
      },
      (req, res) => {
        requests[kind] += 1;
        if (req.url === '/redirect-to-plain-http') {
          res.writeHead(302, { Location: 'http://tenant.invalid/am' });
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ kind }));
      }
    );
    track(servers[kind]);
    urls[kind] = `https://127.0.0.1:${await listen(servers[kind])}`;
  }
  // trust the certificate, as a public authority would be: a requirement for
  // post-quantum TLS does not do without the check of the certificate
  if (capable) {
    previousCertificates = tls.getCACertificates('default');
    trustTestCertificates();
  }
});

afterAll(async () => {
  if (previousCertificates) {
    tls.setDefaultCACertificates(previousCertificates);
  }
  for (const socket of sockets) socket.destroy();
  await Promise.all(
    Object.values(servers).map(
      (server) => new Promise((resolve) => server.close(resolve))
    )
  );
});

function trustTestCertificates(): void {
  tls.setDefaultCACertificates([
    ...previousCertificates,
    certificate.cert,
    rsaCertificate.cert,
  ]);
}

const savedEnv: Record<string, string | undefined> = {};
const ENV = [
  'FRODO_REQUIRE_PQC',
  'HTTPS_PROXY',
  'https_proxy',
  'HTTP_PROXY',
  'http_proxy',
  'NO_PROXY',
  'no_proxy',
  'NODE_TLS_REJECT_UNAUTHORIZED',
];
let defaults: { ecdhCurve: string; minVersion: string };

beforeEach(() => {
  for (const name of ENV) savedEnv[name] = process.env[name];
  delete process.env.FRODO_REQUIRE_PQC;
  delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  defaults = {
    ecdhCurve: tls.DEFAULT_ECDH_CURVE,
    minVersion: tls.DEFAULT_MIN_VERSION,
  };
  for (const kind of Object.keys(SERVER_OPTIONS) as Kind[]) requests[kind] = 0;
});

afterEach(() => {
  for (const name of ENV) {
    if (savedEnv[name] === undefined) delete process.env[name];
    else process.env[name] = savedEnv[name];
  }
  StateImpl({}).setRequirePqc(false);
  // no test leaves its settings behind for the next file of the worker
  expect({
    ecdhCurve: tls.DEFAULT_ECDH_CURVE,
    minVersion: tls.DEFAULT_MIN_VERSION,
  }).toEqual(defaults);
});

function newState(requirePqc: boolean, insecure = false): State {
  const state = StateImpl({});
  state.setRequirePqc(requirePqc);
  state.setAllowInsecureConnection(insecure);
  return state;
}

function api(state: State, baseURL: string) {
  return generateAmApi({
    resource: {},
    requestOverride: { baseURL, timeout: 10000 },
    requiredScopes: [],
    anonymous: true,
    state,
  });
}

/** The answer of a request, or the `FrodoError` that a module of the library makes of its failure. */
async function get(
  state: State,
  url: string,
  path = '/'
): Promise<{ kind?: Kind; error?: FrodoError }> {
  try {
    return (await api(state, url).get(path)).data;
  } catch (error) {
    return { error: new FrodoError('Error reading it', error as Error) };
  }
}

/** The code of the condition under the error of a module. */
const codeOf = (error: FrodoError) =>
  (error.originalErrors[0] as FrodoError).code;

function useProxy(url: string): void {
  process.env.HTTPS_PROXY = url;
  delete process.env.https_proxy;
  process.env.NO_PROXY = '';
  delete process.env.no_proxy;
}

describe('without the requirement', () => {
  it('connects to whatever the server offers, as before', async () => {
    const state = newState(false, true);
    for (const kind of Object.keys(servers) as Kind[]) {
      expect(await get(state, urls[kind])).toEqual({ kind });
    }
  });
});

describeCapable('with the requirement', () => {
  it('connects to a server that offers only the hybrid group', async () => {
    expect(await get(newState(true), urls.hybrid)).toEqual({ kind: 'hybrid' });
  });

  it.each(['classical', 'tls12', 'dhe'] as Kind[])(
    'refuses a server that offers only %s, although a connection without the requirement is open',
    async (kind) => {
      expect(await get(newState(false), urls[kind])).toEqual({ kind });
      requests[kind] = 0;

      const { error } = await get(newState(true), urls[kind]);

      expect(codeOf(error)).toBe('PQC_HANDSHAKE_FAILED');
      expect(error.getCombinedMessage()).toContain(
        'only TLS 1.3 with the key exchange group X25519MLKEM768 was offered'
      );
      // the failure of the request is under it
      expect(error.getCombinedMessage()).toContain('EPROTO');
      expect(JSON.stringify(error)).toContain('PQC_HANDSHAKE_FAILED');
      expect(requests[kind]).toBe(0);
    }
  );

  it('keeps checking the certificate of the server', async () => {
    tls.setDefaultCACertificates(previousCertificates);
    try {
      // a new pool: the certificate of an open connection was checked already
      const other = https.createServer(
        { ...(await createCertificate()), ...SERVER_OPTIONS.hybrid },
        (_req, res) => res.end()
      );
      track(other);
      const url = `https://127.0.0.1:${await listen(other)}`;
      const { error } = await get(newState(true), url);
      await new Promise((resolve) => other.close(resolve));
      expect(error.getCombinedMessage()).toMatch(/self.signed certificate/i);
    } finally {
      trustTestCertificates();
    }
  });

  it('refuses a connection that allows an insecure certificate, and sends nothing', async () => {
    const { error } = await get(newState(true, true), urls.hybrid);

    expect(error.getCombinedMessage()).toContain(
      'insecure connections are allowed'
    );
    expect(codeOf(error)).toBe('PQC_INSECURE_REFUSED');
    expect(requests.hybrid).toBe(0);
  });

  it('refuses a process that does not check certificates, and sends nothing', async () => {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

    const { error } = await get(newState(true), urls.hybrid);

    expect(codeOf(error)).toBe('PQC_INSECURE_REFUSED');
    expect(requests.hybrid).toBe(0);
  });

  it('holds an axios instance that was made before it, with an agent of its own', async () => {
    const state = newState(false);
    const request = generateAmApi({
      resource: {},
      requestOverride: {
        baseURL: urls.classical,
        httpsAgent: new https.Agent({ rejectUnauthorized: false }),
      },
      requiredScopes: [],
      anonymous: true,
      state,
    });

    state.setRequirePqc(true);

    await expect(request.get('/')).rejects.toMatchObject({
      code: 'PQC_HANDSHAKE_FAILED',
    });
    expect(requests.classical).toBe(0);
  });

  describe('through a CONNECT proxy', () => {
    const proxy = createProxy();
    let proxyUrl: string;

    beforeAll(async () => {
      track(proxy.server);
      proxyUrl = `http://127.0.0.1:${await listen(proxy.server)}`;
    });
    afterAll(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => proxy.server.close(resolve));
    });

    it('connects to the hybrid server', async () => {
      useProxy(proxyUrl);
      expect(await get(newState(true), urls.hybrid)).toEqual({
        kind: 'hybrid',
      });
      expect(proxy.tunnels).toContain(new URL(urls.hybrid).host);
    });

    it.each(['classical', 'tls12'] as Kind[])(
      'refuses the server that offers only %s',
      async (kind) => {
        useProxy(proxyUrl);

        const { error } = await get(newState(true), urls[kind]);

        expect(proxy.tunnels).toContain(new URL(urls[kind]).host);
        expect(codeOf(error)).toBe('PQC_HANDSHAKE_FAILED');
        expect(requests[kind]).toBe(0);
      }
    );
  });

  describe('through a SOCKS proxy', () => {
    const proxy = createSocksProxy();
    let proxyUrl: string;

    beforeAll(async () => {
      track(proxy.server);
      proxyUrl = `socks5://127.0.0.1:${await listen(proxy.server)}`;
    });
    afterAll(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => proxy.server.close(resolve));
    });

    it('connects to the hybrid server', async () => {
      useProxy(proxyUrl);

      expect(await get(newState(true), urls.hybrid)).toEqual({
        kind: 'hybrid',
      });
      expect(proxy.tunnels).toContain(new URL(urls.hybrid).host);
    });

    it.each(['classical', 'tls12'] as Kind[])(
      'refuses the server that offers only %s',
      async (kind) => {
        useProxy(proxyUrl);

        const { error } = await get(newState(true), urls[kind]);

        expect(proxy.tunnels).toContain(new URL(urls[kind]).host);
        expect(codeOf(error)).toBe('PQC_HANDSHAKE_FAILED');
        expect(requests[kind]).toBe(0);
      }
    );
  });

  describe('through a proxy that is reached over TLS', () => {
    const made: http.Server[] = [];

    async function tlsProxy(kind: Kind) {
      const proxy = createProxy({ ...certificate, ...SERVER_OPTIONS[kind] });
      track(proxy.server);
      made.push(proxy.server);
      return {
        ...proxy,
        url: `https://localhost:${await listen(proxy.server)}`,
      };
    }
    afterAll(async () => {
      for (const socket of sockets) socket.destroy();
      await Promise.all(
        made.map((server) => new Promise((resolve) => server.close(resolve)))
      );
    });

    it('connects when the proxy takes the hybrid group', async () => {
      const proxy = await tlsProxy('hybrid');
      useProxy(proxy.url);

      expect(await get(newState(true), urls.hybrid)).toEqual({
        kind: 'hybrid',
      });
      expect(proxy.tunnels).toHaveLength(1);
    });

    it('refuses a proxy that takes only classical groups', async () => {
      const proxy = await tlsProxy('classical');
      useProxy(proxy.url);

      const { error } = await get(newState(true), urls.hybrid);

      expect(error).toBeDefined();
      expect(proxy.tunnels).toHaveLength(0);
      expect(requests.hybrid).toBe(0);
    });
  });

  it('holds fetch to it', async () => {
    newState(true);

    expect(await (await fetch(urls.hybrid)).json()).toEqual({
      kind: 'hybrid',
    });
    for (const kind of ['classical', 'tls12'] as Kind[]) {
      await expect(fetch(urls[kind])).rejects.toThrow('fetch failed');
      expect(requests[kind]).toBe(0);
    }
  });
});

describeCapable(
  'FRODO_REQUIRE_PQC in a program that loads the built library',
  () => {
    // the build that `npm run build` leaves; the program is a process of its own,
    // with the certificate of the test servers trusted the way a user adds one
    const library = pathToFileURL(resolve('.', 'dist', 'index.mjs')).href;

    function run(script: string): Promise<string> {
      const trusted = join(os.homedir(), 'trusted.pem');
      writeFileSync(trusted, certificate.cert);
      return new Promise((done, failed) => {
        execFile(
          process.execPath,
          ['--input-type=module', '-e', script],
          {
            env: {
              ...isolatedChildEnv(),
              FRODO_REQUIRE_PQC: 'true',
              NODE_EXTRA_CA_CERTS: trusted,
            },
            timeout: 60000,
          },
          (error, stdout) => (error ? failed(error) : done(stdout.trim()))
        );
      });
    }

    it('holds a fetch of the program to it, before the library makes a request', async () => {
      const output = await run(`
      await import(${JSON.stringify(library)});
      for (const url of ${JSON.stringify([urls.hybrid, urls.classical, urls.tls12])}) {
        try {
          console.log((await (await fetch(url)).json()).kind);
        } catch {
          console.log('refused');
        }
      }
    `);

      expect(output.split('\n')).toEqual(['hybrid', 'refused', 'refused']);
    });
  }
);

describe('plain HTTP while it is required', () => {
  let server: http.Server;
  let url: string;
  let count = 0;

  beforeAll(async () => {
    server = http.createServer((_req, res) => {
      count += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
    track(server);
    url = `http://127.0.0.1:${await listen(server)}`;
  });
  afterAll(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });

  const run = capable ? it : it.skip;

  run('is accepted to an address of this computer', async () => {
    expect(await get(newState(true), url)).toEqual({});
  });

  run(
    'is refused to another computer, before the name is looked up',
    async () => {
      const { error } = await get(newState(true), 'http://tenant.invalid/am');

      expect(codeOf(error)).toBe('PQC_PLAIN_HTTP_REFUSED');
      expect(error.getCombinedMessage()).toContain(
        'http://tenant.invalid is plain HTTP'
      );
    }
  );

  run('is refused through a proxy', async () => {
    process.env.HTTP_PROXY = url;
    delete process.env.http_proxy;
    process.env.NO_PROXY = '';
    delete process.env.no_proxy;
    count = 0;

    const { error } = await get(newState(true), url);

    expect(error.getCombinedMessage()).toContain('is plain HTTP');
    expect(count).toBe(0);
  });

  run('is refused when an HTTPS server redirects to it', async () => {
    const { error } = await get(
      newState(true),
      urls.hybrid,
      '/redirect-to-plain-http'
    );

    expect(requests.hybrid).toBe(1);
    expect(error.getCombinedMessage()).toContain(
      'http://tenant.invalid is plain HTTP'
    );
  });
});

describeCapable('a configuration of the caller', () => {
  /** What a caller could put into the configuration of a request. */
  async function answerTo(override: object, url: string) {
    try {
      const response = await generateAmApi({
        resource: {},
        requestOverride: { baseURL: url, timeout: 10000, ...override },
        requiredScopes: [],
        anonymous: true,
        state: newState(true),
      }).get('/', { headers: { Authorization: 'Bearer made-up' } });
      return { data: response.data };
    } catch (error) {
      return {
        code: (new FrodoError('x', error as Error).originalErrors[0] as any)
          .code,
      };
    }
  }

  let plain: http.Server;
  let port: number;
  let seen: string[] = [];

  beforeAll(async () => {
    plain = http.createServer((req, res) => {
      seen.push(req.url);
      res.end('{}');
    });
    track(plain);
    port = await listen(plain);
  });
  afterAll(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => plain.close(resolve));
  });
  beforeEach(() => {
    seen = [];
  });

  it.each([
    ['the fetch adapter', { adapter: 'fetch' }],
    [
      'an adapter of its own',
      { adapter: async (config) => ({ data: 'sent', status: 200, config }) },
    ],
  ])('%s does not send plain HTTP', async (_what, override) => {
    // a name of this computer that the library does not take for one
    expect(await answerTo(override, `http://localhost.:${port}`)).toEqual({
      code: 'PQC_PLAIN_HTTP_REFUSED',
    });
    expect(seen).toEqual([]);
  });

  it('an agent of its own for http: targets is not used', async () => {
    const httpAgent = new http.Agent();
    // whatever the name, the connection goes to the server of the test
    (httpAgent as any).createConnection = () => net.connect(port, '127.0.0.1');

    expect(await answerTo({ httpAgent }, 'http://tenant.invalid')).toEqual({
      code: 'PQC_PLAIN_HTTP_REFUSED',
    });
    expect(seen).toEqual([]);
  });

  it('the proxy setting of axios is not used: it would send the request to the proxy as it is', async () => {
    const proxy = { protocol: 'http', host: '127.0.0.1', port };

    expect(await answerTo({ proxy }, urls.hybrid)).toEqual({
      data: { kind: 'hybrid' },
    });
    expect(seen).toEqual([]);
  });

  it('HTTP/2 does not go past the check of plain HTTP', async () => {
    expect(await answerTo({ httpVersion: 2 }, 'http://tenant.invalid')).toEqual(
      { code: 'PQC_PLAIN_HTTP_REFUSED' }
    );
  });

  it.each([
    'http://127.0.0.1.example.invalid',
    'http://127.example.invalid',
    'http://localhost.example.invalid',
  ])(
    'a name that only begins like this computer is refused: %s',
    async (url) => {
      expect(await answerTo({}, url)).toEqual({
        code: 'PQC_PLAIN_HTTP_REFUSED',
      });
    }
  );
});

describe('the early refusals', () => {
  // the capability of this runtime is not asked where a probe is given
  const without = () => {
    throw new Error('Failed to set ECDH curve');
  };

  it('a runtime without the group is refused where the requirement is enforced', () => {
    expect(() => enforcePqcRequirement(newState(true), without)).toThrow(
      'has no X25519MLKEM768'
    );
    expect(() => enforcePqcRequirement(newState(false), without)).not.toThrow();
  });

  (namesHybridGroup ? it : it.skip)(
    'Node.js 26 or later can do it, so that the tests of the requirement run there',
    () => {
      expect(capable).toBe(true);
    }
  );

  const run = capable ? it : it.skip;

  run.each([
    ['getTokens', (instance) => instance.login.getTokens()],
    [
      'getTokensInteractive',
      (instance) => instance.login.getTokensInteractive({}),
    ],
    ['getTlsInfo', (instance) => instance.info.getTlsInfo()],
  ])(
    '%s refuses a connection that allows an insecure certificate before it does anything',
    async (_what, call) => {
      newState(true);
      const instance = frodo.createInstance({
        host: `${urls.hybrid}/am`,
        allowInsecureConnection: true,
      });

      const failure: FrodoError = await call(instance).catch((error) => error);

      const code =
        failure.code ?? (failure.originalErrors[0] as FrodoError).code;
      expect(code).toBe('PQC_INSECURE_REFUSED');
      expect(requests.hybrid).toBe(0);
    }
  );
});

describe('the setting', () => {
  it('is off by default', () => {
    expect(StateImpl({}).getRequirePqc()).toBe(false);
  });

  it('holds for every instance, and sets the TLS defaults of the process', () => {
    const state = StateImpl({});
    state.setRequirePqc(true);

    expect(StateImpl({}).getRequirePqc()).toBe(true);
    expect(tls.DEFAULT_ECDH_CURVE).toBe('X25519MLKEM768');
    expect(tls.DEFAULT_MIN_VERSION).toBe('TLSv1.3');

    state.setRequirePqc(false);
    expect(StateImpl({}).getRequirePqc()).toBe(false);
  });

  it('can be asked for by the configuration of an instance, and no copy of the state brings it back', () => {
    const state = StateImpl({ requirePqc: true });
    expect(state.getRequirePqc()).toBe(true);
    const copy = state.getState();

    state.setRequirePqc(false);

    expect(StateImpl(copy).getRequirePqc()).toBe(false);
  });

  it.each(['1', 'true', 'TRUE', 'yes', 'on', 'ture'])(
    'is required by FRODO_REQUIRE_PQC=%s, and a caller does not take that back',
    (value) => {
      process.env.FRODO_REQUIRE_PQC = value;
      const state = StateImpl({});
      expect(state.getRequirePqc()).toBe(true);
      state.setRequirePqc(false);
      expect(state.getRequirePqc()).toBe(true);
      delete process.env.FRODO_REQUIRE_PQC;
      state.setRequirePqc(false);
    }
  );

  it.each(['', '0', 'false', 'No', 'off'])(
    'is not required by FRODO_REQUIRE_PQC="%s"',
    (value) => {
      process.env.FRODO_REQUIRE_PQC = value;
      expect(StateImpl({}).getRequirePqc()).toBe(false);
    }
  );

  it('says what a runtime without the group lacks', () => {
    const refuse = () =>
      assertPqcRuntime(() => {
        throw new Error('Failed to set ECDH curve');
      });

    expect(refuse).toThrow(
      `Node.js ${process.versions.node} with OpenSSL ${process.versions.openssl} has no X25519MLKEM768`
    );
    expect(refuse).toThrow('Node.js 22.20 or later, 24.5 or later, or 26');
  });
});

describeIncapable('on a runtime without the hybrid group', () => {
  it('refuses every request, and sends nothing', async () => {
    const { error } = await get(newState(true), urls.classical);

    expect(codeOf(error)).toBe('PQC_RUNTIME_UNSUPPORTED');
    expect(requests.classical).toBe(0);
  });

  it('leaves no TLS connection that another part of the program could make', async () => {
    newState(true);

    await expect(fetch(urls.open)).rejects.toThrow();
    expect(requests.open).toBe(0);
  });
});

describe('frodo.info.getTlsInfo', () => {
  function info(state: State, url: string) {
    return frodo
      .createInstance({
        host: `${url}/am`,
        allowInsecureConnection: state.getAllowInsecureConnection(),
      })
      .info.getTlsInfo();
  }

  it('reads what a connection without the requirement negotiates', async () => {
    expect(await info(newState(false, true), urls.classical)).toEqual({
      host: new URL(urls.classical).host,
      protocol: 'TLSv1.3',
      cipher: expect.stringMatching(/^TLS_/),
      keyExchangeGroup: 'X25519',
    });
    expect(await info(newState(false, true), urls.tls12)).toEqual({
      host: new URL(urls.tls12).host,
      protocol: 'TLSv1.2',
      cipher: expect.stringMatching(/^TLS_ECDHE_/),
      keyExchangeGroup: 'X25519',
    });
  });

  it('is null for a host that is reached over plain HTTP', async () => {
    expect(await info(newState(false), 'http://127.0.0.1:1')).toBeNull();
  });

  it('keeps the check of the certificate', async () => {
    const other = https.createServer(await createCertificate());
    track(other);
    const url = `https://127.0.0.1:${await listen(other)}`;
    await expect(info(newState(false), url)).rejects.toThrow(
      'Error getting TLS info'
    );
    await new Promise((resolve) => other.close(resolve));
  });

  it('says which proxy failed', async () => {
    const closed = net.createServer();
    const port = await listen(closed);
    await new Promise((resolve) => closed.close(resolve));
    useProxy(`http://127.0.0.1:${port}`);

    const failure = await info(newState(false), urls.open).catch((e) => e);

    expect(failure.code).toBe('PROXY_CONNECTION_REFUSED');
    expect(failure.getCombinedMessage()).toContain(
      `The proxy 127.0.0.1:${port} refused the connection`
    );
  });

  const run = capable ? it : it.skip;

  run('names the hybrid group where the runtime does', async () => {
    const found = await info(newState(false), urls.open);

    expect(found.protocol).toBe('TLSv1.3');
    if (namesHybridGroup) {
      expect(found.keyExchangeGroup).toBe('X25519MLKEM768');
    } else {
      expect([undefined, 'X25519MLKEM768']).toContain(found.keyExchangeGroup);
    }
  });

  run(
    'names the group under the requirement on every runtime that has it',
    async () => {
      expect(await info(newState(true), urls.hybrid)).toEqual({
        host: new URL(urls.hybrid).host,
        protocol: 'TLSv1.3',
        cipher: expect.stringMatching(/^TLS_/),
        keyExchangeGroup: 'X25519MLKEM768',
      });
    }
  );

  run('refuses under the requirement what a request would refuse', async () => {
    const failure = await info(newState(true), urls.classical).catch((e) => e);

    expect(codeOf(failure)).toBe('PQC_HANDSHAKE_FAILED');
    expect(failure.getCombinedMessage()).toContain(
      'only TLS 1.3 with the key exchange group X25519MLKEM768 was offered'
    );
  });

  run('reads the connection through a proxy', async () => {
    const proxy = createProxy();
    track(proxy.server);
    useProxy(`http://127.0.0.1:${await listen(proxy.server)}`);

    const found = await info(newState(true), urls.hybrid);

    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => proxy.server.close(resolve));
    expect(proxy.tunnels).toEqual([new URL(urls.hybrid).host]);
    expect(found.keyExchangeGroup).toBe('X25519MLKEM768');
  });
});
