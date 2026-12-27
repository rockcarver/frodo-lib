/**
 * Run tests
 *
 *        npm run test:only -- src/ops/JourneyOps.journeysDependencies
 *
 * The selection and the dependencies of the journeys as a file set (`pullJourneys`, `pushJourneys` and `mergeJourneys` in
 * `src/ops/JourneyOps.ts`, with their `select` and `dependencies` options). A selection names one journey by its id or its name, or
 * several by prefixes; the dependencies are the keys of the types whose objects a journey needs, `journeys` (the journeys that the
 * nodes of a journey call) and `scripts` (the scripts that its nodes name), and a pull and a push follow them from the journeys
 * that were selected. The scripts are written in the layout of the scripts, by the writer of the scripts (`splitScriptsConfig`),
 * and a push reads them back with its reader (`mergeScriptsConfig`).
 *
 * Hermetic: made-up journeys and scripts, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrodoLib } from '../lib/FrodoLib';
import {
  amRealm,
  REALMS_ROUTE,
  type Route,
  type RoutedTenant,
} from '../test/utils/AgentFamilyKit';
import {
  countingReader,
  esvListRoutes,
  everythingOf,
  readerOf as plainReaderOf,
  reachableTextOf,
  restoreAdapter,
  SCOPE_WITH_ESV_READ,
} from '../test/utils/FileSetTestKit';
import {
  CALLER_SECRET,
  hostileLists,
  revoked,
} from '../test/utils/HostileOptions';
import {
  HOSTILE_SELECTIONS,
  ODD_BUT_FINE_SELECTIONS,
} from '../test/utils/HostileSelections';
import {
  failing,
  FAILURE,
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
  type Entity,
} from '../test/utils/JourneysKit';
import { encode } from '../utils/Base64Utils';
import { type FileSetReader } from '../utils/FileSetUtils';
import { FrodoError } from './FrodoError';
import { httpStatusBelow } from './internal/FileSetEngine';
import {
  mergeJourneys,
  pullJourneys,
  pushJourneys,
  splitJourneys,
} from './JourneyOps';
import { type PullResult } from './OpsTypes';
import { pushScriptsConfig, splitScriptsConfig } from './ScriptOps';

afterEach(restoreAdapter);

/**
 * A reader over memory that fails a file that is asked for a fourth time. A walk of the journeys that does not end (a circle that is
 * not noticed) then fails the test that reaches it, where it would never return.
 * @param {Record<string, string>} files the text of each file, by path
 * @returns {FileSetReader} the reader
 */
function readerOf(files: Record<string, string>): FileSetReader {
  const inner = plainReaderOf(files);
  const asked = new Map<string, number>();
  return {
    listDirectory: (path) => inner.listDirectory(path),
    readFile: (path) => {
      asked.set(path, (asked.get(path) ?? 0) + 1);
      if ((asked.get(path) as number) > 3) {
        throw new Error('the file was read again and again');
      }
      return inner.readFile(path);
    },
  };
}

// ── The scripts of the made-up world ────────────────────────────────────────────────────────────────────────────────────

const ZION = 'a1000000-0000-4000-8000-000000000001';
const TEMPLATE = 'a1000000-0000-4000-8000-000000000003';
const SCHLUESSEL = 'a1000000-0000-4000-8000-000000000005';
const GROOVY = 'a1000000-0000-4000-8000-000000000006';
const MATRIX = 'b2000000-0000-4000-8000-000000000001';

/** The text of the made-up scripts: a tab, a Windows line break and a character outside ASCII are part of what must stay. */
const TEXTS: Record<string, string> = {
  [ZION]: 'outcome = "true";\n',
  [TEMPLATE]: 'var a = `x`;\r\n\tvar b = 1;\n',
  [SCHLUESSEL]: '// Prüfung\noutcome = "false";\n',
  [GROOVY]: 'outcome = "true"\n',
  [MATRIX]: 'outcome = "matrix";\n',
};

/** A script as the tenant answers a read of it. */
function scriptOf(
  id: string,
  name: string,
  context: string,
  language = 'JAVASCRIPT'
): Entity {
  return {
    _id: id,
    name,
    description: '',
    default: false,
    script: encode(TEXTS[id]),
    language,
    context,
    createdBy: 'id=neo,ou=user,dc=matrix',
    creationDate: 1700000000000,
    lastModifiedBy: 'id=neo,ou=user,dc=matrix',
    lastModifiedDate: 1700086400000,
    evaluatorVersion: '2.0',
    _rev: '1234',
  };
}

const SCRIPTS: Record<string, Entity[]> = {
  alpha: [
    scriptOf(ZION, 'Zion Decision', 'AUTHENTICATION_TREE_DECISION_NODE'),
    scriptOf(TEMPLATE, 'Template Literal', 'POLICY_CONDITION'),
    scriptOf(
      SCHLUESSEL,
      'Schlüssel Prüfung',
      'SOCIAL_IDP_PROFILE_TRANSFORMATION'
    ),
    scriptOf(GROOVY, 'Matrix Groovy', 'AUTHENTICATION_SERVER_SIDE', 'GROOVY'),
  ],
  bravo: [scriptOf(MATRIX, 'Matrix Default', 'AUTHENTICATION_SERVER_SIDE')],
};

const SCRIPT_URL = (realm: string, id: string) =>
  `${amRealm(realm)}/scripts/${id}`;
const GET_SCRIPT = (realm: string, id: string) =>
  `GET ${SCRIPT_URL(realm, id)}`;
const PUT_SCRIPT = (realm: string, id: string) =>
  `PUT ${SCRIPT_URL(realm, id)}`;

/** The answers of the reads of the scripts of the made-up world, one for each script. */
const scriptRoutes = (): Record<string, Route> =>
  Object.fromEntries(
    Object.entries(SCRIPTS).flatMap(([realm, scripts]) =>
      scripts.map((script): [string, Route] => [
        GET_SCRIPT(realm, script._id),
        { data: structuredClone(script) },
      ])
    )
  );

// ── The journeys of the made-up world ───────────────────────────────────────────────────────────────────────────────────

/** The number of the next node that a made-up journey has: every node of the world has a number of its own. */
let nextNode = 1;

/**
 * The export of a made-up journey whose nodes call the journeys given and name the scripts given, one node each, in that order
 * (then the nodes given).
 * @param {string} id the id of the journey
 * @param {object} members what the nodes are
 * @param {string[]} members.calls the ids of the journeys that the nodes call (an inner tree evaluator each)
 * @param {string[]} members.scripts the ids of the scripts that the nodes name (a scripted decision each)
 * @param {[string, Entity][]} members.more more nodes, by type and members
 * @returns {Entity} the export
 */
function journeyWith(
  id: string,
  {
    calls = [],
    scripts = [],
    more = [],
  }: { calls?: string[]; scripts?: string[]; more?: [string, Entity][] } = {}
): Entity {
  const members: [string, Entity][] = [
    ...calls.map((call): [string, Entity] => [
      'InnerTreeEvaluatorNode',
      { tree: call },
    ]),
    ...scripts.map((script): [string, Entity] => [
      'ScriptedDecisionNode',
      { script },
    ]),
    ...more,
  ];
  if (members.length === 0) members.push(['DataStoreDecisionNode', {}]);
  const journey = journeyOf(id);
  journey.nodes = {};
  journey.tree.nodes = {};
  // the tenant holds a node by its type and its id: the id of a node is its own in the whole realm
  const nodeIds = members.map(() => uuid(nextNode++));
  members.forEach(([type, extra], index) => {
    const nodeId = nodeIds[index];
    journey.nodes[nodeId] = nodeOf(nodeId, type, extra);
    journey.tree.nodes[nodeId] = {
      // the nodes are a chain, so that every node can be reached from the entry node
      connections: {
        true: index + 1 < members.length ? nodeIds[index + 1] : SUCCESS,
        false: FAILURE,
      },
      displayName: `Node ${index + 1}`,
      nodeType: type,
      x: index,
      y: 2,
    };
  });
  journey.tree.entryNodeId = nodeIds[0];
  return journey;
}

/**
 * The journeys of the realms of the made-up world. `Login` calls `Inner`, which calls `Deep`; `Login` and `Deep` name the same
 * script; `Other` and `Plain` are not called by any; `CycA` and `CycB` call each other.
 */
const WORLD = (): Record<string, Record<string, Entity>> => {
  nextNode = 1;
  return {
    alpha: {
      Login: journeyWith('Login', { calls: ['Inner'], scripts: [ZION] }),
      Inner: journeyWith('Inner', { calls: ['Deep'], scripts: [TEMPLATE] }),
      Deep: journeyWith('Deep', { scripts: [ZION] }),
      Other: journeyWith('Other', { scripts: [SCHLUESSEL] }),
      Plain: journeyWith('Plain'),
      CycA: journeyWith('CycA', { calls: ['CycB'] }),
      CycB: journeyWith('CycB', { calls: ['CycA'] }),
    },
    bravo: {
      Login: journeyWith('Login', { scripts: [MATRIX] }),
    },
  };
};

/**
 * A tenant that holds the journeys and the scripts of the world, or the journeys given. It fails a tree that is asked for a fourth
 * time, so that a walk of the journeys that does not end (a circle that is not noticed) fails the test that reaches it, where it
 * would never return.
 */
function pullTenant(
  realms: Record<string, Record<string, Entity>> = WORLD(),
  more: Record<string, Route | undefined> = {}
): RoutedTenant {
  const asked = new Map<string, number>();
  const limited = Object.fromEntries(
    Object.entries(realms).flatMap(([realm, journeys]) =>
      Object.entries(journeys).map(([id, journey]): [string, Route] => [
        GET_TREE(realm, id),
        () => {
          const key = `${realm}/${id}`;
          asked.set(key, (asked.get(key) ?? 0) + 1);
          return (asked.get(key) as number) > 3
            ? failing(500)
            : { data: structuredClone(journey.tree) };
        },
      ])
    )
  );
  return kitPullTenant(realms, { ...limited, ...scriptRoutes(), ...more });
}

const pathsOf = (result: PullResult): string[] =>
  result.fileSet.files.map(({ path }) => path);
const textOfFile = (result: PullResult, path: string): string =>
  result.fileSet.files.find((file) => file.path === path)?.content ?? '';
/** The folders of the journeys that a file set holds in a realm, in the order of their first file. */
const journeyFolders = (result: PullResult, realm = 'alpha'): string[] => [
  ...new Set(
    pathsOf(result)
      .filter((path) => path.startsWith(`realms/${realm}/journeys/`))
      .map((path) => path.split('/')[3])
  ),
];
/** The files of the scripts that a file set holds in a realm. */
const scriptFiles = (result: PullResult, realm = 'alpha'): string[] =>
  pathsOf(result).filter((path) => path.startsWith(`realms/${realm}/scripts/`));

const CONFIG = (realm: string, id: string) =>
  `realms/${realm}/scripts/scripts-config/${id}.json`;
const CONTENT = (realm: string, context: string, name: string) =>
  `realms/${realm}/scripts/scripts-content/${context}/${name}.js`;

/** The facade of a library, for a host of its own. */
const library = (n: number) =>
  FrodoLib({
    host: `https://openam-facade-journey-deps-${n}.example.com/am`,
    deploymentType: 'cloud',
  });

