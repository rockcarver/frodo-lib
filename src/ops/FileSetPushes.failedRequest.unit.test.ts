/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetPushes.failedRequest
 *
 * What the outcome of a push gives a caller when the write of a file fails, for the types that are pushed from a file set: the
 * secret mappings, the organization privileges, the password policy, the authentication settings, the custom nodes, the email
 * templates, the endpoints, the schedules, the config entities of the IDM (the KBA, audit, email provider, UI, access, connector
 * servers, terms and conditions, IDM authentication and locales configurations), the internal roles, the cookie domains and the
 * two content security policies, the connector definitions, the remote proxies and the connector mappings. The error of a failed
 * request holds the request, with its headers (the bearer token of the state) and its body (the file, with the values that its
 * placeholders were filled with), and a caller that keeps the outcome, logs it or serializes it must never find either. A write
 * can fail with an answer of the server (HTTP 4xx and 5xx) and without one (the connection is refused, the name does not resolve,
 * the connection is reset, the answer does not come in time); the error
 * of a connection that is refused, reset or not resolved has the name of the error of the system that axios wrapped and not
 * `AxiosError` (the one of a timeout is named `AxiosError`), and it holds the request all the same. Every case is checked for
 * every type, through everything that a caller can reach (see `reachableTextOf`), and with a control that shows that the error as
 * it was thrown does hold the token, so that the check can fail.
 *
 * The three types that are pushed one realm after the other and ask a realm first whether it offers the type (the CIMD profiles, the
 * software publishers and the AI agents) are checked for a question that fails as well: the outcome of the realm holds the error of
 * the question without its request.
 *
 * The four types whose objects each have a folder (the custom nodes, the email templates, the endpoints and the schedules) are
 * checked for a failing reader as well: a reader on a remote store fails with the error of its own request, and the outcome of a
 * folder that cannot be read, and the rejection for a folder that cannot be listed, must hold neither its headers nor its body.
 *
 * Hermetic: made-up files, a bearer token that is a marker, an axios adapter that fails the way the http adapter of axios does (the
 * error of the system wrapped by `AxiosError.from`, with the config and the request) and, for a refused connection, the real http
 * adapter against a port of this machine on which nothing listens.
 */
