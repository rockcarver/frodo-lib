/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ApplicationOps.applicationsPush
 *
 * The applications as a file set, pushed (`pushApplicationsConfig` in `src/ops/ApplicationOps.ts`): the files of the golden
 * folder, which a pull writes, against a tenant that is an axios adapter. What is written and in which order; what refuses an
 * application before anything of it is written; and what a selection, a realm and a failed step do.
 *
 * Hermetic: made-up applications of the sample data; no tenant, no recording.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from 'node:util';
import axios, {
  AxiosError,
  type AxiosHeaders,
  type AxiosRequestConfig,
} from 'axios';
import {
  amRealm,
  listAnswer,
  routedTenant,
  type Route,
  type RoutedTenant,
} from '../test/utils/AgentFamilyKit';
import {
  APPLICATIONS,
  APPLICATIONS_GOLDEN,
  CLIENT,
  sampleInput,
} from '../test/utils/ApplicationFileSetKit';
import {
  esvListRoutes,
  everythingOf,
  reachableTextOf,
  readerOf,
  restoreAdapter,
  SCOPE_WITH_ESV_READ,
} from '../test/utils/FileSetTestKit';
import { type FileSetReader } from '../utils/FileSetUtils';
import {
  pushApplicationsConfig,
  splitApplicationsConfig,
} from './ApplicationOps';
import { FrodoError } from './FrodoError';
import { type ObjectSelector, type PushOutcome } from './OpsTypes';

afterEach(restoreAdapter);

/** The values that fill the placeholders of the client, which must be in the request that writes it and nowhere else. */
const SECRET = 'canary-client-secret-7f3a19';
const VARIABLE = 'APP_ALPHA_ZION_PORTAL_CLIENT_SECRET';

const FILES = join(APPLICATIONS_GOLDEN, 'files');

/** The files of the golden folder, by their path in the file set. */
function goldenFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[path.slice(FILES.length + 1)] = readFileSync(path, 'utf8');
    }
  };
  walk(FILES);
  return files;
}

const SSO = 'realms/alpha/applications/Matrix SSO';
const HR = 'realms/alpha/applications/Zion HR';
const PORTAL = 'realms/alpha/applications/Zion Portal';
const CIRCLE = 'realms/alpha/realm-config/saml/COT/zion-circle.json';
const SCRIPT_ID = 'a1000000-0000-4000-8000-000000000001';
const SCRIPT = `realms/alpha/scripts/scripts-config/${SCRIPT_ID}.json`;
const MAPPING = `${HR}/mappings/managedUser_systemZionhrAccounts/managedUser_systemZionhrAccounts`;

/** The golden files with the JSON of one of them changed. */
function changed(
  path: string,
  change: (data: any) => unknown,
  files = goldenFiles()
): Record<string, string> {
  const data = JSON.parse(files[path]);
  // a change either alters what it is given, or answers what the file holds instead
  const answer = change(data);
  files[path] =
    `${JSON.stringify(answer === undefined ? data : answer, null, 2)}\n`;
  return files;
}

/** The golden files without the ones whose path starts with a text. */
const without = (start: string, files = goldenFiles()) =>
  Object.fromEntries(
    Object.entries(files).filter(([path]) => !path.startsWith(start))
  );

/** The ids of the ESVs that the golden files name. */
const ESV_IDS = Object.values(goldenFiles()).flatMap((text) =>
  [...text.matchAll(/&\{esv\.([^}|]+)\}/g)].map(
    (match) => `esv-${match[1].replace(/\./g, '-')}`
  )
);

const PROVIDER_LIST = `GET ${amRealm('alpha')}/realm-config/saml2?_queryFilter=true`;

/** The names of the variables that the SAML2 providers of a set of files name. */
const providerVariablesOf = (files: Record<string, string>): string[] =>
  Object.values(files).flatMap((text) =>
    [...text.matchAll(/(?<!\\)\$\{(SAML_PROVIDERS_[A-Z0-9_]+)\}/g)].map(
      ([, name]) => name
    )
  );

/** The value that fills a variable of a provider of the files. */
const providerValueOf = (name: string): string =>
  `sample-value-of-${name.toLowerCase()}`;

/** Give the state of a tenant a value for each variable of the providers of the golden files. */
const holdProviderValues = (tenant: RoutedTenant): void => {
  for (const name of providerVariablesOf(goldenFiles())) {
    tenant.state.setEnv(name, providerValueOf(name));
  }
};

/**
 * A tenant that has no application, holds every ESV that the files name, and takes every write.
 * @param {Record<string, Route>} routes what it answers besides, or instead
 * @returns {RoutedTenant} the tenant, whose state holds the value of the secret of the client and those of the providers
 */
function pushTenant(
  routes: Record<string, Route | undefined> = {}
): RoutedTenant {
  const echo: Route = ({ body }) => ({ data: body as never });
  const tenant = routedTenant(
    {
      ...esvListRoutes(ESV_IDS),
      [APPLICATIONS('alpha')]: listAnswer(),
      [APPLICATIONS('bravo')]: listAnswer(),
      'GET /openidm/config/sync': { data: { _id: 'sync', mappings: [] } },
      [PROVIDER_LIST]: listAnswer(
        { entityId: 'https://matrix.example.com/saml2' },
        { entityId: 'urn:matrix:sp' }
      ),
      'PUT *': echo,
      'POST *': echo,
      ...routes,
    },
    { scope: SCOPE_WITH_ESV_READ }
  );
  tenant.state.setEnv(VARIABLE, SECRET);
  holdProviderValues(tenant);
  return tenant;
}

const push = (
  tenant: RoutedTenant,
  files: Record<string, string> | FileSetReader = goldenFiles(),
  options: {
    realm?: string;
    select?: ObjectSelector;
    realmOrder?: 'folder-name';
  } = {}
) =>
  pushApplicationsConfig({
    reader:
      typeof (files as FileSetReader).readFile === 'function'
        ? (files as FileSetReader)
        : readerOf(files as Record<string, string>),
    state: tenant.state,
    ...options,
  });

/** Whether a request writes: the list of the agent groups is read with a POST. */
const isWrite = ({ method, path }: { method: string; path: string }) =>
  method !== 'GET' && !path.includes('_action=nextdescendents');

/** The requests that write, with the ids that a push makes for new applications replaced. */
const writes = (tenant: RoutedTenant) =>
  tenant
    .requests()
    .filter(isWrite)
    .map(
      ({ method, path }) =>
        `${method} ${path.replace(/_application\/[0-9a-f-]{36}/, '_application/<new>')}`
    );

/** The requests that write, as they were sent. */
const writeRequests = (tenant: RoutedTenant) =>
  tenant.requests().filter(isWrite);

/** The bodies of the requests that write to a path that holds a text. */
const bodies = (tenant: RoutedTenant, part: string): any[] =>
  tenant
    .requests()
    .filter(({ method, path }) => method !== 'GET' && path.includes(part))
    .map(({ body }) => body);

const failed = (outcomes: PushOutcome[]) =>
  outcomes.filter(({ error }) => error).map(({ id }) => id);

/** The messages of the whole chain of the error of the one outcome that failed. */
function failureOf(outcomes: PushOutcome[], id?: string): string {
  const found = outcomes.filter(
    (outcome) => outcome.error && (id === undefined || outcome.id === id)
  );
  expect(found).toHaveLength(1);
  return (found[0].error as FrodoError).getCombinedMessage();
}

const ALPHA = amRealm('alpha');
const only = (name: string) => ({ realm: 'alpha', select: { name } });