describe('a pull with a selection', () => {
  describe('with the dependencies that it has by default', () => {
    it('writes the journey that was named, the journeys that it needs, down to the last, and the scripts that those name, each once', async () => {
      const tenant = pullTenant();

      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Login' },
        state: tenant.state,
      });

      expect(result.findings).toEqual([]);
      expect(journeyFolders(result)).toEqual(['Deep', 'Inner', 'Login']);
      expect(scriptFiles(result)).toEqual([
        CONFIG('alpha', ZION),
        CONFIG('alpha', TEMPLATE),
        CONTENT('alpha', 'AUTHENTICATION_TREE_DECISION_NODE', 'Zion Decision'),
        CONTENT('alpha', 'POLICY_CONDITION', 'Template Literal'),
      ]);
      // the script that two journeys name is read once, and no list is read
      expect(
        tenant.seen().filter((line) => line === GET_SCRIPT('alpha', ZION))
      ).toHaveLength(1);
      expect(
        tenant
          .seen()
          .filter(
            (line) => line.startsWith('GET ') && line.includes('?_queryFilter')
          )
      ).toEqual([]);
    });

    it('is what the options say for the list of the two keys, and what the facade says when it is left out', async () => {
      const left = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Login' },
        state: pullTenant().state,
      });
      const named = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Login' },
        dependencies: ['journeys', 'scripts'],
        state: pullTenant().state,
      });
      const reversed = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Login' },
        dependencies: ['scripts', 'journeys', 'scripts'],
        state: pullTenant().state,
      });
      const undefinedList = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Login' },
        dependencies: undefined,
        state: pullTenant().state,
      });
      const tenant = pullTenant();
      const viaFacade = await library(1).authn.journey.pullJourneys('alpha', {
        id: 'Login',
      });

      expect(named).toEqual(left);
      expect(reversed).toEqual(left);
      expect(undefinedList).toEqual(left);
      expect(viaFacade).toEqual(left);
      expect(tenant.seen().length).toBeGreaterThan(0);
      expect(journeyFolders(left)).toEqual(['Deep', 'Inner', 'Login']);
    });

    it('owns no folder, whether the journey was found or not: a clean of an owned folder would remove the journeys that were not named', async () => {
      const found = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Login' },
        state: pullTenant().state,
      });
      const missing = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Nothing' },
        state: pullTenant().state,
      });

      expect(found.fileSet.ownedFolders).toEqual([]);
      expect(missing.fileSet.ownedFolders).toEqual([]);
    });
  });

  describe('with the dependencies given', () => {
    const pulled = async (dependencies: string[]) => {
      const tenant = pullTenant();
      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Login' },
        dependencies,
        state: tenant.state,
      });
      return { result, tenant };
    };

    it('writes the journey alone, and reads nothing else, for an empty list: the result that 5.0.0-77 gave for one journey', async () => {
      const { result, tenant } = await pulled([]);

      expect(result.findings).toEqual([]);
      expect(journeyFolders(result)).toEqual(['Login']);
      expect(scriptFiles(result)).toEqual([]);
      expect(
        tenant.seen().filter((line) => line.includes('/scripts/'))
      ).toEqual([]);
      expect(
        tenant
          .seen()
          .filter((line) =>
            line.startsWith(
              `GET ${amRealm('alpha')}/realm-config/authentication/authenticationtrees/trees/`
            )
          )
      ).toEqual([GET_TREE('alpha', 'Login')]);
    });

    it('is the same for the journeys alone: the journeys that it needs and no script', async () => {
      const { result, tenant } = await pulled(['journeys']);

      expect(journeyFolders(result)).toEqual(['Deep', 'Inner', 'Login']);
      expect(scriptFiles(result)).toEqual([]);
      expect(
        tenant.seen().filter((line) => line.includes('/scripts/'))
      ).toEqual([]);
    });

    it('writes the journey and the scripts that it names for the scripts alone, and not the journeys that it needs nor their scripts', async () => {
      const { result, tenant } = await pulled(['scripts']);

      expect(journeyFolders(result)).toEqual(['Login']);
      expect(scriptFiles(result)).toEqual([
        CONFIG('alpha', ZION),
        CONTENT('alpha', 'AUTHENTICATION_TREE_DECISION_NODE', 'Zion Decision'),
      ]);
      expect(tenant.seen()).not.toContain(GET_TREE('alpha', 'Inner'));
      expect(tenant.seen()).not.toContain(GET_SCRIPT('alpha', TEMPLATE));
    });
  });

  describe('by name and by prefixes', () => {
    it('takes the name of a journey for its id, and finds the same journey as the id', async () => {
      const byId = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Login' },
        state: pullTenant().state,
      });
      const tenant = pullTenant();
      const byName = await pullJourneys({
        realm: 'alpha',
        select: { name: 'Login' },
        state: tenant.state,
      });

      expect(byName).toEqual(byId);
      // a name is looked for in the list of the realm
      expect(tenant.seen()).toContain(LIST('alpha'));
    });

    it('does not take a name for a part of a name, or in another case', async () => {
      for (const name of ['Logi', 'login', 'Login ', 'ogin']) {
        const result = await pullJourneys({
          realm: 'alpha',
          select: { name },
          state: pullTenant().state,
        });

        expect(pathsOf(result)).toEqual([]);
        expect(result.findings).toHaveLength(1);
        expect(result.findings[0].kind).toBe('unreadable');
      }
    });

    it('writes every journey whose name starts with a prefix, with what they need, in one file set, and each journey once', async () => {
      const tenant = pullTenant();

      const result = await pullJourneys({
        realm: 'alpha',
        select: { prefixes: ['Cyc', 'Lo'] },
        state: tenant.state,
      });

      expect(result.findings).toEqual([]);
      expect(journeyFolders(result).sort()).toEqual([
        'CycA',
        'CycB',
        'Deep',
        'Inner',
        'Login',
      ]);
      for (const id of ['CycA', 'CycB', 'Login', 'Inner', 'Deep']) {
        expect(
          tenant.seen().filter((line) => line === GET_TREE('alpha', id))
        ).toHaveLength(1);
      }
    });

    it('reads the journeys in the ordinal order of their ids, and not in the order in which the realm lists them (which is the order of a locale)', async () => {
      // the list of the realm is sorted by the rules of a locale, in which `apple` comes before `Banana`: the order of the ids is by code point
      const tenant = pullTenant({
        alpha: {
          apple: journeyWith('apple'),
          Banana: journeyWith('Banana'),
          Cherry: journeyWith('Cherry'),
        },
      });

      const result = await pullJourneys({
        realm: 'alpha',
        select: { prefixes: ['apple', 'Banana', 'Cherry'] },
        dependencies: [],
        state: tenant.state,
      });

      const at = (id: string) => tenant.seen().indexOf(GET_TREE('alpha', id));
      expect(result.findings).toEqual([]);
      expect(at('Banana')).toBeGreaterThan(-1);
      expect(at('Banana')).toBeLessThan(at('Cherry'));
      expect(at('Cherry')).toBeLessThan(at('apple'));
    });

    it('reads the scripts that the journeys name in the order of their ids, and not in the order in which the nodes name them', async () => {
      const tenant = pullTenant({
        alpha: {
          Many: journeyWith('Many', { scripts: [SCHLUESSEL, ZION, TEMPLATE] }),
        },
      });

      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Many' },
        state: tenant.state,
      });

      const requested = tenant
        .seen()
        .filter((line) => line.startsWith(`GET ${amRealm('alpha')}/scripts/`));
      expect(result.findings).toEqual([]);
      expect(requested).toEqual([
        GET_SCRIPT('alpha', ZION),
        GET_SCRIPT('alpha', TEMPLATE),
        GET_SCRIPT('alpha', SCHLUESSEL),
      ]);
    });

    it('says in every realm that was read and has no such journey, once, and writes the journey of the realm that has it', async () => {
      const result = await pullJourneys({
        select: { id: 'Other' },
        state: pullTenant(WORLD(), {
          [GET_TREE('bravo', 'Other')]: failing(404),
        }).state,
      });

      expect(journeyFolders(result)).toEqual(['Other']);
      expect(journeyFolders(result, 'bravo')).toEqual([]);
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'bravo/Other',
          message: 'the realm has no object with this id',
        },
      ]);
    });
  });

  describe('a node that the tenant does not have', () => {
    it.each([
      ['an id', { id: 'Plain' }],
      ['a name', { name: 'Plain' }],
      ['nothing', undefined],
    ])(
      'is a finding of the journey that names the node, and no file for the journey, when the journey is selected by %s: the realm has the journey',
      async (_label, select) => {
        const journeys = WORLD();
        const [nodeId] = Object.keys(journeys.alpha.Plain.tree.nodes);
        const type = journeys.alpha.Plain.nodes[nodeId]._type._id;
        const tenant = pullTenant(journeys, {
          [GET_NODE('alpha', type, nodeId)]: failing(404),
        });

        const result = await pullJourneys({
          realm: 'alpha',
          ...(select === undefined ? {} : { select }),
          dependencies: [],
          state: tenant.state,
        });

        expect(
          result.findings.filter(({ id }) => id === 'alpha/Plain')
        ).toEqual([
          {
            kind: 'unreadable',
            id: 'alpha/Plain',
            message: `a node of the journey could not be read (HTTP 404): ${nodeId}`,
          },
        ]);
        expect(journeyFolders(result)).not.toContain('Plain');
      }
    );
  });

  describe('the nodes that call a journey', () => {
    it.each(['InnerTreeEvaluatorNode', 'BackChannelInitNode'])(
      'follows a %s to the journey that it names, and no other node that has a member `tree`',
      async (type) => {
        const journeys = {
          alpha: {
            Login: journeyWith('Login', {
              more: [
                [type, { tree: 'Inner' }],
                ['DataStoreDecisionNode', { tree: 'Other' }],
              ],
            }),
            Inner: journeyWith('Inner'),
            Other: journeyWith('Other'),
          },
        };

        const result = await pullJourneys({
          realm: 'alpha',
          select: { id: 'Login' },
          state: pullTenant(journeys).state,
        });

        expect(result.findings).toEqual([]);
        expect(journeyFolders(result)).toEqual(['Inner', 'Login']);
      }
    );
  });

  describe('where a journey is the end of a circle', () => {
    it('ends: a journey that two journeys call is read once, and so is each journey of a circle', async () => {
      // a tenant that fails a journey that is asked for a fourth time, so that a walk that does not end fails the test and does not hang it
      const asked: Record<string, number> = { CycA: 0, CycB: 0 };
      const answerOf =
        (id: string): Route =>
        () => {
          asked[id] += 1;
          return asked[id] > 3
            ? failing(500)
            : { data: structuredClone(WORLD().alpha[id].tree) };
        };
      const tenant = pullTenant(WORLD(), {
        [GET_TREE('alpha', 'CycA')]: answerOf('CycA'),
        [GET_TREE('alpha', 'CycB')]: answerOf('CycB'),
      });

      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'CycA' },
        state: tenant.state,
      });

      expect(asked).toEqual({ CycA: 1, CycB: 1 });
      expect(result.findings).toEqual([]);
      expect(journeyFolders(result).sort()).toEqual(['CycA', 'CycB']);
    });

    it('reads a journey that two journeys call once, and the script that it names once: a diamond', async () => {
      const tenant = pullTenant({
        alpha: {
          Top: journeyWith('Top', { calls: ['Left', 'Right'] }),
          Left: journeyWith('Left', { calls: ['Bottom'] }),
          Right: journeyWith('Right', { calls: ['Bottom'] }),
          Bottom: journeyWith('Bottom', { scripts: [ZION] }),
        },
      });

      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Top' },
        state: tenant.state,
      });

      expect(result.findings).toEqual([]);
      expect(journeyFolders(result).sort()).toEqual([
        'Bottom',
        'Left',
        'Right',
        'Top',
      ]);
      for (const id of ['Top', 'Left', 'Right', 'Bottom']) {
        expect(
          tenant.seen().filter((line) => line === GET_TREE('alpha', id))
        ).toHaveLength(1);
      }
      expect(
        tenant.seen().filter((line) => line === GET_SCRIPT('alpha', ZION))
      ).toHaveLength(1);
    });

    it('ends for a journey that leads into a circle that the selected journey is not part of: each journey of the circle is read once', async () => {
      const tenant = pullTenant({
        alpha: {
          Start: journeyWith('Start', { calls: ['Ring1'] }),
          Ring1: journeyWith('Ring1', { calls: ['Ring2'] }),
          Ring2: journeyWith('Ring2', { calls: ['Ring1'] }),
        },
      });

      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Start' },
        state: tenant.state,
      });

      expect(result.findings).toEqual([]);
      expect(journeyFolders(result).sort()).toEqual([
        'Ring1',
        'Ring2',
        'Start',
      ]);
      for (const id of ['Start', 'Ring1', 'Ring2']) {
        expect(
          tenant.seen().filter((line) => line === GET_TREE('alpha', id))
        ).toHaveLength(1);
      }
    });

    it('is no depth of calls: a chain of two hundred journeys is read, each once', async () => {
      const chain = Object.fromEntries(
        Array.from({ length: 200 }, (_unused, n) => [
          `C${n}`,
          journeyWith(`C${n}`, n < 199 ? { calls: [`C${n + 1}`] } : {}),
        ])
      );
      const tenant = pullTenant({ alpha: chain });

      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'C0' },
        state: tenant.state,
      });

      expect(result.findings).toEqual([]);
      expect(journeyFolders(result)).toHaveLength(200);
      expect(
        tenant
          .seen()
          .filter((line) => line.startsWith('GET ') && line.endsWith('/C199'))
      ).toHaveLength(1);
    });
  });
});

