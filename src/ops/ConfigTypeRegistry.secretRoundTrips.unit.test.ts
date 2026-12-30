/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ConfigTypeRegistry.secretRoundTrips
 *
 * A pull and then a push of the types whose rule for secrets is `replace` (core record 0032): the file holds a variable where
 * the object holds a secret, a push with the value of that variable sends what the push of the object itself would send, and
 * a push without the value fails. One block for each type. Every value is made up, and `CANARY` is the value that must reach
 * no file. A classic export encrypts at least what a pull replaces.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type State } from '../shared/State';
import { newState, reachableTextOf } from '../test/utils/FileSetTestKit';
import {
  createMemoryFileSetReader,
  type FileSetReader,
  type VirtualFileSet,
} from '../utils/FileSetUtils';
import {
  createSealer,
  sealExportSecrets,
} from '../utils/secrets/ExportSecrets';
import {
  mergeAgentsConfig,
  mergeAiAgentsConfig,
  mergeSoftwarePublishersConfig,
  splitAgentsConfig,
  splitAiAgentsConfig,
  splitSoftwarePublishersConfig,
} from './AgentOps';
import {
  mergeIgaWorkflowsConfig,
  splitIgaWorkflowsConfig,
} from './cloud/iga/IgaWorkflowOps';
import {
  mergeTelemetryConfig,
  splitTelemetryConfig,
} from './cloud/TelemetryOps';
import {
  mergeConnectorDefinitionsConfig,
  splitConnectorDefinitionsConfig,
} from './ConnectorOps';
import {
  mergeAuditConfig,
  mergeConnectorServersConfig,
  mergeEmailProviderConfig,
  mergeEndpointsConfig,
  mergeIdmAuthenticationConfig,
  mergeSchedulesConfig,
  splitAuditConfig,
  splitConnectorServersConfig,
  splitEmailProviderConfig,
  splitEndpointsConfig,
  splitIdmAuthenticationConfig,
  splitSchedulesConfig,
} from './IdmConfigOps';
import { mergeJourneys, splitJourneys } from './JourneyOps';
import {
  mergeServiceObjectsConfig,
  splitServiceObjectsConfig,
} from './ManagedObjectOps';
import {
  mergeManagedObjectsConfig,
  splitManagedObjectsConfig,
} from './ManagedObjectSchemaOps';
import {
  mergeConnectorMappingsConfig,
  splitConnectorMappingsConfig,
} from './MappingOps';
import { mergeCustomNodesConfig, splitCustomNodesConfig } from './NodeOps';
import {
  mergeCimdProfilesConfig,
  splitCimdProfilesConfig,
} from './OAuth2CIMDProfileOps';
import {
  mergeTrustedJwtIssuersConfig,
  splitTrustedJwtIssuersConfig,
} from './OAuth2TrustedJwtIssuerOps';
import { type PullResult } from './OpsTypes';
import {
  mergeRemoteProxiesConfig,
  splitRemoteProxiesConfig,
} from './RemoteProxyOps';
import {
  mergeSaml2ProvidersConfig,
  splitSaml2ProvidersConfig,
} from './Saml2Ops';
import { mergeServicesConfig, splitServicesConfig } from './ServiceOps';

const CANARY = 'zion-canary-value';

/** The golden input of a type, as the tenant answers it. */
const golden = <T>(type: string, file = 'entities.json'): T =>
  JSON.parse(
    readFileSync(
      join(
        fileURLToPath(new URL('../test/golden', import.meta.url)),
        type,
        file
      ),
      'utf8'
    )
  ) as T;

const stateWith = (env: Record<string, string>): State => {
  const state = newState();
  for (const [name, value] of Object.entries(env)) state.setEnv(name, value);
  return state;
};

/** What a push reads, as a text to compare; the time of the read of a journey is left out. */
const textOfRead = (read: unknown): string =>
  JSON.stringify(read, (name, value) =>
    name === 'exportDate' ? undefined : value
  );

/** A value that the rule leaves as it is at a secret place, for the files to compare with. */
const REFERENCE = '&{esv.zion.reference}';

