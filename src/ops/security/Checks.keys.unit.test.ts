/**
 * Run tests
 *
 *        npm run test:only -- src/ops/security/Checks.keys
 *
 * The post-quantum checks of published keys, of SAML 2.0 entities and of secret
 * mappings, and the short RSA key and SHA-1 checks: on the records of the
 * sources, and against a tenant that is a server of the test on the loopback
 * interface. No tenant and no recording.
 */
import http from 'http';
import { AddressInfo } from 'net';
import FrodoLib from '../../lib/FrodoLib';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import {
  testCertificate,
  testMetadata,
  testProvider,
  testStub,
} from '../../test/utils/SecuritySamlKit';
import { BUILTIN_SECURITY_CATALOGUE } from './Catalogue';
import { findSecurityFinding } from './Find';
import { scanSecurity } from './SecurityOps';
import type { SecurityScanReport } from './SecurityTypes';

const versions = { lib: NEWEST_VERSION };
const NOW = new Date('2026-12-26T12:00:00.000Z');

/** The eight checks of the three sources, with their family, schedule and risk before any step. */
const CHECKS: [string, string, string | undefined, string][] = [
  ['oauth2.jwks-signing-key-quantum-vulnerable', 'KEY', 'signatures', 'info'],
  [
    'oauth2.jwks-encryption-key-quantum-vulnerable',
    'KEY',
    'encryption',
    'info',
  ],
  ['oauth2.jwks-rsa-key-short', 'KEY', undefined, 'high'],
  ['saml.signature-sha1', 'FED', 'signatures', 'medium'],
  ['saml.signing-quantum-vulnerable', 'FED', 'signatures', 'info'],
  ['saml.encryption-quantum-vulnerable', 'FED', 'encryption', 'info'],
  ['secrets.signing-mapping-quantum-vulnerable', 'KEY', 'signatures', 'info'],
  [
    'secrets.encryption-mapping-quantum-vulnerable',
    'KEY',
    'encryption',
    'info',
  ],
];
const IDS = CHECKS.map(([id]) => id);

const RSA_SHA1 = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1';

/** The keys that a realm of the platform publishes: none of them names an algorithm. */
const jwks = {
  keys: [
    { kty: 'RSA', use: 'sig', kid: 'a', n: rsaModulus(2048), e: 'AQAB' },
    { kty: 'RSA', use: 'sig', kid: 'b', n: rsaModulus(2048), e: 'AQAB' },
    { kty: 'EC', use: 'sig', kid: 'c', crv: 'P-256', x: 'AA', y: 'AA' },
    { kty: 'RSA', use: 'enc', kid: 'd', n: rsaModulus(1024), e: 'AQAB' },
  ],
};

function rsaModulus(bits: number): string {
  return Buffer.alloc(bits / 8, 0x81).toString('base64url');
}

const ESV_STORE = '/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV';
const mappings = {
  result: [
    'am.services.oauth2.oidc.signing.RSA',
    'am.services.oauth2.oidc.decryption.RSA.OAEP.256',
    'am.services.oauth2.stateless.signing.HMAC',
    'am.services.oauth2.oidc.rp.idtoken.encryption',
    'am.applications.oauth2.client.app.secret',
  ].map((secretId) => ({
    _id: secretId,
    secretId,
    aliases: ['esv-marker-alias'],
  })),
};

const ENTITY = 'https://idp.test/saml';