describe('what a push writes', () => {
  it('writes each application step by step, and its record last: scripts, connector, mappings, client, providers, circles of trust', async () => {
    const tenant = pushTenant();

    const outcomes = await push(tenant);

    expect(outcomes).toEqual([
      { id: 'alpha/Matrix SSO' },
      { id: 'alpha/Zion HR' },
      { id: 'alpha/Zion Portal' },
      { id: 'bravo/Matrix Public/SPA' },
      { id: 'bravo/Zion Bookmark' },
    ]);
    expect(writes(tenant)).toEqual([
      `POST ${ALPHA}/realm-config/saml2/hosted/?_action=create`,
      `POST ${ALPHA}/realm-config/saml2/remote/?_action=importEntity`,
      `PUT ${ALPHA}/realm-config/saml2/remote/dXJuOm1hdHJpeDpzcA`,
      `POST ${ALPHA}/realm-config/federation/circlesoftrust/?_action=create`,
      'PUT /openidm/managed/alpha_application/<new>',
      'PUT /openidm/config/provisioner.openicf/zionhr',
      'PUT /openidm/config/mapping/managedUser_systemZionhrAccounts',
      'PUT /openidm/config/sync',
      'PUT /openidm/managed/alpha_application/<new>',
      `PUT ${ALPHA}/scripts/${SCRIPT_ID}`,
      `PUT ${ALPHA}/realm-config/agents/OAuth2Client/zion-portal`,
      'PUT /openidm/managed/alpha_application/<new>',
      `PUT ${amRealm('bravo')}/realm-config/agents/OAuth2Client/matrix-spa`,
      'PUT /openidm/managed/bravo_application/<new>',
      'PUT /openidm/managed/bravo_application/<new>',
    ]);
  });

  it('reads the list of the applications of a realm once', async () => {
    const tenant = pushTenant();

    await push(tenant);

    expect(
      tenant
        .seen()
        .filter((line) =>
          /GET \/openidm\/managed\/\w+_application\?/.test(line)
        )
        .map((line) => /managed\/(\w+)\?/.exec(line)[1])
    ).toEqual(['alpha_application', 'bravo_application']);
  });

  it('sends the secret of a client as coreOAuth2ClientConfig.userpassword, and none of what the platform sets', async () => {
    const tenant = pushTenant();

    await push(tenant, goldenFiles(), only('Zion Portal'));

    const [body] = bodies(tenant, 'OAuth2Client/zion-portal');
    expect(body.coreOAuth2ClientConfig.userpassword).toBe(SECRET);
    expect(body.coreOAuth2ClientConfig.clientType).toBe('Confidential');
    expect(body).not.toHaveProperty('userpassword');
    expect(body).not.toHaveProperty('_id');
    expect(body).not.toHaveProperty('lastModifiedDate');
    // what a pull escaped is text again
    expect(body.coreOAuth2ClientConfig.clientName).toEqual([
      'Zion – naïve ${oracle}',
    ]);
  });

  it('sends the secret and the key set of a file that a pull wrote earlier, whose variables are named after the application', async () => {
    const earlier = 'APP_ALPHA_ZION_PORTAL_CLIENT_SECRET_91544D4E';
    const earlierKeys = 'APP_ALPHA_ZION_PORTAL_JWKSET_91544D4E';
    const keys = JSON.stringify({ keys: [{ kty: 'oct', k: 'c2FtcGxl' }] });
    const tenant = pushTenant();
    tenant.state.setEnv(earlier, `${SECRET}-earlier`);
    tenant.state.setEnv(earlierKeys, keys);

    const outcomes = await push(
      tenant,
      changed(`${PORTAL}/oauth2-client.json`, (client) => {
        client.userpassword = `\${${earlier}}`;
        client.signEncOAuth2ClientConfig.jwkSet = `\${${earlierKeys}}`;
      }),
      only('Zion Portal')
    );

    expect(failed(outcomes)).toEqual([]);
    const [body] = bodies(tenant, 'OAuth2Client/zion-portal');
    expect(body.coreOAuth2ClientConfig.userpassword).toBe(`${SECRET}-earlier`);
    expect(body.signEncOAuth2ClientConfig.jwkSet).toBe(keys);
  });

  it('adds no secret to a client whose file holds none', async () => {
    const tenant = pushTenant();

    await push(tenant, goldenFiles(), { realm: 'bravo' });

    const [body] = bodies(tenant, 'OAuth2Client/matrix-spa');
    // `null` keeps the secret that the tenant holds, as a write of an export does
    expect(body.coreOAuth2ClientConfig.userpassword).toBeNull();
    expect(body).not.toHaveProperty('userpassword');
  });

  it('refuses a client file whose coreOAuth2ClientConfig cannot hold the secret', async () => {
    const tenant = pushTenant();

    const outcomes = await push(
      tenant,
      changed(`${PORTAL}/oauth2-client.json`, (client) => {
        client.coreOAuth2ClientConfig = 'Confidential';
      }),
      only('Zion Portal')
    );

    expect(failureOf(outcomes)).toContain('is not an object');
    expect(tenant.requests()).toEqual([]);
  });

  it('refuses a client file with two different secrets, and takes one that says the same twice', async () => {
    const both = (nested: string) =>
      changed(`${PORTAL}/oauth2-client.json`, (client) => {
        client.coreOAuth2ClientConfig.userpassword = nested;
      });

    const different = pushTenant();
    expect(
      failureOf(await push(different, both('another'), only('Zion Portal')))
    ).toContain('holds two different secrets');
    expect(different.requests()).toEqual([]);

    const same = pushTenant();
    expect(
      failed(await push(same, both(`\${${VARIABLE}}`), only('Zion Portal')))
    ).toEqual([]);
    expect(
      bodies(same, 'OAuth2Client')[0].coreOAuth2ClientConfig.userpassword
    ).toBe(SECRET);
  });

  const KEYS = JSON.stringify({ keys: [{ kty: 'oct', k: 'c2FtcGxl' }] });
  it.each([
    ['as JSON text', KEYS],
    [
      'as JSON text that was escaped by hand',
      JSON.stringify(KEYS).slice(1, -1),
    ],
  ])(
    'fills a key set from a variable that holds it %s, and escapes it once',
    async (_words, value) => {
      const tenant = pushTenant();
      tenant.state.setEnv('APP_ALPHA_ZION_PORTAL_JWKSET', value);

      await push(
        tenant,
        changed(`${PORTAL}/oauth2-client.json`, (client) => {
          client.signEncOAuth2ClientConfig.jwkSet =
            '${APP_ALPHA_ZION_PORTAL_JWKSET}';
        }),
        only('Zion Portal')
      );

      expect(
        bodies(tenant, 'OAuth2Client')[0].signEncOAuth2ClientConfig.jwkSet
      ).toBe(KEYS);
    }
  );

  it.each([
    ['the secret of the client', VARIABLE],
    ['a key set', 'APP_ALPHA_ZION_PORTAL_JWKSET'],
  ])(
    'sends nothing for an application when the value for %s is empty',
    async (_words, variable) => {
      const tenant = pushTenant();
      tenant.state.setEnv('APP_ALPHA_ZION_PORTAL_JWKSET', '{"keys":[]}');
      tenant.state.setEnv(variable, '');

      const outcomes = await push(
        tenant,
        changed(`${PORTAL}/oauth2-client.json`, (client) => {
          client.signEncOAuth2ClientConfig = {
            jwkSet: '${APP_ALPHA_ZION_PORTAL_JWKSET}',
          };
        }),
        only('Zion Portal')
      );

      // the value of the other variable is there, so the empty one is what refuses the file
      expect(failureOf(outcomes)).toContain(
        'holds a placeholder at a member that holds a secret, and the value for it is empty'
      );
      expect(tenant.requests()).toEqual([]);
    }
  );

  it('creates an application under a new id, with what its file holds and never with who has access', async () => {
    const tenant = pushTenant();
    const files = changed(`${PORTAL}/application.json`, (record) => ({
      ...record,
      _id: 'from-another-tenant',
      _rev: '1',
      members: [{ _ref: 'managed/alpha_user/neo' }],
      owners: [{ _ref: 'managed/alpha_user/neo' }],
      roles: [{ _ref: 'managed/alpha_role/zion' }],
      glossary: { one: 'two' },
    }));

    await push(tenant, files, only('Zion Portal'));

    const [body] = bodies(tenant, '_application/');
    expect(body._id).toMatch(/^[0-9a-f]{8}-[0-9a-f-]{27}$/);
    expect(
      Object.keys(body).filter((member) =>
        ['_rev', 'members', 'owners', 'roles', 'glossary'].includes(member)
      )
    ).toEqual([]);
    expect(body.name).toBe('Zion Portal');
    expect(body.ssoEntities).toEqual({ oidcId: 'zion-portal' });
  });

  it('updates the application of the tenant that has the name, under its id', async () => {
    const tenant = pushTenant({
      [APPLICATIONS('alpha')]: listAnswer(
        { _id: 'another', name: 'Zion HR' },
        { _id: 'the-portal', name: 'Zion Portal' }
      ),
    });

    await push(tenant, goldenFiles(), only('Zion Portal'));

    expect(writes(tenant).at(-1)).toBe(
      'PUT /openidm/managed/alpha_application/the-portal'
    );
    expect(bodies(tenant, '_application/')[0]._id).toBe('the-portal');
  });

  it('asks the tenant to create only an application that it has none of by name, and updates the one that it has', async () => {
    const tenant = pushTenant({
      [APPLICATIONS('alpha')]: listAnswer({ _id: 'hr-id', name: 'Zion HR' }),
    });
    // a create and an update are one request but for this header: the tenant refuses `*` for an id that it holds
    const sent: [string, unknown][] = [];
    const tenantAdapter = axios.defaults.adapter as (
      config: AxiosRequestConfig
    ) => Promise<never>;
    axios.defaults.adapter = async (config) => {
      if (config.method === 'put' && config.url.includes('_application/')) {
        sent.push([
          JSON.parse(config.data as string).name,
          (config.headers as AxiosHeaders).get('If-None-Match') ?? 'none',
        ]);
      }
      return tenantAdapter(config);
    };

    await push(tenant, goldenFiles(), { realm: 'alpha' });

    expect(sent).toEqual([
      ['Matrix SSO', '*'],
      ['Zion HR', 'none'],
      ['Zion Portal', '*'],
    ]);
  });

  it('sends the same writes when the same files are pushed again to the tenant that they made', async () => {
    const first = pushTenant();
    expect(failed(await push(first))).toEqual([]);
    const made = (realm: string) =>
      listAnswer(
        ...writeRequests(first)
          .filter(({ path }) => path.includes(`/${realm}_application/`))
          .map(({ body }) => {
            const { _id, name } = body as { _id: string; name: string };
            return { _id, name };
          })
      );
    const writtenFirst = writeRequests(first);
    const second = pushTenant({
      [APPLICATIONS('alpha')]: made('alpha'),
      [APPLICATIONS('bravo')]: made('bravo'),
    });

    expect(failed(await push(second))).toEqual([]);

    expect(writeRequests(second)).toEqual(writtenFirst);
  });

  it('reads each file once, so that what is written is what was checked', async () => {
    const inner = readerOf(goldenFiles());
    const read = new Set<string>();
    const reader: FileSetReader = {
      listDirectory: (path) => inner.listDirectory(path),
      async readFile(path) {
        if (read.has(path)) throw new Error(`${path} was read before`);
        read.add(path);
        return inner.readFile(path);
      },
    };
    const tenant = pushTenant();

    expect(failed(await push(tenant, reader))).toEqual([]);

    expect(writes(tenant)).toHaveLength(15);
  });

  it.each([
    [
      'the identity provider',
      `${SSO}/saml/idp.json`,
      (config: any) => {
        config.identityProvider.assertionProcessing = {
          attributeMapper: { attributeMapperScript: SCRIPT_ID },
        };
      },
    ],
    [
      'the service provider',
      `${SSO}/saml/sp.json`,
      (config: any) => {
        config.serviceProvider.assertionProcessing = {
          adapter: { spAdapterScript: SCRIPT_ID },
        };
      },
    ],
  ])(
    'writes a script that %s uses before the providers',
    async (_words, path, names) => {
      const tenant = pushTenant();

      const outcomes = await push(
        tenant,
        changed(path, ({ config }) => names(config)),
        only('Matrix SSO')
      );

      expect(failed(outcomes)).toEqual([]);
      expect(writes(tenant)[0]).toBe(`PUT ${ALPHA}/scripts/${SCRIPT_ID}`);
      expect(
        writes(tenant).filter((line) => line.includes('/saml2/'))
      ).not.toHaveLength(0);
    }
  );

  it('writes one provider once when both ids of the record name it', async () => {
    const tenant = pushTenant();
    const files = without(
      `${SSO}/saml/sp.json`,
      changed(`${SSO}/application.json`, (record) => {
        record.ssoEntities.spPrivateId = record.ssoEntities.idpPrivateId;
      })
    );

    expect(failed(await push(tenant, files, only('Matrix SSO')))).toEqual([]);
    expect(writes(tenant).filter((line) => line.includes('/saml2/'))).toEqual([
      `POST ${ALPHA}/realm-config/saml2/hosted/?_action=create`,
    ]);
  });

  it('takes the identity provider for hosted and the service provider for remote when the record says nothing', async () => {
    const tenant = pushTenant();
    const files = changed(`${SSO}/application.json`, (record) => {
      delete record.ssoEntities.idpLocation;
      record.ssoEntities.spLocation = 'somewhere';
    });

    await push(tenant, files, only('Matrix SSO'));

    expect(bodies(tenant, '/saml2/hosted/')[0].entityId).toBe(
      'https://matrix.example.com/saml2'
    );
    expect(bodies(tenant, '/saml2/remote/')).not.toHaveLength(0);
    expect(writes(tenant)).toContain(
      `POST ${ALPHA}/realm-config/saml2/remote/?_action=importEntity`
    );
  });

  it('puts a provider where the record says it lives', async () => {
    const tenant = pushTenant();
    const files = changed(`${SSO}/application.json`, (record) => {
      record.ssoEntities.idpLocation = 'remote';
      record.ssoEntities.spLocation = 'hosted';
    });

    await push(tenant, files, only('Matrix SSO'));

    expect(writes(tenant).filter((line) => line.includes('/saml2/'))).toEqual(
      expect.arrayContaining([
        `POST ${ALPHA}/realm-config/saml2/remote/?_action=importEntity`,
        `POST ${ALPHA}/realm-config/saml2/hosted/?_action=create`,
      ])
    );
    expect(bodies(tenant, '/saml2/hosted/')[0].entityId).toBe('urn:matrix:sp');
  });

  it.each([
    "require('zionLib')",
    'require("zionLib")',
    "require( 'zionLib' )",
    "require(\n  'zionLib'\n)",
  ])(
    'writes the library of %j before the script that requires it, and leaves a script that is in no file to the tenant',
    async (call) => {
      const tenant = pushTenant();
      const files = goldenFiles();
      files['realms/alpha/scripts/scripts-config/lib.json'] = `${JSON.stringify(
        {
          _id: 'lib',
          context: 'LIBRARY',
          default: false,
          language: 'JAVASCRIPT',
          name: 'zionLib',
          script: { file: 'scripts-content/LIBRARY/zionLib.js' },
        }
      )}\n`;
      files['realms/alpha/scripts/scripts-content/LIBRARY/zionLib.js'] =
        'exports.zion = 1;\n';
      files[
        'realms/alpha/scripts/scripts-content/OAUTH2_VALIDATE_SCOPE/Zion Scope Check.js'
      ] = `var lib = ${call};\n`;
      const client = changed(
        `${PORTAL}/oauth2-client.json`,
        (data) => {
          data.overrideOAuth2ClientConfig.accessTokenModificationScript =
            'b2000000-0000-4000-8000-000000000002';
        },
        files
      );

      expect(failed(await push(tenant, client, only('Zion Portal')))).toEqual(
        []
      );
      expect(
        writes(tenant).filter((line) => line.includes('/scripts/'))
      ).toEqual([
        `PUT ${ALPHA}/scripts/lib`,
        `PUT ${ALPHA}/scripts/${SCRIPT_ID}`,
      ]);
    }
  );

  it('writes only what the record names, whatever else the folder holds', async () => {
    const tenant = pushTenant();
    const files = goldenFiles();
    files[`${HR}/mappings/other/other.json`] = '{"name":"other"}\n';
    files[`${HR}/mappings/broken/broken.json`] = '{';
    files[`${HR}/oauth2-client.json`] = '{"_id":"not-named"}\n';
    files[`${HR}/saml/idp.json`] = files[`${SSO}/saml/idp.json`];

    expect(failed(await push(tenant, files, only('Zion HR')))).toEqual([]);
    expect(writes(tenant)).toEqual([
      'PUT /openidm/config/provisioner.openicf/zionhr',
      'PUT /openidm/config/mapping/managedUser_systemZionhrAccounts',
      'PUT /openidm/config/sync',
      'PUT /openidm/managed/alpha_application/<new>',
    ]);
    expect(
      bodies(tenant, '/config/sync')[0].mappings.map((m: any) => m.name)
    ).toEqual(['systemZionhrAccounts_managedUser']);
  });

  it.each([
    ['goes up and out of the folder', '../../outside.js'],
    ['is absolute', '/outside.js'],
    ['starts with a drive letter', 'C:outside.js'],
  ])(
    'writes nothing of an application whose mapping has a script reference that %s',
    async (_words, file) => {
      const tenant = pushTenant();
      const files = changed(`${MAPPING}.json`, (mapping) => {
        mapping.onUpdate = { type: 'text/javascript', file };
      });

      const outcomes = await push(tenant, files, only('Zion HR'));

      expect(failureOf(outcomes)).toContain(
        'a script of the mapping refers to a file outside the folder of the mapping'
      );
      expect(writes(tenant)).toEqual([]);
    }
  );

  it('pushes only the circles of trust that list a provider of the application', async () => {
    const tenant = pushTenant();
    const files = goldenFiles();
    files['realms/alpha/realm-config/saml/COT/other.json'] = `${JSON.stringify({
      _id: 'other',
      trustedProviders: ['urn:somebody:else|saml2'],
    })}\n`;

    await push(tenant, files, only('Matrix SSO'));

    expect(bodies(tenant, 'circlesoftrust').map((body) => body._id)).toEqual([
      'zion-circle',
    ]);
  });

  it.each([
    [undefined, ['root', 'alpha', 'bravo']],
    ['folder-name' as const, ['alpha', 'bravo', 'root']],
  ])(
    'visits the realms in the order %s asks for, the root realm of another deployment than Cloud too',
    async (realmOrder, order) => {
      const tenant = pushTenant({
        'GET /openidm/managed/application?*': listAnswer(),
      });
      tenant.state.setDeploymentType('forgeops');
      const files = goldenFiles();
      files['realms/root/applications/Zion Root/application.json'] =
        `${JSON.stringify({ name: 'Zion Root' })}\n`;

      const outcomes = await push(tenant, files, { realmOrder });

      expect(failed(outcomes)).toEqual([]);
      expect([...new Set(outcomes.map(({ id }) => id.split('/')[0]))]).toEqual(
        order
      );
    }
  );
});

