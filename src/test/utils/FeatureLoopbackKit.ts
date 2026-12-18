/**
 * A tenant on the loopback interface for the tests of the features of both frameworks: the list of the environment
 * (`/environment/feature`), the list and the actions of the IDM features (`/openidm/feature`), and the actions of the
 * environment (`/environment/feature/{id}?_action=...`). Nothing is recorded: no Polly, no tenant, no real credential. A
 * test says what each route answers and reads back every request that arrived.
 */
import http from 'http';
import { AddressInfo } from 'net';
import Constants from '../../shared/Constants';
import StateImpl, { State } from '../../shared/State';

/** What a route answers. */
export type LoopbackAnswer = { status: number; body?: unknown; raw?: string };

/** One request that arrived. */
export type LoopbackRequest = {
  method: string;
  /** the path and the query, as the server received them */
  url: string;
  body: string;
  authorization?: string;
  apiVersion?: string;
};

export type FeatureTenant = {
  port: number;
  host: string;
  requests: LoopbackRequest[];
  /** the requests that are not a read (a POST) */
  writes: () => LoopbackRequest[];
  /** a state that is a service account of a Cloud tenant holding the scopes in `scope` */
  stateFor: (scope: string) => State;
  close: () => Promise<void>;
};

/** A feature of the environment as the platform lists it. */
export const cloudEntry = (
  id: string,
  status: string,
  versions: string[] = ['v1']
): Record<string, unknown> => ({
  _id: id,
  availableVersions: versions,
  status,
  ...(status === 'installed' ? { installedVersion: versions[0] } : {}),
});

/** A feature of IDM as the platform lists it: no status, `installedVersion` null while it is not installed. */
export const idmEntry = (
  id: string,
  installedVersion: string | null = null
): Record<string, unknown> => ({
  _id: id,
  availableVersions: ['1'],
  installedVersion,
});

/**
 * Start the tenant. `answer` is called for every request and says what to send.
 * @param {(request: LoopbackRequest) => LoopbackAnswer} answer the routes
 * @returns {Promise<FeatureTenant>} the tenant
 */
export async function startFeatureTenant(
  answer: (request: LoopbackRequest) => LoopbackAnswer
): Promise<FeatureTenant> {
  const requests: LoopbackRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const request: LoopbackRequest = {
        method: req.method ?? '',
        url: req.url ?? '',
        body: Buffer.concat(chunks).toString('utf8'),
        authorization: req.headers['authorization'],
        apiVersion: req.headers['accept-api-version'] as string | undefined,
      };
      requests.push(request);
      const { status, body, raw } = answer(request);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(raw !== undefined ? raw : JSON.stringify(body ?? {}));
    });
  });
  await new Promise<void>((resolvePromise) =>
    server.listen(0, '127.0.0.1', () => resolvePromise())
  );
  const port = (server.address() as AddressInfo).port;
  const host = `http://127.0.0.1:${port}/am`;
  return {
    port,
    host,
    requests,
    writes: () => requests.filter((request) => request.method !== 'GET'),
    stateFor: (scope: string) => {
      const state = StateImpl({});
      state.setHost(host);
      state.setDeploymentType(Constants.CLOUD_DEPLOYMENT_TYPE_KEY);
      state.setBearerTokenMeta({
        access_token: 'a-test-token',
        token_type: 'Bearer',
        scope,
        expires_in: 3600,
        expires: Date.now() + 60 * 60 * 1000,
      } as never);
      return state;
    },
    close: () =>
      new Promise<void>((resolvePromise, rejectPromise) =>
        server.close((err) => (err ? rejectPromise(err) : resolvePromise()))
      ),
  };
}

/** Run a test against a tenant and close it afterwards, also when the test fails. */
export async function withFeatureTenant<T>(
  answer: (request: LoopbackRequest) => LoopbackAnswer,
  run: (tenant: FeatureTenant) => Promise<T>
): Promise<T> {
  const tenant = await startFeatureTenant(answer);
  try {
    return await run(tenant);
  } finally {
    await tenant.close();
  }
}

/** The scopes of a service account that holds everything the two sources need. */
export const ALL_SCOPES = 'fr:am:* fr:idm:* fr:idc:feature:*';
/** The scopes of a service account that may read the environment features but not change them. */
export const READ_SCOPES = 'fr:am:* fr:idm:* fr:idc:feature:read';
/** The scopes of a browser login: no scope of the features API. */
export const NO_FEATURE_SCOPES = 'fr:am:* fr:idm:*';
