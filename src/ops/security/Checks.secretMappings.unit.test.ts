/**
 * Run tests
 *
 *        npm run test:only -- src/ops/security/Checks.secretMappings
 *
 * The check of a secret mapping that names an ESV secret which does not exist,
 * against a tenant that is a server of the test on the loopback interface. No
 * tenant and no recording.
 */
import http from 'http';
import { AddressInfo } from 'net';
import FrodoLib from '../../lib/FrodoLib';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { BUILTIN_SECURITY_CATALOGUE } from './Catalogue';
import { findSecurityFinding } from './Find';
import type { SecurityScanReport } from './SecurityTypes';

const CHECK = 'secrets.mapping-secret-missing';
const SIBLING = 'secrets.signing-mapping-quantum-vulnerable';
const versions = { lib: NEWEST_VERSION };
const NOW = new Date('2026-12-26T12:00:00.000Z');

const SIGNING = 'am.services.oauth2.oidc.signing.RSA';
const OLDER = 'am.services.oauth2.stateless.signing.HMAC';
const HEALTHY = 'am.services.oauth2.oidc.decryption.RSA.OAEP.256';

const realm = '/am/json/realms/root/realms/alpha/realm-config';
const STORE = `${realm}/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV`;
const MAPPINGS = `${STORE}/mappings`;
const SECRETS = '/environment/secrets';

const mapping = (secretId: string, aliases: string[]) => ({
  _id: secretId,
  secretId,
  aliases,
});

describe('the bundled check of a mapping to a missing secret', () => {
  it('is a high risk of a Cloud deployment, in the family of the other checks of the mappings, without a schedule', () => {
    const definition = BUILTIN_SECURITY_CATALOGUE.checks.find(
      (check) => check.id === CHECK
    );
    expect([
      definition.family,
      definition.risk,
      definition.schedule,
      definition.applies.deployments,
      definition.read,
      definition.evidence,
      definition.mitigation.map((entry) => entry.strategy),
    ]).toEqual([
      'KEY',
      'high',
      undefined,
      ['cloud'],
      'secret-mapping-targets',
      ['label', 'aliasCount', 'missingCount', 'activeMissing'],
      ['manual'],
    ]);
  });
});

