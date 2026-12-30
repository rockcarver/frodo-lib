/**
 * Run tests
 *
 *        npm run test:only ConnectionProfileOps.defaultServiceAccountScopes
 *
 * The scopes of a service account that the library creates: the default list
 * holds the full scope of the features API, and the scope catalog of the tenant
 * filters the list, so that a tenant that does not offer a scope is not asked
 * for it (no error, no request for it) and a tenant that offers it is.
 *
 * A local loopback HTTP server (no Polly, no tenant) plays the tenant: it
 * answers the scope catalog and records the body of the request that creates
 * the service account.
 */
import http from 'http';
import { AddressInfo } from 'net';
// Forces the full, correctly-ordered module graph (via the package barrel)
// to initialize before touching ConnectionProfileOps.ts directly below, as
// ConnectionProfileOps.browserLogin.unit.test.ts does.
import '../index';
import Constants from '../shared/Constants';
import StateImpl from '../shared/State';
import {
  SERVICE_ACCOUNT_ALLOWED_SCOPES,
  SERVICE_ACCOUNT_DEFAULT_SCOPES,
} from './cloud/ServiceAccountOps';
import { addNewServiceAccount } from './ConnectionProfileOps';

const FEATURE_SCOPE = Constants.AVAILABLE_SCOPES.FeatureFullScope;

describe('the default scopes of a service account', () => {
  test('1: the full scope of the features API is one of them, once', () => {
    expect(
      SERVICE_ACCOUNT_DEFAULT_SCOPES.filter((scope) => scope === FEATURE_SCOPE)
    ).toEqual([FEATURE_SCOPE]);
  });

  test('2: every default scope is also an allowed scope', () => {
    const notAllowed = SERVICE_ACCOUNT_DEFAULT_SCOPES.filter(
      (scope) => !SERVICE_ACCOUNT_ALLOWED_SCOPES.includes(scope)
    );
    expect(notAllowed).toEqual([]);
  });

  test('3: both scopes of the features API are allowed', () => {
    expect(SERVICE_ACCOUNT_ALLOWED_SCOPES).toEqual(
      expect.arrayContaining([
        Constants.AVAILABLE_SCOPES.FeatureFullScope,
        Constants.AVAILABLE_SCOPES.FeatureReadScope,
      ])
    );
  });
});

type Received = {
  catalogRequests: number;
  created: { scopes?: string[] }[];
};

async function withTenant<T>(
  catalog: string[],
  run: (host: string, received: Received) => Promise<T>
): Promise<T> {
  const received: Received = { catalogRequests: 0, created: [] };
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.method === 'GET' && req.url?.startsWith('/environment/scopes')) {
        received.catalogRequests++;
        res.end(JSON.stringify(catalog.map((scope) => ({ scope }))));
        return;
      }
      if (req.method === 'POST' && req.url?.startsWith('/openidm/managed/')) {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        received.created.push(body);
        res.end(JSON.stringify({ _id: 'sa-id', ...body }));
        return;
      }
      res.writeHead(404);
      res.end('{}');
    });
  });
  await new Promise<void>((resolvePromise) =>
    server.listen(0, '127.0.0.1', () => resolvePromise())
  );
  try {
    const port = (server.address() as AddressInfo).port;
    return await run(`http://127.0.0.1:${port}/am`, received);
  } finally {
    await new Promise<void>((resolvePromise, rejectPromise) =>
      server.close((err) => (err ? rejectPromise(err) : resolvePromise()))
    );
  }
}

function sessionState(host: string) {
  const state = StateImpl({});
  state.setHost(host);
  state.setDeploymentType(Constants.CLOUD_DEPLOYMENT_TYPE_KEY);
  // this test is not about the rule on upper environments: the tenant here has no environment info
  state.setAllowLocalMasterKey(true);
  state.setUsername('someone');
  state.setBearerTokenMeta({
    access_token: 'a-token',
    token_type: 'Bearer',
    scope: 'fr:am:* fr:idm:*',
    expires_in: 3600,
    expires: Date.now() + 60 * 60 * 1000,
  } as any);
  return state;
}

describe('a new service account is created with the default scopes that the tenant offers', () => {
  test('4: a tenant whose catalog lists the scope gets a request for it', async () => {
    await withTenant(
      [Constants.AVAILABLE_SCOPES.AmFullScope, FEATURE_SCOPE],
      async (host, received) => {
        await addNewServiceAccount({ state: sessionState(host) });

        expect(received.catalogRequests).toBe(1);
        expect(received.created).toHaveLength(1);
        expect(received.created[0].scopes).toEqual([
          Constants.AVAILABLE_SCOPES.AmFullScope,
          FEATURE_SCOPE,
        ]);
      }
    );
  });

  test('5: a tenant whose catalog does not list the scope drops it, without an error and without a request for it', async () => {
    await withTenant(
      [
        Constants.AVAILABLE_SCOPES.AmFullScope,
        Constants.AVAILABLE_SCOPES.IdmFullScope,
      ],
      async (host, received) => {
        await addNewServiceAccount({ state: sessionState(host) });

        expect(received.catalogRequests).toBe(1);
        expect(received.created).toHaveLength(1);
        expect(received.created[0].scopes).toEqual([
          Constants.AVAILABLE_SCOPES.AmFullScope,
          Constants.AVAILABLE_SCOPES.IdmFullScope,
        ]);
        expect(JSON.stringify(received.created[0])).not.toContain(
          'fr:idc:feature'
        );
      }
    );
  });

  test('6: the read scope of the features API is not a default: a catalog that lists only it adds nothing', async () => {
    await withTenant(
      [
        Constants.AVAILABLE_SCOPES.AmFullScope,
        Constants.AVAILABLE_SCOPES.FeatureReadScope,
      ],
      async (host, received) => {
        await addNewServiceAccount({ state: sessionState(host) });

        expect(received.created[0].scopes).toEqual([
          Constants.AVAILABLE_SCOPES.AmFullScope,
        ]);
      }
    );
  });
});
