/**
 * Run tests
 *
 *        npm run test:only -- src/ops/AgentOps.aiAgentsIdentityHalf
 *
 * The push of the identity half of an AI agent (`importAiAgentConfig`, `putAiAgentPrivilege`, `pushAiAgentsConfig` in
 * `src/ops/AgentOps.ts`): what a file may hold, and what reaches a request. The file set comes from a reader that the library does
 * not control, so every id inside the file (the id of a privilege, the id of a group, the id of the identity that the file names)
 * and every id that a name was found to stand for goes into a path or a reference only when it is one name; a file that fails is
 * refused before its first request, naming the part and never holding the value. A file that is malformed (a half that is not an
 * object, a privilege twice) is refused whole, and `_provisioningStatus` is never sent. The identity that is linked is the one
 * that the tenant answered for the write, never the one of the file. The names of all the files of a realm are found before the
 * first write, for each realm on its own.
 *
 * What is about the AI agents as a type of the registry (the pull, the golden folder, the realms) is in
 * `AgentOps.aiAgentsFileSet.unit.test.ts` and in the shared suite.
 *
 * Hermetic: made-up agents, users and applications, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { inspect } from 'node:util';
import {
  AI_PRIVILEGE_SCHEMA,
  amRealm,
  listAnswer,
  routedTenant,
  typesAnswer,
  typesRoute,
  type Route,
} from '../test/utils/AgentFamilyKit';
import {
  answerOf,
  APPLICATIONS,
  bankingObject,
  bankingReader,
  FOLDER,
  IDENTITY,
  LIST,
  ONE_PUSH,
  PATCH_IDENTITY,
  PATCH_PRIVILEGE,
  PRIVILEGE_ONE,
  PRIVILEGE_TWO,
  pushRoutes,
  PUT_AGENT,
  PUT_PRIVILEGE,
  SCHEMA_PRIVILEGE,
  USERS,
  writesOf,
  WRITTEN,
} from '../test/utils/AiAgentPushKit';
import {
  everythingOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { pushAiAgentsConfig, putAiAgentPrivilege } from './AgentOps';

afterEach(restoreAdapter);

/** What a hostile value is: each is a way to aim a request at another object, add a query to it, or smuggle a placeholder. */
const HOSTILE = [
  '../../config/x',
  '..',
  '.',
  '%2e%2e',
  '%2e',
  'a/b',
  'a\\b',
  ';x',
  '.;x',
  'x?y=1',
  'x#y',
  ' x',
  'a\u0000b',
];

/** The text that a hostile value would leave in the lines of a request: what must never be found in one. */
const requestLines = (tenant: {
  requests: () => { method: string; path: string; body: unknown }[];
}) =>
  tenant
    .requests()
    .map(
      ({ method, path, body }) =>
        `${method} ${decodeURIComponent(path)} ${JSON.stringify(body ?? '')}`
    );

/** The requests to IDM that are not reads. */
const idmWrites = (tenant: {
  requests: () => { method: string; path: string; body: unknown }[];
}) => writesOf(tenant).filter((line) => line.includes('/openidm/'));

/** The file of the golden agent with one privilege's id, one group's id, or the file's own uid changed. */
function withHostile(
  where: 'privilege' | 'group' | 'uid',
  value: string
): Record<string, unknown> {
  const object = bankingObject();
  const half = object._aiAgentIdentity as {
    _privileges: { _id: string; subjectGroups?: string[] }[];
  };
  if (where === 'privilege') half._privileges[0]._id = value;
  if (where === 'group')
    half._privileges[1].subjectGroups = ['Advisors', value];
  if (where === 'uid') object.aiAgentIdentityUid = value;
  return object;
}

describe('an id inside the file of an AI agent that is not one name', () => {
  const PARTS = {
    privilege: 'id of privilege 1 of the file',
    group: 'group id of privilege 2 of the file',
    uid: 'AI agent identity id of the file',
  } as const;

  describe.each(['privilege', 'group', 'uid'] as const)('the %s', (where) => {
    it.each(HOSTILE)(
      'is refused before any request, with an error that names the part and not the value: %j',
      async (value) => {
        const tenant = routedTenant(pushRoutes());

        const outcomes = await ONE_PUSH(
          tenant,
          bankingReader(withHostile(where, value))
        );

        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].id).toBe('alpha/banking-assistant');
        const text = everythingOf(outcomes[0].error);
        expect(text).toContain(PARTS[where]);
        // the value is in no part of the error, and in no request
        if (value.length > 3) expect(text).not.toContain(value);
        // nothing is written for the file, to Access Management or to IDM, and no request holds the value
        expect(writesOf(tenant)).toEqual([]);
        expect(
          tenant.seen().filter((line) => line.includes('/openidm/'))
        ).toEqual([]);
        if (value.length > 3) {
          expect(
            requestLines(tenant).filter((line) => line.includes(value))
          ).toEqual([]);
        }
        // the only POST is the question about the agent types
        expect(
          tenant
            .requests()
            .filter(({ method }) => method === 'POST')
            .every(({ path }) => path.includes('_action=getAllTypes'))
        ).toBe(true);
      }
    );
  });

  it.each(['privilege', 'group', 'uid'] as const)(
    'with a placeholder that has no value, as the %s, fails the file with no request',
    async (where) => {
      const tenant = routedTenant(pushRoutes());

      const outcomes = await ONE_PUSH(
        tenant,
        bankingReader(withHostile(where, '${NO_SUCH_VALUE}'))
      );

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].error).toBeDefined();
      expect(writesOf(tenant)).toEqual([]);
      expect(
        tenant.seen().filter((line) => line.includes('/openidm/'))
      ).toEqual([]);
    }
  );

  it('is refused whole: the other privileges of the file are not written either', async () => {
    const tenant = routedTenant(pushRoutes());

    await ONE_PUSH(tenant, bankingReader(withHostile('privilege', '../x')));

    expect(tenant.seen()).not.toContain(PUT_PRIVILEGE(PRIVILEGE_TWO));
    expect(tenant.seen()).not.toContain(
      PUT_AGENT('alpha', 'banking-assistant')
    );
  });

  it('is fine as a file uid when there is no identity half: the uid is not used for a request', async () => {
    const object = bankingObject();
    delete object._aiAgentIdentity;
    object.aiAgentIdentityUid = '../../config/x';
    const tenant = routedTenant(pushRoutes());

    const outcomes = await ONE_PUSH(tenant, bankingReader(object));

    expect(outcomes).toEqual([{ id: 'alpha/banking-assistant' }]);
    expect(tenant.seen().filter((line) => line.includes('/openidm/'))).toEqual(
      []
    );
  });
});

