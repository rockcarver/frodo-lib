/**
 * Run tests
 *
 *        npm run test:only Checks.defaultJourneys.unit
 *
 * `authn.default-journey-unprotected` and `oauth2.password-grant-door`, and what
 * they share with `journey.lockout-unbounded-guessing` and
 * `journey.lockout-not-enforced`, from the requests to the findings: the real sources and the real journey analysis
 * against a tenant in the process that holds settings, clients and journeys. No
 * recording and no tenant, and every name is made up.
 */
import { routedTenant, type Route } from '../../test/utils/AgentFamilyKit';
import {
  config,
  FAILURE,
  journey,
  ref,
  snapshot,
  SUCCESS,
} from '../../test/utils/SecurityJourneyKit';
import {
  AM,
  AUTHENTICATION,
  NODES,
  TREES,
} from '../../test/utils/SecurityJourneyTenantKit';
import { loadSecurityCatalogue } from './Catalogue';
import { runSecurityChecks } from './Evaluate';
import type { SessionGateSnapshot } from './Journeys/Analysis';
import Security from './SecurityOps';
import { createSecuritySourceReader } from './Sources';
import { readJourneysSecuritySource } from './Sources/Journeys';

const DEFAULT = 'authn.default-journey-unprotected';
const DOOR = 'oauth2.password-grant-door';
const GRANT = 'oauth2.client.password-grant';
const COOKIE = 'authn.tree-cookie-not-httponly';

const PROVIDER = `${AM}/realm-config/services/oauth-oidc`;
const CLIENTS = `${AM}/realm-config/agents/OAuth2Client`;
const OUTCOMES = ['TRUE', 'FALSE', 'LOCKED', 'CANCELLED', 'EXPIRED'];

/** A journey that asks for a user name and a password; a wrong one goes to `wrong`, `p` being the password again. */
const passwordJourney = (
  name: string,
  wrong: 'p' | typeof FAILURE,
  extra: Record<string, unknown> = {}
) =>
  journey(
    name,
    `${name}-u`,
    {
      [`${name}-u`]: ref('ValidatedUsernameNode', { outcome: `${name}-p` }),
      [`${name}-p`]: ref('ValidatedPasswordNode', { outcome: `${name}-g` }),
      [`${name}-g`]: ref('IdentityStoreDecisionNode', {
        TRUE: SUCCESS,
        FALSE: wrong === 'p' ? `${name}-p` : FAILURE,
        LOCKED: FAILURE,
        CANCELLED: FAILURE,
        EXPIRED: FAILURE,
      }),
    },
    extra
  );
const passwordNodes = (name: string) => [
  config(`${name}-u`, ['outcome']),
  config(`${name}-p`, ['outcome']),
  config(`${name}-g`, OUTCOMES),
];

const loop = (name = 'Login'): SessionGateSnapshot =>
  snapshot([passwordJourney(name, 'p')], passwordNodes(name));

const clean = (name = 'Login'): SessionGateSnapshot =>
  snapshot([passwordJourney(name, FAILURE)], passwordNodes(name));

/** `Login` only evaluates `Inner`, which is inner tree only and loops. */
const innerLoop = (): SessionGateSnapshot =>
  snapshot(
    [
      journey('Login', 'outer', {
        outer: ref('InnerTreeEvaluatorNode', {
          true: SUCCESS,
          false: FAILURE,
        }),
      }),
      passwordJourney('Inner', 'p', { innerTreeOnly: true }),
    ],
    [
      config('outer', ['true', 'false'], { tree: 'Inner' }),
      ...passwordNodes('Inner'),
    ]
  );

/**
 * A password journey whose wrong password is counted by a Retry Limit Decision
 * node, which ends at an Account Lockout node or at Failure.
 */
