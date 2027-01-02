/**
 * Run tests
 *
 *        npm run test:only Mitigate.unit
 *
 * The plan of the mitigation of a finding on live data. No tenant and no
 * recording: the sources are answered by `readSource`, as in a scan.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { CALLER_SECRET, revoked } from '../../test/utils/HostileOptions';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import {
  findShortCollision,
  findShortCollisionBetween,
} from '../../test/utils/SecurityCollisionKit';
import { withPollutedPrototypes } from '../../test/utils/SecurityLoopbackKit';
import { FrodoError } from '../FrodoError';
import { loadSecurityCatalogue, SECURITY_CAPABILITIES } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import {
  securityFindingDigest,
  SecuritySourceNotApplicableError,
} from './Evaluate';
import {
  planMitigation,
  scanSecurity,
  type PlanSecurityMitigationOptions,
  type ScanSecurityOptions,
} from './SecurityOps';
import type {
  SecurityCatalogueDocument,
  SecurityCheck,
  SecurityFinding,
  SecurityScriptStep,
  SecuritySourceName,
  SecurityWritePlan,
} from './SecurityTypes';
import { readProviderSecuritySource } from './Sources/OAuth2Provider';

const __dirname = dirname(fileURLToPath(import.meta.url));
const policy = policyJson as Record<string, unknown>;
const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
});
const loaded = loadSecurityCatalogue({ policy, versions, mode: 'author' });
const bundled = (id: string): SecurityCheck =>
  loaded.checks.find((check) => check.id === id) as SecurityCheck;

type Answers = Partial<Record<SecuritySourceName, unknown>>;

/** A source reader that answers from the data (a copy each time) and fails on a source that nobody expects. */
const readerOf = (answers: Answers) =>
  jest.fn((name: SecuritySourceName) => {
    if (!(name in answers))
      throw new Error(`the source ${name} was read, and nobody expected it`);
    const answer = answers[name];
    return typeof answer === 'function' ? answer() : structuredClone(answer);
  });
const readsOf = (reader: ReturnType<typeof readerOf>): string[] =>
  reader.mock.calls.map((call) => call[0]);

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
const plan = (
  findings: SecurityFinding[],
  readSource: ScanSecurityOptions['readSource'],
  extra: PlanSecurityMitigationOptions = {}
): Promise<SecurityWritePlan[]> =>
  planMitigation({ state, findings, versions, readSource, ...extra });

const client = (id: string, grantTypes: unknown, extra = {}) => ({
  _id: id,
  advancedOAuth2ClientConfig: { grantTypes },
  ...extra,
});

/** A customer check that removes the grants `bad` from a client; every client with `bad` or `worse` is a finding. */
const grantCheck = (
  script: SecurityScriptStep[] = [
    {
      op: 'remove-values',
      path: 'advancedOAuth2ClientConfig.grantTypes',
      values: ['bad'],
    },
  ],
  over: Partial<SecurityCheck> = {}
): SecurityCheck =>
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
      where: {
        path: 'advancedOAuth2ClientConfig.grantTypes',
        op: 'anyMatches',
        value: '^(bad|worse)$',
      },
    },
    subject: { type: 'oauth2-client', id: '{element._id}' },
    evidence: ['advancedOAuth2ClientConfig.grantTypes'],
    mitigation: [
      {
        level: 1,
        strategy: 'assisted',
        summary: 'Remove the grant.',
        manual: { console: 'Clients' },
        reversible: true,
        preconditions: [],
        script,
      },
    ],
    requires: { lib: SECURITY_CAPABILITIES.baseline },
    tests: [
      {
        name: 'a client with a grant',
        data: [client('c1', ['bad'])],
        expect: 'finding',
      },
    ],
    ...over,
  }) as SecurityCheck;
const layerOf = (
  check: SecurityCheck,
  ...more: SecurityCheck[]
): SecurityCatalogueDocument => ({
  schema: 1,
  catalogue: 'cust',
  namespace: 'xx',
  checks: [check, ...more],
});

/** A customer check on the password policy: it is a finding while the policy has no validator of the type `zzz`. */
const policyCheck = (
  script: SecurityScriptStep[],
  id = 'xx.policy'
): SecurityCheck =>
  grantCheck(script, {
    id,
    family: 'XPO',
    read: 'password-policy',
    subject: { type: 'password-policy', id: '{realm}_user' },
    evidence: [{ name: 'validators', list: 'validator', path: 'type' }],
    evaluate: {
      type: 'lacks',
      from: 'validator',
      where: { path: 'type', op: 'eq', value: 'zzz' },
    },
    tests: [
      { name: 'no validator', data: { validator: [] }, expect: 'finding' },
    ],
  });

describe('every bundled check plans from its own fixtures', () => {
  const planned: { check: SecurityCheck; plan: SecurityWritePlan }[] = [];
  type Fixture = {
    check: SecurityCheck;
    data: unknown;
    params: Record<string, unknown>;
    expectTo?: unknown;
  };
  const cases: [string, Fixture][] = [];
  // the mitigation of a finding that belongs to no realm is not offered, and a
  // journey check with levels also reads what names the journey: it is planned,
  // at every level of every fixture, in the tests of the journey levels.
  // `authn.lockout-attempts-not-stored` does not apply to the `cloud` deployment
  // that this suite's `state` uses, so it has its own test below, under `classic`.
  const inRealm = loaded.checks.filter(
    (check) =>
      check.component === 'am' &&
      check.id !== 'authn.lockout-attempts-not-stored' &&
      !(check.read === 'journeys' && check.mitigation[0].strategy !== 'manual')
  );
  for (const check of inRealm)
    for (const fixture of check.tests ?? [])
      if (fixture.expect === 'finding')
        cases.push([
          `${check.id}: ${fixture.name}`,
          {
            check,
            data: fixture.data,
            params: fixture.params ?? {},
            expectTo: fixture.expectTo,
          },
        ]);
  // the two bundled checks that have no inline fixture
  cases.push(
    [
      'authn.demo-key-alias: the demo key alias',
      {
        check: bundled('authn.demo-key-alias'),
        data: { security: { keyAlias: 'test' } },
        params: {},
      },
    ],
    [
      'oauth2.client.idtoken-not-encrypted: an openid client',
      {
        check: bundled('oauth2.client.idtoken-not-encrypted'),
        data: [
          {
            _id: 'c1',
            coreOAuth2ClientConfig: { scopes: ['openid'] },
            signEncOAuth2ClientConfig: { idTokenEncryptionEnabled: false },
          },
        ],
        params: {},
      },
    ]
  );

  it.each(cases)('%s', async (_name, { check, data, params, expectTo }) => {
    const readSource = readerOf({ [check.read]: data });
    const findings = await scan([check.id], readSource);
    expect(findings.length).toBeGreaterThanOrEqual(1);
    const plans = await plan(findings, readSource, {
      params: { [check.id]: params },
    });
    expect(plans).toHaveLength(findings.length);
    // one read for the scan and one for the plan
    expect(readsOf(readSource)).toEqual([check.read, check.read]);
    for (const [index, found] of plans.entries()) {
      planned.push({ check, plan: found });
      expect(found.findingId).toBe(findings[index].id);
      expect(found.source).toBe(check.read);
      expect(found.fingerprint).toBe(findings[index].fingerprint);
      if (check.mitigation[0].strategy === 'manual') {
        expect(found).toMatchObject({ status: 'manual', writes: [] });
        expect(found.report).toEqual(findings[index].mitigation[0]);
        expect(found.simulation).toBeUndefined();
      } else {
        expect(found.status).toBe('ready');
        expect(found.simulation).toEqual({
          clears: true,
          remaining: 0,
          assertsOk: true,
        });
        // nothing in these fixtures is cut or masked, so the raw writes are the printed steps
        expect(found.writes).toEqual(found.report?.steps);
        if (!Object.keys(params).length)
          expect(found.report).toEqual(findings[index].mitigation[0]);
        expect(found.writes.some((step) => step.writes)).toBe(true);
        if (expectTo !== undefined)
          expect(found.writes.find((step) => step.writes)?.to).toEqual(
            expectTo
          );
      }
    }
  });

  it('plans authn.lockout-attempts-not-stored on a classic deployment, where it applies', async () => {
    const check = bundled('authn.lockout-attempts-not-stored');
    const classicState = StateImpl({
      deploymentType: 'classic',
      host: 'https://example.invalid/am',
      realm: 'alpha',
    });
    const data = {
      accountlockout: {
        loginFailureLockoutMode: true,
        storeInvalidAttemptsInDataStore: false,
      },
    };
    const readSource = readerOf({ [check.read]: data });
    const { findings } = await scanSecurity({
      state: classicState,
      realm: 'alpha',
      versions,
      checks: [check.id],
      readSource,
    });
    expect(findings).toHaveLength(1);
    const [found] = await planMitigation({
      state: classicState,
      findings,
      versions,
      readSource,
    });
    expect(found.status).toBe('ready');
    expect(found.writes.some((step) => step.writes)).toBe(true);
  });

  it('plans a ready mitigation for every guarded check of the catalogue and a manual one for every other check', () => {
    const guarded = inRealm
      .filter((check) => check.mitigation[0].strategy !== 'manual')
      .map((check) => check.id);
    expect(guarded.length).toBeGreaterThan(0);
    expect(
      [
        ...new Set(
          planned
            .filter((item) => item.plan.status === 'ready')
            .map((item) => item.check.id)
        ),
      ].sort()
    ).toEqual([...guarded].sort());
    const manual = inRealm
      .filter((check) => check.mitigation[0].strategy === 'manual')
      .map((check) => check.id);
    expect(
      [
        ...new Set(
          planned
            .filter((item) => item.plan.status === 'manual')
            .map((item) => item.check.id)
        ),
      ].sort()
    ).toEqual([...manual].sort());
  });
});

