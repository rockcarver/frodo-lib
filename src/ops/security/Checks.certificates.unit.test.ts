/**
 * Run tests
 *
 *        npm run test:only -- src/ops/security/Checks.certificates
 *
 * The checks of the certificates of a Cloud Environment: what the source derives
 * from the metadata that the platform answers, which certificates are reported,
 * and that the findings belong to no realm. Hermetic: a loopback server, no
 * tenant and no recording.
 */
import http from 'http';
import { AddressInfo } from 'net';
import FrodoLib from '../../lib/FrodoLib';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { BUILTIN_SECURITY_CATALOGUE } from './Catalogue';
import { findSecurityFinding } from './Find';
import { scanSecurity } from './SecurityOps';
import type { SecurityScanReport } from './SecurityTypes';
import {
  deriveEnvCertificates,
  ENV_CERTIFICATES_CLOUD_ONLY,
  readEnvCertificatesSecuritySource,
} from './Sources/EnvCertificates';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
});
const NOW = new Date('2026-12-26T12:00:00.000Z');
const EXPIRED = 'env.certificate-expired';
const EXPIRING = 'env.certificate-expiring';
const CHECKS = [EXPIRED, EXPIRING];

/** A certificate as the platform answers it: its metadata, never the certificate itself. */
const certificate = (
  id: string,
  expireTime: string,
  over: Record<string, unknown> = {}
) => ({
  id,
  subject: `CN=${id}.example.com`,
  issuer: 'CN=Example CA',
  expireTime,
  validFromTime: '2026-01-01T00:00:00Z',
  subjectAlternativeNames: null,
  active: true,
  live: true,
  ...over,
});

const answer = [
  certificate('past', '2026-12-01T00:00:00Z'),
  certificate('soon', '2027-01-20T00:00:00Z'),
  certificate('later', '2028-01-01T00:00:00Z'),
  certificate('unused', '2025-01-01T00:00:00Z', {
    active: false,
    live: false,
  }),
];

describe('the source of the certificates', () => {
  it('derives one record for each certificate, with a bucket and never a number of days', () => {
    const records = deriveEnvCertificates(answer, NOW);
    expect(records.map((record) => [record._id, record.validity])).toEqual([
      ['past', 'expired'],
      ['soon', 'within30Days'],
      ['later', 'later'],
      ['unused', 'expired'],
    ]);
    expect(records[0]).toEqual({
      _id: 'past',
      subject: 'CN=past.example.com',
      issuer: 'CN=Example CA',
      expireTime: '2026-12-01T00:00:00Z',
      validity: 'expired',
      active: true,
      live: true,
    });
  });

  it('judges the moment of expiry and the thirtieth day', () => {
    const at = (expireTime: string) =>
      deriveEnvCertificates([certificate('c', expireTime)], NOW)[0].validity;
    expect(at('2026-12-26T12:00:00Z')).toBe('expired');
    expect(at('2026-12-26T12:00:01Z')).toBe('within30Days');
    expect(at('2027-01-25T12:00:00Z')).toBe('within30Days');
    expect(at('2027-01-25T12:00:01Z')).toBe('later');
  });

  it.each([
    ['not a list', { result: [] }, 'the answer is not a list'],
    ['an entry that is no object', ['x'], 'certificate 1'],
    ['no id', [certificate('', '2027-01-01T00:00:00Z')], 'certificate 1'],
    ['a date that is none', [certificate('c', 'soon')], 'certificate 1'],
    [
      'a flag that is missing',
      [certificate('c', '2027-01-01T00:00:00Z', { live: undefined })],
      'certificate 1',
    ],
    [
      'a subject that is not text',
      [certificate('c', '2027-01-01T00:00:00Z', { subject: 5 })],
      'certificate 1',
    ],
  ])(
    'is unreadable, never short, for an answer with %s',
    (_name, data, said) => {
      expect(() => deriveEnvCertificates(data, NOW)).toThrow(said);
    }
  );

  it('asks nothing of a deployment that is not Cloud', async () => {
    let reads = 0;
    await expect(
      readEnvCertificatesSecuritySource(
        {
          state: StateImpl({
            deploymentType: 'forgeops',
            host: 'https://example.invalid/am',
          }),
          now: NOW,
        },
        async () => {
          reads++;
          return [];
        }
      )
    ).rejects.toThrow(ENV_CERTIFICATES_CLOUD_ONLY);
    expect(reads).toBe(0);
  });
});