function retryJourney(name: string, end: 'lock' | 'fail'): SessionGateSnapshot {
  const base = passwordJourney(name, FAILURE);
  const nodes = {
    ...base.nodes,
    [`${name}-g`]: ref('IdentityStoreDecisionNode', {
      ...base.nodes[`${name}-g`].connections,
      FALSE: `${name}-r`,
    }),
    [`${name}-r`]: ref('RetryLimitDecisionNode', {
      Retry: `${name}-p`,
      Reject: end === 'lock' ? `${name}-l` : FAILURE,
    }),
    ...(end === 'lock'
      ? { [`${name}-l`]: ref('AccountLockoutNode', { outcome: FAILURE }) }
      : {}),
  };
  return snapshot(
    [{ ...base, nodes }],
    [
      ...passwordNodes(name),
      config(`${name}-r`, ['Retry', 'Reject'], {
        incrementUserAttributeOnFailure: true,
      }),
      ...(end === 'lock'
        ? [config(`${name}-l`, ['outcome'], { lockAction: 'LOCK' })]
        : []),
    ]
  );
}

/** The first journey of `base`, with the nodes of `stray`, which no wire of it leads to. */
const withStray = (
  base: SessionGateSnapshot,
  stray: SessionGateSnapshot
): SessionGateSnapshot =>
  snapshot(
    [
      {
        ...base.journeys[0],
        nodes: { ...base.journeys[0].nodes, ...stray.journeys[0].nodes },
      },
      ...base.journeys.slice(1),
    ],
    [...base.nodes, ...stray.nodes]
  );

/** `Login` evaluates `Inner`, whatever `Inner` is. */
const around = (inner: SessionGateSnapshot): SessionGateSnapshot =>
  snapshot(
    [innerLoop().journeys[0], { ...inner.journeys[0], innerTreeOnly: true }],
    [config('outer', ['true', 'false'], { tree: 'Inner' }), ...inner.nodes]
  );

const client = (id: string, grants: string[]) => ({
  _id: id,
  advancedOAuth2ClientConfig: { grantTypes: grants },
});

interface Realm {
  journeys?: SessionGateSnapshot;
  /** the status that every read of journeys or the provider answers, when it fails */
  journeysFail?: number;
  providerFails?: number;
  /** what the provider names for the password grant; `null` for a realm without a provider */
  grant?: string | null;
  clients?: unknown[];
  /** a node that no read answers */
  nodeFails?: string;
  /** what the tenant answers for a journey, in place of the journey */
  answers?: (tree: any) => unknown;
}

function tenantOf({
  journeys = clean(),
  journeysFail,
  providerFails,
  grant = '[Empty]',
  clients = [client('c1', ['password'])],
  nodeFails,
  answers = (tree) => tree,
}: Realm = {}) {
  const types = new Map<string, string>();
  for (const tree of journeys.journeys)
    for (const [id, node] of Object.entries(tree.nodes))
      types.set(id, node.nodeType);
  const nodes = journeys.nodes
    .filter((node) => node._id !== nodeFails)
    .map((node) => ({ ...node, _type: { _id: types.get(node._id) } }));
  const no = (status: number) => ({
    status,
    data: { code: status } as never,
  });
  const routes: Record<string, Route> = {
    [`GET ${AUTHENTICATION}`]: {
      data: {
        core: { orgConfig: 'Login', adminAuthModule: 'ldapService' },
        trees: { authenticationTreeCookieHttpOnly: false },
      } as never,
    },
    [`GET ${PROVIDER}`]: providerFails
      ? no(providerFails)
      : grant === null
        ? no(404)
        : {
            data: {
              advancedOAuth2Config: { passwordGrantAuthService: grant },
              coreOAuth2Config: { statelessTokensEnabled: true },
            } as never,
          },
    [`GET ${CLIENTS}*`]: { data: { result: clients } as never },
    [`GET ${TREES}?_queryFilter=true`]: journeysFail
      ? no(journeysFail)
      : { data: { result: journeys.journeys.map(answers) } as never },
    [`POST ${NODES}?_action=nextdescendents`]: {
      data: { result: nodes } as never,
    },
    // the nodes of a type, or one node by its id
    [`GET ${NODES}/*`]: ({ path }) => {
      const parts = path
        .slice(NODES.length + 1)
        .split('?')[0]
        .split('/');
      if (parts.length === 1)
        return {
          data: {
            result: nodes.filter((node) => node._type._id === parts[0]),
          } as never,
        };
      const node = nodes.find((entry) => entry._id === parts.at(-1));
      return node ? { data: node as never } : no(500);
    },
    'GET *': { data: { result: [] } },
    'POST *': { data: { result: [] } },
  };
  const tenant = routedTenant(routes);
  tenant.state.setServiceAccountId('service-account-1');
  tenant.state.setRealm('alpha');
  tenant.state.setPrintHandler(() => undefined);
  return tenant;
}

