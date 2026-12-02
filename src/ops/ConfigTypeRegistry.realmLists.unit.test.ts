/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ConfigTypeRegistry.realmLists
 *
 * The shared suite of the configuration types that have a list of objects in every realm, one file for each object in a folder of
 * its realm (`realms/<realm folder>/realm-config/agents/<agent type>/<name>.json`): the agents family. A type is a ROW of the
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
import { frodo } from '../lib/FrodoLib';
import { resolveCapabilityMeta } from '../mcp/CapabilityMetadata';
import { type State } from '../shared/State';
import { importSpecifiersOf } from '../test/exportFileFormat/importsOf';
import {
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
  restoreAxios,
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
  ROUND_TRIP_TEXTS,
} from '../test/utils/FileSetTestKit';
import { type FileSetReader } from '../utils/FileSetUtils';
import { getHelpMetadata } from '../utils/HelpUtils';
import {
  agentsConfigType,
  mergeAgentsConfig,
  mergeSoftwarePublishersConfig,
  pullAgentsConfig,
  pullSoftwarePublishersConfig,
  pushAgentsConfig,
  pushSoftwarePublishersConfig,
  softwarePublishersConfigType,
  splitAgentsConfig,
  splitSoftwarePublishersConfig,
} from './AgentOps';
import { type RealmOverrides } from './internal/FileSetEngine';
import {
  cimdProfilesConfigType,
  mergeCimdProfilesConfig,
  pullCimdProfilesConfig,
  pushCimdProfilesConfig,
  splitCimdProfilesConfig,
} from './OAuth2CIMDProfileOps';
import {
  mergeTrustedJwtIssuersConfig,
  pullTrustedJwtIssuersConfig,
  pushTrustedJwtIssuersConfig,
  splitTrustedJwtIssuersConfig,
  trustedJwtIssuersConfigType,
} from './OAuth2TrustedJwtIssuerOps';
import {
  type ConfigTypeDescriptor,
  type PullResult,
  type PushOutcome,
} from './OpsTypes';

afterEach(restoreAxios);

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
  selectOf(select: Record<string, string[]>): unknown;
  canBeUnavailable: boolean;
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

const ROWS: Row[] = [CIMD_ROW, ISSUER_ROW, PUBLISHER_ROW, AGENTS_ROW];

const entitiesOf = (row: Row): never =>
  JSON.parse(
    readFileSync(join(GOLDEN_ROOT, row.golden, 'entities.json'), 'utf8')
  );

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
const privateKeySet = JSON.stringify({
  keys: [{ kty: 'RSA', n: 'x', e: 'AQAB', d: PRIVATE_KEY_CANARY }],
});

describe.each(ROWS)('the type $key: shared rows', (row) => {
  const objects = (): never => entitiesOf(row);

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
      expect(row.descriptor.volume).toBeUndefined();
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
        expect(resolveCapabilityMeta(paths[0], 'export')).toMatchObject({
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
      expect(result.findings).toEqual([]);
      expect(tenant.seen()).toEqual(
        expectation.requests.map((r) => r.replace(/^(\w+) /, '$1 '))
      );
    });

    it('is the split of the same answers, as the pure function gives it', async () => {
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
      expect(listed.findings).toEqual([]);
      expect(
        tenant
          .seen()
          .filter((line) => line.includes('/realms/root/realm-config'))
      ).toEqual([]);
    });

    it('leaves a realm that fails to the finding of that realm, with the status, and pulls the others: it owns no folder', async () => {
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

    it('puts the realm of the caller back, whatever the pull did', async () => {
      const entities = objects();
      const expectation = allRealms(row, entities);
      const tenant = routedTenant(expectation.routes);
      tenant.state.setRealm('callers-realm');

      await row.pull({ state: tenant.state });
      expect(tenant.state.getRealm()).toBe('callers-realm');

      const failing = routedTenant({});
      failing.state.setRealm('callers-realm');
      await row.pull({ realm: 'alpha', state: failing.state });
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
        signEncOAuth2ClientConfig: { jwkSet: '${ZION_JWKSET}' },
      });
      expect(result.findings).toEqual([
        {
          kind: 'notice',
          id: 'alpha/zion',
          message:
            'signEncOAuth2ClientConfig.jwkSet holds private or secret key material, so it is not written: the file has ${ZION_JWKSET} in its place, and a push fills it from the variable of that name',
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
        jwkSet: '${ZION_JWKSET}',
      });
      expect(JSON.stringify(result)).not.toContain(PRIVATE_KEY_CANARY);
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
      expect(result.fileSet.ownedFolders).toEqual([
        `realms/alpha/realm-config/agents/${row.agentType}`,
      ]);

      const other = routedTenant({});
      const nothing = await row.pull({
        realm: 'bravo',
        select: row.selectOf({ alpha: ['zion'] }),
        state: other.state,
      });
      expect(other.seen()).toEqual([]);
      expect(nothing.fileSet.files).toEqual([]);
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

      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual([[`${folder('alpha')}/bad.json`, true]]);
      expect(tenant.seen()).toEqual(expectation.requests);
    });
  });

  describe('a pull then a push of the texts that hold `${`', () => {
    // the push of a file set fills nothing a second time: a `${NAME}` that a file holds escaped is the text `${NAME}` that it was,
    // whether or not the state has a value for the name (the `afterImport` of the table is for the import of the heritage code)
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
    expect(pullsAndPushes(frodo.agent)).toEqual([
      'pullAgentsConfig',
      'pullSoftwarePublishersConfig',
      'pushAgentsConfig',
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
