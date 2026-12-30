/**
 * Run tests
 *
 *        npm run test:only Evaluate.components.unit
 *
 * The engine and the components: which checks a run covers, which sources it
 * reads (and how often), and what a finding of a component that has no realm
 * looks like. Hand-made checks, no tenant: the sources are functions of the test.
 */
import { jest } from '@jest/globals';
import { findShortCollision } from '../../test/utils/SecurityCollisionKit';
import { withPollutedPrototypes } from '../../test/utils/SecurityLoopbackKit';
import {
  runSecurityChecks,
  securityFindingDigest,
  securityFindingIdMatches,
  type SecurityFindingCapture,
} from './Evaluate';
import { safeSecurityPathProblem } from './Safety';
import type {
  SecurityCheck,
  SecurityComponent,
  SecuritySourceName,
} from './SecurityTypes';

const manual = [
  {
    level: 1,
    strategy: 'manual',
    summary: 'review it',
    reversible: true,
    manual: { rest: 'review the configuration' },
  },
] as const;

/** An Access Management check: the lockout switch of a realm. */
const amCheck = (over: Partial<SecurityCheck> = {}): SecurityCheck =>
  ({
    id: 'xx.am-lockout',
    family: 'XAM',
    title: 'Lockout is off in {realm}',
    risk: 'high',
    requires: { lib: '5.0.0-71' },
    applies: { deployments: ['cloud'] },
    read: 'authn-settings',
    evaluate: { type: 'property', path: 'lockout', op: 'eq', value: false },
    subject: { type: 'authn-settings', id: '{realm}' },
    evidence: ['lockout'],
    mitigation: manual,
    ...over,
  }) as SecurityCheck;

/** An Identity Management check: every access rule that reads the whole policy tree. */
const idmCheck = (over: Partial<SecurityCheck> = {}): SecurityCheck =>
  ({
    id: 'xx.idm-policy',
    family: 'XID',
    title: 'Access rule {element._id} reaches every policy resource in {realm}',
    risk: 'high',
    requires: { lib: '5.0.0-78' },
    applies: { deployments: ['cloud', 'forgeops', 'classic'] },
    read: 'idm-access',
    evaluate: {
      type: 'each',
      where: { path: 'pattern', op: 'eq', value: 'policy/*' },
    },
    subject: { type: 'idm-access-rule', id: '{element._id}' },
    evidence: ['pattern', 'roles'],
    mitigation: manual,
    ...over,
  }) as SecurityCheck;

const RULES = [
  { _id: 'rule-1', pattern: 'policy/*', roles: ['a'] },
  { _id: 'rule-2', pattern: 'other/*', roles: ['b'] },
];

/** A source reader that records what it was asked for. */
function sources() {
  const asked: SecuritySourceName[] = [];
  const read = jest.fn((name: SecuritySourceName) => {
    asked.push(name);
    return name === 'idm-access' ? structuredClone(RULES) : { lockout: false };
  });
  return { asked, read };
}