describe('an id that the tenant answers and that is not one name', () => {
  it.each(HOSTILE)(
    'is not linked when it is the identity of the answer to the write: the part fails, the object of Access Management stands: %j',
    async (value) => {
      const tenant = routedTenant(
        pushRoutes({
          [PUT_AGENT('alpha', 'banking-assistant')]: WRITTEN(
            'banking-assistant',
            value
          ),
        })
      );

      const outcomes = await ONE_PUSH(tenant);

      expect(outcomes).toHaveLength(1);
      const text = everythingOf(outcomes[0].error);
      expect(text).toContain('The AI agent was written, but');
      expect(text).toContain('The AI agent identity id is not one name');
      if (value.length > 3) expect(text).not.toContain(value);
      expect(tenant.seen()).toContain(PUT_AGENT('alpha', 'banking-assistant'));
      // no request for the identity half: no privilege, no owners
      expect(idmWrites(tenant)).toEqual([]);
    }
  );

  it.each(HOSTILE)(
    'is not linked when it is the id that a user name stands for: the user link fails, the other links are made: %j',
    async (value) => {
      const tenant = routedTenant(
        pushRoutes({
          [USERS(['neo', 'trinity'])]: answerOf(
            { _id: value, userName: 'neo' },
            { _id: 'u-trinity', userName: 'trinity' }
          ),
        })
      );

      const outcomes = await ONE_PUSH(tenant);

      const text = everythingOf(outcomes[0].error);
      expect(text).toContain(
        "The id that the user 'neo' stands for is not one name"
      );
      if (value.length > 3) {
        expect(text).not.toContain(value);
        expect(
          requestLines(tenant).filter((line) => line.includes(value))
        ).toEqual([]);
      }
      // trinity is linked, the privileges are written
      expect(tenant.seen()).toContain(PUT_PRIVILEGE(PRIVILEGE_TWO));
      const owners = tenant
        .requests()
        .find(
          ({ method, path }) => method === 'PATCH' && path.endsWith(IDENTITY)
        );
      expect(JSON.stringify(owners?.body)).toContain('u-trinity');
    }
  );

  it.each(HOSTILE)(
    'is not linked when it is the id that an application name stands for: no request goes to it, and the privilege has no resource: %j',
    async (value) => {
      const tenant = routedTenant(
        pushRoutes({
          [APPLICATIONS(['Zion Portal'])]: answerOf({
            _id: value,
            name: 'Zion Portal',
          }),
        })
      );

      const outcomes = await ONE_PUSH(tenant);

      const text = everythingOf(outcomes[0].error);
      expect(text).toContain(
        "The id that the application 'Zion Portal' stands for is not one name"
      );
      if (value.length > 3) {
        expect(text).not.toContain(value);
        expect(
          requestLines(tenant).filter((line) => line.includes(value))
        ).toEqual([]);
      }
      expect(
        tenant.seen().filter((line) => line.includes('alpha_application/'))
      ).toEqual([]);
      expect(tenant.seen()).toContain(PUT_PRIVILEGE(PRIVILEGE_TWO));
    }
  );
});

describe('a placeholder that the tenant answers as an id', () => {
  it('is refused like an id that is not one name: it is the text of an id and goes into no request', async () => {
    const tenant = routedTenant(
      pushRoutes({
        [PUT_AGENT('alpha', 'banking-assistant')]: WRITTEN(
          'banking-assistant',
          '${x}'
        ),
      })
    );

    const outcomes = await ONE_PUSH(tenant);

    expect(everythingOf(outcomes[0].error)).toContain(
      'The AI agent identity id holds a placeholder, so it is not used.'
    );
    expect(idmWrites(tenant)).toEqual([]);
  });
});