describe('the checks on the records of the sources', () => {
  const state = StateImpl({
    deploymentType: 'cloud',
    host: 'https://example.invalid/am',
  });

  const scan = (
    records: Record<string, unknown[]>,
    more: Record<string, unknown> = {}
  ) =>
    scanSecurity({
      state,
      realm: 'alpha',
      versions,
      checks: IDS,
      components: ['am'],
      now: NOW,
      readSource: (name) => records[name] ?? [],
      ...more,
    });

  const found = (report: SecurityScanReport) =>
    report.findings
      .map(
        (finding) => `${finding.risk} ${finding.check} ${finding.subject.id}`
      )
      .sort();

  const records = {
    'oauth2-jwks': [
      { _id: 'sig RSA 1024', use: 'sig', kty: 'RSA', bits: 1024 },
      { _id: 'enc RSA 3072', use: 'enc', kty: 'RSA', bits: 3072 },
    ],
    'saml-entities': [
      {
        _id: `identityProvider ${ENTITY}`,
        entityId: ENTITY,
        role: 'identityProvider',
        signingAlgorithms: [RSA_SHA1],
        digestAlgorithms: [],
        encryptionAlgorithms: [],
        signingKeyTypes: ['RSA'],
        encryptionKeyTypes: ['EC'],
      },
    ],
    'secret-mappings': [
      {
        _id: 'ESV/am.services.oauth2.oidc.signing.EDDSA',
        label: 'am.services.oauth2.oidc.signing.EDDSA',
        store: 'ESV',
        purpose: 'signing',
        family: 'eddsa',
        keyTypes: ['OKP'],
      },
    ],
  };

  it('are bundled for every deployment, manual, with their family, schedule and floor', () => {
    for (const [id, family, schedule, risk] of CHECKS) {
      const definition = BUILTIN_SECURITY_CATALOGUE.checks.find(
        (check) => check.id === id
      );
      expect({ id, defined: Boolean(definition) }).toEqual({
        id,
        defined: true,
      });
      expect([
        definition.family,
        definition.schedule,
        definition.risk,
        definition.applies.deployments,
        definition.mitigation.map((entry) => entry.strategy),
      ]).toEqual([
        family,
        schedule,
        risk,
        ['cloud', 'forgeops', 'classic'],
        ['manual'],
      ]);
    }
  });

  it('report each key, entity and mapping under the default profile', async () => {
    const report = await scan(records);
    expect(found(report)).toEqual(
      [
        'high oauth2.jwks-rsa-key-short sig RSA 1024',
        'info oauth2.jwks-signing-key-quantum-vulnerable sig RSA 1024',
        'info oauth2.jwks-encryption-key-quantum-vulnerable enc RSA 3072',
        `medium saml.signature-sha1 identityProvider ${ENTITY}`,
        `info saml.signing-quantum-vulnerable identityProvider ${ENTITY}`,
        `info saml.encryption-quantum-vulnerable identityProvider ${ENTITY}`,
        'info secrets.signing-mapping-quantum-vulnerable ESV/am.services.oauth2.oidc.signing.EDDSA',
      ].sort()
    );
    expect(report.coverage.sourcesUnreadable).toEqual([]);
  });

  it('raise the dated ones on the days of the profile and under the strict one', async () => {
    const later = await scan(records, { asOf: '2036-01-01' });
    expect(later.findings.map((finding) => finding.risk)).toEqual(
      Array(7).fill('high')
    );
    const strict = await scan(records, { profile: 'pqc-strict' });
    expect(
      Object.fromEntries(
        strict.findings.map((finding) => [finding.check, finding.risk])
      )
    ).toEqual({
      'oauth2.jwks-rsa-key-short': 'high',
      'oauth2.jwks-signing-key-quantum-vulnerable': 'medium',
      'oauth2.jwks-encryption-key-quantum-vulnerable': 'high',
      'saml.signature-sha1': 'medium',
      'saml.signing-quantum-vulnerable': 'medium',
      'saml.encryption-quantum-vulnerable': 'high',
      'secrets.signing-mapping-quantum-vulnerable': 'medium',
    });
  });

  it('take the quantum-vulnerable key types of the policy, in the checks of the secret mappings too', async () => {
    const mapped = (label: string, keyTypes: string[]) => ({
      _id: `ESV/${label}`,
      label,
      store: 'ESV',
      purpose: label.endsWith('.encryption') ? 'encryption' : 'signing',
      family: 'asymmetric',
      keyTypes,
    });
    const report = await scan(
      {
        'secret-mappings': [
          mapped('am.a.signing', ['RSA']),
          mapped('am.b.signing', ['EC']),
          mapped('am.c.encryption', ['RSA']),
          mapped('am.d.encryption', ['RSA', 'EC', 'OKP', 'DH']),
        ],
      },
      { policy: { crypto: { keys: { quantumVulnerableTypes: ['EC'] } } } }
    );
    expect(report.findings.map((finding) => finding.subject.id).sort()).toEqual(
      ['ESV/am.b.signing', 'ESV/am.d.encryption']
    );
  });

  it('take the shortest RSA key of the policy', async () => {
    const report = await scan(records, {
      checks: ['oauth2.jwks-rsa-key-short'],
      policy: { crypto: { minRsaBits: 4096 } },
    });
    expect(report.findings.map((finding) => finding.title)).toEqual([
      'The realm publishes an RSA key shorter than 4096 bits (sig RSA 1024)',
      'The realm publishes an RSA key shorter than 4096 bits (enc RSA 3072)',
    ]);
  });
});

