/**
 * Run tests
 *
 *        npm run test:only Journeys.read
 *
 * What the journeys source says was read: which things have a digest, that each digest changes with its own thing and
 * with nothing else, that the reads made for digests only come last and change no verdict, and that nothing of a
 * configuration leaves the source. A unit test: the readers are injected, no tenant, no recording.
 */
import StateImpl, { type State } from '../../../shared/State';
import {
  config,
  FAILURE,
  journey,
  JOURNEY_CHECKS,
  ref,
  SUCCESS,
} from '../../../test/utils/SecurityJourneyKit';
import {
  countingReaders,
  type JourneysWorld,
} from '../../../test/utils/SecurityScopedJourneysKit';
import { FrodoError } from '../../FrodoError';
import { runSecurityChecks } from '../Evaluate';
import { SECURITY_READ_COMBINED_KEY, securityReadHash } from '../ReadHash';
import { scanSecurity } from '../SecurityOps';
import {
  readJourneysSecuritySource,
  readJourneysSecuritySourceWithCoverage,
  type SecurityJourneyReaders,
} from './Journeys';

const state = {} as State;
const HEX = /^[0-9a-f]{16}$/;
/** A value that a configuration holds and that must not leave the source. */
const PLANTED = 'planted-secret-value';

type Members = Record<string, unknown>;

/**
 * `main` asks for a user name, runs a script, a Node Designer node, a page with a node inside, and evaluates `child`,
 * which is gated. The bulk read holds the script node and nothing else; `other` takes no part.
 */
function sample() {
  const trees: Members[] = [
    {
      ...journey('main', 'user', {
        user: ref('ValidatedUsernameNode', { outcome: 'script' }),
        script: ref('ScriptedDecisionNode', {
          true: 'designed',
          false: FAILURE,
        }),
        designed: ref('designer-matrix', { outcome: 'pg' }),
        pg: ref('PageNode', { outcome: 'inner' }),
        inner: ref('InnerTreeEvaluatorNode', {
          true: SUCCESS,
          false: FAILURE,
        }),
      }),
      _rev: '1',
      description: 'the main journey',
      identityResource: 'managed/alpha_user',
      uiConfig: { categories: '[]' },
      staticNodes: { startNode: { x: 1, y: 2 } },
    },
    {
      ...journey('child', 'check', {
        check: ref('DataStoreDecisionNode', { true: SUCCESS, false: FAILURE }),
      }),
    },
    { ...journey('other', 'o', { o: ref('MessageNode', { true: FAILURE }) }) },
  ];
  const node = (id: string, extra: Members = {}): Members => ({
    ...config(id, ['outcome']),
    _rev: '1',
    _type: { _id: 'SomeNode' },
    ...extra,
  });
  const nodes: Record<string, Members> = {
    user: node('user'),
    script: node('script', { script: 'script-1', note: PLANTED }),
    designed: node('designed', { apiKey: PLANTED }),
    pg: node('pg', {
      nodes: [{ _id: 'kid', nodeType: 'MessageNode', displayName: 'kid' }],
    }),
    kid: node('kid', { message: PLANTED }),
    inner: node('inner', { tree: 'child' }),
    check: node('check'),
    o: node('o'),
  };
  const scripts: Members[] = [
    { _id: 'script-1', name: 'sample', script: 'b3V0Y29tZSA9ICJ0cnVlIg==' },
    { _id: 'script-2', name: 'unused', script: 'eHg=' },
  ];
  const customNodes: Members[] = [
    { _id: 'matrix-1', serviceName: 'matrix', script: PLANTED },
  ];
  return { trees, nodes, scripts, customNodes, bulk: ['script'] };
}

type Sample = ReturnType<typeof sample>;

const worldOf = (made: Sample): JourneysWorld => ({
  trees: made.trees,
  bulk: made.bulk.map((id) => made.nodes[id]),
  singles: new Map(
    Object.entries(made.nodes).filter(([id]) => !made.bulk.includes(id))
  ),
  scripts: made.scripts,
  customNodes: made.customNodes,
});

