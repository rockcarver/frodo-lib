/**
 * Run tests
 *
 *        npm run test:only Locate.roundtrip
 *
 * The definition of done of the search for a finding by its id: what a scan made
 * is what the search finds. For every finding of every golden case (which holds
 * an inline fixture of every bundled check and the custom probes), the search
 * for its id returns the check and the subject that made the finding, and the id
 * that the scan gave it. The two ids that the library pins are found from the
 * realm alone. Findings that collide are found with the longer ids that the
 * scan gave them, and random subjects and checks are found too. The scan is the
 * real engine; the lists are injected. No tenant, no recording.
 */
import { jest } from '@jest/globals';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import {
  findShortCollision,
  findShortCollisionBetween,
} from '../../test/utils/SecurityCollisionKit';
import { loadSecurityCatalogue } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import {
  runSecurityChecks,
  securityCheckSubject,
  securityFindingDigest,
  securityFindingShortId,
  type SecurityFindingCapture,
} from './Evaluate';
import {
  locateSecurityFinding,
  type SecuritySubjectLister,
  type SecuritySubjectListers,
} from './Locate';
import type { SecurityCheck } from './SecurityTypes';

// The cases are the ones of the golden test, as the pin test reads them: the
// golden test registers its own tests through `describe`, which are held back
// here so that they run in their own file only.
const registering = [
  'describe',
  'it',
  'test',
  'beforeAll',
  'beforeEach',
  'afterAll',
  'afterEach',
] as const;
const globals = globalThis as unknown as Record<string, unknown>;
const real = new Map<string, unknown>(
  registering.map((name) => [name, globals[name]])
);
for (const name of registering) globals[name] = () => undefined;
const { goldenCases } = await import('./Evaluate.golden.unit.test').finally(
  () => {
    for (const [name, original] of real) globals[name] = original;
  }
);

const policy = policyJson as Record<string, unknown>;
const loaded = loadSecurityCatalogue({
  policy,
  versions: { lib: NEWEST_VERSION },
  mode: 'author',
});
const REALM = '/alpha';
const byId = (id: string): SecurityCheck =>
  loaded.checks.find((check) => check.id === id) as SecurityCheck;

type Answers = Record<string, unknown>;

/** The scan of checks over what the sources answer, with what each finding was made from. */
const scan = async (
  checks: SecurityCheck[],
  answers: Answers,
  realm = REALM,
  params: Record<string, Record<string, unknown>> = {}
) => {
  const captures: SecurityFindingCapture[] = [];
  await runSecurityChecks({
    checks,
    policy,
    deployment: 'cloud',
    realm,
    readSource: (name) => structuredClone(answers[name]),
    params,
    onFinding: (capture) => captures.push(capture),
  });
  return captures;
};

/** The listers of the list sources, from what the sources answer. */
const listersFor = (answers: Answers): SecuritySubjectListers => {
  const lister =
    (source: string): SecuritySubjectLister =>
    () => {
      const answer = answers[source];
      return {
        ids: Array.isArray(answer)
          ? answer
              .map((element) => (element as { _id?: unknown })?._id)
              .filter((id): id is string => typeof id === 'string')
          : [],
      };
    };
  return {
    journeys: lister('journeys'),
    'oauth2-clients': lister('oauth2-clients'),
    'idm-access': lister('idm-access'),
    'env-certificates': lister('env-certificates'),
    'oauth2-jwks': lister('oauth2-jwks'),
    'saml-entities': lister('saml-entities'),
    'secret-mappings': lister('secret-mappings'),
    'secret-mapping-targets': lister('secret-mapping-targets'),
  };
};

/** Search for an id in the catalogue and over the sources' answers, with the options of a scan of that realm. */
const find = (
  id: string,
  checks: SecurityCheck[],
  answers: Answers,
  realm: string | null = 'alpha',
  realms: string[] = []
) =>
  locateSecurityFinding(
    { id, realm: realm ?? undefined, checks, policy, deployment: 'cloud' },
    { listers: listersFor(answers), readRealms: async () => realms }
  );

const digestOf = (check: SecurityCheck, subjectId: string, realm = REALM) =>
  securityFindingDigest({
    component: 'am',
    check: check.id,
    realm,
    subjectType: check.subject.type,
    subjectId,
  });
const shortOf = (check: SecurityCheck, subjectId: string, realm = REALM) =>
  securityFindingShortId(check.family, digestOf(check, subjectId, realm));

