/**
 * Unit tests for the AI agent api layer.
 *
 * Run with:
 *
 *        npm run test:only src/api/AIAgentApi
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake that records how each request was set up (URL, resource version, required
 * scopes) and what was sent. Nothing here needs a tenant or a recording.
 */
import { jest } from '@jest/globals';

type Call = {
  method: string;
  url: string;
  body?: unknown;
  resource: { apiVersion?: string };
  requiredScopes: string[];
  withCredentials?: boolean;
};

const calls: Call[] = [];
let nextData: unknown = {};

function generate(options: {
  resource: { apiVersion?: string };
  requiredScopes: string[];
}) {
  const record =
    (method: string) =>
    async (url: string, ...rest: any[]) => {
      // for get and delete the second argument is the request config, for put the body comes first
      const hasBody = method === 'PUT';
      const config = hasBody ? rest[1] : rest[0];
      calls.push({
        method,
        url,
        body: hasBody ? rest[0] : undefined,
        resource: options.resource,
        requiredScopes: options.requiredScopes,
        withCredentials: config?.withCredentials,
      });
      return { status: 200, data: nextData };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    delete: record('DELETE'),
  };
}

jest.unstable_mockModule('./BaseApi', () => ({
  generateAmApi: generate,
  generateAmAuthApi: generate,
  generateOauth2Api: generate,
  generateIdmApi: generate,
  generateIdmSystemApi: generate,
  generateLogKeysApi: generate,
  generateLogApi: generate,
  generateEnvApi: generate,
  generateGovernanceApi: generate,
  generateWSFedApi: generate,
  generateReleaseApi: generate,
}));

const { deleteAIAgent, findAIAgentById, getAIAgent, getAIAgents, putAIAgent } =
  await import('./AIAgentApi');
const { default: State } = await import('../shared/State');
const { default: Constants } = await import('../shared/Constants');

const HOST = 'https://openam-matrix.example.com/am';
const VERSION = 'protocol=2.1,resource=2.0';

function newState(realm: string) {
  const state = State({});
  state.setHost(HOST);
  state.setDeploymentType('cloud');
  state.setRealm(realm);
  return state;
}

const base = (realm: string) =>
  `${HOST}/json/realms/root/realms/${realm}/realm-config/agents/AIAgent`;

beforeEach(() => {
  calls.length = 0;
  nextData = {};
});

describe('getAIAgents', () => {
  test('lists the AI agents of the realm of the state, and answers the page', async () => {
    nextData = { result: [{ _id: 'banking-assistant' }], resultCount: 1 };

    const page = await getAIAgents({ state: newState('bravo') });

    expect(page).toEqual(nextData);
    expect(calls).toEqual([
      {
        method: 'GET',
        url: `${base('bravo')}?_queryFilter=true`,
        body: undefined,
        resource: { apiVersion: VERSION },
        requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
        withCredentials: true,
      },
    ]);
  });
});

describe('findAIAgentById', () => {
  test('queries by id, escaping the id for the filter and encoding it for the URL, and answers the list of matches', async () => {
    nextData = { result: [{ _id: "a'b" }] };

    const found = await findAIAgentById({
      agentId: "a'b",
      state: newState('alpha'),
    });

    expect(found).toEqual([{ _id: "a'b" }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'GET',
      url: `${base('alpha')}?_queryFilter=_id+eq+'a%5C'b'`,
      resource: { apiVersion: VERSION },
    });
  });
});

describe('getAIAgent', () => {
  test('reads one AI agent by id', async () => {
    nextData = { _id: 'banking-assistant' };

    const agent = await getAIAgent({
      agentId: 'banking-assistant',
      state: newState('alpha'),
    });

    expect(agent).toEqual({ _id: 'banking-assistant' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'GET',
      url: `${base('alpha')}/banking-assistant`,
      resource: { apiVersion: VERSION },
      requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
      withCredentials: true,
    });
  });
});

describe('putAIAgent', () => {
  test('writes the AI agent without the members that the server refuses, and answers what the server answered', async () => {
    nextData = { _id: 'banking-assistant', answered: true };

    const answer = await putAIAgent({
      agentId: 'banking-assistant',
      agentData: {
        _id: 'banking-assistant',
        _rev: '-1001',
        _provider: 'x',
        coreOAuth2ClientConfig: {
          status: 'Active',
          'userpassword-encrypted': true,
        },
      } as any,
      state: newState('alpha'),
    });

    expect(answer).toEqual(nextData);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'PUT',
      url: `${base('alpha')}/banking-assistant`,
      resource: { apiVersion: VERSION },
      requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
      withCredentials: true,
    });
    expect(calls[0].body).toEqual({
      _id: 'banking-assistant',
      coreOAuth2ClientConfig: { status: 'Active' },
    });
  });
});

describe('deleteAIAgent', () => {
  test('deletes one AI agent by id', async () => {
    nextData = { _id: 'banking-assistant' };

    const deleted = await deleteAIAgent({
      agentId: 'banking-assistant',
      state: newState('alpha'),
    });

    expect(deleted).toEqual(nextData);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'DELETE',
      url: `${base('alpha')}/banking-assistant`,
      resource: { apiVersion: VERSION },
      requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
      withCredentials: true,
    });
  });
});