describe('putAiAgentPrivilege refuses an id that is not one name before any request', () => {
  const privilege = (more: Record<string, unknown> = {}) => ({
    _id: PRIVILEGE_ONE,
    description: 'first',
    agent: { _refResourceId: IDENTITY },
    ...more,
  });
  const routes = () => ({
    [SCHEMA_PRIVILEGE]: { data: AI_PRIVILEGE_SCHEMA },
    'PUT /openidm/managed/*': { data: {} },
    'PATCH /openidm/managed/*': { data: {} },
  });
  const ref = (id: string) => ({ _refResourceId: id });

  it.each([
    ['the id of the privilege', { _id: '../../config/x' }, 'The privilege id'],
    [
      'the identity of the privilege',
      { agent: ref('../../config/x') },
      'The AI agent identity id',
    ],
    [
      'the application of the privilege',
      { resource: ref('../../config/x') },
      'The application id of the privilege',
    ],
    [
      'a group of the privilege',
      { subjectGroups: [ref('Advisors'), ref('x?y=1')] },
      'The group id of the privilege',
    ],
    [
      'a user of the privilege',
      { subjects: [ref('a/b')] },
      'The user id of the privilege',
    ],
  ])('%s', async (_what, more, part) => {
    const tenant = routedTenant(routes());
    tenant.state.setRealm('alpha');

    await expect(
      putAiAgentPrivilege({
        privilege: privilege(more) as never,
        state: tenant.state,
      })
    ).rejects.toThrow(`${part} is not one name`);

    // not even the schema is read
    expect(tenant.requests()).toEqual([]);
  });
});

describe('the identity that is linked', () => {
  const OTHER = 'c1c1c1c1-0009-4009-8009-000000000009';

  it('is the one that the tenant answered for the write, not the one of the file: a file from another tenant names an identity that this tenant does not have', async () => {
    // the golden file names IDENTITY; this tenant answers OTHER for the write
    const tenant = routedTenant(
      pushRoutes({
        [PUT_AGENT('alpha', 'banking-assistant')]: WRITTEN(
          'banking-assistant',
          OTHER
        ),
        [`PATCH /openidm/managed/alpha_aiagent/${OTHER}`]: { data: {} },
      })
    );

    const outcomes = await ONE_PUSH(tenant);

    expect(outcomes).toEqual([{ id: 'alpha/banking-assistant' }]);
    const idm = tenant
      .requests()
      .filter(({ path }) => path.startsWith('/openidm/'))
      .map(
        ({ method, path, body }) =>
          `${method} ${path} ${JSON.stringify(body ?? '')}`
      );
    // the privileges are linked to OTHER and the owners are set on OTHER; the identity of the file is in no request to IDM
    expect(idm.filter((line) => line.includes(OTHER)).length).toBeGreaterThan(
      0
    );
    expect(idm.filter((line) => line.includes(IDENTITY))).toEqual([]);
    expect(
      tenant
        .requests()
        .filter(
          ({ method, path }) =>
            method === 'PUT' && path.includes('aiagentprivilege')
        )
        .map(
          ({ body }) =>
            (body as { agent: { _refResourceId: string } }).agent._refResourceId
        )
    ).toEqual([OTHER, OTHER]);
    expect(tenant.seen()).toContain(
      `PATCH /openidm/managed/alpha_aiagent/${OTHER}`
    );
    expect(tenant.seen()).not.toContain(PATCH_IDENTITY);
    // the object of Access Management is written as the file has it
    const am = tenant
      .requests()
      .find(
        ({ method, path }) =>
          `${method} ${path}` === PUT_AGENT('alpha', 'banking-assistant')
      );
    expect(JSON.stringify(am?.body)).toContain(IDENTITY);
  });

  it('is the one of the file only when the tenant answered none', async () => {
    const tenant = routedTenant(
      pushRoutes({
        [PUT_AGENT('alpha', 'banking-assistant')]: {
          data: { _id: 'banking-assistant' },
        },
      })
    );

    const outcomes = await ONE_PUSH(tenant);

    expect(outcomes).toEqual([{ id: 'alpha/banking-assistant' }]);
    expect(tenant.seen()).toContain(PATCH_IDENTITY);
    expect(
      tenant
        .requests()
        .filter(
          ({ method, path }) =>
            method === 'PUT' && path.includes('aiagentprivilege')
        )
        .map(
          ({ body }) =>
            (body as { agent: { _refResourceId: string } }).agent._refResourceId
        )
    ).toEqual([IDENTITY, IDENTITY]);
  });
});

describe('a privilege whose create fails', () => {
  const privilege = {
    _id: PRIVILEGE_ONE,
    description: 'first',
    agent: { _refResourceId: IDENTITY },
  };
  const attempt = async (status: number) => {
    const tenant = routedTenant({
      [SCHEMA_PRIVILEGE]: { data: AI_PRIVILEGE_SCHEMA },
      [PUT_PRIVILEGE(PRIVILEGE_ONE)]: {
        status,
        data: { message: 'refused' },
      },
      [PATCH_PRIVILEGE(PRIVILEGE_ONE)]: { data: {} },
    });
    tenant.state.setRealm('alpha');
    const result = await putAiAgentPrivilege({
      privilege: privilege as never,
      state: tenant.state,
    }).then(
      (value) => ({ value, error: undefined as unknown }),
      (error: unknown) => ({ value: undefined, error })
    );
    const puts = tenant.requests().filter(({ method }) => method === 'PUT');
    return { ...result, puts: puts.length };
  };

  it.each([400, 401, 403, 404, 500, 503])(
    'is not retried as an update when the status is %i: one write, and the error says the privilege could not be written',
    async (status) => {
      const { error, puts } = await attempt(status);

      expect(puts).toBe(1);
      expect(String(error)).toContain(
        `Error writing privilege ${PRIVILEGE_ONE}`
      );
    }
  );

  it.each([409, 412])(
    'is an update when the status is %i, which says that the privilege exists: a second write, and the outcome is updated',
    async (status) => {
      // the second write is answered as well as the first: answer by count
      let writes = 0;
      const tenant = routedTenant({
        [SCHEMA_PRIVILEGE]: { data: AI_PRIVILEGE_SCHEMA },
        [PUT_PRIVILEGE(PRIVILEGE_ONE)]: () => {
          writes += 1;
          return writes === 1
            ? { status, data: { message: 'exists' } }
            : { data: {} };
        },
        [PATCH_PRIVILEGE(PRIVILEGE_ONE)]: { data: {} },
      });
      tenant.state.setRealm('alpha');

      const result = await putAiAgentPrivilege({
        privilege: privilege as never,
        state: tenant.state,
      });

      expect(result.outcome).toBe('updated');
      expect(writes).toBe(2);
    }
  );
});

