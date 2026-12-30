/**
 * Run tests
 *
 *        npm run test:only -- src/ops/security/Checks.crypto
 *
 * The post-quantum checks of OAuth 2.0 and the check of the Identity Management
 * access rules, on the data that a source answers. Hermetic: no tenant.
 */
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { BUILTIN_SECURITY_CATALOGUE } from './Catalogue';
import { findSecurityFinding } from './Find';
import { scanSecurity } from './SecurityOps';
import type { SecurityCheck, SecuritySourceName } from './SecurityTypes';
import { deriveIdmAccessRules } from './Sources/IdmAccess';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
});
const NOW = new Date('2026-12-26T12:00:00.000Z');

const check = (id: string): SecurityCheck =>
  BUILTIN_SECURITY_CATALOGUE.checks.find((entry) => entry.id === id);

/** The five OAuth 2.0 checks, with their schedule and risk before any step. */
const OAUTH_CHECKS: [string, string | undefined, string][] = [
  ['oauth2.access-token-signing-quantum-vulnerable', 'signatures', 'info'],
  ['oauth2.client.idtoken-signing-quantum-vulnerable', 'signatures', 'info'],
  ['oauth2.client.encryption-quantum-vulnerable', 'encryption', 'info'],
  ['oauth2.client.encryption-rsa1-5', 'encryption', 'medium'],
  ['oauth2.client.jwks-uri-not-https', undefined, 'medium'],
];

const client = (sign: Record<string, unknown>, scopes: string[] = []) => ({
  _id: 'app1',
  coreOAuth2ClientConfig: { scopes },
  signEncOAuth2ClientConfig: sign,
});

const run = async (
  id: string,
  data: unknown,
  policy?: Record<string, unknown>
) => {
  const report = await scanSecurity({
    state,
    realm: 'alpha',
    versions,
    checks: [id],
    now: NOW,
    policy,
    readSource: () => data,
  });
  expect(report.coverage.sourcesUnreadable).toEqual([]);
  return report.findings;
};

