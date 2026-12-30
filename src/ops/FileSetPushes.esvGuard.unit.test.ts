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
 * of objects, a list of objects in every realm, a folder for each object, one object in every realm) and the twelve pushes that
 * write without an engine (the organization privileges, the content security policies, the managed objects, the services, the themes,
 * the journeys, the CORS configuration, the variables, the telemetry exporters, the authorization policies, the SAML2 providers and the IGA workflows). The scripts are the one type whose push checks the text of the script and no other member (as the
 * commands did): their row is in the table that proves that every push is covered, and their cases are the block of their own below.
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
  bankingObject,
  bankingReader,
  ONE_PUSH,
  pushRoutes,
} from '../test/utils/AiAgentPushKit';
import {
  chainOf,
  everythingOf,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { ConfigTypeRegistry } from './ConfigTypeRegistry';
import { FrodoError } from './FrodoError';
import { assertEsvPlaceholdersInDataBeforeWrite } from './internal/EsvPlaceholderPrecondition';
import {
  type FileSetPush,
  type ObjectSelector,
  type PushOutcome,
} from './OpsTypes';

afterEach(restoreAdapter);

/** The scope of the token: every api that the pushes below write to, and the one that reads the ESVs. */
const SCOPE =
  'fr:am:* fr:idm:* fr:iga:* fr:idc:esv:read fr:idc:esv:update fr:idc:telemetry:read fr:idc:cookie-domain:* fr:idc:content-security-policy:*';
/** The same without the one that reads the ESVs. */
const SCOPE_WITHOUT_ESV = SCOPE.replace(' fr:idc:esv:read', '');

const MISSING = '&{esv.example.name}';
const REFUSAL =
  'Configuration names an ESV that does not exist in this tenant: &{esv.example.name} (id esv-example-name).';

/** A placeholder whose name the file builds by filling: the part is a value of the state. */
const BUILT = '&{esv.${ESV_PART}}';
/** The value that fills it, which looks like a token: it holds the characters that a name may hold, and must be shown nowhere. */
const VALUE = 'ghp_Abc123DefSecretValue9.x';
const VALUE_WITH_HYPHEN = 'ghp_Abc123DefSecretValue-9.x';
/** The id of the ESV that the name `esv.<VALUE>` maps to. */
const ESV_OF_VALUE = 'esv-ghp_Abc123DefSecretValue9-x';
/** What the messages say of a reference that the file did not write, whatever the value is. */
const BUILT_MISSING =
  "Configuration names an ESV through a value that is filled in or written in a form that is not plain text, and that ESV is not found in this tenant (the documented name has a '.' for each '-' of the id).";
const BUILT_UNVERIFIED =
  'Configuration names an ESV placeholder through a value that is filled in or written in a form that is not plain text, but the ESVs of this tenant cannot be read (scope fr:idc:esv:read not granted), so it is not verified.';
const BUILT_RESTRICTED =
  'Configuration names an ESV through a value that is filled in or written in a form that is not plain text, and it exists but is a secret that is not allowed in placeholders.';
const BUILT_NOT_APPLIED =
  'An ESV that is named through a value that is filled in or written in a form that is not plain text exists but is not applied yet; the placeholder resolves after the next apply.';
const BUILT_NOT_CLOUD =
  'Configuration names an ESV placeholder through a value that is filled in or written in a form that is not plain text, but this deployment has no ESV API, so it is not verified.';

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
  const tenant = routedTenant(
    {
      'GET /environment/variables': { data: page(variables) },
      'GET /environment/secrets': { data: page([]) },
      // the push of a legacy connector mapping reads the sync configuration as it is stored, and writes it back with the mapping
      'GET /openidm/config/sync': { data: { _id: 'sync', mappings: [] } },
      // the push of the themes reads the themes of every realm, which are one entity, and writes it back with the themes of the files
      'GET /openidm/config/ui/themerealm': {
        data: { _id: 'ui/themerealm', realm: { alpha: [] } },
      },
      'PUT /openidm/config/ui/themerealm': ({ body }) => ({ data: body }),
      // the push of the managed objects reads the managed configuration, and writes it back with the type of the files
      'GET /openidm/config/managed': {
        data: { _id: 'managed', objects: [] },
      },
      // the push of the trusted JWT issuers reads the issuers that the realm has
      'GET /am/json/realms/root/realms/alpha/realm-config/agents/TrustedJwtIssuer?*':
        listAnswer(),
      // the push of the circles of trust reads the SAML2 providers that the realm has
      'GET /am/json/realms/root/realms/alpha/realm-config/saml2?*':
        listAnswer(),
      // the push of the journeys lists the journeys that the realm has, and the answer to the write of a journey is the journey
      'GET /am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/trees?*':
        listAnswer(),
      'PUT /am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/trees/*':
        ({ body }) => ({ data: body as never }),
      'GET *': { data: {} },
      'PUT *': { data: {} },
      'POST *': { data: {} },
      'PATCH *': { data: {} },
    },
    { scope }
  );
  // the push of the IGA workflows writes on a tenant that has IGA only
  tenant.state.setIsIGA(true);
  return tenant;
}

