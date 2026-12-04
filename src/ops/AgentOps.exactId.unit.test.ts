/**
 * Run tests
 *
 *        npm run test:only -- src/ops/AgentOps.exactId
 *
 * The four functions that delete one agent by the id that the caller typed (`deleteJavaAgent`, `deleteWebAgent`,
 * `deleteIdentityGatewayAgent`, `deleteAIAgent`) look the agent up with a filter that holds the typed id. Whatever the server
 * does with that text, only an agent whose id is the typed id is deleted. The fake tenant here is the worst case: it answers a
 * lookup with every agent that it holds for the type and the answer does not depend on the typed text, so what these tests prove
 * is what the ops layer does with an answer that holds too much. Nothing here needs a tenant or a recording: the HTTP layer
 * (`BaseApi`) is replaced by a fake that records every request, and the real api and ops layers run through the `frodo` facade.
 */
import { jest } from '@jest/globals';

type Call = { method: string; url: string };

const calls: Call[] = [];
/** what the fake tenant holds per agent type: every lookup of the type answers all of it, and a list of the type answers all of it */
let held: Record<string, string[]> = {};

const AGENT_TYPES = [
  'J2EEAgent',
  'WebAgent',
  'IdentityGatewayAgent',
  'AIAgent',
];

const answerOf = (type: string) => ({
  result: (held[type] ?? []).map((_id) => ({ _id, _type: { _id: type } })),
  resultCount: (held[type] ?? []).length,
});