import { createServer } from 'node:net';
import axios, { AxiosError, type AxiosRequestConfig } from 'axios';
import StateImpl, { type State } from '../shared/State';
import {
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
} from '../test/utils/AgentFamilyKit';
import {
  chainOf,
  everythingOf,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { type FileSetReader } from '../utils/FileSetUtils';
import { pushAiAgentsConfig, pushSoftwarePublishersConfig } from './AgentOps';
import { pushAuthenticationSettingsConfig } from './AuthenticationSettingsOps';
import { pushCspConfig } from './cloud/EnvContentSecurityPolicyOps';
import { pushCookieDomainsConfig } from './cloud/EnvCookieDomainsOps';
import { pushConnectorDefinitionsConfig } from './ConnectorOps';
import { pushEmailTemplatesConfig } from './EmailTemplateOps';
import { FrodoError } from './FrodoError';
import {
  pushAccessConfig,
  pushAuditConfig,
  pushConnectorServersConfig,
  pushEmailProviderConfig,
  pushEndpointsConfig,
  pushIdmAuthenticationConfig,
  pushKbaConfig,
  pushLocalesConfig,
  pushOrgPrivilegesConfig,
  pushPasswordPolicyConfig,
  pushSchedulesConfig,
  pushTermsAndConditionsConfig,
  pushUiConfig,
} from './IdmConfigOps';
import { pushInternalRolesConfig } from './InternalRoleOps';
import { pushConnectorMappingsConfig } from './MappingOps';
import { pushCustomNodesConfig } from './NodeOps';
import { pushCimdProfilesConfig } from './OAuth2CIMDProfileOps';
import { type PushOutcome } from './OpsTypes';
import { pushRemoteProxiesConfig } from './RemoteProxyOps';
import { pushSecretMappingsConfig } from './SecretStoreOps';

afterEach(restoreAdapter);

/** The bearer token of the state, which must never be reachable from an outcome. */
const TOKEN = 'canary-bearer-b1r3-9c41d7';
/** A value in the file itself, which is the body of the request. */
const BODY = 'canary-body-b1r3-5e02aa';
/** A value that the placeholder in the file is filled with from the state, which is in the body of the request too. */
const FILLED = 'canary-filled-b1r3-77b1c0';
/** The value of the placeholder that is part of the `_id` of a file: it is the id that the request goes to, and no outcome may show it. */
const ID_VALUE = 'canary-id-b2q14-3d9e61';

/** Which of the canaries a text holds: the bearer token (and its header line), the value of the file, the value that the state fills. */
const canariesIn = (text: string) => ({
  token: text.includes(TOKEN),
  bearer: text.includes('Bearer '),
  body: text.includes(BODY),
  filled: text.includes(FILLED),
});

/** What `canariesIn` says of a text that holds none of them. */
const NO_CANARIES = canariesIn('');

/** What a type needs to be pushed, and how its failed write is named in the outcome. */
type Row = {
  type: string;
  /** The outcome of the file that failed has this id. */
  id: string;
  files: Record<string, string>;
  push: (arguments_: {
    reader: FileSetReader;
    state: State;
  }) => Promise<PushOutcome[]>;
};

/** A file of a type: its own members, then a note that holds the value of the file and one that is filled from the state. */
const textOf = (members: Record<string, unknown>) =>
  `${JSON.stringify({
    ...members,
    note: BODY,
    filled: '${B1R3_FILLED}',
  })}\n`;

/** A content security policy whose directive holds a value of the file and a value that the state fills. */
const cspPolicy = {
  active: true,
  directives: { 'default-src': [BODY, '${B1R3_FILLED}'] },
};

const ROWS: Row[] = [
  {
    type: 'secret mappings',
    id: 'alpha/am.zion',
    files: {
      'realms/alpha/secret-mappings/zion.json': textOf({
        _id: 'am.zion',
        secretId: 'am.zion',
      }),
    },
    push: ({ reader, state }) =>
      pushSecretMappingsConfig({ reader, realm: 'alpha', state }),
  },
  {
    type: 'organization privileges',
    id: 'alphaOrgPrivileges',
    files: {
      'org-privileges/alphaOrgPrivileges.json': textOf({
        _id: 'alphaOrgPrivileges',
        privileges: [],
      }),
    },
    push: pushOrgPrivilegesConfig,
  },
  {
    type: 'password policy',
    id: 'alpha',
    files: {
      'realms/alpha/password-policy/alpha_user-password-policy.json': textOf({
        _id: 'fieldPolicy/alpha_user',
      }),
    },
    push: pushPasswordPolicyConfig,
  },
  {
    type: 'authentication settings',
    id: 'alpha',
    files: {
      'realms/alpha/realm-config/authentication.json': textOf({}),
    },
    push: pushAuthenticationSettingsConfig,
  },
  {
    type: 'custom nodes',
    id: 'zion-1',
    files: {
      'custom-nodes/nodes/Zion/Zion.json': textOf({
        _id: 'zion-1',
        displayName: 'Zion',
        script: { file: 'Zion.js' },
      }),
      // the script is raw: its text is the body of the request as well, and a placeholder in it is never filled
      'custom-nodes/nodes/Zion/Zion.js': `// ${BODY} \${B1R3_FILLED}\n`,
    },
    push: pushCustomNodesConfig,
  },
  {
    type: 'email templates',
    id: 'emailTemplate/zion',
    files: {
      'email-templates/zion/zion.json': textOf({
        _id: 'emailTemplate/zion',
        html: { en: { file: 'zion.en.html' } },
      }),
      // the page is raw: its text is the body of the request as well, and a placeholder in it is never filled
      'email-templates/zion/zion.en.html': `<p>${BODY} \${B1R3_FILLED}</p>\n`,
    },
    push: pushEmailTemplatesConfig,
  },
  {
    type: 'endpoints',
    id: 'endpoint/zion',
    files: {
      'endpoints/zion/zion.json': textOf({
        _id: 'endpoint/zion',
        file: 'zion.js',
      }),
      // the script is raw: its text is the body of the request as well, and a placeholder in it is never filled
      'endpoints/zion/zion.js': `// ${BODY} \${B1R3_FILLED}\n`,
    },
    push: pushEndpointsConfig,
  },
  {
    type: 'schedules',
    id: 'schedule/zion',
    files: {
      'schedules/zion/zion.json': textOf({
        _id: 'schedule/zion',
        invokeContext: { script: { file: 'zion.js' } },
        invokeService: 'script',
      }),
      // the script is raw: its text is the body of the request as well, and a placeholder in it is never filled
      'schedules/zion/zion.js': `// ${BODY} \${B1R3_FILLED}\n`,
    },
    push: pushSchedulesConfig,
  },
  {
    type: 'connector definitions',
    id: 'provisioner.openicf/zion',
    files: {
      'sync/connectors/zion.json': textOf({
        _id: 'provisioner.openicf/zion',
        configurationProperties: {},
      }),
    },
    push: pushConnectorDefinitionsConfig,
  },
  {
    type: 'remote proxies',
    id: 'external.idm/zion',
    files: {
      'remote-proxies/zion.json': textOf({
        _id: 'external.idm/zion',
        authType: 'bearer',
        clientId: 'zion-proxy',
        clientSecret: '&{esv.zion.proxy.secret}',
        instanceUrl: 'https://zion.example.com/openidm/',
        tokenEndpoint: 'https://zion.example.com/am/oauth2/access_token',
      }),
    },
    push: pushRemoteProxiesConfig,
  },
  {
    // a mapping that is a configuration of its own is one write; a legacy mapping is read first, which fails before its body is sent
    type: 'connector mappings',
    id: 'zion',
    files: {
      'sync/mappings/zion/zion.json': textOf({
        _id: 'mapping/zion',
        name: 'zion',
        source: 'managed/alpha_user',
        target: 'system/zion/account',
      }),
    },
    push: pushConnectorMappingsConfig,
  },
  ...[
    {
      type: 'KBA configuration',
      id: 'selfservice.kba',
      path: 'kba/selfservice.kba.json',
      push: pushKbaConfig,
    },
    {
      type: 'audit configuration',
      id: 'audit',
      path: 'audit/audit.json',
      push: pushAuditConfig,
    },
    {
      type: 'email provider configuration',
      id: 'external.email',
      path: 'email-provider/external.email.json',
      push: pushEmailProviderConfig,
    },
    {
      type: 'UI configuration',
      id: 'ui/configuration',
      path: 'ui/ui-configuration.json',
      push: pushUiConfig,
    },
    {
      type: 'access configuration',
      id: 'access',
      path: 'access-config/access.json',
      push: pushAccessConfig,
    },
    {
      type: 'connector servers',
      id: 'provisioner.openicf.connectorinfoprovider',
      path: 'sync/rcs/provisioner.openicf.connectorinfoprovider.json',
      push: pushConnectorServersConfig,
    },
    {
      type: 'terms and conditions',
      id: 'selfservice.terms',
      path: 'terms-conditions/terms-conditions.json',
      // the texts of a version are text of the file and not a reference to another file
      members: {
        versions: [
          { version: '0.1', termsTranslations: { en: `<p>${BODY}</p>` } },
        ],
      },
      push: pushTermsAndConditionsConfig,
    },
    {
      type: 'IDM authentication configuration',
      id: 'authentication',
      path: 'idm-authentication-config/authentication.json',
      push: pushIdmAuthenticationConfig,
    },
  ].map(({ type, id, path, members, push }): Row => ({
    type,
    id,
    files: { [path]: textOf({ _id: id, ...members }) },
    push,
  })),
  {
    type: 'locales',
    id: 'uilocale/zion',
    files: { 'locales/zion.json': textOf({ _id: 'uilocale/zion' }) },
    push: pushLocalesConfig,
  },
  {
    type: 'internal roles',
    id: 'zion',
    files: { 'internal-roles/zion.json': textOf({ _id: 'zion' }) },
    push: pushInternalRolesConfig,
  },
  {
    type: 'cookie domains',
    id: 'cookie-domains',
    files: {
      'cookie-domains/cookie-domains.json': textOf({
        domains: ['zion.example.com'],
      }),
    },
    push: pushCookieDomainsConfig,
  },
  ...(['enforced', 'report-only'] as const).map((policy): Row => ({
    type: `${policy} content security policy`,
    id: policy,
    // the policy is what the request sends: the value of the file and the value that the state fills are in it
    files: {
      'csp/csp.json': `${JSON.stringify({
        enforced: cspPolicy,
        'report-only': cspPolicy,
      })}\n`,
    },
    push: ({ reader, state }) => pushCspConfig({ reader, policy, state }),
  })),
];

/** A state that sends its requests to `host` with the bearer token that is the marker, and fills `${B1R3_FILLED}`. */
function stateFor(host: string): State {
  const state = StateImpl({ host });
  state.setDeploymentType('cloud');
  state.setUseBearerTokenForAmApis(true);
  state.setBearerTokenMeta({
    access_token: TOKEN,
    token_type: 'Bearer',
    scope:
      'fr:am:* fr:idm:* fr:idc:cookie-domain:* fr:idc:content-security-policy:*',
    expires_in: 3600,
    expires: Date.now() + 60 * 60 * 1000,
  } as never);
  state.setEnv('B1R3_FILLED', FILLED);
  state.setEnv('B1R3_ID', ID_VALUE);
  return state;
}

/** The error of the system that axios wraps when a request gets no answer, with the properties that Node gives it. */
const systemError = (message: string, code: string, syscall: string): Error =>
  Object.assign(new Error(message), {
    code,
    errno: -1,
    syscall,
    address: '127.0.0.1',
    port: 1,
  });

/**
 * What the http adapter of axios builds for a request that got no answer: the error of the system, wrapped with the config of the
 * request and the request itself (which holds the text of the header that went out, the token included).
 * @param {Error} cause the error of the system
 * @param {AxiosRequestConfig} config the config of the request
 * @returns {AxiosError} the error, whose name is the one of the error of the system
 */
function withNoAnswer(cause: Error, config: AxiosRequestConfig): AxiosError {
  const request = {
    method: String(config.method).toUpperCase(),
    path: config.url,
    _header: `PUT ${config.url} HTTP/1.1\r\nAuthorization: Bearer ${TOKEN}\r\n\r\n`,
  };
  return AxiosError.from(cause, null as never, config as never, request);
}

/** How a write can fail. `thrown` fills in with the errors that the adapter threw, for the control. */
type Failure = {
  name: string;
  /** What shows of the failure in the error of the outcome. */
  shows: string[];
  /** The code of the error that axios made, and the status of the answer when there is one. */
  code: string;
  status?: number;
  /** The `name` of the error that axios made (a failure with no answer has the name of the error of the system). */
  errorName: string;
  /** Install the adapter; the errors that it throws are pushed to `thrown`. Gives the host of the state. */
  install: (thrown: unknown[]) => Promise<string>;
};

/** An adapter that fails every request with what `make` gives. */
const failing =
  (make: (config: AxiosRequestConfig) => Error, thrown: unknown[]) =>
  async (config: AxiosRequestConfig) => {
    const error = make(config);
    thrown.push(error);
    throw error;
  };

/** A port of this machine on which nothing listens. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/**
 * A tenant that answers with an HTTP status.
 * @param {number} status the status
 * @param {string[]} verbs the verbs that get it. Default: PUT and POST, the verbs of a write (a custom node is created before it is updated). The list of the agent types, which a realm is asked for, is read with POST
 * @returns {Failure} the failure
 */
const answered = (
  status: number,
  verbs: string[] = ['PUT', 'POST']
): Failure => ({
  name: `HTTP ${status}`,
  shows: [String(status)],
  code: status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
  status,
  errorName: 'AxiosError',
  install: async (thrown) => {
    const tenant = routedTenant(
      Object.fromEntries(
        verbs.map((verb) => [
          `${verb} *`,
          { status, data: { message: `answered-${status}` } },
        ])
      )
    );
    // the routed tenant has a state of its own; the adapter is what matters, wrapped so that the control can see the error
    const adapter = axios.defaults.adapter as (
      config: AxiosRequestConfig
    ) => Promise<unknown>;
    axios.defaults.adapter = async (config) => {
      try {
        return await adapter(config);
      } catch (error) {
        thrown.push(error);
        throw error;
      }
    };
    return new URL(tenant.state.getHost()).origin + '/am';
  },
});

const noAnswer = (
  name: string,
  shows: string,
  cause: () => Error
): Failure => ({
  name,
  shows: [shows],
  code: shows,
  errorName: 'Error',
  install: async (thrown) => {
    axios.defaults.adapter = failing(
      (config) => withNoAnswer(cause(), config),
      thrown
    ) as never;
    return 'https://openam-b1r3.example.com/am';
  },
});

/** The ways that a request can fail; `answer` makes the ones that are an HTTP status. */
const failuresOf = (answer: (status: number) => Failure): Failure[] => [
  answer(500),
  answer(403),
  answer(400),
  answer(404),
  {
    name: 'a connection that is refused (the real http adapter, a port with no listener)',
    shows: ['ECONNREFUSED'],
    code: 'ECONNREFUSED',
    errorName: 'Error',
    install: async (thrown) => {
      const port = await closedPort();
      const real = axios.getAdapter('http');
      axios.defaults.adapter = async (config) => {
        try {
          return await real(config);
        } catch (error) {
          thrown.push(error);
          throw error;
        }
      };
      return `http://127.0.0.1:${port}/am`;
    },
  },
  noAnswer('a name that does not resolve', 'ENOTFOUND', () =>
    systemError(
      'getaddrinfo ENOTFOUND openam-b1r3.example.com',
      'ENOTFOUND',
      'getaddrinfo'
    )
  ),
  noAnswer('a connection that is reset', 'ECONNRESET', () =>
    systemError('read ECONNRESET', 'ECONNRESET', 'read')
  ),
  noAnswer(
    'a connection that is refused (the adapter wrapped by hand)',
    'ECONNREFUSED',
    () =>
      systemError('connect ECONNREFUSED 127.0.0.1:1', 'ECONNREFUSED', 'connect')
  ),
  {
    name: 'an answer that does not come in time',
    shows: ['ECONNABORTED'],
    code: 'ECONNABORTED',
    errorName: 'AxiosError',
    install: async (thrown) => {
      axios.defaults.adapter = failing(
        (config) =>
          new AxiosError(
            'timeout of 5ms exceeded',
            'ECONNABORTED',
            config as never,
            {
              _header: `PUT ${config.url} HTTP/1.1\r\nAuthorization: Bearer ${TOKEN}\r\n\r\n`,
            }
          ),
        thrown
      ) as never;
      return 'https://openam-b1r3.example.com/am';
    },
  },
];

const FAILURES = failuresOf((status) => answered(status));
const QUESTION_FAILURES = failuresOf((status) => answered(status, ['POST']));

describe.each(ROWS)('the push of the $type', (row) => {
  it.each(FAILURES)(
    'gives an outcome for a write that fails with $name that holds no request: no token, no header and no body of the file',
    async (failure) => {
      const thrown: unknown[] = [];
      const host = await failure.install(thrown);
      const state = stateFor(host);

      const outcomes = await row.push({
        reader: readerOf(row.files),
        state,
      });

      // the write was attempted, and failed: the control shows that the error as it was thrown holds what must not reach a caller
      expect(thrown.length).toBeGreaterThan(0);
      const control = reachableTextOf(thrown[0]);
      expect((thrown[0] as Error).name).toBe(failure.errorName);
      expect(control).toContain(TOKEN);
      expect(control).toContain(BODY);
      expect(control).toContain(FILLED);

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].id).toBe(row.id);
      expect(outcomes[0].error).toBeInstanceOf(FrodoError);
      // what the outcome says of the failure is the same as ever
      expect(outcomes[0].error?.message).toBe(`Error processing ${row.id}`);
      // each of the four canaries is looked for on its own, so that a failure says which of them a caller can reach
      for (const shown of [outcomes[0].error, outcomes[0], outcomes]) {
        expect(canariesIn(reachableTextOf(shown))).toEqual(NO_CANARIES);
      }
      // the failure itself is still there: the entity that failed and what the system or the server said
      const kept = everythingOf(outcomes[0].error);
      for (const word of failure.shows) expect(kept).toContain(word);
      // and as data, down the chain of the error: the copy of the request keeps its name, its code and the answer of the server
      const request = (
        chainOf(outcomes[0].error) as {
          isAxiosError?: boolean;
          name?: string;
          code?: string;
          response?: { status?: number };
        }[]
      ).find(({ isAxiosError }) => isAxiosError);
      expect(request?.name).toBe(failure.errorName);
      expect(request?.code).toBe(failure.code);
      expect(request?.response?.status).toBe(failure.status);
    }
  );
});