describe('the writes are raw and the report is printable', () => {
  const secret = 'canary-pw';
  const withSecret = ['https://user:', secret, '@host.example.com/cb'].join('');
  const longEntry = `${withSecret}/${'x'.repeat(5000)}`;
  const others = Array.from({ length: 1499 }, (_, index) => `grant-${index}`);
  const grants = ['password', longEntry, ...others];
  const answers: Answers = { 'oauth2-clients': [client('big', grants)] };

  it('keeps whole what the report cuts and masks', async () => {
    const findings = await scan(
      ['oauth2.client.password-grant'],
      readerOf(answers)
    );
    const [result] = await plan(findings, readerOf(answers));
    expect(result.status).toBe('ready');
    const remove = result.writes[0];
    expect(remove).toMatchObject({
      op: 'remove-values',
      path: 'advancedOAuth2ClientConfig.grantTypes',
      writes: true,
    });
    // the raw write holds every item and the whole text, unmasked
    expect(remove.from).toEqual(grants);
    expect(remove.to).toEqual(grants.slice(1));
    expect((remove.to as string[])[0]).toBe(longEntry);
    // the report holds 1000 items, a text of about 4096 characters, and the user info is masked
    const step = (result.report as NonNullable<typeof result.report>).steps[0];
    expect(step.to as string[]).toHaveLength(1000);
    expect((step.to as string[])[0].length).toBeLessThan(longEntry.length);
    expect(JSON.stringify(result.report)).not.toContain(secret);
    expect(JSON.stringify(result.writes)).toContain(secret);
  });

  it('copies the values it returns, so that they do not share anything with the source', async () => {
    const source = [client('c1', ['bad', 'keep'])];
    const readSource = readerOf({ 'oauth2-clients': () => source });
    const findings = await scan(
      ['oauth2.client.implicit-grant', 'xx.grant'],
      readSource,
      {
        layers: [layerOf(grantCheck())],
      }
    );
    expect(findings).toHaveLength(1);
    const [result] = await plan(findings, readSource, {
      layers: [layerOf(grantCheck())],
    });
    expect(result.status).toBe('ready');
    (result.writes[0].from as string[]).push('changed');
    (result.writes[0].to as string[]).push('changed');
    expect(source[0].advancedOAuth2ClientConfig.grantTypes).toEqual([
      'bad',
      'keep',
    ]);
  });

  it('simulates the raw writes, not the report: an assertion beyond the bound of the report holds', async () => {
    const check = grantCheck([
      {
        op: 'remove-values',
        path: 'advancedOAuth2ClientConfig.grantTypes',
        values: ['bad'],
      },
      {
        op: 'assert',
        that: {
          path: 'advancedOAuth2ClientConfig.grantTypes',
          op: 'containsAny',
          value: ['keep-1400'],
        },
      },
    ]);
    const list = [
      'bad',
      ...Array.from({ length: 1500 }, (_, index) => `keep-${index}`),
    ];
    const readSource = readerOf({ 'oauth2-clients': [client('c1', list)] });
    const layers = [layerOf(check)];
    const findings = await scan(['xx.grant'], readSource, { layers });
    const [result] = await plan(findings, readSource, { layers });
    expect(result.status).toBe('ready');
    expect(result.simulation).toEqual({
      clears: true,
      remaining: 0,
      assertsOk: true,
    });
    // the report is cut before keep-1400: it could not prove this
    expect(
      JSON.stringify(
        (result.report as NonNullable<typeof result.report>).steps[0].to
      )
    ).not.toContain('keep-1400');
  });

  it('plans a template that copies a value and a value that is an object', async () => {
    const check = grantCheck(
      [
        {
          op: 'set',
          path: 'advancedOAuth2ClientConfig.grantTypes',
          to: ['${param.grant}'],
        },
      ],
      {
        mitigation: [
          {
            level: 1,
            strategy: 'assisted',
            summary: 'Set the grant.',
            manual: { console: 'Clients' },
            reversible: true,
            preconditions: [],
            script: [
              {
                op: 'set',
                path: 'advancedOAuth2ClientConfig.grantTypes',
                to: ['${param.grant}'],
              },
            ],
            params: {
              grant: { type: 'string', default: 'authorization_code' },
            },
          },
        ],
      }
    );
    const readSource = readerOf({ 'oauth2-clients': [client('c1', ['bad'])] });
    const layers = [layerOf(check)];
    const findings = await scan(['xx.grant'], readSource, { layers });
    const params = { 'xx.grant': { grant: `${withSecret}-grant` } };
    const [result] = await plan(findings, readSource, { layers, params });
    expect(result.status).toBe('ready');
    expect(result.writes[0].to).toEqual([`${withSecret}-grant`]);
    expect(JSON.stringify(result.report?.steps)).not.toContain(secret);
  });
});