/**
 * Every place where the pull wrote a variable, or a reference of its own, holds a secret in the object that the tenant holds,
 * so the classic export of it has to encrypt each of them (see `utils/secrets/ExportSecrets.ts`). The object is that of a file
 * with `CANARY` in those places.
 */
function expectExportEncrypts(
  files: VirtualFileSet,
  referenced: VirtualFileSet
): void {
  const references = (set: VirtualFileSet) =>
    set.files.flatMap(({ content }) => content.match(/&\{[^}]+\}/g) ?? []);
  const own = new Set(references(files));
  for (const reference of references(referenced)) own.delete(reference);
  let checked = 0;
  for (const { path, content } of files.files) {
    if (!path.endsWith('.json')) continue;
    let filled = content.replace(/(?<!\\)\$\{[A-Z0-9_]+\}/g, CANARY);
    for (const reference of own) filled = filled.replaceAll(reference, CANARY);
    if (!filled.includes(CANARY)) continue;
    const object: unknown = JSON.parse(filled);
    const data = path.startsWith('telemetry/')
      ? { meta: {}, telemetry: { otlp: [object] } }
      : object;
    const exported = sealExportSecrets(data, () => createSealer('zion-key'));
    expect(`${path}: ${JSON.stringify(exported.data)}`).not.toContain(CANARY);
    checked += 1;
  }
  expect(checked).toBeGreaterThan(0);
}

/**
 * Split an object that holds `CANARY` at a secret place, push the files back with the value of each variable and without any,
 * and compare what a push reads with what it reads from the files of the same object with a reference in that place.
 */
async function roundTrip(
  split: (secret: string) => PullResult | VirtualFileSet,
  merge: (parameters: {
    reader: FileSetReader;
    state: State;
  }) => Promise<unknown>,
  reference: string = REFERENCE
): Promise<void> {
  const fileSetOf = (result: PullResult | VirtualFileSet): VirtualFileSet =>
    'fileSet' in result ? result.fileSet : result;
  const files = fileSetOf(split(CANARY));
  const text = files.files.map(({ content }) => content).join('');
  const variables = [...text.matchAll(/(?<!\\)\$\{([A-Z0-9_]+)\}/g)].map(
    ([, name]) => name
  );
  expect(variables.length).toBeGreaterThan(0);
  expect(text).not.toContain(CANARY);
  expectExportEncrypts(files, fileSetOf(split(reference)));

  const filled = await merge({
    reader: createMemoryFileSetReader(files),
    state: stateWith(
      Object.fromEntries(variables.map((name) => [name, CANARY]))
    ),
  });
  const referenced = await merge({
    reader: createMemoryFileSetReader(fileSetOf(split(reference))),
    state: stateWith({}),
  });
  expect(textOfRead(filled)).toBe(
    textOfRead(referenced).replaceAll(reference, CANARY)
  );
  expect(reachableTextOf(filled)).toContain(CANARY);

  const without = await merge({
    reader: createMemoryFileSetReader(files),
    state: stateWith({}),
  }).then(reachableTextOf, reachableTextOf);
  expect(without).toContain(variables[0]);
}

describe('email-provider', () => {
  test('a password in the clear gets a variable and a push fills it', async () => {
    await roundTrip((secret) => {
      const entity = golden<Record<string, unknown>>(
        'email-provider',
        'entity.json'
      );
      entity.auth = { enable: true, username: 'zion', password: secret };
      return splitEmailProviderConfig(entity as never);
    }, mergeEmailProviderConfig);
  });
});

describe('audit', () => {
  test('the token and the password of an event handler get variables', async () => {
    await roundTrip((secret) => {
      const entity = golden<{ eventHandlers: { config: object }[] }>(
        'audit',
        'entity.json'
      );
      Object.assign(entity.eventHandlers[0].config, {
        authzToken: secret,
        password: secret,
      });
      return splitAuditConfig(entity as never);
    }, mergeAuditConfig);
  });
});

describe('custom-nodes', () => {
  test('the default of a secret property gets a variable, and the definitions stay', async () => {
    await roundTrip((secret) => {
      const nodes =
        golden<{ properties: Record<string, object> }[]>('custom-nodes');
      nodes[0].properties = {
        ...nodes[0].properties,
        apiKey: { type: 'STRING', title: 'Key', defaultValue: secret },
        password: { type: 'STRING', title: 'Password' },
      };
      return splitCustomNodesConfig(nodes);
    }, mergeCustomNodesConfig);
  });
});