describe('the push to two realms', () => {
  const BRAVO_IDENTITY = 'c1c1c1c1-0002-4002-8002-0000000000b2';
  const routesOfBravo = (more: Record<string, Route> = {}) => ({
    [typesRoute('bravo')]: typesAnswer('AIAgent'),
    [`GET ${amRealm('bravo')}/realm-config/agents/AIAgent?_queryFilter=true`]:
      listAnswer(),
    [`PUT ${amRealm('bravo')}/realm-config/agents/AIAgent/bravo-agent`]:
      WRITTEN('bravo-agent', BRAVO_IDENTITY),
    'GET /openidm/schema/managed/bravo_aiagentprivilege': {
      data: AI_PRIVILEGE_SCHEMA,
    },
    'PUT /openidm/managed/bravo_aiagentprivilege/*': { data: {} },
    'PATCH /openidm/managed/bravo_aiagentprivilege/*': { data: {} },
    'PATCH /openidm/managed/bravo_aiagent/*': { data: {} },
    [USERS(['neo'], 'bravo')]: answerOf({ _id: 'b-neo', userName: 'neo' }),
    ...more,
  });
  const bravoObject = () => ({
    _id: 'bravo-agent',
    _type: { _id: 'AIAgent' },
    _aiAgentIdentity: { owners: ['neo'], _privileges: [] },
  });

  it('finds the names of each realm in that realm, and links the ids of that realm: the users of alpha are not the users of bravo', async () => {
    const tenant = routedTenant({
      ...pushRoutes({
        [USERS(['neo', 'trinity'])]: answerOf(
          { _id: 'a-neo', userName: 'neo' },
          { _id: 'a-trinity', userName: 'trinity' }
        ),
      }),
      ...routesOfBravo(),
    });

    const outcomes = await pushAiAgentsConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/b.json`]: `${JSON.stringify(bankingObject())}\n`,
        [`${FOLDER('bravo')}/b.json`]: `${JSON.stringify(bravoObject())}\n`,
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
      ['alpha/banking-assistant', undefined],
      ['bravo/bravo-agent', undefined],
    ]);
    // each realm is asked for its own users
    expect(tenant.seen()).toContain(USERS(['neo', 'trinity']));
    expect(tenant.seen()).toContain(USERS(['neo'], 'bravo'));
    // bravo's owners are bravo's ids, and no id of alpha is used in bravo
    const bravoOwners = tenant
      .requests()
      .find(
        ({ method, path }) =>
          method === 'PATCH' &&
          path === `/openidm/managed/bravo_aiagent/${BRAVO_IDENTITY}`
      );
    expect(JSON.stringify(bravoOwners?.body)).toContain(
      'managed/bravo_user/b-neo'
    );
    const bravoLines = requestLines(tenant).filter((line) =>
      line.includes('bravo_')
    );
    expect(bravoLines.filter((line) => line.includes('a-neo'))).toEqual([]);
    // alpha's owners are alpha's ids
    const alphaOwners = tenant
      .requests()
      .find(
        ({ method, path }) => method === 'PATCH' && path.endsWith(IDENTITY)
      );
    expect(JSON.stringify(alphaOwners?.body)).toContain(
      'managed/alpha_user/a-neo'
    );
    expect(JSON.stringify(alphaOwners?.body)).not.toContain('b-neo');
  });
});

describe('the names of all the files of a realm', () => {
  /** An agent whose file names its own owner and its own application, with a privilege of its own. */
  const agentFile = (n: number) => ({
    _id: `agent-${n}`,
    _type: { _id: 'AIAgent' },
    _aiAgentIdentity: {
      owners: [`owner-${n}`, 'shared-owner'],
      _privileges: [
        {
          _id: `privilege-${n}`,
          resource: `App ${n}`,
          subjects: [`subject-${n}`],
        },
      ],
    },
  });
  const files = (count: number) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        `${FOLDER('alpha')}/f${index + 1}.json`,
        `${JSON.stringify(agentFile(index + 1))}\n`,
      ])
    );
  /** The user names in the order that the files ask for them: the owners and then the subjects of each file, in the order of the ids. */
  const userNamesOf = (count: number): string[] => [
    ...new Set(
      Array.from({ length: count }, (_, i) => [
        `owner-${i + 1}`,
        'shared-owner',
        `subject-${i + 1}`,
      ]).flat()
    ),
  ];
  const routesFor = (count: number, more: Record<string, Route> = {}) => {
    const userNames = userNamesOf(count);
    const appNames = Array.from({ length: count }, (_, i) => `App ${i + 1}`);
    const routes: Record<string, Route> = {
      [typesRoute('alpha')]: typesAnswer('AIAgent'),
      [LIST('alpha')]: listAnswer(),
      [SCHEMA_PRIVILEGE]: { data: AI_PRIVILEGE_SCHEMA },
      'PUT /openidm/managed/alpha_aiagentprivilege/*': { data: {} },
      'PATCH /openidm/managed/*': { data: {} },
      [USERS(userNames)]: answerOf(
        ...userNames.map((name) => ({ _id: `id-${name}`, userName: name }))
      ),
      [APPLICATIONS(appNames)]: answerOf(
        ...appNames.map((name) => ({ _id: `id-${name}`, name }))
      ),
    };
    for (let n = 1; n <= count; n += 1) {
      routes[PUT_AGENT('alpha', `agent-${n}`)] = WRITTEN(
        `agent-${n}`,
        `c1c1c1c1-00${n}0-4000-8000-00000000000${n}`
      );
    }
    return { ...routes, ...more };
  };

  it('are found before the first write with one request for each kind, whatever the number of files and the names that they do not share', async () => {
    const tenant = routedTenant(routesFor(4));

    const outcomes = await pushAiAgentsConfig({
      reader: readerOf(files(4)),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
      ['alpha/agent-1', undefined],
      ['alpha/agent-2', undefined],
      ['alpha/agent-3', undefined],
      ['alpha/agent-4', undefined],
    ]);
    const lines = tenant.seen();
    expect(lines.filter((line) => line.includes('alpha_user?'))).toHaveLength(
      1
    );
    expect(
      lines.filter(
        (line) => line.startsWith('GET') && line.includes('alpha_application?')
      )
    ).toHaveLength(1);
    // both queries come before the first write
    const firstWrite = lines.findIndex((line) => line.startsWith('PUT'));
    expect(
      lines.findIndex((line) => line.includes('alpha_user?'))
    ).toBeLessThan(firstWrite);
    expect(
      lines.findIndex((line) => line.includes('alpha_application?'))
    ).toBeLessThan(firstWrite);
  });

  it('are asked for in chunks of 40 for all the files: 45 distinct users are two requests', async () => {
    const many = Array.from(
      { length: 45 },
      (_, index) => `user-${String(index).padStart(2, '0')}`
    );
    const object = {
      _id: 'agent-1',
      _type: { _id: 'AIAgent' },
      _aiAgentIdentity: { owners: many, _privileges: [] },
    };
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('AIAgent'),
      [LIST('alpha')]: listAnswer(),
      [PUT_AGENT('alpha', 'agent-1')]: WRITTEN('agent-1'),
      [USERS(many.slice(0, 40))]: answerOf(
        ...many
          .slice(0, 40)
          .map((name) => ({ _id: `id-${name}`, userName: name }))
      ),
      [USERS(many.slice(40))]: answerOf(
        ...many.slice(40).map((name) => ({ _id: `id-${name}`, userName: name }))
      ),
      [PATCH_IDENTITY]: { data: {} },
    });

    const outcomes = await pushAiAgentsConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/f.json`]: `${JSON.stringify(object)}\n`,
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'alpha/agent-1' }]);
    expect(
      tenant.seen().filter((line) => line.includes('alpha_user?'))
    ).toHaveLength(2);
  });

  it('are not asked for at all when no file names one, and not for a file that is refused', async () => {
    const plain = { _id: 'plain', _type: { _id: 'AIAgent' } };
    const hostile = {
      ...agentFile(2),
      _aiAgentIdentity: {
        owners: ['owner-2'],
        _privileges: [{ _id: '../x', subjects: ['subject-2'] }],
      },
    };
    const tenant = routedTenant({
      [typesRoute('alpha')]: typesAnswer('AIAgent'),
      [LIST('alpha')]: listAnswer(),
      [PUT_AGENT('alpha', 'plain')]: WRITTEN('plain'),
    });

    const outcomes = await pushAiAgentsConfig({
      reader: readerOf({
        [`${FOLDER('alpha')}/a.json`]: `${JSON.stringify(plain)}\n`,
        [`${FOLDER('alpha')}/b.json`]: `${JSON.stringify(hostile)}\n`,
      }),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/agent-2', true],
      ['alpha/plain', false],
    ]);
    expect(tenant.seen().filter((line) => line.includes('/openidm/'))).toEqual(
      []
    );
  });

  it('that cannot be found fail every file that needs them with the cause, and the query is not repeated for each file', async () => {
    const tenant = routedTenant(
      routesFor(3, {
        [USERS(userNamesOf(3))]: {
          status: 500,
          data: {},
        },
      })
    );

    const outcomes = await pushAiAgentsConfig({
      reader: readerOf(files(3)),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toHaveLength(3);
    for (const outcome of outcomes) {
      expect(everythingOf(outcome.error)).toContain(
        'Error finding the users of the alpha realm by their names'
      );
    }
    // one failing query for the realm, not one for each file
    expect(
      tenant.seen().filter((line) => line.includes('alpha_user?'))
    ).toHaveLength(1);
    // the objects of Access Management were written
    expect(tenant.seen()).toContain(PUT_AGENT('alpha', 'agent-3'));
  });
});