describe('a plan is as fresh as the read it comes from', () => {
  const lockout = (count = 5, on = false) => ({
    accountlockout: {
      loginFailureLockoutMode: on,
      loginFailureCount: count,
      lockoutDuration: 0,
      storeInvalidAttemptsInDataStore: true,
      loginFailureDuration: 300,
    },
  });
  const lockoutFindings = () =>
    scan(['authn.lockout-disabled'], readerOf({ 'authn-settings': lockout() }));

  it('reports a finding whose evidence changed as changed, with no writes', async () => {
    const findings = await lockoutFindings();
    const [result] = await plan(
      findings,
      readerOf({ 'authn-settings': lockout(9) })
    );
    expect(result).toMatchObject({
      findingId: findings[0].id,
      status: 'changed',
      source: 'authn-settings',
      writes: [],
    });
    expect(result.fingerprint).not.toBe(findings[0].fingerprint);
    expect(result.report).toBeUndefined();
    expect(result.reason).toBeDefined();
  });

  it('reports a finding that is not there any more as gone', async () => {
    const findings = await lockoutFindings();
    const [result] = await plan(
      findings,
      readerOf({ 'authn-settings': lockout(5, true) })
    );
    expect(result).toMatchObject({
      findingId: findings[0].id,
      status: 'gone',
      source: 'authn-settings',
      writes: [],
    });
    expect(result.subject).toBeUndefined();
  });

  it('reports an id that no finding of the check has as gone', async () => {
    const [finding] = await lockoutFindings();
    const [result] = await plan(
      [{ ...finding, id: 'SEC-ATH-00000000' }],
      readerOf({ 'authn-settings': lockout() })
    );
    expect(result.status).toBe('gone');
  });

  it('reports a source that cannot be read as unreadable, with the reason', async () => {
    const findings = await lockoutFindings();
    const [result] = await plan(findings, () => {
      throw new Error('the socket closed');
    });
    expect(result).toMatchObject({
      status: 'unreadable',
      source: 'authn-settings',
      writes: [],
    });
    expect(result.reason).toContain('the socket closed');
  });

  it('reports an answer that cannot be evaluated as unreadable', async () => {
    const findings = await scan(
      ['password.no-dictionary'],
      readerOf({ 'password-policy': { validator: [] } })
    );
    const [result] = await plan(
      findings,
      readerOf({ 'password-policy': { validator: 'not a list' } })
    );
    expect(result.status).toBe('unreadable');
    expect(result.reason).toContain('password.no-dictionary');
  });

  it('refuses a source that the deployment does not offer, without calling it unreadable', async () => {
    const findings = await lockoutFindings();
    const [result] = await plan(findings, () => {
      throw new SecuritySourceNotApplicableError(
        'The root realm of a Cloud tenant has no authentication settings'
      );
    });
    expect(result).toMatchObject({ status: 'refused', writes: [] });
    expect(result.reason).toContain('root realm');
  });

  it('refuses a check that the library does not load, and a check it does not know, without reading anything', async () => {
    const [finding] = await lockoutFindings();
    const readSource = readerOf({});
    const [old, unknown] = await plan(
      [finding, { ...finding, check: 'nobody.knows-this' }],
      readSource,
      { versions: { lib: '5.0.0-70' } }
    );
    expect(old).toMatchObject({ status: 'refused', writes: [] });
    expect(old.reason).toContain('needs frodo-lib >=');
    expect(unknown.status).toBe('refused');
    expect(unknown.reason).toContain('not known');
    expect(readSource).not.toHaveBeenCalled();
  });

  it('refuses a check that a layer switched off', async () => {
    const [finding] = await lockoutFindings();
    const [result] = await plan([finding], readerOf({}), {
      layers: [
        {
          schema: 1,
          catalogue: 'cust',
          namespace: 'xx',
          disable: ['authn.lockout-disabled'],
          checks: [],
        },
      ],
    });
    expect(result.status).toBe('refused');
    expect(result.reason).toContain('switched off');
  });

  it('refuses a parameter that is not valid, without reading anything', async () => {
    const readSource = readerOf({ 'password-policy': { validator: [] } });
    const findings = await scan(['password.min-length'], readSource);
    expect(findings).toHaveLength(1);
    readSource.mockClear();
    const [result] = await plan(findings, readSource, {
      params: { 'password.min-length': { minLength: 3 } },
    });
    expect(result).toMatchObject({ status: 'refused', writes: [] });
    expect(result.reason).toContain('parameter minLength has an invalid value');
    expect(readSource).not.toHaveBeenCalled();
  });

  it('refuses a check that does not apply to the deployment', async () => {
    const check = grantCheck();
    const readSource = readerOf({ 'oauth2-clients': [client('c1', ['bad'])] });
    const layers = [layerOf(check)];
    const findings = await scan(['xx.grant'], readSource, { layers });
    const [result] = await planMitigation({
      state: StateImpl({
        deploymentType: 'classic',
        host: 'https://example.invalid/am',
        realm: 'alpha',
      }),
      findings,
      versions,
      layers,
      readSource,
    });
    expect(result.status).toBe('refused');
    expect(result.reason).toContain('does not apply to this deployment');
  });

  it('refuses writes that do not make the finding go away, with the simulation and the report', async () => {
    const check = grantCheck();
    const answer = [client('c1', ['bad', 'worse'])];
    const layers = [layerOf(check)];
    const readSource = readerOf({ 'oauth2-clients': answer });
    const findings = await scan(['xx.grant'], readSource, { layers });
    const [result] = await plan(findings, readSource, { layers });
    expect(result).toMatchObject({
      status: 'refused',
      writes: [],
      simulation: { clears: false, remaining: 1, assertsOk: true },
    });
    expect(result.report?.steps).toHaveLength(1);
    expect(result.reason).toContain('do not make the finding go away');
  });

  it('gives the reason of the finding that stays when it stays and an assertion fails as well', async () => {
    const grants = 'advancedOAuth2ClientConfig.grantTypes';
    const check = grantCheck([
      { op: 'remove-values', path: grants, values: ['bad'] },
      {
        op: 'assert',
        that: { path: grants, op: 'containsAny', value: ['code'] },
      },
    ]);
    // `worse` is a finding too, so removing `bad` leaves the finding in place
    const readSource = readerOf({
      'oauth2-clients': [client('c1', ['bad', 'worse'])],
    });
    const layers = [layerOf(check)];
    const findings = await scan(['xx.grant'], readSource, { layers });
    const [result] = await plan(findings, readSource, { layers });
    expect(result).toMatchObject({
      status: 'refused',
      writes: [],
      simulation: { clears: false, remaining: 1, assertsOk: false },
    });
    expect(result.reason).toContain('go away');
  });

  it('gives the reason of a refusal that is true: an assertion that fails is not a finding that stays', async () => {
    const grants = 'advancedOAuth2ClientConfig.grantTypes';
    const check = grantCheck([
      { op: 'remove-values', path: grants, values: ['bad'] },
      {
        op: 'assert',
        that: { path: grants, op: 'containsAny', value: ['code'] },
      },
    ]);
    const readSource = readerOf({
      'oauth2-clients': [client('c1', ['bad'])],
    });
    const layers = [layerOf(check)];
    const findings = await scan(['xx.grant'], readSource, { layers });
    const [result] = await plan(findings, readSource, { layers });
    // the finding is gone from the copy, and the assertion does not hold on it
    expect(result).toMatchObject({
      status: 'refused',
      writes: [],
      simulation: { clears: false, remaining: 0, assertsOk: false },
    });
    expect(result.reason).toContain('assertion');
    expect(result.reason).not.toContain('go away');
  });

  it('refuses writes whose result cannot be evaluated, never calls them a clean copy', async () => {
    const check = policyCheck([
      { op: 'set', path: 'validator', to: 'not a list' },
    ]);
    const readSource = readerOf({ 'password-policy': { validator: [] } });
    const layers = [layerOf(check)];
    const findings = await scan(['xx.policy'], readSource, { layers });
    expect(findings).toHaveLength(1);
    const [result] = await plan(findings, readSource, { layers });
    expect(result).toMatchObject({
      status: 'refused',
      writes: [],
      simulation: { clears: false, remaining: 0 },
    });
    expect(result.reason).toContain('cannot be evaluated');
    expect(result.reason).not.toContain('go away');
  });

  it('refuses a mitigation that resolves to no write, and a step with no value to write', async () => {
    const readSource = readerOf({
      'password-policy': {
        validator: [{ type: 'length-based', enabled: true }],
      },
    });
    const none = policyCheck(
      [
        {
          op: 'add-element',
          to: 'validator',
          value: { type: 'zzz' },
          when: { path: 'validator', op: 'absent' },
        },
      ],
      'xx.none'
    );
    const nothing = policyCheck(
      [
        {
          op: 'foreach',
          in: 'validator',
          as: 'v',
          do: [
            {
              op: 'add-element',
              to: 'validator',
              value: '${v.minPasswordLength}',
            },
          ],
        },
      ],
      'xx.nothing'
    );
    const layers = [layerOf(none, nothing)];
    const findings = await scan(['xx.none', 'xx.nothing'], readSource, {
      layers,
    });
    expect(findings).toHaveLength(2);
    const results = await plan(findings, readSource, { layers });
    const byCheck = (id: string) =>
      results[findings.findIndex((finding) => finding.check === id)];
    expect(byCheck('xx.none').status).toBe('refused');
    expect(byCheck('xx.none').reason).toContain('no write');
    expect(byCheck('xx.nothing').status).toBe('refused');
    expect(byCheck('xx.nothing').reason).toContain('no value to write');
  });

  it('refuses a text whose template finds an object, which a report shows as omitted', async () => {
    const readSource = readerOf({
      'password-policy': {
        validator: [{ type: { nested: { token: 'x' } }, enabled: true }],
      },
    });
    const check = policyCheck([
      {
        op: 'foreach',
        in: 'validator',
        as: 'v',
        do: [
          {
            op: 'add-element',
            to: 'validator',
            value: { type: 'copy', label: 'copy of ${v.type}' },
          },
        ],
      },
    ]);
    const layers = [layerOf(check)];
    const findings = await scan(['xx.policy'], readSource, { layers });
    expect(findings).toHaveLength(1);
    // the report shows the object as omitted, and the scan does not fail
    expect(JSON.stringify(findings[0].mitigation[0].steps)).toContain(
      'copy of [object omitted]'
    );
    const [result] = await plan(findings, readSource, { layers });
    expect(result.status).toBe('refused');
    expect(result.reason).toContain('finds no single text');
    expect(result.writes).toEqual([]);
  });

  it('does not let a simulation change the writes it returns', async () => {
    const check = grantCheck(
      [
        {
          op: 'set',
          path: 'advancedOAuth2ClientConfig.grantTypes',
          to: [],
        },
        {
          op: 'add-element',
          to: 'advancedOAuth2ClientConfig.grantTypes',
          value: 'authorization_code',
        },
      ],
      {}
    );
    const readSource = readerOf({ 'oauth2-clients': [client('c1', ['bad'])] });
    const layers = [layerOf(check)];
    const findings = await scan(['xx.grant'], readSource, { layers });
    const [result] = await plan(findings, readSource, { layers });
    expect(result.status).toBe('ready');
    expect(result.writes[0].to).toEqual([]);
    expect(result.writes[1].to).toBe('authorization_code');
  });

  it('plans a finding whose id has the longer form that colliding ids get', async () => {
    const [finding] = await lockoutFindings();
    const digest = securityFindingDigest({
      component: 'am',
      check: 'authn.lockout-disabled',
      realm: '/alpha',
      subjectType: 'authn-settings',
      subjectId: '/alpha',
    });
    expect(finding.id).toBe(`SEC-ATH-${digest.slice(0, 8)}`);
    const longer = { ...finding, id: `SEC-ATH-${digest.slice(0, 12)}` };
    const [result] = await plan(
      [longer],
      readerOf({ 'authn-settings': lockout() })
    );
    expect(result).toMatchObject({ findingId: longer.id, status: 'ready' });
    const other = { ...finding, id: `SEC-ATH-${digest.slice(0, 8)}0000` };
    const [wrong] = await plan(
      [other],
      readerOf({ 'authn-settings': lockout() })
    );
    expect(wrong.status).toBe('gone');
  });

  it('plans a manual mitigation as manual, with the guidance and no writes', async () => {
    const readSource = readerOf({
      'oauth2-clients': [
        {
          _id: 'c1',
          coreOAuth2ClientConfig: { redirectionUris: ['http://a.example.com'] },
        },
      ],
    });
    const findings = await scan(
      ['oauth2.client.insecure-redirect'],
      readSource
    );
    const [result] = await plan(findings, readSource);
    expect(result).toMatchObject({ status: 'manual', writes: [] });
    expect(result.report?.manual?.docs?.length).toBeGreaterThan(0);
  });

  it('plans the assisted mitigation of a customer check as ready, with a warning', async () => {
    const readSource = readerOf({ 'oauth2-clients': [client('c1', ['bad'])] });
    const layers = [layerOf(grantCheck())];
    const findings = await scan(['xx.grant'], readSource, { layers });
    expect(findings).toHaveLength(1);
    const [ready] = await plan(findings, readSource, { layers });
    expect(ready.status).toBe('ready');
    expect(ready.report?.warning).toContain('Custom mitigation');
  });
});