/** A record of the portal with a change, which refuses the application: what the message says. */
const hostileRecords: [string, (record: any) => unknown, RegExp][] = [
  ['a record that is a list', () => [], /not an object/],
  ['a record that is null', () => null, /not an object/],
  ['no name', (r) => void delete r.name, /no name that is a text/],
  ['a name that is a number', (r) => void (r.name = 7), /no name that is/],
  ['the name .', (r) => void (r.name = '.'), /not a name that a folder/],
  ['the name ..', (r) => void (r.name = '..'), /not a name that a folder/],
  ['ssoEntities as a text', (r) => void (r.ssoEntities = 'x'), /ssoEntities/],
  [
    'an oidcId that is not a text',
    (r) => void (r.ssoEntities.oidcId = { a: 1 }),
    /not a text/,
  ],
  ...[
    ['with a slash', 'a/b'],
    ['that is ..', '..'],
    ['with a placeholder opener', '\\${x}'],
    ['with a control character', 'a\u0001b'],
    ['with a lone surrogate', 'a\ud800b'],
  ].flatMap(([words, id]): [string, (record: any) => unknown, RegExp][] => [
    [
      `an oidcId ${words}`,
      (r) => void (r.ssoEntities.oidcId = id),
      /oidcId is not one name/,
    ],
    [
      `a connectorId ${words}`,
      (r) => void (r.connectorId = id),
      /connectorId is not one name/,
    ],
  ]),
  // an entity id is a URL as a rule, so a slash is no fault of one: a placeholder opener and a control character are
  ...['${x}', 'a\u0001b'].map(
    (id): [string, (record: any) => unknown, RegExp] => [
      `the entity id ${JSON.stringify(id)}`,
      (r) =>
        void (r.ssoEntities.idpPrivateId = Buffer.from(id).toString('base64')),
      /entity id/,
    ]
  ),
  [
    'mappingNames as a text',
    (r) => void (r.mappingNames = 'ab'),
    /mappingNames/,
  ],
  [
    'a mapping name that is ..',
    (r) => void (r.mappingNames = ['a', '..']),
    /mappingNames/,
  ],
];

