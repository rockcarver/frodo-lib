/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetPushes.connectorSideEsvGuard
 *
 * What the pushes of the connector definitions, the remote proxies and the connector mappings do with an object that names an ESV
 * placeholder, `&{esv.<name>}` with no default, for an ESV that the tenant does not hold: the object is refused before it is
 * written (its outcome has the error with the code `ESV_PLACEHOLDER_UNRESOLVED`, or `ESV_PLACEHOLDER_UNVERIFIED` when the ESVs
 * cannot be read), and nothing writes it.
 *
 * The three types have these writes, and each one is checked:
 * - a connector definition (`PUT config/provisioner.openicf/<name>`) and a remote proxy (`PUT config/external.idm/<name>`): the
 *   engine of the lists checks the object before it calls the write; the rows of `FileSetPushes.esvGuard.unit.test.ts` hold the
 *   behaviour of both for every case of the guard;
 * - a legacy mapping (`GET` and `PUT config/sync`, the entry in the stored configuration): the engine of the folders checks the
 *   mapping before it calls the write; a row of `FileSetPushes.esvGuard.unit.test.ts`, and here the mappings that hold a script;
 * - a new mapping (`PUT config/mapping/<name>`): the engine of the folders as well; tested here;
 * - the replacement of the `sync` configuration (`replaceAll`, one `PUT config/sync` for all the mappings): the push asks for the
 *   ESVs of each mapping itself, and sends nothing when one of them is refused, so the others have the outcome that nothing was
 *   sent; tested here, with every case of the guard.
 *
 * A file that a pull wrote is pushed back: the references that the pull made for a secret (`&{esv.connector.zion.password}`) are
 * placeholders, and the push of the file is refused, and nothing is written, when the tenant does not hold the ESV, and is written
 * when it does.
 *
 * Unit test: made-up files, a made-up tenant, no recordings. The names are made up, and so is the ESV, `esv.example.name`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { routedTenant, type RoutedTenant } from '../test/utils/AgentFamilyKit';