/** The types whose folders are read and written by the engine for a type whose objects each have a folder. */
const FOLDER_ROWS = ROWS.filter(({ type }) =>
  ['custom nodes', 'email templates', 'endpoints', 'schedules'].includes(type)
);

/**
 * The error that a reader on a remote store fails with: the error of a request that got no answer, whose config holds the
 * headers (the bearer token) and the body of the request and whose request holds the text of the header that went out.
 * @returns {AxiosError} the error
 */
const readerFailure = (): AxiosError =>
  withNoAnswer(
    systemError(
      'getaddrinfo ENOTFOUND store.example.com',
      'ENOTFOUND',
      'getaddrinfo'
    ),
    {
      url: 'https://store.example.com/files',
      method: 'get',
      headers: { Authorization: `Bearer ${TOKEN}` } as never,
      data: BODY,
    }
  );

describe.each(FOLDER_ROWS)(
  'the push of the $type from a reader that fails',
  (row) => {
    const [jsonPath, textPath] = Object.keys(row.files);
    const failing = (
      failOn: { read?: string; list?: boolean },
      thrown: unknown[]
    ): FileSetReader => {
      const inner = readerOf(row.files);
      return {
        async listDirectory(path) {
          if (failOn.list) {
            const error = readerFailure();
            thrown.push(error);
            throw error;
          }
          return inner.listDirectory(path);
        },
        async readFile(path) {
          if (path === failOn.read) {
            const error = readerFailure();
            thrown.push(error);
            throw error;
          }
          return inner.readFile(path);
        },
      };
    };

    it.each([
      ['the JSON of the folder', jsonPath],
      ['a text file that the JSON refers to', textPath],
    ])(
      'gives an outcome for %s that cannot be read that holds no request: no token, no header and no body of the request of the reader',
      async (_name, path) => {
        const thrown: unknown[] = [];

        const outcomes = await row.push({
          reader: failing({ read: path }, thrown),
          state: stateFor('https://openam-b1r3.example.com/am'),
        });

        // the read failed, and the control shows that the error as it was thrown holds what must not reach a caller
        expect(thrown).toHaveLength(1);
        const control = reachableTextOf(thrown[0]);
        expect(control).toContain(TOKEN);
        expect(control).toContain(BODY);

        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].error).toBeInstanceOf(FrodoError);
        for (const shown of [outcomes[0].error, outcomes[0], outcomes]) {
          const text = reachableTextOf(shown);
          expect(text).not.toContain(TOKEN);
          expect(text).not.toContain('Bearer ');
          expect(text).not.toContain(BODY);
        }
        // the failure itself is still there: what the system said
        expect(everythingOf(outcomes[0].error)).toContain('ENOTFOUND');
      }
    );

    it('rejects, for a folder that cannot be listed, with an error that holds no request', async () => {
      const thrown: unknown[] = [];

      const rejection = await row
        .push({
          reader: failing({ list: true }, thrown),
          state: stateFor('https://openam-b1r3.example.com/am'),
        })
        .then(
          () => undefined,
          (error: unknown) => error
        );

      expect(thrown).toHaveLength(1);
      expect(reachableTextOf(thrown[0])).toContain(TOKEN);
      expect(rejection).toBeInstanceOf(FrodoError);
      const text = reachableTextOf(rejection);
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain('Bearer ');
      expect(text).not.toContain(BODY);
      expect(everythingOf(rejection)).toContain('ENOTFOUND');
    });
  }
);