describe('what refuses an application, with no request at all', () => {
  it.each(hostileRecords)('%s', async (_words, change, message) => {
    const tenant = pushTenant();
    const files = changed(`${PORTAL}/application.json`, change as never);

    const outcomes = await push(
      tenant,
      without(SSO, without(HR, without('realms/bravo', files)))
    );

    expect(failureOf(outcomes)).toMatch(message);
    expect(tenant.requests()).toEqual([]);
  });

  const onlyPortal = () =>
    without(SSO, without(HR, without('realms/bravo', goldenFiles())));

  it('a record file that is not JSON, and a folder without one', async () => {
    const broken = onlyPortal();
    broken[`${PORTAL}/application.json`] = '{';
    const tenant = pushTenant();
    expect(failureOf(await push(tenant, broken))).toContain(
      `Error parsing JSON from ${PORTAL}/application.json`
    );

    expect(
      failureOf(
        await push(tenant, without(`${PORTAL}/application.json`, onlyPortal()))
      )
    ).toContain('has no application.json');
    expect(tenant.requests()).toEqual([]);
  });

  it.each(['..', 'a/b', 'a\u0001b'])(
    'a folder that the reader lists with the name %j, which it is never asked for',
    async (name) => {
      const asked: string[] = [];
      const reader: FileSetReader = {
        async listDirectory(path) {
          asked.push(path);
          return path === 'realms/alpha/applications'
            ? [{ name, isDirectory: true }]
            : [];
        },
        async readFile(path) {
          asked.push(path);
          return '{}';
        },
      };
      const tenant = pushTenant();

      const outcomes = await push(tenant, reader, { realm: 'alpha' });

      expect(failureOf(outcomes)).toContain('not one name of a file');
      expect(asked).toEqual(['realms/alpha/applications']);
      expect(tenant.requests()).toEqual([]);
    }
  );

  it.each([
    ['the client file', PORTAL, 'oauth2-client.json', 'Zion Portal'],
    ['a provider file', SSO, 'saml/sp.json', 'Matrix SSO'],
    ['the connector file', HR, 'connector.json', 'Zion HR'],
  ])(
    'a folder that lacks %s, which the record names',
    async (_words, folder, file, name) => {
      const tenant = pushTenant();

      const outcomes = await push(
        tenant,
        without(`${folder}/${file}`),
        only(name)
      );

      expect(failureOf(outcomes)).toContain(
        `is incomplete: the record names objects whose files are missing (${file})`
      );
      expect(tenant.requests()).toEqual([]);
    }
  );

  it('a folder that lacks a mapping that the record names', async () => {
    const tenant = pushTenant();

    const outcomes = await push(
      tenant,
      without(MAPPING.slice(0, MAPPING.lastIndexOf('/'))),
      only('Zion HR')
    );

    expect(failureOf(outcomes)).toContain(
      'the mapping managedUser_systemZionhrAccounts'
    );
    expect(tenant.requests()).toEqual([]);
  });

  it.each([
    [
      'a client with another id',
      'Zion Portal',
      `${PORTAL}/oauth2-client.json`,
      (data: any) => void (data._id = 'somebody-else'),
      /is not the object that ssoEntities\.oidcId/,
    ],
    [
      'a provider with another entity id',
      'Matrix SSO',
      `${SSO}/saml/sp.json`,
      (data: any) => {
        data.config.entityId = 'urn:somebody:else';
        delete data.config._id;
      },
      /is not the object that ssoEntities of the record/,
    ],
    [
      'a connector with another id',
      'Zion HR',
      `${HR}/connector.json`,
      (data: any) => void (data._id = 'provisioner.openicf/other'),
      /is not the object that connectorId/,
    ],
    [
      'a connector file that holds another config entity',
      'Zion HR',
      `${HR}/connector.json`,
      (data: any) => void (data._id = 'sync'),
      /connector\.json/,
    ],
    [
      'a mapping with another name',
      'Zion HR',
      `${MAPPING}.json`,
      (data: any) => {
        data.name = 'somebody_else';
        data._id = 'mapping/somebody_else';
      },
      /the mapping managedUser_systemZionhrAccounts/,
    ],
    [
      'a mapping whose _id is another one',
      'Zion HR',
      `${MAPPING}.json`,
      (data: any) => void (data._id = 'mapping/somebody_else'),
      /mappings\/managedUser_systemZionhrAccounts.*cannot be used: its _id/,
    ],
  ])(
    'a file that names another object than the record: %s',
    async (_words, name, path, change, message) => {
      const tenant = pushTenant();

      const outcomes = await push(tenant, changed(path, change), only(name));

      expect(failureOf(outcomes)).toMatch(message);
      expect(tenant.requests()).toEqual([]);
    }
  );

  it.each([
    ['Matrix SSO', `${SSO}/saml/idp.json`, `${SSO}/saml/idp.json`],
    ['Zion HR', `${HR}/connector.json`, `${HR}/connector.json`],
    ['Zion HR', `${MAPPING}.json`, `${MAPPING}.json`],
    ['Zion Portal', `${PORTAL}/oauth2-client.json`, 'oauth2-client.json'],
  ])(
    'a file of %s that is not JSON, named by its path in the folder of the application',
    async (name, path, named) => {
      const tenant = pushTenant();
      const files = goldenFiles();
      files[path] = '{';

      const outcomes = await push(tenant, files, only(name));

      expect(failureOf(outcomes)).toContain(named);
      expect(failureOf(outcomes)).not.toContain('sync/');
      expect(failureOf(outcomes)).not.toContain('realm-config/saml/hosted');
      expect(tenant.requests()).toEqual([]);
    }
  );

  it('a mapping whose script file is missing, so that the connector is not written either', async () => {
    const tenant = pushTenant();

    const outcomes = await push(
      tenant,
      without(`${MAPPING}.onUpdate.js`),
      only('Zion HR')
    );

    expect(failureOf(outcomes)).toContain(
      `The mapping of ${MAPPING}.json cannot be used`
    );
    expect(tenant.requests()).toEqual([]);
  });

  it('a reader that gives no text for a file', async () => {
    const inner = readerOf(goldenFiles());
    const reader: FileSetReader = {
      listDirectory: (path) => inner.listDirectory(path),
      readFile: async (path) =>
        path === `${PORTAL}/oauth2-client.json`
          ? (7 as unknown as string)
          : inner.readFile(path),
    };
    const tenant = pushTenant();

    const outcomes = await push(tenant, reader, only('Zion Portal'));

    expect(failureOf(outcomes)).toContain(
      `The reader did not return text for ${PORTAL}/oauth2-client.json`
    );
    expect(tenant.requests()).toEqual([]);
  });

  it('a folder of the realms that is named like the key of the default realm', async () => {
    const tenant = pushTenant();
    const files = {
      'realms/__default__realm__/applications/Zion/application.json':
        '{"name":"Zion"}\n',
    };

    expect(failureOf(await push(tenant, files))).toContain(
      'not the name of a realm'
    );
    expect(tenant.requests()).toEqual([]);
  });

  it('a placeholder without a value: the message names it, and the other applications are pushed', async () => {
    const tenant = pushTenant();
    tenant.state.setEnvs({}, true);
    holdProviderValues(tenant);

    const outcomes = await push(tenant, goldenFiles(), { realm: 'alpha' });

    expect(failed(outcomes)).toEqual(['alpha/Zion Portal']);
    expect(failureOf(outcomes)).toContain(VARIABLE);
    expect(writes(tenant).join('\n')).not.toMatch(/OAuth2Client|\/scripts\//);
    expect(writes(tenant)).toContain(
      'PUT /openidm/config/provisioner.openicf/zionhr'
    );
  });

  it('a script that is used and whose file cannot be used', async () => {
    const tenant = pushTenant();
    const files = goldenFiles();
    files[SCRIPT] = '{';

    const outcomes = await push(tenant, files, only('Zion Portal'));

    expect(failureOf(outcomes)).toContain(SCRIPT);
    expect(tenant.requests()).toEqual([]);
  });

  it('a circle of trust file that cannot be used, for an application with a provider only', async () => {
    const tenant = pushTenant();
    const files = goldenFiles();
    files[CIRCLE] = '{';

    const outcomes = await push(tenant, files, { realm: 'alpha' });

    expect(failed(outcomes)).toEqual(['alpha/Matrix SSO']);
    expect(failureOf(outcomes)).toContain(CIRCLE);
    expect(writes(tenant).join('\n')).not.toContain('saml2');
  });

  it('a name that two applications of the tenant have', async () => {
    const tenant = pushTenant({
      [APPLICATIONS('alpha')]: listAnswer(
        { _id: 'one', name: 'Zion HR' },
        { _id: 'two', name: 'Zion HR' }
      ),
    });

    const outcomes = await push(tenant, goldenFiles(), only('Zion HR'));

    expect(failureOf(outcomes)).toContain(
      'More than one application of the realm has this name'
    );
    expect(writes(tenant)).toEqual([]);
  });

  it('an application of the tenant of this name whose id a request cannot have', async () => {
    const tenant = pushTenant({
      [APPLICATIONS('alpha')]: listAnswer({ _id: '../x', name: 'Zion HR' }),
    });

    const outcomes = await push(tenant, goldenFiles(), only('Zion HR'));

    expect(failureOf(outcomes)).toContain('is not one name');
    expect(writes(tenant)).toEqual([]);
  });

  it('a second folder whose record has the name of an earlier one', async () => {
    const tenant = pushTenant();
    const files = goldenFiles();
    files['realms/alpha/applications/Zion Portal copy/application.json'] =
      files[`${PORTAL}/application.json`].replace('zion-portal', 'other');

    const outcomes = await push(tenant, files, { realm: 'alpha' });

    const copy = 'realms/alpha/applications/Zion Portal copy/application.json';
    expect(failed(outcomes)).toEqual([copy]);
    expect(failureOf(outcomes)).toContain(`${PORTAL}/application.json`);
    expect(writes(tenant).join('\n')).not.toContain('OAuth2Client/other');
    expect(bodies(tenant, '_application/').map(({ name }) => name)).toEqual([
      'Matrix SSO',
      'Zion HR',
      'Zion Portal',
    ]);
  });

  it('an ESV that Zion HR names and the tenant does not hold: nothing of the application is written', async () => {
    const tenant = pushTenant(
      esvListRoutes(ESV_IDS.filter((id) => !id.includes('connector')))
    );

    const outcomes = await push(tenant, goldenFiles(), only('Zion HR'));

    expect(failureOf(outcomes)).toContain('do not exist');
    expect(writes(tenant)).toEqual([]);
  });

  it('an ESV that a provider of Matrix SSO names and the tenant does not hold: nothing of the application is written', async () => {
    const tenant = pushTenant();
    const files = changed(`${SSO}/saml/idp.json`, (provider) => {
      provider.config.identityProvider.advanced.note = '&{esv.zion.nowhere}';
    });

    const outcomes = await push(tenant, files, only('Matrix SSO'));

    expect(failureOf(outcomes)).toContain('does not exist');
    expect(writes(tenant)).toEqual([]);
  });

  it('a reference to an ESV at a secret of a provider: nothing of the application is written, and the variable is named', async () => {
    const tenant = pushTenant();
    const files = changed(`${SSO}/saml/sp.json`, (provider) => {
      provider.config.serviceProvider.assertionContent.basicAuthentication.password =
        '&{esv.zion.scope}';
    });
    const [variable] = providerVariablesOf({
      sp: goldenFiles()[`${SSO}/saml/sp.json`],
    });

    const outcomes = await push(tenant, files, only('Matrix SSO'));

    expect(failureOf(outcomes)).toContain(`${SSO}/saml/sp.json`);
    expect(failureOf(outcomes)).toContain(`write \${${variable}}`);
    expect(writes(tenant)).toEqual([]);
  });

  it('an ESV that only a circle of trust of a provider names', async () => {
    const tenant = pushTenant();
    const files = changed(CIRCLE, (circle) => {
      circle.description = '&{esv.zion.nowhere}';
    });

    const outcomes = await push(tenant, files, only('Matrix SSO'));

    expect(failureOf(outcomes)).toContain('does not exist');
    expect(writes(tenant)).toEqual([]);
  });

  it('an ESV that only the record names', async () => {
    const tenant = pushTenant();
    const files = changed(`${PORTAL}/application.json`, (record) => {
      record.url = 'https://&{esv.zion.nowhere}/';
    });

    const outcomes = await push(tenant, files, only('Zion Portal'));

    expect(failureOf(outcomes)).toContain('zion');
    expect(writes(tenant)).toEqual([]);
  });
});

const PORTAL_CLIENT = `${PORTAL}/oauth2-client.json`;
const READ = CLIENT('alpha', 'zion-portal');
const GROUPS = `POST ${ALPHA}/realm-config/agents/groups?_action=nextdescendents`;
const NOT_THERE: Route = {
  status: 404,
  data: { code: 404, message: 'Not Found' },
};
const SERVER_ERROR: Route = {
  status: 500,
  data: { message: 'answered-500' },
};

/** A property as the writable shape of a tenant holds it: set on the object, or inherited. */
const set = (value: unknown) => ({ inherited: false, value });
const inherited = (value: unknown) => ({ inherited: true, value });

/** A change of a client file. */
type Change = (client: any) => void;

/** The golden files with the client of the portal without its `userpassword`, then changed. */
const portal = (...changes: Change[]) =>
  changed(PORTAL_CLIENT, (client) => {
    delete client.userpassword;
    for (const change of changes) change(client);
  });

const type =
  (clientType: unknown): Change =>
  (client) => {
    client.coreOAuth2ClientConfig.clientType = clientType;
  };
const noType: Change = (client) => {
  delete client.coreOAuth2ClientConfig.clientType;
};
const method =
  (name: unknown): Change =>
  (client) => {
    client.advancedOAuth2ClientConfig.tokenEndpointAuthMethod = name;
  };
const algorithm =
  (property: string, value: unknown): Change =>
  (client) => {
    client.signEncOAuth2ClientConfig[property] = value;
  };
const inGroup: Change = (client) => {
  client.coreOAuth2ClientConfig.agentgroup = 'zion-group';
};

/** The client of the portal as the tenant answers it. */
const tenantClient = ({
  clientType,
  authentication,
}: {
  clientType?: unknown;
  authentication?: unknown;
} = {}): Route => ({
  data: {
    _id: 'zion-portal',
    coreOAuth2ClientConfig: { clientType },
    advancedOAuth2ClientConfig: { tokenEndpointAuthMethod: authentication },
  },
});

/** The list of the agent groups of the tenant, with one group of OAuth2 clients, whose values are plain. */
const groups = (
  members: {
    clientType?: string;
    authentication?: string;
    signing?: string;
  },
  { id = 'zion-group', of = 'OAuth2Client' } = {}
): Route => ({
  data: {
    result: [
      {
        _id: id,
        _type: { _id: of },
        coreOAuth2ClientConfig: { clientType: members.clientType },
        advancedOAuth2ClientConfig: {
          tokenEndpointAuthMethod: members.authentication,
        },
        signEncOAuth2ClientConfig: {
          idTokenSignedResponseAlg: members.signing,
        },
      },
    ],
  },
});

/** Push the portal with the changed client to a tenant with the routes given. */
async function pushPortal(
  changes: Change[],
  routes: Record<string, Route> = {}
) {
  const tenant = pushTenant(routes);
  const outcomes = await push(tenant, portal(...changes), only('Zion Portal'));
  return { tenant, outcomes };
}

/** The client that was sent holds no secret, in any place. */
function expectPushedWithoutSecret({
  tenant,
  outcomes,
}: {
  tenant: RoutedTenant;
  outcomes: PushOutcome[];
}) {
  expect(failed(outcomes)).toEqual([]);
  const [body] = bodies(tenant, 'OAuth2Client');
  expect(body).not.toHaveProperty('userpassword');
  expect(body.coreOAuth2ClientConfig.userpassword).toBeNull();
}

/** Refused with nothing written, for the reason given. */
function expectRefused(
  { tenant, outcomes }: { tenant: RoutedTenant; outcomes: PushOutcome[] },
  reason: string
) {
  expect(failureOf(outcomes)).toContain(reason);
  expect(failureOf(outcomes)).toContain(
    `a pull writes "userpassword": "\${${VARIABLE}}" there`
  );
  expect(writes(tenant)).toEqual([]);
}

const CONFIDENTIAL = 'is of a confidential client and holds no userpassword';
const NO_METHOD = 'how it authenticates cannot be told';
const NO_TYPE = 'whether its client needs one cannot be told';

/** Every shape in which a file can hold a member that is no secret. */
const NO_SECRET: [string, unknown][] = [
  ['an empty text', ''],
  ['null', null],
  ['an empty value of the writable shape', { inherited: false, value: '' }],
  ['a value without inherited that is empty', { value: '' }],
  ['a value that is null', { value: null }],
  ['an empty object', {}],
  ['an empty list', []],
  ['a list of a text', ['secret']],
  ['a number', 0],
  ['false', false],
  ['a value that is a number', { inherited: false, value: 7 }],
];

describe('a confidential client whose file holds no secret', () => {
  it.each(['client_secret_basic', 'client_secret_post', 'client_secret_jwt'])(
    'is refused without a request when the file says %s',
    async (name) => {
      const pushed = await pushPortal([method(name)]);

      expectRefused(pushed, CONFIDENTIAL);
      expect(failureOf(pushed.outcomes)).toContain(
        `The file ${PORTAL_CLIENT} is of a confidential client`
      );
      expect(pushed.tenant.requests()).toEqual([]);
    }
  );

  it.each(NO_SECRET)(
    'takes %s for no secret, as userpassword and where a client keeps it',
    async (_words, value) => {
      for (const place of [
        (client: any) => void (client.userpassword = value),
        (client: any) =>
          void (client.coreOAuth2ClientConfig.userpassword = value),
      ]) {
        expectRefused(
          await pushPortal([method('client_secret_basic'), place]),
          CONFIDENTIAL
        );
        expectPushedWithoutSecret(await pushPortal([type('Public'), place]));
      }
    }
  );

  it.each([
    [
      'as userpassword',
      (client: any, value: unknown) => void (client.userpassword = value),
    ],
    [
      'where a client keeps it',
      (client: any, value: unknown) =>
        void (client.coreOAuth2ClientConfig.userpassword = value),
    ],
  ])(
    'sends a secret that the writable shape holds %s as its text',
    async (_words, place) => {
      const { tenant, outcomes } = await pushPortal([
        (client) => place(client, set(`\${${VARIABLE}}`)),
      ]);

      expect(failed(outcomes)).toEqual([]);
      expect(
        bodies(tenant, 'OAuth2Client')[0].coreOAuth2ClientConfig.userpassword
      ).toBe(SECRET);
      expect(tenant.seen()).not.toContain(READ);
    }
  );

  it('refuses two secrets that differ, whatever shape holds them', async () => {
    const { tenant, outcomes } = await pushPortal([
      (client) => {
        client.userpassword = set('one');
        client.coreOAuth2ClientConfig.userpassword = 'another';
      },
    ]);

    expect(failureOf(outcomes)).toContain('holds two different secrets');
    expect(tenant.requests()).toEqual([]);
  });

  it.each<[string, Change[]]>([
    ['a public client', [type('Public')]],
    ['a client that says public in another case', [type('public')]],
    [
      'a public client of the writable shape',
      [type({ inherited: false, value: 'Public' })],
    ],
    ['a client that says none', [method('none')]],
    ['a client that says private_key_jwt', [method('private_key_jwt')]],
    ['a client that says tls_client_auth', [method('tls_client_auth')]],
    [
      'a client that says self_signed_tls_client_auth',
      [method('self_signed_tls_client_auth')],
    ],
  ])('is pushed without a request for %s', async (_words, changes) => {
    const pushed = await pushPortal(changes);

    expectPushedWithoutSecret(pushed);
    expect(pushed.tenant.seen()).not.toContain(READ);
    expect(pushed.tenant.seen()).not.toContain(GROUPS);
  });

  it('takes a type that is not exactly public for one that needs a secret', async () => {
    expectRefused(
      await pushPortal([type('Confidential '), method('client_secret_basic')]),
      CONFIDENTIAL
    );
  });

  describe('and whose file states no authentication method', () => {
    it.each([
      ['private_key_jwt', []],
      ['tls_client_auth', []],
      ['none', []],
      ['private_key_jwt', [(client: any) => void (client.userpassword = '')]],
    ] as [string, Change[]][])(
      'is pushed when the tenant inherits %s for its client',
      async (name, changes) => {
        const pushed = await pushPortal(changes, {
          [READ]: tenantClient({
            clientType: set('Confidential'),
            authentication: inherited(name),
          }),
        });

        expectPushedWithoutSecret(pushed);
        expect(pushed.tenant.seen()).toContain(READ);
      }
    );

    it('is refused when the tenant inherits a method that uses the secret', async () => {
      const pushed = await pushPortal([], {
        [READ]: tenantClient({
          authentication: inherited('client_secret_basic'),
        }),
      });

      expectRefused(pushed, CONFIDENTIAL);
      expect(failureOf(pushed.outcomes)).not.toContain(NO_METHOD);
    });

    it.each<[string, Route]>([
      [
        'the client has a method of its own, which a write without it does not keep',
        tenantClient({ authentication: set('private_key_jwt') }),
      ],
      [
        'the tenant answers a plain value',
        tenantClient({ authentication: 'private_key_jwt' }),
      ],
      ['the tenant gives none', tenantClient()],
      ['the tenant does not have the client', NOT_THERE],
    ])('is refused, and says why, when %s', async (_words, route) => {
      const pushed = await pushPortal([], { [READ]: route });

      expectRefused(pushed, NO_METHOD);
      expect(failureOf(pushed.outcomes)).toContain(CONFIDENTIAL.slice(0, 27));
    });

    it('is refused when the client cannot be read, with an error that holds no request', async () => {
      const { tenant, outcomes } = await pushPortal([], {
        [READ]: SERVER_ERROR,
      });

      expect(failureOf(outcomes)).toContain('cannot be read from the tenant');
      for (const shown of [
        reachableTextOf(outcomes),
        everythingOf(outcomes[0].error),
      ]) {
        expect(shown).toContain('500');
        expect(shown).not.toContain('sample-bearer-token');
      }
      expect(writes(tenant)).toEqual([]);
    });
  });

  describe('and whose file names an agent group', () => {
    it('is pushed when the group authenticates without a secret, and asks for no client', async () => {
      const pushed = await pushPortal([inGroup], {
        [GROUPS]: groups({ authentication: 'private_key_jwt' }),
        [READ]: tenantClient({
          authentication: inherited('client_secret_basic'),
        }),
      });

      expectPushedWithoutSecret(pushed);
      expect(pushed.tenant.seen()).not.toContain(READ);
      expect(
        pushed.tenant.seen().filter((line) => line === GROUPS)
      ).toHaveLength(1);
    });

    it('is refused when the group uses the secret, whatever the client of the tenant says now', async () => {
      expectRefused(
        await pushPortal([inGroup], {
          [GROUPS]: groups({ authentication: 'client_secret_post' }),
          [READ]: tenantClient({
            authentication: inherited('private_key_jwt'),
          }),
        }),
        CONFIDENTIAL
      );
    });

    it('takes the type of the group when the file states none', async () => {
      expectPushedWithoutSecret(
        await pushPortal([inGroup, noType], {
          [GROUPS]: groups({ clientType: 'Public' }),
        })
      );
    });

    it.each<[string, Route]>([
      ['is not there', groups({}, { id: 'another-group' })],
      ['is one of another type', groups({}, { of: 'J2EEAgent' })],
      ['cannot be read', SERVER_ERROR],
    ])('is refused when the group %s', async (_words, route) => {
      const { tenant, outcomes } = await pushPortal([inGroup], {
        [GROUPS]: route,
      });

      expect(failureOf(outcomes)).toContain('agent group');
      expect(failureOf(outcomes)).toContain('cannot be read from the tenant');
      expect(reachableTextOf(outcomes)).not.toContain('sample-bearer-token');
      expect(writes(tenant)).toEqual([]);
    });
  });

  describe('and whose file states no type', () => {
    it.each<[string, Change[]]>([
      ['no clientType', [noType]],
      ['an empty clientType', [type('')]],
      ['an inherited clientType', [type(inherited('Public'))]],
    ])(
      'asks the tenant for %s, and takes what it inherits',
      async (_words, changes) => {
        const holding = (value: string) => ({
          [READ]: tenantClient({
            clientType: inherited(value),
            authentication: inherited('client_secret_basic'),
          }),
        });

        const asPublic = await pushPortal(changes, holding('Public'));
        expect(failed(asPublic.outcomes)).toEqual([]);
        expect(asPublic.tenant.seen()).toContain(READ);

        expectRefused(
          await pushPortal(changes, holding('Confidential')),
          CONFIDENTIAL
        );
      }
    );

    it.each<[string, Route]>([
      [
        'the client has a type of its own, which a write without it does not keep',
        tenantClient({ clientType: set('Public') }),
      ],
      ['the tenant does not have the client', NOT_THERE],
      ['the tenant gives no type', tenantClient()],
      ['the tenant answers a text', { data: 'Public' }],
      ['the tenant answers a list', { data: [] }],
    ])('is refused, and says why, when %s', async (_words, route) => {
      expectRefused(await pushPortal([noType], { [READ]: route }), NO_TYPE);
    });

    it('is pushed when its file says that it authenticates without a secret, whatever its type', async () => {
      expectPushedWithoutSecret(
        await pushPortal([noType, method('none')], { [READ]: NOT_THERE })
      );
    });
  });

  describe('and that authenticates with a key but uses its secret for a token', () => {
    const KEY = method('private_key_jwt');

    it.each([
      ['idTokenSignedResponseAlg', 'HS256'],
      ['userinfoSignedResponseAlg', 'HS384'],
      ['tokenIntrospectionSignedResponseAlg', 'HS512'],
      ['authorizationResponseSigningAlgorithm', 'HS256'],
      ['requestParameterSignedAlg', 'HS256'],
      ['userinfoEncryptedResponseAlg', 'dir'],
      ['tokenIntrospectionEncryptedResponseAlg', 'A128KW'],
      ['authorizationResponseEncryptionAlgorithm', 'A256KW'],
      ['requestParameterEncryptedAlg', 'A192GCMKW'],
      // AM takes no other algorithm from the client then, so its assertion is signed with the secret
      ['tokenEndpointAuthSigningAlgorithm', 'HS256'],
      // what a reference stands for cannot be told
      ['idTokenSignedResponseAlg', '&{esv.zion.alg}'],
      ['userinfoEncryptedResponseAlg', '&{esv.zion.alg}'],
    ])('is refused for %s %s', async (property, value) => {
      const pushed = await pushPortal([KEY, algorithm(property, value)]);

      expectRefused(pushed, `signs or encrypts with its secret (${property})`);
      expect(pushed.tenant.requests()).toEqual([]);
    });

    it('is refused for an ID token that is encrypted with the secret', async () => {
      expectRefused(
        await pushPortal([
          KEY,
          algorithm('idTokenEncryptionAlgorithm', 'A256KW'),
          algorithm('idTokenEncryptionEnabled', true),
        ]),
        'signs or encrypts with its secret (idTokenEncryptionAlgorithm)'
      );
    });

    it('is refused for what its group signs with when the file states nothing', async () => {
      expectRefused(
        await pushPortal([inGroup, KEY], {
          [GROUPS]: groups({ signing: 'HS256' }),
        }),
        'signs or encrypts with its secret (idTokenSignedResponseAlg)'
      );
    });

    it('is refused for what the client of the tenant inherits, when it was asked', async () => {
      expectRefused(
        await pushPortal([], {
          [READ]: {
            data: {
              advancedOAuth2ClientConfig: {
                tokenEndpointAuthMethod: inherited('private_key_jwt'),
              },
              signEncOAuth2ClientConfig: {
                idTokenSignedResponseAlg: inherited('HS256'),
              },
            },
          },
        }),
        'signs or encrypts with its secret (idTokenSignedResponseAlg)'
      );
    });

    it.each<[string, Change[]]>([
      ['signs with RS256', [algorithm('idTokenSignedResponseAlg', 'RS256')]],
      [
        'names HS256 for the token endpoint, which its method does not use',
        [
          method('tls_client_auth'),
          algorithm('tokenEndpointAuthSigningAlgorithm', 'HS256'),
        ],
      ],
      [
        'encrypts with a public key',
        [algorithm('userinfoEncryptedResponseAlg', 'RSA-OAEP-256')],
      ],
      [
        'agrees on a key with a public key',
        [algorithm('userinfoEncryptedResponseAlg', 'ECDH-ES+A128KW')],
      ],
      [
        'does not encrypt its ID token',
        [
          algorithm('idTokenEncryptionAlgorithm', 'A256KW'),
          algorithm('idTokenEncryptionEnabled', false),
        ],
      ],
      [
        'does not say that it encrypts its ID token',
        [algorithm('idTokenEncryptionAlgorithm', 'A256KW')],
      ],
    ])('is pushed when it %s', async (_words, changes) => {
      expectPushedWithoutSecret(await pushPortal([KEY, ...changes]));
    });
  });

  it('asks no tenant for the type of a client whose file holds its secret', async () => {
    const tenant = pushTenant();

    const outcomes = await push(
      tenant,
      changed(
        PORTAL_CLIENT,
        (client) => void delete client.coreOAuth2ClientConfig.clientType
      ),
      only('Zion Portal')
    );

    expect(failed(outcomes)).toEqual([]);
    expect(tenant.seen()).not.toContain(READ);
  });
});

describe('a client that the server takes without its secret', () => {
  const PUT = `PUT ${ALPHA}/realm-config/agents/OAuth2Client/zion-portal`;
  /** The server refuses the first write and names the attributes that it takes. */
  const refusingOnce = (validAttributes: string[]): Route => {
    let asked = 0;
    return ({ body }) =>
      asked++ === 0
        ? {
            status: 400,
            data: {
              code: 400,
              message: 'Invalid attribute specified.',
              detail: { validAttributes },
            },
          }
        : { data: body as never };
  };
  const ATTRIBUTES = [
    'clientName',
    'clientType',
    'redirectionUris',
    'validateScopeScript',
    'jwkSet',
  ];

  it('is not sent again without the secret, and the record is not written', async () => {
    const tenant = pushTenant({
      [PUT]: refusingOnce([...ATTRIBUTES, 'descriptions']),
    });

    const outcomes = await push(tenant, goldenFiles(), only('Zion Portal'));

    expect(failureOf(outcomes)).toContain('not sent again without its secret');
    expect(writes(tenant)).toEqual([`PUT ${ALPHA}/scripts/${SCRIPT_ID}`, PUT]);
    expect(reachableTextOf(outcomes)).not.toContain(SECRET);
  });

  it('is sent again, with its secret, without another attribute that the server refuses', async () => {
    const tenant = pushTenant({
      [PUT]: refusingOnce([...ATTRIBUTES, 'userpassword']),
    });

    const outcomes = await push(tenant, goldenFiles(), only('Zion Portal'));

    expect(failed(outcomes)).toEqual([]);
    const sent = bodies(tenant, 'OAuth2Client/zion-portal');
    expect(sent).toHaveLength(2);
    expect(sent[1].coreOAuth2ClientConfig.userpassword).toBe(SECRET);
    expect(sent[1].advancedOAuth2ClientConfig).not.toHaveProperty(
      'descriptions'
    );
  });
});

describe('a step that fails', () => {
  const refusing: Route = { status: 500, data: { message: 'answered-500' } };

  const CONNECTOR_PUT = 'PUT /openidm/config/provisioner.openicf/zionhr';
  const NEW_PUT =
    'PUT /openidm/config/mapping/managedUser_systemZionhrAccounts';
  const SYNC_PUT = 'PUT /openidm/config/sync';
  const SCRIPT_PUT = `PUT ${ALPHA}/scripts/${SCRIPT_ID}`;
  const CLIENT_PUT = `PUT ${ALPHA}/realm-config/agents/OAuth2Client/zion-portal`;
  const HOSTED_CREATE = `POST ${ALPHA}/realm-config/saml2/hosted/?_action=create`;
  const HOSTED_UPDATE = `PUT ${ALPHA}/realm-config/saml2/hosted/aHR0cHM6Ly9tYXRyaXguZXhhbXBsZS5jb20vc2FtbDI`;
  const REMOTE_WRITES = [
    `POST ${ALPHA}/realm-config/saml2/remote/?_action=importEntity`,
    `PUT ${ALPHA}/realm-config/saml2/remote/dXJuOm1hdHJpeDpzcA`,
  ];
  const CIRCLE_CREATE = `POST ${ALPHA}/realm-config/federation/circlesoftrust/?_action=create`;

  // one step is the push of a type, which writes every object of the step that it can: nothing of a later step is written
  it.each([
    ['a script', 'Zion Portal', [SCRIPT_PUT], [SCRIPT_PUT]],
    ['the connector', 'Zion HR', [CONNECTOR_PUT], [CONNECTOR_PUT]],
    [
      'a mapping configuration',
      'Zion HR',
      [NEW_PUT],
      [CONNECTOR_PUT, NEW_PUT, SYNC_PUT],
    ],
    [
      'a mapping of the sync configuration',
      'Zion HR',
      [SYNC_PUT],
      [CONNECTOR_PUT, NEW_PUT, SYNC_PUT],
    ],
    ['the client', 'Zion Portal', [CLIENT_PUT], [SCRIPT_PUT, CLIENT_PUT]],
    [
      'a SAML2 provider',
      'Matrix SSO',
      // the push of a provider updates the one that it cannot create
      [HOSTED_CREATE, HOSTED_UPDATE],
      [HOSTED_CREATE, HOSTED_UPDATE, ...REMOTE_WRITES],
    ],
    [
      'a circle of trust',
      'Matrix SSO',
      [CIRCLE_CREATE],
      [HOSTED_CREATE, ...REMOTE_WRITES, CIRCLE_CREATE],
    ],
  ])(
    'ends the application at %s: nothing of a later step is written, the record included',
    async (_words, name, routes, written) => {
      const tenant = pushTenant(
        Object.fromEntries(routes.map((route) => [route, refusing]))
      );

      const outcomes = await push(tenant, goldenFiles(), only(name));

      expect(failureOf(outcomes)).toContain(
        'the application record was not written'
      );
      expect(writes(tenant)).toEqual(written);
    }
  );

  it('gives an error that holds no request: no token, no secret', async () => {
    const tenant = pushTenant({
      [`PUT ${ALPHA}/realm-config/agents/OAuth2Client/zion-portal`]: refusing,
    });

    const outcomes = await push(tenant, goldenFiles(), only('Zion Portal'));

    for (const shown of [
      reachableTextOf(outcomes),
      everythingOf(outcomes[0].error),
    ]) {
      expect(shown).toContain('500');
      expect(shown).not.toContain(SECRET);
      expect(shown).not.toContain('sample-bearer-token');
    }
  });

  it.each([
    ['read a file', 'readFile', `${PORTAL}/oauth2-client.json`],
    ['list a folder', 'listDirectory', 'realms/alpha/applications'],
  ] as const)(
    'keeps no request of the error of a reader that cannot %s',
    async (_words, member, failing) => {
      const inner = readerOf(goldenFiles());
      const config = {
        headers: { Authorization: 'Bearer canary-reader-token' },
      };
      const reader: FileSetReader = {
        listDirectory: (path) => inner.listDirectory(path),
        readFile: (path) => inner.readFile(path),
        [member]: async (path: string) => {
          if (path === failing) {
            throw new AxiosError(
              'Request failed with status code 403',
              'ERR_BAD_REQUEST',
              config as never
            );
          }
          return inner[member](path);
        },
      };
      const tenant = pushTenant();

      const outcomes = await push(tenant, reader, only('Zion Portal'));

      const [error] = outcomes.flatMap(({ error }) => error ?? []);
      for (const shown of [reachableTextOf(outcomes), everythingOf(error)]) {
        expect(shown).toContain('403');
        expect(shown).not.toContain('canary-reader-token');
      }
      expect(writes(tenant)).toEqual([]);
    }
  );

  it('does not end the applications after it', async () => {
    const tenant = pushTenant({
      'PUT /openidm/config/provisioner.openicf/zionhr': refusing,
    });

    const outcomes = await push(tenant, goldenFiles(), { realm: 'alpha' });

    expect(failed(outcomes)).toEqual(['alpha/Zion HR']);
    expect(writes(tenant)).toContain(
      `PUT ${ALPHA}/realm-config/agents/OAuth2Client/zion-portal`
    );
  });

  it('gives each application of a realm whose list cannot be read the failure of it, and writes nothing', async () => {
    const tenant = pushTenant({ [APPLICATIONS('alpha')]: refusing });

    const outcomes = await push(tenant, goldenFiles(), { realm: 'alpha' });

    expect(failed(outcomes)).toEqual([
      'alpha/Matrix SSO',
      'alpha/Zion HR',
      'alpha/Zion Portal',
    ]);
    expect(writes(tenant)).toEqual([]);
    expect(reachableTextOf(outcomes)).not.toContain('sample-bearer-token');
    expect(
      tenant.seen().filter((line) => line.includes('alpha_application'))
    ).toHaveLength(1);
  });
});

describe('the selection and the realm', () => {
  it('pushes the one application of a name, and reads nothing for another', async () => {
    const tenant = pushTenant();

    const outcomes = await push(tenant, goldenFiles(), only('Zion HR'));

    expect(outcomes).toEqual([{ id: 'alpha/Zion HR' }]);
    expect(writes(tenant).join('\n')).not.toMatch(/saml2|OAuth2Client/);
  });

  it('pushes the folder of the name that the application of the id has on the tenant', async () => {
    const tenant = pushTenant({
      [APPLICATIONS('alpha')]: listAnswer({ _id: 'hr-id', name: 'Zion HR' }),
    });

    const outcomes = await push(tenant, goldenFiles(), {
      realm: 'alpha',
      select: { id: 'hr-id' },
    });

    expect(outcomes).toEqual([{ id: 'alpha/Zion HR' }]);
    expect(writes(tenant).at(-1)).toBe(
      'PUT /openidm/managed/alpha_application/hr-id'
    );
  });

  it.each([
    [{ name: 'Nobody' }, 'alpha/Nobody', /No folder of the realm holds/],
    [{ id: 'nobody' }, 'alpha/nobody', /no application with the id/],
  ])(
    'says so when the selection %j names nothing',
    async (select, id, message) => {
      const tenant = pushTenant();

      const outcomes = await push(tenant, goldenFiles(), {
        realm: 'alpha',
        select,
      });

      expect(outcomes.map((outcome) => outcome.id)).toEqual([id]);
      expect(failureOf(outcomes)).toMatch(message);
      expect(writes(tenant)).toEqual([]);
    }
  );

  it('says so too when the realm that is asked for has no folder', async () => {
    const tenant = pushTenant();

    const outcomes = await push(tenant, goldenFiles(), {
      realm: 'charlie',
      select: { name: 'Zion HR' },
    });

    expect(failureOf(outcomes)).toContain('No folder of the realm holds');
    expect(tenant.requests()).toEqual([]);
  });

  it('leaves a folder that cannot be read alone when the selected application is in another, and reports it when it is in none', async () => {
    const files = goldenFiles();
    const broken = `${PORTAL}/application.json`;
    files[broken] = '{';
    const tenant = pushTenant();

    const found = await push(tenant, files, only('Zion HR'));
    expect(found).toEqual([
      { id: 'alpha/Zion HR' },
      { id: broken, skipped: expect.stringContaining('left alone') },
    ]);

    const none = await push(tenant, files, only('Zion Portal'));
    expect(failed(none)).toEqual([broken]);
  });

  it.each([
    ['an id that a request cannot have', { id: '../x' }],
    ['no member', {}],
    ['prefixes', { prefixes: ['Zion'] }],
    ['two members', { id: 'a', name: 'b' }],
    [
      'a getter',
      {
        get name(): string {
          throw new Error('asked');
        },
      },
    ],
    [
      'a revoked proxy',
      (() => {
        const { proxy, revoke } = Proxy.revocable({}, {});
        revoke();
        return proxy;
      })(),
    ],
  ])('refuses a selection with %s before anything', async (_words, select) => {
    const tenant = pushTenant();

    await expect(
      push(tenant, goldenFiles(), { select: select as ObjectSelector })
    ).rejects.toThrow(FrodoError);
    expect(tenant.requests()).toEqual([]);
  });

  it('takes no selection from the prototype chain', async () => {
    const tenant = pushTenant();
    (Object.prototype as any).select = { name: 'Nobody' };
    try {
      expect(failed(await push(tenant))).toEqual([]);
    } finally {
      delete (Object.prototype as any).select;
    }
  });

  it.each(['bravo', '/bravo'])(
    'pushes the one realm %s that is asked for',
    async (realm) => {
      const tenant = pushTenant();

      const outcomes = await push(tenant, goldenFiles(), { realm });

      expect(outcomes).toEqual([
        { id: 'bravo/Matrix Public/SPA' },
        { id: 'bravo/Zion Bookmark' },
      ]);
      expect(writes(tenant)).toContain(
        `PUT ${amRealm('bravo')}/realm-config/agents/OAuth2Client/matrix-spa`
      );
      expect(tenant.seen().join('\n')).not.toContain('alpha');
    }
  );

  it('sends nothing for the root realm of a Cloud deployment, and nothing for a name that is no realm', async () => {
    const tenant = pushTenant();
    const files = goldenFiles();
    files['realms/root/applications/Zion Root/application.json'] =
      `${JSON.stringify({ name: 'Zion Root' })}\n`;

    expect(await push(tenant, files, { realm: '/' })).toEqual([
      { id: 'root', skipped: expect.stringContaining('root realm') },
    ]);
    expect(failureOf(await push(tenant, files, { realm: '../x' }))).toContain(
      'not the name of a realm'
    );
    expect(tenant.requests()).toEqual([]);
  });
});

describe('the secret members of a connector and of a SAML2 provider, pulled and then pushed', () => {
  const MADE_UP = {
    proxyPassword: 'canary-proxy-password-1c8e',
    trustStorePassword: 'canary-trust-store-2b9a',
    secretKey: 'canary-secret-key-7d40',
    keyPassword: 'canary-key-password-5e12',
  };
  const values = Object.values(MADE_UP);

  /** The files of a pull of the sample applications, whose connector and identity provider hold the made-up members. */
  function pulled(): Record<string, string> {
    const input = sampleInput();
    const apps = input.applications.alpha as any[];
    const hr = apps.find(({ record }) => record.name === 'Zion HR');
    Object.assign(hr.connector.configurationProperties, {
      proxyPassword: MADE_UP.proxyPassword,
      trustStorePassword: MADE_UP.trustStorePassword,
      nested: { secretKey: MADE_UP.secretKey },
    });
    const sso = apps.find(({ record }) => record.name === 'Matrix SSO');
    sso.identityProvider.config.identityProvider.assertionContent = {
      signingAndEncryption: { keyPassword: MADE_UP.keyPassword },
    };
    const { fileSet } = splitApplicationsConfig(input);
    return Object.fromEntries(
      fileSet.files.map(({ path, content }) => [path, content])
    );
  }

  /** The ids of the ESVs that a set of files names. */
  const esvIdsOf = (files: Record<string, string>): string[] =>
    Object.values(files).flatMap((text) =>
      [...text.matchAll(/&\{esv\.([^}|]+)\}/g)].map(
        (match) => `esv-${match[1].replace(/\./g, '-')}`
      )
    );

  const written = (tenant: RoutedTenant) =>
    JSON.stringify(writeRequests(tenant).map(({ body }) => body));

  it('has a reference or a variable in the place of each of them, and no value in any file', () => {
    const files = pulled();

    const all = JSON.stringify(files);
    for (const value of values) expect(all).not.toContain(value);
    const connector = JSON.parse(files[`${HR}/connector.json`]);
    expect(connector.configurationProperties).toMatchObject({
      nested: { secretKey: '&{esv.connector.zionhr.nested.secretkey}' },
      proxyPassword: '&{esv.connector.zionhr.proxypassword}',
      trustStorePassword: '&{esv.connector.zionhr.truststorepassword}',
    });
    const provider = JSON.parse(files[`${SSO}/saml/idp.json`]);
    expect(
      provider.config.identityProvider.assertionContent.signingAndEncryption
        .keyPassword
    ).toMatch(/^\$\{SAML_PROVIDERS_ALPHA_HOSTED_[A-Z0-9_]+\}$/);
  });

  it('writes the references as they are and the providers with the values of their variables, and deletes nothing', async () => {
    const files = pulled();
    const tenant = pushTenant(esvListRoutes(esvIdsOf(files)));
    const variables = providerVariablesOf(files);
    for (const name of variables) {
      tenant.state.setEnv(name, providerValueOf(name));
    }

    const outcomes = await push(tenant, files, { realm: 'alpha' });

    expect(failed(outcomes)).toEqual([]);
    for (const value of values) expect(written(tenant)).not.toContain(value);
    const [connector] = bodies(tenant, 'openidm/config/provisioner.openicf');
    expect(connector.configurationProperties).toMatchObject({
      nested: { secretKey: '&{esv.connector.zionhr.nested.secretkey}' },
      proxyPassword: '&{esv.connector.zionhr.proxypassword}',
      trustStorePassword: '&{esv.connector.zionhr.truststorepassword}',
    });
    expect(written(tenant)).toMatch(
      /"keyPassword":"sample-value-of-saml_providers_alpha_hosted_/
    );
    expect(written(tenant)).not.toContain('&{esv.saml');
    expect(
      tenant.requests().filter(({ method }) => method === 'DELETE')
    ).toEqual([]);
  });

  it('writes nothing of the application Zion HR when the tenant holds no ESV for its reference', async () => {
    const files = pulled();
    const tenant = pushTenant(esvListRoutes([]));

    const outcomes = await push(tenant, files, only('Zion HR'));

    expect(failureOf(outcomes)).toContain('&{esv.');
    expect(writes(tenant)).toEqual([]);
  });
});

