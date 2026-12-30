/**
 * Run tests
 *
 *        npm run test:only -- src/ops/JourneyOps.journeysFileSet
 *
 * The journeys of the realms as a file set (`pullJourneys`, `pushJourneys`, `splitJourneys` and `mergeJourneys` in
 * `src/ops/JourneyOps.ts`). A journey is a folder, `realms/<realm>/journeys/<id>/`, that holds its tree, `<id>.json`, and a file for
 * each of its nodes in `nodes/` (the inner nodes of a page node are in a folder of `nodes/` that has the name of the page node). A
 * pull reads the journeys with `exportJourneys` and no dependencies, and a push writes them with `importJourneys`, which orders them
 * by what they need and validates them. The id of a journey and of a node is the `_id` that its file holds, never a part of a file
 * name.
 *
 * Hermetic: made-up journeys, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrodoLib } from '../lib/FrodoLib';
import {
  REALMS_ROUTE,
  type Route,
  type RoutedTenant,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  chainOf,
  countingReader,
  esvListRoutes,
  everythingOf,
  facadePaths,
  newState,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { CALLER_SECRET, revoked } from '../test/utils/HostileOptions';
import {
  failing,
  GET_NODE,
  GET_TREE,
  journeyOf,
  pullTenant as kitPullTenant,
  LIST,
  nodeOf,
  pushTenant,
  PUT_NODE,
  PUT_TREE,
  SUCCESS,
  text,
  uuid,
  withPollutedPrototype,
  writeLines,
  writes,
  type Entity,
} from '../test/utils/JourneysKit';
import { type FileSetEntry, type FileSetReader } from '../utils/FileSetUtils';
import { FrodoError } from './FrodoError';
import {
  journeysConfigType,
  mergeJourneys,
  pullJourneys,
  pushJourneys,
  splitJourneys,
} from './JourneyOps';
import { type PullResult, type PushOutcome } from './OpsTypes';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'journeys'
);
/** The journeys of the golden folder, by realm, as `exportJourneys` gives them: the export of each journey by its id. */
const ENTITIES: Record<string, Record<string, Entity>> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);
/** The files of the golden folder, as the pull writes them. */
const goldenFiles = (): Record<string, string> =>
  Object.fromEntries(
    splitJourneys({ journeys: ENTITIES }).fileSet.files.map((file) => [
      file.path,
      file.content,
    ])
  );

/** A tenant that holds the journeys of the golden folder, or the journeys given. */
const pullTenant = (
  realms: Record<string, Record<string, Entity>> = ENTITIES,
  more: Record<string, Route | undefined> = {},
  options: { scope?: string; deployment?: string } = {}
): RoutedTenant => kitPullTenant(realms, more, options);

/**
 * Ids that are not one name of a request path (see `refusalOfListId`): a request for one would be more than one segment, a query or
 * an escape. Each holds `zq9`, which no message may hold.
 */
const BAD_IDS = [
  'zq9/b',
  'zq9\\b',
  'zq9?b',
  'zq9#b',
  'zq9%2Fb',
  '..',
  '.',
  ' zq9',
  'zq9 ',
  ';zq9',
  '.;zq9',
  '..;zq9',
  'zq9${b}',
  'zq9\u0007b',
];

describe('the descriptor', () => {
  it('lists the journeys: a type of the realms, static, bounded, for every deployment, after the internal roles in a pull and after the services in a push', () => {
    expect(journeysConfigType).toEqual({
      key: 'journeys',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 130,
      importOrder: 280,
      volume: 'bounded',
      pull: pullJourneys,
      push: pushJourneys,
      secrets: 'replace',
    });
  });
});

describe('the golden folder', () => {
  it('is what a split of the journeys of the tenant gives, byte for byte, with no finding', () => {
    const result = splitJourneys({ journeys: ENTITIES });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('is what a pull of a tenant gives, with the requests of the export of the library without its dependencies and no other', async () => {
    const tenant = pullTenant();

    // the scripts of the journeys are a dependency of their own, which a pull follows when it is not asked to leave it out
    const result = await pullJourneys({
      dependencies: [],
      state: tenant.state,
    });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    const expected = [
      REALMS_ROUTE,
      ...Object.entries(ENTITIES).flatMap(([realm, journeys]) => [
        LIST(realm),
        ...Object.entries(journeys).flatMap(([id, journey]) => [
          GET_TREE(realm, id),
          ...[
            ...Object.values<Entity>(journey.nodes),
            ...Object.values<Entity>(journey.innerNodes),
          ].map((node) => GET_NODE(realm, node._type._id, node._id)),
        ]),
      ]),
    ];
    expect([...tenant.seen()].sort()).toEqual([...expected].sort());
  });

  it('sends the requests of importJourneys with no dependencies, the ids of the nodes kept and the journeys validated, which the old command called, and no others', async () => {
    const pushed = pushTenant();
    await pushJourneys({
      reader: readerOf(goldenFiles()),
      realm: 'alpha',
      dependencies: [],
      state: pushed.state,
    });
    const imported = pushTenant();
    const library = FrodoLib({
      host: 'https://openam-facade-journey-0b.example.com/am',
      deploymentType: 'cloud',
    });
    library.state.setRealm('alpha');
    await library.authn.journey.importJourneys(
      { trees: ENTITIES.alpha } as never,
      { deps: false, reUuid: false, validate: true }
    );

    // the nodes of a journey are written together, so the order of two nodes is the order of the files, and not what is compared
    expect(pushed.seen().sort()).toEqual(imported.seen().sort());
  });

  it('sends the requests of exportJourneys with no dependencies, which the old command called, and no others', async () => {
    const pulled = pullTenant();
    await pullJourneys({ dependencies: [], state: pulled.state });
    const exported = pullTenant();
    const library = FrodoLib({
      host: 'https://openam-facade-journey-0.example.com/am',
      deploymentType: 'cloud',
    });
    for (const realm of Object.keys(ENTITIES)) {
      library.state.setRealm(realm);
      await library.authn.journey.exportJourneys({
        deps: false,
        useStringArrays: false,
        coords: true,
      });
    }

    expect(
      pulled
        .seen()
        .filter((line) => line !== REALMS_ROUTE)
        .sort()
    ).toEqual(exported.seen().sort());
  });

  it('is the same for a second pull, whatever order the tenant lists the journeys in', async () => {
    const reversed = Object.fromEntries(
      Object.entries(ENTITIES).map(([realm, journeys]) => [
        realm,
        Object.fromEntries(Object.entries(journeys).reverse()),
      ])
    );

    const first = await pullJourneys({ state: pullTenant().state });
    const second = await pullJourneys({ state: pullTenant(reversed).state });

    expect(second.fileSet).toEqual(first.fileSet);
  });

  it('is what a push sends back: an inner journey before the journey that needs it, whatever the order of the folders, with its nodes first, and nothing else', async () => {
    const tenant = pushTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(goldenFiles()),
      dependencies: [],
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
      ['alpha/Login', undefined],
      ['alpha/Progressive Profiling', undefined],
      ['bravo/Login', undefined],
    ]);
    const login = Object.values<Entity>(ENTITIES.alpha.Login.nodes).map(
      (node) => PUT_NODE('alpha', node._type._id, node._id)
    );
    // the folders are in the order of their names, `Login` first, and `Login` needs `Progressive Profiling`: it is written after it
    expect(
      tenant.seen().indexOf(PUT_TREE('alpha', 'Progressive Profiling'))
    ).toBeLessThan(tenant.seen().indexOf(PUT_TREE('alpha', 'Login')));
    expect(tenant.seen().filter((line) => !line.startsWith('PUT '))).toEqual([
      LIST('alpha'),
      LIST('bravo'),
    ]);
    expect(writeLines(tenant).sort()).toEqual(
      [
        ...login,
        ...Object.values<Entity>(ENTITIES.alpha.Login.innerNodes).map((node) =>
          PUT_NODE('alpha', node._type._id, node._id)
        ),
        ...Object.values<Entity>(
          ENTITIES.alpha['Progressive Profiling'].nodes
        ).map((node) => PUT_NODE('alpha', node._type._id, node._id)),
        PUT_TREE('alpha', 'Login'),
        PUT_TREE('alpha', 'Progressive Profiling'),
        ...Object.values<Entity>(ENTITIES.bravo.Login.nodes).map((node) =>
          PUT_NODE('bravo', node._type._id, node._id)
        ),
        PUT_TREE('bravo', 'Login'),
      ].sort()
    );
  });
});

describe('the facade', () => {
  const library = (n: number) =>
    FrodoLib({
      host: `https://openam-facade-journey-${n}.example.com/am`,
      deploymentType: 'cloud',
    });

  it('has the pull and the push of the journeys, and not the split and the merge', () => {
    const paths = facadePaths(library(1)).filter((path) =>
      path.startsWith('authn.journey.')
    );

    expect(paths).toContain('authn.journey.pullJourneys');
    expect(paths).toContain('authn.journey.pushJourneys');
    expect(paths.filter((path) => /split|merge/i.test(path))).toEqual([]);
  });

  it('pulls the realm that was asked for, and does not ask the tenant for its realms', async () => {
    const tenant = pullTenant();

    const result = await library(2).authn.journey.pullJourneys('bravo');

    expect(result.fileSet.ownedFolders).toEqual(['realms/bravo/journeys']);
    expect(tenant.seen()[0]).toBe(LIST('bravo'));
    expect(tenant.seen()).not.toContain(REALMS_ROUTE);
    expect(tenant.seen().filter((line) => line.includes('/alpha/'))).toEqual(
      []
    );
  });

  it('pushes into the realm that was asked for, and no other', async () => {
    const tenant = pushTenant();

    const outcomes = await library(3).authn.journey.pushJourneys(
      readerOf(goldenFiles()),
      'bravo'
    );

    expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
      ['bravo/Login', undefined],
    ]);
    expect(tenant.seen().filter((line) => line.includes('/alpha/'))).toEqual(
      []
    );
    expect(tenant.seen()).not.toContain(REALMS_ROUTE);
  });
});

/** The export of a journey with a page node of the type given, and one inner node in it. */
function pageJourneyOf(id: string, pageType: string): Entity {
  const [page, inner] = [uuid(1), uuid(2)];
  const journey = journeyOf(id, { nodeId: page });
  journey.nodes[page] = nodeOf(page, pageType, {
    nodes: [
      {
        _id: inner,
        displayName: 'Username',
        nodeType: 'ValidatedUsernameNode',
        nodeVersion: '1.0',
      },
    ],
  });
  journey.innerNodes = { [inner]: nodeOf(inner, 'ValidatedUsernameNode') };
  journey.tree.nodes[page].nodeType = pageType;
  return journey;
}

/** A split of the journeys of one realm. */
const split = (journeys: Record<string, unknown>, realm = 'alpha') =>
  splitJourneys({ journeys: { [realm]: journeys } });
