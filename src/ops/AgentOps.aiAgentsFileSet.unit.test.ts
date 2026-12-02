/**
 * Run tests
 *
 *        npm run test:only -- src/ops/AgentOps.aiAgentsFileSet
 *
 * The AI agents as a file set (`pullAiAgentsConfig`, `pushAiAgentsConfig`, `splitAiAgentsConfig` and `mergeAiAgentsConfig` in
 * `src/ops/AgentOps.ts`): what is about this type alone. An AI agent is an object of Access Management and, on Cloud and ForgeOps,
 * an identity in IDM with owners and privileges, and one file holds both. What every type that has a list of objects in every
 * realm has (the golden folder, the realms, the overrides, the ids, a key set, the push of a file that cannot be used) is in the
 * shared suite `ConfigTypeRegistry.realmLists.unit.test.ts`; the walk that every agent type has one owner is in
 * `AgentOps.fileSetOwners.unit.test.ts`.
 *
 * Tested here: the requests of a pull (the identities and the privileges once for all the agents, the users and the applications
 * named with one request for each chunk of them), a user or an application that no longer exists, a realm that has no identity
 * (a classic deployment) or has its feature closed; the push in the order of its parts and what happens when one fails, a user
 * or an application that is found by name and has no match or several, a privilege that exists and is updated and never removed;
 * the functions that find names, and what the functions that handle every agent type still do for an AI agent.
 *
 * Hermetic: made-up agents, users and applications, a tenant that is an axios adapter, a reader over memory; no tenant, no
 * recording.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrodoLib } from '../lib/FrodoLib';
import { type State } from '../shared/State';
import {
  AI_IDENTITY_SCHEMA,
  AI_PRIVILEGE_SCHEMA,
  aiAgentPullRoutes,
  amRealm,
  idmQueryPath,
  listAnswer,
  routedTenant,
  typesAnswer,
  typesRoute,
  type AiAgentsOfRealm,
  type Route,
} from '../test/utils/AgentFamilyKit';
import {
  everythingOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import {
  aiAgentsConfigType,
  importAgent,
  mergeAiAgentsConfig,
  pullAiAgentsConfig,
  pushAiAgentsConfig,
  putAiAgentPrivilege,
  readAgentByTypeAndId,
  readAiAgentsOfRealm,
  readAiAgentTypeState,
  resolveApplicationIdsByName,
  resolveUserIdsByName,
  splitAiAgentsConfig,
} from './AgentOps';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'aiagents'
);
const ENTITIES: Record<string, AiAgentsOfRealm> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);

const BASE = (realm: string) => `${amRealm(realm)}/realm-config/agents/AIAgent`;
const LIST = (realm: string) => `GET ${BASE(realm)}?_queryFilter=true`;
const PUT_AGENT = (realm: string, id: string) =>
  `PUT ${BASE(realm)}/${id}` as const;
const FOLDER = (realm: string) => `realms/${realm}/realm-config/agents/AIAgent`;
const IDENTITY = 'c1c1c1c1-0001-4001-8001-000000000001';
const PRIVILEGE_ONE = 'f0f0f0f0-0001-4001-8001-000000000001';
const PRIVILEGE_TWO = 'f0f0f0f0-0002-4002-8002-000000000002';
const SCHEMA_PRIVILEGE = 'GET /openidm/schema/managed/alpha_aiagentprivilege';
const PUT_PRIVILEGE = (id: string) =>
  `PUT /openidm/managed/alpha_aiagentprivilege/${id}`;
const PATCH_PRIVILEGE = (id: string) =>
  `PATCH /openidm/managed/alpha_aiagentprivilege/${id}`;
const PATCH_IDENTITY = `PATCH /openidm/managed/alpha_aiagent/${IDENTITY}`;
const USERS = (names: string[]) =>
  `GET ${idmQueryPath('alpha_user', names.map((n) => `userName eq ${JSON.stringify(n)}`).join(' or '), ['_id', 'userName'])}`;
const APPLICATIONS = (names: string[]) =>
  `GET ${idmQueryPath('alpha_application', names.map((n) => `name eq ${JSON.stringify(n)}`).join(' or '), ['_id', 'name'])}`;

const file = (id: string, more: Record<string, unknown> = {}) =>
  `${JSON.stringify({ _id: id, ...more })}\n`;
const answerOf = (...objects: Record<string, unknown>[]): Route => ({
  data: { result: objects, pagedResultsCookie: null },
});

/** What the tenant answers to the write of the object of Access Management: the agent with the id of its identity. */
const WRITTEN = (id: string, identity: string = IDENTITY): Route => ({
  data: {
    _id: id,
    aiAgentIdentityUid: { inherited: false, value: identity },
  },
});

/**
 * The routes of a push of one AI agent whose file is `banking-assistant` of the golden folder: the realm offers the type, the
 * agent is written, the privileges are created, and every link is accepted. The users `neo` and `trinity` and the application
 * `Zion Portal` exist once each. A test replaces the routes it is about.
 * @param {Record<string, Route>} more routes that replace these
 * @returns {Record<string, Route>} the routes
 */
