/**
 * Run tests
 *
 *        npm run test:only -- src/ops/Saml2Ops.saml2ProvidersFileSet
 *
 * The SAML2 entity providers as a file set (`pullSaml2ProvidersConfig`, `pushSaml2ProvidersConfig`,
 * `splitSaml2ProvidersConfig` and `mergeSaml2ProvidersConfig` in `src/ops/Saml2Ops.ts`): one file for each provider,
 * `realms/<realm folder>/realm-config/saml/{hosted,remote}/<name>.json`, `{ config, metadata }`. The files are the files that
 * the command line writes today (the entity id names the file, `_rev` kept, no modified property, the metadata as one text),
 * except that a secret of a provider is written as a variable. The push sends what `importSaml2Providers` sends.
 * Also the read of the entity ids of the providers of a realm, which decides which members a circle of trust may have.
 *
 * Hermetic: made-up providers of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no
 * recording. The golden folder is read, nothing is written.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frodo } from '../lib/FrodoLib';
import { resolveCapabilityMeta } from '../mcp/CapabilityMetadata';
import {
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type Route,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  countingReader,
  esvListRoutes,
  everythingOf,
  facadePaths,
  filesBelow,
  FILL_SECRET,
  FILL_SECRET_START,
  holdFillValues,
  reachableTextOf,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
  SCOPE_WITH_ESV_READ,
  textsThatFailAfterTheFill,
} from '../test/utils/FileSetTestKit';
import { facadeOf } from '../test/utils/ThemesServicesKit';
import { type FileSetReader } from '../utils/FileSetUtils';
import { SECRET_MEMBER_NAMES } from '../utils/secrets/SecretNames';
import { pushCirclesOfTrustConfig } from './CirclesOfTrustOps';
import { ConfigTypeRegistry } from './ConfigTypeRegistry';
import { type PushOutcome } from './OpsTypes';
import {
  exportSaml2Provider,
  importSaml2Providers,
  mergeSaml2ProvidersConfig,
  pullSaml2ProvidersConfig,
  pushSaml2ProvidersConfig,
  readSaml2EntityIds,
  saml2ProvidersConfigType,
  splitSaml2ProvidersConfig,
  type Saml2ExportInterface,
} from './Saml2Ops';

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'saml-providers'
);

type Provider = {
  location: 'hosted' | 'remote';
  config: Record<string, unknown> & { _id: string; entityId: string };
  metadata: string[];
};

const ENTITIES: Record<string, Provider[]> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);

const NOT_AVAILABLE =
  'This operation is not available in PingOne Advanced Identity Cloud.';

const b64u = (text: string): string => Buffer.from(text).toString('base64url');

const STUBS = (realm: string) =>
  `GET ${amRealm(realm)}/realm-config/saml2?_queryFilter=true`;
const GET = (realm: string, location: string, entityId: string) =>
  `GET ${amRealm(realm)}/realm-config/saml2/${location}/${b64u(entityId)}`;
const META = (realm: string, entityId: string) =>
  `GET /am/saml2/jsp/exportmetadata.jsp?entityid=${encodeURIComponent(entityId)}&realm=${realm}`;
const CREATE_HOSTED = (realm: string) =>
  `POST ${amRealm(realm)}/realm-config/saml2/hosted/?_action=create`;
const CREATE_REMOTE = (realm: string) =>
  `POST ${amRealm(realm)}/realm-config/saml2/remote/?_action=importEntity`;
const PUT = (realm: string, location: string, entityId: string) =>
  `PUT ${amRealm(realm)}/realm-config/saml2/${location}/${b64u(entityId)}`;
const FOLDER = (realm: string, location: string) =>
  `realms/${realm}/realm-config/saml/${location}`;

/** The entry of a provider in the list of a realm. */
const stubOf = ({ location, config }: Provider) => ({
  _id: config._id,
  entityId: config.entityId,
  location,
  roles: ['serviceProvider'],
});

/** A tenant that lists the providers of the golden data and answers each read of one, and its metadata. */
const readRoutes = (
  providers: Record<string, Provider[]> = ENTITIES
): Record<string, Route> => {
  const routes: Record<string, Route> = {
    [REALMS_ROUTE]: realmsAnswer('/', ...Object.keys(providers)),
  };
  for (const [realm, list] of Object.entries(providers)) {
    routes[STUBS(realm)] = listAnswer(...list.map(stubOf));
    for (const provider of list) {
      const { location, config, metadata } = provider;
      routes[GET(realm, location, config.entityId)] = { data: config };
      routes[META(realm, config.entityId)] = { data: metadata.join('\n') };
    }
  }
  return routes;
};

/** The files of the golden folder as a reader has them. */
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

/** A tenant that takes every write. */
const writeRoutes = (
  providers: Record<string, Provider[]> = ENTITIES
): Record<string, Route> => {
  const routes: Record<string, Route> = {};
  for (const [realm, list] of Object.entries(providers)) {
    routes[CREATE_HOSTED(realm)] = { status: 201, data: {} };
    routes[CREATE_REMOTE(realm)] = { status: 200, data: {} };
    for (const { location, config } of list) {
      routes[PUT(realm, location, config.entityId)] = { data: {} };
    }
  }
  return routes;
};

/** A value for each variable that the golden files name, which a push fills them with. */
const goldenValues = (): Record<string, string> =>
  Object.fromEntries(
    Object.values(goldenFiles()).flatMap((text) =>
      [...text.matchAll(/(?<!\\)\$\{([A-Z0-9_]+)\}/g)].map(([, name]) => [
        name,
        `sample-value-of-${name.toLowerCase()}`,
      ])
    )
  );

const goldenTenant = (more: Record<string, Route | undefined> = {}) => {
  const tenant = routedTenant({ ...writeRoutes(), ...more });
  tenant.state.setEnvs(goldenValues());
  return tenant;
};

const errorsOf = (outcomes: PushOutcome[]) =>
  outcomes.map(({ id, error }) => [id, error ? everythingOf(error) : '']);

const writesOf = (requests: { method: string }[]) =>
  requests.filter(({ method }) => method !== 'GET');

/** The text of a provider file. */
const file = (
  entityId: string,
  { config = {}, metadata = '<EntityDescriptor/>' as unknown } = {}
): string =>
  `${JSON.stringify({
    config: { _id: b64u(entityId), entityId, ...config },
    metadata,
  })}\n`;

afterEach(restoreAdapter);

describe('the entity ids of the providers of a realm', () => {
  afterEach(() => {
    delete (Object.prototype as Record<string, unknown>).entityId;
  });

  it('are the ids that the entries of the list hold themselves', async () => {
    const tenant = routedTenant({
      [STUBS('alpha')]: listAnswer(
        { entityId: 'urn:matrix:sp' },
        { entityId: 'urn:zion:sp' }
      ),
    });
    tenant.state.setRealm('alpha');

    await expect(readSaml2EntityIds({ state: tenant.state })).resolves.toEqual([
      'urn:matrix:sp',
      'urn:zion:sp',
    ]);
  });

  it('are not read from the prototype chain: an entry without an id of its own fails the read', async () => {
    (Object.prototype as Record<string, unknown>).entityId = 'urn:evil';
    const tenant = routedTenant({
      [STUBS('alpha')]: listAnswer({ _id: 'x' }, { entityId: 'urn:matrix:sp' }),
    });
    tenant.state.setRealm('alpha');

    await expect(readSaml2EntityIds({ state: tenant.state })).rejects.toThrow(
      'saml2 entity ids'
    );
  });

  it.each([
    ['is not an object', 'urn:matrix:sp'],
    ['holds an id that is no text', { entityId: 7 }],
  ])('fails the read for an entry that %s', async (_what, entry) => {
    const tenant = routedTenant({ [STUBS('alpha')]: listAnswer(entry) });
    tenant.state.setRealm('alpha');

    await expect(readSaml2EntityIds({ state: tenant.state })).rejects.toThrow(
      'saml2 entity ids'
    );
  });

  it('lets no member that only the prototype chain names into a circle of trust', async () => {
    (Object.prototype as Record<string, unknown>).entityId = 'urn:evil';
    const tenant = routedTenant({
      [STUBS('alpha')]: listAnswer({ _id: 'x' }, { entityId: 'urn:matrix:sp' }),
    });

    const outcomes = await pushCirclesOfTrustConfig({
      reader: readerOf({
        'realms/alpha/realm-config/saml/COT/zion.json': JSON.stringify({
          _id: 'zion',
          trustedProviders: ['urn:evil|saml2', 'urn:matrix:sp|saml2'],
        }),
      }),
      state: tenant.state,
    });

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].error).toBeDefined();
    expect(writesOf(tenant.requests())).toEqual([]);
  });
});

describe('the descriptor and the facade', () => {
  it('lists the providers, with the fields that their owner gave them: every deployment, a realm each, not static, below the circles of trust in a push', () => {
    expect(saml2ProvidersConfigType).toEqual({
      key: 'saml-providers',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 380,
      importOrder: 1380,
      pull: pullSaml2ProvidersConfig,
      push: pushSaml2ProvidersConfig,
      secrets: 'replace',
      esvNotSubstituted: true,
    });
  });

  it('has its pull and its push on the facade, once, and not its split and merge', () => {
    const paths = facadePaths(frodo);

    for (const name of [
      'pullSaml2ProvidersConfig',
      'pushSaml2ProvidersConfig',
    ]) {
      expect(paths.filter((path) => path.endsWith(`.${name}`))).toEqual([
        `saml2.entityProvider.${name}`,
      ]);
    }
    expect(
      paths.filter((path) => /(split|merge)Saml2ProvidersConfig$/.test(path))
    ).toEqual([]);
  });

  it('is not offered on MCP, neither the pull nor the push', () => {
    for (const name of [
      'pullSaml2ProvidersConfig',
      'pushSaml2ProvidersConfig',
    ]) {
      expect(
        resolveCapabilityMeta(`saml2.entityProvider.${name}`)?.excluded
      ).toBe(true);
    }
  });

  it('is in the registry of the configuration types once', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === saml2ProvidersConfigType)
    ).toHaveLength(1);
  });

  it('passes the realm, the reader and the order of the realms from the facade to the functions of the module', async () => {
    const pulled = routedTenant(readRoutes());

    const result =
      await facadeOf(pulled).saml2.entityProvider.pullSaml2ProvidersConfig(
        'bravo'
      );

    expect(pulled.seen()[0]).toBe(STUBS('bravo'));
    expect(result.fileSet.files).toHaveLength(1);

    const pushed = goldenTenant();
    const outcomes = await facadeOf(
      pushed
    ).saml2.entityProvider.pushSaml2ProvidersConfig(
      readerOf(goldenFiles()),
      'bravo'
    );

    expect(errorsOf(outcomes)).toEqual([['bravo/matrix-hosted-sp', '']]);

    const ordered = await facadeOf(goldenTenant())
      .saml2.entityProvider.pushSaml2ProvidersConfig(
        readerOf(goldenFiles()),
        undefined,
        undefined,
        'sideways' as never
      )
      .catch((error: Error) => error.message);

    expect(ordered).toContain('The order of the realms');
  });
});