describe('every finding of every golden case is found by its id', () => {
  const cases = goldenCases as Array<{
    name: string;
    check: SecurityCheck;
    data: unknown;
    params?: Record<string, unknown>;
  }>;

  it('has the cases of the golden test, and findings in most of them', async () => {
    expect(cases.length).toBeGreaterThanOrEqual(91);
    let withFindings = 0;
    for (const { check, data, params } of cases)
      if (
        (
          await scan([check], { [check.read]: data }, REALM, {
            [check.id]: params ?? {},
          })
        ).length
      )
        withFindings++;
    expect(withFindings).toBeGreaterThanOrEqual(65);
  });

  it.each(cases.map((entry) => [entry.name, entry] as const))(
    '%s',
    async (_name, { check, data, params }) => {
      const answers = { [check.read]: data };
      const captures = await scan([check], answers, REALM, {
        [check.id]: params ?? {},
      });
      // the catalogue that a scan of the case ran with, and the custom check of a probe
      const universe = loaded.checks.some((item) => item.id === check.id)
        ? loaded.checks
        : [...loaded.checks, check];
      for (const capture of captures) {
        const id = capture.finding.id;
        const family = check.family;
        for (const typed of [
          id,
          securityFindingShortId(family, capture.digest),
          `SEC-${family}-${capture.digest}`,
          `SEC-${family}-${capture.digest.slice(0, 20)}`,
        ]) {
          const result = await find(typed, universe, answers);
          const digits = typed.slice(`SEC-${family}-`.length);
          expect(result.status).toBe('found');
          expect(result.complete).toBe(true);
          // exactly the check and the subject that made the finding
          expect(
            result.candidates.map(
              ({ check: name, subjectType, subjectId, realm }) => ({
                check: name,
                subjectType,
                subjectId,
                realm,
              })
            )
          ).toEqual([
            {
              check: check.id,
              subjectType: capture.finding.subject.type,
              subjectId: capture.subjectId,
              // a finding of Identity Management belongs to no realm
              realm: capture.finding.realm,
            },
          ]);
          const [candidate] = result.candidates;
          expect(candidate.digest).toBe(capture.digest);
          expect(candidate.digest.startsWith(digits)).toBe(true);
          // and the id that the full scan gave it
          expect(candidate.longId ?? candidate.id).toBe(id);
        }
      }
    }
  );
});

describe('the two ids that the library pins', () => {
  it.each([
    ['SEC-ATH-5A9D4C1D', 'authn.lockout-disabled'],
    ['SEC-SES-B998955A', 'session.idle-timeout-long'],
  ])('%s is found from the realm alone, without a list', async (id, check) => {
    const lister = jest.fn<SecuritySubjectLister>();
    const readRealms = jest.fn(async () => ['/alpha']);
    const result = await locateSecurityFinding(
      {
        id,
        realm: 'alpha',
        checks: loaded.checks,
        policy,
        deployment: 'cloud',
      },
      { listers: { journeys: lister, 'oauth2-clients': lister }, readRealms }
    );
    expect(result.candidates.map((candidate) => candidate.check)).toEqual([
      check,
    ]);
    expect(result.candidates[0].id).toBe(id);
    expect(result.read).toEqual([]);
    expect(lister).not.toHaveBeenCalled();
    expect(readRealms).not.toHaveBeenCalled();
    // and it is the id that a scan of the settings makes
    const captures = await scan([byId(check)], {
      'authn-settings': { accountlockout: { loginFailureLockoutMode: false } },
      'session-service': { maxIdleTime: 30 },
    });
    expect(captures.map((capture) => capture.finding.id)).toEqual([id]);
  });

  it('is found among the realms of a deployment, and only in its own', async () => {
    const result = await find('SEC-ATH-5A9D4C1D', loaded.checks, {}, null, [
      '/',
      '/alpha',
      '/bravo',
      '/alpha/sub',
    ]);
    expect(result.candidates.map((candidate) => candidate.realm)).toEqual([
      '/alpha',
    ]);
    expect(result.searched.realms).toEqual([
      '/',
      '/alpha',
      '/bravo',
      '/alpha/sub',
    ]);
  });
});