describe('the components that a run covers', () => {
  it('runs the checks of every component, and reads each source once, when no component is named', async () => {
    const { asked, read } = sources();
    const result = await runSecurityChecks({
      checks: [amCheck(), idmCheck(), idmCheck({ id: 'xx.idm-second' })],
      realm: 'alpha',
      readSource: read,
    });
    expect(asked.sort()).toEqual(['authn-settings', 'idm-access']);
    expect(result.checksRun).toBe(3);
    expect(result.findings.map((finding) => finding.component).sort()).toEqual([
      'am',
      'idm',
      'idm',
    ]);
  });

  it.each([
    ['am', 'authn-settings', ['am']],
    ['idm', 'idm-access', ['idm', 'idm']],
  ] as [SecurityComponent, SecuritySourceName, SecurityComponent[]][])(
    'reads only the sources of the component %s, and leaves the checks of the other one out of the run altogether',
    async (component, source, found) => {
      const { asked, read } = sources();
      const result = await runSecurityChecks({
        checks: [amCheck(), idmCheck(), idmCheck({ id: 'xx.idm-second' })],
        realm: 'alpha',
        components: [component],
        readSource: read,
      });
      expect(asked).toEqual([source]);
      expect(result.evaluatedChecks).toEqual(
        component === 'am'
          ? ['xx.am-lockout']
          : ['xx.idm-policy', 'xx.idm-second']
      );
      expect(result.findings.map((finding) => finding.component)).toEqual(
        found
      );
      // a check that is not part of the run is neither skipped nor unreadable nor not applicable
      expect(result.skipped).toBe(0);
      expect(result.unreadable).toEqual([]);
      expect(result.notApplicable).toEqual([]);
    }
  );

  it('does not count a check of a component that it does not cover as skipped for its deployment either', async () => {
    const { read } = sources();
    // the check applies to cloud only and the run is on Classic: it is skipped when its component is covered, and not part of the run when it is not
    const covered = await runSecurityChecks({
      checks: [amCheck()],
      deployment: 'classic',
      components: ['am'],
      readSource: read,
    });
    expect(covered.skipped).toBe(1);
    const left = await runSecurityChecks({
      checks: [amCheck()],
      deployment: 'classic',
      components: ['idm'],
      readSource: read,
    });
    expect(left.skipped).toBe(0);
    expect(left.checksRun).toBe(0);
  });

  it.each(['pattern', 'roles', 'methods', 'actions', 'hasCustomAuthz'])(
    'allows the member %s of an access rule as evidence of a check of the source',
    (path) => {
      expect(safeSecurityPathProblem('idm-access', path)).toBeNull();
    }
  );

  it.each([
    'customAuthz',
    'servlet',
    'excludePatterns',
    '_id',
    'roles.0',
    '__proto__',
    'constructor',
    'toString',
    '',
  ])(
    'does not allow %j, which is not a member that the source derives, as evidence of a check of the source',
    (path) => {
      const problem = safeSecurityPathProblem('idm-access', path);
      expect(typeof problem).toBe('string');
      expect(problem).not.toBeNull();
    }
  );

  it('reads no source when the components that it covers have no check', async () => {
    const { asked, read } = sources();
    const result = await runSecurityChecks({
      checks: [amCheck()],
      components: ['idm'],
      readSource: read,
    });
    expect(asked).toEqual([]);
    expect(result).toMatchObject({ checksRun: 0, findings: [], skipped: 0 });
  });

  it('still reports a check whose source belongs to no component, whatever components it covers', async () => {
    const { read } = sources();
    const stray = amCheck({
      id: 'xx.stray',
      read: 'no-such-source' as SecuritySourceName,
    });
    for (const components of [['am'], ['idm'], undefined] as (
      SecurityComponent[] | undefined
    )[]) {
      const result = await runSecurityChecks({
        checks: [stray],
        components,
        readSource: read,
      });
      expect(result.unreadable).toEqual([
        {
          source: 'no-such-source',
          check: 'xx.stray',
          error: 'check xx.stray: The source of the check has no component',
        },
      ]);
    }
    expect(read).not.toHaveBeenCalled();
  });

  it('does not find a component of a check through the prototype of a list', async () => {
    const { asked, read } = sources();
    // the list is looked up by value: a word that an object would find is not a component that is covered
    await runSecurityChecks({
      checks: [amCheck(), idmCheck()],
      components: ['constructor' as SecurityComponent],
      readSource: read,
    });
    expect(asked).toEqual([]);
  });
});