import {
  chainOf,
  everythingOf,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { type VirtualFileSet } from '../utils/FileSetUtils';
import {
  pullConnectorDefinitionsConfig,
  pushConnectorDefinitionsConfig,
} from './ConnectorOps';
import { FrodoError } from './FrodoError';
import {
  pullConnectorMappingsConfig,
  pushConnectorMappingsConfig,
} from './MappingOps';
import { type PushOutcome } from './OpsTypes';
import {
  pullRemoteProxiesConfig,
  pushRemoteProxiesConfig,
} from './RemoteProxyOps';

afterEach(restoreAdapter);

/** The scope of the token: the one that writes the configuration, and the one that reads the ESVs. */
const SCOPE = 'fr:am:* fr:idm:* fr:idc:esv:read';
const SCOPE_WITHOUT_ESV = 'fr:am:* fr:idm:*';

const MISSING = '&{esv.example.name}';
const OTHER_MISSING = '&{esv.other.name}';
const REFUSAL =
  'Configuration names an ESV that does not exist in this tenant: &{esv.example.name} (id esv-example-name).';
const OTHER_REFUSAL =
  'Configuration names an ESV that does not exist in this tenant: &{esv.other.name} (id esv-other-name).';
const NOTHING_SENT =
  'Nothing was sent: the sync configuration is replaced only when every folder of the file set can be used, and another one cannot.';

/** A placeholder whose name the file builds by filling: the part is a value of the state. */
const BUILT = '&{esv.${ESV_PART}}';
/** The value that fills it, which looks like a token: it must be shown nowhere. */
const VALUE = 'ghp_Abc123DefSecretValue-9.x';
/** The same without the hyphen, which makes the name one that an ESV can have. */
const VALUE_WITHOUT_HYPHEN = 'ghp_Abc123DefSecretValue9.x';
const BUILT_MISSING =
  "Configuration names an ESV through a value that is filled in or written in a form that is not plain text, and that ESV is not found in this tenant (the documented name has a '.' for each '-' of the id).";
const BUILT_UNVERIFIED =
  'Configuration names an ESV placeholder through a value that is filled in or written in a form that is not plain text, but the ESVs of this tenant cannot be read (scope fr:idc:esv:read not granted), so it is not verified.';

const echo = (request: { body: unknown }) => ({ data: request.body });

/** The answer of a list of the ESV api. */
const page = (ids: string[]) => ({
  result: ids.map((id) => ({
    _id: id,
    loaded: true,
    useInPlaceholders: true,
    value: 'a-value-that-must-stay-out-of-every-message',
  })),
  resultCount: ids.length,
  pagedResultsCookie: null,
  totalPagedResultsPolicy: 'NONE',
  totalPagedResults: -1,
  remainingPagedResults: -1,
});

/**
 * A tenant that holds the variables given, keeps the `sync` configuration that it is given, and answers every write by what it was
 * sent.
 * @param {string[]} variables the ids of the variables that the tenant holds
 * @param {string} scope the scope of the token
 * @returns {RoutedTenant} the tenant
 */
function tenantWith(
  variables: string[] = [],
  scope: string = SCOPE
): RoutedTenant {
  return routedTenant(
    {
      'GET /environment/variables': { data: page(variables) },
      'GET /environment/secrets': { data: page([]) },
      'GET /openidm/config/sync': { data: { _id: 'sync', mappings: [] } },
      'PUT *': echo,
    },
    { scope }
  );
}

/** The requests that asked for the ESVs. */
const esvReads = (tenant: RoutedTenant) =>
  tenant
    .requests()
    .filter(
      ({ method, path }) =>
        method === 'GET' && /^\/environment\/(variables|secrets)/.test(path)
    );

/** The requests that write. */
const writes = (tenant: RoutedTenant) =>
  tenant
    .requests()
    .filter(({ method }) =>
      ['PUT', 'PATCH', 'DELETE', 'POST'].includes(method)
    );

/**
 * Listen to what the state of a tenant prints, debugs and says in verbose mode.
 * @param {RoutedTenant} tenant the tenant
 * @returns {string[]} the texts, as they come
 */
function listen(tenant: RoutedTenant): string[] {
  const heard: string[] = [];
  tenant.state.setPrintHandler((message) => heard.push(String(message)));
  tenant.state.setDebugHandler((message) => heard.push(String(message)));
  tenant.state.setVerboseHandler((message) => heard.push(String(message)));
  return heard;
}

/** Everything that a caller or a log can see of a push: what it gave back, and what the state printed or debugged. */
const shown = (outcomes: PushOutcome[], heard: string[]) =>
  [
    reachableTextOf(outcomes),
    ...outcomes
      .filter(({ error }) => error)
      .map(({ error }) => everythingOf(error)),
    ...heard,
  ].join('\n');

/** The error of the guard in the outcome of an object: the error of the chain that has a code of the ESV check, if there is one. */
const guardErrorOf = (outcome: PushOutcome): FrodoError | undefined =>
  chainOf(outcome.error).find(
    (error) =>
      error instanceof FrodoError &&
      (error.code === 'ESV_PLACEHOLDER_UNRESOLVED' ||
        error.code === 'ESV_PLACEHOLDER_UNVERIFIED')
  ) as FrodoError | undefined;

/** The files of a file set, by path. */
const filesOf = (fileSet: VirtualFileSet): Record<string, string> =>
  Object.fromEntries(fileSet.files.map(({ path, content }) => [path, content]));

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const FOLDER = 'sync/mappings';

/** The files of a legacy mapping (no `_id`), with the members given, and the text of the scripts of the members that are named. */
const legacy = (
  name: string,
  members: Record<string, unknown> = {},
  scripts: Record<string, string> = {}
): Record<string, string> => ({
  [`${FOLDER}/${name}/${name}.json`]: json({
    name,
    source: 'managed/alpha_user',
    target: 'system/zion/account',
    ...Object.fromEntries(
      Object.keys(scripts).map((member) => [
        member,
        { type: 'text/javascript', file: `${name}.${member}.js` },
      ])
    ),
    ...members,
  }),
  ...Object.fromEntries(
    Object.entries(scripts).map(([member, text]) => [
      `${FOLDER}/${name}/${name}.${member}.js`,
      text,
    ])
  ),
});

/** The files of a new mapping (a configuration of its own). */
const added = (
  name: string,
  members: Record<string, unknown> = {}
): Record<string, string> =>
  legacy(name, { _id: `mapping/${name}`, ...members });

/** The outcomes that have an error. */
const refused = (outcomes: PushOutcome[]) =>
  outcomes.filter(({ error }) => error);

/** The messages of the error of an outcome and of everything that it holds, in one text. */
const sayings = (outcome: PushOutcome) =>
  chainOf(outcome.error)
    .map((error) => (error as Error).message)
    .join(' | ');

describe('the push of a new mapping (PUT config/mapping/<name>)', () => {
  it('refuses a mapping that names an ESV that the tenant does not hold: the error is its outcome, nothing is written, and the lists were read once', async () => {
    const tenant = tenantWith();

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf(added('a', { note: MISSING })),
      state: tenant.state,
    });

    expect(refused(outcomes)).toHaveLength(1);
    expect(guardErrorOf(outcomes[0])?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(guardErrorOf(outcomes[0])?.message).toBe(REFUSAL);
    expect(writes(tenant)).toEqual([]);
    expect(esvReads(tenant).map(({ path }) => path)).toEqual([
      '/environment/variables',
      '/environment/secrets',
    ]);
  });

  it('writes the mapping when the tenant holds the ESV, with one request', async () => {
    const tenant = tenantWith(['esv-example-name']);

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf(added('a', { note: MISSING })),
      state: tenant.state,
    });

    expect(refused(outcomes)).toEqual([]);
    expect(
      writes(tenant).map(({ method, path }) => `${method} ${path}`)
    ).toEqual(['PUT /openidm/config/mapping/a']);
  });

  it('refuses a name that a placeholder of the file builds with a sentence that names nothing of the object, and the value is shown nowhere', async () => {
    const tenant = tenantWith();
    tenant.state.setEnv('ESV_PART', VALUE);
    const heard = listen(tenant);

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf(added('a', { note: BUILT })),
      state: tenant.state,
    });

    expect(guardErrorOf(outcomes[0])?.message).toBe(BUILT_MISSING);
    expect(writes(tenant)).toEqual([]);
    expect(shown(outcomes, heard)).not.toContain('ghp_Abc123DefSecretValue');
    expect(shown(outcomes, heard)).not.toContain(VALUE);
  });
});

