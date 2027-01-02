/**
 * Run tests
 *
 *        npm run test:only Journeys.emailLink
 *
 * What the journeys source reads so that the analysis can judge an email link: the fields of the nodes, read as their own
 * data only, and a last pass over the lookups and the collectors that the bulk node read lacks. A unit test: the readers
 * are injected, no tenant, no recording.
 */
import { jest } from '@jest/globals';
import type { State } from '../../../shared/State';
import {
  built,
  collects,
  evaluates,
  identifies,
  matrixLogin,
  matrixMain,
  matrixRegistration,
  node,
  realm,
  suspends,
  type Built,
  type Part,
} from '../../../test/utils/SecurityEmailLinkKit';
import {
  config,
  FAILURE,
  journey,
  JOURNEY_CHECKS,
  journeyFindings,
  ref,
  snapshot,
  SUCCESS,
} from '../../../test/utils/SecurityJourneyKit';
import { seeded } from '../../../test/utils/SecurityScopedJourneysKit';
import { FrodoError } from '../../FrodoError';
import { runSecurityChecks } from '../Evaluate';
import type {
  SessionGateRecord,
  SessionGateSnapshot,
} from '../Journeys/Analysis';
import {
  MAX_SECURITY_NODE_READS,
  readJourneysSecuritySourceWithCoverage,
  type SecurityJourneyReaders,
} from './Journeys';

const state = {} as State;

interface World {
  data: SessionGateSnapshot;
  /** Whether the bulk node read holds a node; none by default. */
  inBulk?: (id: string) => boolean;
  /** Node ids whose read fails. */
  failing?: ReadonlySet<string>;
}

/** Read a world through the source, and tell which nodes were read one by one, in order. */
async function read(
  { data, inBulk = () => false, failing = new Set() }: World,
  options: { subjects?: string[]; maxNodeReads?: number } = {}
) {
  const configs = new Map(data.nodes.map((one) => [one._id, one]));
  const reads: string[] = [];
  const result = await readJourneysSecuritySourceWithCoverage(
    {
      state,
      maxNodeReads: options.maxNodeReads ?? MAX_SECURITY_NODE_READS,
      scope: options.subjects ? { subjects: options.subjects } : undefined,
    },
    {
      readJourneys: async () => data.journeys,
      readNodes: async () => data.nodes.filter((one) => inBulk(one._id)),
      readNode: async ({ nodeId }: { nodeId: string }) => {
        reads.push(nodeId);
        if (failing.has(nodeId) || !configs.has(nodeId))
          throw new FrodoError('refused');
        return configs.get(nodeId);
      },
    } as unknown as SecurityJourneyReaders
  );
  return { ...result, reads };
}

const verdicts = (records: SessionGateRecord[]) =>
  Object.fromEntries(records.map((record) => [record._id, record.verdict]));

/** The two nodes of the registration that only the last pass reads. */
const ASKED = ['matrix-registration.lookup', 'matrix-registration.form~0'];
const registration = realm(matrixRegistration, matrixLogin, matrixMain);

/** A journey that looks an account up by the address it collects, then mails it a link. */
const bound = (name: string = 'j'): Built =>
  built(name, 'form', {
    form: collects(['mail'], 'lookup'),
    lookup: identifies('mail', 'link'),
    link: suspends('mail', SUCCESS),
  });

