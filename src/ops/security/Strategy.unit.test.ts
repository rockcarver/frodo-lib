/**
 * Run tests
 *
 *        npm run test:only Strategy
 *
 * What the library tells of a level of a check, `assisted` or `manual`, is what
 * it can do with it: `assisted` only when the list of writes lets `apply` make
 * the change. A check file that says `assisted` says that the level has a
 * script, and no more.
 */
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { loadSecurityCatalogue } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { runSecurityChecks, securityMitigationPlansOf } from './Evaluate';
import SecurityOps from './SecurityOps';
import type {
  SecurityCheck,
  SecurityDeployment,
  SecurityMitigationStrategy,
} from './SecurityTypes';
import {
  ALLOWED_SECURITY_WRITES,
  createSecuritySourceWriter,
  securityCheckProblem,
  securityLevelProblem,
  securityStrategyOf,
  securityWritesProblem,
} from './Writers';

const DEPLOYMENTS: SecurityDeployment[] = ['cloud', 'forgeops', 'classic'];

const WHERE =
  'A script alone does not make a check `assisted`: frodo writes only what is on ALLOWED_SECURITY_WRITES. ' +
  'See the comment on that list (src/ops/security/Writers/index.ts) and "Assisted or manual: the list of writes" in SPEC-security.md.';

/** Levels of bundled checks that have a script and that the library does not write, on any type of deployment. */
const SCRIPT_AND_NOT_WRITTEN = [
  'authn.lockout-attempts-not-stored 1',
  'authn.lockout-count-high 1',
  'authn.lockout-ineffective 1',
  'authn.lockout-warning-enumeration 1',
  'authn.lockout-window-short 1',
  'journey.gate-outcome-reaches-success 2',
  'journey.session-not-gated 2',
  'journey.session-not-gated-no-subject 2',
  'oauth2.client.implicit-grant 1',
  'oauth2.client.password-grant 1',
  'password.min-length 1',
  'password.no-dictionary 1',
  'password.no-repeated-characters 1',
  'session.idle-timeout-long 1',
  'session.max-time-long 1',
];

/** The catalogue as the check files have it. */
const files = loadSecurityCatalogue({
  policy: policyJson as Record<string, unknown>,
  versions: { lib: NEWEST_VERSION },
}).checks;

/** The label of every level of every check, as `checks.load` tells it for a connection of a type, or for none. */
function labels(
  deployment?: SecurityDeployment
): Map<string, SecurityMitigationStrategy> {
  const state = StateImpl(deployment ? { deploymentType: deployment } : {});
  const { checks } = SecurityOps(state).checks.load({
    versions: { lib: NEWEST_VERSION },
  });
  return new Map(
    checks.flatMap((check) =>
      check.mitigation.map((entry) => [
        `${check.id} ${entry.level}`,
        entry.strategy,
      ])
    )
  );
}