describe('a scan that reads a tenant', () => {
  let server: http.Server;
  let host: string;
  const requests: { line: string; credential: boolean }[] = [];
  let status: Record<string, number> = {};
  let certificates: { rsa: string; ec: string };

  const hosted = () => testStub(ENTITY, ['identityProvider']);

  const answer = (path: string): [number, unknown] => {
    for (const [part, code] of Object.entries(status))
      if (path.includes(part)) return [code, { code, message: 'MARKER' }];
    if (path.includes('/connect/jwk_uri')) return [200, jwks];
    if (path.includes('exportmetadata.jsp'))
      return [
        200,
        testMetadata(ENTITY, [
          {
            descriptor: 'IDPSSODescriptor',
            signing: certificates.rsa,
            encryption: certificates.ec,
          },
        ]),
      ];
    if (path.includes('/realm-config/saml2?_queryFilter'))
      return [
        200,
        {
          result: [
            hosted(),
            testStub('partner', ['serviceProvider'], 'remote'),
          ],
          pagedResultsCookie: null,
        },
      ];
    if (path.includes('/realm-config/saml2/hosted/'))
      return [
        200,
        testProvider(ENTITY, {
          identityProvider: { signingAlgorithm: [RSA_SHA1] },
        }),
      ];
    if (path.includes(`${ESV_STORE}/mappings`)) return [200, mappings];
    if (path.includes(ESV_STORE))
      return [
        200,
        {
          _id: 'ESV',
          _type: { _id: 'GoogleSecretManagerSecretStoreProvider' },
        },
      ];
    return [404, { code: 404 }];
  };

  beforeAll(async () => {
    certificates = {
      rsa: await testCertificate('rsa'),
      ec: await testCertificate('ec'),
    };
    server = http.createServer((request, response) => {
      requests.push({
        line: `${request.method} ${request.url}`,
        credential:
          request.headers.authorization !== undefined ||
          request.headers.cookie !== undefined,
      });
      request.resume();
      const [code, body] = answer(decodeURIComponent(request.url));
      const xml = typeof body === 'string';
      response.writeHead(code, {
        'content-type': xml ? 'text/xml' : 'application/json',
      });
      response.end(xml ? body : JSON.stringify(body));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', () => resolve())
    );
    host = `http://127.0.0.1:${(server.address() as AddressInfo).port}/am`;
  }, 60000);
  beforeEach(() => {
    status = {};
    requests.length = 0;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const tenant = () => {
    const frodo = FrodoLib({ host, deploymentType: 'cloud', realm: 'alpha' });
    frodo.state.setUseTokenCache(false);
    frodo.state.setServiceAccountId('service-account-1');
    frodo.state.setCookieName('session-cookie');
    frodo.state.setUserSessionTokenMeta({ tokenId: 'MARKER-A-0002' } as never);
    frodo.state.setBearerTokenMeta({
      access_token: 'MARKER-A-0001',
      token_type: 'Bearer',
      scope: 'fr:am:* fr:idm:*',
      expires_in: 3600,
      expires: Date.now() + 3600 * 1000,
    } as never);
    (frodo.login as unknown as { getTokens: () => Promise<void> }).getTokens =
      async () => undefined;
    return frodo;
  };

  const scan = (
    more: Record<string, unknown> = {}
  ): Promise<SecurityScanReport> =>
    tenant().security.scan({
      realm: 'alpha',
      versions,
      checks: IDS,
      components: ['am'],
      now: NOW,
      ...more,
    });

  const realm = '/am/json/realms/root/realms/alpha/realm-config';
  const paths = () =>
    requests.map(({ line }) => decodeURIComponent(line)).sort();

  it('reads each source once, the published keys at an address of the host and the realm and without a credential', async () => {
    const report = await scan();
    expect(report.coverage.sourcesUnreadable).toEqual([]);
    expect(paths()).toEqual(
      [
        'GET /am/oauth2/realms/root/realms/alpha/connect/jwk_uri',
        `GET ${realm}/saml2?_queryFilter=true`,
        `GET ${realm}/saml2/hosted/${hosted()._id}`,
        `GET /am/saml2/jsp/exportmetadata.jsp?entityid=${ENTITY}&realm=/alpha`,
        `GET ${realm}${ESV_STORE}`,
        `GET ${realm}${ESV_STORE}/mappings?_queryFilter=true`,
      ].sort()
    );
    expect(
      requests.filter(({ line }) => line.includes('jwk_uri'))[0].credential
    ).toBe(false);
  });

  it('reports the findings of the three sources and counts the mappings it cannot judge', async () => {
    const report = await scan();
    expect(
      report.findings
        .map((finding) => `${finding.check} ${finding.subject.id}`)
        .sort()
    ).toEqual(
      [
        'oauth2.jwks-signing-key-quantum-vulnerable sig RSA 2048',
        'oauth2.jwks-signing-key-quantum-vulnerable sig EC P-256',
        'oauth2.jwks-encryption-key-quantum-vulnerable enc RSA 1024',
        'oauth2.jwks-rsa-key-short enc RSA 1024',
        `saml.signature-sha1 identityProvider ${ENTITY}`,
        `saml.signing-quantum-vulnerable identityProvider ${ENTITY}`,
        `saml.encryption-quantum-vulnerable identityProvider ${ENTITY}`,
        'secrets.signing-mapping-quantum-vulnerable ESV/am.services.oauth2.oidc.signing.RSA',
        'secrets.encryption-mapping-quantum-vulnerable ESV/am.services.oauth2.oidc.decryption.RSA.OAEP.256',
      ].sort()
    );
    expect(report.coverage.secretLabelsUnknown).toBe(1);
    expect(JSON.stringify(report)).not.toMatch(/MARKER|esv-marker/);
    const [sha1] = report.findings.filter(
      (finding) => finding.check === 'saml.signature-sha1'
    );
    expect(sha1.evidence).toEqual({
      role: 'identityProvider',
      signingAlgorithms: [RSA_SHA1],
      digestAlgorithms: [],
    });
  });

  it('takes a realm without a provider for one that publishes no key', async () => {
    status = { '/connect/jwk_uri': 404 };
    const report = await scan();
    expect(report.coverage.sourcesUnreadable).toEqual([]);
    expect(
      report.findings.filter((finding) => finding.check.startsWith('oauth2.'))
    ).toEqual([]);
  });

  it('is incomplete, and says why, when one source cannot be read', async () => {
    status = { '/connect/jwk_uri': 500 };
    const keys = await scan();
    expect(keys.exitCode).toBe(2);
    expect(keys.coverage.sourcesUnreadable).toEqual([
      {
        source: 'oauth2-jwks',
        error: 'Error reading security published keys (HTTP 500)',
      },
    ]);
    status = { 'exportmetadata.jsp': 500 };
    const saml = await scan();
    expect(saml.exitCode).toBe(2);
    expect(saml.coverage.sourcesUnreadable).toEqual([
      {
        source: 'saml-entities',
        error: 'Error reading security SAML entity 1 (HTTP 500)',
      },
    ]);
    status = { [`${ESV_STORE}/mappings`]: 403 };
    const secrets = await scan();
    expect(secrets.exitCode).toBe(2);
    expect(secrets.coverage.sourcesUnreadable).toEqual([
      {
        source: 'secret-mappings',
        error: 'Error reading security secret mappings (HTTP 403)',
      },
    ]);
    expect(Object.hasOwn(secrets.coverage, 'secretLabelsUnknown')).toBe(false);
  });

  it('finds a finding of each source again by its id', async () => {
    const report = await scan();
    const some = [
      'oauth2.jwks-signing-key-quantum-vulnerable',
      'saml.encryption-quantum-vulnerable',
      'secrets.encryption-mapping-quantum-vulnerable',
    ].map((check) =>
      report.findings.find((finding) => finding.check === check)
    );
    for (const finding of some) {
      requests.length = 0;
      const result = await findSecurityFinding({
        id: finding.id,
        realm: 'alpha',
        versions,
        now: NOW,
        state: tenant().state,
      });
      expect(result.status).toBe('found');
      expect(result.coverage.sourcesUnreadable).toEqual([]);
      expect(result.findings).toEqual([
        expect.objectContaining({ id: finding.id, check: finding.check }),
      ]);
      // each list is read once: the list that the search read is the one that is evaluated
      for (const part of ['jwk_uri', `${ESV_STORE}/mappings`])
        expect(
          requests.filter(({ line }) => decodeURIComponent(line).includes(part))
            .length
        ).toBeLessThanOrEqual(1);
    }
  });
});
