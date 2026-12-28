/**
 * Run tests
 *
 *        npm run test:only DirectConfigurationControlHeader.unit
 *
 * `state.setDirectConfigurationControl(true)`: which requests carry `X-Configuration-Type: mutable` (those to static
 * configuration, reads and writes, of a Cloud tenant only), that nothing turns it on by itself, and that a login to a
 * deployment that is not Cloud is refused while it is on.
 *
 * Unit test, no network and no recordings: an axios adapter answers the requests and keeps the config of each. Hosts
 * and credentials are made up.
 */
import { frodo } from '../lib/FrodoLib';
import { resolveRequestScopedFrodo } from '../mcp/ToolRuntime';
import StateImpl, { State } from '../shared/State';
import { stubAdapter } from '../test/utils/StubAdapter';
import { getIdmBaseUrl } from '../utils/ForgeRockUtils';
import {
  generateAmApi,
  generateEnvApi,
  generateGovernanceApi,
  generateIdmApi,
  generateIdmSystemApi,
} from './BaseApi';
import { isStaticConfigurationRequest } from './DirectConfigurationControlHeader';

const HOST = 'https://openam-matrix.example.com/am';
const AM = `${HOST}/json`;
const IDM = 'https://openam-matrix.example.com/openidm';
const ENV = 'https://openam-matrix.example.com/environment';
const REALM = `${AM}/realms/root/realms/alpha`;
const HEADER = 'X-Configuration-Type';

const STATIC: [string, string][] = [
  ['global configuration', `${AM}/global-config/realms/?_queryFilter=true`],
  [
    'global services',
    `${AM}/global-config/services/scripting/contexts?_queryFilter=true`,
  ],
  [
    'global authentication',
    `${AM}/global-config/authentication/authenticationtrees`,
  ],
  ['a script', `${REALM}/scripts/4b5c`],
  ['the list of scripts', `${REALM}/scripts?_queryFilter=true`],
  ['a script of the root realm', `${AM}/realms/root/scripts/4b5c`],
  ['a script of a realm below a realm', `${REALM}/realms/below/scripts/4b5c`],
  ['a script of a realm named short', `${AM}/alpha/scripts/4b5c`],
  ['a script library', `${REALM}/libraries?_queryFilter=true`],
  ['a custom node type', `${AM}/node-designer/node-type/4b5c`],
  [
    'a journey',
    `${REALM}/realm-config/authentication/authenticationtrees/trees/Login`,
  ],
  ['a service', `${REALM}/realm-config/services/baseurl`],
  [
    'a social provider',
    `${REALM}/realm-config/services/SocialIdentityProviders/oidcConfig/google`,
  ],
  ['a secret store', `${REALM}/realm-config/secrets/stores`],
  ['the authentication settings', `${REALM}/realm-config/authentication`],
  ['the IDM configuration list', `${IDM}/config?_queryFilter=true`],
  ['an IDM configuration list without a query', `${IDM}/config`],
  ['an email template', `${IDM}/config/emailTemplate/welcome`],
  ['a theme realm', `${IDM}/config/ui/themerealm`],
  [
    'the schema of a managed type',
    `${IDM}/schema/managed/alpha_user/properties/roles`,
  ],
];

