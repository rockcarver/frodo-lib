/**
 * Run tests
 *
 *        npm run test:only Journeys.scope.identity
 *
 * A read of the journeys source that is not scoped is the read that the library made before the scope existed: the same
 * requests, in the same order, and the same records. The logs and the digests below were taken from the source as it was
 * on the main branch before the scope was added (the log of every request that the readers saw, in the order in which the
 * calls started, and the records), and they must not change. The source has since come to read more, for the digests of
 * what a record says was read: those requests come after the others, and they and the members that they make are left
 * out of what is compared. The same holds of the other ways that a record has come to list beside its path: with them
 * left out, every record is the one that it was.
 */
import { createHash } from 'node:crypto';
import type { State } from '../../../shared/State';
import {
  countingReaders,
  randomWorld,
  RECORDED_CORPORA,
  recordedWorld,
  synthesizedWorld,
  type JourneysWorld,
} from '../../../test/utils/SecurityScopedJourneysKit';
import { SESSION_GATE_READ_TYPES } from '../Journeys/Analysis';
import { classifyNodeType } from '../Journeys/NodeClassification';
import { readJourneysSecuritySource } from './Journeys';

const state = {} as State;

/** Whether a request of the log is one that a verdict can depend on: the lists, and the reads of the nodes of the types that the analysis reads. */
function forTheAnalysis(world: JourneysWorld): (line: string) => boolean {
  type Listed = { _id: string; nodeType: string };
  const types = new Map<string, string>();
  for (const tree of world.trees as {
    nodes?: Record<string, { nodeType: string }>;
  }[])
    for (const [id, reference] of Object.entries(tree.nodes ?? {}))
      types.set(id, reference.nodeType);
  const linked = [...types.values()].some(
    (type) => classifyNodeType(type).nodeClass === 'gate-suspend'
  );
  for (const page of [...world.bulk, ...world.singles.values()])
    for (const child of (page as { nodes?: Listed[] }).nodes ?? [])
      types.set(child._id, child.nodeType);
  return (line) => {
    if (line === 'trees' || line === 'nodes') return true;
    if (!line.startsWith('node:')) return false;
    const type = types.get(line.slice(5)) ?? '';
    return (
      SESSION_GATE_READ_TYPES.includes(type) ||
      ['gate', 'gate-suspend'].includes(classifyNodeType(type).nodeClass) ||
      (linked &&
        ['IdentifyExistingUserNode', 'AttributeCollectorNode'].includes(type))
    );
  };
}

/** The log of the requests of an unscoped read of a world, and the digest of the log and the records. */
async function readLogged(
  world: JourneysWorld,
  scope?: Parameters<typeof readJourneysSecuritySource>[0]['scope']
) {
  const counting = countingReaders(world);
  const records = await readJourneysSecuritySource(
    { state, scope },
    counting.readers
  );
  const log = counting.log.filter(forTheAnalysis(world));
  // what was read for a digest came after everything else
  expect(counting.log.slice(0, log.length)).toEqual(log);
  const digest = createHash('sha256')
    .update(
      JSON.stringify({
        log,
        records: records.map(
          ({
            wires: _wires,
            labels: _labels,
            multipleWays: _multipleWays,
            read: _read,
            otherPaths: _otherPaths,
            morePaths: _morePaths,
            morePathsIsMinimum: _morePathsIsMinimum,
            // set by analyzeLockoutUnlock and analyzeAccountChangeUngated of the same snapshot, which did not exist
            // when these digests were pinned
            lockoutUnlockReachable: _lockoutUnlockReachable,
            lockoutUnlockDoubt: _lockoutUnlockDoubt,
            lockoutUnlockPath: _lockoutUnlockPath,
            accountChangeUngated: _accountChangeUngated,
            accountChangeDoubt: _accountChangeDoubt,
            accountChangePath: _accountChangePath,
            accountChangeSessionBound: _accountChangeSessionBound,
            // set by analyzeLockoutCoverage of the same snapshot, which did not exist when these digests were pinned
            lockoutUnbounded: _lockoutUnbounded,
            lockoutUnboundedDoubt: _lockoutUnboundedDoubt,
            lockoutUnboundedPath: _lockoutUnboundedPath,
            lockoutRetryWithoutLock: _lockoutRetryWithoutLock,
            lockoutRetryWithoutLockDoubt: _lockoutRetryWithoutLockDoubt,
            lockoutRetryWithoutLockPath: _lockoutRetryWithoutLockPath,
            lockoutRetryWithoutLockReachesLock:
              _lockoutRetryWithoutLockReachesLock,
            lockoutRealmDiluted: _lockoutRealmDiluted,
            lockoutRealmDilutedDoubt: _lockoutRealmDilutedDoubt,
            lockoutRealmDilutedPath: _lockoutRealmDilutedPath,
            lockoutRetryLimit: _lockoutRetryLimit,
            ...record
          }) => record
        ),
      })
    )
    .digest('hex')
    .slice(0, 16);
  return { log, digest, most: counting.most() };
}