describe('the key set of a client, filled from its variable, with curlirize on', () => {
  const PRIVATE = 'canary-private-key-material-93be07';
  const KEYS = JSON.stringify({ keys: [{ kty: 'oct', k: PRIVATE }] });
  const files = () =>
    changed(`${PORTAL}/oauth2-client.json`, (client) => {
      client.signEncOAuth2ClientConfig.jwkSet =
        '${APP_ALPHA_ZION_PORTAL_JWKSET}';
    });

  it.each<[string, Record<string, Route>]>([
    ['is taken', {}],
    [
      'is refused',
      {
        [`PUT ${ALPHA}/realm-config/agents/OAuth2Client/zion-portal`]: ({
          body,
        }) => ({ status: 500, data: { message: JSON.stringify(body) } }),
      },
    ],
  ])(
    'sends the set as it is and shows none of it when the client %s',
    async (_words, routes) => {
      const tenant = pushTenant(routes);
      const shown: string[] = [];
      tenant.state.setEnv('APP_ALPHA_ZION_PORTAL_JWKSET', KEYS);
      tenant.state.setCurlirize(true);
      tenant.state.setCurlirizeHandler((message) => shown.push(message));
      tenant.state.setPrintHandler((message) => shown.push(inspect(message)));

      const outcomes = await push(tenant, files(), only('Zion Portal'));

      const [client] = bodies(tenant, 'OAuth2Client');
      expect(client.signEncOAuth2ClientConfig.jwkSet).toBe(KEYS);
      const all = [
        ...shown,
        reachableTextOf(outcomes.map(({ id, error }) => ({ id, error }))),
        ...outcomes.map(({ error }) =>
          error ? (error as FrodoError).getCombinedMessage() : ''
        ),
      ].join('\n');
      expect(shown.join('\n')).toContain('"jwkSet":"<redacted>"');
      expect(all).not.toContain(PRIVATE);
    }
  );
});