const NOT_STATIC: [string, string][] = [
  [
    'OAuth2 clients',
    `${REALM}/realm-config/agents/OAuth2Client?_queryFilter=true`,
  ],
  ['agent groups', `${REALM}/realm-config/agents/groups?_action=x`],
  ['the agent types', `${REALM}/realm-config/agents?_action=getAllTypes`],
  [
    'a trusted JWT issuer',
    `${REALM}/realm-config/agents/TrustedJwtIssuer/issuer`,
  ],
  ['global agents', `${AM}/global-config/agents/OAuth2Client`],
  ['servers', `${AM}/global-config/servers/01`],
  ['sites', `${AM}/global-config/sites/a`],
  ['SAML providers', `${REALM}/realm-config/saml2/hosted/abc`],
  ['circles of trust', `${REALM}/realm-config/federation/circlesoftrust/cot`],
  ['policies', `${REALM}/policies/p`],
  ['policy sets', `${REALM}/applications/set`],
  ['resource types', `${REALM}/resourcetypes/r`],
  ['users', `${REALM}/users/bob/services/x`],
  ['a user named as an area', `${REALM}/users/scripts`],
  ['authentication', `${REALM}/authenticate`],
  ['server information', `${AM}/serverinfo/*`],
  ['OAuth2', `${HOST}/oauth2/access_token`],
  ['managed objects', `${IDM}/managed/alpha_user/1`],
  [
    'managed applications',
    `${IDM}/managed/alpha_application?_queryFilter=true`,
  ],
  ['internal roles', `${IDM}/internal/role/x`],
  ['a connector system', `${IDM}/system/ldap?_action=test`],
  ['IDM information', `${IDM}/info/version`],
  ['a path that only starts like the configuration', `${IDM}/configuration/x`],
  ['ESV secrets', `${ENV}/secrets/esv-a`],
  ['ESV variables', `${ENV}/variables/esv-a`],
  ['cookie domains', `${ENV}/cookie-domains`],
  ['the session API', `${ENV}/direct-configuration/session/init`],
  ['governance', 'https://openam-matrix.example.com/iga/governance/scope'],
  [
    'another server',
    'https://openam-zion.example.com/am/json/global-config/realms',
  ],
  [
    'another server that names an IDM path',
    'https://example.com/openidm/config',
  ],
  ['text that is no URL', 'openidm/config'],
];

function newState({
  dcc = true,
  deploymentType = 'cloud',
  overrides,
}: {
  dcc?: boolean;
  deploymentType?: string;
  overrides?: Record<string, string>;
} = {}): State {
  const state = StateImpl({
    host: HOST,
    deploymentType,
    useBearerTokenForAmApis: true,
  });
  state.setBearerTokenMeta({
    access_token: 'sample-bearer-token',
    token_type: 'Bearer',
    scope: 'fr:am:* fr:idm:*',
    expires_in: 3600,
    expires: Date.now() + 60 * 60 * 1000,
  } as any);
  if (dcc) state.setDirectConfigurationControl(true);
  if (overrides) state.setConfigurationHeaderOverrides(overrides);
  return state;
}

/** The value of the header on a request of one of the factories of BaseApi. */
async function sent(
  state: State,
  make: typeof generateIdmApi,
  method: 'get' | 'put' | 'post' | 'delete' | 'patch',
  url: string
): Promise<unknown> {
  const { adapter, requests } = stubAdapter([{}]);
  await make({
    resource: {},
    requiredScopes: [],
    state,
    requestOverride: { adapter },
  }).request({ method, url, data: method === 'get' ? undefined : {} });
  return (requests[0].headers as any).get(HEADER) ?? undefined;
}

describe('which requests are requests to static configuration', () => {
  test.each(STATIC)('%s is one: %s', (_, url) => {
    expect(isStaticConfigurationRequest(url, newState())).toBe(true);
  });

  test.each(NOT_STATIC)('%s is not one: %s', (_, url) => {
    expect(isStaticConfigurationRequest(url, newState())).toBe(false);
  });

  test.each([
    'https://openam-matrix.example.com/am',
    'https://openam-matrix.example.com:8443/am',
    'https://openam-matrix.example.com/am/',
  ])('the IDM URL of %s is the one that the library sends to', (host) => {
    const state = StateImpl({ host });
    expect(
      isStaticConfigurationRequest(
        `${getIdmBaseUrl(state)}/config/managed`,
        state
      )
    ).toBe(true);
  });

  test('the IDM URL of the state counts where it is not beside AM', () => {
    const state = newState();
    state.setIdmHost('https://idm.example.com/openidm');
    expect(
      isStaticConfigurationRequest(
        'https://idm.example.com/openidm/config/managed',
        state
      )
    ).toBe(true);
    expect(isStaticConfigurationRequest(`${IDM}/config/managed`, state)).toBe(
      false
    );
  });

  test('no request is one without a host', () => {
    expect(
      isStaticConfigurationRequest(`${IDM}/config/managed`, StateImpl({}))
    ).toBe(false);
  });
});