async function read(world: JourneysWorld, options: Members = {}) {
  const counting = countingReaders(world);
  const result = await readJourneysSecuritySourceWithCoverage(
    { state, ...options },
    counting.readers
  );
  return {
    ...result,
    log: counting.log,
    byName: Object.fromEntries(
      result.records.map((record) => [record._id, record])
    ),
  };
}

/** A scan of the journey checks whose journeys are read from a world. */
function scanOf(
  world: JourneysWorld,
  replaced: Partial<Record<keyof SecurityJourneyReaders, unknown>> = {}
) {
  const { readers } = countingReaders(world);
  return scanSecurity({
    state: StateImpl({
      deploymentType: 'cloud',
      host: 'https://openam-matrix.example.com/am',
    }),
    realm: 'alpha',
    checks: JOURNEY_CHECKS.map((check) => check.id),
    readSource: () =>
      readJourneysSecuritySource({ state }, {
        ...readers,
        ...replaced,
      } as SecurityJourneyReaders),
  });
}

const readOf = async (made: Sample, name: string = 'main') =>
  (await read(worldOf(made))).byName[name].read;

/** The keys whose digest differs between two maps of what was read. */
const differing = (
  before: Record<string, string>,
  after: Record<string, string>
): string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => before[key] !== after[key])
    .sort();

const MAIN_KEYS = [
  'callers:main',
  'journey:child',
  'journey:main',
  'node:check',
  'node:designed',
  'node:inner',
  'node:kid',
  'node:pg',
  'node:script',
  'node:user',
  'nodeType:designer-matrix',
  'script:script-1',
];

