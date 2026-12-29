/**
 * Run tests
 *
 *        npm run test:only SecretsOps.otherEnvironmentLogin
 *
 * The secret values of an export can be encrypted by another environment, and those of an import decrypted by one, which
 * an instance of the library of its own logs in to. A caller that does not allow a user login
 * (`setAllowUserLoginEscalation(false)`) does not get one there either, when the service account that logs in there
 * lacks the scope of the call
 * ([record 0047](../../../decisions/0047-a-caller-that-cannot-be-asked-keeps-the-ladder-of-credentials-from-a-user-login.md)).
 *
 * Both environments are servers on 127.0.0.1: no tenant and no recording. All credentials are made up.
 */
import { generateKeyPairSync } from 'crypto';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import FrodoLib, { type Frodo } from '../../lib/FrodoLib';

const NOT_USED = 'user name and password that are held were not used';

type Environment = {
  host: string;
  /** How many requests of a login with a user name and password it saw. */
  userLogins: () => number;
  close: () => Promise<void>;
};

/** What the servers answer: enough for a login and for the scripts that read, encrypt and decrypt a value. */
function answerTo(url: string, body: string): unknown {
  if (url.includes('/oauth2/access_token')) {
    // the token of the service account reaches AM only, not IDM
    return {
      access_token: 'made-up-token',
      token_type: 'Bearer',
      scope: 'fr:am:*',
      expires_in: 3600,
    };
  }
  if (url.includes('/authenticate')) {
    return { tokenId: 'made-up-session', successUrl: '', realm: '/' };
  }
  if (url.includes('/serverinfo/')) return { cookieName: 'made-up-cookie' };
  // the scopes that a service account of the tenant can have: a list
  if (url.includes('/environment/scopes')) return [];
  if (url.includes('/openidm/script')) {
    const { globals } = JSON.parse(body);
    // the script that reads several values answers a text of JSON
    if (globals.secretIds) return JSON.stringify({ 'esv-example': 'value' });
    return globals.map ?? 'value';
  }
  return {};
}

async function startEnvironment(): Promise<Environment> {
  const urls: string[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      urls.push(req.url);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify(answerTo(req.url, Buffer.concat(chunks).toString()))
      );
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  return {
    host: `http://127.0.0.1:${(server.address() as AddressInfo).port}/am`,
    userLogins: () =>
      urls.filter((url) => url.includes('/authenticate')).length,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** The variables that the instance of the other environment takes its credentials from, and what they are set to. */
const VARIABLES: Record<string, string | undefined> = {
  FRODO_SA_ID: 'made-up-service-account',
  FRODO_SA_JWK: JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  ),
  FRODO_USERNAME: 'made-up-user',
  FRODO_PASSWORD: 'made-up-password',
  // no saved connection profile of the person who runs the tests is read
  FRODO_CONNECTION_PROFILES_PATH: path.join(
    os.tmpdir(),
    'frodo-no-connection-profiles',
    'Connections.json'
  ),
  FRODO_HOST: undefined,
  FRODO_IDM_HOST: undefined,
  FRODO_REALM: undefined,
  FRODO_AMSTER_PRIVATE_KEY: undefined,
};

const before: Record<string, string | undefined> = {};

const setVariables = (values: Record<string, string | undefined>) => {
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
};

let here: Environment;
let other: Environment;

beforeAll(() => {
  for (const name of Object.keys(VARIABLES)) before[name] = process.env[name];
  setVariables(VARIABLES);
});

afterAll(() => setVariables(before));

beforeEach(async () => {
  here = await startEnvironment();
  other = await startEnvironment();
});

afterEach(async () => {
  await here.close();
  await other.close();
});

/** The instance of the run: logged in to its own environment with a token that reaches AM and IDM. */
function caller(userLoginAllowed: boolean): Frodo {
  const instance = FrodoLib({ host: here.host, deploymentType: 'cloud' });
  instance.state.setUseTokenCache(false);
  instance.state.setUseBearerTokenForAmApis(true);
  instance.state.setBearerTokenMeta({
    access_token: 'made-up-token-of-the-run',
    token_type: 'Bearer',
    scope: 'fr:am:* fr:idm:*',
    expires_in: 3600,
    expires: Date.now() + 3_600_000,
  });
  instance.state.setAllowUserLoginEscalation(userLoginAllowed);
  return instance;
}

const importData = () =>
  ({
    meta: {},
    secret: {
      'esv-example': {
        _id: 'esv-example',
        activeValue: { $crypto: {} },
        encoding: 'generic',
        useInPlaceholders: true,
      },
    },
  }) as any;

/** The four ways to the other environment, each through the function that a caller has. */
const WAYS: [string, (frodo: Frodo) => Promise<unknown>][] = [
  [
    'one value is encrypted by it',
    (frodo) => frodo.cloud.secret.readSecretValue('esv-example', other.host),
  ],
  [
    'several values are encrypted by it',
    (frodo) => frodo.cloud.secret.readSecretValues(['esv-example'], other.host),
  ],
  [
    'one value is decrypted by it',
    (frodo) =>
      frodo.cloud.secret.importSecret(
        'esv-example',
        importData(),
        true,
        other.host
      ),
  ],
  [
    'several values are decrypted by it',
    (frodo) => frodo.cloud.secret.importSecrets(importData(), true, other.host),
  ],
];

/** The message of an error with the messages of what it wraps. */
const wordsOf = (error: any): string =>
  error?.getCombinedMessage?.() ?? String(error?.message);

test.each(WAYS)(
  'where %s, a caller that does not allow a user login gets none there',
  async (_name, run) => {
    const error = await run(caller(false)).then(
      () => undefined,
      (refusal) => refusal
    );

    expect(other.userLogins()).toBe(0);
    expect(wordsOf(error)).toContain(NOT_USED);
  },
  30_000
);

test.each(WAYS)(
  'where %s, a caller that allows it gets the user login there as before',
  async (_name, run) => {
    // the made-up user login does not end in a token: only that it is sent counts
    await run(caller(true)).catch(() => undefined);

    expect(other.userLogins()).toBeGreaterThan(0);
  },
  30_000
);