describe('the OAuth 2.0 checks of the post-quantum inventory', () => {
  it('are bundled for every deployment, manual but for the access token signatures, with their schedule and floor', () => {
    for (const [id, schedule, risk] of OAUTH_CHECKS) {
      const definition = check(id);
      expect({ id, definition: Boolean(definition) }).toEqual({
        id,
        definition: true,
      });
      expect([id, definition.schedule, definition.risk]).toEqual([
        id,
        schedule,
        risk,
      ]);
      expect(definition.family).toBe('OA2');
      expect(definition.applies.deployments).toEqual([
        'cloud',
        'forgeops',
        'classic',
      ]);
      expect(definition.mitigation.map((entry) => entry.strategy)).toEqual([
        // the one of them that has a row on the list of writes
        id === 'oauth2.access-token-signing-quantum-vulnerable'
          ? 'assisted'
          : 'manual',
      ]);
    }
  });

  it('reads the signing algorithm of client-side access tokens only when they are client-side', async () => {
    const id = OAUTH_CHECKS[0][0];
    const provider = (stateless: unknown, algorithm: unknown) => ({
      coreOAuth2Config: { statelessTokensEnabled: stateless },
      advancedOAuth2Config: { tokenSigningAlgorithm: algorithm },
    });
    for (const algorithm of ['RS256', 'PS512', 'ES256', 'EdDSA', 'EDDSA'])
      expect(await run(id, provider(true, algorithm))).toHaveLength(1);
    expect(await run(id, provider('true', 'RS256'))).toHaveLength(1);
    expect(await run(id, provider(false, 'RS256'))).toEqual([]);
    expect(await run(id, provider(true, 'HS256'))).toEqual([]);
    const [finding] = await run(id, provider(true, 'ES512'));
    expect(finding).toMatchObject({
      subject: { type: 'oauth2-provider', id: '/alpha' },
      evidence: { 'advancedOAuth2Config.tokenSigningAlgorithm': 'ES512' },
    });
  });

  it('reads the ID token signing algorithm of OpenID Connect clients only', async () => {
    const id = OAUTH_CHECKS[1][0];
    const sign = { idTokenSignedResponseAlg: 'RS256' };
    expect(await run(id, [client(sign, ['openid', 'profile'])])).toHaveLength(
      1
    );
    expect(await run(id, [client(sign, ['profile'])])).toEqual([]);
    expect(
      await run(id, [client({ idTokenSignedResponseAlg: 'HS256' }, ['openid'])])
    ).toEqual([]);
  });

  const encrypting: [string, Record<string, unknown>][] = [
    [
      'the ID token',
      {
        idTokenEncryptionEnabled: true,
        idTokenEncryptionAlgorithm: 'ALG',
      },
    ],
    [
      'userinfo',
      { userinfoResponseFormat: 'JWE', userinfoEncryptedResponseAlg: 'ALG' },
    ],
    [
      'introspection',
      {
        tokenIntrospectionResponseFormat: 'SIGNED_AND_ENCRYPTED_JWT',
        tokenIntrospectionEncryptedResponseAlg: 'ALG',
      },
    ],
    ['request objects', { requestParameterEncryptedAlg: 'ALG' }],
    [
      'authorization responses',
      { authorizationResponseEncryptionAlgorithm: 'ALG' },
    ],
  ];

  it.each(encrypting)(
    'finds a quantum-vulnerable and a weak algorithm for %s, and no symmetric one',
    async (_name, sign) => {
      const use = (algorithm: string) => [
        client(
          Object.fromEntries(
            Object.entries(sign).map(([key, value]) => [
              key,
              value === 'ALG' ? algorithm : value,
            ])
          )
        ),
      ];
      const quantum = OAUTH_CHECKS[2][0];
      const weak = OAUTH_CHECKS[3][0];
      expect(await run(quantum, use('RSA-OAEP-256'))).toHaveLength(1);
      expect(await run(quantum, use('ECDH-ES+A128KW'))).toHaveLength(1);
      expect(await run(quantum, use('X25519'))).toHaveLength(1);
      expect(await run(quantum, use('X448'))).toHaveLength(1);
      expect(await run(quantum, use('A256KW'))).toEqual([]);
      expect(await run(quantum, use('dir'))).toEqual([]);
      expect(await run(quantum, use('RSA1_5'))).toEqual([]);
      expect(await run(weak, use('RSA1_5'))).toHaveLength(1);
      expect(await run(weak, use('RSA-OAEP'))).toEqual([]);
    }
  );

  it('does not read the algorithm of a feature that is off, as a client stores a default for every one', async () => {
    const defaults = client({
      idTokenEncryptionEnabled: false,
      idTokenEncryptionAlgorithm: 'RSA-OAEP-256',
      userinfoResponseFormat: 'JSON',
      userinfoEncryptedResponseAlg: 'RSA-OAEP-256',
      tokenIntrospectionResponseFormat: 'JSON',
      tokenIntrospectionEncryptedResponseAlg: 'RSA-OAEP-256',
      requestParameterEncryptedAlg: null,
      authorizationResponseEncryptionAlgorithm: null,
    });
    expect(await run(OAUTH_CHECKS[2][0], [defaults])).toEqual([]);
    const noFormat = client({ userinfoEncryptedResponseAlg: 'RSA1_5' });
    expect(await run(OAUTH_CHECKS[3][0], [noFormat])).toEqual([]);
  });

  it('finds a client that loads its keys over plain HTTP, in any case of the scheme', async () => {
    const id = OAUTH_CHECKS[4][0];
    const keys = (publicKeyLocation: string, jwksUri: unknown) => [
      client({ publicKeyLocation, jwksUri }),
    ];
    for (const uri of [
      'http://app.example.com/jwks',
      'HTTP://app.example.com/jwks',
      ' http://app.example.com/jwks',
    ])
      expect(await run(id, keys('jwks_uri', uri))).toHaveLength(1);
    expect(
      await run(id, keys('jwks_uri', 'https://app.example.com/jwks'))
    ).toEqual([]);
    expect(await run(id, keys('x509', 'http://app.example.com/jwks'))).toEqual(
      []
    );
    expect(await run(id, keys('jwks_uri', null))).toEqual([]);
    const [finding] = await run(
      id,
      keys('jwks_uri', 'http://user:secret@app.example.com/jwks')
    );
    expect(JSON.stringify(finding)).not.toContain('secret');
  });

  it('takes the algorithms from the policy', async () => {
    const id = OAUTH_CHECKS[3][0];
    const data = [client({ requestParameterEncryptedAlg: 'RSA-OAEP' })];
    expect(await run(id, data)).toEqual([]);
    expect(
      await run(id, data, {
        crypto: { jwe: { weak: ['RSA1_5', 'RSA-OAEP'] } },
      })
    ).toHaveLength(1);
  });
});