describe('what a record says was read', () => {
  it('is a digest of the journey, of each node, script and node type, of those of its inner journeys and of its callers', async () => {
    const { records, byName } = await read(worldOf(sample()));
    expect(Object.keys(byName.main.read)).toEqual(MAIN_KEYS);
    for (const digest of Object.values(byName.main.read))
      expect(digest).toMatch(HEX);
    expect(Object.keys(byName.child.read)).toEqual([
      'callers:child',
      'journey:child',
      'node:check',
    ]);
    expect(JSON.stringify(records)).not.toContain(PLANTED);
    expect(JSON.stringify(records)).not.toContain('b3V0Y29tZSA9ICJ0cnVlIg==');
  });

  it('has the ways of each journey as well', async () => {
    const { byName } = await read(worldOf(sample()));
    // `other` cannot reach Success, and `child` is gated
    expect(byName.other).not.toHaveProperty('wires');
    expect(byName.child).not.toHaveProperty('wires');
    expect(byName.main).not.toHaveProperty('wires');
    const open = sample();
    open.trees[1] = {
      ...journey('child', 'check', {
        check: ref('ValidatedUsernameNode', { outcome: SUCCESS }),
      }),
    };
    // the way in and one wire for each of the five nodes of `main`, and the two wires of `child`, which it takes
    expect((await read(worldOf(open))).byName.main.wires).toHaveLength(8);
  });

  it('is not changed by a revision, a description, a display name, a position or anything else of the editor', async () => {
    const before = await readOf(sample());
    const made = sample();
    const main = made.trees[0] as {
      nodes: Record<string, Members>;
    } & Members;
    main._rev = '2';
    main.description = 'another description';
    main.uiConfig = { categories: '["Authentication"]' };
    main.staticNodes = { startNode: { x: 100, y: 200 } };
    for (const reference of Object.values(main.nodes)) {
      reference.displayName = 'renamed';
      reference.x = 7;
    }
    for (const node of Object.values(made.nodes)) {
      node._rev = '2';
      node._type = { _id: 'AnotherNode' };
    }
    made.scripts[0].name = 'renamed';
    made.scripts[1].script = 'eXk=';
    expect(await readOf(made)).toEqual(before);
  });

  it('takes a flag that is left out for the flag that it means', async () => {
    const before = await readOf(sample());
    const made = sample();
    const main = made.trees[0];
    for (const flag of [
      'enabled',
      'innerTreeOnly',
      'transactionalOnly',
      'noSession',
      'mustRun',
    ])
      delete main[flag];
    expect(await readOf(made)).toEqual(before);
  });

  type Edit = [string, (made: Sample) => void, string[]];
  const main = (made: Sample) =>
    made.trees[0] as { nodes: Record<string, Members> } & Members;
  const edits: Edit[] = [
    [
      'a member of a node',
      (made) => (made.nodes.kid.message = 'x'),
      ['node:kid'],
    ],
    [
      'a member of a node that the bulk read holds',
      (made) => (made.nodes.script.note = 'x'),
      ['node:script'],
    ],
    [
      'a node of an inner journey',
      (made) => (made.nodes.check.mixed = true),
      ['node:check'],
    ],
    [
      'the text of a script',
      (made) => (made.scripts[0].script = 'eXk='),
      ['script:script-1'],
    ],
    [
      'the script of a node type',
      (made) => (made.customNodes[0].script = 'x'),
      ['nodeType:designer-matrix'],
    ],
    [
      'the version of a node of the journey',
      (made) => (main(made).nodes.user.version = '2.0'),
      ['journey:main'],
    ],
    [
      'a wire of the journey',
      (made) =>
        (main(made).nodes.script = ref('ScriptedDecisionNode', {
          true: 'designed',
          false: SUCCESS,
        }) as never),
      ['journey:main'],
    ],
    ...['enabled', 'mustRun', 'noSession', 'innerTreeOnly'].map(
      (flag): Edit => [
        `the flag ${flag}`,
        (made) => (main(made)[flag] = !main(made)[flag]),
        ['journey:main'],
      ]
    ),
    [
      'the identity resource',
      (made) => (main(made).identityResource = 'managed/bravo_user'),
      ['journey:main'],
    ],
    [
      'a new caller of the journey',
      (made) => {
        made.trees.push({
          ...journey('caller', 'c', {
            c: ref('InnerTreeEvaluatorNode', { true: SUCCESS }),
          }),
        });
        made.nodes.c = { ...config('c', ['true']), tree: 'main' } as never;
      },
      ['callers:main'],
    ],
  ];

  it.each(edits)(
    'changes exactly the key of what was edited: %s',
    async (_name, edit, keys) => {
      const made = sample();
      edit(made);
      expect(differing(await readOf(sample()), await readOf(made))).toEqual(
        keys
      );
    }
  );

  it('does not copy into a key what stands in the place of a script id and is none', async () => {
    const made = sample();
    made.nodes.script.script = `password = "${PLANTED}"`;
    expect(JSON.stringify(await readOf(made))).not.toContain(PLANTED);
  });

  it('has no key for the script of a node that is set to run none', async () => {
    for (const member of ['useScript', 'useFilterScript']) {
      const made = sample();
      made.nodes.script[member] = false;
      expect(await readOf(made)).not.toHaveProperty(['script:script-1']);
    }
    const none = sample();
    none.nodes.script.script = '[Empty]';
    expect(Object.keys(await readOf(none))).not.toContain('script:[Empty]');
  });

  it('has the digest of nothing for a script or a node type that the list does not hold, so that one that appears is a change', async () => {
    const made = sample();
    made.scripts = [];
    made.customNodes = [];
    const read = await readOf(made);
    // the name of a script that is not listed is not known to be an id: it is digested too
    const unlisted = `script:${securityReadHash('script-1')}`;
    expect(read[unlisted]).toBe(securityReadHash(null));
    expect(read['nodeType:designer-matrix']).toBe(securityReadHash(null));
    expect(differing(read, await readOf(sample()))).toEqual(
      ['nodeType:designer-matrix', 'script:script-1', unlisted].sort()
    );
  });

  it('never calls a getter of what a reader answers, and says nothing of a record that holds what it cannot read', async () => {
    let called = 0;
    const made = sample();
    Object.defineProperty(made.nodes.kid, 'message', {
      enumerable: true,
      get: () => ++called,
    });
    const { byName } = await read(worldOf(made));
    expect(byName.main.read).toBeUndefined();
    expect(byName.child.read).toBeDefined();
    expect(called).toBe(0);
  });
});

