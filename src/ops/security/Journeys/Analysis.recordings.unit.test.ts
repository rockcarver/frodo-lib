/**
 * Run tests
 *
 *        npm run test:only Analysis.recordings
 *
 * The journey gating analysis over what the library already has on record: the journeys and the bulk node read of two
 * recordings (a unit test: it reads the recordings, it records nothing and makes no request). Neither pair is a sample of
 * a real tenant's security posture; they hold the journeys that the library's own tests made. What they show is how the
 * analysis meets real shapes: node references that the bulk node read lacks, outcome ids as the platform stores them, pages,
 * inner journeys. Every node the one by one read would fetch fails here (it is not recorded), which is the case that the
 * analysis must never read as protection.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { State } from '../../../shared/State';
import { journeyFindings } from '../../../test/utils/SecurityJourneyKit';
import { readJourneysSecuritySource } from '../Sources/Journeys';
import type { SessionGateRecord } from './Analysis';

const RECORDINGS = fileURLToPath(
  new URL('../../../test/mock-recordings', import.meta.url)
);

/** The answer body of the first request of a recording. */
function answerOf(recording: string): { result: Record<string, unknown>[] } {
  const har = JSON.parse(
    readFileSync(path.join(RECORDINGS, recording), 'utf8')
  );
  return JSON.parse(har.log.entries[0].response.content.text);
}

/** Read a pair of recordings through the source, with every one by one node read failing and no script or node type; returns the records and the reads. */
async function readCorpus(trees: string, nodes: string) {
  const journeys = answerOf(trees).result;
  const bulk = answerOf(nodes).result;
  const failed: string[] = [];
  const records = await readJourneysSecuritySource({ state: {} as State }, {
    readJourneys: async () => journeys,
    readNodes: async () => bulk,
    readNode: async ({ nodeId }: { nodeId: string }) => {
      failed.push(nodeId);
      throw new Error('this node is not in the recording');
    },
    readScripts: async () => [],
    readCustomNodes: async () => [],
  } as never);
  const known = new Set(bulk.map((node) => node._id));
  const references = journeys.flatMap((tree) =>
    Object.keys((tree.nodes as Record<string, unknown>) ?? {})
  );
  return {
    records,
    failed,
    references: references.length,
    lacking: references.filter((id) => !known.has(id)).length,
    journeys: journeys.length,
    bulk: bulk.length,
  };
}

const verdicts = (records: SessionGateRecord[]) =>
  Object.fromEntries(records.map((record) => [record._id, record.verdict]));