/** The requests that asked for the ESVs: the two lists (a request for one variable, which the push of the variables sends, is not one of them). */
const esvReads = (tenant: RoutedTenant) =>
  tenant
    .requests()
    .filter(
      ({ method, path }) =>
        method === 'GET' && /^\/environment\/(variables|secrets)$/.test(path)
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
  /** For a type whose push checks one member only (the scripts their text, the secrets the description of a secret that is created): it is left out of the cases that put the reference in any member. */
  textOnly?: true;
  /** For a type whose push writes on a Cloud tenant only: on another deployment it skips, and sends nothing. */
  cloudOnly?: true;
  /** What a push of one object only is given, for a push that has more than one object in the one file (the policies). */
  only?: Record<string, unknown>;
  /** The files of the two objects when they cannot be made one after the other (the policies are in one file). */
  both?: (
    first: Record<string, unknown>,
    second: Record<string, unknown>
  ) => Record<string, string>;
};

/**
 * The file of the CORS configuration: the filter of IDM, the entry of the global service and one configuration of it, with the
 * members given for the filter, and for the entry and the configuration.
 * @param {Record<string, unknown>} filter the members of the IDM configuration
 * @param {Record<string, unknown>} service the members of the entry of the service and of its configuration
 * @returns {Record<string, string>} the files of the set
 */