describe('a pull with the scripts that the journeys name', () => {
  it('writes the files that the pull of the scripts writes for the same scripts, byte for byte: one writer', async () => {
    const result = await pullJourneys({
      realm: 'alpha',
      select: { id: 'Login' },
      state: pullTenant().state,
    });

    const expected = splitScriptsConfig({
      scripts: { alpha: [SCRIPTS.alpha[0], SCRIPTS.alpha[1]] },
    });
    expect(
      result.fileSet.files.filter(({ path }) =>
        path.startsWith('realms/alpha/scripts/')
      )
    ).toEqual(expected.fileSet.files);
    expect(expected.fileSet.files).toHaveLength(4);
  });

  it('keeps the bytes of the text of a script: the tab, the Windows line break and the characters outside ASCII', async () => {
    const result = await pullJourneys({
      realm: 'alpha',
      select: { id: 'Inner' },
      state: pullTenant().state,
    });

    expect(
      textOfFile(
        result,
        CONTENT('alpha', 'POLICY_CONDITION', 'Template Literal')
      )
    ).toBe(TEXTS[TEMPLATE]);
    const other = await pullJourneys({
      realm: 'alpha',
      select: { id: 'Other' },
      state: pullTenant().state,
    });
    expect(
      textOfFile(
        other,
        CONTENT(
          'alpha',
          'SOCIAL_IDP_PROFILE_TRANSFORMATION',
          'Schlüssel Prüfung'
        )
      )
    ).toBe(TEXTS[SCHLUESSEL]);
  });

  it('reads each script once for the whole pull of a realm, whatever the number of the journeys that name it, and writes no folder of scripts as owned', async () => {
    const tenant = pullTenant();

    const result = await pullJourneys({ state: tenant.state });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([
      'realms/alpha/journeys',
      'realms/bravo/journeys',
    ]);
    expect(
      tenant
        .seen()
        .filter((line) => line.includes('/scripts/'))
        .sort()
    ).toEqual(
      [
        GET_SCRIPT('alpha', ZION),
        GET_SCRIPT('alpha', TEMPLATE),
        GET_SCRIPT('alpha', SCHLUESSEL),
        GET_SCRIPT('bravo', MATRIX),
      ].sort()
    );
    expect(scriptFiles(result, 'alpha')).toHaveLength(6);
    expect(scriptFiles(result, 'bravo')).toHaveLength(2);
  });

  it('reads the scripts of the realm that the journey is in, and no other', async () => {
    const tenant = pullTenant();

    const result = await pullJourneys({
      select: { id: 'Login' },
      state: tenant.state,
    });

    expect(scriptFiles(result, 'bravo')).toEqual([
      CONFIG('bravo', MATRIX),
      CONTENT('bravo', 'AUTHENTICATION_SERVER_SIDE', 'Matrix Default'),
    ]);
    expect(tenant.seen()).toContain(GET_SCRIPT('bravo', MATRIX));
    expect(tenant.seen()).not.toContain(GET_SCRIPT('alpha', MATRIX));
  });

  describe('what is no script that a journey needs', () => {
    it('reads no script for the empty script, for a node that does not use its script, or for a node of a type that has none', async () => {
      const journeys = {
        alpha: {
          Mixed: journeyWith('Mixed', {
            more: [
              ['ScriptedDecisionNode', { script: '[Empty]' }],
              ['DeviceMatchNode', { useScript: false, script: ZION }],
              ['DataStoreDecisionNode', { script: TEMPLATE }],
              ['ScriptedDecisionNode', {}],
              ['ScriptedDecisionNode', { script: 5 }],
            ],
          }),
        },
      };
      const tenant = pullTenant(journeys);

      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Mixed' },
        state: tenant.state,
      });

      expect(result.findings).toEqual([]);
      expect(
        tenant.seen().filter((line) => line.includes('/scripts/'))
      ).toEqual([]);
      expect(scriptFiles(result)).toEqual([]);
    });

    it('reads the script of a node that uses its script, and of a node inside a page node', async () => {
      const page = journeyWith('Page', {
        more: [['PageNode', { nodes: [] }]],
      });
      const [pageId] = Object.keys(page.nodes);
      const innerId = uuid(9000);
      page.innerNodes = {
        [innerId]: nodeOf(innerId, 'ScriptedDecisionNode', { script: ZION }),
      };
      page.nodes[pageId].nodes = [
        {
          _id: innerId,
          displayName: 'Inner',
          nodeType: 'ScriptedDecisionNode',
          nodeVersion: '1.0',
        },
      ];
      const device = journeyWith('Device', {
        more: [['DeviceMatchNode', { useScript: true, script: TEMPLATE }]],
      });
      const tenant = pullTenant({ alpha: { Page: page, Device: device } });

      const result = await pullJourneys({
        realm: 'alpha',
        state: tenant.state,
      });

      expect(result.findings).toEqual([]);
      expect(
        scriptFiles(result).filter((path) => path.endsWith('.json'))
      ).toEqual([CONFIG('alpha', ZION), CONFIG('alpha', TEMPLATE)]);
    });

    it('is written like any other script, whatever its language: the configuration, and the text in a `.groovy` file for a Groovy script', async () => {
      const journeys = {
        alpha: { Groovy: journeyWith('Groovy', { scripts: [GROOVY] }) },
      };

      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Groovy' },
        state: pullTenant(journeys).state,
      });

      expect(scriptFiles(result)).toEqual([
        CONFIG('alpha', GROOVY),
        'realms/alpha/scripts/scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.groovy',
      ]);
      expect(journeyFolders(result)).toEqual(['Groovy']);
      expect(result.findings).toEqual([]);
    });
  });

  describe('what cannot be read', () => {
    it('is a finding of the journey that another journey needs, with its status, and the others are still written', async () => {
      const tenant = pullTenant(WORLD(), {
        [GET_TREE('alpha', 'Inner')]: failing(500),
      });

      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Login' },
        state: tenant.state,
      });

      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'alpha/Inner',
          message:
            'the journey that another journey needs could not be read (HTTP 500)',
        },
      ]);
      expect(journeyFolders(result)).toEqual(['Login']);
      // its scripts are not read, and its inner journeys are not found, for the journey was not read
      expect(tenant.seen()).not.toContain(GET_SCRIPT('alpha', TEMPLATE));
      expect(tenant.seen()).not.toContain(GET_TREE('alpha', 'Deep'));
    });

    it('is a finding of the journey that does not exist, with its status, when a node names one', async () => {
      const journeys = {
        alpha: { Login: journeyWith('Login', { calls: ['Gone'] }) },
      };
      const tenant = pullTenant(journeys, {
        [GET_TREE('alpha', 'Gone')]: failing(404),
      });

      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Login' },
        state: tenant.state,
      });

      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'alpha/Gone',
          message:
            'the journey that another journey needs could not be read (HTTP 404)',
        },
      ]);
      expect(journeyFolders(result)).toEqual(['Login']);
    });

    it('says of the journey that was named, when it cannot be read, no more than the pull of every journey says', async () => {
      const tenant = pullTenant(WORLD(), {
        [GET_TREE('alpha', 'Login')]: failing(500),
      });

      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Login' },
        state: tenant.state,
      });

      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'alpha/Login',
          message: 'the journey could not be read (HTTP 500)',
        },
      ]);
      expect(pathsOf(result)).toEqual([]);
    });

    it('is a finding of the script, with its status, and the other scripts and the journeys are still written', async () => {
      const tenant = pullTenant(WORLD(), {
        [GET_SCRIPT('alpha', ZION)]: failing(500),
      });

      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Login' },
        state: tenant.state,
      });

      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: `alpha/${ZION}`,
          message: 'a script that a journey needs could not be read (HTTP 500)',
        },
      ]);
      expect(journeyFolders(result)).toEqual(['Deep', 'Inner', 'Login']);
      expect(scriptFiles(result)).toEqual([
        CONFIG('alpha', TEMPLATE),
        CONTENT('alpha', 'POLICY_CONDITION', 'Template Literal'),
      ]);
    });

    it('says of a failed script no more than its status: nothing of the request, the token or what the tenant answered', async () => {
      const tenant = pullTenant(WORLD(), {
        [GET_SCRIPT('alpha', ZION)]: {
          status: 500,
          data: { message: CALLER_SECRET },
        },
      });

      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Login' },
        state: tenant.state,
      });

      const shown = reachableTextOf(result) + everythingOf(result.findings);
      expect(result.findings).toHaveLength(1);
      expect(shown).not.toContain(CALLER_SECRET);
      expect(shown).not.toContain('Bearer ');
    });

    it('is the finding of the realm, and no file set for it, when the list of the journeys of the realm cannot be read for a name', async () => {
      const tenant = pullTenant(WORLD(), { [LIST('alpha')]: failing(500) });

      const result = await pullJourneys({
        realm: 'alpha',
        select: { name: 'Login' },
        state: tenant.state,
      });

      expect(pathsOf(result)).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'alpha',
          message: expect.stringContaining('HTTP 500'),
        },
      ]);
    });
  });

  describe('an id that no request can carry', () => {
    const BAD = ['zq9/b', '..', 'zq9?b', 'zq9%2Fb', 'zq9\u0007b', ' zq9'];

    it.each(BAD)(
      'is a refused finding with no request, as the id of a journey that a node names: %j',
      async (bad) => {
        const journeys = {
          alpha: { Login: journeyWith('Login', { calls: [bad] }) },
        };
        const tenant = pullTenant(journeys);

        const result = await pullJourneys({
          realm: 'alpha',
          select: { id: 'Login' },
          state: tenant.state,
        });

        expect(result.findings).toHaveLength(1);
        expect(result.findings[0].kind).toBe('refused');
        expect(result.findings[0].message).not.toContain('zq9');
        expect(journeyFolders(result)).toEqual(['Login']);
        expect(tenant.seen().join('\n')).not.toContain('zq9');
      }
    );

    it.each(BAD)(
      'is a refused finding with no request, as the id of a script that a node names: %j',
      async (bad) => {
        const journeys = {
          alpha: { Login: journeyWith('Login', { scripts: [bad] }) },
        };
        const tenant = pullTenant(journeys);

        const result = await pullJourneys({
          realm: 'alpha',
          select: { id: 'Login' },
          state: tenant.state,
        });

        expect(result.findings).toHaveLength(1);
        expect(result.findings[0].kind).toBe('refused');
        expect(result.findings[0].message).not.toContain('zq9');
        expect(scriptFiles(result)).toEqual([]);
        expect(tenant.seen().join('\n')).not.toContain('zq9');
      }
    );

    it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
      'is an id like any other when it is %s: the journey, and the script, are read and written',
      async (id) => {
        const journeys = {
          alpha: {
            Login: journeyWith('Login', { calls: [id], scripts: [id] }),
            [id]: journeyWith(id),
          },
        };
        const entity = {
          ...scriptOf(
            ZION,
            'Zion Decision',
            'AUTHENTICATION_TREE_DECISION_NODE'
          ),
          _id: id,
        };
        const tenant = pullTenant(journeys, {
          [GET_SCRIPT('alpha', id)]: { data: structuredClone(entity) },
        });

        const result = await pullJourneys({
          realm: 'alpha',
          select: { id: 'Login' },
          state: tenant.state,
        });

        expect(result.findings).toEqual([]);
        expect(journeyFolders(result).sort()).toEqual([id, 'Login'].sort());
        expect(scriptFiles(result)).toContain(CONFIG('alpha', id));
      }
    );
  });
});

// ── The push ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The files that a pull of the realms of the world writes, with the journeys and the scripts that they name: a split, which asks no tenant. */
function worldFiles(): Record<string, string> {
  const { fileSet } = splitJourneys({ journeys: WORLD(), scripts: SCRIPTS });
  return Object.fromEntries(
    fileSet.files.map(({ path, content }) => [path, content])
  );
}

/**
 * A tenant for a push of the world: it holds the journeys that the others call (a journey that is pushed without the journeys that
 * it needs is refused by the import unless the tenant holds them) and no script, and takes every write.
 */
function pushWorldTenant(
  more: Record<string, Route | undefined> = {},
  options: { scope?: string } = {}
): RoutedTenant {
  return pushTenant(
    { alpha: ['Inner', 'Deep', 'CycA', 'CycB'], bravo: [] },
    {
      [`GET ${amRealm('alpha')}/scripts/*`]: failing(404),
      [`GET ${amRealm('bravo')}/scripts/*`]: failing(404),
      ...more,
    },
    options
  );
}

/** What each outcome says: the id, and whether it is an error, a skip or neither. */
const shownOutcomes = (
  outcomes: { id: string; error?: Error; skipped?: string }[]
): [string, string][] =>
  outcomes.map(({ id, error, skipped }) => [
    id,
    error ? 'error' : skipped !== undefined ? 'skipped' : 'pushed',
  ]);

