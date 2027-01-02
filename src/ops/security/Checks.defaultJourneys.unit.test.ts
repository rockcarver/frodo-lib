/**
 * Run tests
 *
 *        npm run test:only Checks.defaultJourneys.unit
 *
 * `authn.default-journey-unprotected` and `oauth2.password-grant-door`, from the
 * requests to the findings: the real sources and the real journey analysis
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
}

function tenantOf({
  journeys = clean(),
  journeysFail,
  providerFails,
  grant = '[Empty]',
  clients = [client('c1', ['password'])],
  nodeFails,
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
      : { data: { result: journeys.journeys } as never },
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