const checks = loadSecurityCatalogue({ mode: 'author' }).checks;

async function run(realm: Realm, ids: string[] = [DEFAULT, DOOR]) {
  const tenant = tenantOf(realm);
  const result = await runSecurityChecks({
    checks: checks.filter((check) => ids.includes(check.id)),
    realm: 'alpha',
    readSource: createSecuritySourceReader({
      realm: 'alpha',
      state: tenant.state,
    }),
  });
  return {
    ...result,
    paths: tenant.requests().map(({ method, path }) => `${method} ${path}`),
    found: result.findings.map((finding) => finding.check).sort(),
    unread: result.unreadable.map((entry) => entry.check).sort(),
  };
}

describe('the default journeys and the password-grant door, in a scan', () => {
  it('reports both for a loop in the journey of the realm, which the provider leaves the password grant to', async () => {
    const result = await run({ journeys: loop() });
    expect(result.unread).toEqual([]);
    expect(result.found).toEqual([DEFAULT, DOOR]);
    expect(
      result.findings.find((finding) => finding.check === DOOR).evidence
    ).toMatchObject({
      passwordGrantJourneySource: 'orgConfig',
      passwordGrantJourneyId: 'Login',
    });
  });

  it('reports both for a loop inside an inner journey, and names that journey', async () => {
    const result = await run({ journeys: innerLoop() });
    expect(result.found).toEqual([DEFAULT, DOOR]);
    expect(
      result.findings.map(
        (finding) =>
          finding.evidence.defaultJourneyInnerId ??
          finding.evidence.passwordGrantJourneyInnerId
      )
    ).toEqual(['Inner', 'Inner']);
  });

  it('reports nothing where the wrong password ends at Failure', async () => {
    const result = await run({});
    expect(result.found).toEqual([]);
    expect(result.unread).toEqual([]);
    expect(result.evaluatedChecks.sort()).toEqual([DEFAULT, DOOR]);
  });

  it('reports both checks as unreadable, never as passed, when the journeys cannot be read, and runs the others', async () => {
    const result = await run({ journeysFail: 500 }, [
      DEFAULT,
      DOOR,
      GRANT,
      COOKIE,
    ]);
    expect(result.unread).toEqual([DEFAULT, DOOR]);
    expect(result.evaluatedChecks.sort()).toEqual([COOKIE, GRANT].sort());
    expect(result.found).toEqual([COOKIE, GRANT].sort());
    expect(result.unreadable[0].error).toContain('HTTP 500');
  });

  // the nodes of a journey are read in more than one pass: both count
  it.each(['Login-g', 'Login-p'])(
    'is unreadable, never passed, when the node %s of a named journey cannot be read',
    async (nodeFails) => {
      const result = await run({ nodeFails });
      expect(result.unread).toEqual([DEFAULT, DOOR]);
      expect(result.found).toEqual([]);
      expect(result.evaluatedChecks).toEqual([]);
    }
  );

  it('reads a clean inner journey as neither a finding nor unread', async () => {
    const realm = innerLoop();
    // the wrong password of the inner journey now ends at Failure
    realm.journeys[1].nodes['Inner-g'].connections.FALSE = FAILURE;
    const result = await run({ journeys: realm });
    expect(result.found).toEqual([]);
    expect(result.unread).toEqual([]);
  });

  it('is unreadable when the provider cannot be read and the other settings show no gap', async () => {
    const result = await run({ providerFails: 500 });
    expect(result.unread).toEqual([DEFAULT, DOOR]);
    expect(result.evaluatedChecks).toEqual([]);
  });

  it('keeps the finding of another setting when the provider cannot be read', async () => {
    const result = await run({ journeys: loop(), providerFails: 500 });
    expect(result.found).toEqual([DEFAULT]);
    expect(result.unread).toEqual([DOOR]);
  });

  it('has no password-grant door in a realm without an OAuth2 provider, and reads that as clean', async () => {
    const result = await run({ journeys: loop(), grant: null });
    expect(result.found).toEqual([DEFAULT]);
    expect(result.unread).toEqual([]);
  });

  it('leaves a client without the password grant alone, whether or not the journeys can be read', async () => {
    const result = await run(
      { journeysFail: 500, clients: [client('c1', ['implicit'])] },
      [DOOR]
    );
    expect(result.unread).toEqual([]);
    expect(result.evaluatedChecks).toEqual([DOOR]);
    // and nothing is read for the door
    expect(result.paths.filter((path) => !path.includes(CLIENTS))).toEqual([]);
  });

  it('reads the nodes that the named journeys need, and not all nodes of the realm', async () => {
    const result = await run({ journeys: loop() }, [DEFAULT]);
    expect(result.found).toEqual([DEFAULT]);
    expect(result.paths).not.toContain(`POST ${NODES}?_action=nextdescendents`);
  });

  it('is located by its id from the pages of clients that the search kept', async () => {
    const security = Security(tenantOf({ journeys: loop() }).state);
    const report = await security.scan({ realm: 'alpha', checks: [DOOR] });
    expect(report.findings.map((finding) => finding.check)).toEqual([DOOR]);
    const found = await security.find(report.findings[0].id, {
      realm: 'alpha',
    });
    expect(found.findings.map((finding) => finding.check)).toEqual([DOOR]);
  });
});