function pushRoutes(more: Record<string, Route> = {}): Record<string, Route> {
  return {
    [typesRoute('alpha')]: typesAnswer('AIAgent'),
    [LIST('alpha')]: listAnswer(),
    [PUT_AGENT('alpha', 'banking-assistant')]: WRITTEN('banking-assistant'),
    [SCHEMA_PRIVILEGE]: { data: AI_PRIVILEGE_SCHEMA },
    [PUT_PRIVILEGE(PRIVILEGE_ONE)]: { data: {} },
    [PUT_PRIVILEGE(PRIVILEGE_TWO)]: { data: {} },
    [PATCH_PRIVILEGE(PRIVILEGE_ONE)]: { data: {} },
    [PATCH_PRIVILEGE(PRIVILEGE_TWO)]: { data: {} },
    'PATCH /openidm/managed/alpha_application/*': { data: {} },
    'PATCH /openidm/managed/alpha_group/*': { data: {} },
    [PATCH_IDENTITY]: { data: {} },
    [USERS(['neo', 'trinity'])]: answerOf(
      { _id: 'u-neo', userName: 'neo' },
      { _id: 'u-trinity', userName: 'trinity' }
    ),
    [APPLICATIONS(['Zion Portal'])]: answerOf({
      _id: 'a-zion',
      name: 'Zion Portal',
    }),
    ...more,
  };
}

const bankingFile = () =>
  readFileSync(
    join(GOLDEN, 'files', FOLDER('alpha'), 'banking-assistant.json'),
    'utf8'
  );
const bankingObject = () =>
  JSON.parse(bankingFile()) as Record<string, unknown>;
const bankingReader = (object: Record<string, unknown> = bankingObject()) =>
  readerOf({ [`${FOLDER('alpha')}/b.json`]: `${JSON.stringify(object)}\n` });

/** The requests that wrote something to IDM or to Access Management, as lines. */
const writesOf = (tenant: {
  requests: () => { method: string; path: string; body: unknown }[];
}) =>
  tenant
    .requests()
    .filter(({ method }) => method !== 'GET' && method !== 'POST')
    .map(({ method, path }) => `${method} ${path}`);

const ONE_PUSH = async (tenant: { state: State }, reader = bankingReader()) =>
  pushAiAgentsConfig({ reader, realm: 'alpha', state: tenant.state });

describe('the descriptor', () => {
  it('lists the AI agents after the applications, with the fields that their owner gave them: every deployment, a realm each, not static', () => {
    expect(aiAgentsConfigType).toEqual({
      key: 'aiagents',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 395,
      importOrder: 1395,
      pull: pullAiAgentsConfig,
      push: pushAiAgentsConfig,
    });
  });
});

