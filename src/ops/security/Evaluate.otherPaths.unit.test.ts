/**
 * Run tests
 *
 *        npm run test:only Evaluate.otherPaths
 *
 * The other ways of a journey in its finding, through the whole scan and the bundled checks: the evidence that the
 * finding holds, and that its id, its fingerprint and its standing against a baseline are what they were before a
 * finding listed them. Made-up journeys; no tenant, no recording.
 */
import StateImpl from '../../shared/State';
import {
  config,
  FAILURE,
  journey,
  JOURNEY_CHECKS,
  ref,
  SUCCESS,
} from '../../test/utils/SecurityJourneyKit';
import {
  countingReaders,
  type JourneysWorld,
} from '../../test/utils/SecurityScopedJourneysKit';
import { runSecurityChecks } from './Evaluate';
import { findSecurityFinding } from './Find';
import { scanSecurity } from './SecurityOps';
import type { SecurityBaseline } from './SecurityTypes';
import { readJourneysSecuritySource } from './Sources/Journeys';

const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
});
const NOW = new Date('2026-12-23T12:00:00.000Z');
const ALL = JOURNEY_CHECKS.map((check) => check.id);

const message = (to: Record<string, string>, name: string) =>
  ref('MessageNode', to, name);
const username = (to: string) =>
  ref('ValidatedUsernameNode', { outcome: to }, 'Platform Username');

/** A journey with two ways that are two routes, and one whose two ways meet again before Success. */
const world = (): JourneysWorld => {
  const trees = [
    journey('FindUser', 'name', {
      name: username('find'),
      find: ref(
        'IdentifyExistingUserNode',
        { true: 'found', false: 'missing' },
        'Identify Existing User'
      ),
      found: message({ true: SUCCESS, false: FAILURE }, 'Found'),
      missing: message({ true: SUCCESS, false: FAILURE }, 'Not Found'),
    }),
    journey('Converge', 'c-name', {
      'c-name': username('c-find'),
      'c-find': ref('IdentifyExistingUserNode', { true: 'c-a', false: 'c-b' }),
      'c-a': message({ true: 'c-end', false: FAILURE }, 'A'),
      'c-b': message({ true: 'c-end', false: FAILURE }, 'B'),
      'c-end': message({ true: SUCCESS, false: FAILURE }, 'End'),
    }),
  ];
  const configs = [
    config('name', ['outcome']),
    config('find', ['true', 'false']),
    config('found', ['true', 'false']),
    config('missing', ['true', 'false']),
    config('c-name', ['outcome']),
    config('c-find', ['true', 'false']),
    config('c-a', ['true', 'false']),
    config('c-b', ['true', 'false']),
    config('c-end', ['true', 'false']),
  ];
  return {
    trees,
    bulk: configs,
    singles: new Map(configs.map((each) => [each._id, each])),
  };
};

const scan = (baseline?: SecurityBaseline) =>
  scanSecurity({
    state,
    realm: 'alpha',
    versions: { lib: '5.0.0-72' },
    checks: ALL,
    now: NOW,
    baseline,
    readSource: () =>
      readJourneysSecuritySource(
        { state },
        countingReaders(world()).readers
      ) as Promise<unknown>,
  });

/**
 * The baseline that the library wrote of this world, with both findings accepted, before a finding listed its other ways.
 * It is kept as it was written.
 */