const pathsOf = (result: PullResult): string[] =>
  result.fileSet.files.map(({ path }) => path);
const textOfFile = (result: PullResult, path: string): string =>
  result.fileSet.files.find((file) => file.path === path)?.content ?? '';
/** The files of the journey `ok` of the realm `alpha`, in the order of the file set. */
const OK_PATHS = [
  `realms/alpha/journeys/ok/nodes/Decision - ${uuid(1)}.json`,
  'realms/alpha/journeys/ok/ok.json',
];

describe('the layout of a journey', () => {
  it.each(['PageNode', 'CustomPageNode'])(
    'is a folder with the tree, a file for each node, and the inner nodes of a %s in a folder that has the name of the node',
    (type) => {
      const result = split({ Page: pageJourneyOf('Page', type) });

      expect(pathsOf(result)).toEqual([
        'realms/alpha/journeys/Page/Page.json',
        `realms/alpha/journeys/Page/nodes/Decision - ${uuid(1)}.json`,
        `realms/alpha/journeys/Page/nodes/Decision - ${uuid(1)}/Username - ${uuid(2)}.json`,
      ]);
      expect(result.fileSet.ownedFolders).toEqual(['realms/alpha/journeys']);
      expect(result.findings).toEqual([]);
    }
  );

  it('keeps the revision, the coordinates and every other member as the tenant answered, and names a node that has no display name by its id', () => {
    const journey = journeyOf('Plain');
    delete journey.tree.nodes[uuid(1)].displayName;

    const result = split({ Plain: journey });

    expect(pathsOf(result)).toEqual([
      'realms/alpha/journeys/Plain/Plain.json',
      `realms/alpha/journeys/Plain/nodes/${uuid(1)}.json`,
    ]);
    const tree = JSON.parse(
      textOfFile(result, 'realms/alpha/journeys/Plain/Plain.json')
    );
    expect(tree).toEqual(journey.tree);
    expect(tree._rev).toBe('1');
    expect(tree.nodes[uuid(1)]).toMatchObject({ x: 1, y: 2 });
    expect(
      JSON.parse(
        textOfFile(result, `realms/alpha/journeys/Plain/nodes/${uuid(1)}.json`)
      )
    ).toEqual(journey.nodes[uuid(1)]);
  });

  it('writes the files as two-space JSON with a final line break, and leaves what it was given as it was', () => {
    const journey = journeyOf('Plain');
    const before = structuredClone(journey);

    const result = split({ Plain: journey });

    for (const file of result.fileSet.files) {
      expect(file.content).toBe(
        `${JSON.stringify(JSON.parse(file.content), null, 2)}\n`
      );
    }
    expect(journey).toEqual(before);
  });

  it('escapes every ${ of a file, so that a push reads it as text', () => {
    const journey = journeyOf('Escaped', {
      tree: { description: 'Hello ${name} and ${other}' },
    });

    const result = split({ Escaped: journey });

    const text = textOfFile(
      result,
      'realms/alpha/journeys/Escaped/Escaped.json'
    );
    expect(text).toContain('Hello \\\\${name} and \\\\${other}');
    expect(text.match(/\$\{/g)).toHaveLength(2);
    expect(journey.tree.description).toBe('Hello ${name} and ${other}');
  });

  it('cuts the name of a folder that is too long, with a checksum of the whole id: two ids with one beginning get two folders, and no name is more than 255 bytes', () => {
    const [first, second] = ['L'.repeat(300), `${'L'.repeat(299)}M`];

    const result = split({
      [first]: journeyOf(first),
      [second]: journeyOf(second),
    });

    expect(result.findings).toEqual([]);
    const folders = new Set(pathsOf(result).map((path) => path.split('/')[3]));
    expect(folders.size).toBe(2);
    for (const path of pathsOf(result)) {
      for (const segment of path.split('/')) {
        expect(Buffer.byteLength(segment)).toBeLessThanOrEqual(255);
      }
    }
  });

  it('gives a collision for the journey whose folder is the folder of another on a file system that ignores case: the first keeps it and the folder is not owned', () => {
    const result = split({
      Login: journeyOf('Login'),
      login: journeyOf('login'),
    });

    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'alpha/login',
        firstId: 'alpha/Login',
        message: 'another journey has the same file name',
      },
    ]);
    expect(
      pathsOf(result).every((path) =>
        path.startsWith('realms/alpha/journeys/Login/')
      )
    ).toBe(true);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('writes two realms whose names differ only in case as one folder: the later realm is a collision and leaves no file', () => {
    const result = splitJourneys({
      journeys: {
        alpha: { ok: journeyOf('ok') },
        Alpha: { ok: journeyOf('ok') },
      },
    });

    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'Alpha',
        firstId: 'alpha',
        message: 'another realm has the same file name',
      },
    ]);
    expect(pathsOf(result)).toEqual(OK_PATHS);
  });

  it('is the same whatever order the journeys are in', () => {
    const [a, b] = [journeyOf('a'), journeyOf('b', { nodeId: uuid(2) })];

    expect(split({ a, b }).fileSet).toEqual(split({ b, a }).fileSet);
  });

  it('says in one notice, and writes the files all the same, that the validation of a journey found something', () => {
    const journey = journeyOf('Warned', { tree: {} });
    journey.tree.nodes[uuid(1)].connections = { true: SUCCESS };

    const result = split({ Warned: journey });

    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha/Warned',
        message: 'its validation found 0 errors and 1 warning',
      },
    ]);
    expect(pathsOf(result)).toHaveLength(2);
    expect(result.fileSet.ownedFolders).toEqual(['realms/alpha/journeys']);
  });

  it('counts the errors of the validation too', () => {
    const journey = journeyOf('Broken');
    journey.tree.nodes[uuid(1)].connections = {
      true: 'nowhere',
      false: 'nowhere',
    };

    const result = split({ Broken: journey });

    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['notice', 'alpha/Broken'],
    ]);
    expect(result.findings[0].message).toMatch(
      /^its validation found 2 errors and \d+ warnings?$/
    );
  });

  it('says in one notice, and writes the files all the same, that the validation of a journey could not be run', () => {
    const journey = journeyOf('Odd');
    // the split reads no member of a SAML node, and the validation of the dependencies splits the alias of one
    journey.nodes[uuid(1)]._type._id = 'product-Saml2Node';
    journey.nodes[uuid(1)].metaAlias = 5;
    journey.tree.nodes[uuid(1)].nodeType = 'product-Saml2Node';
    journey.saml2Entities = { e: { entityId: 'e' } };

    const result = split({ Odd: journey });

    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha/Odd',
        message: 'its validation could not be run',
      },
    ]);
    expect(pathsOf(result)).toHaveLength(2);
    expect(result.fileSet.ownedFolders).toEqual(['realms/alpha/journeys']);
  });
});

/** Realms whose name is more than one name of a request path, or an escape, a query or a placeholder: no request is sent for one. */
const BAD_REALMS = ['..', '.', 'a%2fb', ';x', '${x}', 'a\\b', 'a/../b'];

/** Journeys whose export cannot be turned into files: how to break the export of the journey `bad`, and what the finding says. */
const BROKEN: [string, () => unknown, string][] = [
  [
    'an export that is not an object',
    () => 'text',
    'its export is not an object',
  ],
  [
    'a tree that holds another id',
    () => journeyOf('bad', { tree: { _id: 'other' } }),
    'its export holds no tree with the id of the journey',
  ],
  [
    'a tree that names a node that the export lacks',
    () => ({ ...journeyOf('bad'), nodes: {} }),
    'its export lacks a node that the journey names',
  ],
  [
    'a node that holds another id than the one it is kept under',
    () => {
      const journey = journeyOf('bad');
      journey.nodes[uuid(1)]._id = uuid(9);
      return journey;
    },
    'one of its nodes does not hold the id it is kept under',
  ],
  [
    'a node with no type',
    () => {
      const journey = journeyOf('bad');
      delete journey.nodes[uuid(1)]._type;
      return journey;
    },
    'one of its nodes holds no type that is a text',
  ],
  [
    'a node whose type is not one name',
    () => {
      const journey = journeyOf('bad');
      journey.nodes[uuid(1)]._type._id = 'a/b';
      return journey;
    },
    'the id of one of its nodes, or of its type, is not one name',
  ],
  [
    'nodes that are not an object',
    () => ({ ...journeyOf('bad'), nodes: [] }),
    'its nodes are not an object',
  ],
  [
    'a page node that holds no list of its nodes',
    () => {
      const journey = pageJourneyOf('bad', 'PageNode');
      journey.nodes[uuid(1)].nodes = 'text';
      return journey;
    },
    'one of its page nodes holds no list of its nodes',
  ],
  [
    'a page node whose list has a hole',
    () => {
      const journey = pageJourneyOf('bad', 'PageNode');
      journey.nodes[uuid(1)].nodes = new Array(2);
      return journey;
    },
    'one of its page nodes names a node that has no id',
  ],
  [
    'a page node that names a node that the export lacks',
    () => ({ ...pageJourneyOf('bad', 'CustomPageNode'), innerNodes: {} }),
    'one of its page nodes names a node that the export lacks',
  ],
  [
    'two nodes whose files have one name on a file system that ignores case',
    () => {
      const journey = journeyOf('bad', { nodeId: 'AAA' });
      journey.nodes.aaa = nodeOf('aaa', 'DataStoreDecisionNode');
      journey.tree.nodes.aaa = { ...journey.tree.nodes.AAA };
      return journey;
    },
    'two of its files have the same name, or a name is not the name of a file',
  ],
];