describe('the last pass of the journeys source', () => {
  it('reads the lookups and collectors that the bulk read lacks, last, so that the registration is gated', async () => {
    const { records, coverage, reads } = await read({ data: registration });
    expect(verdicts(records)).toEqual({
      'matrix-login': 'GATED',
      'matrix-main': 'GATED',
      'matrix-registration': 'GATED',
    });
    expect(await journeyFindings(records)).toEqual({
      'matrix-login': ['journey.no-anti-automation-signal'],
    });
    // after every other read that a verdict depends on, and before the reads that are made for a digest only: a limit
    // that stops after them gives the same verdicts
    const at = reads.findIndex((id) => ASKED.includes(id));
    expect(reads.slice(at, at + 2).sort()).toEqual([...ASKED].sort());
    const stopped = await read(
      { data: registration },
      { maxNodeReads: at + 2 }
    );
    expect(verdicts(stopped.records)).toEqual(verdicts(records));
    // the verdicts stay the same, but the cap is reached now: the pass after this one, for the lockout and the
    // ungated-action checks, still wants the password page and the patch object node of this realm, and this limit
    // stops before it gets to them
    expect(stopped.coverage.capReached).toBe(true);
    expect(coverage.nodeReads).toBe(reads.length);
    expect(coverage.capReached).toBe(false);
  });

  it('reads nothing that the bulk read holds', async () => {
    const { records, reads } = await read({
      data: registration,
      inBulk: () => true,
    });
    expect(reads).toEqual([]);
    expect(records.every((record) => record.verdict === 'GATED')).toBe(true);
  });

  it('does not run in a realm without an Email Suspend node', async () => {
    const data = realm(
      built('j', 'form', {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', SUCCESS),
      })
    );
    // nothing that a verdict depends on is wanted, so a limit of none is not reached; the two nodes are read for their
    // digests only
    const none = await read({ data }, { maxNodeReads: 0 });
    expect(none.coverage.capReached).toBe(false);
    const { reads } = await read({ data });
    expect(reads).toEqual(['j.form', 'j.lookup']);
  });

  it.each(ASKED)(
    'leaves the journey as it was when the read of %s fails: no node is opaque and nothing is a review',
    async (id) => {
      const { records } = await read({
        data: registration,
        failing: new Set([id]),
      });
      expect(
        records.find((record) => record._id === 'matrix-registration')
      ).toMatchObject({ verdict: 'UNGATED_DEFINITE', opaqueNodes: 0 });
    }
  );

  it('takes its reads from what the others leave, and says when that was not enough', async () => {
    const full = await read({ data: registration });
    const others = full.reads.findIndex((id) => ASKED.includes(id));
    const capped = await read({ data: registration }, { maxNodeReads: others });
    expect(capped.reads).toEqual(full.reads.slice(0, others));
    expect(capped.coverage.capReached).toBe(true);
    for (const record of capped.records) expect(record.opaqueNodes).toBe(0);
    expect(verdicts(capped.records)['matrix-registration']).toBe(
      'UNGATED_DEFINITE'
    );
    // a limit below the gates cuts the gate reads where it did: the last pass gets nothing
    const small = await read(
      { data: registration },
      { maxNodeReads: others - 1 }
    );
    expect(small.reads).toEqual(full.reads.slice(0, others - 1));
  });

  it('leaves out, in a scoped read, the lookups of journeys that the subjects do not evaluate', async () => {
    const data = realm(matrixRegistration, matrixLogin, bound('other'));
    const full = await read({ data });
    const scoped = await read({ data }, { subjects: ['matrix-registration'] });
    expect(scoped.records).toEqual(
      full.records.filter((record) => record._id === 'matrix-registration')
    );
    expect(scoped.reads).not.toContain('other.lookup');
    // what is read and what is left out are counted apart
    expect(scoped.coverage.nodeReads).toBe(scoped.reads.length);
    expect(scoped.coverage.nodeReadsSkipped).toBe(
      full.reads.length - scoped.reads.length
    );
  });

  it('does not read again a node whose read has failed', async () => {
    // one id that a journey calls a gate, read in the first pass, and another a lookup
    const data = snapshot(
      [
        journey('gate', 'x', {
          x: ref('IdentityStoreDecisionNode', { TRUE: SUCCESS }),
        }),
        journey('j', 'x', {
          x: ref('IdentifyExistingUserNode', { true: 's' }),
          s: ref('EmailSuspendNode', { outcome: SUCCESS }),
        }),
      ],
      [config('s', ['outcome'], { emailAttribute: 'mail' })]
    );
    const { reads } = await read({ data, failing: new Set(['x']) });
    expect(reads.filter((id) => id === 'x')).toHaveLength(1);
  });
});