/** The ids of the trees and of the scripts that a tenant was sent, in the order of the writes. */
const writtenOf = (
  tenant: RoutedTenant
): { trees: string[]; scripts: string[] } => ({
  trees: writeLines(tenant)
    .filter((line) => line.includes('/trees/'))
    .map((line) => line.slice(line.lastIndexOf('/') + 1)),
  scripts: writeLines(tenant)
    .filter((line) => line.includes('/scripts/'))
    .map((line) => line.slice(line.lastIndexOf('/') + 1)),
});

describe('a push with the dependencies that it has by default', () => {
  it('writes the journey that was named, the journeys that it needs and the scripts that those name, and no other journey or script', async () => {
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(worldFiles()),
      realm: 'alpha',
      select: { id: 'Login' },
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([
      ['alpha/Deep', 'pushed'],
      ['alpha/Inner', 'pushed'],
      ['alpha/Login', 'pushed'],
    ]);
    const { trees, scripts } = writtenOf(tenant);
    expect([...trees].sort()).toEqual(['Deep', 'Inner', 'Login']);
    expect([...new Set(scripts)].sort()).toEqual([ZION, TEMPLATE].sort());
    expect(tenant.seen()).not.toContain(PUT_SCRIPT('alpha', SCHLUESSEL));
  });

  it('writes the text of a script as the push of the scripts writes it: the same body, byte for byte', async () => {
    const files = worldFiles();
    const viaJourney = pushWorldTenant();
    await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Inner' },
      state: viaJourney.state,
    });
    const viaScripts = pushWorldTenant();
    await pushScriptsConfig({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: TEMPLATE },
      state: viaScripts.state,
    });

    const body = (tenant: RoutedTenant) =>
      tenant
        .requests()
        .find(
          ({ method, path }) =>
            method === 'PUT' && path === SCRIPT_URL('alpha', TEMPLATE)
        )?.body;
    expect(body(viaJourney)).toBeDefined();
    expect(body(viaJourney)).toEqual(body(viaScripts));
  });

  it('is the same for the two keys given, and for the facade with only the reader and the realm and the selection', async () => {
    const files = worldFiles();
    const left = pushWorldTenant();
    await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Login' },
      state: left.state,
    });
    const named = pushWorldTenant();
    await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Login' },
      dependencies: ['scripts', 'journeys'],
      state: named.state,
    });
    const facade = pushWorldTenant();
    await library(2).authn.journey.pushJourneys(readerOf(files), 'alpha', {
      id: 'Login',
    });

    expect(named.seen()).toEqual(left.seen());
    expect(facade.seen()).toEqual(left.seen());
    expect(writeLines(left).length).toBeGreaterThan(5);
  });

  it('reads no file of the scripts when no journey that is written names a script', async () => {
    const { reader, asked } = countingReader(worldFiles());
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader,
      realm: 'alpha',
      select: { id: 'Plain' },
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([['alpha/Plain', 'pushed']]);
    expect(
      [...asked.read, ...asked.listed].filter((path) =>
        path.includes('/scripts')
      )
    ).toEqual([]);
  });

  it('writes every journey of the realm, with the scripts that they name, when nothing is selected', async () => {
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(worldFiles()),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.map(({ id }) => id).sort()).toEqual(
      Object.keys(WORLD().alpha)
        .map((id) => `alpha/${id}`)
        .sort()
    );
    expect(outcomes.every(({ error }) => error === undefined)).toBe(true);
    expect([...new Set(writtenOf(tenant).scripts)].sort()).toEqual(
      [ZION, TEMPLATE, SCHLUESSEL].sort()
    );
  });
});

describe('a push with the dependencies given', () => {
  const pushed = async (dependencies: string[]) => {
    const { reader, asked } = countingReader(worldFiles());
    const tenant = pushWorldTenant();
    const outcomes = await pushJourneys({
      reader,
      realm: 'alpha',
      select: { id: 'Login' },
      dependencies,
      state: tenant.state,
    });
    return { outcomes, tenant, asked };
  };

  it('writes the journey alone for an empty list, and reads no file of the scripts: what 5.0.0-77 did for one journey', async () => {
    const { outcomes, tenant, asked } = await pushed([]);

    expect(shownOutcomes(outcomes)).toEqual([['alpha/Login', 'pushed']]);
    expect(writtenOf(tenant)).toEqual({ trees: ['Login'], scripts: [] });
    expect(
      [...asked.read, ...asked.listed].filter((path) =>
        path.includes('/scripts')
      )
    ).toEqual([]);
    // the tree of every folder is read to learn which journey it holds; the nodes of a journey that is not written are not
    expect(asked.read.filter((path) => path.includes('/Inner/nodes/'))).toEqual(
      []
    );
  });

  it('writes the journey and the journeys that it needs for the journeys alone, and no script', async () => {
    const { outcomes, tenant, asked } = await pushed(['journeys']);

    expect(shownOutcomes(outcomes)).toEqual([
      ['alpha/Deep', 'pushed'],
      ['alpha/Inner', 'pushed'],
      ['alpha/Login', 'pushed'],
    ]);
    expect(writtenOf(tenant).scripts).toEqual([]);
    expect(
      [...asked.read, ...asked.listed].filter((path) =>
        path.includes('/scripts')
      )
    ).toEqual([]);
  });

  it('writes the journey and its script for the scripts alone, and not the journey that it needs, nor its script', async () => {
    const { outcomes, tenant } = await pushed(['scripts']);

    expect(shownOutcomes(outcomes)).toEqual([['alpha/Login', 'pushed']]);
    expect(writtenOf(tenant)).toEqual({ trees: ['Login'], scripts: [ZION] });
  });
});

describe('the facade push, with a list of dependencies', () => {
  it('writes the journey alone and reads no file of the scripts for an empty list: the result of 5.0.0-77', async () => {
    const { reader, asked } = countingReader(worldFiles());
    const tenant = pushWorldTenant();

    const outcomes = await library(6).authn.journey.pushJourneys(
      reader,
      'alpha',
      { id: 'Login' },
      []
    );

    expect(shownOutcomes(outcomes)).toEqual([['alpha/Login', 'pushed']]);
    expect(writtenOf(tenant)).toEqual({ trees: ['Login'], scripts: [] });
    expect(
      [...asked.read, ...asked.listed].filter((path) =>
        path.includes('/scripts')
      )
    ).toEqual([]);
  });

  it('writes the journey and its script, and not the journey that it needs, for the scripts alone', async () => {
    const tenant = pushWorldTenant();

    const outcomes = await library(7).authn.journey.pushJourneys(
      readerOf(worldFiles()),
      'alpha',
      { id: 'Login' },
      ['scripts']
    );

    expect(shownOutcomes(outcomes)).toEqual([['alpha/Login', 'pushed']]);
    expect(writtenOf(tenant)).toEqual({ trees: ['Login'], scripts: [ZION] });
  });
});

describe('a push with a selection', () => {
  it('reads the tree of every folder to learn which journey it holds, and the nodes of the journeys that it writes only', async () => {
    const { reader, asked } = countingReader(worldFiles());

    await pushJourneys({
      reader,
      realm: 'alpha',
      select: { id: 'Other' },
      dependencies: [],
      state: pushWorldTenant().state,
    });

    const trees = asked.read.filter((path) =>
      /^realms\/alpha\/journeys\/[^/]+\/[^/]+\.json$/.test(path)
    );
    expect(trees).toHaveLength(Object.keys(WORLD().alpha).length);
    expect(
      asked.read
        .filter((path) => path.includes('/nodes/'))
        .every((path) => path.includes('/Other/'))
    ).toBe(true);
  });

  it('takes the name of a journey for its id, and writes the journeys whose id starts with a prefix', async () => {
    const files = worldFiles();
    // a tenant takes the adapter when it is made: each push has its own, made just before it
    const pushed = async (select: {
      name?: string;
      id?: string;
      prefixes?: string[];
    }) => {
      const tenant = pushWorldTenant();
      const outcomes = await pushJourneys({
        reader: readerOf(files),
        realm: 'alpha',
        select,
        state: tenant.state,
      });
      return { tenant, outcomes };
    };

    const byName = await pushed({ name: 'Other' });
    const byId = await pushed({ id: 'Other' });
    const byPrefixes = await pushed({ prefixes: ['Cyc'] });

    expect(byName.tenant.seen()).toEqual(byId.tenant.seen());
    expect(writtenOf(byId.tenant)).toEqual({
      trees: ['Other'],
      scripts: [SCHLUESSEL],
    });
    expect(shownOutcomes(byPrefixes.outcomes)).toEqual([
      ['alpha/CycA', 'pushed'],
      ['alpha/CycB', 'pushed'],
    ]);
  });

  it('does not take a name for a part of a name, or in another case: the realm has no journey with it', async () => {
    for (const name of ['Logi', 'login', 'Login ']) {
      const tenant = pushWorldTenant();

      const outcomes = await pushJourneys({
        reader: readerOf(worldFiles()),
        realm: 'alpha',
        select: { name },
        state: tenant.state,
      });

      expect(shownOutcomes(outcomes)).toEqual([['alpha', 'error']]);
      expect(writeLines(tenant)).toEqual([]);
    }
  });

  describe('two folders whose journeys have ids that differ only in case', () => {
    const filesOfTwo = (): Record<string, string> => {
      const { fileSet } = splitJourneys({
        journeys: { alpha: { a: journeyWith('a'), b: journeyWith('b') } },
      });
      const files = Object.fromEntries(
        fileSet.files.map(({ path, content }) => [path, content])
      );
      // the folder b holds the journey whose id is the id of the folder a, in another case
      files['realms/alpha/journeys/b/b.json'] = JSON.stringify({
        ...JSON.parse(files['realms/alpha/journeys/b/b.json']),
        _id: 'A',
      });
      return files;
    };

    it('pushes the first when the selection names both, and the second is an error that names the path of the first', async () => {
      const tenant = pushWorldTenant();

      const outcomes = await pushJourneys({
        reader: readerOf(filesOfTwo()),
        realm: 'alpha',
        select: { prefixes: ['a', 'A'] },
        dependencies: [],
        state: tenant.state,
      });

      expect(shownOutcomes(outcomes)).toEqual([
        ['alpha/a', 'pushed'],
        ['realms/alpha/journeys/b/b.json', 'error'],
      ]);
      expect(everythingOf(outcomes[1].error)).toContain(
        'realms/alpha/journeys/a/a.json'
      );
      expect(writtenOf(tenant).trees).toEqual(['a']);
    });

    it.each([
      ['an id', { id: 'A' }],
      ['a name', { name: 'A' }],
    ])(
      'is an error when the selection names the second by %s, and it is a selected journey that was found: a folder that cannot be used is left alone',
      async (_label, select) => {
        const files = filesOfTwo();
        files['realms/alpha/journeys/zz/zz.json'] = '{ not json';
        const tenant = pushWorldTenant();

        const outcomes = await pushJourneys({
          reader: readerOf(files),
          realm: 'alpha',
          select,
          dependencies: [],
          state: tenant.state,
        });

        expect(shownOutcomes(outcomes)).toEqual([
          ['realms/alpha/journeys/b/b.json', 'error'],
          ['realms/alpha/journeys/zz/zz.json', 'skipped'],
        ]);
        expect(writeLines(tenant)).toEqual([]);
      }
    );

    it('leaves the second alone when the selection does not name it', async () => {
      const tenant = pushWorldTenant();

      const outcomes = await pushJourneys({
        reader: readerOf(filesOfTwo()),
        realm: 'alpha',
        select: { prefixes: ['a'] },
        dependencies: [],
        state: tenant.state,
      });

      expect(shownOutcomes(outcomes)).toEqual([
        ['alpha/a', 'pushed'],
        ['realms/alpha/journeys/b/b.json', 'skipped'],
      ]);
      expect(writtenOf(tenant).trees).toEqual(['a']);
    });
  });

  it('says in the realm that has no folder for the journey that it has none, and writes the one that has it', async () => {
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(worldFiles()),
      select: { id: 'Other' },
      dependencies: [],
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([
      ['alpha/Other', 'pushed'],
      ['bravo', 'error'],
    ]);
    expect(everythingOf(outcomes[1].error)).toContain(
      'No file of the realm holds the object that was selected.'
    );
    expect(writtenOf(tenant).trees).toEqual(['Other']);
  });

  it('ends for a circle of journeys: each is written once, and the files of each are read once', async () => {
    // a reader that fails a file that is asked for a fourth time, so that a walk that does not end fails the test and does not hang it
    const inner = readerOf(worldFiles());
    const asked = new Map<string, number>();
    const reader: FileSetReader = {
      listDirectory: (path) => inner.listDirectory(path),
      readFile: (path) => {
        asked.set(path, (asked.get(path) ?? 0) + 1);
        if ((asked.get(path) as number) > 3) {
          throw new Error('the file was read again and again');
        }
        return inner.readFile(path);
      },
    };
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader,
      realm: 'alpha',
      select: { id: 'CycA' },
      state: tenant.state,
    });

    expect(
      [...asked.entries()]
        .filter(([path]) => path.includes('/Cyc'))
        .every(([, count]) => count === 1)
    ).toBe(true);
    expect(shownOutcomes(outcomes)).toEqual([
      ['alpha/CycA', 'pushed'],
      ['alpha/CycB', 'pushed'],
    ]);
    expect([...writtenOf(tenant).trees].sort()).toEqual(['CycA', 'CycB']);
  });

  it('writes a chain of two hundred journeys, with no depth of calls', async () => {
    const chain = Object.fromEntries(
      Array.from({ length: 200 }, (_unused, n) => [
        `C${n}`,
        journeyWith(`C${n}`, n < 199 ? { calls: [`C${n + 1}`] } : {}),
      ])
    );
    const files = Object.fromEntries(
      splitJourneys({ journeys: { alpha: chain } }).fileSet.files.map(
        ({ path, content }) => [path, content]
      )
    );
    const tenant = pushTenant({ alpha: [] });

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'C0' },
      dependencies: ['journeys'],
      state: tenant.state,
    });

    expect(outcomes).toHaveLength(200);
    expect(outcomes.every(({ error }) => error === undefined)).toBe(true);
  });
});