describe('when what was read is worked out', () => {
  it('is when it is first asked for, once, and an evaluation that is asked for it gets it', async () => {
    const open = sample();
    open.trees[1] = {
      ...journey('child', 'check', {
        check: ref('ValidatedUsernameNode', { outcome: SUCCESS }),
      }),
    };
    const { records } = await read(worldOf(open));
    const record = records.find((one) => one._id === 'main');
    // no value is held until it is asked for
    const before = Object.getOwnPropertyDescriptor(record, 'read');
    expect(before).not.toHaveProperty('value');
    expect(before.enumerable).toBe(true);
    const result = await runSecurityChecks({
      checks: JOURNEY_CHECKS,
      readSource: () => records,
      subjects: true,
    });
    const finding = result.findings.find((one) => one.subject.id === 'main');
    const said = result.subjects.find(
      (entry) =>
        entry.check === finding.check && entry.subject.id === finding.subject.id
    );
    expect(said.read).toEqual(record.read);
    expect(record.read).toBe(record.read);
  });

  it('is not before: a configuration that is changed after the read, before anything asks, is what gets the digest', async () => {
    // no caller does this: it is the one way to see when the digests are made
    const made = sample();
    const { records } = await read(worldOf(made));
    made.nodes.kid.message = 'changed after the read';
    const record = records.find((one) => one._id === 'main');
    expect(record.read['node:kid']).not.toBe(
      (await readOf(sample()))['node:kid']
    );
    // and then it is kept
    const first = record.read['node:kid'];
    made.nodes.kid.message = 'changed again';
    expect(record.read['node:kid']).toBe(first);
  });
});

describe('the lists of scripts and node types', () => {
  it('are read once, after the nodes, and only when a node of a record names one of them', async () => {
    const { log } = await read(worldOf(sample()));
    expect(log.slice(-2)).toEqual(['scripts', 'nodeTypes']);
    expect(log.filter((line) => line === 'scripts')).toHaveLength(1);
    expect(log.filter((line) => line === 'nodeTypes')).toHaveLength(1);
    // the records of `child` name neither
    const child = await read(worldOf(sample()), {
      scope: { subjects: ['child'] },
    });
    expect(child.log).not.toContain('scripts');
    expect(child.log).not.toContain('nodeTypes');
  });

  /** A record without what it says was read. */
  const withoutRead = (records: object[]) =>
    records.map((record) => {
      const { read, ...rest } = record as { read?: unknown };
      return rest;
    });

  /** The ways a list of a tenant cannot be read. */
  const UNREADABLE: [string, () => Promise<unknown>][] = [
    [
      'fails',
      async () => {
        throw new FrodoError('refused');
      },
    ],
    ['answers no list', async () => ({})],
  ];

  /** The records of a world whose `reader` does not answer a list, and the debug lines of the read. */
  async function readWithout(
    reader: string,
    answer: () => Promise<unknown>,
    world: JourneysWorld = worldOf(sample())
  ) {
    const lines: unknown[] = [];
    const { readers } = countingReaders(world);
    const records = await readJourneysSecuritySource(
      {
        state: {
          getDebugHandler: () => (line: unknown) => lines.push(line),
        } as unknown as State,
      },
      { ...readers, [reader]: answer } as SecurityJourneyReaders
    );
    return {
      records,
      lines,
      byName: Object.fromEntries(records.map((record) => [record._id, record])),
    };
  }

  describe.each([
    ['readScripts', 'the read of the scripts'],
    ['readCustomNodes', 'the read of the Node Designer node types'],
  ])('when %s cannot give a list', (reader, named) => {
    it.each(UNREADABLE)(
      'because it %s, the records that need it have no `read`, nothing else changes and a debug line says so',
      async (_why, answer) => {
        const whole = await read(worldOf(sample()));
        const { records, byName, lines } = await readWithout(reader, answer);
        expect(byName.main).not.toHaveProperty('read');
        expect(byName.child.read).toEqual(whole.byName.child.read);
        expect(byName.other.read).toEqual(whole.byName.other.read);
        expect(withoutRead(records)).toEqual(withoutRead(whole.records));
        expect(lines).toHaveLength(1);
        expect(String(lines[0])).toContain(named);
      }
    );

    it('a journey that evaluates one that needs it has no `read` either', async () => {
      const made = sample();
      made.trees.push({
        ...journey('caller', 'c', {
          c: ref('InnerTreeEvaluatorNode', { true: SUCCESS }),
        }),
      });
      made.nodes.c = { ...config('c', ['true']), tree: 'main' } as never;
      const { byName } = await readWithout(
        reader,
        UNREADABLE[0][1],
        worldOf(made)
      );
      expect(byName.caller).not.toHaveProperty('read');
      expect(byName.child).toHaveProperty('read');
    });
  });

  it('add no exit 2 to a scan: the findings and the coverage are those of a scan that could read them', async () => {
    const open = () => {
      const made = sample();
      made.trees[1] = {
        ...journey('child', 'check', {
          check: ref('ValidatedUsernameNode', { outcome: SUCCESS }),
        }),
      };
      return worldOf(made);
    };
    const whole = await scanOf(open());
    const failed = await scanOf(open(), {
      readScripts: UNREADABLE[0][1],
      readCustomNodes: UNREADABLE[0][1],
    });
    expect(whole.findings.length).toBeGreaterThan(0);
    expect(failed.exitCode).toBe(whole.exitCode);
    expect(failed.exitCode).not.toBe(2);
    expect(failed.coverage.sourcesUnreadable).toEqual([]);
    expect(failed.findings).toEqual(whole.findings);
  });

  it('are not the only reads that cannot fail the source: a node read for its digest that answers something odd changes nothing', async () => {
    const made = sample();
    made.nodes.user = {
      _id: 'user',
      nodes: [{ _id: 'x', nodeType: { toString: null, valueOf: null } }],
    } as never;
    const odd = await read(worldOf(made));
    const whole = await read(worldOf(sample()));
    expect(withoutRead(odd.records)).toEqual(withoutRead(whole.records));
  });
});