describe('the recorded journeys of the library', () => {
  it('has no verdict but NO_SUCCESS_PATH for the 14 journeys of the tree API recording, whose bulk node read lacks every node that they name', async () => {
    const corpus = await readCorpus(
      'TreeApi_4127291607/getTrees_2899582139/1-Get-all-trees_561005280/recording.har',
      'NodeApi_1241226927/getNodes_1417308127/1-Get-all-nodes_3248229460/recording.har'
    );
    expect(corpus).toMatchObject({
      journeys: 14,
      bulk: 69,
      references: 66,
      lacking: 66,
    });
    expect(verdicts(corpus.records)).toEqual({
      FrodoTestTree1: 'NO_SUCCESS_PATH',
      FrodoTestTree2: 'NO_SUCCESS_PATH',
      FrodoTestTree3: 'NO_SUCCESS_PATH',
      ...Object.fromEntries(
        Array.from({ length: 11 }, (_, index) => [
          `j${String(index).padStart(2, '0')}`,
          'NO_SUCCESS_PATH',
        ])
      ),
    });
    // the nodes of the read types are fetched one by one, and each is counted as opaque when it fails; every other node
    // that is lacking is fetched after them, for its digest, and none of those counts
    expect(corpus.failed.length).toBe(66);
    expect(
      corpus.records.filter((record) => record.opaqueNodes > 0)
    ).toHaveLength(11);
  });

  it('keeps the verdicts of the 32 journeys of the journey operations recording, whose bulk node read lacks 29 of 134 references', async () => {
    const corpus = await readCorpus(
      'JourneyOps_2291468013/readJourneys_1183825603/1-Read-all-journeys_1009176082/recording.har',
      'NodeOps_3921382371/readNodes_1782823085/1-Read-nodes_1141397967/recording.har'
    );
    expect(corpus).toMatchObject({
      journeys: 32,
      bulk: 124,
      references: 134,
      lacking: 29,
    });
    // the 21 nodes of the read types, then the 8 other lacking nodes, for their digests
    expect(corpus.failed).toHaveLength(29);
    const table = verdicts(corpus.records);
    // a journey that cannot be shown protected is never reported as protected: the unread nodes are opaque, and a node that
    // could not be read never counts as the custom gate that its outcomes look like: seven journeys rest on a gate or an
    // inner journey that is unread here (the recording lacks the one by one reads), so they are possible, not probably gated
    expect(
      Object.fromEntries(
        Object.entries(table).filter(
          ([, verdict]) => verdict !== 'NO_SUCCESS_PATH'
        )
      )
    ).toEqual({
      Agent: 'UNGATED_POSSIBLE',
      ForgottenUsername: 'GATED',
      FrodoTest: 'UNGATED_POSSIBLE',
      FrodoTestJourney1: 'UNGATED_POSSIBLE',
      FrodoTestJourney2: 'UNGATED_POSSIBLE',
      FrodoTestJourney3: 'UNGATED_POSSIBLE',
      FrodoTestJourney6: 'UNGATED_POSSIBLE',
      FrodoTestJourney7: 'UNGATED_POSSIBLE',
      FrodoTestJourney8: 'UNGATED_POSSIBLE',
      FrodoTestJourney9: 'UNGATED_POSSIBLE',
      Login: 'GATED',
      OrphanedTest: 'GATE_CONDITION',
      ProgressiveProfile: 'UNGATED_DEFINITE',
      Registration: 'UNGATED_DEFINITE',
      ResetPassword: 'GATED',
      SocialProviderHandler: 'UNGATED_POSSIBLE',
      UpdatePassword: 'GATED',
    });
    expect(
      Object.values(table).filter((v) => v === 'NO_SUCCESS_PATH')
    ).toHaveLength(15);
    const byName = Object.fromEntries(
      corpus.records.map((record) => [record._id, record])
    );
    // the open registration, the fragment that others evaluate, and the expired outcome that leads to Success
    expect(byName.Registration).toMatchObject({
      identitySource: true,
      createsAccount: true,
      denyReachesSuccess: false,
    });
    expect(byName.ProgressiveProfile).toMatchObject({
      identitySource: false,
      callers: 1,
    });
    // the platform stores the outcomes of the Social Provider Handler as ACCOUNT_EXISTS and NO_ACCOUNT, not as the table spells
    // them: a standard journey is not a wrong wire, it is unknown
    expect(byName.SocialProviderHandler).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      denyReachesSuccess: false,
    });
    expect(corpus.records.some((record) => record.denyReachesSuccess)).toBe(
      false
    );
  });

  it('reports nothing for the tree API recording and, for the other one, no critical or high finding, and no journey that is disabled', async () => {
    const a = await readCorpus(
      'TreeApi_4127291607/getTrees_2899582139/1-Get-all-trees_561005280/recording.har',
      'NodeApi_1241226927/getNodes_1417308127/1-Get-all-nodes_3248229460/recording.har'
    );
    expect(await journeyFindings(a.records)).toEqual({});
    const b = await readCorpus(
      'JourneyOps_2291468013/readJourneys_1183825603/1-Read-all-journeys_1009176082/recording.har',
      'NodeOps_3921382371/readNodes_1782823085/1-Read-nodes_1141397967/recording.har'
    );
    // FrodoTestJourney8 and 9 are possible too, but they are disabled
    expect(await journeyFindings(b.records)).toEqual({
      Agent: ['journey.session-gate-unverifiable'],
      FrodoTest: ['journey.session-gate-unverifiable'],
      FrodoTestJourney1: ['journey.session-gate-unverifiable'],
      FrodoTestJourney2: ['journey.session-gate-unverifiable'],
      FrodoTestJourney3: ['journey.session-gate-unverifiable'],
      FrodoTestJourney6: ['journey.session-gate-unverifiable'],
      FrodoTestJourney7: ['journey.session-gate-unverifiable'],
      // Login has the textbook Identity Store Decision -> Retry Limit -> (Reject) Account Lockout pattern: the Retry
      // Limit Decision node's own Reject still reaches a top-level Failure, through the lock, which is exactly the
      // realm-dilution shape even though the journey also locks the account itself (see journey.lockout-realm-fallback-diluted)
      Login: [
        'journey.lockout-realm-fallback-diluted',
        'journey.no-anti-automation-signal',
      ],
      OrphanedTest: ['journey.gate-condition-reaches-success'],
      ProgressiveProfile: ['journey.inner-journey-directly-callable'],
      Registration: ['journey.open-registration-session'],
      SocialProviderHandler: ['journey.session-gate-unverifiable'],
      UpdatePassword: ['journey.no-anti-automation-signal'],
    });
  });
});