describe('a journey that cannot be written is a finding, the others are written, and the folder is not owned', () => {
  it.each(BROKEN)('with %s', (_label, make, message) => {
    const result = split({ bad: make(), ok: journeyOf('ok') });

    expect(result.findings).toEqual([
      { kind: 'refused', id: 'alpha/bad', message },
    ]);
    expect(pathsOf(result)).toEqual(OK_PATHS);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('with an id that leaves no name of a folder: refused, and the id is in no message', () => {
    const result = split({
      ['\u0000'.repeat(3)]: journeyOf('x'),
      ok: journeyOf('ok'),
    });

    expect(result.findings.map(({ kind }) => kind)).toEqual(['refused']);
    expect(pathsOf(result)).toEqual(OK_PATHS);
  });
});

describe('an id that is not one name is refused by a pull with no file, because the push of that file would be refused', () => {
  it.each(BAD_IDS)('for the id of a journey: %j', (bad) => {
    const result = split({ [bad]: journeyOf(bad), ok: journeyOf('ok') });

    expect(result.findings).toEqual([
      { kind: 'refused', id: `alpha/${bad}`, message: expect.any(String) },
    ]);
    expect(result.findings.map(({ message }) => message).join()).not.toContain(
      'zq9'
    );
    expect(pathsOf(result)).toEqual(OK_PATHS);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it.each(BAD_IDS)('for the id of a node: %j', (bad) => {
    const journey = journeyOf('bad', { nodeId: bad });

    const result = split({ bad: journey, ok: journeyOf('ok') });

    expect(result.findings).toEqual([
      {
        kind: 'refused',
        id: 'alpha/bad',
        message: 'the id of one of its nodes, or of its type, is not one name',
      },
    ]);
    expect(pathsOf(result)).toEqual(OK_PATHS);
  });

  it('keeps the ids that a tenant has: a name with a blank inside, a dot inside, a hyphen and a colon', () => {
    const ids = ['Progressive Profiling', 'a.b', 'a-b', 'a:b', 'Ünïcode'];

    const result = split(
      Object.fromEntries(ids.map((id) => [id, journeyOf(id)]))
    );

    expect(result.findings).toEqual([]);
    expect(pathsOf(result)).toHaveLength(ids.length * 2);
  });
});

/** The exports that a hostile caller or a hostile tenant could hand over: nothing may throw, and no secret that the object holds may reach a finding. */
const HOSTILE_EXPORTS: [string, () => unknown][] = [
  ['a revoked Proxy', () => revoked(journeyOf('bad'))],
  [
    'a Proxy whose get trap throws',
    () =>
      new Proxy(journeyOf('bad'), {
        get() {
          throw new Error(CALLER_SECRET);
        },
      }),
  ],
  [
    'an export whose tree is a getter that throws',
    () =>
      Object.defineProperty({ ...journeyOf('bad') }, 'tree', {
        enumerable: true,
        get() {
          throw new Error(CALLER_SECRET);
        },
      }),
  ],
  [
    'an export whose nodes are a revoked Proxy',
    () => ({ ...journeyOf('bad'), nodes: revoked({}) }),
  ],
  [
    'a tree whose nodes are a revoked Proxy',
    () => {
      const journey = journeyOf('bad');
      journey.tree.nodes = revoked({});
      return journey;
    },
  ],
  [
    'a page node whose list is a revoked Proxy',
    () => {
      const journey = pageJourneyOf('bad', 'PageNode');
      journey.nodes[uuid(1)].nodes = revoked([]);
      return journey;
    },
  ],
  [
    'a page node whose list is long and has no entry',
    () => {
      const journey = pageJourneyOf('bad', 'PageNode');
      journey.nodes[uuid(1)].nodes = new Array(2 ** 32 - 1);
      return journey;
    },
  ],
  [
    'an export that holds its tree only on its prototype',
    () => Object.create({ tree: journeyOf('bad').tree }),
  ],
  [
    'an export that holds its nodes only on its prototype',
    () => {
      const { nodes, ...rest } = journeyOf('bad');
      return Object.assign(Object.create({ nodes }), rest);
    },
  ],
];

describe('hostile exports of the tenant', () => {
  it.each(HOSTILE_EXPORTS)(
    '%s is a finding of its journey and no more: nothing throws, the others are written',
    (_label, make) => {
      const result = split({ bad: make(), ok: journeyOf('ok') });

      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['refused', 'alpha/bad'],
      ]);
      expect(JSON.stringify(result.findings)).not.toContain(CALLER_SECRET);
      expect(pathsOf(result)).toEqual(OK_PATHS);
      expect(result.fileSet.ownedFolders).toEqual([]);
    }
  );

  describe('reads each member of an export that the split uses by its own property, at every place where it reads one', () => {
    const PROTOTYPE_PAGE_NODE = {
      _id: uuid(2),
      displayName: 'Username',
      nodeType: 'ValidatedUsernameNode',
      nodeVersion: '1.0',
    };
    /** A page journey whose page node has the one reference to its inner node; `edit` takes a member out of it. */
    const page = (edit: (journey: Entity) => void) => () => {
      const journey = pageJourneyOf('ok', 'PageNode');
      edit(journey);
      return journey;
    };
    const plain = (edit: (journey: Entity) => void) => () => {
      const journey = journeyOf('ok');
      edit(journey);
      return journey;
    };
    const REFUSED = 'refused';
    const NAMED = 'named';
    const ROWS: [
      string,
      Record<string, unknown>,
      () => Entity,
      typeof REFUSED | typeof NAMED,
    ][] = [
      [
        'the display name of a node, in the tree',
        { displayName: 'Polluted' },
        plain((journey) => delete journey.tree.nodes[uuid(1)].displayName),
        NAMED,
      ],
      [
        'the tree of the export',
        { tree: journeyOf('ok').tree },
        plain((journey) => delete journey.tree),
        REFUSED,
      ],
      [
        'the _id of the tree',
        { _id: 'ok' },
        plain((journey) => delete journey.tree._id),
        REFUSED,
      ],
      [
        'the list of the nodes of a page node',
        { nodes: [PROTOTYPE_PAGE_NODE] },
        page((journey) => delete journey.nodes[uuid(1)].nodes),
        REFUSED,
      ],
      [
        'the type of a node',
        { _type: { _id: 'DataStoreDecisionNode' } },
        plain((journey) => delete journey.nodes[uuid(1)]._type),
        REFUSED,
      ],
      [
        'the _id of a reference to an inner node',
        { _id: uuid(2) },
        page((journey) => delete journey.nodes[uuid(1)].nodes[0]._id),
        REFUSED,
      ],
      [
        'the display name of a reference to an inner node',
        { displayName: 'Polluted' },
        page((journey) => delete journey.nodes[uuid(1)].nodes[0].displayName),
        NAMED,
      ],
    ];

    it.each(ROWS)(
      'does not read %s from Object.prototype',
      async (_site, polluted, make, expected) => {
        const clean = split({ ok: make() });

        const result = await withPollutedPrototype(polluted, () =>
          split({ ok: make() })
        );

        if (expected === REFUSED) {
          expect(result.findings).toEqual([
            { kind: 'refused', id: 'alpha/ok', message: expect.any(String) },
          ]);
          expect(pathsOf(result)).toEqual([]);
        } else {
          expect(result.findings).toEqual(clean.findings);
          expect(pathsOf(result)).toEqual(pathsOf(clean));
          expect(pathsOf(result).join()).not.toContain('Polluted');
        }
        for (const member of Object.keys(polluted)) {
          expect(Object.hasOwn(Object.prototype, member)).toBe(false);
        }
      }
    );
  });

  it('reads the members that an object holds itself: a member of Object.prototype gives a node no id and a journey no node', async () => {
    const noOwnId = journeyOf('noid');
    delete noOwnId.nodes[uuid(1)]._id;
    const { nodes, ...noNodes } = journeyOf('nonodes');
    const [ok, tree] = [journeyOf('ok'), journeyOf('x').tree];

    const result = await withPollutedPrototype(
      { _id: uuid(1), nodes, tree },
      () => split({ noid: noOwnId, nonodes: noNodes, ok })
    );

    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', 'alpha/noid'],
      ['refused', 'alpha/nonodes'],
    ]);
    expect(pathsOf(result)).toEqual(OK_PATHS);
    expect(Object.hasOwn(Object.prototype, '_id')).toBe(false);
  });

  it.each([
    ['a list of failed journeys', [{ id: 'ok', error: new Error('invented') }]],
    ['a text', 'oops'],
  ])(
    'reads the members that the split leaves out as none: %s on Object.prototype is no failed journey of a realm',
    async (_label, failed) => {
      const result = await withPollutedPrototype({ failed }, () =>
        split({ ok: journeyOf('ok') })
      );

      expect(result.findings).toEqual([]);
      expect(pathsOf(result)).toEqual(OK_PATHS);
      expect(result.fileSet.ownedFolders).toEqual(['realms/alpha/journeys']);
      expect(Object.hasOwn(Object.prototype, 'failed')).toBe(false);
    }
  );

  it.each(['__proto__', 'constructor', 'toString'])(
    'writes a journey whose id is %j, and a node whose id is, as any other',
    (id) => {
      const journeys = { [id]: journeyOf(id, { nodeId: id }) };

      const result = split(journeys);

      expect(result.findings).toEqual([]);
      expect(pathsOf(result)).toEqual(
        [
          `realms/alpha/journeys/${id}/${id}.json`,
          `realms/alpha/journeys/${id}/nodes/Decision - ${id}.json`,
        ].sort()
      );
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    }
  );

  it('keeps a realm named __proto__ as a realm like any other', () => {
    const result = splitJourneys({
      journeys: Object.fromEntries([['__proto__', { ok: journeyOf('ok') }]]),
    });

    expect(result.findings).toEqual([]);
    expect(pathsOf(result)).toEqual(
      OK_PATHS.map((path) => path.replace('/alpha/', '/__proto__/'))
    );
  });
});

