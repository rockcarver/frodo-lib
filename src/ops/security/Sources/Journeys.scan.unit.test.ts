/**
 * Run tests
 *
 *        npm run test:only Journeys.scan
 *
 * The journeys source through a whole scan: the reader is injected into `scanSecurity` with `readSource`, and one check of a
 * customer layer reads the derived record of each journey. No tenant, no recording.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../../shared/State';
import {
  config,
  CONTROLS,
  FAILURE,
  journey,
  realmOf,
  ref,
  SUCCESS,
} from '../../../test/utils/SecurityJourneyKit';
import { scanSecurity } from '../SecurityOps';
import type {
  SecurityCatalogueDocument,
  SecurityCheck,
  SecuritySourceName,
} from '../SecurityTypes';
import {
  readJourneysSecuritySource,
  type SecurityJourneyReaders,
} from './Journeys';

const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
});

/** A check that a customer layer could ship: every journey that can issue a session without a gate. */
const check = {
  id: 'xx.journey-open',
  family: 'XJR',
  title: 'Journey {element._id} issues a session without a gate',
  name: 'Open journey',
  risk: 'high',
  explanation: 'The journey has a path to Success that nothing gates.',
  riskRationale: 'A session without proof of the requester.',
  applies: { deployments: ['cloud'] },
  read: 'journeys',
  evaluate: {
    type: 'each',
    where: {
      all: [
        { path: 'enabled', op: 'eq', value: true },
        { path: 'verdict', op: 'eq', value: 'UNGATED_DEFINITE' },
      ],
    },
  },
  subject: { type: 'journey', id: '{element._id}' },
  evidence: ['path', 'verdict'],
  mitigation: [
    {
      level: 1,
      strategy: 'manual',
      summary: 'Add a gate.',
      manual: { console: 'Journeys' },
      reversible: true,
      preconditions: [],
    },
  ],
  requires: { lib: '5.0.0-72' },
} as unknown as SecurityCheck;
const layer: SecurityCatalogueDocument = {
  schema: 1,
  catalogue: 'cust',
  namespace: 'xx',
  checks: [check],
};

/** The readers over a realm of made-up journeys and nodes. */
const readers = (
  journeys: unknown[],
  nodes: unknown[]
): SecurityJourneyReaders =>
  ({
    readJourneys: jest.fn(async () => journeys),
    readNodes: jest.fn(async () => nodes),
    readNode: jest.fn(async () => {
      throw new Error('not expected');
    }),
  }) as unknown as SecurityJourneyReaders;

const scan = (
  journeys: unknown[],
  nodes: unknown[],
  reads: SecuritySourceName[] = []
) =>
  scanSecurity({
    state,
    realm: 'alpha',
    versions: { lib: '5.0.0-72' },
    layers: [layer],
    checks: ['xx.journey-open'],
    readSource: (source) => {
      reads.push(source);
      return readJourneysSecuritySource(
        { state },
        readers(journeys, nodes)
      ) as Promise<unknown>;
    },
  });