describe('a secret in a configuration', () => {
  const encrypted = (data: string) => ({
    $crypto: { type: 'x-simple-encryption', value: { data } },
  });
  const inUrl = (secret: string) =>
    `https://alice:${secret}@openam-matrix.example.com/am`;
  const SECRETS: [string, unknown, unknown][] = [
    ['password', 'planted-one', 'planted-two'],
    ['hmacSigningKey', 'planted-one', 'planted-two'],
    ['clientSecret', 'planted-one', 'planted-two'],
    ['apiKey', 'planted-one', 'planted-two'],
    ['secretKey', 'planted-one', 'planted-two'],
    ['sharedKey', 'planted-one', 'planted-two'],
    ['key', 'planted-one', 'planted-two'],
    ['bindPassword', ['planted-one'], ['planted-two']],
    ['otp', 112233, 445566],
    ['transportValue-encrypted', 'planted-one', 'planted-two'],
    [
      'headers',
      { Authorization: 'Bearer planted-one' },
      { Authorization: 'Bearer planted-two' },
    ],
    ['value', encrypted('planted-one'), encrypted('planted-two')],
    ['url', inUrl('planted-one'), inUrl('planted-two')],
  ];

  const readWith = async (name: string, value: unknown) => {
    const made = sample();
    made.nodes.kid[name] = value;
    return readOf(made);
  };

  it.each(SECRETS)(
    'is not part of its digest, and that there is one is: %s',
    async (name, one, two) => {
      const first = await readWith(name, one);
      expect(await readWith(name, two)).toEqual(first);
      expect((await readWith(name, null))['node:kid']).not.toBe(
        first['node:kid']
      );
    }
  );

  it.each([
    ['excludeCredentials', true, false],
    ['minimumPasswordLength', 8, 12],
    ['passwordAttribute', 'password', 'userPassword'],
    ['sessionDataKey', 'universalId', 'amlbCookie'],
    [
      'url',
      'https://openam-matrix.example.com/am',
      'https://openam-zion.example.com/am',
    ],
  ])(
    'is not taken for what only sounds like one: %s',
    async (name, one, two) => {
      expect((await readWith(name, one))['node:kid']).not.toBe(
        (await readWith(name, two))['node:kid']
      );
    }
  );

  it('is not looked for in the wiring of a journey: a node whose id is such a word counts like any other', async () => {
    const wired = async (to: string) => {
      const made = sample();
      (made.trees[2] as { nodes: Record<string, unknown> }).nodes[
        'login.password'
      ] = ref('MessageNode', { true: to });
      made.nodes['login.password'] = config('login.password', [
        'true',
      ]) as never;
      return (await readOf(made, 'other'))['journey:other'];
    };
    expect(await wired(SUCCESS)).not.toBe(await wired(FAILURE));
  });

  it('reaches neither a report, a baseline, a record nor what is said about a subject', async () => {
    const made = sample();
    made.trees[1] = {
      ...journey('child', 'check', {
        check: ref('ValidatedUsernameNode', { outcome: SUCCESS }),
      }),
    };
    for (const [name, one] of SECRETS) made.nodes.kid[name] = one;
    made.nodes.script.apiKey = 'planted-two';
    const report = await scanOf(worldOf(made));
    const { records } = await read(worldOf(made));
    const { subjects } = await runSecurityChecks({
      checks: JOURNEY_CHECKS,
      readSource: () => records,
      subjects: true,
    });
    expect(Object.keys(report.nextBaseline.findings).length).toBeGreaterThan(0);
    const text = JSON.stringify([report, records, [...subjects.values()]]);
    for (const secret of ['planted-one', 'planted-two', '112233'])
      expect(text).not.toContain(secret);
  });
});