describe('the checks of the certificates', () => {
  const scan = (more: Record<string, unknown> = {}) =>
    scanSecurity({
      state,
      versions,
      checks: CHECKS,
      components: ['cloud'],
      now: NOW,
      readSource: () => deriveEnvCertificates(answer, NOW),
      ...more,
    });

  it('are bundled for Cloud, manual, of the family KEY and the component cloud', () => {
    expect(
      BUILTIN_SECURITY_CATALOGUE.checks
        .filter((check) => check.read === 'env-certificates')
        .map((check) => [check.id, check.risk, check.family])
    ).toEqual([
      [EXPIRED, 'medium', 'KEY'],
      [EXPIRING, 'low', 'KEY'],
    ]);
  });

  it('report a certificate in use that has expired or expires within 30 days, without a realm', async () => {
    const report = await scan();
    expect(
      report.findings.map((finding) => [finding.check, finding.subject.id])
    ).toEqual([
      [EXPIRED, 'past'],
      [EXPIRING, 'soon'],
    ]);
    for (const finding of report.findings) {
      expect(finding).toMatchObject({
        component: 'cloud',
        familyLabel: 'Keys and certificates (KEY)',
        subject: { type: 'env-certificate' },
      });
      expect(Object.hasOwn(finding, 'realm')).toBe(false);
    }
    expect(report.environment.realms).toEqual([]);
  });
});

describe('a scan that reads the certificates of a tenant', () => {
  let server: http.Server;
  let host: string;
  let status = 200;
  let served: unknown = answer;
  const requests: string[] = [];

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      request.resume();
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(status === 200 ? served : { code: status }));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', () => resolve())
    );
    host = `http://127.0.0.1:${(server.address() as AddressInfo).port}/am`;
  });
  beforeEach(() => {
    status = 200;
    served = answer;
    requests.length = 0;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const tenant = (scope = 'fr:idc:certificate:read') => {
    const frodo = FrodoLib({ host, deploymentType: 'cloud', realm: 'alpha' });
    frodo.state.setUseTokenCache(false);
    frodo.state.setServiceAccountId('service-account-1');
    frodo.state.setBearerTokenMeta({
      access_token: 'MARKER-A-0001',
      token_type: 'Bearer',
      scope,
      expires_in: 3600,
      expires: Date.now() + 3600 * 1000,
    } as never);
    (frodo.login as unknown as { getTokens: () => Promise<void> }).getTokens =
      async () => undefined;
    return frodo;
  };

  const scan = (
    more: Record<string, unknown> = {},
    frodo = tenant()
  ): Promise<SecurityScanReport> =>
    frodo.security.scan({
      versions,
      checks: CHECKS,
      components: ['cloud'],
      now: NOW,
      ...more,
    });

  it('makes one request and reads the certificates at the time of the scan', async () => {
    const report = await scan();
    expect(requests).toEqual(['GET /environment/certificates']);
    expect(report.findings.map((finding) => finding.subject.id)).toEqual([
      'past',
      'soon',
    ]);
    expect(report.coverage.sourcesUnreadable).toEqual([]);
  });

  it('judges the certificates at the as-of day of a preview', async () => {
    const report = await scan({ asOf: '2027-03-01' });
    // two findings of one risk are in the order of their ids
    expect(
      report.findings
        .map((finding) => [finding.check, finding.subject.id])
        .sort()
    ).toEqual([
      [EXPIRED, 'past'],
      [EXPIRED, 'soon'],
    ]);
    expect(report.nextBaseline).toBeUndefined();
  });

  it('judges a preview of today at the time of the run, as the scan of today does', async () => {
    served = [certificate('today', '2026-12-26T06:00:00Z')];
    const plain = await scan();
    const preview = await scan({ asOf: '2026-12-26' });
    expect(preview.preview).toBe(true);
    for (const report of [plain, preview])
      expect(report.findings.map((finding) => finding.check)).toEqual([
        EXPIRED,
      ]);
    const found = await findSecurityFinding({
      id: plain.findings[0].id,
      versions,
      now: NOW,
      asOf: '2026-12-26',
      state: tenant().state,
    });
    expect(found.status).toBe('found');
  });

  it('is incomplete when the certificates cannot be read, and for a credential without their scope', async () => {
    status = 403;
    const refused = await scan();
    expect(refused.exitCode).toBe(2);
    expect(refused.coverage.sourcesUnreadable).toEqual([
      expect.objectContaining({ source: 'env-certificates' }),
    ]);
    status = 200;
    const unscoped = await scan({}, tenant('fr:am:* fr:idm:*'));
    expect(unscoped.exitCode).toBe(2);
    expect(unscoped.findings).toEqual([]);
  });

  it('finds a certificate again by its id, with the reads of the library', async () => {
    const [finding] = (await scan()).findings;
    requests.length = 0;
    const result = await findSecurityFinding({
      id: finding.id,
      versions,
      now: NOW,
      state: tenant().state,
    });
    expect(result.status).toBe('found');
    expect(result.findings).toEqual([
      expect.objectContaining({ id: finding.id, check: EXPIRED }),
    ]);
    // the family of the id names the checks of published keys and secret mappings
    // too, so the search lists the realms (none here) before the certificates
    expect(requests).toEqual([
      'GET /am/json/global-config/realms/?_queryFilter=true',
      'GET /environment/certificates',
    ]);
  });
});