describe('hostile values where the source reads what decides a link', () => {
  const linked = (
    identity: unknown,
    collected: unknown,
    email: unknown
  ): SessionGateSnapshot =>
    realm(
      built('j', 'form', {
        form: collects(collected as string[], 'lookup'),
        lookup: identifies(identity as string, 'link'),
        link: suspends(email as string, SUCCESS),
      })
    );

  it.each([
    '__proto__',
    'constructor',
    '..',
    '/',
    '?',
    ';',
    '${mail}',
    'a'.repeat(300),
  ])('compares the attribute %j as the text that it is', async (name) => {
    const same = await read({ data: linked(name, [name], name) });
    expect(same.records[0].verdict).toBe('GATED');
    // another attribute than the looked up one, though typed
    const other = await read({ data: linked(name, [name, 'mail'], 'mail') });
    expect(other.records[0].verdict).toBe('UNGATED_DEFINITE');
  });

  it.each([
    ['an empty text', ''],
    ['a number', 5],
    ['an object', { toString: () => 'mail' }],
    ['a list', ['mail']],
  ])('takes %s for no attribute at all', async (_name, value) => {
    const email = await read({ data: linked('mail', ['mail'], value) });
    expect(email.records[0].verdict).toBe('UNGATED_DEFINITE');
    const identity = await read({ data: linked(value, ['mail'], 'mail') });
    expect(identity.records[0].verdict).toBe('UNGATED_DEFINITE');
  });

  const revoked = (): unknown => {
    const { proxy, revoke } = Proxy.revocable([], {});
    revoke();
    return proxy;
  };
  const holed = (): unknown => {
    const list = ['mail'];
    list[2] = 'givenName';
    return list;
  };
  const getter = jest.fn(() => 'userName');
  const accessed = (): unknown =>
    Object.defineProperty(['mail'], '1', { get: getter, enumerable: true });

  it.each([
    ['a list with a hole', holed],
    ['a list with a getter', accessed],
    ['a revoked proxy', revoked],
    ['a list with an entry that is not a text', () => ['mail', 5]],
    ['a text', () => 'mail'],
  ])(
    'takes %s for a list of collected attributes that cannot be read, and never runs a getter',
    async (_name, list) => {
      const { records } = await read({
        data: linked('mail', list(), 'mail'),
      });
      expect(records[0].verdict).toBe('UNGATED_DEFINITE');
      expect(getter).not.toHaveBeenCalled();
    }
  );

  it('reads what decides a link from the node itself only, whatever Object.prototype holds', async () => {
    // one journey for each field, which is the only one that its node does not say; each would be gated if the field were
    // taken from the prototype
    const lacking = (
      name: string,
      parts: Partial<Record<'form' | 'lookup' | 'link', Part>>
    ): Built =>
      built(name, 'form', {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', 'link'),
        link: suspends('mail', SUCCESS),
        ...parts,
      });
    const silent = realm(
      lacking('address', {
        link: node('EmailSuspendNode', { outcome: SUCCESS }),
      }),
      lacking('identity', {
        lookup: node('IdentifyExistingUserNode', {
          true: 'link',
          false: FAILURE,
        }),
      }),
      lacking('list', {
        form: node('AttributeCollectorNode', { outcome: 'lookup' }),
      }),
      // no lookup at all: only an object lookup could make this one a gate
      built('object', 'form', {
        form: collects(['mail'], 'link'),
        link: node(
          'EmailSuspendNode',
          { outcome: SUCCESS },
          { emailAttribute: 'mail' }
        ),
      }),
      bound('whole')
    );
    for (const one of silent.nodes)
      for (const member of Object.keys(one))
        if (one[member as keyof typeof one] === undefined)
          delete one[member as keyof typeof one];
    const clean = await read({ data: silent });
    const prototype = Object.prototype as unknown as Record<string, unknown>;
    const polluted: Record<string, Record<string, string>> = {};
    for (const [member, value] of [
      ['emailAttribute', 'mail'],
      ['identityAttribute', 'mail'],
      ['attributesToCollect', ['mail']],
      ['objectLookup', true],
    ] as [string, unknown][]) {
      try {
        prototype[member] = value;
        polluted[member] = verdicts((await read({ data: silent })).records);
      } finally {
        delete prototype[member];
      }
    }
    expect(verdicts(clean.records)).toEqual({
      address: 'UNGATED_DEFINITE',
      identity: 'UNGATED_DEFINITE',
      list: 'UNGATED_DEFINITE',
      object: 'EMAIL_LINK_NOT_BOUND',
      whole: 'GATED',
    });
    expect(polluted).toEqual({
      emailAttribute: verdicts(clean.records),
      identityAttribute: verdicts(clean.records),
      attributesToCollect: verdicts(clean.records),
      objectLookup: verdicts(clean.records),
    });
  });

  it.each(['__proto__', 'constructor', '..', '/', '?', ';', 'a'.repeat(300)])(
    'follows a journey and nodes called %j',
    async (name) => {
      const nodes = Object.fromEntries([
        [name, ref('AttributeCollectorNode', { outcome: `${name}-lookup` })],
        [
          `${name}-lookup`,
          ref('IdentifyExistingUserNode', {
            true: `${name}-link`,
            false: FAILURE,
          }),
        ],
        [`${name}-link`, ref('EmailSuspendNode', { outcome: SUCCESS })],
      ]);
      const data = snapshot(
        [
          journey(name, name, nodes),
          journey('parent', 'inner', {
            inner: ref('InnerTreeEvaluatorNode', {
              true: SUCCESS,
              false: FAILURE,
            }),
          }),
        ],
        [
          config(name, ['outcome'], { attributesToCollect: ['mail'] }),
          config(`${name}-lookup`, ['true', 'false'], {
            identityAttribute: 'mail',
          }),
          config(`${name}-link`, ['outcome'], { emailAttribute: 'mail' }),
          config('inner', ['true', 'false'], { tree: name }),
        ]
      );
      const { records } = await read({ data });
      expect(records.map((record) => [record._id, record.verdict])).toEqual(
        [
          [name, 'GATED'],
          ['parent', 'GATED'],
        ].sort(([left], [right]) => (left < right ? -1 : 1))
      );
    }
  );
});