describe('the pull', () => {
  it('gives the golden folder byte for byte for every realm, with one list for each realm and then each provider and its metadata, in the order of the entity ids', async () => {
    const tenant = routedTenant(readRoutes());

    const result = await pullSaml2ProvidersConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([
      REALMS_ROUTE,
      STUBS('alpha'),
      GET('alpha', 'hosted', 'https://zion.example.com/saml2'),
      META('alpha', 'https://zion.example.com/saml2'),
      GET('alpha', 'remote', 'urn:matrix:sp'),
      META('alpha', 'urn:matrix:sp'),
      STUBS('bravo'),
      GET('bravo', 'hosted', 'matrix-hosted-sp'),
      META('bravo', 'matrix-hosted-sp'),
    ]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['notice', 'alpha/https://zion.example.com/saml2'],
      ['notice', 'alpha/urn:matrix:sp'],
    ]);
  });

  it('reads the providers in the order of the entity ids, whatever order the tenant lists them in', async () => {
    const tenant = routedTenant(readRoutes());
    tenant.route({
      [STUBS('alpha')]: listAnswer(
        ...[...ENTITIES.alpha].reverse().map(stubOf)
      ),
    });

    await pullSaml2ProvidersConfig({ realm: 'alpha', state: tenant.state });

    expect(tenant.seen().filter((line) => line.includes('/hosted/'))).toEqual([
      GET('alpha', 'hosted', 'https://zion.example.com/saml2'),
    ]);
    expect(tenant.seen().slice(1, 3)).toEqual([
      GET('alpha', 'hosted', 'https://zion.example.com/saml2'),
      META('alpha', 'https://zion.example.com/saml2'),
    ]);
  });

  it('makes for one provider the requests that `exportSaml2Provider` makes after its query for the stub', async () => {
    const tenant = routedTenant(readRoutes());
    tenant.route({
      [`GET ${amRealm('alpha')}/realm-config/saml2?_queryFilter=entityId*`]:
        listAnswer(stubOf(ENTITIES.alpha[1])),
    });
    tenant.state.setRealm('alpha');

    await exportSaml2Provider({
      entityId: 'urn:matrix:sp',
      options: { deps: false },
      state: tenant.state,
    });
    const ofExport = tenant.seen().slice(1);
    await pullSaml2ProvidersConfig({ realm: 'alpha', state: tenant.state });

    expect(ofExport).toEqual([
      GET('alpha', 'remote', 'urn:matrix:sp'),
      META('alpha', 'urn:matrix:sp'),
    ]);
    expect(tenant.seen().slice(-2)).toEqual(ofExport);
  });

  it('is the split of the same answers, as the pure function gives it, without the changes to the answers', async () => {
    const before = JSON.stringify(ENTITIES);
    const tenant = routedTenant(readRoutes());

    const pulled = await pullSaml2ProvidersConfig({ state: tenant.state });

    expect(pulled).toEqual(splitSaml2ProvidersConfig({ providers: ENTITIES }));
    expect(splitSaml2ProvidersConfig({ providers: ENTITIES })).toEqual(pulled);
    expect(JSON.stringify(ENTITIES)).toBe(before);
  });

  it('writes the metadata as the export does: no blank line between markup lines, tabs as four spaces', async () => {
    const tenant = routedTenant(readRoutes());
    tenant.route({
      [META('alpha', 'urn:matrix:sp')]: {
        data: '<a>\n\n\t<b/>\n</a>',
      },
    });

    const result = await pullSaml2ProvidersConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    const written = result.fileSet.files.find(({ path }) =>
      path.endsWith('urn_matrix_sp.json')
    );
    expect(JSON.parse(written.content).metadata).toBe('<a>\n    <b/>\n</a>');
  });

  it('owns the two folders of a realm that has no provider, and writes no file', async () => {
    const tenant = routedTenant({ [STUBS('alpha')]: listAnswer() });

    const result = await pullSaml2ProvidersConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result).toEqual({
      fileSet: {
        files: [],
        ownedFolders: [FOLDER('alpha', 'hosted'), FOLDER('alpha', 'remote')],
      },
      findings: [],
    });
  });

  it('never reads the root realm of a Cloud deployment: asked for, one notice and no request; listed, left out', async () => {
    const tenant = routedTenant(readRoutes());

    const asked = await pullSaml2ProvidersConfig({
      realm: '/',
      state: tenant.state,
    });

    expect(asked.findings).toEqual([
      expect.objectContaining({ kind: 'notice', id: 'root' }),
    ]);
    expect(tenant.seen()).toEqual([]);
    await pullSaml2ProvidersConfig({ state: tenant.state });
    expect(
      tenant.seen().filter((line) => line.includes('/root/realm-config'))
    ).toEqual([]);
  });

  it('reads the root realm of a ForgeOps deployment into the folder `root`', async () => {
    const provider = ENTITIES.bravo[0];
    const tenant = routedTenant(
      {
        [REALMS_ROUTE]: realmsAnswer('/'),
        [STUBS('/')]: listAnswer(stubOf(provider)),
        [GET('/', 'hosted', 'matrix-hosted-sp')]: { data: provider.config },
        [META('/', 'matrix-hosted-sp')]: { data: '<a/>' },
      },
      { deployment: 'forgeops' }
    );

    const result = await pullSaml2ProvidersConfig({ state: tenant.state });

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      `${FOLDER('root', 'hosted')}/matrix-hosted-sp.json`,
    ]);
  });

  it('says of a realm that does not offer providers that it does not, and owns none of its folders', async () => {
    const tenant = routedTenant({
      [REALMS_ROUTE]: realmsAnswer('alpha', 'bravo'),
      [STUBS('alpha')]: {
        status: 403,
        data: { code: 403, message: NOT_AVAILABLE },
      },
      [STUBS('bravo')]: listAnswer(),
    });

    const result = await pullSaml2ProvidersConfig({ state: tenant.state });

    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'alpha',
        message: 'the realm does not offer this type of object',
      },
    ]);
    expect(result.fileSet.ownedFolders).toEqual([
      FOLDER('bravo', 'hosted'),
      FOLDER('bravo', 'remote'),
    ]);
  });

  it.each([
    ['fails', { status: 500, data: {} } as Route, ' (HTTP 500)'],
    ['is not a page', { data: { entries: [] } } as Route, ''],
    [
      'is cut',
      { data: { result: [], pagedResultsCookie: 'more' } } as Route,
      '',
    ],
  ])(
    'says of a realm whose list %s that it could not be read, and goes on',
    async (_what, answer, status) => {
      const tenant = routedTenant(readRoutes());
      tenant.route({ [STUBS('alpha')]: answer });

      const result = await pullSaml2ProvidersConfig({ state: tenant.state });

      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'alpha',
          message: `the realm could not be read${status}`,
        },
      ]);
      expect(result.fileSet.ownedFolders).toEqual([
        FOLDER('bravo', 'hosted'),
        FOLDER('bravo', 'remote'),
      ]);
      expect(result.fileSet.files).toHaveLength(1);
    }
  );

  it.each([
    [
      'is answered with 404',
      {
        [GET('alpha', 'hosted', 'https://zion.example.com/saml2')]: {
          status: 404,
        } as Route,
      },
      'it could not be read from the tenant (HTTP 404)',
    ],
    [
      'is answered with something that is no object',
      {
        [GET('alpha', 'hosted', 'https://zion.example.com/saml2')]: {
          data: [],
        } as Route,
      },
      'it could not be read from the tenant',
    ],
    [
      'has no metadata',
      {
        [META('alpha', 'https://zion.example.com/saml2')]: {
          data: '',
        } as Route,
      },
      'it could not be read from the tenant',
    ],
    [
      'has metadata that fails',
      {
        [META('alpha', 'https://zion.example.com/saml2')]: {
          status: 500,
        } as Route,
      },
      'it could not be read from the tenant (HTTP 500)',
    ],
    [
      'is answered with another entity id',
      {
        [GET('alpha', 'hosted', 'https://zion.example.com/saml2')]: {
          data: { entityId: 'urn:other' },
        } as Route,
      },
      'the tenant answered it with another entity id, or with none of its own',
    ],
    [
      'is answered without an entity id',
      {
        [GET('alpha', 'hosted', 'https://zion.example.com/saml2')]: {
          data: { _rev: '1' },
        } as Route,
      },
      'the tenant answered it with another entity id, or with none of its own',
    ],
  ])(
    'reports a provider that %s and reads the others',
    async (_what, routes, message) => {
      const tenant = routedTenant(readRoutes());
      tenant.route(routes);

      const result = await pullSaml2ProvidersConfig({
        realm: 'alpha',
        state: tenant.state,
      });

      expect(result.findings).toContainEqual({
        kind: 'unreadable',
        id: 'alpha/https://zion.example.com/saml2',
        message,
      });
      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        `${FOLDER('alpha', 'remote')}/urn_matrix_sp.json`,
      ]);
    }
  );

  it.each([
    ['holds `${`', 'urn:${SECRET}'],
    ['holds a control character', 'urn:a\u0001b'],
    ['holds a lone surrogate', 'urn:a\ud800'],
  ])(
    'sends no request for an entry whose entity id %s',
    async (_what, entityId) => {
      const tenant = routedTenant({
        [STUBS('alpha')]: listAnswer({
          _id: 'abc',
          entityId,
          location: 'hosted',
        }),
      });

      const result = await pullSaml2ProvidersConfig({
        realm: 'alpha',
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([STUBS('alpha')]);
      expect(result.findings).toEqual([
        expect.objectContaining({ kind: 'refused', id: `alpha/${entityId}` }),
      ]);
      expect(result.fileSet.files).toEqual([]);
    }
  );

  it.each([
    ['has no id', { entityId: 'urn:a', location: 'hosted' }],
    [
      'has an id that is no text',
      { entityId: 'urn:a', location: 'hosted', _id: 7 },
    ],
    [
      'has an id that leaves the route',
      { entityId: 'urn:a', location: 'hosted', _id: '../x' },
    ],
    [
      'has an id with a slash',
      { entityId: 'urn:a', location: 'hosted', _id: 'a/b' },
    ],
    [
      'has an id that holds `${`',
      { entityId: 'urn:a', location: 'hosted', _id: '${x}' },
    ],
    [
      'is neither hosted nor remote',
      { entityId: 'urn:a', location: 'elsewhere', _id: 'abc' },
    ],
    ['has no place', { entityId: 'urn:a', _id: 'abc' }],
  ])('sends no request for an entry that %s', async (_what, entry) => {
    const tenant = routedTenant({ [STUBS('alpha')]: listAnswer(entry) });

    const result = await pullSaml2ProvidersConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([STUBS('alpha')]);
    expect(result.findings).toEqual([
      {
        kind: 'refused',
        id: 'alpha/urn:a',
        message:
          'the tenant lists it with a place or an id that cannot be put into a request',
      },
    ]);
  });

  it('takes no entity id of the prototype chain: an entry without one is reported and nothing is requested for it', async () => {
    (Object.prototype as Record<string, unknown>).entityId = 'urn:evil';
    try {
      const tenant = routedTenant({
        [STUBS('alpha')]: listAnswer({ _id: 'abc', location: 'hosted' }, null),
      });

      const result = await pullSaml2ProvidersConfig({
        realm: 'alpha',
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([STUBS('alpha')]);
      expect(result.findings.map(({ kind }) => kind)).toEqual([
        'unreadable',
        'unreadable',
      ]);
    } finally {
      delete (Object.prototype as Record<string, unknown>).entityId;
    }
  });

  it.each([
    ['place', 'location', 'hosted', { entityId: 'urn:a', _id: 'abc' }],
    ['id', '_id', 'abc', { entityId: 'urn:a', location: 'hosted' }],
  ])(
    'takes no %s of the prototype chain',
    async (_what, name, value, entry) => {
      (Object.prototype as unknown as Record<string, unknown>)[name] = value;
      try {
        const tenant = routedTenant({ [STUBS('alpha')]: listAnswer(entry) });

        const result = await pullSaml2ProvidersConfig({
          realm: 'alpha',
          state: tenant.state,
        });

        expect(tenant.seen()).toEqual([STUBS('alpha')]);
        expect(result.findings.map(({ kind }) => kind)).toEqual(['refused']);
      } finally {
        Reflect.deleteProperty(Object.prototype, name);
      }
    }
  );

  it('takes no name of the prototype chain for a realm that the list of realms gives without one', async () => {
    (Object.prototype as unknown as Record<string, unknown>).name = 'evil';
    try {
      const tenant = routedTenant({
        [REALMS_ROUTE]: { data: { result: [{ _id: 'x', parentPath: '/' }] } },
      });

      const result = await pullSaml2ProvidersConfig({ state: tenant.state });

      expect(tenant.seen()).toEqual([REALMS_ROUTE]);
      expect(result.findings.map(({ kind }) => kind)).toEqual(['refused']);
    } finally {
      Reflect.deleteProperty(Object.prototype, 'name');
    }
  });

  it.each([['..'], ['a%2fb'], ['${x}'], [';x']])(
    'sends no request for the realm %s',
    async (realm) => {
      const tenant = routedTenant({});

      const result = await pullSaml2ProvidersConfig({
        realm,
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(result.findings).toEqual([
        expect.objectContaining({ kind: 'refused', id: realm }),
      ]);
    }
  );

  it('names a file after the entity id as the command line does: `_` for what a file name cannot hold', () => {
    const names = (entityId: string) =>
      splitSaml2ProvidersConfig({
        providers: {
          alpha: [
            {
              location: 'hosted',
              config: { entityId },
              metadata: ['<a/>'],
            },
          ],
        },
      }).fileSet.files.map(({ path }) => path.split('/').at(-1));

    expect(names('urn:federation:MicrosoftOnline')).toEqual([
      'urn_federation_MicrosoftOnline.json',
    ]);
    expect(names('https://sp.example.com/saml/metadata')).toEqual([
      'https___sp.example.com_saml_metadata.json',
    ]);
    expect(names('a\\b%c..')).toEqual(['a_b%c_.json']);
    expect(names('..')).toEqual(['_.json']);
  });

  // the checksums are those of an independent implementation (Python 3, hashlib): SHA-256 of the complete entity id as UTF-16LE
  it('shortens a long name with the checksum of the complete entity id, so ids that start alike have their own files, and keeps a name that fits', () => {
    const entry = (entityId: string) => ({
      location: 'hosted',
      config: { entityId },
      metadata: ['<a/>'],
    });
    const fits = `urn:${'z'.repeat(246)}`;

    const result = splitSaml2ProvidersConfig({
      providers: {
        alpha: [
          entry(`urn:${'z'.repeat(300)}`),
          entry(`urn:${'z'.repeat(1000)}`),
          entry(fits),
        ],
      },
    });

    expect(
      result.fileSet.files.map(({ path }) => path.split('/').at(-1))
    ).toEqual([
      `urn_${'z'.repeat(246)}.json`,
      `urn_${'z'.repeat(237)}~43448087.json`,
      `urn_${'z'.repeat(237)}~7d145e79.json`,
    ]);
    expect(result.findings).toEqual([]);
  });

  it('writes one file for two ids that differ only in case, and reports the later', () => {
    const entry = (entityId: string) => ({
      location: 'remote',
      config: { entityId },
      metadata: ['<a/>'],
    });

    const result = splitSaml2ProvidersConfig({
      providers: { alpha: [entry('urn:Zion'), entry('urn:zion')] },
    });

    expect(result.fileSet.files).toHaveLength(1);
    expect(result.findings).toEqual([
      expect.objectContaining({
        kind: 'collision',
        id: 'alpha/urn:zion',
        firstId: 'alpha/urn:Zion',
      }),
    ]);
  });
});

describe('the secrets of a provider', () => {
  const secretProvider = (config: Record<string, unknown>) => ({
    providers: {
      alpha: [
        {
          location: 'hosted',
          config: { entityId: 'urn:a', ...config },
          metadata: ['<a/>'],
        },
      ],
    },
  });
  const written = (result: ReturnType<typeof splitSaml2ProvidersConfig>) =>
    JSON.parse(result.fileSet.files[0].content).config;
  const VARIABLE = /^\$\{SAML_PROVIDERS_ALPHA_HOSTED_URN_A_[A-Z0-9_]+\}$/;

  it('are written as variables, each with a notice that holds the place and not the value', () => {
    const result = splitSaml2ProvidersConfig(
      secretProvider({
        advanced: {
          saeConfiguration: {
            applicationSecurityConfiguration: [{ secret: 'sample-value-one' }],
          },
        },
        basicAuthentication: { password: 'sample-value-two' },
      })
    );

    const [{ secret }] = written(result).advanced.saeConfiguration
      .applicationSecurityConfiguration as { secret: string }[];
    expect(secret).toMatch(VARIABLE);
    const { password } = written(result).basicAuthentication;
    expect(password).toMatch(VARIABLE);
    expect(password).not.toBe(secret);
    expect(result.findings.map(({ kind }) => kind)).toEqual([
      'notice',
      'notice',
    ]);
    expect(JSON.stringify(result)).not.toContain('sample-value');
    expect(JSON.stringify(result)).not.toContain('&{');
  });

  it.each([...SECRET_MEMBER_NAMES].filter((name) => name !== 'key'))(
    'include a text at a member named `%s`',
    (name) => {
      const result = splitSaml2ProvidersConfig(
        secretProvider({
          identityProvider: { advanced: { [name]: 'sample-value' } },
        })
      );

      expect(written(result).identityProvider.advanced[name]).toMatch(VARIABLE);
    }
  );

  it('are not the values of the maps of a provider, whose entries are named by a member `key`', () => {
    const result = splitSaml2ProvidersConfig(
      secretProvider({
        attributeMap: [{ key: 'uid', value: 'uid' }],
        nameIdValueMap: [{ key: 'urn:format', value: 'mail' }],
      })
    );

    expect(written(result).attributeMap).toEqual([
      { key: 'uid', value: 'uid' },
    ]);
    expect(written(result).nameIdValueMap).toEqual([
      { key: 'urn:format', value: 'mail' },
    ]);
    expect(result.findings).toEqual([]);
  });

  it('stay when they are null or empty, or a variable or a reference that is none of an ESV', () => {
    const result = splitSaml2ProvidersConfig(
      secretProvider({
        a: { password: null },
        b: { password: '' },
        c: { password: '&{zion.value}' },
        d: { password: '${ZION}' },
      })
    );

    expect(written(result)).toMatchObject({
      a: { password: null },
      b: { password: '' },
      c: { password: '&{zion.value}' },
      // a `${` of the tenant is escaped in a file, so that a push reads it as text
      d: { password: '\\${ZION}' },
    });
    expect(result.findings).toEqual([]);
  });

  it.each([
    '&{esv.zion}',
    '&{esv.zion|sample-value}',
    'Basic &{esv.zion}',
    'sample-value&{ESV.zion}',
  ])(
    'are a variable when the tenant holds %s, which is not substituted in a provider',
    (value) => {
      const result = splitSaml2ProvidersConfig(
        secretProvider({ basicAuthentication: { password: value } })
      );

      expect(written(result).basicAuthentication.password).toMatch(VARIABLE);
      expect(result.findings).toEqual([
        expect.objectContaining({
          kind: 'notice',
          message: expect.stringContaining(
            'holds a reference to an ESV there, which is not substituted'
          ),
        }),
      ]);
      expect(JSON.stringify(result)).not.toContain('sample-value');
    }
  );

  it('are not looked for in the metadata, and the `_id` of the engine is not written', () => {
    const result = splitSaml2ProvidersConfig(secretProvider({}));

    expect(Object.keys(JSON.parse(result.fileSet.files[0].content))).toEqual([
      'config',
      'metadata',
    ]);
  });
});

describe('the names of the variables of a secret', () => {
  const secretOf = (
    entityId: string,
    config: Record<string, unknown> = {}
  ) => ({
    location: 'hosted',
    config: {
      entityId,
      ...(Object.keys(config).length ? config : { password: 'sample-value' }),
    },
    metadata: ['<a/>'],
  });
  /** The variable of the first secret of each file of a split, by the file. */
  const textsOf = (providers: Record<string, unknown[]>) =>
    splitSaml2ProvidersConfig({ providers }).fileSet.files.map(
      ({ path, content }) => [
        path,
        /\$\{SAML_PROVIDERS_[A-Z0-9_]+\}/.exec(content)[0],
      ]
    );
  const nameAlone = (realm: string, provider: object): string =>
    textsOf({ [realm]: [provider] })[0][1];
  const nameOf = (realm: string, checksum: string): string =>
    `\${SAML_PROVIDERS_${realm.toUpperCase()}_HOSTED_URN_X_CONFIG_PASSWORD_${checksum}}`;
  // the checksums are those of an independent implementation (Python 3, hashlib): SHA-256 of the JSON of the type, the realm,
  // the place with the entity id and the path, as UTF-16LE
  const EXPECTED = [
    nameOf('alpha', '92A38A64'),
    nameOf('bravo', '2D9E894C'),
    nameOf('charlie', '26734065'),
    nameOf('delta', '4DD23EF7'),
  ];

  it('hold the realm and end with a checksum, and are the same whichever realms a pull covers', () => {
    const alpha = textsOf({ alpha: [secretOf('urn:x')] });
    const bravo = textsOf({ bravo: [secretOf('urn:x')] });

    expect(alpha).toEqual([
      [`${FOLDER('alpha', 'hosted')}/urn_x.json`, EXPECTED[0]],
    ]);
    expect(bravo).toEqual([
      [`${FOLDER('bravo', 'hosted')}/urn_x.json`, EXPECTED[1]],
    ]);
    expect(
      textsOf({ alpha: [secretOf('urn:x')], bravo: [secretOf('urn:x')] })
    ).toEqual([...alpha, ...bravo]);
    expect(
      textsOf({ bravo: [secretOf('urn:x')], alpha: [secretOf('urn:x')] })
    ).toEqual([...alpha, ...bravo]);
  });

  it('are given to one entity id in four realms, one each', () => {
    const result = textsOf(
      Object.fromEntries(
        ['alpha', 'bravo', 'charlie', 'delta'].map((realm) => [
          realm,
          [secretOf('urn:x')],
        ])
      )
    );

    expect(result.map(([, name]) => name)).toEqual(EXPECTED);
  });

  const long = `urn:${'z'.repeat(150)}`;

  it.each([
    ['punctuation', ['alpha', 'urn:x-sp'], ['alpha', 'urn:x.sp'], 2],
    ['their case', ['alpha', 'urn:X'], ['alpha', 'urn:x'], 1],
    [
      'what a long name cuts off',
      ['alpha', `${long}a`],
      ['alpha', `${long}b`],
      2,
    ],
    [
      'punctuation that a long name cuts off',
      ['alpha', `${long}-a`],
      ['alpha', `${long}.a`],
      2,
    ],
    [
      'where the realm ends and the entity id starts',
      ['alpha', 'x:y'],
      ['alpha-x', 'y'],
      2,
    ],
    [
      'where a realm path ends and the entity id starts',
      ['a/b', 'c'],
      ['a', 'b/c'],
      2,
    ],
  ] as const)(
    'are not shared by two providers that differ only in %s, and each is the same alone as with the other',
    (_what, one, two, files) => {
      const names = [one, two].map(([realm, entityId]) =>
        nameAlone(realm, secretOf(entityId))
      );
      const providers: Record<string, unknown[]> = {};
      for (const [realm, entityId] of [one, two]) {
        (providers[realm] ??= []).push(secretOf(entityId));
      }

      const together = textsOf(providers).map(([, name]) => name);

      expect(names[0]).not.toBe(names[1]);
      // two ids that differ only in case are one file, which holds the name of the one that is kept
      expect(together).toHaveLength(files);
      for (const name of together) expect(names).toContain(name);
      // `${`, a name of at most 100 characters and `}`
      for (const name of names) expect(name.length).toBeLessThanOrEqual(103);
    }
  );

  it('are not shared by two places that read as the same words after their entity ids', () => {
    const one = nameAlone('alpha', secretOf('urn:a', { x: { password: 'v' } }));
    const two = nameAlone('alpha', secretOf('urn:a:x', { password: 'v' }));

    expect(one).not.toBe(two);
  });

  it('are the same in a pull that `select` narrows to one of two providers with the same words as in a pull of both', async () => {
    const provider = (entityId: string): Provider => ({
      location: 'hosted',
      config: { _id: b64u(entityId), entityId, password: 'sample-value' },
      metadata: ['<a/>'],
    });
    const providers = { alpha: [provider('urn:x-sp'), provider('urn:x.sp')] };
    const both = await pullSaml2ProvidersConfig({
      realm: 'alpha',
      state: routedTenant(readRoutes(providers)).state,
    });

    for (const one of providers.alpha) {
      const named = await pullSaml2ProvidersConfig({
        select: { alpha: [one.config.entityId] },
        state: routedTenant({
          ...readRoutes(providers),
          [`GET ${amRealm('alpha')}/realm-config/saml2?_queryFilter=entityId*`]:
            listAnswer(stubOf(one)),
        }).state,
      });

      expect(named.fileSet.files).toHaveLength(1);
      expect(both.fileSet.files).toContainEqual(named.fileSet.files[0]);
    }
  });

  it('are the same for a pull of the tenant of one realm, of the other, of both and of named providers, and a push writes only those of the realm that it pushes', async () => {
    const provider = (realm: string): Provider => ({
      location: 'hosted',
      config: {
        _id: b64u('urn:x'),
        entityId: 'urn:x',
        password: `sample-value-of-${realm}`,
      },
      metadata: ['<a/>'],
    });
    const providers = {
      alpha: [provider('alpha')],
      bravo: [provider('bravo')],
    };
    const routes = () => readRoutes(providers);
    const both = await pullSaml2ProvidersConfig({
      state: routedTenant(routes()).state,
    });
    const alpha = await pullSaml2ProvidersConfig({
      realm: 'alpha',
      state: routedTenant(routes()).state,
    });
    const bravo = await pullSaml2ProvidersConfig({
      realm: 'bravo',
      state: routedTenant(routes()).state,
    });
    const named = await pullSaml2ProvidersConfig({
      select: { bravo: ['urn:x'] },
      state: routedTenant({
        ...routes(),
        [`GET ${amRealm('bravo')}/realm-config/saml2?_queryFilter=entityId*`]:
          listAnswer(stubOf(providers.bravo[0])),
      }).state,
    });

    expect(both.fileSet.files).toEqual([
      ...alpha.fileSet.files,
      ...bravo.fileSet.files,
    ]);
    expect(named.fileSet.files).toEqual(bravo.fileSet.files);

    const tenant = routedTenant({
      [CREATE_HOSTED('bravo')]: { status: 201, data: {} },
    });
    tenant.state.setEnv(EXPECTED[1].slice(2, -1), 'sample-value-of-the-target');
    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf(
        Object.fromEntries(
          bravo.fileSet.files.map(({ path, content }) => [path, content])
        )
      ),
      state: tenant.state,
    });

    expect(errorsOf(outcomes)).toEqual([['bravo/urn:x', '']]);
    expect(writesOf(tenant.requests()).map(({ body }: never) => body)).toEqual([
      {
        _id: b64u('urn:x'),
        entityId: 'urn:x',
        password: 'sample-value-of-the-target',
      },
    ]);
  });
});

describe('the split', () => {
  it('refuses metadata with a hole, and takes nothing of the prototype chain for it', () => {
    const lines = ['<a>', '', '</a>'];
    delete lines[1];
    (Object.prototype as unknown as Record<string, unknown>)['1'] = 'POLLUTED';
    try {
      const result = splitSaml2ProvidersConfig({
        providers: {
          alpha: [
            {
              location: 'hosted',
              config: { entityId: 'urn:a' },
              metadata: lines,
            },
          ],
        },
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toEqual([
        expect.objectContaining({ kind: 'refused', id: 'alpha/urn:a' }),
      ]);
    } finally {
      Reflect.deleteProperty(Object.prototype, '1');
    }
  });

  it('reports an entry without its parts, and takes no part of the prototype chain', () => {
    const prototype = Object.prototype as Record<string, unknown>;
    prototype.config = { entityId: 'urn:evil' };
    prototype.location = 'hosted';
    prototype.metadata = ['<a/>'];
    prototype.entityId = 'urn:evil';
    try {
      const result = splitSaml2ProvidersConfig({
        providers: {
          alpha: [
            null,
            {},
            { config: {} },
            { config: { entityId: 'urn:a' } },
            { config: { entityId: 'urn:b' }, location: 'hosted' },
          ],
        },
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['unreadable', undefined],
        ['unreadable', undefined],
        ['unreadable', undefined],
        ['refused', 'alpha/urn:a'],
        ['refused', 'alpha/urn:b'],
      ]);
    } finally {
      delete prototype.config;
      delete prototype.location;
      delete prototype.metadata;
      delete prototype.entityId;
    }
  });

  it('refuses a provider that is neither hosted nor remote, whatever else it holds', () => {
    const result = splitSaml2ProvidersConfig({
      providers: {
        alpha: [
          {
            location: 'elsewhere',
            config: { entityId: 'urn:a' },
            metadata: ['<a/>'],
          },
        ],
      },
    });

    expect(result.fileSet.files).toEqual([]);
    expect(result.findings).toEqual([
      {
        kind: 'refused',
        id: 'alpha/urn:a',
        message: 'it is neither a hosted nor a remote provider',
      },
    ]);
  });

  it.each([
    ['is a text', 'metadata'],
    ['is a number', 7],
    ['holds a number', ['<a/>', 7]],
    ['is missing', undefined],
  ])('refuses a provider whose metadata %s', (_what, metadata) => {
    const result = splitSaml2ProvidersConfig({
      providers: {
        alpha: [
          { location: 'hosted', config: { entityId: 'urn:a' }, metadata },
        ],
      },
    });

    expect(result.fileSet.files).toEqual([]);
    expect(result.findings).toEqual([
      expect.objectContaining({ kind: 'refused', id: 'alpha/urn:a' }),
    ]);
  });
});

describe('the merge', () => {
  it('reads the two folders of each realm, hosted then remote, and gives what is written for each file', async () => {
    const { reader, asked } = countingReader(goldenFiles());
    const tenant = routedTenant({});
    tenant.state.setEnvs(goldenValues());

    const merged = await mergeSaml2ProvidersConfig({
      reader,
      state: tenant.state,
    });

    expect(asked.listed).toEqual([
      'realms',
      FOLDER('alpha', 'hosted'),
      FOLDER('alpha', 'remote'),
      FOLDER('bravo', 'hosted'),
      FOLDER('bravo', 'remote'),
      // a realm without a folder `remote`: the folder above is looked at for one that is spelled otherwise
      'realms/bravo/realm-config/saml',
    ]);
    const zion = ENTITIES.alpha[0].config;
    const matrix = ENTITIES.alpha[1].config;
    expect(merged.alpha.map(({ id }) => id)).toEqual([
      zion.entityId,
      matrix.entityId,
    ]);
    expect(merged.alpha[0].object).toEqual({
      config: expect.objectContaining({
        _id: zion._id,
        entityId: zion.entityId,
      }),
    });
    expect(merged.alpha[1].object).toEqual({
      config: expect.objectContaining({
        _id: matrix._id,
        serviceProvider: expect.objectContaining({
          services: { relayState: 'https://matrix.example.com/${tenant}' },
        }),
      }),
      metadata: ENTITIES.alpha[1].metadata.join('\n'),
    });
    expect(tenant.seen()).toEqual([]);
  });

  it('gives an entry for a realm that is no name, and reads nothing of it', async () => {
    const { reader, asked } = countingReader({
      'realms/a%2fb/realm-config/saml/hosted/x.json': file('urn:a'),
    });
    const tenant = routedTenant({});

    const merged = await mergeSaml2ProvidersConfig({
      reader,
      state: tenant.state,
    });

    expect(merged['a%2fb']).toEqual([
      { id: 'a%2fb', path: 'a%2fb', error: expect.anything() },
    ]);
    expect(asked.read).toEqual([]);
  });

  it('keeps a realm whose name is `__proto__` as a realm of its own', async () => {
    const merged = await mergeSaml2ProvidersConfig({
      reader: readerOf({
        'realms/__proto__/realm-config/saml/hosted/x.json': file('urn:a'),
      }),
      state: routedTenant({}).state,
    });

    expect(Object.keys(merged)).toEqual(['__proto__']);
    expect(Object.hasOwn(merged, '__proto__')).toBe(true);
  });
});

/** One hosted file of alpha under the name given, and what became of it. */
const pushOne = async (
  text: string,
  {
    location = 'hosted',
    name = 'a.json',
    envs = {} as Record<string, string>,
  } = {}
) => {
  const tenant = routedTenant(
    {
      [CREATE_HOSTED('alpha')]: { status: 201, data: {} },
      [CREATE_REMOTE('alpha')]: { data: {} },
      [`PUT ${amRealm('alpha')}/realm-config/saml2/*`]: { data: {} },
      ...esvListRoutes([]),
    },
    { scope: SCOPE_WITH_ESV_READ }
  );
  tenant.state.setEnvs(envs);
  const outcomes = await pushSaml2ProvidersConfig({
    reader: readerOf({ [`${FOLDER('alpha', location)}/${name}`]: text }),
    state: tenant.state,
  });
  return { outcomes, tenant };
};

describe('the push', () => {
  it('writes the golden files, hosted before remote in each realm, with the requests of the import', async () => {
    const tenant = goldenTenant();

    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(errorsOf(outcomes)).toEqual([
      ['alpha/https://zion.example.com/saml2', ''],
      ['alpha/urn:matrix:sp', ''],
      ['bravo/matrix-hosted-sp', ''],
    ]);
    expect(
      writesOf(tenant.requests()).map(
        ({ method, path }: never) => `${method} ${path}`
      )
    ).toEqual([
      CREATE_HOSTED('alpha'),
      CREATE_REMOTE('alpha'),
      PUT('alpha', 'remote', 'urn:matrix:sp'),
      CREATE_HOSTED('bravo'),
    ]);
  });

  it('sends the same requests again for a second push of the same files', async () => {
    const tenant = goldenTenant();
    const push = () =>
      pushSaml2ProvidersConfig({
        reader: readerOf(goldenFiles()),
        state: tenant.state,
      });

    await push();
    // the ESVs are asked once for a state, so the writes are what a second push repeats
    const first = writesOf(tenant.requests());
    await push();

    expect(first).toHaveLength(4);
    expect(writesOf(tenant.requests()).slice(first.length)).toEqual(first);
  });

  it.each([
    ['a hosted provider that is new', 'hosted', 201, 200],
    ['a hosted provider that exists', 'hosted', 400, 200],
    ['a remote provider that is new', 'remote', 200, 200],
    ['a remote provider that exists', 'remote', 400, 200],
    ['a remote provider whose update fails once', 'remote', 200, 500],
  ])(
    'makes for %s the requests of `importSaml2Providers`, the import that it replaces',
    async (_what, location, created, updated) => {
      const golden = ENTITIES.alpha[location === 'hosted' ? 0 : 1];
      const { entityId } = golden.config;
      // placeholders in the texts are not the subject here
      const config = { ...golden.config };
      delete config.serviceProvider;
      const metadata = golden.metadata.join('\n');
      const routes: Record<string, Route> = {
        [CREATE_HOSTED('alpha')]: { status: created, data: {} },
        [CREATE_REMOTE('alpha')]: { status: created, data: {} },
        [PUT('alpha', location, entityId)]: { status: updated, data: {} },
      };
      const before = routedTenant(routes);
      before.state.setRealm('alpha');
      const data: Saml2ExportInterface = {
        script: {},
        saml: { hosted: {}, remote: {}, metadata: {} },
      };
      data.saml[location as 'hosted'][entityId] = config as never;
      if (location === 'remote') data.saml.metadata[entityId] = [metadata];
      await importSaml2Providers({
        importData: data,
        options: { deps: false },
        state: before.state,
      }).catch(() => undefined);
      const after = routedTenant(routes);

      await pushSaml2ProvidersConfig({
        reader: readerOf({
          [`${FOLDER('alpha', location)}/x.json`]: file(entityId, {
            config,
            metadata,
          }),
        }),
        state: after.state,
      });

      expect(after.requests().length).toBeGreaterThan(0);
      expect(after.requests()).toEqual(before.requests());
    }
  );

  it('visits the realms in the order of their names, or of the names of their folders', async () => {
    const files = {
      'realms/root/realm-config/saml/hosted/a.json': file('urn:root'),
      'realms/alpha/realm-config/saml/hosted/a.json': file('urn:alpha'),
    };
    const realmsOf = async (realmOrder?: 'realm-name' | 'folder-name') => {
      const tenant = routedTenant(
        {
          [CREATE_HOSTED('alpha')]: { status: 201, data: {} },
          [CREATE_HOSTED('/')]: { status: 201, data: {} },
        },
        { deployment: 'forgeops' }
      );
      const outcomes = await pushSaml2ProvidersConfig({
        reader: readerOf(files),
        ...(realmOrder ? { realmOrder } : {}),
        state: tenant.state,
      });
      return outcomes.map(({ id }) => id.split('/')[0]);
    };

    expect(await realmsOf()).toEqual(['root', 'alpha']);
    expect(await realmsOf('realm-name')).toEqual(['root', 'alpha']);
    expect(await realmsOf('folder-name')).toEqual(['alpha', 'root']);
  });

  it('writes the providers of a place in the order of the entity ids, not of the file names', async () => {
    const tenant = routedTenant({
      [CREATE_HOSTED('alpha')]: { status: 201, data: {} },
    });

    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf({
        [`${FOLDER('alpha', 'hosted')}/a.json`]: file('urn:zion'),
        [`${FOLDER('alpha', 'hosted')}/z.json`]: file('urn:matrix'),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id }) => id)).toEqual([
      'alpha/urn:matrix',
      'alpha/urn:zion',
    ]);
  });

  it('leaves the realm of the state as it was', async () => {
    const tenant = goldenTenant();
    tenant.state.setRealm('zion');

    await pushSaml2ProvidersConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(tenant.state.getRealm()).toBe('zion');
  });

  it('never writes the root realm of a Cloud deployment', async () => {
    const tenant = routedTenant({});

    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf({
        'realms/root/realm-config/saml/hosted/a.json': file('urn:a'),
      }),
      state: tenant.state,
    });

    expect(outcomes).toEqual([]);
    expect(tenant.seen()).toEqual([]);
  });

  it('writes the others when one provider fails, and its error holds no request', async () => {
    const tenant = goldenTenant({
      [CREATE_HOSTED('alpha')]: { status: 400, data: {} },
      [PUT('alpha', 'hosted', 'https://zion.example.com/saml2')]: {
        status: 500,
        data: { message: 'broken' },
      },
    });

    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/https://zion.example.com/saml2', true],
      ['alpha/urn:matrix:sp', false],
      ['bravo/matrix-hosted-sp', false],
    ]);
    const text = reachableTextOf(outcomes[0].error);
    expect(text).toContain('broken');
    expect(text).not.toContain('sample-bearer-token');
    expect(text).not.toContain('idpsaehandler');
  });

  it('writes no provider that names an ESV that the tenant does not hold, and writes it when it does', async () => {
    const provider = file('urn:a', { config: { note: '&{esv.zion}' } });

    const lacking = await pushOne(provider);

    expect(lacking.outcomes[0].error.originalErrors).toBeDefined();
    expect(everythingOf(lacking.outcomes[0].error)).toContain('esv');
    expect(writesOf(lacking.tenant.requests())).toEqual([]);

    const tenant = routedTenant(
      {
        [CREATE_HOSTED('alpha')]: { status: 201, data: {} },
        ...esvListRoutes(['esv-zion']),
      },
      { scope: SCOPE_WITH_ESV_READ }
    );
    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf({ [`${FOLDER('alpha', 'hosted')}/a.json`]: provider }),
      state: tenant.state,
    });
    expect(errorsOf(outcomes)).toEqual([['alpha/urn:a', '']]);
    expect(writesOf(tenant.requests())).toHaveLength(1);
  });

  it.each([
    ['a reference', '&{esv.zion}'],
    ['a reference with a default', '&{esv.zion|sample-value}'],
    ['a reference after a scheme', 'Basic &{esv.zion}'],
    ['a text that holds a reference', 'sample-value&{ ESV.zion}'],
  ])(
    'writes no provider whose secret is %s to an ESV, and says which variable to write instead',
    async (_what, password) => {
      const tenant = routedTenant(
        {
          [CREATE_HOSTED('alpha')]: { status: 201, data: {} },
          // the ESV is there: the reference is refused all the same
          ...esvListRoutes(['esv-zion']),
        },
        { scope: SCOPE_WITH_ESV_READ }
      );

      const outcomes = await pushSaml2ProvidersConfig({
        reader: readerOf({
          [`${FOLDER('alpha', 'hosted')}/a.json`]: file('urn:a', {
            config: { basicAuthentication: { password } },
          }),
        }),
        state: tenant.state,
      });

      const { message } = outcomes[0].error.originalErrors[0] as Error;
      expect(message).toContain(`${FOLDER('alpha', 'hosted')}/a.json`);
      expect(message).toContain('at config.basicAuthentication.password');
      expect(message).toMatch(
        /write \$\{SAML_PROVIDERS_ALPHA_HOSTED_URN_A_[A-Z0-9_]+\}/
      );
      expect(message).not.toContain('sample-value');
      expect(tenant.requests()).toEqual([]);
    }
  );

  it('names the variable that a pull writes, and takes the value of it', async () => {
    const config = {
      _id: b64u('urn:a'),
      entityId: 'urn:a',
      identityProvider: {
        advanced: {
          saeConfiguration: {
            applicationSecurityConfiguration: [
              { url: 'https://zion.example.com/app', secret: 'sample-value' },
            ],
          },
        },
      },
    };
    const pulled = splitSaml2ProvidersConfig({
      providers: {
        alpha: [{ location: 'hosted', config, metadata: ['<a/>'] }],
      },
    });
    const [variable] = /\$\{SAML_PROVIDERS_[A-Z0-9_]+\}/.exec(
      pulled.fileSet.files[0].content
    );
    const text = pulled.fileSet.files[0].content.replace(
      variable,
      '&{esv.zion}'
    );

    const refused = await pushOne(text);
    const filled = await pushOne(pulled.fileSet.files[0].content, {
      envs: { [variable.slice(2, -1)]: 'sample-value-of-the-target' },
    });

    expect(everythingOf(refused.outcomes[0].error)).toContain(
      `write ${variable}`
    );
    expect(writesOf(refused.tenant.requests())).toEqual([]);
    expect(errorsOf(filled.outcomes)).toEqual([['alpha/urn:a', '']]);
    expect(JSON.stringify(writesOf(filled.tenant.requests()))).toContain(
      'sample-value-of-the-target'
    );
  });

  it.each([
    [
      'the entry of a list holds another secret',
      { secret: 'sample-value', password: 'sample-other-value' },
      (entry: any, value: unknown) => (entry.secret = value),
      (entry: any): string => entry.secret,
    ],
    [
      'the secret is a text of a list',
      { secret: ['sample-value', 'sample-other-value'] },
      (entry: any, value: unknown) => (entry.secret[1] = value),
      (entry: any): string => entry.secret[1],
    ],
  ])(
    'names the variable that a pull writes also when %s',
    async (_what, secrets, write, read) => {
      const pulled = splitSaml2ProvidersConfig({
        providers: {
          alpha: [
            {
              location: 'hosted',
              config: {
                _id: b64u('urn:a'),
                entityId: 'urn:a',
                applicationSecurityConfiguration: [
                  // nothing tells the entry apart, so its name ends with a checksum of what it holds besides its secrets
                  { url: 'https://zion.example.com/${app}', ...secrets },
                ],
              },
              metadata: ['<a/>'],
            },
          ],
        },
      });
      const data = JSON.parse(pulled.fileSet.files[0].content);
      const [entry] = data.config.applicationSecurityConfiguration;
      const variable = read(entry);
      write(entry, '&{esv.zion}');
      // the other secrets of the entry are filled: none of them is part of the name
      const envs = Object.fromEntries(
        [...JSON.stringify(data).matchAll(/(?<!\\)\$\{(SAML_[A-Z0-9_]+)\}/g)]
          .map(([, name]) => name)
          .map((name) => [name, 'sample-value-of-the-target'])
      );

      const { outcomes, tenant } = await pushOne(JSON.stringify(data), {
        envs,
      });

      expect(Object.keys(envs)).toHaveLength(1);
      expect(everythingOf(outcomes[0].error)).toContain(`write ${variable}`);
      expect(tenant.requests()).toEqual([]);
    }
  );

  it('refuses a variable that is filled with a reference to an ESV, and names it', async () => {
    const { outcomes, tenant } = await pushOne(
      file('urn:a', { config: { password: '${ZION}' } }),
      { envs: { ZION: '&{esv.zion}' } }
    );

    expect(everythingOf(outcomes[0].error)).toContain('write ${ZION}');
    expect(tenant.requests()).toEqual([]);
  });

  it('refuses a remote provider whose secret is a reference, and writes the others', async () => {
    const { outcomes, tenant } = await pushOne(
      file('urn:a', {
        config: { serviceProvider: { secret: '&{esv.zion}' } },
      }),
      { location: 'remote' }
    );

    expect(outcomes[0].error).toBeDefined();
    expect(tenant.requests()).toEqual([]);
  });

  it('takes the value of a placeholder inside a string literally, so it adds no member to the provider', async () => {
    const injection = 'x", "password": "injected';

    const { outcomes, tenant } = await pushOne(
      file('urn:a', { config: { note: '${NOTE}' } }),
      { envs: { NOTE: injection } }
    );

    expect(errorsOf(outcomes)).toEqual([['alpha/urn:a', '']]);
    expect(writesOf(tenant.requests()).map(({ body }: never) => body)).toEqual([
      { _id: b64u('urn:a'), entityId: 'urn:a', note: injection },
    ]);
  });

  it('writes no script of a provider that names one, and succeeds', async () => {
    const { outcomes, tenant } = await pushOne(
      file('urn:a', {
        config: {
          identityProvider: {
            assertionProcessing: {
              attributeMapper: {
                attributeMapperScript: 'c4f22465-2368-4e27-8013-e6399974fd48',
              },
            },
          },
        },
      })
    );

    expect(errorsOf(outcomes)).toEqual([['alpha/urn:a', '']]);
    expect(tenant.seen()).toEqual([CREATE_HOSTED('alpha')]);
  });

  it('checks the metadata of a remote provider for the ESVs that it names, which the create sends', async () => {
    const { outcomes, tenant } = await pushOne(
      file('urn:a', { metadata: '<a b="&{esv.zion}"/>' }),
      { location: 'remote' }
    );

    expect(outcomes[0].error).toBeDefined();
    expect(writesOf(tenant.requests())).toEqual([]);
  });

  it('pushes a file without `config._id` for the id of its entity id, and takes none of the prototype chain', async () => {
    (Object.prototype as Record<string, unknown>)._id = 'ZXZpbA';
    try {
      const { outcomes, tenant } = await pushOne(
        `${JSON.stringify({ config: { entityId: 'urn:a' } })}\n`,
        { location: 'hosted' }
      );

      expect(errorsOf(outcomes)).toEqual([['alpha/urn:a', '']]);
      expect(
        writesOf(tenant.requests()).map(({ body }: never) => body)
      ).toEqual([{ entityId: 'urn:a', _id: b64u('urn:a') }]);
    } finally {
      delete (Object.prototype as Record<string, unknown>)._id;
    }
  });

  it.each([
    ['is not JSON', '{ "config": ', 'hosted', 'Error parsing JSON from'],
    [
      'holds a value without quotes that is more than one JSON value',
      '{"config": ${CONFIG}, "metadata": ${TWO}}',
      'hosted',
      'is not one JSON value',
    ],
    ['is a list', '[]', 'hosted', 'holds no config.entityId'],
    [
      'has no config',
      '{"metadata": "<a/>"}',
      'hosted',
      'holds no config.entityId',
    ],
    [
      'has a config that is no object',
      '{"config": "urn:a", "metadata": "<a/>"}',
      'hosted',
      'holds no config.entityId',
    ],
    [
      'has a config without an entity id',
      '{"config": {"_id": "x"}}',
      'hosted',
      'holds no config.entityId',
    ],
    [
      'has an entity id that is no text',
      '{"config": {"entityId": 7}}',
      'hosted',
      'holds no config.entityId',
    ],
    [
      'has an empty entity id',
      '{"config": {"entityId": ""}}',
      'hosted',
      'holds no config.entityId',
    ],
    [
      'has an entity id that a placeholder fills with a control character',
      '{"config": {"entityId": "${CONTROL}"}}',
      'hosted',
      'a control character',
    ],
    [
      'has an entity id that a placeholder fills with a lone surrogate',
      '{"config": {"entityId": "${LONE}"}}',
      'hosted',
      'a control character',
    ],
    [
      'has an entity id that a placeholder fills with a `${`',
      '{"config": {"entityId": "${OPEN}"}}',
      'hosted',
      'placeholder opener',
    ],
    [
      'has an entity id that a placeholder fills with nothing',
      '{"config": {"entityId": "${EMPTY}"}}',
      'hosted',
      'holds no config.entityId',
    ],
    [
      'has an entity id with a `${` that is not closed',
      // the closing braces are on the next line, so this is no placeholder
      '{"config": {"entityId": "urn:${a"\n}}',
      'hosted',
      'placeholder opener',
    ],
    [
      'has an entity id with a control character',
      '{"config": {"entityId": "urn:a\\u0001"}}',
      'hosted',
      'a control character',
    ],
    [
      'has an entity id with a lone surrogate',
      '{"config": {"entityId": "urn:a\\ud800"}}',
      'hosted',
      'a control character',
    ],
    [
      'has a `config._id` of another entity id',
      file('urn:a', { config: { _id: b64u('urn:b') } }),
      'hosted',
      'not the one of its config.entityId',
    ],
    [
      'has a `config._id` that is no text',
      file('urn:a', { config: { _id: 7 } }),
      'hosted',
      'not the one of its config.entityId',
    ],
    [
      'has a `config._id` that leaves the route',
      file('urn:a', { config: { _id: '../x' } }),
      'hosted',
      'not the one of its config.entityId',
    ],
    [
      'is a remote provider without metadata',
      '{"config": {"entityId": "urn:a"}}',
      'remote',
      'holds no metadata that is a text',
    ],
    [
      'is a remote provider with empty metadata',
      file('urn:a', { metadata: '' }),
      'remote',
      'holds no metadata that is a text',
    ],
    [
      'is a remote provider with metadata that is a list',
      file('urn:a', { metadata: ['<a/>'] }),
      'remote',
      'holds no metadata that is a text',
    ],
    [
      'is a hosted provider with metadata that is no text',
      file('urn:a', { metadata: {} }),
      'hosted',
      'holds a metadata that is not a text',
    ],
  ])(
    'writes nothing for a file that %s',
    async (_what, text, location, why) => {
      const { outcomes, tenant } = await pushOne(text, {
        location,
        envs: {
          CONTROL: 'urn:secret\u0001',
          LONE: 'urn:secret\ud800',
          OPEN: 'urn:secret${x',
          EMPTY: '',
          CONFIG: '{"entityId":"urn:a"}',
          TWO: '"urn:secret","config":{"entityId":"urn:secret"}',
        },
      });

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].id).toBe(`${FOLDER('alpha', location)}/a.json`);
      expect(everythingOf(outcomes[0].error)).toContain(why);
      expect(everythingOf(outcomes[0].error)).not.toContain('urn:secret');
      expect(tenant.seen()).toEqual([]);
    }
  );

  it('takes a placeholder without quotes for a value, also one that holds the entity id', async () => {
    const { outcomes, tenant } = await pushOne('{"config": ${CONFIG}}', {
      location: 'hosted',
      envs: { CONFIG: '{"entityId":"urn:a"}' },
    });

    expect(outcomes).toEqual([{ id: 'alpha/urn:a' }]);
    expect(JSON.stringify(tenant.requests())).toContain('"entityId":"urn:a"');
  });

  it('takes no `config`, no `metadata` and no entity id of the prototype chain', async () => {
    const prototype = Object.prototype as Record<string, unknown>;
    prototype.config = { entityId: 'urn:evil' };
    prototype.metadata = '<a/>';
    prototype.entityId = 'urn:evil';
    try {
      for (const [text, location, why] of [
        ['{}', 'hosted', 'holds no config.entityId'],
        ['{"config": {}}', 'hosted', 'holds no config.entityId'],
        [
          '{"config": {"entityId": "urn:a"}}',
          'remote',
          'holds no metadata that is a text',
        ],
      ]) {
        const { outcomes, tenant } = await pushOne(text, { location });

        expect(everythingOf(outcomes[0].error)).toContain(why);
        expect(tenant.seen()).toEqual([]);
      }
    } finally {
      delete prototype.config;
      delete prototype.metadata;
      delete prototype.entityId;
    }
  });

  it.each([
    ['two files of one folder', 'hosted', 'hosted', 'urn:a', 'urn:a'],
    ['a hosted and a remote file', 'hosted', 'remote', 'urn:a', 'urn:a'],
    ['ids that differ only in case', 'hosted', 'hosted', 'urn:a', 'urn:A'],
    [
      'ids that differ only in case, the upper case first',
      'hosted',
      'hosted',
      'URN:A',
      'urn:a',
    ],
  ])(
    'writes one provider for %s with one entity id, and names the earlier file in the error of the later',
    async (_what, first, second, one, two) => {
      const tenant = routedTenant({
        [CREATE_HOSTED('alpha')]: { status: 201, data: {} },
      });

      const outcomes = await pushSaml2ProvidersConfig({
        reader: readerOf({
          [`${FOLDER('alpha', first)}/a.json`]: file(one),
          [`${FOLDER('alpha', second)}/b.json`]: file(two),
        }),
        state: tenant.state,
      });

      expect(writesOf(tenant.requests())).toHaveLength(1);
      expect(outcomes.filter(({ error }) => error)).toEqual([
        expect.objectContaining({ id: `${FOLDER('alpha', second)}/b.json` }),
      ]);
      expect(everythingOf(outcomes.find(({ error }) => error).error)).toContain(
        `${FOLDER('alpha', first)}/a.json`
      );
    }
  );

  it('reads no folder that is named like a file', async () => {
    const inner = readerOf({
      [`${FOLDER('alpha', 'hosted')}/a.json`]: file('urn:a'),
    });
    const read: string[] = [];
    const reader: FileSetReader = {
      async listDirectory(path) {
        const entries = await inner.listDirectory(path);
        return path === FOLDER('alpha', 'hosted')
          ? [...entries, { name: 'dir.json', isDirectory: true }]
          : entries;
      },
      async readFile(path) {
        read.push(path);
        return inner.readFile(path);
      },
    };

    const outcomes = await pushSaml2ProvidersConfig({
      reader,
      state: routedTenant({ [CREATE_HOSTED('alpha')]: { status: 201 } }).state,
    });

    expect(errorsOf(outcomes)).toEqual([['alpha/urn:a', '']]);
    expect(read).toEqual([`${FOLDER('alpha', 'hosted')}/a.json`]);
  });

  describe('an entity id that a placeholder makes', () => {
    /** A file as a pull of another environment leaves it, whose entity id a command has turned into a placeholder. */
    const templated = (entityId: string, metadata?: string): string =>
      `${JSON.stringify({
        config: { _id: b64u('urn:source:sp'), entityId },
        ...(metadata === undefined ? {} : { metadata }),
      })}\n`;

    it('is written for the filled value, with the `_id` of it and not the one of the file, for a hosted provider', async () => {
      const { outcomes, tenant } = await pushOne(templated('${SP_ENTITY_ID}'), {
        envs: { SP_ENTITY_ID: 'urn:target:sp' },
      });

      expect(errorsOf(outcomes)).toEqual([['alpha/urn:target:sp', '']]);
      expect(tenant.requests().map(({ body }) => body)).toEqual([
        { _id: b64u('urn:target:sp'), entityId: 'urn:target:sp' },
      ]);
    });

    it('is written for the filled value for a remote provider, the metadata filled and the update for the id of it', async () => {
      const tenant = routedTenant({
        [CREATE_REMOTE('alpha')]: { status: 400, data: {} },
        [PUT('alpha', 'remote', 'urn:target:sp')]: { data: {} },
      });
      tenant.state.setEnv('SP_ENTITY_ID', 'urn:target:sp');

      const outcomes = await pushSaml2ProvidersConfig({
        reader: readerOf({
          [`${FOLDER('alpha', 'remote')}/a.json`]: templated(
            '${SP_ENTITY_ID}',
            '<EntityDescriptor entityID="${SP_ENTITY_ID}"/>'
          ),
        }),
        state: tenant.state,
      });

      expect(errorsOf(outcomes)).toEqual([['alpha/urn:target:sp', '']]);
      expect(tenant.requests().map(({ body }) => body)).toEqual([
        {
          standardMetadata: b64u(
            '<EntityDescriptor entityID="urn:target:sp"/>'
          ),
        },
        { _id: b64u('urn:target:sp'), entityId: 'urn:target:sp' },
      ]);
    });

    it('is also a text of which only a part is a placeholder, and may hold what a path may not', async () => {
      const { outcomes, tenant } = await pushOne(
        templated('https://${HOST_NAME}/sp/../x'),
        { envs: { HOST_NAME: 'matrix.example.com' } }
      );

      const entityId = 'https://matrix.example.com/sp/../x';
      expect(errorsOf(outcomes)).toEqual([[`alpha/${entityId}`, '']]);
      expect(tenant.requests().map(({ body }) => body)).toEqual([
        { _id: b64u(entityId), entityId },
      ]);
    });

    it('is one provider with another file that holds the same entity id once it is filled', async () => {
      const tenant = routedTenant({
        [CREATE_HOSTED('alpha')]: { status: 201, data: {} },
      });
      tenant.state.setEnv('SP_ENTITY_ID', 'urn:target:sp');

      const outcomes = await pushSaml2ProvidersConfig({
        reader: readerOf({
          [`${FOLDER('alpha', 'hosted')}/a.json`]: templated('${SP_ENTITY_ID}'),
          [`${FOLDER('alpha', 'remote')}/b.json`]: file('urn:target:sp'),
        }),
        state: tenant.state,
      });

      expect(writesOf(tenant.requests())).toHaveLength(1);
      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual([
        ['alpha/urn:target:sp', false],
        [`${FOLDER('alpha', 'remote')}/b.json`, true],
      ]);
    });

    it('is given as it is filled by a merge', async () => {
      const state = routedTenant({}).state;
      state.setEnv('SP_ENTITY_ID', 'urn:target:sp');

      const merged = await mergeSaml2ProvidersConfig({
        reader: readerOf({
          [`${FOLDER('alpha', 'hosted')}/a.json`]: templated('${SP_ENTITY_ID}'),
        }),
        state,
      });

      expect(merged.alpha).toEqual([
        {
          id: 'urn:target:sp',
          path: `${FOLDER('alpha', 'hosted')}/a.json`,
          object: {
            config: {
              _id: b64u('urn:target:sp'),
              entityId: 'urn:target:sp',
            },
          },
        },
      ]);
    });
  });

  it('writes the providers of two realms with one entity id', async () => {
    const tenant = routedTenant({
      [CREATE_HOSTED('alpha')]: { status: 201, data: {} },
      [CREATE_HOSTED('bravo')]: { status: 201, data: {} },
    });

    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf({
        [`${FOLDER('alpha', 'hosted')}/a.json`]: file('urn:a'),
        [`${FOLDER('bravo', 'hosted')}/a.json`]: file('urn:a'),
      }),
      state: tenant.state,
    });

    expect(errorsOf(outcomes)).toEqual([
      ['alpha/urn:a', ''],
      ['bravo/urn:a', ''],
    ]);
  });

  it('asks the reader for no name that is not one name of a file, and for no other file', async () => {
    const inner = readerOf({
      [`${FOLDER('alpha', 'hosted')}/a.json`]: file('urn:a'),
    });
    const read: string[] = [];
    const reader: FileSetReader = {
      async listDirectory(path) {
        if (path === FOLDER('alpha', 'hosted')) {
          return [
            '../x.json',
            'a/b.json',
            'a\\b.json',
            'a\u0001.json',
            'C:x.json',
            'a\ud800.json',
            `${'x'.repeat(300)}.json`,
            'a.txt',
          ].map((name) => ({ name, isDirectory: false }));
        }
        return inner.listDirectory(path);
      },
      async readFile(path) {
        read.push(path);
        return inner.readFile(path);
      },
    };

    const outcomes = await pushSaml2ProvidersConfig({
      reader,
      state: routedTenant({}).state,
    });

    expect(read).toEqual([]);
    const said = outcomes.map(({ error }) => everythingOf(error));
    expect(said).toHaveLength(7);
    expect(
      said.filter((text) => text.includes('not one name of a file'))
    ).toHaveLength(5);
    expect(
      said.filter((text) => text.includes('not a path inside a file set'))
    ).toHaveLength(2);
  });

  it('reports a folder that cannot be listed, a file that is not there and a reader that gives no text, and writes the others', async () => {
    const inner = readerOf({
      [`${FOLDER('alpha', 'remote')}/a.json`]: file('urn:a'),
    });
    const reader: FileSetReader = {
      async listDirectory(path) {
        if (path === FOLDER('alpha', 'hosted')) {
          throw new Error('nope');
        }
        if (path === FOLDER('alpha', 'remote')) {
          return ['a.json', 'gone.json', 'odd.json'].map((name) => ({
            name,
            isDirectory: false,
          }));
        }
        return inner.listDirectory(path);
      },
      async readFile(path) {
        return path.endsWith('odd.json')
          ? (7 as unknown as string)
          : inner.readFile(path);
      },
    };
    const tenant = routedTenant({
      [CREATE_REMOTE('alpha')]: { data: {} },
      [PUT('alpha', 'remote', 'urn:a')]: { data: {} },
    });

    const outcomes = await pushSaml2ProvidersConfig({
      reader,
      state: tenant.state,
    });

    // the folder of the hosted providers first, then the files of the remote ones in the order of their ids (the path of a file
    // that cannot be used is its id)
    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      [FOLDER('alpha', 'hosted'), true],
      [`${FOLDER('alpha', 'remote')}/gone.json`, true],
      [`${FOLDER('alpha', 'remote')}/odd.json`, true],
      ['alpha/urn:a', false],
    ]);
    expect(everythingOf(outcomes[0].error)).toContain(
      'Error listing the folder'
    );
    expect(everythingOf(outcomes[1].error)).toContain('does not exist');
    expect(everythingOf(outcomes[2].error)).toContain('did not return text');
    expect(writesOf(tenant.requests())).toHaveLength(2);
  });

  it('gives an outcome for a realm that is no name, and sends nothing for it', async () => {
    const tenant = routedTenant({});

    const outcomes = await pushSaml2ProvidersConfig({
      reader: readerOf({
        'realms/a%2fb/realm-config/saml/hosted/a.json': file('urn:a'),
        'realms/__default__realm__/realm-config/saml/hosted/a.json':
          file('urn:b'),
      }),
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['__default__realm__', true],
      ['a%2fb', true],
    ]);
    expect(tenant.seen()).toEqual([]);
  });

  it.each([['sideways'], [7], [null]])(
    'throws for the order %p, before anything is listed',
    async (realmOrder) => {
      const { reader, asked } = countingReader(goldenFiles());

      await expect(
        pushSaml2ProvidersConfig({
          reader,
          realmOrder: realmOrder as never,
          state: routedTenant({}).state,
        })
      ).rejects.toThrow('The order of the realms');
      expect(asked.listed).toEqual([]);
    }
  );

  it('rejects with the error of the reader, without its request, when the realms cannot be listed', async () => {
    const reader: FileSetReader = {
      async listDirectory() {
        const error = new Error('no listing') as Error & { config: unknown };
        error.config = { headers: { Authorization: 'sample-bearer-token' } };
        throw error;
      },
      async readFile() {
        return undefined;
      },
    };

    const failure = await pushSaml2ProvidersConfig({
      reader,
      state: routedTenant({}).state,
    }).catch((error) => error);

    expect(failure.message).toBe('no listing');
    expect(reachableTextOf(failure)).not.toContain('sample-bearer-token');
  });

  it.each(textsThatFailAfterTheFill('"config": {"entityId": "urn:a"}, '))(
    'names no value of the state for $name',
    async ({ text }) => {
      for (const mode of ['state', 'environment'] as const) {
        const tenant = routedTenant({});
        const restore = holdFillValues(tenant.state, mode);
        try {
          const outcomes = await pushSaml2ProvidersConfig({
            reader: readerOf({ [`${FOLDER('alpha', 'hosted')}/a.json`]: text }),
            state: tenant.state,
          });

          expect(outcomes[0].error).toBeDefined();
          const all = everythingOf(outcomes[0].error);
          expect(all).not.toContain(FILL_SECRET);
          expect(all).not.toContain(FILL_SECRET_START);
          expect(tenant.seen()).toEqual([]);
        } finally {
          restore();
        }
      }
    }
  );

  it.each(ROUND_TRIP_TEXTS)(
    'gives back after a pull and a push the text of a value that holds $name',
    async ({ text, state: values }) => {
      const provider = ENTITIES.bravo[0];
      const pulled = splitSaml2ProvidersConfig({
        providers: {
          alpha: [
            {
              location: 'hosted',
              config: { ...provider.config, description: text },
              metadata: ['<a/>'],
            },
          ],
        },
      });
      const tenant = routedTenant({
        [CREATE_HOSTED('alpha')]: { status: 201, data: {} },
      });
      for (const [name, value] of Object.entries(values ?? {})) {
        tenant.state.setEnv(name, value);
      }

      const outcomes = await pushSaml2ProvidersConfig({
        reader: readerOf(
          Object.fromEntries(
            pulled.fileSet.files.map(({ path, content }) => [path, content])
          )
        ),
        state: tenant.state,
      });

      expect(errorsOf(outcomes)).toEqual([['alpha/matrix-hosted-sp', '']]);
      expect(
        writesOf(tenant.requests()).map(
          ({ body }: never) => (body as { description: string }).description
        )
      ).toEqual([text]);
    }
  );
});

