/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetPushes.esvGuard
 *
 * What a push of a file set does with an object that names an ESV placeholder, `&{esv.<name>}` with no default, in any of its
 * strings or member names, for an ESV that the tenant does not hold. The object is refused before it is written: its outcome
 * has the error with the code `ESV_PLACEHOLDER_UNRESOLVED` (or `ESV_PLACEHOLDER_UNVERIFIED` when the ESVs cannot be read), no
 * request writes it, and the other objects of the push are written. A push whose objects name no such ESV sends no request for
 * the ESVs. The pushes are the real ones, through the registry of the configuration types, against a tenant that answers each
 * request by its verb and path and keeps the requests: the five engines of the file-set pushes (a type with one object, a list
 * of objects, a list of objects in every realm, a folder for each object, one object in every realm) and the two pushes that
 * write without an engine (the organization privileges and the content security policies).
 *
 * Unit test: made-up files, a made-up tenant, no recordings. The names are made up, and so is the ESV, `esv.example.name`.
 */
import { AxiosError } from 'axios';
import {
  listAnswer,
  routedTenant,
  type RoutedTenant,
} from '../test/utils/AgentFamilyKit';
import {
  chainOf,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { ConfigTypeRegistry } from './ConfigTypeRegistry';
import { FrodoError } from './FrodoError';
import { assertEsvPlaceholdersInDataBeforeWrite } from './internal/EsvPlaceholderPrecondition';
import { type FileSetPush, type PushOutcome } from './OpsTypes';

afterEach(restoreAdapter);

/** The scope of the token: every api that the pushes below write to, and the one that reads the ESVs. */
const SCOPE =
  'fr:am:* fr:idm:* fr:idc:esv:read fr:idc:cookie-domain:* fr:idc:content-security-policy:*';
/** The same without the one that reads the ESVs. */
const SCOPE_WITHOUT_ESV = SCOPE.replace(' fr:idc:esv:read', '');

const MISSING = '&{esv.example.name}';
const REFUSAL =
  'Configuration names an ESV that does not exist in this tenant: &{esv.example.name} (id esv-example-name).';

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
 * A tenant that holds the variables given, answers every other read with an empty object, and every write with an empty object.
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
      // the push of the trusted JWT issuers reads the issuers that the realm has
      'GET /am/json/realms/root/realms/alpha/realm-config/agents/TrustedJwtIssuer?*':
        listAnswer(),
      'GET *': { data: {} },
      'PUT *': { data: {} },
      'POST *': { data: {} },
      'PATCH *': { data: {} },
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

/** The requests that write (a request that only asks, with a POST, is not one of them). */
const writes = (tenant: RoutedTenant) =>
  tenant
    .requests()
    .filter(
      ({ method, path }) =>
        ['PUT', 'PATCH', 'DELETE'].includes(method) ||
        (method === 'POST' &&
          !/_action=(getAllTypes|nextdescendents)/.test(path))
    );

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** The files of the objects of a type. A type with one object ignores the name. */
type Make = (
  name: string,
  members: Record<string, unknown>
) => Record<string, string>;

/** The five engines of the file-set pushes, and the pushes that write without one. */
type Engine =
  | 'one object'
  | 'list'
  | 'list in every realm'
  | 'folder for each object'
  | 'one object in every realm'
  | 'no engine';

type Row = {
  /** The key of the type in the registry of the configuration types. */
  key: string;
  engine: Engine;
  /** The names of two objects, for a type that has more than one. The first one is the one that names the ESV. */
  names?: [string, string];
  make: Make;
  /** The realm to push, for a type that is pushed by realm. */
  realm?: string;
  /** What a push of one object only is given, for a push that has more than one object in the one file (the policies). */
  only?: Record<string, unknown>;
  /** The files of the two objects when they cannot be made one after the other (the policies are in one file). */
  both?: (
    first: Record<string, unknown>,
    second: Record<string, unknown>
  ) => Record<string, string>;
};

const single =
  (path: string, base: Record<string, unknown> = {}): Make =>
  (_name, members) => ({ [path]: json({ ...base, ...members }) });

const inFolder =
  (folder: string, idOf: (name: string) => string): Make =>
  (name, members) => ({
    [`${folder}/${name}.json`]: json({ _id: idOf(name), ...members }),
  });

/** A folder for each object, with a text file that the JSON refers to. */
const withText =
  (
    folder: string,
    file: (name: string) => string,
    object: (name: string, file: string) => Record<string, unknown>,
    text: (name: string) => string = () => '// the text of the file\n'
  ): Make =>
  (name, members) => ({
    [`${folder}/${name}/${name}.json`]: json({
      ...object(name, file(name)),
      ...members,
    }),
    [`${folder}/${name}/${file(name)}`]: text(name),
  });

const policy = (members: Record<string, unknown>) => ({
  active: true,
  directives: { 'default-src': ["'self'"] },
  ...members,
});

const ROWS: Row[] = [
  {
    key: 'kba',
    engine: 'one object',
    make: single('kba/selfservice.kba.json', { _id: 'selfservice.kba' }),
  },
  {
    key: 'audit',
    engine: 'one object',
    make: single('audit/audit.json', { _id: 'audit' }),
  },
  {
    key: 'email-provider',
    engine: 'one object',
    make: single('email-provider/external.email.json', {
      _id: 'external.email',
    }),
  },
  {
    key: 'ui-config',
    engine: 'one object',
    make: single('ui/ui-configuration.json', { _id: 'ui/configuration' }),
  },
  {
    key: 'access-config',
    engine: 'one object',
    make: single('access-config/access.json', { _id: 'access' }),
  },
  {
    key: 'connector-servers',
    engine: 'one object',
    make: single('sync/rcs/provisioner.openicf.connectorinfoprovider.json', {
      _id: 'provisioner.openicf.connectorinfoprovider',
    }),
  },
  {
    key: 'terms-and-conditions',
    engine: 'one object',
    make: single('terms-conditions/terms-conditions.json', {
      _id: 'selfservice.terms',
      versions: [{ version: '0.1', termsTranslations: { en: '<p>Terms</p>' } }],
    }),
  },
  {
    key: 'idm-authentication',
    engine: 'one object',
    make: single('idm-authentication-config/authentication.json', {
      _id: 'authentication',
    }),
  },
  {
    key: 'cookie-domains',
    engine: 'one object',
    make: single('cookie-domains/cookie-domains.json', {
      domains: ['zion.example.com'],
    }),
  },
  {
    key: 'internal-roles',
    engine: 'list',
    names: ['a', 'b'],
    make: inFolder('internal-roles', (name) => name),
  },
  {
    key: 'locales',
    engine: 'list',
    names: ['a', 'b'],
    make: inFolder('locales', (name) => `uilocale/${name}`),
  },
  {
    key: 'secret-mappings',
    engine: 'list in every realm',
    names: ['a', 'b'],
    realm: 'alpha',
    make: (name, members) => ({
      [`realms/alpha/secret-mappings/${name}.json`]: json({
        _id: `am.${name}`,
        secretId: `am.${name}`,
        ...members,
      }),
    }),
  },
  {
    key: 'oauth-issuers',
    engine: 'list in every realm',
    names: ['a', 'b'],
    realm: 'alpha',
    make: inFolder(
      'realms/alpha/realm-config/agents/TrustedJwtIssuer',
      (name) => name
    ),
  },
  {
    key: 'agents',
    engine: 'list in every realm',
    names: ['a', 'b'],
    realm: 'alpha',
    make: inFolder(
      'realms/alpha/realm-config/agents/IdentityGatewayAgent',
      (name) => name
    ),
  },
  {
    key: 'custom-nodes',
    engine: 'folder for each object',
    names: ['A', 'B'],
    make: withText(
      'custom-nodes/nodes',
      (name) => `${name}.js`,
      (name, file) => ({
        _id: `${name.toLowerCase()}-1`,
        displayName: name,
        script: { file },
      })
    ),
  },
  {
    key: 'email-templates',
    engine: 'folder for each object',
    names: ['a', 'b'],
    make: withText(
      'email-templates',
      (name) => `${name}.en.html`,
      (name, file) => ({
        _id: `emailTemplate/${name}`,
        html: { en: { file } },
      }),
      () => '<p>Hello</p>\n'
    ),
  },
  {
    key: 'endpoints',
    engine: 'folder for each object',
    names: ['a', 'b'],
    make: withText(
      'endpoints',
      (name) => `${name}.js`,
      (name, file) => ({ _id: `endpoint/${name}`, file })
    ),
  },
  {
    key: 'schedules',
    engine: 'folder for each object',
    names: ['a', 'b'],
    make: withText(
      'schedules',
      (name) => `${name}.js`,
      (name, file) => ({
        _id: `schedule/${name}`,
        invokeContext: { script: { file } },
        invokeService: 'script',
      })
    ),
  },
  {
    key: 'password-policy',
    engine: 'one object in every realm',
    realm: 'alpha',
    make: single(
      'realms/alpha/password-policy/alpha_user-password-policy.json',
      { _id: 'fieldPolicy/alpha_user' }
    ),
  },
  {
    key: 'authn',
    engine: 'one object in every realm',
    realm: 'alpha',
    make: single('realms/alpha/realm-config/authentication.json'),
  },
  {
    key: 'org-privileges',
    engine: 'no engine',
    names: ['alpha', 'bravo'],
    make: (name, members) => ({
      [`org-privileges/${name}OrgPrivileges.json`]: json({
        _id: `${name}OrgPrivileges`,
        privileges: [],
        ...members,
      }),
    }),
  },
  {
    key: 'csp',
    engine: 'no engine',
    names: ['enforced', 'report-only'],
    // both policies are in the one file: a push of one object only asks for the policy that gets the members
    only: { policy: 'enforced' },
    make: (name, members) => ({
      'csp/csp.json': json({
        enforced: policy(name === 'enforced' ? members : {}),
        'report-only': policy(name === 'report-only' ? members : {}),
      }),
    }),
    both: (first, second) => ({
      'csp/csp.json': json({
        enforced: policy(first),
        'report-only': policy(second),
      }),
    }),
  },
];

/**
 * The registry types that have no row of their own: they are pushed by the same engine as a row above (a list of objects in every
 * realm) and their push needs a tenant that answers the list of the agent types of the realm and, for the AI agents, the schema and
 * the privileges of an identity, which this table does not set up. The check that follows names them, so that a new type cannot
 * join them unnoticed.
 */
const SHARE_THE_ENGINE_OF_A_ROW = [
  'oauth-cimd-profiles',
  'oauth-software-publishers',
  'aiagents',
];

/**
 * Push the files of a row with the push of the registry.
 * @param {Row} row the row
 * @param {Record<string, string>} files the files of the set
 * @param {RoutedTenant} tenant the tenant
 * @returns {Promise<PushOutcome[]>} the outcomes
 */
function pushRow(
  row: Row,
  files: Record<string, string>,
  tenant: RoutedTenant,
  everyObject: boolean = false
): Promise<PushOutcome[]> {
  const push = ConfigTypeRegistry.find(({ key }) => key === row.key)
    ?.push as FileSetPush;
  return (
    push as unknown as (
      options: Record<string, unknown>
    ) => Promise<PushOutcome[]>
  )({
    reader: readerOf(files),
    state: tenant.state,
    ...(row.realm ? { realm: row.realm } : {}),
    ...(everyObject ? {} : (row.only ?? {})),
  });
}

/** The files of two objects of a type, the first with the members given and the second with its own. */
const filesOf = (
  row: Row,
  first: Record<string, unknown>,
  second: Record<string, unknown>
): Record<string, string> =>
  row.both
    ? row.both(first, second)
    : {
        ...row.make(row.names?.[0] ?? 'a', first),
        ...row.make(row.names?.[1] ?? 'b', second),
      };

/** The error of the guard in the outcome of an object: the error of the chain that has a code of the ESV check, if there is one. */
const guardErrorOf = (outcome: PushOutcome): FrodoError | undefined =>
  chainOf(outcome.error).find(
    (error) =>
      error instanceof FrodoError &&
      (error.code === 'ESV_PLACEHOLDER_UNRESOLVED' ||
        error.code === 'ESV_PLACEHOLDER_UNVERIFIED')
  ) as FrodoError | undefined;

describe('the rows of this table', () => {
  it('cover the five engines and the pushes that have none', () => {
    expect([...new Set(ROWS.map(({ engine }) => engine))].sort()).toEqual([
      'folder for each object',
      'list',
      'list in every realm',
      'no engine',
      'one object',
      'one object in every realm',
    ]);
  });

  it('cover every type of the registry that has a push, so that a push that is added without a row fails here', () => {
    const rowKeys = ROWS.map(({ key }) => key);
    const pushed = ConfigTypeRegistry.filter(({ push }) => push).map(
      ({ key }) => key
    );
    expect(pushed.filter((key) => !rowKeys.includes(key))).toEqual(
      SHARE_THE_ENGINE_OF_A_ROW
    );
    expect(rowKeys.filter((key) => !pushed.includes(key))).toEqual([]);
    expect(new Set(rowKeys).size).toBe(rowKeys.length);
  });
});

describe.each(ROWS)('the push of $key ($engine)', (row) => {
  const [first, second] = row.names ?? ['a', 'b'];
  const named = (members: Record<string, unknown>) => row.make(first, members);

  it('refuses the object that names an ESV that the tenant does not hold: the error is its outcome, nothing writes it, and the lists were read once', async () => {
    const tenant = tenantWith();

    const outcomes = await pushRow(row, named({ note: MISSING }), tenant);

    expect(outcomes.length).toBeGreaterThan(0);
    const refused = outcomes.filter(({ error }) => error);
    expect(refused.length).toBeGreaterThan(0);
    for (const outcome of refused) {
      expect(outcome.error).toBeInstanceOf(FrodoError);
      expect(guardErrorOf(outcome)?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
      expect(guardErrorOf(outcome)?.message).toBe(REFUSAL);
    }
    expect(writes(tenant)).toEqual([]);
    expect(esvReads(tenant).map(({ path }) => path)).toEqual([
      '/environment/variables',
      '/environment/secrets',
    ]);
  });

  it('writes the object when the tenant holds the ESV, after one read of each list', async () => {
    const tenant = tenantWith(['esv-example-name']);

    const outcomes = await pushRow(row, named({ note: MISSING }), tenant);

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(writes(tenant).length).toBeGreaterThan(0);
    expect(esvReads(tenant)).toHaveLength(2);
  });

  it('sends no request for the ESVs when the object names none', async () => {
    const tenant = tenantWith();

    const outcomes = await pushRow(
      row,
      named({ note: 'no reference' }),
      tenant
    );

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(writes(tenant).length).toBeGreaterThan(0);
    expect(esvReads(tenant)).toEqual([]);
  });

  it('sends no request for the ESVs for a reference that has a default, one of another namespace and a bare name', async () => {
    const tenant = tenantWith();

    const outcomes = await pushRow(
      row,
      named({
        note: '&{esv.example.name|fallback} &{rs.client.secret|password} esv.example.name',
      }),
      tenant
    );

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(esvReads(tenant)).toEqual([]);
  });

  it('refuses a reference in a member name as it refuses one in a value', async () => {
    const tenant = tenantWith();

    const outcomes = await pushRow(row, named({ [MISSING]: 'x' }), tenant);

    const refused = outcomes.filter(({ error }) => error);
    expect(refused.length).toBeGreaterThan(0);
    expect(guardErrorOf(refused[0])?.message).toBe(REFUSAL);
    expect(writes(tenant)).toEqual([]);
  });

  it('refuses a reference that a placeholder of the file builds, with the name that it was filled with', async () => {
    const tenant = tenantWith();
    tenant.state.setEnv('ESV_PART', 'built.name');

    const outcomes = await pushRow(
      row,
      named({ note: '&{esv.${ESV_PART}}' }),
      tenant
    );

    const refused = outcomes.filter(({ error }) => error);
    expect(refused.length).toBeGreaterThan(0);
    expect(guardErrorOf(refused[0])?.message).toBe(
      'Configuration names an ESV that does not exist in this tenant: &{esv.built.name} (id esv-built-name).'
    );
    expect(writes(tenant)).toEqual([]);
  });

  it('writes the object that names a missing ESV when the state allows it, and asks for no ESV', async () => {
    const tenant = tenantWith();
    tenant.state.setAllowUnresolvedEsvPlaceholders(true);

    const outcomes = await pushRow(row, named({ note: MISSING }), tenant);

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(writes(tenant).length).toBeGreaterThan(0);
    expect(esvReads(tenant)).toEqual([]);
  });

  it('refuses as not verified, with no request for the ESVs, when the token lacks the scope that reads them', async () => {
    const tenant = tenantWith([], SCOPE_WITHOUT_ESV);

    const outcomes = await pushRow(row, named({ note: MISSING }), tenant);

    const refused = outcomes.filter(({ error }) => error);
    expect(refused.length).toBeGreaterThan(0);
    expect(guardErrorOf(refused[0])?.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(guardErrorOf(refused[0])?.message).toBe(
      'Configuration names an ESV placeholder (&{esv.example.name}), but the ESVs of this tenant cannot be read (scope fr:idc:esv:read not granted), so it is not verified.'
    );
    expect(esvReads(tenant)).toEqual([]);
    expect(writes(tenant)).toEqual([]);
  });

  it('refuses as not verified when the tenant fails to answer the lists, and the outcome holds no request: no token, no header', async () => {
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

    const outcomes = await pushRow(row, named({ note: MISSING }), tenant);

    const refused = outcomes.filter(({ error }) => error);
    expect(refused.length).toBeGreaterThan(0);
    const guard = guardErrorOf(refused[0]);
    expect(guard?.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    // the error of the failed read is nested in it, and its status is still there
    expect(
      chainOf(guard).some(
        (cause) =>
          (cause as { response?: { status?: number } }).response?.status === 503
      )
    ).toBe(true);
    for (const shown of [refused[0].error, refused[0], outcomes]) {
      const text = reachableTextOf(shown);
      expect(text).not.toContain('sample-bearer-token');
      expect(text).not.toContain('Bearer ');
    }
    expect(writes(tenant)).toEqual([]);
  });

  it('names no value of the object and no value of an ESV in what it gives back', async () => {
    const tenant = tenantWith(['esv-other']);

    const outcomes = await pushRow(
      row,
      named({ note: MISSING, password: 'a-value-of-the-object-4711' }),
      tenant
    );

    const text = reachableTextOf(outcomes);
    expect(outcomes.some(({ error }) => error)).toBe(true);
    expect(text).not.toContain('a-value-of-the-object-4711');
    expect(text).not.toContain('a-value-that-must-stay-out-of-every-message');
  });

  if (row.names) {
    it('goes on with the other objects when one is refused: they are written, and the lists are read once', async () => {
      const tenant = tenantWith();

      const outcomes = await pushRow(
        row,
        filesOf(row, { note: MISSING }, { note: 'no reference' }),
        tenant,
        true
      );

      // a type whose two objects are in one file (the policies) reads both from it
      const refused = outcomes.filter(({ error }) => error);
      const written = outcomes.filter(
        ({ error, skipped }) => !error && !skipped
      );
      expect(refused).toHaveLength(1);
      expect(guardErrorOf(refused[0])?.message).toBe(REFUSAL);
      expect(written).toHaveLength(outcomes.length - 1);
      expect(writes(tenant).length).toBeGreaterThan(0);
      for (const request of writes(tenant)) {
        expect(JSON.stringify(request.body)).not.toContain(MISSING);
      }
      expect(esvReads(tenant)).toHaveLength(2);
    });

    it('refuses every object that names a missing ESV, with one read of the lists for all', async () => {
      const tenant = tenantWith();

      const outcomes = await pushRow(
        row,
        filesOf(row, { note: MISSING }, { note: '&{esv.other.name}' }),
        tenant,
        true
      );

      expect(outcomes.filter(({ error }) => error)).toHaveLength(2);
      expect(writes(tenant)).toEqual([]);
      expect(esvReads(tenant)).toHaveLength(2);
    });
  }
});

describe('the guard is not asked twice for script text that the write of a custom node checks as script text', () => {
  const nodes = ROWS.find(({ key }) => key === 'custom-nodes') as Row;

  /** The files of a node whose script is the text given. */
  const nodeWithScript = (script: string, members: object = {}) => ({
    ...nodes.make('A', members),
    'custom-nodes/nodes/A/A.js': script,
  });

  it('a script that names a missing ESV is refused by the write, as script text, and by nothing else', async () => {
    const tenant = tenantWith();

    const outcomes = await pushRow(
      nodes,
      nodeWithScript(`// ${MISSING}\n`),
      tenant
    );

    expect(outcomes).toHaveLength(1);
    expect(guardErrorOf(outcomes[0])?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(guardErrorOf(outcomes[0])?.message).toBe(
      'Script text names an ESV that does not exist in this tenant: &{esv.example.name} (id esv-example-name).'
    );
    expect(writes(tenant)).toEqual([]);
    expect(esvReads(tenant)).toHaveLength(2);
  });

  it('with the override, the script is checked once, as script text', async () => {
    const tenant = tenantWith();
    tenant.state.setAllowUnresolvedEsvPlaceholders(true);
    const debugged: string[] = [];
    tenant.state.setDebugHandler((message) => debugged.push(String(message)));

    const outcomes = await pushRow(
      nodes,
      nodeWithScript(`// ${MISSING}\n`),
      tenant
    );

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    const checks = debugged.filter((line) => line.includes('ESV placeholder'));
    expect(checks).toHaveLength(1);
    expect(checks[0]).toContain('in script text');
  });

  it('a member of the node other than the script is checked as configuration, and the script is not asked about again', async () => {
    const tenant = tenantWith(['esv-example-name']);
    tenant.state.setAllowUnresolvedEsvPlaceholders(true);
    const debugged: string[] = [];
    tenant.state.setDebugHandler((message) => debugged.push(String(message)));

    await pushRow(
      nodes,
      nodeWithScript(`// ${MISSING}\n`, { description: '&{esv.other.name}' }),
      tenant
    );

    const checks = debugged.filter((line) => line.includes('ESV placeholder'));
    expect(checks).toHaveLength(2);
    expect(
      checks.filter((line) => line.includes('in configuration'))
    ).toHaveLength(1);
    expect(
      checks.filter((line) => line.includes('in script text'))
    ).toHaveLength(1);
  });

  it('a member other than the script that names a missing ESV is refused as configuration, whatever the script holds', async () => {
    const tenant = tenantWith(['esv-example-name']);

    const outcomes = await pushRow(
      nodes,
      nodeWithScript(`// ${MISSING}\n`, { description: '&{esv.other.name}' }),
      tenant
    );

    expect(guardErrorOf(outcomes[0])?.message).toBe(
      'Configuration names an ESV that does not exist in this tenant: &{esv.other.name} (id esv-other-name).'
    );
    expect(writes(tenant)).toEqual([]);
  });
});

describe('the text of a file that the JSON of an object refers to is part of the object', () => {
  it.each([
    ['endpoints', 'endpoints/a/a.js'],
    ['schedules', 'schedules/a/a.js'],
    ['email-templates', 'email-templates/a/a.en.html'],
  ])('%s: a reference in the text file is refused', async (key, textPath) => {
    const row = ROWS.find((r) => r.key === key) as Row;
    const tenant = tenantWith();

    const outcomes = await pushRow(
      row,
      { ...row.make('a', {}), [textPath]: `// ${MISSING}\n` },
      tenant
    );

    expect(outcomes).toHaveLength(1);
    expect(guardErrorOf(outcomes[0])?.message).toBe(REFUSAL);
    expect(writes(tenant)).toEqual([]);
  });
});

describe('what the guard reads', () => {
  it('a variable or a secret with the id lets the object through, and a secret that placeholders may not use does not', async () => {
    const row = ROWS.find(({ key }) => key === 'kba') as Row;
    const asVariable = tenantWith(['esv-example-name']);
    expect(
      (await pushRow(row, row.make('a', { note: MISSING }), asVariable)).filter(
        ({ error }) => error
      )
    ).toEqual([]);

    const asSecret = tenantWith();
    asSecret.route({
      'GET /environment/secrets': {
        data: {
          ...page(['esv-example-name']),
          result: [{ _id: 'esv-example-name', useInPlaceholders: true }],
        },
      },
    });
    expect(
      (await pushRow(row, row.make('a', { note: MISSING }), asSecret)).filter(
        ({ error }) => error
      )
    ).toEqual([]);

    const restricted = tenantWith();
    restricted.route({
      'GET /environment/secrets': {
        data: {
          ...page(['esv-example-name']),
          result: [{ _id: 'esv-example-name', useInPlaceholders: false }],
        },
      },
    });
    const outcomes = await pushRow(
      row,
      row.make('a', { note: MISSING }),
      restricted
    );
    expect(guardErrorOf(outcomes[0])?.message).toBe(
      'ESV esv-example-name exists but is a secret that is not allowed in placeholders.'
    );
    expect(writes(restricted)).toEqual([]);
  });

  it('a deployment that is not a Cloud tenant has no ESVs: a notice, and the object is written', async () => {
    const row = ROWS.find(({ key }) => key === 'kba') as Row;
    const tenant = tenantWith();
    tenant.state.setDeploymentType('forgeops');
    const warned: string[] = [];
    tenant.state.setPrintHandler((message, type) => {
      if (type === 'warn') warned.push(String(message));
    });

    const outcomes = await pushRow(
      row,
      row.make('a', { note: MISSING }),
      tenant
    );

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(esvReads(tenant)).toEqual([]);
    expect(warned).toEqual([
      'Configuration names an ESV placeholder (&{esv.example.name}), but this deployment has no ESV API, so it is not verified.',
    ]);
  });

  it('the objects of one push share one read of the lists, whichever types they are', async () => {
    const tenant = tenantWith(['esv-example-name']);
    for (const key of ['kba', 'audit', 'internal-roles']) {
      const row = ROWS.find((r) => r.key === key) as Row;
      await pushRow(row, row.make('a', { note: MISSING }), tenant);
    }
    expect(esvReads(tenant)).toHaveLength(2);
  });
});

describe('the control: the error of a failed read, as the check throws it, does hold the request that the push keeps out of its outcome', () => {
  it('holds the header with the token', async () => {
    const tenant = tenantWith();
    tenant.route({
      'GET /environment/variables': {
        status: 503,
        data: { code: 503, message: 'down' },
      },
    });

    const error = await assertEsvPlaceholdersInDataBeforeWrite({
      data: { note: MISSING },
      state: tenant.state,
    }).then(
      () => undefined,
      (caught: unknown) => caught
    );

    expect(error).toBeInstanceOf(FrodoError);
    expect((error as FrodoError).code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    const held = chainOf(error).some((cause) => cause instanceof AxiosError);
    expect(held).toBe(true);
    expect(reachableTextOf(error)).toContain('Bearer ');
  });
});