describe('the reads made for digests only', () => {
  it('come after every read that a verdict depends on, take none from the limit and change no verdict', async () => {
    const made = sample();
    const full = await read(worldOf(made));
    // the page, the inner evaluator and the gate are what the analysis reads; `kid` is read for its digest only
    const analysed = ['node:pg', 'node:inner', 'node:check'];
    const nodeReads = full.log.filter((line) => line.startsWith('node:'));
    expect(nodeReads.slice(0, 3).sort()).toEqual([...analysed].sort());
    expect(full.coverage.nodeReads).toBe(nodeReads.length);

    const capped = await read(worldOf(made), { maxNodeReads: 3 });
    expect(capped.log.filter((line) => line.startsWith('node:'))).toEqual(
      nodeReads.slice(0, 3)
    );
    expect(capped.coverage.capReached).toBe(false);
    const verdicts = (records: Members[]) =>
      records.map(({ wires, labels, read, ...record }) => record);
    expect(verdicts(capped.records as never)).toEqual(
      verdicts(full.records as never)
    );
    // a record that holds a node past the limit says nothing of what was read; `child` holds the gate only
    expect(capped.byName.main).not.toHaveProperty('read');
    expect(capped.byName.other).not.toHaveProperty('read');
    expect(capped.byName.child.read).toEqual(full.byName.child.read);
  });

  /** Records without what they say was read. */
  const rest = (records: object[]) =>
    records.map((record) => {
      const { read: _read, ...others } = record as { read?: unknown };
      return others;
    });

  it.each([
    ['a node of the journey', ['user'], ['main']],
    ['a node inside one of its pages', ['kid'], ['main']],
    ['a node of an inner journey', ['check'], ['main', 'child']],
    ['a node of another journey', ['o'], ['other']],
  ])(
    'leave a record without `read` when %s has no digest because its read failed',
    async (_what, failing, without) => {
      const world = worldOf(sample());
      world.failing = new Set(failing);
      const failed = await read(world);
      const whole = await read(worldOf(sample()));
      for (const name of ['main', 'child', 'other'])
        if (without.includes(name))
          expect(failed.byName[name]).not.toHaveProperty('read');
        else expect(failed.byName[name].read).toEqual(whole.byName[name].read);
    }
  );

  it('change no verdict, path or way when the read of a node that is read for its digest only fails', async () => {
    const world = worldOf(sample());
    world.failing = new Set(['user', 'kid']);
    const failed = await read(world);
    const whole = await read(worldOf(sample()));
    expect(rest(failed.records)).toEqual(rest(whole.records));
  });

  it('leave every record that holds a node without `read` when the limit leaves no read for one', async () => {
    const none = await read(worldOf(sample()), { maxNodeReads: 0 });
    for (const record of none.records)
      expect(record).not.toHaveProperty('read');
  });

  it('make a scoped record the record of the full read, for every journey', async () => {
    const full = await read(worldOf(sample()));
    for (const name of ['main', 'child', 'other']) {
      const scoped = await read(worldOf(sample()), {
        scope: { subjects: [name] },
      });
      expect(scoped.records).toEqual([full.byName[name]]);
      // nothing is read for a digest that no subject evaluates
      if (name === 'child') {
        expect(scoped.log).not.toContain('node:user');
        expect(scoped.log).not.toContain('node:kid');
      }
      expect(scoped.coverage.nodeReads + scoped.coverage.nodeReadsSkipped).toBe(
        full.coverage.nodeReads
      );
    }
  });
});