describe('findings whose short ids collide', () => {
  const implicit = byId('oauth2.client.implicit-grant');
  const password = byId('oauth2.client.password-grant');
  const client = (id: string, grants: string[]) => ({
    _id: id,
    advancedOAuth2ClientConfig: { grantTypes: grants },
  });
  const idsOf = (captures: SecurityFindingCapture[]) =>
    Object.fromEntries(
      captures.map((capture) => [
        `${capture.finding.check} ${capture.subjectId}`,
        capture.finding.id,
      ])
    );

  describe('two subjects of one check', () => {
    const [one, two] = findShortCollision(
      (id) => digestOf(implicit, id).slice(0, 8),
      (index) => `client-${index}`
    );

    it('are both candidates of the short id, each with the longer id that the scan gives it, and one of the longer id', async () => {
      const answers = {
        'oauth2-clients': [
          client(one, ['implicit']),
          client(two, ['implicit']),
        ],
      };
      const captures = await scan([implicit], answers);
      const ids = idsOf(captures);
      expect(Object.values(ids)[0]).toHaveLength('SEC-OA2-'.length + 12);
      expect(Object.values(ids)[0]).not.toBe(Object.values(ids)[1]);
      const short = shortOf(implicit, one);
      expect(shortOf(implicit, two)).toBe(short);

      const both = await find(short, loaded.checks, answers);
      expect(both.status).toBe('found');
      expect(both.candidates.map((candidate) => candidate.subjectId)).toEqual([
        one,
        two,
      ]);
      for (const candidate of both.candidates) {
        expect(candidate.id).toBe(short);
        expect(candidate.longId).toBe(
          ids[`${candidate.check} ${candidate.subjectId}`]
        );
      }

      // the longer id names one of them
      for (const [key, longer] of Object.entries(ids)) {
        const named = await find(longer, loaded.checks, answers);
        expect(named.candidates).toHaveLength(1);
        expect(
          `${named.candidates[0].check} ${named.candidates[0].subjectId}`
        ).toBe(key);
        expect(named.candidates[0].longId).toBe(longer);
      }
    });

    it('have the short id when only one of them is a finding, and the other is a candidate that the scan makes no finding of', async () => {
      const answers = {
        'oauth2-clients': [client(one, ['implicit']), client(two, ['code'])],
      };
      const captures = await scan([implicit], answers);
      expect(captures).toHaveLength(1);
      const result = await find(shortOf(implicit, one), loaded.checks, answers);
      expect(result.candidates).toHaveLength(2);
      const [mine] = result.candidates.filter(
        (candidate) => candidate.subjectId === one
      );
      // `id` is what the scan printed; `longId` is what it would print if the other were a finding too
      expect(mine.id).toBe(captures[0].finding.id);
      expect(mine.longId).toBeDefined();
      expect(mine.longId).not.toBe(mine.id);
    });
  });

  describe('two subjects of two checks of one family', () => {
    const [implicitClient, passwordClient] = findShortCollisionBetween(
      (id) => digestOf(implicit, id).slice(0, 8),
      (id) => digestOf(password, id).slice(0, 8),
      (index) => `client-${index}`,
      (index) => `client-${index}`
    );

    it('are found as two candidates of two checks, with the longer ids of the scan', async () => {
      const answers = {
        'oauth2-clients': [
          client(implicitClient, ['implicit']),
          client(passwordClient, ['password']),
        ],
      };
      const captures = await scan([implicit, password], answers);
      expect(captures).toHaveLength(2);
      const ids = idsOf(captures);
      const result = await find(
        shortOf(implicit, implicitClient),
        loaded.checks,
        answers
      );
      expect(
        result.candidates.map((candidate) => [
          candidate.check,
          candidate.subjectId,
        ])
      ).toEqual([
        [implicit.id, implicitClient],
        [password.id, passwordClient],
      ]);
      for (const candidate of result.candidates)
        expect(candidate.longId).toBe(
          ids[`${candidate.check} ${candidate.subjectId}`]
        );
    });
  });

  describe('two subjects of two realms', () => {
    const [inAlpha, inBravo] = findShortCollisionBetween(
      (id) => digestOf(implicit, id, '/alpha').slice(0, 8),
      (id) => digestOf(implicit, id, '/bravo').slice(0, 8),
      (index) => `client-${index}`,
      (index) => `client-${index}`
    );

    it('are two candidates that do not give each other a longer id, because no scan holds both', async () => {
      const answers = {
        'oauth2-clients': [
          client(inAlpha, ['implicit']),
          client(inBravo, ['implicit']),
        ],
      };
      const result = await find(
        shortOf(implicit, inAlpha, '/alpha'),
        loaded.checks,
        answers,
        null,
        ['/alpha', '/bravo']
      );
      expect(
        result.candidates.map((candidate) => [
          candidate.realm,
          candidate.subjectId,
        ])
      ).toEqual([
        ['/alpha', inAlpha],
        ['/bravo', inBravo],
      ]);
      for (const candidate of result.candidates)
        expect(candidate.longId).toBeUndefined();
      // each is the id that the scan of its own realm gives
      for (const realm of ['/alpha', '/bravo'])
        expect(
          (await scan([implicit], answers, realm)).some(
            (capture) => capture.finding.id === result.candidates[0].id
          )
        ).toBe(true);
    });
  });

  describe('a subject of the component that has a realm and one of the component that has none', () => {
    const template = {
      ...implicit,
      id: 'xx.am-clients',
      family: 'XCL',
      evaluate: {
        type: 'each',
        where: {
          path: 'coreOAuth2ClientConfig.redirectionUris',
          op: 'present',
        },
      },
      subject: { type: 'oauth2-client', id: '{element._id}' },
      evidence: [],
    } as SecurityCheck;
    const amCheck = template;
    const idmCheck = {
      ...template,
      id: 'xx.idm-rules',
      read: 'idm-access',
      evaluate: {
        type: 'each',
        where: { path: 'pattern', op: 'present' },
      },
      subject: { type: 'idm-rule', id: '{element._id}' },
    } as SecurityCheck;
    const idmDigest = (id: string) =>
      securityFindingDigest({
        component: 'idm',
        check: idmCheck.id,
        subjectType: 'idm-rule',
        subjectId: id,
      });
    const [clientId, ruleId] = findShortCollisionBetween(
      (id) => digestOf(amCheck, id).slice(0, 8),
      (id) => idmDigest(id).slice(0, 8),
      (index) => `thing-${index}`,
      (index) => `thing-${index}`
    );
    const answers = {
      'oauth2-clients': [
        { _id: clientId, coreOAuth2ClientConfig: { redirectionUris: ['x'] } },
      ],
      'idm-access': [{ _id: ruleId, pattern: '*' }],
    };
    const universe = [...loaded.checks, amCheck, idmCheck];
    const findIn = (typed: string, realm: string) =>
      locateSecurityFinding(
        { id: typed, realm, checks: universe, policy, deployment: 'cloud' },
        {
          listers: {
            ...listersFor(answers),
            'idm-access': () => ({ ids: [ruleId] }),
          },
        }
      );

    it('are both in the run of the realm that has the one, with the longer ids of the scan', async () => {
      const captures = await scan([amCheck, idmCheck], answers);
      expect(captures).toHaveLength(2);
      const ids = idsOf(captures);
      const result = await findIn(
        `SEC-XCL-${digestOf(amCheck, clientId).slice(0, 8)}`,
        '/alpha'
      );
      expect(result.candidates.map((candidate) => candidate.check)).toEqual([
        'xx.am-clients',
        'xx.idm-rules',
      ]);
      expect('realm' in result.candidates[1]).toBe(false);
      for (const candidate of result.candidates)
        expect(candidate.longId).toBe(
          ids[`${candidate.check} ${candidate.subjectId}`]
        );
    });

    it('leave the pair that has no realm without a longer id when several realms are searched, because its id is another one in each of them', async () => {
      const typed = `SEC-XCL-${digestOf(amCheck, clientId).slice(0, 8)}`;
      const result = await locateSecurityFinding(
        { id: typed, checks: universe, policy, deployment: 'cloud' },
        {
          listers: {
            ...listersFor(answers),
            'idm-access': () => ({ ids: [ruleId] }),
          },
          readRealms: async () => ['/alpha', '/bravo'],
        }
      );
      expect(
        result.candidates.map((candidate) => [
          candidate.check,
          candidate.realm,
          candidate.longId !== undefined,
        ])
      ).toEqual([
        ['xx.am-clients', '/alpha', true],
        ['xx.idm-rules', undefined, false],
      ]);
      expect(result.searched.realms).toEqual(['/alpha', '/bravo']);
    });

    it('are one candidate in a realm that the subject of the realm is not in, with the short id that the scan of that realm gives', async () => {
      const typed = `SEC-XCL-${digestOf(amCheck, clientId).slice(0, 8)}`;
      const result = await findIn(typed, '/bravo');
      expect(result.candidates.map((candidate) => candidate.check)).toEqual([
        'xx.idm-rules',
      ]);
      expect(result.candidates[0].longId).toBeUndefined();
      const captures = await scan([amCheck, idmCheck], answers, '/bravo');
      expect(
        captures.find((capture) => capture.finding.check === 'xx.idm-rules')
          ?.finding.id
      ).toBe(result.candidates[0].id);
    });
  });
});

