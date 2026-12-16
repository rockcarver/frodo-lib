/**
 * Run tests
 *
 *        npm run test:only OAuth2Clients.scan
 *
 * The OAuth2 clients source as a scan really reads it: no reader is given, so the scan builds the reader of the realm, which
 * pages through the real generator `readOAuth2ClientPages`. Only the request of the api layer is replaced by a failing one. No
 * tenant, no recording.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../../shared/State';
import { NEWEST_VERSION } from '../../../test/utils/SecurityCatalogueKit';

// the rest of the api module stays as it is: the scan imports every source
const actual = await import('../../../api/OAuth2ClientApi');
const getOAuth2Clients = jest.fn<(...args: any[]) => Promise<any>>();
jest.unstable_mockModule('../../../api/OAuth2ClientApi', () => ({
  ...actual,
  getOAuth2Clients,
}));

const { scanSecurity } = await import('../SecurityOps');

const versions = { lib: NEWEST_VERSION };
const CHECKS = ['oauth2.client.password-grant'];

const answer = (status: number, extra: object = {}): Error =>
  Object.assign(new Error('Request failed with status code'), {
    response: { status, data: { message: 'SECRET-BODY' } },
    config: { url: 'https://private-host.example/am/json/realms/alpha' },
    ...extra,
  });

const scan = (realm: string, failure: unknown) => {
  getOAuth2Clients.mockReset();
  getOAuth2Clients.mockRejectedValue(failure);
  return scanSecurity({
    state: StateImpl({
      deploymentType: 'cloud',
      host: 'https://example.invalid/am',
    }),
    realm,
    versions,
    checks: CHECKS,
  });
};

describe('the OAuth2 clients source, read by a scan through the real pages reader', () => {
  it.each([
    [401, 'Error reading security OAuth2 client pages (HTTP 401)'],
    [403, 'Error reading security OAuth2 client pages (HTTP 403)'],
    [404, 'Error reading security OAuth2 client pages (HTTP 404)'],
    [500, 'Error reading security OAuth2 client pages (HTTP 500)'],
    [502, 'Error reading security OAuth2 client pages (HTTP 502)'],
  ])(
    'names the status %i in an incomplete scan of a realm that is not the root',
    async (status, error) => {
      const result = await scan('/alpha', answer(status));
      expect(result.exitCode).toBe(2);
      expect(result.coverage.sourcesNotApplicable).toEqual([]);
      expect(result.coverage.sourcesUnreadable).toEqual([
        expect.objectContaining({ source: 'oauth2-clients', error }),
      ]);
      expect(JSON.stringify(result)).not.toMatch(/SECRET|private-host|Bearer/);
    }
  );

  it('names a code of the transport when the failure has no status', async () => {
    const result = await scan(
      '/alpha',
      Object.assign(new Error('connect failed'), { code: 'ECONNRESET' })
    );
    expect(result.coverage.sourcesUnreadable).toEqual([
      expect.objectContaining({
        source: 'oauth2-clients',
        error: 'Error reading security OAuth2 client pages (ECONNRESET)',
      }),
    ]);
  });

  it('keeps the refusal of the root realm of Cloud not applicable, and any other failure of it unreadable with its status', async () => {
    const refused = await scan('/', answer(403));
    expect(refused.exitCode).toBe(0);
    expect(refused.coverage.sourcesUnreadable).toEqual([]);
    expect(
      refused.coverage.sourcesNotApplicable.map(({ source }) => source)
    ).toEqual(['oauth2-clients']);
    const failed = await scan('/', answer(500));
    expect(failed.exitCode).toBe(2);
    expect(failed.coverage.sourcesUnreadable).toEqual([
      expect.objectContaining({
        source: 'oauth2-clients',
        error: 'Error reading security OAuth2 client pages (HTTP 500)',
      }),
    ]);
  });
});