describe.each(FOLDER_ROWS)(
  'the push of the $type with a placeholder in the `_id` of a file',
  (row) => {
    // `zion` in the id of the row is the part that the file leaves to the state
    const written = row.id.replace('zion', '${B1R3_ID}');
    const filled = row.id.replace('zion', ID_VALUE);
    const files = (): Record<string, string> => {
      const [jsonPath] = Object.keys(row.files);
      return {
        ...row.files,
        [jsonPath]: row.files[jsonPath].replace(
          JSON.stringify(row.id),
          JSON.stringify(written)
        ),
      };
    };

    it('writes to the id that the state gives and names the object in its outcome by the text of the file', async () => {
      const tenant = routedTenant({
        'PUT *': { data: {} },
        'POST *': { data: {} },
      });
      tenant.state.setEnv('B1R3_ID', ID_VALUE);
      tenant.state.setEnv('B1R3_FILLED', FILLED);

      const outcomes = await row.push({
        reader: readerOf(files()),
        state: tenant.state,
      });

      // the control: the request goes to the id with the value, so that the check below can fail
      expect(JSON.stringify(tenant.requests())).toContain(ID_VALUE);
      expect(outcomes).toEqual([{ id: written }]);
    });

    it.each(FAILURES)(
      'gives an outcome for a write that fails with $name whose id and message hold the text of the file and not the value of the state',
      async (failure) => {
        const thrown: unknown[] = [];
        const state = stateFor(await failure.install(thrown));

        const outcomes = await row.push({
          reader: readerOf(files()),
          state,
        });

        // the control: the request went to the id with the value, so that the check below can fail
        expect(thrown.length).toBeGreaterThan(0);
        expect(reachableTextOf(thrown[0])).toContain(ID_VALUE);
        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].id).toBe(written);
        expect(outcomes[0].error).toBeInstanceOf(FrodoError);
        expect(outcomes[0].error?.message).toBe(`Error processing ${written}`);
        expect(outcomes[0].id).not.toContain(ID_VALUE);
        // no request, no token: as for a file without a placeholder in its id
        const text = reachableTextOf(outcomes);
        expect(text).not.toContain(TOKEN);
        expect(text).not.toContain('Bearer ');
      }
    );
  }
);