describe('the pull', () => {
  it('reads the identities and the privileges of a realm once for all its agents, and names the users and the applications with one request for each kind', async () => {
    const expectation = aiAgentPullRoutes('alpha', ENTITIES.alpha);
    const tenant = routedTenant(expectation.routes);

    const result = await pullAiAgentsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual(expectation.requests);
    const seen = tenant.seen();
    expect(
      seen.filter((line) => line.includes('/schema/managed/'))
    ).toHaveLength(2);
    expect(seen.filter((line) => line.includes('alpha_user'))).toHaveLength(1);
    expect(
      seen.filter((line) => line.includes('alpha_application'))
    ).toHaveLength(1);
    expect(result.fileSet.files).toHaveLength(2);
  });

  it('writes the owners and the subjects by user name and the resource by application name, sorted, and a group by its id', async () => {
    const tenant = routedTenant(
      aiAgentPullRoutes('alpha', ENTITIES.alpha).routes
    );

    const result = await pullAiAgentsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    const banking = JSON.parse(
      result.fileSet.files.find((f) =>
        f.path.endsWith('banking-assistant.json')
      )?.content as string
    );
    expect(banking._aiAgentIdentity.owners).toEqual(['neo', 'trinity']);
    expect(banking._aiAgentIdentity._privileges[1]).toMatchObject({
      resource: 'Zion Portal',
      subjectGroups: ['Advisors', 'Customers'],
      subjects: ['neo'],
    });
    // what the tenant derives and mints is not in the file, and no id of a user or an application is
    const text = JSON.stringify(banking);
    for (const minted of [
      '11111111-1111-4111-8111-111111111111',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'agentID',
      'subjectIDs',
      'resourceData',
    ]) {
      expect(text).not.toContain(minted);
    }
  });

  it('names the users in chunks of 40 ids: 85 owners are three requests, in the order of the ids', async () => {
    const owners = Array.from({ length: 85 }, (_, index) => {
      const id = `user-${String(index).padStart(3, '0')}`;
      return {
        _ref: `managed/alpha_user/${id}`,
        _refResourceCollection: 'managed/alpha_user',
        _refResourceId: id,
      };
    });
    const data: AiAgentsOfRealm = {
      agents: [
        {
          ...ENTITIES.alpha.agents[0],
        },
      ],
      identities: [{ ...ENTITIES.alpha.identities[0], owners, privileges: [] }],
      privileges: [],
      users: Object.fromEntries(
        owners.map((owner) => [
          owner._refResourceId,
          `name-${owner._refResourceId}`,
        ])
      ),
      applications: {},
    };
    const expectation = aiAgentPullRoutes('alpha', data);
    const tenant = routedTenant(expectation.routes);
    // the kit answers one request for all the users: answer each chunk of 40 instead
    for (const key of Object.keys(expectation.routes)) {
      if (key.includes('alpha_user')) delete expectation.routes[key];
    }
    const chunks: string[][] = [];
    const ids = owners.map((owner) => owner._refResourceId).sort();
    for (let start = 0; start < ids.length; start += 40) {
      chunks.push(ids.slice(start, start + 40));
    }
    tenant.route(
      Object.fromEntries(
        chunks.map((chunk) => [
          `GET ${idmQueryPath('alpha_user', chunk.map((id) => `_id eq ${JSON.stringify(id)}`).join(' or '), ['_id', 'userName'])}`,
          answerOf(...chunk.map((id) => ({ _id: id, userName: `name-${id}` }))),
        ])
      )
    );

    const result = await pullAiAgentsConfig({
      realm: 'alpha',
      select: { alpha: [data.agents[0]._id] },
      state: tenant.state,
    });

    expect(
      tenant.seen().filter((line) => line.includes('alpha_user'))
    ).toHaveLength(3);
    const banking = JSON.parse(result.fileSet.files[0].content);
    expect(banking._aiAgentIdentity.owners).toHaveLength(85);
    expect(banking._aiAgentIdentity.owners.slice(0, 2)).toEqual([
      'name-user-000',
      'name-user-001',
    ]);
  });

  it('says for a user or an application that no longer exists that the agent names it, and leaves it out of the file', async () => {
    const data: AiAgentsOfRealm = {
      ...ENTITIES.alpha,
      users: {},
      applications: {},
    };
    const tenant = routedTenant(aiAgentPullRoutes('alpha', data).routes);

    const result = await pullAiAgentsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha/banking-assistant',
        message:
          'a user that it names does not exist in the realm, so the user is not in the file',
      },
      {
        kind: 'notice',
        id: 'alpha/banking-assistant',
        message:
          'an application that a privilege names does not exist in the realm, so the privilege has no resource in the file',
      },
    ]);
    const banking = JSON.parse(
      result.fileSet.files.find((f) =>
        f.path.endsWith('banking-assistant.json')
      )?.content as string
    );
    expect(banking._aiAgentIdentity).not.toHaveProperty('owners');
    expect(banking._aiAgentIdentity._privileges[1]).not.toHaveProperty(
      'resource'
    );
    expect(banking._aiAgentIdentity._privileges[1]).not.toHaveProperty(
      'subjects'
    );
  });

  it('has no identity to read on a classic deployment: no request for it, and no `_aiAgentIdentity` in the file', async () => {
    const expectation = aiAgentPullRoutes('alpha', {
      ...ENTITIES.alpha,
      identities: [],
      privileges: [],
    });
    const agentOnly = Object.fromEntries(
      Object.entries(expectation.routes).filter(
        ([key]) => !key.includes('/openidm/')
      )
    );
    const tenant = routedTenant(agentOnly, { deployment: 'classic' });

    const result = await pullAiAgentsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen().filter((line) => line.includes('/openidm/'))).toEqual(
      []
    );
    expect(result.fileSet.files).toHaveLength(2);
    for (const { content } of result.fileSet.files) {
      expect(JSON.parse(content)).not.toHaveProperty('_aiAgentIdentity');
    }
  });

  it('is a notice and owns no folder for a realm that lists the type and has its feature closed (the platform answers 501), and never enables it', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('AIAgent'),
      [LIST('alpha')]: { status: 501, data: { message: 'Not Implemented' } },
    });

    const result = await pullAiAgentsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha',
        message: 'the realm does not offer this type of object',
      },
    ]);
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(
      tenant
        .requests()
        .filter(({ method }) => method !== 'GET' && method !== 'POST')
    ).toEqual([]);
  });

  it('says for an id that was named in a realm that has its feature closed that it could not be read', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('AIAgent'),
      [`GET ${BASE('alpha')}/gone`]: {
        status: 501,
        data: { message: 'Not Implemented' },
      },
    });

    const result = await pullAiAgentsConfig({
      select: { alpha: ['gone'] },
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/gone',
        message: 'its realm does not offer this type of object',
      },
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('gives an agent that has no identity a file of its object alone, and asks for no identity when none of the agents has one', async () => {
    const { aiAgentIdentityUid: _uid, ...bare } = ENTITIES.alpha
      .agents[1] as Record<string, unknown>;
    void _uid;
    const data: AiAgentsOfRealm = {
      agents: [bare as AiAgentsOfRealm['agents'][number]],
      identities: [],
      privileges: [],
      users: {},
      applications: {},
    };
    const expectation = aiAgentPullRoutes('alpha', data);
    const tenant = routedTenant(expectation.routes);

    const result = await pullAiAgentsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual(expectation.requests);
    expect(tenant.seen().filter((line) => line.includes('/openidm/'))).toEqual(
      []
    );
    expect(JSON.parse(result.fileSet.files[0].content)).not.toHaveProperty(
      '_aiAgentIdentity'
    );
  });

  it('is the split of the same answers, as the pure function gives it', async () => {
    const tenant = routedTenant(
      aiAgentPullRoutes('alpha', ENTITIES.alpha).routes
    );
    const pulled = await pullAiAgentsConfig({
      realm: 'alpha',
      state: tenant.state,
    });
    const reading = routedTenant(
      aiAgentPullRoutes('alpha', ENTITIES.alpha).routes
    );
    reading.state.setRealm('alpha');
    const read = await readAiAgentsOfRealm({ state: reading.state });

    const split = splitAiAgentsConfig({ agents: { alpha: read.agents } });

    expect(split.fileSet.files).toEqual(pulled.fileSet.files);
  });
});