describe('the secrets that a pull writes a variable for', () => {
  const CANARIES = {
    record: 'canary-record-password-4a1c',
    client: 'canary-client-password-9b2e',
  };

  /** The id that the single sign-on of a SAML application holds as its `key`, which is no secret. */
  const SSO_KEY = 'made-up-sso-id-7d3f';

  /** What a pull writes for the sample applications with made-up secrets on two of them, and the variables that it names. */
  function pulled() {
    const input = sampleInput();
    const applications = input.applications.alpha as any[];
    const portal = applications.find(
      ({ record }) => record.name === 'Zion Portal'
    );
    const matrix = applications.find(
      ({ record }) => record.name === 'Matrix SSO'
    );
    portal.record.password = CANARIES.record;
    portal.client.password = { inherited: false, value: CANARIES.client };
    matrix.record.ssoEntities.key = SSO_KEY;
    const { fileSet, findings } = splitApplicationsConfig(input);
    const text = fileSet.files.map(({ content }) => content).join('');
    const variables = [
      ...text.matchAll(/\$\{(APPLICATIONS_[A-Z0-9_]+)\}/g),
    ].map(([, name]) => name);
    const files = Object.fromEntries(
      fileSet.files.map(({ path, content }) => [path, content as string])
    );
    return { files, findings, text, variables };
  }

  it('gives the record and the client of an application a variable each, never one for two places', () => {
    const { text, variables, findings } = pulled();

    for (const canary of Object.values(CANARIES)) {
      expect(text).not.toContain(canary);
      expect(JSON.stringify(findings)).not.toContain(canary);
    }
    expect(variables.sort()).toEqual([
      expect.stringMatching(
        /^APPLICATIONS_ALPHA_ZION_PORTAL_OAUTH2_CLIENT_PASSWORD_/
      ),
      expect.stringMatching(/^APPLICATIONS_ALPHA_ZION_PORTAL_PASSWORD_/),
    ]);
  });

  it('writes the `key` of the single sign-on as it is: it is an id and no secret', () => {
    const { files, findings } = pulled();
    const record = JSON.parse(
      files['realms/alpha/applications/Matrix SSO/application.json']
    );

    expect(record.ssoEntities.key).toBe(SSO_KEY);
    expect(JSON.stringify(findings)).not.toContain('SSOENTITIES');
  });

  it('is filled by a push from the value of each variable, and the id of the single sign-on goes as the file holds it', async () => {
    const { files, variables } = pulled();
    const [client, record] = variables.sort();
    const tenant = pushTenant();
    tenant.state.setEnv(record, CANARIES.record);
    tenant.state.setEnv(client, CANARIES.client);

    const outcomes = await push(tenant, files);

    expect(failed(outcomes)).toEqual([]);
    const sent = JSON.stringify(writeRequests(tenant).map(({ body }) => body));
    for (const value of [...Object.values(CANARIES), SSO_KEY]) {
      expect(sent).toContain(value);
    }
  });

  it('sends nothing for an application whose variable has no value', async () => {
    const { files, variables } = pulled();
    const [client, record] = variables.sort();
    const tenant = pushTenant();
    tenant.state.setEnv(client, CANARIES.client);

    const outcomes = await push(tenant, files, only('Zion Portal'));

    expect(
      failureOf(
        outcomes,
        'realms/alpha/applications/Zion Portal/application.json'
      )
    ).toContain(record);
    expect(writes(tenant)).toEqual([]);
  });
});