describe('the names of the files of a realm, when a lookup fails or a file asks for nothing', () => {
  const agent = (n: number, half: Record<string, unknown>) => ({
    _id: `agent-${n}`,
    _type: { _id: 'AIAgent' },
    _aiAgentIdentity: half,
  });
  const filesOf = (...objects: Record<string, unknown>[]) =>
    Object.fromEntries(
      objects.map((object, index) => [
        `${FOLDER('alpha')}/f${index + 1}.json`,
        `${JSON.stringify(object)}\n`,
      ])
    );
  const base = (
    more: Record<string, Route>,
    count: number
  ): Record<string, Route> => {
    const routes: Record<string, Route> = {
      [typesRoute('alpha')]: typesAnswer('AIAgent'),
      [LIST('alpha')]: listAnswer(),
      [SCHEMA_PRIVILEGE]: { data: AI_PRIVILEGE_SCHEMA },
      'PUT /openidm/managed/alpha_aiagentprivilege/*': { data: {} },
      'PATCH /openidm/managed/*': { data: {} },
    };
    for (let n = 1; n <= count; n += 1) {
      routes[PUT_AGENT('alpha', `agent-${n}`)] = WRITTEN(
        `agent-${n}`,
        `c1c1c1c1-00${n}0-4000-8000-00000000000${n}`
      );
    }
    return { ...routes, ...more };
  };

  it('that cannot be found for the applications fail every file that names one, with the cause, once for the realm; the users are found, once', async () => {
    const half = (n: number) => ({
      owners: [`owner-${n}`],
      _privileges: [{ _id: `privilege-${n}`, resource: `App ${n}` }],
    });
    const tenant = routedTenant(
      base(
        {
          [USERS(['owner-1', 'owner-2', 'owner-3'])]: answerOf(
            { _id: 'id-1', userName: 'owner-1' },
            { _id: 'id-2', userName: 'owner-2' },
            { _id: 'id-3', userName: 'owner-3' }
          ),
          [APPLICATIONS(['App 1', 'App 2', 'App 3'])]: {
            status: 500,
            data: {},
          },
        },
        3
      )
    );

    const outcomes = await pushAiAgentsConfig({
      reader: readerOf(
        filesOf(agent(1, half(1)), agent(2, half(2)), agent(3, half(3)))
      ),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toHaveLength(3);
    for (const outcome of outcomes) {
      expect(everythingOf(outcome.error)).toContain(
        'Error finding the applications of the alpha realm by their names'
      );
    }
    const lines = tenant.seen();
    expect(
      lines.filter((line) => line.includes('alpha_application?'))
    ).toHaveLength(1);
    expect(lines.filter((line) => line.includes('alpha_user?'))).toHaveLength(
      1
    );
    // the objects of Access Management stand
    expect(lines).toContain(PUT_AGENT('alpha', 'agent-3'));
  });

  it('that cannot be found for the users fail the files that name a user, and not the one that names none', async () => {
    const tenant = routedTenant(
      base(
        {
          [USERS(['owner-2'])]: { status: 500, data: {} },
          [APPLICATIONS(['App 1', 'App 2'])]: answerOf(
            { _id: 'id-a1', name: 'App 1' },
            { _id: 'id-a2', name: 'App 2' }
          ),
        },
        2
      )
    );

    const outcomes = await pushAiAgentsConfig({
      reader: readerOf(
        filesOf(
          agent(1, {
            _privileges: [{ _id: 'privilege-1', resource: 'App 1' }],
          }),
          agent(2, {
            owners: ['owner-2'],
            _privileges: [{ _id: 'privilege-2', resource: 'App 2' }],
          })
        )
      ),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/agent-1', false],
      ['alpha/agent-2', true],
    ]);
    expect(everythingOf(outcomes[1].error)).toContain(
      'Error finding the users of the alpha realm by their names'
    );
    // the file that needs no user was written to the end: its privilege is there
    expect(tenant.seen()).toContain(PUT_PRIVILEGE('privilege-1'));
    expect(
      tenant.seen().filter((line) => line.includes('alpha_user?'))
    ).toHaveLength(1);
  });

  it.each([
    ['the identity of the answer', 'a${x}b'],
    ['the id of a user', 'a${x}b'],
    ['the id of an application', 'a${x}b'],
  ])(
    'refuses %s that holds a placeholder inside it: %s',
    async (what, value) => {
      const answers: Record<string, Route> =
        what === 'the identity of the answer'
          ? {
              [PUT_AGENT('alpha', 'banking-assistant')]: WRITTEN(
                'banking-assistant',
                value
              ),
            }
          : what === 'the id of a user'
            ? {
                [USERS(['neo', 'trinity'])]: answerOf(
                  { _id: value, userName: 'neo' },
                  { _id: 'u-trinity', userName: 'trinity' }
                ),
              }
            : {
                [APPLICATIONS(['Zion Portal'])]: answerOf({
                  _id: value,
                  name: 'Zion Portal',
                }),
              };
      const tenant = routedTenant(pushRoutes(answers));

      const outcomes = await ONE_PUSH(tenant);

      expect(everythingOf(outcomes[0].error)).toContain(
        'holds a placeholder, so it is not used.'
      );
      expect(
        requestLines(tenant).filter((line) => line.includes(value))
      ).toEqual([]);
    }
  );

  it('are not asked for a file of another type or whose type is no object: it is refused when it is written, and nothing of it leaves the process', async () => {
    const named = (type: unknown) => ({
      _id: 'agent-1',
      _type: type,
      _aiAgentIdentity: {
        owners: ['owner-1'],
        _privileges: [{ _id: 'privilege-1', resource: 'App 1' }],
      },
    });
    for (const type of [{ _id: 'WebAgent' }, 'AIAgent', null, ['AIAgent'], 7]) {
      const tenant = routedTenant(base({}, 1));

      const outcomes = await pushAiAgentsConfig({
        reader: readerOf(filesOf(named(type))),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].error).toBeDefined();
      expect(
        tenant.seen().filter((line) => line.includes('/openidm/'))
      ).toEqual([]);
      expect(writesOf(tenant)).toEqual([]);
    }
  });

  it('are asked for a file whose type is the type of the folder, or has none: the file is written', async () => {
    const withType = (type: unknown) => ({
      _id: 'agent-1',
      ...(type === undefined ? {} : { _type: type }),
      _aiAgentIdentity: { owners: ['owner-1'], _privileges: [] },
    });
    for (const type of [undefined, { _id: 'AIAgent' }, {}]) {
      const tenant = routedTenant(
        base(
          {
            [USERS(['owner-1'])]: answerOf({
              _id: 'id-1',
              userName: 'owner-1',
            }),
          },
          1
        )
      );

      const outcomes = await pushAiAgentsConfig({
        reader: readerOf(filesOf(withType(type))),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'alpha/agent-1' }]);
      expect(
        tenant.seen().filter((line) => line.includes('alpha_user?'))
      ).toHaveLength(1);
    }
  });
});

describe('a user name or an application name that holds a control character', () => {
  const named = (name: string) => ({
    ...bankingObject(),
    _aiAgentIdentity: { owners: [name], _privileges: [] },
  });

  it.each([
    ['the escape of a terminal', 'ne\u001b[31mo'],
    [
      'a control of the second block, which the terminal reads as a start of a sequence',
      'ne\u009b31mo',
    ],
    ['a line separator', 'ne\u2028o'],
    ['a bidirectional mark', 'ne\u202eo'],
    ['a zero-width space', 'ne\u200bo'],
    ['a backslash', 'ne\\o'],
  ])(
    'is shown as an escape in the message and in no other form, and no query is sent for it: %s',
    async (_what, name) => {
      // the tenant has no user with any name
      const tenant = routedTenant(
        pushRoutes({ 'GET /openidm/managed/alpha_user*': answerOf() })
      );

      const outcomes = await ONE_PUSH(tenant, bankingReader(named(name)));

      const text = everythingOf(outcomes[0].error);
      expect(text).toContain("The user 'ne");
      expect(text).toContain('matches no user of the realm');
      // no control, format or separator character reaches the message, raw
      expect(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text.replace(/\n/g, ''))).toBe(
        false
      );
      expect(text).not.toContain(name);
      if (!name.includes('\\')) expect(text).toContain('\\u{');
      // a name with a control character is not looked up: no query holds it (the other names of the file are)
      if (/\p{Cc}/u.test(name)) {
        expect(
          requestLines(tenant).filter((line) => line.includes(name))
        ).toEqual([]);
      }
    }
  );

  it.each([
    [200, false],
    [201, true],
    [1000, true],
    [100_000, true],
  ])(
    'is shown in full up to 200 characters and as its first 200 and its length beyond: %i characters',
    async (length, cut) => {
      const name = `n${'x'.repeat(length - 1)}`;
      const tenant = routedTenant(
        pushRoutes({ 'GET /openidm/managed/alpha_user*': answerOf() })
      );

      const outcomes = await ONE_PUSH(tenant, bankingReader(named(name)));

      const text = everythingOf(outcomes[0].error);
      expect(text).toContain('matches no user of the realm');
      if (cut) {
        expect(text).toContain(
          `'n${'x'.repeat(199)}... (${length} characters)'`
        );
        expect(text).not.toContain('x'.repeat(201));
      } else {
        expect(text).toContain(`'${name}'`);
        expect(text).not.toContain('characters)');
      }
      // the message is as long as the part that is shown, not as the name (the whole message holds the causes as well)
      expect(text.length).toBeLessThan(12_000);
    }
  );

  // an emoji is one character and two UTF-16 units: 101 to 200 of them are 202 to 400 units, and are not cut
  it.each([
    [1, false],
    [100, false],
    [101, false],
    [150, false],
    [199, false],
    [200, false],
    [201, true],
    [300, true],
    [50_000, true],
  ])(
    'counts the characters of a name, not its UTF-16 units, for the cap and the length that it shows: %i emoji',
    async (count, cut) => {
      const emoji = '\u{1F600}';
      const name = emoji.repeat(count);
      const tenant = routedTenant(
        pushRoutes({ 'GET /openidm/managed/alpha_user*': answerOf() })
      );

      const outcomes = await ONE_PUSH(tenant, bankingReader(named(name)));

      const text = everythingOf(outcomes[0].error);
      expect(text).toContain('matches no user of the realm');
      if (cut) {
        expect(text).toContain(
          `'${emoji.repeat(200)}... (${count} characters)'`
        );
        expect(text).not.toContain(emoji.repeat(201));
      } else {
        // shown whole, and no cut mark and no length
        expect(text).toContain(`The user '${name}' matches no user`);
        expect(text).not.toContain('characters)');
      }
      expect(text.isWellFormed()).toBe(true);
      expect(text.length).toBeLessThan(12_000);
    }
  );

  it('is shown cut in the message about the id that a name stands for, and is shown by code points, not by halves of a pair', async () => {
    const name = '\u{1F600}'.repeat(300);
    const tenant = routedTenant(
      pushRoutes({
        'GET /openidm/managed/alpha_user*': answerOf({
          _id: 'a/b',
          userName: name,
        }),
      })
    );

    const outcomes = await ONE_PUSH(tenant, bankingReader(named(name)));

    const text = everythingOf(outcomes[0].error);
    // 300 characters (code points), which are 600 UTF-16 units: the length shown is 300
    expect(text).toContain(`'${'\u{1F600}'.repeat(200)}... (300 characters)'`);
    expect(text).not.toContain('600 characters');
    expect(text).toContain('is not one name');
    expect(text.isWellFormed()).toBe(true);
  });

  it('is shown as an escape also when several users have it: the name is looked up, and the message says that it matches more than one', async () => {
    const name = 'ne\u200bo';
    const tenant = routedTenant(
      pushRoutes({
        'GET /openidm/managed/alpha_user*': answerOf(
          { _id: 'u-1', userName: name },
          { _id: 'u-2', userName: name }
        ),
      })
    );

    const outcomes = await ONE_PUSH(tenant, bankingReader(named(name)));

    const text = everythingOf(outcomes[0].error);
    expect(text).toContain(
      "The user 'ne\\u{200b}o' matches more than one user of the realm, so it is not linked."
    );
    expect(text).not.toContain(name);
    // no link to either user is made
    expect(
      tenant
        .requests()
        .filter(
          ({ method, path }) => method === 'PATCH' && path.endsWith(IDENTITY)
        )
    ).toEqual([]);
  });

  it('is shown the same in the message for an application', async () => {
    const object = {
      ...bankingObject(),
      _aiAgentIdentity: {
        _privileges: [{ _id: PRIVILEGE_ONE, resource: 'Zion\u001bPortal' }],
      },
    };
    const tenant = routedTenant(pushRoutes());

    const outcomes = await ONE_PUSH(tenant, bankingReader(object));

    const text = everythingOf(outcomes[0].error);
    expect(text).toContain(
      "The application 'Zion\\u{1b}Portal' matches no application of the realm"
    );
    expect(text).not.toContain('\u001b');
  });
});

