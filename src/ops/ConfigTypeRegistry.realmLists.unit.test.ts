/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ConfigTypeRegistry.realmLists
 *
 * The shared suite of the configuration types that have a list of objects in every realm, one file for each object in a folder of
 * its realm (`realms/<realm folder>/realm-config/agents/<agent type>/<name>.json`): the agents family, the OAuth2 clients among
 * them. A type is a ROW of the
 * table below, and every row gets the same tests: its descriptor and its place on the facade; the pull gives its golden folder
 * byte for byte and makes the requests that the row lists; the realm that was asked for, the root realm of a Cloud deployment,
 * a realm that fails, a realm that does not offer the type, a token of another scope, and names of realms and ids that no
 * request or folder can have; the overrides, the selection of ids, and the key set with private material that is never written;
 * the push in the order of the ids, the files that cannot be used, the `_type` of a file, and the texts that hold `${` that a
 * pull and a push give back as they were. A new type adds a row and a golden folder (`src/test/golden/<key>`) and the tests that
 * are about that type alone; it does not copy this suite.
 *
 * A row says what the type is:
 * - `key`, `agentType`, `golden`, `descriptor`: the key of the type, the agent type that names the folder of its files, the golden
 *   folder (the name of the key) and the descriptor that its owner gave it.
 * - `facade`, `pullName`, `pushName`: where its two methods are on the facade, and their names.
 * - `pull`, `push`, `split`, `merge`: the functions of its owner module.
 * - `canBeUnavailable`: whether a realm may not offer the type, which a pull and a push ask the realm for.
 * - `pullTenant`, `selectTenant`, `pushTenant`: what the tenant answers, and the requests that are expected, for a pull of the
 *   objects of a realm, for a pull of the ids that were selected, and for a push of files.
 * - `writeBodies`: the bodies that a push wrote, from the requests that the tenant saw.
 *
 * Hermetic: made-up data, a tenant that is an axios adapter, a reader over memory; no tenant, no recording. The golden folders
 * are read, nothing is written.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { frodo } from '../lib/FrodoLib';
import { resolveCapabilityMeta } from '../mcp/CapabilityMetadata';
import { type State } from '../shared/State';
import { importSpecifiersOf } from '../test/exportFileFormat/importsOf';
import {
  aiAgentPullRoutes,
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  typesAnswer,
  typesRoute,
  type Route,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  everythingOf,
  facadePaths,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
} from '../test/utils/FileSetTestKit';
import { buildFileSet, type FileSetReader } from '../utils/FileSetUtils';
import { getHelpMetadata } from '../utils/HelpUtils';
import {
  agentsConfigType,
  aiAgentsConfigType,
  mergeAgentsConfig,
  mergeAiAgentsConfig,
  mergeSoftwarePublishersConfig,
  pullAgentsConfig,
  pullAiAgentsConfig,
  pullSoftwarePublishersConfig,
  pushAgentsConfig,
  pushAiAgentsConfig,
  pushSoftwarePublishersConfig,
  softwarePublishersConfigType,
  splitAgentsConfig,
  splitAiAgentsConfig,
  splitSoftwarePublishersConfig,
} from './AgentOps';
import { type RealmOverrides } from './internal/FileSetEngine';
import { applicationVariableName } from './internal/OAuth2ClientFile';
import {
  cimdProfilesConfigType,
  mergeCimdProfilesConfig,
  pullCimdProfilesConfig,
  pushCimdProfilesConfig,
  splitCimdProfilesConfig,
} from './OAuth2CIMDProfileOps';
import {
  oauth2ClientsConfigType,
  pullOAuth2ClientsConfig,
  pushOAuth2ClientsConfig,
  splitOAuth2ClientsConfig,
} from './OAuth2ClientOps';
import {
  mergeTrustedJwtIssuersConfig,
  pullTrustedJwtIssuersConfig,
  pushTrustedJwtIssuersConfig,
  splitTrustedJwtIssuersConfig,
  trustedJwtIssuersConfigType,
} from './OAuth2TrustedJwtIssuerOps';
import {
  type ConfigTypeDescriptor,
  type PullPage,
  type PullResult,
  type PushOutcome,
} from './OpsTypes';

afterEach(restoreAdapter);

const GOLDEN_ROOT = fileURLToPath(new URL('../test/golden', import.meta.url));

/** One object of a type, as the tenant has it: an id and anything else. */
type Tenant = Record<string, unknown> & { _id: string };

/** What a tenant answers, and the requests that a call is expected to make. */
type Expectation = { routes: Record<string, Route>; requests: string[] };

type Row = {
  key: string;
  agentType: string;
  golden: string;
  descriptor: ConfigTypeDescriptor;
  facade: () => Record<string, (...args: never[]) => Promise<unknown>>;
  pullName: string;
  pushName: string;
  ownerModule: string;
  pull(arguments_: {
    realm?: string;
    select?: unknown;
    overrides?: RealmOverrides;
    state: State;
  }): Promise<PullResult>;
  push(arguments_: {
    reader: FileSetReader;
    realm?: string;
    state: State;
  }): Promise<PushOutcome[]>;
  split(arguments_: { objects: never; overrides?: RealmOverrides }): PullResult;
  pullGolden?(entities: never): Expectation;
  /** What a pull of the golden entities finds besides the files (default: nothing). */
  goldenFindings?: unknown[];
  /** False for a type whose golden entities are not what its split takes: the answers of several requests, which the pull joins. */
  splitsTheAnswers?: false;
  selectOf(select: Record<string, string[]>): unknown;
  canBeUnavailable: boolean;
  /**
   * True for a type that is unbounded: its pull gives pages (the row joins them), a list that cannot be read throws out of them
   * and is no finding, and two realms that have one folder are a finding. What is about its pages is in the suite of the type.
   */
  paged?: true;
  /** The variable of the key set of an object of the realm `alpha`. Default: the one that its id names. */
  keySet?(id: string): string;
  pullTenant(
    realm: string,
    objects: Tenant[],
    options?: { offered?: boolean }
  ): Expectation;
  selectTenant(realm: string, ids: string[], objects: Tenant[]): Expectation;
  pushTenant(
    realm: string,
    ids: string[],
    options?: { existing?: string[]; offered?: boolean }
  ): Expectation;
  writeBodies(requests: { method: string; path: string; body: unknown }[]): {
    id: string;
    body: Record<string, unknown>;
  }[];
};

/** The path of one object of an agent type in a realm. */
const objectPath = (realm: string, type: string, id: string): string =>
  `${amRealm(realm)}/realm-config/agents/${type}/${encodeURIComponent(id)}`;

const CIMD_ROW: Row = {
  key: 'oauth-cimd-profiles',
  agentType: 'CIMDProfile',
  golden: 'oauth-cimd-profiles',
  descriptor: cimdProfilesConfigType,
  facade: () => frodo.oauth2oidc.cimd as never,
  pullName: 'pullCimdProfilesConfig',
  pushName: 'pushCimdProfilesConfig',
  ownerModule: 'src/ops/OAuth2CIMDProfileOps.ts',
  pull: pullCimdProfilesConfig,
  push: pushCimdProfilesConfig,
  split: ({ objects, overrides }) =>
    splitCimdProfilesConfig({ profiles: objects, overrides }),
  canBeUnavailable: true,
  selectOf: (select) => select,
  pullTenant: (realm, objects, { offered = true } = {}) => {
    const list = `GET ${amRealm(realm)}/realm-config/agents/CIMDProfile?_queryFilter=true`;
    return {
      routes: {
        [typesRoute(realm)]: offered
          ? typesAnswer('WebAgent', 'CIMDProfile')
          : typesAnswer('WebAgent'),
        [list]: listAnswer(...objects),
      },
      requests: offered ? [typesRoute(realm), list] : [typesRoute(realm)],
    };
  },
  selectTenant: (realm, _ids, objects) => {
    const expectation = CIMD_ROW.pullTenant(realm, objects);
    return expectation;
  },
  pushTenant: (realm, ids, { existing = [], offered = true } = {}) => {
    void existing;
    const routes: Record<string, Route> = {
      [typesRoute(realm)]: offered
        ? typesAnswer('WebAgent', 'CIMDProfile')
        : typesAnswer('WebAgent'),
    };
    const requests = [typesRoute(realm)];
    if (offered) {
      for (const id of ids) {
        const put = `PUT ${objectPath(realm, 'CIMDProfile', id)}`;
        routes[put] = { status: 200, data: { _id: id } };
        requests.push(put);
      }
    }
    return { routes, requests };
  },
  writeBodies: (requests) =>
    requests
      .filter(({ method }) => method === 'PUT')
      .map(({ path, body }) => ({
        id: decodeURIComponent(path.split('?')[0].split('/').pop() as string),
        body: body as Record<string, unknown>,
      })),
};