describe('the push of the mappings that hold a script in a file', () => {
  const script = { onCreate: `target.token = '${MISSING}';\n` };

  it('refuses a legacy mapping whose script names an ESV that the tenant does not hold, and the name is told because the file wrote it', async () => {
    const tenant = tenantWith();

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf(legacy('a', {}, script)),
      state: tenant.state,
    });

    expect(guardErrorOf(outcomes[0])?.message).toBe(REFUSAL);
    expect(writes(tenant)).toEqual([]);
  });

  it('writes it when the tenant holds the ESV', async () => {
    const tenant = tenantWith(['esv-example-name']);

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf(legacy('a', {}, script)),
      state: tenant.state,
    });

    expect(refused(outcomes)).toEqual([]);
    expect(writes(tenant)).toHaveLength(1);
  });

  it('refuses it in the replacement of the sync configuration as well, and sends nothing', async () => {
    const tenant = tenantWith();

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf({ ...legacy('a', {}, script), ...legacy('b') }),
      replaceAll: true,
      state: tenant.state,
    });

    expect(guardErrorOf(outcomes[0])?.message).toBe(REFUSAL);
    expect(sayings(outcomes[1])).toContain(NOTHING_SENT);
    expect(writes(tenant)).toEqual([]);
  });
});

describe('the replacement of the sync configuration (replaceAll, one PUT config/sync for all the mappings)', () => {
  const push = (tenant: RoutedTenant, files: Record<string, string>) =>
    pushConnectorMappingsConfig({
      reader: readerOf(files),
      replaceAll: true,
      state: tenant.state,
    });

  it('refuses the mapping that names an ESV that the tenant does not hold: its outcome has the error, the other has that nothing was sent, no PUT is sent, and the lists are read once', async () => {
    const tenant = tenantWith();

    const outcomes = await push(tenant, {
      ...legacy('a', { note: MISSING }),
      ...legacy('b', { note: 'no reference' }),
    });

    expect(outcomes.map(({ id }) => id)).toEqual(['a', 'b']);
    expect(guardErrorOf(outcomes[0])?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(guardErrorOf(outcomes[0])?.message).toBe(REFUSAL);
    expect(guardErrorOf(outcomes[1])).toBeUndefined();
    expect(sayings(outcomes[1])).toContain(NOTHING_SENT);
    expect(writes(tenant)).toEqual([]);
    expect(esvReads(tenant)).toHaveLength(2);
  });

  it('refuses each mapping that names a missing ESV with its own sentence, and sends nothing', async () => {
    const tenant = tenantWith();

    const outcomes = await push(tenant, {
      ...legacy('a', { note: MISSING }),
      ...legacy('b', { note: OTHER_MISSING }),
      ...legacy('c'),
    });

    expect(guardErrorOf(outcomes[0])?.message).toBe(REFUSAL);
    expect(guardErrorOf(outcomes[1])?.message).toBe(OTHER_REFUSAL);
    expect(sayings(outcomes[2])).toContain(NOTHING_SENT);
    expect(writes(tenant)).toEqual([]);
    expect(esvReads(tenant)).toHaveLength(2);
  });

  it('sends the one PUT of every mapping when the tenant holds the ESV, after one read of each list', async () => {
    const tenant = tenantWith(['esv-example-name']);

    const outcomes = await push(tenant, {
      ...legacy('a', { note: MISSING }),
      ...legacy('b'),
    });

    expect(refused(outcomes)).toEqual([]);
    expect(writes(tenant)).toHaveLength(1);
    expect(writes(tenant)[0]).toMatchObject({
      method: 'PUT',
      path: '/openidm/config/sync',
    });
    const body = writes(tenant)[0].body as { mappings: { name: string }[] };
    expect(body.mappings.map(({ name }) => name)).toEqual(['a', 'b']);
    expect(esvReads(tenant)).toHaveLength(2);
  });

  it('sends no request for the ESVs when no mapping names one, one that has a default or one of another namespace', async () => {
    const tenant = tenantWith();

    const outcomes = await push(tenant, {
      ...legacy('a', { note: 'no reference' }),
      ...legacy('b', {
        note: '&{esv.example.name|fallback} &{rs.client.secret|password} esv.example.name',
      }),
    });

    expect(refused(outcomes)).toEqual([]);
    expect(writes(tenant)).toHaveLength(1);
    expect(esvReads(tenant)).toEqual([]);
  });

  it('refuses a reference in the name of a member as it refuses one in a value', async () => {
    const tenant = tenantWith();

    const outcomes = await push(tenant, legacy('a', { [MISSING]: 'x' }));

    expect(guardErrorOf(outcomes[0])?.message).toBe(REFUSAL);
    expect(writes(tenant)).toEqual([]);
  });

  it('writes what it is given when the state allows an unresolved placeholder, and asks for no ESV', async () => {
    const tenant = tenantWith();
    tenant.state.setAllowUnresolvedEsvPlaceholders(true);

    const outcomes = await push(tenant, legacy('a', { note: MISSING }));

    expect(refused(outcomes)).toEqual([]);
    expect(writes(tenant)).toHaveLength(1);
    expect(esvReads(tenant)).toEqual([]);
  });

  it('refuses as not verified, with no request for the ESVs and none that writes, when the token lacks the scope that reads them', async () => {
    const tenant = tenantWith([], SCOPE_WITHOUT_ESV);

    const outcomes = await push(tenant, legacy('a', { note: MISSING }));

    expect(guardErrorOf(outcomes[0])?.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(esvReads(tenant)).toEqual([]);
    expect(writes(tenant)).toEqual([]);
  });

  it('refuses as not verified when the lists fail, and nothing reachable holds the request that failed: no token, no header', async () => {
    const tenant = tenantWith();
    tenant.route({
      'GET /environment/variables': {
        status: 503,
        data: { code: 503, message: 'down' },
      },
      'GET /environment/secrets': {
        status: 503,
        data: { code: 503, message: 'down' },
      },
    });

    const outcomes = await push(tenant, {
      ...legacy('a', { note: MISSING }),
      ...legacy('b'),
    });

    const guard = guardErrorOf(outcomes[0]);
    expect(guard?.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    // the error of the failed read is nested in it, and its status is still there
    expect(
      chainOf(guard).some(
        (cause) =>
          (cause as { response?: { status?: number } }).response?.status === 503
      )
    ).toBe(true);
    const text = reachableTextOf(outcomes);
    expect(text).not.toContain('sample-bearer-token');
    expect(text).not.toContain('Bearer ');
    expect(writes(tenant)).toEqual([]);
  });

  describe('a reference that a placeholder of the file builds', () => {
    const built = (members: Record<string, unknown> = {}) =>
      legacy('a', { note: BUILT, ...members });
    const fill = (tenant: RoutedTenant, value: string = VALUE) => {
      tenant.state.setEnv('ESV_PART', value);
      return listen(tenant);
    };

    it('is refused when the tenant does not hold the ESV, with a sentence that names nothing of the object, and the value is shown nowhere', async () => {
      const tenant = tenantWith();
      const heard = fill(tenant);

      const outcomes = await push(tenant, {
        ...built(),
        ...legacy('b'),
      });

      expect(guardErrorOf(outcomes[0])?.code).toBe(
        'ESV_PLACEHOLDER_UNRESOLVED'
      );
      expect(guardErrorOf(outcomes[0])?.message).toBe(BUILT_MISSING);
      expect(sayings(outcomes[1])).toContain(NOTHING_SENT);
      expect(writes(tenant)).toEqual([]);
      for (const part of [
        VALUE,
        VALUE.replace(/[.]/g, '-'),
        'ghp_Abc123DefSecretValue',
      ]) {
        expect(shown(outcomes, heard)).not.toContain(part);
      }
    });

    it('is refused as not verified when the ESVs cannot be read, and the value is shown nowhere', async () => {
      const tenant = tenantWith([], SCOPE_WITHOUT_ESV);
      const heard = fill(tenant);

      const outcomes = await push(tenant, built());

      expect(guardErrorOf(outcomes[0])?.message).toBe(BUILT_UNVERIFIED);
      expect(shown(outcomes, heard)).not.toContain(VALUE);
      expect(writes(tenant)).toEqual([]);
    });

    it('is told next to a reference that the file wrote: the one by its name, the other by a fixed sentence', async () => {
      const tenant = tenantWith();
      const heard = fill(tenant);

      const outcomes = await push(tenant, built({ plain: MISSING }));

      expect(guardErrorOf(outcomes[0])?.message).toBe(
        `${REFUSAL} ${BUILT_MISSING}`
      );
      expect(shown(outcomes, heard)).not.toContain(VALUE);
    });

    it('is written when the tenant holds the ESV that the filled name maps to: the check is of the object that is written', async () => {
      const tenant = tenantWith(['esv-ghp_Abc123DefSecretValue9-x']);
      const heard = fill(tenant, VALUE_WITHOUT_HYPHEN);

      const outcomes = await push(tenant, built());

      expect(refused(outcomes)).toEqual([]);
      expect(writes(tenant)).toHaveLength(1);
      expect(shown(outcomes, heard)).not.toContain(VALUE_WITHOUT_HYPHEN);
    });

    it('is refused when its name has a hyphen, also when an ESV with that id exists, and the value is shown nowhere', async () => {
      const tenant = tenantWith(['esv-ghp_Abc123DefSecretValue-9-x']);
      const heard = fill(tenant);

      const outcomes = await push(tenant, built());

      expect(guardErrorOf(outcomes[0])?.message).toBe(BUILT_MISSING);
      expect(writes(tenant)).toEqual([]);
      expect(shown(outcomes, heard)).not.toContain(VALUE);
    });

    it('is not told by its name because an earlier push of the same state wrote that name in plain text: each push has its own list of written names', async () => {
      const tenant = tenantWith();
      const heard = fill(tenant, 'example.name');
      // the first push writes the name in plain text, and is refused with the name
      const first = await push(tenant, legacy('a', { note: MISSING }));
      expect(guardErrorOf(first[0])?.message).toBe(REFUSAL);

      // the second builds the same name from a value: the earlier push does not make it look written
      const second = await push(tenant, built());

      expect(guardErrorOf(second[0])?.message).toBe(BUILT_MISSING);
      expect(shown(second, [])).not.toContain('esv.example.name');
      expect(heard.join('\n')).not.toContain('esv.example.name');
    });
  });

  it('sends no request for the ESVs and sends nothing when a folder cannot be used, as before', async () => {
    const tenant = tenantWith();

    const outcomes = await push(tenant, {
      ...legacy('a', { note: MISSING }),
      ...added('b'),
    });

    expect(outcomes).toHaveLength(2);
    expect(refused(outcomes)).toHaveLength(2);
    expect(guardErrorOf(outcomes[0])).toBeUndefined();
    expect(esvReads(tenant)).toEqual([]);
    expect(writes(tenant)).toEqual([]);
  });
});

/** What a type needs to pull, and what its push needs from a tenant. */
type Row = {
  type: string;
  golden: string;
  /** The routes that give the pull its answer. */
  pullRoutes: (entities: Record<string, unknown>[]) => Record<string, unknown>;
  pull: (state: RoutedTenant['state']) => Promise<{
    fileSet: VirtualFileSet;
  }>;
  push: (
    reader: ReturnType<typeof readerOf>,
    state: RoutedTenant['state']
  ) => Promise<PushOutcome[]>;
  /** The id that the outcome of each object has, in the order of the push. */
  ids: string[];
  /** The path of the file of an object, from its id. */
  fileOf: (id: string) => string;
  /** The object whose secret the pull replaced by a reference, and that reference. */
  own: { id: string; reference: string };
};

const goldenEntities = (name: string): Record<string, unknown>[] =>
  JSON.parse(
    readFileSync(
      join(
        fileURLToPath(new URL(`../test/golden/${name}`, import.meta.url)),
        'entities.json'
      ),
      'utf8'
    )
  );

const ROWS: Row[] = [
  {
    type: 'connector definitions',
    golden: 'connector-definitions',
    pullRoutes: (entities) => ({
      "GET /openidm/config?_queryFilter=_id%20sw%20'provisioner.openicf'": {
        data: { result: entities },
      },
    }),
    pull: (state) => pullConnectorDefinitionsConfig({ state }),
    push: (reader, state) => pushConnectorDefinitionsConfig({ reader, state }),
    ids: ['provisioner.openicf/matrix', 'provisioner.openicf/zion'],
    fileOf: (id) => `sync/connectors/${id.split('/')[1]}.json`,
    own: {
      id: 'provisioner.openicf/zion',
      reference: '&{esv.connector.zion.password}',
    },
  },
  {
    type: 'remote proxies',
    golden: 'remote-proxies',
    pullRoutes: (entities) => ({
      "GET /openidm/config?_queryFilter=_id%20sw%20'external.idm%2F'": {
        data: { result: entities },
      },
    }),
    pull: (state) => pullRemoteProxiesConfig({ state }),
    push: (reader, state) => pushRemoteProxiesConfig({ reader, state }),
    ids: ['external.idm/matrix', 'external.idm/trinity', 'external.idm/zion'],
    fileOf: (id) => `remote-proxies/${id.split('/')[1]}.json`,
    own: {
      id: 'external.idm/zion',
      reference: '&{esv.remote.proxy.zion.clientsecret}',
    },
  },
];

/** The id of the ESV that a reference names: each `.` of the name is a `-` of the id. */
const esvIdOf = (reference: string): string =>
  reference.slice(2, -1).replace(/\./g, '-');

/** The ids of the ESVs that the files name: every `&{esv.<name>}` with no default. */
const esvIdsIn = (text: string): string[] =>
  [...text.matchAll(/&\{(esv\.[^{}|]+)\}/g)].map(({ 1: name }) =>
    name.replace(/\./g, '-')
  );

describe.each(ROWS)(
  'the push of the files that the pull of the $type wrote',
  (row) => {
    const pulled = async () => {
      const tenant = routedTenant(row.pullRoutes(goldenEntities(row.golden)));
      return filesOf((await row.pull(tenant.state)).fileSet);
    };
    const allIds = (files: Record<string, string>) => [
      ...new Set(esvIdsIn(Object.values(files).join('\n'))),
    ];

    it('holds the reference that the pull made for a secret of the tenant, and the ESVs that the tenant named itself', async () => {
      const files = await pulled();

      expect(files[row.fileOf(row.own.id)]).toContain(row.own.reference);
      expect(allIds(files)).toContain(esvIdOf(row.own.reference));
      expect(allIds(files).length).toBeGreaterThan(1);
    });

    it('is written when the tenant holds every ESV that the files name: no object is refused, and the lists are read once', async () => {
      const files = await pulled();
      const tenant = tenantWith(allIds(files));

      const outcomes = await row.push(readerOf(files), tenant.state);

      expect(outcomes.map(({ id }) => id)).toEqual(row.ids);
      expect(refused(outcomes)).toEqual([]);
      expect(writes(tenant)).toHaveLength(row.ids.length);
      expect(esvReads(tenant)).toHaveLength(2);
    });

    it('is refused for the object whose reference the tenant lacks, and only for it: the reference is named, nothing writes the object, and the others are written', async () => {
      const files = await pulled();
      const missing = esvIdOf(row.own.reference);
      const tenant = tenantWith(allIds(files).filter((id) => id !== missing));

      const outcomes = await row.push(readerOf(files), tenant.state);

      expect(refused(outcomes).map(({ id }) => id)).toEqual([row.own.id]);
      const outcome = refused(outcomes)[0];
      expect(guardErrorOf(outcome)?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
      expect(guardErrorOf(outcome)?.message).toBe(
        `Configuration names an ESV that does not exist in this tenant: ${row.own.reference} (id ${missing}).`
      );
      expect(writes(tenant)).toHaveLength(row.ids.length - 1);
      for (const request of writes(tenant)) {
        expect(JSON.stringify(request.body)).not.toContain(row.own.reference);
      }
      expect(esvReads(tenant)).toHaveLength(2);
    });

    it('is refused for every object that names an ESV, and written for the others, when the tenant holds no ESV at all', async () => {
      const files = await pulled();
      const tenant = tenantWith();

      const outcomes = await row.push(readerOf(files), tenant.state);

      const naming = row.ids.filter(
        (id) => esvIdsIn(files[row.fileOf(id)]).length > 0
      );
      expect(naming).toContain(row.own.id);
      expect(refused(outcomes).map(({ id }) => id)).toEqual(naming);
      for (const outcome of refused(outcomes)) {
        expect(guardErrorOf(outcome)?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
      }
      expect(writes(tenant)).toHaveLength(row.ids.length - naming.length);
    });
  }
);

describe('the push of the files that the pull of the connector mappings wrote', () => {
  const ZION = 'systemZionAccounts_managedUser';
  const TRINITY = 'systemTrinityGroups_managedRole';
  const MATRIX = 'managedUser_systemMatrixAccounts';
  /** The mappings as the tenant answers, with a script of the first legacy mapping that names an ESV. */
  const entities = () =>
    goldenEntities('connector-mappings').map((entity) =>
      entity.name === ZION
        ? {
            ...entity,
            onCreate: {
              type: 'text/javascript',
              source: "target.token = '&{esv.zion.mapping.token}';",
            },
          }
        : entity
    );
  const stored = (entity: Record<string, unknown>) => {
    const { _id, syncAfter, ...rest } = entity;
    void _id;
    void syncAfter;
    return rest;
  };
  const isLegacy = (entity: Record<string, unknown>) =>
    String(entity._id).startsWith('sync/');
  const pullTenant = () =>
    routedTenant({
      'GET /openidm/config/sync': {
        data: {
          _id: 'sync',
          mappings: entities().filter(isLegacy).map(stored),
        },
      },
      "GET /openidm/config?_queryFilter=_id%20sw%20'mapping'": {
        data: { result: entities().filter((entity) => !isLegacy(entity)) },
      },
    });
  const pulled = async (legacyOnly: boolean) =>
    filesOf(
      (
        await pullConnectorMappingsConfig({
          legacyOnly,
          state: pullTenant().state,
        })
      ).fileSet
    );

  it('names the ESV that the script of a mapping names, in the file of the script', async () => {
    const files = await pulled(false);

    expect(
      Object.entries(files)
        .filter(([, content]) => content.includes('&{esv.zion.mapping.token}'))
        .map(([path]) => path)
    ).toEqual([`${FOLDER}/${ZION}/${ZION}.onCreate.js`]);
  });

  it('is written one mapping after the other when the tenant holds the ESV: a read and a write of the sync configuration for each legacy mapping, one write for the new one', async () => {
    const files = await pulled(false);
    const tenant = tenantWith(['esv-zion-mapping-token']);

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf(files),
      state: tenant.state,
    });

    expect(outcomes.map(({ id }) => id)).toEqual([MATRIX, TRINITY, ZION]);
    expect(refused(outcomes)).toEqual([]);
    expect(
      writes(tenant).map(({ method, path }) => `${method} ${path}`)
    ).toEqual([
      `PUT /openidm/config/mapping/${MATRIX}`,
      'PUT /openidm/config/sync',
      'PUT /openidm/config/sync',
    ]);
    expect(esvReads(tenant)).toHaveLength(2);
  });

  it('is refused for the mapping whose ESV the tenant lacks, and only for it, and the others are written', async () => {
    const files = await pulled(false);
    const tenant = tenantWith();

    const outcomes = await pushConnectorMappingsConfig({
      reader: readerOf(files),
      state: tenant.state,
    });

    expect(refused(outcomes).map(({ id }) => id)).toEqual([ZION]);
    expect(guardErrorOf(refused(outcomes)[0])?.message).toBe(
      'Configuration names an ESV that does not exist in this tenant: &{esv.zion.mapping.token} (id esv-zion-mapping-token).'
    );
    expect(
      writes(tenant).map(({ method, path }) => `${method} ${path}`)
    ).toEqual([
      `PUT /openidm/config/mapping/${MATRIX}`,
      'PUT /openidm/config/sync',
    ]);
  });

  it('replaces the sync configuration with the legacy mappings that a pull with legacyOnly wrote, when the tenant holds the ESV, and sends nothing when it lacks it', async () => {
    const files = await pulled(true);

    const have = tenantWith(['esv-zion-mapping-token']);
    const written = await pushConnectorMappingsConfig({
      reader: readerOf(files),
      replaceAll: true,
      state: have.state,
    });
    const lack = tenantWith();
    const lacking = await pushConnectorMappingsConfig({
      reader: readerOf(files),
      replaceAll: true,
      state: lack.state,
    });

    expect(written.map(({ id }) => id)).toEqual([TRINITY, ZION]);
    expect(refused(written)).toEqual([]);
    expect(writes(have)).toHaveLength(1);
    expect(guardErrorOf(lacking[1])?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(guardErrorOf(lacking[0])).toBeUndefined();
    expect(lacking[0].error).toBeDefined();
    expect(writes(lack)).toEqual([]);
  });
});
