/**
 * Run tests
 *
 *        npm run test:only MitigateDetailed.unit
 *
 * What the code that writes needs from the plan of a finding, which the public
 * plan does not return: the check of the loaded catalogue, the live data that
 * the plan was resolved and proven on, and the parameters. It is one code path
 * with the public plan. And the digest of the raw writes of a plan, which is
 * refused with a `FrodoError` for writes that cannot be written out. No tenant
 * and no recording: the sources are answered by `readSource`.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { FrodoError } from '../FrodoError';
import { loadSecurityCatalogue, SECURITY_CAPABILITIES } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import {
  resolveSecurityWritePlans,
  resolveSecurityWritePlansDetailed,
} from './Mitigate';
import {
  planMitigation,
  scanSecurity,
  type ScanSecurityOptions,
} from './SecurityOps';
import type {
  SecurityCatalogueDocument,
  SecurityCheck,
  SecurityFinding,
  SecuritySourceName,
} from './SecurityTypes';

const policy = policyJson as Record<string, unknown>;
const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
});
const loaded = loadSecurityCatalogue({ policy, versions, mode: 'author' });
const TREE_COOKIE = 'authn.tree-cookie-not-httponly';
const LOCKOUT = 'authn.lockout-disabled';

type Answers = Partial<Record<SecuritySourceName, unknown>>;
const readerOf = (answers: Answers) =>
  jest.fn((name: SecuritySourceName) => {
    if (!(name in answers))
      throw new Error(`the source ${name} was read, and nobody expected it`);
    return structuredClone(answers[name]);
  });

const settings = (httpOnly: boolean) => ({
  _id: '',
  _rev: '7',
  trees: { authenticationTreeCookieHttpOnly: httpOnly, other: 'kept' },
  security: { sharedSecret: { $string: '&{am.authentication.shared.secret}' } },
  accountlockout: { loginFailureLockoutMode: false, loginFailureCount: 5 },
});

const scan = async (
  checks: string[],
  readSource: ScanSecurityOptions['readSource'],
  extra: Partial<ScanSecurityOptions> = {}
): Promise<SecurityFinding[]> =>
  (
    await scanSecurity({
      state,
      realm: 'alpha',
      versions,
      checks,
      readSource,
      ...extra,
    })
  ).findings;

const resolveOptions = (
  findings: SecurityFinding[],
  readSource: ReturnType<typeof readerOf>,
  extra: { loaded?: typeof loaded; params?: Record<string, never> } = {}
) => ({
  findings,
  loaded: extra.loaded ?? loaded,
  policy,
  deployment: 'cloud' as const,
  realm: '/alpha',
  readSource,
});

describe('the plan with what it was resolved from', () => {
  const answers = { 'authn-settings': settings(false) };

  it('gives, for a plan that is ready, the check of the catalogue, the live data and the parameters', async () => {
    const findings = await scan([TREE_COOKIE], readerOf(answers));
    expect(findings).toHaveLength(1);
    const [detail] = await resolveSecurityWritePlansDetailed(
      resolveOptions(findings, readerOf(answers))
    );
    expect(detail.plan.status).toBe('ready');
    expect(detail.check).toBe(loaded.checks.find((c) => c.id === TREE_COOKIE));
    expect(detail.check?.origin).toBe('frodo');
    expect(detail.data).toEqual(settings(false));
    expect(detail.params).toEqual({});
  });

  it('is the live object that the plan was proven on, and not a copy that a caller could have passed', async () => {
    const live = settings(false);
    const findings = await scan([TREE_COOKIE], readerOf(answers));
    const [detail] = await resolveSecurityWritePlansDetailed(
      resolveOptions(
        findings,
        jest.fn(() => live) as unknown as ReturnType<typeof readerOf>
      )
    );
    expect(detail.data).toBe(live);
    // the plan did not change the live data
    expect(live).toEqual(settings(false));
  });

  it('gives the plans that the public function gives, to the last member', async () => {
    const findings = await scan([TREE_COOKIE, LOCKOUT], readerOf(answers));
    expect(findings).toHaveLength(2);
    const publicPlans = await resolveSecurityWritePlans(
      resolveOptions(findings, readerOf(answers))
    );
    const detailed = await resolveSecurityWritePlansDetailed(
      resolveOptions(findings, readerOf(answers))
    );
    expect(detailed.map((detail) => detail.plan)).toEqual(publicPlans);
    expect(publicPlans.map((plan) => plan.status)).toEqual(['ready', 'ready']);
    // and the facade function is the public one
    expect(
      await planMitigation({
        state,
        findings,
        versions,
        readSource: readerOf(answers),
      })
    ).toEqual(publicPlans);
  });

  it.each([
    ['gone', 'a finding that is not there any more', true],
    ['changed', 'a finding whose fingerprint differs', false],
  ])(
    'gives no check, data or parameters for a plan that is %s (%s)',
    async (status, _what, gone) => {
      const findings = await scan([TREE_COOKIE], readerOf(answers));
      const now = gone
        ? { 'authn-settings': settings(true) }
        : {
            'authn-settings': {
              ...settings(false),
              trees: {
                authenticationTreeCookieHttpOnly: false,
                other: 'kept',
              },
              accountlockout: undefined,
            },
          };
      const stale = gone
        ? findings
        : findings.map((finding) => ({ ...finding, fingerprint: 'x' }));
      const [detail] = await resolveSecurityWritePlansDetailed(
        resolveOptions(stale, readerOf(now))
      );
      expect(detail.plan.status).toBe(status);
      expect(Object.keys(detail)).toEqual(['plan']);
    }
  );

  it('gives no check, data or parameters for a plan that is refused or manual', async () => {
    const findings = await scan([TREE_COOKIE], readerOf(answers));
    const [unknown] = await resolveSecurityWritePlansDetailed(
      resolveOptions(
        [{ ...findings[0], check: 'xx.not-there' }],
        readerOf(answers)
      )
    );
    expect(unknown.plan.status).toBe('refused');
    expect(Object.keys(unknown)).toEqual(['plan']);
  });
});

describe('the plan of a finding whose simulation does not clear it', () => {
  it('gives no check, data or parameters: only a plan that is ready is handed on to what writes', async () => {
    const answers = { 'authn-settings': settings(false) };
    const findings = await scan([TREE_COOKIE], readerOf(answers));
    const changed = structuredClone(loaded);
    (
      changed.checks.find((check) => check.id === TREE_COOKIE) as SecurityCheck
    ).mitigation[0].script = [
      { op: 'set', path: 'trees.authenticationTreeCookieHttpOnly', to: false },
    ] as never;
    const [detail] = await resolveSecurityWritePlansDetailed(
      resolveOptions(findings, readerOf(answers), { loaded: changed })
    );
    expect(detail.plan.status).toBe('refused');
    // the simulation ran and did not clear the finding
    expect(detail.plan.simulation?.clears).toBe(false);
    expect(detail.plan.writesDigest).toBeUndefined();
    expect(Object.keys(detail)).toEqual(['plan']);
  });
});

describe('the digest of the raw writes of a plan, for writes that cannot be written out', () => {
  const grants = 'advancedOAuth2ClientConfig.grantTypes';
  const grantCheck = (): SecurityCheck =>
    ({
      id: 'xx.grant',
      family: 'XGR',
      title: 'Client {element._id} has a grant that it should not have',
      name: 'A grant',
      risk: 'medium',
      explanation: 'The client has a grant that it should not have.',
      riskRationale: 'A made-up check for a unit test.',
      applies: { deployments: ['cloud'] },
      read: 'oauth2-clients',
      evaluate: {
        type: 'each',
        where: { path: grants, op: 'anyMatches', value: '^bad$' },
      },
      subject: { type: 'oauth2-client', id: '{element._id}' },
      evidence: [grants],
      mitigation: [
        {
          level: 1,
          strategy: 'assisted',
          summary: 'Remove the grant.',
          manual: { console: 'Clients' },
          reversible: true,
          preconditions: [],
          script: [{ op: 'remove-values', path: grants, values: ['bad'] }],
        },
      ],
      requires: { lib: SECURITY_CAPABILITIES.baseline },
      tests: [
        {
          name: 'a client with a grant',
          data: [
            { _id: 'c1', advancedOAuth2ClientConfig: { grantTypes: ['bad'] } },
          ],
          expect: 'finding',
        },
      ],
    }) as SecurityCheck;
  const layers: SecurityCatalogueDocument[] = [
    {
      schema: 1,
      catalogue: 'cust',
      namespace: 'xx',
      allowMitigations: true,
      checks: [grantCheck()],
    },
  ];
  // the grants of the client are a list that holds itself, as no JSON answer can: a seam of the test
  const cyclicClients = () => {
    const grantsList: unknown[] = ['bad', 'keep'];
    grantsList.push(grantsList);
    return [
      {
        _id: 'c1',
        advancedOAuth2ClientConfig: { grantTypes: grantsList },
      },
    ];
  };
  const plainClients = () => [
    {
      _id: 'c1',
      advancedOAuth2ClientConfig: { grantTypes: ['bad', 'keep'] },
    },
  ];

  it('plans a finding whose writes can be written out, with a digest', async () => {
    const readSource = jest.fn(() => plainClients());
    const findings = await scan(['xx.grant'], readSource, {
      layers,
      allowCustomMitigations: true,
    });
    const [plan] = await planMitigation({
      state,
      findings,
      versions,
      layers,
      allowCustomMitigations: true,
      readSource,
    });
    expect(plan.status).toBe('ready');
    expect(plan.writesDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  it('throws a FrodoError with a fixed message, and not the error of the engine, when the raw writes hold themselves', async () => {
    const scanned = await scan(
      ['xx.grant'],
      jest.fn(() => cyclicClients()),
      {
        layers,
        allowCustomMitigations: true,
      }
    );
    expect(scanned).toHaveLength(1);
    const error = await planMitigation({
      state,
      findings: scanned,
      versions,
      layers,
      allowCustomMitigations: true,
      readSource: jest.fn(() => cyclicClients()),
    }).then(
      (plans) => plans,
      (caught: unknown) => caught
    );
    expect(error).toBeInstanceOf(FrodoError);
    expect((error as FrodoError).message).toBe(
      'The raw writes of a plan cannot be written out, so no approval can be bound to them'
    );
  });
});