const UNBOUNDED = 'journey.lockout-unbounded-guessing';
const NOT_ENFORCED = 'journey.lockout-not-enforced';
const LOCKOUT_CHECKS = [DEFAULT, DOOR, UNBOUNDED, NOT_ENFORCED];

describe('only what the wires from the entry node lead to counts', () => {
  const scan = (journeys: SessionGateSnapshot) =>
    run({ journeys }, LOCKOUT_CHECKS);

  it.each([
    [
      'a loop that no wire leads to, beside a path that ends at Failure',
      withStray(clean(), loop('Stray')),
    ],
    [
      'a Retry Limit without a lock that no wire leads to, beside one with a lock',
      withStray(retryJourney('Login', 'lock'), retryJourney('Stray', 'fail')),
    ],
    [
      'a loop that no wire of an inner journey leads to',
      around(withStray(clean('Inner'), loop('Stray'))),
    ],
  ])('finds nothing in %s', async (_n, journeys) => {
    const result = await scan(journeys);
    expect(result.found).toEqual([]);
    expect(result.unread).toEqual([]);
    expect(result.evaluatedChecks.sort()).toEqual([...LOCKOUT_CHECKS].sort());
  });

  it.each([
    ['a loop', loop(), UNBOUNDED],
    [
      'a Retry Limit without a lock',
      retryJourney('Login', 'fail'),
      NOT_ENFORCED,
    ],
  ])('still finds %s that the entry leads to', async (_n, journeys, check) => {
    const result = await scan(journeys);
    expect(result.found).toEqual([DEFAULT, check, DOOR].sort());
  });

  it.each([
    [
      'an inner journey evaluator',
      ref('InnerTreeEvaluatorNode', { true: 'Login-u', false: FAILURE }),
      config('before', ['true', 'false'], { tree: 'Other' }),
    ],
    [
      'a page',
      ref('PageNode', { outcome: 'Login-u' }),
      config('before', ['outcome'], { nodes: [] }),
    ],
  ])('still finds a loop behind %s', async (_n, node, held) => {
    const looping = loop();
    const result = await scan(
      snapshot(
        [
          {
            ...looping.journeys[0],
            entryNodeId: 'before',
            nodes: { ...looping.journeys[0].nodes, before: node },
          },
          ...clean('Other').journeys,
        ],
        [...looping.nodes, ...clean('Other').nodes, held]
      )
    );
    expect(
      result.findings
        .filter((finding) => finding.check === UNBOUNDED)
        .map((finding) => finding.subject.id)
    ).toEqual(['Login']);
    expect(result.found).toContain(DEFAULT);
  });
});

