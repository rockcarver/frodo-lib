/**
 * Run tests
 *
 *        npm run test:only Analysis.otherPaths
 *
 * The other ways of a journey to Success that a record lists beside its path: which ways they are, that the verdict and
 * the path stay what they are, and that the record stays bounded and masked. A unit test over made-up journeys.
 */
import {
  built,
  evaluates,
  identifies,
  node,
  realm,
  suspends,
  withoutLinkRules,
} from '../../../test/utils/SecurityEmailLinkKit';
import {
  config,
  FAILURE,
  journey,
  ref,
  snapshot,
  SUCCESS,
} from '../../../test/utils/SecurityJourneyKit';
import {
  analyzeSessionGates,
  type SessionGateLimits,
  type SessionGateRecord,
  type SessionGateSnapshot,
} from './Analysis';

const recordOf = (
  data: SessionGateSnapshot,
  name: string = 'j',
  limits: Partial<SessionGateLimits> = {}
): SessionGateRecord =>
  analyzeSessionGates(data, { limits }).find((record) => record._id === name);

/** Each way of a record, the one that it shows first, as the outcomes and names of its steps: `name:outcome`. */
const waysOf = (record: SessionGateRecord): string[][] =>
  [record.path, ...(record.otherPaths ?? [])].map((way) =>
    way.map((step) => step.replace(/\[.*\]/, ':'))
  );

const to = (outcomes: Record<string, string>, name?: string) =>
  ref('MessageNode', outcomes, name);
const username = (next: string) =>
  ref('ValidatedUsernameNode', { outcome: next }, 'user');
const script = (outcomes: Record<string, string>) =>
  ref('ScriptedDecisionNode', outcomes, 'script');
const gate = (outcomes: Record<string, string>) =>
  ref('IdentityStoreDecisionNode', outcomes, 'gate');
const GATE_OUTCOMES = ['True', 'False', 'Locked', 'Cancelled', 'Expired'];

/** A username, a lookup, and a message for each of its outcomes. */
const findUser = (names: [string, string] = ['Found', 'Not Found']) =>
  snapshot(
    [
      journey('j', 'u', {
        u: username('i'),
        i: ref('IdentifyExistingUserNode', { true: 'f', false: 'n' }, 'find'),
        f: to({ true: SUCCESS, false: FAILURE }, names[0]),
        n: to({ true: SUCCESS, false: FAILURE }, names[1]),
      }),
    ],
    [config('u', ['outcome']), config('i', ['true', 'false'])]
  );

/** A row of `count` messages whose two outcomes both lead on to the next one: `2 ** count` ways. */
const row = (count: number, from: string, end: string = SUCCESS) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, index) => {
      const next = index === count - 1 ? end : `${from}${index + 1}`;
      return [
        `${from}${index}`,
        to({ true: next, false: next }, `${from}${index}`),
      ];
    })
  );

const chain = (nodes: Record<string, ReturnType<typeof ref>>, entry?: string) =>
  snapshot([journey('j', entry ?? Object.keys(nodes)[0], nodes)]);