describe('a scan of a realm whose secret mappings name ESV secrets', () => {
  let server: http.Server;
  let host: string;
  const requests: string[] = [];
  let status: Record<string, number> = {};
  let secrets: string[] = [];
  let cut: string | null = null;

  const answer = (path: string): [number, unknown] => {
    for (const [part, code] of Object.entries(status))
      if (path.startsWith(part)) return [code, { code, message: 'MARKER' }];
    if (path.startsWith(MAPPINGS))
      return [
        200,
        {
          result: [
            mapping(SIGNING, ['esv-marker-gone']),
            mapping(OLDER, ['esv-marker-here', 'esv-marker-older']),
            mapping(HEALTHY, ['esv-marker-here']),
          ],
        },
      ];
    if (path === STORE)
      return [
        200,
        {
          _id: 'ESV',
          _type: { _id: 'GoogleSecretManagerSecretStoreProvider' },
        },
      ];
    if (path === SECRETS)
      return [
        200,
        {
          result: secrets.map((_id) => ({
            _id,
            description: 'marker-description',
          })),
          pagedResultsCookie: cut,
          remainingPagedResults: -1,
        },
      ];
    return [404, { code: 404 }];
  };

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      request.resume();
      const [code, body] = answer(decodeURIComponent(request.url));
      response.writeHead(code, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', () => resolve())
    );
    host = `http://127.0.0.1:${(server.address() as AddressInfo).port}/am`;
  });
  beforeEach(() => {
    status = {};
    secrets = ['esv-marker-here'];
    cut = null;
    requests.length = 0;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const tenant = ({
    scope = 'fr:am:* fr:idm:* fr:idc:esv:read',
    deploymentType = 'cloud',
  } = {}) => {
    const frodo = FrodoLib({ host, deploymentType, realm: 'alpha' });
    frodo.state.setUseTokenCache(false);
    frodo.state.setServiceAccountId('service-account-1');
    frodo.state.setCookieName('session-cookie');
    frodo.state.setUserSessionTokenMeta({ tokenId: 'MARKER-A-0002' } as never);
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
    session: Parameters<typeof tenant>[0] = {}
  ): Promise<SecurityScanReport> =>
    tenant(session).security.scan({
      realm: 'alpha',
      versions,
      checks: [CHECK, SIBLING],
      components: ['am'],
      now: NOW,
      ...more,
    });

  const reported = (report: SecurityScanReport, check = CHECK) =>
    report.findings
      .filter((finding) => finding.check === check)
      .map((finding) => finding.subject.id)
      .sort();

  const asked = (path: string) =>
    requests.filter((line) => decodeURIComponent(line).includes(path)).length;

  it('reports each mapping that names a secret which does not exist, with counts and neither an alias nor a secret name', async () => {
    const report = await scan();
    expect(report.coverage.sourcesUnreadable).toEqual([]);
    expect(reported(report)).toEqual([`ESV/${SIGNING}`, `ESV/${OLDER}`]);
    const [signing] = report.findings.filter(
      (finding) => finding.subject.id === `ESV/${SIGNING}`
    );
    expect(signing).toEqual(
      expect.objectContaining({
        check: CHECK,
        risk: 'high',
        title: `The secret mapping "ESV/${SIGNING}" names an ESV secret that does not exist`,
        evidence: {
          label: SIGNING,
          aliasCount: 1,
          missingCount: 1,
          activeMissing: true,
        },
      })
    );
    const [older] = report.findings.filter(
      (finding) =>
        finding.check === CHECK && finding.subject.id === `ESV/${OLDER}`
    );
    expect(older.evidence).toEqual({
      label: OLDER,
      aliasCount: 2,
      missingCount: 1,
      activeMissing: false,
    });
    expect(report.exitCode).toBe(1);
    expect(JSON.stringify(report)).not.toMatch(/MARKER|marker/);
    // the list of the secrets describes them and holds no value, and no secret is read by itself
    expect(requests.filter((line) => line.includes('/environment/'))).toEqual([
      `GET ${SECRETS}`,
    ]);
  });

  it('is high under every bundled profile', async () => {
    for (const profile of ['nist', 'pqc-strict']) {
      const report = await scan({ profile });
      expect(
        report.findings
          .filter((finding) => finding.check === CHECK)
          .map((finding) => finding.risk)
      ).toEqual(['high', 'high']);
    }
  });

  it('keeps the id of a finding and resolves it when the secret exists again', async () => {
    const first = await scan();
    const again = await scan({ baseline: first.nextBaseline });
    expect(again.findings.map((finding) => finding.id).sort()).toEqual(
      first.findings.map((finding) => finding.id).sort()
    );
    expect(JSON.stringify(first.nextBaseline)).not.toMatch(/marker/);
    secrets = ['esv-marker-here', 'esv-marker-gone', 'esv-marker-older'];
    const fixed = await scan({ baseline: first.nextBaseline });
    expect(reported(fixed)).toEqual([]);
    expect(
      fixed.gone.map((record) => [record.id, record.gone.outcome]).sort()
    ).toEqual(
      first.findings
        .filter((finding) => finding.check === CHECK)
        .map((finding) => [finding.id, 'resolved'])
        .sort()
    );
  });

  it.each<[string, () => void, Parameters<typeof tenant>[0], RegExp]>([
    [
      'the ESV secrets cannot be read',
      () => (status = { [SECRETS]: 500 }),
      {},
      /^Error reading security ESV secrets \(HTTP 500\)$/,
    ],
    [
      'the list of the ESV secrets was cut',
      () => (cut = 'next'),
      {},
      /^Error reading security ESV secrets: the list was cut/,
    ],
    [
      'the session has no scope for the ESV secrets',
      () => undefined,
      { scope: 'fr:am:* fr:idm:*' },
      /^Error reading security ESV secrets/,
    ],
  ])(
    'is incomplete and never passes when %s, and the other check of the mappings still runs',
    async (_name, arrange, session, error) => {
      arrange();
      const report = await scan({}, session);
      expect(report.exitCode).toBe(2);
      expect(report.coverage.sourcesUnreadable).toEqual([
        {
          source: 'secret-mapping-targets',
          error: expect.stringMatching(error),
        },
      ]);
      expect(reported(report)).toEqual([]);
      expect(reported(report, SIBLING)).toEqual([`ESV/${SIGNING}`]);
      expect(JSON.stringify(report)).not.toMatch(/MARKER|marker/);
    }
  );

  it('is incomplete when the mappings cannot be read', async () => {
    status = { [MAPPINGS]: 500 };
    const report = await scan({ checks: [CHECK] });
    expect(report.exitCode).toBe(2);
    expect(report.coverage.sourcesUnreadable).toEqual([
      {
        source: 'secret-mapping-targets',
        error: 'Error reading security secret mappings (HTTP 500)',
      },
    ]);
    expect(asked(SECRETS)).toBe(0);
  });

  it('is not run on another deployment, which has no ESV secrets', async () => {
    const report = await scan(
      { checks: [CHECK] },
      { deploymentType: 'forgeops' }
    );
    expect(report.findings).toEqual([]);
    expect(report.coverage.sourcesUnreadable).toEqual([]);
    expect(requests).toEqual([]);
  });

  it('finds a finding again by its id', async () => {
    const report = await scan();
    const [finding] = report.findings.filter(
      (item) => item.subject.id === `ESV/${SIGNING}` && item.check === CHECK
    );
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
      expect.objectContaining({ id: finding.id, check: CHECK }),
    ]);
    expect(asked(SECRETS)).toBe(1);
    // once to list the subjects of both sources of the mappings, once to evaluate the finding
    expect(asked(MAPPINGS)).toBe(2);
  });
});