describe('readAiAgentTypeState', () => {
  it.each([
    ['absent', { [typesRoute('alpha')]: typesAnswer('WebAgent') }],
    [
      'closed',
      {
        [typesRoute('alpha')]: typesAnswer('AIAgent'),
        [LIST('alpha')]: { status: 501, data: {} },
      },
    ],
    [
      'open',
      {
        [typesRoute('alpha')]: typesAnswer('AIAgent'),
        [LIST('alpha')]: listAnswer(),
      },
    ],
  ])('is %s', async (expected, routes) => {
    const tenant = routedTenant(routes as Record<string, Route>);
    tenant.state.setRealm('alpha');

    expect(await readAiAgentTypeState({ state: tenant.state })).toBe(expected);
  });

  it('fails with an error that names the realm when the realm cannot be asked, and never reports the type as closed for another failure', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('AIAgent'),
      [LIST('alpha')]: { status: 500, data: {} },
    });
    tenant.state.setRealm('alpha');

    await expect(readAiAgentTypeState({ state: tenant.state })).rejects.toThrow(
      'Error finding out whether the alpha realm offers AI agents'
    );
  });
});

describe('the functions that find names', () => {
  const state = (routes: Record<string, Route>) => {
    const tenant = routedTenant(routes);
    tenant.state.setRealm('alpha');
    return tenant;
  };

  it('gives each user name the ids that have it: none for a name that no user has, several for a name that more than one has', async () => {
    const tenant = state({
      [USERS(['neo', 'ghost', 'smith'])]: answerOf(
        { _id: 'u1', userName: 'neo' },
        { _id: 'u2', userName: 'smith' },
        { _id: 'u3', userName: 'smith' }
      ),
    });

    const found = await resolveUserIdsByName({
      names: ['neo', 'ghost', 'smith'],
      state: tenant.state,
    });

    expect(Object.fromEntries(found)).toEqual({
      neo: ['u1'],
      ghost: [],
      smith: ['u2', 'u3'],
    });
  });

  it('takes a candidate for an answer only when its name is the name, character for character: the query may ignore case', async () => {
    const tenant = state({
      [USERS(['Neo'])]: answerOf({ _id: 'u1', userName: 'neo' }),
    });

    const found = await resolveUserIdsByName({
      names: ['Neo'],
      state: tenant.state,
    });

    expect(Object.fromEntries(found)).toEqual({ Neo: [] });
  });

  it('finds the applications by name, and asks once for a name that is given twice', async () => {
    const tenant = state({
      [APPLICATIONS(['Zion Portal'])]: answerOf({
        _id: 'a1',
        name: 'Zion Portal',
      }),
    });

    const found = await resolveApplicationIdsByName({
      names: ['Zion Portal', 'Zion Portal'],
      state: tenant.state,
    });

    expect(Object.fromEntries(found)).toEqual({ 'Zion Portal': ['a1'] });
    expect(tenant.seen()).toHaveLength(1);
  });

  it('asks in chunks of 40 names, and never puts a name into the query other than as a quoted text', async () => {
    const names = Array.from({ length: 41 }, (_, index) => `n${index}`);
    const tenant = state({
      [USERS(names.slice(0, 40))]: answerOf(),
      [USERS(names.slice(40))]: answerOf(),
    });
    await resolveUserIdsByName({ names, state: tenant.state });
    expect(tenant.seen()).toHaveLength(2);

    const hostile = state({
      [USERS(['a" or userName eq "b'])]: answerOf(),
    });
    await resolveUserIdsByName({
      names: ['a" or userName eq "b'],
      state: hostile.state,
    });
    expect(hostile.seen()).toHaveLength(1);
  });

  it('fails with an error that says what was being found when the realm cannot be queried', async () => {
    const tenant = state({
      [USERS(['neo'])]: { status: 500, data: {} },
    });

    await expect(
      resolveUserIdsByName({ names: ['neo'], state: tenant.state })
    ).rejects.toThrow(
      'Error finding the users of the alpha realm by their names'
    );
  });
});

