/**
 * Run tests
 *
 *        npm run test:only CloudRoot.scan
 *
 * The root realm of a Cloud deployment through a whole scan: the session service, the OAuth2 provider and the password
 * policy are read through their adapters with a reader that fails, and the scan says what it makes of the failure. No tenant,
 * no recording.
 */
import StateImpl, { type State } from '../../../shared/State';
import { NEWEST_VERSION } from '../../../test/utils/SecurityCatalogueKit';
import { canonicalSecurityRealm } from '../Baseline';
import { scanSecurity, type ScanSecurityOptions } from '../SecurityOps';
import type { SecuritySourceName } from '../SecurityTypes';
import { readProviderSecuritySource } from './OAuth2Provider';
import { readPasswordSecuritySource } from './PasswordPolicy';
import { readSessionSecuritySource } from './SessionService';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
});

const scan = (options: Partial<ScanSecurityOptions> = {}) =>
  scanSecurity({ state, realm: 'alpha', versions, ...options });

describe('the root realm of a Cloud deployment, read through the real sources', () => {
  const NOT_OFFERED =
    'Not offered in the root realm of a Cloud deployment: the deployment refused the read';
  const CHECKS = [
    'session.idle-timeout-long',
    'session.max-time-long',
    'oauth2.pkce-not-enforced',
    'password.min-length',
    'password.no-dictionary',
    'password.no-repeated-characters',
  ];
  const refusal = Object.assign(new Error('refused'), {
    response: {
      status: 403,
      data: {
        message:
          'This operation is not available in PingOne Advanced Identity Cloud.',
      },
    },
  });
  const failing = (failure: unknown) =>
    (async () => {
      throw failure;
    }) as never;
  /** The three sources read through their adapters with a reader that fails; the others of the six answer nothing to find. */
  const reading =
    (target: State, failure: unknown) => (source: SecuritySourceName) => {
      switch (source) {
        case 'session-service':
          return readSessionSecuritySource({ state: target }, failing(failure));
        case 'oauth2-provider':
          return readProviderSecuritySource(
            { state: target },
            failing(failure)
          );
        case 'password-policy':
          return readPasswordSecuritySource(
            { realm: canonicalSecurityRealm(target.getRealm()), state: target },
            failing(failure)
          );
        default:
          return {};
      }
    };
  const targetOf = (realm: string) =>
    StateImpl({
      deploymentType: 'cloud',
      realm,
      host: 'https://openam-matrix.example.com/am',
    });

  it('lists the three sources as not applicable, does not call the realm incomplete and does not exit 2', async () => {
    const result = await scan({
      realm: '/',
      checks: CHECKS,
      readSource: reading(targetOf('/'), refusal),
    });
    expect(result.coverage.sourcesUnreadable).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(result.coverage.checksRun).toBe(0);
    expect(result.coverage.checksNotApplicable).toBe(6);
    expect(result.coverage.sourcesNotApplicable).toEqual([
      {
        source: 'session-service',
        reason: NOT_OFFERED,
        checks: ['session.idle-timeout-long', 'session.max-time-long'],
      },
      {
        source: 'oauth2-provider',
        reason: NOT_OFFERED,
        checks: ['oauth2.pkce-not-enforced'],
      },
      {
        source: 'password-policy',
        reason: NOT_OFFERED,
        checks: [
          'password.min-length',
          'password.no-repeated-characters',
          'password.no-dictionary',
        ],
      },
    ]);
    expect(result.notApplicable.map((entry) => entry.check).sort()).toEqual(
      [...CHECKS].sort()
    );
  });

  it('keeps the same refusal in another realm an incomplete scan that names the answer', async () => {
    const result = await scan({
      realm: '/alpha',
      checks: CHECKS,
      readSource: reading(targetOf('/alpha'), refusal),
    });
    expect(result.coverage.sourcesNotApplicable).toEqual([]);
    expect(result.exitCode).toBe(2);
    expect(
      result.coverage.sourcesUnreadable.map(({ source, error }) => [
        source,
        error,
      ])
    ).toEqual([
      ['session-service', 'Error reading security session service (HTTP 403)'],
      ['oauth2-provider', 'Error reading security OAuth2 provider (HTTP 403)'],
      [
        'password-policy',
        'Error reading security password policy fieldPolicy/alpha_user (HTTP 403)',
      ],
    ]);
  });

  it('keeps a server error in the root realm an incomplete scan that names the answer', async () => {
    const failure = Object.assign(new Error('failed'), {
      response: { status: 500, data: { message: 'a body that is not shown' } },
    });
    const result = await scan({
      realm: '/',
      checks: CHECKS,
      readSource: reading(targetOf('/'), failure),
    });
    expect(result.coverage.sourcesNotApplicable).toEqual([]);
    expect(result.exitCode).toBe(2);
    expect(result.coverage.sourcesUnreadable.map(({ error }) => error)).toEqual(
      [
        'Error reading security session service (HTTP 500)',
        'Error reading security OAuth2 provider (HTTP 500)',
        'Error reading security password policy fieldPolicy/user (HTTP 500)',
      ]
    );
    expect(JSON.stringify(result)).not.toContain('a body that is not shown');
  });

  it('lists the password policy of the root realm that is not found as not applicable, with a reason of its own', async () => {
    const notFound = Object.assign(new Error('not found'), {
      response: { status: 404, data: { message: 'a body that is not shown' } },
    });
    const result = await scan({
      realm: '/',
      checks: CHECKS,
      readSource: (source: SecuritySourceName) =>
        source === 'password-policy'
          ? reading(targetOf('/'), notFound)(source)
          : {},
    });
    expect(result.coverage.sourcesUnreadable).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(
      result.coverage.sourcesNotApplicable.map(({ source, reason }) => [
        source,
        reason,
      ])
    ).toEqual([
      [
        'password-policy',
        'Not offered in the root realm of a Cloud deployment: the root realm has no password policy',
      ],
    ]);
    expect(JSON.stringify(result)).not.toContain('a body that is not shown');
  });

  it('keeps the password policy of another realm that is not found an incomplete scan', async () => {
    const notFound = Object.assign(new Error('not found'), {
      response: { status: 404 },
    });
    const result = await scan({
      realm: '/alpha',
      checks: ['password.min-length'],
      readSource: reading(targetOf('/alpha'), notFound),
    });
    expect(result.coverage.sourcesNotApplicable).toEqual([]);
    expect(result.exitCode).toBe(2);
    expect(result.coverage.sourcesUnreadable.map(({ error }) => error)).toEqual(
      [
        'Error reading security password policy fieldPolicy/alpha_user (HTTP 404)',
      ]
    );
  });
});
