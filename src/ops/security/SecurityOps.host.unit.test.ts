/**
 * Run tests
 *
 *        npm run test:only SecurityOps.host.unit
 *
 * The host of the connection goes into the environment of a scan report and
 * into the environment of the baseline that a scan makes. Both are made to be
 * passed on (a file, a pasted result), so a host that was typed with user info
 * (`https://user:password@host/am`) must not put the user name or the password
 * there. A host without user info comes out as it went in.
 */
import { inspect } from 'util';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { FrodoError } from '../FrodoError';
import { SECURITY_CAPABILITIES } from './Catalogue';
import { scanSecurity } from './SecurityOps';

const USER = 'hostuser';
const PASSWORD = 'Pw1canary';

function scanWith(host: unknown, extra: Record<string, unknown> = {}) {
  return scanSecurity({
    state: StateImpl({
      deploymentType: 'cloud',
      host: host as string,
      realm: 'alpha',
      frodoVersion: `${SECURITY_CAPABILITIES.baseline} (display)`,
    }),
    realm: 'alpha',
    versions: { lib: NEWEST_VERSION },
    checks: ['authn.lockout-disabled'],
    readSource: () => ({
      accountlockout: { loginFailureLockoutMode: false, loginFailureCount: 5 },
    }),
    ...extra,
  });
}

/** Every way that the secret of a typed host can show up in a serialised result. */
function expectNoSecret(serialised: string) {
  for (const secret of [USER, PASSWORD]) {
    expect(serialised).not.toContain(secret);
    expect(serialised).not.toContain(encodeURIComponent(secret));
    expect(serialised).not.toContain(Buffer.from(secret).toString('base64'));
  }
  expect(serialised).not.toContain('%40');
}

const savedHost = process.env.FRODO_HOST;
beforeEach(() => {
  delete process.env.FRODO_HOST;
});
afterAll(() => {
  if (savedHost === undefined) delete process.env.FRODO_HOST;
  else process.env.FRODO_HOST = savedHost;
});

describe('the host in the environment of a scan report and of its baseline', () => {
  it.each([
    [
      'a user and a password',
      `https://${USER}:${PASSWORD}@openam-matrix.example.com/am`,
      'https://openam-matrix.example.com/am',
    ],
    [
      'an upper case scheme',
      `HTTPS://${USER}:${PASSWORD}@Openam-Matrix.Example.com/am`,
      'HTTPS://Openam-Matrix.Example.com/am',
    ],
    [
      'an at sign in the password',
      `https://${USER}:${PASSWORD}@x@openam-matrix.example.com/am`,
      'https://openam-matrix.example.com/am',
    ],
    [
      'only a user',
      `https://${USER}@openam-matrix.example.com/am`,
      'https://openam-matrix.example.com/am',
    ],
    [
      'an encoded password',
      `https://${USER}:${PASSWORD}%40x@openam-matrix.example.com/am`,
      'https://openam-matrix.example.com/am',
    ],
    [
      'no scheme',
      `//${USER}:${PASSWORD}@openam-matrix.example.com/am`,
      '//openam-matrix.example.com/am',
    ],
    [
      'an IPv6 address and a port',
      `https://${USER}:${PASSWORD}@[::1]:8443/am`,
      'https://[::1]:8443/am',
    ],
    [
      'three slashes, which a URL parser reads as two',
      `http:///${USER}:${PASSWORD}@openam-matrix.example.com/am`,
      'http:///openam-matrix.example.com/am',
    ],
    [
      'one slash',
      `https:/${USER}:${PASSWORD}@openam-matrix.example.com/am`,
      'https:/openam-matrix.example.com/am',
    ],
    [
      'a blank in front',
      ` https://${USER}:${PASSWORD}@openam-matrix.example.com/am`,
      ' https://openam-matrix.example.com/am',
    ],
  ])(
    'holds nothing of the user info: %s',
    async (_what, host, expectedHost) => {
      const report = await scanWith(host);
      expect(report.environment.host).toBe(expectedHost);
      expect(
        (report.nextBaseline as { environment: { host?: string } }).environment
          .host
      ).toBe(expectedHost);
      expectNoSecret(JSON.stringify(report));
      expectNoSecret(inspect(report, { depth: null }));
    }
  );

  it('holds nothing of the user info when the scan is run again on its baseline', async () => {
    const host = `https://${USER}:${PASSWORD}@openam-matrix.example.com/am`;
    const first = await scanWith(host);
    const second = await scanWith(host, { baseline: first.nextBaseline });
    expect(second.exitCode).toBe(0);
    expectNoSecret(JSON.stringify(second));
  });

  it('holds nothing of the user info when the scan fails and when it is refused', async () => {
    const host = `https://${USER}:${PASSWORD}@openam-matrix.example.com/am`;
    const incomplete = await scanWith(host, {
      readSource: () => {
        throw new Error('fake source unavailable');
      },
    });
    expect(incomplete.exitCode).toBe(2);
    expectNoSecret(JSON.stringify(incomplete));
    const error = await scanWith(host, { baseline: 'not a baseline' }).then(
      () => undefined,
      (caught: unknown) => caught
    );
    expect(error).toBeInstanceOf(FrodoError);
    expectNoSecret(JSON.stringify(error));
    expectNoSecret(inspect(error, { depth: null }));
  });

  it.each([
    'https://openam-matrix.example.com/am',
    'https://openam-matrix.example.com:8443/am',
    'https://openam-matrix.example.com',
    'https://openam-matrix.example.com/',
    'https://openam-matrix.example.com/am/',
    'HTTPS://Openam-Matrix.Example.com/AM',
    'http://localhost:8080/openam',
    'https://[::1]:8443/am',
    'openam-matrix.example.com/am',
    'https://openam-matrix.example.com/am/a@b',
  ])('keeps the host %j as it is', async (host) => {
    const report = await scanWith(host);
    expect(report.environment.host).toBe(host);
    expect(
      (report.nextBaseline as { environment: { host?: string } }).environment
        .host
    ).toBe(host);
  });

  it('leaves out the host when the state has none', async () => {
    const report = await scanWith(undefined);
    expect(report.environment.host).toBeUndefined();
    expect(JSON.parse(JSON.stringify(report)).environment).not.toHaveProperty(
      'host'
    );
  });

  it('reports a value that is not text as it is, without throwing', async () => {
    const report = await scanWith(42);
    expect(report.environment.host).toBe(42);
  });

  it('is not slowed down by a host that holds a hundred thousand at signs', async () => {
    const host = `https://${'@'.repeat(100_000)}${USER}:${PASSWORD}@openam-matrix.example.com/am`;
    const started = Date.now();
    const report = await scanWith(host);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(report.environment.host).toBe(
      'https://openam-matrix.example.com/am'
    );
    expectNoSecret(JSON.stringify(report));
  });

  it('is not slowed down by a host of a million characters', async () => {
    const host = `https://${'a'.repeat(1_000_000)}`;
    const report = await scanWith(host);
    expect(report.environment.host).toBe(host);
  });
});