describe('the push', () => {
  it('writes the object of Access Management, then each privilege in the order of its id, and then the owners, and finds the names with one request for each kind', async () => {
    const tenant = routedTenant(pushRoutes());

    const outcomes = await ONE_PUSH(tenant);

    expect(outcomes).toEqual([{ id: 'alpha/banking-assistant' }]);
    expect(tenant.seen()).toEqual([
      typesRoute('alpha'),
      LIST('alpha'),
      PUT_AGENT('alpha', 'banking-assistant'),
      USERS(['neo', 'trinity']),
      APPLICATIONS(['Zion Portal']),
      SCHEMA_PRIVILEGE,
      PUT_PRIVILEGE(PRIVILEGE_ONE),
      PATCH_PRIVILEGE(PRIVILEGE_ONE),

      PUT_PRIVILEGE(PRIVILEGE_TWO),
      PATCH_PRIVILEGE(PRIVILEGE_TWO),
      PATCH_PRIVILEGE(PRIVILEGE_TWO),
      'PATCH /openidm/managed/alpha_application/a-zion',
      PATCH_PRIVILEGE(PRIVILEGE_TWO),
      'PATCH /openidm/managed/alpha_group/Advisors',
      'PATCH /openidm/managed/alpha_group/Customers',
      PATCH_PRIVILEGE(PRIVILEGE_TWO),
      PATCH_IDENTITY,
    ]);
  });

  it('links the users that the file names by their ids, and sends no name to the tenant as an id', async () => {
    const tenant = routedTenant(pushRoutes());

    await ONE_PUSH(tenant);

    const patches = tenant
      .requests()
      .filter(({ method }) => method === 'PATCH')
      .map(({ path, body }) => ({ path, body: JSON.stringify(body) }));
    const owners = patches.find(({ path }) => path.endsWith(IDENTITY));
    expect(owners?.body).toContain('managed/alpha_user/u-neo');
    expect(owners?.body).toContain('managed/alpha_user/u-trinity');
    for (const { body } of patches) {
      expect(body).not.toContain('"_refResourceId":"neo"');
    }
  });

  it('updates a privilege that exists to what the file says, and writes nothing else to it: the privileges that the file does not name are never touched or removed', async () => {
    let puts = 0;
    const tenant = routedTenant(
      pushRoutes({
        [PUT_PRIVILEGE(PRIVILEGE_ONE)]: () => {
          puts += 1;
          // the first write is the create, which the tenant refuses because the privilege exists; the second is the update
          return puts === 1
            ? { status: 412, data: { message: 'Precondition Failed' } }
            : { data: {} };
        },
      })
    );

    const outcomes = await ONE_PUSH(tenant);

    expect(outcomes).toEqual([{ id: 'alpha/banking-assistant' }]);
    expect(puts).toBe(2);
    expect(
      tenant.requests().filter(({ method }) => method === 'DELETE')
    ).toEqual([]);
    // only the two privileges of the file were written
    expect(
      new Set(
        tenant
          .requests()
          .filter(
            ({ method, path }) =>
              method === 'PUT' && path.includes('aiagentprivilege')
          )
          .map(({ path }) => path.split('/').pop())
      )
    ).toEqual(new Set([PRIVILEGE_ONE, PRIVILEGE_TWO]));
  });

  it('writes the privileges in the order of their ids, whatever the order of the file', async () => {
    const object = bankingObject();
    const identity = object._aiAgentIdentity as { _privileges: unknown[] };
    identity._privileges.reverse();
    const tenant = routedTenant(pushRoutes());

    await ONE_PUSH(tenant, bankingReader(object));

    expect(
      tenant
        .seen()
        .filter(
          (line) => line.startsWith('PUT') && line.includes('aiagentprivilege')
        )
    ).toEqual([PUT_PRIVILEGE(PRIVILEGE_ONE), PUT_PRIVILEGE(PRIVILEGE_TWO)]);
  });

  it('leaves the owners of an identity as they are when the file names none, and removes no privilege that the file does not name', async () => {
    const object = bankingObject();
    (object._aiAgentIdentity as { owners?: string[] }).owners = [];
    const tenant = routedTenant(
      pushRoutes({
        [USERS(['neo'])]: answerOf({ _id: 'u-neo', userName: 'neo' }),
      })
    );

    const outcomes = await ONE_PUSH(tenant, bankingReader(object));

    expect(outcomes).toEqual([{ id: 'alpha/banking-assistant' }]);
    expect(
      tenant
        .requests()
        .filter(
          ({ method, path }) => path.endsWith(IDENTITY) && method !== 'GET'
        )
    ).toEqual([]);
    expect(
      tenant.requests().filter(({ method }) => method === 'DELETE')
    ).toEqual([]);
  });

  it('writes the agent only, and no request goes to IDM, when the file has no identity', async () => {
    const { _aiAgentIdentity: _identity, ...agentOnly } = bankingObject();
    void _identity;
    const tenant = routedTenant(pushRoutes());

    const outcomes = await ONE_PUSH(tenant, bankingReader(agentOnly));

    expect(outcomes).toEqual([{ id: 'alpha/banking-assistant' }]);
    expect(tenant.seen().filter((line) => line.includes('/openidm/'))).toEqual(
      []
    );
  });

  it('finds the names once for the realm, whatever the number of agents that name them', async () => {
    const second = {
      ...bankingObject(),
      _id: 'second-agent',
      aiAgentIdentityUid: 'c1c1c1c1-0003-4003-8003-000000000003',
    };
    const tenant = routedTenant(
      pushRoutes({
        [PUT_AGENT('alpha', 'second-agent')]: WRITTEN(
          'second-agent',
          'c1c1c1c1-0003-4003-8003-000000000003'
        ),
        'PATCH /openidm/managed/alpha_aiagent/*': { data: {} },
      })
    );

    const outcomes = await pushAiAgentsConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/a.json`]: `${JSON.stringify(bankingObject())}\n`,
        [`${FOLDER('alpha')}/b.json`]: `${JSON.stringify(second)}\n`,
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
      ['alpha/banking-assistant', undefined],
      ['alpha/second-agent', undefined],
    ]);
    expect(
      tenant.seen().filter((line) => line.includes('alpha_user'))
    ).toHaveLength(1);
    expect(
      tenant
        .seen()
        .filter(
          (line) => line.startsWith('GET') && line.includes('alpha_application')
        )
    ).toHaveLength(1);
  });

  describe('a user or an application that the file names', () => {
    it('that no user has: the link is not made, the outcome names the user, the object stands and the other links are made', async () => {
      const tenant = routedTenant(
        pushRoutes({
          [USERS(['neo', 'trinity'])]: answerOf({
            _id: 'u-neo',
            userName: 'neo',
          }),
        })
      );

      const outcomes = await ONE_PUSH(tenant);

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].id).toBe('alpha/banking-assistant');
      const text = everythingOf(outcomes[0].error);
      expect(text).toContain(
        "The user 'trinity' matches no user of the realm, so it is not linked."
      );
      expect(text).not.toContain("'neo'");
      // the object of Access Management and the privileges were written; the owners are the one that is found
      expect(tenant.seen()).toContain(PUT_AGENT('alpha', 'banking-assistant'));
      expect(tenant.seen()).toContain(PUT_PRIVILEGE(PRIVILEGE_TWO));
      const owners = tenant
        .requests()
        .find(
          ({ method, path }) => method === 'PATCH' && path.endsWith(IDENTITY)
        );
      expect(JSON.stringify(owners?.body)).toContain('u-neo');
      expect(JSON.stringify(owners?.body)).not.toContain('trinity');
    });

    it('that no user has, for every owner: the owners of the identity are left as they are, not replaced with none', async () => {
      const tenant = routedTenant(
        pushRoutes({ [USERS(['neo', 'trinity'])]: answerOf() })
      );

      const outcomes = await ONE_PUSH(tenant);

      expect(everythingOf(outcomes[0].error)).toContain(
        "The user 'neo' matches no user of the realm"
      );
      expect(everythingOf(outcomes[0].error)).toContain(
        "The user 'trinity' matches no user of the realm"
      );
      expect(
        tenant
          .requests()
          .filter(
            ({ method, path }) => method === 'PATCH' && path.endsWith(IDENTITY)
          )
      ).toEqual([]);
    });

    it('that several users have: nothing is guessed, the outcome names the user, and no link is made to either', async () => {
      const tenant = routedTenant(
        pushRoutes({
          [USERS(['neo', 'trinity'])]: answerOf(
            { _id: 'u-neo-1', userName: 'neo' },
            { _id: 'u-neo-2', userName: 'neo' },
            { _id: 'u-trinity', userName: 'trinity' }
          ),
        })
      );

      const outcomes = await ONE_PUSH(tenant);

      expect(outcomes).toHaveLength(1);
      expect(everythingOf(outcomes[0].error)).toContain(
        "The user 'neo' matches more than one user of the realm, so it is not linked."
      );
      const bodies = tenant
        .requests()
        .filter(({ method }) => method === 'PATCH')
        .map(({ body }) => JSON.stringify(body))
        .join('\n');
      expect(bodies).not.toContain('u-neo-1');
      expect(bodies).not.toContain('u-neo-2');
      expect(bodies).toContain('u-trinity');
    });

    it('that no application has: the privilege is written without its resource, and the outcome names the application', async () => {
      const tenant = routedTenant(
        pushRoutes({ [APPLICATIONS(['Zion Portal'])]: answerOf() })
      );

      const outcomes = await ONE_PUSH(tenant);

      expect(everythingOf(outcomes[0].error)).toContain(
        "The application 'Zion Portal' matches no application of the realm, so it is not linked."
      );
      expect(tenant.seen()).toContain(PUT_PRIVILEGE(PRIVILEGE_TWO));
      expect(
        tenant.seen().filter((line) => line.includes('alpha_application/'))
      ).toEqual([]);
    });

    it('that more than one application has: the privilege is written without its resource, and nothing is guessed', async () => {
      const tenant = routedTenant(
        pushRoutes({
          [APPLICATIONS(['Zion Portal'])]: answerOf(
            { _id: 'a-1', name: 'Zion Portal' },
            { _id: 'a-2', name: 'Zion Portal' }
          ),
        })
      );

      const outcomes = await ONE_PUSH(tenant);

      expect(everythingOf(outcomes[0].error)).toContain(
        "The application 'Zion Portal' matches more than one application of the realm, so it is not linked."
      );
      expect(
        tenant.seen().filter((line) => line.includes('alpha_application/'))
      ).toEqual([]);
    });

    it('that cannot be looked up because the query failed: the outcome has the error, and the object stands', async () => {
      const tenant = routedTenant(
        pushRoutes({ [USERS(['neo', 'trinity'])]: { status: 500, data: {} } })
      );

      const outcomes = await ONE_PUSH(tenant);

      expect(outcomes).toHaveLength(1);
      expect(everythingOf(outcomes[0].error)).toContain(
        'Error finding the users of the alpha realm by their names'
      );
      expect(tenant.seen()).toContain(PUT_AGENT('alpha', 'banking-assistant'));
    });
  });

  it('keeps the agent when a link fails, and says in the outcome which part failed, naming no body of a request', async () => {
    const tenant = routedTenant(
      pushRoutes({
        [PATCH_IDENTITY]: { status: 403, data: { message: 'Forbidden' } },
      })
    );

    const outcomes = await ONE_PUSH(tenant);

    expect(outcomes).toHaveLength(1);
    const text = everythingOf(outcomes[0].error);
    expect(text).toContain('AI agent was written, but a part of it failed');
    expect(text).toContain('owners');
    expect(tenant.seen()).toContain(PUT_AGENT('alpha', 'banking-assistant'));
    // the other parts were still written
    expect(tenant.seen()).toContain(PUT_PRIVILEGE(PRIVILEGE_TWO));
  });

  it('fails the file and writes no part of the identity when the object of Access Management is refused', async () => {
    const tenant = routedTenant(
      pushRoutes({
        [PUT_AGENT('alpha', 'banking-assistant')]: {
          status: 400,
          data: { message: 'Invalid attribute specified.' },
        },
      })
    );

    const outcomes = await ONE_PUSH(tenant);

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].error).toBeDefined();
    expect(tenant.seen().filter((line) => line.includes('/openidm/'))).toEqual(
      []
    );
  });

  it('says on a classic deployment that the identity does not exist there, and writes the object of Access Management', async () => {
    const tenant = routedTenant(pushRoutes(), { deployment: 'classic' });

    const outcomes = await ONE_PUSH(tenant);

    expect(outcomes).toHaveLength(1);
    expect(everythingOf(outcomes[0].error)).toContain(
      'The identity of an AI agent exists on Cloud and ForgeOps only'
    );
    expect(tenant.seen()).toContain(PUT_AGENT('alpha', 'banking-assistant'));
    expect(tenant.seen().filter((line) => line.includes('/openidm/'))).toEqual(
      []
    );
  });

  it('says when the tenant gave the agent no identity that the owners and the privileges are not written', async () => {
    const tenant = routedTenant(
      pushRoutes({
        [PUT_AGENT('alpha', 'banking-assistant')]: {
          data: { _id: 'banking-assistant' },
        },
      })
    );
    const { aiAgentIdentityUid: _uid, ...withoutUid } = bankingObject();
    void _uid;

    const outcomes = await ONE_PUSH(tenant, bankingReader(withoutUid));

    expect(everythingOf(outcomes[0].error)).toContain(
      'The tenant gave the AI agent no identity'
    );
    expect(tenant.seen().filter((line) => line.includes('/openidm/'))).toEqual(
      []
    );
  });

  it('fails a privilege that has no id, and writes the others', async () => {
    const object = bankingObject();
    (object._aiAgentIdentity as { _privileges: unknown[] })._privileges.push({
      description: 'no id',
    });
    const tenant = routedTenant(pushRoutes());

    const outcomes = await ONE_PUSH(tenant, bankingReader(object));

    expect(everythingOf(outcomes[0].error)).toContain(
      'A privilege of the file has no _id.'
    );
    expect(tenant.seen()).toContain(PUT_PRIVILEGE(PRIVILEGE_ONE));
  });

  it('fails the realm, with no write, when the realm lists the type and has its feature closed, and says so', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('AIAgent'),
      [LIST('alpha')]: { status: 501, data: {} },
    });

    const outcomes = await ONE_PUSH(tenant);

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].id).toBe('alpha');
    expect(everythingOf(outcomes[0].error)).toContain(
      'The realm lists AI agents, but the feature is not enabled in it.'
    );
    expect(writesOf(tenant)).toEqual([]);
  });

  it('leaves a realm that does not list the type alone, with an outcome that says it was skipped', async () => {
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('WebAgent'),
    });

    const outcomes = await ONE_PUSH(tenant);

    expect(outcomes).toEqual([
      {
        id: 'alpha',
        skipped: 'the realm does not offer this type of object',
      },
    ]);
    expect(writesOf(tenant)).toEqual([]);
  });

  it('sends no body of a request that the tenant refused in the outcome, and no value of the file that a placeholder stood for', async () => {
    const tenant = routedTenant(
      pushRoutes({
        [PUT_AGENT('alpha', 'banking-assistant')]: {
          status: 400,
          data: { message: 'refused' },
        },
      })
    );
    tenant.state.setEnv('SAMPLE_SECRET', 'canary-secret-4711');
    const object = {
      ...bankingObject(),
      coreOAuth2ClientConfig: { clientName: ['${SAMPLE_SECRET}'] },
    };

    const outcomes = await ONE_PUSH(tenant, bankingReader(object));

    expect(everythingOf(outcomes[0].error)).not.toContain('canary-secret-4711');
    expect(JSON.stringify(outcomes)).not.toContain('canary-secret-4711');
  });
});

describe('putAiAgentPrivilege', () => {
  const privilege = (more: Record<string, unknown> = {}) => ({
    _id: PRIVILEGE_ONE,
    description: 'first',
    permissions: [{ type: 'scopes', values: ['read'] }],
    agent: { _refResourceId: IDENTITY },
    ...more,
  });
  const routes = (more: Record<string, Route> = {}) => ({
    [SCHEMA_PRIVILEGE]: { data: AI_PRIVILEGE_SCHEMA },
    [PUT_PRIVILEGE(PRIVILEGE_ONE)]: { data: {} },
    [PATCH_PRIVILEGE(PRIVILEGE_ONE)]: { data: {} },
    'PATCH /openidm/managed/*': { data: {} },
    ...more,
  });

  it('creates a privilege that does not exist: one write of the members that the privilege has of its own, the reference to its agent in it, then the link', async () => {
    const tenant = routedTenant(routes());
    tenant.state.setRealm('alpha');

    const result = await putAiAgentPrivilege({
      privilege: privilege() as never,
      state: tenant.state,
    });

    expect(result).toEqual({ outcome: 'created', errors: [] });
    const [write] = tenant.requests().filter(({ method }) => method === 'PUT');
    expect(write.body).toEqual({
      _id: PRIVILEGE_ONE,
      description: 'first',
      permissions: [{ type: 'scopes', values: ['read'] }],
      agent: {
        _ref: `managed/alpha_aiagent/${IDENTITY}`,
        _refResourceCollection: 'managed/alpha_aiagent',
        _refResourceId: IDENTITY,
      },
    });
  });

  it('updates a privilege that exists, in a second write, and says so: the file is the truth for the privilege that it names', async () => {
    let puts = 0;
    const tenant = routedTenant(
      routes({
        [PUT_PRIVILEGE(PRIVILEGE_ONE)]: () => {
          puts += 1;
          return puts === 1
            ? { status: 409, data: { message: 'Conflict' } }
            : { data: {} };
        },
      })
    );
    tenant.state.setRealm('alpha');

    const result = await putAiAgentPrivilege({
      privilege: privilege({ description: 'changed' }) as never,
      state: tenant.state,
    });

    expect(result).toEqual({ outcome: 'updated', errors: [] });
    const writes = tenant.requests().filter(({ method }) => method === 'PUT');
    expect(writes).toHaveLength(2);
    expect((writes[1].body as { description: string }).description).toBe(
      'changed'
    );
  });

  it('collects the links that fail, each naming its part, and makes the others', async () => {
    const tenant = routedTenant(
      routes({
        [PATCH_PRIVILEGE(PRIVILEGE_ONE)]: {
          status: 403,
          data: { message: 'Forbidden' },
        },
      })
    );
    tenant.state.setRealm('alpha');

    const result = await putAiAgentPrivilege({
      privilege: privilege({
        subjects: [{ _refResourceId: 'u1' }],
      }) as never,
      state: tenant.state,
    });

    expect(result.outcome).toBe('created');
    expect(result.errors.map(({ message }) => message)).toEqual([
      `Error linking privilege ${PRIVILEGE_ONE} to its AI agent identity`,
      `Error linking privilege ${PRIVILEGE_ONE} to its users`,
    ]);
  });

  it('fails when the privilege names no AI agent identity, and when it cannot be written', async () => {
    const tenant = routedTenant(routes());
    tenant.state.setRealm('alpha');

    await expect(
      putAiAgentPrivilege({
        privilege: privilege({ agent: undefined }) as never,
        state: tenant.state,
      })
    ).rejects.toThrow(`Error writing privilege ${PRIVILEGE_ONE}`);
    expect(tenant.requests()).toEqual([]);

    const broken = routedTenant(
      routes({ [PUT_PRIVILEGE(PRIVILEGE_ONE)]: { status: 500, data: {} } })
    );
    broken.state.setRealm('alpha');
    await expect(
      putAiAgentPrivilege({
        privilege: privilege() as never,
        state: broken.state,
      })
    ).rejects.toThrow(`Error writing privilege ${PRIVILEGE_ONE}`);
  });
});

describe('the merge', () => {
  it('reads the files of the folder of each realm, and the id of an AI agent is the id that its file holds', async () => {
    const merged = await mergeAiAgentsConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/whatever.json`]: file('banking-assistant'),
        [`${FOLDER('bravo')}/x.json`]: file('morpheus-agent'),
        [`${FOLDER('bravo')}/readme.txt`]: 'not a json file',
      }),
      state: routedTenant({}).state,
    });

    expect(
      Object.fromEntries(
        Object.entries(merged).map(([realm, reads]) => [
          realm,
          reads.map((read) => read.id),
        ])
      )
    ).toEqual({
      alpha: ['banking-assistant'],
      bravo: ['morpheus-agent'],
    });
  });
});