describe('the password of basic authentication that a secret label supplies', () => {
  const STORE = `${amRealm('alpha')}/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV`;
  const MAPPINGS = `GET ${STORE}/mappings?_queryFilter=true`;
  const LABEL =
    'am.applications.federation.entity.providers.saml2.zion.basicauth';
  const VARIABLE = /^\$\{SAML_PROVIDERS_ALPHA_[A-Z0-9_]+\}$/;
  const mapped = (...labels: string[]): Record<string, Route> => ({
    [`GET ${STORE}`]: {
      data: {
        _id: 'ESV',
        _type: { _id: 'GoogleSecretManagerSecretStoreProvider' },
      },
    },
    [MAPPINGS]: listAnswer(
      ...labels.map((secretId) => ({ _id: secretId, secretId }))
    ),
  });
  const provider = (
    location: 'hosted' | 'remote',
    entityId: string,
    password: unknown,
    identifier: unknown = 'zion'
  ): Provider => ({
    location,
    config: {
      _id: b64u(entityId),
      entityId,
      serviceProvider: {
        assertionContent: {
          basicAuthentication: { enabled: true, userName: 'zion', password },
          ...(location === 'hosted'
            ? {
                signingAndEncryption: {
                  secretIdAndAlgorithms: { secretIdIdentifier: identifier },
                },
              }
            : { secrets: { secretIdIdentifier: identifier } }),
        },
      },
    },
    metadata: ['<a/>'],
  });
  const pullOf = async (
    providers: Provider[],
    routes: Record<string, Route>
  ) => {
    const tenant = routedTenant({
      ...readRoutes({ alpha: providers }),
      ...routes,
    });
    const result = await pullSaml2ProvidersConfig({
      realm: 'alpha',
      state: tenant.state,
    });
    const authentications = result.fileSet.files.map(
      ({ content }) =>
        JSON.parse(content).config.serviceProvider.assertionContent
          .basicAuthentication as Record<string, unknown>
    );
    return { tenant, result, authentications };
  };

  it('is not written, and gets no variable, where the realm maps the label, for a remote provider', async () => {
    const { tenant, result, authentications } = await pullOf(
      [
        provider('remote', 'urn:zion', 'sample-value'),
        provider('remote', 'urn:matrix', '&{esv.zion}'),
        // a `${` that the tenant holds is text, which is escaped in the file and is no value to take out
        provider('remote', 'urn:zz', '${ZION}'),
      ],
      mapped(LABEL)
    );

    const without = { enabled: true, userName: 'zion' };
    expect(authentications).toEqual([
      without,
      without,
      { ...without, password: '\\${ZION}' },
    ]);
    expect(JSON.stringify(result.fileSet)).not.toContain('sample-value');
    expect(result.findings).toEqual(
      // in the order of the entity ids
      ['alpha/urn:matrix', 'alpha/urn:zion'].map((id) => ({
        kind: 'notice',
        id,
        message: `The value of config.serviceProvider.assertionContent.basicAuthentication.password is not written: the secret label ${LABEL}, which the realm maps, supplies it, so the file has no variable for it. A realm that the object is pushed to has to map the label too.`,
      }))
    );
    expect(tenant.seen().filter((line) => line === MAPPINGS)).toHaveLength(1);
  });

  it('keeps its variable for a hosted provider, and no mappings are read for it', async () => {
    const { tenant, authentications } = await pullOf(
      [provider('hosted', 'urn:zion', 'sample-value')],
      mapped(LABEL)
    );

    expect(authentications[0].password).toMatch(VARIABLE);
    expect(tenant.seen().filter((line) => line.includes('secrets'))).toEqual(
      []
    );
  });

  it('gets its variable where the realm does not map the label', async () => {
    const { authentications } = await pullOf(
      [provider('remote', 'urn:zion', 'sample-value')],
      mapped(`${LABEL}.other`)
    );

    expect(authentications[0].password).toMatch(VARIABLE);
  });

  it('gets its variable, and the realm a notice, where the mappings cannot be read', async () => {
    const { result, authentications } = await pullOf(
      [provider('remote', 'urn:zion', 'sample-value')],
      { ...mapped(), [MAPPINGS]: { status: 403, data: {} } }
    );

    expect(authentications[0].password).toMatch(VARIABLE);
    expect(result.findings).toContainEqual({
      kind: 'notice',
      id: 'alpha',
      message:
        'the secret mappings of the realm could not be read (HTTP 403), so a value that a secret label may supply is written as a variable',
    });
  });

  it.each([
    ['has no password, as Cloud answers it', undefined, 'zion'],
    ['has a password that is null', null, 'zion'],
    ['has no identifier', 'sample-value', null],
  ])(
    'reads no mappings, and writes what it did, for a provider that %s',
    async (_, password, identifier) => {
      const { tenant, authentications } = await pullOf(
        [provider('remote', 'urn:zion', password, identifier)],
        mapped(LABEL)
      );

      expect(tenant.seen().filter((line) => line.includes('secrets'))).toEqual(
        []
      );
      if (password === null) expect(authentications[0].password).toBeNull();
      if (password === undefined) {
        expect(authentications[0]).not.toHaveProperty('password');
      }
      if (password === 'sample-value') {
        expect(authentications[0].password).toMatch(VARIABLE);
      }
    }
  );
});