describe('agents', () => {
  test('the password of an agent gets a variable', async () => {
    await roundTrip((secret) => {
      const agents =
        golden<Record<string, Record<string, Record<string, unknown>[]>>>(
          'agents'
        );
      Object.assign(agents.alpha.WebAgent[0].globalWebAgentConfig as object, {
        userpassword: { inherited: false, value: secret },
      });
      return splitAgentsConfig({ agents });
    }, mergeAgentsConfig);
  });
});

describe('schedules', () => {
  test('a secret in the globals of a schedule gets a variable', async () => {
    await roundTrip((secret) => {
      const schedules =
        golden<{ invokeContext: { script: { globals: object } } }[]>(
          'schedules'
        );
      schedules[0].invokeContext.script.globals = { apiKey: secret };
      return splitSchedulesConfig(schedules);
    }, mergeSchedulesConfig);
  });
});

describe('endpoints', () => {
  test('a secret in the configuration of an endpoint gets a variable', async () => {
    await roundTrip((secret) => {
      const endpoints = golden<Record<string, unknown>[]>('endpoints');
      endpoints[0].apiKey = secret;
      return splitEndpointsConfig(endpoints);
    }, mergeEndpointsConfig);
  });
});

describe('iga-workflows', () => {
  test('a header of a step gets a variable', async () => {
    await roundTrip((secret) => {
      const workflows =
        golden<{ steps: Record<string, unknown>[] }[]>('iga-workflows');
      for (const workflow of workflows) {
        for (const step of workflow.steps) {
          step.headers = { Authorization: secret };
        }
      }
      return splitIgaWorkflowsConfig({ workflows });
    }, mergeIgaWorkflowsConfig);
  });
});

describe('managed-objects', () => {
  test('the default of a password property gets a variable, and the definitions stay', async () => {
    await roundTrip((secret) => {
      const objects =
        golden<{ schema: { properties: Record<string, object> } }[]>(
          'managed-objects'
        );
      objects[0].schema.properties = {
        ...objects[0].schema.properties,
        password: {
          type: 'string',
          title: 'Password',
          encryption: { key: 'openidm-sym-default' },
        },
        apiKey: { type: 'string', title: 'Key', default: secret },
      };
      return splitManagedObjectsConfig(objects);
    }, mergeManagedObjectsConfig);
  });
});

describe('connector-mappings', () => {
  test('the default that a mapping gives a password gets a variable', async () => {
    await roundTrip((secret) => {
      const mappings = golden<{ properties: object[] }[]>('connector-mappings');
      mappings[0].properties.push({ target: '__PASSWORD__', default: secret });
      return splitConnectorMappingsConfig(mappings);
    }, mergeConnectorMappingsConfig);
  });
});

describe('journeys', () => {
  test('the secrets that a node holds in the clear get variables', async () => {
    await roundTrip((secret) => {
      const journeys =
        golden<
          Record<string, Record<string, { nodes: Record<string, object> }>>
        >('journeys');
      Object.assign(Object.values(journeys.alpha.Login.nodes)[0], {
        apiKey: secret,
        iproov_oauth_password: secret,
        signingkey: secret,
      });
      return splitJourneys({ journeys });
    }, mergeJourneys);
  });
});

describe('services', () => {
  test('the secret of a next descendent gets a variable', async () => {
    await roundTrip((secret) => {
      const services =
        golden<Record<string, { nextDescendents?: object[] }[]>>('services');
      const providers = services.alpha.find(
        (service) => service.nextDescendents?.length > 0
      );
      Object.assign(providers.nextDescendents[0], { clientSecret: secret });
      return splitServicesConfig({ services });
    }, mergeServicesConfig);
  });
});