function generate() {
  const record =
    (method: string) =>
    async (url: string): Promise<{ data: unknown }> => {
      // the guard that every instance of the library has: a request that it refuses is not sent
      refusal.assertRequestPath(url);
      calls.push({ method, url });
      const type = /\/realm-config\/agents\/([A-Za-z0-9]+)\?_queryFilter=/.exec(
        url
      )?.[1];
      if (method === 'GET' && type) return { data: answerOf(type) };
      if (
        method === 'POST' &&
        url.endsWith('/realm-config/agents?_action=getAllTypes')
      ) {
        return { data: { result: AGENT_TYPES.map((_id) => ({ _id })) } };
      }
      return { data: { _id: 'deleted' } };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
}

jest.unstable_mockModule('../api/BaseApi', () => ({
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

const refusal = await import('../api/RequestPathRefusal');
const { default: FrodoLib } = await import('../lib/FrodoLib');
const { FrodoError } = await import('./FrodoError');

type Frodo = ReturnType<typeof FrodoLib>;
type Failure = InstanceType<typeof FrodoError>;

const HOST = 'https://openam-matrix.example.com/am';
const AM = `${HOST}/json/realms/root/realms/alpha`;
const frodo: Frodo = FrodoLib({
  host: HOST,
  deploymentType: 'cloud',
  realm: 'alpha',
});

/** an id that holds filter text; it is only ever data of these tests */
const FILTER_ID = "a' or _id pr or '";

/** the messages of the error that a call throws and of every error nested in it */
function messages(error: unknown): string[] {
  if (!(error instanceof Error)) return [];
  const nested = ((error as Failure).originalErrors ?? []).flatMap(messages);
  return [error.message, ...nested];
}

async function failureOf(call: Promise<unknown>): Promise<Failure> {
  try {
    await call;
  } catch (error) {
    return error as Failure;
  }
  throw new Error('the call was expected to fail');
}

const deletes = () => calls.filter((c) => c.method === 'DELETE');
const lookups = () =>
  calls.filter((c) => c.method === 'GET' && c.url.includes('_queryFilter=_id'));

type Case = {
  fn: string;
  type: string;
  /** what the not-found text calls the agent */
  label: string;
  run: (f: Frodo, id: string) => Promise<unknown>;
};

const CASES: Case[] = [
  {
    fn: 'deleteJavaAgent',
    type: 'J2EEAgent',
    label: 'java agent',
    run: (f, id) => f.agent.deleteJavaAgent(id),
  },
  {
    fn: 'deleteWebAgent',
    type: 'WebAgent',
    label: 'web agent',
    run: (f, id) => f.agent.deleteWebAgent(id),
  },
  {
    fn: 'deleteIdentityGatewayAgent',
    type: 'IdentityGatewayAgent',
    label: 'identity gateway agent',
    run: (f, id) => f.agent.deleteIdentityGatewayAgent(id),
  },
  {
    fn: 'deleteAIAgent',
    type: 'AIAgent',
    label: 'AI agent',
    run: (f, id) => f.agent.deleteAIAgent(id),
  },
];

beforeEach(() => {
  calls.length = 0;
  held = {};
});

describe.each(CASES)('$fn', ({ type, label, run }) => {
  const pathOf = (id: string) => `${AM}/realm-config/agents/${type}/${id}`;

  it('deletes the agent of the typed id and no other, although the lookup answers all agents of the type', async () => {
    held[type] = ['a', 'b', 'c'];
    await run(frodo, 'a');
    expect(deletes().map((c) => c.url)).toEqual([pathOf('a')]);
    expect(lookups()).toHaveLength(1);
  });

  it('deletes the one agent whose id holds filter text, and only that one', async () => {
    held[type] = ['a', FILTER_ID];
    await run(frodo, FILTER_ID);
    expect(deletes().map((c) => c.url)).toEqual([pathOf(FILTER_ID)]);
  });

  it('deletes nothing when no agent has the typed id, although the lookup answers other agents (id with filter text)', async () => {
    held[type] = ['a', 'b'];
    const error = await failureOf(run(frodo, FILTER_ID));
    expect(deletes()).toEqual([]);
    expect(messages(error)).toContain(
      `alpha realm ${label} '${FILTER_ID}' not found!`
    );
    expect(error.message).toBe(
      `Error deleting alpha realm ${label} ${FILTER_ID}`
    );
  });

  it('deletes nothing and says not found when the id is absent and the lookup answers other agents', async () => {
    held[type] = ['a', 'b'];
    const error = await failureOf(run(frodo, 'zz'));
    expect(deletes()).toEqual([]);
    expect(messages(error)).toContain(`alpha realm ${label} 'zz' not found!`);
    expect(error.message).toBe(`Error deleting alpha realm ${label} zz`);
  });

  it('deletes nothing and says not found when the lookup answers nothing', async () => {
    held[type] = [];
    const error = await failureOf(run(frodo, 'zz'));
    expect(deletes()).toEqual([]);
    expect(messages(error)).toContain(`alpha realm ${label} 'zz' not found!`);
  });

  it('does not take another case of the letters for the id', async () => {
    held[type] = ['Agent-One'];
    const error = await failureOf(run(frodo, 'agent-one'));
    expect(deletes()).toEqual([]);
    expect(messages(error)).toContain(
      `alpha realm ${label} 'agent-one' not found!`
    );
  });

  it('refuses when the answer holds the typed id twice: nothing is deleted and the refusal does not hold the id', async () => {
    held[type] = ['a', 'a', 'b'];
    const error = await failureOf(run(frodo, 'a'));
    expect(deletes()).toEqual([]);
    expect(messages(error)).toContain(
      'More than one agent has this id: none was deleted'
    );
    // the id is text that the caller typed: only the wrapper that names it holds it
    const nested = messages(error).slice(1);
    expect(nested.some((m) => m.includes("'a'"))).toBe(false);
    expect(error.message).toBe(`Error deleting alpha realm ${label} a`);
  });

  it('sends the lookup as it did before: the typed id in the filter, the delete by the id in the path', async () => {
    held[type] = ['a'];
    await run(frodo, 'a');
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${AM}/realm-config/agents/${type}?_queryFilter=_id+eq+'a'`,
      `DELETE ${AM}/realm-config/agents/${type}/a`,
    ]);
  });
});

describe('deleteAIAgents', () => {
  it('deletes each listed agent once, although every lookup answers all agents', async () => {
    held.AIAgent = ['a', FILTER_ID];
    await frodo.agent.deleteAIAgents();
    expect(deletes().map((c) => c.url)).toEqual([
      `${AM}/realm-config/agents/AIAgent/a`,
      `${AM}/realm-config/agents/AIAgent/${FILTER_ID}`,
    ]);
  });

  it('reports a listed agent whose id the answer holds twice as one failed agent, and goes on with the others', async () => {
    // the list holds `a` twice (the fake answers the list and the lookup alike); the lookup of `b` is then the one that finds one agent
    held.AIAgent = ['a', 'a', 'b'];
    const results: { error?: Failure; id?: string }[] = [];
    await frodo.agent.deleteAIAgents((error, agent) => {
      results.push({ error: error as Failure, id: agent?._id });
    });
    // `a` is refused each time it is listed, `b` is deleted
    expect(deletes().map((c) => c.url)).toEqual([
      `${AM}/realm-config/agents/AIAgent/b`,
    ]);
    expect(results.filter((r) => r.error)).toHaveLength(2);
    expect(results.filter((r) => !r.error).map((r) => r.id)).toEqual(['b']);
    for (const { error } of results.filter((r) => r.error)) {
      expect(messages(error)).toContain(
        'More than one agent has this id: none was deleted'
      );
    }
  });

  it('collects the refusal as one failed agent when there is no callback, after the others were tried', async () => {
    held.AIAgent = ['a', 'a', 'b'];
    const error = await failureOf(frodo.agent.deleteAIAgents());
    expect(deletes().map((c) => c.url)).toEqual([
      `${AM}/realm-config/agents/AIAgent/b`,
    ]);
    expect(error.message).toBe('Error deleting alpha realm AI agents');
    expect(error.originalErrors).toHaveLength(2);
  });
});

describe('deleteAgent (already exact: pinned on the same tenant)', () => {
  it('deletes the one agent of the typed id out of the agents of the realm', async () => {
    held.J2EEAgent = ['a', 'b'];
    held.WebAgent = ['c'];
    await frodo.agent.deleteAgent('a');
    expect(deletes().map((c) => c.url)).toEqual([
      `${AM}/realm-config/agents/J2EEAgent/a`,
    ]);
  });

  it('deletes nothing for an id that holds filter text and is not the id of an agent', async () => {
    held.J2EEAgent = ['a', 'b'];
    held.WebAgent = ['c'];
    const error = await failureOf(frodo.agent.deleteAgent(FILTER_ID));
    expect(deletes()).toEqual([]);
    expect(messages(error)).toContain(
      `alpha realm agent '${FILTER_ID}' not found!`
    );
  });
});
