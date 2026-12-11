/**
 * Run tests
 *
 *        npm run test:only Mitigate.unit
 *
 * The plan of the mitigation of a finding on live data. No tenant and no
 * recording: the sources are answered by `readSource`, as in a scan.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { FrodoError } from '../FrodoError';
import { loadSecurityCatalogue, SECURITY_CAPABILITIES } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { SecuritySourceNotApplicableError } from './Evaluate';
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
    mitigation: {
      strategy: 'guarded',
      summary: 'Remove the grant.',
      manual: { console: 'Clients' },
      reversible: true,
      preconditions: [],
      script,
    },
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
  allowAutomatic: true,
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
  for (const check of loaded.checks)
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
      if (check.mitigation.strategy === 'manual') {
        expect(found).toMatchObject({ status: 'manual', writes: [] });
        expect(found.report).toEqual(findings[index].mitigation);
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
          expect(found.report).toEqual(findings[index].mitigation);
        expect(found.writes.some((step) => step.writes)).toBe(true);
        if (expectTo !== undefined)
          expect(found.writes.find((step) => step.writes)?.to).toEqual(
            expectTo
          );
      }
    }
  });

  it('plans a ready mitigation for every guarded check of the catalogue and a manual one for every other check', () => {
    const guarded = loaded.checks
      .filter((check) => check.mitigation.strategy !== 'manual')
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
    const manual = loaded.checks
      .filter((check) => check.mitigation.strategy === 'manual')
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
        mitigation: {
          strategy: 'guarded',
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
          params: { grant: { type: 'string', default: 'authorization_code' } },
        },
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
    expect(JSON.stringify(findings[0].mitigation.steps)).toContain(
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
    const digest = createHash('sha256')
      .update(
        ['authn.lockout-disabled', '/alpha', 'authn-settings', '/alpha'].join(
          '\u0000'
        )
      )
      .digest('hex')
      .toUpperCase();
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
    expect(result.report?.manual?.console).toBeDefined();
  });

  it('plans a customer mitigation that is not allowed to run as manual, and as ready when it is allowed', async () => {
    const check = grantCheck(undefined, {
      mitigation: { ...grantCheck().mitigation, strategy: 'automatic' },
    });
    const readSource = readerOf({ 'oauth2-clients': [client('c1', ['bad'])] });
    const layers = [layerOf(check)];
    const findings = await scan(['xx.grant'], readSource, { layers });
    expect(findings).toHaveLength(1);
    const [degraded] = await plan(findings, readSource, { layers });
    expect(degraded).toMatchObject({ status: 'manual', writes: [] });
    expect(degraded.report?.degraded).toMatchObject({
      was: 'automatic',
      customAutomaticDisabled: true,
    });
    const allowed = await scan(['xx.grant'], readSource, {
      layers,
      allowCustomAutomatic: true,
    });
    const [ready] = await plan(allowed, readSource, {
      layers,
      allowCustomAutomatic: true,
    });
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
        },
      },
    });
    const [finding] = await scan(['authn.lockout-disabled'], readSource);
    const [honest] = await plan([finding], readSource);
    const forged = structuredClone(finding);
    forged.mitigation.strategy = 'manual';
    forged.mitigation.steps = [
      {
        op: 'set',
        path: 'accountlockout.loginFailureLockoutMode',
        to: 'forged',
        writes: true,
      },
    ];
    forged.mitigation.preconditions = [];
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

  it('uses the check of the finding, not one that the finding invents', async () => {
    const readSource = readerOf({
      'authn-settings': {
        accountlockout: {
          loginFailureLockoutMode: false,
          loginFailureCount: 5,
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

describe('a plan reads only what it needs, once', () => {
  const answers: Answers = {
    'authn-settings': {
      accountlockout: { loginFailureLockoutMode: false, loginFailureCount: 5 },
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

  it('imports from the api and ops layers only the readers on a pinned list, and no writer', () => {
    const names = new Set<string>();
    for (const file of sourcesOf(securityDir))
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
    expect([...names].sort()).toEqual(
      [
        'FrodoError',
        'OAuth2ClientSkeleton',
        'PagedResult',
        'getOAuth2Clients',
        'getService',
        'readAuthenticationSettings',
        'readConfigEntity',
        'readJourneys',
        'readNode',
        'readNodes',
        'readOAuth2Clients',
        'readOAuth2Provider',
      ].sort()
    );
    for (const name of names)
      expect(name).not.toMatch(
        /^(update|create|delete|put|import|remove|set|add|save|write|apply|restart)/i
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