describe('a journey that cannot be pushed because of what it needs', () => {
  const without = (files: Record<string, string>, ...parts: string[]) =>
    Object.fromEntries(
      Object.entries(files).filter(
        ([path]) => !parts.some((part) => path.includes(part))
      )
    );

  it('is an error that names the script when no file holds it, with no write for the journey, and the others are written', async () => {
    const files = without(worldFiles(), `scripts-config/${ZION}.json`);
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Login' },
      dependencies: ['scripts'],
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([['alpha/Login', 'error']]);
    expect(everythingOf(outcomes[0].error)).toContain(
      `The journey requires the script ${ZION}, but no usable file of the scripts of its realm holds it.`
    );
    expect(writeLines(tenant)).toEqual([]);
  });

  it('blocks a chain of journeys in which each one sorts before the journey that it needs, however deep', async () => {
    const journeys = {
      alpha: {
        A1: journeyWith('A1', { calls: ['B1'] }),
        B1: journeyWith('B1', { calls: ['C1'] }),
        C1: journeyWith('C1', { calls: ['D1'] }),
        D1: journeyWith('D1', { scripts: [ZION] }),
      },
    };
    const { fileSet } = splitJourneys({ journeys, scripts: SCRIPTS });
    const files = without(
      Object.fromEntries(
        fileSet.files.map(({ path, content }) => [path, content])
      ),
      `scripts-config/${ZION}.json`
    );
    const tenant = pushTenant({ alpha: [] });

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'A1' },
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([
      ['alpha/A1', 'error'],
      ['alpha/B1', 'error'],
      ['alpha/C1', 'error'],
      ['alpha/D1', 'error'],
    ]);
    // each one is blocked by the journey that it needs, and not left to fail when the tenant is asked for the one that is missing
    expect(
      outcomes.map(({ error }) => everythingOf(error).replace(/\s+/g, ' '))
    ).toEqual([
      expect.stringContaining(
        'requires the journey B1, but it cannot be pushed'
      ),
      expect.stringContaining(
        'requires the journey C1, but it cannot be pushed'
      ),
      expect.stringContaining(
        'requires the journey D1, but it cannot be pushed'
      ),
      expect.stringContaining(`requires the script ${ZION}`),
    ]);
    expect(writeLines(tenant)).toEqual([]);
  });

  it('is an error when the file of the script cannot be used, and the same for the journey that needs the journey that cannot be pushed, down the chain', async () => {
    const files = worldFiles();
    files[`realms/alpha/scripts/scripts-config/${ZION}.json`] = '{ not json';
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Login' },
      state: tenant.state,
    });

    // Login and Deep name the script; Inner names another script, and needs Deep
    expect(shownOutcomes(outcomes)).toEqual([
      ['alpha/Deep', 'error'],
      ['alpha/Inner', 'error'],
      ['alpha/Login', 'error'],
    ]);
    expect(everythingOf(outcomes[0].error)).toContain('requires the script');
    expect(everythingOf(outcomes[1].error)).toContain(
      'The journey requires the journey Deep, but it cannot be pushed.'
    );
    expect(everythingOf(outcomes[2].error)).toContain(
      `The journey requires the script ${ZION}, but no usable file of the scripts of its realm holds it.`
    );
    expect(writeLines(tenant)).toEqual([]);
  });

  it('is an error that names the journey when no usable folder holds it, and nothing is written for the journey', async () => {
    const files = without(worldFiles(), 'realms/alpha/journeys/Inner/');
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Login' },
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([['alpha/Login', 'error']]);
    expect(everythingOf(outcomes[0].error)).toContain(
      'The journey requires the journey Inner, but no usable folder of the file set holds it.'
    );
    expect(writeLines(tenant)).toEqual([]);
  });

  it('is pushed when the journeys are not a dependency: the journey is written whether the one that it needs is in the file set or not', async () => {
    const files = without(worldFiles(), 'realms/alpha/journeys/Inner/');
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Login' },
      dependencies: ['scripts'],
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([['alpha/Login', 'pushed']]);
  });

  it('is an error that names the script when no file holds it, for every journey of the realm when nothing was selected', async () => {
    const files = without(worldFiles(), `scripts-config/${ZION}.json`);
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      state: tenant.state,
    });

    const failed = outcomes.filter(({ error }) => error).map(({ id }) => id);
    expect(failed.sort()).toEqual(['alpha/Deep', 'alpha/Login']);
    expect(writtenOf(tenant).trees.sort()).toEqual(
      ['CycA', 'CycB', 'Inner', 'Other', 'Plain'].sort()
    );
  });

  it('does not take a script file that no journey names for one that is needed: a broken file of another script changes nothing', async () => {
    const files = worldFiles();
    files[`realms/alpha/scripts/scripts-config/${SCHLUESSEL}.json`] = '[';
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Login' },
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([
      ['alpha/Deep', 'pushed'],
      ['alpha/Inner', 'pushed'],
      ['alpha/Login', 'pushed'],
    ]);
  });

  it('is an error, with no request, when the reader cannot list the folder of the scripts: a journey that names a script is refused, one that names none is written', async () => {
    const files = worldFiles();
    const failingReader: FileSetReader = {
      ...readerOf(files),
      async listDirectory(path) {
        if (path.includes('/scripts')) throw new Error(CALLER_SECRET);
        return readerOf(files).listDirectory(path);
      },
      readFile: (path) => readerOf(files).readFile(path),
    };
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader: failingReader,
      realm: 'alpha',
      select: { prefixes: ['Plain', 'Login'] },
      dependencies: ['scripts'],
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([
      ['alpha/Login', 'error'],
      ['alpha/Plain', 'pushed'],
    ]);
    expect(everythingOf(outcomes[0].error)).not.toContain(CALLER_SECRET);
  });
});

describe('a folder that cannot be used, with a selection', () => {
  it('is left alone, and says so, when the selected journey is in another folder', async () => {
    const files = worldFiles();
    files['realms/alpha/journeys/Plain/Plain.json'] = '{ not json';
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Other' },
      dependencies: [],
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([
      ['alpha/Other', 'pushed'],
      ['realms/alpha/journeys/Plain/Plain.json', 'skipped'],
    ]);
    expect(writtenOf(tenant).trees).toEqual(['Other']);
  });

  it('is left alone, and says so, when it sorts before the folder of the selected journey: the outcome of the selected journey is its own', async () => {
    const files = worldFiles();
    files['realms/alpha/journeys/Aaa/Aaa.json'] = '{ not json';
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Other' },
      dependencies: [],
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([
      ['realms/alpha/journeys/Aaa/Aaa.json', 'skipped'],
      ['alpha/Other', 'pushed'],
    ]);
    expect(writtenOf(tenant).trees).toEqual(['Other']);
  });

  it('is named as the other outcomes of an unusable folder are, with a control character in the name of the folder shown as text', async () => {
    // a file set in memory cannot hold such a name, so the reader lists it and fails nothing else
    const bad = 'Bad\u001b[31m';
    const readerWithBadFolder = (): FileSetReader => {
      const inner = readerOf(worldFiles());
      return {
        listDirectory: async (path) => {
          const entries = await inner.listDirectory(path);
          return path === 'realms/alpha/journeys'
            ? [...entries, { name: bad, isDirectory: true }]
            : entries;
        },
        readFile: (path) => inner.readFile(path),
      };
    };

    const outcomes = await pushJourneys({
      reader: readerWithBadFolder(),
      realm: 'alpha',
      select: { id: 'Plain' },
      dependencies: [],
      state: pushWorldTenant().state,
    });
    const unselected = await pushJourneys({
      reader: readerWithBadFolder(),
      realm: 'alpha',
      select: { id: 'Nothing' },
      dependencies: [],
      state: pushWorldTenant().state,
    });

    // the same text as the outcome of the folder has when it is not left alone
    const shown = 'realms/alpha/journeys/Bad\\u001b[31m/Bad\\u001b[31m.json';
    expect(outcomes.map(({ id }) => id)).toEqual([shown, 'alpha/Plain']);
    expect(shownOutcomes(outcomes)[0]).toEqual([shown, 'skipped']);
    expect(unselected.map(({ id }) => id)).toContain(shown);
    expect(
      // eslint-disable-next-line no-control-regex
      outcomes.some(({ id }) => /[\u0000-\u001f\u007f]/.test(id))
    ).toBe(false);
  });

  it('is an error, and not a skip, for a selected journey whose node file cannot be used, when another selected journey is found', async () => {
    const files = worldFiles();
    const nodePath = Object.keys(files).find((path) =>
      path.startsWith('realms/alpha/journeys/Inner/nodes/')
    ) as string;
    expect(nodePath).toBeDefined();
    files[nodePath] = '{ not json';
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { prefixes: ['Inner', 'Other'] },
      dependencies: [],
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([
      ['realms/alpha/journeys/Inner/Inner.json', 'error'],
      ['alpha/Other', 'pushed'],
    ]);
    expect(writtenOf(tenant).trees).toEqual(['Other']);
  });

  it('keeps its error when no folder holds the selected journey, because the journey may be in it', async () => {
    const files = worldFiles();
    files['realms/alpha/journeys/Plain/Plain.json'] = '{ not json';
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Nothing' },
      state: tenant.state,
    });

    expect(outcomes.filter(({ error }) => error).map(({ id }) => id)).toContain(
      'realms/alpha/journeys/Plain/Plain.json'
    );
    expect(writeLines(tenant)).toEqual([]);
  });
});