describe('the header on the requests of the library', () => {
  test.each(['get', 'put', 'post', 'patch', 'delete'] as const)(
    'a %s of static configuration carries it',
    async (method) => {
      expect(
        await sent(
          newState(),
          generateIdmApi,
          method,
          `${IDM}/config/emailTemplate/welcome`
        )
      ).toBe('mutable');
      expect(
        await sent(
          newState(),
          generateAmApi as typeof generateIdmApi,
          method,
          `${REALM}/scripts/4b5c`
        )
      ).toBe('mutable');
    }
  );

  test('the factory that takes no header overrides sends it for the schema', async () => {
    expect(
      await sent(
        newState(),
        generateIdmSystemApi as typeof generateIdmApi,
        'get',
        `${IDM}/schema/managed/alpha_user`
      )
    ).toBe('mutable');
  });

  test.each([
    ['the environment API', generateEnvApi, `${ENV}/variables/esv-a`],
    [
      'governance',
      generateGovernanceApi,
      'https://openam-matrix.example.com/iga/governance/scope',
    ],
    ['managed objects', generateIdmApi, `${IDM}/managed/alpha_user/1`],
    [
      'OAuth2 clients',
      generateAmApi,
      `${REALM}/realm-config/agents/OAuth2Client/a`,
    ],
  ])('%s does not get it', async (_, make, url) => {
    expect(
      await sent(newState(), make as typeof generateIdmApi, 'put', url)
    ).toBeUndefined();
  });

  test('is off by default', async () => {
    const state = newState({ dcc: false });
    expect(state.getDirectConfigurationControl()).toBe(false);
    expect(
      await sent(state, generateIdmApi, 'put', `${IDM}/config/managed`)
    ).toBeUndefined();
  });

  test('is read when the request is sent, not when the instance is made', async () => {
    const state = newState({ dcc: false });
    const { adapter, requests } = stubAdapter([{}]);
    const api = generateIdmApi({
      requiredScopes: [],
      state,
      requestOverride: { adapter },
    });
    state.setDirectConfigurationControl(true);
    await api.get(`${IDM}/config/managed`);
    state.setDirectConfigurationControl(false);
    await api.get(`${IDM}/config/managed`);
    expect((requests[0].headers as any).get(HEADER)).toBe('mutable');
    expect((requests[1].headers as any).get(HEADER)).toBeFalsy();
  });

  test.each(['forgeops', 'classic'])(
    'a %s deployment gets none',
    async (deploymentType) => {
      expect(
        await sent(
          newState({ deploymentType }),
          generateIdmApi,
          'put',
          `${IDM}/config/managed`
        )
      ).toBeUndefined();
    }
  );

  test('a value that the header overrides give stays, in any case of the name', async () => {
    expect(
      await sent(
        newState({ overrides: { 'x-configuration-type': 'immutable' } }),
        generateIdmApi,
        'put',
        `${IDM}/config/managed`
      )
    ).toBe('immutable');
  });

  test('the header overrides still go to every configuration request', async () => {
    const state = newState({ dcc: false, overrides: { [HEADER]: 'mutable' } });
    expect(
      await sent(state, generateIdmApi, 'put', `${IDM}/managed/alpha_user/1`)
    ).toBe('mutable');
  });
});

describe('the switch', () => {
  test('a state made from the configuration of another one holds it', () => {
    const state = newState();
    expect(StateImpl(state.getState()).getDirectConfigurationControl()).toBe(
      true
    );
    expect(StateImpl({}).getDirectConfigurationControl()).toBe(false);
  });

  test('the instances of MCP requests take it from the instance of the process', () => {
    const root = frodo.createInstance({ host: HOST });
    const scoped = () =>
      resolveRequestScopedFrodo(
        {
          auth: {
            mode: 'admin-account',
            host: HOST,
            username: 'sample-user',
            password: 'sample-password',
          },
        } as any,
        root
      ).state.getDirectConfigurationControl();
    expect(scoped()).toBe(false);
    root.state.setDirectConfigurationControl(true);
    expect(scoped()).toBe(true);
  });

  test.each(['forgeops', 'classic'])(
    'a login to a %s deployment is refused while it is on',
    async (deploymentType) => {
      const instance = frodo.createInstance({ host: HOST, deploymentType });
      instance.state.setDirectConfigurationControl(true);
      await expect(
        instance.login.applyAccessToken({
          access_token: 'sample-bearer-token',
          token_type: 'Bearer',
          scope: 'fr:am:*',
          expires_in: 3600,
          expires: Date.now() + 60 * 60 * 1000,
        } as any)
      ).rejects.toThrow(
        `Direct Configuration Control exists in PingOne Advanced Identity Cloud only, and ${HOST} is a ${deploymentType} deployment.`
      );
    }
  );
});
