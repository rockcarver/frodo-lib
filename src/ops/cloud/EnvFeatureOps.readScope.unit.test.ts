/**
 * Run tests
 *
 *        npm run test:only EnvFeatureOps.readScope
 *
 * A service account that was granted `fr:idc:feature:read` alone is never asked for it by a login: the default scopes of
 * a login hold `fr:idc:feature:*`, which the platform refuses such an account. The read of the features of the
 * environment asks for a token with the read scope then, and only then. A local loopback server plays the token endpoint
 * and the features route: no tenant, no recording, a key pair made by the test.
 */
import { generateKeyPairSync } from 'crypto';
import { State } from '../../shared/State';
import {
  cloudEntry,
  FeatureTenant,
  LoopbackAnswer,
  LoopbackRequest,
  NO_FEATURE_SCOPES,
  READ_SCOPES,
  withFeatureTenant,
} from '../../test/utils/FeatureLoopbackKit';
import { installEnvFeature, readEnvFeatures } from './EnvFeatureOps';
import { readFeatures } from './FeatureOps';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = privateKey.export({ format: 'jwk' });

const LIST = [cloudEntry('remote-mcp', 'uninstalled')];
const READ_TOKEN = 'a-read-only-token';
const SESSION_TOKEN = 'a-test-token';

/** A tenant whose service account has the read scope (`granted`) or not. */
const tenantAnswers =
  (granted: boolean, tokenBody?: unknown) =>
  (request: LoopbackRequest): LoopbackAnswer => {
    if (request.url.startsWith('/am/oauth2/access_token')) {
      if (tokenBody !== undefined) return { status: 200, body: tokenBody };
      return granted
        ? {
            status: 200,
            body: {
              access_token: READ_TOKEN,
              token_type: 'Bearer',
              scope: 'fr:idc:feature:read',
              expires_in: 899,
            },
          }
        : {
            status: 400,
            body: {
              error: 'invalid_scope',
              error_description:
                'Unsupported scope for service account: fr:idc:feature:read',
            },
          };
    }
    if (request.url.startsWith('/openidm/feature')) {
      return { status: 200, body: { result: [] } };
    }
    return { status: 200, body: { result: LIST } };
  };

/** A session of a service account whose token holds `scope`. */
function serviceAccountState(tenant: FeatureTenant, scope: string): State {
  const state = tenant.stateFor(scope);
  state.setServiceAccountId('svc-account-uuid');
  state.setServiceAccountJwk(jwk as never);
  state.setActiveCredentialSource('svcacct');
  return state;
}

const tokenRequests = (tenant: FeatureTenant) =>
  tenant.requests.filter((request) =>
    request.url.startsWith('/am/oauth2/access_token')
  );
const featureReads = (tenant: FeatureTenant) =>
  tenant.requests.filter((request) =>
    request.url.startsWith('/environment/feature')
  );

/** The code of a refusal for a missing scope, anywhere in the chain of an error. */
const codesOf = (error: any): string[] => [
  ...(error?.code ? [error.code] : []),
  ...(error?.originalErrors ?? []).flatMap(codesOf),
];

describe('the read of the environment features by a service account without the scope in its token', () => {
  test('1: asks once for a token with the read scope alone and reads with it; the session keeps its token', async () => {
    await withFeatureTenant(tenantAnswers(true), async (tenant) => {
      const state = serviceAccountState(tenant, NO_FEATURE_SCOPES);

      const features = await readEnvFeatures({ state });

      expect(features.map((feature) => feature._id)).toEqual(['remote-mcp']);
      expect(tokenRequests(tenant)).toHaveLength(1);
      expect(
        new URLSearchParams(tokenRequests(tenant)[0].body).get('scope')
      ).toBe('fr:idc:feature:read');
      expect(featureReads(tenant).map((read) => read.authorization)).toEqual([
        `Bearer ${READ_TOKEN}`,
      ]);
      expect(state.getBearerToken()).toBe(SESSION_TOKEN);
      expect(state.getBearerTokenMeta().scope).toBe(NO_FEATURE_SCOPES);
    });
  });

  test('2: an account without the scope: one token request, then the refusal of the pre-flight check and no read', async () => {
    await withFeatureTenant(tenantAnswers(false), async (tenant) => {
      const state = serviceAccountState(tenant, NO_FEATURE_SCOPES);

      const error = await readEnvFeatures({ state }).then(
        () => undefined,
        (e) => e
      );

      expect(codesOf(error)).toContain('INSUFFICIENT_SCOPE');
      expect(tokenRequests(tenant)).toHaveLength(1);
      expect(featureReads(tenant)).toEqual([]);
    });
  });

  test('3: an answer of the token endpoint without a token is no token', async () => {
    await withFeatureTenant(tenantAnswers(true, {}), async (tenant) => {
      const state = serviceAccountState(tenant, NO_FEATURE_SCOPES);

      await expect(readEnvFeatures({ state })).rejects.toThrow(
        'Error reading environment features'
      );
      expect(featureReads(tenant)).toEqual([]);
    });
  });

  test.each([
    ['the read scope', READ_SCOPES],
    ['the full scope', 'fr:am:* fr:idm:* fr:idc:feature:*'],
  ])(
    '4: a token with %s reads with it: no token request',
    async (_name, scope) => {
      await withFeatureTenant(tenantAnswers(true), async (tenant) => {
        const state = serviceAccountState(tenant, scope);

        await readEnvFeatures({ state });

        expect(tokenRequests(tenant)).toEqual([]);
        expect(featureReads(tenant)[0].authorization).toBe(
          `Bearer ${SESSION_TOKEN}`
        );
      });
    }
  );

  test.each([['user'], ['browser'], [undefined]])(
    '5: a session of another credential (%s) does not use the service account that is configured beside it',
    async (source) => {
      await withFeatureTenant(tenantAnswers(true), async (tenant) => {
        const state = serviceAccountState(tenant, NO_FEATURE_SCOPES);
        state.setActiveCredentialSource(source as never);

        await expect(readEnvFeatures({ state })).rejects.toThrow();

        expect(tenant.requests).toEqual([]);
      });
    }
  );

  test('6: the combined list reports the cloud source as read', async () => {
    await withFeatureTenant(tenantAnswers(true), async (tenant) => {
      const state = serviceAccountState(tenant, NO_FEATURE_SCOPES);

      const { rows, outcomes } = await readFeatures({ state });

      expect(rows.map((row) => row.id)).toEqual(['remote-mcp']);
      expect(outcomes).toEqual([
        { source: 'idm', outcome: 'ok' },
        { source: 'cloud', outcome: 'ok' },
      ]);
    });
  });

  test('7: an install still needs the full scope: the read scope token is not asked for and nothing is sent', async () => {
    await withFeatureTenant(tenantAnswers(true), async (tenant) => {
      const state = serviceAccountState(tenant, NO_FEATURE_SCOPES);

      await expect(
        installEnvFeature({ featureId: 'remote-mcp', state })
      ).rejects.toThrow();

      expect(tenant.requests).toEqual([]);
    });
  });
});
