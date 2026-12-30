/**
 * Run tests
 *
 *        npm run test:only ConnectionProfileOps.renewServiceAccountScopes
 *
 * A sign-in of a saved service account asks for the list of scopes that the connection profile holds, so a scope that the
 * account was granted later was never asked for, also when the connection was saved again. A caller that saves a
 * connection says so (`state.setRenewServiceAccountScopes(true)`) before it signs in: that sign-in asks for the default
 * scopes, takes no cached token, and the save writes what the platform granted.
 *
 * A local loopback server (no Polly, no tenant) plays the token endpoint of a service account that holds some of the
 * scopes; the profile, the token cache and the master key are files of a temporary directory, and the key is made by the
 * test.
 */
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import '../index';
import Constants from '../shared/Constants';
import StateImpl, { State } from '../shared/State';
import { getTokens } from './AuthenticateOps';
import { SERVICE_ACCOUNT_DEFAULT_SCOPES } from './cloud/ServiceAccountOps';
import { saveConnectionProfile } from './ConnectionProfileOps';
import { saveToken } from './TokenCacheOps';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = privateKey.export({ format: 'jwk' });

const SAVED = 'fr:am:* fr:idm:*';
/** What the account holds now: the saved scopes and two that were granted after the connection was saved. */
const GRANTED = [
  'fr:am:*',
  'fr:idc:esv:*',
  'fr:idc:feature:*',
  'fr:idm:*',
].sort();

type Tenant = {
  host: string;
  /** the scope list of every token request, in the order they came in */
  asked: string[];
};

async function withTenant(run: (tenant: Tenant) => Promise<void>) {
  const asked: string[] = [];
  let tokens = 0;
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const answer = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (req.url?.startsWith('/am/oauth2/access_token')) {
        const scope = new URLSearchParams(
          Buffer.concat(chunks).toString('utf8')
        ).get('scope') as string;
        asked.push(scope);
        const refused = scope.split(' ').filter((s) => !GRANTED.includes(s));
        if (refused.length) {
          answer(400, {
            error: 'invalid_scope',
            error_description: `Unsupported scope for service account: ${refused.join(',')}`,
          });
          return;
        }
        tokens += 1;
        answer(200, {
          access_token: `token-${tokens}`,
          token_type: 'Bearer',
          scope,
          expires_in: 899,
        });
        return;
      }
      if (req.url?.startsWith('/am/json/serverinfo/')) {
        answer(200, { cookieName: 'the-cookie', version: '8.0.0' });
        return;
      }
      if (req.url?.startsWith('/openidm/managed/svcacct/')) {
        answer(200, { _id: 'account-uuid', name: 'the-account' });
        return;
      }
      answer(404, {});
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    const { port } = server.address() as AddressInfo;
    await run({ host: `http://127.0.0.1:${port}/am`, asked });
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
}

let directory: string;
let filename: string;

beforeEach(() => {
  directory = fs.mkdtempSync(join(tmpdir(), 'frodo-renew-scopes-'));
  filename = join(directory, 'Connections.json');
  fs.writeFileSync(join(directory, 'masterkey.key'), 'test-only-master-key');
});

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

/** A new run of the program: nothing on the state but the host and where its files are. */
function newRun(host: string, useTokenCache = true): State {
  const state = StateImpl({ host });
  state.setConnectionProfilesPath(filename);
  state.setMasterKeyPath(join(directory, 'masterkey.key'));
  state.setTokenCachePath(join(directory, 'TokenCache.json'));
  state.setUseTokenCache(useTokenCache);
  return state;
}

/** Save the connection profile of the account, with the scope list `SAVED` and a second account beside it. */
async function savedProfile(host: string) {
  const state = newRun(host);
  state.setDeploymentType(Constants.CLOUD_DEPLOYMENT_TYPE_KEY);
  // this test is not about the rule on upper environments: nothing is signed in for this first save
  state.setAllowLocalMasterKey(true);
  state.setServiceAccountId('account-uuid');
  state.setServiceAccountJwk(jwk as never);
  await saveConnectionProfile({ host, state });
  const profiles = JSON.parse(fs.readFileSync(filename, 'utf8'));
  profiles[host].svcacctScope = SAVED;
  profiles[host].additionalServiceAccounts = [
    {
      name: 'readonly',
      svcacctId: 'other-account-uuid',
      encodedSvcacctJwk: 'unread',
      svcacctScope: 'fr:idm:*',
    },
  ];
  fs.writeFileSync(filename, JSON.stringify(profiles));
}

const profileOf = (host: string) =>
  JSON.parse(fs.readFileSync(filename, 'utf8'))[host];

const signIn = (state: State) => getTokens({ autoRefresh: false, state });

/** The automatic save after a sign-in is not waited for by the sign-in. */
const settled = () => new Promise((done) => setTimeout(done, 250));