const corsFile = (
  filter: Record<string, unknown>,
  service: Record<string, unknown>
): Record<string, string> => ({
  'cors/cors-config.json': json({
    corsServiceGlobal: {
      _id: '',
      _type: { _id: 'CorsService', collection: false, name: 'CORS Service' },
      enabled: true,
      ...service,
    },
    corsServices: [
      {
        _id: 'zion',
        _type: {
          _id: 'configuration',
          collection: true,
          name: 'Configuration',
        },
        enabled: true,
        ...service,
      },
    ],
    idmCorsConfig: { _id: 'servletfilter/cors', initParams: {}, ...filter },
  }),
});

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
    key: 'service-objects',
    engine: 'list',
    names: ['a', 'b'],
    make: inFolder('service-objects/alpha_user', (name) => name),
  },
  {
    key: 'locales',
    engine: 'list',
    names: ['a', 'b'],
    make: inFolder('locales', (name) => `uilocale/${name}`),
  },
  {
    key: 'connector-definitions',
    engine: 'list',
    names: ['a', 'b'],
    make: (name, members) => ({
      [`sync/connectors/${name}.json`]: json({
        _id: `provisioner.openicf/${name}`,
        configurationProperties: {},
        ...members,
      }),
    }),
  },
  {
    key: 'remote-proxies',
    engine: 'list',
    names: ['a', 'b'],
    make: (name, members) => ({
      [`remote-proxies/${name}.json`]: json({
        _id: `external.idm/${name}`,
        authType: 'bearer',
        clientId: 'zion-proxy',
        // a reference with a default is not checked: the proxy names an ESV only where a row says so
        clientSecret: '&{esv.zion.proxy.secret|unset}',
        instanceUrl: 'https://zion.example.com/openidm/',
        tokenEndpoint: 'https://zion.example.com/am/oauth2/access_token',
        ...members,
      }),
    }),
  },
  {
    // a variable is read from the tenant by its id (a request that asks for one variable, which is not one of the two lists of the
    // ESVs) and written when it differs: the push has its own loop, so it is a push without an engine
    key: 'variables',
    engine: 'no engine',
    names: ['a', 'b'],
    make: (name, members) => ({
      [`esvs/variables/${name}.json`]: json({
        _id: `esv-${name}`,
        description: 'a sample description',
        expressionType: 'string',
        valueBase64: 'a plain value',
        ...members,
      }),
    }),
  },
  {
    // an exporter has an `id` and not an `_id`: the push has its own loop, so it is a push without an engine
    key: 'telemetry',
    engine: 'no engine',
    names: ['a', 'b'],
    make: (name, members) => ({
      [`telemetry/otlp/${name}.json`]: json({
        id: name,
        type: 'HTTP',
        ...members,
      }),
    }),
  },
  {
    // the authorization policies are three sorts of object in three steps, and the push has its own loop: the row is of the resource
    // types, which are the first step and do not stop one another (the sets and the policies have their cases in the type's own tests)
    key: 'authz-policies',
    engine: 'no engine',
    names: ['a', 'b'],
    realm: 'alpha',
    make: (name, members) => ({
      [`realms/alpha/authorization/resource-types/${name}.json`]: json({
        uuid: name,
        name,
        ...members,
      }),
    }),
  },
  {
    // a legacy mapping: one entry of the sync configuration, written with a read and a write of the whole configuration
    key: 'connector-mappings',
    engine: 'folder for each object',
    names: ['a', 'b'],
    make: (name, members) => ({
      [`sync/mappings/${name}/${name}.json`]: json({
        name,
        source: 'managed/alpha_user',
        target: 'system/zion/account',
        ...members,
      }),
    }),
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
    // a secret is created with its description, which is the one text of a secret that the tenant may resolve; its values are
    // never looked at, and the description of a secret that the tenant holds is not sent: the push has its own loop
    key: 'secrets',
    engine: 'no engine',
    textOnly: true,
    names: ['a', 'b'],
    make: (name, members) => ({
      [`esvs/secrets/${name}.json`]: json({
        _id: `esv-${name}`,
        description: 'a sample description',
        encoding: 'generic',
        useInPlaceholders: true,
        versions: [{ version: '1', valueBase64: 'a plain value' }],
        ...members,
      }),
    }),
  },
  {
    key: 'scripts',
    engine: 'list in every realm',
    textOnly: true,
    names: ['a', 'b'],
    realm: 'alpha',
    make: (name, members) => ({
      [`realms/alpha/scripts/scripts-config/${name}.json`]: json({
        _id: name,
        name,
        language: 'JAVASCRIPT',
        context: 'AUTHENTICATION_SERVER_SIDE',
        script: {
          file: `scripts-content/AUTHENTICATION_SERVER_SIDE/${name}.js`,
        },
        ...members,
      }),
      [`realms/alpha/scripts/scripts-content/AUTHENTICATION_SERVER_SIDE/${name}.js`]:
        '// the text of the file\n',
    }),
  },
  {
    // an application is several objects, known by the name of its record: the push has its own loop
    key: 'applications',
    engine: 'no engine',
    names: ['a', 'b'],
    realm: 'alpha',
    make: (name, members) => ({
      [`realms/alpha/applications/${name}/application.json`]: json({
        name,
        ...members,
      }),
    }),
  },
  {
    // a provider has its entity id in `config` and no `_id` of its own: the push has its own loop, so it is a push without an engine
    key: 'saml-providers',
    engine: 'no engine',
    names: ['a', 'b'],
    realm: 'alpha',
    make: (name, members) => ({
      [`realms/alpha/realm-config/saml/hosted/${name}.json`]: json({
        config: { entityId: `urn:${name}`, ...members },
        metadata: '<EntityDescriptor/>',
      }),
    }),
  },
  {
    key: 'saml-circles-of-trust',
    engine: 'list in every realm',
    names: ['a', 'b'],
    realm: 'alpha',
    make: inFolder('realms/alpha/realm-config/saml/COT', (name) => name),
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
    key: 'oauth-clients',
    engine: 'list in every realm',
    names: ['a', 'b'],
    realm: 'alpha',
    make: (name, members) => ({
      // a public client has no secret, so its push needs nothing of the tenant for one
      [`realms/alpha/realm-config/agents/OAuth2Client/${name}.json`]: json({
        _id: name,
        coreOAuth2ClientConfig: { clientType: 'Public' },
        ...members,
      }),
    }),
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
    // a service: its id is the id of its type, and the tenant gives it an empty `_id`
    key: 'services',
    engine: 'no engine',
    names: ['a', 'b'],
    realm: 'alpha',
    make: (name, members) => ({
      [`realms/alpha/services/${name}.json`]: json({
        _id: '',
        _type: { _id: name, collection: false, name },
        ...members,
      }),
    }),
  },
  {
    // the themes of a realm are written with one write for all of them: a theme that is refused is left out of it
    key: 'themes',
    engine: 'no engine',
    names: ['a', 'b'],
    realm: 'alpha',
    make: (name, members) => ({
      [`realms/alpha/themes/${name}/${name}.json`]: json({
        _id: `theme-${name}`,
        name,
        isDefault: false,
        ...members,
      }),
    }),
  },
  {
    // the journeys of a realm are written with one call of the import: a journey that is refused is left out of it. A journey is a
    // tree and a file for each of its nodes, and the push of a journey that names no ESV needs a tree that validates (one node, with
    // the two outcomes connected), a node of its own for each journey, and an answer to the write of the tree that holds its `_id`
    key: 'journeys',
    engine: 'no engine',
    names: ['a', 'b'],
    realm: 'alpha',
    make: (name, members) => {
      const node = `0b0b0b0b-0000-4000-8000-00000000000${name === 'a' ? 1 : 2}`;
      const [success, failure] = [
        '70e691a5-1e33-4ac3-a356-e7b6d60d92e0',
        'e301438c-0bd0-429c-ab0c-66126501069a',
      ];
      return {
        [`realms/alpha/journeys/${name}/${name}.json`]: json({
          _id: name,
          enabled: true,
          entryNodeId: node,
          nodes: {
            [node]: {
              connections: { true: success, false: failure },
              displayName: 'Decision',
              nodeType: 'DataStoreDecisionNode',
              x: 1,
              y: 2,
            },
          },
          staticNodes: {
            startNode: { x: 0, y: 0 },
            [success]: { x: 9, y: 0 },
            [failure]: { x: 9, y: 9 },
          },
          ...members,
        }),
        [`realms/alpha/journeys/${name}/nodes/Decision - ${node}.json`]: json({
          _id: node,
          _type: {
            _id: 'DataStoreDecisionNode',
            name: 'Data Store Decision',
            collection: true,
          },
          _outcomes: [
            { id: 'true', displayName: 'True' },
            { id: 'false', displayName: 'False' },
          ],
        }),
      };
    },
  },
  {
    // a workflow is a folder with its steps, which the push publishes with a request of its own
    key: 'iga-workflows',
    engine: 'no engine',
    cloudOnly: true,
    names: ['a', 'b'],
    make: (name, members) => ({
      [`iga/workflows/${name}/${name}.json`]: json({
        id: name,
        name,
        mutable: true,
        ...members,
      }),
    }),
  },
  {
    // the CORS configuration is two parts in one file that go to two places and have an outcome each: the IDM configuration and the
    // service. A file made with `make` names the reference in both, so that both are refused and nothing is written; the two
    // objects of `both` are the IDM configuration (the first) and the entry of the service (the second)
    key: 'cors',
    engine: 'no engine',
    names: ['idm', 'service'],
    make: (_name, members) => corsFile(members, members),
    both: (first, second) => corsFile(first, second),
  },
  {
    // a type of managed object: a folder for each type, written with a read and a write of its own (a merge)
    key: 'managed-objects',
    engine: 'no engine',
    names: ['a', 'b'],
    make: (name, members) => ({
      [`managed-objects/${name}/${name}.json`]: json({ name, ...members }),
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
];
/** The registry types that are tested apart below, because their push needs more than the answers of a row. */
const TESTED_APART = ['aiagents'];

/**
 * Push the files of a row with the push of the registry.
 * @param {Row} row the row
 * @param {Record<string, string>} files the files of the set
 * @param {RoutedTenant} tenant the tenant
 * @param {boolean} everyObject true to push every object of a file with more than one object (the policies). Default: false
 * @param {ObjectSelector} select the object or objects to push, for a type that takes a selection. Default: every object
 * @returns {Promise<PushOutcome[]>} the outcomes
 */
function pushRow(
  row: Row,
  files: Record<string, string>,
  tenant: RoutedTenant,
  everyObject: boolean = false,
  select?: ObjectSelector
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
    ...(select ? { select } : {}),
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
    expect(pushed.filter((key) => !rowKeys.includes(key))).toEqual([
      ...SHARE_THE_ENGINE_OF_A_ROW,
      'aiagents',
    ]);
    expect(TESTED_APART).toEqual(['aiagents']);
    expect(rowKeys.filter((key) => !pushed.includes(key))).toEqual([]);
    expect(new Set(rowKeys).size).toBe(rowKeys.length);
  });
});