describe('the other ways of a record', () => {
  it('list the second way to Success beside the path, which stays as it was', () => {
    const record = recordOf(findUser());
    expect(record.verdict).toBe('UNGATED_DEFINITE');
    expect(record.path).toEqual([
      'user[ValidatedUsernameNode]outcome',
      'find[IdentifyExistingUserNode]false',
      'Not Found[MessageNode]true',
    ]);
    expect(record.otherPaths).toEqual([
      [
        'user[ValidatedUsernameNode]outcome',
        'find[IdentifyExistingUserNode]true',
        'Found[MessageNode]true',
      ],
    ]);
    expect(record.morePaths).toBe(0);
  });

  it('are absent for a journey with one way, and for one with none', () => {
    for (const data of [
      chain({ u: username(SUCCESS) }),
      chain({ u: username(FAILURE) }),
    ]) {
      const record = recordOf(data);
      expect(record).not.toHaveProperty('otherPaths');
      expect(record).not.toHaveProperty('morePaths');
    }
  });

  it('are found where two ways meet again before Success', () => {
    const data = findUser();
    Object.assign(data.journeys[0].nodes, {
      f: to({ true: 'end', false: FAILURE }, 'Found'),
      n: to({ true: 'end', false: FAILURE }, 'Not Found'),
      end: to({ true: SUCCESS, false: FAILURE }, 'End'),
    });
    expect(waysOf(recordOf(data))).toEqual([
      ['user:outcome', 'find:false', 'Not Found:true', 'End:true'],
      ['user:outcome', 'find:true', 'Found:true', 'End:true'],
    ]);
  });

  it('are at most four, with the count of the rest', () => {
    const record = recordOf(chain(row(3, 'm')));
    expect(record.otherPaths).toHaveLength(4);
    expect(record.morePaths).toBe(8 - 1 - 4);
  });

  it('list another route before the other outcomes of the route of the path', () => {
    // a row of 4096 ways, more than are counted, and one way beside it; `false` is followed first
    const beside = (row_: string, short: string) =>
      recordOf(
        chain(
          {
            u: username('i'),
            i: ref(
              'IdentifyExistingUserNode',
              { [row_]: 'a0', [short]: 'z' },
              'find'
            ),
            ...row(12, 'a'),
            z: to({ true: SUCCESS, false: FAILURE }, 'elsewhere'),
          },
          'u'
        )
      );
    // the path is a way of the row: the way beside it is the first other one, though the row is followed first
    const inRow = beside('false', 'true');
    expect(waysOf(inRow)[0]).toContain('a0:false');
    expect(waysOf(inRow)[1]).toContain('elsewhere:true');
    // the path is the way beside the row: the row is listed, its ways one after another
    const beforeRow = beside('true', 'false');
    expect(waysOf(beforeRow)[0]).toContain('elsewhere:true');
    expect(waysOf(beforeRow)[1]).toContain('a11:false');
    for (const record of [inRow, beforeRow]) {
      expect(record.otherPaths).toHaveLength(4);
      expect(record.morePaths).toBeGreaterThan(900);
    }
  });

  it('list a short other route even when the path is one of the many ways of a row', () => {
    const data = chain(
      {
        u: username('i'),
        i: ref('IdentifyExistingUserNode', { true: 'z0', false: 'a0' }, 'find'),
        ...row(12, 'a'),
        ...row(2, 'z'),
      },
      'u'
    );
    const [path, first] = waysOf(recordOf(data));
    expect(path).toContain('a0:false');
    expect(first).toContain('z0:false');
  });

  it('do not count a way round a loop with nothing learned', () => {
    const data = chain({
      u: username('m'),
      m: to({ again: 'r', on: SUCCESS }, 'ask'),
      r: to({ back: 'm', on: SUCCESS }, 'retry'),
    });
    expect(waysOf(recordOf(data))).toEqual([
      ['user:outcome', 'ask:again', 'retry:on'],
      ['user:outcome', 'ask:on'],
    ]);
  });

  it('tell the choices of a Choice Collector that lead to one node as one way', () => {
    const data = chain({
      c: ref('ChoiceCollectorNode', { a: 'u', b: 'u', c: 'v' }, 'choice'),
      u: username(SUCCESS),
      v: username(SUCCESS),
    });
    const record = recordOf(data);
    expect(waysOf(record)).toEqual([
      ['choice:a', 'user:outcome'],
      ['choice:c', 'user:outcome'],
    ]);
    expect(record.morePaths).toBe(0);
  });

  it('are only ways with the verdict of the path', () => {
    // a way that a script could guard is no way without proof: the record of the definite way does not list it
    const data = chain({
      u: username('m'),
      m: to({ true: SUCCESS, false: 's' }, 'message'),
      s: script({ a: SUCCESS, b: FAILURE }),
    });
    const record = recordOf(data);
    expect(record.verdict).toBe('UNGATED_DEFINITE');
    expect(record).not.toHaveProperty('otherPaths');
    // without the definite way, the ways past the script are what the record says
    data.journeys[0].nodes.m = to({ true: 's', false: 't' }, 'message');
    data.journeys[0].nodes.t = script({ a: SUCCESS, b: FAILURE });
    const probable = recordOf(data);
    expect(probable.verdict).toBe('PROBABLY_GATED');
    expect(probable.otherPaths).toHaveLength(1);
  });

  it('are only the ways through an outcome that should deny for a record of a wrong wire', () => {
    const data = snapshot(
      [
        journey('j', 'm', {
          m: to({ true: 'u', false: SUCCESS }, 'message'),
          u: username('g'),
          g: gate({
            True: SUCCESS,
            False: SUCCESS,
            Locked: SUCCESS,
            Cancelled: FAILURE,
            Expired: FAILURE,
          }),
        }),
      ],
      [config('g', GATE_OUTCOMES)]
    );
    const record = recordOf(data);
    expect(record.denyReachesSuccess).toBe(true);
    expect(waysOf(record).map((way) => way[way.length - 1])).toEqual([
      'gate:False',
      'gate:Locked',
    ]);
  });

  it('are the ways through a side exit for a record of a gate condition', () => {
    const data = snapshot(
      [
        journey('j', 'm', {
          m: to({ true: 'g', false: 'h' }, 'message'),
          g: gate({ True: SUCCESS, False: FAILURE, Expired: SUCCESS }),
          h: gate({ True: SUCCESS, False: FAILURE, Expired: SUCCESS }),
        }),
      ],
      [config('g', GATE_OUTCOMES), config('h', GATE_OUTCOMES)]
    );
    const record = recordOf(data);
    expect(record.verdict).toBe('GATE_CONDITION');
    expect(waysOf(record)).toEqual([
      ['message:false', 'gate:Expired'],
      ['message:true', 'gate:Expired'],
    ]);
  });

  it('take a way through an inner journey as one step, and not its ways', () => {
    const inner = built(
      'inner',
      'm',
      { m: node('MessageNode', { true: SUCCESS, false: SUCCESS }) },
      { innerTreeOnly: true }
    );
    const parent = built('j', 'm', {
      m: node('MessageNode', { true: 'i', false: SUCCESS }),
      i: evaluates('inner', SUCCESS),
    });
    const data = realm(parent, inner);
    expect(recordOf(data).path).toHaveLength(1);
    expect(recordOf(data).otherPaths).toEqual([
      [
        'MessageNode[MessageNode]true',
        'InnerTreeEvaluatorNode[InnerTreeEvaluatorNode]true',
      ],
    ]);
    expect(recordOf(data, 'inner').otherPaths).toHaveLength(1);
  });

  it('are the ways under the rules of an email link, also beside a path that the rules leave as it was', () => {
    // the way by `b` is closed by a link that is bound to the account, the other two are open whatever the link does
    const data = realm(
      built('j', 'choice', {
        choice: node('MessageNode', { a: 'open', b: 'form', c: 'too' }),
        open: node('ValidatedUsernameNode', { outcome: SUCCESS }),
        too: node('ValidatedUsernameNode', { outcome: SUCCESS }),
        form: node(
          'AttributeCollectorNode',
          { outcome: 'find' },
          { attributesToCollect: ['mail'] }
        ),
        find: identifies('mail', 'mail'),
        mail: suspends('mail', SUCCESS),
      })
    );
    const firsts = (record: SessionGateRecord) =>
      [record.path, ...record.otherPaths].map((way) => way[0].slice(-1));
    // with no link rules there are three ways, the longest one past the link listed last
    expect(firsts(recordOf(withoutLinkRules(data)))).toEqual(['a', 'c', 'b']);
    // the path is the same with the rules: the record is the one from before them, and its other ways are not
    const record = recordOf(data);
    expect(record.verdict).toBe('UNGATED_DEFINITE');
    expect(record.path).toEqual(recordOf(withoutLinkRules(data)).path);
    expect(firsts(record)).toEqual(['a', 'c']);
    expect(record.morePaths).toBe(0);
  });

  it('list the ways past a link that is not shown bound', () => {
    const data = realm(
      built('j', 'form', {
        form: node(
          'AttributeCollectorNode',
          { outcome: 'm' },
          { attributesToCollect: ['mail'] }
        ),
        m: node('MessageNode', { true: 'a', false: 'b' }),
        a: suspends('mail', SUCCESS),
        b: suspends('mail', SUCCESS),
      })
    );
    const record = recordOf(data);
    expect(record.verdict).toBe('EMAIL_LINK_NOT_BOUND');
    expect(record.otherPaths).toHaveLength(1);
  });

  it('are absent where the path is a note that the journey is not verified or analysed', () => {
    const data = chain(row(6, 'm'));
    for (const limits of [{ maxNodes: 3 }]) {
      const record = recordOf(data, 'j', limits);
      expect(record.path[0]).toMatch(/^\[not analysed/);
      expect(record).not.toHaveProperty('otherPaths');
    }
    const cut = recordOf(
      chain({
        u: username('m'),
        m: to({ true: 'g', false: 'g' }, 'message'),
        g: gate({ True: SUCCESS, False: 'm' }),
      }),
      'j',
      { maxStates: 3 }
    );
    expect(cut.path[0]).toMatch(/^\[not verified/);
    expect(cut).not.toHaveProperty('otherPaths');
  });

  it('cut a long way in the middle, as the path is cut', () => {
    const nodes = {
      ...row(50, 'm', 'z'),
      z: to({ true: SUCCESS, false: SUCCESS }, 'last'),
    };
    const record = recordOf(chain(nodes));
    for (const way of [record.path, ...record.otherPaths]) {
      expect(way).toHaveLength(40);
      expect(way).toContain('[12 steps not shown]');
    }
  });

  it('mask and cut the names and outcomes of their steps, as the path does', () => {
    const secret = 'https://admin:hunter2@openam-matrix.example.com/am';
    const data = chain({
      m: to(
        { [`Bearer abcdefghijklmnop0123456789`]: SUCCESS, constructor: 'x' },
        secret
      ),
      x: to({ __proto__x: SUCCESS }, '__proto__'),
    });
    const record = recordOf(data);
    const text = JSON.stringify([record.path, record.otherPaths]);
    expect(record.otherPaths).toHaveLength(1);
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('abcdefghijklmnop0123456789');
    const long = recordOf(
      chain({
        m: to({ true: SUCCESS, false: SUCCESS }, 'n'.repeat(10_000)),
      })
    );
    expect(long.otherPaths[0][0]).toHaveLength(80 + 13 + 4);
  });

  it('are the same whatever the order in which anything is listed', () => {
    const nodes = () => ({
      u: username('i'),
      i: ref('IdentifyExistingUserNode', { true: 'a0', false: 'b0' }, 'find'),
      ...row(4, 'a'),
      ...row(3, 'b'),
    });
    const reversed = <T>(value: Record<string, T>): Record<string, T> =>
      Object.fromEntries(Object.entries(value).reverse());
    const turned = reversed(nodes());
    for (const one of Object.values(turned))
      one.connections = reversed(one.connections);
    const first = recordOf(chain(nodes(), 'u'));
    const second = recordOf(chain(turned, 'u'));
    expect(second).toEqual(first);
    expect(first.otherPaths).toHaveLength(4);
  });

  it('stay bounded on a journey with more ways than can be followed, and on a tangle of loops', () => {
    const many = recordOf(chain(row(200, 'm')));
    expect(many.otherPaths).toHaveLength(4);
    expect(many.morePaths).toBe(1_000 - 4);
    expect(many.morePathsIsMinimum).toBe(true);
    const states = 40;
    const tangle = Object.fromEntries(
      Array.from({ length: states }, (_, from) => [
        `n${from}`,
        to(
          Object.fromEntries(
            Array.from({ length: states }, (_, next) => [
              `o${next}`,
              next === from ? SUCCESS : `n${next}`,
            ])
          ),
          `n${from}`
        ),
      ])
    );
    const record = recordOf(chain(tangle));
    expect(record.otherPaths).toHaveLength(4);
    expect(record.morePaths).toBeGreaterThan(0);
  });

  it('are only ways as serious as the path, not those of a weaker finding', () => {
    // one way names an identity and is the finding; the others name nobody, create an account or start from a session
    const data = chain({
      c: ref(
        'ChoiceCollectorNode',
        { login: 'u', again: 'v', guest: 'm', register: 'k', stepup: 's' },
        'choose'
      ),
      u: username(SUCCESS),
      v: ref('ValidatedUsernameNode', { outcome: SUCCESS }, 'other user'),
      m: to({ true: SUCCESS, false: SUCCESS }, 'welcome'),
      k: ref('CreateObjectNode', { CREATED: SUCCESS }, 'create'),
      s: ref('SessionDataNode', { outcome: SUCCESS }, 'session'),
    });
    const record = recordOf(data);
    expect(record.identitySource).toBe(true);
    expect(waysOf(record)).toEqual([
      ['choose:again', 'other user:outcome'],
      ['choose:login', 'user:outcome'],
    ]);
    expect(record.morePaths).toBe(0);
  });

  it('list a way of a wrong wire that is more serious than the path first, and none that is less', () => {
    // the path is the first wrong wire that is found; after it, one that names an identity and one that starts a session
    const data = snapshot(
      [
        journey('j', 'm', {
          m: to({ a: 'g', b: 'u', c: 's' }, 'message'),
          u: username('h'),
          s: ref('SessionDataNode', { outcome: 'i' }, 'session'),
          g: gate({ True: SUCCESS, False: SUCCESS, Locked: SUCCESS }),
          h: gate({ True: SUCCESS, False: SUCCESS, Locked: SUCCESS }),
          i: gate({ True: SUCCESS, False: SUCCESS }),
        }),
      ],
      ['g', 'h', 'i'].map((id) => config(id, GATE_OUTCOMES))
    );
    const record = recordOf(data);
    expect(record.path).toEqual([
      'message[MessageNode]a',
      'gate[IdentityStoreDecisionNode]False',
    ]);
    // the longer ways that name an identity come before the shorter one of the route of the path
    expect(waysOf(record).map((way) => way.join(' '))).toEqual([
      'message:a gate:False',
      'message:b user:outcome gate:False',
      'message:b user:outcome gate:Locked',
      'message:a gate:Locked',
    ]);
  });

  it('are those of the side exit, also beside a weaker way with no proof', () => {
    // the journey is evaluated by another one and names nobody: its way with no proof ranks below the side exit
    const data = snapshot(
      [
        journey('j', 'm', {
          m: to({ a: 'n', b: 'g', c: 'h' }, 'message'),
          n: to({ true: SUCCESS }, 'plain'),
          g: gate({ True: SUCCESS, False: FAILURE, Expired: SUCCESS }),
          h: gate({ True: SUCCESS, False: FAILURE, Expired: SUCCESS }),
        }),
        journey('caller', 'x', {
          x: ref('InnerTreeEvaluatorNode', { true: SUCCESS, false: FAILURE }),
        }),
      ],
      [
        config('g', GATE_OUTCOMES),
        config('h', GATE_OUTCOMES),
        config('x', ['true', 'false'], { tree: 'j' }),
      ]
    );
    const record = recordOf(data);
    expect(record.verdict).toBe('GATE_CONDITION');
    expect(waysOf(record)).toEqual([
      ['message:b', 'gate:Expired'],
      ['message:c', 'gate:Expired'],
    ]);
  });

  it('are none beside the note of a journey that is not verified, though ways were found before the search stopped', () => {
    const data = chain({
      m: to({ a: 's', b: 'n0' }, 'message'),
      s: script({ x: SUCCESS, y: SUCCESS }),
      n0: to({ true: 'n1' }),
      n1: to({ true: 'n2' }),
      n2: to({ true: 'n3' }),
      n3: to({ true: FAILURE }),
    });
    expect(recordOf(data).otherPaths).toHaveLength(1);
    const cut = recordOf(data, 'j', { maxStates: 6 });
    expect(cut.path[0]).toMatch(/^\[not verified/);
    expect(cut).not.toHaveProperty('otherPaths');
    expect(cut).not.toHaveProperty('morePaths');
  });

  it('hold only steps that were followed to Success where the search was cut short, and say that there may be more', () => {
    // the way by `a` is found; the search stops in the chain by `b`, before it looks at where `c` leads
    const data = chain({
      m: to({ a: SUCCESS, b: 'n0', c: 'z' }, 'message'),
      n0: to({ true: 'n1' }),
      n1: to({ true: 'n2' }),
      n2: to({ true: FAILURE }),
      z: to({ true: FAILURE }),
    });
    const cut = recordOf(data, 'j', { maxStates: 5 });
    expect(cut.verdict).toBe('UNGATED_DEFINITE');
    expect(cut.otherPaths).toEqual([]);
    expect(cut.morePaths).toBe(0);
    expect(cut.morePathsIsMinimum).toBe(true);
    // the whole search says no such thing
    expect(recordOf(data)).not.toHaveProperty('morePaths');
  });

  it('say when the count of the rest is only a minimum', () => {
    expect(recordOf(chain(row(3, 'm')))).not.toHaveProperty(
      'morePathsIsMinimum'
    );
    expect(recordOf(chain(row(12, 'm'))).morePathsIsMinimum).toBe(true);
    expect(
      recordOf(chain(row(3, 'm')), 'j', { maxWayWork: 10 }).morePathsIsMinimum
    ).toBe(true);
  });

  it('are resolved as the search of the record resolved the inner journeys, where the record keeps the path from before the link rules', () => {
    // the journey evaluates itself by `c`, which is a way that cannot be told and so is never listed as a way with no
    // proof, with or without an email link on another way
    const parts = {
      choice: node('MessageNode', { a: 'open', b: 'form', c: 'self' }),
      open: node('ValidatedUsernameNode', { outcome: SUCCESS }),
      self: evaluates('j', 'after'),
      after: node('ValidatedUsernameNode', { outcome: SUCCESS }),
      form: node(
        'AttributeCollectorNode',
        { outcome: 'find' },
        { attributesToCollect: ['mail'] }
      ),
      find: identifies('mail', 'mail'),
      mail: suspends('mail', SUCCESS),
    };
    const record = recordOf(realm(built('j', 'choice', parts)));
    expect(record.verdict).toBe('UNGATED_DEFINITE');
    expect(record).not.toHaveProperty('otherPaths');
  });

  it('do not list the path of a record again, where the record keeps the path from before the link rules', () => {
    // under the rules the search goes round the loop once more on its way to Success, so that its own path is another
    const data = realm(
      built('j', 'choose', {
        choose: node('ChoiceCollectorNode', { a: 'choose', b: SUCCESS }),
        link: suspends('mail', FAILURE),
      })
    );
    const record = recordOf(data);
    expect(record.path).toEqual(['ChoiceCollectorNode[ChoiceCollectorNode]b']);
    expect(record).not.toHaveProperty('otherPaths');
  });

  it('keep the paths of a finding together within their size, with the rest counted', () => {
    const wide = (name: string) => `${name}${'界'.repeat(78)}`;
    const data = chain(
      Object.fromEntries([
        [
          'e',
          to(
            Object.fromEntries(
              Array.from({ length: 6 }, (_, way) => [
                wide(`${way}`),
                `w${way}n0`,
              ])
            ),
            wide('e')
          ),
        ],
        ...Array.from({ length: 6 }, (_, way) =>
          Array.from({ length: 39 }, (_, at) => [
            `w${way}n${at}`,
            to(
              { [wide('on')]: at === 38 ? SUCCESS : `w${way}n${at + 1}` },
              wide(`${way}${at}`)
            ),
          ])
        ).flat(),
      ]),
      'e'
    );
    const record = recordOf(data);
    const size = Buffer.byteLength(
      JSON.stringify([record.path, ...record.otherPaths])
    );
    expect(size).toBeLessThanOrEqual(48 * 1024 + 16);
    expect(record.otherPaths.length).toBeGreaterThan(0);
    expect(record.otherPaths.length).toBeLessThan(4);
    expect(record.otherPaths.length + record.morePaths).toBe(5);
    expect(record).not.toHaveProperty('morePathsIsMinimum');
  });

  it('take no longer on a journey that leads the search over the same steps again and again', () => {
    // two ladders of outcomes whose names read the same, into a hub with 15,000 outcomes that lead back to the start:
    // without a count of every step that is looked at, this takes tens of seconds
    const long = 'x'.repeat(90);
    const [layers, spokes] = [17, 15_000];
    const nodes: Record<string, ReturnType<typeof ref>> = {
      e: to({ [`${long}1`]: 'a0', [`${long}2`]: 'b0' }, 'entry'),
    };
    for (let layer = 0; layer < layers; layer++)
      for (const side of ['a', 'b'])
        nodes[`${side}${layer}`] = to(
          {
            [`${long}1`]: layer === layers - 1 ? 'h' : `a${layer + 1}`,
            [`${long}2`]: layer === layers - 1 ? 'h' : `b${layer + 1}`,
          },
          'step'
        );
    const hub: Record<string, string> = { out: SUCCESS };
    for (let spoke = 0; spoke < spokes; spoke++) {
      hub[`t${spoke}`] = `t${spoke}`;
      nodes[`t${spoke}`] = to({ back: 'e' }, `t${spoke}`);
    }
    nodes.h = to(hub, 'hub');
    const data = chain(nodes, 'e');
    const before = performance.now();
    const record = recordOf(data);
    expect(performance.now() - before).toBeLessThan(10_000);
    expect(record.morePathsIsMinimum).toBe(true);
  }, 120_000);
});