const IDM_CHECK = 'idm.access-policy-wildcard';
const rule = (
  pattern: string,
  role: string,
  methods = 'read,action'
): Record<string, unknown> => ({
  pattern,
  roles: role,
  methods,
  actions: '*',
});
const OPEN = 'internal/role/openidm-authorized';
const access = (...rules: Record<string, unknown>[]) =>
  deriveIdmAccessRules({ configs: rules });

describe('the check of the Identity Management access rules', () => {
  it('is bundled as critical, with no schedule, manual, for every deployment', () => {
    const definition = check(IDM_CHECK);
    expect(definition).toMatchObject({
      family: 'IDM',
      risk: 'critical',
      read: 'idm-access',
      applies: { deployments: ['cloud', 'forgeops', 'classic'] },
    });
    expect(definition.schedule).toBeUndefined();
    expect(definition.mitigation.map((entry) => entry.strategy)).toEqual([
      'manual',
    ]);
    const [advisory] = definition.guide;
    expect(advisory).toBe('ping:PingIDM-SECADV202607');
  });

  it('finds the default rules of both roles that ordinary users hold, and no narrower one', async () => {
    const data = access(
      rule('policy/*', OPEN),
      rule('policy/*', 'internal/role/platform-provisioning'),
      rule('policy/managed/*', OPEN),
      rule('policy/*', 'internal/role/openidm-admin'),
      rule('policy/*', OPEN, 'read'),
      rule('policy/config/*', OPEN),
      { ...rule('*', OPEN, 'update,patch,action'), actions: 'patch' },
      rule('managed/alpha_user/*', OPEN)
    );
    const findings = await run(IDM_CHECK, data);
    expect(findings.map((finding) => finding.evidence.roles)).toEqual(
      expect.arrayContaining([[OPEN], ['internal/role/platform-provisioning']])
    );
    expect(findings).toHaveLength(2);
    for (const finding of findings) {
      expect(finding).toMatchObject({
        component: 'idm',
        risk: 'critical',
        subject: { type: 'idm-access-rule' },
      });
      expect(Object.hasOwn(finding, 'realm')).toBe(false);
      expect(JSON.stringify(finding)).not.toContain('customAuthz(');
    }
  });

  it('never says an advisory number outside the title of its guide and its review note', () => {
    const { guide, basis, documentation, ...rest } = {
      documentation: undefined,
      ...check(IDM_CHECK),
    };
    expect(documentation).toBeUndefined();
    expect(guide).toContain('ping:PingIDM-SECADV202607');
    expect(basis).toMatch(/upgrade/);
    expect(JSON.stringify(rest)).not.toContain('CVE-');
  });

  it('is found again by its id, without a realm', async () => {
    const data = access(rule('policy/*', OPEN));
    const [finding] = await run(IDM_CHECK, data);
    const result = await findSecurityFinding(
      {
        id: finding.id,
        versions,
        now: NOW,
        state,
        readRealms: () => ['/alpha'],
        listers: {
          'idm-access': () => ({ ids: data.map((entry) => entry._id) }),
        },
        readSource: (name: SecuritySourceName) =>
          name === 'idm-access' ? data : [],
      },
      {}
    );
    expect(result.status).toBe('found');
    expect(result.findings).toEqual([
      expect.objectContaining({ id: finding.id, component: 'idm' }),
    ]);
    expect(result.coverage.complete).toBe(true);
  });

  it('is listed by the lister of the library, which reads the rules once', async () => {
    const data = access(rule('policy/*', OPEN));
    const [finding] = await run(IDM_CHECK, data);
    let reads = 0;
    const result = await findSecurityFinding(
      { id: finding.id, versions, now: NOW, state },
      {
        readers: {
          readIdmAccess: async () => {
            reads++;
            return data;
          },
        },
      }
    );
    expect(result.status).toBe('found');
    expect(reads).toBe(1);
  });
});