describe('what the functions that handle every agent type still do for an AI agent', () => {
  // A full export written by an earlier version has the AI agents in the key `agent`, and `importAgent` reads the type from the
  // object: a library that has the AI agents as a type of their own must keep that working, so that nothing a person has stays
  // behind.
  const aiAgent = {
    _id: 'old-export',
    _type: { _id: 'AIAgent', name: 'AI Agent', collection: true },
    coreOAuth2ClientConfig: { clientName: ['Old export'] },
  };

  it('writes an AI agent that it is given to the folder of its type, as it did', async () => {
    const tenant = routedTenant({
      [PUT_AGENT('alpha', 'old-export')]: { data: { _id: 'old-export' } },
    });
    tenant.state.setRealm('alpha');

    const written = await importAgent({
      agentId: 'old-export',
      importData: { agent: { 'old-export': aiAgent } } as never,
      globalConfig: false,
      state: tenant.state,
    });

    expect(written._id).toBe('old-export');
    expect(tenant.seen()).toEqual([PUT_AGENT('alpha', 'old-export')]);
  });

  it('reads an AI agent by its type and id, as it did', async () => {
    const tenant = routedTenant({
      [`GET ${BASE('alpha')}/old-export`]: { data: aiAgent },
    });
    tenant.state.setRealm('alpha');

    const read = await readAgentByTypeAndId({
      agentType: 'AIAgent' as never,
      agentId: 'old-export',
      state: tenant.state,
    });

    expect(read._id).toBe('old-export');
  });

  it('keeps the methods of the facade for the AI agents, as they were', () => {
    const agent = FrodoLib({
      host: 'https://openam-matrix.example.com/am',
    }).agent;

    for (const name of [
      'readAIAgents',
      'readAIAgent',
      'createAIAgent',
      'updateAIAgent',
      'deleteAIAgents',
      'deleteAIAgent',
      'exportAIAgents',
      'exportAIAgent',
      'importAIAgents',
      'importAIAgent',
    ] as const) {
      expect(typeof agent[name]).toBe('function');
    }
  });
});