/** A small generator with a seed: the same trials on every run and on every Node. */
const generator = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

describe('random subjects and checks', () => {
  const ALPHABET = [
    ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
    ...' -_.:/@\\"\'',
    ...['é', 'ü', '漢', '😀', '\u0000', '\u202e', '\u001b'],
  ];
  const TEMPLATES = [
    '{element._id}',
    'p:{element._id}',
    '{realm}/{element._id}',
    '{element._id}:{realm}',
    '{element._id}{element._id}',
  ];
  const SUBJECT_TYPES = ['oauth2-client', 'client', 'x'];
  const REALMS = ['/alpha', '/bravo', '/alpha/sub', '/'];
  const implicit = byId('oauth2.client.implicit-grant');

  it.each(Array.from({ length: 60 }, (_, index) => [index + 1]))(
    'trial %i: the typed digits of each finding find that pair and every pair that shares them',
    async (trial) => {
      const random = generator(trial * 7919);
      const pick = <T>(list: T[]): T =>
        list[Math.floor(random() * list.length)];
      const text = () =>
        Array.from(
          { length: 1 + Math.floor(random() * (random() < 0.1 ? 3000 : 40)) },
          () => pick(ALPHABET)
        ).join('');
      const realm = pick(REALMS);
      const ids = Array.from({ length: 3 + Math.floor(random() * 40) }, text);
      const custom = Array.from(
        { length: 1 + Math.floor(random() * 4) },
        (_, n) => ({
          ...implicit,
          id: `xx.random-${n}`,
          family: pick(['OA2', 'XQA', 'XQB']),
          evaluate: {
            type: 'each',
            where: {
              path: 'coreOAuth2ClientConfig.redirectionUris',
              op: 'present',
            },
          },
          subject: { type: pick(SUBJECT_TYPES), id: pick(TEMPLATES) },
          evidence: [],
        })
      ) as SecurityCheck[];
      const settings = {
        ...byId('authn.lockout-disabled'),
        id: 'xx.random-setting',
        family: pick(['ATH', 'XQA']),
        evaluate: { type: 'property', path: 'any', op: 'present' },
        subject: {
          type: pick(SUBJECT_TYPES),
          id: pick(['{realm}', '{realm}:x']),
        },
        evidence: [],
      } as SecurityCheck;
      const universe = [...loaded.checks, ...custom, settings];
      const answers = {
        'oauth2-clients': ids.map((_id) => ({
          _id,
          coreOAuth2ClientConfig: { redirectionUris: ['http://x'] },
          advancedOAuth2ClientConfig: { grantTypes: ['implicit'] },
        })),
        'authn-settings': { any: 1 },
      };
      const captures = await scan(
        [implicit, ...custom, settings],
        answers,
        realm
      );
      expect(captures.length).toBeGreaterThan(0);
      for (const capture of captures) {
        const family = capture.finding.id.slice(4, 7);
        const length = 8 + Math.floor(random() * 57);
        const typed = `SEC-${family}-${capture.digest.slice(0, length)}`;
        const result = await find(typed, universe, answers, realm);
        // every pair of the family that has these digits, made independently of the search
        const expected = universe
          .filter((check) => check.family === family)
          .flatMap((check) =>
            (check.evaluate.type === 'each' ? ids : [undefined]).map(
              (element) => {
                const subject = securityCheckSubject({
                  check,
                  element: element === undefined ? undefined : { _id: element },
                  realm,
                  policy,
                });
                return {
                  check: check.id,
                  subjectId: subject.id,
                  digest: securityFindingDigest({
                    component: 'am',
                    check: check.id,
                    realm,
                    subjectType: subject.type,
                    subjectId: subject.id,
                  }),
                };
              }
            )
          )
          .filter((pair) => pair.digest.startsWith(typed.slice(8)));
        const key = (pair: { check: string; subjectId: string }) =>
          `${pair.check}\u0001${pair.subjectId}`;
        expect(result.candidates.map(key).sort()).toEqual(
          [...new Set(expected.map(key))].sort()
        );
        expect(result.candidates.map(key)).toContain(
          key({ check: capture.finding.check, subjectId: capture.subjectId })
        );
        expect(result.complete).toBe(true);
        for (const candidate of result.candidates)
          expect(candidate.digest.startsWith(typed.slice(8))).toBe(true);
      }
    }
  );
});
