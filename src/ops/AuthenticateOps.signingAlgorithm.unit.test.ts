/**
 * The login of a service account signs with the algorithm of its key, and says
 * what happened when the server does not accept that algorithm. A local server
 * stands in for the token endpoint.
 */
import { generateKeyPairSync, KeyObject } from 'crypto';
import http from 'http';
import { AddressInfo } from 'net';
import { compactVerify, decodeProtectedHeader } from 'jose';
import StateImpl, { State } from '../shared/State';
import {
  getFreshPfSaBearerToken,
  getFreshSaBearerToken,
} from './AuthenticateOps';
import { FrodoError, getFailedResponse } from './FrodoError';
import type { JwkPrivate } from './JoseOps';

let hasMlDsa = true;
try {
  generateKeyPairSync('ml-dsa-65' as any);
} catch {
  hasMlDsa = false;
}
const itMlDsa = hasMlDsa ? it : it.skip;

let server: http.Server;
let host: string;
let answer: { status: number; body: object };
let assertions: string[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => {
      assertions.push(new URLSearchParams(data).get('assertion'));
      res.writeHead(answer.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  host = `http://127.0.0.1:${(server.address() as AddressInfo).port}/am`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});

beforeEach(() => {
  assertions = [];
});

function newState(): State {
  const state = StateImpl({});
  state.setHost(host);
  return state;
}

function ecKey(): { jwk: JwkPrivate; publicKey: KeyObject } {
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return {
    jwk: pair.privateKey.export({ format: 'jwk' }) as unknown as JwkPrivate,
    publicKey: pair.publicKey,
  };
}

const unknownAlgorithm = [
  {
    error: 'invalid_request',
    error_description: 'Unknown Signing Algorithm',
  },
  { code: 400, reason: 'Bad Request', message: 'Unknown Signing Algorithm' },
];

describe.each([
  ['the platform', getFreshSaBearerToken],
  ['PingFederate', getFreshPfSaBearerToken],
])('the service account login of %s', (_what, login) => {
  it('signs with ES256 for an EC key', async () => {
    const { jwk, publicKey } = ecKey();
    answer = {
      status: 200,
      body: { access_token: 't', expires_in: 900, token_type: 'Bearer' },
    };

    const token = await login({ saId: 'id', saJwk: jwk, state: newState() });

    expect(token.access_token).toBe('t');
    expect(decodeProtectedHeader(assertions[0]).alg).toBe('ES256');
    await compactVerify(assertions[0], publicKey);
  });

  it.each(unknownAlgorithm)(
    'says that the server does not accept the algorithm: %j',
    async (body) => {
      answer = { status: 400, body };

      const failure: FrodoError = await login({
        saId: 'id',
        saJwk: ecKey().jwk,
        state: newState(),
      }).catch((error) => error);

      expect(failure.code).toBe('SIGNING_ALGORITHM_NOT_ACCEPTED');
      expect(failure.message).toBe(
        'The server does not accept the signing algorithm ES256 of the service account key: it answered "Unknown Signing Algorithm".'
      );
      expect(getFailedResponse(failure)?.status).toBe(400);
    }
  );

  it('leaves another refusal as it is', async () => {
    answer = {
      status: 400,
      body: { error: 'invalid_grant', error_description: 'Invalid signature' },
    };

    const failure: FrodoError = await login({
      saId: 'id',
      saJwk: ecKey().jwk,
      state: newState(),
    }).catch((error) => error);

    expect(failure.code).toBeUndefined();
    expect(failure.httpDescription).toBe('Invalid signature');
  });

  itMlDsa('names ML-DSA when the key is a post-quantum one', async () => {
    const pair = generateKeyPairSync('ml-dsa-65' as any) as any;
    const jwk = {
      ...pair.privateKey.export({ format: 'jwk' }),
      alg: 'ML-DSA-65',
    };
    answer = { status: 400, body: unknownAlgorithm[0] };

    const failure: FrodoError = await login({
      saId: 'id',
      saJwk: jwk,
      state: newState(),
    }).catch((error) => error);

    expect(decodeProtectedHeader(assertions[0]).alg).toBe('ML-DSA-65');
    expect(failure.code).toBe('SIGNING_ALGORITHM_NOT_ACCEPTED');
    expect(failure.message).toContain(
      'did not accept post-quantum (ML-DSA) keys in December 2026'
    );
  });
});