describe('a finding of a component that has no realm', () => {
  const run = (realm: string | undefined, over?: Partial<SecurityCheck>) =>
    runSecurityChecks({
      checks: [idmCheck(over)],
      realm,
      readSource: sources().read,
    });

  it('has no realm member at all, and the realm that the engine was given does not enter its id', async () => {
    const { findings } = await run('alpha');
    expect(findings).toHaveLength(1);
    const [finding] = findings;
    expect(Object.hasOwn(finding, 'realm')).toBe(false);
    expect(finding.component).toBe('idm');
    const digest = securityFindingDigest({
      component: 'idm',
      check: 'xx.idm-policy',
      subjectType: 'idm-access-rule',
      subjectId: 'rule-1',
    });
    expect(finding.id).toBe(`SEC-XID-${digest.slice(0, 8)}`);
    // the same id for any realm, and for none
    for (const realm of ['bravo', '/', '/alpha', undefined])
      expect((await run(realm)).findings[0].id).toBe(finding.id);
    expect(JSON.stringify(finding)).not.toContain('"realm"');
  });

  it('never has the id of a finding of the same check and subject in any realm', async () => {
    const idm = (await run('alpha')).findings[0];
    for (const realm of ['', '/', '/alpha', 'alpha'])
      expect(
        securityFindingDigest({
          component: 'am',
          check: 'xx.idm-policy',
          realm,
          subjectType: 'idm-access-rule',
          subjectId: 'rule-1',
        }).slice(0, 8)
      ).not.toBe(idm.id.slice(-8));
  });

  it('leaves {realm} in a text as it is: there is no realm to put in it', async () => {
    const [finding] = (await run('alpha')).findings;
    expect(finding.title).toBe(
      'Access rule rule-1 reaches every policy resource in {realm}'
    );
    const [subject] = (
      await run('alpha', {
        subject: { type: 'x', id: '{realm}/{element._id}' },
      })
    ).findings;
    expect(subject.subject.id).toBe('{realm}/rule-1');
  });

  it('is a finding of its own realm for a check of the component am', async () => {
    const { findings } = await runSecurityChecks({
      checks: [amCheck()],
      realm: 'alpha',
      readSource: sources().read,
    });
    expect(findings[0]).toMatchObject({
      component: 'am',
      realm: 'alpha',
      title: 'Lockout is off in alpha',
    });
    expect(findings[0].id).toBe(
      `SEC-XAM-${securityFindingDigest({
        component: 'am',
        check: 'xx.am-lockout',
        realm: 'alpha',
        subjectType: 'authn-settings',
        subjectId: 'alpha',
      }).slice(0, 8)}`
    );
  });

  /** Two access rules whose findings collide on the short id, and the run that makes their longer ids. */
  const digestOf = (id: string) =>
    securityFindingDigest({
      component: 'idm',
      check: 'xx.idm-policy',
      subjectType: 'idm-access-rule',
      subjectId: id,
    });
  const pair = findShortCollision(
    (id) => digestOf(id).slice(0, 8),
    (index) => `rule-${index}`
  );
  const collide = async () => {
    const captures: SecurityFindingCapture[] = [];
    const { findings } = await runSecurityChecks({
      checks: [idmCheck()],
      realm: 'alpha',
      readSource: () =>
        pair.map((_id) => ({ _id, pattern: 'policy/*', roles: [] })),
      onFinding: (capture) => captures.push(capture),
    });
    return { findings, captures };
  };

  it('gives a longer id to two findings that collide, cut from the digest that has no realm in it', async () => {
    const { findings, captures } = await collide();
    expect(findings.map((finding) => finding.id).sort()).toEqual(
      pair.map((id) => `SEC-XID-${digestOf(id).slice(0, 12)}`).sort()
    );
    // a finding is found again by the digest that the hook handed out, whichever form its id has
    expect(captures).toHaveLength(2);
    for (const capture of captures)
      expect(
        securityFindingIdMatches(capture.finding.id, 'XID', capture.digest)
      ).toBe(true);
  });

  it('gives the longer id of a finding that has no realm the same digest whatever a polluted prototype holds as its realm', async () => {
    const clean = await collide();
    // worked out before the pollution: the helper that makes the digest reads a realm that is left out from its argument
    const expected = pair
      .map((id) => `SEC-XID-${digestOf(id).slice(0, 12)}`)
      .sort();
    await withPollutedPrototypes({ realm: '/zzz' }, async () => {
      const { findings, captures } = await collide();
      expect(findings.map((finding) => finding.id)).toEqual(
        clean.findings.map((finding) => finding.id)
      );
      expect(findings.map((finding) => finding.id).sort()).toEqual(expected);
      for (const capture of captures)
        expect(
          securityFindingIdMatches(capture.finding.id, 'XID', capture.digest)
        ).toBe(true);
    });
  });
});