describe('connector-definitions', () => {
  test('a secret that the references of a connector do not cover gets a variable, and the references keep their names', async () => {
    const connectors = (secret: string) => {
      const entries = golden<Record<string, unknown>[]>(
        'connector-definitions'
      );
      entries[0].configurationProperties = {
        password: 'zion-connector-password',
        adminPassword: secret,
      };
      return entries;
    };
    await roundTrip(
      (secret) => splitConnectorDefinitionsConfig(connectors(secret)),
      mergeConnectorDefinitionsConfig
    );

    const text = splitConnectorDefinitionsConfig(connectors(CANARY))
      .fileSet.files.map(({ content }) => content)
      .join('');
    expect(text).toMatch(
      /"password": "&\{esv\.connector\.[a-z0-9.]+\.password\}"/
    );
    expect(text).toMatch(
      /"adminPassword": "\$\{CONNECTOR_DEFINITIONS_[A-Z0-9_]+_CONFIGURATIONPROPERTIES_ADMINPASSWORD\}"/
    );
  });
});

describe('remote-proxies', () => {
  test('a secret that the references of a proxy do not cover gets a variable, and the references keep their names', async () => {
    const proxies = (secret: string) => {
      const entries = golden<Record<string, unknown>[]>('remote-proxies');
      Object.assign(entries[1], { adminPassword: secret });
      return entries;
    };
    await roundTrip(
      (secret) => splitRemoteProxiesConfig(proxies(secret)),
      mergeRemoteProxiesConfig
    );

    const text = splitRemoteProxiesConfig(proxies(CANARY))
      .fileSet.files.map(({ content }) => content)
      .join('');
    expect(text).toContain('&{esv.remote.proxy.matrix.password}');
    expect(text).toMatch(
      /"adminPassword": "\$\{REMOTE_PROXIES_MATRIX_ADMINPASSWORD\}"/
    );
  });
});

describe('saml-providers', () => {
  test('every secret of a provider gets a variable and no reference, and a push fills them', async () => {
    const providers = (secret: string) => {
      const byRealm =
        golden<Record<string, { config: any }[]>>('saml-providers');
      const [zion, matrix] = byRealm.alpha;
      zion.config.identityProvider.advanced.saeConfiguration.applicationSecurityConfiguration[0].secret =
        secret;
      matrix.config.serviceProvider.assertionContent.basicAuthentication.password =
        secret;
      Object.assign(zion.config.identityProvider, {
        basicAuthentication: {
          enabled: true,
          userName: 'zion',
          password: secret,
        },
        basicAuthPassword: secret,
      });
      return byRealm;
    };
    await roundTrip(
      (secret) =>
        splitSaml2ProvidersConfig({ providers: providers(secret) as never }),
      mergeSaml2ProvidersConfig,
      // a reference to an ESV is no reference in a provider, which a push refuses
      '&{zion.reference}'
    );

    const text = splitSaml2ProvidersConfig({
      providers: providers(CANARY) as never,
    })
      .fileSet.files.map(({ content }) => content)
      .join('');
    expect(text).not.toContain('&{');
    expect(text).toMatch(/"password": "\$\{SAML_PROVIDERS_[A-Z0-9_]+\}"/);
    expect(text).toMatch(
      /"basicAuthPassword": "\$\{SAML_PROVIDERS_[A-Z0-9_]+\}"/
    );
  });
});

describe('service-objects', () => {
  test('a secret of an object that a search found gets a variable', async () => {
    await roundTrip(
      (secret) =>
        splitServiceObjectsConfig({
          reads: [
            {
              type: 'alpha_user',
              searchValue: 'zion',
              answer: {
                result: [{ _id: 'zion-1', password: secret }],
                pagedResultsCookie: null,
              },
            },
          ],
        }),
      mergeServiceObjectsConfig
    );
  });
});

describe('connector-servers', () => {
  test('the key of a remote connector server gets a variable', async () => {
    await roundTrip((secret) => {
      const entity = golden<{ remoteConnectorServers: object[] }>(
        'connector-servers',
        'entity.json'
      );
      Object.assign(entity.remoteConnectorServers[0], { key: secret });
      return splitConnectorServersConfig(entity as never);
    }, mergeConnectorServersConfig);
  });
});

describe('idm-authentication', () => {
  test('the secret of the resource server gets a variable', async () => {
    await roundTrip((secret) => {
      const entity = golden<{ rsFilter: object }>(
        'idm-authentication',
        'entity.json'
      );
      Object.assign(entity.rsFilter, { clientSecret: secret });
      return splitIdmAuthenticationConfig(entity as never);
    }, mergeIdmAuthenticationConfig);
  });
});

