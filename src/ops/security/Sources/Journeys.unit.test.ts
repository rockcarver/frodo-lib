import { jest } from '@jest/globals';
import StateImpl, { type State } from '../../../shared/State';
import {
  config,
  FAILURE,
  journey,
  ref,
  SUCCESS,
} from '../../../test/utils/SecurityJourneyKit';
import { FrodoError } from '../../FrodoError';
import { SecuritySourceNotApplicableError } from '../Evaluate';
import {
  MAX_SECURITY_NODE_READS,
  readJourneysSecuritySource,
  type SecurityJourneyReaders,
} from './Journeys';

const state = {} as State;
const GATE = 'IdentityStoreDecisionNode';

/** Readers over made-up data: `bulk` is what the bulk node read returns, `all` is every node that can be read one by one. */
function readers(
  journeys: unknown,
  bulk: unknown,
  all: Record<string, unknown> = {},
  fail: Record<string, unknown> = {}
) {
  const readNode = jest.fn(
    async ({ nodeId }: { nodeId: string; nodeType: string }) => {
      if (nodeId in fail) throw fail[nodeId];
      if (!(nodeId in all)) throw new FrodoError(`no such node ${nodeId}`);
      return all[nodeId];
    }
  );
  return {
    readJourneys: jest.fn(async () => journeys),
    readNodes: jest.fn(async () => bulk),
    readNode,
    readScripts: jest.fn(async () => []),
    readCustomNodes: jest.fn(async () => []),
  } as unknown as SecurityJourneyReaders & {
    readJourneys: jest.Mock;
    readNodes: jest.Mock;
    readNode: jest.Mock;
  };
}

/** A journey that is a login only when its Email Suspend node looks the subject up. */
const suspendJourney = () =>
  journey('j', 'u', {
    u: ref('ValidatedUsernameNode', { outcome: 's' }),
    s: ref('EmailSuspendNode', { outcome: SUCCESS }),
  });