const WRITTEN_BEFORE = {
  schema: 1,
  environment: {
    host: 'https://example.invalid/am',
    deployment: 'cloud',
    realms: ['/alpha'],
    components: ['am', 'idm'],
  },
  tool: {
    frodoLib: '5.0.0-72',
    catalogue: {
      version: '2026-12-22',
      layers: [
        {
          name: '2026-12-22',
          origin: 'frodo',
          checks: 23,
          declared: 23,
          sha256:
            '250acd895f8b447d5b69d763b5d3ae45b6223629efca64eaff586bf4e92bcf66',
        },
      ],
    },
  },
  policySha256:
    '1ff5a91f2aa82ebdd217f5b343bf20806878178c258a21c617b3428328c5a04c',
  findings: {
    'SEC-JRN-1CDA7C61': {
      component: 'am',
      realm: '/alpha',
      check: 'journey.session-not-gated',
      subject: {
        type: 'journey',
        id: 'FindUser',
      },
      risk: 'critical',
      fingerprint: '76edf2ab64a2',
      status: 'acknowledged',
      firstSeen: '2026-12-23',
      lastSeen: '2026-12-23',
      ways: {
        fingerprint: '76edf2ab64a2',
        wires: [
          '3a070b79f34c9212',
          '4b1ec615dce8c0c3',
          '5d05bec0d0ce0e2a',
          '7b8100104f27dd2c',
          '7df46f65363eb86f',
          'a0d3a1c61cb80bda',
        ],
      },
      read: {
        'callers:FindUser': '4f53cda18c2baa0c',
        'journey:FindUser': '713503f2081ef4e1',
        'node:find': '07fdf7b1689da801',
        'node:found': '0f9f559345551cf4',
        'node:missing': '00d59463c4159ba8',
        'node:name': 'ee740899346c726b',
      },
      acknowledgement: {
        reason: 'reviewed',
        owner: 'owner',
        created: '2026-12-23',
        expires: '2027-03-23',
        fingerprint: '76edf2ab64a2',
      },
    },
    'SEC-JRN-5759F04A': {
      component: 'am',
      realm: '/alpha',
      check: 'journey.session-not-gated',
      subject: {
        type: 'journey',
        id: 'Converge',
      },
      risk: 'critical',
      fingerprint: '737236401005',
      status: 'acknowledged',
      firstSeen: '2026-12-23',
      lastSeen: '2026-12-23',
      ways: {
        fingerprint: '737236401005',
        wires: [
          '27eeaf461734e25a',
          '32b756193252a57e',
          '4982bea3f9d7cf74',
          '7786d996a4c3ee87',
          '8a125659f008c4d2',
          '8de6480d56045e12',
          'db7794ff12ead51c',
        ],
      },
      read: {
        'callers:Converge': '4f53cda18c2baa0c',
        'journey:Converge': '0567101c5a28db7e',
        'node:c-a': '55c997cede6bd8b6',
        'node:c-b': '30cb3ef64bb6f06f',
        'node:c-end': '11872e7ef06861e5',
        'node:c-find': 'caf2bc0f4191431c',
        'node:c-name': '0d38f3e09cbefc5d',
      },
      acknowledgement: {
        reason: 'reviewed',
        owner: 'owner',
        created: '2026-12-23',
        expires: '2027-03-23',
        fingerprint: '737236401005',
      },
    },
  },
  generatedAt: '2026-12-23T12:00:00.000Z',
} as unknown as SecurityBaseline;

describe('a journey finding with more than one way', () => {
  it('holds the other ways beside the path, and no more of them than there are', async () => {
    const { findings } = await scan();
    const byId = Object.fromEntries(
      findings.map((finding) => [finding.subject.id, finding])
    );
    expect(byId.FindUser.evidence).toEqual({
      path: [
        'Platform Username[ValidatedUsernameNode]outcome',
        'Identify Existing User[IdentifyExistingUserNode]false',
        'Not Found[MessageNode]true',
      ],
      verdict: 'UNGATED_DEFINITE',
      identitySource: true,
      callers: 0,
      otherPaths: [
        [
          'Platform Username[ValidatedUsernameNode]outcome',
          'Identify Existing User[IdentifyExistingUserNode]true',
          'Found[MessageNode]true',
        ],
      ],
      morePaths: 0,
    });
    expect(byId.Converge.evidence.otherPaths).toEqual([
      [
        'Platform Username[ValidatedUsernameNode]outcome',
        'IdentifyExistingUserNode[IdentifyExistingUserNode]true',
        'A[MessageNode]true',
        'End[MessageNode]true',
      ],
    ]);
  });

  it('keeps the id and the fingerprint that it had', async () => {
    const { findings } = await scan();
    expect(
      findings.map(({ id, fingerprint }) => `${id} ${fingerprint}`).sort()
    ).toEqual([
      'SEC-JRN-1CDA7C61 76edf2ab64a2',
      'SEC-JRN-5759F04A 737236401005',
    ]);
  });

  it('compares as unchanged against a baseline that was written before', async () => {
    const report = await scan(structuredClone(WRITTEN_BEFORE));
    expect(report.findings.map((finding) => finding.status)).toEqual([
      'acknowledged',
      'acknowledged',
    ]);
    for (const finding of report.findings) {
      expect(finding).not.toHaveProperty('changed');
      expect(finding).not.toHaveProperty('newSteps');
      expect(finding).not.toHaveProperty('reduced');
      expect(finding).not.toHaveProperty('supersedes');
    }
    expect(report.nextBaseline.findings).toEqual(WRITTEN_BEFORE.findings);
  });

  it('is the same finding, with the same other ways, when it is looked up by its id', async () => {
    const found = await findSecurityFinding({
      state,
      realm: 'alpha',
      id: 'SEC-JRN-1CDA7C61',
      versions: { lib: '5.0.0-72' },
      now: NOW,
      baseline: structuredClone(WRITTEN_BEFORE),
      readSource: () =>
        readJourneysSecuritySource(
          { state },
          countingReaders(world()).readers
        ) as Promise<unknown>,
      listers: { journeys: () => ({ ids: ['Converge', 'FindUser'] }) },
    });
    const [scanned] = (
      await scan(structuredClone(WRITTEN_BEFORE))
    ).findings.filter((finding) => finding.subject.id === 'FindUser');
    expect(found.findings).toEqual([scanned]);
    expect(found.findings[0].evidence.otherPaths).toHaveLength(1);
  });
});