describe('telemetry', () => {
  const answer = (secret: string, header: string) => {
    const telemetry =
      golden<Record<string, Record<string, unknown>[]>>('telemetry');
    Object.assign(telemetry.otlp[0], {
      basicAuth: { username: 'zion', password: secret },
      headers: { [header]: 'zion-header-value' },
    });
    return { telemetry: { otlp: [telemetry.otlp[0]], splunk: [] } };
  };

  test('the password of basic authentication gets a variable, and a header placeholder is not taken for a secret of the tenant', () => {
    const { fileSet } = splitTelemetryConfig(answer(CANARY, 'x!api-key'));
    const content = JSON.parse(fileSet.files[0].content) as {
      basicAuth: { password: string };
      headers: Record<string, string>;
    };

    expect(content.headers).toEqual({
      'x!api-key': '${TELEMETRY_HEADER_OTLP_ZION_OTLP_X!API_KEY}',
    });
    expect(content.basicAuth.password).toMatch(
      /^\$\{TELEMETRY_OTLP_ZION_OTLP_BASICAUTH_PASSWORD_[0-9A-F]{8}\}$/
    );
  });

  test('a push fills the variable of the password and the placeholder of the header, and fails without the variable', async () => {
    const { fileSet } = splitTelemetryConfig(answer(CANARY, 'api-key'));
    const [, variable] = /\$\{(TELEMETRY_OTLP_[A-Z0-9_]+)\}/.exec(
      fileSet.files[0].content as string
    );
    const read = (env: Record<string, string>) =>
      mergeTelemetryConfig({
        reader: createMemoryFileSetReader(fileSet),
        state: stateWith({
          TELEMETRY_HEADER_OTLP_ZION_OTLP_API_KEY: 'zion-header-value',
          ...env,
        }),
      });

    expect((await read({ [variable]: CANARY }))[0].object).toMatchObject({
      basicAuth: { username: 'zion', password: CANARY },
      headers: { 'api-key': 'zion-header-value' },
    });
    expect(reachableTextOf(await read({}))).toContain(variable);
  });
});

describe('oauth-issuers', () => {
  test('a secret of an issuer that is no key set gets a variable', async () => {
    await roundTrip((secret) => {
      const issuers =
        golden<Record<string, Record<string, unknown>[]>>('oauth-issuers');
      Object.assign(issuers.alpha[0], {
        password: { inherited: false, value: secret },
      });
      return splitTrustedJwtIssuersConfig({ issuers });
    }, mergeTrustedJwtIssuersConfig);
  });
});

describe('oauth-software-publishers', () => {
  test('a secret of a publisher that is no key set gets a variable', async () => {
    await roundTrip((secret) => {
      const publishers = golden<Record<string, Record<string, unknown>[]>>(
        'oauth-software-publishers'
      );
      Object.assign(publishers.alpha[0], {
        userpassword: { inherited: false, value: secret },
      });
      return splitSoftwarePublishersConfig({ publishers });
    }, mergeSoftwarePublishersConfig);
  });
});

describe('oauth-cimd-profiles', () => {
  test('a secret of a CIMD profile that is no key set gets a variable', async () => {
    await roundTrip((secret) => {
      const profiles = golden<Record<string, Record<string, unknown>[]>>(
        'oauth-cimd-profiles'
      );
      Object.assign(profiles.alpha[0].coreOAuth2ClientConfig as object, {
        userpassword: secret,
      });
      return splitCimdProfilesConfig({ profiles });
    }, mergeCimdProfilesConfig);
  });
});

describe('aiagents', () => {
  test('a secret of an AI agent gets a variable', async () => {
    await roundTrip((secret) => {
      const { agents } =
        golden<Record<string, { agents: Record<string, object>[] }>>(
          'aiagents'
        ).alpha;
      Object.assign(agents[0].coreOAuth2ClientConfig, {
        userpassword: { inherited: false, value: secret },
      });
      return splitAiAgentsConfig({ agents: { alpha: agents } });
    }, mergeAiAgentsConfig);
  });
});