describe('the finding that is passed in is trusted for four things only', () => {
  it('ignores a mitigation, a subject and an evidence that were changed on the way', async () => {
    const readSource = readerOf({
      'authn-settings': {
        accountlockout: {
          loginFailureLockoutMode: false,
          loginFailureCount: 5,
          lockoutDuration: 0,
          storeInvalidAttemptsInDataStore: true,
          loginFailureDuration: 300,
        },
      },
    });
    const [finding] = await scan(['authn.lockout-disabled'], readSource);
    const [honest] = await plan([finding], readSource);
    const forged = structuredClone(finding);
    forged.mitigation[0].strategy = 'manual';
    forged.mitigation[0].steps = [
      {
        op: 'set',
        path: 'accountlockout.loginFailureLockoutMode',
        to: 'forged',
        writes: true,
      },
    ];
    forged.mitigation[0].preconditions = [];
    forged.subject = { type: 'authn-settings', id: 'forged' };
    forged.evidence = { forged: true };
    forged.risk = 'info';
    forged.title = 'forged';
    const [tampered] = await plan([forged], readSource);
    expect(honest.status).toBe('ready');
    expect(tampered).toEqual(honest);
    expect(tampered.writes[0].to).toBe(true);
    expect(tampered.subject).toEqual(honest.subject);
  });

  it('never reads the mitigation that a finding holds, in whatever form it is', async () => {
    const readSource = readerOf({
      'authn-settings': {
        accountlockout: {
          loginFailureLockoutMode: false,
          loginFailureCount: 5,
          lockoutDuration: 0,
          storeInvalidAttemptsInDataStore: true,
          loginFailureDuration: 300,
        },
      },
    });
    const [finding] = await scan(['authn.lockout-disabled'], readSource);
    const [honest] = await plan([finding], readSource);
    expect(honest.status).toBe('ready');
    expect(honest.report).toEqual(finding.mitigation[0]);
    const withMitigation = (mitigation: unknown) =>
      ({ ...finding, mitigation }) as SecurityFinding;
    const throwing = withMitigation(undefined);
    Object.defineProperty(throwing, 'mitigation', {
      get: () => {
        throw new Error(CALLER_SECRET);
      },
      enumerable: true,
    });
    const absent = { ...finding } as Partial<SecurityFinding>;
    delete absent.mitigation;
    const forms: [string, SecurityFinding][] = [
      [
        'a report of an earlier release: one plan',
        withMitigation(finding.mitigation[0]),
      ],
      [
        'a list of plans that are not plans',
        withMitigation([CALLER_SECRET, null, 5]),
      ],
      [
        'a plan whose level is a text',
        withMitigation([{ ...finding.mitigation[0], level: '1' }]),
      ],
      [
        'the same level twice',
        withMitigation([finding.mitigation[0], finding.mitigation[0]]),
      ],
      ['no plan', withMitigation([])],
      ['a text', withMitigation(CALLER_SECRET)],
      ['null', withMitigation(null)],
      ['a revoked Proxy', withMitigation(revoked([finding.mitigation[0]]))],
      ['a getter that throws', throwing],
      ['none at all', absent as SecurityFinding],
    ];
    for (const [label, tampered] of forms) {
      const [result] = await plan([tampered], readSource);
      expect([label, result]).toEqual([label, honest]);
    }
    await withPollutedPrototypes(
      { mitigation: [{ level: 1 }], level: 1, hardStop: true },
      async () => {
        const [result] = await plan([absent as SecurityFinding], readSource);
        expect(result).toEqual(honest);
      }
    );
  });

  it('uses the check of the finding, not one that the finding invents', async () => {
    const readSource = readerOf({
      'authn-settings': {
        accountlockout: {
          loginFailureLockoutMode: false,
          loginFailureCount: 5,
          lockoutDuration: 0,
          storeInvalidAttemptsInDataStore: true,
          loginFailureDuration: 300,
        },
      },
    });
    const [finding] = await scan(['authn.lockout-disabled'], readSource);
    const [result] = await plan(
      [{ ...finding, check: 'authn.demo-key-alias' }],
      readSource
    );
    expect(result.status).toBe('gone');
  });
});