describe('the journeys source in a scan', () => {
  it('reports the journeys that the analysis finds ungated, from one read of the realm', async () => {
    const realm = realmOf(Object.keys(CONTROLS));
    const reads: SecuritySourceName[] = [];
    const result = await scan(realm.journeys, realm.nodes, reads);
    expect(reads).toEqual(['journeys']);
    expect(result.coverage).toMatchObject({
      checksRun: 1,
      sourcesUnreadable: [],
      sourcesNotApplicable: [],
    });
    // the disabled journey is left out by the check; the gated ones are clean
    expect(result.findings.map((finding) => finding.subject.id).sort()).toEqual(
      [
        'ctl-captcha-only',
        'ctl-gate-false-to-success',
        'ctl-identify-only',
        'ctl-incident-nosession',
        'ctl-incident-username-only',
        'ctl-inner-ungated',
        'ctl-parent-trusts-ungated-inner',
      ]
    );
    const incident = result.findings.find(
      (finding) => finding.subject.id === 'ctl-incident-username-only'
    );
    expect(incident).toMatchObject({
      check: 'xx.journey-open',
      risk: 'high',
      title:
        'Journey ctl-incident-username-only issues a session without a gate',
      evidence: {
        verdict: 'UNGATED_DEFINITE',
        path: ['ValidatedUsernameNode[ValidatedUsernameNode]outcome'],
      },
    });
    expect(result.exitCode).toBe(1);
  });

  it('reports a source that cannot be read as unreadable, never as a realm without findings', async () => {
    const reader = {
      readJourneys: async () => {
        throw new Error('socket closed');
      },
      readNodes: async () => [],
      readNode: async () => {
        throw new Error('not expected');
      },
    } as unknown as SecurityJourneyReaders;
    const result = await scanSecurity({
      state,
      realm: 'alpha',
      versions: { lib: '5.0.0-72' },
      layers: [layer],
      checks: ['xx.journey-open'],
      readSource: () => readJourneysSecuritySource({ state }, reader),
    });
    expect(result.findings).toEqual([]);
    expect(result.coverage.sourcesUnreadable).toHaveLength(1);
    expect(result.exitCode).toBe(2);
  });

  it('does not load a check of the journeys source in a library that predates the source', async () => {
    const result = await scanSecurity({
      state,
      realm: 'alpha',
      versions: { lib: '5.0.0-71' },
      layers: [layer],
      checks: ['xx.journey-open'],
      readSource: () => [],
    });
    expect(result.coverage.checksRun).toBe(0);
    expect(result.catalogue.notLoaded[0].reason).toBe(
      'needs frodo-lib >= 5.0.0-72'
    );
  });

  describe('what a name can carry', () => {
    // built from parts, as in the other tests, so that no line reads like a credential
    const user = ['sa', 'm'].join('');
    const password = ['hunter', '2', 'canary'].join('-');
    const token = ['canary', 'bearer', 'value', '9'].join('-');
    const web = ['eyJhbGciOiJub25lIn0', 'eyJzdWIiOiJ4In0', 'c2lnbmF0dXJl'].join(
      '.'
    );
    const secrets = [password, token, web.slice(0, 20)];
    const named = `https://${user}:${password}@host.example/login`;

    it('never lets user info, a bearer token or a web token in a journey id or a node name reach a finding', async () => {
      const hostile = journey(named, 'u', {
        u: {
          nodeType: 'ValidatedUsernameNode',
          displayName: `Bearer ${token} then ${web} at ${named}`,
          connections: { outcome: SUCCESS },
        },
      });
      const result = await scan([hostile], [config('u', ['outcome'])]);
      expect(result.findings).toHaveLength(1);
      const [finding] = result.findings;
      const text = JSON.stringify(result);
      for (const secret of secrets) expect(text).not.toContain(secret);
      expect(finding.subject.id).toBe('https://***@host.example/login');
      expect(finding.title).toContain('https://***@host.example/login');
      expect(String((finding.evidence.path as string[])[0])).toContain(
        'Bearer ***'
      );
    });

    it('keeps two journeys whose names start with Basic readable and apart', async () => {
      const make = (name: string) =>
        journey(name, 'u', {
          u: ref('ValidatedUsernameNode', { outcome: SUCCESS }),
        });
      const result = await scan(
        [make('Basic Login'), make('Basic Registration')],
        [config('u', ['outcome'])]
      );
      expect(
        result.findings.map((finding) => finding.subject.id).sort()
      ).toEqual(['Basic Login', 'Basic Registration']);
      expect(result.findings.map((finding) => finding.title).sort()).toEqual([
        'Journey Basic Login issues a session without a gate',
        'Journey Basic Registration issues a session without a gate',
      ]);
    });

    it('keeps the finding of two journeys apart when only the secret in their names differs', async () => {
      const make = (secret: string) =>
        journey(`https://${user}:${secret}@host.example/login`, 'u', {
          u: ref('ValidatedUsernameNode', { outcome: SUCCESS }),
        });
      const result = await scan(
        [make('first-canary'), make('second-canary')],
        [config('u', ['outcome'])]
      );
      // the ids of the findings come from the whole subject id, so the cut or the mask does not merge two of them
      expect(result.findings).toHaveLength(2);
      expect(new Set(result.findings.map((finding) => finding.id)).size).toBe(
        2
      );
      expect(JSON.stringify(result)).not.toContain('canary');
    });
  });

  it('stays bounded for a realm with a hostile journey that has thousands of nodes', async () => {
    const nodes: Record<string, ReturnType<typeof ref>> = {};
    for (let index = 0; index < 10_000; index++)
      nodes[`n${index}`] = ref('ValidatedPasswordNode', {
        outcome: index === 9_999 ? SUCCESS : `n${index + 1}`,
        other: FAILURE,
      });
    const started = Date.now();
    const result = await scan([journey('long', 'n0', nodes)], []);
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(result.findings).toHaveLength(1);
    expect(
      (result.findings[0].evidence.path as string[]).length
    ).toBeLessThanOrEqual(40);
    expect(JSON.stringify(result).length).toBeLessThan(200_000);
  });
});