/** The rows whose push checks every member for the ESVs that it names (the scripts check the text only, the secrets a description). */
const GENERIC_ROWS = ROWS.filter(({ textOnly }) => !textOnly);

describe.each(GENERIC_ROWS)('the push of $key ($engine)', (row) => {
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

  describe('a reference that a placeholder of the file builds', () => {
    /** the value that fills the placeholder: it looks like a token and holds the characters that a name may hold */
    const fill = (tenant: RoutedTenant, value: string = VALUE) => {
      tenant.state.setEnv('ESV_PART', value);
      return listen(tenant);
    };
    const built = (members: Record<string, unknown> = {}) =>
      named({ note: BUILT, ...members });
    /** everything that a caller or a log can see of a push: what it gave back, and what the state printed or debugged */
    const shown = (outcomes: PushOutcome[], heard: string[]) =>
      [
        reachableTextOf(outcomes),
        ...outcomes.map(({ error }) => everythingOf(error)),
        ...heard,
      ].join('\n');

    it('is refused when the tenant does not hold the ESV, with a sentence that names nothing of the object, and the value is shown nowhere', async () => {
      const tenant = tenantWith();
      const heard = fill(tenant);

      const outcomes = await pushRow(row, built(), tenant);

      const refused = outcomes.filter(({ error }) => error);
      expect(refused.length).toBeGreaterThan(0);
      for (const outcome of refused) {
        expect(guardErrorOf(outcome)?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
        expect(guardErrorOf(outcome)?.message).toBe(BUILT_MISSING);
      }
      expect(writes(tenant)).toEqual([]);
      expect(shown(outcomes, heard)).not.toContain(VALUE);
      expect(shown(outcomes, heard)).not.toContain(VALUE.replace(/[.]/g, '-'));
    });

    it('is refused as not verified when the ESVs cannot be read, and the value is shown nowhere', async () => {
      const tenant = tenantWith([], SCOPE_WITHOUT_ESV);
      const heard = fill(tenant);

      const outcomes = await pushRow(row, built(), tenant);

      const refused = outcomes.filter(({ error }) => error);
      expect(refused.length).toBeGreaterThan(0);
      expect(guardErrorOf(refused[0])?.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
      expect(guardErrorOf(refused[0])?.message).toBe(BUILT_UNVERIFIED);
      expect(esvReads(tenant)).toEqual([]);
      expect(writes(tenant)).toEqual([]);
      expect(shown(outcomes, heard)).not.toContain(VALUE);
    });

    it('is refused as not verified when the lists fail, and neither the error nor its causes show the value', async () => {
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
      const heard = fill(tenant);

      const outcomes = await pushRow(row, built(), tenant);

      const refused = outcomes.filter(({ error }) => error);
      expect(refused.length).toBeGreaterThan(0);
      expect(guardErrorOf(refused[0])?.message).toBe(
        BUILT_UNVERIFIED.replace(
          'scope fr:idc:esv:read not granted',
          'read failed'
        )
      );
      expect(shown(outcomes, heard)).not.toContain(VALUE);
    });

    it('is refused when its name has a hyphen, also when an ESV with that id exists, with the same sentence, and the value is shown nowhere', async () => {
      const tenant = tenantWith(['esv-ghp_Abc123DefSecretValue-9-x']);
      const heard = fill(tenant, VALUE_WITH_HYPHEN);

      const outcomes = await pushRow(row, built(), tenant);

      const refused = outcomes.filter(({ error }) => error);
      expect(refused.length).toBeGreaterThan(0);
      expect(guardErrorOf(refused[0])?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
      expect(guardErrorOf(refused[0])?.message).toBe(BUILT_MISSING);
      expect(writes(tenant)).toEqual([]);
      expect(shown(outcomes, heard)).not.toContain(VALUE_WITH_HYPHEN);
      expect(shown(outcomes, heard)).not.toContain('ghp_Abc123DefSecretValue');
    });

    it('is refused when the ESV is a secret that placeholders may not use, with a sentence of its own, and the value is shown nowhere', async () => {
      const tenant = tenantWith();
      tenant.route({
        'GET /environment/secrets': {
          data: {
            ...page([]),
            result: [{ _id: ESV_OF_VALUE, useInPlaceholders: false }],
          },
        },
      });
      const heard = fill(tenant);

      const outcomes = await pushRow(row, built(), tenant);

      const refused = outcomes.filter(({ error }) => error);
      expect(refused.length).toBeGreaterThan(0);
      expect(guardErrorOf(refused[0])?.message).toBe(BUILT_RESTRICTED);
      expect(writes(tenant)).toEqual([]);
      expect(shown(outcomes, heard)).not.toContain(VALUE);
      expect(shown(outcomes, heard)).not.toContain(ESV_OF_VALUE);
    });

    it('is told next to a reference that the file wrote: the one by its name, the other by a fixed sentence', async () => {
      const tenant = tenantWith();
      const heard = fill(tenant);

      const outcomes = await pushRow(row, built({ plain: MISSING }), tenant);

      const refused = outcomes.filter(({ error }) => error);
      expect(refused.length).toBeGreaterThan(0);
      expect(guardErrorOf(refused[0])?.message).toBe(
        `${REFUSAL} ${BUILT_MISSING}`
      );
      expect(shown(outcomes, heard)).not.toContain(VALUE);
    });

    it('is written when the tenant holds the ESV that the filled name maps to: the check is of the object that is written', async () => {
      const tenant = tenantWith([ESV_OF_VALUE]);
      const heard = fill(tenant);

      const outcomes = await pushRow(row, built(), tenant);

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(writes(tenant).length).toBeGreaterThan(0);
      expect(esvReads(tenant)).toHaveLength(2);
      expect(heard.join('\n')).not.toContain(VALUE);
    });

    it('with an ESV that is not applied yet gives a notice that names nothing of the object, and the object is written', async () => {
      const tenant = tenantWith();
      tenant.route({
        'GET /environment/variables': {
          data: {
            ...page([]),
            result: [{ _id: ESV_OF_VALUE, loaded: false }],
          },
        },
      });
      const heard = fill(tenant);

      const outcomes = await pushRow(row, built(), tenant);

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(writes(tenant).length).toBeGreaterThan(0);
      expect(heard).toContain(BUILT_NOT_APPLIED);
      expect(heard.join('\n')).not.toContain(VALUE);
      expect(heard.join('\n')).not.toContain(ESV_OF_VALUE);
    });

    it('on a deployment that has no ESV API gives a notice that names nothing of the object, and the object is written', async () => {
      const tenant = tenantWith();
      tenant.state.setDeploymentType('forgeops');
      const heard = fill(tenant);

      const outcomes = await pushRow(row, built(), tenant);

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(esvReads(tenant)).toEqual([]);
      if (row.cloudOnly) {
        expect(outcomes.map(({ skipped }) => typeof skipped)).toEqual([
          'string',
        ]);
        expect(writes(tenant)).toEqual([]);
        return;
      }
      expect(heard).toContain(BUILT_NOT_CLOUD);
      expect(heard.join('\n')).not.toContain(VALUE);
    });

    it('is not told by its name because an earlier push of the same state wrote that name in plain text: each push has its own list of written names', async () => {
      const tenant = tenantWith();
      const heard = listen(tenant);
      const first = await pushRow(
        row,
        named({ note: '&{esv.shared.name}' }),
        tenant
      );
      const firstRefused = first.filter(({ error }) => error);
      expect(firstRefused.length).toBeGreaterThan(0);
      expect(guardErrorOf(firstRefused[0])?.message).toBe(
        'Configuration names an ESV that does not exist in this tenant: &{esv.shared.name} (id esv-shared-name).'
      );

      tenant.state.setEnv('ESV_PART', 'shared.name');
      const second = await pushRow(row, built(), tenant);

      const refused = second.filter(({ error }) => error);
      expect(refused.length).toBeGreaterThan(0);
      expect(guardErrorOf(refused[0])?.message).toBe(BUILT_MISSING);
      expect(shown(second, heard)).not.toContain('shared.name');
    });

    it('is told next to a name that a file wrote with a pipe in the same file and an upper case letter in the name: that name by its text', async () => {
      const tenant = tenantWith();
      const heard = fill(tenant);

      const outcomes = await pushRow(
        row,
        built({ a: 'x|y', plain: '&{esv.Example.Name}' }),
        tenant
      );

      const refused = outcomes.filter(({ error }) => error);
      expect(refused.length).toBeGreaterThan(0);
      expect(guardErrorOf(refused[0])?.message).toBe(
        `Configuration names an ESV that does not exist in this tenant: &{esv.Example.Name} (id esv-Example-Name). ${BUILT_MISSING}`
      );
      expect(shown(outcomes, heard)).not.toContain(VALUE);
    });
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

describe('the push of terms-and-conditions with the text of a translation in a file (the text is part of the object)', () => {
  const row = ROWS.find(({ key }) => key === 'terms-and-conditions') as Row;
  const termsFiles = (text: string, members: Record<string, unknown> = {}) => ({
    'terms-conditions/terms-conditions.json': json({
      _id: 'selfservice.terms',
      versions: [
        { version: '0.1', termsTranslations: { en: { file: '0.1/en.html' } } },
      ],
      ...members,
    }),
    'terms-conditions/0.1/en.html': text,
  });

  it('refuses a name that the text of a translation wrote, and names it, because the file wrote it', async () => {
    const tenant = tenantWith();
    const heard = listen(tenant);

    const outcomes = await pushRow(
      row,
      termsFiles(`<p>${MISSING}</p>`),
      tenant
    );

    expect(outcomes).toHaveLength(1);
    expect(guardErrorOf(outcomes[0])?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(guardErrorOf(outcomes[0])?.message).toBe(REFUSAL);
    expect(writes(tenant)).toEqual([]);
    expect(heard.join('\n')).not.toContain('<p>');
  });

  it('tells the name of the text by its text and the name that the JSON builds by a fixed sentence', async () => {
    const tenant = tenantWith();
    tenant.state.setEnv('ESV_PART', VALUE);
    const heard = listen(tenant);

    const outcomes = await pushRow(
      row,
      termsFiles(`<p>${MISSING}</p>`, { note: BUILT }),
      tenant
    );

    expect(guardErrorOf(outcomes[0])?.message).toBe(
      `${REFUSAL} ${BUILT_MISSING}`
    );
    expect([reachableTextOf(outcomes), ...heard].join('\n')).not.toContain(
      VALUE
    );
  });
});

describe('the push of aiagents (its write rewrites the names of users and applications into ids after the guard)', () => {
  /** the tenant of a push of one AI agent, that answers the lists of the ESVs as `tenantWith` does */
  const tenantOfAnAgent = (variables: string[] = []): RoutedTenant =>
    routedTenant(
      pushRoutes({
        'GET /environment/variables': { data: page(variables) },
        'GET /environment/secrets': { data: page([]) },
      }),
      { scope: SCOPE }
    );
  const agentNaming = (reference: string) =>
    bankingReader({ ...bankingObject(), note: reference });

  it('refuses an AI agent that names an ESV that the tenant does not hold: the error is its outcome and nothing is written, not the object, not a privilege, not the owners', async () => {
    const tenant = tenantOfAnAgent();

    const outcomes = await ONE_PUSH(tenant, agentNaming(MISSING));

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].id).toBe('alpha/banking-assistant');
    expect(guardErrorOf(outcomes[0])?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(guardErrorOf(outcomes[0])?.message).toBe(REFUSAL);
    expect(writes(tenant)).toEqual([]);
    expect(esvReads(tenant).map(({ path }) => path)).toEqual([
      '/environment/variables',
      '/environment/secrets',
    ]);
  });

  it('refuses a reference of a privilege of the identity as well: the guard reads the whole object', async () => {
    const tenant = tenantOfAnAgent();
    const object = bankingObject() as {
      _aiAgentIdentity: { _privileges: { description?: string }[] };
    };
    object._aiAgentIdentity._privileges[0].description = MISSING;

    const outcomes = await ONE_PUSH(tenant, bankingReader(object));

    expect(guardErrorOf(outcomes[0])?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(writes(tenant)).toEqual([]);
  });

  it('writes the AI agent, its privileges and its owners when the tenant holds the ESV', async () => {
    const tenant = tenantOfAnAgent(['esv-example-name']);

    const outcomes = await ONE_PUSH(tenant, agentNaming(MISSING));

    expect(outcomes).toEqual([{ id: 'alpha/banking-assistant' }]);
    expect(writes(tenant).length).toBeGreaterThan(0);
    expect(esvReads(tenant)).toHaveLength(2);
  });

  it('refuses a reference that a placeholder of the file builds, with a sentence that names nothing of the object, and the value is shown nowhere', async () => {
    const tenant = tenantOfAnAgent();
    tenant.state.setEnv('ESV_PART', VALUE);
    const heard = listen(tenant);

    const outcomes = await ONE_PUSH(tenant, agentNaming(BUILT));

    expect(guardErrorOf(outcomes[0])?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(guardErrorOf(outcomes[0])?.message).toBe(BUILT_MISSING);
    expect(writes(tenant)).toEqual([]);
    const shown = [
      reachableTextOf(outcomes),
      everythingOf(outcomes[0].error),
      ...heard,
    ].join('\n');
    expect(shown).not.toContain(VALUE);
  });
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

describe('the push of scripts checks the text that its write checks as script text, and no other member', () => {
  const scripts = ROWS.find(({ key }) => key === 'scripts') as Row;

  /** The files of a script whose text is the text given. */
  const scriptWithText = (text: string, members: object = {}) => ({
    ...scripts.make('a', members),
    'realms/alpha/scripts/scripts-content/AUTHENTICATION_SERVER_SIDE/a.js':
      text,
  });

  it('a text that names a missing ESV is refused by the write, as script text, and by nothing else', async () => {
    const tenant = tenantWith();

    const outcomes = await pushRow(
      scripts,
      scriptWithText(`// ${MISSING}\n`),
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

  it('with the override, the text is checked once, as script text', async () => {
    const tenant = tenantWith();
    tenant.state.setAllowUnresolvedEsvPlaceholders(true);
    const debugged: string[] = [];
    tenant.state.setDebugHandler((message) => debugged.push(String(message)));

    const outcomes = await pushRow(
      scripts,
      scriptWithText(`// ${MISSING}\n`),
      tenant
    );

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    const checks = debugged.filter((line) => line.includes('ESV placeholder'));
    expect(checks).toHaveLength(1);
    expect(checks[0]).toContain('in script text');
  });

  it('a member of the script other than its text is not checked: the text is checked once, as script text, and nothing is checked as configuration', async () => {
    const tenant = tenantWith(['esv-example-name']);
    tenant.state.setAllowUnresolvedEsvPlaceholders(true);
    const debugged: string[] = [];
    tenant.state.setDebugHandler((message) => debugged.push(String(message)));

    await pushRow(
      scripts,
      scriptWithText(`// ${MISSING}\n`, { description: '&{esv.other.name}' }),
      tenant
    );

    const checks = debugged.filter((line) => line.includes('ESV placeholder'));
    expect(checks).toHaveLength(1);
    expect(checks[0]).toContain('in script text');
  });

  it('a member other than the text that names a missing ESV is written as it stands in the file, whatever the text holds', async () => {
    const tenant = tenantWith(['esv-example-name']);

    const outcomes = await pushRow(
      scripts,
      scriptWithText(`// ${MISSING}\n`, {
        description: '&{esv.other.name}',
        note: '&{esv.third.name}',
        [`&{esv.fourth.name}`]: 'x',
      }),
      tenant
    );

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(writes(tenant)).toHaveLength(1);
    expect(JSON.stringify(writes(tenant)[0])).toContain('&{esv.other.name}');
  });
});

describe('the push of secrets checks the description of a secret that it creates, and no other member', () => {
  const secrets = ROWS.find(({ key }) => key === 'secrets') as Row;
  const file = (members: Record<string, unknown>) => secrets.make('a', members);
  const held = () => {
    const tenant = tenantWith();
    tenant.route({
      'GET /environment/secrets': { data: page(['esv-a']) },
      'GET /environment/secrets/esv-a': {
        data: { _id: 'esv-a', encoding: 'generic', activeVersion: '1' },
      },
      'POST /environment/secrets/esv-a/versions?_action=create': {
        data: { version: '2' },
      },
    });
    return tenant;
  };

  it('refuses to create a secret whose description names a missing ESV: the error is its outcome and nothing writes it', async () => {
    const tenant = tenantWith();

    const outcomes = await pushRow(
      secrets,
      file({ description: MISSING }),
      tenant
    );

    expect(guardErrorOf(outcomes[0])?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(guardErrorOf(outcomes[0])?.message).toBe(REFUSAL);
    expect(writes(tenant)).toEqual([]);
  });

  it('creates it when the tenant holds the ESV', async () => {
    const tenant = tenantWith(['esv-example-name']);

    const outcomes = await pushRow(
      secrets,
      file({ description: MISSING }),
      tenant
    );

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(writes(tenant)).toHaveLength(1);
  });

  it('writes the version of a secret that the tenant holds without a check: its description is not sent', async () => {
    const tenant = held();

    const outcomes = await pushRow(
      secrets,
      file({ description: MISSING }),
      tenant
    );

    expect(outcomes.filter(({ error }) => error)).toEqual([]);
    expect(writes(tenant)).toHaveLength(1);
    expect(
      esvReads(tenant).filter(({ path }) => path === '/environment/variables')
    ).toEqual([]);
  });

  it.each([
    ['another member', { note: MISSING }],
    ['a member name', { [MISSING]: 'x' }],
    ['a value', { versions: [{ version: '1', valueBase64: MISSING }] }],
    ['the one value', { versions: undefined, valueBase64: MISSING }],
  ])(
    'asks for no ESV for a reference in %s, and writes the secret',
    async (_title, members) => {
      const tenant = tenantWith();

      const outcomes = await pushRow(secrets, file(members), tenant);

      expect(outcomes.filter(({ error }) => error)).toEqual([]);
      expect(writes(tenant)).toHaveLength(1);
      expect(
        esvReads(tenant).filter(({ path }) => path === '/environment/variables')
      ).toEqual([]);
    }
  );
});

describe('the push of scripts with a selection checks the text of the selected scripts only, as the push of every script checks it', () => {
  const scripts = ROWS.find(({ key }) => key === 'scripts') as Row;
  const named = (name: string, text: string) => ({
    ...scripts.make(name, {}),
    [`realms/alpha/scripts/scripts-content/AUTHENTICATION_SERVER_SIDE/${name}.js`]:
      text,
  });
  const both = (first: string, second: string) => ({
    ...named('a', first),
    ...named('b', second),
  });

  it('refuses a selected script that names a missing ESV, with the same error as the push of every script, and writes nothing', async () => {
    const tenant = tenantWith();

    const outcomes = await pushRow(
      scripts,
      both(`// ${MISSING}\n`, '// plain\n'),
      tenant,
      false,
      { id: 'a' }
    );

    expect(outcomes.map(({ id }) => id)).toEqual(['alpha/a']);
    expect(guardErrorOf(outcomes[0])?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(guardErrorOf(outcomes[0])?.message).toBe(
      'Script text names an ESV that does not exist in this tenant: &{esv.example.name} (id esv-example-name).'
    );
    expect(writes(tenant)).toEqual([]);
    expect(esvReads(tenant).map(({ path }) => path)).toEqual([
      '/environment/variables',
      '/environment/secrets',
    ]);
  });

  it('neither checks nor writes a script that names a missing ESV when it was not selected, and writes the selected one', async () => {
    const tenant = tenantWith();

    const outcomes = await pushRow(
      scripts,
      both(`// ${MISSING}\n`, '// plain\n'),
      tenant,
      false,
      { name: 'b' }
    );

    expect(outcomes).toEqual([{ id: 'alpha/b' }]);
    expect(writes(tenant)).toHaveLength(1);
    expect(JSON.stringify(writes(tenant)[0])).toContain('/scripts/b');
    // no selected script names an ESV, so the ESVs are not asked for
    expect(esvReads(tenant)).toEqual([]);
  });

  it('writes the selected scripts when the tenant holds the ESV, after one read of each list, and refuses only the one whose ESV is missing', async () => {
    const tenant = tenantWith(['esv-example-name']);
    const other = '&{esv.other.name}';

    const outcomes = await pushRow(
      scripts,
      both(`// ${MISSING}\n`, `// ${other}\n`),
      tenant,
      false,
      { prefixes: ['a', 'b'] }
    );

    expect(
      outcomes.map(({ id, error }) => [id, error ? 'error' : 'ok'])
    ).toEqual([
      ['alpha/a', 'ok'],
      ['alpha/b', 'error'],
    ]);
    expect(guardErrorOf(outcomes[1])?.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(writes(tenant)).toHaveLength(1);
    expect(esvReads(tenant)).toHaveLength(2);
  });

  it('with the override, checks the text of each selected script once as script text, and not the text of the others', async () => {
    const tenant = tenantWith();
    tenant.state.setAllowUnresolvedEsvPlaceholders(true);
    const debugged: string[] = [];
    tenant.state.setDebugHandler((message) => debugged.push(String(message)));

    const outcomes = await pushRow(
      scripts,
      both(`// ${MISSING}\n`, `// ${MISSING}\n`),
      tenant,
      false,
      { id: 'a' }
    );

    expect(outcomes).toEqual([{ id: 'alpha/a' }]);
    const checks = debugged.filter((line) => line.includes('ESV placeholder'));
    expect(checks).toHaveLength(1);
    expect(checks[0]).toContain('in script text');
  });

  it('refuses the selected script when the ESVs cannot be read, as the push of every script does', async () => {
    const tenant = tenantWith([], SCOPE_WITHOUT_ESV);

    const outcomes = await pushRow(
      scripts,
      both(`// ${MISSING}\n`, '// plain\n'),
      tenant,
      false,
      { id: 'a' }
    );

    expect(guardErrorOf(outcomes[0])?.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(writes(tenant)).toEqual([]);
  });
});

describe.each(['themes', 'services'])(
  'the push of %s with a selection checks the selected object only, as the push of every object checks it',
  (key) => {
    const row = ROWS.find((candidate) => candidate.key === key) as Row;
    const both = (
      first: Record<string, unknown>,
      second: Record<string, unknown>
    ) => filesOf(row, first, second);
    // a theme is selected by its name and a service by its id, which the rows make the same text
    const select = (name: string): ObjectSelector =>
      key === 'themes' ? { name } : { id: name };

    it('refuses a selected object that names a missing ESV, with the error of the push of every object, and writes nothing', async () => {
      const tenant = tenantWith();

      const outcomes = await pushRow(
        row,
        both({ note: MISSING }, { note: 'plain' }),
        tenant,
        false,
        select('a')
      );

      expect(outcomes).toHaveLength(1);
      expect(guardErrorOf(outcomes[0])?.code).toBe(
        'ESV_PLACEHOLDER_UNRESOLVED'
      );
      expect(guardErrorOf(outcomes[0])?.message).toBe(REFUSAL);
      expect(writes(tenant)).toEqual([]);
      expect(esvReads(tenant).map(({ path }) => path)).toEqual([
        '/environment/variables',
        '/environment/secrets',
      ]);
    });

    it('neither checks nor writes an object that names a missing ESV when it was not selected, and writes the selected one', async () => {
      const tenant = tenantWith();

      const outcomes = await pushRow(
        row,
        both({ note: MISSING }, { note: 'plain' }),
        tenant,
        false,
        select('b')
      );

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].error).toBeUndefined();
      expect(writes(tenant)).toHaveLength(1);
      expect(JSON.stringify(writes(tenant)[0])).not.toContain('esv.example');
      // no selected object names an ESV, so the ESVs are not asked for
      expect(esvReads(tenant)).toEqual([]);
    });

    it('writes the selected object when the tenant holds the ESV, after one read of each list', async () => {
      const tenant = tenantWith(['esv-example-name']);

      const outcomes = await pushRow(
        row,
        both({ note: MISSING }, { note: MISSING }),
        tenant,
        false,
        select('a')
      );

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].error).toBeUndefined();
      expect(writes(tenant)).toHaveLength(1);
      expect(esvReads(tenant)).toHaveLength(2);
    });

    it('refuses the selected object when the ESVs cannot be read, as the push of every object does', async () => {
      const tenant = tenantWith([], SCOPE_WITHOUT_ESV);

      const outcomes = await pushRow(
        row,
        both({ note: MISSING }, { note: 'plain' }),
        tenant,
        false,
        select('a')
      );

      expect(guardErrorOf(outcomes[0])?.code).toBe(
        'ESV_PLACEHOLDER_UNVERIFIED'
      );
      expect(writes(tenant)).toEqual([]);
    });
  }
);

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
      fromFiles: true,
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