/**
 * A made-up realm with lookups, collectors, links and inner journeys: two to six
 * journeys of two to six nodes, some in the bulk read, some that cannot be read.
 */
function randomLinkWorld(seed: number): World {
  const random = seeded(seed * 31 + 7);
  const pick = <T>(list: readonly T[]): T =>
    list[Math.floor(random() * list.length)];
  const names = ['a', 'b', 'c', 'd', 'e', 'f'].slice(
    0,
    2 + Math.floor(random() * 5)
  );
  const attribute = (): string =>
    pick(['mail', 'mail', 'mail', 'telephoneNumber', 'backupMail']);
  const journeys = names.map((name) => {
    const length = 2 + Math.floor(random() * 5);
    const parts: Record<string, Part> = {};
    for (let index = 0; index < length; index++) {
      const next = (): string =>
        random() < 0.1
          ? `n${Math.floor(random() * length)}`
          : index + 1 < length
            ? `n${index + 1}`
            : pick([SUCCESS, SUCCESS, SUCCESS, FAILURE]);
      const other = (): string => pick([FAILURE, FAILURE, next()]);
      parts[`n${index}`] = pick<() => Part>([
        () => collects([attribute()], next()),
        () => collects([attribute(), 'mail'], next()),
        () => identifies(attribute(), next(), other()),
        () => identifies('mail', next(), other()),
        () => suspends('mail', next()),
        () => suspends(attribute(), next()),
        () => suspends('mail', next(), { objectLookup: random() < 0.3 }),
        () => evaluates(pick(names), next(), other()),
        () => node('MessageNode', { true: next(), false: other() }),
        () =>
          node(
            pick([
              'ValidatedUsernameNode',
              'ChoiceCollectorNode',
              'CreateObjectNode',
              'ScriptedDecisionNode',
            ]),
            { true: next(), false: other() }
          ),
      ])();
    }
    return built(name, 'n0', parts, { innerTreeOnly: random() < 0.15 });
  });
  const data = realm(...journeys);
  const bulk = new Set<string>();
  const failing = new Set<string>();
  for (const one of data.nodes) {
    const roll = random();
    if (roll < 0.3) bulk.add(one._id);
    else if (roll < 0.36) failing.add(one._id);
  }
  return { data, inBulk: (id) => bulk.has(id), failing };
}

const findingsOf = async (records: SessionGateRecord[]) =>
  (
    await runSecurityChecks({
      checks: JOURNEY_CHECKS,
      readSource: () => structuredClone(records),
    })
  ).findings;

describe('a scoped read of realms with lookups, collectors and links', () => {
  it('makes the record and the findings of the full read for every journey of 600 of them', async () => {
    const seen: Record<string, number> = {};
    let skipping = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const world = randomLinkWorld(seed);
      const limit = seed % 5 === 0 ? 3 : MAX_SECURITY_NODE_READS;
      const full = await read(world, { maxNodeReads: limit });
      const fullFindings = await findingsOf(full.records);
      for (const record of full.records) {
        seen[record.verdict] = (seen[record.verdict] ?? 0) + 1;
        const scoped = await read(world, {
          subjects: [record._id],
          maxNodeReads: limit,
        });
        expect([seed, scoped.records]).toEqual([seed, [record]]);
        expect(await findingsOf(scoped.records)).toEqual(
          fullFindings.filter((finding) => finding.subject.id === record._id)
        );
        expect(scoped.reads.filter((id) => !full.reads.includes(id))).toEqual(
          []
        );
        expect(
          scoped.coverage.nodeReads + scoped.coverage.nodeReadsSkipped
        ).toBe(full.coverage.nodeReads);
        expect(scoped.coverage.capReached).toBe(full.coverage.capReached);
        if (scoped.coverage.nodeReadsSkipped > 0) skipping++;
      }
    }
    // the realms reach the verdicts that the link rules make, and gates lie outside what a subject evaluates
    expect(seen.GATED).toBeGreaterThan(100);
    expect(seen.EMAIL_LINK_NOT_BOUND).toBeGreaterThan(100);
    expect(skipping).toBeGreaterThan(100);
  }, 240_000);
});