describe('a finding on a source of many pages, and two clients that share a cut id', () => {
  const pages = (list: unknown[][]) => () => ({
    async *[Symbol.asyncIterator]() {
      for (const page of list) yield structuredClone(page);
    },
  });

  it('plans a finding on the last of three pages, from the page that held it', async () => {
    const answer = pages([
      [client('a1', ['code']), client('a2', ['code'])],
      [client('b1', ['code']), client('b2', ['code'])],
      [client('c1', ['code']), client('c2', ['implicit', 'code'])],
    ]);
    const readSource = readerOf({ 'oauth2-clients': answer });
    const findings = await scan(['oauth2.client.implicit-grant'], readSource);
    expect(findings).toHaveLength(1);
    expect(findings[0].subject.id).toBe('c2');
    const [result] = await plan(findings, readSource);
    expect(result.status).toBe('ready');
    expect(result.writes[0].from).toEqual(['implicit', 'code']);
    expect(result.writes[0].to).toEqual(['code']);
    expect(readsOf(readSource)).toEqual(['oauth2-clients', 'oauth2-clients']);
  });

  const shared = 'c'.repeat(4200);
  const first = `${shared}-first`;
  const second = `${shared}-second`;

  it('resolves each of two clients that differ beyond the cut from its own element', async () => {
    const answer = [
      client(first, ['implicit', 'one']),
      client(second, ['implicit', 'two']),
    ];
    const readSource = readerOf({ 'oauth2-clients': answer });
    const findings = await scan(['oauth2.client.implicit-grant'], readSource);
    expect(findings).toHaveLength(2);
    expect(findings[0].subject.id).toBe(findings[1].subject.id);
    expect(findings[0].id).not.toBe(findings[1].id);
    const results = await plan(findings, readSource);
    for (const result of results) expect(result.status).toBe('ready');
    // the plan of a client is the plan of that client, whatever its cut id says
    const resultFor = (word: string) =>
      results[
        findings.findIndex((finding) =>
          JSON.stringify(finding.evidence).includes(`"${word}"`)
        )
      ];
    expect(resultFor('one').writes[0]).toMatchObject({
      from: ['implicit', 'one'],
      to: ['one'],
    });
    expect(resultFor('two').writes[0]).toMatchObject({
      from: ['implicit', 'two'],
      to: ['two'],
    });
  });

  it('does not let a client that clears speak for a client that does not', async () => {
    const check = grantCheck();
    const answer = [client(first, ['bad']), client(second, ['bad', 'worse'])];
    const readSource = readerOf({ 'oauth2-clients': answer });
    const layers = [layerOf(check)];
    const findings = await scan(['xx.grant'], readSource, { layers });
    expect(findings).toHaveLength(2);
    expect(findings[0].subject.id).toBe(findings[1].subject.id);
    const results = await plan(findings, readSource, { layers });
    const withWorse = findings.findIndex((finding) =>
      JSON.stringify(finding.evidence).includes('"worse"')
    );
    expect(withWorse).toBeGreaterThanOrEqual(0);
    // removing `bad` clears the first client, and leaves `worse` on the second
    expect(results[1 - withWorse].status).toBe('ready');
    expect(results[withWorse]).toMatchObject({
      status: 'refused',
      simulation: { clears: false, remaining: 1 },
    });
  });
});

describe('data that the writes do not fit', () => {
  const providerCheck = (): SecurityCheck =>
    grantCheck(
      [
        {
          op: 'set',
          path: 'advancedOAuth2Config.codeVerifierEnforced',
          to: 'true',
        },
      ],
      {
        id: 'xx.provider',
        family: 'XPR',
        title: 'The provider of {realm} does not enforce PKCE',
        read: 'oauth2-provider',
        evaluate: {
          type: 'property',
          path: 'advancedOAuth2Config.codeVerifierEnforced',
          op: 'absent',
        },
        subject: { type: 'oauth2-provider', id: '{realm}' },
        evidence: ['advancedOAuth2Config.codeVerifierEnforced'],
        tests: [{ name: 'absent', data: {}, expect: 'finding' }],
      }
    );
  const lockout = {
    accountlockout: {
      loginFailureLockoutMode: false,
      loginFailureCount: 5,
      lockoutDuration: 0,
      storeInvalidAttemptsInDataStore: true,
      loginFailureDuration: 300,
    },
  };
  const noCopy = { clears: false, remaining: 0, assertsOk: false };

  it('refuses the finding on the answer of a realm that has no OAuth2 provider, and plans the others of the call', async () => {
    const layers = [layerOf(providerCheck())];
    // the reader of the library answers null for a realm without a provider
    const noProvider = () =>
      readProviderSecuritySource({ state }, async () => null);
    const answers = {
      'oauth2-provider': noProvider,
      'authn-settings': lockout,
    };
    const findings = await scan(
      ['xx.provider', 'authn.lockout-disabled'],
      readerOf(answers),
      { layers }
    );
    expect(findings.map((finding) => finding.check).sort()).toEqual([
      'authn.lockout-disabled',
      'xx.provider',
    ]);
    const results = await plan(findings, readerOf(answers), {
      layers,
    });
    const byCheck = (check: string) =>
      results[findings.findIndex((finding) => finding.check === check)];
    expect(byCheck('xx.provider')).toMatchObject({
      status: 'refused',
      source: 'oauth2-provider',
      writes: [],
    });
    // no assertion ran on a copy that could not be built, and no finding was counted
    expect(byCheck('xx.provider').simulation).toEqual(noCopy);
    expect(byCheck('xx.provider').reason).toContain('cannot be evaluated');
    expect(byCheck('authn.lockout-disabled').status).toBe('ready');
  });

  it('refuses the finding of a bundled check on a null answer, and does not throw', async () => {
    const readSource = readerOf({
      'password-policy': () => null,
      'authn-settings': lockout,
    });
    const findings = await scan(
      ['password.no-dictionary', 'authn.lockout-disabled'],
      readSource
    );
    expect(findings).toHaveLength(2);
    const results = await plan(findings, readSource);
    expect(results.map((result) => result.status)).toEqual(
      findings.map((finding) =>
        finding.check === 'password.no-dictionary' ? 'refused' : 'ready'
      )
    );
    const refused = results.find((result) => result.status === 'refused');
    expect(refused).toMatchObject({ writes: [] });
    expect(refused?.simulation).toEqual(noCopy);
    expect(refused?.reason).toContain('cannot be evaluated');
  });

  it.each([
    ['a text', 'not an object'],
    ['a number', 7],
    ['a boolean', true],
  ])('refuses the finding on an answer that is %s', async (_name, answer) => {
    const layers = [layerOf(providerCheck())];
    const readSource = readerOf({ 'oauth2-provider': () => answer });
    const findings = await scan(['xx.provider'], readSource, {
      layers,
    });
    expect(findings).toHaveLength(1);
    const [result] = await plan(findings, readSource, {
      layers,
    });
    expect(result).toMatchObject({ status: 'refused', writes: [] });
    expect(result.simulation).toEqual(noCopy);
    expect(result.reason).toContain('cannot be evaluated');
  });
});