describe('the pull', () => {
  it('sends no request for the root realm of a Cloud deployment, and says so', async () => {
    const tenant = pullTenant();

    const result = await pullJourneys({ realm: '/', state: tenant.state });

    expect(tenant.seen()).toEqual([]);
    expect(result.fileSet.files).toEqual([]);
    expect(result.findings).toEqual([
      { kind: 'notice', id: 'root', message: expect.any(String) },
    ]);
  });

  it('pulls the root realm of ForgeOps and of a classic deployment', async () => {
    for (const deployment of ['forgeops', 'classic']) {
      const tenant = pullTenant(
        { '/': { ok: journeyOf('ok') } },
        {},
        { deployment }
      );

      const result = await pullJourneys({ state: tenant.state });

      expect(pathsOf(result)).toEqual(
        OK_PATHS.map((path) => path.replace('/alpha/', '/root/'))
      );
    }
  });

  it('is one finding that names the list when the realms cannot be read, and reads nothing else', async () => {
    const tenant = pullTenant(ENTITIES, {
      [REALMS_ROUTE]: failing(500),
    });

    const result = await pullJourneys({ state: tenant.state });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'realms',
        message: 'the list of realms could not be read (HTTP 500)',
      },
    ]);
    expect(result.fileSet.files).toEqual([]);
    expect(tenant.seen()).toEqual([REALMS_ROUTE]);
  });

  it('is a finding of the realm, with its status, when its journeys cannot be listed: no file and no owned folder for it, and the other realm is pulled', async () => {
    const tenant = pullTenant(ENTITIES, { [LIST('alpha')]: failing(500) });

    const result = await pullJourneys({ state: tenant.state });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha',
        message: 'the realm could not be read (HTTP 500)',
      },
    ]);
    expect(result.fileSet.ownedFolders).toEqual(['realms/bravo/journeys']);
    expect(
      pathsOf(result).every((path) => path.startsWith('realms/bravo/'))
    ).toBe(true);
  });

  it('is a finding of the journey that names the id of a node that the tenant does not have, when a node of the tree cannot be read: no file for the journey, the others are pulled, and no folder is owned for the realm', async () => {
    const lost = ENTITIES.alpha.Login.tree.nodes;
    const [nodeId] = Object.keys(lost);
    const type = ENTITIES.alpha.Login.nodes[nodeId]._type._id;
    const tenant = pullTenant(ENTITIES, {
      [GET_NODE('alpha', type, nodeId)]: failing(404),
    });

    const result = await pullJourneys({ state: tenant.state });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/Login',
        message: `a node of the journey could not be read (HTTP 404): ${nodeId}`,
      },
    ]);
    expect(
      pathsOf(result).filter((path) =>
        path.startsWith('realms/alpha/journeys/Login/')
      )
    ).toEqual([]);
    expect(
      pathsOf(result).filter((path) =>
        path.startsWith('realms/alpha/journeys/Progressive Profiling/')
      )
    ).toHaveLength(3);
    expect(result.fileSet.ownedFolders).toEqual(['realms/bravo/journeys']);
  });

  it('names every node of the tree that the tenant does not have, in the order of their ids, and not only the one whose answer came first', async () => {
    const { tree, nodes } = ENTITIES.alpha.Login;
    const ids = Object.keys(tree.nodes).reverse();
    const tenant = pullTenant(
      ENTITIES,
      Object.fromEntries(
        ids.map((id) => [
          GET_NODE('alpha', nodes[id]._type._id, id),
          failing(404),
        ])
      )
    );

    const result = await pullJourneys({ realm: 'alpha', state: tenant.state });

    expect(ids.length).toBeGreaterThan(1);
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/Login',
        message: `nodes of the journey could not be read (HTTP 404): ${[...ids].sort().join(', ')}`,
      },
    ]);
  });

  it('names every node of a page node that cannot be read, in the order of their ids', async () => {
    const login = ENTITIES.alpha.Login;
    const inner = Object.keys(login.innerNodes).reverse();
    const tenant = pullTenant(
      ENTITIES,
      Object.fromEntries(
        inner.map((id) => [
          GET_NODE('alpha', login.innerNodes[id]._type._id, id),
          failing(404),
        ])
      )
    );

    const result = await pullJourneys({ realm: 'alpha', state: tenant.state });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/Login',
        message: `nodes of the journey could not be read: ${inner.sort().join(', ')}`,
      },
    ]);
  });

  it('names ten of the nodes of a page node that cannot be read and counts the others', async () => {
    const journey = pageJourneyOf('Many', 'PageNode');
    const ids = Array.from({ length: 12 }, (_unused, n) => uuid(100 + n));
    journey.nodes[uuid(1)].nodes = ids.map((id) => ({
      _id: id,
      displayName: id,
      nodeType: 'ValidatedUsernameNode',
      nodeVersion: '1.0',
    }));
    journey.innerNodes = Object.fromEntries(
      ids.map((id) => [id, nodeOf(id, 'ValidatedUsernameNode')])
    );
    const tenant = pullTenant(
      { alpha: { Many: journey } },
      Object.fromEntries(
        ids.map((id) => [
          GET_NODE('alpha', 'ValidatedUsernameNode', id),
          failing(404),
        ])
      )
    );

    const result = await pullJourneys({ realm: 'alpha', state: tenant.state });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/Many',
        message: `nodes of the journey could not be read: ${ids.slice(0, 10).join(', ')} and 2 more`,
      },
    ]);
    expect(pathsOf(result)).toEqual([]);
  });

  it('is a finding of the journey, with its status, when its tree cannot be read: the others are pulled', async () => {
    const tenant = pullTenant(ENTITIES, {
      [GET_TREE('alpha', 'Progressive Profiling')]: failing(500),
    });

    const result = await pullJourneys({
      realm: 'alpha',
      dependencies: [],
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/Progressive Profiling',
        message: 'the journey could not be read (HTTP 500)',
      },
    ]);
    expect(pathsOf(result).some((path) => path.includes('/Login/'))).toBe(true);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('says of a failed journey no more than its status and the ids of its nodes: nothing of the request, the token or what the tenant answered', async () => {
    const [nodeId] = Object.keys(ENTITIES.bravo.Login.tree.nodes);
    const tenant = pullTenant(ENTITIES, {
      [GET_NODE('bravo', ENTITIES.bravo.Login.nodes[nodeId]._type._id, nodeId)]:
        {
          status: 500,
          data: { message: CALLER_SECRET },
        },
    });

    const result = await pullJourneys({ realm: 'bravo', state: tenant.state });

    expect(result.findings).toHaveLength(1);
    const shown = reachableTextOf(result) + everythingOf(result.findings);
    expect(shown).not.toContain(CALLER_SECRET);
    expect(shown).not.toContain('Bearer ');
    expect(shown).not.toContain('sample-bearer-token');
  });

  it('puts the realm that the state had back', async () => {
    const tenant = pullTenant();
    tenant.state.setRealm('bravo');

    await pullJourneys({ realm: 'alpha', state: tenant.state });

    expect(tenant.state.getRealm()).toBe('bravo');
  });

  it.each(BAD_REALMS)(
    'sends no request for the realm %j, which is not a name',
    async (realm) => {
      const tenant = pullTenant();

      const result = await pullJourneys({ realm, state: tenant.state });

      expect(tenant.seen()).toEqual([]);
      expect(result.findings).toEqual([
        { kind: 'refused', id: realm, message: expect.any(String) },
      ]);
      expect(result.fileSet.files).toEqual([]);
    }
  );

  it('never names the id of a journey in the message of a finding', async () => {
    const tenant = pullTenant(
      {
        alpha: {
          ['zq9 journey']: journeyOf('zq9 journey'),
          'zq9?': journeyOf('zq9?'),
        },
      },
      { [GET_TREE('alpha', 'zq9 journey')]: failing(500) }
    );

    const result = await pullJourneys({ state: tenant.state });

    expect(result.findings.length).toBeGreaterThan(0);
    expect(result.findings.map(({ message }) => message).join()).not.toContain(
      'zq9'
    );
  });
});

/** The files that a pull writes for the journeys of a realm, as a map. */
const filesOf = (
  journeys: Record<string, unknown>,
  realm = 'alpha'
): Record<string, string> =>
  Object.fromEntries(
    split(journeys, realm).fileSet.files.map(({ path, content }) => [
      path,
      content,
    ])
  );
/** The paths of the journey `bad` of the realm `alpha`, whose node has the id `uuid(3)`. */
const BAD_TREE = 'realms/alpha/journeys/bad/bad.json';
const BAD_NODE = `realms/alpha/journeys/bad/nodes/Decision - ${uuid(3)}.json`;
/** An object without one of its members. */
const without = (held: Entity, member: string): Entity => {
  const { [member]: _gone, ...rest } = held;
  return rest;
};
const merged = (files: Record<string, string>, realm?: string) =>
  mergeJourneys({ reader: readerOf(files), realm, state: newState() });