describe('a sign-in that renews the scopes of a service account', () => {
  test('1: a normal sign-in asks for the saved list, once, and the profile keeps it', async () => {
    await withTenant(async ({ host, asked }) => {
      await savedProfile(host);

      await signIn(newRun(host));
      await settled();

      expect(asked).toEqual([SAVED]);
      expect(profileOf(host).svcacctScope).toBe(SAVED);
    });
  });

  test('2: asks for the default list instead of the saved one and of the cache, and the save writes what was granted', async () => {
    await withTenant(async ({ host, asked }) => {
      await savedProfile(host);
      await signIn(newRun(host));
      await settled();
      asked.length = 0;

      const state = newRun(host);
      state.setRenewServiceAccountScopes(true);
      const tokens = await signIn(state);
      await saveConnectionProfile({ host, state });
      await settled();

      // the default list, then the same list without what the platform refused
      expect(asked).toHaveLength(2);
      expect(asked[0]).toBe(SERVICE_ACCOUNT_DEFAULT_SCOPES.join(' '));
      expect(asked[1].split(' ').sort()).toEqual(GRANTED);
      expect(tokens.bearerToken.access_token).toBe('token-2');
      expect(profileOf(host).svcacctScope.split(' ').sort()).toEqual(GRANTED);
      expect(state.getServiceAccountScope()).toBe(asked[1]);
      expect(state.getRenewServiceAccountScopes()).toBe(false);
    });
  });

  test('3: the save of a connection by a part of its host renews it too', async () => {
    await withTenant(async ({ host }) => {
      await savedProfile(host);
      const typed = new URL(host).host;

      const state = newRun(typed);
      state.setRenewServiceAccountScopes(true);
      await signIn(state);
      await saveConnectionProfile({ host: typed, state });
      await settled();

      expect(
        Object.keys(JSON.parse(fs.readFileSync(filename, 'utf8')))
      ).toEqual([host]);
      expect(profileOf(host).svcacctScope.split(' ').sort()).toEqual(GRANTED);
    });
  });

  test.each([
    ['uses the cache', true],
    ['does not use the cache', false],
  ])(
    '4: the cache does not hand out the old token after a renewal that %s',
    async (_name, useTokenCache) => {
      await withTenant(async ({ host, asked }) => {
        await savedProfile(host);
        await signIn(newRun(host));
        await settled();

        const renewal = newRun(host, useTokenCache);
        renewal.setRenewServiceAccountScopes(true);
        await signIn(renewal);
        await saveConnectionProfile({ host, state: renewal });
        await settled();
        asked.length = 0;

        const tokens = await signIn(newRun(host));
        await settled();

        expect(tokens.bearerToken.scope.split(' ').sort()).toEqual(GRANTED);
        // the token of the renewal from the cache; without one, a sign-in with the list that was saved
        expect(asked).toHaveLength(useTokenCache ? 0 : 1);
      });
    }
  );

  test('5: an instance that is signed in signs in again, and only that once', async () => {
    await withTenant(async ({ host, asked }) => {
      await savedProfile(host);
      const state = newRun(host);
      await signIn(state);
      await settled();
      asked.length = 0;

      state.setRenewServiceAccountScopes(true);
      await signIn(state);
      await signIn(state);
      await settled();

      expect(asked).toHaveLength(2);
      expect(state.getBearerTokenMeta().scope.split(' ').sort()).toEqual(
        GRANTED
      );
    });
  });

  test('6: a cached browser session does not sign in in the place of the account', async () => {
    await withTenant(async ({ host, asked }) => {
      await savedProfile(host);
      const browser = newRun(host);
      browser.setUsername('someone');
      await saveToken({
        tokenType: 'browserUserBearer',
        token: {
          access_token: 'browser-token',
          token_type: 'Bearer',
          scope: 'fr:am:* fr:idm:*',
          expires_in: 1800,
          expires: Date.now() + 1_800_000,
        } as never,
        state: browser,
      });
      // without a renewal the save signs in with that session, as before
      expect((await signIn(newRun(host))).bearerToken.access_token).toBe(
        'browser-token'
      );

      const state = newRun(host);
      state.setRenewServiceAccountScopes(true);
      await signIn(state);
      await settled();

      expect(state.getActiveCredentialSource()).toBe('svcacct');
      expect(asked).toHaveLength(2);
    });
  });

  test('7: the other accounts of the profile are left as they are', async () => {
    await withTenant(async ({ host }) => {
      await savedProfile(host);
      const before = profileOf(host).additionalServiceAccounts;

      const state = newRun(host);
      state.setRenewServiceAccountScopes(true);
      await signIn(state);
      await saveConnectionProfile({ host, state });
      await settled();

      expect(profileOf(host).additionalServiceAccounts).toEqual(before);
    });
  });

  test('8: the setting is off unless a caller turns it on, and is not read from the environment', () => {
    expect(StateImpl({}).getRenewServiceAccountScopes()).toBe(false);
  });
});