describe('a folder that a selection needs and that cannot be used', () => {
  const pushedWith = async (
    files: Record<string, string>,
    select: { id?: string; prefixes?: string[] }
  ) => {
    const tenant = pushWorldTenant();
    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select,
      state: tenant.state,
    });
    return { tenant, outcomes };
  };
  const nodeFileOf = (files: Record<string, string>, id: string): string =>
    Object.keys(files).find((path) =>
      path.startsWith(`realms/alpha/journeys/${id}/nodes/`)
    ) as string;

  it('is an error with its own cause, and not a folder that is left alone, when the nodes of a journey that a selected journey needs cannot be used', async () => {
    const files = worldFiles();
    files[nodeFileOf(files, 'Inner')] = '{ not json';

    const { tenant, outcomes } = await pushedWith(files, { id: 'Login' });

    expect(shownOutcomes(outcomes)).toEqual([
      ['realms/alpha/journeys/Inner/Inner.json', 'error'],
      ['alpha/Login', 'error'],
    ]);
    expect(everythingOf(outcomes[0].error)).toContain('/Inner/nodes/');
    expect(everythingOf(outcomes[1].error)).toContain(
      'The journey requires the journey Inner'
    );
    expect(writeLines(tenant)).toEqual([]);
  });

  it.each([
    [
      'is not JSON',
      (files: Record<string, string>) => {
        files['realms/alpha/journeys/Deep/Deep.json'] = 'x';
      },
    ],
    [
      'is missing',
      (files: Record<string, string>) => {
        delete files['realms/alpha/journeys/Deep/Deep.json'];
      },
    ],
  ])(
    'is an error with its own cause, and not a folder that is left alone, when the tree of a journey that is needed, down the chain, %s',
    async (_label, edit) => {
      const files = worldFiles();
      edit(files);

      const { tenant, outcomes } = await pushedWith(files, { id: 'Login' });

      expect(shownOutcomes(outcomes)).toEqual([
        ['realms/alpha/journeys/Deep/Deep.json', 'error'],
        ['alpha/Inner', 'error'],
        ['alpha/Login', 'error'],
      ]);
      expect(everythingOf(outcomes[0].error)).toContain(
        'realms/alpha/journeys/Deep/Deep.json'
      );
      expect(writeLines(tenant)).toEqual([]);
    }
  );

  it('is an error with its own cause when the folder that cannot be used has the cut name of a journey with a long id', async () => {
    const longId = `Long${'x'.repeat(300)}`;
    const journeys = {
      alpha: {
        Top: journeyWith('Top', { calls: [longId] }),
        [longId]: journeyWith(longId),
      },
    };
    const { fileSet } = splitJourneys({ journeys });
    const files = Object.fromEntries(
      fileSet.files.map(({ path, content }) => [path, content])
    );
    const treePath = Object.keys(files).find(
      (path) =>
        path.startsWith('realms/alpha/journeys/Longxx') &&
        /\/[^/]+\/[^/]+\.json$/.test(path) &&
        !path.includes('/nodes/')
    ) as string;
    expect(treePath).toBeDefined();
    expect(treePath.length).toBeLessThan(longId.length * 2);
    files[treePath] = 'x';

    const { tenant, outcomes } = await pushedWith(files, { id: 'Top' });

    expect(shownOutcomes(outcomes)).toEqual([
      [treePath, 'error'],
      ['alpha/Top', 'error'],
    ]);
    expect(writeLines(tenant)).toEqual([]);
  });

  it('is an error, and not a folder that is left alone, when the tree of a journey that the selection names by a prefix cannot be used and another selected journey is found', async () => {
    const files = worldFiles();
    files['realms/alpha/journeys/Deep/Deep.json'] = 'x';

    const { tenant, outcomes } = await pushedWith(files, {
      prefixes: ['Deep', 'Other'],
    });

    expect(shownOutcomes(outcomes)).toEqual([
      ['realms/alpha/journeys/Deep/Deep.json', 'error'],
      ['alpha/Other', 'pushed'],
    ]);
    expect(writtenOf(tenant).trees).toEqual(['Other']);
  });

  it('is still left alone when no selection and no journey that is wanted names it', async () => {
    const files = worldFiles();
    files['realms/alpha/journeys/Zzz/Zzz.json'] = 'x';

    const { outcomes } = await pushedWith(files, { id: 'Login' });

    expect(shownOutcomes(outcomes)).toEqual([
      ['alpha/Deep', 'pushed'],
      ['alpha/Inner', 'pushed'],
      ['alpha/Login', 'pushed'],
      ['realms/alpha/journeys/Zzz/Zzz.json', 'skipped'],
    ]);
  });
});

describe('a folder whose name a selection or a journey that is wanted holds as an id that a pull does not use as it is', () => {
  const LONG = `Long${'x'.repeat(300)}`;

  const pushed = async (
    files: Record<string, string>,
    select: { id?: string; name?: string; prefixes?: string[] }
  ) => {
    const tenant = pushWorldTenant();
    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select,
      state: tenant.state,
    });
    return { tenant, outcomes };
  };
  const filesOf = (...ids: string[]): Record<string, string> => {
    const { fileSet } = splitJourneys({
      journeys: {
        alpha: Object.fromEntries(ids.map((id) => [id, journeyWith(id)])),
      },
    });
    return Object.fromEntries(
      fileSet.files.map(({ path, content }) => [path, content])
    );
  };
  /** The path of the tree of the journey that a pull of `filesOf` wrote in a folder other than `Other`. */
  const treeOfNotOther = (files: Record<string, string>): string =>
    Object.keys(files).find(
      (path) =>
        /^realms\/alpha\/journeys\/[^/]+\/[^/]+\.json$/.test(path) &&
        !path.startsWith('realms/alpha/journeys/Other/')
    ) as string;
  const sorted = (rows: [string, string][]) =>
    [...rows].sort((a, b) => (a[0] < b[0] ? -1 : 1));

  it.each([
    ['.'],
    ['..'],
    ['a/b'],
    ['C:'],
    ['..\\x'],
    ['%2e%2e'],
    ['x'.repeat(400)],
    ['__proto__'],
    ['constructor'],
    ['a\u0000b'],
  ])(
    'is the error of the journey alone when a node of a wanted journey calls %j and a folder beside it cannot be used: the other journeys are pushed',
    async (inner) => {
      const files = worldFiles();
      const nodeFile = Object.keys(files).find(
        (path) =>
          path.startsWith('realms/alpha/journeys/Login/nodes/') &&
          files[path].includes('"tree": "Inner"')
      ) as string;
      expect(nodeFile).toBeDefined();
      files[nodeFile] = files[nodeFile].replace(
        '"tree": "Inner"',
        `"tree": ${JSON.stringify(inner)}`
      );
      files['realms/alpha/journeys/Deep/Deep.json'] = 'x';

      const { tenant, outcomes } = await pushed(files, {
        prefixes: ['Login', 'Other'],
      });

      expect(sorted(shownOutcomes(outcomes))).toEqual(
        sorted([
          ['realms/alpha/journeys/Deep/Deep.json', 'skipped'],
          ['alpha/Login', 'error'],
          ['alpha/Other', 'pushed'],
        ])
      );
      expect(
        everythingOf(outcomes.find(({ id }) => id === 'alpha/Login')?.error)
      ).toContain('The journey requires the journey');
      expect(writtenOf(tenant).trees).toEqual(['Other']);
    }
  );

  it.each([
    [{ prefixes: ['.', 'Other'] }],
    [{ prefixes: ['..', 'Other'] }],
    [{ prefixes: ['a/b', 'Other'] }],
    [{ prefixes: ['x'.repeat(400), 'Other'] }],
    [{ prefixes: ['__proto__', 'Other'] }],
    [{ id: '..' }],
    [{ name: '.' }],
  ])(
    'does not throw for a selection that holds an id that leaves no name, with a folder that cannot be used: %j',
    async (select) => {
      const files = worldFiles();
      files['realms/alpha/journeys/Deep/Deep.json'] = 'x';

      const { outcomes } = await pushed(files, select);

      // the realm is read: its folders have an outcome each, and none is the outcome of the realm
      expect(outcomes.map(({ id }) => id)).not.toContain('alpha');
    }
  );

  it.each([
    [
      'an id with a colon, and the prefix is the id',
      'ABC:x',
      ['ABC:x', 'Other'],
    ],
    [
      'an id with a colon, and the prefix is the start of it',
      'ABC:x',
      ['ABC:', 'Other'],
    ],
    ['a long id, and the prefix is the id', LONG, [LONG, 'Other']],
    [
      'a long id, and the prefix is a start that is shorter than the cut',
      LONG,
      ['Longx', 'Other'],
    ],
    [
      'a long id that is longer than the prefix, which is itself cut',
      `${LONG}y`,
      [LONG, 'Other'],
    ],
    [
      'an id that starts with a dot, and the prefix is a dot, which leaves no name of a folder',
      '.hid',
      ['.', 'Other'],
    ],
    [
      'an id that starts with two dots, and the prefix is two dots',
      '..hid',
      ['..', 'Other'],
    ],
  ])(
    'is an error, and not a folder that is left alone, when the tree cannot be used and the selection by prefixes names %s',
    async (_label, id, prefixes) => {
      const files = { ...filesOf(id), ...filesOf('Other') };
      const tree = treeOfNotOther(files);
      files[tree] = 'x';

      const { tenant, outcomes } = await pushed(files, { prefixes });

      expect(sorted(shownOutcomes(outcomes))).toEqual(
        sorted([
          [tree, 'error'],
          ['alpha/Other', 'pushed'],
        ])
      );
      expect(writtenOf(tenant).trees).toEqual(['Other']);
    }
  );

  it.each([
    ['an id with a colon', 'ABC:x', { id: 'ABC:x' }],
    ['a name with a colon', 'ABC:x', { name: 'ABC:x' }],
    ['a long id', LONG, { id: LONG }],
    ['a long name', LONG, { name: LONG }],
  ])(
    'is an error, and not a folder that is left alone, when the journey that the selection names by %s is found in another folder and its own folder cannot be used',
    async (_label, id, select) => {
      const files = filesOf(id);
      const tree = treeOfNotOther(files);
      const folder = tree.split('/')[3];
      // a second folder holds the journey
      const start = `realms/alpha/journeys/${folder}/`;
      for (const [path, content] of Object.entries(files)) {
        if (!path.startsWith(start)) continue;
        const rest = path.slice(start.length);
        files[
          `realms/alpha/journeys/zz-dup/${rest === `${folder}.json` ? 'zz-dup.json' : rest}`
        ] = content;
      }
      files[tree] = 'x';

      const { tenant, outcomes } = await pushed(files, select);

      expect(sorted(shownOutcomes(outcomes))).toEqual(
        sorted([
          [tree, 'error'],
          [`alpha/${id}`, 'pushed'],
        ])
      );
      expect(writtenOf(tenant).trees).toEqual([id]);
    }
  );

  it.each([['~0123abcd'], ['zz~ghijklmn'], ['zz~0123ABCD']])(
    'is left alone when the name of the folder %j is not the start of any name that a selection holds',
    async (folder) => {
      const files = { ...filesOf('ABC:x'), ...filesOf('Other') };
      files[`realms/alpha/journeys/${folder}/${folder}.json`] = 'x';

      const { outcomes } = await pushed(files, {
        prefixes: ['ABC:', 'zzLong', 'Other'],
      });

      expect(
        outcomes.find(({ id }) => id.includes(`/${folder}/`))
      ).toMatchObject({ skipped: expect.any(String) });
    }
  );

  it('is left alone when a selection names no journey that its name could be the folder of', async () => {
    const files = { ...filesOf('ABC:x'), ...filesOf('Other') };
    const tree = treeOfNotOther(files);
    files[tree] = 'x';

    const { outcomes } = await pushed(files, { id: 'Other' });

    expect(sorted(shownOutcomes(outcomes))).toEqual(
      sorted([
        [tree, 'skipped'],
        ['alpha/Other', 'pushed'],
      ])
    );
  });
});

describe('the status that a failure holds', () => {
  it.each([
    ['status', 404],
    ['httpStatus', 404],
    ['response', { status: 404 }],
    ['originalErrors', [{ httpStatus: 404 }]],
  ])(
    'is read from the failure and the failures below it, never from a `%s` in Object.prototype',
    async (key, value) => {
      await withPollutedPrototype({ [key]: value }, async () => {
        expect(httpStatusBelow({ response: { status: 500 } })).toBe(500);
        expect(httpStatusBelow({ originalErrors: [{ httpStatus: 503 }] })).toBe(
          503
        );
        expect(httpStatusBelow({ originalErrors: [{ response: {} }] })).toBe(
          undefined
        );
        expect(httpStatusBelow({})).toBe(undefined);
        expect(httpStatusBelow(new Error('x'))).toBe(undefined);
      });
    }
  );

  // a failure with a failure below it, `depth` times, and the status at the bottom
  const nested = (depth: number): unknown => {
    let failure: unknown = { httpStatus: 502 };
    for (let level = 0; level < depth; level++) {
      failure = { originalErrors: [failure] };
    }
    return failure;
  };

  it('is found down to the eighth failure below, and not further, so that a failure that holds failures beyond count ends the walk', () => {
    expect(httpStatusBelow(nested(8))).toBe(502);
    expect(httpStatusBelow(nested(9))).toBeUndefined();
    expect(httpStatusBelow(nested(200))).toBeUndefined();
  });

  it('ends for a failure that holds itself', () => {
    const circle: { originalErrors: unknown[] } = { originalErrors: [] };
    circle.originalErrors.push(circle);

    expect(httpStatusBelow(circle)).toBeUndefined();
  });
});