describe('the merge', () => {
  it('gives back what the tenant held: the tree, the nodes and the inner nodes of every journey, with a ${ of the file as the text it was', async () => {
    const result = await merged(goldenFiles());

    expect(
      result.map(({ realm, realmFolder }) => [realm, realmFolder])
    ).toEqual([
      ['alpha', 'alpha'],
      ['bravo', 'bravo'],
    ]);
    for (const { realm, reads } of result) {
      expect(reads.map(({ id }) => id)).toEqual(
        Object.keys(ENTITIES[realm]).sort()
      );
      for (const { id, journey, error } of reads) {
        expect(error).toBeUndefined();
        const held = ENTITIES[realm][id];
        expect(journey?.tree).toEqual(held.tree);
        expect(journey?.nodes).toEqual(held.nodes);
        expect(journey?.innerNodes).toEqual(held.innerNodes);
      }
    }
    expect(result[0].reads[1].journey?.tree.description).toBe(
      'Collects the missing attributes of ${username}'
    );
  });

  it('knows a journey by the _id of its file, and not by the name of its folder', async () => {
    const files = Object.fromEntries(
      Object.entries(filesOf({ Login: journeyOf('Login') })).map(
        ([path, content]) => [
          path
            .replace(
              '/journeys/Login/Login.json',
              '/journeys/Renamed/Renamed.json'
            )
            .replace('/journeys/Login/', '/journeys/Renamed/'),
          content,
        ]
      )
    );

    const [{ reads }] = await merged(files);

    expect(reads.map(({ id, error }) => [id, error])).toEqual([
      ['Login', undefined],
    ]);
    expect(reads[0].path).toBe('realms/alpha/journeys/Renamed/Renamed.json');
  });

  it('fills the placeholders of a file from the state', async () => {
    const state = newState();
    state.setEnv('HOST', 'zion.example.com');
    const files = filesOf({
      ok: journeyOf('ok', { tree: { description: 'https://${HOST}/x' } }),
    });
    // the pull escaped the ${ of the file: this is a file that a person wrote
    files['realms/alpha/journeys/ok/ok.json'] = files[
      'realms/alpha/journeys/ok/ok.json'
    ].replace('\\\\${HOST}', '${HOST}');

    const result = await mergeJourneys({ reader: readerOf(files), state });

    expect(result[0].reads[0].journey?.tree.description).toBe(
      'https://zion.example.com/x'
    );
  });

  it.each(BAD_IDS)(
    'refuses a folder whose file holds the id %j, with its path and no id',
    async (bad) => {
      const files = filesOf({ bad: journeyOf('bad'), ok: journeyOf('ok') });
      files[BAD_TREE] = text({ ...JSON.parse(files[BAD_TREE]), _id: bad });

      const [{ reads }] = await merged(files);

      expect(reads.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        [BAD_TREE, true],
        ['ok', false],
      ]);
      expect(reads[0].journey).toBeUndefined();
      expect(reads[0].error?.message).not.toContain('zq9');
    }
  );

  describe('a folder that cannot be used is a result of its own with its path, and the others are read', () => {
    const base = () =>
      filesOf({
        bad: journeyOf('bad', { nodeId: uuid(3) }),
        ok: journeyOf('ok'),
      });
    const change =
      (path: string, edit: (held: Entity) => unknown) =>
      (files: Record<string, string>) => {
        files[path] = text(edit(JSON.parse(files[path])));
      };
    const CASES: [string, (files: Record<string, string>) => void, string][] = [
      [
        'a tree that is gone',
        (files) => void delete files[BAD_TREE],
        `The file ${BAD_TREE} is gone.`,
      ],
      [
        'a tree that is not JSON',
        (files) => void (files[BAD_TREE] = '{ not json'),
        BAD_TREE,
      ],
      [
        'a tree that is a list',
        (files) => void (files[BAD_TREE] = '[]\n'),
        `The file ${BAD_TREE} does not hold a JSON object.`,
      ],
      [
        'a tree with no _id',
        change(BAD_TREE, (held) => without(held, '_id')),
        `The file ${BAD_TREE} holds no _id that is a text.`,
      ],
      [
        'a node that is not JSON',
        (files) => void (files[BAD_NODE] = '{ not json'),
        BAD_NODE,
      ],
      ...[5, ['bad'], { _id: 'bad' }, true, null, ''].map(
        (id): [string, (files: Record<string, string>) => void, string] => [
          `a tree whose _id is ${JSON.stringify(id)}, which is no text that is not empty`,
          change(BAD_TREE, (held) => ({ ...held, _id: id })),
          `The file ${BAD_TREE} holds no _id that is a text.`,
        ]
      ),
      [
        'a node with no _id',
        change(BAD_NODE, (held) => without(held, '_id')),
        `The file ${BAD_NODE} holds no _id that is a text.`,
      ],
      ...[5, [uuid(3)], { _id: uuid(3) }, true, null, ''].map(
        (id): [string, (files: Record<string, string>) => void, string] => [
          `a node whose _id is ${JSON.stringify(id)}, which is no text that is not empty`,
          change(BAD_NODE, (held) => ({ ...held, _id: id })),
          `The file ${BAD_NODE} holds no _id that is a text.`,
        ]
      ),
      [
        'a node with no type',
        change(BAD_NODE, (held) => without(held, '_type')),
        `The file ${BAD_NODE}: one of its nodes holds no type that is a text.`,
      ],
      [
        'a node whose type is not one name',
        change(BAD_NODE, (held) => ({ ...held, _type: { _id: 'a/b' } })),
        `The file ${BAD_NODE}: the id of one of its nodes, or of its type, is not one name.`,
      ],
      [
        'a node whose id is not one name',
        change(BAD_NODE, (held) => ({ ...held, _id: '..' })),
        `The file ${BAD_NODE}: the id of one of its nodes, or of its type, is not one name.`,
      ],
    ];

    it.each(CASES)('with %s', async (_label, break_, message) => {
      const files = base();
      break_(files);

      const [{ reads }] = await merged(files);

      expect(reads.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        [BAD_TREE, true],
        ['ok', false],
      ]);
      expect(reads[0].journey).toBeUndefined();
      expect(reads[0].error?.message).toContain(message);
      expect(reads[1].journey?.tree._id).toBe('ok');
    });

    it('with a node of two files, one in the folder of the nodes and one in the folder of the inner nodes of a page node', async () => {
      const files = filesOf({ bad: pageJourneyOf('bad', 'PageNode') });
      const inner = Object.keys(files).find((path) =>
        path.includes('/Decision - 0b0b0b0b-0000-4000-8000-000000000001/')
      ) as string;
      files[`realms/alpha/journeys/bad/nodes/Username - ${uuid(2)}.json`] =
        files[inner];

      const [{ reads }] = await merged(files);

      expect(reads[0].error?.message).toContain('a node is not pushed twice');
      expect(reads[0].error?.message).toContain(inner);
    });

    describe('a name that the reader lists and that is not one name of a file or of a folder is the error of its folder, and the reader is never asked for it', () => {
      const INNER_FOLDER = `realms/alpha/journeys/ok/nodes/Decision - ${uuid(1)}`;
      const FILES = () =>
        filesOf({
          ok: pageJourneyOf('ok', 'PageNode'),
          other: journeyOf('other', { nodeId: uuid(10) }),
        });
      const FOLDER_NAMES = ['..', '.', 'a/b', 'a\\b', '', 'a\u0000b'];
      const FILE_NAMES = ['a/b.json', 'a\\b.json', 'a\u0000b.json'];
      const entry = (name: string, isDirectory: boolean): FileSetEntry => ({
        name,
        isDirectory,
      });
      /** A reader that lists one more entry in a folder, and counts what it is asked for. */
      const readerWith = (folder: string, extra: FileSetEntry) => {
        const { reader: inner, asked } = countingReader(FILES());
        const reader: FileSetReader = {
          listDirectory: async (path) => [
            ...((await inner.listDirectory(path)) ?? []),
            ...(path === folder ? [extra] : []),
          ],
          readFile: inner.readFile,
        };
        return { reader, asked };
      };
      const baseline = async () => {
        const { reader, asked } = countingReader(FILES());
        await mergeJourneys({ reader, realm: 'alpha', state: newState() });
        return asked;
      };
      const listing = async (
        folder: string,
        extra: FileSetEntry,
        kept: string[],
        message: string
      ) => {
        const clean = await baseline();
        const { reader, asked } = readerWith(folder, extra);

        const [{ reads }] = await mergeJourneys({
          reader,
          realm: 'alpha',
          state: newState(),
        });

        const refused = reads.filter(({ error }) => error);
        expect(refused).toHaveLength(1);
        expect(refused[0].error?.message).toContain(message);
        // a control character of a listed name is written as an escape in the id, never as the character
        expect(refused[0].id).not.toMatch(/\p{Cc}/u);
        expect(reads.filter(({ error }) => !error).map(({ id }) => id)).toEqual(
          kept
        );
        // the reader was asked for nothing that a clean listing would not have made it read or list
        expect(asked.read.every((path) => clean.read.includes(path))).toBe(
          true
        );
        expect(asked.listed.every((path) => clean.listed.includes(path))).toBe(
          true
        );
      };

      it.each([
        ...FOLDER_NAMES.map(
          (name): [string, string, FileSetEntry, string[]] => [
            'a folder of the journeys',
            'realms/alpha/journeys',
            entry(name, true),
            ['ok', 'other'],
          ]
        ),
        ...FILE_NAMES.map((name): [string, string, FileSetEntry, string[]] => [
          'a file of the nodes',
          'realms/alpha/journeys/ok/nodes',
          entry(name, false),
          ['other'],
        ]),
        ...FOLDER_NAMES.map(
          (name): [string, string, FileSetEntry, string[]] => [
            'a folder of the nodes',
            'realms/alpha/journeys/ok/nodes',
            entry(name, true),
            ['other'],
          ]
        ),
        ...FILE_NAMES.map((name): [string, string, FileSetEntry, string[]] => [
          'a file of the folder of the inner nodes',
          INNER_FOLDER,
          entry(name, false),
          ['other'],
        ]),
      ])('lists %s: %j', async (_label, folder, extra, kept) => {
        await listing(
          folder,
          extra,
          kept,
          'whose name is not one name of a file'
        );
      });

      // a name that is one name by its characters, and that is not text or is too long for a file name: the path of the file is refused
      it.each(
        ['a\uD800b', 'x'.repeat(300)].flatMap(
          (name): [string, string, FileSetEntry, string[]][] => [
            [
              'a folder of the journeys',
              'realms/alpha/journeys',
              entry(name, true),
              ['ok', 'other'],
            ],
            [
              'a file of the nodes',
              'realms/alpha/journeys/ok/nodes',
              entry(`${name}.json`, false),
              ['other'],
            ],
          ]
        )
      )(
        'lists %s: a name that makes no path inside a file set',
        async (_label, folder, extra, kept) => {
          await listing(folder, extra, kept, 'is not a path inside a file set');
        }
      );

      it('names the folder of a listed name that holds a control character in the outcome of a push with the character written as an escape', async () => {
        const tenant = pushTenant();
        const { reader } = readerWith(
          'realms/alpha/journeys',
          entry('a\u001b[31mb\u0000c', true)
        );

        const outcomes = await pushJourneys({
          reader,
          realm: 'alpha',
          state: tenant.state,
        });

        const name = 'a\\u001b[31mb\\u0000c';
        expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
          [`realms/alpha/journeys/${name}/${name}.json`, true],
          ['alpha/ok', false],
          ['alpha/other', false],
        ]);
      });
    });

    it('with a file that is not JSON by its name: it is left out, as a file of another kind is', async () => {
      const files = {
        ...filesOf({ ok: journeyOf('ok') }),
        'realms/alpha/journeys/ok/nodes/notes.txt': 'x',
        'realms/alpha/journeys/ok/ok.txt': 'x',
      };

      const [{ reads }] = await merged(files);

      expect(reads.map(({ error }) => error)).toEqual([undefined]);
    });
  });

  it.each([
    ['one id', 'same', 'same', {}],
    ['two ids that differ only in case', 'Same', 'same', {}],
    [
      'one id, and an error on Object.prototype',
      'same',
      'same',
      { error: new Error('invented') },
    ],
    [
      'two ids that differ only in case, and a journey on Object.prototype',
      'Same',
      'same',
      { journey: { tree: { _id: 'invented' } } },
    ],
  ])(
    'refuses the journey of a later folder that has %s: the first keeps its place, and the error names its path',
    async (_label, first, second, polluted) => {
      const files = filesOf({ a: journeyOf('a'), b: journeyOf('b') });
      files['realms/alpha/journeys/a/a.json'] = text({
        ...JSON.parse(files['realms/alpha/journeys/a/a.json']),
        _id: first,
      });
      files['realms/alpha/journeys/b/b.json'] = text({
        ...JSON.parse(files['realms/alpha/journeys/b/b.json']),
        _id: second,
      });

      const [{ reads }] = await withPollutedPrototype(polluted, () =>
        merged(files)
      );

      expect(reads.map(({ id }) => id)).toEqual([
        first,
        'realms/alpha/journeys/b/b.json',
      ]);
      expect(reads[1].error?.message).toContain(
        'realms/alpha/journeys/a/a.json'
      );
      expect(reads[1].error?.message).not.toContain(second);
    }
  );

  it('gives a realm folder that holds no folder of journeys no result for a journey, and reads nothing for a realm that was not asked for', async () => {
    const files = { ...goldenFiles(), 'realms/zion/other/x.json': '{}' };
    const { reader, asked } = countingReader(files);

    const result = await mergeJourneys({
      reader,
      realm: 'bravo',
      state: newState(),
    });

    expect(result.map(({ realm, reads }) => [realm, reads.length])).toEqual([
      ['bravo', 1],
    ]);
    expect(asked.listed.every((path) => path.startsWith('realms/bravo'))).toBe(
      true
    );
    expect(asked.read.every((path) => path.startsWith('realms/bravo/'))).toBe(
      true
    );
    expect(asked.listed).not.toContain('realms');
    expect(
      (await merged(files)).find(({ realm }) => realm === 'zion')?.reads
    ).toEqual([]);
  });

  it('is an error of the realm, and not of the others, when the reader cannot list the folder of its journeys', async () => {
    const inner = readerOf(goldenFiles());
    const reader = {
      ...inner,
      listDirectory: async (path: string) => {
        if (path === 'realms/alpha/journeys') throw new Error(CALLER_SECRET);
        return inner.listDirectory(path);
      },
      readFile: inner.readFile,
    };

    const result = await mergeJourneys({ reader, state: newState() });

    expect(
      result.map(({ realm, error, reads }) => [
        realm,
        error?.message,
        reads.length,
      ])
    ).toEqual([
      ['alpha', 'Error reading the files of the realm alpha', 0],
      ['bravo', undefined, 1],
    ]);
  });

  it('reads a realm named __proto__ like any other', async () => {
    const files = filesOf({ ok: journeyOf('ok') }, '__proto__');

    const [only] = await merged(files, '__proto__');

    expect(only.reads.map(({ id }) => id)).toEqual(['ok']);
  });

  it.each(BAD_REALMS)(
    'refuses the realm %j, which is not a name, and asks the reader for nothing',
    async (realm) => {
      const { reader, asked } = countingReader(
        filesOf({ ok: journeyOf('ok') })
      );

      const [bad] = await mergeJourneys({ reader, realm, state: newState() });

      expect(bad).toMatchObject({ realm, reads: [] });
      expect(bad.error).toBeInstanceOf(FrodoError);
      expect(bad.realmFolder).toBeUndefined();
      expect(asked.read).toEqual([]);
    }
  );

  it('reads the members that a file holds itself: a member of Object.prototype gives a file no id', async () => {
    const files = filesOf({
      bad: journeyOf('bad', { nodeId: uuid(3) }),
      worse: journeyOf('worse', { nodeId: uuid(4) }),
      ok: journeyOf('ok'),
    });
    const [node, tree] = [
      'worse/nodes/Decision - ' + uuid(4) + '.json',
      'bad/bad.json',
    ].map((path) => `realms/alpha/journeys/${path}`);
    files[node] = text(without(JSON.parse(files[node]), '_id'));
    files[tree] = text(without(JSON.parse(files[tree]), '_id'));

    const [{ reads }] = await withPollutedPrototype({ _id: 'polluted' }, () =>
      merged(files)
    );

    expect(reads.map(({ id, error }) => [id, Boolean(error)])).toEqual([
      [tree, true],
      ['ok', false],
      ['realms/alpha/journeys/worse/worse.json', true],
    ]);
    expect(Object.hasOwn(Object.prototype, '_id')).toBe(false);
  });

  it.each(['__proto__', 'constructor', 'toString'])(
    'keeps a journey whose id is %j and a node whose id is, as maps that hold them as their own members',
    async (id) => {
      const files = filesOf({ [id]: journeyOf(id, { nodeId: id }) });

      const [{ reads }] = await merged(files);

      expect(reads[0].id).toBe(id);
      expect(Object.keys(reads[0].journey?.nodes ?? {})).toEqual([id]);
      expect(Object.getPrototypeOf(reads[0].journey?.nodes)).toBeNull();
      expect(Object.getPrototypeOf(reads[0].journey?.innerNodes)).toBeNull();
    }
  );

  describe('hostile answers of a reader are an error of the realm or of the folder, never a rejection, and the other realm and the other folders are read', () => {
    const files = goldenFiles();
    const inner = readerOf(files);
    const TREE = 'realms/alpha/journeys/Login/Login.json';
    const readerAnswering = (
      path: string,
      listing?: () => unknown,
      content?: () => unknown
    ): FileSetReader => ({
      listDirectory: async (asked) =>
        asked === path && listing
          ? (listing() as never)
          : inner.listDirectory(asked),
      readFile: async (asked) =>
        asked === path && content
          ? (content() as never)
          : inner.readFile(asked),
    });
    const entryWith = (member: 'name' | 'isDirectory') =>
      Object.defineProperty({ name: 'Login', isDirectory: true }, member, {
        enumerable: true,
        get() {
          throw new Error(CALLER_SECRET);
        },
      });

    it.each([
      ['a revoked Proxy as the list of the folder', () => revoked([])],
      ['an entry that is a revoked Proxy', () => [revoked({})]],
      [
        'an entry whose name is a getter that throws',
        () => [entryWith('name')],
      ],
      [
        'an entry that says it is a folder with a getter that throws',
        () => [entryWith('isDirectory')],
      ],
    ])(
      '%s: the realm has the error, and the other realm is read',
      async (_label, listing) => {
        const reader = readerAnswering('realms/alpha/journeys', listing);

        const result = await mergeJourneys({ reader, state: newState() });

        expect(
          result.map(({ realm, error, reads }) => [
            realm,
            Boolean(error),
            reads.length,
          ])
        ).toEqual([
          ['alpha', true, 0],
          ['bravo', false, 1],
        ]);
      }
    );

    it.each([
      ['a revoked Proxy as the text of the file of a tree', () => revoked({})],
      ['a number as the text', () => 5],
      ['an object as the text', () => ({ toString: () => '{}' })],
    ])(
      '%s: the folder has the error, and the other folders are read',
      async (_label, content) => {
        const reader = readerAnswering(TREE, undefined, content);

        const [alpha] = await mergeJourneys({
          reader,
          realm: 'alpha',
          state: newState(),
        });

        expect(
          alpha.reads.map(({ id, error }) => [id, Boolean(error)])
        ).toEqual([
          [TREE, true],
          ['Progressive Profiling', false],
        ]);
      }
    );
  });

  it('rejects with an error that holds no request when the reader cannot list the folder of the realms', async () => {
    const failed = Object.assign(new Error('the store is down'), {
      config: { headers: { Authorization: 'Bearer canary' } },
    });
    const reader = {
      listDirectory: async () => {
        throw failed;
      },
      readFile: async () => undefined,
    };

    const rejection = await mergeJourneys({ reader, state: newState() }).catch(
      (error) => error
    );

    expect(rejection).toBeInstanceOf(Error);
    expect(rejection.message).toBe('the store is down');
    expect(reachableTextOf(rejection)).not.toContain('canary');
  });

  it('gives an error that holds no request for the folder whose list of nodes the reader cannot read, and reads the other folders', async () => {
    const files = goldenFiles();
    const inner = readerOf(files);
    const failed = Object.assign(new Error('the store is down'), {
      config: { headers: { Authorization: 'Bearer canary' } },
      request: { body: 'canary' },
    });
    const reader = {
      listDirectory: async (path: string) => {
        if (path === 'realms/alpha/journeys/Login/nodes') throw failed;
        return inner.listDirectory(path);
      },
      readFile: inner.readFile,
    };

    const [alpha] = await mergeJourneys({
      reader,
      realm: 'alpha',
      state: newState(),
    });

    expect(alpha.reads.map(({ id, error }) => [id, error?.message])).toEqual([
      ['realms/alpha/journeys/Login/Login.json', 'the store is down'],
      ['Progressive Profiling', undefined],
    ]);
    expect(reachableTextOf(alpha.reads[0].error)).not.toContain('canary');
  });
});