describe('a journey whose wiring cannot be read', () => {
  const login = (change: (tree: any) => unknown) => (tree: any) =>
    tree._id === 'Login' ? change(tree) : tree;
  const node = (change: (node: any) => unknown) =>
    login((tree) => ({
      ...tree,
      nodes: { ...tree.nodes, 'Login-g': change(tree.nodes['Login-g']) },
    }));

  it.each([
    ['no nodes', login(({ nodes, ...tree }) => tree)],
    ['nodes that are a text', login((tree) => ({ ...tree, nodes: 'junk' }))],
    ['nodes that are a list', login((tree) => ({ ...tree, nodes: [] }))],
    ['a node that is a number', node(() => 7)],
    ['a node with no type', node(({ nodeType, ...rest }) => rest)],
    [
      'a node type that cannot be a text',
      node((held) => ({ ...held, nodeType: { toString: 1 } })),
    ],
    [
      'connections that are a text',
      node((held) => ({ ...held, connections: 'x' })),
    ],
    [
      'a connection that is a number',
      node((held) => ({ ...held, connections: { TRUE: 7 } })),
    ],
    [
      'a connection to a node that is not there',
      node((held) => ({ ...held, connections: { TRUE: 'gone' } })),
    ],
    ['no entry node', login(({ entryNodeId, ...tree }) => tree)],
    [
      'an entry node that it does not hold',
      login((tree) => ({ ...tree, entryNodeId: 'gone' })),
    ],
    [
      'an entry node named like a property of every object',
      login((tree) => ({ ...tree, entryNodeId: 'constructor' })),
    ],
  ])('makes both checks unreadable, never passed: %s', async (_n, answers) => {
    const result = await run({ answers });
    expect(result.unread).toEqual([DEFAULT, DOOR]);
    expect(result.found).toEqual([]);
    expect(result.evaluatedChecks).toEqual([]);
  });

  it('still runs the journey checks beside a node type that cannot be a text', async () => {
    const result = await run(
      {
        answers: node((held) => ({ ...held, nodeType: { toString: 1 } })),
      },
      LOCKOUT_CHECKS
    );
    expect(result.evaluatedChecks.sort()).toEqual(
      [UNBOUNDED, NOT_ENFORCED].sort()
    );
  });

  it('does the same for an inner journey', async () => {
    const result = await run({
      journeys: around(clean('Inner')),
      answers: (tree) =>
        tree._id === 'Inner' ? { ...tree, entryNodeId: 'gone' } : tree,
    });
    expect(result.unread).toEqual([DEFAULT, DOOR]);
  });

  it('keeps a finding that the rest of the journey shows', async () => {
    const result = await run({
      journeys: loop(),
      answers: login((tree) => ({
        ...tree,
        nodes: { ...tree.nodes, stray: 7 },
      })),
    });
    expect(result.found).toEqual([DEFAULT, DOOR]);
    expect(result.unread).toEqual([]);
  });

  it('reads a journey that is wired straight to Success as read, and clean', async () => {
    const result = await run({
      answers: login((tree) => ({ ...tree, entryNodeId: SUCCESS, nodes: {} })),
    });
    expect(result.found).toEqual([]);
    expect(result.unread).toEqual([]);
  });
});

describe('the records of the journeys that a setting names', () => {
  const realm = clean();

  /** Read `Login` with the node reads limited, when the bulk read holds no node. */
  async function read(maxNodeReads: number) {
    const asked: string[] = [];
    const [record] = (await readJourneysSecuritySource(
      {
        state: tenantOf().state,
        scope: { subjects: ['Login'] },
        innerJourneys: true,
        maxNodeReads,
      },
      {
        readJourneys: async () => realm.journeys as never,
        readNodes: async () => [],
        readNode: async ({ nodeId, nodeType }) => {
          asked.push(nodeId);
          return {
            ...realm.nodes.find((node) => node._id === nodeId),
            _type: { _id: nodeType },
          } as never;
        },
        readScripts: async () => [],
        readCustomNodes: async () => [],
      }
    )) as { nodesUnread?: boolean }[];
    return { asked, nodesUnread: record.nodesUnread };
  }

  it('say whether the limit of node reads left a node of the journey out', async () => {
    const short = await read(1);
    expect(short.asked).toEqual(['Login-g']);
    expect(short.nodesUnread).toBe(true);
    const enough = await read(10);
    expect(enough.asked).toContain('Login-p');
    expect(enough.nodesUnread).toBe(false);
  });
});