/**
 * The types that are pushed one realm after the other and ask a realm first whether it offers the type. The folder of the files
 * is the one of the agent type; a realm that is asked and cannot answer is one outcome of its own, with the id of the realm.
 */
const REALM_ROWS: Row[] = [
  {
    type: 'CIMD profiles',
    folder: 'CIMDProfile',
    push: ({ reader, state }) =>
      pushCimdProfilesConfig({ reader, realm: 'alpha', state }),
  },
  {
    type: 'software publishers',
    folder: 'SoftwarePublisher',
    push: ({ reader, state }) =>
      pushSoftwarePublishersConfig({ reader, realm: 'alpha', state }),
  },
  {
    type: 'AI agents',
    folder: 'AIAgent',
    push: ({ reader, state }) =>
      pushAiAgentsConfig({ reader, realm: 'alpha', state }),
  },
].map(({ type, folder, push }): Row => ({
  type,
  id: 'alpha',
  files: {
    [`realms/alpha/realm-config/agents/${folder}/zion.json`]: textOf({
      _id: 'zion',
    }),
  },
  push,
}));

describe.each(REALM_ROWS)(
  'the push of the $type when the realm is asked whether it offers the type',
  (row) => {
    it.each(QUESTION_FAILURES)(
      'gives an outcome for the realm for a question that fails with $name that holds no request: no token and no header',
      async (failure) => {
        const thrown: unknown[] = [];
        const state = stateFor(await failure.install(thrown));

        const outcomes = await row.push({
          reader: readerOf(row.files),
          state,
        });

        // the question was asked, and failed: the control shows that the error as it was thrown holds what must not reach a caller
        expect(thrown.length).toBeGreaterThan(0);
        expect(reachableTextOf(thrown[0])).toContain(TOKEN);
        // nothing was written for the file of the realm, which is not asked for: the outcome is the realm's alone
        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].id).toBe(row.id);
        if (failure.status === 404) {
          // a deployment without the list of agent types has no types: the realm does not offer this one, which is no failure
          expect(outcomes[0].error).toBeUndefined();
          expect(outcomes[0].skipped).toBeDefined();
          return;
        }
        expect(outcomes[0].error).toBeInstanceOf(FrodoError);
        // what the outcome says of the failure is the same as ever
        expect(outcomes[0].error?.message).toBe(
          'Error finding out whether the realm alpha offers this type'
        );
        for (const shown of [outcomes[0].error, outcomes[0], outcomes]) {
          expect(canariesIn(reachableTextOf(shown))).toEqual(NO_CANARIES);
        }
        // the failure itself is still there: what the system or the server said
        const kept = everythingOf(outcomes[0].error);
        for (const word of failure.shows) expect(kept).toContain(word);
        // and as data, down the chain of the error: the copy of the request keeps its name, its code and the answer of the server
        const request = (
          chainOf(outcomes[0].error) as {
            isAxiosError?: boolean;
            name?: string;
            code?: string;
            response?: { status?: number };
          }[]
        ).find(({ isAxiosError }) => isAxiosError);
        expect(request?.name).toBe(failure.errorName);
        expect(request?.code).toBe(failure.code);
        expect(request?.response?.status).toBe(failure.status);
      }
    );
  }
);