describe('what a finding takes from a record of a reader of a caller', () => {
  const record = (extra: Record<string, unknown>) => ({
    _id: 'main',
    enabled: true,
    innerTreeOnly: false,
    transactionalOnly: false,
    noSession: false,
    mustRun: false,
    verdict: 'UNGATED_DEFINITE',
    identitySource: true,
    createsAccount: false,
    sessionBound: false,
    denyReachesSuccess: false,
    callers: 0,
    path: ['a[B]c'],
    opaqueNodes: 0,
    ...extra,
  });
  const evidenceOf = async (extra: Record<string, unknown>) =>
    (
      await runSecurityChecks({
        checks: JOURNEY_CHECKS,
        readSource: () => [record(extra)],
      })
    ).findings[0].evidence;
  const PLAIN = {
    path: ['a[B]c'],
    verdict: 'UNGATED_DEFINITE',
    identitySource: true,
    callers: 0,
  };

  it('is nothing when the record lists no other way', async () => {
    for (const otherPaths of [undefined, 'text', 7, { length: 2 }])
      expect(await evidenceOf({ otherPaths, morePaths: 3 })).toStrictEqual(
        PLAIN
      );
    expect(await evidenceOf({ otherPaths: [], morePaths: 0 })).toStrictEqual(
      PLAIN
    );
  });

  it('says of an empty list what it counted, and when the count is only a minimum', async () => {
    expect(await evidenceOf({ otherPaths: [], morePaths: 3 })).toStrictEqual({
      ...PLAIN,
      otherPaths: [],
      morePaths: 3,
    });
    expect(
      await evidenceOf({
        otherPaths: [],
        morePaths: 0,
        morePathsIsMinimum: true,
      })
    ).toStrictEqual({
      ...PLAIN,
      otherPaths: [],
      morePaths: 0,
      morePathsIsMinimum: true,
    });
    // only the value true says so
    expect(
      await evidenceOf({
        otherPaths: [['x[Y]z']],
        morePaths: 0,
        morePathsIsMinimum: 'no',
      })
    ).not.toHaveProperty('morePathsIsMinimum');
  });

  it('leaves a check its own evidence of the name', async () => {
    const own = JOURNEY_CHECKS.find(
      (check) => check.id === 'journey.session-not-gated'
    );
    const { findings } = await runSecurityChecks({
      checks: [
        {
          ...own,
          evidence: [
            ...own.evidence,
            { name: 'otherPaths', path: 'path', matching: '^a' },
          ],
        },
      ],
      readSource: () => [record({ otherPaths: [['x[Y]z']], morePaths: 2 })],
    });
    expect(findings[0].evidence).toStrictEqual({
      ...PLAIN,
      otherPaths: ['a[B]c'],
    });
  });

  it('is bounded and masked as evidence is', async () => {
    const evidence = await evidenceOf({
      otherPaths: [
        [
          'https://admin:hunter2@openam-matrix.example.com/am',
          'n'.repeat(10_000),
          { secret: 'hunter2' },
        ],
      ],
      morePaths: 'many',
    });
    expect(JSON.stringify(evidence)).not.toContain('hunter2');
    expect((evidence.otherPaths as string[][])[0][1]).toHaveLength(4096);
    expect(evidence.morePaths).toBe(0);
  });
});