describe('an id that does not tell one live finding of the check of the finding', () => {
  const grants = 'advancedOAuth2ClientConfig.grantTypes';
  const uris = 'coreOAuth2ClientConfig.redirectionUris';
  // Two client ids that are the same for the first 4096 characters, and whose findings
  // of `xx.grant` in the realm alpha share the first 8 hex characters of their id
  // (found by a search over the suffixes, with the function that makes the digest).
  const prefix = `${'c'.repeat(4200)}-`;
  const shortOf = (check: string) => (id: string) =>
    securityFindingDigest({
      component: 'am',
      check,
      realm: '/alpha',
      subjectType: 'oauth2-client',
      subjectId: id,
    }).slice(0, 8);
  const [first, second] = findShortCollision(
    shortOf('xx.grant'),
    (index) => `${prefix}${index}`
  );
  const withUris = (id: string, grantTypes: string[], uri: string) =>
    client(id, grantTypes, {
      coreOAuth2ClientConfig: { redirectionUris: [uri] },
    });

  it('plans each client of a real collided pair from its own element, and refuses the one that stays a finding', async () => {
    // the second client has a reason that the mitigation does not touch
    const check = grantCheck(
      [{ op: 'remove-values', path: grants, values: ['bad'] }],
      {
        evaluate: {
          type: 'each',
          where: {
            any: [
              { path: grants, op: 'anyMatches', value: '^bad$' },
              { path: uris, op: 'anyMatches', value: '^http:' },
            ],
          },
        },
        evidence: [grants, uris],
      }
    );
    const layers = [layerOf(check)];
    const list = [
      withUris(first, ['bad'], 'https://ok.example.com/cb'),
      withUris(second, ['bad'], 'http://still-insecure.example.com/cb'),
    ];
    const findings = await scan(
      ['xx.grant'],
      readerOf({ 'oauth2-clients': list }),
      {
        layers,
      }
    );
    expect(findings).toHaveLength(2);
    // the ids collide on 8 characters, so the scan gives both the longer form
    expect(findings[0].subject.id).toBe(findings[1].subject.id);
    expect(findings[0].id.slice(0, 16)).toBe(findings[1].id.slice(0, 16));
    expect(findings[0].id).not.toBe(findings[1].id);
    expect(findings.every((finding) => finding.id.length > 16)).toBe(true);
    const staying = findings.find((finding) =>
      JSON.stringify(finding.evidence).includes('http://still-insecure')
    ) as SecurityFinding;
    const clearing = findings.find(
      (finding) => finding !== staying
    ) as SecurityFinding;
    for (const answer of [list, [...list].reverse()]) {
      const results = await plan(
        findings,
        readerOf({ 'oauth2-clients': answer }),
        { layers }
      );
      const of = (finding: SecurityFinding) =>
        results[findings.indexOf(finding)];
      expect(of(clearing)).toMatchObject({
        status: 'ready',
        subject: { id: clearing.subject.id },
      });
      expect(of(staying)).toMatchObject({
        status: 'refused',
        writes: [],
        simulation: { clears: false, remaining: 1 },
      });
      for (const finding of [staying, clearing]) {
        const [alone] = await plan(
          [finding],
          readerOf({ 'oauth2-clients': answer }),
          { layers }
        );
        expect(alone.status).toBe(finding === clearing ? 'ready' : 'refused');
      }
    }
  });

  it('refuses a short id that two live findings of the check now match, and never plans one of them', async () => {
    const check = grantCheck(
      [
        { op: 'set', path: uris, to: ['https://fixed.example.com/cb'] },
        { op: 'remove-values', path: grants, values: ['bad'] },
      ],
      { evidence: [grants] }
    );
    const layers = [layerOf(check)];
    // scanned before the second client existed: the id has its short form
    const [seen] = await scan(
      ['xx.grant'],
      readerOf({
        'oauth2-clients': [
          withUris(second, ['bad'], 'https://b.example.com/cb'),
        ],
      }),
      { layers }
    );
    expect(seen.id).toHaveLength('SEC-XGR-'.length + 8);
    // now both clients are there, the first of them first, with the same evidence
    const now = {
      'oauth2-clients': [
        withUris(first, ['bad'], 'https://a.example.com/cb'),
        withUris(second, ['bad'], 'https://b.example.com/cb'),
      ],
    };
    const [result] = await plan([seen], readerOf(now), { layers });
    expect(result).toMatchObject({
      findingId: seen.id,
      status: 'refused',
      source: 'oauth2-clients',
      writes: [],
    });
    expect(result.reason).toContain('more than one finding');
    expect(result.simulation).toBeUndefined();
  });

  it('plans two findings of two checks of one family from their own elements when their short ids are the same', async () => {
    const grants = 'advancedOAuth2ClientConfig.grantTypes';
    const only = (id: string, word: string) =>
      grantCheck([{ op: 'remove-values', path: grants, values: [word] }], {
        id,
        evaluate: {
          type: 'each',
          where: { path: grants, op: 'anyMatches', value: `^${word}$` },
        },
      });
    const layers = [
      layerOf(only('xx.grant', 'bad'), only('xx.grant2', 'worse')),
    ];
    // two clients, one for each check, whose two findings have the same id: the first
    // 8 hex characters of their digests are equal, and they are of one family
    const [idOne, idTwo] = findShortCollisionBetween(
      shortOf('xx.grant'),
      shortOf('xx.grant2'),
      (index) => `ca-${index}`,
      (index) => `cb-${index}`
    );
    const list = [
      client(idOne, ['bad', 'keep']),
      client(idTwo, ['worse', 'keep2']),
    ];
    const readSource = readerOf({ 'oauth2-clients': list });
    const [first] = await scan(['xx.grant'], readSource, { layers });
    const [second] = await scan(['xx.grant2'], readSource, { layers });
    expect(first.id).toBe(second.id);
    expect(first.id).toHaveLength('SEC-XGR-'.length + 8);
    expect(first.check).not.toBe(second.check);
    const results = await plan(
      [first, second],
      readerOf({ 'oauth2-clients': list }),
      {
        layers,
      }
    );
    expect(results.map((result) => result.status)).toEqual(['ready', 'ready']);
    expect(results.map((result) => result.subject?.id)).toEqual([idOne, idTwo]);
    expect(results[0].writes[0]).toMatchObject({
      from: ['bad', 'keep'],
      to: ['keep'],
    });
    expect(results[1].writes[0]).toMatchObject({
      from: ['worse', 'keep2'],
      to: ['keep2'],
    });
  });

  it('refuses a finding whose id belongs to another check of the same family', async () => {
    const readSource = readerOf({
      'oauth2-clients': [client('c1', ['implicit', 'password', 'code'])],
    });
    const found = await scan(
      ['oauth2.client.implicit-grant', 'oauth2.client.password-grant'],
      readSource
    );
    expect(found).toHaveLength(2);
    const implicit = found.find(
      (finding) => finding.check === 'oauth2.client.implicit-grant'
    ) as SecurityFinding;
    const password = found.find(
      (finding) => finding.check === 'oauth2.client.password-grant'
    ) as SecurityFinding;
    // the two ids have one family, and the finding below has the id of the one and the check of the other
    expect(implicit.id.slice(0, 8)).toBe(password.id.slice(0, 8));
    const forged = { ...implicit, check: 'oauth2.client.password-grant' };
    const results = await plan([implicit, forged, password], readSource);
    expect(results.map((result) => result.status)).toEqual([
      'ready',
      'refused',
      'ready',
    ]);
    expect(results[1].writes).toEqual([]);
    expect(results[1].report).toBeUndefined();
    expect(results[1].reason).toContain('does not belong to its check');
    expect(results[1].source).toBe('oauth2-clients');
    expect(results[0].report?.summary).toContain('implicit');
    expect(results[2].report?.summary).not.toContain('implicit');
  });

  it('refuses a finding whose id has the family of another check, or no id of this library, without reading anything', async () => {
    const [finding] = await scan(
      ['authn.lockout-disabled'],
      readerOf({
        'authn-settings': {
          accountlockout: { loginFailureLockoutMode: false },
        },
      })
    );
    const readSource = readerOf({});
    const results = await plan(
      [
        { ...finding, check: 'oauth2.client.implicit-grant' },
        { ...finding, id: finding.id.toLowerCase() },
        { ...finding, id: 'not an id' },
      ],
      readSource
    );
    for (const result of results) {
      expect(result).toMatchObject({ status: 'refused', writes: [] });
      expect(result.reason).toContain('does not belong to its check');
    }
    expect(readSource).not.toHaveBeenCalled();
  });
});