describe('the ESVs that a journey and its scripts name', () => {
  const ESV_TEXT = 'var host = "&{esv.zion.hostname}";\n';
  const filesWithEsv = async () => {
    const files = worldFiles();
    const path = `realms/alpha/scripts/scripts-content/AUTHENTICATION_TREE_DECISION_NODE/Zion Decision.js`;
    expect(files[path]).toBeDefined();
    files[path] = ESV_TEXT;
    return files;
  };

  it('are refused in the text of a script that a journey names when the tenant does not hold the variable: no write for the journey or its script, and the others are written', async () => {
    const tenant = pushWorldTenant(esvListRoutes([]), {
      scope: SCOPE_WITH_ESV_READ,
    });

    const outcomes = await pushJourneys({
      reader: readerOf(await filesWithEsv()),
      realm: 'alpha',
      select: { prefixes: ['Login', 'Other'] },
      dependencies: ['scripts'],
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([
      ['alpha/Login', 'error'],
      ['alpha/Other', 'pushed'],
    ]);
    expect(writtenOf(tenant)).toEqual({
      trees: ['Other'],
      scripts: [SCHLUESSEL],
    });
  });

  it('are written when the tenant holds the variable', async () => {
    const tenant = pushWorldTenant(esvListRoutes(['esv-zion-hostname']), {
      scope: SCOPE_WITH_ESV_READ,
    });

    const outcomes = await pushJourneys({
      reader: readerOf(await filesWithEsv()),
      realm: 'alpha',
      select: { id: 'Login' },
      dependencies: ['scripts'],
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([['alpha/Login', 'pushed']]);
    expect(writtenOf(tenant).scripts).toEqual([ZION]);
  });

  it('are not looked for in the scripts when the scripts are not a dependency: they are not read, and the journey is written', async () => {
    const tenant = pushWorldTenant(esvListRoutes([]), {
      scope: SCOPE_WITH_ESV_READ,
    });

    const outcomes = await pushJourneys({
      reader: readerOf(await filesWithEsv()),
      realm: 'alpha',
      select: { id: 'Login' },
      dependencies: [],
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([['alpha/Login', 'pushed']]);
    expect(writtenOf(tenant).scripts).toEqual([]);
  });
});

// ── What the caller controls beyond its data ────────────────────────────────────────────────────────────────────────────

/** Every call that takes the selection and the dependencies, with what it does for options that are refused. */
const REFUSED = /selection|dependenc/i;

/**
 * The options of a call: the members of the hostile options as they are (a getter stays a getter, and is not read here), and the
 * members that the call needs.
 * @param {object} options the hostile options
 * @param {object} more what the call needs
 * @returns {never} the options
 */
const callWith = (options: object, more: object): never =>
  Object.defineProperties(
    {},
    {
      ...Object.getOwnPropertyDescriptors(options),
      ...Object.getOwnPropertyDescriptors(more),
    }
  ) as never;

/**
 * What each call does when its options are refused: a pull gives one `refused` finding and no file; a push and a merge throw a
 * `FrodoError` before a folder is listed or a file is read. In every case nothing is sent to the tenant, and nothing of what the
 * caller gave is in the answer.
 */
async function refusedBy(options: Record<string, unknown>): Promise<void> {
  const pullTenantOf = pullTenant();
  const pulled = await pullJourneys(
    callWith(options, { state: pullTenantOf.state })
  );
  expect(pullTenantOf.seen()).toEqual([]);
  expect(pulled.fileSet.files).toEqual([]);
  expect(pulled.fileSet.ownedFolders).toEqual([]);
  expect(pulled.findings).toEqual([
    { kind: 'refused', message: expect.stringMatching(REFUSED) },
  ]);
  expect(JSON.stringify(pulled)).not.toContain(CALLER_SECRET);

  const { reader, asked } = countingReader(worldFiles());
  const pushTenantOf = pushWorldTenant();
  const failure = await pushJourneys(
    callWith(options, { reader, realm: 'alpha', state: pushTenantOf.state })
  ).then(
    () => undefined,
    (error: unknown) => error
  );
  expect(failure).toBeInstanceOf(FrodoError);
  expect((failure as Error).message).toMatch(REFUSED);
  expect(everythingOf(failure)).not.toContain(CALLER_SECRET);
  expect(pushTenantOf.seen()).toEqual([]);
  expect(asked).toEqual({ read: [], listed: [] });

  const merged = countingReader(worldFiles());
  const mergeFailure = await mergeJourneys(
    callWith(options, {
      reader: merged.reader,
      realm: 'alpha',
      state: pullTenantOf.state,
    })
  ).then(
    () => undefined,
    (error: unknown) => error
  );
  expect(mergeFailure).toBeInstanceOf(FrodoError);
  expect(everythingOf(mergeFailure)).not.toContain(CALLER_SECRET);
  expect(merged.asked).toEqual({ read: [], listed: [] });
}

describe('a selection that the caller controls beyond its data', () => {
  it.each(HOSTILE_SELECTIONS)(
    'is refused for %s, by the pull, the push and the merge: no request, no file listed or read, and nothing of the caller in the answer',
    async (_label, make) => {
      await refusedBy({ select: make() });
    }
  );

  it.each([
    ['nothing in it', {}],
    ['two members', { id: 'Login', name: 'Login' }],
    ['an empty id', { id: '' }],
    ['prefixes that are a text', { prefixes: 'Login' }],
    ['an empty list of prefixes', { prefixes: [] }],
    ['no object', null],
  ])('is refused when it is %s', async (_label, select) => {
    await refusedBy({ select });
  });

  it.each(ODD_BUT_FINE_SELECTIONS)(
    'is taken for %s, with the copy that is made of it: it is a selection, and is not refused',
    async (_label, make) => {
      const tenant = pullTenant();

      const result = await pullJourneys({
        realm: 'alpha',
        select: make() as never,
        state: tenant.state,
      });

      expect(result.findings.map(({ kind }) => kind)).not.toContain('refused');
    }
  );

  it('is refused through the facade as well, for a revoked Proxy, with no request', async () => {
    const tenant = pullTenant();

    const result = await library(3).authn.journey.pullJourneys(
      'alpha',
      revoked({}) as never
    );

    expect(result.findings).toEqual([
      { kind: 'refused', message: 'the selection could not be read' },
    ]);
    expect(tenant.seen()).toEqual([]);
  });

  it('is not made by a `select` or a `dependencies` in Object.prototype: the options that hold none of their own pull and push as without', async () => {
    const reference = await pullJourneys({
      realm: 'alpha',
      state: pullTenant().state,
    });
    const referencePush = pushWorldTenant();
    await pushJourneys({
      reader: readerOf(worldFiles()),
      realm: 'alpha',
      state: referencePush.state,
    });

    await withPollutedPrototype(
      {
        select: { id: 'Plain' },
        dependencies: ['themes', CALLER_SECRET],
        prefixes: ['Plain'],
        id: 'Plain',
      },
      async () => {
        const pulled = await pullJourneys({
          realm: 'alpha',
          state: pullTenant().state,
        });
        const pushed = pushWorldTenant();
        await pushJourneys({
          reader: readerOf(worldFiles()),
          realm: 'alpha',
          state: pushed.state,
        });

        expect(pulled).toEqual(reference);
        expect(pushed.seen()).toEqual(referencePush.seen());
      }
    );
  });

  it('is not changed by a `needed` in Object.prototype: the finding of a journey that was asked for does not say that another journey needs it', async () => {
    const pulled = () =>
      pullJourneys({
        realm: 'alpha',
        select: { id: 'Plain' },
        state: pullTenant(WORLD(), {
          [GET_TREE('alpha', 'Plain')]: failing(500),
        }).state,
      });
    const reference = await pulled();

    await withPollutedPrototype({ needed: true }, async () => {
      expect(await pulled()).toEqual(reference);
    });

    expect(reference.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/Plain',
        message: 'the journey could not be read (HTTP 500)',
      },
    ]);
  });

  it.each([['status'], ['httpStatus']])(
    'is not changed by a `%s` in Object.prototype: a journey whose tree answered 500 is not a journey that the realm does not have',
    async (key) => {
      const pulled = () =>
        pullJourneys({
          realm: 'alpha',
          select: { id: 'Plain' },
          state: pullTenant(WORLD(), {
            [GET_TREE('alpha', 'Plain')]: failing(500),
          }).state,
        });

      await withPollutedPrototype({ [key]: 404 }, async () => {
        expect((await pulled()).findings).toEqual([
          {
            kind: 'unreadable',
            id: 'alpha/Plain',
            message: 'the journey could not be read (HTTP 500)',
          },
        ]);
      });
    }
  );

  it('is valid when it is the one member that is given, whatever Object.prototype holds for the others', async () => {
    await withPollutedPrototype(
      { id: 'polluted', prefixes: ['polluted'] },
      async () => {
        const result = await pullJourneys({
          realm: 'alpha',
          select: { name: 'Plain' },
          state: pullTenant().state,
        });

        expect(result.findings).toEqual([]);
        expect(journeyFolders(result)).toEqual(['Plain']);
      }
    );
  });

  it('is copied once: what the caller changes while the pull reads changes nothing', async () => {
    const select = { id: 'Plain' };
    const tenant = pullTenant(WORLD(), {
      [REALMS_ROUTE]: undefined,
      [GET_TREE('alpha', 'Plain')]: () => {
        // the caller's object is changed under the pull while the tenant answers
        select.id = 'Other';
        return { data: structuredClone(WORLD().alpha.Plain.tree) };
      },
    });

    const result = await pullJourneys({
      realm: 'alpha',
      select,
      state: tenant.state,
    });

    expect(journeyFolders(result)).toEqual(['Plain']);
  });
});

describe('the selection as the options hold it', () => {
  it('is refused when the options hold it as an accessor that throws, with a fixed sentence and no request, by the pull, the push and the merge', async () => {
    await refusedBy(
      Object.defineProperty({}, 'select', {
        get: () => {
          throw new Error(CALLER_SECRET);
        },
        enumerable: true,
      })
    );
  });

  it('is read once, from an accessor that gives it, and is then the selection of the whole pull', async () => {
    let reads = 0;
    const options = Object.defineProperty({}, 'select', {
      get: () => {
        reads += 1;
        return { id: 'Plain' };
      },
      enumerable: true,
    });

    const result = await pullJourneys(
      callWith(options, { realm: 'alpha', state: pullTenant().state })
    );

    expect(reads).toBe(1);
    expect(journeyFolders(result)).toEqual(['Plain']);
  });
});

describe('dependencies that the caller controls beyond its data', () => {
  // a list that is plain data is taken, even when it is a Proxy that has no trap for what the code reads
  const TAKEN = [
    'a Proxy with no traps as the list',
    'a Proxy as the list whose get trap throws',
    'a Proxy as the list whose ownKeys trap throws',
  ];
  const hostile = hostileLists(() => 'journeys').filter(
    ([label]) => !TAKEN.includes(label)
  );

  it.each(hostile)(
    'is refused for %s, by the pull, the push and the merge: no request, no file listed or read, and nothing of the caller in the answer',
    async (_label, make) => {
      await refusedBy({ dependencies: make() });
    }
  );

  it.each(TAKEN)(
    'is taken for %s: it is plain data, and nothing that it holds is read through a trap',
    async (label) => {
      const make = hostileLists(() => 'journeys').find(
        ([found]) => found === label
      )?.[1] as () => string[];

      const result = await pullJourneys({
        realm: 'alpha',
        select: { id: 'Login' },
        dependencies: make(),
        state: pullTenant().state,
      });

      expect(result.findings).toEqual([]);
      expect(journeyFolders(result)).toEqual(['Deep', 'Inner', 'Login']);
      expect(scriptFiles(result)).toEqual([]);
    }
  );

  it.each([
    ['a getter that gives the good list', () => ['journeys']],
    [
      'a getter that throws',
      () => {
        throw new Error(CALLER_SECRET);
      },
    ],
  ])('is refused when the options hold it as %s', async (_label, get) => {
    const options = Object.defineProperty({}, 'dependencies', {
      get,
      enumerable: true,
    });

    await refusedBy(options);
  });

  it.each([
    ['a key of a type that the journeys do not follow', ['themes']],
    [
      'a key of a type that the journeys do not follow, with a good one',
      ['journeys', 'themes'],
    ],
    ['an empty key', ['']],
    ['a key in another case', ['Journeys']],
    ['a key of the prototype', ['__proto__']],
    ['a key that is a path', ['journeys/scripts']],
    [
      'more keys than there are types',
      Array.from({ length: 101 }, () => 'journeys'),
    ],
  ])(
    'is refused for %s, and the sentence names the keys that are allowed',
    async (_label, dependencies) => {
      const tenant = pullTenant();

      const result = await pullJourneys({
        realm: 'alpha',
        dependencies: dependencies as never,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0].kind).toBe('refused');
      expect(result.findings[0].message).toContain(
        'it can hold journeys and scripts'
      );
      await expect(
        pushJourneys({
          reader: readerOf(worldFiles()),
          dependencies: dependencies as never,
          state: pushWorldTenant().state,
        })
      ).rejects.toThrow(/it can hold journeys and scripts\.$/);
    }
  );

  it('takes the longest list that is allowed, and a list in any order, with a key twice', async () => {
    const result = await pullJourneys({
      realm: 'alpha',
      select: { id: 'Plain' },
      dependencies: Array.from({ length: 100 }, () => 'scripts'),
      state: pullTenant().state,
    });

    expect(result.findings).toEqual([]);
    expect(journeyFolders(result)).toEqual(['Plain']);
  });

  it('is copied once: what the caller changes while the pull reads changes nothing', async () => {
    const dependencies = ['journeys'];
    const tenant = pullTenant(WORLD(), {
      [GET_TREE('alpha', 'Login')]: () => {
        // the caller's list is changed under the pull while the tenant answers
        dependencies.push('scripts');
        return { data: structuredClone(WORLD().alpha.Login.tree) };
      },
    });

    const result = await pullJourneys({
      realm: 'alpha',
      select: { id: 'Login' },
      dependencies: dependencies as never,
      state: tenant.state,
    });

    expect(scriptFiles(result)).toEqual([]);
    expect(journeyFolders(result)).toEqual(['Deep', 'Inner', 'Login']);
  });

  it('is refused through the facade as well, for a revoked Proxy and a key that is not followed, with no request', async () => {
    const tenant = pullTenant();

    const proxy = await library(4).authn.journey.pullJourneys(
      'alpha',
      undefined,
      revoked([]) as never
    );
    const key = await library(5).authn.journey.pullJourneys(
      'alpha',
      undefined,
      ['themes'] as never
    );

    expect(proxy.findings).toEqual([
      {
        kind: 'refused',
        message:
          'the dependencies could not be read: it can hold journeys and scripts',
      },
    ]);
    expect(key.findings[0].kind).toBe('refused');
    expect(tenant.seen()).toEqual([]);
  });
});

describe('the files of the journeys, with a selection and dependencies, as the merge gives them', () => {
  const merged = async (options: Record<string, unknown>) => {
    const [only] = await mergeJourneys({
      reader: readerOf(worldFiles()),
      realm: 'alpha',
      state: pullTenant().state,
      ...options,
    } as never);
    return only;
  };

  it('gives the journey that was selected, and those that it needs, each with the scripts that its nodes name, as the lines of their text', async () => {
    const { reads, error } = await merged({ select: { id: 'Login' } });

    expect(error).toBeUndefined();
    expect(reads.map(({ id }) => id)).toEqual(['Deep', 'Inner', 'Login']);
    const login = reads.find(({ id }) => id === 'Login');
    expect(Object.keys(login?.journey?.scripts ?? {})).toEqual([ZION]);
    expect(login?.journey?.scripts?.[ZION].script).toEqual(
      TEXTS[ZION].split('\n')
    );
    expect(Object.getPrototypeOf(login?.journey?.scripts)).toBeNull();
    expect(login?.blocked).toBeUndefined();
  });

  it('gives no script for a journey that names none, and none at all when the scripts are not a dependency', async () => {
    const plain = await merged({ select: { id: 'Plain' } });
    const without = await merged({
      select: { id: 'Login' },
      dependencies: ['journeys'],
    });

    expect(Object.keys(plain.reads[0].journey?.scripts ?? {})).toEqual([]);
    expect(
      without.reads.every(
        ({ journey }) => Object.keys(journey?.scripts ?? {}).length === 0
      )
    ).toBe(true);
  });

  it('has the error of the realm, which says that no file holds the journey, when none does', async () => {
    const { reads, error } = await merged({ select: { id: 'Nothing' } });

    expect(reads).toEqual([]);
    expect(error?.message).toBe(
      'No file of the realm holds the object that was selected.'
    );
  });

  it('reads a realm that is not a name as an error of its own, whatever the selection', async () => {
    const [only] = await mergeJourneys({
      reader: readerOf(worldFiles()),
      realm: '..',
      select: { id: 'Login' },
      state: pullTenant().state,
    });

    expect(only.error).toBeDefined();
    expect(only.reads).toEqual([]);
  });
});

describe('the documentation says that the pull and the push of the journeys are experimental', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const source = readFileSync(join(here, 'JourneyOps.ts'), 'utf8');
  /** The documentation comment that stands directly in front of a declaration. */
  const docOf = (declaration: string): string => {
    const at = source.indexOf(declaration);
    expect(at).toBeGreaterThan(0);
    expect(source.indexOf(declaration, at + 1)).toBe(-1);
    const before = source.slice(0, at);
    const start = before.lastIndexOf('/**');
    const end = before.lastIndexOf('*/');
    expect(end).toBeGreaterThan(start);
    // nothing but the comment and white space between the comment and the declaration
    expect(before.slice(end + 2).trim()).toBe('');
    return before.slice(start, end + 2);
  };

  it.each([
    'export async function pullJourneys(options: {',
    'export async function pushJourneys(options: {',
    'export async function mergeJourneys(options: {',
    '  pullJourneys(\n    realm?: string,',
    '  pushJourneys(\n    reader: FileSetReader,',
  ])('carries the tag in the comment in front of %j', (declaration) => {
    expect(docOf(declaration)).toContain('@experimental');
  });

  it.each([
    '  pullJourneys(\n    realm?: string,',
    '  pushJourneys(\n    reader: FileSetReader,',
  ])(
    'says why in one sentence, and names no command and no option: %j',
    (declaration) => {
      const doc = docOf(declaration);
      const [, tag] = /@experimental ([^\n]*)/.exec(doc) ?? [];

      expect(tag).toBe(
        'The dependencies that a pull and a push of the journeys follow, and the files that they write for them, may change in any release.'
      );
      expect(tag).not.toMatch(/(^|[\s'"`(])--?[a-z][\w-]*/);
      expect(tag).not.toMatch(/config-manager|frodo |verbose/i);
    }
  );

  it('is on the pull, the push and the merge of the journeys and on nothing else of the module', () => {
    expect(source.match(/@experimental/g)).toHaveLength(5);
  });
});

describe('ids that are names of the prototype', () => {
  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
    'are ids like any other for a journey and a script that the files hold, when the id is %s: they are pushed, with their script, and nothing is polluted',
    async (id) => {
      const journeys = {
        alpha: {
          Login: journeyWith('Login', { calls: [id], scripts: [id] }),
          [id]: journeyWith(id, { scripts: [id] }),
        },
      };
      const script = {
        ...scriptOf(ZION, 'Zion Decision', 'AUTHENTICATION_TREE_DECISION_NODE'),
        _id: id,
      };
      const { fileSet, findings } = splitJourneys({
        journeys,
        scripts: { alpha: [script] },
      });
      expect(findings).toEqual([]);
      const files = Object.fromEntries(
        fileSet.files.map(({ path, content }) => [path, content])
      );
      const tenant = pushTenant(
        { alpha: [] },
        { [`GET ${amRealm('alpha')}/scripts/*`]: failing(404) }
      );

      const outcomes = await pushJourneys({
        reader: readerOf(files),
        realm: 'alpha',
        select: { id: 'Login' },
        state: tenant.state,
      });

      // the folders are in the order of their names, which is the order of the code units
      expect(shownOutcomes(outcomes)).toEqual([
        ['alpha/Login', 'pushed'],
        [`alpha/${id}`, 'pushed'],
      ]);
      expect(writtenOf(tenant).trees.sort()).toEqual([id, 'Login'].sort());
      expect(writtenOf(tenant).scripts).toContain(id);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(Object.hasOwn(Object.prototype, 'script')).toBe(false);
    }
  );
});

describe('the scripts that a split is given', () => {
  const journeys = () => ({
    alpha: { Login: journeyWith('Login', { scripts: [ZION] }) },
  });

  it('are the files of the scripts, and findings of the split of the scripts, and the file set owns no folder of scripts', () => {
    const result = splitJourneys({
      journeys: journeys(),
      scripts: {
        alpha: [
          SCRIPTS.alpha[0],
          SCRIPTS.alpha[3],
          { ...SCRIPTS.alpha[0], _id: 'not-text', name: 'Not Text', script: 5 },
        ],
      },
    });

    // the files of the configuration come first, then the texts, each in the order of its path
    expect(scriptFiles(result)).toEqual([
      CONFIG('alpha', ZION),
      CONFIG('alpha', GROOVY),
      'realms/alpha/scripts/scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.groovy',
      CONTENT('alpha', 'AUTHENTICATION_TREE_DECISION_NODE', 'Zion Decision'),
    ]);
    expect(result.fileSet.ownedFolders).toEqual(['realms/alpha/journeys']);
    expect(result.findings.map(({ kind }) => kind)).toEqual(['refused']);
  });

  it('are left out for a realm that is not written, and for a realm that has none of its own', () => {
    const result = splitJourneys({
      journeys: { '..': { Login: journeyWith('Login') }, ...journeys() },
      scripts: { '..': [SCRIPTS.alpha[0]], bravo: [SCRIPTS.alpha[0]] },
    });

    expect(scriptFiles(result)).toEqual([]);
    expect(result.findings.map(({ kind }) => kind)).toEqual(['refused']);
  });

  it('are taken from the realm of their own: one that only Object.prototype holds is none, and a realm named __proto__ is a realm like any other', async () => {
    await withPollutedPrototype({ alpha: [SCRIPTS.alpha[0]] }, () => {
      const none = splitJourneys({ journeys: journeys(), scripts: {} });
      expect(scriptFiles(none)).toEqual([]);
    });
    const proto = splitJourneys({
      journeys: Object.fromEntries([['__proto__', journeys().alpha]]),
      scripts: Object.fromEntries([['__proto__', [SCRIPTS.alpha[0]]]]),
    });

    expect(scriptFiles(proto, '__proto__')).toEqual([
      CONFIG('__proto__', ZION),
      CONTENT(
        '__proto__',
        'AUTHENTICATION_TREE_DECISION_NODE',
        'Zion Decision'
      ),
    ]);
  });

  it.each([
    ['entries that are not objects', [null, 5, 'text', true, [], undefined]],
    ['an entry that is a revoked Proxy', [revoked({})]],
    ['an entry with no id', [{ name: 'x', language: 'JAVASCRIPT' }]],
    ['a list that is not a list', 'text'],
    ['a list that is a revoked Proxy', revoked([])],
  ])(
    'never make the split throw, and say nothing of the caller, for %s',
    (_label, list) => {
      const result = splitJourneys({
        journeys: journeys(),
        scripts: { alpha: list as never },
      });

      expect(journeyFolders(result)).toEqual(['Login']);
      expect(JSON.stringify(result.findings)).not.toContain(CALLER_SECRET);
    }
  );
});

describe('a realm folder that is named like the default realm', () => {
  it('is the error of the realm, with nothing of the request that the reader failed, when the reader fails the second listing of the realms: no journey is written', async () => {
    // the files of the scripts of a realm are read with a list of the realms for this name (it means every realm), and a reader that
    // fails that listing fails after the folders of the journeys were read
    const files = Object.fromEntries(
      Object.entries(worldFiles())
        .filter(([path]) => path.startsWith('realms/alpha/'))
        .map(([path, content]) => [
          path.replace('realms/alpha/', 'realms/__default__realm__/'),
          content,
        ])
    );
    const inner = readerOf(files);
    const failure = Object.assign(new Error('the listing failed'), {
      config: { headers: { Authorization: `Bearer ${CALLER_SECRET}` } },
      request: { headers: { Authorization: `Bearer ${CALLER_SECRET}` } },
    });
    let listings = 0;
    const reader: FileSetReader = {
      listDirectory: (path) => {
        if (path === 'realms' && ++listings > 1) throw failure;
        return inner.listDirectory(path);
      },
      readFile: (path) => inner.readFile(path),
    };
    const tenant = pushWorldTenant();

    const outcomes = await pushJourneys({
      reader,
      select: { id: 'Login' },
      state: tenant.state,
    });

    expect(shownOutcomes(outcomes)).toEqual([['__default__realm__', 'error']]);
    expect(writeLines(tenant)).toEqual([]);
    expect(reachableTextOf(outcomes)).not.toContain(CALLER_SECRET);
  });
});