describe('the client of an application whose secret a secret label supplies', () => {
  const LABEL = 'am.applications.oauth2.client.zion.portal.secret';
  const STORE = `${ALPHA}/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV`;
  const store = (...labels: string[]): Record<string, Route> => ({
    [`GET ${STORE}`]: {
      data: {
        _id: 'ESV',
        _type: { _id: 'GoogleSecretManagerSecretStoreProvider' },
      },
    },
    [`GET ${STORE}/mappings?_queryFilter=true`]: listAnswer(
      ...labels.map((secretId) => ({ _id: secretId, secretId }))
    ),
  });
  const labelled: Change[] = [
    method('client_secret_basic'),
    (client) => {
      client.coreOAuth2ClientConfig.secretLabelIdentifier = 'zion.portal';
    },
  ];

  it('is written with a userpassword that is null, and nothing is told when a store maps its label', async () => {
    const pushed = await pushPortal(labelled, store(LABEL));

    expectPushedWithoutSecret(pushed);
    expect(pushed.outcomes).toEqual([{ id: 'alpha/Zion Portal' }]);
  });

  it('is told of when no store of the realm maps its label', async () => {
    const pushed = await pushPortal(labelled, store());

    expectPushedWithoutSecret(pushed);
    expect(pushed.outcomes).toEqual([
      {
        id: 'alpha/Zion Portal',
        notices: [
          `no secret store of the realm maps the secret label ${LABEL}: until one does, AM takes the password that the tenant holds for the client, and a new client has none`,
        ],
      },
    ]);
  });

  it('is refused without a secret when it signs with it too', async () => {
    const pushed = await pushPortal(
      [...labelled, algorithm('idTokenSignedResponseAlg', 'HS256')],
      store(LABEL)
    );

    expectRefused(
      pushed,
      'signs or encrypts with its secret (idTokenSignedResponseAlg), which its secret label does not supply'
    );
  });
});