describe('several checks of one source, and several sources', () => {
  it('keeps a check that cannot be evaluated from making the plans of the other checks of its source unreadable', async () => {
    const good = {
      'oauth2-clients': [
        {
          _id: 'c1',
          advancedOAuth2ClientConfig: { grantTypes: ['implicit', 'code'] },
          coreOAuth2ClientConfig: {
            redirectionUris: ['http://x.example.com/cb'],
          },
        },
      ],
    };
    const readGood = readerOf(good);
    const found = await scan(
      ['oauth2.client.implicit-grant', 'oauth2.client.insecure-redirect'],
      readGood
    );
    expect(found).toHaveLength(2);
    // now the redirect addresses are a text, which only the second check cannot read
    const bad = {
      'oauth2-clients': [
        {
          _id: 'c1',
          advancedOAuth2ClientConfig: { grantTypes: ['implicit', 'code'] },
          coreOAuth2ClientConfig: {
            redirectionUris: 'http://x.example.com/cb',
          },
        },
      ],
    };
    const results = await plan(found, readerOf(bad));
    const by = Object.fromEntries(
      results.map((result, index) => [found[index].check, result])
    );
    expect(by['oauth2.client.implicit-grant'].status).toBe('ready');
    expect(by['oauth2.client.insecure-redirect']).toMatchObject({
      status: 'unreadable',
      source: 'oauth2-clients',
      writes: [],
    });
    expect(by['oauth2.client.insecure-redirect'].reason).toContain(
      'oauth2.client.insecure-redirect'
    );
  });

  it('refuses only the checks of a source that the deployment does not offer, and says which source it was', async () => {
    const answers = {
      'authn-settings': {
        accountlockout: {
          loginFailureLockoutMode: false,
          loginFailureCount: 5,
          lockoutDuration: 0,
          storeInvalidAttemptsInDataStore: true,
          loginFailureDuration: 300,
        },
      },
      'session-service': { maxIdleTime: 120, maxSessionTime: 1200 },
    };
    const found = await scan(
      ['authn.lockout-disabled', 'session.idle-timeout-long'],
      readerOf(answers)
    );
    expect(found).toHaveLength(2);
    const results = await plan(
      found,
      readerOf({
        ...answers,
        'session-service': () => {
          throw new SecuritySourceNotApplicableError(
            'The service is not offered here'
          );
        },
      })
    );
    const by = Object.fromEntries(
      results.map((result, index) => [found[index].check, result])
    );
    expect(by['authn.lockout-disabled'].status).toBe('ready');
    expect(by['session.idle-timeout-long']).toMatchObject({
      status: 'refused',
      source: 'session-service',
      writes: [],
    });
    expect(by['session.idle-timeout-long'].reason).toContain(
      'not offered here'
    );
  });

  it('gives the plan of a manual mitigation the guidance of the live read, not of the finding that was passed in', async () => {
    const check = grantCheck([], {
      id: 'xx.man',
      family: 'XMA',
      mitigation: [
        {
          level: 1,
          strategy: 'manual',
          summary: 'Change the grant by hand.',
          manual: { console: 'Clients' },
          reversible: false,
          preconditions: [],
        },
      ] as SecurityCheck['mitigation'],
    });
    const layers = [layerOf(check)];
    const readSource = readerOf({ 'oauth2-clients': [client('c1', ['bad'])] });
    const [finding] = await scan(['xx.man'], readSource, { layers });
    const tampered = {
      ...finding,
      mitigation: [{ ...finding.mitigation[0], summary: 'Do something else.' }],
    };
    const [result] = await plan([tampered], readSource, { layers });
    expect(result).toMatchObject({ status: 'manual', writes: [] });
    expect(result.report).toEqual(finding.mitigation[0]);
    expect(result.report?.summary).toBe('Change the grant by hand.');
  });
});