describe('a file whose identity half is malformed is refused whole, with no request', () => {
  const identityOf = (more: unknown) => ({
    ...bankingObject(),
    _aiAgentIdentity: more,
  });
  const half = (more: Record<string, unknown>) => ({
    owners: ['neo'],
    _privileges: [{ _id: PRIVILEGE_ONE }],
    ...more,
  });

  it.each([
    [
      'a text',
      'owners: neo',
      'The member _aiAgentIdentity of the file is not an object.',
    ],
    ['null', null, 'The member _aiAgentIdentity of the file is not an object.'],
    ['a list', [], 'The member _aiAgentIdentity of the file is not an object.'],
    [
      'a number',
      7,
      'The member _aiAgentIdentity of the file is not an object.',
    ],
    [
      'owners that are not a list',
      half({ owners: 'neo' }),
      'The owners of the identity in the file are not a list of user names.',
    ],
    [
      'owners that hold a number',
      half({ owners: ['neo', 5] }),
      'The owners of the identity in the file are not a list of user names.',
    ],
    [
      'privileges that are not a list',
      half({ _privileges: { _id: PRIVILEGE_ONE } }),
      'The privileges of the identity in the file are not a list.',
    ],
    [
      'a privilege that is a text',
      half({ _privileges: ['p'] }),
      'Privilege 1 of the file is not an object.',
    ],
    [
      'a privilege that is null',
      half({ _privileges: [null] }),
      'Privilege 1 of the file is not an object.',
    ],
    [
      'a privilege without an id',
      half({ _privileges: [{ description: 'none' }] }),
      'Privilege 1 of the file has no _id.',
    ],
    [
      'a privilege whose id is a number',
      half({ _privileges: [{ _id: 5 }] }),
      'Privilege 1 of the file has no _id.',
    ],
    [
      'two privileges with one id',
      half({
        _privileges: [
          { _id: PRIVILEGE_ONE },
          { _id: PRIVILEGE_TWO },
          { _id: PRIVILEGE_ONE },
        ],
      }),
      'Privilege 3 of the file has the same _id as privilege 1.',
    ],
    [
      'a resource that is not a name',
      half({ _privileges: [{ _id: PRIVILEGE_ONE, resource: { _id: 'x' } }] }),
      'The resource of privilege 1 of the file is not an application name.',
    ],
    [
      'subjects that are not a list of texts',
      half({ _privileges: [{ _id: PRIVILEGE_ONE, subjects: [1] }] }),
      'The subjects of privilege 1 of the file are not a list of texts.',
    ],
    [
      'groups that are not a list',
      half({
        _privileges: [{ _id: PRIVILEGE_ONE, subjectGroups: 'Advisors' }],
      }),
      'The subjectGroups of privilege 1 of the file are not a list of texts.',
    ],
  ])('%s', async (_what, identity, message) => {
    const tenant = routedTenant(pushRoutes());

    const outcomes = await ONE_PUSH(
      tenant,
      bankingReader(identityOf(identity))
    );

    expect(outcomes).toHaveLength(1);
    expect(everythingOf(outcomes[0].error)).toContain(message);
    expect(writesOf(tenant)).toEqual([]);
    expect(tenant.seen().filter((line) => line.includes('/openidm/'))).toEqual(
      []
    );
  });

  it('and never says what the member held', async () => {
    const tenant = routedTenant(pushRoutes());

    const outcomes = await ONE_PUSH(
      tenant,
      bankingReader(identityOf('canary-text-4711'))
    );

    expect(inspect(outcomes, { depth: null })).not.toContain(
      'canary-text-4711'
    );
  });
});

describe('what is never sent to Access Management', () => {
  it('is `_provisioningStatus`, which only the result of `createAIAgent` has: the PUT body does not hold it', async () => {
    const object = {
      ...bankingObject(),
      _provisioningStatus: { agentIdentityId: IDENTITY, errors: [] },
    };
    const tenant = routedTenant(pushRoutes());

    const outcomes = await ONE_PUSH(tenant, bankingReader(object));

    expect(outcomes).toEqual([{ id: 'alpha/banking-assistant' }]);
    const am = tenant
      .requests()
      .find(
        ({ method, path }) =>
          `${method} ${path}` === PUT_AGENT('alpha', 'banking-assistant')
      );
    expect(am).toBeDefined();
    expect(JSON.stringify(am?.body)).not.toContain('_provisioningStatus');
    expect(JSON.stringify(am?.body)).not.toContain('_aiAgentIdentity');
  });
});
