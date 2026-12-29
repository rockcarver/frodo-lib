/**
 * Run tests
 *
 *        npm run test:only MitigationPlans.validate
 *
 * The validation of a catalogue (`validateChecks`) reads the plans of the
 * findings that its fixtures make: the first plan, for a fixture that names what
 * the first write must be, the list of plans of a custom check, which must carry
 * a warning on every plan, and the simulation of the mitigation. None of that may
 * read the `mitigation` of a finding as it finds it: a finding that does not hold
 * a list of plans is refused with the one fixed sentence, as it is everywhere.
 *
 * The findings of the engine are always well formed, so the engine is wrapped
 * here: it runs as it always does, and then each finding gets the `mitigation`
 * that the test says. Nothing else of the module is replaced.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import {
  refusedMitigations,
  MITIGATION_SENTENCE as SENTENCE,
} from '../../test/utils/SecurityMitigationForms';
import { loadSecurityCatalogue, SECURITY_CAPABILITIES } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import type {
  RunSecurityChecksOptions,
  RunSecurityChecksResult,
} from './Evaluate';
import { securityMitigationEntriesOf } from './Levels';
import type {
  SecurityCatalogueDocument,
  SecurityCheck,
  SecurityFinding,
  SecurityMitigationPlan,
} from './SecurityTypes';

const actual = await import('./Evaluate');

/** What the wrapped engine does to the `mitigation` of every finding that it makes, when it is set. */
let reshape: ((finding: SecurityFinding) => unknown) | undefined;

jest.unstable_mockModule('./Evaluate', () => ({
  ...actual,
  runSecurityChecks: async (
    options: RunSecurityChecksOptions
  ): Promise<RunSecurityChecksResult> => {
    const result = await actual.runSecurityChecks(options);
    if (!reshape) return result;
    const change = reshape;
    return {
      ...result,
      findings: result.findings.map(
        (finding) =>
          ({ ...finding, mitigation: change(finding) }) as SecurityFinding
      ),
    };
  },
}));

const { validateChecks } = await import('./SecurityOps');

const policy = policyJson as Record<string, unknown>;
const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
});
const bundled = loadSecurityCatalogue({ policy, versions, mode: 'author' });

afterEach(() => {
  reshape = undefined;
});

/** A custom check, on the clients of OAuth2: a client with the admin scope is a finding, and the mitigation takes the scope away. */
const customCheck = (): SecurityCheck =>
  ({
    id: 'xx.probe',
    family: 'XPR',
    title: 'probe',
    risk: 'medium',
    applies: { deployments: ['cloud'] },
    subject: { type: 'oauth2-client', id: '{element._id}' },
    evidence: ['coreOAuth2ClientConfig.scopes'],
    read: 'oauth2-clients',
    evaluate: {
      type: 'each',
      where: {
        path: 'coreOAuth2ClientConfig.scopes',
        op: 'containsAny',
        value: ['admin'],
      },
    },
    mitigation: [
      {
        level: 1,
        strategy: 'assisted',
        summary: 'remove the scope',
        manual: { console: 'Applications' },
        reversible: true,
        preconditions: [],
        script: [
          {
            op: 'remove-values',
            path: 'coreOAuth2ClientConfig.scopes',
            values: ['admin'],
          },
        ],
      },
    ],
    requires: { lib: SECURITY_CAPABILITIES.baseline },
    tests: [
      {
        name: 'admin scope is a finding',
        data: [
          { _id: 'c1', coreOAuth2ClientConfig: { scopes: ['admin', 'a'] } },
        ],
        expect: 'finding',
      },
    ],
  }) as SecurityCheck;

const customLayer = (): SecurityCatalogueDocument => ({
  schema: 1,
  catalogue: 'cust',
  namespace: 'xx',
  allowMitigations: true,
  checks: [customCheck()],
});

/** The results of the fixtures that expect a finding and whose mitigation validation reads: the check is not manual, or the fixture names what the first write must be. */
const readsTheMitigation = (result: { check: string; name: string }) => {
  const check = bundled.checks.find((item) => item.id === result.check);
  const fixture = check?.tests?.find((item) => item.name === result.name);
  return (
    check !== undefined &&
    fixture?.expect === 'finding' &&
    (securityMitigationEntriesOf(check).some(
      (entry) => entry.strategy !== 'manual'
    ) ||
      fixture.expectTo !== undefined)
  );
};

describe('the validation of a catalogue, with the engine wrapped', () => {
  it('passes a catalogue whose findings are as the engine makes them', async () => {
    reshape = (finding) => finding.mitigation;
    const result = await validateChecks({ state, versions });
    expect(result.problems).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it.each(refusedMitigations)(
    'refuses %s with the fixed sentence, for every fixture whose mitigation it reads',
    async (_label, mitigation) => {
      reshape = () => mitigation;
      const result = await validateChecks({ state, versions });
      const read = result.testResults.filter(readsTheMitigation);
      // the automatic, guarded and write-by-expectation fixtures of the bundled checks
      expect(read.length).toBeGreaterThan(10);
      for (const row of read) {
        expect(row.ok).toBe(false);
        expect(row.detail).toBe(SENTENCE);
      }
      // a fixture that does not read it is as it was
      for (const row of result.testResults.filter(
        (item) => !readsTheMitigation(item)
      ))
        expect(row.ok).toBe(true);
    }
  );

  it('asks every plan of a custom check for its warning', async () => {
    const layers = [customLayer()];
    const engineMade = await validateChecks({ state, versions, layers });
    expect(engineMade.problems).toEqual([]);
    expect(engineMade.ok).toBe(true);
    const second = (plan: SecurityMitigationPlan): SecurityMitigationPlan => ({
      ...plan,
      level: 2,
    });
    // two plans, and each of them has the warning
    reshape = (finding) => [
      finding.mitigation[0],
      second(finding.mitigation[0]),
    ];
    const both = await validateChecks({ state, versions, layers });
    expect(both.testResults.find((row) => row.check === 'xx.probe')?.ok).toBe(
      true
    );
    // the first plan has it and the second has not
    reshape = (finding) =>
      finding.check === 'xx.probe'
        ? [
            finding.mitigation[0],
            { ...second(finding.mitigation[0]), warning: undefined },
          ]
        : finding.mitigation;
    const missing = await validateChecks({ state, versions, layers });
    const row = missing.testResults.find((item) => item.check === 'xx.probe');
    expect(row?.ok).toBe(false);
    expect(row?.detail).toBe('Custom mitigation plan has no warning');
    // the first plan has not, and the second has
    reshape = (finding) =>
      finding.check === 'xx.probe'
        ? [
            { ...finding.mitigation[0], warning: undefined },
            second(finding.mitigation[0]),
          ]
        : finding.mitigation;
    const first = await validateChecks({ state, versions, layers });
    expect(
      first.testResults.find((item) => item.check === 'xx.probe')
    ).toMatchObject({
      ok: false,
      detail: 'Custom mitigation plan has no warning',
    });
  });

  it('reads the first write from the first finding, and from its first plan', async () => {
    // a fixture that names its first write: the plans that follow the first are not looked at
    // (a finding that lists levels already keeps them, since each is simulated by its level)
    reshape = (finding) =>
      finding.mitigation.length > 1
        ? finding.mitigation
        : [
            finding.mitigation[0],
            { ...finding.mitigation[0], level: 2, steps: [] },
          ];
    const result = await validateChecks({ state, versions });
    expect(result.ok).toBe(true);
  });
});
