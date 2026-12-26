/**
 * Run tests
 *
 *        npm run test:only -- src/api/BaseApi.redirect
 *
 * A redirect to another server takes no credential along: not the log API key and secret, not the bearer token, the
 * session cookie or a header override, and not the body of a request that writes or signs in. A redirect within the
 * same server is followed as before. All values are made up.
 *
 * Uses local loopback HTTP servers (no Polly, no tenant): two ports are two servers.
 */
import http from 'http';
import { AddressInfo } from 'net';
import StateImpl, { type State } from '../shared/State';
import { redirectGuard } from '../utils/RedirectGuard';
import {
  generateAmApi,
  generateEnvApi,
  generateIdmApi,
  generateLogApi,
  generateOauth2Api,
} from './BaseApi';

type Seen = {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
};

type Listener = { url: string; seen: Seen[]; server: http.Server };

/** Where the first server sends the client, and with which status. */
let location = '';
let status = 307;
let first: Listener;
let other: Listener;

async function listen(): Promise<Listener> {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      seen.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      });
      if (req.url.startsWith('/start')) {
        res.writeHead(status, { Location: location }).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, seen, server };
}

beforeAll(async () => {
  first = await listen();
  other = await listen();
});

afterAll(async () => {
  for (const { server } of [first, other]) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

beforeEach(() => {
  first.seen.length = 0;
  other.seen.length = 0;
  status = 307;
  location = `${other.url}/landed`;
});

const SECRETS = [
  'made-up-log-key',
  'made-up-log-secret',
  'made-up-bearer-token',
  'made-up-session-value',
  'made-up-gateway-value',
  'made-up-password',
];

function state(): State {
  const made = StateImpl({ host: `${first.url}/am` });
  made.setDeploymentType('cloud');
  made.setLogApiKey('made-up-log-key');
  made.setLogApiSecret('made-up-log-secret');
  made.setAuthenticationHeaderOverrides({
    'X-Made-Up-Gateway': 'made-up-gateway-value',
  });
  made.setBearerTokenMeta({
    access_token: 'made-up-bearer-token',
    token_type: 'Bearer',
    scope: 'fr:am:* fr:idm:*',
    expires_in: 3600,
    expires: Date.now() + 60 * 60 * 1000,
  } as never);
  return made;
}

/** Everything that a server was sent, as one text. */
const sentTo = (listener: Listener) => JSON.stringify(listener.seen);

const expectNoSecretAt = (listener: Listener) => {
  for (const secret of SECRETS) expect(sentTo(listener)).not.toContain(secret);
};

describe('a redirect to another server', () => {
  const reading = {
    'the log API': () => generateLogApi({ state: state() }),
    'the AM API': () =>
      generateAmApi({ resource: {}, requiredScopes: [], state: state() }),
    'the IDM API': () => generateIdmApi({ requiredScopes: [], state: state() }),
    'the environment API': () =>
      generateEnvApi({ resource: {}, requiredScopes: [], state: state() }),
  };

  test.each(Object.keys(reading))(
    'of a read by %s is followed without a credential',
    async (api) => {
      await reading[api as keyof typeof reading]().get(`${first.url}/start`);

      expect(first.seen).toHaveLength(1);
      expect(sentTo(first)).toContain('made-up-');
      expect(other.seen).toHaveLength(1);
      expectNoSecretAt(other);
    }
  );

  test('keeps what says nothing about who is asking', async () => {
    await generateLogApi({ state: state() }).get(`${first.url}/start`, {
      headers: { Accept: 'application/json' },
    });

    expect(other.seen[0].headers['user-agent']).toBe(
      first.seen[0].headers['user-agent']
    );
    expect(other.seen[0].headers['accept']).toBe('application/json');
    expect(other.seen[0].headers['x-api-key']).toBeUndefined();
    expect(other.seen[0].headers['x-api-secret']).toBeUndefined();
  });

  test.each([307, 308])(
    'of a request with a body (%i) is refused, and nothing is sent there',
    async (code) => {
      status = code;
      const request = generateOauth2Api({ resource: {}, state: state() }).post(
        `${first.url}/start`,
        'password=made-up-password'
      );

      await expect(request).rejects.toThrow(
        'Refused a redirect of a POST request to another server'
      );
      expect(other.seen).toHaveLength(0);
    }
  );

  test.each([301, 302, 303])(
    'of a POST that becomes a GET (%i) is followed without the body and without a credential',
    async (code) => {
      status = code;
      await generateOauth2Api({ resource: {}, state: state() }).post(
        `${first.url}/start`,
        'password=made-up-password'
      );

      expect(other.seen).toEqual([
        expect.objectContaining({ method: 'GET', body: '' }),
      ]);
      expectNoSecretAt(other);
    }
  );

  test('to the same host over another port is another server', async () => {
    // the two listeners differ in their port alone
    expect(new URL(first.url).hostname).toBe(new URL(other.url).hostname);
    await generateLogApi({ state: state() }).get(`${first.url}/start`);

    expect(other.seen[0].headers['x-api-key']).toBeUndefined();
  });

  test('keeps a redirect hook that the caller gave, and runs it after the guard', async () => {
    const seen: unknown[] = [];
    await generateLogApi({
      state: state(),
      requestOverride: {
        beforeRedirect: (options) => seen.push(options.headers['X-API-Key']),
      },
    }).get(`${first.url}/start`);

    expect(seen).toEqual([undefined]);
  });
});

// what two loopback listeners cannot be: another protocol and another host name
describe('which server a redirect goes to', () => {
  /** The headers that a read keeps when it is redirected from one address to another. */
  function keptBy(from: string, to: string): string[] {
    const options = {
      href: to,
      method: 'GET',
      headers: { 'x-api-key': 'made-up-log-key', accept: 'application/json' },
    };
    redirectGuard()(options as never, {} as never, { url: from } as never);
    return Object.keys(options.headers);
  }

  test.each([
    ['from https to http', 'http://tenant.example.com/am'],
    ['to a host that ends like it', 'https://eviltenant.example.com/am'],
    ['to a host that starts like it', 'https://tenant.example.com.evil.test/'],
    ['to a host under it', 'https://a.tenant.example.com/am'],
  ])('a redirect %s goes to another server', (_what, to) => {
    expect(keptBy('https://tenant.example.com/am', to)).toEqual(['accept']);
    expect(() =>
      redirectGuard()(
        { href: to, method: 'PUT', headers: {} } as never,
        {} as never,
        { url: 'https://tenant.example.com/am' } as never
      )
    ).toThrow('Refused a redirect of a PUT request to another server');
  });

  test.each([
    ['http://tenant.example.com/am', 'https://tenant.example.com/am'],
    ['https://tenant.example.com/am', 'https://tenant.example.com:443/other'],
  ])('a redirect from %s to %s stays with the server', (from, to) => {
    expect(keptBy(from, to)).toEqual(['x-api-key', 'accept']);
  });
});

describe('a redirect within the same server', () => {
  beforeEach(() => {
    location = '/landed';
  });

  test('of a read keeps the credentials', async () => {
    await generateLogApi({ state: state() }).get(`${first.url}/start`);

    expect(first.seen.map((request) => request.url)).toEqual([
      '/start',
      '/landed',
    ]);
    expect(first.seen[1].headers['x-api-key']).toBe('made-up-log-key');
    expect(first.seen[1].headers['x-api-secret']).toBe('made-up-log-secret');
  });

  test('of a request with a body is followed with its body', async () => {
    await generateOauth2Api({ resource: {}, state: state() }).post(
      `${first.url}/start`,
      'password=made-up-password'
    );

    expect(first.seen[1]).toEqual(
      expect.objectContaining({
        method: 'POST',
        body: 'password=made-up-password',
      })
    );
  });
});