describe('the push', () => {
  /** The files of journeys that each have a node of their own, so that the write of one node does not stand for another journey. */
  const several = (...ids: string[]) =>
    filesOf(
      Object.fromEntries(
        ids.map((id, n) => [id, journeyOf(id, { nodeId: uuid(10 + n) })])
      )
    );
  const push = (
    tenant: RoutedTenant,
    files: Record<string, string>,
    realm?: string
  ) => pushJourneys({ reader: readerOf(files), realm, state: tenant.state });
  const outcomesOf = (outcomes: PushOutcome[]) =>
    outcomes.map(({ id, error }) => [id, Boolean(error)]);

  it('writes the nodes of a journey before its tree, a node of a page node before the page node, and asks the tenant for the installed journeys once for the realm', async () => {
    const tenant = pushTenant();

    const outcomes = await push(
      tenant,
      filesOf({ Page: pageJourneyOf('Page', 'PageNode') }),
      'alpha'
    );

    expect(outcomesOf(outcomes)).toEqual([['alpha/Page', false]]);
    expect(tenant.seen()).toEqual([
      LIST('alpha'),
      PUT_NODE('alpha', 'ValidatedUsernameNode', uuid(2)),
      PUT_NODE('alpha', 'PageNode', uuid(1)),
      PUT_TREE('alpha', 'Page'),
    ]);
  });

  it('reads a ${ that a file holds escaped as the text it was, in what it sends', async () => {
    const tenant = pushTenant();
    const journey = journeyOf('Plain', {
      tree: { description: 'Hello ${name}' },
    });

    await push(tenant, filesOf({ Plain: journey }), 'alpha');

    const body = writes(tenant).find(({ path }) =>
      path.endsWith('/trees/Plain')
    )?.body as Entity;
    expect(body.description).toBe('Hello ${name}');
    expect(body.nodes).toEqual(journey.tree.nodes);
  });

  it.each(BAD_REALMS)(
    'sends nothing for the realm %j, which is not a name, and says so in an outcome of its own',
    async (realm) => {
      const tenant = pushTenant();

      const outcomes = await push(tenant, several('a'), realm);

      expect(outcomes.map(({ id, error }) => [id, Boolean(error)])).toEqual([
        [realm, true],
      ]);
      expect(tenant.seen()).toEqual([]);
    }
  );

  it('sends nothing, and gives no outcome, for a file set that has no realm, and for a realm folder that holds no folder of a journey', async () => {
    const tenant = pushTenant();

    expect(await push(tenant, {})).toEqual([]);
    expect(await push(tenant, { 'realms/zion/other/x.json': '{}' })).toEqual(
      []
    );

    expect(tenant.seen()).toEqual([]);
  });

  it('puts the realm that the state had back', async () => {
    const tenant = pushTenant();
    tenant.state.setRealm('bravo');

    await push(tenant, several('a'), 'alpha');

    expect(tenant.state.getRealm()).toBe('bravo');
  });

  it('never pushes the root realm of a Cloud deployment, and pushes it on ForgeOps', async () => {
    const files = filesOf({ ok: journeyOf('ok') }, 'root');
    const cloud = pushTenant({});
    const forgeops = pushTenant({ '/': [] }, {}, { deployment: 'forgeops' });

    expect(await push(cloud, files)).toEqual([]);
    const outcomes = await push(forgeops, files);

    expect(cloud.seen()).toEqual([]);
    expect(outcomesOf(outcomes)).toEqual([['root/ok', false]]);
    expect(forgeops.seen()).toContain(PUT_TREE('/', 'ok'));
  });

  it('is the error of the folder, with its path as the id, when a file cannot be used: nothing of it is sent, and the other journeys are written', async () => {
    const tenant = pushTenant();
    const files = {
      ...several('a', 'b'),
      'realms/alpha/journeys/a/a.json': '{ not json',
    };

    const outcomes = await push(tenant, files, 'alpha');

    expect(outcomesOf(outcomes)).toEqual([
      ['realms/alpha/journeys/a/a.json', true],
      ['alpha/b', false],
    ]);
    expect(writeLines(tenant).some((line) => line.endsWith('/trees/a'))).toBe(
      false
    );
  });

  it('is the error of the second journey, with the path of the first, when two folders hold one id or two ids that differ only in case', async () => {
    const tenant = pushTenant();
    const files = several('a', 'b');
    files['realms/alpha/journeys/b/b.json'] = text({
      ...JSON.parse(files['realms/alpha/journeys/b/b.json']),
      _id: 'A',
    });

    const outcomes = await push(tenant, files, 'alpha');

    expect(outcomesOf(outcomes)).toEqual([
      ['alpha/a', false],
      ['realms/alpha/journeys/b/b.json', true],
    ]);
    expect(everythingOf(outcomes[1].error)).toContain(
      'realms/alpha/journeys/a/a.json'
    );
    expect(
      writeLines(tenant).filter((line) => line.includes('/trees/'))
    ).toEqual([PUT_TREE('alpha', 'a')]);
  });

  describe('the validation of the import', () => {
    it('is the error of the journey that does not validate, with the validation errors of the import in its cause: nothing of it is written, and the others are', async () => {
      const tenant = pushTenant();
      const files = several('bad', 'ok');
      const treePath = 'realms/alpha/journeys/bad/bad.json';
      const tree = JSON.parse(files[treePath]);
      tree.nodes[uuid(10)].connections = { true: 'nowhere', false: 'nowhere' };
      files[treePath] = text(tree);

      const outcomes = await push(tenant, files, 'alpha');

      expect(outcomesOf(outcomes)).toEqual([
        ['alpha/bad', true],
        ['alpha/ok', false],
      ]);
      expect(outcomes[0].error?.message).toBe('Error processing alpha/bad');
      expect(everythingOf(outcomes[0].error)).toContain(
        '[MISSING_CONNECTION_TARGET]'
      );
      expect(
        writeLines(tenant).filter((line) => line.includes('/bad'))
      ).toEqual([]);
      expect(writeLines(tenant)).toContain(PUT_TREE('alpha', 'ok'));
    });

    it('is the error of a journey that needs a journey that is neither in the files nor installed, and the journey that is installed is not needed to be in the files', async () => {
      const files = filesOf({
        needs: journeyOf('needs', { calls: 'Installed' }),
        missing: journeyOf('missing', { calls: 'Nowhere', nodeId: uuid(2) }),
      });

      const tenant = pushTenant({ alpha: ['Installed'], bravo: [] });
      const outcomes = await push(tenant, files, 'alpha');

      expect(outcomesOf(outcomes)).toEqual([
        ['alpha/missing', true],
        ['alpha/needs', false],
      ]);
      expect(everythingOf(outcomes[0].error)).toContain('requires Nowhere');
    });

    it('writes the journey that is needed before the journey that needs it, whatever the order of the folders and of the files, and a journey that needs one that could not be written is not written', async () => {
      const files = filesOf({
        a: journeyOf('a', { calls: 'z', nodeId: uuid(1) }),
        z: journeyOf('z', { nodeId: uuid(2) }),
      });
      const tenant = pushTenant(
        { alpha: [] },
        { [PUT_NODE('alpha', 'DataStoreDecisionNode', uuid(2))]: failing(500) }
      );

      const outcomes = await push(tenant, files, 'alpha');

      expect(outcomesOf(outcomes)).toEqual([
        ['alpha/a', true],
        ['alpha/z', true],
      ]);
      expect(everythingOf(outcomes[0].error)).toContain(
        'which could not be imported'
      );
      expect(
        writeLines(tenant).filter((line) => line.includes('/trees/'))
      ).toEqual([]);
    });
  });

  describe('a write that fails', () => {
    it('is the error of its journey, and the others are written: no request, no token and no body is in what a caller can reach', async () => {
      const tenant = pushTenant(
        { alpha: [] },
        {
          [PUT_NODE('alpha', 'DataStoreDecisionNode', uuid(10))]: {
            status: 500,
            data: { message: CALLER_SECRET },
          },
        }
      );

      const outcomes = await push(tenant, several('a', 'b', 'c'), 'alpha');

      expect(outcomesOf(outcomes)).toEqual([
        ['alpha/a', true],
        ['alpha/b', false],
        ['alpha/c', false],
      ]);
      expect(outcomes[0].error?.message).toBe('Error processing alpha/a');
      // the error of the import for that journey is the cause, and not a sentence of the push
      expect(everythingOf(outcomes[0].error)).toContain(
        'Error importing the alpha realm journey a'
      );
      const shown = reachableTextOf(outcomes);
      expect(shown).not.toContain('Bearer ');
      expect(shown).not.toContain('sample-bearer-token');
      expect(writeLines(tenant)).toContain(PUT_TREE('alpha', 'c'));
    });

    it('is the error of every journey of the realm when the tenant cannot list the installed journeys, and the other realm is written', async () => {
      const tenant = pushTenant(
        { alpha: [], bravo: [] },
        { [LIST('alpha')]: failing(500) }
      );
      const files = {
        ...filesOf({ a: journeyOf('a') }, 'alpha'),
        ...filesOf({ b: journeyOf('b') }, 'bravo'),
      };

      const outcomes = await push(tenant, files);

      expect(outcomesOf(outcomes)).toEqual([
        ['alpha/a', true],
        ['bravo/b', false],
      ]);
      // the cause is the failed list, and not that the import did not report the journey
      expect(everythingOf(outcomes[0].error)).toContain('500');
      expect(everythingOf(outcomes[0].error)).not.toContain(
        'The journey was not reported as imported.'
      );
      expect(reachableTextOf(outcomes)).not.toContain('Bearer ');
    });

    it('is the error of a journey that the tenant answers with no tree: the import did not report it, and it is not a success', async () => {
      const tenant = pushTenant(
        { alpha: [] },
        { [PUT_TREE('alpha', 'a')]: { data: {} } }
      );

      const outcomes = await push(tenant, several('a', 'b'), 'alpha');

      expect(outcomesOf(outcomes)).toEqual([
        ['alpha/a', true],
        ['alpha/b', false],
      ]);
      expect(everythingOf(outcomes[0].error)).toContain(
        'The journey was not reported as imported.'
      );
    });

    it('reads the answer of the tenant as data: an _id that only Object.prototype holds is no journey that the tenant reported', async () => {
      const tenant = pushTenant(
        { alpha: [] },
        { [PUT_TREE('alpha', 'a')]: { data: {} } }
      );

      const outcomes = await withPollutedPrototype({ _id: 'a' }, () =>
        push(tenant, several('a', 'b'), 'alpha')
      );

      expect(outcomesOf(outcomes)).toEqual([
        ['alpha/a', true],
        ['alpha/b', false],
      ]);
      expect(everythingOf(outcomes[0].error)).toContain(
        'The journey was not reported as imported.'
      );
      expect(Object.hasOwn(Object.prototype, '_id')).toBe(false);
    });
  });

  describe('the check of the ESVs that a journey names', () => {
    const SCOPE = 'fr:am:* fr:idm:* fr:idc:esv:read';
    const named = (): Record<string, string> => {
      const files = several('named', 'plain');
      const path = `realms/alpha/journeys/named/nodes/Decision - ${uuid(10)}.json`;
      files[path] = text({
        ...JSON.parse(files[path]),
        note: '&{esv.example.name}',
      });
      return files;
    };

    it('refuses the journey that names an ESV that the tenant does not hold, in a node, and writes the other journeys', async () => {
      const tenant = pushTenant({ alpha: [] }, esvListRoutes([]), {
        scope: SCOPE,
      });

      const outcomes = await push(tenant, named(), 'alpha');

      expect(outcomesOf(outcomes)).toEqual([
        ['alpha/named', true],
        ['alpha/plain', false],
      ]);
      expect(
        chainOf(outcomes[0].error).some(
          (error) => (error as FrodoError).code === 'ESV_PLACEHOLDER_UNRESOLVED'
        )
      ).toBe(true);
      expect(
        writeLines(tenant).filter((line) => line.includes('/named'))
      ).toEqual([]);
      expect(writeLines(tenant)).toContain(PUT_TREE('alpha', 'plain'));
    });

    it.each(['PageNode', 'CustomPageNode'])(
      'refuses the journey that names an ESV that the tenant does not hold in an inner node of a %s, and writes the other journeys',
      async (type) => {
        const tenant = pushTenant({ alpha: [] }, esvListRoutes([]), {
          scope: SCOPE,
        });
        const files = filesOf({
          Page: pageJourneyOf('Page', type),
          plain: journeyOf('plain', { nodeId: uuid(10) }),
        });
        const inner = `realms/alpha/journeys/Page/nodes/Decision - ${uuid(1)}/Username - ${uuid(2)}.json`;
        files[inner] = text({
          ...JSON.parse(files[inner]),
          note: '&{esv.example.name}',
        });

        const outcomes = await push(tenant, files, 'alpha');

        expect(outcomesOf(outcomes)).toEqual([
          ['alpha/Page', true],
          ['alpha/plain', false],
        ]);
        expect(
          chainOf(outcomes[0].error).some(
            (error) =>
              (error as FrodoError).code === 'ESV_PLACEHOLDER_UNRESOLVED'
          )
        ).toBe(true);
        expect(
          writeLines(tenant).filter(
            (line) => line.includes('/Page') || line.includes(uuid(2))
          )
        ).toEqual([]);
        expect(writeLines(tenant)).toContain(PUT_TREE('alpha', 'plain'));
      }
    );

    it('refuses it in the tree as well', async () => {
      const tenant = pushTenant({ alpha: [] }, esvListRoutes([]), {
        scope: SCOPE,
      });
      const files = several('named', 'plain');
      const path = 'realms/alpha/journeys/named/named.json';
      files[path] = text({
        ...JSON.parse(files[path]),
        description: 'x &{esv.example.name} y',
      });

      const outcomes = await push(tenant, files, 'alpha');

      expect(outcomesOf(outcomes)).toEqual([
        ['alpha/named', true],
        ['alpha/plain', false],
      ]);
    });

    it.each([
      ['the tenant holds the ESV', ['esv-example-name'], false],
      ['the state allows an ESV that is not resolved', [], true],
    ])('writes them all when %s', async (_label, held, allow) => {
      const tenant = pushTenant({ alpha: [] }, esvListRoutes(held), {
        scope: SCOPE,
      });
      tenant.state.setAllowUnresolvedEsvPlaceholders(allow);

      const outcomes = await push(tenant, named(), 'alpha');

      expect(outcomesOf(outcomes)).toEqual([
        ['alpha/named', false],
        ['alpha/plain', false],
      ]);
    });

    it('asks for no ESV when no journey names one', async () => {
      const tenant = pushTenant({ alpha: [] }, esvListRoutes([]), {
        scope: SCOPE,
      });

      await push(tenant, several('plain'), 'alpha');

      expect(
        tenant.seen().filter((line) => line.includes('/environment/'))
      ).toEqual([]);
    });
  });

  describe('hostile files', () => {
    it.each(['__proto__', 'constructor', 'toString'])(
      'writes a journey whose id is %j as any other',
      async (id) => {
        const tenant = pushTenant();

        const outcomes = await push(
          tenant,
          filesOf({ [id]: journeyOf(id, { nodeId: uuid(5) }) }),
          'alpha'
        );

        expect(outcomesOf(outcomes)).toEqual([[`alpha/${id}`, false]]);
        expect(writeLines(tenant)).toContain(PUT_TREE('alpha', id));
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      }
    );

    it('sends no request at all for a realm whose every folder is refused', async () => {
      const tenant = pushTenant();
      const files = several('a', 'b');
      for (const id of ['a', 'b']) {
        const path = `realms/alpha/journeys/${id}/${id}.json`;
        files[path] = text(without(JSON.parse(files[path]), '_id'));
      }

      const outcomes = await push(tenant, files, 'alpha');

      expect(outcomesOf(outcomes)).toEqual([
        ['realms/alpha/journeys/a/a.json', true],
        ['realms/alpha/journeys/b/b.json', true],
      ]);
      expect(tenant.seen()).toEqual([]);
    });

    it.each([5, ['a'], { _id: 'a' }, true, null, ''])(
      'refuses a tree whose _id is %j, which is no text that is not empty, and writes the other journeys',
      async (id) => {
        const tenant = pushTenant();
        const files = several('a', 'b');
        const path = 'realms/alpha/journeys/a/a.json';
        files[path] = text({ ...JSON.parse(files[path]), _id: id });

        const outcomes = await push(tenant, files, 'alpha');

        expect(outcomesOf(outcomes)).toEqual([
          [path, true],
          ['alpha/b', false],
        ]);
        expect(writeLines(tenant)).not.toContain(PUT_TREE('alpha', 'a'));
      }
    );

    it.each([
      ['error', new Error('invented')],
      ['journey', { tree: { _id: 'invented' } }],
      ['realmFolder', 'invented'],
    ])(
      'reads what it left out of its own results as none: %s on Object.prototype is no error, journey or realm folder of a folder',
      async (member, value) => {
        const tenant = pushTenant();

        const outcomes = await withPollutedPrototype({ [member]: value }, () =>
          push(tenant, several('a', 'b'), 'alpha')
        );

        expect(outcomesOf(outcomes)).toEqual([
          ['alpha/a', false],
          ['alpha/b', false],
        ]);
        expect(writeLines(tenant)).toContain(PUT_TREE('alpha', 'a'));
        expect(writeLines(tenant)).toContain(PUT_TREE('alpha', 'b'));
        expect(Object.hasOwn(Object.prototype, member)).toBe(false);
      }
    );

    it.each([
      ['error', new Error('invented')],
      ['journey', { tree: { _id: 'invented' } }],
      ['realmFolder', 'invented'],
    ])(
      'names a folder that cannot be used by its path, and a realm that is not a name by its name, with %s on Object.prototype',
      async (member, value) => {
        const tenant = pushTenant();
        const files = several('a', 'b');
        const path = 'realms/alpha/journeys/a/a.json';
        files[path] = text(without(JSON.parse(files[path]), '_id'));

        const [broken, bad] = await withPollutedPrototype(
          { [member]: value },
          async () => [
            await push(tenant, files, 'alpha'),
            await push(tenant, files, '..'),
          ]
        );

        expect(outcomesOf(broken)).toEqual([
          [path, true],
          ['alpha/b', false],
        ]);
        expect(outcomesOf(bad)).toEqual([['..', true]]);
      }
    );

    it('reads a polluted Object.prototype as holding nothing of the files', async () => {
      const tenant = pushTenant();
      const files = several('a', 'b');
      const path = 'realms/alpha/journeys/a/a.json';
      files[path] = text(without(JSON.parse(files[path]), '_id'));

      const outcomes = await withPollutedPrototype(
        { _id: 'polluted', nodes: {}, script: 'x' },
        () => push(tenant, files, 'alpha')
      );

      expect(outcomesOf(outcomes)).toEqual([
        [path, true],
        ['alpha/b', false],
      ]);
      expect(writeLines(tenant).some((line) => line.includes('polluted'))).toBe(
        false
      );
    });
  });
});

