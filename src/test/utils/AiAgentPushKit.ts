/**
 * The routes and the helpers of the tests of the push of the AI agents: the paths of Access Management and of IDM for a realm, the
 * routes of a push of one AI agent whose file is `banking-assistant` of the golden folder, and the readers of its file. Hermetic:
 * made-up ids and names, no tenant.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pushAiAgentsConfig } from '../../ops/AgentOps';
import { type State } from '../../shared/State';
import {
  AI_PRIVILEGE_SCHEMA,
  amRealm,
  idmQueryPath,
  listAnswer,
  typesAnswer,
  typesRoute,
  type Route,
} from './AgentFamilyKit';
import { readerOf } from './FileSetTestKit';

const GOLDEN = join(
  fileURLToPath(new URL('../golden', import.meta.url)),
  'aiagents'
);

export const BASE = (realm: string) =>
  `${amRealm(realm)}/realm-config/agents/AIAgent`;
export const LIST = (realm: string) => `GET ${BASE(realm)}?_queryFilter=true`;
export const PUT_AGENT = (realm: string, id: string) =>
  `PUT ${BASE(realm)}/${id}` as const;
export const FOLDER = (realm: string) =>
  `realms/${realm}/realm-config/agents/AIAgent`;
export const IDENTITY = 'c1c1c1c1-0001-4001-8001-000000000001';
export const PRIVILEGE_ONE = 'f0f0f0f0-0001-4001-8001-000000000001';
export const PRIVILEGE_TWO = 'f0f0f0f0-0002-4002-8002-000000000002';
export const SCHEMA_PRIVILEGE =
  'GET /openidm/schema/managed/alpha_aiagentprivilege';
export const PUT_PRIVILEGE = (id: string) =>
  `PUT /openidm/managed/alpha_aiagentprivilege/${id}`;
export const PATCH_PRIVILEGE = (id: string) =>
  `PATCH /openidm/managed/alpha_aiagentprivilege/${id}`;
export const PATCH_IDENTITY = `PATCH /openidm/managed/alpha_aiagent/${IDENTITY}`;
export const USERS = (names: string[], realm = 'alpha') =>
  `GET ${idmQueryPath(`${realm}_user`, names.map((n) => `userName eq ${JSON.stringify(n)}`).join(' or '), ['_id', 'userName'])}`;
export const APPLICATIONS = (names: string[], realm = 'alpha') =>
  `GET ${idmQueryPath(`${realm}_application`, names.map((n) => `name eq ${JSON.stringify(n)}`).join(' or '), ['_id', 'name'])}`;

export const file = (id: string, more: Record<string, unknown> = {}) =>
  `${JSON.stringify({ _id: id, ...more })}\n`;
export const answerOf = (...objects: Record<string, unknown>[]): Route => ({
  data: { result: objects, pagedResultsCookie: null },
});

/** What the tenant answers to the write of the object of Access Management: the agent with the id of its identity. */
export const WRITTEN = (id: string, identity: string = IDENTITY): Route => ({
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
export function pushRoutes(
  more: Record<string, Route> = {}
): Record<string, Route> {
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

export const bankingFile = () =>
  readFileSync(
    join(GOLDEN, 'files', FOLDER('alpha'), 'banking-assistant.json'),
    'utf8'
  );
export const bankingObject = () =>
  JSON.parse(bankingFile()) as Record<string, unknown>;
export const bankingReader = (
  object: Record<string, unknown> = bankingObject()
) => readerOf({ [`${FOLDER('alpha')}/b.json`]: `${JSON.stringify(object)}\n` });

/** The requests that wrote something to IDM or to Access Management, as lines. */
export const writesOf = (tenant: {
  requests: () => { method: string; path: string; body: unknown }[];
}) =>
  tenant
    .requests()
    .filter(({ method }) => method !== 'GET' && method !== 'POST')
    .map(({ method, path }) => `${method} ${path}`);

export const ONE_PUSH = async (
  tenant: { state: State },
  reader = bankingReader()
) => pushAiAgentsConfig({ reader, realm: 'alpha', state: tenant.state });
