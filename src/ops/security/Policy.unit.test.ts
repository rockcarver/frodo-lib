/**
 * Run tests
 *
 *        npm run test:only -- src/ops/security/Policy.unit
 *
 * The policy of a security run is checked strictly: a list is a list, an unknown
 * key in a section of the library is refused, and a key of your own stands under
 * the namespace of your layer. A removed list entry is reported. Hermetic.
 */
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import policyDefaults from './catalogue/policy.defaults.json' with { type: 'json' };
import { scanSecurity, validateChecks } from './SecurityOps';
import type {
  SecurityCatalogueDocument,
  SecurityProfile,
  SecuritySourceName,
} from './SecurityTypes';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
});
const CHECK = 'oauth2.access-token-signing-quantum-vulnerable';

const readSource = (name: SecuritySourceName) =>
  name === 'oauth2-provider'
    ? {
        coreOAuth2Config: { statelessTokensEnabled: true },
        advancedOAuth2Config: { tokenSigningAlgorithm: 'RS256' },
      }
    : [];

const scan = (
  policy: Record<string, unknown>,
  layers: SecurityCatalogueDocument[] = [],
  profile?: SecurityProfile
) =>
  scanSecurity({
    state,
    realm: 'alpha',
    versions,
    checks: [CHECK],
    policy,
    layers,
    profile,
    readSource,
  });

describe('the crypto section of the defaults', () => {
  it('names the quantum-vulnerable and the weak algorithms, both spellings of EdDSA included', () => {
    const { crypto } = policyDefaults;
    expect(crypto.jws.quantumVulnerable).toEqual(
      expect.arrayContaining(['RS256', 'PS512', 'ES384', 'EdDSA', 'EDDSA'])
    );
    expect(crypto.jws.quantumVulnerable).not.toContain('HS256');
    expect(crypto.jwe.quantumVulnerable).toEqual(
      expect.arrayContaining(['RSA-OAEP-256', 'ECDH-ES+A256KW'])
    );
    expect(crypto.jwe.quantumVulnerable).not.toContain('A256KW');
    expect(crypto.jwe.weak).toEqual(['RSA1_5']);
    expect(crypto.keys.quantumVulnerableTypes).toEqual([
      'RSA',
      'EC',
      'OKP',
      'DSA',
      'DH',
    ]);
    expect(crypto.minRsaBits).toBe(2048);
    expect(crypto.xml.weak.length).toBeGreaterThan(0);
  });
});

describe('a policy that is not usable is refused', () => {
  const list = (value: unknown) => ({
    crypto: { jws: { quantumVulnerable: value } },
  });
  it.each([
    ['an object for a list', list({ RS256: true }), 'must be a list of texts'],
    ['a text for a list', list('RS256'), 'must be a list of texts'],
    ['an item that is not text', list(['RS256', 5]), 'must be a list of texts'],
    ['an empty text', list(['RS256', '']), 'must be a list of texts'],
    ['the same text twice', list(['RS256', 'RS256']), 'must be a list'],
    ['a text that is too long', list(['x'.repeat(201)]), 'must be a list'],
    [
      'a list that is too long',
      list(Array.from({ length: 501 }, (_, index) => `A${index}`)),
      'must be a list',
    ],
    [
      'an unknown key in session',
      { session: { maxIdleMinute: 5 } },
      'policy session.maxIdleMinute is not a key',
    ],
    [
      'an unknown key in crypto',
      { crypto: { jws: { quantumVulnerabel: ['RS256'] } } },
      'policy crypto.jws.quantumVulnerabel is not a key',
    ],
    [
      'a top-level key of no layer',
      { acme: { max: 1 } },
      'policy acme is not a key',
    ],
  ])('%s', async (_name, policy, message) => {
    await expect(scan(policy)).rejects.toThrow(message);
  });

  it('accepts the keys of a layer under its namespace', async () => {
    const layer: SecurityCatalogueDocument = {
      schema: 1,
      catalogue: 'acme',
      namespace: 'acme',
      checks: [],
    };
    const report = await scan({ acme: { max: 1 } }, [layer]);
    expect(report.findings).toHaveLength(1);
  });

  it('accepts a copy of the defaults as the policy', async () => {
    const report = await scan(structuredClone(policyDefaults));
    expect(report.findings).toHaveLength(1);
    expect(report.catalogue.policyChanged).toEqual([]);
  });

  it('is a problem of validate too', async () => {
    const result = await validateChecks({
      state,
      versions,
      policy: { acme: {} },
    });
    expect(result.problems).toContain(
      'policy acme is not a key of the policy; a key of your own stands under the namespace of your layer'
    );
  });
});

describe('the order of the policy', () => {
  it('is the defaults, then the values of the profile, then the policy of the call', async () => {
    const profile: SecurityProfile = {
      kind: 'profile',
      schema: 1,
      profile: 'acme.lists',
      title: 'Lists',
      requires: { lib: NEWEST_VERSION },
      policy: { crypto: { jws: { quantumVulnerable: ['ES256'] } } },
    };
    // the provider signs with RS256, which the profile takes off the list
    expect((await scan({}, [], profile)).findings).toEqual([]);
    const report = await scan(
      { crypto: { jws: { quantumVulnerable: ['RS256'] } } },
      [],
      profile
    );
    expect(report.findings).toHaveLength(1);
  });
});

describe('a key that is not a key of the policy', () => {
  const refusalOf = async (key: string): Promise<string> => {
    try {
      await scan({ session: { [key]: 1 } });
    } catch (error) {
      return (error as Error).message;
    }
    return '';
  };

  it('is named cut and masked, never whole', async () => {
    const long = await refusalOf('x'.repeat(5000));
    expect(long).toContain(`policy session.${'x'.repeat(100)} is not a key`);
    expect(long.length).toBeLessThan(300);
    const address = await refusalOf('https://user:canary-pw@host.example.com');
    expect(address).toContain('is not a key');
    expect(address).not.toContain('canary-pw');
  });
});

describe('a removed entry of a list', () => {
  it('is applied and reported', async () => {
    const without = policyDefaults.crypto.jws.quantumVulnerable.filter(
      (algorithm) => algorithm !== 'RS256' && algorithm !== 'RS384'
    );
    const report = await scan({
      crypto: { jws: { quantumVulnerable: [...without, 'RS1'] } },
    });
    expect(report.findings).toEqual([]);
    expect(report.catalogue.policyChanged).toEqual([
      {
        path: 'crypto.jws.quantumVulnerable',
        removed: ['RS256', 'RS384'],
      },
    ]);
  });
});