const RECORDED_LOGS = [
  [
    'trees',
    'nodes',
    'node:53eaf2b6-6a93-4cf7-b8b9-788155d12ff2',
    'node:aa97f870-d95e-4861-b756-64b6423dd7da',
    'node:da18dc78-fbb4-488c-bcc0-dfec4d6f9ee1',
    'node:f192e72d-aa85-447b-af66-592a60f0c6c0',
    'node:cf10428f-0bb6-48c4-9926-96604c43da05',
    'node:1ab9abc3-5b0f-4eff-bbdd-4cb03eed55d7',
    'node:57182fc1-789a-49d0-ba08-3d3f39202daf',
    'node:708467b1-f201-40f6-a0ba-33148defec5d',
    'node:553fd963-ba44-409c-a9fb-36f8cc5ca6b8',
    'node:c9e13651-7c3f-4cd8-8245-c9dd09672069',
  ],
  [
    'trees',
    'nodes',
    'node:82d90fa0-9345-46b5-b5b1-50f732a387ec',
    'node:f07fba3c-b2fb-4298-94c7-c3379132ef74',
    'node:b20da99f-e162-4b03-be45-13379995867f',
    'node:277c21a5-1474-45f9-aa8c-b39eaffc1b2b',
    'node:d6171ae2-903d-41cc-b851-af6414e56d56',
    'node:a9adc345-4fef-4d86-831a-9d8bc952f844',
    'node:20dde5d1-fe72-473a-b811-c16fe753fef5',
    'node:a2fda63a-859d-44c0-ba5e-ac0bd5d82040',
    'node:1c586352-4568-4918-8985-876f142d1427',
    'node:cc4b5c15-4af6-4a94-b0c6-fc6f31895b4f',
    'node:4b5d893f-0ade-4385-88d6-a281754fe498',
    'node:9381fc70-1a31-40de-85de-23faf97e7b28',
    'node:a681751d-ab8c-4cb8-8be9-92b4cc688b69',
    'node:ab9f607b-0f87-4e46-972d-fa726cd1c8f0',
    'node:dd0d8532-e7a2-40af-b05f-2913432fc97e',
    'node:e60801b1-9b6f-4017-83d4-1695ca982022',
    'node:e3bc0d65-9f4d-4ca3-aa44-69fee11753a1',
    'node:6736a00a-fc65-438e-b4ea-23f66b4a8739',
    'node:cbd1f1af-eb0a-4274-a762-adacf04c7080',
    'node:3af612be-340e-4dc9-80fb-62319a187b74',
    'node:e15c8efe-b7a7-42bf-845e-861a9419af32',
  ],
];

// The records of the journeys source now carry two more flags, `passwordGate`
// and `antiAutomationSignal` (read over a journey's own graph, never by a
// walked path), so every digest below changed when they were added; the logs
// above, which are what this file guards, did not.
const DIGESTS: Record<string, string> = {
  'corpus0-recorded': 'd959b0975cbe131f',
  'corpus0-synth': '67645c23eb6b765a',
  'corpus1-recorded': 'cf8a862bbdd45e6c',
  'corpus1-synth': 'e998194ce5eb9e74',
  seed1: '2ad473a710b2c150',
  seed2: 'a2451127ee807144',
  seed3: 'a29c5de1cae54b21',
  seed4: 'dfdca9de15232257',
  seed5: '77ea61976147b098',
  seed6: '576238a544229e69',
  seed7: 'f50969a06a62be70',
  seed8: 'ee68202e4e47a87c',
};

/** Every way of asking for no narrowing at all. */
const NO_SCOPE = [
  ['no scope', undefined],
  ['an empty scope', {}],
  ['a scope with no subjects', { subjects: undefined }],
  ['a scope that names checks only', { checks: ['journey.session-not-gated'] }],
] as const;

describe.each(NO_SCOPE)('a read with %s', (_, scope) => {
  it.each([0, 1])(
    'makes the requests of the corpus %i in the order of the read before the scope, one by one at most eight at a time',
    async (index) => {
      const result = await readLogged(
        recordedWorld(RECORDED_CORPORA[index]),
        scope
      );
      expect(result.log).toEqual(RECORDED_LOGS[index]);
      expect(result.digest).toBe(DIGESTS[`corpus${index}-recorded`]);
      expect(result.most).toBeLessThanOrEqual(8);
    }
  );

  it.each([0, 1])(
    'makes the same requests and records as before for the corpus %i with its missing reads answered',
    async (index) => {
      const result = await readLogged(
        synthesizedWorld(recordedWorld(RECORDED_CORPORA[index])),
        scope
      );
      expect(result.digest).toBe(DIGESTS[`corpus${index}-synth`]);
    }
  );

  it('makes the same requests and records as before for eight made-up realms', async () => {
    for (let seed = 1; seed <= 8; seed++)
      expect((await readLogged(randomWorld(seed), scope)).digest).toBe(
        DIGESTS[`seed${seed}`]
      );
  });
});