const ISSUER_ROW: Row = {
  key: 'oauth-issuers',
  agentType: 'TrustedJwtIssuer',
  golden: 'oauth-issuers',
  descriptor: trustedJwtIssuersConfigType,
  facade: () => frodo.oauth2oidc.issuer as never,
  pullName: 'pullTrustedJwtIssuersConfig',
  pushName: 'pushTrustedJwtIssuersConfig',
  ownerModule: 'src/ops/OAuth2TrustedJwtIssuerOps.ts',
  pull: pullTrustedJwtIssuersConfig,
  push: pushTrustedJwtIssuersConfig,
  split: ({ objects, overrides }) =>
    splitTrustedJwtIssuersConfig({ issuers: objects, overrides }),
  canBeUnavailable: false,
  selectOf: (select) => select,
  pullTenant: (realm, objects) => {
    const base = `${amRealm(realm)}/realm-config/agents/TrustedJwtIssuer`;
    const list = `GET ${base}?_queryFilter=true`;
    const routes: Record<string, Route> = {
      [list]: listAnswer(...objects.map(({ _id }) => ({ _id }))),
    };
    const requests = [list];
    for (const object of objects) {
      const single = `GET ${base}/${object._id}`;
      // a request is never sent for an id that is not one name
      if (/[/\\?#%]|^\.\.?$|\$\{|^;/.test(object._id)) continue;
      routes[single] = { data: object };
      requests.push(single);
    }
    return { routes, requests };
  },
  selectTenant: (realm, ids, objects) => {
    const base = `${amRealm(realm)}/realm-config/agents/TrustedJwtIssuer`;
    const routes: Record<string, Route> = {};
    const requests: string[] = [];
    for (const id of [...new Set(ids)]) {
      const single = `GET ${base}/${id}`;
      const found = objects.find((object) => object._id === id);
      routes[single] = found
        ? { data: found }
        : { status: 404, data: { message: 'Not Found' } };
      requests.push(single);
    }
    return { routes, requests };
  },
  pushTenant: (realm, ids, { existing = ids } = {}) => {
    const base = `${amRealm(realm)}/realm-config/agents/TrustedJwtIssuer`;
    const list = `GET ${base}?_queryFilter=true`;
    const routes: Record<string, Route> = {
      [list]: listAnswer(...existing.map((_id) => ({ _id }))),
    };
    const requests = [list];
    for (const id of ids) {
      const put = `PUT ${base}/${id}`;
      routes[put] = { status: 200, data: { _id: id } };
      requests.push(put);
      if (!existing.map((e) => e.toLowerCase()).includes(id.toLowerCase())) {
        requests.push(put);
      }
    }
    return { routes, requests };
  },
  writeBodies: (requests) =>
    requests
      .filter(({ method }) => method === 'PUT')
      .map(({ path, body }) => ({
        id: decodeURIComponent(path.split('?')[0].split('/').pop() as string),
        body: body as Record<string, unknown>,
      })),
};

/** Whether an id is one that no request is sent for. */
const isHostileId = (id: string): boolean =>
  /[/\\?#%]|^\.\.?$|\$\{|^;/.test(id);

const PUBLISHER_ROW: Row = {
  key: 'oauth-software-publishers',
  agentType: 'SoftwarePublisher',
  golden: 'oauth-software-publishers',
  descriptor: softwarePublishersConfigType,
  facade: () => frodo.agent as never,
  pullName: 'pullSoftwarePublishersConfig',
  pushName: 'pushSoftwarePublishersConfig',
  ownerModule: 'src/ops/AgentOps.ts',
  pull: pullSoftwarePublishersConfig,
  push: pushSoftwarePublishersConfig,
  split: ({ objects, overrides }) =>
    splitSoftwarePublishersConfig({ publishers: objects, overrides }),
  canBeUnavailable: true,
  selectOf: (select) => select,
  pullTenant: (realm, objects, { offered = true } = {}) => {
    const base = `${amRealm(realm)}/realm-config/agents/SoftwarePublisher`;
    const types = typesRoute(realm);
    if (!offered) {
      return {
        routes: { [types]: typesAnswer('WebAgent') },
        requests: [types],
      };
    }
    const list = `GET ${base}?_queryFilter=true`;
    const routes: Record<string, Route> = {
      [types]: typesAnswer('WebAgent', 'SoftwarePublisher'),
      [list]: listAnswer(...objects.map(({ _id }) => ({ _id }))),
    };
    const requests = [types, list];
    for (const object of objects) {
      if (isHostileId(object._id)) continue;
      const single = `GET ${base}/${object._id}`;
      routes[single] = { data: object };
      requests.push(single);
    }
    return { routes, requests };
  },
  selectTenant: (realm, ids, objects) => {
    const base = `${amRealm(realm)}/realm-config/agents/SoftwarePublisher`;
    const types = typesRoute(realm);
    const routes: Record<string, Route> = {
      [types]: typesAnswer('SoftwarePublisher'),
    };
    const valid = [...new Set(ids)].filter((id) => !isHostileId(id));
    // a realm is asked for its types only when there is an id to read
    const requests = valid.length > 0 ? [types] : [];
    for (const id of valid) {
      const single = `GET ${base}/${id}`;
      const found = objects.find((object) => object._id === id);
      routes[single] = found
        ? { data: found }
        : { status: 404, data: { message: 'Not Found' } };
      requests.push(single);
    }
    return { routes, requests };
  },
  pushTenant: (realm, ids, { existing = ids, offered = true } = {}) => {
    const base = `${amRealm(realm)}/realm-config/agents/SoftwarePublisher`;
    const types = typesRoute(realm);
    const routes: Record<string, Route> = {
      [types]: offered
        ? typesAnswer('SoftwarePublisher')
        : typesAnswer('WebAgent'),
    };
    const requests = [types];
    if (!offered) return { routes, requests };
    const list = `GET ${base}?_queryFilter=true`;
    routes[list] = listAnswer(...existing.map((_id) => ({ _id })));
    requests.push(list);
    for (const id of ids) {
      const put = `PUT ${base}/${id}`;
      routes[put] = { status: 200, data: { _id: id } };
      requests.push(put);
      if (!existing.map((e) => e.toLowerCase()).includes(id.toLowerCase())) {
        requests.push(put);
      }
    }
    return { routes, requests };
  },
  writeBodies: (requests) =>
    requests
      .filter(({ method }) => method === 'PUT')
      .map(({ path, body }) => ({
        id: decodeURIComponent(path.split('?')[0].split('/').pop() as string),
        body: body as Record<string, unknown>,
      })),
};

/** The agent types that the types of the other owners pull, which the `agents` type never lists. */
const OTHER_OWNERS = [
  'TrustedJwtIssuer',
  'CIMDProfile',
  'SoftwarePublisher',
  'AIAgent',
  'OAuth2Client',
];

const AGENTS_ROW: Row = {
  key: 'agents',
  agentType: 'WebAgent',
  golden: 'agents',
  descriptor: agentsConfigType,
  facade: () => frodo.agent as never,
  pullName: 'pullAgentsConfig',
  pushName: 'pushAgentsConfig',
  ownerModule: 'src/ops/AgentOps.ts',
  pull: pullAgentsConfig,
  push: pushAgentsConfig,
  split: ({ objects, overrides }) =>
    splitAgentsConfig({ agents: objects, overrides }),
  canBeUnavailable: false,
  selectOf: (select) =>
    Object.fromEntries(
      Object.entries(select).map(([realm, ids]) => [realm, { WebAgent: ids }])
    ),
  pullTenant: (realm, objects) => {
    const base = `${amRealm(realm)}/realm-config/agents`;
    const types = typesRoute(realm);
    const list = `GET ${base}/WebAgent?_queryFilter=true`;
    const routes: Record<string, Route> = {
      [types]: typesAnswer('WebAgent', ...OTHER_OWNERS, 'SoapSTSAgent'),
      [list]: listAnswer(...objects.map(({ _id }) => ({ _id }))),
    };
    const requests = [types, list];
    for (const object of objects) {
      if (isHostileId(object._id)) continue;
      const single = `GET ${base}/WebAgent/${object._id}`;
      routes[single] = { data: object };
      requests.push(single);
    }
    return { routes, requests };
  },
  pullGolden: (entities: Record<string, Record<string, Tenant[]>>) => {
    const routes: Record<string, Route> = {
      [REALMS_ROUTE]: realmsAnswer('/', ...Object.keys(entities)),
    };
    const requests = [REALMS_ROUTE];
    for (const [realm, byType] of Object.entries(entities)) {
      const base = `${amRealm(realm)}/realm-config/agents`;
      routes[typesRoute(realm)] = typesAnswer(
        ...Object.keys(byType),
        ...OTHER_OWNERS
      );
      requests.push(typesRoute(realm));
      for (const [agentType, objects] of Object.entries(byType)) {
        const list = `GET ${base}/${agentType}?_queryFilter=true`;
        routes[list] = listAnswer(...objects.map(({ _id }) => ({ _id })));
        requests.push(list);
        for (const object of objects) {
          const single = `GET ${base}/${agentType}/${object._id}`;
          routes[single] = { data: object };
          requests.push(single);
        }
      }
    }
    return { routes, requests };
  },
  selectTenant: (realm, ids, objects) => {
    const base = `${amRealm(realm)}/realm-config/agents/WebAgent`;
    const routes: Record<string, Route> = {};
    const requests: string[] = [];
    for (const id of [...new Set(ids)]) {
      if (isHostileId(id)) continue;
      const single = `GET ${base}/${id}`;
      const found = objects.find((object) => object._id === id);
      routes[single] = found
        ? { data: found }
        : { status: 404, data: { message: 'Not Found' } };
      requests.push(single);
    }
    return { routes, requests };
  },
  pushTenant: (realm, ids) => {
    const base = `${amRealm(realm)}/realm-config/agents/WebAgent`;
    const routes: Record<string, Route> = {};
    const requests: string[] = [];
    for (const id of ids) {
      const put = `PUT ${base}/${id}`;
      routes[put] = { status: 200, data: { _id: id } };
      requests.push(put);
    }
    return { routes, requests };
  },
  writeBodies: (requests) =>
    requests
      .filter(({ method }) => method === 'PUT')
      .map(({ path, body }) => ({
        id: decodeURIComponent(path.split('?')[0].split('/').pop() as string),
        body: body as Record<string, unknown>,
      })),
};

const AI_AGENTS_ROW: Row = {
  key: 'aiagents',
  agentType: 'AIAgent',
  golden: 'aiagents',
  descriptor: aiAgentsConfigType,
  facade: () => frodo.agent as never,
  pullName: 'pullAiAgentsConfig',
  pushName: 'pushAiAgentsConfig',
  ownerModule: 'src/ops/AgentOps.ts',
  pull: pullAiAgentsConfig,
  push: pushAiAgentsConfig,
  split: ({ objects, overrides }) =>
    splitAiAgentsConfig({ agents: objects, overrides }),
  canBeUnavailable: true,
  splitsTheAnswers: false,
  // the golden agent names a user that the tenant does not have: the file lacks it, and the pull says so
  goldenFindings: [
    {
      kind: 'notice',
      id: 'alpha/banking-assistant',
      message:
        'a user that it names does not exist in the realm, so the user is not in the file',
    },
  ],
  selectOf: (select) => select,
  pullTenant: (realm, objects, { offered = true } = {}) => {
    if (!offered) {
      return {
        routes: { [typesRoute(realm)]: typesAnswer('WebAgent') },
        requests: [typesRoute(realm)],
      };
    }
    return aiAgentPullRoutes(realm, {
      agents: objects,
      identities: [],
      privileges: [],
      users: {},
      applications: {},
    });
  },
  pullGolden: (entities: Record<string, never>) => {
    const routes: Record<string, Route> = {
      [REALMS_ROUTE]: realmsAnswer('/', ...Object.keys(entities)),
    };
    const requests = [REALMS_ROUTE];
    for (const [realm, data] of Object.entries(entities)) {
      const expectation = aiAgentPullRoutes(realm, data);
      Object.assign(routes, expectation.routes);
      requests.push(...expectation.requests);
    }
    return { routes, requests };
  },
  selectTenant: (realm, ids, objects) =>
    aiAgentPullRoutes(
      realm,
      {
        agents: objects,
        identities: [],
        privileges: [],
        users: {},
        applications: {},
      },
      { ids: ids.filter((id) => !isHostileId(id)) }
    ),
  pushTenant: (realm, ids, { offered = true } = {}) => {
    const base = `${amRealm(realm)}/realm-config/agents/AIAgent`;
    const types = typesRoute(realm);
    const routes: Record<string, Route> = {
      [types]: offered ? typesAnswer('AIAgent') : typesAnswer('WebAgent'),
    };
    const requests = [types];
    if (!offered) return { routes, requests };
    const list = `GET ${base}?_queryFilter=true`;
    routes[list] = listAnswer();
    requests.push(list);
    for (const id of ids) {
      const put = `PUT ${base}/${id}`;
      routes[put] = { status: 200, data: { _id: id } };
      requests.push(put);
    }
    return { routes, requests };
  },
  writeBodies: (requests) =>
    requests
      .filter(
        ({ method, path }) =>
          method === 'PUT' && path.includes('/realm-config/agents/AIAgent/')
      )
      .map(({ path, body }) => ({
        id: decodeURIComponent(path.split('?')[0].split('/').pop() as string),
        body: body as Record<string, unknown>,
      })),
};

/** The pages of a pull, as the one result that they are together. */
async function joinedPages(
  pages: AsyncIterable<PullPage>
): Promise<PullResult> {
  const all: PullPage[] = [];
  for await (const page of pages) all.push(page);
  return {
    fileSet: buildFileSet({
      files: all.flatMap((page) => page.fileSet.files),
      ownedFolders: all.flatMap((page) => page.completedFolders),
    }),
    findings: all.flatMap((page) => page.findings),
  };
}

const CLIENT_ROW: Row = {
  key: 'oauth-clients',
  agentType: 'OAuth2Client',
  golden: 'oauth-clients',
  descriptor: oauth2ClientsConfigType,
  facade: () => frodo.oauth2oidc.client as never,
  pullName: 'pullOAuth2ClientsConfig',
  pushName: 'pushOAuth2ClientsConfig',
  ownerModule: 'src/ops/OAuth2ClientOps.ts',
  pull: (arguments_) =>
    joinedPages(
      pullOAuth2ClientsConfig(
        arguments_ as Parameters<typeof pullOAuth2ClientsConfig>[0]
      )
    ),
  push: pushOAuth2ClientsConfig,
  split: ({ objects, overrides }) =>
    splitOAuth2ClientsConfig({ clients: objects, overrides }),
  // the golden clients that have a secret are told that a variable is in its place
  goldenFindings: [
    ['alpha/Matrix.Worker', 'APP_ALPHA_MATRIX_WORKER_CLIENT_SECRET_59062550'],
    ['alpha/zion-app', 'APP_ALPHA_ZION_APP_CLIENT_SECRET'],
    ['bravo/zion-app', 'APP_BRAVO_ZION_APP_CLIENT_SECRET'],
  ].map(([id, variable]) => ({
    kind: 'notice',
    id,
    message: `The secret is not written: the file has \${${variable}} in its place, and a push fills it from the variable of that name`,
  })),
  // a realm that does not offer the clients is about this type alone: its own suite has it
  canBeUnavailable: false,
  paged: true,
  // a client names its key set after the realm and its id; an id that a variable cannot say as it is gets a checksum
  keySet: (id) =>
    /^[a-z0-9-]+$/.test(id)
      ? `APP_ALPHA_${id.toUpperCase().replace(/-/g, '_')}_JWKSET`
      : applicationVariableName('alpha', id, 'JWKSET'),
  selectOf: (select) => select,
  pullTenant: (realm, objects) => {
    const base = `${amRealm(realm)}/realm-config/agents/OAuth2Client`;
    // the list is read a page at a time, one page holds what these tests have; the size of the page is a parameter of the
    // request, which the adapter of the kit does not see in the url
    const list = `GET ${base}?_queryFilter=true`;
    const routes: Record<string, Route> = {
      [list]: listAnswer(...objects.map(({ _id }) => ({ _id }))),
    };
    const requests = [list];
    // the clients are read in the order of their ids, whatever the order of the list
    for (const object of [...objects].sort((a, b) =>
      a._id < b._id ? -1 : a._id > b._id ? 1 : 0
    )) {
      // a request is never sent for an id that is not one name
      if (isHostileId(object._id)) continue;
      const single = `GET ${base}/${encodeURI(object._id)}`;
      routes[single] = { data: object };
      requests.push(single);
    }
    return { routes, requests };
  },
  selectTenant: (realm, ids, objects) => {
    const base = `${amRealm(realm)}/realm-config/agents/OAuth2Client`;
    const routes: Record<string, Route> = {};
    const requests: string[] = [];
    for (const id of [...new Set(ids)]) {
      if (isHostileId(id)) continue;
      const single = `GET ${base}/${id}`;
      const found = objects.find((object) => object._id === id);
      routes[single] = found
        ? { data: found }
        : { status: 404, data: { message: 'Not Found' } };
      requests.push(single);
    }
    return { routes, requests };
  },
  pushTenant: (realm, ids) => {
    const base = `${amRealm(realm)}/realm-config/agents/OAuth2Client`;
    const routes: Record<string, Route> = {};
    const requests: string[] = [];
    for (const id of ids) {
      // the files of this suite hold no secret and no client type: the client of the tenant says that it is a public one
      const single = `GET ${base}/${id}`;
      const put = `PUT ${base}/${id}`;
      routes[single] = {
        data: {
          _id: id,
          coreOAuth2ClientConfig: {
            clientType: { inherited: true, value: 'Public' },
          },
        },
      };
      routes[put] = { status: 200, data: { _id: id } };
      requests.push(single, put);
    }
    return { routes, requests };
  },
  writeBodies: (requests) =>
    requests
      .filter(({ method }) => method === 'PUT')
      .map(({ path, body }) => ({
        id: decodeURIComponent(path.split('?')[0].split('/').pop() as string),
        body: body as Record<string, unknown>,
      })),
};

const ROWS: Row[] = [
  CIMD_ROW,
  ISSUER_ROW,
  PUBLISHER_ROW,
  AGENTS_ROW,
  AI_AGENTS_ROW,
  CLIENT_ROW,
];

const entitiesOf = (row: Row): never =>
  JSON.parse(
    readFileSync(join(GOLDEN_ROOT, row.golden, 'entities.json'), 'utf8')
  ) as never;

/** The routes and the requests of a pull of every realm of the golden entities: the list of realms, then each realm. */
function allRealms(row: Row, entities: never): Expectation {
  if (row.pullGolden) return row.pullGolden(entities);
  const objects = entities as Record<string, Tenant[]>;
  const routes: Record<string, Route> = {
    [REALMS_ROUTE]: realmsAnswer('/', ...Object.keys(objects)),
  };
  const requests = [REALMS_ROUTE];
  for (const [realm, list] of Object.entries(objects)) {
    const expectation = row.pullTenant(realm, list);
    Object.assign(routes, expectation.routes);
    requests.push(...expectation.requests);
  }
  return { routes, requests };
}

/** A file of an object of a type: the text that a pull would write for it, simplified. */
const fileText = (object: Record<string, unknown>): string =>
  `${JSON.stringify(object, null, 2)}\n`;

const filesOf = (
  row: Row,
  realm: string,
  objects: Record<string, unknown>[]
): Record<string, string> =>
  Object.fromEntries(
    objects.map((object, index) => [
      `realms/${realm === '/' ? 'root' : realm}/realm-config/agents/${row.agentType}/file-${index}.json`,
      fileText(object),
    ])
  );

const PRIVATE_KEY_CANARY = 'canary-private-part-4711';

/** A PEM text of a made-up body, built from its parts so that the source holds no block that looks like a key. */
const pem = (label: string, body: string): string =>
  `${['-----BEGIN', label].join(' ')}-----\n${body}\n${['-----END', label].join(' ')}-----`;
const privateKeySet = JSON.stringify({
  keys: [{ kty: 'RSA', n: 'x', e: 'AQAB', d: PRIVATE_KEY_CANARY }],
});

describe.each(ROWS)('the type $key: shared rows', (row) => {
  const objects = (): never => entitiesOf(row);
  const keySetOf = (id: string): string =>
    row.keySet?.(id) ?? `${id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_JWKSET`;
  /** The placeholder of the key set of the object `zion`. */
  const ZION = `\${${keySetOf('zion')}}`;

  describe('the descriptor and the facade', () => {
    it('is a type of every realm, dynamic, with the order numbers that follow the rule of the types that are not static', () => {
      expect(row.descriptor).toMatchObject({
        key: row.key,
        scope: 'realm',
        isStatic: false,
        deployments: ['cloud', 'forgeops', 'classic'],
      });
      expect(row.descriptor.importOrder).toBe(
        1000 + row.descriptor.exportOrder
      );
      expect(row.descriptor.volume).toBe(row.paged ? 'unbounded' : undefined);
      expect(row.descriptor.pull?.name).toBe(row.pullName);
      expect(row.descriptor.push?.name).toBe(row.pushName);
    });

    it('has its pull and its push on the facade, once, and nowhere else', () => {
      const facade = row.facade();
      expect(typeof facade[row.pullName]).toBe('function');
      expect(typeof facade[row.pushName]).toBe('function');
    });

    it('has an entry in the generated help for each, and is not offered on MCP', () => {
      const help = getHelpMetadata().map((doc) => doc.methodName);
      expect(help.filter((name) => name === row.pullName)).toHaveLength(1);
      expect(help.filter((name) => name === row.pushName)).toHaveLength(1);
      const path = (name: string) =>
        Object.entries(frodo)
          .flatMap(([group, value]) =>
            value && typeof value === 'object'
              ? Object.entries(value as object).flatMap(([sub, inner]) =>
                  inner && typeof inner === 'object' && name in inner
                    ? [`${group}.${sub}.${name}`]
                    : name in (value as object)
                      ? [`${group}.${name}`]
                      : []
                )
              : []
          )
          .filter((candidate, index, all) => all.indexOf(candidate) === index);
      for (const name of [row.pullName, row.pushName]) {
        const paths = path(name);
        expect(paths).toHaveLength(1);
        expect(resolveCapabilityMeta(paths[0])).toMatchObject({
          excluded: true,
        });
      }
    });

    it('is a pure module: the owner imports no module of the file system, the machine or other processes', () => {
      const imports = importSpecifiersOf(row.ownerModule);
      expect(
        imports.filter((specifier) =>
          /^(node:)?(fs|path|os|child_process|net|http|https)(\/|$)/.test(
            specifier
          )
        )
      ).toEqual([]);
    });
  });

  describe('the pull', () => {
    it('gives the golden folder byte for byte for every realm, and makes the requests of the row, the list of realms first', async () => {
      const entities = objects();
      const expectation = allRealms(row, entities);
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({ state: tenant.state });

      expect(
        goldenDifferences(result.fileSet, join(GOLDEN_ROOT, row.golden))
      ).toEqual([]);
      expect(result.findings).toEqual(row.goldenFindings ?? []);
      expect(tenant.seen()).toEqual(
        expectation.requests.map((r) => r.replace(/^(\w+) /, '$1 '))
      );
    });

    it('is the split of the same answers, as the pure function gives it', async () => {
      if (row.splitsTheAnswers === false) return;
      const entities = objects();
      const tenant = routedTenant(allRealms(row, entities).routes);

      const pulled = await row.pull({ state: tenant.state });

      expect(pulled).toEqual(row.split({ objects: entities }));
    });

    it('reads the one realm that was asked for, and never asks for the list of realms', async () => {
      const expectation = row.pullTenant('alpha', [
        { _id: 'Zion' },
        { _id: 'Login' },
      ]);
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({ realm: 'alpha', state: tenant.state });

      expect(tenant.seen()).toEqual(expectation.requests);
      expect(result.fileSet.ownedFolders).toEqual([
        `realms/alpha/realm-config/agents/${row.agentType}`,
      ]);
    });

    it('answers the root realm of a Cloud deployment, when it was asked for, with one notice and no request, and leaves it out of the list of realms', async () => {
      const entities = objects();
      const tenant = routedTenant(allRealms(row, entities).routes);

      const asked = await row.pull({ realm: '/', state: tenant.state });

      expect(tenant.seen()).toEqual([]);
      expect(asked.fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(asked.findings).toEqual([
        {
          kind: 'notice',
          id: 'root',
          message:
            'the root realm of a Cloud deployment has no objects of this type',
        },
      ]);
      const listed = await row.pull({ state: tenant.state });
      expect(listed.findings).toEqual(row.goldenFindings ?? []);
      expect(
        tenant
          .seen()
          .filter((line) => line.includes('/realms/root/realm-config'))
      ).toEqual([]);
    });

    it('leaves a realm that fails to the finding of that realm, with the status, and pulls the others: it owns no folder', async () => {
      if (row.paged) return;
      const entities = objects();
      const expectation = allRealms(row, entities);
      const tenant = routedTenant(expectation.routes);
      // every request of alpha is answered with an error
      for (const request of expectation.requests) {
        if (request.includes('/realms/alpha/')) {
          tenant.route({ [request]: { status: 500, data: {} } });
        }
      }

      const result = await row.pull({ state: tenant.state });

      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'alpha',
          message: 'the realm could not be read (HTTP 500)',
        },
        // what the golden files of the other realm find all the same
        ...((row.goldenFindings ?? []) as { id: string }[]).filter(({ id }) =>
          id.startsWith('bravo/')
        ),
      ]);
      expect(result.fileSet.ownedFolders).toEqual([
        `realms/bravo/realm-config/agents/${row.agentType}`,
      ]);
      expect(result.fileSet.files.length).toBeGreaterThan(0);
      expect(
        result.fileSet.files.every((file) =>
          file.path.startsWith('realms/bravo/')
        )
      ).toBe(true);
    });

    it('sends nothing with a token of another scope: every realm is a finding, and no request goes out', async () => {
      if (row.paged) return;
      const entities = objects();
      const tenant = routedTenant(allRealms(row, entities).routes, {
        scope: 'fr:idm:*',
      });

      const result = await row.pull({ realm: 'alpha', state: tenant.state });

      expect(tenant.seen()).toEqual([]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['unreadable', 'alpha'],
      ]);
      expect(result.fileSet.files).toEqual([]);
    });

    it.each([
      '..',
      '../x',
      'a%2fb',
      '%2e',
      ';x',
      '${REALM}',
      'a\\b',
      ' a',
      'a?b',
    ])('sends no request for the realm %j: it is not a name', async (realm) => {
      const tenant = routedTenant({});

      const result = await row.pull({ realm, state: tenant.state });

      expect(tenant.seen()).toEqual([]);
      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id: realm,
          message:
            'it is not the name of a realm: a request is never sent for it',
        },
      ]);
    });

    it('sends no request for a realm that the tenant lists with a name that is not one', async () => {
      const expectation = row.pullTenant('alpha', [{ _id: 'Zion' }]);
      const tenant = routedTenant({
        ...expectation.routes,
        [REALMS_ROUTE]: realmsAnswer('/', '..', 'alpha'),
      });

      const result = await row.pull({ state: tenant.state });

      expect(tenant.seen().filter((line) => line.includes('..'))).toEqual([]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['refused', '..'],
      ]);
    });

    it('still fails the whole pull for two realms that have one folder on a file system that ignores case: no type of this suite looks for such realms, and none gives a finding for them', async () => {
      if (row.paged) return;
      const upper = row.pullTenant('Alpha', [{ _id: 'Zion' }]);
      const lower = row.pullTenant('alpha', [{ _id: 'Zion' }]);
      const tenant = routedTenant({
        ...upper.routes,
        ...lower.routes,
        [REALMS_ROUTE]: realmsAnswer('/', 'Alpha', 'alpha'),
      });

      await expect(row.pull({ state: tenant.state })).rejects.toThrow(
        /same path on a file system that ignores case/
      );
    });

    describe('a realm whose name no folder can have: a part of more than 255 bytes', () => {
      const long = 'x'.repeat(256);
      const refusal = {
        kind: 'refused',
        id: long,
        message:
          'it is not the name of a realm: a request is never sent for it',
      };

      it('is a finding for the realm that was asked for, with no request and no throw', async () => {
        const tenant = routedTenant({});

        const result = await row.pull({ realm: long, state: tenant.state });

        expect(tenant.seen()).toEqual([]);
        expect(result.findings).toEqual([refusal]);
        expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
      });

      it('is a finding for a realm that a selection names, and the other realms of the selection are pulled', async () => {
        const expectation = row.selectTenant(
          'alpha',
          ['zion'],
          [{ _id: 'zion' }]
        );
        const tenant = routedTenant(expectation.routes);

        const result = await row.pull({
          select: row.selectOf({ alpha: ['zion'], [long]: ['zion'] }),
          state: tenant.state,
        });

        expect(tenant.seen()).toEqual(expectation.requests);
        expect(result.findings).toEqual([refusal]);
        expect(result.fileSet.files).toHaveLength(1);
      });

      it('is a finding for a realm that the tenant lists, and the other realms are pulled', async () => {
        const expectation = row.pullTenant('alpha', [{ _id: 'Zion' }]);
        const tenant = routedTenant({
          ...expectation.routes,
          [REALMS_ROUTE]: realmsAnswer('/', long, 'alpha'),
        });

        const result = await row.pull({ state: tenant.state });

        expect(tenant.seen().filter((line) => line.includes(long))).toEqual([]);
        expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
          ['refused', long],
        ]);
        expect(result.fileSet.files).toHaveLength(1);
      });
    });

    it('is one finding that names the list of realms, with the status and nothing of the request, when the list of realms cannot be read', async () => {
      if (row.paged) return;
      const tenant = routedTenant({
        [REALMS_ROUTE]: { status: 500, data: { message: 'secret detail' } },
      });

      const result = await row.pull({ state: tenant.state });

      expect(tenant.seen()).toEqual([REALMS_ROUTE]);
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'realms',
          message: 'the list of realms could not be read (HTTP 500)',
        },
      ]);
      expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(JSON.stringify(result)).not.toContain('secret detail');
      expect(tenant.state.getRealm()).not.toBe('realms');
    });

    it('puts the realm of the caller back, whatever the pull did', async () => {
      const entities = objects();
      const expectation = allRealms(row, entities);
      const tenant = routedTenant(expectation.routes);
      tenant.state.setRealm('callers-realm');

      await row.pull({ state: tenant.state });
      expect(tenant.state.getRealm()).toBe('callers-realm');

      const failing = routedTenant({});
      failing.state.setRealm('callers-realm');
      await row
        .pull({ realm: 'alpha', state: failing.state })
        .catch((error) => {
          if (!row.paged) throw error;
        });
      expect(failing.state.getRealm()).toBe('callers-realm');
    });

    it('reports a realm that does not offer the type as a notice, and owns no folder for it', async () => {
      if (!row.canBeUnavailable) return;
      const expectation = row.pullTenant('alpha', [], { offered: false });
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({ realm: 'alpha', state: tenant.state });

      expect(result.findings).toEqual([
        {
          kind: 'notice',
          id: 'alpha',
          message: 'the realm does not offer this type of object',
        },
      ]);
      expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(tenant.seen()).toEqual(expectation.requests);
    });

    it('refuses an id that the tenant lists and that is not one name, and sends no request for it', async () => {
      const hostile = ['a/b', '..', '${X}', 'a%2fb', ';x'];
      const full = row.pullTenant('alpha', [
        { _id: 'fine' },
        ...hostile.map((_id) => ({ _id })),
      ]);
      const onlyFine = row.pullTenant('alpha', [{ _id: 'fine' }]);
      const tenant = routedTenant(full.routes);

      const result = await row.pull({ realm: 'alpha', state: tenant.state });

      expect(result.findings.map(({ kind, id }) => [kind, id]).sort()).toEqual(
        hostile.map((id) => ['refused', `alpha/${id}`]).sort()
      );
      // the requests are the ones for the object that is fine and none for the others
      expect(tenant.seen()).toEqual(onlyFine.requests);
      expect(result.fileSet.files.map((file) => file.path)).toHaveLength(1);
    });

    it('names a file of a long id with a cut and a checksum, and keeps the id in the file', async () => {
      const id = 'a'.repeat(300);
      const expectation = row.pullTenant('alpha', [{ _id: id }]);
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({ realm: 'alpha', state: tenant.state });

      expect(result.fileSet.files).toHaveLength(1);
      expect(result.fileSet.files[0].path).toBe(
        `realms/alpha/realm-config/agents/${row.agentType}/${'a'.repeat(241)}~e8722168.json`
      );
      expect(JSON.parse(result.fileSet.files[0].content)._id).toBe(id);
    });

    it('keeps one file for ids that are one name on a file system that ignores case, and reports the other', async () => {
      const expectation = row.pullTenant('alpha', [
        { _id: 'zion' },
        { _id: 'Zion' },
      ]);
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({ realm: 'alpha', state: tenant.state });

      expect(
        result.fileSet.files.map((file) => JSON.parse(file.content)._id)
      ).toEqual(['Zion']);
      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: 'alpha/zion',
          firstId: 'alpha/Zion',
          message: 'another object has the same file name',
        },
      ]);
    });
  });

  describe('the overrides', () => {
    it('merge into the object whose id the entry names, ignoring case, keep a placeholder as a placeholder, and read a wrapped override as the plain value', async () => {
      const expectation = row.pullTenant('alpha', [{ _id: 'Zion', a: 1 }]);
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({
        realm: 'alpha',
        overrides: {
          alpha: [
            {
              id: 'zion',
              overrides: {
                note: '${NOTE}',
                wrapped: { inherited: false, value: 'plain' },
              },
            },
          ],
        },
        state: tenant.state,
      });

      expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
        _id: 'Zion',
        a: 1,
        note: '${NOTE}',
        wrapped: 'plain',
      });
      expect(result.findings).toEqual([]);
    });

    it('make a notice for an entry that matched nothing, with the realm folder in its id', async () => {
      const expectation = row.pullTenant('alpha', [{ _id: 'Zion' }]);
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({
        realm: 'alpha',
        overrides: { alpha: [{ id: 'Ghost', overrides: { a: 1 } }] },
        state: tenant.state,
      });

      expect(result.findings).toEqual([
        {
          kind: 'notice',
          id: 'alpha/Ghost',
          message:
            'this entry of the overrides matched no object, so its overrides were not applied',
        },
      ]);
    });
  });

  describe('a key set with private material', () => {
    const secretObject = (): Tenant => ({
      _id: 'zion',
      signEncOAuth2ClientConfig: { jwkSet: privateKeySet },
    });

    it('is never written: the file has the placeholder of its variable, a notice says so, and the key is nowhere', async () => {
      const expectation = row.pullTenant('alpha', [secretObject()]);
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({ realm: 'alpha', state: tenant.state });

      expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
        _id: 'zion',
        signEncOAuth2ClientConfig: { jwkSet: ZION },
      });
      expect(result.findings).toEqual([
        {
          kind: 'notice',
          id: 'alpha/zion',
          message: `signEncOAuth2ClientConfig.jwkSet holds private or secret key material, so it is not written: the file has ${ZION} in its place, and a push fills it from the variable of that name`,
        },
      ]);
      expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
    });

    it('is replaced when an override put it there: the step runs after the overrides', async () => {
      const expectation = row.pullTenant('alpha', [{ _id: 'zion' }]);
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({
        realm: 'alpha',
        overrides: {
          alpha: [{ id: 'zion', overrides: { jwkSet: privateKeySet } }],
        },
        state: tenant.state,
      });

      expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
        _id: 'zion',
        jwkSet: ZION,
      });
      expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
    });

    describe('a key set that is a plain list of keys', () => {
      const listOfKeys = [
        { kty: 'RSA', kid: 'a', n: 'x', e: 'AQAB' },
        { kty: 'RSA', kid: 'b', n: 'x', e: 'AQAB', d: PRIVATE_KEY_CANARY },
      ];

      it.each([
        ['as the answer of the tenant, a list', listOfKeys],
        [
          'as the answer of the tenant, a string of JSON',
          JSON.stringify(listOfKeys),
        ],
      ])('is never written either: %s', async (_how, jwkSet) => {
        const expectation = row.pullTenant('alpha', [{ _id: 'zion', jwkSet }]);
        const tenant = routedTenant(expectation.routes);

        const result = await row.pull({ realm: 'alpha', state: tenant.state });

        expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
          _id: 'zion',
          jwkSet: ZION,
        });
        expect(result.findings).toEqual([
          {
            kind: 'notice',
            id: 'alpha/zion',
            message: `jwkSet holds private or secret key material, so it is not written: the file has ${ZION} in its place, and a push fills it from the variable of that name`,
          },
        ]);
        expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
      });

      it('is replaced when an override put it there', async () => {
        const expectation = row.pullTenant('alpha', [{ _id: 'zion' }]);
        const tenant = routedTenant(expectation.routes);

        const result = await row.pull({
          realm: 'alpha',
          overrides: {
            alpha: [{ id: 'zion', overrides: { jwkSet: listOfKeys } }],
          },
          state: tenant.state,
        });

        expect(JSON.parse(result.fileSet.files[0].content).jwkSet).toBe(ZION);
        expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
      });
    });

    describe('a key set that is a text inside a text', () => {
      const secretKey = {
        kty: 'RSA',
        kid: 'b',
        n: 'x',
        e: 'AQAB',
        d: PRIVATE_KEY_CANARY,
      };
      const once = JSON.stringify({ keys: [secretKey] });

      it.each([
        ['the text of the text of a key set', JSON.stringify(once)],
        ['a list of texts, one for each key', [JSON.stringify(secretKey)]],
        ['keys that are a text', { keys: JSON.stringify([secretKey]) }],
      ])('is never written either: %s', async (_how, jwkSet) => {
        const expectation = row.pullTenant('alpha', [{ _id: 'zion', jwkSet }]);
        const tenant = routedTenant(expectation.routes);

        const result = await row.pull({ realm: 'alpha', state: tenant.state });

        expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
          _id: 'zion',
          jwkSet: ZION,
        });
        expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
          ['notice', 'alpha/zion'],
        ]);
        expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
      });
    });

    describe('a key set that is a text that is not strict JSON, or is a text four levels deep', () => {
      const secretKey = {
        kty: 'RSA',
        kid: 'b',
        n: 'x',
        e: 'AQAB',
        d: PRIVATE_KEY_CANARY,
        p: `${PRIVATE_KEY_CANARY}-p`,
      };
      const complete = JSON.stringify({ keys: [secretKey] });
      const forms: [string, string][] = [
        ['a text that is cut off', complete.slice(0, complete.length - 14)],
        ['a trailing comma', complete.replace(/}]}$/, '},]}')],
        ['single quotes', complete.replace(/"/g, "'")],
        ['a leading byte order mark', `\uFEFF${complete}`],
        ['a PEM private key', pem('PRIVATE KEY', PRIVATE_KEY_CANARY)],
        ['base64', Buffer.from(complete).toString('base64')],
        [
          'four levels of text',
          JSON.stringify(JSON.stringify(JSON.stringify(complete))),
        ],
        [
          'five levels of text',
          JSON.stringify(
            JSON.stringify(JSON.stringify(JSON.stringify(complete)))
          ),
        ],
      ];
      const reasonOf = (field: string) =>
        `${field} is not a key set that could be read as JSON, and could hold private or secret key material, so it is not written: the file has ${ZION} in its place, and a push fills it from the variable of that name`;

      it.each(forms)(
        'is never written, as the answer of the tenant: %s, and a notice says that it could not be read',
        async (_how, jwkSet) => {
          const expectation = row.pullTenant('alpha', [
            { _id: 'zion', jwkSet },
          ]);
          const tenant = routedTenant(expectation.routes);

          const result = await row.pull({
            realm: 'alpha',
            state: tenant.state,
          });

          expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
            _id: 'zion',
            jwkSet: ZION,
          });
          expect(result.findings).toEqual([
            { kind: 'notice', id: 'alpha/zion', message: reasonOf('jwkSet') },
          ]);
          // the key is in no file and no finding, and the notice names the part and holds no part of the value
          expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
        }
      );

      it.each(forms)(
        'is never written, as an override: %s',
        async (_how, jwkSet) => {
          const expectation = row.pullTenant('alpha', [{ _id: 'zion' }]);
          const tenant = routedTenant(expectation.routes);

          const result = await row.pull({
            realm: 'alpha',
            overrides: { alpha: [{ id: 'zion', overrides: { jwkSet } }] },
            state: tenant.state,
          });

          expect(JSON.parse(result.fileSet.files[0].content).jwkSet).toBe(ZION);
          expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
        }
      );

      it('is never written, in the group of signing and encryption of a client either', async () => {
        const expectation = row.pullTenant('alpha', [
          {
            _id: 'zion',
            signEncOAuth2ClientConfig: { jwkSet: forms[0][1] },
          },
        ]);
        const tenant = routedTenant(expectation.routes);

        const result = await row.pull({ realm: 'alpha', state: tenant.state });

        expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
          _id: 'zion',
          signEncOAuth2ClientConfig: { jwkSet: ZION },
        });
        expect(result.findings).toEqual([
          {
            kind: 'notice',
            id: 'alpha/zion',
            message: reasonOf('signEncOAuth2ClientConfig.jwkSet'),
          },
        ]);
        expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
      });

      it('is left as it is when it is a key set of public keys, also with a certificate chain and as a text of a text', async () => {
        const publicKey = { kty: 'RSA', n: 'x', e: 'AQAB', x5c: ['MIIB'] };
        const jwkSet = JSON.stringify(JSON.stringify({ keys: [publicKey] }));
        const expectation = row.pullTenant('alpha', [{ _id: 'zion', jwkSet }]);
        const tenant = routedTenant(expectation.routes);

        const result = await row.pull({ realm: 'alpha', state: tenant.state });

        expect(JSON.parse(result.fileSet.files[0].content).jwkSet).toBe(jwkSet);
        expect(result.findings).toEqual([]);
      });

      it('is left as it is when it is an empty text or already a placeholder: there is nothing to hide', async () => {
        const expectation = row.pullTenant('alpha', [
          { _id: 'zion', jwkSet: '' },
        ]);
        const tenant = routedTenant(expectation.routes);

        const result = await row.pull({ realm: 'alpha', state: tenant.state });

        expect(result.findings).toEqual([]);
        const withPlaceholder = await row.pull({
          realm: 'alpha',
          overrides: {
            alpha: [{ id: 'zion', overrides: { jwkSet: '${MY_KEYS}' } }],
          },
          state: routedTenant(expectation.routes).state,
        });
        expect(
          JSON.parse(withPlaceholder.fileSet.files[0].content).jwkSet
        ).toBe('${MY_KEYS}');
        expect(withPlaceholder.findings).toEqual([]);
      });
    });

    describe('a private member that the parser does not show, or that is in a text that is not a key set', () => {
      const secretKey = {
        kty: 'RSA',
        kid: 'b',
        n: 'x',
        e: 'AQAB',
        d: PRIVATE_KEY_CANARY,
      };
      const publicKey = { kty: 'RSA', kid: 'a', n: 'x', e: 'AQAB' };
      const secretText = JSON.stringify(secretKey);
      const forms: [string, unknown][] = [
        [
          '`keys` written twice, the last empty',
          `{"keys":[${secretText}],"keys":[]}`,
        ],
        [
          '`keys` written twice, the last null',
          `{"keys":[${secretText}],"keys":null}`,
        ],
        ['`jwks` written twice', `{"jwks":{"keys":[${secretText}]},"jwks":{}}`],
        [
          'a set as the text of the member `jwks`',
          JSON.stringify({ jwks: JSON.stringify({ keys: [secretKey] }) }),
        ],
        [
          'a key as the text of the member `ext` of a key',
          JSON.stringify({
            keys: [
              { ...publicKey, ext: JSON.stringify({ d: PRIVATE_KEY_CANARY }) },
            ],
          }),
        ],
        [
          'a key as the text of a member `note` of the set',
          JSON.stringify({ keys: [publicKey], note: secretText }),
        ],
        [
          'a key as an item of `x5c`',
          JSON.stringify({ keys: [{ ...publicKey, x5c: [secretText] }] }),
        ],
        [
          'an object with the members of a key and a member `value`',
          { ...secretKey, value: '' },
        ],
        ['the same, `value` a placeholder', { ...secretKey, value: '${KEYS}' }],
      ];
      // a `null` is left out of an answer of the tenant, so these two are an override only
      const overrideOnly: [string, unknown][] = [
        [
          'an object with the members of a key and a `value` null',
          { ...secretKey, value: null },
        ],
        ['a set and a `value` null', { keys: [secretKey], value: null }],
      ];

      it.each(forms)(
        'is never written, as the answer of the tenant: %s',
        async (_how, jwkSet) => {
          const expectation = row.pullTenant('alpha', [
            { _id: 'zion', jwkSet },
          ]);
          const tenant = routedTenant(expectation.routes);

          const result = await row.pull({
            realm: 'alpha',
            state: tenant.state,
          });

          expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
            _id: 'zion',
            jwkSet: ZION,
          });
          expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
            ['notice', 'alpha/zion'],
          ]);
          expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
        }
      );

      it.each([...forms, ...overrideOnly])(
        'is never written, as an override: %s',
        async (_how, jwkSet) => {
          const expectation = row.pullTenant('alpha', [{ _id: 'zion' }]);
          const tenant = routedTenant(expectation.routes);

          const result = await row.pull({
            realm: 'alpha',
            overrides: { alpha: [{ id: 'zion', overrides: { jwkSet } }] },
            state: tenant.state,
          });

          expect(JSON.parse(result.fileSet.files[0].content).jwkSet).toBe(ZION);
          expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
        }
      );

      it.each([forms[0], forms[3], forms[7]])(
        'is never written in the group of signing and encryption of a client: %s',
        async (_how, jwkSet) => {
          const expectation = row.pullTenant('alpha', [
            { _id: 'zion', signEncOAuth2ClientConfig: { jwkSet } },
          ]);
          const tenant = routedTenant(expectation.routes);

          const result = await row.pull({
            realm: 'alpha',
            state: tenant.state,
          });

          expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
            _id: 'zion',
            signEncOAuth2ClientConfig: { jwkSet: ZION },
          });
          expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
        }
      );
    });

    describe('a private member whose name is followed by an escaped newline, tab or carriage return, in a text that is not read as a key set', () => {
      const inner = (white: string) => `{"d"${white}:"${PRIVATE_KEY_CANARY}"}`;
      const publicKey = { kty: 'RSA', kid: 'a', n: 'x', e: 'AQAB' };
      const forms: [string, unknown][] = [
        [
          'the member `jwks`, a newline',
          JSON.stringify({ keys: [publicKey], jwks: inner('\n') }),
        ],
        [
          'the member `note`, a tab',
          JSON.stringify({ keys: [publicKey], note: inner('\t') }),
        ],
        [
          'the member `ext` of a key, a carriage return and a newline',
          JSON.stringify({ keys: [{ ...publicKey, ext: inner('\r\n') }] }),
        ],
        [
          'a wrapper that is itself a text, a newline',
          JSON.stringify({ inherited: false, value: inner('\n') }),
        ],
        [
          'an object with `inherited`, `value` and a third member, a newline',
          { inherited: false, value: inner('\n'), other: 1 },
        ],
      ];

      it.each(forms)(
        'is never written, as the answer of the tenant: %s',
        async (_how, jwkSet) => {
          const expectation = row.pullTenant('alpha', [
            { _id: 'zion', jwkSet },
          ]);
          const tenant = routedTenant(expectation.routes);

          const result = await row.pull({
            realm: 'alpha',
            state: tenant.state,
          });

          expect(JSON.parse(result.fileSet.files[0].content).jwkSet).toBe(ZION);
          expect(result.findings.map(({ kind }) => kind)).toEqual(['notice']);
          expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
        }
      );

      it.each(forms)(
        'is never written in the group of signing and encryption of a client: %s',
        async (_how, jwkSet) => {
          const expectation = row.pullTenant('alpha', [
            { _id: 'zion', signEncOAuth2ClientConfig: { jwkSet } },
          ]);
          const tenant = routedTenant(expectation.routes);

          const result = await row.pull({
            realm: 'alpha',
            state: tenant.state,
          });

          expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
            _id: 'zion',
            signEncOAuth2ClientConfig: { jwkSet: ZION },
          });
          expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
        }
      );
    });

    describe('a public key set with a PEM certificate or public key, and a value that holds a quoted name and a colon', () => {
      const pemOf = (label: string) =>
        `${['-----BEGIN', label].join(' ')}-----\nMIIB\n${['-----END', label].join(' ')}-----`;

      it.each(['CERTIFICATE', 'PUBLIC KEY'])(
        'is left as it is when `x5c` holds a PEM %s',
        async (label) => {
          const jwkSet = JSON.stringify({
            keys: [
              { kty: 'RSA', kid: 'a', n: 'x', e: 'AQAB', x5c: [pemOf(label)] },
            ],
          });
          const expectation = row.pullTenant('alpha', [
            { _id: 'zion', jwkSet },
          ]);
          const tenant = routedTenant(expectation.routes);

          const result = await row.pull({
            realm: 'alpha',
            state: tenant.state,
          });

          expect(JSON.parse(result.fileSet.files[0].content).jwkSet).toBe(
            jwkSet
          );
          expect(result.findings).toEqual([]);
        }
      );

      it('is replaced when `x5c` holds the PEM block of a private key', async () => {
        const jwkSet = JSON.stringify({
          keys: [
            {
              kty: 'RSA',
              kid: 'a',
              n: 'x',
              e: 'AQAB',
              x5c: [pemOf('PRIVATE KEY')],
            },
          ],
        });
        const expectation = row.pullTenant('alpha', [{ _id: 'zion', jwkSet }]);
        const tenant = routedTenant(expectation.routes);

        const result = await row.pull({ realm: 'alpha', state: tenant.state });

        expect(JSON.parse(result.fileSet.files[0].content).jwkSet).toBe(ZION);
      });

      it.each([
        "see 'd': here",
        'the member "d": is private',
        'the "p": value',
      ])(
        'is replaced, on purpose, when a value holds a quoted name and a colon (%s): the net takes it for a private member and fails closed',
        async (kid) => {
          const jwkSet = JSON.stringify({
            keys: [{ kty: 'RSA', kid, n: 'x', e: 'AQAB' }],
          });
          const expectation = row.pullTenant('alpha', [
            { _id: 'zion', jwkSet },
          ]);
          const tenant = routedTenant(expectation.routes);

          const result = await row.pull({
            realm: 'alpha',
            state: tenant.state,
          });

          expect(JSON.parse(result.fileSet.files[0].content).jwkSet).toBe(ZION);
          expect(result.findings).toHaveLength(1);
        }
      );
    });

    describe('a run of backslashes in a key set that is public costs the length of the run', () => {
      // a run of n backslashes made the safety net take n squared steps: 160,000 of them took eleven seconds
      it('writes the file as it is, with no finding and in no time, for 20,000, 160,000 and 1,900,000 backslashes (once written) in a member that is not read, in growing sizes (it stops at the first that is slow)', async () => {
        for (const count of [10_000, 80_000, 950_000]) {
          const jwkSet = {
            keys: [{ kty: 'RSA', kid: 'a', n: 'x', e: 'AQAB' }],
            note: '\\'.repeat(count),
          };
          const expectation = row.pullTenant('alpha', [
            { _id: 'zion', jwkSet },
          ]);
          const tenant = routedTenant(expectation.routes);
          const started = Date.now();

          const result = await row.pull({
            realm: 'alpha',
            state: tenant.state,
          });

          expect(Date.now() - started).toBeLessThan(5000);
          expect(result.findings).toEqual([]);
          expect(result.fileSet.files).toHaveLength(1);
        }
      });

      it('does the same for 100,000 backslashes (once written) in a key set that is a text', async () => {
        const jwkSet = JSON.stringify({
          keys: [{ kty: 'RSA', kid: 'a', n: 'x', e: 'AQAB' }],
          note: '\\'.repeat(50_000),
        });
        const expectation = row.pullTenant('alpha', [{ _id: 'zion', jwkSet }]);
        const tenant = routedTenant(expectation.routes);
        const started = Date.now();

        const result = await row.pull({ realm: 'alpha', state: tenant.state });

        expect(Date.now() - started).toBeLessThan(5000);
        expect(result.findings).toEqual([]);
        expect(JSON.parse(result.fileSet.files[0].content).jwkSet).toBe(jwkSet);
      });
    });

    describe('a key set that is too deep, too long or too large to be read', () => {
      const deep = '{"keys":['.repeat(5000) + ']}'.repeat(5000);

      it('is replaced with the notice that it could not be read, the other objects of the realm are written, and it takes no time', async () => {
        const expectation = row.pullTenant('alpha', [
          { _id: 'a-deep', jwkSet: deep },
          { _id: 'b-fine' },
        ]);
        const tenant = routedTenant(expectation.routes);
        const started = Date.now();

        const result = await row.pull({ realm: 'alpha', state: tenant.state });

        expect(Date.now() - started).toBeLessThan(2000);
        expect(result.fileSet.files).toHaveLength(2);
        expect(
          result.fileSet.files.map((file) => JSON.parse(file.content).jwkSet)
        ).toEqual([`\${${keySetOf('a-deep')}}`, undefined]);
        expect(result.findings).toHaveLength(1);
        expect(result.findings[0]).toMatchObject({
          kind: 'notice',
          id: 'alpha/a-deep',
        });
        expect(result.findings[0].message).toContain(
          'is not a key set that could be read as JSON'
        );
        expect(result.findings[0].message).not.toContain('{"keys":[');
      });

      it('is replaced as an override too, with nothing thrown', async () => {
        const expectation = row.pullTenant('alpha', [{ _id: 'zion' }]);
        const tenant = routedTenant(expectation.routes);

        const result = await row.pull({
          realm: 'alpha',
          overrides: { alpha: [{ id: 'zion', overrides: { jwkSet: deep } }] },
          state: tenant.state,
        });

        expect(JSON.parse(result.fileSet.files[0].content).jwkSet).toBe(ZION);
      });
    });

    it('says for the second of two objects of a realm that name one variable that the variable is shared, because a push would fill both from it', async () => {
      const expectation = row.pullTenant('alpha', [
        { _id: 'zion-issuer', jwkSet: privateKeySet },
        { _id: 'zion_issuer', jwkSet: privateKeySet },
      ]);
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({ realm: 'alpha', state: tenant.state });

      const own = (id: string) =>
        result.findings.filter((finding) => finding.id === id);
      expect(own('alpha/zion-issuer')).toHaveLength(1);
      expect(own('alpha/zion_issuer')[0].kind).toBe('notice');
      // the names of a type that says an id as it is, or with a checksum, do not meet
      const shared = keySetOf('zion-issuer') === keySetOf('zion_issuer');
      expect(
        own('alpha/zion_issuer')
          .slice(1)
          .map(({ message }) => message)
      ).toEqual(
        shared
          ? [
              `the variable ${keySetOf('zion-issuer')} is also the variable of another object of this realm: a push fills both from it, so they would get the same key set, and one of them has to be given another id`,
            ]
          : []
      );
      expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
    });

    it('does not say that a variable is shared by two objects of two realms: a push fills one realm at a time', async () => {
      // `zion-issuer` and `zion_issuer` name one variable, but they are in two realms
      const alpha = row.pullTenant('alpha', [
        { _id: 'zion-issuer', jwkSet: privateKeySet },
      ]);
      const bravo = row.pullTenant('bravo', [
        { _id: 'zion_issuer', jwkSet: privateKeySet },
      ]);
      const tenant = routedTenant({
        ...alpha.routes,
        ...bravo.routes,
        [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
      });

      const result = await row.pull({ state: tenant.state });

      expect(result.findings.map(({ id }) => id)).toEqual([
        'alpha/zion-issuer',
        'bravo/zion_issuer',
      ]);
      expect(result.findings.every(({ kind }) => kind === 'notice')).toBe(true);
      expect(
        result.findings.some(({ message }) =>
          message.includes('is also the variable')
        )
      ).toBe(false);
    });

    it('is in no part of the outcome of a write that the tenant refused: the error of the write holds no request', async () => {
      const text = `{ "_id": "zion", "jwkSet": "\${ZION_JWKSET}" }`;
      const expectation = row.pushTenant('alpha', ['zion']);
      const routes = Object.fromEntries(
        Object.entries(expectation.routes).map(([key, route]) => [
          key,
          key.startsWith('PUT ')
            ? { status: 400, data: { message: 'Invalid attribute specified.' } }
            : route,
        ])
      );
      const tenant = routedTenant(routes);
      tenant.state.setEnv('ZION_JWKSET', privateKeySet);

      const outcomes = await row.push({
        reader: readerOf({
          [`realms/alpha/realm-config/agents/${row.agentType}/zion.json`]: text,
        }),
        realm: 'alpha',
        state: tenant.state,
      });

      // the request was sent, with the key set in its body, and the tenant refused it
      expect(
        row
          .writeBodies(tenant.requests())
          .some(({ body }) => JSON.stringify(body).includes(PRIVATE_KEY_CANARY))
      ).toBe(true);
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].error).toBeDefined();
      // the key set is nowhere that a caller can look: the error, its causes, their serializations
      for (const view of [
        everythingOf(outcomes[0].error),
        JSON.stringify(outcomes),
        inspect(outcomes, { depth: null, showHidden: true }),
        inspect(outcomes[0].error, { depth: null }),
        String(outcomes[0].error),
      ]) {
        expect(view).not.toContain(PRIVATE_KEY_CANARY);
      }
      // what the tenant said stays
      expect(everythingOf(outcomes[0].error)).toContain(
        'Invalid attribute specified.'
      );
      expect(everythingOf(outcomes[0].error)).toContain('400');
    });

    it('is filled on a push from the variable of that name as the key set it is, quotes and all', async () => {
      const text = `{ "_id": "zion", "jwkSet": "\${ZION_JWKSET}" }`;
      const expectation = row.pushTenant('alpha', ['zion']);
      const tenant = routedTenant(expectation.routes);
      tenant.state.setEnv('ZION_JWKSET', privateKeySet);

      const outcomes = await row.push({
        reader: readerOf({
          [`realms/alpha/realm-config/agents/${row.agentType}/zion.json`]: text,
        }),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
        ['alpha/zion', undefined],
      ]);
      expect(row.writeBodies(tenant.requests())[0].body.jwkSet).toBe(
        privateKeySet
      );
    });

    it('is filled on a push from a variable that holds it escaped by hand, as an env file does, as the same key set', async () => {
      const text = `{ "_id": "zion", "jwkSet": "\${ZION_JWKSET}" }`;
      const expectation = row.pushTenant('alpha', ['zion']);
      const tenant = routedTenant(expectation.routes);
      // the key set as the content of a JSON string: every quote with a backslash before it
      tenant.state.setEnv(
        'ZION_JWKSET',
        JSON.stringify(privateKeySet).slice(1, -1)
      );

      const outcomes = await row.push({
        reader: readerOf({
          [`realms/alpha/realm-config/agents/${row.agentType}/zion.json`]: text,
        }),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
        ['alpha/zion', undefined],
      ]);
      expect(row.writeBodies(tenant.requests())[0].body.jwkSet).toBe(
        privateKeySet
      );
    });

    it('fails the file and sends nothing when the variable has no value, and never stores the placeholder', async () => {
      const text = `{ "_id": "zion", "jwkSet": "\${ZION_JWKSET}" }`;
      const expectation = row.pushTenant('alpha', ['zion']);
      const tenant = routedTenant(expectation.routes);

      const outcomes = await row.push({
        reader: readerOf({
          [`realms/alpha/realm-config/agents/${row.agentType}/zion.json`]: text,
        }),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].error).toBeDefined();
      expect(everythingOf(outcomes[0].error)).toContain('ZION_JWKSET');
      expect(row.writeBodies(tenant.requests())).toEqual([]);
    });
  });

  describe('the selection of ids', () => {
    it('reads what was named and nothing else, and says for an id that the realm does not have that it could not be read', async () => {
      const entities: Tenant[] = [{ _id: 'zion' }, { _id: 'neo' }];
      const expectation = row.selectTenant('alpha', ['zion', 'gone'], entities);
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({
        realm: 'alpha',
        select: row.selectOf({ alpha: ['zion', 'gone'] }),
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual(expectation.requests);
      expect(
        result.fileSet.files.map((file) => JSON.parse(file.content)._id)
      ).toEqual(['zion']);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['unreadable', 'alpha/gone'],
      ]);
    });

    it('refuses an id that is not one name before any request is made for it', async () => {
      const expectation = row.selectTenant('alpha', [], []);
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({
        realm: 'alpha',
        select: row.selectOf({ alpha: ['a/b', '..', '${X}'] }),
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['refused', 'alpha/a/b'],
        ['refused', 'alpha/..'],
        ['refused', 'alpha/${X}'],
      ]);
    });

    it('visits the realms that the selection names when no realm was asked for, without the list of realms, and reads nothing for a realm that it does not name', async () => {
      const expectation = row.selectTenant(
        'alpha',
        ['zion'],
        [{ _id: 'zion' }]
      );
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({
        select: row.selectOf({ alpha: ['zion'] }),
        state: tenant.state,
      });
      expect(tenant.seen()).toEqual(expectation.requests);
      // a read that was narrowed to the ids that were named cannot say what the tenant no longer has: it owns no folder, so that a
      // consumer that cleans the owned folders removes nothing that the selection did not name
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.fileSet.files).toHaveLength(1);

      const other = routedTenant({});
      const nothing = await row.pull({
        realm: 'bravo',
        select: row.selectOf({ alpha: ['zion'] }),
        state: other.state,
      });
      expect(other.seen()).toEqual([]);
      expect(nothing.fileSet.files).toEqual([]);
      expect(nothing.fileSet.ownedFolders).toEqual([]);
    });

    it('does not read the name of an id twice', async () => {
      const expectation = row.selectTenant(
        'alpha',
        ['zion'],
        [{ _id: 'zion' }]
      );
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({
        realm: 'alpha',
        select: row.selectOf({ alpha: ['zion', 'zion'] }),
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual(expectation.requests);
      expect(result.findings).toEqual([]);
    });

    it('says for an id that was named in a realm that does not offer the type that it could not be read', async () => {
      if (!row.canBeUnavailable) return;
      const expectation = row.pullTenant('alpha', [], { offered: false });
      const tenant = routedTenant(expectation.routes);

      const result = await row.pull({
        realm: 'alpha',
        select: row.selectOf({ alpha: ['zion'] }),
        state: tenant.state,
      });

      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'alpha/zion',
          message: 'its realm does not offer this type of object',
        },
      ]);
    });
  });

  describe('the push', () => {
    const objectFile = (id: string, more: Record<string, unknown> = {}) =>
      fileText({ _id: id, ...more });
    const folder = (realm: string) =>
      `realms/${realm}/realm-config/agents/${row.agentType}`;

    it('writes the objects realm by realm and, in a realm, in the order of their ids, whatever the files are called, and names the realm in the id of each outcome', async () => {
      const expectation = row.pushTenant('alpha', ['Login', 'Zion']);
      const bravo = row.pushTenant('bravo', ['Other']);
      const tenant = routedTenant({ ...expectation.routes, ...bravo.routes });

      const outcomes = await row.push({
        reader: readerOf({
          [`${folder('alpha')}/z-file.json`]: objectFile('Login'),
          [`${folder('alpha')}/a-file.json`]: objectFile('Zion'),
          [`${folder('bravo')}/x.json`]: objectFile('Other'),
          [`${folder('root')}/r.json`]: objectFile('Root'),
        }),
        state: tenant.state,
      });

      expect(outcomes).toEqual([
        { id: 'alpha/Login' },
        { id: 'alpha/Zion' },
        { id: 'bravo/Other' },
      ]);
      expect(tenant.seen()).toEqual([
        ...expectation.requests,
        ...bravo.requests,
      ]);
    });

    it('sends nothing for the root realm of a Cloud deployment, whether it was asked for or came from the files', async () => {
      const tenant = routedTenant({});

      const asked = await row.push({
        reader: readerOf({ [`${folder('root')}/r.json`]: objectFile('Root') }),
        realm: '/',
        state: tenant.state,
      });
      const listed = await row.push({
        reader: readerOf({ [`${folder('root')}/r.json`]: objectFile('Root') }),
        state: tenant.state,
      });

      expect(asked).toEqual([]);
      expect(listed).toEqual([]);
      expect(tenant.seen()).toEqual([]);
    });

    it('names the path of a file that cannot be used, sends nothing for it, and writes the other files', async () => {
      const expectation = row.pushTenant('alpha', ['Good']);
      const tenant = routedTenant(expectation.routes);
      const reader = readerOf({
        [`${folder('alpha')}/bad.json`]: '{ not json',
        [`${folder('alpha')}/good.json`]: objectFile('Good'),
        [`${folder('alpha')}/no-id.json`]: '{ "a": 1 }',
        [`${folder('alpha')}/slash.json`]: objectFile('a/b'),
        [`${folder('alpha')}/dots.json`]: objectFile('..'),
        [`${folder('alpha')}/holder.json`]: objectFile('${NAME}'),
        [`${folder('alpha')}/twin.json`]: objectFile('Good'),
        [`${folder('alpha')}/readme.txt`]: 'not a json file',
      });

      const outcomes = await row.push({
        reader,
        realm: 'alpha',
        state: tenant.state,
      });

      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual([
        ['alpha/Good', false],
        [`${folder('alpha')}/bad.json`, true],
        [`${folder('alpha')}/dots.json`, true],
        [`${folder('alpha')}/holder.json`, true],
        [`${folder('alpha')}/no-id.json`, true],
        [`${folder('alpha')}/slash.json`, true],
        [`${folder('alpha')}/twin.json`, true],
      ]);
      expect(tenant.seen()).toEqual(expectation.requests);
      expect(row.writeBodies(tenant.requests()).map(({ id }) => id)).toEqual([
        'Good',
      ]);
      for (const outcome of outcomes.filter(({ error }) => error)) {
        expect(everythingOf(outcome.error)).not.toContain('${NAME}');
      }
    });

    it.each([
      ['a text', 'WebAgent'],
      ['null', null],
      ['a list', [{ _id: row.agentType }]],
      ['a number', 7],
    ])(
      'refuses a file whose `_type` is %s, without a request: it is no declaration of this type',
      async (_what, type) => {
        const expectation = row.pushTenant('alpha', []);
        const tenant = routedTenant(expectation.routes);

        const outcomes = await row.push({
          reader: readerOf({
            [`${folder('alpha')}/t.json`]: objectFile('Zion', { _type: type }),
          }),
          realm: 'alpha',
          state: tenant.state,
        });

        expect(
          outcomes.map(({ id, error }) => [id, error !== undefined])
        ).toEqual([['alpha/Zion', true]]);
        expect(everythingOf(outcomes[0].error)).toContain(
          'The _type of the file is not an object that names an agent type.'
        );
        expect(row.writeBodies(tenant.requests())).toEqual([]);
      }
    );

    it('refuses the later of two files whose ids differ only in case, naming the path of the earlier one, and writes the object once', async () => {
      const expectation = row.pushTenant('alpha', ['Zion']);
      const tenant = routedTenant(expectation.routes);

      const outcomes = await row.push({
        reader: readerOf({
          [`${folder('alpha')}/a.json`]: objectFile('Zion', { first: true }),
          [`${folder('alpha')}/b.json`]: objectFile('zion', { second: true }),
        }),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual([
        ['alpha/Zion', false],
        [`${folder('alpha')}/b.json`, true],
      ]);
      expect(everythingOf(outcomes[1].error)).toContain(
        `The file ${folder('alpha')}/b.json holds an _id that differs from the _id of the file ${folder('alpha')}/a.json only in case, which the server takes for one object: the file is not pushed.`
      );
      const writes = row.writeBodies(tenant.requests());
      expect(writes.map(({ id }) => id)).toEqual(['Zion']);
      expect(writes[0].body).toHaveProperty('first', true);
    });

    it('sends nothing for a realm that is not a name: its outcome names the realm', async () => {
      const tenant = routedTenant({});

      const outcomes = await row.push({
        reader: readerOf({}),
        realm: '%2e',
        state: tenant.state,
      });

      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual([['%2e', true]]);
      expect(tenant.seen()).toEqual([]);
    });

    it('sends nothing with a token of another scope: each file is a failed outcome', async () => {
      const tenant = routedTenant({}, { scope: 'fr:idm:*' });

      const outcomes = await row.push({
        reader: readerOf({ [`${folder('alpha')}/z.json`]: objectFile('Zion') }),
        realm: 'alpha',
        state: tenant.state,
      });

      // a type that asks the realm for its types fails the realm; the others fail the file
      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual([[row.canBeUnavailable ? 'alpha' : 'alpha/Zion', true]]);
      expect(tenant.seen()).toEqual([]);
    });

    it('does not send what the tenant keeps for an object: the id, the revision and the modification data', async () => {
      const expectation = row.pushTenant('alpha', ['Zion']);
      const tenant = routedTenant(expectation.routes);

      await row.push({
        reader: readerOf({
          [`${folder('alpha')}/z.json`]: objectFile('Zion', {
            _rev: '7',
            createdBy: 'someone',
            creationDate: 1,
            lastModifiedBy: 'someone',
            lastModifiedDate: 2,
            kept: true,
          }),
        }),
        realm: 'alpha',
        state: tenant.state,
      });

      const [write] = row.writeBodies(tenant.requests());
      expect(Object.keys(write.body)).toEqual(expect.arrayContaining(['kept']));
      for (const key of [
        '_id',
        '_rev',
        'createdBy',
        'creationDate',
        'lastModifiedBy',
        'lastModifiedDate',
      ]) {
        expect(write.body).not.toHaveProperty(key);
      }
    });

    it('puts the realm of the caller back', async () => {
      const expectation = row.pushTenant('alpha', ['Zion']);
      const tenant = routedTenant(expectation.routes);
      tenant.state.setRealm('callers-realm');

      await row.push({
        reader: readerOf({ [`${folder('alpha')}/z.json`]: objectFile('Zion') }),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(tenant.state.getRealm()).toBe('callers-realm');
    });

    it('does not write to a realm that does not offer the type, and fails the files that cannot be used all the same', async () => {
      if (!row.canBeUnavailable) return;
      const expectation = row.pushTenant('alpha', ['Zion'], { offered: false });
      const tenant = routedTenant(expectation.routes);

      const outcomes = await row.push({
        reader: readerOf({
          [`${folder('alpha')}/z.json`]: objectFile('Zion'),
          [`${folder('alpha')}/bad.json`]: '{ not json',
        }),
        realm: 'alpha',
        state: tenant.state,
      });

      // the realm that does not offer the type is one outcome that says so, and it is no failure: nothing was sent for its files
      expect(
        outcomes.map(({ id, error, skipped }) => [
          id,
          error !== undefined,
          skipped,
        ])
      ).toEqual([
        [`${folder('alpha')}/bad.json`, true, undefined],
        ['alpha', false, 'the realm does not offer this type of object'],
      ]);
      expect(tenant.seen()).toEqual(expectation.requests);
    });
  });

  describe('a pull then a push of the texts that hold `${`', () => {
    // the push of a file set fills nothing a second time: a `${NAME}` that a file holds escaped is the text `${NAME}` that it was,
    // whether or not the state has a value for the name
    it.each(ROUND_TRIP_TEXTS)('$name', async ({ text, state: env }) => {
      const expectation = row.pullTenant('alpha', [
        { _id: 'zion', description: text },
      ]);
      const pulling = routedTenant(expectation.routes);
      const pulled = await row.pull({ realm: 'alpha', state: pulling.state });
      const files = Object.fromEntries(
        pulled.fileSet.files.map((file) => [file.path, file.content])
      );
      const push = row.pushTenant('alpha', ['zion']);
      const pushing = routedTenant(push.routes);
      if (env) pushing.state.setEnvs(env);

      const outcomes = await row.push({
        reader: readerOf(files),
        realm: 'alpha',
        state: pushing.state,
      });

      expect(outcomes.map(({ error }) => error)).toEqual([undefined]);
      expect(row.writeBodies(pushing.requests())[0].body.description).toBe(
        text
      );
    });
  });
});

describe('the namespaces of the facade that the types of the realms live in', () => {
  it('hold exactly the pull and push names of their types, and each name once on the whole facade', () => {
    const pullsAndPushes = (namespace: object): string[] =>
      Object.keys(namespace)
        .filter((name) => /^(pull|push)[A-Z]/.test(name))
        .sort();

    expect(pullsAndPushes(frodo.oauth2oidc.cimd)).toEqual([
      'pullCimdProfilesConfig',
      'pushCimdProfilesConfig',
    ]);
    expect(pullsAndPushes(frodo.oauth2oidc.issuer)).toEqual([
      'pullTrustedJwtIssuersConfig',
      'pushTrustedJwtIssuersConfig',
    ]);
    expect(pullsAndPushes(frodo.oauth2oidc.client)).toEqual([
      'pullOAuth2ClientsConfig',
      'pushOAuth2ClientsConfig',
    ]);
    expect(pullsAndPushes(frodo.agent)).toEqual([
      'pullAgentsConfig',
      'pullAiAgentsConfig',
      'pullSoftwarePublishersConfig',
      'pushAgentsConfig',
      'pushAiAgentsConfig',
      'pushSoftwarePublishersConfig',
    ]);
    for (const row of ROWS) {
      for (const name of [row.pullName, row.pushName]) {
        expect(
          facadePaths(frodo).filter((path) => path.split('.').pop() === name)
        ).toHaveLength(1);
      }
    }
  });
});