describe('a plan reads only what it needs, once', () => {
  const answers: Answers = {
    'authn-settings': {
      accountlockout: {
        loginFailureLockoutMode: false,
        loginFailureCount: 5,
        lockoutDuration: 0,
        storeInvalidAttemptsInDataStore: true,
        loginFailureDuration: 300,
      },
    },
    'session-service': { maxIdleTime: 120, maxSessionTime: 1200 },
    'oauth2-clients': [client('c1', ['implicit', 'password'])],
  };

  it('reads the one source of an authentication finding and nothing else', async () => {
    const [finding] = await scan(['authn.lockout-disabled'], readerOf(answers));
    const readSource = readerOf(answers);
    const [result] = await plan([finding], readSource);
    expect(result.status).toBe('ready');
    expect(readsOf(readSource)).toEqual(['authn-settings']);
  });

  it('reads each source once for any number of findings', async () => {
    const checks = [
      'authn.lockout-disabled',
      'session.idle-timeout-long',
      'session.max-time-long',
      'oauth2.client.implicit-grant',
      'oauth2.client.password-grant',
    ];
    const findings = await scan(checks, readerOf(answers));
    expect(findings.length).toBe(5);
    const readSource = readerOf(answers);
    const results = await plan(findings, readSource);
    expect(results.map((result) => result.status)).toEqual(
      findings.map(() => 'ready')
    );
    expect(readsOf(readSource).sort()).toEqual([
      'authn-settings',
      'oauth2-clients',
      'session-service',
    ]);
  });

  it('plans nothing and reads nothing for no finding', async () => {
    const readSource = readerOf({});
    expect(await plan([], readSource)).toEqual([]);
    // no finding has no realm, so a realm that is asked for is not compared with one
    expect(await plan([], readSource, { realm: 'bravo' })).toEqual([]);
    expect(readSource).not.toHaveBeenCalled();
  });

  it('refuses a list that holds something that is not a finding, with a FrodoError', async () => {
    const readSource = readerOf({});
    const [finding] = await scan(
      ['authn.lockout-disabled'],
      readerOf({
        'authn-settings': {
          accountlockout: { loginFailureLockoutMode: false },
        },
      })
    );
    for (const [entries, position] of [
      [[null], 0],
      [[undefined], 0],
      [['SEC-ATH-00000000'], 0],
      [[{ ...finding, id: 7 }], 0],
      [[{ ...finding, check: undefined }], 0],
      [[{ ...finding, realm: null }], 0],
      [[finding, null], 1],
      [[finding, finding, 'text'], 2],
    ] as [unknown[], number][])
      await expect(plan(entries as never, readSource)).rejects.toThrow(
        `The entry ${position} of the findings to plan is not a finding`
      );
    for (const notAList of ['not a list', null, undefined, { length: 0 }])
      await expect(plan(notAList as never, readSource)).rejects.toThrow(
        'The findings to plan are not a list'
      );
    expect(readSource).not.toHaveBeenCalled();
  });

  it('refuses findings of two realms and a realm that is not theirs', async () => {
    const readSource = readerOf(answers);
    const [finding] = await scan(['authn.lockout-disabled'], readSource);
    const [other] = await scan(['authn.lockout-disabled'], readSource, {
      realm: 'bravo',
    });
    await expect(plan([finding, other], readSource)).rejects.toThrow(
      FrodoError
    );
    await expect(
      plan([finding], readSource, { realm: 'bravo' })
    ).rejects.toThrow(FrodoError);
    await expect(
      plan([other], readSource, { realm: '/bravo/' })
    ).resolves.toHaveLength(1);
    expect(readsOf(readSource)).toEqual([
      'authn-settings',
      'authn-settings',
      'authn-settings',
    ]);
  });
});

describe('a plan holds nothing that it should not', () => {
  it('leaves a secret that sits in the source out of the plan', async () => {
    const planted = 'planted-shared-secret-value';
    const answers: Answers = {
      'authn-settings': {
        accountlockout: {
          loginFailureLockoutMode: false,
          loginFailureCount: 5,
          lockoutDuration: 0,
          storeInvalidAttemptsInDataStore: true,
          loginFailureDuration: 300,
        },
        security: { sharedSecret: planted },
      },
      'oauth2-clients': [
        client('c1', ['implicit', 'code'], {
          coreOAuth2ClientConfig: { clientSecret: planted },
        }),
      ],
    };
    const findings = await scan(
      ['authn.lockout-disabled', 'oauth2.client.implicit-grant'],
      readerOf(answers)
    );
    expect(findings).toHaveLength(2);
    const results = await plan(findings, readerOf(answers));
    expect(results.map((result) => result.status)).toEqual(['ready', 'ready']);
    expect(JSON.stringify(results)).not.toContain(planted);
  });
});

describe('what a plan can reach', () => {
  const securityDir = __dirname;
  const sourcesOf = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return sourcesOf(path);
      return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
    });
  const importsOf = (file: string) => {
    const text = readFileSync(file, 'utf8');
    return [
      ...text.matchAll(/import\s+(type\s+)?([^;]*?)\s+from\s+'([^']+)'/gs),
    ].map((match) => ({
      from: match[3],
      names: match[2]
        .replace(/[{}]/g, ' ')
        .split(',')
        .map(
          (name) =>
            name
              .trim()
              .replace(/^type\s+/, '')
              .split(/\s+as\s+/)[0]
        )
        .filter(Boolean),
    }));
  };

  /** What a file imports from the api and ops layers outside this folder, by the name that is imported. */
  const importedFromOutside = (files: string[]): Set<string> => {
    const names = new Set<string>();
    for (const file of files)
      for (const { from, names: imported } of importsOf(file)) {
        if (!from.startsWith('.')) continue;
        const target = relative(
          join(securityDir, '..', '..'),
          normalize(join(dirname(file), from))
        );
        const outside =
          (target.startsWith(`api${sep}`) || target.startsWith(`ops${sep}`)) &&
          !target.startsWith(`ops${sep}security${sep}`);
        if (outside) for (const name of imported) names.add(name);
      }
    return names;
  };
  const writerFiles = sourcesOf(securityDir).filter((file) =>
    file.includes(`${sep}Writers${sep}`)
  );

  it('imports from the api and ops layers only the readers on a pinned list, and no writer, outside the writers', () => {
    const names = importedFromOutside(
      sourcesOf(securityDir).filter((file) => !writerFiles.includes(file))
    );
    expect([...names].sort()).toEqual(
      [
        'FrodoError',
        'JOURNEY_REFERENCE_SOURCES',
        'OAuth2ClientSkeleton',
        'PagedResult',
        'canSecretStoreHaveMappings',
        'findJourneyReferences',
        'getEnvInfo',
        'getJwkSet',
        'getOAuth2Clients',
        'getProvider',
        'getRealms',
        'getSaml2ProviderMetadata',
        'getSecrets',
        'getService',
        'isNotFoundError',
        'readAuthenticationSettings',
        'readCertificates',
        'readConfigEntity',
        'readCustomNodes',
        'readJourneys',
        'readNode',
        'readNodeUnversioned',
        'readNodes',
        'readNodesByTypeUnversioned',
        'readOAuth2Clients',
        'readOAuth2Provider',
        'readSaml2ProviderStubs',
        'readScripts',
        'readSecretStoreMappings',
        'readSecretStores',
      ].sort()
    );
    for (const name of names)
      expect(name).not.toMatch(
        /^(update|create|delete|put|import|remove|set|add|save|write|apply|restart)/i
      );
  });

  it('reaches the api and ops layers from the writers only for the writes of the authentication settings, of the OAuth2 provider and of one journey, and the one rule that refuses a secret', () => {
    expect(writerFiles.length).toBeGreaterThan(1);
    const byFile = writerFiles.filter(
      (file) => importedFromOutside([file]).size > 0
    );
    expect(byFile.map((file) => relative(securityDir, file)).sort()).toEqual([
      join('Writers', 'AuthenticationSettings.ts'),
      join('Writers', 'Journeys.ts'),
      join('Writers', 'OAuth2Provider.ts'),
    ]);
    expect([...importedFromOutside(byFile)].sort()).toEqual(
      [
        'AuthenticationSettingsSkeleton',
        'FrodoError',
        'OAuth2ProviderSkeleton',
        'TreeSkeleton',
        'getTree',
        'putTree',
        'isNotFoundError',
        'readJourneys',
        'readSecret',
        'readSecretStoreMapping',
        'readVersionsOfSecret',
        'refuseSharedSecretInTheClear',
        'updateAuthenticationSettings',
        'updateOAuth2Provider',
      ].sort()
    );
  });

  it('has a plan module that imports nothing from outside its own folder, and no file system', () => {
    const imports = importsOf(join(securityDir, 'Mitigate.ts'));
    expect(imports.length).toBeGreaterThan(0);
    for (const { from } of imports) expect(from).toMatch(/^\.\/[A-Za-z]+$/);
    for (const file of sourcesOf(securityDir))
      for (const { from } of importsOf(file))
        expect(from).not.toMatch(/^(node:)?fs(\/promises)?$/);
  });
});