describe('the bounds of what a record says was read', () => {
  /** A journey of `count` message nodes in a row. */
  const long = (count: number): JourneysWorld => {
    const nodes = Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        `n${index}`,
        ref('MessageNode', {
          true: index === count - 1 ? FAILURE : `n${index + 1}`,
        }),
      ])
    );
    return {
      trees: [journey('long', 'n0', nodes)],
      bulk: Object.keys(nodes).map((id) => config(id, ['true'])),
      singles: new Map(),
    };
  };

  it('is one digest of all of it above 1,000 keys', async () => {
    // the journey, the callers and 998 nodes
    const [most] = (await read(long(998))).records;
    expect(Object.keys(most.read)).toHaveLength(1_000);
    const [more] = (await read(long(999))).records;
    expect(Object.keys(more.read)).toEqual([SECURITY_READ_COMBINED_KEY]);
    expect(more.read[SECURITY_READ_COMBINED_KEY]).toMatch(HEX);
  });

  it('is nothing for a journey that evaluates more than 1,000 journeys, itself included', async () => {
    /** A hub with an inner evaluator for each of `count` journeys. */
    const hub = (count: number): JourneysWorld => {
      const ids = Array.from({ length: count }, (_, index) => `i${index}`);
      const nodes = Object.fromEntries(
        ids.map((id, index) => [
          id,
          ref('InnerTreeEvaluatorNode', {
            true: ids[index + 1] ?? SUCCESS,
            false: FAILURE,
          }),
        ])
      );
      return {
        trees: [
          journey('hub', 'i0', nodes),
          ...ids.map((id) => journey(`to-${id}`, id, {})),
        ],
        bulk: ids.map((id) => ({
          ...config(id, ['true', 'false']),
          tree: `to-${id}`,
        })),
        singles: new Map(),
      };
    };
    const within = await read(hub(999));
    expect(within.byName.hub.read).toBeDefined();
    const beyond = await read(hub(1_000));
    expect(beyond.byName.hub).not.toHaveProperty('read');
    expect(beyond.byName['to-i0'].read).toBeDefined();
  });

  it('holds the digest of the sorted names of the callers, whatever the order in which the journeys are listed', async () => {
    const [record] = (await read(long(1))).records;
    expect(record.read['callers:long']).toBe(securityReadHash([]));
    const called = (order: string[]): JourneysWorld => ({
      trees: order.map((name) =>
        name === 'shared'
          ? journey(name, 'm', { m: ref('MessageNode', { true: FAILURE }) })
          : journey(name, `${name}.i`, {
              [`${name}.i`]: ref('InnerTreeEvaluatorNode', { true: SUCCESS }),
            })
      ),
      bulk: [
        config('m', ['true']),
        { ...config('zulu.i', ['true']), tree: 'shared' },
        { ...config('alpha.i', ['true']), tree: 'shared' },
      ],
      singles: new Map(),
    });
    for (const order of [
      ['shared', 'zulu', 'alpha'],
      ['alpha', 'zulu', 'shared'],
    ]) {
      const { byName } = await read(called(order));
      expect(byName.shared.read['callers:shared']).toBe(
        securityReadHash(['alpha', 'zulu'])
      );
    }
  });
});