describe('the strategy of a bundled check', () => {
  const state = StateImpl({
    host: 'https://tenant.example.com/am',
    realm: 'alpha',
  });

  it.each(DEPLOYMENTS)(
    'is, for every plan of a finding on %s, what apply would do with it',
    async (deployment) => {
      const told = labels(deployment);
      const disagree: string[] = [];
      let seen = 0;
      for (const check of files) {
        if (!check.applies.deployments.includes(deployment)) continue;
        for (const fixture of check.tests ?? []) {
          if (fixture.expect !== 'finding') continue;
          const { findings } = await runSecurityChecks({
            checks: [check],
            policy: policyJson as Record<string, unknown>,
            deployment,
            readSource: () => structuredClone(fixture.data),
            params: { [check.id]: fixture.params ?? {} },
          });
          for (const plan of findings.flatMap(securityMitigationPlansOf)) {
            seen++;
            // the refusals of `apply`, asked one by one
            const written =
              !securityCheckProblem({
                check: check.id,
                origin: check.origin,
                deployment,
              }) &&
              !securityLevelProblem({
                check: check.id,
                paths: plan.steps
                  .filter((step) => step.writes)
                  .map((step) => step.path),
              }) &&
              !securityWritesProblem({
                check: check.id,
                origin: check.origin,
                writes: plan.steps,
                deployment,
              }) &&
              !!createSecuritySourceWriter({
                source: check.read,
                realm: 'alpha',
                state,
              }) &&
              (plan.preconditions ?? []).every(
                (condition) => condition.kind === 'confirm'
              );
            const expected = written ? 'assisted' : 'manual';
            const level = `${check.id} ${plan.level}`;
            if (plan.strategy !== expected || told.get(level) !== expected)
              disagree.push(
                `${level}: apply says ${expected}, the plan says ${plan.strategy}, checks.load says ${told.get(level)}`
              );
          }
        }
      }
      expect(seen).toBeGreaterThan(0);
      if (disagree.length)
        throw new Error(
          `The label and the list of writes disagree:\n${disagree.join('\n')}\n${WHERE}`
        );
    }
  );

  it('is manual for a finding whose data the script makes no write for', async () => {
    const check = files.find((item) => item.id === 'oauth2.pkce-not-enforced');
    const { findings } = await runSecurityChecks({
      checks: [check as SecurityCheck],
      policy: policyJson as Record<string, unknown>,
      deployment: 'cloud',
      readSource: () => ({
        advancedOAuth2Config: { codeVerifierEnforced: false },
      }),
    });
    expect(findings).toHaveLength(1);
    expect(
      findings.flatMap(securityMitigationPlansOf).map((plan) => plan.strategy)
    ).toEqual(['manual']);
  });

  it('that has a script and is not written is one that is known', () => {
    const told = labels();
    const found = files
      .flatMap((check) =>
        check.mitigation
          .filter((entry) => entry.strategy === 'assisted')
          .map((entry) => `${check.id} ${entry.level}`)
      )
      .filter((level) => told.get(level) === 'manual')
      .sort();
    if (found.join() !== SCRIPT_AND_NOT_WRITTEN.join())
      throw new Error(
        `The levels with a script that read \`manual\` are now:\n${found.join('\n')}\n` +
          `If that is meant, make SCRIPT_AND_NOT_WRITTEN of this test say so. ${WHERE}`
      );
  });

  it('is assisted only for a row of the list, on a type that the row names, and on any type when none is known', () => {
    const rows = new Set(ALLOWED_SECURITY_WRITES.map((row) => row.check));
    for (const deployment of [undefined, ...DEPLOYMENTS])
      for (const [level, strategy] of labels(deployment))
        if (strategy === 'assisted') {
          expect(rows).toContain(level.split(' ')[0]);
          expect([undefined, 'cloud']).toContain(deployment);
        }
    expect(labels().get('authn.tree-cookie-not-httponly 1')).toBe('assisted');
    expect(labels('forgeops').get('authn.tree-cookie-not-httponly 1')).toBe(
      'manual'
    );
  });

  it('changes with a row that is added to the list, and with nothing else', () => {
    const check = files.find((item) => item.id === 'authn.lockout-disabled');
    const mitigation = (check as SecurityCheck).mitigation[0];
    // level 1 of this check now writes five properties: every row the list
    // already has for it, all needed together for the plan to read `assisted`
    const rowsForCheck = ALLOWED_SECURITY_WRITES.filter(
      (item) => item.check === 'authn.lockout-disabled'
    );
    const row = rowsForCheck[0];
    const without = ALLOWED_SECURITY_WRITES.filter(
      (item) => item.check !== row.check
    );
    const allowed = [...without, ...rowsForCheck];
    const asked = { check: check as SecurityCheck, mitigation };
    expect(securityStrategyOf({ ...asked, allowed: without })).toBe('manual');
    expect(securityStrategyOf({ ...asked, allowed })).toBe('assisted');
    expect(
      securityStrategyOf({ ...asked, allowed, deployment: 'classic' })
    ).toBe('manual');
    // a row for another value is not a row for the script
    expect(
      securityStrategyOf({
        ...asked,
        allowed: [{ ...row, to: false }],
      })
    ).toBe('manual');
    expect(
      securityStrategyOf({
        ...asked,
        allowed,
        check: { ...(check as SecurityCheck), origin: 'custom' },
      })
    ).toBe('manual');
  });
});