describe('the words of the library', () => {
  it('name no option of a command line, in the code of the file set of the journeys or in what it says', () => {
    const source = readFileSync(
      fileURLToPath(new URL('./JourneyOps.ts', import.meta.url)),
      'utf8'
    );
    const section = source.slice(
      source.indexOf('// ── The journeys as a file set')
    );

    expect(section).not.toMatch(/(^|[\s'"`(])--?[a-z][\w-]*/m);
    expect(section).not.toMatch(/\bverbose\b/i);
    // the text of the facade methods, which sits above the section, goes into the generated help
    const facade = source.slice(
      source.indexOf('Pull the journeys of the realms as a file set'),
      source.indexOf('pushJourneys(\n    reader: FileSetReader')
    );
    expect(facade).toContain('realm folder');
    expect(facade).not.toMatch(/(^|[\s'"`(])--?[a-z][\w-]*/m);
    // the name of a command group of the command line is a name of the command line, in the code and in what it says
    expect(source).not.toMatch(/config-manager/i);
  });
});

describe('the pull of a node whose value a secret label replaces', () => {
  const STORE =
    '/am/json/realms/root/realms/alpha/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV';
  const MAPPINGS = `GET ${STORE}/mappings?_queryFilter=true`;
  const LABEL = 'am.authentication.nodes.captcha.zion.secret';
  /** The routes of the secret store of the realm, with the labels that it maps. */
  const mapped = (...labels: string[]): Record<string, Route> => ({
    [`GET ${STORE}`]: {
      data: {
        _id: 'ESV',
        _type: { _id: 'GoogleSecretManagerSecretStoreProvider' },
      },
    },
    [MAPPINGS]: {
      data: {
        result: labels.map((secretId) => ({ _id: secretId, secretId })),
        resultCount: labels.length,
      },
    },
  });
  const captcha = (members: Entity = {}): Entity => ({
    secretKey: 'sample-value',
    secretLabelIdentifier: 'zion',
    ...members,
  });
  /** A journey of one node of a type. */
  const journeyWithNode = (type: string, members: Entity): Entity => {
    const journey = journeyOf('Login', {
      node: {
        ...members,
        _type: { _id: type, name: type, collection: true },
      },
    });
    journey.tree.nodes[uuid(1)].nodeType = type;
    return journey;
  };
  const pullOf = async (
    journey: Entity,
    more: Record<string, Route | undefined> = {}
  ) => {
    const tenant = pullTenant({ alpha: { Login: journey } }, more);
    const result = await pullJourneys({
      realm: 'alpha',
      dependencies: [],
      state: tenant.state,
    });
    const nodes = result.fileSet.files
      .filter(({ path }) => path.includes('/nodes/'))
      .map(({ content }) => JSON.parse(content) as Entity);
    return { tenant, result, nodes };
  };
  const messagesOf = (result: PullResult) =>
    result.findings.map(({ message }) => message).join('\n');

  it('writes no value and no variable for it where the realm maps the label, and says so', async () => {
    const { result, nodes } = await pullOf(
      journeyWithNode('product-CaptchaNode', captcha()),
      mapped(LABEL)
    );

    expect(nodes[0]).not.toHaveProperty('secretKey');
    expect(nodes[0].secretLabelIdentifier).toBe('zion');
    expect(JSON.stringify(result.fileSet)).not.toContain('sample-value');
    expect(JSON.stringify(result.fileSet)).not.toContain('${');
    expect(messagesOf(result)).toContain(
      `The value of secretKey of the node ${uuid(1)} is not written: the secret label ${LABEL}, which the realm maps, supplies it`
    );
    expect(messagesOf(result)).not.toContain('sample-value');
  });

  it.each([
    ['maps no label', mapped()],
    ['maps the label of another node', mapped(`${LABEL}.other`)],
  ])('keeps the variable where the realm %s', async (_, routes) => {
    const { nodes } = await pullOf(
      journeyWithNode('product-CaptchaNode', captcha()),
      routes
    );

    expect(nodes[0].secretKey).toMatch(/^\$\{[A-Z0-9_]+\}$/);
  });

  it('keeps the variable and says so where the mappings cannot be read', async () => {
    const { result, nodes } = await pullOf(
      journeyWithNode('product-CaptchaNode', captcha()),
      { ...mapped(), [MAPPINGS]: failing(403) }
    );

    expect(nodes[0].secretKey).toMatch(/^\$\{[A-Z0-9_]+\}$/);
    expect(result.findings).toContainEqual({
      kind: 'notice',
      id: 'alpha',
      message:
        'the secret mappings of the realm could not be read (HTTP 403), so a value that a secret label may supply is written as a variable',
    });
  });

  it.each([
    ['no identifier', captcha({ secretLabelIdentifier: null })],
    [
      'no value, as the platform answers a password',
      captcha({ secretKey: null }),
    ],
  ])('reads no mappings for a node with %s', async (_, members) => {
    const { tenant } = await pullOf(
      journeyWithNode('product-CaptchaNode', members),
      mapped(LABEL)
    );

    expect(tenant.seen().filter((line) => line.includes('secrets'))).toEqual(
      []
    );
  });

  it('does it for a node inside a page node too, and reads the mappings of a realm once', async () => {
    const journey = journeyWithNode('PageNode', {
      nodes: [
        {
          _id: uuid(2),
          nodeType: 'SetPersistentCookieNode',
          displayName: 'Cookie',
        },
        { _id: uuid(3), nodeType: 'product-CaptchaNode', displayName: 'Bot' },
      ],
    });
    journey.innerNodes = {
      [uuid(2)]: nodeOf(uuid(2), 'SetPersistentCookieNode', {
        hmacSigningKey: 'sample-value',
        hmacSigningKeySecretLabelIdentifier: 'zion',
      }),
      [uuid(3)]: nodeOf(uuid(3), 'product-CaptchaNode', captcha()),
    };

    const { tenant, nodes } = await pullOf(
      journey,
      mapped(LABEL, 'am.authentication.nodes.persistentcookie.zion.signing')
    );

    expect(nodes.filter((node) => 'hmacSigningKey' in node)).toEqual([]);
    expect(nodes.filter((node) => 'secretKey' in node)).toEqual([]);
    expect(tenant.seen().filter((line) => line === MAPPINGS)).toHaveLength(1);
    // the export that was answered is not changed
    expect(journey.innerNodes[uuid(3)].secretKey).toBe('sample-value');
  });

  it('pushes the file that holds no value with no value', async () => {
    const { result } = await pullOf(
      journeyWithNode('product-CaptchaNode', captcha()),
      mapped(LABEL)
    );
    const tenant = pushTenant({ alpha: [] });

    const outcomes = await pushJourneys({
      reader: readerOf(
        Object.fromEntries(
          result.fileSet.files.map(({ path, content }) => [path, content])
        )
      ),
      realm: 'alpha',
      dependencies: [],
      state: tenant.state,
    });

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    const [node] = writes(tenant)
      .filter(({ path }) => path.includes('/nodes/'))
      .map(({ body }) => body as Entity);
    expect(node.secretLabelIdentifier).toBe('zion');
    expect(node).not.toHaveProperty('secretKey');
  });
});