describe('the journeys source', () => {
  it('reads the journeys and the bulk nodes once, and the nodes that the bulk read lacks one by one', async () => {
    const reader = readers([suspendJourney()], [config('u', ['outcome'])], {
      s: config('s', ['outcome'], { objectLookup: true }),
    });
    const records = await readJourneysSecuritySource({ state }, reader);
    expect(reader.readJourneys).toHaveBeenCalledTimes(1);
    expect(reader.readNodes).toHaveBeenCalledTimes(1);
    expect(reader.readNode).toHaveBeenCalledTimes(1);
    expect(reader.readNode).toHaveBeenCalledWith({
      nodeId: 's',
      nodeType: 'EmailSuspendNode',
      nodeTypeVersion: '1.0',
      state,
    });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ _id: 'j', verdict: 'GATED' });
  });

  it('passes the version of the node reference to the one by one read', async () => {
    const tree = suspendJourney();
    (tree.nodes.s as { version?: string }).version = '2.0';
    const reader = readers([tree], [], {
      s: config('s', ['outcome'], { objectLookup: true }),
    });
    await readJourneysSecuritySource({ state }, reader);
    expect(reader.readNode).toHaveBeenCalledWith(
      expect.objectContaining({ nodeId: 's', nodeTypeVersion: '2.0' })
    );
  });

  it('does not read a node that the bulk read has, and reads one whose type the analysis does not need only after the others, for its digest', async () => {
    const reader = readers(
      [
        journey('j', 'u', {
          u: ref('ValidatedUsernameNode', { outcome: 'g' }),
          g: ref(GATE, { TRUE: SUCCESS, FALSE: FAILURE }),
          s: ref('EmailSuspendNode', { outcome: SUCCESS }),
        }),
      ],
      [config('s', ['outcome'], { objectLookup: true })],
      { g: config('g', ['TRUE', 'FALSE']) }
    );
    await readJourneysSecuritySource({ state }, reader);
    // the suspend node was in the bulk read; the gate is fetched, and the user name node, a plain step, after it
    expect(
      reader.readNode.mock.calls.map(
        ([call]) => (call as { nodeId: string }).nodeId
      )
    ).toEqual(['g', 'u']);
    expect(reader.readNode).toHaveBeenCalledWith(
      expect.objectContaining({ nodeId: 'g', nodeType: GATE })
    );
  });

  it('reads a gate that the bulk read lacks, because only its configuration names the outcomes as the platform stores them', async () => {
    const nodes = {
      u: ref('ValidatedUsernameNode', { outcome: 's' }),
      s: ref('SocialProviderHandlerNode', {
        ACCOUNT_EXISTS: SUCCESS,
        NO_ACCOUNT: SUCCESS,
      }),
    };
    const configuration = {
      _id: 's',
      _outcomes: [
        { id: 'ACCOUNT_EXISTS', displayName: 'Account exists' },
        { id: 'NO_ACCOUNT', displayName: 'No account exists' },
      ],
    };
    const [read] = await readJourneysSecuritySource(
      { state },
      readers([journey('j', 'u', nodes)], [], { s: configuration })
    );
    expect(read).toMatchObject({ verdict: 'GATED', opaqueNodes: 0 });
    // without that configuration the spelling is unknown, and the node is opaque, not a gate and not a wrong wire
    const [lacking] = await readJourneysSecuritySource(
      { state },
      readers([journey('j', 'u', nodes)], [], {}, { s: new FrodoError('x') })
    );
    expect(lacking).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      denyReachesSuccess: false,
      opaqueNodes: 1,
    });
  });

  it('reads the nodes inside a page, also when the page itself had to be read', async () => {
    const reader = readers(
      [
        journey('j', 'pg', {
          pg: ref('PageNode', { 'kid-outcome': SUCCESS }),
        }),
      ],
      [],
      {
        pg: config('pg', ['kid-outcome'], {
          nodes: [
            { _id: 'kid', nodeType: 'EmailSuspendNode', nodeVersion: '2.0' },
          ] as never,
        }),
        kid: config('kid', ['outcome'], { objectLookup: true }),
      }
    );
    await readJourneysSecuritySource({ state }, reader);
    expect(
      reader.readNode.mock.calls.map(
        ([call]) => (call as { nodeId: string }).nodeId
      )
    ).toEqual(['pg', 'kid']);
    // the version of a node inside a page is the one that its container names
    expect(reader.readNode).toHaveBeenLastCalledWith(
      expect.objectContaining({ nodeId: 'kid', nodeTypeVersion: '2.0' })
    );
  });

  it('treats a node that cannot be read as opaque and counts it, instead of failing the source', async () => {
    const reader = readers(
      [suspendJourney()],
      [config('u', ['outcome'])],
      {},
      { s: new FrodoError('refused') }
    );
    const [record] = await readJourneysSecuritySource({ state }, reader);
    expect(record).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      opaqueNodes: 1,
    });
  });

  it('treats a node that answers with another id as one that cannot be read', async () => {
    const reader = readers([suspendJourney()], [config('u', ['outcome'])], {
      s: config('another', ['outcome'], { objectLookup: true }),
    });
    const [record] = await readJourneysSecuritySource({ state }, reader);
    expect(record).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      opaqueNodes: 1,
    });
  });

  it('reads at most the limit of nodes one by one and treats the rest as opaque', async () => {
    const nodes: Record<string, ReturnType<typeof ref>> = {};
    const all: Record<string, unknown> = {};
    for (let index = 0; index < 10; index++) {
      nodes[`s${index}`] = ref('EmailSuspendNode', {
        outcome: index === 9 ? SUCCESS : `s${index + 1}`,
      });
      all[`s${index}`] = config(`s${index}`, ['outcome'], {
        objectLookup: false,
      });
    }
    const reader = readers([journey('j', 's0', nodes)], [], all);
    const [full] = await readJourneysSecuritySource({ state }, reader);
    expect(reader.readNode).toHaveBeenCalledTimes(10);
    expect(full).toMatchObject({ verdict: 'UNGATED_DEFINITE', opaqueNodes: 0 });
    const capped = readers([journey('j', 's0', nodes)], [], all);
    const [cut] = await readJourneysSecuritySource(
      { state, maxNodeReads: 3 },
      capped
    );
    expect(capped.readNode).toHaveBeenCalledTimes(3);
    expect(cut).toMatchObject({ verdict: 'UNGATED_POSSIBLE', opaqueNodes: 7 });
    expect(MAX_SECURITY_NODE_READS).toBe(2000);
  });

  it('counts the reads of the first round against the limit of the second, so that the limit holds for the whole source', async () => {
    // a page and two other nodes are read first (three reads); the page names two gates, and only one read is left
    const ids = ['TRUE', 'FALSE'];
    const reader = readers(
      [
        journey('j', 'pg', {
          pg: ref('PageNode', { 'one-TRUE': SUCCESS, 'two-TRUE': SUCCESS }),
          a: ref('EmailSuspendNode', { outcome: SUCCESS }),
          b: ref('EmailSuspendNode', { outcome: SUCCESS }),
        }),
      ],
      [],
      {
        pg: config('pg', ['one-TRUE', 'two-TRUE'], {
          nodes: [
            { _id: 'one', nodeType: GATE },
            { _id: 'two', nodeType: GATE },
          ] as never,
        }),
        a: config('a', ['outcome'], { objectLookup: true }),
        b: config('b', ['outcome'], { objectLookup: true }),
        one: config('one', ids),
        two: config('two', ids),
      }
    );
    const [record] = await readJourneysSecuritySource(
      { state, maxNodeReads: 4 },
      reader
    );
    expect(
      reader.readNode.mock.calls.map(
        ([call]) => (call as { nodeId: string }).nodeId
      )
    ).toEqual(['pg', 'a', 'b', 'one']);
    // the gate that was not read is opaque, so the page is not trusted: with the second read the journey would be gated
    expect(record).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      opaqueNodes: 1,
    });
  });

  it('reads 2,000 nodes at most when no limit is given, and treats the other nodes as opaque', async () => {
    const nodes: Record<string, ReturnType<typeof ref>> = {};
    const all: Record<string, unknown> = {};
    for (let index = 0; index < 2_500; index++) {
      nodes[`s${index}`] = ref('EmailSuspendNode', { outcome: SUCCESS });
      all[`s${index}`] = config(`s${index}`, ['outcome'], {
        objectLookup: true,
      });
    }
    const reader = readers([journey('j', 's0', nodes)], [], all);
    const [record] = await readJourneysSecuritySource({ state }, reader);
    expect(reader.readNode).toHaveBeenCalledTimes(MAX_SECURITY_NODE_READS);
    expect(MAX_SECURITY_NODE_READS).toBe(2000);
    expect(record.opaqueNodes).toBe(500);
  });

  it('does not take an Email Suspend node for a gate unless its configuration says that it looks the subject up', async () => {
    const without = readers([suspendJourney()], [config('u', ['outcome'])], {
      s: config('s', ['outcome']),
    });
    const [plain] = await readJourneysSecuritySource({ state }, without);
    expect(plain).toMatchObject({ verdict: 'UNGATED_DEFINITE' });
    // a configuration that does not carry the flag at all is not a lookup either
    const bare = readers([suspendJourney()], [config('u', ['outcome'])], {
      s: { _id: 's', _outcomes: [{ id: 'outcome', displayName: 'Outcome' }] },
    });
    const [absent] = await readJourneysSecuritySource({ state }, bare);
    expect(absent).toMatchObject({ verdict: 'UNGATED_DEFINITE' });
  });

  it('reads at most eight nodes at the same time', async () => {
    const nodes: Record<string, ReturnType<typeof ref>> = {};
    for (let index = 0; index < 40; index++)
      nodes[`s${index}`] = ref('EmailSuspendNode', { outcome: SUCCESS });
    let running = 0;
    let most = 0;
    const reader = readers([journey('j', 's0', nodes)], []);
    reader.readNode.mockImplementation(async (call) => {
      running++;
      most = Math.max(most, running);
      await new Promise((resolve) => setImmediate(resolve));
      running--;
      const id = (call as { nodeId: string }).nodeId;
      return config(id, ['outcome']);
    });
    await readJourneysSecuritySource({ state }, reader);
    expect(reader.readNode).toHaveBeenCalledTimes(40);
    expect(most).toBe(8);
  });

  it('keeps nothing of the configuration of a node but what the analysis reads', async () => {
    const reader = readers(
      [suspendJourney()],
      [config('u', ['outcome'], { script: 'password = "hunter2"' } as never)],
      {
        s: config('s', ['outcome'], {
          objectLookup: true,
          emailTemplateName: 'the template',
          script: 'secret-script-body',
        } as never),
      }
    );
    const records = await readJourneysSecuritySource({ state }, reader);
    const text = JSON.stringify(records);
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('secret-script-body');
    expect(text).not.toContain('the template');
    expect(Object.keys(records[0]).sort()).toEqual(
      [
        '_id',
        'antiAutomationSignal',
        'callers',
        'createsAccount',
        'denyReachesSuccess',
        'enabled',
        'identitySource',
        'innerTreeOnly',
        'mustRun',
        'noSession',
        'opaqueNodes',
        'passwordGate',
        'path',
        // digests of what was read: nothing of a configuration
        'read',
        'sessionBound',
        'transactionalOnly',
        'verdict',
        // set by analyzeLockoutUnlock and analyzeAccountChangeUngated of the same snapshot
        'lockoutUnlockReachable',
        'lockoutUnlockDoubt',
        'lockoutUnlockPath',
        'accountChangeUngated',
        'accountChangeDoubt',
        'accountChangePath',
        'accountChangeSessionBound',
        // set by analyzeLockoutCoverage of the same snapshot
        'lockoutUnbounded',
        'lockoutUnboundedDoubt',
        'lockoutUnboundedPath',
        'lockoutRetryWithoutLock',
        'lockoutRetryWithoutLockDoubt',
        'lockoutRetryWithoutLockPath',
        'lockoutRetryWithoutLockReachesLock',
        'lockoutRealmDiluted',
        'lockoutRealmDilutedDoubt',
        'lockoutRealmDilutedPath',
      ].sort()
    );
  });

  it('is not fooled by journeys and nodes that are not what they should be', async () => {
    const hostile = JSON.parse(
      '{"_id":"__proto__","entryNodeId":7,"nodes":{"__proto__":{"nodeType":"ValidatedUsernameNode","connections":{"__proto__":"x","outcome":5}},"constructor":null}}'
    );
    const reader = readers(
      [hostile, null, 'a journey', { _id: 7 }, journey('ok', 'u', {})],
      [null, 7, { _id: 7 }, { _id: 'n', _outcomes: 'none', nodes: 'none' }]
    );
    const records = await readJourneysSecuritySource({ state }, reader);
    expect(records.map((record) => record._id)).toEqual(['__proto__', 'ok']);
    expect(({} as Record<string, unknown>).outcome).toBeUndefined();
  });

  it.each([
    ['journeys', undefined, []],
    ['nodes', [], 'nodes'],
    ['both', {}, {}],
  ])(
    'fails the source when the answer is not lists (%s)',
    async (_, trees, bulk) => {
      await expect(
        readJourneysSecuritySource({ state }, readers(trees, bulk))
      ).rejects.toBeInstanceOf(FrodoError);
    }
  );

  describe('where the deployment does not offer journeys', () => {
    const cloud = (realm: string, deploymentType = 'cloud') =>
      StateImpl({ deploymentType, realm, host: 'https://example.invalid/am' });
    const refused = () =>
      Object.assign(new Error('refused'), { response: { status: 403 } });

    it('is not applicable in the root realm of a Cloud deployment that refuses the read', async () => {
      const reader = readers([], []);
      reader.readJourneys.mockImplementation(async () => {
        throw refused();
      });
      await expect(
        readJourneysSecuritySource({ state: cloud('/') }, reader)
      ).rejects.toBeInstanceOf(SecuritySourceNotApplicableError);
    });

    it('is an unreadable source for the same refusal in another realm, on another deployment, and for any other failure', async () => {
      for (const [realm, deployment, failure] of [
        ['alpha', 'cloud', refused()],
        ['/', 'classic', refused()],
        ['/', 'cloud', new Error('socket closed')],
      ] as const) {
        const reader = readers([], []);
        reader.readNodes.mockImplementation(async () => {
          throw failure;
        });
        const result = readJourneysSecuritySource(
          { state: cloud(realm, deployment) },
          reader
        );
        await expect(result).rejects.toBeInstanceOf(FrodoError);
        await expect(result).rejects.not.toBeInstanceOf(
          SecuritySourceNotApplicableError
        );
      }
    });
  });
});
